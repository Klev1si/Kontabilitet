import 'reflect-metadata';
import type {INestApplication} from '@nestjs/common';
import request from 'supertest';
import {beforeAll,afterAll,it,expect} from 'vitest';

let app:INestApplication,admin:ReturnType<typeof request.agent>,manager:typeof admin,cashier:typeof admin;
let root:string,person:string,worker:string,item:string,deviceId:string;
type Branch={id:string;warehouse:string;register:string;number:number};
let first:Branch,second:Branch,accounts:Record<string,string>;
const date=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Belgrade'});
const post=(data:object,agent=admin)=>agent.post(root+'/branches').send(data);
const read=(agent=admin,id='')=>agent.get(root+'/branches?from='+date+'&to='+date+(id?'&branch='+id:''));
const member=async(agent:typeof admin,email:string)=>{
  const r=await agent.post('/auth/register').send({firmName:'Firma Test',fullName:'Test User',email,password:'fjalekalim-i-gjate'}).expect(201);
  return r.body;
};
beforeAll(async()=>{
  const {createApp}=await import('../src/app.factory');
  app=await createApp();await app.init();
  admin=request.agent(app.getHttpServer());manager=request.agent(app.getHttpServer());cashier=request.agent(app.getHttpServer());
  const {firmId}=await member(admin,'admin-dege@test.ks');
  root='/businesses/'+(await admin.post('/businesses').send({firmId,name:'Dyqanet',categoryKey:'retail',vatRegistered:true}).expect(201)).body.id;
  person=(await member(manager,'menaxher-dege@test.ks')).userId;
  const seller=(await member(cashier,'arka-dege@test.ks')).userId;
  await admin.post(root+'/members').send({userId:person,roleKey:'branch_manager'}).expect(201);
  await admin.post(root+'/members').send({userId:seller,roleKey:'cashier'}).expect(201);
  accounts=Object.fromEntries((await admin.get(root+'/accounts')).body.map((a:{id:string;code:string})=>[a.code,a.id]));
  worker=(await admin.post(root+'/payroll/employees').send({firstName:'Ana',lastName:'Test',startDate:'2024-01-01',personalNo:'1234567890',grossSalary:800}).expect(201)).body.id;
  item=(await admin.post(root+'/inventory/items').send({name:'Miell',code:'M1',unit:'kg',salePrice:'2',vatRate:8}).expect(201)).body.id;
});
afterAll(async()=>{await app?.close()});

it('rezervon arkën dhe magazinën dhe nuk krijon kopje pas dështimit',async()=>{
  await post({action:'create',number:1,name:'Peja'}).expect(201);
  await post({action:'create',number:2,name:'Prishtina'}).expect(201);
  const data=(await read().expect(200)).body;
  [first,second]=data.branches;
  expect(first.warehouse).not.toBe(second.warehouse);
  expect(first.register).not.toBe(second.register);
  await post({action:'create',number:3,name:'Test',warehouse:first.warehouse}).expect(400);
  expect((await admin.get(root+'/cash/registers')).body).toHaveLength(2);
  expect(data.available.managers[0].id).toBe(person);
});

it('menaxheri sheh vetëm stafin e degës së vet pa pagat ose financat qendrore',async()=>{
  expect((await read(manager).expect(200)).body.branches).toEqual([]);
  await post({action:'manager',person,branch:first.id}).expect(201);
  await post({action:'employee',person:worker,branch:first.id}).expect(201);
  const data=(await read(manager).expect(200)).body;
  expect(data.branches).toHaveLength(1);
  expect(data.staff).toHaveLength(1);
  expect(data.staff[0]).not.toHaveProperty('grossSalary');
  expect(data.available).toBeNull();
  await read(manager,second.id).expect(403);
  await post({action:'price',item,price:'9',branch:second.id},manager).expect(403);
  await post({action:'manager',person,branch:second.id},manager).expect(403);
  await read(cashier).expect(403);
  await manager.get(root).expect(200);
  const mine=(await manager.get('/businesses').expect(200)).body.find((b:Branch)=>root.endsWith(b.id));
  expect(mine).not.toHaveProperty('nui');
  expect((await manager.get('/dashboard').expect(200)).body.businesses).toEqual([]);
  expect((await manager.get('/analytics').expect(200)).body.businesses).toEqual([]);
  for(const path of ['/finance?year=2026','/inventory/items','/payroll/employees','/fiscal/devices','/members'])
    await manager.get(root+path).expect(403);
  await manager.post(root+'/inventory/documents').send({}).expect(403);
});

