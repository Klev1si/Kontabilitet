import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Qasja në bazë. Lidhet si rol pa privilegje (`kontabilist_app`), kështu RLS zbatohet.
 * Çdo punë me të dhëna bëhet brenda transaksionit ku vendoset konteksti (përdoruesi, biznesi).
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool: Pool;
  readonly db: Db;

  constructor() {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL mungon');
    this.pool = new Pool({ connectionString: url, max: Number(process.env.DATABASE_POOL_MAX ?? 10) });
    this.db = drizzle(this.pool, { schema });
  }

  /** Transaksion pa kontekst përdoruesi: vetëm për regjistrim dhe login. */
  anonymous<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      return fn(tx);
    });
  }

  inBusiness<T>(userId: string, businessId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.user_id', ${userId}, true), set_config('app.business_id', ${businessId}, true)`,
      );
      return fn(tx);
    });
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
