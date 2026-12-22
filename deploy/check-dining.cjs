const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

async function run() {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
    page.setDefaultTimeout(18000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',msg=>{if(msg.text().includes('two children with the same key')) errors.push(msg.text());});
    const business={id:'b1',name:'Kafe',categoryKey:'hospitality',access:{role:'dining_terminal',permissions:['business.read','dining.terminal']}};
    const shift={id:'shift',name:'Ana',environment:'simulation',opened:new Date().toISOString(),cash:'0',card:'0',receipts:0};
    const states={tables:8,menu:[{id:'i1',code:'E1',name:'Espresso',price:'1.5000'},
      {id:'i2',code:'U1',name:'Ujë mineral',price:'1.0000'},
      {id:'i3',code:'S1',name:'Sanduiç me djathë dhe domate',price:'3.5000'}],devices:[{id:'d1',name:'POS 1'}],
      paid:[],environment:'simulation',shift:null,orders:[{table:2,guests:2,name:'Beni',opened:shift.opened,mine:null}]};
    const ticket={id:'t1',table:3,station:'bar',qty:2,name:'Espresso',note:'Pa sheqer',waiter:'Ana',
      created:new Date().toISOString(),status:'new',version:1};
    let saved,locked=false,floorReads=0,orderRequests=0;
    await page.route('**/api/**',route=>{
      const req=route.request(), path=new URL(req.url()).pathname.split('/').pop();
      let json=business;
      if(path==='prep'){
        if(req.method()==='POST'){
          assert.deepEqual(req.postDataJSON(),{id:ticket.id,revision:ticket.version});
          ticket.status=['working','ready','served'][ticket.version++ - 1];
          json={ok:true};
        } else json=ticket.status==='served'?[]:[ticket];
      }
      if(path==='dining') json={terminal:true,staff:[{id:'a',name:'Ana',enabled:true}],tables:8};
      if(path==='login') json={token:'demo'};
      if(path==='floor') { floorReads++; json={...states,operator:'Ana'}; }
      if(path==='settings') json={environment:'simulation'};
      if(path==='devices') json=[{id:'d1',name:'POS 1',active:true,environment:'simulation'}];
      if(path==='items') json=[{id:'i1',name:'Espresso',code:'E1',salePrice:'1.50',vatRate:'18',unit:'copë'}];
      if(path==='lock') locked=true;
      if(path==='order'){
        orderRequests++;
        const body=req.postDataJSON();
        if(body.action==='start') states.shift=shift;
        if(body.action==='save'){
          saved=body;
          states.orders=states.orders.filter(o=>o.table!==body.table);
          states.orders.push({table:body.table,name:'Ana',guests:body.guests,opened:shift.opened,
            mine:{id:'one',revision:(body.current?.revision??0)+1,total:body.current?'4.00':'3.00',note:body.note,
              lines:body.lines.map(l=>({itemId:l.id,quantity:String(l.qty)}))}});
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
    await btn('Provo me 24 produkte').click();
    const products = page.getByRole('group',{name:'Produktet'}).getByRole('button');
    assert.equal(await products.count(),24);
    await btn('Të preferuara').click();
    assert.equal(await products.count(),4);
    await btn('Më të shiturat').click();
    assert.equal(await products.count(),6);
    await btn(/^Kafe$/).click();
    assert.equal(await products.count(),8);
    await btn(/Espresso/).click();
    await page.getByLabel('Shënim për Espresso').fill('Pa sheqer');
    await btn('Ruaj porosinë').click();
    await btn(/01 E imja/).click();
    assert.equal(await page.getByLabel('Shënim për Espresso').inputValue(),'Pa sheqer');
    await btn(/Tiramisu/).click();
    await btn('Ruaj porosinë').click();
    await btn(/01 E imja/).click();
    await btn(/Mbyll tavolinën.*3[.,]50/).click();
    await btn(/01 E lirë/).waitFor();
    await btn('Dil nga prova').click();
    assert.equal(orderRequests,0);
    await btn('Hap turnin tim').click();
    await btn(/01 E lirë/).waitFor();
    assert.ok(await btn(/02 E zënë/).isDisabled());
    await btn(/01 E lirë/).click();
    for (const width of [390,820,1280]) {
      await page.setViewportSize({width,height:844});
      const sizes=await products.evaluateAll(nodes=>nodes.map(el=>{
        const {width,height,top}=el.getBoundingClientRect();
        return {width,height,top};
      }));
      assert.equal(sizes.length,3);
      assert.ok(sizes.every(s=>s.width>=100 && Math.abs(s.width-s.height)<1 && s.top===sizes[0].top),JSON.stringify(sizes));
    }
    await btn(/Espresso/).tap();
    await btn(/Espresso/).tap();
    assert.match(await btn(/Espresso/).innerText(),/×2/);
    await page.getByLabel('Shënim për porosinë').fill('pa sheqer');
    await btn('Ruaj porosinë').click();
    await btn(/01 E imja/).waitFor();
    assert.deepEqual(saved.lines,[{id:'i1',qty:2}]);
    assert.equal(saved.note,'pa sheqer');
    for(const theme of ['dark','light']){
      await page.evaluate(mode=>{document.documentElement.dataset.theme=mode;},theme);
      await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{}))));
      for(const label of [/01 E imja/,/02 E zënë/,/03 E lirë/]){
        const contrast=await btn(label).evaluate(el=>{
          const ctx=document.createElement('canvas').getContext('2d');
          const luminance=color=>{
            ctx.fillStyle=color;
            ctx.fillRect(0,0,1,1);
            const [r,g,b]=Array.from(ctx.getImageData(0,0,1,1).data,v=>v/255)
              .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
            return 0.2126*r+0.7152*g+0.0722*b;
          };
          const bg=luminance(getComputedStyle(el).backgroundColor);
          const fg=luminance(getComputedStyle(el.querySelector('span span')).color);
          return (Math.max(bg,fg)+0.05)/(Math.min(bg,fg)+0.05);
        });
        assert.ok(contrast>=4.5,theme+' '+label+' '+contrast);
      }
    }
    for (const width of [390,1280]) {
      await page.setViewportSize({width,height:844});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'floor overflow at '+width);
    }
    await btn(/01 E imja/).click();
    assert.equal(await page.getByLabel('Shënim për porosinë').inputValue(),'pa sheqer');
    await btn(/Ujë mineral/).tap();
    await btn('Ruaj porosinë').tap();
    await btn(/01 E imja/).waitFor();
    assert.deepEqual(saved.current,{id:'one',revision:1});
    assert.deepEqual(saved.lines,[{id:'i1',qty:2},{id:'i2',qty:1}]);
    await btn(/01 E imja/).tap();
    await btn('Para në dorë').waitFor();
    assert.match(await btn(/Espresso/).innerText(),/×2/);
    assert.match(await btn(/Ujë mineral/).innerText(),/×1/);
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
    business.categoryKey='hospitality';
    business.access={role:'dining_prep',permissions:['business.read','dining.prepare']};
    await page.reload();
    await btn(/Kuzhina · 0/).click();
    await page.getByText('Nuk ka porosi në pritje.').waitFor();
    await btn(/Banaku · 1/).click();
    await page.getByText('Pa sheqer').waitFor();
    await btn('Fillo përgatitjen').click();
    await btn('Gati').click();
    await btn('Shërbyer').click();
    await page.getByText('Nuk ka porosi në pritje.').waitFor();
    assert.equal(ticket.status,'served');
    assert.equal(floorReads,before);
    assert.deepEqual(errors,[]);
    console.log('Dining PIN, table ownership, menu, saved order, responsive layout, lock and prep board passed');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
