import { BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../db/db.service';
import { accounts, invoicePayments } from '../db/schema';

// Both open-invoice queries use i for invoices and pt for partners.
export const farmerCandidate = sql`(i.kind = 'purchase' and not i.opening and i.wht_category is null
  and i.vat_total = 0 and pt.farmer_type = 'individual' and pt.country = 'XK'
  and pt.nui is null and pt.vat_number is null
  and exists (select 1 from businesses b where b.id = i.business_id and b.legal_form = 'bi'))`;

export const paymentNet = sql<string>`(${invoicePayments.amount} - coalesce(${invoicePayments.farmerTax}, 0))::numeric(18,2)::text`;

// Omitted for ordinary transactions, explicit null when the user confirms an exception.
type Allocation = { amount: string; farmerGross?: string | null };
export function settlement(a: Allocation) {
  const gross = new Decimal(a.farmerGross ?? a.amount);
  const tax = a.farmerGross == null ? null : gross.times('0.03').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (!gross.minus(tax ?? 0).equals(a.amount)) throw new BadRequestException('Neto nuk përputhet me këstin bruto minus tatimin 3%.');
  return { amount: gross.toFixed(2), farmerTax: tax?.toFixed(2) ?? null };
}

export async function postAllocation(tx: Tx, a: Allocation, inv: { farmerCandidate?: boolean; issueDate: string; number: string; remaining: string },
  date: string, journal: { accountId: string; debit: string; credit: string; memo?: string }[]) {
  if (!!inv.farmerCandidate !== (a.farmerGross !== undefined)) {
    throw new BadRequestException('Kontrollo profilin e fermerit dhe konfirmo trajtimin e tatimit për pagesën.');
  }
  const { amount, farmerTax } = settlement(a);
  if (new Decimal(amount).gt(inv.remaining)) throw new BadRequestException(`Fatura ${inv.number}: mbeten për pagesë vetëm ${inv.remaining}`);
  if (farmerTax !== null && date < inv.issueDate) throw new BadRequestException('Kontrollo datën e pagesës së fermerit para faturës.');
  if (farmerTax !== null && new Decimal(farmerTax).gt(0)) {
    const [account] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, '2330'));
    if (!account) throw new BadRequestException('Mungon llogaria 2330 për tatimin në burim.');
    journal.push({ accountId: account.id, debit: '0', credit: farmerTax, memo: 'Fermer 3% · ' + inv.number });
  }
  return new Decimal(amount);
}

export async function checkReversal(tx: Tx, source: 'bank' | 'cash', id: string, date: string) {
  const column = source === 'bank' ? invoicePayments.bankTransactionId : invoicePayments.cashDocumentId;
  const [conflict] = await tx.select({ id: invoicePayments.id }).from(invoicePayments)
    .where(sql`${column} = ${id} and ${invoicePayments.farmerTax} is not null
      and to_char(${invoicePayments.date}, 'YYYY-MM') <> ${date.slice(0, 7)}`).limit(1);
  if (conflict) {
    throw new BadRequestException('Për të ruajtur përputhjen me WR, anulo pagesën e fermerit brenda muajit të pagesës.');
  }
}
