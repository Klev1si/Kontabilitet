import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { totpCode, totpStep } from '../src/auth/totp';

let app: INestApplication;
const PASSWORD = 'fjalekalim-i-gjate';

describe('Verifikimi me dy hapa (TOTP)', () => {
  let owner: ReturnType<typeof request.agent>;
  let firmId: string;
  let business: string;
  let secret: string;
  let recovery: string[];
  const agent = () => request.agent(app.getHttpServer());
  /** Çdo kod i ri në hapin tjetër 30-sekondësh, sepse i njëjti hap nuk pranohet dy herë. */
  let now = Date.UTC(2026, 11, 6, 9, 0, 0);
  const nextCode = () => {
    now += 30_000;
    vi.setSystemTime(now);
    return totpCode(secret, totpStep(now));
  };

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    owner = agent();
    const reg = await owner.post('/auth/register').send({ firmName: 'Zyra 2FA', fullName: 'Besa Hoxha', email: '2fa-owner@test.ks', password: PASSWORD });
    firmId = reg.body.firmId;
    business = (await owner.post('/businesses').send({ firmId, name: 'Biznesi 2FA', categoryKey: 'services', vatRegistered: false })).body.id;
  });

  afterAll(async () => {
    vi.useRealTimers();
    await app?.close();
  });

  it('ndryshimi i fjalëkalimit ruan sesionin aktual dhe mbyll sesionet e tjera', async () => {
    const current = agent();
    const other = agent();
    const email = 'password-change@test.ks';
    const newPassword = 'fjalekalimi-i-ri-2026';
    const change = { currentPassword: PASSWORD, newPassword };
    await current.post('/auth/register').send({ firmName: 'Zyra Test', fullName: 'Test User', email, password: PASSWORD }).expect(201);
    await other.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    await agent().post('/auth/password').send(change).expect(401);
    await current.post('/auth/password').send({ ...change, currentPassword: 'gabim' }).expect(401);
    await current.post('/auth/password').send({ ...change, newPassword: 'shkurt' }).expect(400);
    await current.post('/auth/password').send({ ...change, newPassword: PASSWORD }).expect(400);
    await other.get('/auth/me').expect(200);
    await current.post('/auth/password').send(change).expect(204);
    await current.get('/auth/me').expect(200);
    await other.get('/auth/me').expect(401);
    await agent().post('/auth/login').send({ email, password: PASSWORD }).expect(401);
    const fresh = agent();
    await fresh.post('/auth/login').send({ email, password: newPassword }).expect(200);
    await fresh.get('/auth/me').expect(200);
  });

  it('ndryshimi i fjalëkalimit zhvlerëson sfidat e hapura për kodin e dytë', async () => {
    const current = agent();
    const email = 'password-2fa@test.ks';
    const newPassword = 'fjalekalimi-i-ri-2026';
    await current.post('/auth/register').send({ firmName: 'Zyra Test', fullName: 'Test User', email, password: PASSWORD }).expect(201);
    const setup = await current.post('/auth/2fa/setup').send({ password: PASSWORD }).expect(200);
    const codeFor = () => totpCode(setup.body.secret, totpStep(now));
    await current.post('/auth/2fa/enable').send({ code: codeFor() }).expect(200);
    const old = await agent().post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    await current.post('/auth/password').send({ currentPassword: PASSWORD, newPassword }).expect(204);
    now += 30_000;
    vi.setSystemTime(now);
    await agent().post('/auth/login/verify').send({ challenge: old.body.challenge, code: codeFor() }).expect(401);
    const fresh = agent();
    const login = await fresh.post('/auth/login').send({ email, password: newPassword }).expect(200);
    await fresh.post('/auth/login/verify').send({ challenge: login.body.challenge, code: codeFor() }).expect(200);
    await fresh.get('/auth/me').expect(200);
  });

  it('pa 2FA: statusi joaktiv, kyçja jep sesion menjëherë', async () => {
    expect((await owner.get('/auth/2fa')).body).toEqual({ enabled: false, enabledAt: null, pending: false, recoveryCodesLeft: 0, requiredBy: [] });
    const me = (await owner.get('/auth/me')).body;
    expect(me).toMatchObject({ twoFactorEnabled: false, twoFactorSetupRequired: false, firms: [{ id: firmId, requireTwoFactor: false }] });
  });

  it('aktivizimi: fjalëkalimi, kodi QR, kodi i parë; kthehen 10 kode rezervë', async () => {
    expect((await owner.post('/auth/2fa/setup').send({ password: 'gabim' })).status).toBe(401);
    const s = await owner.post('/auth/2fa/setup').send({ password: PASSWORD });
    expect(s.status).toBe(200);
    expect(s.body.uri).toBe(`otpauth://totp/Kontabilist%3A2fa-owner%40test.ks?secret=${s.body.secret}&issuer=Kontabilist&algorithm=SHA1&digits=6&period=30`);
    secret = s.body.secret;
    expect((await owner.get('/auth/2fa')).body).toMatchObject({ enabled: false, pending: true });
    expect((await owner.post('/auth/2fa/enable').send({ code: '000000' })).status).toBe(401);
    const e = await owner.post('/auth/2fa/enable').send({ code: nextCode() });
    expect(e.status).toBe(200);
    recovery = e.body.recoveryCodes;
    expect(recovery).toHaveLength(10);
    expect((await owner.get('/auth/2fa')).body).toMatchObject({ enabled: true, pending: false, recoveryCodesLeft: 10 });
    expect((await owner.post('/auth/2fa/setup').send({ password: PASSWORD })).status).toBe(409);
  });

  it('kyçja: fjalëkalimi jep vetëm token për hapin e dytë; ai token nuk është sesion', async () => {
    const a = agent();
    const r = await a.post('/auth/login').send({ email: '2fa-owner@test.ks', password: PASSWORD });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ twoFactorRequired: true, challenge: expect.any(String) });
    expect(r.headers['set-cookie']).toBeUndefined();
    expect((await a.get('/auth/me')).status).toBe(401);
    expect((await request(app.getHttpServer()).get('/auth/me').set('Authorization', `Bearer ${r.body.challenge}`)).status).toBe(401);

    const code = nextCode();
    const ok = await a.post('/auth/login/verify').send({ challenge: r.body.challenge, code });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ method: 'totp' });
    expect((await a.get(`/businesses/${business}`)).status).toBe(200);

    // I njëjti kod nuk pranohet herën e dytë.
    const again = await agent().post('/auth/login').send({ email: '2fa-owner@test.ks', password: PASSWORD });
    expect((await agent().post('/auth/login/verify').send({ challenge: again.body.challenge, code })).status).toBe(401);
  });

  it('kodi rezervë hyn një herë; tokeni i skaduar refuzohet', async () => {
    const r = await agent().post('/auth/login').send({ email: '2fa-owner@test.ks', password: PASSWORD });
    const a = agent();
    const ok = await a.post('/auth/login/verify').send({ challenge: r.body.challenge, code: recovery[0].toUpperCase() });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ method: 'recovery', recoveryCodesLeft: 9 });
    const r2 = await agent().post('/auth/login').send({ email: '2fa-owner@test.ks', password: PASSWORD });
    const used = await agent().post('/auth/login/verify').send({ challenge: r2.body.challenge, code: recovery[0] });
    expect(used.status).toBe(401);
    expect(used.body.message).toContain('përdorur');

    now += 6 * 60_000;
    vi.setSystemTime(now);
    const late = await agent().post('/auth/login/verify').send({ challenge: r2.body.challenge, code: recovery[1] });
    expect(late.status).toBe(401);
    expect(late.body.message).toContain('skadoi');
  });

  it('pas 5 kodeve të gabuara bllokohet 15 minuta, edhe për kodin e saktë', async () => {
    // Një kyçje e suksesshme e zeron numëruesin e gabimeve.
    const r0 = await agent().post('/auth/login').send({ email: '2fa-owner@test.ks', password: PASSWORD });
    expect((await agent().post('/auth/login/verify').send({ challenge: r0.body.challenge, code: nextCode() })).status).toBe(200);
    const r = await agent().post('/auth/login').send({ email: '2fa-owner@test.ks', password: PASSWORD });
    for (let i = 0; i < 5; i++) {
      expect((await agent().post('/auth/login/verify').send({ challenge: r.body.challenge, code: '111111' })).status).toBe(401);
    }
    const locked = await agent().post('/auth/login/verify').send({ challenge: r.body.challenge, code: nextCode() });
    expect(locked.status).toBe(429);
    expect(locked.body.message).toContain('minutash');
    now += 16 * 60_000;
    vi.setSystemTime(now);
    const r2 = await agent().post('/auth/login').send({ email: '2fa-owner@test.ks', password: PASSWORD });
    expect((await agent().post('/auth/login/verify').send({ challenge: r2.body.challenge, code: nextCode() })).status).toBe(200);
  });

  it('kodet rezervë të reja zëvendësojnë të vjetrat', async () => {
    const r = await owner.post('/auth/2fa/recovery-codes').send({ code: nextCode() });
    expect(r.status).toBe(200);
    expect(r.body.recoveryCodes).toHaveLength(10);
    expect((await owner.get('/auth/2fa')).body.recoveryCodesLeft).toBe(10);
    const login = await agent().post('/auth/login').send({ email: '2fa-owner@test.ks', password: PASSWORD });
    expect((await agent().post('/auth/login/verify').send({ challenge: login.body.challenge, code: recovery[1] })).status).toBe(401);
    recovery = r.body.recoveryCodes;
  });

  it('zyra e kërkon: anëtari pa 2FA merr sesion të kufizuar derisa ta aktivizojë', async () => {
    // Anëtar i ri i zyrës, pa 2FA.
    const member = agent();
    const reg = await member.post('/auth/register').send({ firmName: 'Zyra tjetër', fullName: 'Driton Berisha', email: '2fa-member@test.ks', password: PASSWORD });
    const { Client } = await import('pg');
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    await c.query(`insert into firm_members (firm_id, user_id, role) values ($1, $2, 'member')`, [firmId, reg.body.userId]);
    await c.end();

    // Administratori pa 2FA nuk mund ta vendosë kërkesën; pronari me 2FA po.
    expect((await member.put(`/auth/firms/${firmId}/two-factor`).send({ requireTwoFactor: true })).status).toBe(403);
    const set = await owner.put(`/auth/firms/${firmId}/two-factor`).send({ requireTwoFactor: true });
    expect(set.status).toBe(200);
    expect(set.body).toEqual({
      requireTwoFactor: true,
      members: [{ fullName: 'Besa Hoxha', email: '2fa-owner@test.ks', enabled: true }, { fullName: 'Driton Berisha', email: '2fa-member@test.ks', enabled: false }],
    });

    const a = agent();
    const login = await a.post('/auth/login').send({ email: '2fa-member@test.ks', password: PASSWORD });
    expect(login.body).toMatchObject({ twoFactorSetupRequired: true });
    expect((await a.get('/auth/me')).body).toMatchObject({ twoFactorSetupRequired: true });
    const blocked = await a.get('/businesses');
    expect(blocked.status).toBe(403);
    expect(blocked.body).toMatchObject({ code: 'two_factor_setup_required' });
    expect((await a.get('/auth/2fa')).body).toMatchObject({ enabled: false, requiredBy: ['Zyra 2FA'] });

    const s = await a.post('/auth/2fa/setup').send({ password: PASSWORD });
    now += 30_000;
    vi.setSystemTime(now);
    expect((await a.post('/auth/2fa/enable').send({ code: totpCode(s.body.secret, totpStep(now)) })).status).toBe(200);
    expect((await a.get('/businesses')).status).toBe(200);
    expect((await a.get('/auth/me')).body).toMatchObject({ twoFactorEnabled: true, twoFactorSetupRequired: false });
  });

  it('çaktivizimi: s\'lejohet kur zyra e kërkon; pastaj me fjalëkalim dhe kod', async () => {
    const blocked = await owner.post('/auth/2fa/disable').send({ password: PASSWORD, code: nextCode() });
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toContain('Zyra 2FA');
    await owner.put(`/auth/firms/${firmId}/two-factor`).send({ requireTwoFactor: false });
    expect((await owner.post('/auth/2fa/disable').send({ password: 'gabim', code: nextCode() })).status).toBe(401);
    expect((await owner.post('/auth/2fa/disable').send({ password: PASSWORD, code: nextCode() })).status).toBe(204);
    expect((await owner.get('/auth/2fa')).body).toMatchObject({ enabled: false, recoveryCodesLeft: 0 });
    const login = await agent().post('/auth/login').send({ email: '2fa-owner@test.ks', password: PASSWORD });
    expect(login.body).toEqual({ userId: expect.any(String) });
  });
});
