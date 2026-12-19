import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { BankConnectionsService } from './bank-connections.service';

/**
 * Sinkronizimi automatik me bankat: kontrollohet çdo 15 minuta dhe merren lidhjet që s'janë sinkronizuar prej
 * `BANK_SYNC_MINUTES` minutash (parazgjedhur 360, pra 4 herë në ditë: aq sa lejon PSD2 pa praninë e përdoruesit).
 * Çaktivizohet me `BANK_SYNC_ENABLED=false`.
 */
@Injectable()
export class BankSyncScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('BankSyncScheduler');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly connections: BankConnectionsService) {}

  private minutes() {
    return Math.max(60, Number(process.env.BANK_SYNC_MINUTES ?? 360) || 360);
  }

  onApplicationBootstrap() {
    if (process.env.BANK_SYNC_ENABLED === 'false' || (process.env.VITEST && process.env.BANK_SYNC_ENABLED !== 'true')) return;
    this.log.log(`Sinkronizimi me bankat çdo ${this.minutes()} min`);
    this.timer = setInterval(() => void this.tick(), 15 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.connections.runScheduled(this.minutes());
      if (r.connections || r.failed) this.log.log(`Lidhje të sinkronizuara: ${r.connections}, transaksione të reja: ${r.imported}, me gabim: ${r.failed}`);
    } catch (e) {
      this.log.error((e as Error).message);
    } finally {
      this.running = false;
    }
  }
}
