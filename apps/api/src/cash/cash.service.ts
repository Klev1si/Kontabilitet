import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { checkReversal, farmerCandidate, paymentNet, postAllocation, settlement } from '../common/farmer-payment';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, bankAccounts, cashDocuments, cashRegisters, invoicePayments, invoices, partners } from '../db/schema';
import { cashLimitOn, fmtEur } from '../common/cash-limit';
import { CONTROL_ACCOUNTS } from '../invoices/invoice-math';
import { LedgerService } from '../ledger/ledger.service';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,14}(\.\d{1,2})?$/.test(v) && Number(v) > 0, 'Shuma duhet të jetë pozitive me deri në 2 decimale');

export const RegisterSchema = z.object({ name: z.string().trim().min(2, 'Shëno emrin e arkës').max(80) });

export const CashDocSchema = z
  .object({
    farmerRequestId: z.uuid().optional(),
    cashRegisterId: z.uuid(),
    kind: z.enum(['receipt', 'payment']),
    date: z.iso.date(),
    partnerId: z.uuid().nullish().transform((v) => v ?? null),
    person: z.string().trim().max(120).nullish().transform((v) => v || null),
    description: z.string().trim().min(2, 'Shëno përshkrimin').max(300),
    allocations: z.array(z.object({ invoiceId: z.uuid(), amount: money, farmerGross: money.nullish() })).max(100).default([]),
    lines: z.array(z.object({ accountId: z.uuid(), amount: money, memo: z.string().trim().max(200).optional() })).max(50).default([]),
  })
  .refine((v) => v.allocations.length + v.lines.length > 0, 'Zgjidh të paktën një faturë ose llogari');
export type CashDocInput = z.infer<typeof CashDocSchema>;

