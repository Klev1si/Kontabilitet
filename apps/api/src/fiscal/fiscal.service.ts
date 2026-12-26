import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { buildControlReport } from './control-report';
import { categories } from './atk-catalog';
import { inspectCertificate, requireCertificate } from './pos-certificate';
import Decimal from 'decimal.js';
import { createHash, randomUUID, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { and, asc, desc, eq, gte, lte, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { cashLimitOn, fmtEur } from '../common/cash-limit';
import type { BusinessContext } from '../businesses/business-access';
import { loadVatStatus, vatActiveOn } from '../common/vat-status';
import { DbService, type Tx } from '../db/db.service';
import {
  accounts, businesses, cashRegisters, fiscalCouponItems, fiscalCoupons, fiscalDevices, fiscalSettings, items as itemsTable, stockDocuments, users,
} from '../db/schema';
import { CONTROL_ACCOUNTS } from '../invoices/invoice-math';
import { InventoryService } from '../inventory/inventory.service';
import { LedgerService } from '../ledger/ledger.service';
import { AtkClient, AtkError, type FiscalEnv } from './atk-client';
import { FiscalKeyStore, keyStoreOf } from './key-store';
import {
  buildCoupons, createCsr, PAYMENT_TYPE, TAX_RATE, verificationNo, verifyBase64,
  type CouponItemInput, type PaymentKind, type TaxCode,
} from './atk-protocol';

/** Pagesat me kartelë, kupon apo çek presin te kjo llogari derisa paratë të hyjnë në bankë. */
export const CARD_CLEARING = { code: '1260', name: 'Arkëtime me kartelë dhe kupona në pritje' };

const TAX_CODES = ['exempt', '0', '8', '18'] as const;
const PAYMENT_KINDS = Object.keys(PAYMENT_TYPE) as [PaymentKind, ...PaymentKind[]];
const decimalString = (max: number) => z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => new RegExp(`^\\d{1,12}(\\.\\d{1,${max}})?$`).test(v), `Numër me deri në ${max} decimale`);

export const SettingsSchema = z.object({
  environment: z.enum(['simulation', 'test', 'production']),
  fiscalizationNo: z.string().trim().max(40).nullish().transform((v) => v || null),
  applicationId: z.union([z.string(), z.number()]).nullish().transform((v) => (v === null || v === undefined || v === '' ? null : String(v)))
    .refine((v) => v === null || /^\d{1,18}$/.test(v), 'ID e aplikacionit është numër'),
});

export const DeviceSchema = z.object({
  name: z.string().trim().min(2, 'Shëno emrin e pajisjes').max(80),
  branchId: z.coerce.number().int().min(1).max(999_999),
  posId: z.coerce.number().int().min(1).max(999_999),
  location: z.string().trim().min(2, 'Shëno vendin (qytetin)').max(80),
  cashRegisterId: z.uuid(),
  revenueAccountId: z.uuid(),
});
export const DeviceUpdateSchema = DeviceSchema.pick({ name: true, location: true, cashRegisterId: true, revenueAccountId: true })
  .extend({ active: z.boolean() }).partial();

export const CouponSchema = z.object({
  deviceId: z.uuid(),
  items: z.array(z.object({
    name: z.string().trim().min(1, 'Shëno artikullin').max(120),
    unit: z.string().trim().min(1).max(20).default('copë'),
    categoryId: z.number().int().min(1).max(categories.length).optional(),
    quantity: decimalString(3).refine((v) => Number(v) > 0, 'Sasia duhet të jetë pozitive'),
    /** Çmimi për njësi me TVSH */
    unitPrice: decimalString(4),
    tax: z.enum(TAX_CODES),
    /** Artikulli i stokut: shitja nxjerr nga magazina kryesore */
    itemId: z.uuid().nullish(),
    /** Zbritja në rresht, në përqindje (0 deri nën 100) */
    discountPercent: decimalString(2).refine((v) => Number(v) < 100, 'Zbritja duhet të jetë nën 100%').optional(),
  })).min(1, 'Kuponi duhet të ketë të paktën një artikull').max(300),
  /** ID e shitjes nga arka: i njëjti ID nuk lëshon kupon të dytë (kthehet i pari) */
  clientId: z.uuid().optional(),
  payments: z.array(z.object({ kind: z.enum(PAYMENT_KINDS), amount: decimalString(2) })).min(1).max(6),
});
export type CouponInput = z.infer<typeof CouponSchema>;

export const ReturnSchema = z.object({
  items: z.array(z.object({
    /** Rreshti i kuponit të shitjes */
    lineNo: z.coerce.number().int().min(1),
    quantity: decimalString(3).refine((v) => Number(v) > 0, 'Sasia duhet të jetë pozitive'),
  })).min(1, 'Zgjidh të paktën një artikull për kthim').max(300),
  /** Si i kthehen paratë blerësit; pa to: me të njëjtën mënyrë si u pagua (ose me para në dorë) */
  payments: z.array(z.object({ kind: z.enum(PAYMENT_KINDS), amount: decimalString(2) })).min(1).max(6).optional(),
  /** Ose: e gjithë shuma me një mënyrë (p.sh. para në dorë) */
  refundKind: z.enum(PAYMENT_KINDS).optional(),
});
export type ReturnInput = z.infer<typeof ReturnSchema>;

export const CouponQuery = z.object({
  from: z.iso.date().optional(), to: z.iso.date().optional(),
  status: z.enum(['pending', 'sent', 'rejected']).optional(), deviceId: z.uuid().optional(),
});

/** Data në Kosovë. */
export const kosovoDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(d);

const toUnits = (v: string, decimals: number) => {
  const [i, f = ''] = v.split('.');
  return BigInt(i) * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals));
};
const cents = (c: bigint) => new Decimal(c.toString()).div(100).toFixed(2);
/** Vlera e rreshtit: bruto = sasia × çmimi (gjysmë lart në cent), zbritja = bruto × % (gjysmë lart), totali = bruto − zbritja. */
export function lineAmounts(qty1000: bigint, price4: bigint, discountPercent = '0') {
  const gross = (qty1000 * price4 + 50_000n) / 100_000n;
  const pct = toUnits(new Decimal(discountPercent).toFixed(2), 2); // në 0.01%
  const discount = (gross * pct + 5_000n) / 10_000n;
  return { gross, discount, total: gross - discount, pct: new Decimal(discountPercent).toFixed(2) };
}

