import { Client } from 'pg';
import { runMigrations } from '../src/db/migrate';

const ADMIN = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://kontabilist:kontabilist@localhost:5432/postgres';
const DB = 'kontabilist_test';

/** Krijon nga e para bazën e testeve dhe ekzekuton migrimet. */
export default async function setup() {
  const c = new Client({ connectionString: ADMIN });
  await c.connect();
  await c.query(`drop database if exists ${DB} with (force)`);
  await c.query(`create database ${DB}`);
  await c.end();
  const adminUrl = ADMIN.replace(/\/[^/]*$/, `/${DB}`);
  await runMigrations(adminUrl);
  process.env.DATABASE_URL = 'postgres://kontabilist_app:kontabilist_app@localhost:5432/' + DB;
}
