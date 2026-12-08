import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;
const pdf = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** Portali i klientit: kërkesat e zyrës, ngarkimi nga pronari, përpunimi në faturë, refuzimi, tërheqja, lejet dhe rregullat e bazës. */
describe('Portali i klientit: dokumentet dhe kërkesat', () => {
  let office: ReturnType<typeof request.agent>;
  let owner: ReturnType<typeof request.agent>;
  let outsider: ReturnType<typeof request.agent>;
  let officeUser: string;
  let ownerUser: string;
  let b: string;
  let acc: Record<string, string>;
  const ids: Record<string, string> = {};

  const reg = async (firmName: string, fullName: string, email: string) => {
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName, fullName, email, password: 'fjalekalim-i-gjate' });
    expect(r.status).toBe(201);
    return { agent, userId: r.body.userId as string, firmId: r.body.firmId as string };
  };
  const upload = (agent: ReturnType<typeof request.agent>, file: Buffer, name: string, fields: Record<string, string> = {}) => {
    let q = agent.post(`/businesses/${b}/client-documents`);
    for (const [k, v] of Object.entries(fields)) q = q.field(k, v);
    return q.attach('file', file, name);
  };
  const db = async (q: string, params: unknown[] = []) => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', $1, true), set_config('app.business_id', $2, true)`, [officeUser, b]);
      const r = await c.query(q, params);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      await c.end();
    }
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    const o = await reg('Zyra Portali', 'Vesa Kontabiliste', 'zyra-portali@test.ks');
    office = o.agent;
    officeUser = o.userId;
    b = (await office.post('/businesses').send({ firmId: o.firmId, name: 'Furra Portali', nui: '811223888', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await office.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    await office.post(`/businesses/${b}/bank/accounts`).send({ name: 'ProCredit', iban: 'XK051212012345678906' });
    const w = await reg('Biznesi Portali', 'Besim Pronari', 'pronari-portali@test.ks');
    owner = w.agent;
    ownerUser = w.userId;
    expect((await office.post(`/businesses/${b}/members`).send({ userId: ownerUser, roleKey: 'client_owner' })).status).toBe(201);
    outsider = (await reg('Zyra Tjetër Portal', 'Tjetri', 'tjetri-portali@test.ks')).agent;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('pronari sheh raportet, por jo regjistrimet kontabël; nuk krijon kërkesa', async () => {
    expect((await owner.get(`/businesses/${b}/journal`)).status).toBe(403);
    expect((await owner.get(`/businesses/${b}/reports/trial-balance?to=2026-12-31`)).status).toBe(200);
    expect((await owner.get(`/businesses/${b}/client-documents`)).status).toBe(200);
    const r = await owner.post(`/businesses/${b}/document-requests`).send({ title: 'Diçka', kind: 'other' });
    expect(r.status).toBe(403);
    expect(r.body.message).toContain('përpunimin e dokumenteve');
  });

  it('kërkesat e muajit: ekstrakti i çdo banke dhe faturat e blerjes, pa dyfishim; pronari njoftohet me email', async () => {
    const r = await office.post(`/businesses/${b}/document-requests/monthly`).send({ period: '2026-11' });
    expect(r.status).toBe(201);
    expect(r.body.map((x: { title: string; dueDate: string }) => [x.title, x.dueDate])).toEqual([
      ['Ekstrakti bankar · ProCredit · nëntor 2026', '2026-12-05'],
      ['Faturat e blerjes · nëntor 2026', '2026-12-05'],
    ]);
    ids.bankReq = r.body[0].id;
    ids.buyReq = r.body[1].id;
    expect((await office.post(`/businesses/${b}/document-requests/monthly`).send({ period: '2026-11' })).body).toEqual([]);
    const mails = await db(`select "to", subject, status from email_outbox where kind = 'document_request' and business_id = $1`, [b]);
    expect(mails.rows).toHaveLength(1);
    expect(mails.rows[0]).toMatchObject({ to: 'pronari-portali@test.ks', status: 'logged' });
    expect(mails.rows[0].subject).toContain('kërkohen 2 dokumente');
    const list = await owner.get(`/businesses/${b}/document-requests?status=open`);
    expect(list.body).toHaveLength(2);
  });

  it('pronari ngarkon faturën për kërkesën: lloji dhe muaji merren nga kërkesa, kërkesa plotësohet; dyfishi dhe skedari i rremë refuzohen', async () => {
    const r = await upload(owner, pdf('fatura 1'), 'fatura-miell.pdf', { requestId: ids.buyReq, note: 'Fatura e miellit' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ kind: 'purchase_invoice', period: '2026-11-01', status: 'new', fileName: 'fatura-miell.pdf', requestId: ids.buyReq });
    ids.doc1 = r.body.id;
    expect((await owner.get(`/businesses/${b}/document-requests?status=fulfilled`)).body.map((x: { id: string }) => x.id)).toEqual([ids.buyReq]);
    const dup = await upload(owner, pdf('fatura 1'), 'e-njejta.pdf');
    expect(dup.status).toBe(400);
    expect(dup.body.message).toContain('ngarkuar tashmë');
    const fake = await upload(owner, Buffer.from('MZ jo pdf'), 'virus.pdf');
    expect(fake.status).toBe(400);
    const exe = await upload(owner, Buffer.from('MZ'), 'program.exe');
    expect(exe.body.message).toContain('Lloj skedari i palejuar');
    const file = await owner.get(`/businesses/${b}/client-documents/${ids.doc1}/file?inline=1`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toContain('inline');
  });

  it('pronari nuk e përpunon; zyra regjistron faturën e blerjes dhe skedari i bashkëngjitet asaj', async () => {
    expect((await owner.post(`/businesses/${b}/client-documents/${ids.doc1}/process`).send({})).status).toBe(403);
    const supplier = (await office.post(`/businesses/${b}/partners`).send({ name: 'Mulliri Drenica', nui: '811000333', isCustomer: false, isSupplier: true })).body.id;
    const inv = await office.post(`/businesses/${b}/invoices`).send({ kind: 'purchase', partnerId: supplier, issueDate: '2026-11-10', number: 'MD-55',
      lines: [{ description: 'Miell', accountId: acc['5900'], quantity: '1', unitPrice: '100', vatRate: 18 }] });
    const p = await office.post(`/businesses/${b}/client-documents/${ids.doc1}/process`).send({ entity: 'invoice', entityId: inv.body.id });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ status: 'processed', linkedEntity: 'invoice', linkedEntityId: inv.body.id, processedBy: officeUser });
    const att = await office.get(`/businesses/${b}/attachments?entity=invoice&entityId=${inv.body.id}`);
    expect(att.body).toMatchObject([{ fileName: 'fatura-miell.pdf', uploadedBy: 'Besim Pronari' }]);
    const docs = await owner.get(`/businesses/${b}/client-documents`);
    expect(docs.body.find((d: { id: string }) => d.id === ids.doc1)).toMatchObject({ status: 'processed', processedBy: 'Vesa Kontabiliste', linkedLabel: 'Fatura e blerjes MD-55' });
    const again = await office.post(`/businesses/${b}/client-documents/${ids.doc1}/process`).send({});
    expect(again.body.message).toContain('përpunuar tashmë');
  });

  it('refuzimi kërkon arsye dhe e rihap kërkesën; pronari sheh arsyen', async () => {
    const r = await upload(owner, pdf('ekstrakt i paqarte'), 'ekstrakti.jpg.pdf', { requestId: ids.bankReq });
    ids.doc2 = r.body.id;
    expect((await office.post(`/businesses/${b}/client-documents/${ids.doc2}/reject`).send({ reason: '' })).status).toBe(400);
    const j = await office.post(`/businesses/${b}/client-documents/${ids.doc2}/reject`).send({ reason: 'Mungon faqja e dytë e ekstraktit' });
    expect(j.body).toMatchObject({ status: 'rejected', response: 'Mungon faqja e dytë e ekstraktit' });
    const open = (await owner.get(`/businesses/${b}/document-requests?status=open`)).body;
    expect(open.map((x: { id: string }) => x.id)).toEqual([ids.bankReq]);
  });

  it('tërheqja: vetëm kush e ngarkoi dhe vetëm sa është i ri', async () => {
    const r = await upload(owner, pdf('kontrata'), 'kontrata-qiraja.pdf', { kind: 'contract', note: 'Kontrata e re e qirasë' });
    expect(r.body).toMatchObject({ kind: 'contract', period: null });
    expect((await office.post(`/businesses/${b}/client-documents/${r.body.id}/withdraw`)).status).toBe(403);
    const w = await owner.post(`/businesses/${b}/client-documents/${r.body.id}/withdraw`);
    expect(w.body.status).toBe('withdrawn');
    expect((await owner.post(`/businesses/${b}/client-documents/${ids.doc1}/withdraw`)).status).toBe(400);
  });

  it('paneli: zyra sheh dokumentet e reja, pronari kërkesat e hapura', async () => {
    await upload(owner, pdf('ekstrakti i plote'), 'ekstrakti-nentor.pdf', { requestId: ids.bankReq });
    const d = (await office.get(`/businesses/${b}/dashboard`)).body;
    expect(d.tasks.find((t: { key: string }) => t.key === 'newDocuments')).toMatchObject({ count: 1, href: 'documents' });
    const req = await office.post(`/businesses/${b}/document-requests`).send({ title: 'Kontrata e punës së punonjësit të ri', kind: 'payroll', dueDate: '2026-12-01' });
    expect(req.status).toBe(201);
    const o = (await owner.get(`/businesses/${b}/dashboard`)).body;
    expect(o.tasks.find((t: { key: string }) => t.key === 'openRequests')).toMatchObject({ count: 1, tone: 'warn' });
    expect(o.tasks.find((t: { key: string }) => t.key === 'newDocuments')).toBeUndefined();
    const s = (await owner.get(`/businesses/${b}/portal/summary`)).body;
    expect(s).toMatchObject({ newDocuments: 1, openRequests: 1, overdueRequests: 1 });
    expect((await office.post(`/businesses/${b}/document-requests/${req.body.id}/cancel`)).body.status).toBe('cancelled');
    expect((await office.post(`/businesses/${b}/document-requests/${req.body.id}/fulfill`)).status).toBe(400);
  });

  it('një zyrë tjetër nuk i sheh', async () => {
    expect([403, 404]).toContain((await outsider.get(`/businesses/${b}/client-documents`)).status);
    expect([403, 404]).toContain((await outsider.get(`/businesses/${b}/client-documents/${ids.doc1}/file`)).status);
  });

  it('baza: dokumenti nuk fshihet, skedari nuk ndryshon, lidhja kërkon dokument të vërtetë, kërkesa nuk ndryshon', async () => {
    await expect(db('delete from client_documents where id = $1', [ids.doc1])).rejects.toThrow(/nuk fshihet|permission denied/);
    await expect(db(`update client_documents set file_name = 'tjeter.pdf' where id = $1`, [ids.doc1])).rejects.toThrow(/nuk ndryshojnë/);
    const fresh = (await db(`select id from client_documents where status = 'new' limit 1`)).rows[0].id;
    await expect(db(`update client_documents set status = 'processed', processed_by = $2, linked_entity = 'invoice', linked_entity_id = gen_random_uuid() where id = $1`, [fresh, officeUser]))
      .rejects.toThrow(/nuk u gjet/);
    await expect(db(`update client_documents set status = 'withdrawn', processed_by = $2 where id = $1`, [fresh, officeUser])).rejects.toThrow(/kush e ngarkoi/);
    await expect(db(`update document_requests set title = 'Tjetër titull' where id = $1`, [ids.buyReq])).rejects.toThrow(/nuk ndryshon/);
    await expect(db(`insert into client_documents (business_id, kind, file_name, mime_type, size, sha256, storage_key, uploaded_by, status)
      values ($1, 'other', 'x.pdf', 'application/pdf', 1, repeat('a', 64), 'k', $2, 'processed')`, [b, ownerUser])).rejects.toThrow(/si i ri/);
  });
});
