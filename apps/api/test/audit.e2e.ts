import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;
const admin = () => new Client({ connectionString: 'postgres://kontabilist:kontabilist@localhost:5432/kontabilist_test' });

describe('Zinxhiri hash i regjistrit të auditimit', () => {
  let http: ReturnType<typeof request.agent>;
  let biz: string;
  const verify = async () => (await http.get(`/businesses/${biz}/audit/verify`)).body;

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Auditimi', fullName: 'Auditori', email: 'audit@test.ks', password: 'fjalekalim-i-gjate' });
    biz = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Biznesi Audit', categoryKey: 'services', nui: '811555001', vatRegistered: false })).body.id;
    const acc = Object.fromEntries((await http.get(`/businesses/${biz}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    for (const d of ['2026-11-01', '2026-11-02', '2026-11-03']) {
      await http.post(`/businesses/${biz}/journal`).send({
        date: d, description: 'Arkë', post: true,
        lines: [{ accountId: acc['1110'], debit: '10', credit: '0' }, { accountId: acc['4100'], debit: '0', credit: '10' }],
      });
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  it('çdo rresht lidhet me të mëparshmin dhe verifikimi kalon', async () => {
    const v = await verify();
    expect(v).toMatchObject({ ok: true, brokenSeq: null });
    expect(v.checked).toBeGreaterThanOrEqual(4);
    expect(v.lastSeq).toBe(v.checked);
    const db = admin();
    await db.connect();
    const { rows } = await db.query('select seq, prev_hash, hash from audit_log where business_id = $1 order by seq', [biz]);
    await db.end();
    expect(rows[0].prev_hash).toBe('0'.repeat(64));
    for (let i = 1; i < rows.length; i++) expect(rows[i].prev_hash).toBe(rows[i - 1].hash);
  });

  it('aplikacioni nuk mund ta ndryshojë regjistrin', async () => {
    const db = admin();
    await db.connect();
    try {
      await expect(db.query(`update audit_log set action = 'x' where business_id = $1`, [biz])).rejects.toThrow(/nuk ndryshohet/);
    } finally {
      await db.end();
    }
  });

  it('zbulon rreshtin e ndryshuar dhe rreshtat e fshirë', async () => {
    const db = admin();
    await db.connect();
    try {
      const { rows: [orig] } = await db.query('select data from audit_log where business_id = $1 and seq = 2', [biz]);
      await db.query('alter table audit_log disable trigger audit_log_immutable_trg');
      await db.query(`update audit_log set data = '{"ndryshuar":true}' where business_id = $1 and seq = 2`, [biz]);
      await db.query('alter table audit_log enable trigger audit_log_immutable_trg');
      expect(await verify()).toMatchObject({ ok: false, brokenSeq: 2, reason: 'përmbajtja është ndryshuar' });

      await db.query('alter table audit_log disable trigger audit_log_immutable_trg');
      await db.query('update audit_log set data = $2 where business_id = $1 and seq = 2', [biz, orig.data]);
      await db.query('alter table audit_log enable trigger audit_log_immutable_trg');
      expect(await verify()).toMatchObject({ ok: true });
    } finally {
      await db.end();
    }
  });

  it('zbulon fshirjen e rreshtit të fundit', async () => {
    const db = admin();
    await db.connect();
    try {
      const { rows } = await db.query('select max(seq)::int as m from audit_log where business_id = $1', [biz]);
      await db.query('delete from audit_log where business_id = $1 and seq = $2', [biz, rows[0].m]);
      expect(await verify()).toMatchObject({ ok: false, brokenSeq: rows[0].m, reason: 'mungojnë rreshtat e fundit' });
      await db.query('delete from audit_log where business_id = $1 and seq = 2', [biz]);
      expect(await verify()).toMatchObject({ ok: false, brokenSeq: 3, reason: 'mungon rreshti para këtij' });
    } finally {
      await db.end();
    }
  });

  it('nuk verifikon biznesin e dikujt tjetër', async () => {
    const other = request.agent(app.getHttpServer());
    await other.post('/auth/register').send({ firmName: 'Tjetër', fullName: 'Tjetri', email: 'audit2@test.ks', password: 'fjalekalim-i-gjate' });
    expect([403, 404]).toContain((await other.get(`/businesses/${biz}/audit/verify`)).status);
  });
});
