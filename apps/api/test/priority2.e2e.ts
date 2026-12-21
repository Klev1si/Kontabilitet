import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
const STORAGE = join(tmpdir(), `kontabilist-att-${process.pid}`);
process.env.ATTACHMENTS_DIR = STORAGE;

let app: INestApplication;

/** Përgjigjja binare e supertest si Buffer */
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('Librat e EDI-së, kyçjet, gjurmët, fatura PDF/email, turnet e arkës, rrjedha e parasë dhe bashkëngjitjet', () => {
  let http: ReturnType<typeof request.agent>;
  let firmId: string;
  let userId: string;
  let b: string;
  let other: string;
  let acc: Record<string, string>;
  let supplier: string;
  let customer: string;
  let foreignCustomer: string;
  let sale: { id: string; number: string; lines: { id: string }[] };
  let arka: string;

  const issue = async (kind: 'sales' | 'purchase', partnerId: string, date: string, lines: object[], number?: string) => {
    const r = await http.post(`/businesses/${b}/invoices`).send({ kind, partnerId, issueDate: date, number, lines });
    expect(r.status).toBe(201);
    const i = await http.post(`/businesses/${b}/invoices/${r.body.id}/issue`);
    expect(i.status).toBe(200);
    return i.body;
  };
  const line = (account: string, price: string, vatRate: number, extra: object = {}) =>
    ({ description: 'Rresht', accountId: acc[account], quantity: 1, unitPrice: price, vatRate, ...extra });
  const admin = async (q: string, params: unknown[] = []) => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', $1, true), set_config('app.business_id', $2, true)`, [userId, b]);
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
  const member = async (email: string, roleKey: string) => {
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName: `Firma ${roleKey}`, fullName: `Përdorues ${roleKey}`, email, password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey });
    return agent;
  };

  beforeAll(async () => {
    process.env.SMTP_URL = 'json';
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra P2', fullName: 'Besa Gashi', email: 'p2@test.ks', password: 'fjalekalim-i-gjate' });
    firmId = reg.body.firmId;
    userId = reg.body.userId;
    b = (await http.post('/businesses').send({ firmId, name: 'Eksport Sh.p.k.', nui: '811555000', categoryKey: 'retail', vatRegistered: true })).body.id;
    other = (await http.post('/businesses').send({ firmId, name: 'Tjetri', categoryKey: 'retail' })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    supplier = (await http.post(`/businesses/${b}/partners`).send({ name: 'Furnitori SHPK', nui: '810200001', isCustomer: false, isSupplier: true })).body.id;
    customer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Hotel Rugova', nui: '811000111', email: 'hotel@example.com' })).body.id;
    foreignCustomer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Import GmbH', country: 'de' })).body.id;
    arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
  });

  afterAll(async () => {
    delete process.env.SMTP_URL;
    await app?.close();
    await rm(STORAGE, { recursive: true, force: true });
  });

  // ---------- 7. Librat dhe formulari TV sipas kutive të ATK-së ----------

  it('partneri ruan shtetin (kodi ISO), parazgjedhur XK', async () => {
    const p = (await http.get(`/businesses/${b}/partners`)).body;
    expect(p.find((x: { id: string }) => x.id === foreignCustomer).country).toBe('DE');
    expect(p.find((x: { id: string }) => x.id === customer).country).toBe('XK');
    expect((await http.post(`/businesses/${b}/partners`).send({ name: 'Gabim', country: 'Gjermani' })).status).toBe(400);
  });

  it('librat e EDI-së: shitjet në kutitë 11/12/14/10c, blerjet 31/33/43/47, nota kreditore e lëshuar te blerjet [53]', async () => {
    sale = await issue('sales', customer, '2026-10-05', [line('4100', '1000', 18), line('4200', '100', 8), line('4100', '50', 0)]);
    await issue('sales', foreignCustomer, '2026-10-06', [line('4100', '400', 0), line('4200', '300', 0)]);
    await issue('purchase', supplier, '2026-10-07', [line('5900', '200', 18), line('1600', '1000', 18), line('5900', '100', 18, { vatDeductible: false }), line('5300', '60', 0)], 'F-100');
    const cn = await http.post(`/businesses/${b}/credit-notes`).send({ invoiceId: sale.id, issueDate: '2026-10-20', reason: 'Zbritje', returnGoods: false, lines: [{ invoiceLineId: sale.lines[0].id, quantity: '0.1' }] });
    expect(cn.status).toBe(201);

    const e = (await http.get(`/businesses/${b}/vat/edi?year=2026&month=10`)).body;
    expect(e.sales.columns.map((c: { key: string }) => c.key)).toEqual(['9', '10a', '10b', '10c', '10', '11', '12', '16', '20', '24', '28', 'K1', '14', '18', '22', '26', 'K2', '30']);
    const dom = e.sales.rows.find((r: { number: string }) => r.number === sale.number);
    expect(dom).toMatchObject({ nui: '811000111', date: '2026-10-05' });
    expect(dom.boxes).toMatchObject({ '12': '1000.00', '14': '100.00', '10c': '50.00', '10': '50.00', K1: '180.00', K2: '8.00', '30': '188.00' });
    const exp = e.sales.rows.find((r: { partnerName: string }) => r.partnerName === 'Import GmbH');
    // Mallrat (4100) janë eksport [11], shërbimet (4200) jashtë Kosovës [10a]; kodi 3 në vend të NUI-së
    expect(exp).toMatchObject({ nui: '3' });
    expect(exp.boxes).toMatchObject({ '11': '400.00', '10a': '300.00', '10': '300.00', '30': '0.00' });
    const pur = e.purchases.rows.find((r: { number: string }) => r.number === 'F-100');
    expect(pur).toMatchObject({ nui: '810200001' });
    expect(pur.boxes).toMatchObject({ '43': '200.00', '47': '1000.00', '33': '100.00', '31': '60.00', K1: '216.00', '67': '216.00' });
    const note = e.purchases.rows.find((r: { source: string }) => r.source === 'sales_credit');
    expect(note.boxes).toMatchObject({ '53': '100.00', K1: '18.00' });
    expect(note.nui).toBe('811000111');

    // Formulari TV: [30] = 188, [67] = 216 + 18 = 234 → tepricë 46 që bartet [69]/[71]
    expect(e.form.boxes).toMatchObject({ '11': '400.00', '12': '1000.00', '13': '180.00', '14': '100.00', '15': '8.00', '30': '188.00', '43': '200.00', '44': '36.00', '47': '1000.00', '48': '180.00', '53': '100.00', '54': '18.00', '67': '234.00', '68': '0.00', '69': '46.00', '70': '0.00', '71': '46.00', '72': '0.00' });
    // E njëjta TVSH neto si librat në ekran
    const v = (await http.get(`/businesses/${b}/vat?year=2026&month=10`)).body;
    expect(v.summary.netVat).toBe('-46.00');
    expect(e.warnings).toEqual([]);
    // Nëntori: teprica hyn në [68]
    const nov = (await http.get(`/businesses/${b}/vat/edi?year=2026&month=11`)).body;
    expect(nov.form.boxes).toMatchObject({ '68': '46.00', '69': '46.00', '71': '46.00' });
  });

  it('libri i zbrazët ka një rresht me kodin 0; skedarët për EDI (Excel, CSV) dhe formulari TV (PDF, Excel)', async () => {
    const e = (await http.get(`/businesses/${b}/vat/edi?year=2026&month=9`)).body;
    expect(e.sales.rows).toEqual([expect.objectContaining({ nui: '0', number: '0', date: '2026-09-30' })]);
    const csv = await http.get(`/businesses/${b}/vat/edi/book?year=2026&month=10&book=sales&format=csv`);
    expect(csv.status).toBe(200);
    const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0].split(';').slice(0, 6)).toEqual(['Data', 'Numri i faturës', 'Emri i blerësit', 'NUI/NF', 'Numri i TVSH-së i blerësit', '[9] Furnizime të liruara pa të drejtë kreditimi (neni 27, 28)']);
    expect(lines.find((l) => l.includes(sale.number))).toMatch(/^05\.10\.2026;/);
    const xlsx = await http.get(`/businesses/${b}/vat/edi/book?year=2026&month=10&book=purchase`).buffer(true).parse(binary);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const pdf = await http.get(`/businesses/${b}/exports/vat-form?year=2026&month=10&format=pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await http.get(`/businesses/${b}/exports/vat-form?year=2026&month=10&format=xlsx`)).status).toBe(200);
  });

  // ---------- 9. Kyçjet dhe gjurmët e veprimeve ----------

  it('kyçjet regjistrohen: e suksesshme, fjalëkalim i gabuar, email i panjohur', async () => {
    const anon = request.agent(app.getHttpServer());
    expect((await anon.post('/auth/login').send({ email: 'p2@test.ks', password: 'gabim-gabim' })).status).toBe(401);
    expect((await anon.post('/auth/login').send({ email: 'askush@test.ks', password: 'gabim-gabim' })).status).toBe(401);
    expect((await anon.post('/auth/login').set('User-Agent', 'Testi/1.0').send({ email: 'P2@test.ks', password: 'fjalekalim-i-gjate' })).status).toBe(200);
    const mine = (await anon.get('/auth/logins')).body;
    expect(mine.map((x: { result: string }) => x.result).slice(0, 2)).toEqual(['success', 'bad_password']);
    expect(mine[0]).toMatchObject({ email: 'p2@test.ks', userAgent: 'Testi/1.0' });
    // Email-i i panjohur nuk i përket askujt: nuk shihet nga asnjë përdorues
    expect(mine.some((x: { email: string }) => x.email === 'askush@test.ks')).toBe(false);
  });

  it('pronari i zyrës sheh kyçjet e anëtarëve; të tjerët jo; aplikacioni nuk shkruan drejtpërdrejt', async () => {
    const reg = await request.agent(app.getHttpServer()).post('/auth/register').send({ firmName: 'Zyra X', fullName: 'Anëtari', email: 'anetari@test.ks', password: 'fjalekalim-i-gjate' });
    const su = new Client({ connectionString: (process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://kontabilist:kontabilist@localhost:5432/postgres').replace(/\/[^/]*$/, '/kontabilist_test') });
    await su.connect();
    await su.query(`insert into firm_members (firm_id, user_id, role) values ($1, $2, 'member')`, [firmId, reg.body.userId]);
    await su.end();
    const m = request.agent(app.getHttpServer());
    await m.post('/auth/login').send({ email: 'anetari@test.ks', password: 'gabim-gabim' });
    await m.post('/auth/login').send({ email: 'anetari@test.ks', password: 'fjalekalim-i-gjate' });
    const firm = await http.get(`/auth/firms/${firmId}/logins?failedOnly=1`);
    expect(firm.status).toBe(200);
    expect(firm.body.every((x: { result: string }) => ['bad_password', 'two_factor_failed'].includes(x.result))).toBe(true);
    expect(firm.body.map((x: { email: string }) => x.email)).toEqual(expect.arrayContaining(['anetari@test.ks', 'p2@test.ks']));
    expect((await m.get(`/auth/firms/${firmId}/logins`)).status).toBe(403);
    await expect(admin(`insert into login_events (email, result) values ('x@y.z', 'success')`)).rejects.toThrow(/permission denied/);
  });

  it('gjurmët e veprimeve: filtra sipas llojit, veprimit dhe datës, faqe; vetëm me lejen audit.read', async () => {
    const all = (await http.get(`/businesses/${b}/audit-log?pageSize=10`)).body;
    expect(all.total).toBeGreaterThan(10);
    expect(all.rows).toHaveLength(10);
    expect(all.filters.entities).toEqual(expect.arrayContaining(['invoice', 'credit_note']));
    expect(all.rows[0]).toMatchObject({ userName: 'Besa Gashi' });
    const issued = (await http.get(`/businesses/${b}/audit-log?entity=invoice&action=issue`)).body;
    expect(issued.total).toBe(3);
    expect(issued.rows.every((r: { entity: string; action: string }) => r.entity === 'invoice' && r.action === 'issue')).toBe(true);
    const byId = (await http.get(`/businesses/${b}/audit-log?entityId=${sale.id}`)).body;
    expect(byId.rows.map((r: { action: string }) => r.action)).toEqual(expect.arrayContaining(['create_draft', 'issue']));
    expect((await http.get(`/businesses/${b}/audit-log?from=2000-01-01&to=2000-01-02`)).body.total).toBe(0);
    const page2 = (await http.get(`/businesses/${b}/audit-log?pageSize=10&page=2`)).body;
    expect(page2.rows[0].id).not.toBe(all.rows[0].id);

    const accountant = await member('kontabilisti-p2@test.ks', 'accountant');
    expect((await accountant.get(`/businesses/${b}/audit-log`)).status).toBe(403);
    const auditor = await member('auditori-p2@test.ks', 'auditor');
    expect((await auditor.get(`/businesses/${b}/audit-log`)).status).toBe(200);
  });

  // ---------- 10. Fatura si PDF dhe me email ----------

  it('PDF-ja e faturës së shitjes; jo për blerjet', async () => {
    const r = await http.get(`/businesses/${b}/invoices/${sale.id}/pdf`).buffer(true).parse(binary);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect((r.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const purchases = (await http.get(`/businesses/${b}/invoices?kind=purchase`)).body;
    const pid = (Array.isArray(purchases) ? purchases : purchases.rows)[0].id;
    expect((await http.get(`/businesses/${b}/invoices/${pid}/pdf`)).status).toBe(400);
  });

  it('dërgimi me email me PDF bashkëngjitur; historiku; jo për draftet; përmbajtja nuk ndryshon', async () => {
    const r = await http.post(`/businesses/${b}/invoices/${sale.id}/email`).send({ message: 'Ja fatura e tetorit.' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ to: 'hotel@example.com', status: 'sent', subject: `Fatura ${sale.number} · Eksport Sh.p.k.` });
    expect((await http.post(`/businesses/${b}/invoices/${sale.id}/email`).send({ to: 'jo-email' })).status).toBe(400);
    const h = (await http.get(`/businesses/${b}/invoices/${sale.id}/emails`)).body;
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ status: 'sent', sentBy: 'Besa Gashi' });

    const d = await http.post(`/businesses/${b}/invoices`).send({ kind: 'sales', partnerId: customer, issueDate: '2026-10-08', lines: [line('4100', '10', 18)] });
    expect((await http.post(`/businesses/${b}/invoices/${d.body.id}/email`).send({})).status).toBe(400);
    await expect(admin(`update email_outbox set invoice_id = null where id = $1`, [r.body.id])).rejects.toThrow(/Statusi i email-it është caktuar tashmë/);
    await expect(admin(`insert into email_outbox (business_id, kind, "to", subject, text, html) values ($1, 'invoice', 'a@b.c', 's', 't', 'h')`, [b])).rejects.toThrow(/lidhet me faturën/);
    const log = (await http.get(`/businesses/${b}/audit-log?entity=invoice&action=email`)).body;
    expect(log.rows[0].data).toMatchObject({ to: 'hotel@example.com' });
  });

  // ---------- 11. Turnet e arkës ----------

  it('turni: hapja me prerjet, raporti X me lëvizjet, mbyllja me mungesë që postohet', async () => {
    const expectNoShift = async () => {
      const res = await http.get(`/businesses/${b}/cash/registers/${arka}/shifts/current`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.text).toBe('null');
    };
    await expectNoShift();
    expect((await http.post(`/businesses/${b}/cash/documents`).send({
      cashRegisterId: arka, kind: 'receipt', date: '2026-10-01', description: 'Gjendja e parë', lines: [{ accountId: acc['3100'], amount: '100' }],
    })).status).toBe(201);
    expect((await http.post(`/businesses/${b}/cash/registers/${arka}/shifts`).send({ denominations: { '50': 1, '20': 2 }, counted: '80' })).body.message).toMatch(/Prerjet japin 90.00/);
    const open = await http.post(`/businesses/${b}/cash/registers/${arka}/shifts`).send({ denominations: { '50': 2 } });
    expect(open.status).toBe(201);
    expect(open.body).toMatchObject({ status: 'open', openingBalance: '100.00', openingCounted: '100.00', openingDifference: '0.00', expected: '100.00' });
    expect((await http.post(`/businesses/${b}/cash/registers/${arka}/shifts`).send({ counted: '100' })).status).toBe(409);

    await http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, kind: 'receipt', date: '2026-10-02', description: 'Shitje', lines: [{ accountId: acc['4900'], amount: '35.50' }] });
    await http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, kind: 'payment', date: '2026-10-02', description: 'Blerje', lines: [{ accountId: acc['5900'], amount: '10' }] });
    const x = (await http.get(`/businesses/${b}/cash/registers/${arka}/shifts/current`)).body;
    expect(x).toMatchObject({ id: open.body.id, expected: '125.50', movementNet: '25.50' });
    expect(x.movements).toEqual([expect.objectContaining({ source: 'cash', receipts: '35.50', payments: '10.00', count: 2, label: 'Mandate arke' })]);

    const close = await http.post(`/businesses/${b}/cash/shifts/${open.body.id}/close`).send({ counted: '125,00', note: 'Mungojnë 50 cent' });
    expect(close.status).toBe(200);
    expect(close.body).toMatchObject({ status: 'closed', expected: '125.50', counted: '125.00', difference: '-0.50', closedBy: 'Besa Gashi' });
    expect(close.body.differenceEntryId).toBeTruthy();
    await expectNoShift();
    const regs = (await http.get(`/businesses/${b}/cash/registers`)).body;
    expect(regs.find((r: { id: string }) => r.id === arka).balance).toBe('125.00');
    expect((await http.post(`/businesses/${b}/cash/shifts/${open.body.id}/close`).send({ counted: '1' })).status).toBe(409);
    await expect(admin(`update cash_shifts set counted = 999 where id = $1`, [open.body.id])).rejects.toThrow(/Turni i mbyllur nuk ndryshon/);
    await expect(admin(`delete from cash_shifts where id = $1`, [open.body.id])).rejects.toThrow(/permission denied|nuk fshihet/);

    // Turni i dytë pa diferencë: pa regjistrim
    const s2 = (await http.post(`/businesses/${b}/cash/registers/${arka}/shifts`).send({ counted: '125' })).body;
    const c2 = (await http.post(`/businesses/${b}/cash/shifts/${s2.id}/close`).send({ counted: '125' })).body;
    expect(c2).toMatchObject({ difference: '0.00', differenceEntryId: null });
    expect((await http.get(`/businesses/${b}/cash/registers/${arka}/shifts`)).body.shifts).toHaveLength(2);
  });

  it('arkëtari hap dhe mbyll turnin; klienti (vetëm lexim) jo', async () => {
    const cashier = await member('arketari-p2@test.ks', 'cashier');
    const s = await cashier.post(`/businesses/${b}/cash/registers/${arka}/shifts`).send({ counted: '125' });
    expect(s.status).toBe(201);
    const owner = await member('klienti-p2@test.ks', 'client_owner');
    expect((await owner.post(`/businesses/${b}/cash/shifts/${s.body.id}/close`).send({ counted: '125' })).status).toBe(403);
    expect((await owner.get(`/businesses/${b}/cash/shifts/${s.body.id}`)).status).toBe(200);
    // Arkëtari tjetër: sheh vetëm që arka është e zënë, pa shuma; nuk e mbyll turnin e tjetrit dhe nuk sheh historikun
    const other = await member('arketari2-p2@test.ks', 'cashier');
    const cur = (await other.get(`/businesses/${b}/cash/registers/${arka}/shifts/current`)).body;
    expect(cur).toMatchObject({ id: s.body.id, foreign: true, openedBy: expect.any(String) });
    expect(cur.expected).toBeUndefined();
    expect((await other.get(`/businesses/${b}/cash/shifts/${s.body.id}`)).status).toBe(404);
    expect((await other.get(`/businesses/${b}/cash/registers/${arka}/shifts`)).status).toBe(403);
    expect((await other.post(`/businesses/${b}/cash/shifts/${s.body.id}/close`).send({ counted: '125' })).status).toBe(403);
    // Arkëtari i vet e sheh të pritshmen gjatë turnit dhe në mbyllje
    expect((await cashier.get(`/businesses/${b}/cash/registers/${arka}/shifts/current`)).body.expected).toBe('125.00');
    expect((await cashier.post(`/businesses/${b}/cash/shifts/${s.body.id}/close`).send({ counted: '126' })).body).toMatchObject({ expected: '125.00', difference: '1.00' });
  });

  it('mbikëqyrësi i arkave mbyll turnin e arkëtarit dhe sheh barazimet', async () => {
    const cashier = await member('arketari3-p2@test.ks', 'cashier');
    const s = await cashier.post(`/businesses/${b}/cash/registers/${arka}/shifts`).send({ counted: '126' });
    expect(s.status).toBe(201);
    const sup = await member('mbikeqyresi-p2@test.ks', 'cash_supervisor');
    expect((await sup.get(`/businesses/${b}/cash/registers/${arka}/shifts`)).body.shifts.length).toBeGreaterThanOrEqual(2);
    const closed = await sup.post(`/businesses/${b}/cash/shifts/${s.body.id}/close`).send({ counted: '126' });
    expect(closed.body).toMatchObject({ status: 'closed', difference: '0.00' });
    expect((await sup.post(`/businesses/${b}/cash/documents`).send({})).status).toBe(403);
  });

  // ---------- 12. Rrjedha e parasë dhe ndryshimet në kapital ----------

  it('rrjedha e parasë (indirekte) barazohet me ndryshimin e arkës dhe bankës', async () => {
    const r = (await http.get(`/businesses/${b}/reports/cash-flow?from=2026-01-01&to=2026-12-31`)).body;
    expect(r.reconciled).toBe(true);
    expect(r.openingCash).toBe('0.00');
    expect(r.closingCash).toBe('126.00');
    expect(r.netChange).toBe('126.00');
    const fin = r.groups.find((g: { key: string }) => g.key === 'financing');
    expect(fin.lines).toEqual([expect.objectContaining({ code: '3100', amount: '100.00' })]);
    const inv = r.groups.find((g: { key: string }) => g.key === 'investing');
    expect(inv.total).toBe('-1000.00');
    const sum = r.groups.reduce((a: number, g: { total: string }) => a + Number(g.total), 0);
    expect(sum.toFixed(2)).toBe(r.netChange);
    expect((await http.get(`/businesses/${b}/exports/cash-flow?from=2026-01-01&to=2026-12-31&format=xlsx`)).status).toBe(200);
  });

  it('ndryshimet në kapital: fillimi, rezultati, kontributet, fundi = kapitali në bilanc', async () => {
    const r = (await http.get(`/businesses/${b}/reports/equity-changes?from=2026-01-01&to=2026-12-31`)).body;
    const [opening, result, , other, end] = r.rows;
    expect(opening.total).toBe('0.00');
    expect(other.cells[acc['3100']]).toBe('100.00');
    const bs = (await http.get(`/businesses/${b}/reports/balance-sheet?date=2026-12-31`)).body;
    expect(end.total).toBe(bs.equity[0].total);
    const inc = (await http.get(`/businesses/${b}/reports/income-statement?from=2026-01-01&to=2026-12-31`)).body;
    expect(result.unclosed).toBe(inc.netResult);
    expect((await http.get(`/businesses/${b}/exports/equity-changes?from=2026-01-01&to=2026-12-31&format=pdf`)).status).toBe(200);
  });

  // ---------- 13. Bashkëngjitjet ----------

  it('bashkëngjitjet: ngarkimi, lista, shkarkimi i njëjtë, kontrolli i llojit dhe i dokumentit, leja sipas llojit', async () => {
    const pdf = Buffer.from('%PDF-1.4\n% fatura e skanuar\n');
    const up = await http.post(`/businesses/${b}/attachments?entity=invoice&entityId=${sale.id}`).attach('file', pdf, { filename: 'Fatura-skanuar.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ fileName: 'Fatura-skanuar.pdf', mimeType: 'application/pdf', size: pdf.length });
    const list = (await http.get(`/businesses/${b}/attachments?entity=invoice&entityId=${sale.id}`)).body;
    expect(list).toEqual([expect.objectContaining({ id: up.body.id, uploadedBy: 'Besa Gashi' })]);
    const dl = await http.get(`/businesses/${b}/attachments/${up.body.id}`).buffer(true).parse(binary);
    expect(Buffer.compare(dl.body as Buffer, pdf)).toBe(0);
    expect(dl.headers['content-disposition']).toMatch(/^attachment;/);
    expect(dl.headers['x-content-type-options']).toBe('nosniff');

    // Përmbajtje që nuk është PDF, lloj i palejuar, dokument që nuk ekziston, biznes tjetër
    expect((await http.post(`/businesses/${b}/attachments?entity=invoice&entityId=${sale.id}`).attach('file', Buffer.from('<html>'), 'a.pdf')).status).toBe(400);
    expect((await http.post(`/businesses/${b}/attachments?entity=invoice&entityId=${sale.id}`).attach('file', Buffer.from('MZ'), 'a.exe')).status).toBe(400);
    expect((await http.post(`/businesses/${b}/attachments?entity=asset&entityId=${sale.id}`).attach('file', pdf, 'a.pdf')).status).toBe(400);
    expect((await http.post(`/businesses/${other}/attachments?entity=invoice&entityId=${sale.id}`).attach('file', pdf, 'a.pdf')).status).toBe(400);
    expect((await http.get(`/businesses/${other}/attachments/${up.body.id}`)).status).toBe(404);

    const cashier = request.agent(app.getHttpServer());
    await cashier.post('/auth/login').send({ email: 'arketari-p2@test.ks', password: 'fjalekalim-i-gjate' });
    expect((await cashier.post(`/businesses/${b}/attachments?entity=invoice&entityId=${sale.id}`).attach('file', pdf, 'a.pdf')).status).toBe(403);
    // Arkëtari nuk sheh faturat, pra as bashkëngjitjet e tyre
    expect((await cashier.get(`/businesses/${b}/attachments?entity=invoice&entityId=${sale.id}`)).status).toBe(403);
    expect((await cashier.get(`/businesses/${b}/attachments?entity=journal_entry&entityId=${sale.id}`)).status).toBe(403);
  });

  it('fshirja: rreshti mbetet si gjurmë, skedari hiqet; baza nuk lejon fshirje ose ndryshim', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('foto')]);
    const up = (await http.post(`/businesses/${b}/attachments?entity=invoice&entityId=${sale.id}`).attach('file', png, 'kupon.png')).body;
    expect((await http.delete(`/businesses/${b}/attachments/${up.id}`)).status).toBe(204);
    expect((await http.get(`/businesses/${b}/attachments/${up.id}`)).status).toBe(404);
    const list = (await http.get(`/businesses/${b}/attachments?entity=invoice&entityId=${sale.id}`)).body;
    expect(list.map((a: { fileName: string }) => a.fileName)).toEqual(['Fatura-skanuar.pdf']);
    const row = (await admin(`select deleted_at, deleted_by from attachments where id = $1`, [up.id])).rows[0];
    expect(row.deleted_by).toBe(userId);
    await expect(admin(`delete from attachments where id = $1`, [up.id])).rejects.toThrow(/permission denied|nuk fshihet/);
    await expect(admin(`update attachments set file_name = 'x' where id = $1`, [list[0].id])).rejects.toThrow(/vetëm shënohet si e fshirë/);
    const log = (await http.get(`/businesses/${b}/audit-log?action=detach`)).body;
    expect(log.rows[0].data).toMatchObject({ fileName: 'kupon.png' });
  });
});
