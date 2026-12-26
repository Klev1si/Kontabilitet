import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll,beforeAll,expect,it } from 'vitest';

let app:INestApplication,admin:ReturnType<typeof request.agent>,reviewer:typeof admin;
let second:string,base:string,acc:Record<string,string>,template:string;
const date='2025-01-31';
const post=(a:object,agent=admin)=>agent.post(base+'/automation').send(a);
const read=async(month='2025-01')=>(await admin.get(base+'/automation?month='+month).expect(200)).body;
const journal=(id:string)=>base+'/journal/'+id;
beforeAll(async()=>{
  delete process.env.SMTP_URL;
  delete process.env.BREVO_INVITE_API_KEY;
  const {createApp}=await import('../src/app.factory');
  app=await createApp(); await app.init();
  admin=request.agent(app.getHttpServer()); reviewer=request.agent(app.getHttpServer());
  const password='fjalekalim-i-gjate';
  const {firmId}=(await admin.post('/auth/register').send({firmName:'Automation',fullName:'Admin Test',email:'auto-5@test.ks',password}).expect(201)).body;
  base='/businesses/'+(await admin.post('/businesses').send({firmId,name:'Auto Test',categoryKey:'retail',vatRegistered:true}).expect(201)).body.id;
  second='/businesses/'+(await admin.post('/businesses').send({firmId,name:'Other Test',categoryKey:'retail',vatRegistered:true}).expect(201)).body.id;
  acc=Object.fromEntries((await admin.get(base+'/accounts')).body.map((a:{code:string;id:string})=>[a.code,a.id]));
  const {link}=(await admin.post(base+'/invitations').send({roleKey:'accountant',email:'auto-verify@test.ks'}).expect(201)).body;
  await reviewer.post('/invitations/'+link.split('/invite/')[1]+'/register').send({fullName:'Verifier Test',password}).expect(201);
});
afterAll(async()=>{await app?.close()});
it('kontrollon balancën dhe krijon shabllonin',async()=>{
  const lines=[{accountId:acc['5900'],debit:10},{accountId:acc['1110'],credit:11}];
  await post({action:'template',name:'Qira',lines}).expect(400);
  lines[1].credit=10;
  template=(await post({action:'template',name:'Qira',lines}).expect(201)).body.id;
  await admin.post(second+'/automation').send({action:'apply',id:template,date}).expect(400);
  await post({action:'monthly',name:'Qira',id:template,date,months:3}).expect(201);
  const d=await read();
  expect(d.dues.map((x:{due:string})=>x.due)).toEqual([date,'2025-02-28','2025-03-31']);
  await admin.post(base+'/periods/2025/1/close').expect(400);
  expect((await admin.get(base+'/automation/check?month=2025-01').expect(200)).body.pending).toBe(1);
  const a={action:'generate',id:d.dues[0].id};
  const results=await Promise.all([post(a),post(a)]);
  expect(results.map(x=>x.status).sort()).toEqual([201,400]);
});
it('shpërndan centët, automatizon vetëm një herë dhe raporton qendrën',async()=>{
  const centre=(await post({action:'centre',code:'A1',department:'Shitje',name:'Dyqani'}).expect(201)).body.id;
  const config={name:'Sigurimi',amount:'100.00',months:3,date,centre};
  const plan=(await post({...config,action:'expense',debit:acc['5900'],credit:acc['1500']}).expect(201)).body.id;
  await post({...config,action:'income',debit:acc['2500'],credit:acc['4900']}).expect(201);
  const {LedgerScheduler}=await import('../src/ledger/automation.controller');
  await app.get(LedgerScheduler).tick();
  await app.get(LedgerScheduler).tick();
  const r=await read();
  const dues=r.dues.filter((x:{plan:string})=>x.plan===plan);
  expect(dues.map((x:{lines:{debit:string}[]})=>x.lines[0].debit)).toEqual(['33.34','33.33','33.33']);
  expect(r.checks.pending).toBe(0);
  expect(r.documents).toHaveLength(3);
  await admin.post(journal(dues[0].entry_id)+'/post').expect(200);
  expect((await read()).centres[0].expense).toBe('33.34');
});
it('llogarit fitimin e arkëtimit dhe humbjen e pagesës',async()=>{
  for(const side of ['asset','liability']){
    const id=(await post({action:'fx',side,name:'USD test',date,currency:'USD',rate:'0.90',amount:'100',
      account:acc[side==='asset'?'1200':'2100'],other:acc[side==='asset'?'4900':'5900']}).expect(201)).body.id;
    const pay={action:'settle',date,id,rate:'0.95',bank:acc['1110'],gain:acc['4900'],loss:acc['5900']};
    await post(pay).expect(400);
    await admin.post(journal(id)+'/post').expect(200);
    const closing=(await post(pay).expect(201)).body.id;
    await post(pay).expect(400);
    await admin.post(journal(closing)+'/post').expect(200);
    expect((await read()).fx.find((x:{entry_id:string})=>x.entry_id===id).difference).toBe(side==='asset'?'5.00':'-5.00');
    await admin.post(journal(id)+'/reverse').send({}).expect(400);
  }
});
it('sugjeron vetëm rregullin e drejtimit përkatës',async()=>{
  const bank=(await admin.post(base+'/bank/accounts').send({name:'Banka'}).expect(201)).body.id;
  await admin.post(base+'/bank/accounts/'+bank+'/import').send({format:'csv',fileName:'a.csv',
    content:'Data;Përshkrimi;Debi;Kredi\n10.01.2025;Tarifë mujore;2,50;',hasHeader:true,dateFormat:'DD.MM.YYYY',decimal:',',mapping:{date:0,description:[1],debit:2,credit:3}}).expect(201);
  for(const direction of ['in','out'])await post({action:'bank',name:'Tarifë',direction,account:acc['5900']}).expect(201);
  const {suggestions}=await read();
  expect(suggestions).toHaveLength(1);
  expect(suggestions[0].amount).toBe('-2.50');
});
it('kërkon miratim nga person tjetër për regjistrim dhe faturë, rishikon pas redaktimit',async()=>{
  await post({action:'policy',enabled:true},reviewer).expect(403);
  await post({action:'policy',enabled:true}).expect(201);
  await admin.post(base+'/journal').send({description:'Test',date,post:true,
    lines:[{accountId:acc['5900'],debit:10},{accountId:acc['1110'],credit:10}]}).expect(400);
  const id=(await post({action:'apply',id:template,date}).expect(201)).body.id;
  await admin.post(journal(id)+'/post').expect(400);
  const partnerId=(await admin.post(base+'/partners').send({name:'Partner test'}).expect(201)).body.id;
  const data={kind:'sales',partnerId,issueDate:date,lines:[{description:'Test',accountId:acc['4100'],quantity:1,unitPrice:5,vatRate:18}]};
  const path=base+'/invoices/'+(await admin.post(base+'/invoices').send(data).expect(201)).body.id;
  await admin.post(path+'/issue').expect(400);
  for(const d of (await read()).documents){
    const a={action:'review',id:d.id,kind:d.kind,version:d.version};
    await post(a).expect(400);
    await post(a,reviewer).expect(201);
  }
  await admin.post(journal(id)+'/post').expect(200);
  data.lines[0].unitPrice=10;
  await admin.put(path).send(data).expect(200);
  await admin.post(path+'/issue').expect(400);
  const invoice=(await read()).documents.find((d:{kind:string})=>d.kind==='invoice');
  await post({action:'review',...invoice},reviewer).expect(201);
  await admin.post(path+'/issue').expect(200);
});
