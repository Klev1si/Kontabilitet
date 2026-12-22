import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kosovoDate } from '../src/fiscal/fiscal.service';

describe('Gastronomia', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request.agent>;
  let b: string, retail: string, device: string, kafe: string, water: string;
  let acc: Record<string,string>;
  const H = 3600000;
  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Offline', fullName: 'Lirie Gashi', email: 'dining-admin@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Kafe pa Lidhje', nui: '811223799', categoryKey: 'hospitality', vatRegistered: true })).body.id;
    retail = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Market', categoryKey: 'retail', vatRegistered: true }).expect(201)).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    kafe = (await http.post(`/businesses/${b}/inventory/items`).send({ code: 'K1', name: 'Kafe 1kg', unit: 'kg', vatRate: 18, salePrice: '11.80' })).body.id;
    water = (await http.post(`/businesses/${b}/inventory/items`).send({ code:'U1', name:'Ujë', unit:'copë', vatRate:18, salePrice:'2.00' }).expect(201)).body.id;
    const wh = (await http.get(`/businesses/${b}/inventory/warehouses`)).body[0].id;
    expect((await http.post(`/businesses/${b}/inventory/documents`).send({
      kind: 'receipt', date: kosovoDate(new Date(Date.now() - 80 * H)), warehouseId: wh, description: 'Hyrje', counterpartAccountId: acc['3100'],
      lines: [{ itemId: kafe, quantity: 10, unitCost: 6 }, { itemId: water, quantity: 10, unitCost: 1 }],
    })).status).toBe(201);
    const arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    device = (await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'POS 1', branchId: 1, posId: 1, location: 'Prishtinë', cashRegisterId: arka, revenueAccountId: acc['4100'] })).body.id;
  });
  afterAll(async () => { await app.close(); });

  it('keeps the table API and shared terminal role out of retail even for the firm owner', async () => {
    const root = '/businesses/'+retail;
    const hasTerminal = (list: {key:string}[]) => list.some(role=>role.key==='dining_terminal');
    expect(hasTerminal((await http.get(root+'/users').expect(200)).body.roles)).toBe(false);
    expect(hasTerminal((await http.get('/businesses/'+b+'/users').expect(200)).body.roles)).toBe(true);
    await http.get(root+'/dining').expect(403);
    await http.get(root+'/dining/floor').expect(403);
    await http.post(root+'/dining/tables').send({tables:5}).expect(403);
    await http.post(root+'/dining/order').send({action:'start'}).expect(403);
    await http.post(root+'/invitations').send({email:'screen@dining.test',roleKey:'dining_terminal'}).expect(400);
    await http.get(root+'/fiscal/items').expect(200);
  });

  it('isolates waiters, preserves orders across handoff and settles exactly once', async () => {
    const root = `/businesses/${b}`;
    const path = root + '/dining';
    async function member(name: string, roleKey: string) {
      const inv = await http.post(root+'/invitations').send({email:name+'@dining.test',roleKey}).expect(201);
      const agent = request.agent(app.getHttpServer());
      const token = inv.body.link.split('/invite/')[1];
      await agent.post('/invitations/'+token+'/register').send({fullName:name,password:'fjalekalim-i-gjate'}).expect(201);
      return agent;
    }
    const terminal = await member('Terminali','dining_terminal');
    const second = await member('Terminali2','dining_terminal');
    const ana = await member('Ana','cashier');
    await member('Beni','cashier');
    const staff = (await http.get(path).expect(200)).body.staff;
    expect(staff).toHaveLength(2);
    const [a,b2] = staff.map((s:{id:string})=>s.id);
    const badge = 'test-badge-123456789';
    await http.post(path+'/tables').send({tables:8}).expect(201);
    for (const waiter of [a,b2]) await http.post(path+'/staff').send({waiter,pin:'351862',badge:waiter===a?badge:undefined}).expect(201);
    await terminal.post(path+'/tables').send({tables:2}).expect(403);
    await terminal.get(root+'/fiscal/items').expect(403);
    await terminal.post(path+'/login').send({waiter:a,code:'000000'}).expect(403);
    const enter = async (waiter:string,code:string,agent=terminal) =>
      (await agent.post(path+'/login').send({waiter,code}).expect(201)).body.token;
    const run = (token:string,input:object,agent=terminal) => agent.post(path+'/order').set('x-dining',token).send(input);
    const floor = async (token:string) => (await terminal.get(path+'/floor').set('x-dining',token).expect(200)).body;
    const one = await enter(a,badge);
    const two = await enter(b2,'351862',second);
    await run(one,{action:'start'}).expect(201);
    await run(two,{action:'start'},second).expect(201);
    const shift = (await floor(one)).shift.id;
    const personal = (await ana.get(path+'/floor').expect(200)).body;
    expect(personal.operator).toBe('Ana');
    expect(personal.shift.id).toBe(shift);
    await ana.get(path+'/floor').set('x-dining',two).expect(403);
    await ana.post(path+'/tables').send({tables:2}).expect(403);
    const otherShift = (await second.get(path+'/floor').set('x-dining',two).expect(200)).body.shift.id;
    const menuItem = {id:kafe,category:'Kafe',color:'#92400e',favorite:true,position:1};
    await ana.post(path+'/menu').send(menuItem).expect(403);
    await http.post(path+'/menu').send(menuItem).expect(201);
    expect((await floor(one)).menu[0]).toMatchObject(menuItem);
    const save = {action:'save',shift,table:2,guests:2,lines:[{id:kafe,qty:2,note:'pa qumësht'}],note:'pa sheqer'};
    await ana.post(path+'/order').send(save).expect(201);
    await run(two,save,second).expect(409);
    await run(two,{...save,shift:otherShift},second).expect(409);
    const initial = (await floor(one)).orders[0].mine;
    expect(initial.lines[0].note).toBe('pa qumësht');
    await run(one,{...save,current:initial,table:3}).expect(201);
    await run(one,{...save,current:initial,table:4}).expect(409);
    const state = await floor(one);
    expect(state.orders[0].table).toBe(3);
    const {id,revision,total} = state.orders[0].mine;
    expect(total).toBe('23.60');
    const close = {action:'close',shift:state.shift.id,counted:'25.50'};
    await run(one,close).expect(409);
    await http.post(path+'/tables').send({tables:1}).expect(409);
    const other = await enter(b2,'351862');
    await terminal.get(path+'/floor').set('x-dining',one).expect(403);
    expect((await floor(other)).orders[0].mine).toBeNull();
    const pay = {action:'pay',id,revision,total,device,payment:'cash'};
    await run(other,pay).expect(409);
    const back = await enter(a,'351862');
    // A later round updates the same open order. Neither save issues a coupon.
    await run(back,{...save,table:3,current:{id,revision},lines:[...save.lines,{id:water,qty:1}]}).expect(201);
    const updated = await floor(back);
    expect(updated.shift.receipts).toBe(0);
    expect(updated.orders).toHaveLength(1);
    expect(updated.orders[0].mine).toMatchObject({id,revision:revision+1,total:'25.60',note:'pa sheqer'});
    await run(back,pay).expect(409);
    const finalPayment = {...pay,revision:revision+1,total:'25.60'};
    const results = await Promise.all([run(back,finalPayment),run(back,finalPayment)]);
    expect(results.map(r=>r.status).sort()).toEqual([201,409]);
    const paid = await floor(back);
    expect(paid.orders).toHaveLength(0);
    expect(paid.shift.receipts).toBe(1);
    const receipt=path+'/coupons/'+paid.paid[0].id;
    const coupon = (await terminal.get(receipt).set('x-dining',back).expect(200)).body;
    expect(coupon).toMatchObject({operator:'Ana',total:'25.60'});
    expect(coupon.items.map((item:{name:string})=>item.name)).toEqual(['Kafe 1kg','Ujë']);
    await second.get(receipt).set('x-dining',two).expect(403);
    await run(two,{...save,shift:otherShift,table:4},second).expect(201);
    const pending=(await second.get(path+'/floor').set('x-dining',two)).body.orders[0].mine;
    await run(two,{...pending,action:'void',reason:'Gabim në porosi'},second).expect(201);
    await run(two,{...pending,action:'void',reason:'Gabim në porosi'},second).expect(409);
    await run(back,close).expect(201);
    const shifts = (await http.get(path).expect(200)).body.shifts;
    expect(shifts.find((s:{waiter:string})=>s.waiter===a).difference).toBe('-0.10');
    await terminal.post(path+'/lock').set('x-dining',back).expect(201);
    await terminal.get(path+'/floor').set('x-dining',back).expect(403);
    await second.post(path+'/active').set('x-dining',two).expect(201);
    await http.post(path+'/staff').send({waiter:b2,disable:true}).expect(201);
    await second.get(path+'/floor').set('x-dining',two).expect(403);
    for(let i=0;i<5;i++) await terminal.post(path+'/login').send({waiter:a,code:'000000'}).expect(403);
    await terminal.post(path+'/login').send({waiter:a,code:'351862'}).expect(403);
  });
});
