import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

/** Analitika: shifrat nga libri, marzhi i artikujve, klientët, parashikimi i parasë dhe lejet. */
describe('Analitika', () => {
  let office: ReturnType<typeof request.agent>;
  let owner: ReturnType<typeof request.agent>;
  let cashier: ReturnType<typeof request.agent>;
  let outsider: ReturnType<typeof request.agent>;
  let b: string;
  let ownerUser:string,firm:string;
  let acc: Record<string, string>;
  const ids: Record<string, string> = {};

  const reg = async (firmName: string, fullName: string, email: string) => {
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName, fullName, email, password: 'fjalekalim-i-gjate' });
    expect(r.status).toBe(201);
    return { agent, userId: r.body.userId as string, firmId: r.body.firmId as string };
  };
  const invoice = async (body: object) => {
    const r = await office.post(`/businesses/${b}/invoices`).send(body);
    expect(r.status).toBe(201);
    expect((await office.post(`/businesses/${b}/invoices/${r.body.id}/issue`)).status).toBe(200);
    return r.body.id as string;
  };

  beforeAll(async () => {
    // Parashikimi nis nga "sot": data e fiksuar që testi të mos varet nga kalendari
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T10:00:00Z') });
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    const o = await reg('Zyra Analitika', 'Mira Analiste', 'zyra-analitika@test.ks');
    office = o.agent;
    ownerUser=o.userId;
    firm=o.firmId;
    b = (await office.post('/businesses').send({ firmId: o.firmId, name: 'Kafeteria Analitika', nui: '811330001', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await office.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    const w = await reg('Pronari Analitika', 'Pronari', 'pronari-analitika@test.ks');
    owner = w.agent;
    expect((await office.post(`/businesses/${b}/members`).send({ userId: w.userId, roleKey: 'client_owner' })).status).toBe(201);
    const c = await reg('Arka Analitika', 'Arkëtari', 'arka-analitika@test.ks');
    cashier = c.agent;
    expect((await office.post(`/businesses/${b}/members`).send({ userId: c.userId, roleKey: 'cashier' })).status).toBe(201);
    outsider = (await reg('Zyra Tjetër Analitika', 'Tjetri', 'tjetri-analitika@test.ks')).agent;

    const p = (body: object) => office.post(`/businesses/${b}/partners`).send(body).then((r) => r.body.id as string);
    ids.hotel = await p({ name: 'Hotel Arbëria' });
    ids.school = await p({ name: 'Shkolla Analitika' });
    ids.supplier = await p({ name: 'Kafe Import', isCustomer: false, isSupplier: true });
    ids.landlord = await p({ name: 'Qiradhënësi', isCustomer: false, isSupplier: true });
    ids.kafe = (await office.post(`/businesses/${b}/inventory/items`).send({ code: 'K1', name: 'Kafe 1kg', unit: 'kg', vatRate: 18, salePrice: '20' })).body.id;
    ids.arka = (await office.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;

    await invoice({ kind: 'purchase', partnerId: ids.supplier, number: 'KI-1', issueDate: '2026-11-02', dueDate: '2026-11-20',
      lines: [{ description: 'Kafe', accountId: acc['1300'], itemId: ids.kafe, quantity: 10, unitPrice: 8, vatRate: 18 }] });
    await invoice({ kind: 'purchase', partnerId: ids.landlord, number: 'Q-11', issueDate: '2026-11-05', lines: [{ description: 'Qiraja', accountId: acc['5300'], quantity: 1, unitPrice: 100, vatRate: 18 }] });
    ids.saleA = await invoice({ kind: 'sales', partnerId: ids.hotel, issueDate: '2026-11-10', dueDate: '2026-11-25',
      lines: [{ description: 'Kafe 1kg', accountId: acc['4100'], itemId: ids.kafe, quantity: 4, unitPrice: 20, vatRate: 18 }] });
    await invoice({ kind: 'sales', partnerId: ids.school, issueDate: '2026-11-12', dueDate: '2026-11-27', lines: [{ description: 'Katering', accountId: acc['4200'], quantity: 1, unitPrice: 120, vatRate: 18 }] });
    const cash = (body: object) => office.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: ids.arka, ...body });
    expect((await cash({ kind: 'receipt', date: '2026-11-01', description: 'Kapitali', lines: [{ accountId: acc['3100'], amount: '500' }] })).status).toBe(201);
    expect((await cash({ kind: 'receipt', date: '2026-11-20', description: 'Hoteli paguan', allocations: [{ invoiceId: ids.saleA, amount: '94.40' }] })).status).toBe(201);
  });

  const finance=()=>`/businesses/${b}/finance`;
  const report=async()=> (await office.get(finance()+'?year=2026&month=11').expect(200)).body;

  it('buxheti, marzhi bruto, pika e rentabilitetit dhe lejet',async()=>{
    const plan={year:2026,account:acc['4100'],amounts:'1200.01',variable:false,version:0};
    await owner.post(finance()+'/budget').send(plan).expect(403);
    await cashier.get(finance()+'?year=2026').expect(403);
    await office.post(finance()+'/budget').send(plan).expect(201);
    await office.post(finance()+'/budget').send(plan).expect(409);
    await office.post(finance()+'/budget').send({...plan,account:acc['5300'],amounts:Array(12).fill('120')}).expect(201);
    const r=await report();
    expect(r.budget.real).toMatchObject({revenue:'200.00',expense:'132.00',result:'68.00',point:{target:'119.05',variable:'32.00',fixed:'100.00'}});
    expect(r.budget.planned.result).toBe('-20.00');
    expect(r.budget.rows.find((x:{code:string})=>x.code==='4100').plan[0]).toBe('100.01');
    expect(r.products[0]).toMatchObject({margin:'48.00',marginPct:60});
    expect(r.customers.find((x:{id:string})=>x.id===ids.hotel)).toMatchObject({margin:'48.00',revenue:'80.00',cost:'32.00'});
    expect(r.forecast.horizons.map((x:{days:number})=>x.days)).toEqual([30,60,90]);
    for(const h of r.forecast.horizons)expect(Number(h.balance)).toBeCloseTo(Number(r.forecast.start)+Number(h.inflow)-Number(h.outflow));
    expect((await office.get(finance()+'?year=2026')).body.budget.planned.revenue).toBe('1200.01');
  });

  it('përmbledh vetëm bizneset ku përdoruesi ka leje për raporte',async()=>{
    await office.post('/businesses').send({firmId:firm,name:'Biznesi tjetër',categoryKey:'retail',vatRegistered:true}).expect(201);
    const url=finance()+'/group?year=2026&month=11';
    const group=(await office.get(url).expect(200)).body;
    expect(group.rows).toHaveLength(2);
    expect(group.totals).toMatchObject({result:'68.00',cash:'594.40'});
    expect((await owner.get(url).expect(200)).body.rows).toHaveLength(1);
    await cashier.get(url).expect(403);
  });

  it('raporti personal me email dërgohet vetëm një herë dhe vetëm në adresën e llogarisë',async()=>{
    const {FinanceScheduler,delivery}=await import('../src/analytics/finance-mail');
    const {Mailer}=await import('../src/reminders/mailer');
    const {DbService}=await import('../src/db/db.service');
    const {sql}=await import('drizzle-orm');
    expect(delivery('2024-03-01','monthly')).toEqual({from:'2024-02-01',to:'2024-02-29',next:'2024-04-01'});
    expect(delivery('2026-12-07','weekly').from).toBe('2026-11-30');
    vi.stubEnv('SMTP_URL','json');
    const send=vi.spyOn(Mailer.prototype,'send').mockResolvedValue({status:'sent'});
    const payload={frequency:'monthly',active:true,email:'other@test.ks'};
    await office.post(finance()+'/mail').send(payload).expect(201);
    expect((await owner.get(finance()+'?year=2026')).body.subscriptions).toEqual([]);
    const moved=await app.get(DbService).inBusiness(ownerUser,b,tx=>tx.execute(sql`update finance_mail set next_day='2020-01-01' returning user_id`));
    expect(moved.rows).toEqual([{user_id:ownerUser}]);
    const due=await app.get(DbService).db.execute(sql`select * from app_finance_due()`);
    expect(due.rows).toContainEqual({user_id:ownerUser,business_id:b,frequency:'monthly'});
    const jobs=app.get(FinanceScheduler);
    await Promise.all([jobs.tick(),jobs.tick()]);
    expect((await report()).subscriptions[0]).toMatchObject({state:'sent'});
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toMatchObject({to:'zyra-analitika@test.ks',text:expect.stringContaining('68.00 €')});
    await office.post(finance()+'/mail').send({...payload,active:false}).expect(201);
    expect((await report()).subscriptions[0]).toMatchObject({active:false,state:'sent'});
    send.mockRestore();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    await app?.close();
  });

  const get = (agent = office) => agent.get(`/businesses/${b}/analytics?from=2026-11-01&to=2026-11-30`);

  it('shifrat kryesore nga libri: të hyrat, kosto e mallrave, marzhi, paraja, borxhet', async () => {
    const r = await get();
    expect(r.status).toBe(200);
    const k = r.body.kpis;
    expect(k.revenue).toMatchObject({ value: '200.00', previous: '0.00', change: null });
    expect(k.grossProfit).toMatchObject({ value: '168.00', margin: 84 });
    expect(k.expenses.value).toBe('100.00');
    expect(k.result).toMatchObject({ value: '68.00', margin: 34 });
    expect(k.cash.value).toBe('594.40');
    expect(k.receivables).toMatchObject({ value: '141.60', overdue: '141.60' });
    expect(k.payables).toMatchObject({ value: '212.40', overdue: '212.40' }); // Q-11 pa afat: skadon në datën e faturës
    expect(r.body.monthly).toEqual([{ month: '2026-11', revenue: '200.00', cogs: '32.00', expenses: '100.00', result: '68.00', cash: '594.40' }]);
    expect(r.body.expenses.rows.map((x: { code: string; amount: string }) => [x.code, x.amount])).toEqual([['5300', '100.00'], ['5100', '32.00']]);
  });

  it('klientët me pjesën dhe ditët deri në pagesë; artikulli me koston mesatare', async () => {
    const r = (await get()).body;
    expect(r.customers.rows).toEqual([
      expect.objectContaining({ name: 'Shkolla Analitika', amount: '120.00', share: 60, open: '141.60', daysToPay: null }),
      expect.objectContaining({ name: 'Hotel Arbëria', amount: '80.00', share: 40, open: '0.00', daysToPay: 10 }),
    ]);
    expect(r.suppliers.rows.map((x: { name: string; amount: string }) => [x.name, x.amount])).toEqual([['Qiradhënësi', '100.00'], ['Kafe Import', '80.00']]);
    expect(r.items.top).toEqual([expect.objectContaining({ code: 'K1', qty: '4.000', revenue: '80.00', cost: '32.00', margin: '48.00', marginPct: 60 })]);
    expect(r.insights.map((i: { text: string }) => i.text)).toContain('Shkolla Analitika sjell 60% të shitjeve: varësi e lartë nga një klient.');
  });

  it('parashikimi: nga paraja sot, borxhet dhe detyrimet sipas afatit, me bilanc të barazuar', async () => {
    const f = (await get()).body.forecast;
    expect(f.weeks).toHaveLength(8);
    expect(f.start).toBe('594.40');
    const flow = f.weeks.reduce((s: number, w: { inflow: string; outflow: string }) => s + Number(w.inflow) - Number(w.outflow), 0);
    expect(Number(f.weeks[7].balance)).toBeCloseTo(594.4 + flow, 2);
    // Borxhi i shkollës (afati 27.11) dhe detyrimet tona hyjnë në javën e parë; TVSH-ja e pagueshme del më 20
    const labels = f.weeks.flatMap((w: { items: { label: string }[] }) => w.items.map((i) => i.label));
    expect(labels).toEqual(expect.arrayContaining(['Arkëtim · Shkolla Analitika (2026-0002)', 'TVSH e pagueshme', 'Pagesë · Kafe Import (KI-1)', 'Pagesë · Qiradhënësi (Q-11)']));
  });

  it('pronari e sheh, arkëtari jo; zyra tjetër nuk e sheh në krahasim', async () => {
    expect((await get(owner)).status).toBe(200);
    expect((await get(cashier)).status).toBe(403);
    expect([403, 404]).toContain((await get(outsider)).status);
    expect((await office.get(`/businesses/${b}/analytics?from=2026-12-01&to=2026-11-01`)).status).toBe(400);
    const mine = (await office.get('/analytics')).body;
    expect(mine.businesses.map((x: { name: string }) => x.name)).toContain('Kafeteria Analitika');
    expect((await outsider.get('/analytics')).body.businesses).toEqual([]);
    expect((await cashier.get('/analytics')).body.businesses).toEqual([]);
  });
});
