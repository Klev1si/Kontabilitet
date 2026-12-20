const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, rm, symlink, unlink } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { verifyFiles } = require('./verify-restore.cjs');

test('checks file contents and refuses invalid paths', async t => {
  const root = await mkdtemp(join(tmpdir(), 'km-restore-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const business_id = randomUUID();
  const sha256 = createHash('sha256').update('abc').digest('hex');
  const storage_key = [business_id, sha256.slice(0, 2), sha256].join('/');
  const row = { business_id, storage_key, sha256, size: 3 };
  const path = join(root, storage_key);
  await mkdir(dirname(path), { recursive: true });
  assert.equal((await verifyFiles(root, [row])).unreadable, 1);
  await writeFile(path, 'abc');
  assert.deepEqual(await verifyFiles(root, [row]), { checked: 1, invalid: 0, unreadable: 0 });
  assert.equal((await verifyFiles(root, [{ ...row, storage_key: '../abc' }])).invalid, 1);
  await writeFile(path, 'xyz');
  assert.equal((await verifyFiles(root, [row])).invalid, 1);
  await unlink(path);
  await writeFile(join(root, 'other'), 'abc');
  await symlink(join(root, 'other'), path);
  assert.equal((await verifyFiles(root, [row])).invalid, 1);
});
