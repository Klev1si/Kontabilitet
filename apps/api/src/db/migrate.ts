import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import path from 'node:path';
import { seedReferenceData } from './reference-data';

/** Migrimet dhe të dhënat referuese ekzekutohen si pronar i bazës (DATABASE_ADMIN_URL). */
export async function runMigrations(url = process.env.DATABASE_ADMIN_URL) {
  if (!url) throw new Error('DATABASE_ADMIN_URL mungon');
  const pool = new Pool({ connectionString: url });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedReferenceData(db);
    // Në server: fjalëkalimi i rolit të aplikacionit nuk mbetet ai i migrimit të parë.
    const password = process.env.APP_DB_PASSWORD;
    if (password) {
      const r = await pool.query<{ q: string }>(`select format('ALTER ROLE kontabilist_app WITH PASSWORD %L', $1::text) as q`, [password]);
      await pool.query(r.rows[0].q);
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => console.log('Migrimet u kryen.'))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
