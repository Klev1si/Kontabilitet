const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const business={id:'b',name:'Market',categoryKey:'retail',access:{role:'firm_owner',permissions:['partners.manage','members.manage']}};
    const data={manage:true,stamp:'2026-12-20T10:30',customers:[],agents:[],activities:[],profiles:[],quotes:[],contracts:[],rewards:[]};
    const agent={manage:false,activities:[{id:'a',profile:'p',kind:'call',subject:'Kontakto klientin',customer:'Lea',scheduled:'2026-12-20 10:30'}]};
    let posted;
    await page.route('**/api/**',r=>{
      const req=r.request(),path=new URL(req.url()).pathname.split('/').pop();
      if(path!=='crm')return r.fulfill({json:business});
      if(req.method()==='POST'){
        posted=req.postDataJSON();
        if(posted.action==='lead')data.profiles.push({id:'p',name:posted.name,stage:'new',segment:''});
        if(posted.action==='convert')Object.assign(data.profiles[0],{partner:'k',stage:'customer',discount:'0',points:'0'});
        return r.fulfill({json:{profile:'p'}});
      }
      return r.fulfill({json:business.access.role==='sales_agent'?agent:data});
    });
    const checkWidth=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await page.goto(process.env.SEF_URL+'/b/b/crm');
    await page.locator('summary').filter({hasText:'Shto kontakt'}).click();
    await page.locator('[name=name]').fill('Lea');
    await click('Shto klient potencial');
    await page.getByText('Komunikimi dhe detyrat').waitFor();
    assert.equal(posted.name,'Lea');
    await click('Kthe në klient');
    await page.getByText('Ruaj kartelën').waitFor();
    await checkWidth();
    business.access={role:'sales_agent',permissions:['crm.agent']};
    await page.goto(process.env.SEF_URL+'/b/b');
    await page.getByText('Kontakto klientin').waitFor();
    assert.equal(await page.getByText('Ruaj kartelën').count(),0);
    await checkWidth();
    await page.locator('[name=result]').fill('U kontaktua');
    await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'),click('Përfundo')]);
    assert.equal(posted.action,'finish');
    assert.equal(posted.id,'a');
    assert.deepEqual(errors,[]);
    console.log('CRM mobile OK');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
