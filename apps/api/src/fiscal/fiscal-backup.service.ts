import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { nextFree, numberGaps, outageDeadlines, REGISTER_DAYS, REPAIR_HOURS } from '../common/backup-coupons';
import { DbService, type Tx } from '../db/db.service';
import { fiscalBackupBooks, fiscalBackupCoupons, fiscalCoupons, fiscalDevices, fiscalOutages, fiscalSettings } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import { CouponSchema, FiscalService, kosovoDate } from './fiscal.service';

const isoTime = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

export const BookSchema = z.object({
  deviceId: z.uuid(),
  series: z.string().trim().min(1, 'Shëno serinë e bllokut').max(20).transform((v) => v.toUpperCase()),
  firstNo: z.coerce.number().int().min(1).max(99_999_999),
  lastNo: z.coerce.number().int().min(1).max(99_999_999),
  receivedOn: z.iso.date(),
  note: z.string().trim().max(200).nullish().transform((v) => v || null),
}).refine((b) => b.lastNo >= b.firstNo, { message: 'Numri i fundit është para të parit', path: ['lastNo'] })
  .refine((b) => b.lastNo - b.firstNo < 10_000, { message: 'Një bllok ka më së shumti 10 000 kuponë', path: ['lastNo'] });
export const BookUpdateSchema = z.object({
  active: z.boolean().optional(),
  note: z.string().trim().max(200).nullish().transform((v) => v || null),
});

export const OutageSchema = z.object({
  deviceId: z.uuid(),
  startedAt: isoTime,
  reason: z.string().trim().min(3, 'Shëno arsyen (p.sh. prishje, mungesë rryme)').max(200),
  notice: z.string().trim().max(120).nullish().transform((v) => v || null),
});
export const OutageUpdateSchema = z.object({
  endedAt: isoTime.nullish(),
  reason: z.string().trim().min(3).max(200).optional(),
  notice: z.string().trim().max(120).nullish().transform((v) => v || null),
});

export const RegisterSchema = CouponSchema.omit({ deviceId: true }).extend({
  bookId: z.uuid(),
  number: z.coerce.number().int().min(1),
  /** Koha e shkruar në kuponin e letrës */
  issuedAt: isoTime,
});
export const VoidSchema = z.object({
  bookId: z.uuid(),
  outageId: z.uuid(),
  number: z.coerce.number().int().min(1),
  reason: z.string().trim().min(3, 'Shëno pse kuponi është i prishur').max(200),
});

/**
 * Blloqet rezervë: kur arka fiskale nuk punon, shitja shkruhet në kupon letre nga blloku i vulosur;
 * pas rregullimit çdo kupon letre regjistrohet si kupon fiskal me kohën origjinale ose shënohet i prishur.
 */
@Injectable()
export class FiscalBackupService {
  constructor(private readonly dbs: DbService, private readonly fiscal: FiscalService, private readonly ledger: LedgerService) {}

