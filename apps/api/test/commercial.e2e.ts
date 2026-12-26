import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll,beforeAll,describe,it,expect,vi } from 'vitest';
import { SalesScheduler,nextPeriod } from '../src/invoices/commercial.controller';
import { Mailer } from '../src/reminders/mailer';
import { kosovoDate } from '../src/fiscal/fiscal.service';

describe('Dokumentet komerciale',()=>{
  let app:INestApplication,http:ReturnType<typeof request.agent>,base:string,root:string,partnerId:string,item:string,other:string;
  const date=kosovoDate(new Date());
  let payload:Record<string,unknown>;
  beforeAll(async()=>{
    const {createApp}=await import('../src/app.factory');
    app=await createApp();await app.init();
    http=request.agent(app.getHttpServer());
    const {firmId}=(await http.post('/auth/register').send({firmName:'Zyra Alfa',fullName:'Test User',email:'sales@test.ks',password:'fjalekalim-i-gjate'}).expect(201)).body;
    const biz=async(name:string)=>'/businesses/'+(await http.post('/businesses').send({firmId,name,categoryKey:'retail',vatRegistered:true}).expect(201)).body.id;
    base=await biz('Alfa');other=await biz('Beta');root=base+'/commercial';
    partnerId=(await http.post(base+'/partners').send({name:'Klienti A'}).expect(201)).body.id;
    const accountId=(await http.get(base+'/accounts')).body.find((a:{code:string})=>a.code==='4100').id;
    item=(await http.post(base+'/inventory/items').send({code:'A1',name:'Test',unit:'copë',vatRate:18,salePrice:'11.80'}).expect(201)).body.id;
    payload={kind:'sales',partnerId,issueDate:date,lines:[{accountId,description:'Shërbim',quantity:'2',unitPrice:'10',vatRate:18}]};
  });
  afterAll(async()=>{await app?.close()});
  const add=async(kind:string)=>(await http.post(root).send({kind,payload}).expect(201)).body.id;
  it('converts only once, keeps the draft separate and verifies credit before posting',async()=>{
    let id=await add('quote');
    await http.get(other+'/commercial/'+id+'/pdf').expect(404);
    await http.get(root+'/'+id+'/pdf').expect('Content-Type',/pdf/).expect(200);
    const stub=vi.spyOn(Mailer.prototype,'send').mockResolvedValueOnce({status:'logged'});
    await http.post(root+'/'+id+'/email').send({to:'demo@example.com'}).expect(201);
    expect(stub.mock.calls[0][0].attachments?.[0].filename).toContain('quote');stub.mockRestore();
    for(const target of ['proforma','order','delivery']){
      id=(await http.post(root+'/'+id+'/change').send({target}).expect(201)).body.id;
    }
    expect((await http.get(base+'/invoices')).body).toHaveLength(0);
    const results=await Promise.all([1,2].map(()=>http.post(root+'/'+id+'/change').send({target:'invoice'})));
    expect(results.map(r=>r.status).sort()).toEqual([201,409]);
    const inv=base+'/invoices/'+results.find(r=>r.status===201)!.body.invoice;
    expect((await http.get(inv)).body).toMatchObject({status:'draft',total:'23.60'});
    await http.post(root+'/terms/'+partnerId).send({limit:'20'}).expect(201);
    const warning=await http.post(inv+'/issue').send({}).expect(409);
    expect(warning.body.creditConfirmation).toBeTruthy();
    await http.post(inv+'/issue').send({creditConfirmation:warning.body.creditConfirmation}).expect(200);
    expect((await http.get(root+'/terms/'+partnerId)).body.debt).toBe('23.60');
  });
  it('keeps customer pricing scoped and lists actual sales only',async()=>{
    const path=root+'/terms/'+partnerId;
    await http.post(path).send({item,price:'8.50'}).expect(201);
    expect((await http.get(path)).body.prices[item]).toBe('8.50');
    await http.get(other+'/commercial/terms/'+partnerId).expect(404);
    await http.post(path).send({item,price:null}).expect(201);
    expect((await http.get(path)).body.prices).toEqual({});
    expect((await http.get(root+'/history/'+item)).body).toEqual([]);
    await http.post(path).send({limit:null}).expect(201);
    const lines=payload.lines as Record<string,unknown>[];
    const draft=(await http.post(base+'/invoices').send({...payload,lines:[{...lines[0],itemId:item,unitPrice:'8.50'}]}).expect(201)).body;
    const issue=base+'/invoices/'+draft.id+'/issue';
    const warning=await http.post(issue).send({}).expect(400);
    await http.post(issue).send({stockConfirmation:warning.body.stockConfirmation}).expect(200);
    expect((await http.get(root+'/history/'+item)).body).toMatchObject([{id:draft.id,unit_price:'8.5000'}]);
    expect((await http.get(other+'/commercial/history/'+item)).body).toEqual([]);
  });
  it('generates one draft per period and supports stopping schedules',async()=>{
    const id=await add('monthly'),year=await add('yearly');
    await http.post(root+'/'+year+'/change').send({target:'cancel'}).expect(201);
    const scheduler=app.get(SalesScheduler);
    await scheduler.tick();await scheduler.tick();
    const data=(await http.get(root).expect(200)).body;
    expect(data.runs).toMatchObject([{schedule:id,status:'draft',period:date}]);
    expect(nextPeriod('2028-01-31','2028-02-29',false)).toBe('2028-03-31');
    expect(nextPeriod('2028-02-29','2028-02-29',true)).toBe('2029-02-28');
  });
});
