import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { resolveAccess, type BusinessContext } from '../businesses/business-access';
import { annualReturnDue, prepaymentDue } from '../common/income-tax';
import type { Permission } from '../common/permissions';
import { withholdingDue } from '../common/withholding';
import { DbService, type Tx } from '../db/db.service';
import { businesses, calendarEventDone, calendarEvents, calendarFeeds } from '../db/schema';
import { kosovoDate } from '../fiscal/fiscal.service';
import { periodBounds } from '../vat/vat.service';

export type CalendarKind = 'vat' | 'withholding' | 'payroll' | 'prepayment' | 'annual_return' | 'agreement' | 'request' | 'payables' | 'receivables' | 'event';
export type CalendarItem = {
  key: string; kind: CalendarKind; title: string; date: string; done: boolean; overdue: boolean; daysLeft: number;
  amount?: string; note?: string; href: string; eventId?: string; remindDays?: number; repeat?: string;
  businessId: string; businessName: string;
};

const MONTHS = ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'];
const monthName = (y: number, m: number) => `${MONTHS[m - 1]} ${y}`;
const pad = (n: number) => String(n).padStart(2, '0');
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Shton muaj duke ruajtur ditën; kur muaji s'e ka (31), dita e fundit e tij (si në Postgres). */
export function addMonths(d: string, n: number) {
  const [y, m, day] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(day, last))}`;
}
const STEP: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 };

/** Datat e një afati të vet brenda [from, to]. */
export function occurrences(e: { date: string; repeat: string; until: string | null }, from: string, to: string) {
  const step = STEP[e.repeat];
  if (!step) return e.date >= from && e.date <= to ? [e.date] : [];
  const out: string[] = [];
  const end = e.until && e.until < to ? e.until : to;
  // Kapërcehen përsëritjet para `from` pa i numëruar një nga një
  const [fy, fm] = from.split('-').map(Number);
  const [ey, em] = e.date.split('-').map(Number);
  let k = Math.max(0, Math.floor(((fy - ey) * 12 + fm - em) / step) - 1);
  for (let d = addMonths(e.date, k * step); d <= end; d = addMonths(e.date, ++k * step)) if (d >= from) out.push(d);
  return out;
}

const dateStr = z.iso.date();
export const RangeSchema = z.object({ from: dateStr, to: dateStr }).refine((r) => r.from <= r.to && daysBetween(r.from, r.to) <= 400, 'Periudha deri në 400 ditë');
export const EventSchema = z.object({
  title: z.string().trim().min(3, 'Shëno emrin e afatit').max(200),
  date: dateStr,
  repeat: z.enum(['none', 'monthly', 'quarterly', 'yearly']).default('none'),
  until: dateStr.nullish().transform((v) => v ?? null),
  note: z.string().trim().max(1000).nullish().transform((v) => v || null),
  amount: z.union([z.string(), z.number()]).nullish().transform((v) => (v === null || v === undefined || v === '' ? null : String(v)))
    .refine((v) => v === null || /^\d+(\.\d{1,2})?$/.test(v), 'Shuma si 120.50'),
  remindDays: z.number().int().min(0).max(60).default(3),
}).refine((v) => !v.until || (v.repeat !== 'none' && v.until >= v.date), { message: 'Data "deri më" vlen vetëm për afatet që përsëriten dhe pas datës së parë', path: ['until'] });
export const DoneSchema = z.object({ occurrence: dateStr });
export const DIGEST_CHOICES = [0, 1, 2, 3, 5, 7, 10, 14] as const;

/**
 * Kalendari i afateve: afatet ligjore (TVSH 20, pagat dhe tatimi në burim 15, këstet tremujore, deklarata vjetore 31 mars)
 * me statusin sipas deklaratave të shënuara, kërkesat për dokumente, faturat që skadojnë dhe afatet e veta të biznesit.
 * Çdo pjesë shfaqet vetëm me lejen përkatëse.
 */
@Injectable()
export class CalendarService {
  constructor(private readonly dbs: DbService) {}

  business(ctx: BusinessContext, from: string, to: string, today = kosovoDate(new Date())) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.collect(tx, ctx, from, to, today));
  }

  taxYear(ctx: BusinessContext, year: number, today: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, tx =>
      this.collect(tx, ctx, `${year}-01-01`, `${year + 1}-04-30`, today, true));
  }

  /** Të gjitha bizneset e përdoruesit në një kalendar. */
  async all(userId: string, from: string, to: string, today = kosovoDate(new Date())) {
    const list = await this.accessible(userId);
    const out: CalendarItem[] = [];
    for (const b of list) out.push(...await this.business({ userId, businessId: b.id, ...b.access }, from, to, today));
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.businessName.localeCompare(b.businessName));
  }

  async accessible(userId: string) {
    return this.dbs.asUser(userId, async (tx) => {
      const rows = await tx.select({ id: businesses.id, name: businesses.name }).from(businesses).orderBy(businesses.name);
      const out = [];
      for (const b of rows) {
        const access = await resolveAccess(tx, userId, b.id);
        if (access && access.role!=='branch_manager' && access.role!=='sales_agent') out.push({ ...b, access });
      }
      return out;
    });
  }

  private async collect(tx: Tx, ctx: BusinessContext, from: string, to: string, today: string, taxOnly = false): Promise<CalendarItem[]> {
    const can = (p: Permission) => ctx.permissions.includes(p);
    const [biz] = await tx.select({ name: businesses.name, vatRegistered: businesses.vatRegistered, vatFrom: businesses.vatRegisteredFrom })
      .from(businesses).where(eq(businesses.id, ctx.businessId));
    const items: Omit<CalendarItem, 'overdue' | 'daysLeft' | 'businessId' | 'businessName'>[] = [];
    const inRange = (d: string) => d >= from && d <= to;

    // Periudhat mujore që kanë afatin brenda kalendarit: afati është muajin pasues
    const periods: { y: number; m: number }[] = [];
    for (let d = addMonths(`${from.slice(0, 7)}-01`, -1); d <= to; d = addMonths(d, 1)) periods.push({ y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)) });

    const decls = can('reports.read') || can('payroll.read')
      ? (await tx.execute<{ kind: string; year: number; month: number; amount: string; filed_on: string; reference: string | null }>(sql`
          select kind::text, year, month, amount::text, filed_on::text, reference from tax_declarations
           where status = 'filed' and make_date(year, month, 1) between ${addMonths(from, -2)}::date and ${to}::date`)).rows
      : [];
    const filed = (kind: string, y: number, m: number) => decls.find((d) => d.kind === kind && d.year === y && d.month === m);
    const filedNote = (d: { filed_on: string; reference: string | null }) => `Dorëzuar më ${d.filed_on}${d.reference ? ` · nr. ${d.reference}` : ''}`;

    if (can('reports.read')) {
      const wht = (await tx.execute<{ ym: string }>(sql`
        select distinct to_char(issue_date, 'YYYY-MM') as ym from invoices
         where kind = 'purchase' and status = 'issued' and wht_amount > 0 and issue_date >= ${addMonths(from, -5)}::date and issue_date <= ${to}::date
        union select to_char(date, 'YYYY-MM') from invoice_payments
         where farmer_tax is not null and date between ${addMonths(from, -5)}::date and ${to}::date`)).rows.map((r) => r.ym);
      const recentWht = wht.some((ym) => ym >= addMonths(today, -3).slice(0, 7) && ym <= today.slice(0, 7));
      for (const { y, m } of periods) {
        const p = periodBounds(y, m);
        const vatActive = biz.vatRegistered && (!biz.vatFrom || biz.vatFrom <= p.to);
        const v = filed('vat', y, m);
        if (inRange(p.due) && (vatActive || v)) {
          items.push({ key: `vat:${y}-${m}`, kind: 'vat', title: `Deklarata e TVSH-së · ${monthName(y, m)}`, date: p.due, done: !!v,
            amount: v && Number(v.amount) > 0 ? v.amount : undefined, note: v ? filedNote(v) : undefined, href: `vat?year=${y}&month=${m}` });
        }
        const w = filed('withholding', y, m);
        const due = withholdingDue(y, m);
        const ym = `${y}-${pad(m)}`;
        if (inRange(due) && (w || wht.includes(ym) || (p.to >= today && recentWht))) {
          items.push({ key: `withholding:${y}-${m}`, kind: 'withholding', title: `Tatimi në burim (WR) · ${monthName(y, m)}`, date: due, done: !!w,
            amount: w?.amount, note: w ? filedNote(w) : undefined, href: `withholding?year=${y}&month=${m}` });
        }
      }
      // Këstet tremujore dhe deklarata vjetore, përveç viteve kur biznesi është i liruar
      const years = new Set<number>();
      for (let y = Number(from.slice(0, 4)) - 1; y <= Number(to.slice(0, 4)); y++) years.add(y);
      const exempt = new Set((await tx.execute<{ year: number }>(sql`select year from income_tax_years where regime = 'exempt'`)).rows.map((r) => r.year));
      const prepaid = (await tx.execute<{ year: number; quarter: number; amount: string }>(sql`select year, quarter, amount::text from tax_prepayments where status = 'posted'`)).rows;
      const returns = (await tx.execute<{ year: number }>(sql`select year from income_tax_returns where status = 'filed'`)).rows.map((r) => r.year);
      for (const y of years) {
        if (exempt.has(y)) continue;
        for (let q = 1; q <= 4; q++) {
          const due = prepaymentDue(y, q);
          if (!inRange(due)) continue;
          const p = prepaid.find((r) => r.year === y && r.quarter === q);
          items.push({ key: `prepayment:${y}-${q}`, kind: 'prepayment', title: `Kësti i tatimit në të ardhura · TM${q} ${y}`, date: due, done: !!p,
            amount: p && Number(p.amount) > 0 ? p.amount : undefined, note: p ? 'Kësti është deklaruar' : undefined, href: `prepayments?year=${y}` });
        }
        const due = annualReturnDue(y);
        if (inRange(due)) {
          items.push({ key: `annual-return:${y}`, kind: 'annual_return', title: `Deklarata vjetore e tatimit në të ardhura · ${y}`, date: due,
            done: returns.includes(y), note: returns.includes(y) ? 'Deklarata është dorëzuar' : undefined, href: `annual-return?year=${y}` });
        }
      }
    }

    if (can('payroll.read') || (!taxOnly && can('reports.read'))) {
      const emp = (await tx.execute<{ start_date: string; end_date: string | null }>(sql`select start_date::text, end_date::text from employees`)).rows;
      for (const { y, m } of periods) {
        const p = periodBounds(y, m);
        const due = `${m === 12 ? y + 1 : y}-${pad(m === 12 ? 1 : m + 1)}-15`;
        const d = filed('payroll', y, m);
        const active = emp.some((e) => e.start_date <= p.to && (!e.end_date || e.end_date >= p.from));
        if (inRange(due) && (active || d)) {
          items.push({ key: `payroll:${y}-${m}`, kind: 'payroll', title: `Pagat dhe kontributet · ${monthName(y, m)}`, date: due, done: !!d,
            amount: d?.amount, note: d ? filedNote(d) : undefined, href: 'payroll' });
        }
      }
    }

    const result = () => items
      .map((i) => ({ ...i, businessId: ctx.businessId, businessName: biz.name, daysLeft: daysBetween(today, i.date), overdue: !i.done && i.date < today }))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (taxOnly) return result();

    if (can('reports.read')) {
      const installments = await tx.execute<{ id: string; position: number; due: string; remaining: string }>(sql`
        select i.agreement_id as id, i.position, i.due::text,
               (i.amount - coalesce(sum(r.amount),0))::text as remaining
        from atk_installments i left join atk_receipts r using (business_id, agreement_id, position)
        where i.due between ${from}::date and ${to}::date
        group by i.agreement_id, i.position, i.due, i.amount`);
      for (const r of installments.rows) {
        const done = Number(r.remaining) === 0;
        items.push({ key: `agreement:${r.id}:${r.position}`, kind: 'agreement',
          title: `Marrëveshja me ATK · Kësti ${r.position}`, date: r.due, done,
          amount: done ? undefined : r.remaining, href: 'agreements#plan-' + r.id });
      }
    }

    if (can('documents.upload')) {
      const reqs = (await tx.execute<{ id: string; title: string; due_date: string; status: string; note: string | null }>(sql`
        select id, title, due_date::text, status::text, note from document_requests
         where status <> 'cancelled' and due_date between ${from}::date and ${to}::date`)).rows;
      for (const r of reqs) {
        items.push({ key: `request:${r.id}`, kind: 'request', title: `Dokument i kërkuar: ${r.title}`, date: r.due_date, done: r.status === 'fulfilled',
          note: r.note ?? undefined, href: 'documents?tab=requests' });
      }
    }

    if (can('invoices.read')) {
      // Faturat e papaguara sipas datës së skadimit, të përmbledhura për ditë (të vonuarat para `from` nuk përsëriten)
      const due = (await tx.execute<{ kind: string; due: string; n: number; remaining: string }>(sql`
        select kind::text, due::text, count(*)::int as n, sum(remaining)::numeric(18,2)::text as remaining from (
          select i.kind, coalesce(i.due_date, i.issue_date) as due,
                 i.total - coalesce((select sum(x.amount) from invoice_payments x where x.invoice_id = i.id), 0) as remaining
            from invoices i where i.status = 'issued' and coalesce(i.due_date, i.issue_date) between ${from}::date and ${to}::date) t
         where remaining > 0 group by kind, due`)).rows;
      for (const r of due) {
        const sales = r.kind === 'sales';
        items.push({
          key: `${sales ? 'receivables' : 'payables'}:${r.due}`, kind: sales ? 'receivables' : 'payables',
          title: sales ? `${r.n === 1 ? '1 faturë shitjeje' : `${r.n} fatura shitjeje`} për t’u arkëtuar` : `${r.n === 1 ? '1 faturë blerjeje' : `${r.n} fatura blerjeje`} për pagesë`,
          date: r.due, done: false, amount: r.remaining, href: sales ? 'sales' : 'purchases',
        });
      }
    }

    const events = await tx.select().from(calendarEvents);
    const done = await tx.select({ eventId: calendarEventDone.eventId, occurrence: calendarEventDone.occurrence }).from(calendarEventDone);
    for (const e of events) {
      for (const d of occurrences(e, from, to)) {
        const isDone = done.some((x) => x.eventId === e.id && x.occurrence === d);
        items.push({ key: `event:${e.id}:${d}`, kind: 'event', title: e.title, date: d, done: isDone, amount: e.amount ?? undefined,
          note: e.note ?? undefined, href: 'calendar', eventId: e.id, remindDays: e.remindDays, repeat: e.repeat });
      }
    }

    return result();
  }

  // ---------- Afatet e veta ----------

  listEvents(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx.select().from(calendarEvents).orderBy(calendarEvents.date));
  }

  createEvent(ctx: BusinessContext, input: z.infer<typeof EventSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [e] = await tx.insert(calendarEvents).values({ businessId: ctx.businessId, ...input, createdBy: ctx.userId }).returning();
      await this.audit(tx, ctx, 'create', e.id, { title: e.title, date: e.date, repeat: e.repeat });
      return e;
    });
  }

  updateEvent(ctx: BusinessContext, id: string, input: z.infer<typeof EventSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [e] = await tx.update(calendarEvents).set(input).where(eq(calendarEvents.id, id)).returning();
      if (!e) throw new NotFoundException('Afati nuk u gjet');
      // Përsëritjet e shënuara që s'janë më data të afatit hiqen
      const marks = await tx.select().from(calendarEventDone).where(eq(calendarEventDone.eventId, id));
      for (const m of marks) {
        if (!occurrences(e, m.occurrence, m.occurrence).length) {
          await tx.delete(calendarEventDone).where(and(eq(calendarEventDone.eventId, id), eq(calendarEventDone.occurrence, m.occurrence)));
        }
      }
      await this.audit(tx, ctx, 'update', id, { title: e.title, date: e.date, repeat: e.repeat });
      return e;
    });
  }

  deleteEvent(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [e] = await tx.delete(calendarEvents).where(eq(calendarEvents.id, id)).returning();
      if (!e) throw new NotFoundException('Afati nuk u gjet');
      await this.audit(tx, ctx, 'delete', id, { title: e.title, date: e.date });
    });
  }

  setDone(ctx: BusinessContext, id: string, occurrence: string, done: boolean) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [e] = await tx.select().from(calendarEvents).where(eq(calendarEvents.id, id));
      if (!e) throw new NotFoundException('Afati nuk u gjet');
      if (!occurrences(e, occurrence, occurrence).length) throw new BadRequestException('Data nuk është një nga përsëritjet e afatit');
      if (done) {
        await tx.insert(calendarEventDone).values({ eventId: id, businessId: ctx.businessId, occurrence, doneBy: ctx.userId }).onConflictDoNothing();
      } else {
        await tx.delete(calendarEventDone).where(and(eq(calendarEventDone.eventId, id), eq(calendarEventDone.occurrence, occurrence)));
      }
      await this.audit(tx, ctx, done ? 'done' : 'undone', id, { title: e.title, occurrence });
      return { done };
    });
  }

  private audit(tx: Tx, ctx: BusinessContext, action: string, entityId: string, data: object) {
    return tx.execute(sql`insert into audit_log (business_id, user_id, action, entity, entity_id, data)
      values (${ctx.businessId}, ${ctx.userId}, ${action}, 'calendar_event', ${entityId}, ${JSON.stringify(data)}::jsonb)`);
  }

  // ---------- Kalendari në telefon (iCalendar) ----------

  feedStatus(userId: string) {
    return this.dbs.asUser(userId, async (tx) => {
      const [f] = await tx.select({ createdAt: calendarFeeds.createdAt, lastUsedAt: calendarFeeds.lastUsedAt }).from(calendarFeeds).where(eq(calendarFeeds.userId, userId));
      return { active: !!f, createdAt: f?.createdAt ?? null, lastUsedAt: f?.lastUsedAt ?? null };
    });
  }

  /** Token i ri (lidhja e vjetër nuk vlen më). Tokeni shfaqet vetëm tani. */
  createFeed(userId: string) {
    const token = randomBytes(24).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    return this.dbs.asUser(userId, async (tx) => {
      await tx.insert(calendarFeeds).values({ userId, tokenHash })
        .onConflictDoUpdate({ target: calendarFeeds.userId, set: { tokenHash, createdAt: new Date(), lastUsedAt: null } });
      return { token };
    });
  }

  deleteFeed(userId: string) {
    return this.dbs.asUser(userId, (tx) => tx.delete(calendarFeeds).where(eq(calendarFeeds.userId, userId)));
  }

  async feedUser(token: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
    const hash = createHash('sha256').update(token).digest('hex');
    const r = await this.dbs.db.execute<{ u: string | null }>(sql`select app_calendar_feed_user(${hash}) as u`);
    return r.rows[0]?.u ?? null;
  }

  async digestDays(userId: string) {
    return this.dbs.asUser(userId, async (tx) => {
      const r = await tx.execute<{ digest_days: number[] }>(sql`select digest_days from user_settings where user_id = ${userId}`);
      return r.rows[0]?.digest_days ?? [5, 2, 0];
    });
  }

  /** Skedari .ics: afatet e hapura nga 60 ditë më parë deri pas një viti, me njoftime sipas ditëve të zgjedhura. */
  async ics(userId: string, today = kosovoDate(new Date())) {
    const items = (await this.all(userId, addDays(today, -60), addDays(today, 365), today)).filter((i) => !i.done && i.kind !== 'receivables');
    const days = await this.digestDays(userId);
    const web = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').split(',')[0].replace(/\/$/, '');
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const compact = (d: string) => d.replaceAll('-', '');
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const alarm = (n: number, title: string) => [
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`,
      // Ngjarje gjithë-ditore: njoftimi në 09:00, n ditë para afatit
      `TRIGGER:${n === 0 ? 'PT9H' : `-P${n - 1 > 0 ? `${n - 1}D` : ''}T15H`}`, 'END:VALARM',
    ];
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Klemora//Kalendari i afateve//SQ', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'X-WR-CALNAME:Klemora · afatet', 'X-WR-TIMEZONE:Europe/Belgrade', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
    for (const i of items) {
      const title = `${i.title} · ${i.businessName}`;
      const alarms = i.kind === 'event' ? [...new Set([i.remindDays ?? 3, 0])] : i.kind === 'payables' || i.kind === 'receivables' ? [0] : days;
      lines.push('BEGIN:VEVENT', `UID:${i.key}:${i.businessId}@kontabilist`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${compact(i.date)}`, `DTEND;VALUE=DATE:${compact(addDays(i.date, 1))}`, `SUMMARY:${esc(title)}`,
        `DESCRIPTION:${esc([i.amount ? `Shuma: ${i.amount} €` : '', i.note ?? '', `${web}/b/${i.businessId}/${i.href}`].filter(Boolean).join('\n'))}`,
        `URL:${web}/b/${i.businessId}/${i.href}`, 'TRANSP:TRANSPARENT',
        ...(i.date >= today ? alarms.flatMap((n) => alarm(n, title)) : []), 'END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    // Rreshtat e gjatë palosen në 75 bajt (RFC 5545)
    return lines.map(fold).join('\r\n') + '\r\n';
  }
}

function fold(line: string) {
  const buf = Buffer.from(line, 'utf8');
  if (buf.length <= 75) return line;
  const parts: string[] = [];
  let start = 0;
  while (start < buf.length) {
    let end = Math.min(start + (start === 0 ? 75 : 74), buf.length);
    while (end < buf.length && (buf[end] & 0xc0) === 0x80) end--; // mos e ndaj një shkronjë UTF-8
    parts.push(buf.subarray(start, end).toString('utf8'));
    start = end;
  }
  return parts.join('\r\n ');
}
