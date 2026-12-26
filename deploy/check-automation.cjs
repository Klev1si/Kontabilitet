const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const permissions=['journal.read','journal.create','journal.post','period.close','bank.manage','projects.manage'];
    const business={id:'b1',name:'Market',categoryKey:'retail',access:{role:'firm_owner',permissions}};
    const accounts=[{id:'a',code:'1500',name:'Parapagime',type:'asset'},{id:'e',code:'5900',name:'Shpenzime',type:'expense'}];
    const data={permissions,accounts,plans:[],dues:[],centres:[],fx:[],documents:[],suggestions:[],checks:{pending:1,drafts:0}};
    let posted;
    await page.route('**/api/**',r=>{
      const req=r.request();
      if(req.method()==='POST')posted=req.postDataJSON();
      return r.fulfill({json:new URL(req.url()).pathname.endsWith('/automation')?data:business});
    });
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const submit=name=>Promise.all([page.waitForResponse(r=>r.url().includes('/automation?')),click(name)]);
    await page.goto(process.env.SEF_URL+'/b/b1/automation');
    const input=name=>page.locator('[name='+name+']');
    await input('name').fill('Sigurim');
    await input('amount').fill('1200');
    await input('debit').selectOption('e');
    await input('credit').selectOption('a');
    await submit('Krijo plan');
    assert.equal(posted.months,'12');
    assert.equal(posted.action,'expense');
    for(const name of ['Planet','Banka','Valutat','Miratimi','Kontrolli mujor','Qendrat e kostos','Shabllonet']){
      await click(name);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name);
    }
    await input('name').fill('Shabllon');
    await input('a0').selectOption('e');
    await input('a1').selectOption('a');
    await input('v0').fill('10');
    await input('v1').fill('10');
    await submit('Ruaj shabllonin');
    assert.deepEqual(posted.lines,[{accountId:'e',debit:'10',projectId:null},{accountId:'a',credit:'10',projectId:null}]);
    assert.deepEqual(errors,[]);
    console.log('Automation mobile checks passed');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
