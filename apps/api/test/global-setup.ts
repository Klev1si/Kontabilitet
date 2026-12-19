import { Client } from 'pg';
import { runMigrations } from '../src/db/migrate';
import { maintenanceUrl, testAdminUrl } from './database';

const DB = 'kontabilist_test';

/** Krijon nga e para bazën e testeve dhe ekzekuton migrimet. */
export default async function setup() {
  const c = new Client({ connectionString: maintenanceUrl });
  await c.connect();
  await c.query(`drop database if exists ${DB} with (force)`);
  await c.query(`create database ${DB}`);
  await c.end();
  await runMigrations(testAdminUrl);
}
