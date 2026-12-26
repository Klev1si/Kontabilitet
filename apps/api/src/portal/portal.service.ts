import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ATTACHMENT_ACCESS, ATTACHMENT_ENTITIES, checkUpload, type UploadedFile } from '../attachments/attachments.service';
import { AttachmentStorage } from '../attachments/storage';
import type { BusinessContext } from '../businesses/business-access';
import { PERMISSION_LABELS } from '../common/permissions';
import { DbService, type Tx } from '../db/db.service';
import {
  attachments, bankAccounts, businessMembers, businesses, clientDocuments, documentRequests, emailOutbox, employees, firms, roles, users,
} from '../db/schema';
import { Mailer, type Mail } from '../reminders/mailer';
import { RemindersService } from '../reminders/reminders.service';
import { documentRequestEmail } from '../reminders/templates';

export const DOCUMENT_KINDS = ['purchase_invoice', 'sales_invoice', 'bank_statement', 'payroll', 'contract', 'other'] as const;
const MONTHS = ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'];

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Muaji si VVVV-MM').transform((v) => `${v}-01`);
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

export const RequestSchema = z.object({
  title: z.string().trim().min(3, 'Shëno çfarë dokumenti kërkohet').max(200),
  kind: z.enum(DOCUMENT_KINDS),
  period: month.nullish().transform((v) => v ?? null),
  dueDate: z.iso.date().nullish().transform((v) => v ?? null),
  note: optText(1000),
  /** Njofto me email pronarin/përdoruesit e biznesit (parazgjedhur po) */
  notify: z.boolean().default(true),
});
export const MonthlySchema = z.object({ period: month, notify: z.boolean().default(true) });
export const UploadSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS).default('other'),
  period: month.nullish().transform((v) => v ?? null),
  note: optText(1000),
  requestId: z.uuid().nullish().transform((v) => v ?? null),
});
export const ListDocumentsSchema = z.object({
  status: z.enum(['new', 'processed', 'rejected', 'withdrawn']).optional(),
  requestId: z.uuid().optional(),
});
export const ListRequestsSchema = z.object({ status: z.enum(['open', 'fulfilled', 'cancelled']).optional() });
export const ProcessSchema = z.object({
  entity: z.enum(ATTACHMENT_ENTITIES).nullish().transform((v) => v ?? null),
  entityId: z.uuid().nullish().transform((v) => v ?? null),
  note: optText(1000),
}).refine((v) => (v.entity === null) === (v.entityId === null), 'Zgjidh dokumentin që u krijua');
export const RejectSchema = z.object({ reason: z.string().trim().min(3, 'Shëno arsyen e refuzimit').max(1000) });

const firstOfMonth = (d: string) => `${d.slice(0, 7)}-01`;
const monthLabel = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date());

/**
 * Portali i klientit: kërkesat e zyrës për dokumente dhe dokumentet që klienti ngarkon (fatura, ekstrakte, kontrata).
 * Kontabilisti i përpunon: p.sh. regjistron faturën e blerjes dhe skedari i bashkëngjitet asaj, ose e refuzon me arsye.
 */
@Injectable()
export class PortalService {
  private readonly log = new Logger('Portal');
  constructor(
    private readonly dbs: DbService,
    private readonly storage: AttachmentStorage,
    private readonly mailer: Mailer,
    private readonly reminders: RemindersService,
  ) {}