it('transferon mallin dhe ruan ndarjen e pajisjeve',async()=>{
  const device={name:'Arka 1',branchId:1,posId:1,location:'Pejë',cashRegisterId:first.register,revenueAccountId:accounts['4100']};
  await admin.post(root+'/fiscal/devices').send({...device,cashRegisterId:second.register}).expect(400);
  deviceId=(await admin.post(root+'/fiscal/devices').send(device).expect(201)).body.id;
  await admin.post(root+'/inventory/tools/'+deviceId+'/warehouse').send({warehouse:second.warehouse}).expect(400);
  await admin.post(root+'/inventory/documents').send({kind:'receipt',date,description:'Furnizim',warehouseId:second.warehouse,
    counterpartAccountId:accounts['3100'],lines:[{itemId:item,quantity:10,unitCost:'1'}]}).expect(201);
  await admin.post(root+'/inventory/documents').send({kind:'transfer',date,description:'Për Pejë',warehouseId:second.warehouse,
    toWarehouseId:first.warehouse,lines:[{itemId:item,quantity:4}]}).expect(201);
  const data=(await read(manager)).body;
  expect(data.items[0].quantity).toBe('4.000');
  expect(data.transfers[0].outgoing).toBe(false);
  expect(data.devices[0].pos_id).toBe(1);
});

it('zbaton çmimin në server, prek vetëm stokun e degës dhe raporton anulimin',async()=>{
  await post({action:'price',item,price:'3.50',branch:first.id},manager).expect(201);
  const catalog=(await cashier.get(root+'/fiscal/items').expect(200)).body;
  expect(catalog[0].branchPrices['1']).toBe('3.5000');
  expect(Object.keys(catalog[0]).sort()).toEqual(['barcode','branchPrices','code','id','name','packs','salePrice','unit','vatRate']);
  const sell=(price:string)=>cashier.post(root+'/fiscal/coupons').send({deviceId,
    items:[{itemId:item,name:'Miell',unitPrice:price,quantity:1,tax:'8'}],payments:[{kind:'cash',amount:price}]});
  await sell('2').expect(403);
  const coupon=(await sell('3.50').expect(201)).body;
  const report=(await read(manager)).body;
  expect(report.items[0].quantity).toBe('3.000');
  expect(report.totals).toMatchObject({balance:'3.50',cost:'1.00',revenue:'3.24',margin:'2.24'});
  const other=(await read(admin,second.id)).body;
  expect(other.items[0]).toMatchObject({quantity:'6.000',price:null});
  expect(other.totals).toEqual(report.totals);
  await admin.post(root+'/fiscal/coupons/'+coupon.id+'/cancel').send({reason:'Gabim në shitje'}).expect(201);
  const after=(await read(manager)).body;
  expect(after.items[0].quantity).toBe('4.000');
  expect(Number(after.totals.margin)).toBe(0);
  await post({action:'price',item,price:null,branch:first.id}).expect(201);
  expect((await cashier.get(root+'/fiscal/items')).body[0]).not.toHaveProperty('branchPrices');
});

it('ndërrimi i rolit heq caktimin e vjetër',async()=>{
  await admin.put(root+'/users/'+person).send({roleKey:'cashier'}).expect(200);
  await read(manager).expect(403);
  await admin.put(root+'/users/'+person).send({roleKey:'branch_manager'}).expect(200);
  expect((await read(manager).expect(200)).body.branches).toEqual([]);
});
