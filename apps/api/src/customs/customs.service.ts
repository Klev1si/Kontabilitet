import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, desc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { loadVatStatus, vatActiveOn } from '../common/vat-status';
import { DbService, type Tx } from '../db/db.service';
import { accounts, businesses, customsDeclarations, invoices, partners } from '../db/schema';
import {
  CONTROL_ACCOUNTS, CUSTOMS_PAYABLE, CUSTOMS_VAT_TOLERANCE, customsJournalLines, customsVatDifference, lineAccountAllowed,
} from '../invoices/invoice-math';
import { LedgerService } from '../ledger/ledger.service';

const amount = (label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.') || '0')
    .refine((v) => /^\d{1,14}(\.\d{1,2})?$/.test(v), `${label}: numër pozitiv me deri në 2 decimale`)
    .default('0');

export const CustomsSchema = z.object({
  number: z.string().trim().min(1, 'Shëno numrin e deklaratës').max(50),
  date: z.iso.date(),
  purchaseInvoiceId: z.uuid().optional().nullable(),
  customsValue: amount('Vlera doganore'),
  duty: amount('Dogana'),
  excise: amount('Akciza'),
  vatBase18: amount('Baza 18%'),
  vat18: amount('TVSH 18%'),
  vatBase8: amount('Baza 8%'),
  vat8: amount('TVSH 8%'),
  costAccountId: z.uuid(),
  creditAccountId: z.uuid(),
  notes: z.string().trim().max(2000).optional().nullable().transform((v) => v || null),
});
export type CustomsInput = z.infer<typeof CustomsSchema>;

export const ListCustomsSchema = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });

/** Nga paguhet dogana: arka/banka (11xx) ose detyrim ndaj doganës (2150). */
export function customsCreditAllowed(a: { code: string; type: string }) {
  return (a.type === 'asset' && /^11/.test(a.code)) || (a.type === 'liability' && a.code === CUSTOMS_PAYABLE);
}

