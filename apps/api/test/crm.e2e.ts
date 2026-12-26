import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll,beforeAll,describe,it,expect } from 'vitest';
import { kosovoDate } from '../src/fiscal/fiscal.service';

describe('CRM',()=>{
  let app:INestApplication,admin:ReturnType<typeof request.agent>,agent:typeof admin,base:string,root:string,other:string,agentId:string;
  const date=kosovoDate(new Date());
  const post=(data:object,status=201)=>admin.post(root).send(data).expect(status);
  const read=async()=>(await admin.get(root).expect(200)).body;
  beforeAll(async()=>{
    const {createApp}=await import('../src/app.factory');
    app=await createApp();await app.init();
    admin=request.agent(app.getHttpServer());
    agent=request.agent(app.getHttpServer());
    const register=async(client:typeof admin,email:string)=>(await client.post('/auth/register').send({firmName:'Zyra Alfa',fullName:'Test User',email,password:'fjalekalim-i-gjate'}).expect(201)).body;
    const {firmId}=await register(admin,'crm@test.ks');
    agentId=(await register(agent,'agent@test.ks')).userId;
    const biz=async(name:string)=>'/businesses/'+(await admin.post('/businesses').send({firmId,name,categoryKey:'retail',vatRegistered:true}).expect(201)).body.id;
    base=await biz('Alfa');other=await biz('Beta');root=base+'/crm';
    await admin.post(base+'/members').send({userId:agentId,roleKey:'sales_agent'}).expect(201);
  });
  afterAll(async()=>{await app.close()});

  it('Kufizon agjentin te puna e vet dhe ruan historikun pas konvertimit',async()=>{
    const {profile}=(await post({action:'lead',name:'Lea'})).body;
    await post({action:'edit',profile,name:'Lea B',phone:'123',stage:'qualified'});
    await post({action:'classify',profile,segment:'VIP'});
    const activity={action:'activity',profile,kind:'meeting',subject:'Takimi',scheduled:'2025-01-01T11:00',done:false};
    const own=(await post({...activity,agent:agentId})).body.record;
    const hidden=(await post(activity)).body.record;
    expect((await agent.get(root).expect(200)).body).toEqual({manage:false,activities:[expect.objectContaining({id:own,customer:'Lea B',overdue:true})]});
    await agent.get(base+'/partners').expect(403);
    await agent.post(root).send(activity).expect(403);
    const finish={action:'finish',result:'U takuam',id:own};
    await agent.post(root).send({...finish,id:hidden}).expect(400);
    await agent.post(root).send(finish).expect(201);
    await agent.post(root).send(finish).expect(400);
    await admin.post(other+'/crm').send(activity).expect(400);
    expect((await admin.get(other+'/crm')).body.profiles).toEqual([]);
    const partner=(await post({action:'convert',profile})).body.record;
    await post({action:'link',partner},400);
    const data=await read();
    expect(data.profiles).toContainEqual(expect.objectContaining({partner,segment:'VIP',stage:'customer'}));
    expect(data.activities).toContainEqual(expect.objectContaining({profile,result:finish.result}));
    expect(data.agents).toContainEqual(expect.objectContaining({id:agentId}));
  });

  it('Ndjek kontratën, ofertën dhe pikët nga arkëtimi pa shpenzim të dyfishtë',async()=>{
    const partnerId=(await admin.post(base+'/partners').send({name:'Klient Beta',isCustomer:true}).expect(201)).body.id;
    const {profile}=(await post({action:'link',partner:partnerId})).body;
    const contract={action:'contract',profile,reference:'K1',title:'Shërbime',starts:date,ends:date,reminder:10};
    const id=(await post(contract)).body.record;
    expect((await read()).contracts[0].alert).toBe(true);
    await post({action:'close',profile,id});
    expect((await read()).contracts[0].alert).toBe(false);
    await post({action:'card',profile,card:'abc',discount:'5'});
    expect(Number((await admin.get(base+'/commercial/terms/'+partnerId)).body.personalDiscount)).toBe(5);
    const accountId=(await admin.get(base+'/accounts')).body.find((a:{code:string})=>a.code==='4100').id;
    const payload={kind:'sales',partnerId,issueDate:date,lines:[{accountId,description:'Shërbim',quantity:'2',unitPrice:'10',vatRate:18}]};
    await admin.post(base+'/commercial').send({kind:'quote',payload}).expect(201);
    await post({action:'quote',profile,id:(await read()).quotes[0].id,stage:'sent',follow:date});
    expect((await read()).quotes[0].follow).toBe(date);
    const invoiceId=(await admin.post(base+'/invoices').send(payload).expect(201)).body.id;
    await admin.post(base+'/invoices/'+invoiceId+'/issue').expect(200);
    const redeem={action:'redeem',profile,points:15,reference:'R1'};
    await post(redeem,400);
    const cashRegisterId=(await admin.post(base+'/cash/registers').send({name:'Arka'}).expect(201)).body.id;
    await admin.post(base+'/cash/documents').send({cashRegisterId,kind:'receipt',date,description:'Pagesa',allocations:[{invoiceId,amount:'23.60'}]}).expect(201);
    const results=await Promise.all(['R1','R2'].map(reference=>admin.post(root).send({...redeem,reference})));
    expect(results.map(r=>r.status).sort()).toEqual([201,400]);
    expect((await read()).profiles.find((p:{id:string})=>p.id===profile).points).toBe('8');
  });
});
