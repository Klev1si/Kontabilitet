const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

async function run() {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(18000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const business={id:'b1',name:'Kafe',categoryKey:'hospitality',access:{role:'dining_terminal',permissions:['business.read','dining.terminal']}};
    const shift={id:'shift',name:'Ana',environment:'simulation',opened:new Date().toISOString(),cash:'0',card:'0',receipts:0};
    const states={tables:8,menu:[{id:'i1',code:'E1',name:'Espresso',price:'1.5000'}],devices:[{id:'d1',name:'POS 1'}],
      paid:[],environment:'simulation',shift:null,orders:[{table:2,guests:2,name:'Beni',opened:shift.opened,mine:null}]};
    let saved,locked=false,floorReads=0;
    await page.route('**/api/**',route=>{
      const req=route.request(), path=new URL(req.url()).pathname.split('/').pop();
      let json=business;
      if(path==='dining') json={terminal:true,staff:[{id:'a',name:'Ana',enabled:true}],tables:8};
      if(path==='login') json={token:'demo'};
      if(path==='floor') { floorReads++; json={...states,operator:'Ana'}; }
      if(path==='settings') json={environment:'simulation'};
      if(path==='devices') json=[{id:'d1',name:'POS 1',active:true,environment:'simulation'}];
      if(path==='items') json=[{id:'i1',name:'Espresso',code:'E1',salePrice:'1.50',vatRate:'18',unit:'copë'}];
      if(path==='lock') locked=true;
      if(path==='order'){
        const body=req.postDataJSON();
        if(body.action==='start') states.shift=shift;
        if(body.action==='save'){
          saved=body;
          states.orders.push({table:body.table,name:'Ana',guests:body.guests,opened:shift.opened,
            mine:{id:'one',revision:1,total:'3.00',note:body.note,lines:[{itemId:'i1',quantity:'2'}]}});
        }
        json={ok:true};
      }
      return route.fulfill({json});
    });
    const btn=name=>page.getByRole('button',{name});
    const url=(process.env.SEF_URL||'http://127.0.0.1:3000')+'/b/b1/fiscal';
    await page.goto(url);
    await btn('Ana').click();
    await page.getByLabel(/PIN me/).fill('135790');
    await btn('Hyr në shërbim').click();
    await btn('Hap turnin tim').click();
    await btn(/01 E lirë/).waitFor();
    assert.ok(await btn(/02 E zënë/).isDisabled());
    await btn(/01 E lirë/).click();
    await btn(/Espresso/).click();
    await btn(/Espresso/).click();
    await page.getByLabel('Shënim për porosinë').fill('pa sheqer');
    await btn('Ruaj porosinë').click();
    await btn(/01 E imja/).waitFor();
    assert.deepEqual(saved.lines,[{id:'i1',qty:2}]);
    assert.equal(saved.note,'pa sheqer');
    for (const width of [390,1280]) {
      await page.setViewportSize({width,height:844});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'floor overflow at '+width);
    }
    await btn(/01 E imja/).click();
    assert.equal(await page.getByLabel('Shënim për porosinë').inputValue(),'pa sheqer');
    await btn('Ndërro kamarierin').click();
    await btn('Ana').waitFor();
    await page.waitForLoadState('networkidle');
    assert.ok(locked);
    business.access={role:'cashier',permissions:['business.read','fiscal.issue','cash.shift']};
    await page.goto(url+'?tab=pos');
    await btn(/01 E imja/).waitFor();
    assert.equal(await page.getByLabel('Kërko artikull').count(),0);
    assert.equal(await btn('Ndërro kamarierin').count(),0);
    assert.equal(await page.locator('a[href$="/dining"]').count(),0);
    const before=floorReads;
    business.categoryKey='retail';
    await page.reload();
    await page.getByLabel('Kërko artikull').waitFor();
    assert.equal(await btn(/01 E imja/).count(),0);
    assert.equal(await page.locator('a[href$="/dining"]').count(),0);
    assert.equal(floorReads,before);
    assert.deepEqual(errors,[]);
    console.log('Dining PIN, table ownership, menu, saved order, responsive layout and lock passed');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
