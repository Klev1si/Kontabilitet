const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    const business={id:'b',name:'Market',categoryKey:'retail',access:{role:'firm_owner',permissions:['branches.manage','members.manage']}};
    const totals={balance:'3.50',cost:'1',revenue:'3.24',margin:'2.24'};
    const branches=['Peja','Prishtina'].map((name,i)=>({...totals,id:'b'+i,number:i+1,name,address:'Qendër',warehouse:'w'+i,warehouse_name:'Magazina '+name,register_name:'Arka '+name,count:1}));
    const item={id:'i',name:'Miell',code:'M1',base:'2',price:'3.50',kind:'stock',unit:'kg',quantity:'4'};
    const data={central:true,selected:'b0',branches,totals,available:{registers:[],warehouses:[],managers:[]},staff:[],items:[item],transfers:[],devices:[]};
    const devices=branches.map(b=>({id:b.id,name:b.name,branchId:b.number,environment:'simulation',active:true,location:b.name}));
    let posted;
    await page.route('**/api/**',r=>{
      const req=r.request(),path=new URL(req.url()).pathname.split('/').pop();
      if(req.method()==='POST')posted=req.postDataJSON();
      const json=path==='branches'?data:path==='settings'?{environment:'simulation'}:path==='devices'?devices:
        path==='items'?[{...item,salePrice:'2',branchPrices:{1:'3.50'},vatRate:8}]:business;
      return r.fulfill({json});
    });
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const input=name=>page.locator('[name='+name+']');
    const submit=name=>Promise.all([page.waitForResponse(r=>r.url().includes('/branches?')),click(name)]);
    await page.goto(process.env.SEF_URL+'/b/b/branches');
    for(const name of ['Raporti','Stafi','Arka dhe POS','Cilësimet','Stoku dhe çmimet','Transferimet']){
      await click(name);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name);
    }
    await input('destination').selectOption('w1');
    await input('item').selectOption('i');
    await input('quantity').fill('2.5');
    await submit('Transfero mallin');
    assert.equal(posted.warehouseId,'w0');
    assert.equal(posted.toWarehouseId,'w1');
    assert.equal(posted.lines[0].quantity,'2.5');
    data.central=false;
    data.available=null;
    data.branches=branches.slice(0,1);
    business.access={role:'branch_manager',permissions:['branches.local']};
    await page.goto(process.env.SEF_URL+'/b/b');
    await page.getByRole('heading',{name:'Dega ime'}).waitFor();
    await click('Stoku dhe çmimet');
    assert.equal(await page.locator('main').getByText('Cilësimet').count(),0);
    await input('price').fill('4.25');
    await submit('Ruaj');
    assert.deepEqual(posted,{item:'i',price:'4.25',branch:'b0',action:'price'});
    business.access={role:'cashier',permissions:['fiscal.issue','business.read']};
    await page.goto(process.env.SEF_URL+'/b/b/fiscal');
    const scan=page.locator('[list=pos-items]');
    await scan.fill('M1');
    await scan.press('Enter');
    await page.locator('tbody').getByText(/3[,.]5000/).first().waitFor();
    await page.locator('#pos-device').selectOption('b1');
    assert.equal(await page.locator('tbody').getByText(/3[,.]5000/).count(),0);
    await scan.fill('M1');
    await scan.press('Enter');
    await page.locator('tbody').getByText(/2[,.]0000/).first().waitFor();
    assert.deepEqual(errors,[]);
    console.log('Branch administration, manager and POS mobile checks passed');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
