import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll,beforeAll,describe,it,expect } from 'vitest';
import { kosovoDate } from '../src/fiscal/fiscal.service';

describe('Inventari i avancuar',()=>{
  let app:INestApplication,http:ReturnType<typeof request.agent>,base:string,root:string,other:string,main:string,shop:string,partnerId:string;
  let acc:Record<string,string>;
  const date=kosovoDate(new Date());
  const create=async(code:string)=>(await http.post(root+'/items').send({code,name:'Test '+code,salePrice:'11.80',vatRate:18}).expect(201)).body.id;
  const post=(body:object)=>http.post(root+'/documents').send({date,description:'Dokument prove',warehouseId:main,...body});
  const receipt=(itemId:string,quantity:number,unitCost:number,warehouseId=main)=>post({kind:'receipt',warehouseId,counterpartAccountId:acc['3100'],lines:[{itemId,quantity,unitCost}]});
  const damage=(itemId:string,quantity:number)=>post({kind:'issue',damage:true,counterpartAccountId:acc['5900'],lines:[{itemId,quantity}]});
  const item=async(id:string,wh=main)=>(await http.get(root+'/items?warehouseId='+wh).expect(200)).body.find((i:{id:string})=>i.id===id);
  const tools=async()=>(await http.get(root+'/tools').expect(200)).body;
  beforeAll(async()=>{
    const {createApp}=await import('../src/app.factory');
    app=await createApp();await app.init();
    http=request.agent(app.getHttpServer());
    const {firmId}=(await http.post('/auth/register').send({firmName:'Test Inventari',fullName:'Test Admin',email:'advanced-stock@test.ks',password:'fjalekalim-i-gjate'}).expect(201)).body;
    const biz=async(name:string)=>'/businesses/'+(await http.post('/businesses').send({firmId,name,categoryKey:'retail',vatRegistered:true}).expect(201)).body.id;
    base=await biz('Inventari Alfa');other=await biz('Inventari Beta');root=base+'/inventory';
    partnerId=(await http.post(base+'/partners').send({name:'Partner A',isSupplier:true,isCustomer:true}).expect(201)).body.id;
    acc=Object.fromEntries((await http.get(base+'/accounts')).body.map((a:{code:string;id:string})=>[a.code,a.id]));
    await create('BASE');
    main=(await http.get(root+'/warehouses')).body[0].id;
    shop=(await http.post(root+'/warehouses').send({name:'Dyqan'}).expect(201)).body.id;
  });
  afterAll(async()=>{await app?.close()});

  it('preserves opening value, consumes FIFO, restores cancelled allocations and records damage',async()=>{
    const id=await create('FIFO1');
    await receipt(id,3,2).expect(201);
    await http.post(root+'/tools/'+id+'/fifo').expect(201);
    await http.post(root+'/tools/'+id+'/fifo').expect(409);
    await receipt(id,4,5).expect(201);
    const sale=(await damage(id,4).expect(201)).body;
    expect((await item(id)).totalValue).toBe('15.00');
    expect((await tools()).damage[0].cost).toBe('11.00');
    await http.post(root+'/documents/'+sale.id+'/cancel').send({}).expect(201);
    expect((await item(id)).totalValue).toBe('26.00');
    await post({kind:'transfer',toWarehouseId:shop,lines:[{itemId:id,quantity:2}]}).expect(201);
    await damage(id,2).expect(201);
    expect((await item(id)).totalValue).toBe('22.00');
    expect((await tools()).costs).toHaveLength(2);
  });
  it('stores units, protects barcode ownership and limits serial quantities across locations',async()=>{
    const id=await create('U1'),path=root+'/tools/'+id;
    const unit={label:'Pako',factor:'12',barcode:'PK12'};
    await http.post(path+'/unit').send(unit).expect(201);
    await http.post(other+'/inventory/tools/'+id+'/unit').send(unit).expect(400);
    await http.post(path+'/unit').send({...unit,barcode:'U1'}).expect(400);
    expect((await item(id)).packs[0].factor).toBe('12.000');
    const data={code:'U2',model:'ABC',size:'XL',color:'Blu',lot:'L2',serial:'S1',expiry:'2020-01-01'};
    const v=(await http.post(path+'/variant').send(data).expect(201)).body.id;
    await http.post(path+'/variant').send({...data,code:'U3'}).expect(409);
    await receipt(v,1,4).expect(201);
    await receipt(v,1,4,shop).expect(400);
    const draft=await http.post(base+'/invoices').send({partnerId,kind:'sales',issueDate:date,lines:[{itemId:v,accountId:acc['4100'],description:'Artikull',unitPrice:'10',quantity:'1',vatRate:18}]}).expect(201);
    await http.post(base+'/invoices/'+draft.body.id+'/issue').expect(400);
    expect((await item(v)).quantity).toBe('1.000');
    await damage(v,1).expect(201);
  });
  it('allocates freight in cents and reconciles valuation with the ledger',async()=>{
    const a=await create('A1'),b=await create('B1');
    const accountId=(await item(a)).stockAccountId;
    const line={description:'Mall',quantity:'1',vatRate:'0',accountId};
    const draft=await http.post(base+'/invoices').send({kind:'purchase',partnerId,number:'F88',issueDate:date,lines:[
      {...line,itemId:a,unitPrice:'10'},{...line,itemId:b,unitPrice:'30'},{...line,description:'Transport',unitPrice:'4.01',landed:true}
    ]}).expect(201);
    await http.post(base+'/invoices/'+draft.body.id+'/issue').expect(200);
    expect((await item(a)).totalValue).toBe('11.00');expect((await item(b)).totalValue).toBe('33.01');
    expect((await http.get(root+'/valuation?date='+date)).body.ledgerCheck.ok).toBe(true);
  });
  it('rejects a stale count when another movement changes the balance',async()=>{
    const id=await create('SCAN');
    await receipt(id,10,2).expect(201);
    const count=(expected:string)=>post({kind:'count',lines:[{itemId:id,counted:'7',expected}]});
    await count('9').expect(400);
    expect((await item(id)).quantity).toBe('10.000');
    await count('10').expect(201);
    expect((await item(id)).quantity).toBe('7.000');
  });
  it('uses POS warehouse and reverses into original location',async()=>{
    const id=await create('POS1');
    await receipt(id,5,2,shop).expect(201);
    const reg=(await http.post(base+'/cash/registers').send({name:'Arka'})).body.id;
    const dev=(await http.post(base+'/fiscal/devices').send({name:'POS',branchId:1,posId:1,location:'Pejë',cashRegisterId:reg,revenueAccountId:acc['4100']}).expect(201)).body.id;
    const route=root+'/tools/'+dev+'/warehouse';
    await http.post(route).send({warehouse:shop}).expect(201);
    const coupon=await http.post(base+'/fiscal/coupons').send({deviceId:dev,items:[{itemId:id,name:'Test POS1',quantity:2,unitPrice:'11.80',tax:'18'}],payments:[{kind:'cash',amount:'23.60'}]}).expect(201);
    expect((await item(id,shop)).quantity).toBe('3.000');
    await http.post(route).send({warehouse:null}).expect(201);
    await http.post(base+'/fiscal/coupons/'+coupon.body.id+'/cancel').send({reason:'Gabim në shitje'}).expect(201);
    expect((await item(id,shop)).quantity).toBe('5.000');
  });
});