export const ListDocsSchema = z.object({
  cashRegisterId: z.uuid().optional(),
  kind: z.enum(['receipt', 'payment']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export const BookSchema = z.object({ from: z.iso.date(), to: z.iso.date() });

export const DepositSchema = z.object({
  date: z.iso.date(),
  amount: money,
  /** Banka ku derdhen paratë (vetëm për përshkrimin; përputhja bëhet nga ekstrakti) */
  bankAccountId: z.uuid().nullish().transform((v) => v ?? null),
  reference: z.string().trim().max(80).nullish().transform((v) => v || null),
});
export type DepositInput = z.infer<typeof DepositSchema>;

/** Paratë e derdhura nga arka që ende nuk kanë dalë në ekstraktin e bankës. */
export const TRANSIT_ACCOUNT = '1190';

/** Llogaritë që nuk prekën me mandat: arka/banka (transferet bëhen nga Banka), klientët/furnitorët pa faturë dhe TVSH. */
const BLOCKED = new Set<string>([CONTROL_ACCOUNTS.receivables, CONTROL_ACCOUNTS.payables, CONTROL_ACCOUNTS.vatDeductible, CONTROL_ACCOUNTS.vatPayable]);
export const cashLineAllowed = (a: { code: string; isPostable: boolean; isActive: boolean }) =>
  a.isPostable && a.isActive && !a.code.startsWith('11') && !BLOCKED.has(a.code);

const D = (v: string | number) => new Decimal(v);

@Injectable()
export class CashService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  // ---------- Arkat ----------

  listRegisters(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx.execute<{ id: string; name: string; ledgerAccountId: string; ledgerCode: string; balance: string; lastDate: string | null }>(sql`
        select c.id, c.name, c.ledger_account_id as "ledgerAccountId", a.code as "ledgerCode",
               coalesce((select sum(l.debit - l.credit) from journal_lines l join journal_entries e on e.id = l.entry_id
                          where l.account_id = c.ledger_account_id and e.status = 'posted'), 0)::numeric(18,2)::text as balance,
               (select max(d.date)::text from cash_documents d where d.cash_register_id = c.id) as "lastDate"
          from cash_registers c join accounts a on a.id = c.ledger_account_id
         order by a.code`);
      return r.rows;
    });
  }

  /** E para merr 1100; të tjerat 1101–1109 ("Arka · emri"). */
  createRegister(ctx: BusinessContext, input: z.infer<typeof RegisterSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, tx => this.createRegisterTx(tx,ctx,input));
  }

  async createRegisterTx(tx:Tx,ctx:BusinessContext,input:z.infer<typeof RegisterSchema>){
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('register:' || ${ctx.businessId}))`);
      const used = new Set((await tx.select({ id: cashRegisters.ledgerAccountId }).from(cashRegisters)).map((r) => r.id));
      const cashish = await tx.select().from(accounts).where(sql`${accounts.code} like '110%'`).orderBy(asc(accounts.code));
      let ledgerAccountId = cashish.find((a) => a.code === '1100' && !used.has(a.id) && a.isPostable)?.id;
      if (!ledgerAccountId) {
        const codes = new Set(cashish.map((a) => a.code));
        const code = ['1101', '1102', '1103', '1104', '1105', '1106', '1107', '1108', '1109'].find((c) => !codes.has(c));
        if (!code) throw new BadRequestException('Nuk ka kod të lirë 1101–1109 për arkë të re');
        ledgerAccountId = randomUUID();
        await tx.insert(accounts).values({ id: ledgerAccountId, businessId: ctx.businessId, code, name: `Arka · ${input.name}`, type: 'asset', parentCode: '1' });
      }
      const id = randomUUID();
      await tx.insert(cashRegisters).values({ id, businessId: ctx.businessId, name: input.name, ledgerAccountId });
      await this.ledger.audit(tx, ctx, 'create', 'cash_register', id, input);
      const [c] = await tx.select().from(cashRegisters).where(eq(cashRegisters.id, id));
      return c;
  }

  // ---------- Mandatet ----------

  list(ctx: BusinessContext, f: z.infer<typeof ListDocsSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const conds = [];
      if (f.cashRegisterId) conds.push(eq(cashDocuments.cashRegisterId, f.cashRegisterId));
      if (f.kind) conds.push(eq(cashDocuments.kind, f.kind));
      if (f.from) conds.push(gte(cashDocuments.date, f.from));
      if (f.to) conds.push(lte(cashDocuments.date, f.to));
      return tx
        .select({
          id: cashDocuments.id, cashRegisterId: cashDocuments.cashRegisterId, kind: cashDocuments.kind, status: cashDocuments.status,
          number: cashDocuments.number, date: cashDocuments.date, partnerId: cashDocuments.partnerId, partnerName: partners.name,
          person: cashDocuments.person, description: cashDocuments.description, amount: cashDocuments.amount,
          invoices: sql<string | null>`(select string_agg(i.number, ', ' order by i.number) from invoice_payments p join invoices i on i.id = p.invoice_id where p.cash_document_id = ${cashDocuments.id})`,
        })
        .from(cashDocuments)
        .leftJoin(partners, eq(partners.id, cashDocuments.partnerId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(cashDocuments.date), desc(cashDocuments.createdAt))
        .limit(1000);
    });
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
  }

  create(ctx: BusinessContext, input: CashDocInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [reg] = await tx.select().from(cashRegisters).where(eq(cashRegisters.id, input.cashRegisterId));
      if (!reg) throw new NotFoundException('Arka nuk u gjet');
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`cash:${reg.id}`}))`);
      const receipt = input.kind === 'receipt';
      if (input.allocations.some(a => a.farmerGross != null)) {
        if (!input.farmerRequestId) throw new BadRequestException('Mungon identifikuesi i pagesës së fermerit.');
        const [previous] = await tx.select({ id: cashDocuments.id }).from(cashDocuments)
          .where(eq(cashDocuments.farmerRequestId, input.farmerRequestId));
        if (previous) throw new BadRequestException('Ky mandat është ruajtur tashmë. Kontrollo arkën para një pagese tjetër.');
      }
      const side = (d: Decimal, toDebit: boolean) => (toDebit ? { debit: d.toFixed(2), credit: '0' } : { debit: '0', credit: d.toFixed(2) });
      const amount = [...input.allocations, ...input.lines].reduce((s, x) => s.plus(x.amount), D(0));

      const journal: { accountId: string; debit: string; credit: string; memo?: string }[] = [];
      let partnerId = input.partnerId;
      if (input.allocations.length) {
        const open = await this.openInvoices(tx, input.allocations.map((a) => a.invoiceId));
        const byId = new Map(open.map((i) => [i.id, i]));
        const control = Object.fromEntries(
          (await tx.select({ id: accounts.id, code: accounts.code }).from(accounts)
            .where(inArray(accounts.code, [CONTROL_ACCOUNTS.receivables, CONTROL_ACCOUNTS.payables]))).map((a) => [a.code, a.id]),
        );
        const seen = new Set<string>();
        for (const a of input.allocations) {
          if (seen.has(a.invoiceId)) throw new BadRequestException('E njëjta faturë është zgjedhur dy herë');
          seen.add(a.invoiceId);
          const inv = byId.get(a.invoiceId);
          if (!inv) throw new BadRequestException('Fatura nuk u gjet ose është paguar plotësisht');
          if ((inv.kind === 'sales') !== receipt) {
            throw new BadRequestException(`Fatura ${inv.number}: ${receipt ? 'mandati i arkëtimit paguan fatura shitjeje' : 'mandati i pagesës paguan fatura blerjeje'}`);
          }
          if (D(a.amount).gt(inv.remaining)) throw new BadRequestException(`Fatura ${inv.number}: mbeten për pagesë vetëm ${inv.remaining}`);
          if (partnerId && inv.partnerId !== partnerId) throw new BadRequestException(`Fatura ${inv.number} është e një partneri tjetër`);
          journal.push({
            accountId: control[inv.kind === 'sales' ? CONTROL_ACCOUNTS.receivables : CONTROL_ACCOUNTS.payables],
            ...side(await postAllocation(tx, a, inv, input.date, journal), !receipt), memo: `Fatura ${inv.number} · ${inv.partnerName}`,
          });
        }
        const owners = new Set(open.filter((i) => seen.has(i.id)).map((i) => i.partnerId));
        if (!partnerId && owners.size === 1) partnerId = [...owners][0];
      }
      if (input.lines.length) {
        const accs = await tx.select().from(accounts).where(inArray(accounts.id, input.lines.map((l) => l.accountId)));
        for (const l of input.lines) {
          const a = accs.find((x) => x.id === l.accountId);
          if (!a) throw new BadRequestException('Llogaria nuk u gjet');
          if (!cashLineAllowed(a)) {
            throw new BadRequestException(a.code.startsWith('11')
              ? `${a.code}: transferet arkë ↔ bankë regjistrohen te Banka, nga ekstrakti`
              : `${a.code} ${a.name}: nuk përdoret në mandat (klientët/furnitorët me faturë, TVSH me deklaratë)`);
          }
          journal.push({ accountId: a.id, ...side(D(l.amount), !receipt), memo: l.memo || input.description.slice(0, 200) });
        }
      }
      if (partnerId) await this.assertCashLimit(tx, partnerId, input.kind, input.date, amount, input.allocations);
      journal.unshift({ accountId: reg.ledgerAccountId, ...side(amount, receipt), memo: input.person ?? undefined });

      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: input.date, description: `${receipt ? 'Arkëtim' : 'Pagesë'} me arkë (${reg.name}) · ${input.description}`.slice(0, 300),
        source: 'cash', post: true, lines: journal,
      });
      const id = randomUUID();
      await tx.insert(cashDocuments).values({
        farmerRequestId: input.farmerRequestId,
        id, businessId: ctx.businessId, cashRegisterId: reg.id, kind: input.kind, date: input.date, partnerId, person: input.person,
        description: input.description, amount: amount.toFixed(2), journalEntryId: entryId, createdBy: ctx.userId,
      });
      if (input.allocations.length) {
        await tx.insert(invoicePayments).values(input.allocations.map((a) => ({
          businessId: ctx.businessId, invoiceId: a.invoiceId, cashDocumentId: id, ...settlement(a), date: input.date,
        })));
      }
      if (!receipt) await this.assertNotNegative(tx, reg.ledgerAccountId, input.date);
      // Numri jepet nga baza; e lexojmë për regjistrimin dhe auditimin.
      const [doc] = await tx.select({ number: cashDocuments.number }).from(cashDocuments).where(eq(cashDocuments.id, id));
      await this.ledger.audit(tx, ctx, 'create', 'cash_document', id, { ...input, number: doc.number, journalEntryId: entryId });
      return this.load(tx, id);
    });
  }

  /**
   * Derdhja në bankë: Dt 1190 Para në tranzit / Kr arka. Kur paratë dalin në ekstrakt, lëvizja e bankës
   * përputhet me 1190 dhe llogaria mbyllet; saldoja e mbetur te 1190 tregon derdhjet që ende s'kanë arritur.
   */
  depositBanks(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select({ id: bankAccounts.id, name: bankAccounts.name }).from(bankAccounts).orderBy(asc(bankAccounts.name)));
  }

  deposit(ctx: BusinessContext, registerId: string, input: DepositInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [reg] = await tx.select().from(cashRegisters).where(eq(cashRegisters.id, registerId));
      if (!reg) throw new NotFoundException('Arka nuk u gjet');
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`cash:${reg.id}`}))`);
      let bankName: string | null = null;
      if (input.bankAccountId) {
        const [b] = await tx.select({ name: bankAccounts.name }).from(bankAccounts).where(eq(bankAccounts.id, input.bankAccountId));
        if (!b) throw new NotFoundException('Llogaria bankare nuk u gjet');
        bankName = b.name;
      }
      let [transit] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, TRANSIT_ACCOUNT));
      if (!transit) {
        [transit] = await tx.insert(accounts).values({
          businessId: ctx.businessId, code: TRANSIT_ACCOUNT, name: 'Para në tranzit (derdhje nga arka në bankë)', type: 'asset', parentCode: '1',
        }).returning({ id: accounts.id });
      }
      const amount = D(input.amount).toFixed(2);
      const description = `Derdhje në bankë${bankName ? ` (${bankName})` : ''}${input.reference ? ` · fletëderdhja ${input.reference}` : ''}`;
      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: input.date, description: `${description} nga arka ${reg.name}`.slice(0, 300), source: 'cash', post: true,
        lines: [
          { accountId: transit.id, debit: amount, credit: '0', memo: description },
          { accountId: reg.ledgerAccountId, debit: '0', credit: amount },
        ],
      });
      const id = randomUUID();
      await tx.insert(cashDocuments).values({
        id, businessId: ctx.businessId, cashRegisterId: reg.id, kind: 'payment', date: input.date, partnerId: null, person: null,
        description, amount, journalEntryId: entryId, createdBy: ctx.userId,
      });
      await this.assertNotNegative(tx, reg.ledgerAccountId, input.date);
      await this.ledger.audit(tx, ctx, 'deposit', 'cash_document', id, { ...input, journalEntryId: entryId });
      return this.load(tx, id);
    });
  }

  /**
   * Kufiri i parave në dorë me një partner (biznes ose individ): mandati vetë, mandatet e së njëjtës ditë
   * me të njëjtin partner, dhe pagesat me arkë të së njëjtës faturë (ndarja e pagesës për ta shmangur kufirin).
   */
  private async assertCashLimit(tx: Tx, partnerId: string, kind: 'receipt' | 'payment', date: string, amount: Decimal, allocations: { invoiceId: string; amount: string }[]) {
    const limit = cashLimitOn(date);
    if (!limit) return;
    const max = D(limit.amount);
    const why = `Pagesat me para në dorë mbi ${fmtEur(max)} me një partner nuk lejohen (${limit.basis}); paguaj përmes bankës.`;
    if (amount.gt(max)) throw new BadRequestException(`${why} Ky mandat është ${fmtEur(amount)}.`);
    const [{ sameDay }] = (await tx.execute<{ sameDay: string }>(sql`
      select coalesce(sum(amount), 0)::text as "sameDay" from cash_documents
       where partner_id = ${partnerId} and kind = ${kind} and date = ${date} and status = 'posted'`)).rows;
    if (D(sameDay).plus(amount).gt(max)) {
      throw new BadRequestException(`${why} Me këtë partner këtë ditë janë ${kind === 'receipt' ? 'arkëtuar' : 'paguar'} tashmë ${fmtEur(sameDay)} me arkë.`);
    }
    if (!allocations.length) return;
    const prior = (await tx.execute<{ invoiceId: string; number: string; cash: string }>(sql`
      select i.id as "invoiceId", i.number, coalesce(sum(p.amount - coalesce(p.farmer_tax,0)) filter (where p.cash_document_id is not null), 0)::text as cash
        from invoices i left join invoice_payments p on p.invoice_id = i.id
       where i.id in (${sql.join(allocations.map((a) => sql`${a.invoiceId}`), sql`, `)})
       group by i.id, i.number`)).rows;
    for (const a of allocations) {
      const p = prior.find((x) => x.invoiceId === a.invoiceId);
      if (p && D(p.cash).plus(a.amount).gt(max)) {
        throw new BadRequestException(`${why} Fatura ${p.number} është paguar tashmë ${fmtEur(p.cash)} me arkë; ndarja e pagesës nuk e shmang kufirin.`);
      }
    }
  }

  cancel(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [doc] = await tx.select().from(cashDocuments).where(eq(cashDocuments.id, id)).for('update');
      if (!doc) throw new NotFoundException('Mandati nuk u gjet');
      if (doc.status !== 'posted') throw new BadRequestException('Mandati është anuluar tashmë');
      if (date && date < doc.date) throw new BadRequestException('Data e anulimit nuk mund të jetë para datës së mandatit');
      const [reg] = await tx.select().from(cashRegisters).where(eq(cashRegisters.id, doc.cashRegisterId));
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`cash:${reg.id}`}))`);
      const on = date ?? doc.date;
      await checkReversal(tx, 'cash', id, on);
      await tx.delete(invoicePayments).where(eq(invoicePayments.cashDocumentId, id));
      const reversalId = await this.ledger.reverseInTx(tx, ctx, doc.journalEntryId, on, `Anulim i mandatit ${doc.number}`);
      await tx.update(cashDocuments).set({ status: 'cancelled', reversalEntryId: reversalId }).where(eq(cashDocuments.id, id));
      // Anulimi i një arkëtimi heq para nga arka: mos lë saldo negative më pas.
      if (doc.kind === 'receipt') await this.assertNotNegative(tx, reg.ledgerAccountId, on);
      await this.ledger.audit(tx, ctx, 'cancel', 'cash_document', id, { reversalId, date: on });
      return this.load(tx, id);
    });
  }

  // ---------- Libri i arkës ----------

  book(ctx: BusinessContext, registerId: string, from: string, to: string) {
    if (to < from) throw new BadRequestException('Data "deri" është para datës "nga"');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [reg] = await tx.select().from(cashRegisters).where(eq(cashRegisters.id, registerId));
      if (!reg) throw new NotFoundException('Arka nuk u gjet');
      const [o] = (await tx.execute<{ opening: string }>(sql`
        select coalesce(sum(l.debit - l.credit), 0)::numeric(18,2)::text as opening
          from journal_lines l join journal_entries e on e.id = l.entry_id
         where l.account_id = ${reg.ledgerAccountId} and e.status = 'posted' and e.date < ${from}::date`)).rows;
      const rows = (await tx.execute<{
        entryId: string; entryNumber: number; date: string; source: string; description: string; inflow: string; outflow: string;
        documentId: string | null; documentNumber: string | null; cancels: boolean; partnerName: string | null; person: string | null;
      }>(sql`
        select e.id as "entryId", e.number as "entryNumber", e.date::text as date, e.source, e.description,
               sum(l.debit)::numeric(18,2)::text as inflow, sum(l.credit)::numeric(18,2)::text as outflow,
               d.id as "documentId", d.number as "documentNumber", (d.reversal_entry_id = e.id) as cancels,
               p.name as "partnerName", d.person
          from journal_lines l
          join journal_entries e on e.id = l.entry_id
          left join cash_documents d on d.journal_entry_id = e.id or d.reversal_entry_id = e.id
          left join partners p on p.id = d.partner_id
         where l.account_id = ${reg.ledgerAccountId} and e.status = 'posted' and e.date between ${from}::date and ${to}::date
         group by e.id, d.id, p.name
         order by e.date, e.number`)).rows;
      let balance = D(o.opening);
      let inflow = D(0);
      let outflow = D(0);
      const out = rows.map((r) => {
        balance = balance.plus(r.inflow).minus(r.outflow);
        inflow = inflow.plus(r.inflow);
        outflow = outflow.plus(r.outflow);
        return { ...r, cancels: !!r.cancels, balance: balance.toFixed(2) };
      });
      return {
        register: { id: reg.id, name: reg.name }, from, to, opening: o.opening, rows: out,
        inflow: inflow.toFixed(2), outflow: outflow.toFixed(2), closing: balance.toFixed(2),
      };
    });
  }

  /** Faturat e papaguara për formën e mandatit (arkëtari nuk ka qasje te Banka). */
  listOpenInvoices(ctx: BusinessContext, kind?: 'sales' | 'purchase') {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) =>
      (await tx.execute<{ id: string; kind: 'sales' | 'purchase'; number: string; issueDate: string; farmerCandidate: boolean; total: string; remaining: string; partnerId: string; partnerName: string }>(sql`
        select i.id, i.kind, i.number, i.issue_date::text as "issueDate", i.total::text as total, i.partner_id as "partnerId", pt.name as "partnerName", ${farmerCandidate} as "farmerCandidate",
               (i.total - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id), 0))::numeric(18,2)::text as remaining
          from invoices i join partners pt on pt.id = i.partner_id
         where i.status = 'issued' and (${kind ?? null}::text is null or i.kind::text = ${kind ?? null})
           and i.total > coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id), 0)
         order by pt.name, i.issue_date, i.number`)).rows);
  }

  // ---------- Ndihmëse ----------

  /** Saldo e arkës nuk del në minus në asnjë ditë nga `from` e tutje. */
  private async assertNotNegative(tx: Tx, ledgerAccountId: string, from: string) {
    const [neg] = (await tx.execute<{ date: string; balance: string }>(sql`
      select date::text, balance::numeric(18,2)::text from (
        select e.date, sum(sum(l.debit - l.credit)) over (order by e.date) as balance
          from journal_lines l join journal_entries e on e.id = l.entry_id
         where l.account_id = ${ledgerAccountId} and e.status = 'posted'
         group by e.date) x
       where date >= ${from}::date and balance < 0
       order by date limit 1`)).rows;
    if (neg) {
      throw new BadRequestException(`Arka nuk mund të dalë në minus: më ${neg.date} saldo do ishte ${neg.balance}`);
    }
  }

  private openInvoices(tx: Tx, ids: string[]) {
    return tx
      .execute<{ id: string; kind: 'sales' | 'purchase'; number: string; issueDate: string; farmerCandidate: boolean; partnerId: string; partnerName: string; remaining: string }>(sql`
        select i.id, i.kind, i.number, i.issue_date::text as "issueDate", i.partner_id as "partnerId", pt.name as "partnerName", ${farmerCandidate} as "farmerCandidate",
               (i.total - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id), 0))::numeric(18,2)::text as remaining
          from invoices i join partners pt on pt.id = i.partner_id
         where i.status = 'issued' and i.id in (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})`)
      .then((r) => r.rows.filter((i) => D(i.remaining).gt(0)));
  }

  private async load(tx: Tx, id: string) {
    const [doc] = await tx
      .select({ doc: cashDocuments, register: cashRegisters, partner: partners })
      .from(cashDocuments)
      .innerJoin(cashRegisters, eq(cashRegisters.id, cashDocuments.cashRegisterId))
      .leftJoin(partners, eq(partners.id, cashDocuments.partnerId))
      .where(eq(cashDocuments.id, id));
    if (!doc) throw new NotFoundException('Mandati nuk u gjet');
    const payments = await tx
      .select({ invoiceId: invoicePayments.invoiceId, amount: paymentNet, number: invoices.number, kind: invoices.kind })
      .from(invoicePayments)
      .innerJoin(invoices, eq(invoices.id, invoicePayments.invoiceId))
      .where(eq(invoicePayments.cashDocumentId, id));
    const entry = await this.ledger.loadEntry(tx, doc.doc.journalEntryId);
    return {
      ...doc.doc,
      register: { id: doc.register.id, name: doc.register.name },
      partner: doc.partner,
      payments,
      lines: entry.lines,
      entryNumber: entry.number,
    };
  }
}