@Injectable()
export class FiscalService {
  controlReport(ctx: BusinessContext, from: string, to: string, env: FiscalEnv) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const c = fiscalCoupons;
      const scope = and(eq(c.businessId, ctx.businessId), eq(c.environment, env));
      const rows = await tx.select({
        transactionNo:c.transactionNo, couponNo: c.couponNo, type: c.type, status: c.status, env: c.environment,
        issuedAt: c.issuedAt, details: c.detailsB64, signature: c.signature, publicKey: fiscalDevices.publicKeyPem,
      }).from(c).innerJoin(fiscalDevices, eq(c.deviceId, fiscalDevices.id))
        .where(and(scope, gte(c.date, from), lte(c.date, to))).orderBy(asc(c.couponNo));
      const all = await tx.select({ n: c.couponNo }).from(c).where(and(scope, lte(c.date, to)));
      const [biz] = await tx.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, ctx.businessId));
      return { name: biz.name, report: buildControlReport(rows, { from, to, allNumbers: all.map(x => x.n), publicKeyPem: null }) };
    });
  }

  private readonly log = new Logger('Fiscal');

  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
    private readonly atk: AtkClient,
    private readonly inventory: InventoryService,
    private readonly keyStore: FiscalKeyStore,
  ) {}

  // ---------- Cilësimet ----------

  /** Prova personale e kamerës. Përdor vetëm adresën e llogarisë së autentikuar. */
  async isCameraTester(userId: string) {
    const [account] = await this.dbs.db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    if (!account?.email) return false;
    const digest = await promisify(scrypt)(account.email.trim().toLowerCase(), 'c50328970ae2ed0608c44f484558980d', 32) as Buffer;
    return digest.toString('hex') === '08316d183229dd6240c87682e8665646dcc6fa2ae687cc89d92efcb4dd27a906';
  }

  getSettings(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => ({ ...(await this.settings(tx, ctx.businessId)), keyStore: this.keyStore.kind }));
  }

  private async settings(tx: Tx, businessId: string) {
    const [s] = await tx.select().from(fiscalSettings).where(eq(fiscalSettings.businessId, businessId));
    return {
      environment: (s?.environment ?? 'simulation') as FiscalEnv,
      fiscalizationNo: s?.fiscalizationNo ?? null,
      applicationId: s?.applicationId?.toString() ?? null,
    };
  }

  saveSettings(ctx: BusinessContext, input: z.infer<typeof SettingsSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const values = {
        environment: input.environment, fiscalizationNo: input.fiscalizationNo,
        applicationId: input.applicationId === null ? null : BigInt(input.applicationId), updatedAt: new Date(),
      };
      await tx.insert(fiscalSettings).values({ businessId: ctx.businessId, ...values })
        .onConflictDoUpdate({ target: fiscalSettings.businessId, set: values });
      await this.ledger.audit(tx, ctx, 'update', 'fiscal_settings', undefined, input);
      return this.settings(tx, ctx.businessId);
    });
  }

  // ---------- Pajisjet (POS) ----------

  deviceHealth(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => (await tx.execute(sql`
      select device_id as "deviceId", count(*) filter(where status='pending')::int as pending,
        count(*) filter(where status='rejected')::int as rejected, max(sent_at) as "lastSent"
      from fiscal_coupons where business_id=${ctx.businessId} group by device_id`)).rows);
  }

  untransmitted(ctx: BusinessContext, q: { deviceId: string; date: string; authority: string; reference: string; localIds: string[] }) {
    if (!ctx.permissions.includes('audit.read') || !ctx.permissions.includes('fiscal.read')) throw new ForbiddenException();
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => {
      const [device] = await tx.select({ environment: fiscalDevices.environment, branch: fiscalDevices.branchId, pos: fiscalDevices.posId })
        .from(fiscalDevices).where(and(eq(fiscalDevices.businessId, ctx.businessId), eq(fiscalDevices.id, q.deviceId)));
      if (!device) throw new NotFoundException('Pajisja nuk u gjet');
      const records = (await tx.execute(sql`
        select c.id, c.client_id as "clientId", c.status, c.coupon_no::text as number, c.type,
          c.issued_at as "soldAt", c.total, c.payments, c.verification_no as verification, c.reference_id as reference,
          i.line_no as line, i.name, i.unit, i.quantity, i.unit_price as price, i.discount, i.tax, i.total as amount,
          i.category_id as category
        from fiscal_coupons c join fiscal_coupon_items i on i.coupon_id=c.id and i.business_id=c.business_id
        where c.business_id=${ctx.businessId} and c.device_id=${q.deviceId} and c.date=${q.date}
          and c.status in ('pending','rejected') order by c.coupon_no,i.line_no`)).rows;
      // A lost HTTP response can leave a local copy of an already recorded sale.
      const known = q.localIds.length ? (await tx.execute<{id: string}>(sql`
        select client_id as id from fiscal_coupons where business_id=${ctx.businessId}
          and client_id in (${sql.join(q.localIds.map(id => sql`${id}::uuid`), sql`, `)})`)).rows.map(r => r.id) : [];
      const localIds = q.localIds.filter(id => !known.includes(id));
      await this.ledger.audit(tx, ctx, 'authority_export', 'fiscal_device', q.deviceId, {
        authority: q.authority, reference: q.reference, date: q.date, environment: device.environment,
        lines: records.length, localSales: localIds.length,
      });
      return { device, records, localIds };
    });
  }

  attempts(ctx: BusinessContext, deviceId: string, date: string) {
    if (!ctx.permissions.includes('fiscal.read')) throw new ForbiddenException();
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => (await tx.execute(sql`
      select a.data->>'attemptId' as id, c.coupon_no::text as "couponNo", c.environment,
        a.data->>'attempt' as attempt, a.data->>'startedAt' as "startedAt",
        a.data->>'scheduled' as scheduled, e.data->>'finishedAt' as "finishedAt",
        coalesce(e.data->>'outcome','unknown') as outcome, e.data->>'httpStatus' as http,
        e.data->>'transactionNo' as "transactionNo"
      from audit_log a
      join fiscal_coupons c on c.id=a.entity_id and c.business_id=a.business_id
      left join audit_log e on e.business_id=a.business_id and e.entity_id=a.entity_id
        and e.entity=a.entity and e.action in ('send_sent','send_pending','send_rejected')
        and e.data->>'attemptId'=a.data->>'attemptId'
      where a.business_id=${ctx.businessId} and a.entity='fiscal_coupon' and a.action='send_started'
        and c.device_id=${deviceId}
        and a.at >= (${date}::date::timestamp at time zone 'Europe/Belgrade')
        and a.at < ((${date}::date + 1)::timestamp at time zone 'Europe/Belgrade')
      order by a.seq desc`)).rows);
  }

  listDevices(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => (await
      tx.select({
        id: fiscalDevices.id, name: fiscalDevices.name, environment: fiscalDevices.environment, branchId: fiscalDevices.branchId,
        posId: fiscalDevices.posId, location: fiscalDevices.location, active: fiscalDevices.active,
        cashRegisterId: fiscalDevices.cashRegisterId, cashRegisterName: cashRegisters.name,
        revenueAccountId: fiscalDevices.revenueAccountId, revenueAccountCode: accounts.code,
        hasCertificate: sql<boolean>`${fiscalDevices.certificatePem} is not null`, createdAt: fiscalDevices.createdAt,
        keyRef: fiscalDevices.privateKeyEnc, publicKeyPem: fiscalDevices.publicKeyPem, certificatePem: fiscalDevices.certificatePem,
      })
        .from(fiscalDevices)
        .innerJoin(cashRegisters, eq(cashRegisters.id, fiscalDevices.cashRegisterId))
        .innerJoin(accounts, eq(accounts.id, fiscalDevices.revenueAccountId))
        .orderBy(desc(fiscalDevices.active), asc(fiscalDevices.branchId), asc(fiscalDevices.posId)))
      // Referenca e çelësit nuk del jashtë; tregohet vetëm ku ruhet
      .map(({ keyRef, publicKeyPem, certificatePem, ...d }) => ({
        ...d, keyStore: keyStoreOf(keyRef), certificate: inspectCertificate({ environment: d.environment, publicKeyPem, certificatePem }),
      })),
    );
  }

  private async validateBranch(tx:Tx,c:BusinessContext,number:number,register:string,device?:string){
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('branches:' || ${c.businessId}))`);
    const mismatch=await tx.execute(sql`select 1 from business_branches b
      where (b.number=${number} and b.register_id<>${register}) or (b.number<>${number} and b.register_id=${register})
      or exists(select 1 from pos_warehouses p where p.device_id=${device??null}::uuid and
        ((p.warehouse_id=b.warehouse_id and b.number<>${number}) or (b.number=${number} and p.warehouse_id<>b.warehouse_id)))`);
    if(mismatch.rowCount)throw new BadRequestException('Kontrollo arkën dhe magazinën e caktuar për degën e POS-it');
  }

  /**
   * Regjistron një POS. Në mjedisin test/prodhim ndjek procedurën e ATK-së: verifikimi me numrin e fiskalizimit,
   * CSR me çelësin e ri dhe nënshkrimi i saj nga ATK. Thirrjet te ATK bëhen jashtë transaksionit të bazës.
   */
  async createDevice(ctx: BusinessContext, input: z.infer<typeof DeviceSchema>) {
    const pre = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.validateBranch(tx,ctx,input.branchId,input.cashRegisterId);
      const s = await this.settings(tx, ctx.businessId);
      const [b] = await tx.select({ nui: businesses.nui, name: businesses.name }).from(businesses).where(eq(businesses.id, ctx.businessId));
      const [dup] = await tx.select({ id: fiscalDevices.id }).from(fiscalDevices).where(and(
        eq(fiscalDevices.environment, s.environment), eq(fiscalDevices.branchId, input.branchId), eq(fiscalDevices.posId, input.posId), eq(fiscalDevices.active, true)));
      if (dup) throw new BadRequestException(`Ka tashmë një POS aktiv me degën ${input.branchId} dhe ID ${input.posId}`);
      return { s, b };
    });
    const label = `${pre.b.name} · dega ${input.branchId} · POS ${input.posId} (${pre.s.environment})`;
    let keys: Awaited<ReturnType<FiscalKeyStore['create']>> | undefined;
    let certificatePem: string | null = null;
    if (pre.s.environment !== 'simulation') {
      const env = pre.s.environment;
      if (!pre.b.nui || !/^\d{1,15}$/.test(pre.b.nui)) throw new BadRequestException('Biznesi duhet të ketë NUI numerik (te të dhënat e biznesit)');
      if (!pre.s.fiscalizationNo) throw new BadRequestException('Shëno numrin e fiskalizimit nga EDI te cilësimet');
      if (!pre.s.applicationId) throw new BadRequestException('Shëno ID e aplikacionit nga ATK te cilësimet');
      if (!Number.isSafeInteger(Number(pre.s.applicationId)) || Number(pre.s.applicationId) <= 0) {
        throw new BadRequestException('ID e aplikacionit nuk mund të dërgohet saktë. Kontrollo vlerën para regjistrimit.');
      }
      const ids = { pos_id: input.posId, branch_id: input.branchId, application_id: Number(pre.s.applicationId) };
      try {
        const v = await this.atk.verify(env, pre.b.nui, { fiscalization_no: pre.s.fiscalizationNo, ...ids });
        // Çelësi krijohet pasi ATK e verifikoi biznesin; CSR nënshkruhet aty ku ruhet çelësi (lokalisht ose në KMS)
        keys = await this.keyStore.create(label);
        const ref = keys.ref;
        const csr = await createCsr((data) => this.keyStore.sign(ref, data), keys.publicKeyPem, {
          nui: pre.b.nui, posId: String(input.posId), branchId: String(input.branchId), businessName: v.business_name,
        });
        const signed = await this.atk.signCsr(env, {
          business_name: v.business_name, business_id: Number(pre.b.nui), verification_code: v.verification_code, csr, ...ids,
        });
        certificatePem = signed.signed_certificate;
        requireCertificate({ environment: env, publicKeyPem: keys.publicKeyPem, certificatePem });
      } catch (e) {
        if (keys) await this.keyStore.discard(keys.ref);
        if (e instanceof AtkError) throw new BadRequestException(`Regjistrimi i POS-it te ATK dështoi: ${e.message}`);
        throw e;
      }
    } else {
      keys = await this.keyStore.create(label);
    }
    const k = keys!;
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.validateBranch(tx,ctx,input.branchId,input.cashRegisterId);
      const [d] = await tx.insert(fiscalDevices).values({
        businessId: ctx.businessId, environment: pre.s.environment, ...input,
        privateKeyEnc: k.ref, publicKeyPem: k.publicKeyPem, certificatePem, createdBy: ctx.userId,
      }).returning({ id: fiscalDevices.id });
      await this.ledger.audit(tx, ctx, 'create', 'fiscal_device', d.id, { ...input, environment: pre.s.environment, keyStore: k.kind });
      return { id: d.id, environment: pre.s.environment, hasCertificate: certificatePem !== null, keyStore: k.kind };
    });
  }

  updateDevice(ctx: BusinessContext, id: string, input: z.infer<typeof DeviceUpdateSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [current]=await tx.select({number:fiscalDevices.branchId,register:fiscalDevices.cashRegisterId,active:fiscalDevices.active})
        .from(fiscalDevices).where(eq(fiscalDevices.id,id)).for('update');
      if(current && (input.active??current.active))await this.validateBranch(tx,ctx,current.number,input.cashRegisterId??current.register,id);
      if (input.active) {
        const [device] = await tx.select({ environment: fiscalDevices.environment, publicKeyPem: fiscalDevices.publicKeyPem,
          certificatePem: fiscalDevices.certificatePem }).from(fiscalDevices).where(eq(fiscalDevices.id, id));
        if (device) requireCertificate(device);
      }
      const r = await tx.update(fiscalDevices).set(input).where(eq(fiscalDevices.id, id)).returning({ id: fiscalDevices.id });
      if (!r.length) throw new NotFoundException('Pajisja nuk u gjet');
      await this.ledger.audit(tx, ctx, 'update', 'fiscal_device', id, input);
      return { id };
    });
  }

  // ---------- Kuponët ----------

  /**
   * Lëshon kuponin: e numëron, e nënshkruan, e regjistron në librin kryesor dhe e ruan si "në pritje";
   * pastaj, jashtë transaksionit, e dërgon te ATK bashkë me kuponët e mëparshëm të padërguar.
   */
  async issue(ctx: BusinessContext, input: CouponInput) {
    const id = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) =>
      (input.clientId && await this.byClientId(tx, input.clientId)) || this.issueSaleTx(tx, ctx, input));
    await this.sendPendingSafe(ctx);
    return this.get(ctx, id);
  }

  /** Kuponi i lëshuar më parë me këtë ID shitjeje (dërgimi i përsëritur nga arka). */
  async byClientId(tx: Tx, clientId: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_client:' || ${clientId}))`);
    const [c] = await tx.select({ id: fiscalCoupons.id }).from(fiscalCoupons).where(eq(fiscalCoupons.clientId, clientId));
    return c?.id ?? null;
  }

  /**
   * Shitja brenda një transaksioni. Me `issuedAt` (regjistrimi i kuponit nga blloku rezervë) kuponi merr
   * kohën dhe datën e shkruar në letër: libri kryesor, TVSH-ja dhe magazina shkojnë në atë ditë.
   */
  async issueSaleTx(tx: Tx, ctx: BusinessContext, input: CouponInput, issuedAt?: Date, diningOrder=false) {
    const device = await this.device(tx, input.deviceId);
    const vs = await loadVatStatus(tx, ctx.businessId);
    if (!vatActiveOn(vs, kosovoDate(issuedAt ?? new Date())) && input.items.some((i) => i.tax === '8' || i.tax === '18')) {
      throw new BadRequestException('Biznesi nuk është në TVSH: artikujt janë të përjashtuar (A)');
    }
    if (!ctx.permissions.includes('fiscal.price')) input = await this.fromCatalog(tx, input, !issuedAt, diningOrder?null:device.branchId);
    const items: CouponItemInput[] = input.items.map((i) => {
      const qty = toUnits(i.quantity, 3);
      const price4 = toUnits(i.unitPrice, 4);
      const a = lineAmounts(qty, price4, i.discountPercent ?? '0');
      if (a.total <= 0n) throw new BadRequestException(`Artikulli "${i.name}" ka vlerë zero`);
      return {
        name: i.name, unit: i.unit, quantity: Number(i.quantity), unitPrice4: price4, totalCents: a.total, tax: i.tax as TaxCode,
        categoryId: i.categoryId ?? 1, type: categories[(i.categoryId ?? 1) - 1].code,
        itemId: i.itemId ?? null, discountPercent: a.pct, discountCents: a.discount,
      };
    });
    const total = items.reduce((s, i) => s + i.totalCents, 0n);
    const payments = input.payments.map((p) => ({ kind: p.kind, amountCents: toUnits(p.amount, 2) })).filter((p) => p.amountCents > 0n);
    const paid = payments.reduce((s, p) => s + p.amountCents, 0n);
    if (paid !== total) throw new BadRequestException(`Pagesat (${cents(paid)}) duhet të jenë sa totali i kuponit (${cents(total)}); kusurin e llogarit arka`);
    return this.createCoupon(tx, ctx, device, { type: 'sale', items, payments, reference: null, issuedAt, clientId: input.clientId });
  }

  /**
   * Arkëtari pa lejen fiscal.price shet vetëm nga lista e artikujve, me çmimin e listës dhe pa zbritje
   * (kur biznesi ka artikuj; pa listë, si në shërbime, shkruan artikullin vetë). Emri dhe njësia merren nga lista.
   * Shitjet pa lidhje dhe nga blloku (`checkPrice` = false) mbajnë çmimin e çastit të shitjes.
   */
  private async fromCatalog(tx: Tx, input: CouponInput, checkPrice: boolean, branch:number|null): Promise<CouponInput> {
    const catalog = await tx.select({ id: itemsTable.id, name: itemsTable.name, unit: itemsTable.unit,
      salePrice: sql<string>`coalesce((select p.price from branch_prices p join business_branches b on b.id=p.branch
        where b.number=${branch}::int and p.item_id=items.id),items.sale_price)::text` })
      .from(itemsTable).where(eq(itemsTable.active, true));
    if (!catalog.length) return input;
    const byId = new Map(catalog.map((c) => [c.id, c]));
    return {
      ...input,
      items: input.items.map((i) => {
        const it = i.itemId ? byId.get(i.itemId) : undefined;
        if (!it) throw new ForbiddenException(`"${i.name}" nuk është në listën e artikujve: e shet vetëm mbikëqyrësi i arkave`);
        if (i.discountPercent && Number(i.discountPercent) > 0) throw new ForbiddenException(`Zbritjen në "${it.name}" e jep vetëm mbikëqyrësi i arkave`);
        if (checkPrice && !new Decimal(i.unitPrice).eq(it.salePrice)) {
          throw new ForbiddenException(`Çmimi i "${it.name}" është ${new Decimal(it.salePrice).toFixed(2)} €; e ndryshon vetëm mbikëqyrësi i arkave`);
        }
        return { ...i, name: it.name.slice(0, 120), unit: it.unit };
      }),
    };
  }

  /** Anulimi: kupon i ri i llojit Cancel me të njëjtët artikuj dhe storno e regjistrimit të shitjes. */
  async cancel(ctx: BusinessContext, couponId: string, reason: string) {
    const id = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_coupon:' || ${ctx.businessId}))`);
      const [orig] = await tx.select().from(fiscalCoupons).where(eq(fiscalCoupons.id, couponId));
      if (!orig) throw new NotFoundException('Kuponi nuk u gjet');
      if (orig.type !== 'sale') throw new BadRequestException('Anulohet vetëm kuponi i shitjes');
      const [done] = await tx.select({ id: fiscalCoupons.id }).from(fiscalCoupons).where(and(eq(fiscalCoupons.referenceId, couponId), eq(fiscalCoupons.type, 'cancel')));
      if (done) throw new BadRequestException('Ky kupon është anuluar tashmë');
      const [ret] = await tx.select({ id: fiscalCoupons.id }).from(fiscalCoupons).where(and(eq(fiscalCoupons.referenceId, couponId), eq(fiscalCoupons.type, 'return')));
      if (ret) throw new BadRequestException('Kuponi ka kthime dhe nuk anulohet më; kthe artikujt e mbetur me kupon kthimi');
      if (orig.status === 'rejected') throw new BadRequestException('Kuponi i refuzuar nga ATK nuk anulohet me kupon; korrigjohet me ATK-në');
      const device = await this.device(tx, orig.deviceId);
      if (device.environment !== orig.environment) throw new BadRequestException('Kuponi është i një mjedisi tjetër');
      const lines = await tx.select().from(fiscalCouponItems).where(eq(fiscalCouponItems.couponId, couponId)).orderBy(asc(fiscalCouponItems.lineNo));
      const items: CouponItemInput[] = lines.map((l) => ({
        name: l.name, unit: l.unit, quantity: Number(l.quantity), unitPrice4: toUnits(new Decimal(l.unitPrice).toFixed(4), 4),
        totalCents: toUnits(new Decimal(l.total).toFixed(2), 2), tax: l.tax as TaxCode, categoryId: l.categoryId, type: categories[l.categoryId - 1].code,
        discountPercent: new Decimal(l.discountPercent).toFixed(2), discountCents: toUnits(new Decimal(l.discount).toFixed(2), 2),
      }));
      const payments = (orig.payments as { kind: PaymentKind; amount: string }[]).map((p) => ({ kind: p.kind, amountCents: toUnits(p.amount, 2) }));
      return this.createCoupon(tx, ctx, device, { type: 'cancel', items, payments, reference: orig, reason });
    });
    await this.sendPendingSafe(ctx);
    return this.get(ctx, id);
  }

  /**
   * Kthimi i artikujve (kupon i llojit Return te ATK, me numrin e shitjes si referencë): blerësi kthen një pjesë
   * ose të gjithë mallin, me çmimin me të cilin e bleu. TVSH dhe të hyrat ulen në datën e kthimit, paratë dalin
   * nga arka (ose kthehen në kartelë), malli hyn në magazinë me koston me të cilën doli.
   */
  async returnItems(ctx: BusinessContext, couponId: string, input: ReturnInput) {
    const id = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_coupon:' || ${ctx.businessId}))`);
      const [orig] = await tx.select().from(fiscalCoupons).where(eq(fiscalCoupons.id, couponId));
      if (!orig) throw new NotFoundException('Kuponi nuk u gjet');
      if (orig.type !== 'sale') throw new BadRequestException('Kthehen vetëm artikujt e një kuponi shitjeje');
      if (orig.status === 'rejected') throw new BadRequestException('Kuponi i refuzuar nga ATK nuk ka kthime; korrigjohet me ATK-në');
      const [cancelled] = await tx.select({ couponNo: fiscalCoupons.couponNo }).from(fiscalCoupons)
        .where(and(eq(fiscalCoupons.referenceId, couponId), eq(fiscalCoupons.type, 'cancel')));
      if (cancelled) throw new BadRequestException(`Kuponi është anuluar me kuponin nr. ${cancelled.couponNo}`);
      const device = await this.device(tx, orig.deviceId);
      if (device.environment !== orig.environment) throw new BadRequestException('Kuponi është i një mjedisi tjetër');
      const lines = await this.linesWithReturns(tx, couponId);
      const byNo = new Map(lines.map((l) => [l.lineNo, l]));
      const seen = new Set<number>();
      const items: CouponItemInput[] = input.items.map((r) => {
        const l = byNo.get(r.lineNo);
        if (!l) throw new BadRequestException(`Kuponi nuk ka rreshtin ${r.lineNo}`);
        if (seen.has(r.lineNo)) throw new BadRequestException(`Rreshti ${r.lineNo} është dy herë`);
        seen.add(r.lineNo);
        const q = new Decimal(r.quantity);
        const left = new Decimal(l.quantity).minus(l.returnedQuantity);
        if (q.gt(left)) throw new BadRequestException(`"${l.name}": mund të kthehen edhe ${left.toFixed(3).replace(/\.?0+$/, '')} ${l.unit}`);
        const qty = toUnits(q.toFixed(3), 3);
        const price4 = toUnits(new Decimal(l.unitPrice).toFixed(4), 4);
        // Kthimi i gjithë sasisë së mbetur merr vlerën e mbetur të rreshtit (pa mbetje centësh)
        const leftCents = toUnits(new Decimal(l.total).minus(l.returnedTotal).toFixed(2), 2);
        const a = lineAmounts(qty, price4, l.discountPercent);
        let totalCents = q.eq(left) ? leftCents : a.total;
        if (totalCents > leftCents) totalCents = leftCents;
        if (totalCents <= 0n) throw new BadRequestException(`Artikulli "${l.name}" ka vlerë zero`);
        return {
          name: l.name, unit: l.unit, quantity: Number(q.toFixed(3)), unitPrice4: price4, totalCents,
          tax: l.tax as TaxCode, categoryId: l.categoryId, type: categories[l.categoryId - 1].code, itemId: l.itemId, sourceItemId: l.id,
          discountPercent: a.pct, discountCents: a.gross > totalCents ? a.gross - totalCents : 0n,
        };
      });
      const total = items.reduce((s, i) => s + i.totalCents, 0n);
      let payments: { kind: PaymentKind; amountCents: bigint }[];
      if (input.payments) {
        payments = input.payments.map((p) => ({ kind: p.kind, amountCents: toUnits(p.amount, 2) })).filter((p) => p.amountCents > 0n);
        const paid = payments.reduce((s, p) => s + p.amountCents, 0n);
        if (paid !== total) throw new BadRequestException(`Shuma që i kthehet blerësit (${cents(paid)}) duhet të jetë sa totali i kthimit (${cents(total)})`);
      } else {
        const kinds = [...new Set((orig.payments as { kind: PaymentKind }[]).map((p) => p.kind))];
        payments = [{ kind: input.refundKind ?? (kinds.length === 1 ? kinds[0] : 'cash'), amountCents: total }];
      }
      return this.createCoupon(tx, ctx, device, { type: 'return', items, payments, reference: orig });
    });
    await this.sendPendingSafe(ctx);
    return this.get(ctx, id);
  }

  /** Rreshtat e kuponit të shitjes me sasinë dhe vlerën e kthyer tashmë. */
  private async linesWithReturns(tx: Tx, couponId: string) {
    const lines = await tx.select().from(fiscalCouponItems).where(eq(fiscalCouponItems.couponId, couponId)).orderBy(asc(fiscalCouponItems.lineNo));
    const back = (await tx.execute<{ sourceItemId: string; q: string; t: string }>(sql`
      select i.source_item_id as "sourceItemId", sum(i.quantity)::text as q, sum(i.total)::text as t
        from fiscal_coupon_items i where i.source_item_id in (select id from fiscal_coupon_items where coupon_id = ${couponId})
       group by i.source_item_id`)).rows;
    const m = new Map(back.map((b) => [b.sourceItemId, b]));
    return lines.map((l) => ({
      ...l,
      returnedQuantity: new Decimal(m.get(l.id)?.q ?? 0).toFixed(3),
      returnedTotal: new Decimal(m.get(l.id)?.t ?? 0).toFixed(2),
    }));
  }

  /**
   * Prova me ATK (vetëm mjedisi Test): lëshon me pajisjen e zgjedhur një shitje me dy norma TVSH dhe zbritje, e kthen të tërën
   * me kupon kthimi, pastaj një shitje me kartelë që anulohet. Kështu provohen të katër rastet (Sale, Return, Sale, Cancel)
   * dhe efekti në libra është zero. Kthen përgjigjen e ATK-së për secilin hap.
   */
  async selfTest(ctx: BusinessContext, deviceId: string) {
    const s = await this.getSettings(ctx);
    if (s.environment !== 'test') throw new BadRequestException('Prova me ATK bëhet vetëm në mjedisin Test (ATK)');
    type Step = { label: string; ok: boolean; couponId?: string; couponNo?: number; type?: string; status?: string; transactionNo?: string | null; error?: string | null };
    const steps: Step[] = [];
    const step = async (label: string, fn: () => Promise<Awaited<ReturnType<FiscalService['get']>>>) => {
      try {
        const c = await fn();
        steps.push({ label, ok: c.status === 'sent', couponId: c.id, couponNo: c.couponNo, type: c.type, status: c.status, transactionNo: c.transactionNo, error: c.lastError });
        return c.status === 'sent' ? c : null;
      } catch (e) {
        steps.push({ label, ok: false, error: (e as Error).message });
        return null;
      }
    };
    const a = await step('Shitje: dy norma TVSH (8% me zbritje 10%, 18%), para në dorë', () => this.issue(ctx, {
      deviceId, payments: [{ kind: 'cash', amount: '1.90' }],
      items: [
        { name: 'PROVË ATK - Ujë', unit: 'copë', quantity: '2', unitPrice: '0.50', tax: '8', discountPercent: '10' },
        { name: 'PROVË ATK - Çokollatë', unit: 'copë', quantity: '1', unitPrice: '1.00', tax: '18' },
      ],
    }));
    if (a) await step('Kthim: të gjithë artikujt e shitjes (Return me ReferenceNo)', () => this.returnItems(ctx, a.id, { items: [{ lineNo: 1, quantity: '2' }, { lineNo: 2, quantity: '1' }], refundKind: 'cash' }));
    const b = await step('Shitje me kartelë', () => this.issue(ctx, {
      deviceId, payments: [{ kind: 'card', amount: '0.20' }], items: [{ name: 'PROVË ATK - Çamçakëz', unit: 'copë', quantity: '1', unitPrice: '0.20', tax: '18' }],
    }));
    if (b) await step('Anulim i shitjes me kartelë (Cancel me ReferenceNo)', () => this.cancel(ctx, b.id, 'Anulim gjatë provës së SEF'));
    return { environment: s.environment, ok: steps.length === 4 && steps.every((x) => x.ok), steps };
  }

  private async device(tx: Tx, id: string) {
    const [d] = await tx.select({
      id: fiscalDevices.id, environment: fiscalDevices.environment, branchId: fiscalDevices.branchId, posId: fiscalDevices.posId,
      location: fiscalDevices.location, active: fiscalDevices.active, privateKeyEnc: fiscalDevices.privateKeyEnc,
      certificatePem: fiscalDevices.certificatePem, publicKeyPem: fiscalDevices.publicKeyPem,
      revenueAccountId: fiscalDevices.revenueAccountId, cashAccountId: cashRegisters.ledgerAccountId,
    }).from(fiscalDevices).innerJoin(cashRegisters, eq(cashRegisters.id, fiscalDevices.cashRegisterId)).where(eq(fiscalDevices.id, id));
    if (!d) throw new NotFoundException('Pajisja nuk u gjet');
    if (!d.active) throw new BadRequestException('Pajisja është çaktivizuar');
    requireCertificate(d);
    return d;
  }

  private async createCoupon(
    tx: Tx, ctx: BusinessContext, device: Awaited<ReturnType<FiscalService['device']>>,
    c: { type: 'sale' | 'cancel' | 'return'; items: CouponItemInput[]; payments: { kind: PaymentKind; amountCents: bigint }[]; reference: typeof fiscalCoupons.$inferSelect | null; issuedAt?: Date; clientId?: string; reason?: string },
  ) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_coupon:' || ${ctx.businessId}))`);
    if (!c.issuedAt) {
      // Pajisja jashtë funksionit: shitjet shkojnë në bllokun rezervë dhe regjistrohen pasi të rregullohet
      const [open] = (await tx.execute<{ started_at: string }>(sql`
        select started_at from fiscal_outages where device_id = ${device.id} and ended_at is null limit 1`)).rows;
      if (open) {
        throw new BadRequestException('Pajisja është shënuar jashtë funksionit: përdor bllokun rezervë dhe mbyll ndërprerjen kur të rregullohet');
      }
    }
    const s = await this.settings(tx, ctx.businessId);
    if (device.environment !== s.environment) {
      throw new BadRequestException(`Pajisja është regjistruar në mjedisin "${device.environment}", ndërsa cilësimet janë "${s.environment}"`);
    }
    const [biz] = await tx.select({ nui: businesses.nui, name: businesses.name, address: businesses.address,
      municipality: businesses.municipality, vatNumber: businesses.vatNumber }).from(businesses).where(eq(businesses.id, ctx.businessId));
    const [user] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, ctx.userId));
    const [{ next }] = (await tx.execute<{ next: number }>(sql`
      select coalesce(max(coupon_no), 0)::bigint + 1 as next from fiscal_coupons where environment = ${device.environment}`)).rows;
    const couponNo = Number(next);
    const now = c.issuedAt ?? new Date();
    const date = kosovoDate(now);
    const vno = verificationNo();
    const nui = biz.nui && /^\d+$/.test(biz.nui) ? BigInt(biz.nui) : 0n;
    if (device.environment !== 'simulation' && nui === 0n) throw new BadRequestException('Biznesi duhet të ketë NUI numerik');

    // Kufiri i parave në dorë vlen për shitjen dhe kthimin; anulimi vetëm pasqyron kuponin e lëshuar.
    if (c.type !== 'cancel') {
      const limit = cashLimitOn(date);
      const cashPaid = c.payments.filter((p) => p.kind === 'cash').reduce((a, p) => a + p.amountCents, 0n);
      if (limit && cashPaid > toUnits(limit.amount, 2)) {
        throw new BadRequestException(
          `Pagesa me para në dorë mbi ${fmtEur(limit.amount)} nuk lejohet (${limit.basis}): ${fmtEur(cents(cashPaid))} me para në dorë. Pjesa tjetër me kartelë ose transfer.`,
        );
      }
    }
    const built = buildCoupons({
      businessId: nui, couponId: BigInt(couponNo), branchId: BigInt(device.branchId), posId: BigInt(device.posId),
      applicationId: BigInt(s.applicationId ?? 0), location: device.location, operatorId: user.name, verificationNo: vno,
      type: c.type, time: Math.floor(now.getTime() / 1000), referenceNo: BigInt(c.reference?.couponNo ?? 0), items: c.items, payments: c.payments,
    });
    // Nënshkrimi bëhet aty ku ruhet çelësi (lokalisht i dekriptuar në memorie, ose në KMS pa dalë prej andej)
    requireCertificate(device);
    const signature = await this.keyStore.signBase64(device.privateKeyEnc, built.posBase64);
    const citizenSignature = await this.keyStore.signBase64(device.privateKeyEnc, built.citizenBase64);
    if (!verifyBase64(built.posBase64, signature, device.publicKeyPem) ||
        !verifyBase64(built.citizenBase64, citizenSignature, device.publicKeyPem)) {
      throw new BadRequestException('Nënshkrimi nuk përputhet me çelësin e POS-it.');
    }
    const qrCode = `${built.citizenBase64}|${citizenSignature}`;

    // Regjistrimi kontabël: shitja → arka/kartelat në debi, të hyrat dhe TVSH në kredi; anulimi → storno e shitjes.
    let entryId: string;
    if (c.type === 'cancel') {
      entryId = await this.ledger.reverseInTx(tx, ctx, c.reference!.journalEntryId, date, `Anulim i kuponit fiskal nr. ${c.reference!.couponNo}`);
    } else {
      // Kthimi: e njëjta skemë me anë të kundërta (të hyrat dhe TVSH në debi, paratë dalin nga arka/kartela)
      const ret = c.type === 'return';
      const side = (amount: bigint, debit: boolean) => (debit !== ret ? { debit: cents(amount), credit: '0' } : { debit: '0', credit: cents(amount) });
      const cash = c.payments.filter((p) => p.kind === 'cash').reduce((a, p) => a + p.amountCents, 0n);
      const other = built.total - cash;
      const lines: { accountId: string; debit: string; credit: string; memo?: string }[] = [];
      if (cash > 0n) lines.push({ accountId: device.cashAccountId, ...side(cash, true) });
      if (other > 0n) lines.push({ accountId: await this.clearingAccount(tx, ctx), ...side(other, true), memo: 'Kartelë / kupon / tjetër' });
      lines.push({ accountId: device.revenueAccountId, ...side(built.total - built.totalTax, false) });
      if (built.totalTax > 0n) {
        const [vat] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, CONTROL_ACCOUNTS.vatPayable));
        lines.push({ accountId: vat.id, ...side(built.totalTax, false) });
      }
      entryId = await this.ledger.insertEntry(tx, ctx, {
        date, source: 'fiscal', post: true, lines,
        description: ret ? `Kupon kthimi nr. ${couponNo} (shitja nr. ${c.reference!.couponNo})` : `Kupon fiskal nr. ${couponNo}`,
      });
    }

    const [row] = await tx.insert(fiscalCoupons).values({
      businessId: ctx.businessId, deviceId: device.id, couponNo, type: c.type, referenceId: c.reference?.id ?? null,
      environment: device.environment, verificationNo: vno, issuedAt: now, date, operator: user.name,
      receiptHeader: { ...biz, location: device.location, branchId: device.branchId, posId: device.posId },
      cancellationReason: c.reason ?? null,
      total: cents(built.total), totalTax: cents(built.totalTax), totalNoTax: cents(built.total - built.totalTax),
      totalDiscount: cents(c.items.reduce((a, i) => a + (i.discountCents ?? 0n), 0n)),
      taxGroups: built.groups.map((g) => ({ tax: g.tax, letter: g.letter, rate: TAX_RATE[g.tax], gross: cents(g.gross), net: cents(g.net), vat: cents(g.vat) })),
      payments: c.payments.map((p) => ({ kind: p.kind, amount: cents(p.amountCents) })),
      detailsB64: built.posBase64, signature, qrCode, journalEntryId: entryId, clientId: c.clientId ?? null, createdBy: ctx.userId,
    }).returning({ id: fiscalCoupons.id });
    await tx.insert(fiscalCouponItems).values(c.items.map((i, k) => ({
      businessId: ctx.businessId, couponId: row.id, lineNo: k + 1, name: i.name, unit: i.unit, quantity: String(i.quantity),
      categoryId: i.categoryId ?? 1,
      unitPrice: new Decimal(i.unitPrice4.toString()).div(10_000).toFixed(4), total: cents(i.totalCents), tax: i.tax, itemId: i.itemId ?? null, sourceItemId: i.sourceItemId ?? null,
      discountPercent: i.discountPercent ?? '0.00', discount: cents(i.discountCents ?? 0n),
    })));
    // Magazina: shitja nxjerr artikujt nga magazina kryesore; anulimi i kthen
    if (c.type === 'sale') {
      await this.inventory.fromCoupon(tx, ctx, row.id, couponNo, date, c.items.map((i) => ({ itemId: i.itemId, quantity: String(i.quantity) })));
    } else if (c.type === 'return') {
      await this.inventory.fromReturnCoupon(tx, ctx, row.id, couponNo, date, c.reference!.id, c.reference!.couponNo,
        c.items.map((i) => ({ itemId: i.itemId, quantity: String(i.quantity) })));
    } else {
      await this.inventory.cancelBySource(tx, ctx, { couponId: c.reference!.id }, date);
    }
    await this.ledger.audit(tx, ctx, c.type === 'sale' ? 'issue' : c.type, 'fiscal_coupon', row.id, { couponNo, total: cents(built.total) });
    return row.id;
  }

  private async clearingAccount(tx: Tx, ctx: BusinessContext) {
    const [a] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, CARD_CLEARING.code));
    if (a) return a.id;
    const [n] = await tx.insert(accounts).values({
      businessId: ctx.businessId, code: CARD_CLEARING.code, name: CARD_CLEARING.name, type: 'asset', parentCode: '1',
    }).returning({ id: accounts.id });
    return n.id;
  }

  /** Një dërgim njëkohësisht për biznes (nga kuponi i ri, butoni "Dërgo tani" ose puna në sfond). */
  private readonly sending = new Map<string, Promise<{ sent: number; failed: number; pending: number }>>();

  /** Dërgon kuponët në pritje me radhë; ndalet te gabimi i parë i lidhjes (ATK e pret radhën e numrave). */
  async sendPending(ctx: BusinessContext, limit = 50) {
    const running = this.sending.get(ctx.businessId);
    // Publish the tail before awaiting it, including when multiple callers are already waiting.
    const p = Promise.resolve(running).catch(() => undefined).then(() => this.sendPendingNow(ctx, limit));
    this.sending.set(ctx.businessId, p);
    try {
      return await p;
    } finally {
      if (this.sending.get(ctx.businessId) === p) this.sending.delete(ctx.businessId);
    }
  }

  /**
   * Puna në sfond: për çdo biznes me kuponë në pritje provon dërgimin, në emër të pronarit/administratorit të zyrës.
   * Kuponët e refuzuar (4xx) nuk ridërgohen; gabimet e lidhjes provohen sërish në xhiron tjetër.
   */
  async runScheduled() {
    const targets = (await this.dbs.db.execute<{ business_id: string; acting_user: string | null }>(sql`select * from app_fiscal_pending_businesses()`)).rows;
    const out = { businesses: 0, sent: 0, failed: 0, pending: 0 };
    for (const t of targets) {
      if (!t.acting_user) continue;
      const ctx: BusinessContext = { userId: t.acting_user, businessId: t.business_id, permissions: [], role: 'system' };
      try {
        const r = await this.sendPending(ctx);
        out.businesses++;
        out.sent += r.sent;
        out.failed += r.failed;
        out.pending += r.pending;
      } catch (e) {
        this.log.error(`Dërgimi në sfond për biznesin ${t.business_id} dështoi: ${(e as Error).message}`);
      }
    }
    return out;
  }

  private async sendPendingNow(ctx: BusinessContext, limit: number) {
    const pending = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      // Keep blocked receipts pending without starving other registers or recording a fictitious send.
      const devices = await tx.select({ id: fiscalDevices.id, environment: fiscalDevices.environment,
        publicKeyPem: fiscalDevices.publicKeyPem, certificatePem: fiscalDevices.certificatePem }).from(fiscalDevices);
      const blocked = devices.filter(d => inspectCertificate(d).blocked).map(d => d.id);
      return tx.select({ id: fiscalCoupons.id, environment: fiscalCoupons.environment, details: fiscalCoupons.detailsB64, signature: fiscalCoupons.signature,
        certificatePem: fiscalDevices.certificatePem,
        couponNo: fiscalCoupons.couponNo, publicKey: fiscalDevices.publicKeyPem, total: fiscalCoupons.total,
        deviceId: fiscalCoupons.deviceId, attempts: fiscalCoupons.attempts })
        .from(fiscalCoupons).innerJoin(fiscalDevices, eq(fiscalDevices.id, fiscalCoupons.deviceId))
        .where(and(eq(fiscalCoupons.status, 'pending'), blocked.length ? notInArray(fiscalCoupons.deviceId, blocked) : undefined))
        .orderBy(asc(fiscalCoupons.environment), asc(fiscalCoupons.couponNo)).limit(limit);
    });
    let sent = 0;
    let failed = 0;
    for (const p of pending) {
      if (inspectCertificate({ ...p, publicKeyPem: p.publicKey }).blocked) continue;
      const attempt = {
        attemptId: randomUUID(), attempt: p.attempts + 1, environment: p.environment, deviceId: p.deviceId,
        couponNo: p.couponNo, total: p.total, startedAt: new Date().toISOString(), scheduled: ctx.role === 'system',
      };
      // Commit the start first. An unmatched start signals an interrupted/unknown outcome.
      await this.dbs.inBusiness(ctx.userId, ctx.businessId, tx =>
        this.ledger.audit(tx, ctx, 'send_started', 'fiscal_coupon', p.id, attempt));
      let httpStatus: number | undefined;
      let update: Partial<typeof fiscalCoupons.$inferInsert>;
      let stop = false;
      try {
        let transactionNo: string;
        if (p.environment === 'simulation') {
          // Simulim: kontrollohet vetëm nënshkrimi, pa dërgim
          if (!verifyBase64(p.details, p.signature, p.publicKey)) throw new AtkError('Nënshkrimi nuk verifikohet', true);
          transactionNo = `SIM-${p.couponNo}`;
        } else {
          transactionNo = (await this.atk.sendCoupon(p.environment, p.details, p.signature)).transactionNo;
        }
        update = { status: 'sent', transactionNo, sentAt: new Date(), lastError: null };
        sent++;
      } catch (e) {
        const err = e instanceof AtkError ? e : new AtkError((e as Error).message, false);
        httpStatus = err.status;
        update = err.permanent ? { status: 'rejected', lastError: err.message } : { lastError: err.message };
        failed++;
        stop = !err.permanent;
        this.log.warn(`Kuponi ${p.couponNo}: ${err.permanent ? 'refuzuar' : 'në pritje'} (${httpStatus ?? 'pa status HTTP'})`);
      }
      await this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => {
        await tx.update(fiscalCoupons).set({ ...update, attempts: sql`${fiscalCoupons.attempts} + 1` }).where(eq(fiscalCoupons.id, p.id));
        const outcome = update.status ?? 'pending';
        await this.ledger.audit(tx, ctx, 'send_' + outcome, 'fiscal_coupon', p.id, {
          ...attempt, outcome, finishedAt: new Date().toISOString(), httpStatus, transactionNo: update.transactionNo,
        });
      });
      if (stop) break;
    }
    const [{ n }] = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) =>
      (await tx.execute<{ n: number }>(sql`select count(*)::int as n from fiscal_coupons where status = 'pending'`)).rows);
    return { sent, failed, pending: n };
  }

  async sendPendingSafe(ctx: BusinessContext) {
    try {
      await this.sendPending(ctx);
    } catch (e) {
      this.log.error(`Dërgimi i kuponëve dështoi: ${(e as Error).message}`);
    }
  }

  list(ctx: BusinessContext, q: z.infer<typeof CouponQuery>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const cancels = sql`(select c2.coupon_no from fiscal_coupons c2 where c2.reference_id = ${fiscalCoupons.id} and c2.type = 'cancel')`;
      const returned = sql`(select sum(c3.total) from fiscal_coupons c3 where c3.reference_id = ${fiscalCoupons.id} and c3.type = 'return')`;
      return tx.select({
        id: fiscalCoupons.id, couponNo: fiscalCoupons.couponNo, type: fiscalCoupons.type, environment: fiscalCoupons.environment,
        issuedAt: fiscalCoupons.issuedAt, date: fiscalCoupons.date, operator: fiscalCoupons.operator, deviceName: fiscalDevices.name,
        total: fiscalCoupons.total, totalTax: fiscalCoupons.totalTax, payments: fiscalCoupons.payments, status: fiscalCoupons.status,
        transactionNo: fiscalCoupons.transactionNo, lastError: fiscalCoupons.lastError,
        referenceNo: sql<number | null>`(select r.coupon_no from fiscal_coupons r where r.id = ${fiscalCoupons.referenceId})`,
        cancelledBy: sql<number | null>`${cancels}`,
        returnedTotal: sql<string | null>`${returned}`,
        /** Nga blloku rezervë (numri i letrës) ose nga arka pa lidhje */
        source: sql<'backup' | 'offline' | null>`case
          when exists (select 1 from fiscal_backup_coupons b where b.fiscal_coupon_id = ${fiscalCoupons.id}) then 'backup'
          when exists (select 1 from fiscal_offline_sales o where o.fiscal_coupon_id = ${fiscalCoupons.id}) then 'offline' end`,
      })
        .from(fiscalCoupons).innerJoin(fiscalDevices, eq(fiscalDevices.id, fiscalCoupons.deviceId))
        .where(and(
          q.from ? gte(fiscalCoupons.date, q.from) : undefined, q.to ? lte(fiscalCoupons.date, q.to) : undefined,
          q.status ? eq(fiscalCoupons.status, q.status) : undefined, q.deviceId ? eq(fiscalCoupons.deviceId, q.deviceId) : undefined,
        ))
        .orderBy(desc(fiscalCoupons.issuedAt), desc(fiscalCoupons.couponNo)).limit(500);
    });
  }

  async posItems(ctx: BusinessContext) {
    const rows=await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx.select({
      id: itemsTable.id, code: itemsTable.code, barcode: itemsTable.barcode, name: itemsTable.name, unit: itemsTable.unit,
      vatRate: itemsTable.vatRate, salePrice: itemsTable.salePrice,
      branchPrices:sql<Record<string,string>|null>`(select json_object_agg(b.number::text,p.price::text) from branch_prices p
        join business_branches b on b.id=p.branch where p.item_id=items.id)`,
      packs:sql`(select json_agg(json_build_object('label',u.label,'barcode',u.barcode,'factor',u.factor::text) order by u.label) from stock_units u where u.item_id=items.id)`,
    }).from(itemsTable).where(eq(itemsTable.active, true)).orderBy(asc(itemsTable.code)));
    return rows.map(({branchPrices,...item})=>branchPrices?{...item,branchPrices}:item);
  }

  async recordPrint(ctx: BusinessContext, id: string) {
    const coupon = await this.get(ctx, id);
    if (coupon.status === 'rejected') throw new BadRequestException('Kuponi i refuzuar nuk mund të printohet si kupon fiskal.');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('sef_print:' || ${id}))`);
      const [{ printed }] = (await tx.execute<{ printed: boolean }>(sql`
        select exists(select 1 from audit_log where business_id=${ctx.businessId} and entity_id=${id}
          and entity='fiscal_coupon' and action='print_requested') as printed`)).rows;
      const kind = printed ? 'copy' : 'original';
      await this.ledger.audit(tx, ctx, 'print_requested', 'fiscal_coupon', id, {
        couponNo: coupon.couponNo, kind, offline: coupon.issuedOffline,
      });
      return { ok: true, kind };
    });
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [c] = await tx.select({
        coupon: fiscalCoupons, device: { name: fiscalDevices.name, branchId: fiscalDevices.branchId, posId: fiscalDevices.posId, location: fiscalDevices.location },
      }).from(fiscalCoupons).innerJoin(fiscalDevices, eq(fiscalDevices.id, fiscalCoupons.deviceId)).where(eq(fiscalCoupons.id, id));
      if (!c || (!ctx.permissions.includes('fiscal.read') && c.coupon.createdBy !== ctx.userId)) throw new NotFoundException('Kuponi nuk u gjet');
      const items = c.coupon.type === 'sale'
        ? await this.linesWithReturns(tx, id)
        : await tx.select().from(fiscalCouponItems).where(eq(fiscalCouponItems.couponId, id)).orderBy(asc(fiscalCouponItems.lineNo));
      const rel = { id: fiscalCoupons.id, couponNo: fiscalCoupons.couponNo, type: fiscalCoupons.type, date: fiscalCoupons.date, total: fiscalCoupons.total, status: fiscalCoupons.status };
      const reference = c.coupon.referenceId ? (await tx.select(rel).from(fiscalCoupons).where(eq(fiscalCoupons.id, c.coupon.referenceId)))[0] : null;
      const children = c.coupon.type === 'sale'
        ? await tx.select(rel).from(fiscalCoupons).where(eq(fiscalCoupons.referenceId, id)).orderBy(asc(fiscalCoupons.couponNo)) : [];
      const cancelledBy = children.find((x) => x.type === 'cancel') ?? null;
      const returns = children.filter((x) => x.type === 'return');
      const [stock] = await tx.select({ id: stockDocuments.id, number: stockDocuments.number, status: stockDocuments.status })
        .from(stockDocuments).where(eq(stockDocuments.couponId, id));
      const { detailsB64: _d, signature: _s, ...coupon } = c.coupon;
      // Immutable, sequential coupon numbers keep this ordinal stable even for late offline arrivals.
      const [paper] = (await tx.execute<{ daily: number; offline: boolean; printed: boolean }>(sql`
        select (select count(*)::int from fiscal_coupons where business_id=${ctx.businessId}
          and device_id=${coupon.deviceId} and date=${coupon.date} and coupon_no<=${coupon.couponNo}) as daily,
          (exists(select 1 from fiscal_offline_sales where fiscal_coupon_id=${id}) or
           exists(select 1 from audit_log where business_id=${ctx.businessId} and entity_id=${id}
             and entity='fiscal_coupon' and action='print_requested' and data->>'offline'='true')) as offline,
          exists(select 1 from audit_log where business_id=${ctx.businessId} and entity_id=${id}
            and entity='fiscal_coupon' and action='print_requested') as printed`)).rows;
      const operatorCode = createHash('sha256').update(ctx.businessId + ':' + coupon.createdBy).digest('hex').slice(0, 12).toUpperCase();
      return {
        dailyNo: paper.daily, operatorCode, printed: paper.printed,
        issuedOffline: paper.offline || coupon.status === 'pending' || coupon.attempts > 1,
        ...coupon, device: c.device, items, reference, cancelledBy, returns, stockDocument: stock ?? null,
        returnedTotal: returns.reduce((s, r) => s.plus(r.total), new Decimal(0)).toFixed(2),
        // E vjetra: kuponi i lidhur (shitja për anulimin/kthimin, anulimi për shitjen)
        related: reference ?? cancelledBy,
      };
    });
  }

  /** Raporti ditor: shitjet, anulimet, kthimet, grupet e TVSH-së dhe mënyrat e pagesës, për çdo pajisje. */
  daily(ctx: BusinessContext, date: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.select({
        deviceId: fiscalCoupons.deviceId, deviceName: fiscalDevices.name, type: fiscalCoupons.type, total: fiscalCoupons.total, totalDiscount: fiscalCoupons.totalDiscount,
        taxGroups: fiscalCoupons.taxGroups, payments: fiscalCoupons.payments, status: fiscalCoupons.status, couponNo: fiscalCoupons.couponNo,
      }).from(fiscalCoupons).innerJoin(fiscalDevices, eq(fiscalDevices.id, fiscalCoupons.deviceId))
        .where(eq(fiscalCoupons.date, date)).orderBy(asc(fiscalCoupons.couponNo));
      type Agg = { sales: number; cancels: number; returns: number; total: Decimal; discount: Decimal; byTax: Map<string, { gross: Decimal; net: Decimal; vat: Decimal }>; byPayment: Map<string, Decimal>; first: number; last: number; pending: number };
      const devices = new Map<string, Agg & { deviceName: string }>();
      const all: Agg = { sales: 0, cancels: 0, returns: 0, total: new Decimal(0), discount: new Decimal(0), byTax: new Map(), byPayment: new Map(), first: 0, last: 0, pending: 0 };
      const add = (a: Agg, r: (typeof rows)[number]) => {
        const sign = r.type === 'sale' ? 1 : -1;
        if (r.type === 'sale') a.sales++; else if (r.type === 'return') a.returns++; else a.cancels++;
        if (r.status === 'pending') a.pending++;
        a.first = a.first ? Math.min(a.first, r.couponNo) : r.couponNo;
        a.last = Math.max(a.last, r.couponNo);
        a.total = a.total.plus(new Decimal(r.total).mul(sign));
        a.discount = a.discount.plus(new Decimal(r.totalDiscount).mul(sign));
        for (const g of r.taxGroups as { tax: string; gross: string; net: string; vat: string }[]) {
          const t = a.byTax.get(g.tax) ?? { gross: new Decimal(0), net: new Decimal(0), vat: new Decimal(0) };
          a.byTax.set(g.tax, { gross: t.gross.plus(new Decimal(g.gross).mul(sign)), net: t.net.plus(new Decimal(g.net).mul(sign)), vat: t.vat.plus(new Decimal(g.vat).mul(sign)) });
        }
        for (const p of r.payments as { kind: string; amount: string }[]) a.byPayment.set(p.kind, (a.byPayment.get(p.kind) ?? new Decimal(0)).plus(new Decimal(p.amount).mul(sign)));
      };
      for (const r of rows) {
        let d = devices.get(r.deviceId);
        if (!d) devices.set(r.deviceId, (d = { deviceName: r.deviceName, sales: 0, cancels: 0, returns: 0, total: new Decimal(0), discount: new Decimal(0), byTax: new Map(), byPayment: new Map(), first: 0, last: 0, pending: 0 }));
        add(d, r);
        add(all, r);
      }
      const out = (a: Agg) => ({
        sales: a.sales, cancels: a.cancels, returns: a.returns, pending: a.pending, firstNo: a.first || null, lastNo: a.last || null, total: a.total.toFixed(2), totalDiscount: a.discount.toFixed(2),
        byTax: TAX_CODES.filter((t) => a.byTax.has(t)).map((t) => ({ tax: t, gross: a.byTax.get(t)!.gross.toFixed(2), net: a.byTax.get(t)!.net.toFixed(2), vat: a.byTax.get(t)!.vat.toFixed(2) })),
        byPayment: [...a.byPayment].map(([kind, v]) => ({ kind, amount: v.toFixed(2) })),
      });
      return { date, devices: [...devices].map(([deviceId, d]) => ({ deviceId, deviceName: d.deviceName, ...out(d) })), totals: out(all) };
    });
  }
}
