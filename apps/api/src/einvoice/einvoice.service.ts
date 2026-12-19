import { BadRequestException, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { BusinessContext } from '../businesses/business-access';
import { DbService } from '../db/db.service';
import { bankAccounts, businesses } from '../db/schema';
import { safeFileName } from '../exports/table-doc';
import { CreditNotesService } from '../invoices/credit-notes.service';
import { InvoicesService } from '../invoices/invoices.service';
import { CHANNELS } from './channels';
import { buildUbl, type UblDocument, type UblParty } from './ubl';

type PartnerRow = { name: string; nui: string | null; vatNumber: string | null; address: string | null; city: string | null; country: string | null; email: string | null };
const partyOf = (p: PartnerRow): UblParty => ({ name: p.name, nui: p.nui, vatNumber: p.vatNumber, address: p.address, city: p.city, country: p.country, email: p.email });

/** E-fatura (UBL 2.1 / EN 16931) e faturave dhe notave të kreditit të shitjes. */
@Injectable()
export class EInvoiceService {
  constructor(private readonly dbs: DbService, private readonly invoices: InvoicesService, private readonly creditNotes: CreditNotesService) {}

  channels() {
    return CHANNELS.map((c) => c.status());
  }

  private async seller(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select({
        name: businesses.name, nui: businesses.nui, vatNumber: businesses.vatNumber, vatRegistered: businesses.vatRegistered,
        address: businesses.address, municipality: businesses.municipality,
      }).from(businesses).where(eq(businesses.id, ctx.businessId));
      const [bank] = await tx.select({ iban: bankAccounts.iban }).from(bankAccounts).orderBy(bankAccounts.createdAt).limit(1);
      return {
        seller: { name: b.name, nui: b.nui, vatNumber: b.vatNumber, vatRegistered: b.vatRegistered, address: b.address, city: b.municipality, country: 'XK' },
        iban: bank?.iban ?? null,
      };
    });
  }

  async invoiceXml(ctx: BusinessContext, id: string) {
    const inv = await this.invoices.get(ctx, id);
    if (inv.kind !== 'sales') throw new BadRequestException('E-fatura krijohet për faturat e shitjes');
    if (inv.status !== 'issued' || !inv.number) throw new BadRequestException('E-fatura krijohet pasi fatura lëshohet');
    const { seller, iban } = await this.seller(ctx);
    const doc: UblDocument = {
      type: 'invoice', number: inv.number, issueDate: inv.issueDate, dueDate: inv.dueDate, currency: inv.currency, note: inv.notes,
      seller, buyer: partyOf(inv.partner), iban,
      lines: inv.lines.map((l) => ({
        id: String(l.lineNo), description: l.description, itemCode: l.itemCode, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice,
        net: l.net, vatRate: l.vatRate, vatExempt: l.vatExempt,
      })),
      subtotal: inv.subtotal, vatTotal: inv.vatTotal, total: inv.total,
    };
    return { xml: buildUbl(doc), fileName: `${safeFileName(`e-fatura-${inv.number}`)}.xml` };
  }

  async creditNoteXml(ctx: BusinessContext, id: string) {
    const n = await this.creditNotes.get(ctx, id);
    if (n.kind !== 'sales') throw new BadRequestException('E-fatura krijohet për notat e kreditit të shitjes');
    if (n.status !== 'issued') throw new BadRequestException('E-fatura krijohet pasi nota lëshohet');
    const { seller, iban } = await this.seller(ctx);
    const doc: UblDocument = {
      type: 'credit_note', number: n.number, issueDate: n.issueDate, dueDate: null, currency: 'EUR', note: n.reason,
      seller, buyer: partyOf(n.partner), iban: Number(n.refund) > 0 ? null : iban,
      billingReference: n.invoice.number ? { number: n.invoice.number, issueDate: n.invoice.issueDate } : null,
      lines: n.lines.map((l) => ({
        id: String(l.lineNo), description: l.description, itemCode: l.itemCode, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice,
        net: l.net, vatRate: l.vatRate, vatExempt: l.vatExempt,
      })),
      subtotal: n.subtotal, vatTotal: n.vatTotal, total: n.total,
    };
    return { xml: buildUbl(doc), fileName: `${safeFileName(`e-nota-${n.number}`)}.xml` };
  }
}