@Injectable()
export class CustomsService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  list(ctx: BusinessContext, f: z.infer<typeof ListCustomsSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => {
      const conds = [];
      if (f.from) conds.push(gte(customsDeclarations.date, f.from));
      if (f.to) conds.push(lte(customsDeclarations.date, f.to));
      return tx
        .select({
          id: customsDeclarations.id, status: customsDeclarations.status, number: customsDeclarations.number, date: customsDeclarations.date,
          customsValue: customsDeclarations.customsValue, duty: customsDeclarations.duty, excise: customsDeclarations.excise,
          vatBase18: customsDeclarations.vatBase18, vat18: customsDeclarations.vat18,
          vatBase8: customsDeclarations.vatBase8, vat8: customsDeclarations.vat8, total: customsDeclarations.total,
          purchaseInvoiceId: customsDeclarations.purchaseInvoiceId, invoiceNumber: invoices.number, supplierName: partners.name,
          notes: customsDeclarations.notes, journalEntryId: customsDeclarations.journalEntryId,
          reversalEntryId: customsDeclarations.reversalEntryId,
        })
        .from(customsDeclarations)
        .leftJoin(invoices, eq(invoices.id, customsDeclarations.purchaseInvoiceId))
        .leftJoin(partners, eq(partners.id, invoices.partnerId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(customsDeclarations.date), desc(customsDeclarations.createdAt));
    });
  }

  create(ctx: BusinessContext, input: CustomsInput) {
    const vat = new Decimal(input.vat18).plus(input.vat8);
    const total = vat.plus(input.duty).plus(input.excise);
    if (total.lte(0)) throw new BadRequestException('Shëno TVSH-në, doganën ose akcizën e paguar');
    for (const rate of ['18', '8'] as const) {
      const base = rate === '18' ? input.vatBase18 : input.vatBase8;
      const v = rate === '18' ? input.vat18 : input.vat8;
      const d = customsVatDifference(base, v, rate);
      if (new Decimal(d.difference).gt(CUSTOMS_VAT_TOLERANCE)) {
        throw new BadRequestException(
          `TVSH ${rate}% (${v}) nuk përputhet me bazën ${base}: pritet rreth ${d.expected}. Kontrollo deklaratën.`,
        );
      }
    }

    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [dup] = await tx
        .select({ id: customsDeclarations.id })
        .from(customsDeclarations)
        .where(and(eq(customsDeclarations.number, input.number), ne(customsDeclarations.status, 'cancelled')));
      if (dup) throw new ConflictException(`Deklarata doganore nr. ${input.number} është regjistruar tashmë`);

      const accs = await tx
        .select({ id: accounts.id, code: accounts.code, type: accounts.type, isPostable: accounts.isPostable })
        .from(accounts)
        .where(inArray(accounts.id, [input.costAccountId, input.creditAccountId]));
      const cost = accs.find((a) => a.id === input.costAccountId);
      const credit = accs.find((a) => a.id === input.creditAccountId);
      if (!cost || !lineAccountAllowed('purchase', cost)) {
        throw new BadRequestException('Dogana dhe akciza hyjnë në stoqe, pajisje ose shpenzim');
      }
      if (!credit || !customsCreditAllowed(credit)) {
        throw new BadRequestException(`Pagesa e doganës: arka, banka ose ${CUSTOMS_PAYABLE} Detyrimet ndaj doganës`);
      }
      if (input.purchaseInvoiceId) {
        const [inv] = await tx.select({ kind: invoices.kind, status: invoices.status }).from(invoices).where(eq(invoices.id, input.purchaseInvoiceId));
        if (!inv || inv.kind !== 'purchase' || inv.status === 'cancelled') {
          throw new BadRequestException('Fatura e lidhur duhet të jetë faturë blerjeje e vlefshme');
        }
      }

      const vatDeductible = vatActiveOn(await loadVatStatus(tx, ctx.businessId), input.date);
      const [vatAcc] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, CONTROL_ACCOUNTS.vatDeductible));
      if (!vatAcc) throw new BadRequestException(`Mungon llogaria ${CONTROL_ACCOUNTS.vatDeductible} në planin kontabël`);

      const memo = `DUD ${input.number}`;
      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: input.date, description: `Deklaratë doganore nr. ${input.number}`, source: 'customs', post: true,
        lines: customsJournalLines({
          vatRegistered: vatDeductible, duty: input.duty, excise: input.excise, vat18: input.vat18, vat8: input.vat8,
          costAccountId: input.costAccountId, creditAccountId: input.creditAccountId, vatDeductibleId: vatAcc.id, memo,
        }),
      });
      const id = randomUUID();
      await tx.insert(customsDeclarations).values({
        id, businessId: ctx.businessId, ...input, purchaseInvoiceId: input.purchaseInvoiceId ?? null,
        total: total.toFixed(2), vatDeductible, journalEntryId: entryId, createdBy: ctx.userId,
      });
      await this.ledger.audit(tx, ctx, 'create', 'customs_declaration', id, input);
      return this.load(tx, id);
    });
  }

  cancel(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [d] = await tx.select().from(customsDeclarations).where(eq(customsDeclarations.id, id)).for('update');
      if (!d) throw new NotFoundException('Deklarata nuk u gjet');
      if (d.status !== 'posted') throw new BadRequestException('Deklarata është anuluar tashmë');
      if (date && date < d.date) throw new BadRequestException('Data e anulimit nuk mund të jetë para datës së deklaratës');
      const reversalId = await this.ledger.reverseInTx(tx, ctx, d.journalEntryId, date ?? d.date, `Anulim i deklaratës doganore nr. ${d.number}`);
      await tx.update(customsDeclarations).set({ status: 'cancelled', reversalEntryId: reversalId }).where(eq(customsDeclarations.id, id));
      await this.ledger.audit(tx, ctx, 'cancel', 'customs_declaration', id, { reversalEntryId: reversalId });
      return this.load(tx, id);
    });
  }

  private async load(tx: Tx, id: string) {
    const [d] = await tx.select().from(customsDeclarations).where(eq(customsDeclarations.id, id));
    if (!d) throw new NotFoundException('Deklarata nuk u gjet');
    return d;
  }
}
