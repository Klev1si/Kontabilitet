import { BadRequestException, Injectable } from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService } from '../db/db.service';
import { businesses, emailOutbox, reminderSettings, users } from '../db/schema';
import { safeFileName } from '../exports/table-doc';
import { Mailer, type Mail } from '../reminders/mailer';
import { RemindersService } from '../reminders/reminders.service';
import { creditNoteEmail } from '../reminders/templates';
import { renderCreditNotePdf } from './credit-note-pdf';
import { CreditNotesService } from './credit-notes.service';
import { SendInvoiceSchema } from './invoice-documents.service';
import { EInvoiceService } from '../einvoice/einvoice.service';

export { SendInvoiceSchema as SendCreditNoteSchema };

/** PDF-ja e notës së kreditit / kthimit të mallit dhe dërgimi i saj me email te partneri. */
@Injectable()
export class CreditNoteDocumentsService {
  constructor(
    private readonly dbs: DbService,
    private readonly notes: CreditNotesService,
    private readonly reminders: RemindersService,
    private readonly mailer: Mailer,
    private readonly einvoice: EInvoiceService,
  ) {}

  async pdf(ctx: BusinessContext, id: string) {
    const note = await this.notes.get(ctx, id);
    const business = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select({
        name: businesses.name, nui: businesses.nui, fiscalNumber: businesses.fiscalNumber, vatNumber: businesses.vatNumber,
        address: businesses.address, municipality: businesses.municipality,
      }).from(businesses).where(eq(businesses.id, ctx.businessId));
      return b;
    });
    const body = await renderCreditNotePdf({ business, note });
    return { body, fileName: `${safeFileName(`${note.kind === 'purchase' ? 'kthim' : 'note-krediti'}-${note.documentNumber}`)}.pdf`, note, business };
  }

  async send(ctx: BusinessContext, id: string, input: z.infer<typeof SendInvoiceSchema>) {
    const doc = await this.pdf(ctx, id);
    const n = doc.note;
    if (n.status !== 'issued') throw new BadRequestException('Dokumenti i anuluar nuk dërgohet');
    const to = input.to ?? n.partner.email;
    if (!to) throw new BadRequestException('Partneri nuk ka email: shkruani adresën');
    const prepared = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [s] = await tx.select({ replyTo: reminderSettings.replyTo }).from(reminderSettings).where(eq(reminderSettings.businessId, ctx.businessId));
      const sender = await this.reminders.sender(tx, ctx.businessId);
      const m = creditNoteEmail({
        partnerName: n.partner.name, title: n.title, number: n.documentNumber, invoiceNumber: n.invoice.number ?? '', issueDate: n.issueDate, total: n.total,
        message: input.message, sender: { ...sender, name: doc.business.name, nui: doc.business.nui, address: doc.business.address, municipality: doc.business.municipality },
      });
      const mail: Mail = { to, subject: m.subject, text: m.text, html: m.html, replyTo: s?.replyTo ?? null, fromName: doc.business.name };
      const [e] = await tx.insert(emailOutbox).values({
        businessId: ctx.businessId, kind: 'credit_note', creditNoteId: id, to, replyTo: mail.replyTo ?? null, subject: mail.subject, text: mail.text, html: mail.html, createdBy: ctx.userId,
      }).returning({ id: emailOutbox.id });
      await tx.execute(sql`
        insert into audit_log (business_id, user_id, action, entity, entity_id, data)
        values (${ctx.businessId}, ${ctx.userId}, 'email', 'credit_note', ${id}, ${JSON.stringify({ emailId: e.id, to })}::jsonb)`);
      return { id: e.id, mail };
    });
    const attachments = [{ filename: doc.fileName, content: doc.body, contentType: 'application/pdf' }];
    if (input.attachXml && n.kind === 'sales') {
      const x = await this.einvoice.creditNoteXml(ctx, id);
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
      .where(eq(emailOutbox.creditNoteId, id)).orderBy(desc(emailOutbox.createdAt)));
  }
}
