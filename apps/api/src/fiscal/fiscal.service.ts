import { BadRequestException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { buildControlReport, REPORT_TIME_ZONE, type ReportCouponRow } from './control-report';
import { businesses, fiscalCouponPrints, fiscalCoupons, fiscalDevices, fiscalEvents, invoiceLines, invoices, users } from '../db/schema';
import { buildCoupons, type PaymentMethod } from './atk/coupon';
import { certificateMatchesKey, createCsr, decryptSecret, encryptSecret, generateDeviceKey, newVerificationNo, signBase64Payload } from './atk/crypto';
import { CouponType, encodeCitizenCoupon, encodePosCoupon } from './atk/protobuf';
import { FISCAL_PROVIDER, FiscalHttpError, type AtkEnv, type FiscalProvider } from './fiscal-provider';

const id18 = (label: string) => z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,18}$/, `${label}: numër i plotë`));

export const DeviceSchema = z.object({
  env: z.enum(['test', 'prod']).default('test'),
  fiscalizationNo: z.string().trim().min(1, 'Shkruaj numrin e fiskalizimit nga EDI').max(40),
  branchId: id18('ID e njësisë (Branch ID)'),
  posId: id18('ID e pajisjes (POS ID)'),
  applicationId: id18('ID e aplikacionit (nga ATK)'),
  location: z.string().trim().min(2).max(100),
  itemType: z.string().trim().min(1).max(20).default('TT'),
});
export type DeviceInput = z.infer<typeof DeviceSchema>;

export const PAYMENT_METHODS = ['cash', 'card', 'voucher', 'cheque', 'other'] as const;

type CouponKind = 'sale' | 'cancel' | 'return';
const COUPON_TYPE: Record<CouponKind, CouponType> = { sale: CouponType.Sale, cancel: CouponType.Cancel, return: CouponType.Return };
/** Afati për dërgimin e kuponëve të lëshuar pa lidhje (UA 01/2026, neni 44): 48 orë. */
export const OFFLINE_DEADLINE_HOURS = 48;

/**
 * SEF i KM Kontabiliteti: pajisja fiskale, krijimi dhe nënshkrimi i kuponëve, dërgimi te ATK-ja
 * dhe ridërgimi automatik kur lidhja kthehet.
 */
