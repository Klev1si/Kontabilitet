const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(10000);
    const docs=[],errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    const customer={id:'p1',name:'Klienti Alfa',isCustomer:true};
    const business={id:'b1',name:'Biznesi',vatRegistered:true,categoryKey:'retail',access:{role:'firm_owner',permissions:['invoices.read','invoices.create','invoices.issue','accounts.read','inventory.read','partners.manage']}};
    await page.route('**/api/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.split('/').pop();
      let json=business;
      if(path==='accounts')json=[{id:'a',name:'Shitje',code:'4100',type:'revenue',isPostable:true,isActive:true}];
      if(path==='partners')json=[customer,{...customer,id:'p2',name:'Klienti Beta'}];
      if(path==='p1'||path==='p2')json={prices:path==='p1'?{i:'8.50'}:{},limit:'5',debt:'0'};
      if(path==='items')json=[{id:'i',name:'Kafe',code:'K1',active:true,revenueAccountId:'a',unit:'copë',salePrice:'11.8',vatRate:18}];
      if(['warehouses','projects'].includes(path))json=[];
      if(path==='commercial'){
        if(req.method()==='POST'){
          docs.push({...req.postDataJSON(),customer,id:'q',serial:1,total:'10.03'});
          json={id:'q'};
        }else json={today:'2026-12-26',documents:docs,runs:[]};
      }
      if(path==='change'){
        docs[0].invoice_id='f1';json={invoice:'f1'};
      }
      return route.fulfill({json});
    });
    await page.goto((process.env.SEF_URL||'http://127.0.0.1:3000')+'/b/b1/commercial');
    await page.getByRole('button',{name:'+ Ofertë'}).click();
    await page.locator('#partner').selectOption('p1');
    await page.getByLabel('Artikulli i rreshtit 1').selectOption('i');
    await page.getByText(/do ta tejkalonte/).waitFor();
    const price=page.getByLabel('Çmimi i rreshtit 1');
    assert.equal(await price.inputValue(),'8.50');
    await page.locator('#partner').selectOption('p2');
    await page.waitForFunction(()=>document.querySelector('[aria-label="Çmimi i rreshtit 1"]').value==='10');
    await page.locator('#partner').selectOption('p1');
    await page.waitForFunction(()=>document.querySelector('[aria-label="Çmimi i rreshtit 1"]').value==='8.50');
    await page.getByText('Ruaj dokumentin',{exact:true}).click();
    await page.getByText('Krijo draft fature',{exact:true}).click();
    await page.getByText('Hap draftin e faturës',{exact:true}).waitFor();
    assert.equal(docs[0].payload.lines[0].unitPrice,'8.50');
    assert.equal(docs[0].kind,'quote');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(errors,[]);
    console.log('Commercial mobile flow passed');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
