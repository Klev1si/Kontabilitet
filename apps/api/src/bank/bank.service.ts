import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, bankStatementLines, bankStatements, partnerBankAccounts, partners, payments } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import { PaymentsService } from '../payments/payments.service';
import { autoPick, normalizeAccount, suggest, type Candidates, type Suggestion } from './matcher';
import { parseStatement, type Mapping, type ParsedLine } from './statement-parser';

const MAX_BYTES = 8 * 1024 * 1024;
const col = z.number().int().min(0).max(200);

export const MappingSchema = z.object({
  headerRow: z.number().int().min(0).max(1000),
  columns: z.object({
    date: col.optional(), valueDate: col.optional(), description: z.array(col).max(10).optional(), counterparty: col.optional(),
    counterpartyAccount: col.optional(), reference: col.optional(), debit: col.optional(), credit: col.optional(), amount: col.optional(),
    direction: col.optional(), balance: col.optional(),
  }),
  dateOrder: z.enum(['dmy', 'mdy', 'ymd']),
  decimal: z.enum([',', '.']),
});

export const UploadSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  /** Përmbajtja e skedarit në base64 */
  content: z.string().min(1).max(Math.ceil((MAX_BYTES * 4) / 3) + 4),
  moneyAccountId: z.uuid().optional(),
  mapping: MappingSchema.optional(),
});
export const ImportSchema = UploadSchema.extend({ moneyAccountId: z.uuid() });

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,16}(\.\d{1,2})?$/.test(v) && Number(v) > 0, 'Shuma duhet të jetë numër pozitiv me deri në 2 decimale');

export const ReconcileSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('payment'), paymentId: z.uuid() }),
  z.object({
    type: z.literal('new_payment'),
    partnerId: z.uuid(),
    allocations: z.array(z.object({ invoiceId: z.uuid(), amount: money })).max(200).default([]),
    /** Ruaj IBAN-in e palës te partneri, që herën tjetër të njihet vetë */
    rememberAccount: z.boolean().default(true),
  }),
  z.object({ type: z.literal('entry'), accountId: z.uuid(), description: z.string().trim().max(300).optional() }),
]);
export type ReconcileInput = z.infer<typeof ReconcileSchema>;
export const IgnoreSchema = z.object({ reason: z.string().trim().min(3, 'Shkruaj arsyen').max(300) });
export const AutoSchema = z.object({ lineIds: z.array(z.uuid()).max(5000).optional() });

type LineRow = typeof bankStatementLines.$inferSelect;

