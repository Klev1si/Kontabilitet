const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const business={id:'b1',name:'Market',categoryKey:'retail',access:{role:'firm_owner',permissions:['payroll.read','payroll.manage','hr.self']}};
    const data={people:[{id:'e',name:'Arta Test',pending:0}],manage:true,id:'e',users:[],times:[],contracts:[],balance:{used:0,quota:20},leaves:[],changes:[]};
    let posted;
    await page.route('**/api/**',r=>{
      const req=r.request();
      if(req.method()==='POST')posted=req.postDataJSON();
      return r.fulfill({json:new URL(req.url()).pathname.endsWith('/hr')?data:business});
    });
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.goto(process.env.SEF_URL+'/b/b1/hr');
    await page.locator('[name=pause]').waitFor();
    await fits();
    await click('Cilësimet');
    await fits();
    await click('Paga');
    await page.locator('[name=kind]').selectOption('overtime');
    await page.locator('[name=hours]').fill('2');
    await page.locator('[name=rate]').fill('12.50');
    await page.locator('[name=label]').fill('Natën');
    await Promise.all([page.waitForResponse(r=>r.url().includes('/hr?')),click('Shto në pagë')]);
    assert.equal(posted.action,'overtime');
    assert.equal(posted.employee,'e');
    data.manage=false;
    business.access={role:'employee',permissions:['hr.self','business.read']};
    await page.goto(process.env.SEF_URL+'/b/b1');
    await page.getByRole('heading',{name:'Portali im'}).waitFor();
    await click('Pushimet');
    await page.locator('input[type=date]').fill(posted.month+'-05');
    await fits();
    await Promise.all([page.waitForResponse(r=>r.url().includes('/hr?')),click('Kërko pushim')]);
    assert.deepEqual(posted.days,[posted.month+'-05']);
    assert.equal(await page.locator('main').getByText('Cilësimet',{exact:true}).count(),0);
    assert.deepEqual(errors,[]);
    console.log('HR mobile manager and employee checks passed');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
