import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { mentionsNumber } from './matcher';
import Decimal from 'decimal.js';
import { checkReversal, farmerCandidate, paymentNet, postAllocation, settlement } from '../common/farmer-payment';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, bankAccounts, bankImports, bankTransactions, invoicePayments, invoices, partners } from '../db/schema';
import { CONTROL_ACCOUNTS } from '../invoices/invoice-math';
import { LedgerService } from '../ledger/ledger.service';
import { StatementError, fingerprints, parseCamt053, parseCsv, parseMt940, type StatementRow } from './statement-parsers';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,14}(\.\d{1,2})?$/.test(v) && Number(v) > 0, 'Shuma duhet të jetë pozitive me deri në 2 decimale');

export const BankAccountSchema = z.object({
  name: z.string().trim().min(2).max(100),
  iban: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, '').toUpperCase())
    .refine((v) => v === '' || /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(v), 'IBAN i pavlefshëm')
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Nëse mungon: 1110 nëse është e lirë, përndryshe krijohet 1111, 1112, ... */
  ledgerAccountId: z.uuid().optional(),
});

const CsvMappingSchema = z.object({
  date: z.number().int().min(0),
  amount: z.number().int().min(0).optional(),
  debit: z.number().int().min(0).optional(),
  credit: z.number().int().min(0).optional(),
  description: z.array(z.number().int().min(0)).default([]),
  counterparty: z.number().int().min(0).optional(),
  reference: z.number().int().min(0).optional(),
});

export const ImportSchema = z.discriminatedUnion('format', [
  z.object({
    format: z.literal('csv'),
    fileName: z.string().max(200).optional(),
    content: z.string().min(1).max(5_000_000),
    delimiter: z.enum([';', ',', '\t', '|']).optional(),
    hasHeader: z.boolean().default(true),
    dateFormat: z.enum(['YYYY-MM-DD', 'DD.MM.YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY']),
    decimal: z.enum([',', '.']),
    mapping: CsvMappingSchema,
  }),
  z.object({
    format: z.literal('camt053'),
    fileName: z.string().max(200).optional(),
    content: z.string().min(1).max(5_000_000),
  }),
  z.object({
    format: z.literal('mt940'),
    fileName: z.string().max(200).optional(),
    content: z.string().min(1).max(5_000_000),
  }),
]);
export type ImportInput = z.infer<typeof ImportSchema>;

export const MatchSchema = z
  .object({
    allocations: z.array(z.object({ invoiceId: z.uuid(), amount: money, farmerGross: money.nullish() })).default([]),
    lines: z.array(z.object({ accountId: z.uuid(), amount: money, memo: z.string().trim().max(200).optional() })).default([]),
  })
  .refine((v) => v.allocations.length + v.lines.length > 0, 'Zgjidh të paktën një faturë ose llogari');
export type MatchInput = z.infer<typeof MatchSchema>;