@Injectable()
export class BankService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
    private readonly payments: PaymentsService,
  ) {}

  // ---------- Importi ----------

  private decode(content: string) {
    const buf = Buffer.from(content, 'base64');
    if (!buf.length) throw new BadRequestException('Skedari është bosh');
    if (buf.length > MAX_BYTES) throw new BadRequestException('Skedari është më i madh se 8 MB');
    return buf;
  }

  private async parse(input: z.infer<typeof UploadSchema>) {
    const buf = this.decode(input.content);
    try {
      return { buf, parsed: await parseStatement(buf, input.fileName, input.mapping as Mapping | undefined) };
    } catch (e) {
      throw new BadRequestException((e as Error).message || 'Skedari nuk lexohet');
    }
  }

  /** Gjurmët e rreshtave: rreshtat identikë në të njëjtin skedar dallohen me numrin rendor. */
  private fingerprints(lines: ParsedLine[]) {
    const seen = new Map<string, number>();
    return lines.map((l) => {
      const base = [l.date, l.amount, l.reference ?? '', l.description, l.counterpartyAccount ?? ''].join('|');
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return createHash('sha256').update(`${base}|${n}`).digest('hex');
    });
  }

  private async checkMoneyAccount(tx: Tx, id: string) {
    const [a] = await tx.select().from(accounts).where(eq(accounts.id, id));
    if (!a || a.type !== 'asset' || !a.isPostable || !a.isActive) throw new BadRequestException('Zgjidh llogarinë bankare (llogari aktive aseti)');
    return a;
  }

  /** Lexon skedarin pa e ruajtur: kolonat e gjetura, rreshtat dhe sa janë importuar më parë. */
  preview(ctx: BusinessContext, input: z.infer<typeof UploadSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const { buf, parsed } = await this.parse(input);
      let duplicates = 0;
      let alreadyImported: string | undefined;
      if (input.moneyAccountId && parsed.lines.length) {
        await this.checkMoneyAccount(tx, input.moneyAccountId);
        const fps = this.fingerprints(parsed.lines);
        const existing = await tx
          .select({ f: bankStatementLines.fingerprint })
          .from(bankStatementLines)
          .where(and(eq(bankStatementLines.moneyAccountId, input.moneyAccountId), inArray(bankStatementLines.fingerprint, fps)));
        duplicates = existing.length;
        const [same] = await tx
          .select({ createdAt: bankStatements.createdAt })
          .from(bankStatements)
          .where(and(eq(bankStatements.moneyAccountId, input.moneyAccountId), eq(bankStatements.fileSha256, sha(buf))));
        alreadyImported = same?.createdAt.toISOString();
      }
      return { ...parsed, duplicates, alreadyImported };
    });
  }

  import(ctx: BusinessContext, input: z.infer<typeof ImportSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.checkMoneyAccount(tx, input.moneyAccountId);
      const { buf, parsed } = await this.parse(input);
      if (!parsed.lines.length) throw new BadRequestException('Nuk u gjet asnjë transaksion në skedar. Kontrollo kolonat.');
      const hash = sha(buf);
      const [same] = await tx
        .select({ createdAt: bankStatements.createdAt })
        .from(bankStatements)
        .where(and(eq(bankStatements.moneyAccountId, input.moneyAccountId), eq(bankStatements.fileSha256, hash)));
      if (same) throw new ConflictException(`Ky skedar është importuar më ${same.createdAt.toISOString().slice(0, 10)}`);

      const fps = this.fingerprints(parsed.lines);
      const existing = new Set(
        (await tx
          .select({ f: bankStatementLines.fingerprint })
          .from(bankStatementLines)
          .where(and(eq(bankStatementLines.moneyAccountId, input.moneyAccountId), inArray(bankStatementLines.fingerprint, fps)))).map((r) => r.f),
      );
      const fresh = parsed.lines.map((l, i) => ({ l, f: fps[i] })).filter((x) => !existing.has(x.f));
      if (!fresh.length) throw new ConflictException('Të gjitha transaksionet e këtij skedari janë importuar më parë');

      const dates = parsed.lines.map((l) => l.date).sort();
      const id = randomUUID();
      await tx.insert(bankStatements).values({
        id, businessId: ctx.businessId, moneyAccountId: input.moneyAccountId, fileName: input.fileName, fileSha256: hash, format: parsed.format,
        dateFrom: dates[0], dateTo: dates[dates.length - 1], openingBalance: parsed.openingBalance, closingBalance: parsed.closingBalance,
        lineCount: fresh.length, skippedDuplicates: parsed.lines.length - fresh.length, importedBy: ctx.userId,
      });
      for (let i = 0; i < fresh.length; i += 500) {
        await tx.insert(bankStatementLines).values(
          fresh.slice(i, i + 500).map(({ l, f }, j) => ({
            businessId: ctx.businessId, statementId: id, moneyAccountId: input.moneyAccountId, lineNo: i + j + 1, date: l.date, valueDate: l.valueDate,
            description: l.description, counterparty: l.counterparty, counterpartyAccount: l.counterpartyAccount, reference: l.reference,
            amount: l.amount, balance: l.balance, fingerprint: f,
          })),
        );
      }
      await this.ledger.audit(tx, ctx, 'import', 'bank_statement', id, {
        fileName: input.fileName, sha256: hash, format: parsed.format, lines: fresh.length, skippedDuplicates: parsed.lines.length - fresh.length,
      });
      return this.load(tx, id);
    });
  }

  // ---------- Leximi ----------

  list(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx
        .select({
          id: bankStatements.id, fileName: bankStatements.fileName, format: bankStatements.format, dateFrom: bankStatements.dateFrom, dateTo: bankStatements.dateTo,
          openingBalance: bankStatements.openingBalance, closingBalance: bankStatements.closingBalance, lineCount: bankStatements.lineCount,
          skippedDuplicates: bankStatements.skippedDuplicates, createdAt: bankStatements.createdAt,
          moneyAccountId: bankStatements.moneyAccountId, moneyAccountCode: accounts.code, moneyAccountName: accounts.name,
          open: sql<number>`(select count(*)::int from bank_statement_lines l where l.statement_id = "bank_statements"."id" and l.status = 'open')`,
          reconciled: sql<number>`(select count(*)::int from bank_statement_lines l where l.statement_id = "bank_statements"."id" and l.status = 'reconciled')`,
          ignored: sql<number>`(select count(*)::int from bank_statement_lines l where l.statement_id = "bank_statements"."id" and l.status = 'ignored')`,
        })
        .from(bankStatements)
        .innerJoin(accounts, eq(accounts.id, bankStatements.moneyAccountId))
        .orderBy(desc(bankStatements.dateTo), desc(bankStatements.createdAt)),
    );
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
  }

  private async load(tx: Tx, id: string) {
    const [st] = await tx
      .select({ s: bankStatements, code: accounts.code, name: accounts.name })
      .from(bankStatements)
      .innerJoin(accounts, eq(accounts.id, bankStatements.moneyAccountId))
      .where(eq(bankStatements.id, id));
    if (!st) throw new NotFoundException('Ekstrakti nuk u gjet');
    const rows = await tx.select().from(bankStatementLines).where(eq(bankStatementLines.statementId, id)).orderBy(asc(bankStatementLines.lineNo));
    const cands = await this.candidates(tx, st.s.moneyAccountId);
    const paymentIds = rows.map((r) => r.paymentId).filter((x): x is string => !!x);
    const linked = paymentIds.length
      ? await tx
          .select({ id: payments.id, partnerName: partners.name, kind: payments.kind, date: payments.date })
          .from(payments)
          .innerJoin(partners, eq(partners.id, payments.partnerId))
          .where(inArray(payments.id, paymentIds))
      : [];
    const byPayment = new Map(linked.map((p) => [p.id, p]));
    const [ledgerRow] = (
      await tx.execute<{ balance: string }>(sql`
        select coalesce(sum(l.debit - l.credit), 0)::text as balance
          from journal_lines l join journal_entries e on e.id = l.entry_id
         where l.account_id = ${st.s.moneyAccountId} and e.status = 'posted' and e.date <= ${st.s.dateTo}`)
    ).rows;
    const lines = rows.map((r) => ({
      ...r,
      payment: r.paymentId ? byPayment.get(r.paymentId) : undefined,
      suggestions: r.status === 'open' ? suggest(r, cands) : [],
    }));
    return {
      ...st.s,
      moneyAccountCode: st.code,
      moneyAccountName: st.name,
      /** Gjendja e llogarisë në libër deri në datën e fundit të ekstraktit */
      ledgerBalance: ledgerRow.balance,
      difference: st.s.closingBalance === null ? null : new Decimal(st.s.closingBalance).minus(ledgerRow.balance).toFixed(2),
      lines,
      autoCount: lines.filter((l) => l.status === 'open' && autoPick(l.suggestions)).length,
    };
  }

  /** Faturat e hapura, pagesat e pabarazuara të kësaj llogarie, partnerët dhe llogaritë e zakonshme. */
  private async candidates(tx: Tx, moneyAccountId: string): Promise<Candidates> {
    const invoices = (
      await tx.execute<{ id: string; kind: 'sale' | 'purchase'; number: string | null; partnerId: string; partnerName: string; issueDate: string; balance: string }>(sql`
        select i.id, i.kind, i.number, i.partner_id as "partnerId", p.name as "partnerName", i.issue_date::text as "issueDate", b.balance::text as balance
          from invoices i
          join partners p on p.id = i.partner_id
          cross join lateral (
            select i.gross_total
              - coalesce((select sum(c.gross_total) from invoices c where c.credit_note_of = i.id and c.status = 'issued'), 0)
              - coalesce((select sum(a.amount) from payment_allocations a join payments x on x.id = a.payment_id
                           where a.invoice_id = i.id and x.status = 'posted'), 0) as balance
          ) b
         where i.status = 'issued' and not i.is_credit_note and b.balance > 0`)
    ).rows;
    const pays = (
      await tx.execute<{ id: string; kind: 'receipt' | 'disbursement'; date: string; amount: string; partnerId: string; partnerName: string; reference: string | null }>(sql`
        select x.id, x.kind, x.date::text as date, x.amount::text as amount, x.partner_id as "partnerId", p.name as "partnerName", x.reference
          from payments x join partners p on p.id = x.partner_id
         where x.status = 'posted' and x.money_account_id = ${moneyAccountId}
           and not exists (select 1 from bank_statement_lines l where l.payment_id = x.id)`)
    ).rows;
    const ps = await tx.select({ id: partners.id, name: partners.name, nui: partners.nui, kind: partners.kind }).from(partners).where(eq(partners.isActive, true));
    const pa = await tx.select().from(partnerBankAccounts);
    const acc = await tx
      .select({ id: accounts.id, code: accounts.code, name: accounts.name })
      .from(accounts)
      .where(and(eq(accounts.isActive, true), eq(accounts.isPostable, true), inArray(accounts.code, ['5600', '4900', '2200', '2300', '2310', '2320'])));
    return {
      invoices, payments: pays, partners: ps,
      partnerAccounts: new Map(pa.map((x) => [x.account, x.partnerId])),
      accounts: new Map(acc.map((a) => [a.code, a])),
    };
  }

  // ---------- Barazimi ----------

  private async lockLine(tx: Tx, lineId: string) {
    const r = (await tx.execute<{ id: string }>(sql`select id from bank_statement_lines where id = ${lineId} for update`)).rows;
    if (!r.length) throw new NotFoundException('Rreshti nuk u gjet');
    const [line] = await tx.select().from(bankStatementLines).where(eq(bankStatementLines.id, lineId));
    return line;
  }

  reconcile(ctx: BusinessContext, lineId: string, input: ReconcileInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const line = await this.lockLine(tx, lineId);
      await this.apply(tx, ctx, line, input);
      return this.loadLine(tx, lineId);
    });
  }

  private async apply(tx: Tx, ctx: BusinessContext, line: LineRow, input: ReconcileInput) {
    if (line.status !== 'open') throw new BadRequestException('Rreshti është barazuar ose injoruar tashmë');
    const amount = new Decimal(line.amount);
    const incoming = amount.gt(0);
    const label = [line.counterparty, line.description].filter(Boolean).join(' · ').slice(0, 200);
    let set: Partial<LineRow>;
    if (input.type === 'payment') {
      const [p] = await tx.select().from(payments).where(eq(payments.id, input.paymentId));
      if (!p || p.status !== 'posted') throw new BadRequestException('Pagesa nuk u gjet ose është anuluar');
      if (p.moneyAccountId !== line.moneyAccountId) throw new BadRequestException('Pagesa është regjistruar në një llogari tjetër');
      if (!amount.abs().eq(p.amount) || (p.kind === 'receipt') !== incoming) throw new BadRequestException('Shuma ose drejtimi i pagesës nuk përputhet me rreshtin');
      const [used] = await tx.select({ id: bankStatementLines.id }).from(bankStatementLines).where(eq(bankStatementLines.paymentId, p.id));
      if (used) throw new BadRequestException('Kjo pagesë është barazuar me një rresht tjetër të bankës');
      set = { paymentId: p.id };
    } else if (input.type === 'new_payment') {
      const paymentId = await this.payments.createInTx(tx, ctx, {
        kind: incoming ? 'receipt' : 'disbursement', partnerId: input.partnerId, date: line.date, amount: amount.abs().toFixed(2),
        moneyAccountId: line.moneyAccountId, reference: (line.reference ?? '').slice(0, 100) || undefined,
        notes: label ? `Nga ekstrakti bankar: ${label}`.slice(0, 500) : undefined, allocations: input.allocations,
      });
      if (input.rememberAccount && line.counterpartyAccount) {
        const acc = normalizeAccount(line.counterpartyAccount);
        if (acc.length >= 8) {
          await tx.insert(partnerBankAccounts).values({ businessId: ctx.businessId, partnerId: input.partnerId, account: acc }).onConflictDoNothing();
        }
      }
      set = { paymentId, createdPayment: true };
    } else {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, input.accountId));
      if (!a || !a.isPostable || !a.isActive) throw new BadRequestException('Zgjidh një llogari aktive');
      if (a.id === line.moneyAccountId) throw new BadRequestException('Zgjidh një llogari tjetër nga vetë banka');
      const abs = amount.abs().toFixed(2);
      const entryId = await this.ledger.insertDraftInTx(tx, ctx, {
        date: line.date, description: (input.description || `Banka: ${label || line.reference || ''}`).slice(0, 300), source: 'bank',
        lines: [
          { accountId: incoming ? line.moneyAccountId : a.id, debit: abs, credit: '0' },
          { accountId: incoming ? a.id : line.moneyAccountId, debit: '0', credit: abs, memo: line.reference ?? undefined },
        ],
      });
      await this.ledger.postInTx(tx, ctx, entryId);
      set = { journalEntryId: entryId };
    }
    await tx.update(bankStatementLines).set({ ...set, status: 'reconciled', reconciledBy: ctx.userId }).where(eq(bankStatementLines.id, line.id));
    await this.ledger.audit(tx, ctx, 'reconcile', 'bank_line', line.id, input);
  }

  /** Konfirmon sugjerimet e sigurta (≥ 80 pikë, pa alternativë të barabartë), një nga një. */
  autoReconcile(ctx: BusinessContext, statementId: string, input: z.infer<typeof AutoSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [st] = await tx.select().from(bankStatements).where(eq(bankStatements.id, statementId));
      if (!st) throw new NotFoundException('Ekstrakti nuk u gjet');
      await tx.execute(sql`select id from bank_statement_lines where statement_id = ${statementId} for update`);
      const lines = await tx
        .select()
        .from(bankStatementLines)
        .where(and(eq(bankStatementLines.statementId, statementId), eq(bankStatementLines.status, 'open')))
        .orderBy(asc(bankStatementLines.date), asc(bankStatementLines.lineNo));
      const only = input.lineIds ? new Set(input.lineIds) : undefined;
      let done = 0;
      for (const line of lines) {
        if (only && !only.has(line.id)) continue;
        // Kandidatët rillogariten pas çdo barazimi (faturat e mbyllura, pagesat e përdorura).
        const pick = autoPick(suggest(line, await this.candidates(tx, st.moneyAccountId)));
        if (!pick) continue;
        await this.apply(tx, ctx, line, toInput(pick));
        done++;
      }
      return { reconciled: done, statement: await this.load(tx, statementId) };
    });
  }

  ignore(ctx: BusinessContext, lineId: string, input: z.infer<typeof IgnoreSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const line = await this.lockLine(tx, lineId);
      if (line.status !== 'open') throw new BadRequestException('Vetëm rreshtat e hapur injorohen');
      await tx.update(bankStatementLines).set({ status: 'ignored', ignoreReason: input.reason }).where(eq(bankStatementLines.id, lineId));
      await this.ledger.audit(tx, ctx, 'ignore', 'bank_line', lineId, input);
      return this.loadLine(tx, lineId);
    });
  }

  /**
   * Zhbën barazimin. Pagesa e krijuar nga rreshti anulohet (storno), regjistrimi i bankës stornohet;
   * pagesa që ekzistonte më parë vetëm shkëputet.
   */
  reopen(ctx: BusinessContext, lineId: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const line = await this.lockLine(tx, lineId);
      if (line.status === 'open') throw new BadRequestException('Rreshti është i hapur');
      if (line.status === 'reconciled' && line.paymentId && line.createdPayment) {
        await this.payments.cancelInTx(tx, ctx, line.paymentId, { reason: 'Zhbërje e barazimit të bankës' });
      } else {
        if (line.journalEntryId) {
          const [rev] = (await tx.execute<{ id: string }>(sql`select id from journal_entries where reversal_of = ${line.journalEntryId}`)).rows;
          if (!rev) await this.ledger.insertReversal(tx, ctx, line.journalEntryId, line.date, 'bank');
        }
        await tx
          .update(bankStatementLines)
          .set({ status: 'open', paymentId: null, journalEntryId: null, createdPayment: false })
          .where(eq(bankStatementLines.id, lineId));
      }
      await this.ledger.audit(tx, ctx, 'reopen', 'bank_line', lineId);
      return this.loadLine(tx, lineId);
    });
  }

  delete(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [st] = await tx.select().from(bankStatements).where(eq(bankStatements.id, id));
      if (!st) throw new NotFoundException('Ekstrakti nuk u gjet');
      const [rec] = await tx
        .select({ id: bankStatementLines.id })
        .from(bankStatementLines)
        .where(and(eq(bankStatementLines.statementId, id), eq(bankStatementLines.status, 'reconciled')))
        .limit(1);
      if (rec) throw new BadRequestException('Ekstrakti ka rreshta të barazuar; zhbëji ata para fshirjes');
      await tx.delete(bankStatements).where(eq(bankStatements.id, id));
      await this.ledger.audit(tx, ctx, 'delete', 'bank_statement', id, { fileName: st.fileName, sha256: st.fileSha256 });
    });
  }

  private async loadLine(tx: Tx, id: string) {
    const [l] = await tx.select().from(bankStatementLines).where(eq(bankStatementLines.id, id));
    if (!l) throw new NotFoundException('Rreshti nuk u gjet');
    return l;
  }
}

const sha = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

function toInput(s: Suggestion): ReconcileInput {
  if (s.type === 'payment') return { type: 'payment', paymentId: s.paymentId };
  if (s.type === 'entry') return { type: 'entry', accountId: s.accountId };
  return { type: 'new_payment', partnerId: s.partnerId, allocations: s.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: a.amount })), rememberAccount: true };
}