  overview(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [row] = await tx.select({ environment: fiscalSettings.environment }).from(fiscalSettings);
      const s = { environment: row?.environment ?? 'simulation' };
      const devices = await tx.select({ id: fiscalDevices.id, name: fiscalDevices.name, location: fiscalDevices.location, active: fiscalDevices.active, environment: fiscalDevices.environment })
        .from(fiscalDevices).orderBy(fiscalDevices.name);
      const deviceName = new Map(devices.map((d) => [d.id, d.name]));

      const coupons = await tx.select({
        id: fiscalBackupCoupons.id, bookId: fiscalBackupCoupons.bookId, outageId: fiscalBackupCoupons.outageId, number: fiscalBackupCoupons.number,
        issuedAt: fiscalBackupCoupons.issuedAt, status: fiscalBackupCoupons.status, voidReason: fiscalBackupCoupons.voidReason,
        createdAt: fiscalBackupCoupons.createdAt, fiscalCouponId: fiscalBackupCoupons.fiscalCouponId,
        couponNo: fiscalCoupons.couponNo, total: fiscalCoupons.total, couponStatus: fiscalCoupons.status, date: fiscalCoupons.date,
        series: fiscalBackupBooks.series,
      }).from(fiscalBackupCoupons)
        .innerJoin(fiscalBackupBooks, eq(fiscalBackupBooks.id, fiscalBackupCoupons.bookId))
        .leftJoin(fiscalCoupons, eq(fiscalCoupons.id, fiscalBackupCoupons.fiscalCouponId))
        .orderBy(desc(fiscalBackupCoupons.issuedAt), desc(fiscalBackupCoupons.number));

      const books = (await tx.select().from(fiscalBackupBooks).orderBy(desc(fiscalBackupBooks.active), fiscalBackupBooks.series, fiscalBackupBooks.firstNo))
        .map((b) => {
          const used = coupons.filter((c) => c.bookId === b.id);
          const nums = used.map((c) => c.number);
          const size = b.lastNo - b.firstNo + 1;
          return {
            id: b.id, deviceId: b.deviceId, deviceName: deviceName.get(b.deviceId) ?? '', series: b.series, firstNo: b.firstNo, lastNo: b.lastNo,
            receivedOn: b.receivedOn, note: b.note, active: b.active, size,
            registered: used.filter((c) => c.status === 'registered').length, voided: used.filter((c) => c.status === 'void').length,
            remaining: size - used.length, next: nextFree(b.firstNo, b.lastNo, nums), gaps: numberGaps(b.firstNo, nums),
          };
        });

      const now = new Date();
      const outages = (await tx.select().from(fiscalOutages).orderBy(desc(fiscalOutages.startedAt))).map((o) => {
        const d = outageDeadlines(o.startedAt);
        const used = coupons.filter((c) => c.outageId === o.id);
        const late = used.filter((c) => c.status === 'registered' && c.createdAt > d.registerBy).length;
        return {
          id: o.id, deviceId: o.deviceId, deviceName: deviceName.get(o.deviceId) ?? '', startedAt: o.startedAt, endedAt: o.endedAt,
          reason: o.reason, notice: o.notice, repairBy: d.repairBy, registerBy: d.registerBy,
          open: o.endedAt === null,
          repairOverdue: (o.endedAt ?? now) > d.repairBy,
          registerOverdue: now > d.registerBy,
          registered: used.filter((c) => c.status === 'registered').length, voided: used.filter((c) => c.status === 'void').length,
          total: used.filter((c) => c.status === 'registered').reduce((a, c) => a + Number(c.total), 0).toFixed(2),
          late,
        };
      });

      return {
        environment: s.environment,
        rules: { repairHours: REPAIR_HOURS, registerDays: REGISTER_DAYS },
        devices: devices.filter((d) => d.active && d.environment === s.environment).map(({ id, name, location }) => ({ id, name, location })),
        books, outages,
        coupons: coupons.slice(0, 300),
      };
    });
  }

  // ---------- Blloqet ----------

  createBook(ctx: BusinessContext, b: z.infer<typeof BookSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.device(tx, b.deviceId);
      const [row] = await tx.insert(fiscalBackupBooks).values({ businessId: ctx.businessId, ...b, createdBy: ctx.userId }).returning();
      await this.ledger.audit(tx, ctx, 'create', 'fiscal_backup_book', row.id, { series: b.series, firstNo: b.firstNo, lastNo: b.lastNo });
      return row;
    });
  }

  updateBook(ctx: BusinessContext, id: string, b: z.infer<typeof BookUpdateSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [row] = await tx.update(fiscalBackupBooks).set({
        ...(b.active !== undefined ? { active: b.active } : {}), ...(b.note !== undefined ? { note: b.note } : {}),
      }).where(eq(fiscalBackupBooks.id, id)).returning();
      if (!row) throw new NotFoundException('Blloku nuk u gjet');
      await this.ledger.audit(tx, ctx, 'update', 'fiscal_backup_book', id, b);
      return row;
    });
  }

  deleteBook(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [row] = await tx.delete(fiscalBackupBooks).where(eq(fiscalBackupBooks.id, id)).returning({ id: fiscalBackupBooks.id });
      if (!row) throw new NotFoundException('Blloku nuk u gjet');
      await this.ledger.audit(tx, ctx, 'delete', 'fiscal_backup_book', id, {});
      return { ok: true };
    });
  }

  // ---------- Ndërprerjet ----------

  startOutage(ctx: BusinessContext, o: z.infer<typeof OutageSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.device(tx, o.deviceId);
      const [row] = await tx.insert(fiscalOutages).values({ businessId: ctx.businessId, ...o, createdBy: ctx.userId }).returning();
      await this.ledger.audit(tx, ctx, 'create', 'fiscal_outage', row.id, { deviceId: o.deviceId, startedAt: o.startedAt, reason: o.reason });
      return row;
    });
  }

  updateOutage(ctx: BusinessContext, id: string, o: z.infer<typeof OutageUpdateSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [row] = await tx.update(fiscalOutages).set({
        ...(o.endedAt !== undefined ? { endedAt: o.endedAt } : {}),
        ...(o.reason !== undefined ? { reason: o.reason } : {}),
        ...(o.notice !== undefined ? { notice: o.notice } : {}),
      }).where(eq(fiscalOutages.id, id)).returning();
      if (!row) throw new NotFoundException('Ndërprerja nuk u gjet');
      await this.ledger.audit(tx, ctx, o.endedAt ? 'close' : 'update', 'fiscal_outage', id, o);
      return row;
    });
  }

  deleteOutage(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [row] = await tx.delete(fiscalOutages).where(eq(fiscalOutages.id, id)).returning({ id: fiscalOutages.id });
      if (!row) throw new NotFoundException('Ndërprerja nuk u gjet');
      await this.ledger.audit(tx, ctx, 'delete', 'fiscal_outage', id, {});
      return { ok: true };
    });
  }

  // ---------- Kuponët e letrës ----------

  /**
   * Regjistron kuponin e letrës si kupon fiskal shitjeje me kohën e shkruar në letër. Ndërprerja gjendet
   * nga koha; kuponi shkon te ATK-ja si çdo kupon tjetër (ATK mund ta refuzojë kohën e vjetër: shihet si i refuzuar).
   */
  async register(ctx: BusinessContext, input: z.infer<typeof RegisterSchema>) {
    const couponId = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const book = await this.book(tx, input.bookId);
      const outage = await this.outageAt(tx, book.deviceId, input.issuedAt);
      await this.numberFree(tx, book, input.number);
      await this.monthOpen(tx, kosovoDate(input.issuedAt));
      const id = await this.fiscal.issueSaleTx(tx, ctx, { deviceId: book.deviceId, items: input.items, payments: input.payments }, input.issuedAt);
      await tx.insert(fiscalBackupCoupons).values({
        businessId: ctx.businessId, bookId: book.id, outageId: outage.id, number: input.number, issuedAt: input.issuedAt,
        status: 'registered', fiscalCouponId: id, createdBy: ctx.userId,
      });
      await this.ledger.audit(tx, ctx, 'register', 'fiscal_backup_coupon', id, { series: book.series, number: input.number });
      return id;
    });
    await this.fiscal.sendPendingSafe(ctx);
    return this.fiscal.get(ctx, couponId);
  }

  /** Kuponi i letrës i prishur ose i anuluar me dorë: shënohet që numri të mos mbetet vrimë. */
  voidNumber(ctx: BusinessContext, input: z.infer<typeof VoidSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const book = await this.book(tx, input.bookId);
      const [o] = await tx.select().from(fiscalOutages).where(and(eq(fiscalOutages.id, input.outageId), eq(fiscalOutages.deviceId, book.deviceId)));
      if (!o) throw new BadRequestException('Ndërprerja nuk është e kësaj pajisjeje');
      await this.numberFree(tx, book, input.number);
      const [row] = await tx.insert(fiscalBackupCoupons).values({
        businessId: ctx.businessId, bookId: book.id, outageId: o.id, number: input.number, issuedAt: o.startedAt,
        status: 'void', voidReason: input.reason, createdBy: ctx.userId,
      }).returning();
      await this.ledger.audit(tx, ctx, 'void', 'fiscal_backup_coupon', row.id, { series: book.series, number: input.number, reason: input.reason });
      return row;
    });
  }

  // ---------- Ndihmëse ----------

  private async device(tx: Tx, id: string) {
    const [d] = await tx.select({ id: fiscalDevices.id }).from(fiscalDevices).where(eq(fiscalDevices.id, id));
    if (!d) throw new NotFoundException('Pajisja nuk u gjet');
    return d;
  }

  private async book(tx: Tx, id: string) {
    const [b] = await tx.select().from(fiscalBackupBooks).where(eq(fiscalBackupBooks.id, id));
    if (!b) throw new NotFoundException('Blloku nuk u gjet');
    if (!b.active) throw new BadRequestException('Blloku është çaktivizuar');
    return b;
  }

  private async outageAt(tx: Tx, deviceId: string, at: Date) {
    if (at.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('Koha e kuponit të letrës është në të ardhmen');
    const [o] = (await tx.execute<{ id: string }>(sql`
      select id from fiscal_outages where device_id = ${deviceId}
         and started_at <= ${at.toISOString()}::timestamptz and coalesce(ended_at, now()) >= ${at.toISOString()}::timestamptz limit 1`)).rows;
    if (!o) {
      throw new BadRequestException('Koha e kuponit të letrës nuk bie brenda asnjë ndërprerjeje të kësaj pajisjeje: shëno ndërprerjen më parë');
    }
    return o;
  }

  private async numberFree(tx: Tx, book: typeof fiscalBackupBooks.$inferSelect, n: number) {
    if (n < book.firstNo || n > book.lastNo) {
      throw new BadRequestException(`Numri ${n} nuk është në bllokun ${book.series} (${book.firstNo}–${book.lastNo})`);
    }
    const [x] = await tx.select({ status: fiscalBackupCoupons.status }).from(fiscalBackupCoupons)
      .where(and(eq(fiscalBackupCoupons.bookId, book.id), eq(fiscalBackupCoupons.number, n)));
    if (x) throw new BadRequestException(`Kuponi ${book.series} ${n} është shënuar më parë (${x.status === 'void' ? 'i prishur' : 'i regjistruar'})`);
  }

  private async monthOpen(tx: Tx, date: string) {
    const [y, m] = date.split('-').map(Number);
    const [p] = (await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from fiscal_periods where year = ${y} and month = ${m} and status = 'closed'`)).rows;
    if (p.n > 0) {
      throw new BadRequestException(`Muaji ${String(m).padStart(2, '0')}.${y} është mbyllur: rihape te Periudhat për ta regjistruar kuponin e letrës në datën e vet`);
    }
  }
}
