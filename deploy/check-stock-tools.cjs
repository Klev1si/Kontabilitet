const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    const business={id:'b1',name:'Market',categoryKey:'retail',access:{role:'firm_owner',permissions:['accounts.read','inventory.read','inventory.manage','fiscal.manage']}};
    const item={id:'i',name:'Miell',code:'M1',unit:'kg',barcode:'100',kind:'stock',salePrice:'2',active:true,quantity:'10',totalQuantity:'10',totalValue:'15',packs:[]};
    const tools={today:'2026-12-26',tracked:[{id:'i',expiry:'2027-01-01',days:6,lot:'A1'}],costs:[],devices:[{id:'d',name:'Arka',pos:1,branch:1,environment:'simulation'}],damage:[]};
    let count,route;
    await page.route('**/api/**',r=>{
      const req=r.request(),path=new URL(req.url()).pathname.split('/').pop();
      let json=business;
      if(path==='items')json=[item];
      if(path==='accounts')json=[{id:'a',code:'5900',name:'Humbje',type:'expense',isActive:true,isPostable:true}];
      if(path==='warehouses')json=[{id:'w',name:'Dyqani',active:true}];
      if(path==='tools')json=tools;
      if(path==='unit')item.packs.push({...req.postDataJSON(),id:'p'});
      if(path==='documents')count=req.postDataJSON();
      if(path==='warehouse')route=req.postDataJSON();
      return r.fulfill({json});
    });
    page.on('pageerror',e=>console.error(e.message));
    await page.goto((process.env.SEF_URL||'http://127.0.0.1:3000')+'/b/b1/inventory/tools');
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await page.getByRole('combobox',{name:/Artikulli/}).first().selectOption('i');
    await page.locator('[name=label]').fill('Thes');
    await page.locator('[name=factor]').fill('6');
    await page.locator('form').first().locator('[name=barcode]').fill('999');
    await click('Shto njësinë');
    await page.getByText(/1 Thes = 6/).waitFor();
    await click('Skadencat (1)');
    await page.getByText(/6 ditë/).waitFor();
    await click('Numërimi me kamerë');
    await page.getByText('Skano me kamerë',{exact:true}).waitFor();
    for(const code of ['999','100']){
      await page.getByLabel('Barkodi ose kodi').fill(code);await click('Shto');
    }
    assert.equal(await page.getByLabel('Numëruar',{exact:true}).inputValue(),'7');
    await click('Posto diferencat');
    await page.getByText('Inventarizimi u postua.').waitFor();
    assert.deepEqual(count.lines,[{itemId:'i',counted:'7',expected:'10'}]);
    await click('Magazinat e POS-it');
    await page.locator('[name=wh]').selectOption('w');
    await click('Ruaj');
    await page.getByText('Magazina e POS-it u ruajt.').waitFor();
    assert.equal(route.warehouse,'w');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(errors,[]);
    console.log('Inventory tools mobile checks passed');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
