// Run once against a restored database and volume. Never use the API's RLS-filtered role.
const { createHash } = require('node:crypto');
const { realpath, stat } = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { join } = require('node:path');

async function verifyFiles(directory, rows) {
  const root = await realpath(directory);
  if (!(await stat(root)).isDirectory()) throw new Error('Invalid volume');
  const totals = { checked: 0, invalid: 0, unreadable: 0 };
  for (const { business_id, storage_key, sha256, size } of rows) {
    totals.checked++;
    if (!/^[0-9a-f-]{36}$/.test(business_id) || !/^[0-9a-f]{64}$/.test(sha256)
        || storage_key !== [business_id, sha256.slice(0, 2), sha256].join('/')) {
      totals.invalid++;
      continue;
    }
    const path = join(root, storage_key);
    try {
      if (await realpath(path) !== path) {
        totals.invalid++;
        continue;
      }
      const info = await stat(path);
      if (!info.isFile() || info.size !== size) {
        totals.invalid++;
        continue;
      }
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      if (hash.digest('hex') !== sha256) totals.invalid++;
    } catch {
      totals.unreadable++;
    }
  }
  return totals;
}

async function main() {
  const { Client } = require('pg');
  const { RESTORE_DATABASE_URL, ATTACHMENTS_DIR } = process.env;
  if (!RESTORE_DATABASE_URL || !ATTACHMENTS_DIR) throw new Error('Missing configuration');
  const client = new Client({ connectionString: RESTORE_DATABASE_URL, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    // Fail on restricted visibility instead of reporting a misleading empty result.
    await client.query('SET LOCAL row_security = off');
    const counts = await client.query(`SELECT
      (SELECT count(*) FROM public.users) AS users,
      (SELECT count(*) FROM public.businesses) AS businesses,
      (SELECT count(*) FROM public.invoices) AS invoices`);
    const files = await client.query(`
      SELECT business_id, storage_key, sha256, size FROM public.attachments WHERE deleted_at IS NULL
      UNION
      SELECT business_id, storage_key, sha256, size FROM public.client_documents`);
    await client.query('ROLLBACK');
    const totals = await verifyFiles(ATTACHMENTS_DIR, files.rows);
    console.log(JSON.stringify({ ...counts.rows[0], ...totals }));
    if (totals.invalid || totals.unreadable || counts.rows[0].users === '0') process.exitCode = 1;
  } finally {
    await client.end();
  }
}

module.exports = { verifyFiles };
if (require.main === module) main().catch(() => {
  console.error('Verifikimi dështoi. Kontrollo RESTORE_DATABASE_URL, të drejtat e leximit, skemën dhe ATTACHMENTS_DIR.');
  process.exitCode = 1;
});