@Injectable()
export class FiscalService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Fiskalizimi');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly dbs: DbService,
    @Inject(FISCAL_PROVIDER) private readonly transport: FiscalProvider,
  ) {}

  onModuleInit() {
    const ms = Number(process.env.FISCAL_RETRY_INTERVAL_MS ?? 60000);
    if (this.transport.enabled && ms > 0) {
      this.timer = setInterval(() => void this.retryDue().catch((e) => this.log.error(e)), ms);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  get providerName() {
    return this.transport.name;
  }

  // ---------- Pajisja ----------

  getDevice(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.deviceView(tx));
  }

  saveDevice(ctx: BusinessContext, input: DeviceInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [cur] = await tx.select().from(fiscalDevices).where(eq(fiscalDevices.businessId, ctx.businessId));
      if (cur) {
        const identityChanged = (['env', 'fiscalizationNo', 'branchId', 'posId', 'applicationId'] as const).some((k) => cur[k] !== input[k]);
        const hasCoupons = identityChanged && (await tx.select({ id: fiscalCoupons.id }).from(fiscalCoupons).where(eq(fiscalCoupons.deviceId, cur.id)).limit(1)).length > 0;
        if (hasCoupons) throw new BadRequestException('Pajisja ka kuponë; identiteti i saj te ATK-ja nuk ndryshohet');
        await tx
          .update(fiscalDevices)
          .set({ ...input, ...(identityChanged ? { onboardedAt: null, certificatePem: null, privateKeyEnc: null, publicKeyPem: null, atkBusinessName: null } : {}) })
          .where(eq(fiscalDevices.id, cur.id));
      } else {
        await tx.insert(fiscalDevices).values({ businessId: ctx.businessId, ...input });
      }
      await this.audit(tx, ctx, 'save_device', 'fiscal_device', undefined, input);
      return this.deviceView(tx);
    });
  }

  /**
   * Regjistrimi i pajisjes te ATK-ja (onboarding): krijon çelësin ECDSA P-256 në server,
   * merr kodin e verifikimit, dërgon CSR-në dhe ruan certifikatën e nënshkruar nga ATK-ja.
   */
  async onboard(ctx: BusinessContext) {
    const { device, nui } = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [d] = await tx.select().from(fiscalDevices).where(eq(fiscalDevices.businessId, ctx.businessId));
      if (!d) throw new BadRequestException('Plotëso së pari të dhënat e pajisjes fiskale');
      const [b] = await tx.select({ nui: businesses.nui }).from(businesses).where(eq(businesses.id, ctx.businessId));
      if (!b?.nui) throw new BadRequestException('Biznesi nuk ka NUI; shtoje te të dhënat e biznesit');
      return { device: d, nui: b.nui };
    });
    if (!this.transport.enabled) throw new BadRequestException('Fiskalizimi është i çaktivizuar në server (FISCAL_PROVIDER=none)');
    const env = device.env as AtkEnv;
    const ids = { pos_id: Number(device.posId), branch_id: Number(device.branchId), application_id: Number(device.applicationId) };
    const privateKey = generateDeviceKey();
    let certificate = '';
    let businessName = '';
    try {
      const v = await this.transport.verify(env, nui, { fiscalization_no: device.fiscalizationNo, ...ids });
      businessName = v.business_name;
      const csr = createCsr(privateKey, { nui, posId: device.posId, branchId: device.branchId, businessName });
      const s = await this.transport.signCsr(env, {
        business_name: businessName, business_id: Number(nui), verification_code: v.verification_code, csr, ...ids,
      });
      certificate = s.signed_certificate ?? '';
    } catch (e) {
      const msg = e instanceof FiscalHttpError ? `ATK (${e.status}): ${e.message}` : `ATK nuk u arrit: ${(e as Error).message}`;
      await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.event(tx, ctx.businessId, 'onboard_failed', msg, device.id));
      throw new BadRequestException(`Regjistrimi te ATK-ja dështoi. ${msg}`);
    }
    if (this.transport.name === 'atk' && !certificate) throw new BadRequestException('ATK-ja nuk ktheu certifikatë');
    if (certificate && !certificateMatchesKey(certificate, privateKey)) throw new BadRequestException('Certifikata e ATK-së nuk i përket çelësit të pajisjes');
    const { createPublicKey } = await import('node:crypto');
    const publicKeyPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await tx
        .update(fiscalDevices)
        .set({ privateKeyEnc: encryptSecret(privateKey), publicKeyPem, certificatePem: certificate || null, atkBusinessName: businessName, onboardedAt: new Date() })
        .where(eq(fiscalDevices.id, device.id));
      await this.event(tx, ctx.businessId, 'onboarded', `${env}: ${businessName}`, device.id);
      await this.audit(tx, ctx, 'onboard_device', 'fiscal_device', device.id, { env, businessName });
      return this.deviceView(tx);
    });
  }

  private async deviceView(tx: Tx) {
    const [d] = await tx.select().from(fiscalDevices);
    if (!d) return null;
    const { privateKeyEnc, ...rest } = d;
    return { ...rest, hasKey: !!privateKeyEnc, provider: this.transport.name };
  }

  // ---------- Kuponët ----------

  /** A ka biznesi pajisje fiskale të regjistruar te ATK-ja. */
  async hasOnboardedDevice(tx: Tx) {
    const [d] = await tx.select({ id: fiscalDevices.id }).from(fiscalDevices).where(sql`${fiscalDevices.onboardedAt} is not null`);
    return !!d;
  }

  /**
   * Krijon dhe nënshkruan kuponin brenda transaksionit të faturës. Kthen `null` nëse biznesi
   * nuk ka ende pajisje të regjistruar (fatura mbetet "Në pritje").
   */
  async createCouponInTx(tx: Tx, ctx: BusinessContext, invoiceId: string, kind: CouponKind, reason?: string) {
    const [device] = await tx.select().from(fiscalDevices).where(sql`${fiscalDevices.onboardedAt} is not null`);
    if (!device || !device.privateKeyEnc) return null;
    const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId));
    if (!inv) throw new NotFoundException('Fatura nuk u gjet');
    const [b] = await tx.select().from(businesses).where(eq(businesses.id, inv.businessId));
    if (!b.nui) throw new BadRequestException('Biznesi nuk ka NUI');

    let reference: number | null = null;
    if (kind !== 'sale') {
      const refInvoice = kind === 'cancel' ? inv.id : inv.creditNoteOf;
      const [ref] = refInvoice
        ? await tx.select().from(fiscalCoupons).where(and(eq(fiscalCoupons.invoiceId, refInvoice), eq(fiscalCoupons.type, 'sale')))
        : [];
      if (!ref) return null; // fatura origjinale nuk ka kupon: anulimi/kthimi nuk fiskalizohet
      reference = ref.couponNo;
    }

    const lines = await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id)).orderBy(asc(invoiceLines.lineNo));
    const [u] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, ctx.userId));
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'fiscal_coupon_no:' + inv.businessId}))`);
    const [{ next }] = await tx
      .select({ next: sql<number>`coalesce(max(${fiscalCoupons.couponNo}), 0) + 1` })
      .from(fiscalCoupons)
      .where(eq(fiscalCoupons.businessId, inv.businessId));
    const couponNo = Number(next);
    const verificationNo = newVerificationNo();
    // Kuponi nga blloku letër merr kohën e shitjes së vërtetë (UA 01/2026 neni 45).
    const paper = kind === 'sale' && inv.paperCouponNo && inv.paperSoldAt ? inv : null;
    const issuedAt = paper ? paper.paperSoldAt! : new Date();
    if (paper) reason = `Nga blloku letër, kuponi nr. ${paper.paperCouponNo}`;
    const { pos, citizen } = buildCoupons(
      {
        lines: lines.map((l) => ({ ...l, vatRate: String(Number(l.vatRate)) })),
        netTotal: inv.netTotal, vatTotal: inv.vatTotal, grossTotal: inv.grossTotal,
        vatRegistered: b.vatRegistered, paymentMethod: inv.paymentMethod as PaymentMethod,
      },
      { businessId: b.nui, branchId: device.branchId, posId: device.posId, applicationId: device.applicationId, location: device.location, itemType: device.itemType },
      { couponId: BigInt(couponNo), type: COUPON_TYPE[kind], referenceNo: BigInt(reference ?? 0), verificationNo, time: issuedAt, operator: u?.fullName ?? ctx.userId },
    );
    const key = decryptSecret(device.privateKeyEnc);
    const details = encodePosCoupon(pos).toString('base64');
    const signature = signBase64Payload(details, key);
    const citizenB64 = encodeCitizenCoupon(citizen).toString('base64');
    const qrCode = `${citizenB64}|${signBase64Payload(citizenB64, key)}`;
    const [c] = await tx
      .insert(fiscalCoupons)
      .values({
        businessId: inv.businessId, deviceId: device.id, invoiceId: inv.id, couponNo, type: kind, referenceCouponNo: reference,
        verificationNo, env: device.env, issuedAt, details, signature, qrCode, reason: reason ?? null, createdBy: ctx.userId,
      })
      .returning();
    await this.audit(tx, ctx, 'create_coupon', 'fiscal_coupon', c.id, { couponNo, type: kind, invoiceId: inv.id, reference });
    return c;
  }

  /** Dërgon te ATK-ja kuponët në pritje të një fature (pas commit-it, jashtë transaksionit). */
  async sendPendingForInvoice(ctx: BusinessContext, invoiceId: string) {
    const pending = await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx
        .select({ id: fiscalCoupons.id })
        .from(fiscalCoupons)
        .where(and(eq(fiscalCoupons.invoiceId, invoiceId), eq(fiscalCoupons.status, 'pending')))
        .orderBy(asc(fiscalCoupons.couponNo)),
    );
    for (const p of pending) await this.send(ctx, p.id);
  }

  /** Një përpjekje dërgimi. I njëjti Protobuf dhe nënshkrim përdoren në çdo përpjekje. */
  async send(ctx: Pick<BusinessContext, 'userId' | 'businessId'>, couponId: string) {
    if (!this.transport.enabled) return this.couponRow(ctx, couponId);
    // Marrja e kuponit për dërgim (afat 2 minuta), që i njëjti kupon të mos dërgohet njëkohësisht dy herë.
    const c = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [row] = await tx
        .update(fiscalCoupons)
        .set({ nextAttemptAt: sql`now() + interval '2 minutes'` })
        .where(and(eq(fiscalCoupons.id, couponId), eq(fiscalCoupons.status, 'pending'), sql`${fiscalCoupons.nextAttemptAt} <= now()`))
        .returning();
      return row;
    });
    if (!c) return this.couponRow(ctx, couponId);
    // Anulimi/kthimi dërgohet vetëm pasi të jetë pranuar kuponi i shitjes që i referohet.
    if (c.referenceCouponNo !== null) {
      const ok = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
        const [ref] = await tx
          .select({ status: fiscalCoupons.status })
          .from(fiscalCoupons)
          .where(and(eq(fiscalCoupons.businessId, c.businessId), eq(fiscalCoupons.couponNo, c.referenceCouponNo!)));
        return ref?.status === 'sent';
      });
      if (!ok) {
        await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
          tx.update(fiscalCoupons).set({ nextAttemptAt: new Date(Date.now() + 60_000), lastError: 'Pret fiskalizimin e kuponit origjinal' }).where(eq(fiscalCoupons.id, c.id)),
        );
        return c;
      }
    }

    const result = await this.transport.submitPosCoupon(c.env as AtkEnv, c.details, c.signature);
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const attempts = c.attempts + 1;
      if (result.ok) {
        const [row] = await tx
          .update(fiscalCoupons)
          .set({ status: 'sent', transactionNo: result.transactionNo, attempts, sentAt: new Date(), lastError: null })
          .where(eq(fiscalCoupons.id, c.id))
          .returning();
        if (c.attempts > 0) await this.event(tx, c.businessId, 'connection_restored', `Kuponi ${c.couponNo} u dërgua pas ${attempts} përpjekjesh`, c.deviceId, c.id);
        const late = Date.now() - c.issuedAt.getTime() > OFFLINE_DEADLINE_HOURS * 3600_000;
        if (late) await this.event(tx, c.businessId, 'late', `Kuponi ${c.couponNo} u dërgua pas afatit prej ${OFFLINE_DEADLINE_HOURS} orësh`, c.deviceId, c.id);
        await this.markInvoice(tx, c.invoiceId, c.type, { fiscalStatus: 'fiscalized', fiscalReference: result.transactionNo, fiscalError: null, fiscalizedAt: new Date() });
        return row;
      }
      if (result.retryable) {
        const delayMin = Math.min(2 ** Math.min(attempts, 5), 30);
        const [row] = await tx
          .update(fiscalCoupons)
          .set({ attempts, lastError: result.error, nextAttemptAt: new Date(Date.now() + delayMin * 60_000) })
          .where(eq(fiscalCoupons.id, c.id))
          .returning();
        await this.event(tx, c.businessId, 'send_failed', result.error, c.deviceId, c.id);
        await this.markInvoice(tx, c.invoiceId, c.type, { fiscalError: `Në pritje (pa lidhje me ATK): ${result.error}` });
        return row;
      }
      const [row] = await tx
        .update(fiscalCoupons)
        .set({ status: 'rejected', attempts, lastError: result.error })
        .where(eq(fiscalCoupons.id, c.id))
        .returning();
      await this.event(tx, c.businessId, 'rejected', result.error, c.deviceId, c.id);
      await this.markInvoice(tx, c.invoiceId, c.type, { fiscalStatus: 'failed', fiscalError: `ATK e refuzoi kuponin: ${result.error}` });
      return row;
    });
  }

  /** Kuponi i refuzuar mund të ridërgohet me dorë (p.sh. pas një korrigjimi te ATK-ja). */
  async resend(ctx: BusinessContext, couponId: string) {
    await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [c] = await tx.select().from(fiscalCoupons).where(eq(fiscalCoupons.id, couponId));
      if (!c) throw new NotFoundException('Kuponi nuk u gjet');
      if (c.status === 'sent') throw new BadRequestException('Kuponi është fiskalizuar tashmë');
      await tx.update(fiscalCoupons).set({ status: 'pending', nextAttemptAt: new Date() }).where(eq(fiscalCoupons.id, c.id));
      await this.audit(tx, ctx, 'resend_coupon', 'fiscal_coupon', c.id);
    });
    return this.send(ctx, couponId);
  }

  /** Ridërgimi automatik i kuponëve në pritje, për të gjitha bizneset. */
  async retryDue(limit = 50) {
    if (this.running) return 0;
    this.running = true;
    try {
      const due = await this.dbs.db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.fiscal_worker', 'on', true)`);
        return tx
          .select({ id: fiscalCoupons.id, businessId: fiscalCoupons.businessId, userId: fiscalCoupons.createdBy })
          .from(fiscalCoupons)
          .where(and(eq(fiscalCoupons.status, 'pending'), sql`${fiscalCoupons.nextAttemptAt} <= now()`))
          .orderBy(asc(fiscalCoupons.businessId), asc(fiscalCoupons.couponNo))
          .limit(limit);
      });
      for (const d of due) {
        try {
          await this.send({ userId: d.userId, businessId: d.businessId }, d.id);
        } catch (e) {
          this.log.warn(`Kuponi ${d.id}: ${(e as Error).message}`);
        }
      }
      return due.length;
    } finally {
      this.running = false;
    }
  }

  listCoupons(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx
        .select({
          id: fiscalCoupons.id, couponNo: fiscalCoupons.couponNo, type: fiscalCoupons.type, referenceCouponNo: fiscalCoupons.referenceCouponNo,
          invoiceId: fiscalCoupons.invoiceId, invoiceNumber: invoices.number, verificationNo: fiscalCoupons.verificationNo, env: fiscalCoupons.env,
          issuedAt: fiscalCoupons.issuedAt, status: fiscalCoupons.status, transactionNo: fiscalCoupons.transactionNo,
          attempts: fiscalCoupons.attempts, lastError: fiscalCoupons.lastError, sentAt: fiscalCoupons.sentAt,
          total: invoices.grossTotal,
          overdue: sql<boolean>`${fiscalCoupons.status} = 'pending' and ${fiscalCoupons.issuedAt} < now() - make_interval(hours => ${OFFLINE_DEADLINE_HOURS})`,
        })
        .from(fiscalCoupons)
        .innerJoin(invoices, eq(invoices.id, fiscalCoupons.invoiceId))
        .orderBy(desc(fiscalCoupons.couponNo))
        .limit(500),
    );
  }

  /** Kuponët e një fature, me tekstin e QR-së, për printim. */
  couponsForInvoice(ctx: BusinessContext, invoiceId: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx
        .select({
          id: fiscalCoupons.id, couponNo: fiscalCoupons.couponNo, type: fiscalCoupons.type, referenceCouponNo: fiscalCoupons.referenceCouponNo,
          verificationNo: fiscalCoupons.verificationNo, env: fiscalCoupons.env, issuedAt: fiscalCoupons.issuedAt, qrCode: fiscalCoupons.qrCode,
          status: fiscalCoupons.status, transactionNo: fiscalCoupons.transactionNo, reason: fiscalCoupons.reason, lastError: fiscalCoupons.lastError,
          printCount: sql<number>`(select count(*)::int from fiscal_coupon_prints p where p.coupon_id = "fiscal_coupons"."id")`,
        })
        .from(fiscalCoupons)
        .where(eq(fiscalCoupons.invoiceId, invoiceId))
        .orderBy(asc(fiscalCoupons.couponNo)),
    );
  }

  /**
   * Regjistron një printim të kuponit. I pari është origjinali; të tjerët dalin "KOPJE E KUPONIT".
   */
  recordPrint(ctx: BusinessContext, couponId: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [c] = await tx.select({ id: fiscalCoupons.id }).from(fiscalCoupons).where(eq(fiscalCoupons.id, couponId));
      if (!c) throw new NotFoundException('Kuponi nuk u gjet');
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'fiscal_coupon_print:' + couponId}))`);
      const [{ n }] = await tx
        .select({ n: sql<number>`coalesce(max(${fiscalCouponPrints.printNo}), 0)::int` })
        .from(fiscalCouponPrints)
        .where(eq(fiscalCouponPrints.couponId, couponId));
      const printNo = n + 1;
      await tx.insert(fiscalCouponPrints).values({ businessId: ctx.businessId, couponId, printNo, printedBy: ctx.userId });
      return { printNo, copy: printNo > 1 };
    });
  }

  /** Raporti i kontrollit për periudhën (datat sipas orës së Kosovës), nga kuponët e nënshkruar. */
  controlReport(ctx: BusinessContext, from: string, to: string) {
    if (from > to) throw new BadRequestException('Data e fillimit është pas datës së mbarimit');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [device] = await tx.select({ publicKeyPem: fiscalDevices.publicKeyPem }).from(fiscalDevices).where(eq(fiscalDevices.businessId, ctx.businessId));
      const day = sql`(${fiscalCoupons.issuedAt} at time zone ${REPORT_TIME_ZONE})::date`;
      const rows = await tx
        .select({
          couponNo: fiscalCoupons.couponNo, type: fiscalCoupons.type, status: fiscalCoupons.status, env: fiscalCoupons.env,
          issuedAt: fiscalCoupons.issuedAt, details: fiscalCoupons.details, signature: fiscalCoupons.signature,
        })
        .from(fiscalCoupons)
        .where(and(sql`${day} >= ${from}::date`, sql`${day} <= ${to}::date`))
        .orderBy(asc(fiscalCoupons.couponNo));
      const last = rows.at(-1)?.couponNo ?? 0;
      const numbers = last
        ? await tx.select({ n: fiscalCoupons.couponNo }).from(fiscalCoupons).where(sql`${fiscalCoupons.couponNo} <= ${last}`)
        : [];
      const [b] = await tx.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, ctx.businessId));
      const report = buildControlReport(rows as ReportCouponRow[], {
        from, to, allNumbers: numbers.map((x) => x.n!).filter((n) => n != null), publicKeyPem: device?.publicKeyPem ?? null,
      });
      return { report, businessName: b?.name ?? '' };
    });
  }

  listEvents(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx.select().from(fiscalEvents).orderBy(desc(fiscalEvents.at)).limit(200));
  }

  // ---------- Brendshme ----------

  private async couponRow(ctx: Pick<BusinessContext, 'userId' | 'businessId'>, couponId: string) {
    const [c] = await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx.select().from(fiscalCoupons).where(eq(fiscalCoupons.id, couponId)));
    if (!c) throw new NotFoundException('Kuponi nuk u gjet');
    return c;
  }

  private async markInvoice(tx: Tx, invoiceId: string, type: string, set: Partial<typeof invoices.$inferInsert>) {
    if (type === 'cancel') return; // fatura e anuluar nuk ndryshohet më; gjendja e anulimit është te kuponi
    await tx.update(invoices).set(set).where(and(eq(invoices.id, invoiceId), eq(invoices.status, 'issued')));
  }

  private event(tx: Tx, businessId: string, kind: string, detail: string, deviceId?: string, couponId?: string) {
    return tx.insert(fiscalEvents).values({ businessId, kind, detail: detail.slice(0, 1000), deviceId, couponId });
  }

  private async audit(tx: Tx, ctx: BusinessContext, action: string, entity: string, entityId?: string, data?: unknown) {
    await tx.execute(sql`insert into audit_log (business_id, user_id, action, entity, entity_id, data)
      values (${ctx.businessId}, ${ctx.userId}, ${action}, ${entity}, ${entityId ?? null}, ${data ? JSON.stringify(data) : null}::jsonb)`);
  }
}
