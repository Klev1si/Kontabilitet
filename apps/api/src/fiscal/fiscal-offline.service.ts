import { Injectable } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { OFFLINE_MAX_HOURS } from '../common/backup-coupons';
import { DbService } from '../db/db.service';
import { fiscalCoupons, fiscalOfflineSales } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import { CouponSchema, FiscalService } from './fiscal.service';

export const OfflineSaleSchema = CouponSchema.extend({
  /** ID e shitjes e krijuar nga shfletuesi: dërgimi i dytë (ose shitja që në fakt arriti online) kthen të njëjtin kupon */
  clientId: z.uuid(),
  /** Koha e shitjes në arkë */
  soldAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
  outageAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).optional(),
});
export const SyncSchema = z.object({ sales: z.array(OfflineSaleSchema).min(1).max(100) });

export type SyncResult = {
  clientId: string; ok: boolean; late?: boolean; error?: string;
  coupon?: { id: string; couponNo: number; status: string; total: string };
};

/** Shitjet e arkës pa lidhje: secila në transaksionin e vet, sipas kohës; një gabim nuk ndal të tjerat. */
@Injectable()
export class FiscalOfflineService {
  constructor(private readonly dbs: DbService, private readonly fiscal: FiscalService, private readonly ledger: LedgerService) {}

  async sync(ctx: BusinessContext, sales: z.infer<typeof OfflineSaleSchema>[]) {
    const results: SyncResult[] = [];
    for (const s of [...sales].sort((a, b) => a.soldAt.getTime() - b.soldAt.getTime())) {
      try {
        results.push(await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
          let id = await this.fiscal.byClientId(tx, s.clientId);
          if (!id) {
            if (s.soldAt.getTime() > Date.now() + 5 * 60_000) throw new Error('Koha e shitjes është në të ardhmen: kontrollo orën e kompjuterit të arkës');
            const outageAt = s.outageAt && s.outageAt <= s.soldAt ? s.outageAt : s.soldAt;
            const late = Date.now() - outageAt.getTime() > OFFLINE_MAX_HOURS * 3_600_000;
            id = await this.fiscal.issueSaleTx(tx, ctx, s, s.soldAt);
            await tx.insert(fiscalOfflineSales).values({
              businessId: ctx.businessId, deviceId: s.deviceId, soldAt: s.soldAt, fiscalCouponId: id, late, syncedBy: ctx.userId,
            });
            await this.ledger.audit(tx, ctx, 'offline_sync', 'fiscal_coupon', id, { clientId: s.clientId, soldAt: s.soldAt, outageAt, late });
          }
          const [coupon] = await tx.select({ id: fiscalCoupons.id, couponNo: fiscalCoupons.couponNo, status: fiscalCoupons.status, total: fiscalCoupons.total })
            .from(fiscalCoupons).where(eq(fiscalCoupons.id, id));
          const [o] = await tx.select({ late: fiscalOfflineSales.late }).from(fiscalOfflineSales).where(eq(fiscalOfflineSales.fiscalCouponId, id));
          return { clientId: s.clientId, ok: true, late: o?.late ?? false, coupon };
        }));
      } catch (e) {
        results.push({ clientId: s.clientId, ok: false, error: (e as Error).message });
      }
    }
    if (results.some((r) => r.ok)) await this.fiscal.sendPendingSafe(ctx);
    // Gjendja pas dërgimit te ATK-ja
    const ids = results.flatMap((r) => (r.coupon ? [r.coupon.id] : []));
    if (ids.length) {
      const fresh = await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
        tx.select({ id: fiscalCoupons.id, status: fiscalCoupons.status }).from(fiscalCoupons).where(inArray(fiscalCoupons.id, ids)));
      const st = new Map(fresh.map((r) => [r.id, r.status]));
      for (const r of results) if (r.coupon) r.coupon.status = st.get(r.coupon.id) ?? r.coupon.status;
    }
    return { results, maxHours: OFFLINE_MAX_HOURS };
  }
}
