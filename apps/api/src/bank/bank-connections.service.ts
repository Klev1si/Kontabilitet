import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService } from '../db/db.service';
import { bankAccounts, bankConnections } from '../db/schema';
import { decryptKey, encryptKey } from '../fiscal/atk-protocol';
import { LedgerService } from '../ledger/ledger.service';
import { BankService } from './bank.service';
import { BankConnectorError, CONNECTORS, connectorOf } from './connectors';

export const ConnectSchema = z.object({
  provider: z.string().min(1).max(40),
  /** Nga cila datë merren transaksionet në sinkronizimin e parë (parazgjedhur: 30 ditë më parë) */
  syncFrom: z.iso.date().optional(),
  consentId: z.string().trim().max(200).optional().nullable().transform((v) => v || null),
  accessToken: z.string().trim().max(4000).optional().nullable().transform((v) => v || null),
});
export const RenewSchema = z.object({
  consentId: z.string().trim().min(1).max(200),
  accessToken: z.string().trim().min(1).max(4000),
});

/** Data e sotme në Kosovë */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date());
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
/** Bankat regjistrojnë ndonjëherë me vonesë: çdo sinkronizim rimerr disa ditët e fundit (dyfishimet anashkalohen). */
const OVERLAP_DAYS = 3;

const view = {
  id: bankConnections.id, bankAccountId: bankConnections.bankAccountId, provider: bankConnections.provider, status: bankConnections.status,
  consentValidUntil: bankConnections.consentValidUntil, syncFrom: bankConnections.syncFrom, lastSyncAt: bankConnections.lastSyncAt,
  lastSyncedTo: bankConnections.lastSyncedTo, lastImported: bankConnections.lastImported, lastError: bankConnections.lastError,
  createdAt: bankConnections.createdAt,
};

/**
 * Lidhjet direkte me bankat: lidhja e llogarisë, sinkronizimi (me dorë ose në sfond) dhe ndërprerja.
 * Transaksionet e marra hyjnë si import i zakonshëm, ndaj përputhja me faturat mbetet e njëjtë.
 */
@Injectable()
export class BankConnectionsService {
  private readonly log = new Logger('BankSync');

  constructor(
    private readonly dbs: DbService,
    private readonly bank: BankService,
    private readonly ledger: LedgerService,
  ) {}

  connectors() {
    return CONNECTORS.map((c) => ({ key: c.key, name: c.name, description: c.description, needs: c.needs, available: !c.unavailableReason(), reason: c.unavailableReason() }));
  }

