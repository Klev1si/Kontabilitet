import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { RemindersService } from './reminders.service';

/**
 * Puna e përditshme: me `REMINDERS_ENABLED=true` kontrollon çdo 15 minuta dhe, pas orës 8 (koha e Kosovës),
 * dërgon kujtesat e ditës dhe njoftimet. Përsëritja është e sigurt: çdo hap dhe njoftim dërgohet një herë.
 */
@Injectable()
export class RemindersScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('RemindersScheduler');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly rem: RemindersService) {}

  onApplicationBootstrap() {
    if (process.env.REMINDERS_ENABLED !== 'true') return;
    const hour = Number(process.env.REMINDERS_HOUR ?? 8);
    this.log.log(`Kujtesat automatike janë aktive (nga ora ${hour})`);
    this.timer = setInterval(() => this.tick(hour), 15 * 60_000);
    setTimeout(() => this.tick(hour), 10_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(hour: number) {
    const now = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    if (this.running || now < hour) return;
    this.running = true;
    try {
      const r = await this.rem.runScheduled();
      if (r.reminders || r.digests || r.failed) this.log.log(`Kujtesa: ${r.reminders}, dështuan: ${r.failed}, njoftime: ${r.digests}`);
    } catch (e) {
      this.log.error((e as Error).message);
    } finally {
      this.running = false;
    }
  }
}
