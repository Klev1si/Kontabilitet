import { BadRequestException, Injectable } from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService } from '../db/db.service';
import { businesses, emailOutbox, reminderSettings, users } from '../db/schema';
import { Mailer, type Mail } from '../reminders/mailer';
import { RemindersService } from '../reminders/reminders.service';
import { invoiceEmail } from '../reminders/templates';
import { safeFileName } from '../exports/table-doc';
import { InvoicesService } from './invoices.service';
import { renderInvoicePdf } from './invoice-pdf';
import { EInvoiceService } from '../einvoice/einvoice.service';

export const SendInvoiceSchema = z.object({
  to: z.string().trim().max(200).nullish().transform((v) => v || null).pipe(z.email('Email i pavlefshëm').nullable()),
  message: z.string().trim().max(2000).nullish().transform((v) => v || null),
  /** E-fatura XML (UBL / EN 16931) bashkëngjitur me PDF-në */
  attachXml: z.boolean().default(true),
});

/** PDF-ja e faturës së shitjes dhe dërgimi i saj me email (me historik në email_outbox). */
@Injectable()
export class InvoiceDocumentsService {
  constructor(
    private readonly dbs: DbService,
    private readonly invoices: InvoicesService,
    private readonly reminders: RemindersService,
    private readonly mailer: Mailer,
    private readonly einvoice: EInvoiceService,
  ) {}

  async pdf(ctx: BusinessContext, id: string) {
    const inv = await this.invoices.get(ctx, id);
    if (inv.kind !== 'sales') throw new BadRequestException('PDF-ja krijohet vetëm për faturat e shitjes');
    const business = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select({
        name: businesses.name, nui: businesses.nui, fiscalNumber: businesses.fiscalNumber, vatNumber: businesses.vatNumber,
        vatRegistered: businesses.vatRegistered, address: businesses.address, municipality: businesses.municipality,
      }).from(businesses).where(eq(businesses.id, ctx.businessId));
      const s = await this.reminders.sender(tx, ctx.businessId);
      return { ...b, ibans: s.ibans, logo: s.logo, layout: s.layout, accent: s.accent, closing: s.closing };
    });
    const body = await renderInvoicePdf({ business, invoice: { ...inv, partner: inv.partner } });
    return { body, fileName: `${safeFileName(`fatura-${inv.number ?? 'draft'}`)}.pdf`, invoice: inv, business };
  }

  async send(ctx: BusinessContext, id: string, input: z.infer<typeof SendInvoiceSchema>) {
    const doc = await this.pdf(ctx, id);
    const inv = doc.invoice;
    if (inv.status !== 'issued') throw new BadRequestException('Dërgohen vetëm faturat e lëshuara');
    const to = input.to ?? inv.partner.email;
    if (!to) throw new BadRequestException('Klienti nuk ka email: shkruani adresën');
    const prepared = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [s] = await tx.select({ replyTo: reminderSettings.replyTo }).from(reminderSettings).where(eq(reminderSettings.businessId, ctx.businessId));
      const m = invoiceEmail({
        partnerName: inv.partner.name, number: inv.number!, issueDate: inv.issueDate, dueDate: inv.dueDate, total: inv.total, remaining: inv.remaining,
        message: input.message, sender: { name: doc.business.name, nui: doc.business.nui, address: doc.business.address, municipality: doc.business.municipality, ibans: doc.business.ibans },
      });
      const mail: Mail = { to, subject: m.subject, text: m.text, html: m.html, replyTo: s?.replyTo ?? null, fromName: doc.business.name };
      const [e] = await tx.insert(emailOutbox).values({
        businessId: ctx.businessId, kind: 'invoice', invoiceId: id, to, replyTo: mail.replyTo ?? null, subject: mail.subject, text: mail.text, html: mail.html, createdBy: ctx.userId,
      }).returning({ id: emailOutbox.id });
      await tx.execute(sqlAudit(ctx, e.id, id, to));
      return { id: e.id, mail };
    });
    const attachments = [{ filename: doc.fileName, content: doc.body, contentType: 'application/pdf' }];
    if (input.attachXml) {
      const x = await this.einvoice.invoiceXml(ctx, id);
      attachments.push({ filename: x.fileName, content: Buffer.from(x.xml, 'utf8'), contentType: 'application/xml' });
    }
    const r = await this.mailer.send({ ...prepared.mail, attachments });
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.reminders.mark(tx, prepared.id, r);
      const [e] = await tx.select({ id: emailOutbox.id, to: emailOutbox.to, subject: emailOutbox.subject, status: emailOutbox.status, error: emailOutbox.error })
        .from(emailOutbox).where(eq(emailOutbox.id, prepared.id));
      return e;
    });
  }

  history(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx
      .select({ id: emailOutbox.id, to: emailOutbox.to, subject: emailOutbox.subject, status: emailOutbox.status, error: emailOutbox.error,
        createdAt: emailOutbox.createdAt, sentAt: emailOutbox.sentAt, sentBy: users.fullName })
      .from(emailOutbox).leftJoin(users, eq(users.id, emailOutbox.createdBy))
      .where(eq(emailOutbox.invoiceId, id)).orderBy(desc(emailOutbox.createdAt)));
  }
}

const sqlAudit = (ctx: BusinessContext, emailId: string, invoiceId: string, to: string) => sql`
  insert into audit_log (business_id, user_id, action, entity, entity_id, data)
  values (${ctx.businessId}, ${ctx.userId}, 'email', 'invoice', ${invoiceId}, ${JSON.stringify({ emailId, to })}::jsonb)`;
