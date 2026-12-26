const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const business={id:'b1',name:'Market',categoryKey:'retail',access:{role:'firm_owner',permissions:['reports.read','journal.post']}};
    const summary={revenue:'100.00',expense:'60.00',result:'40.00',point:{fixed:'10',variable:'50',rate:'50',target:'20',safety:'80'}};
    const line={id:'a',code:'4100',name:'Shitje',type:'revenue',annual:'1200.00',plan:Array(12).fill('100.00'),version:0,expected:'100',actual:'100',variance:'0'};
    const data={from:'2026-01-01',edit:true,budget:{planned:summary,real:summary,rows:[line]},
      email:'test@example.test',smtp:true,subscriptions:[],customers:[],products:[],branches:[],
      forecast:{start:'100',today:'2026-01-01',doubtful:'0',horizons:[{days:30,end:'2026-01-30',inflow:'20',outflow:'0',balance:'120'}]}};
    const total={...summary,cash:'100.00',receivables:'50.00',payables:'20.00'};
    const group={rows:[{...total,id:'1',name:'Biznesi A'},{...total,id:'2',name:'Biznesi B'}],totals:total};
    let posted;
    await page.route('**/api/**',r=>{
      const req=r.request(),path=new URL(req.url()).pathname.split('/').pop();
      if(req.method()==='POST')posted=req.postDataJSON();
      return r.fulfill({json:path==='finance'?data:path==='group'?group:business});
    });
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const submit=name=>Promise.all([page.waitForResponse(r=>r.url().includes('/finance?')),click(name)]);
    await page.goto(process.env.SEF_URL+'/b/b1/finance');
    await page.getByLabel(/Planifiko për gjithë/).selectOption('a');
    await page.locator('[name=annual]').fill('1200.01');
    await submit('Ruaj buxhetin');
    assert.equal(posted.amounts,'1200.01');
    for(const name of ['Buxheti','Paraja','Produktet','Klientët','Degët','Rentabiliteti','Konsolidimi','Email']){
      await click(name);
      if(name==='Konsolidimi'){
        await page.getByLabel('Biznesi B').uncheck();
        await page.getByText('Konsolidimi · 1 nga 2 biznese').waitFor();
        assert.equal(await page.locator('tbody tr').count(),2);
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name);
    }
    await submit('Aktivizo · Mujor');
    assert.deepEqual(posted,{frequency:'monthly',active:true});
    assert.deepEqual(errors,[]);
    console.log('Finance mobile checks passed');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