export const ListTxSchema = z.object({
  bankAccountId: z.uuid().optional(),
  status: z.enum(['unmatched', 'matched', 'ignored']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

type OpenInvoice = { farmerCandidate?: boolean; id: string; partnerId?: string; kind: 'sales' | 'purchase'; number: string; issueDate: string; total: string; paid: string; remaining: string; partnerName: string; partnerNui: string | null };

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

/**
 * Sugjerimet e përputhjes: shuma e mbetur e njëjtë, numri i faturës në përshkrim/referencë,
 * emri ose NUI e partnerit. Kthen deri në 3 fatura me pikë >= 40.
 * Kur një pagesë mbyll disa fatura të të njëjtit partner (shuma = gjithë sa mbetet), ato sugjerohen
 * bashkë me `group: true`.
 */
export function suggest(tx: { amount: string; description: string; counterparty: string | null; reference: string | null }, open: OpenInvoice[]) {
  const amount = new Decimal(tx.amount);
  const kind = amount.gt(0) ? 'sales' : 'purchase';
  const hay = norm(`${tx.description} ${tx.reference ?? ''} ${tx.counterparty ?? ''}`);
  const abs = amount.abs();
  const candidates = open.filter((i) => i.kind === kind && new Decimal(i.remaining).gt(0));
  const partnerKey = (i: OpenInvoice) => i.partnerId ?? `${i.partnerName}|${i.partnerNui ?? ''}`;
  const byPartner = new Map<string, OpenInvoice[]>();
  for (const i of candidates) byPartner.set(partnerKey(i), [...(byPartner.get(partnerKey(i)) ?? []), i]);
  const grouped = new Set(
    [...byPartner.values()]
      .filter((g) => g.length >= 2 && g.reduce((s, i) => s.plus(i.remaining), new Decimal(0)).equals(abs))
      .flatMap((g) => g.map((i) => i.id)),
  );
  const scored = candidates
    .map((i) => {
      let score = 0;
      const reasons: string[] = [];
      const group = grouped.has(i.id);
      if (group) {
        score += 45;
        reasons.push('bashkë me faturat e tjera të partnerit');
      } else if (new Decimal(i.remaining).equals(abs)) {
        score += 50;
        reasons.push('shuma e mbetur');
      } else if (new Decimal(i.total).equals(abs)) {
        score += 30;
        reasons.push('totali');
      }
      const num = norm(i.number);
      if (num.length >= 3 && mentionsNumber([tx.description, tx.reference, tx.counterparty].join(' '), i.number)) {
        score += 40;
        reasons.push('numri i faturës');
      }
      if (i.partnerNui && hay.includes(i.partnerNui)) {
        score += 30;
        reasons.push('NUI');
      } else {
        const tokens = i.partnerName.split(/\s+/).map(norm).filter((t) => t.length >= 4 && !['shpk', 'llc', 'gmbh'].includes(t));
        if (tokens.some((t) => hay.includes(t))) {
          score += 20;
          reasons.push('emri i partnerit');
        }
      }
      return { invoiceId: i.id, number: i.number, partnerName: i.partnerName, remaining: i.remaining, score, reasons, group };
    })
    .filter((s) => s.score >= 40)
    .sort((a, b) => b.score - a.score || a.number.localeCompare(b.number));
  // Grupi del i plotë kur është sugjerimi më i mirë; përndryshe 3 të parat, pa grup.
  if (scored[0]?.group) {
    const key = partnerKey(candidates.find((i) => i.id === scored[0].invoiceId)!);
    return scored.filter((s) => s.group && partnerKey(candidates.find((i) => i.id === s.invoiceId)!) === key).slice(0, 20);
  }
  return scored.map((s) => ({ ...s, group: false })).slice(0, 3);
}

@Injectable()
export class BankService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  // ---------- Llogaritë bankare ----------

  listAccounts(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx.execute<{
        id: string; name: string; iban: string | null; currency: string; ledgerAccountId: string; ledgerCode: string;
        balance: string; unmatched: number; lastDate: string | null;
      }>(sql`
        select b.id, b.name, b.iban, b.currency, b.ledger_account_id as "ledgerAccountId", a.code as "ledgerCode",
               coalesce((select sum(l.debit - l.credit) from journal_lines l join journal_entries e on e.id = l.entry_id
                          where l.account_id = b.ledger_account_id and e.status = 'posted'), 0)::numeric(18,2)::text as balance,
               (select count(*)::int from bank_transactions t where t.bank_account_id = b.id and t.status = 'unmatched') as unmatched,
               (select max(t.date)::text from bank_transactions t where t.bank_account_id = b.id) as "lastDate"
          from bank_accounts b join accounts a on a.id = b.ledger_account_id
         order by b.name`);
      return r.rows;
    });
  }

  createAccount(ctx: BusinessContext, input: z.infer<typeof BankAccountSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      let ledgerAccountId = input.ledgerAccountId;
      if (!ledgerAccountId) {
        const used = new Set((await tx.select({ id: bankAccounts.ledgerAccountId }).from(bankAccounts)).map((r) => r.id));
        const bankish = await tx.select().from(accounts).where(sql`${accounts.code} like '111%'`).orderBy(asc(accounts.code));
        const free1110 = bankish.find((a) => a.code === '1110' && !used.has(a.id));
        if (free1110) ledgerAccountId = free1110.id;
        else {
          const codes = new Set(bankish.map((a) => a.code));
          const code = ['1111', '1112', '1113', '1114', '1115', '1116', '1117', '1118', '1119'].find((c) => !codes.has(c));
          if (!code) throw new BadRequestException('Nuk ka kod të lirë 1111–1119; zgjidh vetë llogarinë në planin kontabël');
          ledgerAccountId = randomUUID();
          await tx.insert(accounts).values({
            id: ledgerAccountId, businessId: ctx.businessId, code, name: `Banka · ${input.name}`, type: 'asset', parentCode: '1',
          });
        }
      }
      const id = randomUUID();
      await tx.insert(bankAccounts).values({ id, businessId: ctx.businessId, name: input.name, iban: input.iban, ledgerAccountId });
      await this.ledger.audit(tx, ctx, 'create', 'bank_account', id, input);
      const [b] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, id));
      return b;
    });
  }

  // ---------- Importi ----------

  importStatement(ctx: BusinessContext, bankAccountId: string, input: ImportInput) {
    let rows: StatementRow[];
    let iban: string | null = null;
    try {
      if (input.format === 'csv') {
        rows = parseCsv(input.content, input);
      } else if (input.format === 'mt940') {
        ({ iban, rows } = parseMt940(input.content));
      } else {
        ({ iban, rows } = parseCamt053(input.content));
      }
    } catch (e) {
      if (e instanceof StatementError) throw new BadRequestException(e.message);
      throw e;
    }
    if (!rows.length) throw new BadRequestException('Ekstrakti nuk ka transaksione');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [acc] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, bankAccountId));
      if (!acc) throw new NotFoundException('Llogaria bankare nuk u gjet');
      if (iban && acc.iban && iban !== acc.iban) {
        throw new BadRequestException(`Ekstrakti është për ${iban}, kurse llogaria e zgjedhur ka IBAN ${acc.iban}`);
      }
      return this.storeRows(tx, ctx, bankAccountId, rows, { fileName: input.fileName ?? null, format: input.format });
    });
  }

  /**
   * Ruan rreshtat e ekstraktit si një import: rreshtat që janë importuar më parë (e njëjta gjurmë) anashkalohen.
   * E përdorin edhe importi i skedarëve, edhe sinkronizimi me bankën.
   */
  async storeRows(tx: Tx, ctx: BusinessContext, bankAccountId: string, rows: StatementRow[], meta: { fileName: string | null; format: string }) {
    const prints = fingerprints(rows);
    const importId = randomUUID();
    await tx.insert(bankImports).values({
      id: importId, businessId: ctx.businessId, bankAccountId, fileName: meta.fileName, format: meta.format, imported: 0, skipped: 0, createdBy: ctx.userId,
    });
    const inserted = rows.length ? await tx
      .insert(bankTransactions)
      .values(rows.map((r, i) => ({
        businessId: ctx.businessId, bankAccountId, importId, date: r.date, amount: r.amount, description: r.description,
        counterparty: r.counterparty, reference: r.reference, fingerprint: prints[i],
      })))
      .onConflictDoNothing({ target: [bankTransactions.bankAccountId, bankTransactions.fingerprint] })
      .returning({ id: bankTransactions.id }) : [];
    const imported = inserted.length;
    const skipped = rows.length - imported;
    await tx.update(bankImports).set({ imported, skipped }).where(eq(bankImports.id, importId));
    await this.ledger.audit(tx, ctx, 'import', 'bank_statement', importId, { fileName: meta.fileName, format: meta.format, imported, skipped });
    const dates = rows.map((r) => r.date).sort();
    return { importId, imported, skipped, from: dates[0] ?? null, to: dates.at(-1) ?? null };
  }

  // ---------- Transaksionet ----------

  listTransactions(ctx: BusinessContext, f: z.infer<typeof ListTxSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const conds = [];
      if (f.bankAccountId) conds.push(eq(bankTransactions.bankAccountId, f.bankAccountId));
      if (f.status) conds.push(eq(bankTransactions.status, f.status));
      if (f.from) conds.push(gte(bankTransactions.date, f.from));
      if (f.to) conds.push(lte(bankTransactions.date, f.to));
      const rows = await tx
        .select()
        .from(bankTransactions)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(bankTransactions.date), desc(bankTransactions.createdAt))
        .limit(1000);

      const ids = rows.map((r) => r.id);
      const pays = ids.length
        ? await tx
            .select({ txId: invoicePayments.bankTransactionId, invoiceId: invoicePayments.invoiceId, amount: paymentNet, number: invoices.number, kind: invoices.kind })
            .from(invoicePayments)
            .innerJoin(invoices, eq(invoices.id, invoicePayments.invoiceId))
            .where(inArray(invoicePayments.bankTransactionId, ids))
        : [];
      const open = rows.some((r) => r.status === 'unmatched') ? await this.openInvoices(tx) : [];
      return rows.map((r) => ({
        ...r,
        payments: pays.filter((p) => p.txId === r.id).map(({ txId: _t, ...p }) => p),
        suggestions: r.status === 'unmatched' ? suggest(r, open) : [],
      }));
    });
  }

  /** Faturat e lëshuara që nuk janë paguar plotësisht. */
  openInvoices(tx: Tx, kind?: 'sales' | 'purchase') {
    return tx
      .execute<OpenInvoice>(sql`
        select i.id, i.partner_id as "partnerId", i.kind, i.number, i.issue_date::text as "issueDate", i.total::text as total,
               coalesce(p.paid, 0)::numeric(18,2)::text as paid, (i.total - coalesce(p.paid, 0))::numeric(18,2)::text as remaining,
               ${farmerCandidate} as "farmerCandidate", pt.name as "partnerName", pt.nui as "partnerNui"
          from invoices i
          join partners pt on pt.id = i.partner_id
          left join (select invoice_id, sum(amount) as paid from invoice_payments group by invoice_id) p on p.invoice_id = i.id
         where i.status = 'issued' and i.total > coalesce(p.paid, 0)
           and (${kind ?? null}::text is null or i.kind::text = ${kind ?? null})
         order by i.issue_date, i.number`)
      .then((r) => r.rows);
  }

  listOpenInvoices(ctx: BusinessContext, kind?: 'sales' | 'purchase') {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.openInvoices(tx, kind));
  }

  /**
   * Përputhja: poston regjistrimin bankar dhe lidh pagesat me faturat.
   *  Hyrje:  Dt banka / Kr 1200 Klientët (fatura shitjeje) ose Kr llogaria e zgjedhur
   *  Dalje:  Dt 2100 Furnitorët (fatura blerjeje) ose Dt llogaria e zgjedhur / Kr banka
   */
  match(ctx: BusinessContext, id: string, input: MatchInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [t] = await tx.select().from(bankTransactions).where(eq(bankTransactions.id, id)).for('update');
      if (!t) throw new NotFoundException('Transaksioni nuk u gjet');
      if (t.status !== 'unmatched') throw new BadRequestException('Transaksioni është përputhur ose shpërfillur tashmë');
      const amount = new Decimal(t.amount);
      const inflow = amount.gt(0);

      const sum = [...input.allocations, ...input.lines].reduce((s, x) => s.plus(x.amount), new Decimal(0));
      if (!sum.equals(amount.abs())) {
        throw new BadRequestException(`Shuma e përputhjes (${sum.toFixed(2)}) duhet të jetë sa transaksioni (${amount.abs().toFixed(2)})`);
      }

      const [bank] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, t.bankAccountId));
      const control = await this.control(tx);
      const open = new Map((await this.openInvoices(tx)).map((i) => [i.id, i]));
      const seen = new Set<string>();
      const journal: { accountId: string; debit: string; credit: string; memo?: string }[] = [];
      const side = (d: Decimal, toDebit: boolean) => (toDebit ? { debit: d.toFixed(2), credit: '0' } : { debit: '0', credit: d.toFixed(2) });

      journal.push({ accountId: bank.ledgerAccountId, ...side(amount.abs(), inflow), memo: t.counterparty ?? undefined });
      for (const a of input.allocations) {
        if (seen.has(a.invoiceId)) throw new BadRequestException('E njëjta faturë është zgjedhur dy herë');
        seen.add(a.invoiceId);
        const inv = open.get(a.invoiceId);
        if (!inv) throw new BadRequestException('Fatura nuk u gjet ose është paguar plotësisht');
        if ((inv.kind === 'sales') !== inflow) {
          throw new BadRequestException(`Fatura ${inv.number}: ${inflow ? 'hyrja paguan fatura shitjeje' : 'dalja paguan fatura blerjeje'}`);
        }
        if (new Decimal(a.amount).gt(inv.remaining)) {
          throw new BadRequestException(`Fatura ${inv.number}: mbeten për pagesë vetëm ${inv.remaining}`);
        }
        journal.push({
          accountId: inv.kind === 'sales' ? control.receivables : control.payables,
          ...side(await postAllocation(tx, a, inv, t.date, journal), !inflow),
          memo: `Fatura ${inv.number} · ${inv.partnerName}`,
        });
      }
      if (input.lines.length) {
        const accs = await tx.select().from(accounts).where(inArray(accounts.id, input.lines.map((l) => l.accountId)));
        for (const l of input.lines) {
          const a = accs.find((x) => x.id === l.accountId);
          if (!a) throw new BadRequestException('Llogaria nuk u gjet');
          if (a.id === bank.ledgerAccountId) throw new BadRequestException('Zgjidh një llogari tjetër nga ajo e kësaj banke');
          journal.push({ accountId: a.id, ...side(new Decimal(l.amount), !inflow), memo: l.memo ?? t.description.slice(0, 200) });
        }
      }

      const who = t.counterparty || t.description.slice(0, 80) || 'banka';
      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: t.date, description: `${inflow ? 'Arkëtim' : 'Pagesë'} me bankë (${bank.name}) · ${who}`, source: 'bank', post: true, lines: journal,
      });
      await tx.update(bankTransactions).set({ status: 'matched', journalEntryId: entryId }).where(eq(bankTransactions.id, id));
      if (input.allocations.length) {
        await tx.insert(invoicePayments).values(input.allocations.map((a) => ({
          businessId: ctx.businessId, invoiceId: a.invoiceId, bankTransactionId: id, ...settlement(a), date: t.date,
        })));
      }
      await this.ledger.audit(tx, ctx, 'match', 'bank_transaction', id, { ...input, journalEntryId: entryId });
      return this.loadTx(tx, id);
    });
  }

  /** Heq përputhjen: stornon regjistrimin dhe pagesat e faturave. */
  unmatch(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [t] = await tx.select().from(bankTransactions).where(eq(bankTransactions.id, id)).for('update');
      if (!t) throw new NotFoundException('Transaksioni nuk u gjet');
      if (t.status !== 'matched' || !t.journalEntryId) throw new BadRequestException('Transaksioni nuk është i përputhur');
      if (date && date < t.date) throw new BadRequestException('Data e stornos nuk mund të jetë para datës së transaksionit');
      await checkReversal(tx, 'bank', id, date ?? t.date);
      const reversalId = await this.ledger.reverseInTx(tx, ctx, t.journalEntryId, date ?? t.date, `Heqje e përputhjes bankare: ${t.counterparty ?? t.description.slice(0, 80)}`);
      await tx.delete(invoicePayments).where(eq(invoicePayments.bankTransactionId, id));
      await tx.update(bankTransactions).set({ status: 'unmatched', journalEntryId: null }).where(eq(bankTransactions.id, id));
      await this.ledger.audit(tx, ctx, 'unmatch', 'bank_transaction', id, { reversedEntryId: t.journalEntryId, reversalId });
      return this.loadTx(tx, id);
    });
  }

  /** P.sh. transferi mes dy llogarive të biznesit, i regjistruar tashmë nga ana tjetër. */
  setIgnored(ctx: BusinessContext, id: string, ignored: boolean, note?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [t] = await tx.select().from(bankTransactions).where(eq(bankTransactions.id, id)).for('update');
      if (!t) throw new NotFoundException('Transaksioni nuk u gjet');
      if (t.status === 'matched') throw new BadRequestException('Hiq përputhjen para se ta shpërfillësh');
      if (ignored && !note) throw new BadRequestException('Shëno arsyen');
      await tx.update(bankTransactions).set({ status: ignored ? 'ignored' : 'unmatched', note: ignored ? note : null }).where(eq(bankTransactions.id, id));
      await this.ledger.audit(tx, ctx, ignored ? 'ignore' : 'unignore', 'bank_transaction', id, { note });
      return this.loadTx(tx, id);
    });
  }

  private async control(tx: Tx) {
    const rows = await tx.select({ id: accounts.id, code: accounts.code }).from(accounts)
      .where(inArray(accounts.code, [CONTROL_ACCOUNTS.receivables, CONTROL_ACCOUNTS.payables]));
    const r = rows.find((x) => x.code === CONTROL_ACCOUNTS.receivables)?.id;
    const p = rows.find((x) => x.code === CONTROL_ACCOUNTS.payables)?.id;
    if (!r || !p) throw new BadRequestException('Mungojnë llogaritë 1200 ose 2100 në planin kontabël');
    return { receivables: r, payables: p };
  }

  private async loadTx(tx: Tx, id: string) {
    const [t] = await tx.select().from(bankTransactions).where(eq(bankTransactions.id, id));
    const payments = await tx
      .select({ invoiceId: invoicePayments.invoiceId, amount: paymentNet, number: invoices.number, kind: invoices.kind, partnerName: partners.name })
      .from(invoicePayments)
      .innerJoin(invoices, eq(invoices.id, invoicePayments.invoiceId))
      .innerJoin(partners, eq(partners.id, invoices.partnerId))
      .where(eq(invoicePayments.bankTransactionId, id));
    return { ...t, payments };
  }
}
