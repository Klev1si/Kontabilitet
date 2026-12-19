import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { FiscalService } from './fiscal.service';

/**
 * Ridërgimi automatik i kuponëve fiskalë "në pritje" (p.sh. kur ra lidhja me ATK-në): çdo
 * `FISCAL_RESEND_SECONDS` sekonda (parazgjedhur 300). Aktiv si parazgjedhje; çaktivizohet me `FISCAL_RESEND_ENABLED=false`.
 * Kuponët dërgohen me radhë sipas numrit; dërgimi nuk mbivendoset me atë nga arka (një dërgim për biznes njëkohësisht).
 */
@Injectable()
export class FiscalScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('FiscalScheduler');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly fiscal: FiscalService) {}

  onApplicationBootstrap() {
    if (process.env.FISCAL_RESEND_ENABLED === 'false' || (process.env.VITEST && process.env.FISCAL_RESEND_ENABLED !== 'true')) return;
    const seconds = Math.max(30, Number(process.env.FISCAL_RESEND_SECONDS ?? 300) || 300);
    this.log.log(`Ridërgimi i kuponëve në pritje çdo ${seconds} s`);
    this.timer = setInterval(() => void this.tick(), seconds * 1000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.fiscal.runScheduled();
      if (r.businesses) this.log.log(`Kuponë të dërguar: ${r.sent}, të refuzuar: ${r.failed}, ende në pritje: ${r.pending}`);
    } catch (e) {
      this.log.error((e as Error).message);
    } finally {
      this.running = false;
    }
  }
}
