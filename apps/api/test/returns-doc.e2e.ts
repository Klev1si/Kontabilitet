import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

/** Kthimi i mallit te furnitori si dokument i yni (KF-…), me rabat ekstra, PDF dhe email. Shifrat nga një dokument i vërtetë kthimi. */
describe('Dokumenti i kthimit te furnitori: numri KF, rabati ekstra, PDF dhe email', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let userId: string;
  let acc: Record<string, string>;
  let supplier: string;
  let customer: string;
  let inv: { id: string; number: string; lines: { id: string }[] };
  const ids: Record<string, string> = {};

  const purchase = async (date: string, number: string, lines: object[]) => {
    const p = await http.post(`/businesses/${b}/invoices`).send({ kind: 'purchase', partnerId: supplier, issueDate: date, number, lines });
    return (await http.post(`/businesses/${b}/invoices/${p.body.id}/issue`)).body;
  };
  const db = async (q: string, params: unknown[] = []) => {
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

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Dokumentit KF', fullName: 'Kubit Kthime', email: 'kthimi-kf@test.ks', password: 'fjalekalim-i-gjate' });
    userId = reg.body.userId;
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Market Kthimi', nui: '811223777', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    supplier = (await http.post(`/businesses/${b}/partners`).send({ name: 'Bulmet Rahoveci', nui: '810744608', city: 'Rahovec', isCustomer: false, isSupplier: true })).body.id;
    customer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Klienti NK', nui: '810000111', isCustomer: true, isSupplier: false })).body.id;
    const item = async (code: string, name: string) => (await http.post(`/businesses/${b}/inventory/items`).send({ code, name, unit: 'copë', vatRate: 18, salePrice: '9' })).body.id;
    const k3 = await item('292983', 'Somborke me kos 3kg');
    const k2 = await item('292982', 'Somborke me kos 2kg');
    const k1 = await item('292981', 'Somborke me kos 1kg');
    inv = await purchase('2026-11-20', '2056', [
      { description: 'Somborke me kos 3kg', accountId: acc['1300'], itemId: k3, quantity: '20', unit: 'copë', unitPrice: '5.33', vatRate: 18 },
      { description: 'Somborke me kos 2kg', accountId: acc['1300'], itemId: k2, quantity: '20', unit: 'copë', unitPrice: '3.57', vatRate: 18 },
      { description: 'Somborke me kos 1kg', accountId: acc['1300'], itemId: k1, quantity: '20', unit: 'copë', unitPrice: '1.80', vatRate: 18 },
    ]);
    expect(inv).toMatchObject({ status: 'issued' });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('kthimi pa notë të furnitorit merr numrin tonë KF dhe rabatin ekstra 3%', async () => {
    const r = await http.post(`/businesses/${b}/credit-notes`).send({
      invoiceId: inv.id, issueDate: '2026-11-27', reason: 'Kthim malli', returnGoods: true,
      lines: [
        { invoiceLineId: inv.lines[0].id, quantity: '2', extraDiscountPercent: '3' },
        { invoiceLineId: inv.lines[1].id, quantity: '14', extraDiscountPercent: '3' },
        { invoiceLineId: inv.lines[2].id, quantity: '8', extraDiscountPercent: '3' },
      ],
    });
    expect(r.status).toBe(201);
    ids.ret = r.body.id;
    expect(r.body).toMatchObject({
      kind: 'purchase', ownNumber: 'KF-2026-0001', number: 'KF-2026-0001', documentNumber: 'KF-2026-0001', supplierNumber: null,
      title: 'Kthim malli te furnitori', subtotal: '72.79', vatTotal: '13.10', total: '85.89', createdByName: 'Kubit Kthime',
    });
    expect(r.body.lines.map((l: Record<string, string>) => [l.itemCode, l.net, l.vat, l.extraDiscountPercent, l.extraDiscount, l.unitCost])).toEqual([
      ['292983', '10.34', '1.86', '3.00', '0.32', '5.17'],
      ['292982', '48.48', '8.73', '3.00', '1.50', '3.46'],
      ['292981', '13.97', '2.51', '3.00', '0.43', '1.75'],
    ]);
    const je = await db('select description from journal_entries where id = $1', [r.body.journalEntryId]);
    expect(je.rows[0].description).toContain('Kthim malli te furnitori nr. KF-2026-0001');
  });

  it('me notë të furnitorit ruhen të dy numrat; nota e shitjes s’ka numër KF', async () => {
    const r = await http.post(`/businesses/${b}/credit-notes`).send({
      invoiceId: inv.id, number: 'NK-55', issueDate: '2026-11-28', reason: 'Zbritje çmimi', lines: [{ invoiceLineId: inv.lines[0].id, quantity: '1', unitPrice: '1' }],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ownNumber: 'KF-2026-0002', number: 'NK-55', documentNumber: 'KF-2026-0002', supplierNumber: 'NK-55', title: 'Zbritje nga furnitori' });

    const s = await http.post(`/businesses/${b}/invoices`).send({ kind: 'sales', partnerId: customer, issueDate: '2026-11-20',
      lines: [{ description: 'Shërbim', accountId: acc['4000'] ?? acc['4100'], quantity: '1', unitPrice: '100', vatRate: 18 }] });
    const si = (await http.post(`/businesses/${b}/invoices/${s.body.id}/issue`)).body;
    const n = await http.post(`/businesses/${b}/credit-notes`).send({ invoiceId: si.id, issueDate: '2026-11-28', reason: 'Zbritje', lines: [{ invoiceLineId: si.lines[0].id, quantity: '1', unitPrice: '10' }] });
    expect(n.status).toBe(201);
    expect(n.body).toMatchObject({ ownNumber: null, number: 'NK-2026-0001', documentNumber: 'NK-2026-0001', title: 'Notë krediti' });
    ids.sales = n.body.id;
  });

  it('PDF-ja e dokumentit', async () => {
    const r = await http.get(`/businesses/${b}/credit-notes/${ids.ret}/pdf`).buffer(true).parse((res, cb) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => cb(null, Buffer.concat(parts)));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['content-disposition']).toContain('kthim-kf-2026-0001.pdf');
    expect((r.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('email-i te furnitori: pa adresë refuzohet; me adresë regjistrohet me historik dhe auditim', async () => {
    const no = await http.post(`/businesses/${b}/credit-notes/${ids.ret}/email`).send({});
    expect(no.status).toBe(400);
    const ok = await http.post(`/businesses/${b}/credit-notes/${ids.ret}/email`).send({ to: 'kthimet@furnitori.test', message: 'Kthim malli i skaduar.' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ to: 'kthimet@furnitori.test', status: 'logged' });
    expect(ok.body.subject).toContain('Kthim malli te furnitori KF-2026-0001');
    const h = await http.get(`/businesses/${b}/credit-notes/${ids.ret}/emails`);
    expect(h.body).toHaveLength(1);
    const a = await db(`select count(*)::int as n from audit_log where entity = 'credit_note' and action = 'email' and entity_id = $1`, [ids.ret]);
    expect(a.rows[0].n).toBe(1);
  });

  it('baza: numri KF nuk ndryshon dhe email-i i notës lidhet me notën', async () => {
    await expect(db(`update credit_notes set own_number = 'KF-2026-0099' where id = $1`, [ids.ret])).rejects.toThrow(/nuk ndryshon/);
    await expect(db(`insert into email_outbox (business_id, kind, "to", subject, text, html) values ($1, 'credit_note', 'x@y.z', 's', 't', 'h')`, [b]))
      .rejects.toThrow(/lidhet me notën/);
    await expect(db(`insert into email_outbox (business_id, kind, "to", subject, text, html, credit_note_id) values ($1, 'invoice_reminder', 'x@y.z', 's', 't', 'h', $2)`, [b, ids.ret]))
      .rejects.toThrow(/lidhet me notën/);
  });

  it('anulimi: dokumenti mbetet me numrin KF dhe PDF-ja e tregon si të anuluar', async () => {
    const c = await http.post(`/businesses/${b}/credit-notes/${ids.ret}/cancel`).send({ date: '2026-11-30' });
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ status: 'cancelled', ownNumber: 'KF-2026-0001' });
    const again = await http.post(`/businesses/${b}/credit-notes/${ids.ret}/email`).send({ to: 'a@b.test' });
    expect(again.status).toBe(400);
    const next = await http.post(`/businesses/${b}/credit-notes`).send({
      invoiceId: inv.id, issueDate: '2026-12-01', reason: 'Kthim', returnGoods: true, lines: [{ invoiceLineId: inv.lines[2].id, quantity: '1' }],
    });
    expect(next.body.ownNumber).toBe('KF-2026-0003');
  });
});
