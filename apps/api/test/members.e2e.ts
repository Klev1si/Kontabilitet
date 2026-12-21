import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let app: INestApplication;

describe('Përdoruesit e biznesit: ftesat, pranimi, rolet', () => {
  let admin: ReturnType<typeof request.agent>;
  let b: string;
  let adminId: string;
  const tokenOf = (link: string) => link.split('/invite/')[1];
  const agent = () => request.agent(app.getHttpServer());
  const asApp = async (userId: string, q: string, params: unknown[]) => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', $1, true)`, [userId]);
      return await c.query(q, params);
    } finally {
      await c.query('rollback').catch(() => undefined);
      await c.end();
    }
  };

  beforeAll(async () => {
    delete process.env.SMTP_URL;
    delete process.env.BREVO_INVITE_API_KEY;
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    admin = agent();
    const reg = await admin.post('/auth/register').send({ firmName: 'Zyra Ftesa', fullName: 'Arta Krasniqi', email: 'ftesa-admin@test.ks', password: 'fjalekalim-i-gjate' });
    adminId = reg.body.userId;
    b = (await admin.post('/businesses').send({ firmId: reg.body.firmId, name: 'Market Ftesa', categoryKey: 'retail', vatRegistered: true })).body.id;
    await admin.post(`/businesses/${b}/bank/accounts`).send({ name: 'Banka' });
    await admin.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' });
  });

  afterAll(async () => {
    await app?.close();
  });

  let ownerToken: string;
  let ownerId: string;

  it('ftesa: kthen lidhjen, email-i regjistrohet, lista e tregon si të hapur', async () => {
    const r = await admin.post(`/businesses/${b}/invitations`).send({ email: ' Pronari@Market.TEST ', roleKey: 'client_owner' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ email: 'pronari@market.test', emailStatus: 'logged', link: expect.stringMatching(/\/invite\/[\w-]{40,}$/) });
    ownerToken = tokenOf(r.body.link);
    const list = (await admin.get(`/businesses/${b}/users`)).body;
    expect(list.firmAdmins).toMatchObject([{ fullName: 'Arta Krasniqi', role: 'owner', twoFactorEnabled: false }]);
    expect(list.firmAdmins[0]).not.toHaveProperty('twoFactorSecret');
    expect(list.permissionLabels['members.manage']).toBeTruthy();
    expect(list.members).toEqual([]);
    expect(list.invitations).toMatchObject([{ email: 'pronari@market.test', roleKey: 'client_owner', roleName: 'Pronari i biznesit (klient)', invitedBy: 'Arta Krasniqi', expired: false }]);
    expect(JSON.stringify(list)).not.toContain(ownerToken);
  });

  it('i ftuari sheh ftesën pa u kyçur; tokeni i gabuar jep 404', async () => {
    const r = await agent().get(`/invitations/${ownerToken}`);
    expect(r.body).toMatchObject({ businessName: 'Market Ftesa', firmName: 'Zyra Ftesa', email: 'pronari@market.test', roleName: 'Pronari i biznesit (klient)', invitedBy: 'Arta Krasniqi', status: 'pending', userExists: false });
    expect((await agent().get('/invitations/jo-ekzistues')).status).toBe(404);
  });

  it('krijon llogarinë me ftesë: pa zyrë të vetën, sheh vetëm këtë biznes me rolin e dhënë', async () => {
    const owner = agent();
    expect((await owner.post(`/invitations/${ownerToken}/register`).send({ fullName: 'Pronari', password: 'shkurt' })).status).toBe(400);
    const r = await owner.post(`/invitations/${ownerToken}/register`).send({ fullName: 'Agim Berisha', password: 'fjalekalim-i-gjate' });
    expect(r.status).toBe(201);
    expect(r.body.businessId).toBe(b);
    ownerId = r.body.userId;
    const me = (await owner.get('/auth/me')).body;
    expect(me).toMatchObject({ email: 'pronari@market.test', fullName: 'Agim Berisha', firms: [] });
    const list = (await owner.get('/businesses')).body;
    expect(list).toHaveLength(1);
    expect(list[0].access.role).toBe('client_owner');
    // Vetëm lexim: nuk krijon fatura, nuk menaxhon përdorues
    const denied = await owner.post(`/businesses/${b}/partners`).send({ name: 'X' });
    expect(denied.status).toBe(403);
    expect(denied.body.message).toBe('Roli juaj nuk lejon shtimin dhe ndryshimin e partnerëve');
    expect((await owner.get(`/businesses/${b}/users`)).status).toBe(403);
    expect((await owner.post(`/businesses/${b}/invitations`).send({ email: 'x@x.test', roleKey: 'cashier' })).status).toBe(403);
    // Kyçja normale funksionon
    expect((await agent().post('/auth/login').send({ email: 'pronari@market.test', password: 'fjalekalim-i-gjate' })).status).toBe(200);
  });

  it('lidhja përdoret vetëm një herë', async () => {
    expect((await agent().get(`/invitations/${ownerToken}`)).body.status).toBe('accepted');
    const again = await agent().post(`/invitations/${ownerToken}/register`).send({ fullName: 'Tjetër', password: 'fjalekalim-i-gjate' });
    expect(again.status).toBe(400);
    expect(again.body.message).toContain('pranuar tashmë');
  });

  it('përdorues ekzistues: pranon vetëm i kyçur me email-in e ftesës', async () => {
    const existing = agent();
    await existing.post('/auth/register').send({ firmName: 'Zyra e Blertës', fullName: 'Blerta Gashi', email: 'blerta@test.ks', password: 'fjalekalim-i-gjate' });
    const inv = await admin.post(`/businesses/${b}/invitations`).send({ email: 'blerta@test.ks', roleKey: 'accountant' });
    const token = tokenOf(inv.body.link);
    expect((await agent().get(`/invitations/${token}`)).body).toMatchObject({ userExists: true, status: 'pending' });
    expect((await agent().post(`/invitations/${token}/register`).send({ fullName: 'Hajdut', password: 'fjalekalim-i-gjate' })).status).toBe(409);
    expect((await agent().post(`/invitations/${token}/accept`)).status).toBe(401);
    const wrong = agent();
    await wrong.post('/auth/login').send({ email: 'pronari@market.test', password: 'fjalekalim-i-gjate' });
    const w = await wrong.post(`/invitations/${token}/accept`);
    expect(w.status).toBe(403);
    expect(w.body.message).toContain('blerta@test.ks');
    const ok = await existing.post(`/invitations/${token}/accept`);
    expect(ok.status).toBe(200);
    const biz = (await existing.get('/businesses')).body.map((x: { name: string; access: { role: string } }) => [x.name, x.access.role]);
    expect(biz).toContainEqual(['Market Ftesa', 'accountant']);
    // Ka zyrën e vet, por në zyrën tonë nuk shton biznese
    const me = (await existing.get('/auth/me')).body;
    expect(me.firms).toHaveLength(1);
  });

  it('nuk fton pronarin e zyrës as anëtarin ekzistues; rol i panjohur', async () => {
    expect((await admin.post(`/businesses/${b}/invitations`).send({ email: 'ftesa-admin@test.ks', roleKey: 'cashier' })).body.message).toContain('pronar ose administrator');
    const dup = await admin.post(`/businesses/${b}/invitations`).send({ email: 'pronari@market.test', roleKey: 'cashier' });
    expect(dup.status).toBe(409);
    expect((await admin.post(`/businesses/${b}/invitations`).send({ email: 'x@x.test', roleKey: 'zot' })).body.message).toContain('Rol i panjohur');
    expect((await admin.post(`/businesses/${b}/invitations`).send({ email: 'jo-email', roleKey: 'cashier' })).status).toBe(400);
  });

  it('ridërgimi ndërron lidhjen; ftesa e dytë për të njëjtin email zëvendëson të parën', async () => {
    const first = await admin.post(`/businesses/${b}/invitations`).send({ email: 'arka@market.test', roleKey: 'cashier' });
    const second = await admin.post(`/businesses/${b}/invitations`).send({ email: 'arka@market.test', roleKey: 'cashier' });
    expect((await agent().get(`/invitations/${tokenOf(first.body.link)}`)).body.status).toBe('revoked');
    const re = await admin.post(`/businesses/${b}/invitations/${second.body.id}/resend`);
    expect(re.status).toBe(200);
    expect(re.body.link).not.toBe(second.body.link);
    expect((await agent().get(`/invitations/${tokenOf(second.body.link)}`)).status).toBe(404);
    const pending = (await admin.get(`/businesses/${b}/users`)).body.invitations.filter((i: { email: string }) => i.email === 'arka@market.test');
    expect(pending).toHaveLength(1);
    const cashier = agent();
    expect((await cashier.post(`/invitations/${tokenOf(re.body.link)}/register`).send({ fullName: 'Drita Arkëtarja', password: 'fjalekalim-i-gjate' })).status).toBe(201);
    expect((await cashier.get(`/businesses/${b}`)).body.access.role).toBe('cashier');
    // Paneli i arkëtarit: asnjë shifër (as arka, banka apo TVSH)
    const d = (await cashier.get(`/businesses/${b}/dashboard`)).body;
    expect(d.liquidity).toBeNull();
    expect(d.deadlines.find((x: { key: string }) => x.key === 'vat')).toBeUndefined();
    expect(d.finance).toBeNull();
    const full = (await admin.get(`/businesses/${b}/dashboard`)).body;
    expect(full.liquidity.accounts.map((x: { kind: string }) => x.kind)).toEqual(['bank', 'cash']);
    expect(full.deadlines.map((x: { key: string }) => x.key)).toContain('vat');
  });

  it('anulimi dhe skadimi e bëjnë ftesën të papërdorshme', async () => {
    const r1 = await admin.post(`/businesses/${b}/invitations`).send({ email: 'anulim@test.ks', roleKey: 'auditor' });
    expect((await admin.delete(`/businesses/${b}/invitations/${r1.body.id}`)).status).toBe(200);
    expect((await admin.delete(`/businesses/${b}/invitations/${r1.body.id}`)).status).toBe(404);
    const t1 = tokenOf(r1.body.link);
    expect((await agent().get(`/invitations/${t1}`)).body.status).toBe('revoked');
    expect((await agent().post(`/invitations/${t1}/register`).send({ fullName: 'Auditori', password: 'fjalekalim-i-gjate' })).body.message).toContain('anuluar');

    const r2 = await admin.post(`/businesses/${b}/invitations`).send({ email: 'skadim@test.ks', roleKey: 'auditor' });
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    await c.query('begin');
    await c.query(`select set_config('app.user_id', $1, true)`, [adminId]);
    await c.query(`update invitations set expires_at = now() - interval '1 day' where id = $1`, [r2.body.id]);
    await c.query('commit');
    await c.end();
    const t2 = tokenOf(r2.body.link);
    expect((await agent().get(`/invitations/${t2}`)).body.status).toBe('expired');
    expect((await agent().post(`/invitations/${t2}/register`).send({ fullName: 'Vonë', password: 'fjalekalim-i-gjate' })).body.message).toContain('skaduar');
    expect((await admin.get(`/businesses/${b}/users`)).body.invitations.find((i: { email: string }) => i.email === 'skadim@test.ks').expired).toBe(true);
  });

  it('ndryshimi i rolit dhe heqja e qasjes', async () => {
    const owner = agent();
    await owner.post('/auth/login').send({ email: 'pronari@market.test', password: 'fjalekalim-i-gjate' });
    const path = `/businesses/${b}/users/${ownerId}`;
    expect((await admin.put(path).send({ roleKey: 'accountant', expectedRoleKey: 'client_owner' })).status).toBe(200);
    expect((await admin.put(path).send({ roleKey: 'cashier', expectedRoleKey: 'client_owner' })).status).toBe(409);
    expect((await owner.post(`/businesses/${b}/partners`).send({ name: 'Klient i ri' })).status).toBe(201);
    expect((await admin.put(`/businesses/${b}/users/${ownerId}`).send({ roleKey: 'zot' })).status).toBe(400);
    const list = (await admin.get(`/businesses/${b}/users`)).body.members.map((m: { fullName: string; roleKey: string }) => [m.fullName, m.roleKey]);
    expect(list).toEqual([['Agim Berisha', 'accountant'], ['Blerta Gashi', 'accountant'], ['Drita Arkëtarja', 'cashier']]);
    expect((await admin.delete(`/businesses/${b}/users/${ownerId}`)).status).toBe(200);
    expect((await owner.get(`/businesses/${b}`)).status).toBe(404);
    expect((await owner.get('/businesses')).body).toEqual([]);
    expect((await admin.delete(`/businesses/${b}/users/${ownerId}`)).status).toBe(404);
  });

  it('baza: ftesa nuk pranohet me UPDATE të drejtpërdrejtë, nuk fshihet, dhe zyra tjetër nuk e sheh', async () => {
    const r = await admin.post(`/businesses/${b}/invitations`).send({ email: 'db@test.ks', roleKey: 'auditor' });
    await expect(asApp(adminId, `update invitations set accepted_at = now(), accepted_by = $2 where id = $1`, [r.body.id, adminId])).rejects.toThrow(/pranohet vetëm nga i ftuari/);
    await expect(asApp(adminId, `delete from invitations where id = $1`, [r.body.id])).rejects.toThrow(/permission denied/);
    await expect(asApp(adminId, `update invitations set email = 'tjeter@test.ks' where id = $1`, [r.body.id])).rejects.toThrow(/biznes ose email tjetër/);
    const other = agent();
    const reg = await other.post('/auth/register').send({ firmName: 'Zyra tjetër', fullName: 'Tjetri', email: 'tjetri-ftesa@test.ks', password: 'fjalekalim-i-gjate' });
    expect((await asApp(reg.body.userId, `select count(*)::int as n from invitations`, [])).rows[0].n).toBe(0);
    expect((await other.get(`/businesses/${b}/users`)).status).toBe(404);
    // Pranimi pa përdorues në sesion refuzohet nga funksioni
    await expect(asApp('', `select app_accept_invitation('x')`, [])).rejects.toThrow(/Duhet të kyçeni/);
  });

  it('auditimi regjistron ftesat dhe pranimet', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    await c.query('begin');
    await c.query(`select set_config('app.user_id', $1, true), set_config('app.business_id', $2, true)`, [adminId, b]);
    const rows = (await c.query(`select action, count(*)::int as n from audit_log where entity in ('invitation','business_member') group by action order by action`)).rows;
    await c.query('rollback');
    await c.end();
    expect(Object.fromEntries(rows.map((r) => [r.action, r.n]))).toMatchObject({ invite: 7, accept: 3, resend: 1, revoke: 1, set_member: 1, remove_member: 1 });
  });

  it('kontabilisti kryesor menaxhon përdoruesit, por jo qasjen e vet; kontabilisti nuk i menaxhon', async () => {
    const join = async (email: string, roleKey: string, fullName: string) => {
      const inv = await admin.post(`/businesses/${b}/invitations`).send({ email, roleKey });
      const a = agent();
      const r = await a.post(`/invitations/${tokenOf(inv.body.link)}/register`).send({ fullName, password: 'fjalekalim-i-gjate' });
      expect(r.status).toBe(201);
      return { a, id: r.body.userId as string };
    };
    const chief = await join('kryesori@market.test', 'chief_accountant', 'Liridona Kryesore');
    const acc = await join('kontabilisti2@market.test', 'accountant', 'Besnik Kontabilisti');

    // Kontabilisti i zakonshëm: pa qasje te përdoruesit
    expect((await acc.a.get(`/businesses/${b}/users`)).status).toBe(403);
    expect((await acc.a.post(`/businesses/${b}/invitations`).send({ email: 'x2@test.ks', roleKey: 'cashier' })).status).toBe(403);

    // Kontabilisti kryesor: sheh listën, fton, ndryshon rolin, heq qasjen
    const list = (await chief.a.get(`/businesses/${b}/users`)).body;
    expect(list.members.map((m: { fullName: string }) => m.fullName)).toContain('Besnik Kontabilisti');
    const inv = await chief.a.post(`/businesses/${b}/invitations`).send({ email: 'arketari2@market.test', roleKey: 'cashier' });
    expect(inv.status).toBe(201);
    expect((await chief.a.post(`/businesses/${b}/invitations/${inv.body.id}/resend`)).status).toBe(200);
    expect((await chief.a.delete(`/businesses/${b}/invitations/${inv.body.id}`)).status).toBe(200);
    expect((await chief.a.put(`/businesses/${b}/users/${acc.id}`).send({ roleKey: 'auditor' })).status).toBe(200);
    expect((await acc.a.get('/businesses')).body[0].access.role).toBe('auditor');
    expect((await chief.a.delete(`/businesses/${b}/users/${acc.id}`)).status).toBe(200);
    expect((await acc.a.get('/businesses')).body).toEqual([]);

    // Jo qasja e vet: as nga API, as drejtpërdrejt në bazë
    const self = await chief.a.put(`/businesses/${b}/users/${chief.id}`).send({ roleKey: 'cashier' });
    expect(self.status).toBe(403);
    expect(self.body.message).toMatch(/qasjen tuaj/);
    expect((await chief.a.delete(`/businesses/${b}/users/${chief.id}`)).status).toBe(403);
    await expect(asApp(chief.id, `update business_members set role_key = 'auditor' where user_id = $1`, [chief.id])).rejects.toThrow(/qasjen tuaj/);
    // Shtimi i drejtpërdrejtë me ID (pa ftesë): vetëm zyra
    expect((await chief.a.post(`/businesses/${b}/members`).send({ userId: acc.id, roleKey: 'accountant' })).status).toBe(403);
    // Pronari i zyrës e ndryshon edhe kontabilistin kryesor
    expect((await admin.put(`/businesses/${b}/users/${chief.id}`).send({ roleKey: 'accountant' })).status).toBe(200);
    expect((await chief.a.get(`/businesses/${b}/users`)).status).toBe(403);
    // Biznesi tjetër i zyrës: pa qasje
    const firmId = (await admin.get('/auth/me')).body.firms[0].id;
    const b2 = (await admin.post('/businesses').send({ firmId, name: 'Biznesi tjetër', categoryKey: 'services' })).body.id;
    expect((await admin.put(`/businesses/${b}/users/${chief.id}`).send({ roleKey: 'chief_accountant' })).status).toBe(200);
    expect((await chief.a.get(`/businesses/${b2}/users`)).status).toBe(404);
    expect((await asApp(chief.id, `select count(*)::int as n from business_members where business_id = $1`, [b2])).rows[0].n).toBe(0);
  });

  it('Brevo HTTPS: dërgimi, ridërgimi dhe gabimet pa zbulim të të dhënave private', async () => {
    const requestMail = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ messageId: 'id-1' }, { status: 201 }))
      .mockResolvedValueOnce(new Response('private-details', { status: 429 }))
      .mockRejectedValueOnce(new Error('private-details'));
    vi.stubGlobal('fetch', requestMail);
    vi.stubEnv('BREVO_INVITE_API_KEY', 'test-key');
    vi.stubEnv('BREVO_INVITE_FROM', 'ftesa@example.com');
    vi.stubEnv('WEB_ORIGIN', 'http://localhost:3000');
    try {
      const path = `/businesses/${b}/invitations`;
      const email = 'brevo@example.com';
      const invite = () => admin.post(path).send({ email, roleKey: 'cashier' });
      expect((await invite()).status).toBe(503);
      expect(requestMail).not.toHaveBeenCalled();
      vi.stubEnv('WEB_ORIGIN', 'https://web.example.com/');
      const r = await invite();
      expect(r.body).toMatchObject({ emailStatus: 'sent', link: expect.stringMatching(/^https:\/\/web\.example\.com\/invite\//) });
      const [endpoint, options] = requestMail.mock.calls[0];
      expect(endpoint).toBe('https://api.brevo.com/v3/smtp/email');
      expect(options).toMatchObject({ method: 'POST', headers: { 'api-key': 'test-key' }, redirect: 'error' });
      expect(JSON.parse(String(options?.body))).toMatchObject({
        sender: { email: 'ftesa@example.com' }, to: [{ email }],
        textContent: expect.stringContaining(r.body.link), htmlContent: expect.stringContaining(r.body.link),
      });
      const resend = () => admin.post(`${path}/${r.body.id}/resend`);
      const retry = await resend();
      expect(retry.body).toMatchObject({ emailStatus: 'failed', emailError: expect.stringContaining('kufiri') });
      expect(retry.body.link).not.toBe(r.body.link);
      expect(requestMail.mock.calls[1][1]?.body).toContain(retry.body.link);
      const failed = await resend();
      expect(failed.body.emailStatus).toBe('failed');
      expect(failed.text).not.toContain('private-details');
      vi.stubEnv('BREVO_INVITE_FROM', '');
      expect((await resend()).body.emailError).toContain('BREVO_INVITE_FROM');
      expect(requestMail).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
