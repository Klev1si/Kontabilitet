import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

/** Projektet: fitimi i projektit nga libri, preventivi, situacionet me diferencën e sasive dhe rregullat e bazës. */
describe('Projektet dhe situacionet e ndërtimit', () => {
  let office: ReturnType<typeof request.agent>;
  let cashier: ReturnType<typeof request.agent>;
  let other: ReturnType<typeof request.agent>;
  let b: string;
  let b2: string;
  let acc: Record<string, string>;
  const ids: Record<string, string> = {};
  let project: { id: string; positions: { id: string; code: string }[] };

  const reg = async (firmName: string, fullName: string, email: string) => {
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName, fullName, email, password: 'fjalekalim-i-gjate' });
    expect(r.status).toBe(201);
    return { agent, userId: r.body.userId as string, firmId: r.body.firmId as string };
  };
  const url = (p = '') => `/businesses/${b}/projects${p}`;
  const issue = async (body: object) => {
    const r = await office.post(`/businesses/${b}/invoices`).send(body);
    expect(r.status).toBe(201);
    expect((await office.post(`/businesses/${b}/invoices/${r.body.id}/issue`)).status).toBe(200);
    return r.body.id as string;
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    const o = await reg('Zyra Projekte', 'Arta Kontabiliste', 'zyra-projekte@test.ks');
    office = o.agent;
    b = (await office.post('/businesses').send({ firmId: o.firmId, name: 'Ndërtimi Projekt', nui: '811440001', categoryKey: 'construction', vatRegistered: true })).body.id;
    b2 = (await office.post('/businesses').send({ firmId: o.firmId, name: 'Biznesi Tjetër Projekt', nui: '811440002', categoryKey: 'services' })).body.id;
    acc = Object.fromEntries((await office.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    const c = await reg('Arka Projekte', 'Arkëtari', 'arka-projekte@test.ks');
    cashier = c.agent;
    expect((await office.post(`/businesses/${b}/members`).send({ userId: c.userId, roleKey: 'cashier' })).status).toBe(201);
    other = (await reg('Zyra Tjetër Projekte', 'Tjetri', 'tjetri-projekte@test.ks')).agent;
    const p = (body: object) => office.post(`/businesses/${b}/partners`).send(body).then((r) => r.body.id as string);
    ids.investor = await p({ name: 'Komuna e Prizrenit' });
    ids.otherCustomer = await p({ name: 'Klient Tjetër' });
    ids.supplier = await p({ name: 'Betoni Sh.p.k.', isCustomer: false, isSupplier: true });
    ids.cement = (await office.post(`/businesses/${b}/inventory/items`).send({ code: 'CEM', name: 'Çimento 25kg', unit: 'thes', vatRate: 18 })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('krijon projektin me preventivin; kodi është unik dhe investitori duhet të jetë i biznesit', async () => {
    const body = { code: 'SH-01', name: 'Shkolla në Arbanë', partnerId: ids.investor, contractValue: '10000', budget: '6000', retentionPercent: '5', vatRate: 18 };
    const r = await office.post(url()).send(body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ code: 'SH-01', status: 'active', partnerName: 'Komuna e Prizrenit', retentionPercent: '5.00' });
    expect((await office.post(url()).send(body)).status).toBe(400);
    const foreign = (await office.post(`/businesses/${b2}/partners`).send({ name: 'Klient i huaj' })).body.id;
    expect((await office.post(url()).send({ ...body, code: 'X-1', partnerId: foreign })).status).toBeGreaterThanOrEqual(400);
    const withPositions = await office.post(url(`/${r.body.id}/positions`)).send({ positions: [
      { code: '1.1', description: 'Gërmimi i dheut', unit: 'm³', quantity: '100', unitPrice: '10' },
      { code: '1.2', description: 'Betoni MB30', unit: 'm³', quantity: '20', unitPrice: '200' },
    ] });
    expect(withPositions.status).toBe(201);
    project = withPositions.body;
    expect(project.positions.map((x) => x.code)).toEqual(['1.1', '1.2']);
    expect(withPositions.body.boq).toEqual({ contracted: '5000.00', done: '0.00', donePct: 0 });
    expect((await office.post(url(`/${project.id}/positions`)).send({ positions: [{ code: '1.1', description: 'Dyfish', unit: 'm', quantity: '1', unitPrice: '1' }] })).status).toBe(400);
  });

  it('kostot dhe të hyrat me projekt hyjnë në fitimin e projektit', async () => {
    // Blerje materiali e ngarkuar drejtpërdrejt projektit, dalje çimentoje nga magazina për kantierin
    await issue({ kind: 'purchase', partnerId: ids.supplier, number: 'B-77', issueDate: '2026-11-03',
      lines: [{ description: 'Hekur', accountId: acc['5900'], quantity: 1, unitPrice: 300, vatRate: 18, projectId: project.id },
        { description: 'Çimento', accountId: acc['1300'], itemId: ids.cement, quantity: 50, unitPrice: 6, vatRate: 18 }] });
    const wh = (await office.get(`/businesses/${b}/inventory/warehouses`)).body[0].id;
    const d = await office.post(`/businesses/${b}/inventory/documents`).send({ kind: 'issue', date: '2026-11-04', warehouseId: wh, description: 'Çimento për kantierin',
      counterpartAccountId: acc['5100'], projectId: project.id, lines: [{ itemId: ids.cement, quantity: 20 }] });
    expect(d.status).toBe(201);
    // Paga e punëtorëve me regjistrim me dorë
    const j = await office.post(`/businesses/${b}/journal`).send({ date: '2026-11-30', description: 'Paga e ekipit në kantier', post: true, lines: [
      { accountId: acc['5200'], debit: '400', projectId: project.id }, { accountId: acc['1110'], credit: '400' }] });
    expect(j.status).toBe(201);
    const r = (await office.get(url(`/${project.id}`))).body;
    expect(r.figures).toMatchObject({ revenue: '0.00', costs: '820.00', result: '-820.00', budgetPct: 13.7, budgetLeft: '5180.00' });
    expect(r.costs.map((x: { code: string; amount: string }) => [x.code, x.amount])).toEqual([['5200', '400.00'], ['5900', '300.00'], ['5100', '120.00']]);
    expect(r.documents.map((x: { type: string }) => x.type).sort()).toEqual(['journal', 'purchase', 'stock']);
  });

  it('situacioni faturon vetëm diferencën nga situacioni i mëparshëm, me garancinë', async () => {
    const [gr, bet] = project.positions;
    const s1 = await office.post(url(`/${project.id}/situations`)).send({ date: '2026-11-15', lines: [{ positionId: gr.id, cumulative: '60' }, { positionId: bet.id, cumulative: '0' }] });
    expect(s1.status).toBe(201);
    expect(s1.body).toMatchObject({ number: 1, net: '600.00', retention: '30.00' });
    const inv1 = (await office.get(`/businesses/${b}/invoices/${s1.body.invoiceId}`)).body;
    expect(inv1).toMatchObject({ kind: 'sales', status: 'draft', partnerId: ids.investor });
    expect(inv1.lines).toEqual([expect.objectContaining({ description: '1.1 · Gërmimi i dheut', quantity: '60.000', projectId: project.id })]);
    expect(inv1.notes).toContain('Garancia 5% (30.00 €)');
    expect((await office.post(`/businesses/${b}/invoices/${s1.body.invoiceId}/issue`)).status).toBe(200);

    // Sasia nuk zbret dhe nuk kalon kontratën; pa punë të re nuk ka situacion
    expect((await office.post(url(`/${project.id}/situations`)).send({ date: '2026-11-30', lines: [{ positionId: gr.id, cumulative: '50' }] })).status).toBe(400);
    expect((await office.post(url(`/${project.id}/situations`)).send({ date: '2026-11-30', lines: [{ positionId: gr.id, cumulative: '101' }] })).status).toBe(400);
    expect((await office.post(url(`/${project.id}/situations`)).send({ date: '2026-11-30', lines: [{ positionId: gr.id, cumulative: '60' }] })).status).toBe(400);

    const s2 = await office.post(url(`/${project.id}/situations`)).send({ date: '2026-11-30', lines: [{ positionId: gr.id, cumulative: '100' }, { positionId: bet.id, cumulative: '5' }] });
    expect(s2.status).toBe(201);
    expect(s2.body).toMatchObject({ number: 2, net: '1400.00', retention: '70.00' });
    const sheet = (await office.get(url(`/${project.id}/situations/${s2.body.situationId}`))).body;
    expect(sheet.lines.map((l: { code: string; previous: string; quantity: string; cumulative: string; amount: string }) => [l.code, l.previous, l.quantity, l.cumulative, l.amount]))
      .toEqual([['1.1', '60.000', '40.000', '100.000', '400.00'], ['1.2', '0.000', '5.000', '5.000', '1000.00']]);
    expect((await office.post(`/businesses/${b}/invoices/${s2.body.invoiceId}/issue`)).status).toBe(200);

    const r = (await office.get(url(`/${project.id}`))).body;
    expect(r.figures).toMatchObject({ revenue: '2000.00', costs: '820.00', result: '1180.00', margin: 59, billedPct: 20 });
    expect(r.boq).toEqual({ contracted: '5000.00', done: '2000.00', donePct: 40 });
    expect(r.retentionHeld).toBe('100.00');
    expect(r.positions.map((x: { done: string; donePct: number }) => [x.done, x.donePct])).toEqual([['100.000', 100], ['5.000', 25]]);
  });

  it('fatura e anuluar e situacionit liron sasitë; pozicioni i faturuar nuk ndryshohet', async () => {
    const [gr, bet] = project.positions;
    expect((await office.put(url(`/${project.id}/positions/${gr.id}`)).send({ code: '1.1', description: 'Gërmimi i dheut', unit: 'm³', quantity: '100', unitPrice: '12' })).status).toBe(400);
    expect((await office.delete(url(`/${project.id}/positions/${bet.id}`))).status).toBe(400);
    expect((await office.put(url(`/${project.id}/positions/${gr.id}`)).send({ code: '1.1', description: 'Gërmimi i dheut me makineri', unit: 'm³', quantity: '100', unitPrice: '10' })).status).toBe(200);

    const r = (await office.get(url(`/${project.id}`))).body;
    const second = r.situations.find((s: { number: number }) => s.number === 2);
    expect((await office.post(`/businesses/${b}/invoices/${second.invoiceId}/cancel`).send({ date: '2026-12-01' })).status).toBe(200);
    const after = (await office.get(url(`/${project.id}`))).body;
    expect(after.positions.map((x: { done: string }) => x.done)).toEqual(['60.000', '0.000']);
    expect(after.situations.find((s: { number: number }) => s.number === 2).valid).toBe(false);
    expect(after.figures.revenue).toBe('600.00');
    // Situacioni i ri faturon përsëri nga 60
    const s3 = await office.post(url(`/${project.id}/situations`)).send({ date: '2026-12-02', lines: [{ positionId: gr.id, cumulative: '80' }] });
    expect(s3.body).toMatchObject({ number: 3, net: '200.00' });
    expect((await office.delete(`/businesses/${b}/invoices/${s3.body.invoiceId}`)).status).toBe(204);
  });

  it('projekti i mbyllur nuk pranon kosto të reja; rihapet', async () => {
    expect((await office.post(url(`/${project.id}/close`))).status).toBe(200);
    const j = await office.post(`/businesses/${b}/journal`).send({ date: '2026-12-03', description: 'Kosto pas mbylljes', post: true, lines: [
      { accountId: acc['5900'], debit: '10', projectId: project.id }, { accountId: acc['1110'], credit: '10' }] });
    expect(j.status).toBeGreaterThanOrEqual(400);
    expect((await office.post(url(`/${project.id}/situations`)).send({ date: '2026-12-03', lines: [{ positionId: project.positions[0].id, cumulative: '90' }] })).status).toBe(400);
    expect((await office.post(url(`/${project.id}/reopen`))).status).toBe(200);
    const list = (await office.get(url())).body;
    expect(list).toEqual([expect.objectContaining({ code: 'SH-01', status: 'active', figures: expect.objectContaining({ revenue: '600.00' }) })]);
  });

  it('lejet: arkëtari e sheh listën pa shifra dhe nuk e ndryshon; biznesi tjetër nuk e sheh', async () => {
    const list = await cashier.get(url());
    expect(list.status).toBe(200);
    expect(list.body[0].figures).toBeNull();
    expect((await cashier.post(url()).send({ code: 'Z-1', name: 'Projekt arke' })).status).toBe(403);
    expect([403, 404]).toContain((await other.get(url())).status);
    expect((await office.get(`/businesses/${b2}/projects/${project.id}`)).status).toBe(404);
    // Projekti i një biznesi tjetër nuk vihet në rreshtin e faturës
    const r = await office.post(`/businesses/${b2}/invoices`).send({ kind: 'sales', partnerId: (await office.post(`/businesses/${b2}/partners`).send({ name: 'K' })).body.id,
      issueDate: '2026-12-01', lines: [{ description: 'Shërbim', accountId: (await office.get(`/businesses/${b2}/accounts`)).body.find((a: { code: string }) => a.code === '4200').id,
        quantity: 1, unitPrice: 10, vatRate: 0, projectId: project.id }] });
    expect(r.status).toBeGreaterThanOrEqual(400);
  });
});
