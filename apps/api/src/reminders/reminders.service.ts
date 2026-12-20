import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { PERMISSIONS } from '../common/permissions';
import { CalendarService, DIGEST_CHOICES } from '../calendar/calendar.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { DbService, type Tx } from '../db/db.service';
import { bankAccounts, businesses, emailOutbox, invoiceReminders, reminderSettings, userSettings } from '../db/schema';
import { kosovoDate } from '../fiscal/fiscal.service';
import { Mailer, type Mail } from './mailer';
import { invoicePreferences, type Preferences } from '../businesses/invoice-preferences';
import { DEFAULT_REMINDER_MESSAGE, digestEmail, reminderEmail, type Sender } from './templates';

const email = z.email('Email i pavlefshëm').max(200);
export const SettingsSchema = z.object({
  enabled: z.boolean(),
  steps: z.array(z.number().int().min(1).max(365)).min(1).max(6)
    .transform((s) => [...new Set(s)].sort((a, b) => a - b)),
  replyTo: z.string().trim().max(200).nullish().transform((v) => v || null).pipe(email.nullable()),
  message: z.string().trim().max(2000).nullish().transform((v) => v || null),
});
export const RemindSchema = z.object({
  to: z.string().trim().max(200).nullish().transform((v) => v || null).pipe(email.nullable()),
  message: z.string().trim().max(2000).nullish().transform((v) => v || null),
});
export const UserSettingsSchema = z.object({
  deadlineDigest: z.boolean(),
  /** Ditët para afatit kur vjen njoftimi (0 = dita e afatit) */
  digestDays: z.array(z.number().int().refine((n) => (DIGEST_CHOICES as readonly number[]).includes(n), `Ditët e lejuara: ${DIGEST_CHOICES.join(', ')}`))
    .min(1, 'Zgjidh të paktën një ditë').max(8).optional(),
});

/** Pa kujtesë tjetër për të njëjtën faturë brenda kaq ditëve (p.sh. pas një kujtese me dorë). */
const QUIET_DAYS = 3;
/** Njoftimi për afatet dërgohet kur afati më i afërt është pas kaq ditësh. */
const DIGEST_DAYS = [5, 2, 0];

type OpenInvoice = {
  id: string; number: string; partnerId: string; partnerName: string; partnerEmail: string | null;
  issueDate: string; dueDate: string | null; total: string; remaining: string; daysOverdue: number;
  lastStep: number | null; lastAt: string | null; reminded: boolean;
};
export type DueGroup = {
  partnerId: string; partnerName: string; email: string | null; repeat: boolean;
  invoices: { id: string; number: string; issueDate: string; dueDate: string | null; total: string; remaining: string; daysOverdue: number; step: number }[];
};

@Injectable()
export class RemindersService {
  private readonly log = new Logger('Reminders');
  constructor(
    private readonly dbs: DbService,
    private readonly mailer: Mailer,
    private readonly dashboard: DashboardService,
    private readonly calendar: CalendarService,
  ) {}

  // ---------- Cilësimet ----------

