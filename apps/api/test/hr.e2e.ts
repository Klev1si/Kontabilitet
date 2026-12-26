import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll,beforeAll,expect,it } from 'vitest';

let app:INestApplication,admin:ReturnType<typeof request.agent>,self:typeof admin;
let base:string,employee:string,other:string,user:string;
const month='2026-01';
const post=(a:object,agent=admin)=>agent.post(base+'/hr').send({month,employee,...a});
const read=async(agent=admin)=>(await agent.get(base+'/hr?month='+month+'&employee='+employee).expect(200)).body;
beforeAll(async()=>{
  delete process.env.SMTP_URL;
  delete process.env.BREVO_INVITE_API_KEY;
  const {createApp}=await import('../src/app.factory');
  app=await createApp(); await app.init();
  admin=request.agent(app.getHttpServer()); self=request.agent(app.getHttpServer());
  const password='fjalekalim-i-gjate';
  const {firmId}=(await admin.post('/auth/register').send({firmName:'HR test',fullName:'Admin Test',email:'test-hr@test.ks',password}).expect(201)).body;
  base='/businesses/'+(await admin.post('/businesses').send({firmId,name:'Personel Test',categoryKey:'retail',vatRegistered:true}).expect(201)).body.id;
  const create=async(personalNo:string)=>(await admin.post(base+'/payroll/employees').send({personalNo,firstName:'Arta',lastName:'Test',grossSalary:1000,startDate:'2020-01-01',iban:'XK051212012345678906'}).expect(201)).body.id;
  employee=await create('1234567890'); other=await create('1234567891');
  const {link}=(await admin.post(base+'/invitations').send({roleKey:'employee',email:'hr-self@test.ks'}).expect(201)).body;
  user=(await self.post('/invitations/'+link.split('/invite/')[1]+'/register').send({fullName:'Arta Test',password}).expect(201)).body.userId;
});
afterAll(async()=>{await app?.close()});
it('kufizon portalin sipas anëtarit',async()=>{
  await self.get(base+'/hr?month='+month+'&employee='+employee).expect(403);
  await post({action:'link',user}).expect(201);
  expect((await read(self)).people).toHaveLength(1);
  await self.get(base+'/payroll/employees').expect(403);
  await post({action:'in',employee:other},self).expect(403);
  await post({action:'settings',days:5,employeeExtra:2,employerExtra:1},self).expect(403);
  await post({action:'settings',days:1,employeeExtra:2,employerExtra:1}).expect(201);
  await post({action:'settings',days:1,employeeExtra:11,employerExtra:1}).expect(400);
});
it('kontrata, turni natën, pauza dhe hyrja unike',async()=>{
  await post({action:'contract',reference:'A1',kind:'Afat',starts:'2025-01-01',ends:'2025-12-31'}).expect(201);
  const t={action:'time',kind:'shift',starts:'2026-01-02T22:00',ends:'2026-01-03T06:00',pause:30};
  await post(t).expect(201); await post(t).expect(400);
  await post({...t,kind:'work'}).expect(201);
  await post({action:'in'},self).expect(201);
  await post({action:'in'},self).expect(400);
  await post({action:'out'},self).expect(201);
  const r=await read(self);
  expect(r.contracts[0].reference).toBe('A1');
  expect(r.times.find((x:{kind:string})=>x.kind==='shift').minutes).toBe(450);
});
it('kontrollon mbivendosjen dhe ditët në miratim',async()=>{
  for(const day of ['05','06']){
    await post({action:'leave',kind:'annual',days:['2026-01-'+day]},self).expect(201);
    const id=(await read()).leaves[0].id;
    await post({action:'decision',status:'approved',id}).expect(day==='05'?201:400);
  }
  await post({action:'leave',kind:'medical',days:['2026-01-05']},self).expect(400);
  await post({action:'leave',kind:'medical',days:['2026-01-07']},self).expect(201);
  await post({action:'decision',status:'approved',id:(await read()).leaves[0].id}).expect(201);
  expect((await read(self)).balance.used).toBe(1);
});
it('poston, ruan transferin dhe anulon',async()=>{
  const data={year:2026,month:1,lines:[{employeeId:employee,gross:1000}]};
  const preview=async()=>(await admin.post(base+'/payroll/preview').send(data).expect(200)).body;
  const old=await preview();
  await post({action:'overtime',label:'Natën',hours:2,rate:10}).expect(201);
  for(const kind of ['bonus','advance','deduction']) await post({action:'adjust',kind,label:kind,amount:80}).expect(201);
  await admin.post(base+'/payroll/runs').send({...data,review:old.review}).expect(400);
  const p=await preview();
  expect(p.totals).toMatchObject({gross:'1100.00',pensionEmployee:'77.00',pensionEmployer:'66.00'});
  expect(Number(p.payable.net)).toBeCloseTo(Number(p.totals.net)-160);
  const run=(await admin.post(base+'/payroll/runs').send({...data,review:p.review}).expect(201)).body;
  expect((await read(self)).slip.transfer).toBe(p.payable.net);
  await post({action:'adjust',kind:'bonus',label:'A',amount:5}).expect(400);
  const url=base+'/hr/bank/'+run.id;
  await admin.patch(base+'/payroll/employees/'+employee).send({iban:'XK721212012345678906'}).expect(200);
  await self.get(url).expect(403);
  expect((await admin.get(url).expect(200)).text).toContain('XK051212012345678906,'+p.payable.net);
  await admin.post(base+'/payroll/runs/'+run.id+'/cancel').send({}).expect(201);
  await admin.get(url).expect(400);
  expect((await read(self)).slip).toBeUndefined();
  const current=await preview();
  const second=(await admin.post(base+'/payroll/runs').send({...data,review:current.review}).expect(201)).body;
  await admin.get(base+'/hr/bank/'+second.id).expect(400);
});
it('heq lidhjen e portalit kur ndryshon roli',async()=>{
  await admin.put(base+'/users/'+user).send({roleKey:'cashier'}).expect(200);
  await self.get(base+'/hr?month='+month).expect(403);
  await admin.put(base+'/users/'+user).send({roleKey:'employee'}).expect(200);
  expect((await self.get(base+'/hr?month='+month).expect(200)).body.people).toEqual([]);
});