  list(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.select(view).from(bankConnections).orderBy(asc(bankConnections.createdAt));
      return rows.map((r) => ({ ...r, providerName: connectorOf(r.provider)?.name ?? r.provider }));
    });
  }

  async connect(ctx: BusinessContext, bankAccountId: string, input: z.infer<typeof ConnectSchema>) {
    const c = connectorOf(input.provider);
    if (!c) throw new BadRequestException('Banka e panjohur');
    const reason = c.unavailableReason();
    if (reason) throw new BadRequestException(reason);
    for (const n of c.needs) if (!input[n]) throw new BadRequestException(n === 'consentId' ? 'Shënoni ID-në e pëlqimit (consent)' : 'Shënoni tokenin e qasjes');
    const syncFrom = input.syncFrom ?? addDays(today(), -30);
    if (syncFrom > today()) throw new BadRequestException('Data e fillimit nuk mund të jetë në të ardhmen');
    const acc = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [a] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, bankAccountId));
      if (!a) throw new NotFoundException('Llogaria bankare nuk u gjet');
      const [existing] = await tx.select({ id: bankConnections.id }).from(bankConnections).where(eq(bankConnections.bankAccountId, bankAccountId));
      if (existing) throw new ConflictException('Llogaria është e lidhur tashmë me bankën');
      return a;
    });
    let linked;
    try {
      linked = await c.link({ iban: acc.iban, consentId: input.consentId, accessToken: input.accessToken });
    } catch (e) {
      if (e instanceof BankConnectorError) throw new BadRequestException(e.message);
      throw e;
    }
    if (linked.iban && acc.iban && linked.iban !== acc.iban) throw new BadRequestException(`Banka ktheu llogarinë ${linked.iban}, kurse kjo llogari ka IBAN ${acc.iban}`);
    const id = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [row] = await tx.insert(bankConnections).values({
        businessId: ctx.businessId, bankAccountId, provider: c.key, externalAccountId: linked.externalAccountId,
        consentId: input.consentId, secret: input.accessToken ? encryptKey(input.accessToken) : null,
        consentValidUntil: linked.consentValidUntil, syncFrom, createdBy: ctx.userId,
      }).returning({ id: bankConnections.id });
      if (!acc.iban && linked.iban) await tx.update(bankAccounts).set({ iban: linked.iban }).where(eq(bankAccounts.id, bankAccountId));
      await this.ledger.audit(tx, ctx, 'create', 'bank_connection', row.id, { provider: c.key, bankAccountId, syncFrom });
      return row.id;
    });
    // Sinkronizimi i parë menjëherë; një gabim këtu nuk e prish lidhjen (ruhet te lidhja).
    return this.sync(ctx, id);
  }

  /** Merr transaksionet e reja nga banka dhe i ruan si import. Gabimi ruhet te lidhja dhe kthehet. */
  async sync(ctx: BusinessContext, id: string) {
    const conn = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [c] = await tx.select().from(bankConnections).where(eq(bankConnections.id, id));
      if (!c) throw new NotFoundException('Lidhja me bankën nuk u gjet');
      return c;
    });
    const connector = connectorOf(conn.provider);
    const to = today();
    const from = conn.lastSyncedTo ? [addDays(conn.lastSyncedTo, -OVERLAP_DAYS), conn.syncFrom].sort().at(-1)! : conn.syncFrom;
    let result: { imported: number; skipped: number } | null = null;
    let error: BankConnectorError | null = null;
    try {
      if (!connector) throw new BankConnectorError('Banka nuk mbështetet më nga serveri', 'invalid');
      const reason = connector.unavailableReason();
      if (reason) throw new BankConnectorError(reason, 'invalid');
      const feed = await connector.transactions(
        { externalAccountId: conn.externalAccountId, consentId: conn.consentId, accessToken: conn.secret ? decryptKey(conn.secret) : null }, from, to);
      result = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
        const [acc] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, conn.bankAccountId));
        if (feed.iban && acc.iban && feed.iban !== acc.iban) throw new BankConnectorError(`Banka ktheu lëvizjet e ${feed.iban}, jo të ${acc.iban}`, 'invalid');
        const rows = feed.rows.filter((r) => r.date >= from && r.date <= to);
        const r = await this.bank.storeRows(tx, ctx, conn.bankAccountId, rows, { fileName: `${connector.name} · ${from} – ${to}`, format: `sync:${connector.key}` });
        await tx.update(bankConnections).set({ status: 'active', lastSyncAt: new Date(), lastSyncedTo: to, lastImported: r.imported, lastError: null })
          .where(eq(bankConnections.id, id));
        return r;
      });
    } catch (e) {
      if (!(e instanceof BankConnectorError)) throw e;
      error = e;
      await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx.update(bankConnections)
        .set({ status: 'error', lastSyncAt: new Date(), lastError: e.message }).where(eq(bankConnections.id, id)));
    }
    const [view_] = await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx.select(view).from(bankConnections).where(eq(bankConnections.id, id)));
    return { connection: { ...view_, providerName: connector?.name ?? conn.provider }, imported: result?.imported ?? 0, skipped: result?.skipped ?? 0, error: error?.message ?? null, from, to };
  }

  /** Pëlqimi i ri pas skadimit (PSD2: zakonisht çdo 180 ditë). */
  async renew(ctx: BusinessContext, id: string, input: z.infer<typeof RenewSchema>) {
    const conn = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [c] = await tx.select().from(bankConnections).where(eq(bankConnections.id, id));
      if (!c) throw new NotFoundException('Lidhja me bankën nuk u gjet');
      return c;
    });
    const connector = connectorOf(conn.provider);
    if (!connector?.needs.length) throw new BadRequestException('Kjo lidhje nuk ka pëlqim për t’u ripërtërirë');
    const acc = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => (await tx.select().from(bankAccounts).where(eq(bankAccounts.id, conn.bankAccountId)))[0]);
    let linked;
    try {
      linked = await connector.link({ iban: acc.iban, ...input });
    } catch (e) {
      if (e instanceof BankConnectorError) throw new BadRequestException(e.message);
      throw e;
    }
    await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await tx.update(bankConnections).set({
        externalAccountId: linked.externalAccountId, consentId: input.consentId, secret: encryptKey(input.accessToken),
        consentValidUntil: linked.consentValidUntil, status: 'active', lastError: null,
      }).where(eq(bankConnections.id, id));
      await this.ledger.audit(tx, ctx, 'renew', 'bank_connection', id, { provider: conn.provider });
    });
    return this.sync(ctx, id);
  }

  setPaused(ctx: BusinessContext, id: string, paused: boolean) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [r] = await tx.update(bankConnections).set({ status: paused ? 'paused' : 'active', ...(paused ? {} : { lastError: null }) })
        .where(eq(bankConnections.id, id)).returning(view);
      if (!r) throw new NotFoundException('Lidhja me bankën nuk u gjet');
      await this.ledger.audit(tx, ctx, paused ? 'pause' : 'resume', 'bank_connection', id, {});
      return r;
    });
  }

  /** Ndërpret lidhjen dhe fshin tokenin; transaksionet e importuara mbeten. */
  disconnect(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [r] = await tx.delete(bankConnections).where(eq(bankConnections.id, id)).returning({ id: bankConnections.id, provider: bankConnections.provider });
      if (!r) throw new NotFoundException('Lidhja me bankën nuk u gjet');
      await this.ledger.audit(tx, ctx, 'delete', 'bank_connection', id, { provider: r.provider });
      return { ok: true };
    });
  }

  /** Sinkronizimi në sfond: lidhjet që s'janë sinkronizuar prej `minutes` minutash. */
  async runScheduled(minutes: number) {
    const due = (await this.dbs.db.execute<{ connection_id: string; business_id: string; acting_user: string | null }>(sql`select * from app_bank_sync_due(${minutes})`)).rows;
    const out = { connections: 0, imported: 0, failed: 0 };
    for (const d of due) {
      if (!d.acting_user) continue;
      const ctx: BusinessContext = { userId: d.acting_user, businessId: d.business_id, permissions: [], role: 'system' };
      try {
        const r = await this.sync(ctx, d.connection_id);
        out.connections++;
        out.imported += r.imported;
        if (r.error) out.failed++;
      } catch (e) {
        out.failed++;
        this.log.error(`Sinkronizimi i lidhjes ${d.connection_id} dështoi: ${(e as Error).message}`);
      }
    }
    return out;
  }
}