  getSettings(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.settings(tx, ctx.businessId));
  }

  updateSettings(ctx: BusinessContext, input: z.infer<typeof SettingsSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const values = { ...input, updatedAt: new Date() };
      await tx.insert(reminderSettings).values({ businessId: ctx.businessId, ...values })
        .onConflictDoUpdate({ target: reminderSettings.businessId, set: values });
      await tx.execute(sql`insert into audit_log (business_id, user_id, action, entity, entity_id, data)
        values (${ctx.businessId}, ${ctx.userId}, 'update', 'reminder_settings', ${ctx.businessId}, ${JSON.stringify(input)}::jsonb)`);
      return this.settings(tx, ctx.businessId);
    });
  }

  private async settings(tx: Tx, businessId: string) {
    const [s] = await tx.select().from(reminderSettings).where(eq(reminderSettings.businessId, businessId));
    return {
      enabled: s?.enabled ?? false, steps: s?.steps ?? [3, 15, 30], replyTo: s?.replyTo ?? null, message: s?.message ?? null,
      defaultMessage: DEFAULT_REMINDER_MESSAGE, smtp: !!process.env.SMTP_URL,
    };
  }

  // ---------- Kujtesat automatike ----------

  /** Çfarë do të dërgohej në këtë datë: një email për klient, me faturat që kanë arritur një hap të ri. */
  due(ctx: BusinessContext, date = kosovoDate(new Date())) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const s = await this.settings(tx, ctx.businessId);
      return { date, enabled: s.enabled, steps: s.steps, groups: this.dueGroups(await this.openInvoices(tx, date), s.steps, date) };
    });
  }

  private dueGroups(open: OpenInvoice[], steps: number[], date: string): DueGroup[] {
    const groups = new Map<string, DueGroup>();
    for (const i of open) {
      const reached = [...steps].reverse().find((s) => s <= i.daysOverdue);
      if (!reached) continue;
      if (i.lastStep !== null && i.lastStep >= reached) continue;
      if (i.lastAt && daysBetween(i.lastAt, date) < QUIET_DAYS) continue;
      let g = groups.get(i.partnerId);
      if (!g) groups.set(i.partnerId, (g = { partnerId: i.partnerId, partnerName: i.partnerName, email: i.partnerEmail, repeat: false, invoices: [] }));
      g.invoices.push({ id: i.id, number: i.number, issueDate: i.issueDate, dueDate: i.dueDate, total: i.total, remaining: i.remaining, daysOverdue: i.daysOverdue, step: reached });
      g.repeat ||= i.reminded;
    }
    return [...groups.values()].sort((a, b) => a.partnerName.localeCompare(b.partnerName));
  }

  /** Dërgon kujtesat e datës për një biznes. */
  async run(ctx: BusinessContext, date = kosovoDate(new Date()), manual = true) {
    const prepared = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const s = await this.settings(tx, ctx.businessId);
      if (!manual && !s.enabled) return [];
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('reminders:' || ${ctx.businessId}))`);
      const groups = this.dueGroups(await this.openInvoices(tx, date), s.steps, date).filter((g) => g.email);
      const sender = await this.sender(tx, ctx.businessId);
      const out = [];
      for (const g of groups) {
        const m = reminderEmail({ partnerName: g.partnerName, invoices: g.invoices, message: s.message, sender, repeat: g.repeat });
        const id = await this.queue(tx, ctx, { to: g.email!, subject: m.subject, text: m.text, html: m.html, replyTo: s.replyTo, fromName: sender.name },
          manual ? ctx.userId : null, g.invoices.map((i) => ({ invoiceId: i.id, step: i.step, date, remaining: i.remaining, daysOverdue: i.daysOverdue })));
        out.push({ id, mail: { to: g.email!, subject: m.subject, text: m.text, html: m.html, replyTo: s.replyTo, fromName: sender.name } });
      }
      return out;
    });
    const results = [];
    for (const p of prepared) results.push(await this.deliver(ctx, p.id, p.mail));
    return { date, sent: results.filter((r) => r.status !== 'failed').length, failed: results.filter((r) => r.status === 'failed').length, emails: results };
  }

  // ---------- Kujtesa me dorë ----------

  async remind(ctx: BusinessContext, invoiceId: string, input: z.infer<typeof RemindSchema>, date = kosovoDate(new Date())) {
    const p = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [i] = (await this.openInvoices(tx, date, invoiceId));
      if (!i) {
        const [x] = (await tx.execute<{ kind: string; status: string }>(sql`select kind, status from invoices where id = ${invoiceId}`)).rows;
        if (!x) throw new NotFoundException('Fatura nuk u gjet');
        throw new BadRequestException(x.kind !== 'sales' || x.status !== 'issued' ? 'Kujtesa dërgohet vetëm për fatura shitjeje të lëshuara' : 'Fatura është paguar');
      }
      const to = input.to ?? i.partnerEmail;
      if (!to) throw new BadRequestException(`Klienti "${i.partnerName}" nuk ka email: shëno adresën`);
      const s = await this.settings(tx, ctx.businessId);
      const sender = await this.sender(tx, ctx.businessId);
      const m = reminderEmail({ partnerName: i.partnerName, invoices: [i], message: input.message ?? s.message, sender, repeat: i.reminded });
      const mail: Mail = { to, subject: m.subject, text: m.text, html: m.html, replyTo: s.replyTo, fromName: sender.name };
      const id = await this.queue(tx, ctx, mail, ctx.userId, [{ invoiceId, step: 0, date, remaining: i.remaining, daysOverdue: i.daysOverdue }]);
      return { id, mail };
    });
    return this.deliver(ctx, p.id, p.mail);
  }

  history(ctx: BusinessContext, invoiceId: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => (await tx.execute(sql`
      select r.id, r.step, r.date::text, r.remaining::text, r.days_overdue as "daysOverdue", r.created_at as "createdAt",
             e.id as "emailId", e."to", e.subject, e.status, e.error, u.full_name as "sentBy"
        from invoice_reminders r join email_outbox e on e.id = r.email_id left join users u on u.id = e.created_by
       where r.invoice_id = ${invoiceId}
       order by r.created_at desc, r.date desc`)).rows);
  }

  emails(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => (await tx.execute(sql`
      select e.id, e.kind, e."to", e.subject, e.status, e.error, e.created_at as "createdAt", e.sent_at as "sentAt", u.full_name as "sentBy",
             (select string_agg(i.number, ', ' order by i.number) from invoice_reminders r join invoices i on i.id = r.invoice_id where r.email_id = e.id) as invoices
        from email_outbox e left join users u on u.id = e.created_by
       where e.business_id = ${ctx.businessId}
       order by e.created_at desc limit 200`)).rows);
  }

  getEmail(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [e] = await tx.select().from(emailOutbox).where(and(eq(emailOutbox.id, id), eq(emailOutbox.businessId, ctx.businessId)));
      if (!e) throw new NotFoundException('Email-i nuk u gjet');
      return e;
    });
  }

  // ---------- Njoftimet për afatet ----------

  getUserSettings(userId: string) {
    return this.dbs.asUser(userId, async (tx) => {
      const [s] = await tx.select().from(userSettings).where(eq(userSettings.userId, userId));
      return { deadlineDigest: s?.deadlineDigest ?? true, digestDays: s?.digestDays ?? DIGEST_DAYS, digestChoices: DIGEST_CHOICES };
    });
  }

  updateUserSettings(userId: string, input: z.infer<typeof UserSettingsSchema>) {
    return this.dbs.asUser(userId, async (tx) => {
      const days = input.digestDays ? [...new Set(input.digestDays)].sort((a, b) => b - a) : undefined;
      const values = { deadlineDigest: input.deadlineDigest, ...(days ? { digestDays: days } : {}), updatedAt: new Date() };
      const [row] = await tx.insert(userSettings).values({ userId, ...values }).onConflictDoUpdate({ target: userSettings.userId, set: values }).returning();
      return { deadlineDigest: row.deadlineDigest, digestDays: row.digestDays, digestChoices: DIGEST_CHOICES };
    });
  }

  /** Njoftimi i një përdoruesi: vetëm kur afati më i afërt i hapur është pas 5, 2 ose 0 ditësh (ose ka kaluar). */
  async digest(user: { id: string; email: string; fullName: string }, date = kosovoDate(new Date())) {
    const office = await this.dashboard.office(user.id, date);
    const digestDays = await this.calendar.digestDays(user.id);
    const horizon = Math.max(...digestDays, 7);
    const web = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').split(',')[0].replace(/\/$/, '');
    // Afatet e veta dhe kërkesat për dokumente nga kalendari (afatet ligjore vijnë nga paneli, me shumat)
    const extra = (await this.calendar.all(user.id, date, new Date(Date.parse(`${date}T00:00:00Z`) + 60 * 86_400_000).toISOString().slice(0, 10), date))
      .filter((i) => !i.done && (i.kind === 'event' ? i.daysLeft === i.remindDays || i.daysLeft === 0 :
        (i.kind === 'request' || i.kind === 'agreement') && i.daysLeft <= horizon));
    let trigger = false;
    const items = office.businesses.map((b) => {
      const own = extra.filter((i) => i.businessId === b.id);
      if (own.some((i) => i.kind === 'event' || digestDays.includes(i.daysLeft))) trigger = true;
      return {
        name: b.name, url: `${web}/b/${b.id}`,
        deadlines: [
          ...(b.nextDeadline && b.nextDeadline.daysLeft <= horizon ? [b.nextDeadline] : []),
          ...own.map((i) => ({ label: i.title, due: i.date, daysLeft: i.daysLeft, amount: i.amount })),
        ].sort((x, y) => x.due.localeCompare(y.due)),
        tasks: b.tasks.filter((t) => t.tone === 'warn').map((t) => ({ label: t.label, count: t.count })),
        overdueReceivables: b.overdueCount ? b.overdueReceivables : null,
      };
    });
    const days = office.businesses.flatMap((b) => (b.nextDeadline && b.nextDeadline.daysLeft <= horizon ? [b.nextDeadline.daysLeft] : []));
    if (!trigger && !days.some((d) => digestDays.includes(d))) return null;
    const relevant = items.filter((b) => b.deadlines.length || b.tasks.length);
    const m = digestEmail({ fullName: user.fullName, date, businesses: relevant, settingsUrl: `${web}/settings` });
    const mail: Mail = { to: user.email, subject: m.subject, text: m.text, html: m.html };
    const id = await this.dbs.asUser(user.id, async (tx) => {
      const [row] = await tx.insert(emailOutbox).values({ userId: user.id, kind: 'deadline_digest', ...mail, dedupeKey: `digest:${user.id}:${date}` })
        .onConflictDoNothing({ target: emailOutbox.dedupeKey }).returning({ id: emailOutbox.id });
      return row?.id;
    });
    if (!id) return null; // u dërgua tashmë sot
    const r = await this.mailer.send(mail);
    await this.dbs.asUser(user.id, (tx) => this.mark(tx, id, r));
    return { id, ...r };
  }

  // ---------- Puna në sfond ----------

  /** Kujtesat e bizneseve me kujtesa aktive dhe njoftimet e përdoruesve. Mund të thirret disa herë në ditë. */
  async runScheduled(date = kosovoDate(new Date())) {
    const out = { date, reminders: 0, failed: 0, digests: 0 };
    const targets = (await this.dbs.db.execute<{ business_id: string; acting_user: string | null }>(sql`select * from app_reminder_businesses()`)).rows;
    for (const t of targets) {
      if (!t.acting_user) continue;
      const ctx: BusinessContext = { userId: t.acting_user, businessId: t.business_id, permissions: [...PERMISSIONS], role: 'system' };
      try {
        const r = await this.run(ctx, date, false);
        out.reminders += r.sent;
        out.failed += r.failed;
      } catch (e) {
        this.log.error(`Kujtesat për biznesin ${t.business_id} dështuan: ${(e as Error).message}`);
      }
    }
    const users = (await this.dbs.db.execute<{ user_id: string; email: string; full_name: string }>(sql`select * from app_digest_users()`)).rows;
    for (const u of users) {
      try {
        if (await this.digest({ id: u.user_id, email: u.email, fullName: u.full_name }, date)) out.digests++;
      } catch (e) {
        this.log.error(`Njoftimi për ${u.user_id} dështoi: ${(e as Error).message}`);
      }
    }
    return out;
  }

  // ---------- Ndihmëse ----------

  private async openInvoices(tx: Tx, date: string, invoiceId?: string) {
    return (await tx.execute<OpenInvoice>(sql`
      select * from (
        select i.id, i.number, p.id as "partnerId", p.name as "partnerName", nullif(trim(p.email), '') as "partnerEmail",
               i.issue_date::text as "issueDate", i.due_date::text as "dueDate", i.total::text as total,
               (i.total - coalesce((select sum(x.amount) from invoice_payments x where x.invoice_id = i.id), 0))::numeric(18,2)::text as remaining,
               (${date}::date - coalesce(i.due_date, i.issue_date))::int as "daysOverdue",
               (select max(r.step) from invoice_reminders r join email_outbox e on e.id = r.email_id
                 where r.invoice_id = i.id and e.status <> 'failed') as "lastStep",
               (select max(r.date)::text from invoice_reminders r join email_outbox e on e.id = r.email_id
                 where r.invoice_id = i.id and e.status <> 'failed') as "lastAt",
               exists (select 1 from invoice_reminders r join email_outbox e on e.id = r.email_id
                 where r.invoice_id = i.id and e.status <> 'failed') as reminded
          from invoices i join partners p on p.id = i.partner_id
         where i.kind = 'sales' and i.status = 'issued'
           and (${invoiceId ?? null}::uuid is null or i.id = ${invoiceId ?? null}::uuid)) t
       where remaining::numeric > 0
       order by "partnerName", "dueDate" nulls first, number`)).rows;
  }

  async sender(tx: Tx, businessId: string): Promise<Sender & Omit<Preferences, 'bank'>> {
    const [b] = await tx.select({ name: businesses.name, nui: businesses.nui, address: businesses.address, municipality: businesses.municipality })
      .from(businesses).where(eq(businesses.id, businessId));
    const prefs = await invoicePreferences(tx, businessId);
    const banks = prefs.bank === 'none' ? [] : await tx.select({ bank: bankAccounts.name, iban: bankAccounts.iban })
      .from(bankAccounts).where(and(eq(bankAccounts.businessId, businessId),
        prefs.bank === 'all' ? undefined : eq(bankAccounts.id, prefs.bank))).orderBy(bankAccounts.createdAt);
    const { logo, layout, accent, closing } = prefs;
    return { ...b, logo, layout, accent, closing, ibans: banks.filter((x): x is { bank: string; iban: string } => !!x.iban).map((x) => ({ bank: x.bank, iban: formatIban(x.iban) })) };
  }

  private async queue(tx: Tx, ctx: BusinessContext, mail: Mail, createdBy: string | null,
    invoices: { invoiceId: string; step: number; date: string; remaining: string; daysOverdue: number }[]) {
    const [e] = await tx.insert(emailOutbox).values({
      businessId: ctx.businessId, kind: 'invoice_reminder', to: mail.to, replyTo: mail.replyTo ?? null, subject: mail.subject, text: mail.text, html: mail.html, createdBy,
    }).returning({ id: emailOutbox.id });
    await tx.insert(invoiceReminders).values(invoices.map((i) => ({ businessId: ctx.businessId, emailId: e.id, ...i })));
    return e.id;
  }

  /** Dërgimi jashtë transaksionit; pastaj statusi. Kur dështon, hapat lirohen që të provohen sërish. */
  private async deliver(ctx: BusinessContext, id: string, mail: Mail) {
    const r = await this.mailer.send(mail);
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.mark(tx, id, r);
      if (r.status === 'failed') await tx.delete(invoiceReminders).where(eq(invoiceReminders.emailId, id));
      const [e] = await tx.select({ id: emailOutbox.id, to: emailOutbox.to, subject: emailOutbox.subject, status: emailOutbox.status, error: emailOutbox.error })
        .from(emailOutbox).where(eq(emailOutbox.id, id));
      return e;
    });
  }

  mark(tx: Tx, id: string, r: { status: 'sent' | 'logged' | 'failed'; messageId?: string; error?: string }) {
    return tx.update(emailOutbox).set({
      status: r.status, messageId: r.messageId ?? null, error: r.status === 'failed' ? (r.error ?? 'Dërgimi dështoi') : null,
      sentAt: r.status === 'failed' ? null : new Date(),
    }).where(eq(emailOutbox.id, id));
  }
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const formatIban = (s: string) => s.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
