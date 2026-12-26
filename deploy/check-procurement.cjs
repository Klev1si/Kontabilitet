const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    const business={id:'b1',name:'Market',categoryKey:'retail',access:{role:'firm_owner',permissions:['invoices.read','invoices.create','inventory.read','inventory.manage','supply.request']}};
    const item={id:'i',name:'Miell',code:'M1',unit:'kg',vat:'8'};
    const data={manager:true,admin:true,today:'2026-12-26',requests:[],quotes:[],received:[],mismatch:{},items:[item],
      suppliers:[{id:'s',name:'Furnitori Alfa'}],warehouses:[{id:'w',name:'Depo'}],suggestions:[{id:'i',stock:'3',minimum:'10',qty:'7',pending:'0'}]};
    let draft;
    await page.route('**/api/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.split('/').pop();
      let json=business;
      if(req.method()==='POST'){
        const b=req.postDataJSON();
        json={ok:true};
        if(path==='procurement'){
          json={...b,id:'r',serial:1,created:data.today,author:'Arta',lines:[{...item,...b.lines[0]}]};
          data.requests.push(json);
        }
        if(path==='offers')data.quotes.push({...b,id:'q',request_id:'r',supplier_name:'Furnitori Alfa',total:'15.12'});
        if(path==='decision')Object.assign(data.requests[0],{chosen:b.offer,decision:'approved'});
        if(path==='receive')data.received.push({...b,id:'g',request_id:'r',location:'Depo'});
        if(path==='bill'){
          draft=b;Object.assign(data.received[0],{invoice_id:'f',number:b.number,status:'draft'});
        }
      }else if(path==='procurement')json=data;
      return route.fulfill({json});
    });
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await page.goto((process.env.SEF_URL||'http://127.0.0.1:3000')+'/b/b1/procurement');
    await click('Sugjerime (1)');await click('Kërko 7 kg');await click('Dërgo kërkesën');
    await page.locator('[name=supplier]').selectOption('s');
    await page.locator('[name=i]').fill('2');await click('Ruaj ofertën');
    await click('Mirato porosinë');
    await page.getByText('Hap porosinë PDF').waitFor();
    await page.locator('[name=ref]').fill('R1');
    await page.locator('[name=i]').fill('4');await click('Ruaj pranimin');
    await page.getByText(/Mbeten 3/).waitFor();
    await page.locator('[name=number]').fill('FB-01');await click('Krijo draft fature');
    await page.getByText(/Drafti përputhet/).waitFor();
    assert.equal(data.requests[0].lines[0].qty,'7');
    assert.equal(data.quotes[0].prices.i.vat,'8');
    assert.equal(data.received[0].quantities.i,'4');
    assert.deepEqual(draft.receipts,['g']);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    data.admin=false;data.manager=false;business.access={role:'supply_requester',permissions:['business.read','supply.request']};
    await page.reload();await page.getByText(/Porosi nr. 1/).first().click();
    assert.equal(await page.getByText('Hap porosinë PDF').count(),0);
    assert.equal(await page.getByText('Historiku i blerjeve').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Procurement mobile and employee checks passed');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