  summary(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => (await tx.execute<{ newDocuments: number; openRequests: number; overdueRequests: number }>(sql`
      select (select count(*) from client_documents where status = 'new')::int as "newDocuments",
             (select count(*) from document_requests where status = 'open')::int as "openRequests",
             (select count(*) from document_requests where status = 'open' and due_date < ${today()}::date)::int as "overdueRequests"`)).rows[0]);
  }

  // ---------- Kërkesat ----------

  listRequests(ctx: BusinessContext, f: z.infer<typeof ListRequestsSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx
      .select({
        id: documentRequests.id, title: documentRequests.title, kind: documentRequests.kind, period: documentRequests.period, dueDate: documentRequests.dueDate,
        note: documentRequests.note, status: documentRequests.status, createdAt: documentRequests.createdAt, createdBy: users.fullName,
        fulfilledAt: documentRequests.fulfilledAt, cancelledAt: documentRequests.cancelledAt,
        documents: sql<number>`(select count(*) from client_documents d where d.request_id = ${documentRequests.id} and d.status in ('new', 'processed'))::int`,
        overdue: sql<boolean>`${documentRequests.status} = 'open' and ${documentRequests.dueDate} < ${today()}::date`,
      })
      .from(documentRequests).innerJoin(users, eq(users.id, documentRequests.createdBy))
      .where(f.status ? eq(documentRequests.status, f.status) : undefined)
      .orderBy(sql`${documentRequests.status} = 'open' desc`, sql`${documentRequests.dueDate} asc nulls last`, desc(documentRequests.createdAt)));
  }

  async createRequest(ctx: BusinessContext, input: z.infer<typeof RequestSchema>) {
    const [r] = await this.insertRequests(ctx, [input], input.notify);
    return r;
  }

  /**
   * Kërkesat e zakonshme të muajit: ekstrakti i çdo llogarie bankare, faturat e blerjes dhe (kur ka punonjës) ndryshimet në paga,
   * me afat më 5 të muajit pasues. Ato që ekzistojnë tashmë për atë muaj (të hapura ose të plotësuara) nuk përsëriten.
   */
  async createMonthly(ctx: BusinessContext, input: z.infer<typeof MonthlySchema>) {
    const p = input.period;
    const [y, m] = p.split('-').map(Number);
    const due = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-05`;
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const label = monthLabel(p);
    const wanted = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const banks = await tx.select({ name: bankAccounts.name }).from(bankAccounts).orderBy(bankAccounts.createdAt);
      const [emp] = await tx.select({ n: sql<number>`count(*)::int` }).from(employees)
        .where(sql`${employees.startDate} <= ${last}::date and (${employees.endDate} is null or ${employees.endDate} >= ${p}::date)`);
      const existing = new Set((await tx.select({ title: documentRequests.title }).from(documentRequests)
        .where(and(eq(documentRequests.period, p), inArray(documentRequests.status, ['open', 'fulfilled'])))).map((r) => r.title));
      const list: z.infer<typeof RequestSchema>[] = [
        ...(banks.length ? banks : [{ name: 'banka' }]).map((b) => ({
          title: `Ekstrakti bankar · ${b.name} · ${label}`, kind: 'bank_statement' as const, period: p, dueDate: due,
          note: 'Ekstrakti i plotë i muajit (PDF, CSV ose XML nga e-banking).', notify: false,
        })),
        { title: `Faturat e blerjes · ${label}`, kind: 'purchase_invoice', period: p, dueDate: due, note: 'Të gjitha faturat e furnitorëve të muajit, edhe ato të paguara me para në dorë.', notify: false },
        ...(emp.n > 0 ? [{ title: `Ndryshimet në paga · ${label}`, kind: 'payroll' as const, period: p, dueDate: due, note: 'Punonjës të rinj ose të larguar, pushime, mungesa, orë shtesë, shpërblime.', notify: false }] : []),
      ];
      return list.filter((r) => !existing.has(r.title));
    });
    if (!wanted.length) return [];
    return this.insertRequests(ctx, wanted, input.notify);
  }

  private async insertRequests(ctx: BusinessContext, list: z.infer<typeof RequestSchema>[], notify: boolean) {
    const created = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.insert(documentRequests).values(list.map((r) => ({
        businessId: ctx.businessId, title: r.title, kind: r.kind, period: r.period, dueDate: r.dueDate, note: r.note, createdBy: ctx.userId,
      }))).returning();
      for (const r of rows) await this.audit(tx, ctx, 'create', 'document_request', r.id, { title: r.title, dueDate: r.dueDate });
      const mails = notify ? await this.queueRequestEmails(tx, ctx, rows) : [];
      return { rows, mails };
    });
    for (const m of created.mails) {
      const r = await this.mailer.send(m.mail);
      await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.reminders.mark(tx, m.id, r)).catch((e) => this.log.warn((e as Error).message));
    }
    return created.rows;
  }

  /** Një email për çdo përdorues të biznesit që ngarkon dokumente por nuk i përpunon (pronari i biznesit). */
  private async queueRequestEmails(tx: Tx, ctx: BusinessContext, rows: (typeof documentRequests.$inferSelect)[]) {
    const recipients = await tx.select({ email: users.email, name: users.fullName })
      .from(businessMembers).innerJoin(roles, eq(roles.key, businessMembers.roleKey)).innerJoin(users, eq(users.id, businessMembers.userId))
      .where(sql`'documents.upload' = any(${roles.permissions}) and not ('documents.manage' = any(${roles.permissions}))`);
    if (!recipients.length) return [];
    const [b] = await tx.select({ name: businesses.name, firm: firms.name }).from(businesses).innerJoin(firms, eq(firms.id, businesses.firmId))
      .where(eq(businesses.id, ctx.businessId));
    const web = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').split(',')[0].replace(/\/$/, '');
    const out: { id: string; mail: Mail }[] = [];
    for (const u of recipients) {
      if (!u.email) continue;
      const m = documentRequestEmail({ recipientName: u.name, businessName: b.name, firmName: b.firm, link: `${web}/b/${ctx.businessId}/documents`, requests: rows });
      const mail: Mail = { to: u.email, subject: m.subject, text: m.text, html: m.html, fromName: b.firm };
      const [e] = await tx.insert(emailOutbox).values({
        businessId: ctx.businessId, kind: 'document_request', to: u.email, subject: m.subject, text: m.text, html: m.html, createdBy: ctx.userId,
      }).returning({ id: emailOutbox.id });
      out.push({ id: e.id, mail });
    }
    return out;
  }

  setRequestStatus(ctx: BusinessContext, id: string, status: 'fulfilled' | 'cancelled' | 'open') {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [r] = await tx.select().from(documentRequests).where(eq(documentRequests.id, id)).for('update');
      if (!r) throw new NotFoundException('Kërkesa nuk u gjet');
      if (r.status === 'cancelled') throw new BadRequestException('Kërkesa është anuluar');
      if (r.status === status) throw new BadRequestException('Kërkesa e ka tashmë këtë status');
      if (status === 'cancelled' && r.status !== 'open') throw new BadRequestException('Anulohet vetëm kërkesa e hapur');
      const [u] = await tx.update(documentRequests).set({ status }).where(eq(documentRequests.id, id)).returning();
      await this.audit(tx, ctx, status === 'cancelled' ? 'cancel' : status === 'fulfilled' ? 'fulfill' : 'reopen', 'document_request', id, { title: r.title });
      return u;
    });
  }

  // ---------- Dokumentet ----------

  listDocuments(ctx: BusinessContext, f: z.infer<typeof ListDocumentsSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx
      .select({
        id: clientDocuments.id, kind: clientDocuments.kind, period: clientDocuments.period, note: clientDocuments.note, status: clientDocuments.status,
        fileName: clientDocuments.fileName, mimeType: clientDocuments.mimeType, size: clientDocuments.size, createdAt: clientDocuments.createdAt,
        uploadedById: clientDocuments.uploadedBy, uploadedBy: users.fullName,
        requestId: clientDocuments.requestId, requestTitle: documentRequests.title,
        processedAt: clientDocuments.processedAt, processedBy: sql<string | null>`(select full_name from users p where p.id = ${clientDocuments.processedBy})`,
        response: clientDocuments.response, linkedEntity: clientDocuments.linkedEntity, linkedEntityId: clientDocuments.linkedEntityId,
        linkedLabel: sql<string | null>`case ${clientDocuments.linkedEntity}
          when 'invoice' then (select case when i.kind = 'purchase' then 'Fatura e blerjes ' else 'Fatura ' end || coalesce(i.number, '(draft)') from invoices i where i.id = ${clientDocuments.linkedEntityId})
          when 'credit_note' then (select 'Nota ' || coalesce(n.own_number, n.number) from credit_notes n where n.id = ${clientDocuments.linkedEntityId})
          when 'customs' then (select 'Deklarata doganore ' || c.number from customs_declarations c where c.id = ${clientDocuments.linkedEntityId})
          when 'asset' then (select 'Aseti ' || a.name from fixed_assets a where a.id = ${clientDocuments.linkedEntityId})
          when 'journal_entry' then 'Regjistrim kontabël'
          when 'cash_document' then (select 'Mandati ' || d.number from cash_documents d where d.id = ${clientDocuments.linkedEntityId})
          else null end`,
      })
      .from(clientDocuments).innerJoin(users, eq(users.id, clientDocuments.uploadedBy))
      .leftJoin(documentRequests, eq(documentRequests.id, clientDocuments.requestId))
      .where(and(f.status ? eq(clientDocuments.status, f.status) : undefined, f.requestId ? eq(clientDocuments.requestId, f.requestId) : undefined))
      .orderBy(sql`${clientDocuments.status} = 'new' desc`, desc(clientDocuments.createdAt)));
  }

  async upload(ctx: BusinessContext, file: UploadedFile | undefined, meta: z.infer<typeof UploadSchema>) {
    const { name, mime, sha256 } = checkUpload(file);
    const key = this.storage.key(ctx.businessId, sha256);
    await this.storage.put(key, file!.buffer);
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      let kind = meta.kind;
      let period = meta.period;
      if (meta.requestId) {
        const [r] = await tx.select().from(documentRequests).where(eq(documentRequests.id, meta.requestId)).for('update');
        if (!r) throw new NotFoundException('Kërkesa nuk u gjet');
        if (r.status === 'cancelled') throw new BadRequestException('Kërkesa është anuluar');
        // Disa skedarë për të njëjtën kërkesë (p.sh. disa fatura): kërkesa rihapet përkohësisht për ngarkimin
        if (r.status === 'fulfilled') await tx.update(documentRequests).set({ status: 'open' }).where(eq(documentRequests.id, r.id));
        kind = r.kind;
        period = r.period ?? period;
      }
      const [dup] = await tx.select({ id: clientDocuments.id, fileName: clientDocuments.fileName }).from(clientDocuments)
        .where(and(eq(clientDocuments.sha256, sha256), inArray(clientDocuments.status, ['new', 'processed']))).limit(1);
      if (dup) throw new BadRequestException(`Ky skedar është ngarkuar tashmë (${dup.fileName})`);
      const [d] = await tx.insert(clientDocuments).values({
        businessId: ctx.businessId, kind, period: period ? firstOfMonth(period) : null, note: meta.note, requestId: meta.requestId,
        fileName: name, mimeType: mime, size: file!.size, sha256, storageKey: key, uploadedBy: ctx.userId,
      }).returning();
      if (meta.requestId) await tx.update(documentRequests).set({ status: 'fulfilled' }).where(eq(documentRequests.id, meta.requestId));
      await this.audit(tx, ctx, 'upload', 'client_document', d.id, { fileName: name, size: file!.size, sha256, requestId: meta.requestId });
      return d;
    });
  }

  private async load(tx: Tx, id: string) {
    const [d] = await tx.select().from(clientDocuments).where(eq(clientDocuments.id, id)).for('update');
    if (!d) throw new NotFoundException('Dokumenti nuk u gjet');
    return d;
  }

  async file(ctx: BusinessContext, id: string) {
    const d = await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
    const body = await this.storage.get(d.storageKey).catch(() => { throw new NotFoundException('Skedari mungon në ruajtje'); });
    return { body, fileName: d.fileName, mimeType: d.mimeType };
  }

  /** Përpunimi: opsionalisht e lidh me dokumentin e krijuar (p.sh. faturën e blerjes) dhe ia bashkëngjit skedarin atij. */
  process(ctx: BusinessContext, id: string, input: z.infer<typeof ProcessSchema>) {
    if (input.entity) {
      const p = ATTACHMENT_ACCESS[input.entity].write;
      if (!ctx.permissions.includes(p)) throw new ForbiddenException(`Roli juaj nuk lejon ${PERMISSION_LABELS[p]}`);
    }
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const d = await this.load(tx, id);
      if (d.status !== 'new') throw new BadRequestException('Dokumenti është përpunuar tashmë');
      let attachmentId: string | null = null;
      if (input.entity && input.entityId) {
        const [a] = await tx.insert(attachments).values({
          businessId: ctx.businessId, entity: input.entity, entityId: input.entityId, fileName: d.fileName, mimeType: d.mimeType, size: d.size,
          sha256: d.sha256, storageKey: d.storageKey, uploadedBy: d.uploadedBy,
        }).returning({ id: attachments.id });
        attachmentId = a.id;
        await this.audit(tx, ctx, 'attach', input.entity, input.entityId, { attachmentId, fileName: d.fileName, sha256: d.sha256, clientDocumentId: id });
      }
      const [u] = await tx.update(clientDocuments).set({
        status: 'processed', processedBy: ctx.userId, response: input.note, linkedEntity: input.entity, linkedEntityId: input.entityId, attachmentId,
      }).where(eq(clientDocuments.id, id)).returning();
      await this.audit(tx, ctx, 'process', 'client_document', id, { entity: input.entity, entityId: input.entityId, note: input.note });
      return u;
    });
  }

  reject(ctx: BusinessContext, id: string, reason: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const d = await this.load(tx, id);
      if (d.status !== 'new') throw new BadRequestException('Dokumenti është përpunuar tashmë');
      const [u] = await tx.update(clientDocuments).set({ status: 'rejected', processedBy: ctx.userId, response: reason }).where(eq(clientDocuments.id, id)).returning();
      await this.reopenRequest(tx, d.requestId);
      await this.audit(tx, ctx, 'reject', 'client_document', id, { reason });
      return u;
    });
  }

  withdraw(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const d = await this.load(tx, id);
      if (d.uploadedBy !== ctx.userId) throw new ForbiddenException('Dokumentin e tërheq vetëm kush e ngarkoi');
      if (d.status !== 'new') throw new BadRequestException('Dokumenti është përpunuar tashmë; kontaktoni zyrën');
      const [u] = await tx.update(clientDocuments).set({ status: 'withdrawn', processedBy: ctx.userId }).where(eq(clientDocuments.id, id)).returning();
      await this.reopenRequest(tx, d.requestId);
      await this.audit(tx, ctx, 'withdraw', 'client_document', id, {});
      return u;
    });
  }

  /** Kërkesa rihapet kur nuk i mbetet asnjë dokument i ri ose i përpunuar. */
  private async reopenRequest(tx: Tx, requestId: string | null) {
    if (!requestId) return;
    const [r] = await tx.select({ status: documentRequests.status }).from(documentRequests).where(eq(documentRequests.id, requestId)).for('update');
    if (r?.status !== 'fulfilled') return;
    const [other] = await tx.select({ id: clientDocuments.id }).from(clientDocuments)
      .where(and(eq(clientDocuments.requestId, requestId), inArray(clientDocuments.status, ['new', 'processed']))).limit(1);
    if (!other) await tx.update(documentRequests).set({ status: 'open' }).where(eq(documentRequests.id, requestId));
  }

  private audit(tx: Tx, ctx: BusinessContext, action: string, entity: string, entityId: string, data: object) {
    return tx.execute(sql`insert into audit_log (business_id, user_id, action, entity, entity_id, data)
      values (${ctx.businessId}, ${ctx.userId}, ${action}, ${entity}, ${entityId}, ${JSON.stringify(data)}::jsonb)`);
  }
}

