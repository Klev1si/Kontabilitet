const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');

async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const ctx=await browser.newContext({viewport:{width:390,height:844}});
    ctx.setDefaultTimeout(12000);
    const url=process.env.SEF_URL+'/sef/offline';
    const path='**/api/sef/developer/offline';
    const session={env:'test',revision:'v1',pos:5,branch:1,closed:true,canSend:false,history:[]};
    const posted=[],times=[];
    let lost=true,unreachable=false;
    await ctx.route(path,async route=>{
      const req=route.request();
      if(unreachable)return route.abort('failed');
      if(req.method()==='GET')return route.fulfill({json:session});
      const data=req.postDataJSON();
      posted.push(data);times.push(Date.now());
      const prior=session.history.find(h=>h.clientId===data.clientId);
      if(prior)return route.fulfill({json:{...prior,replayed:true}});
      const ack={...data,synced:new Date().toISOString(),...(data.target==='test'?{transaction:'18446744073709551615',coupon:String(100+session.history.length)}:{})};
      session.history.unshift(ack);
      if(lost||data.batch?.position===3){lost=false;return route.abort('failed')}
      return route.fulfill({json:ack});
    });
    let page=await ctx.newPage();
    const open=async()=>{
      await page.goto(url);
      await page.locator('#sef-offline-lab').waitFor();
    };
    const click=text=>page.getByRole('button',{name:text,exact:true}).click();
    const prepare=async()=>{
      await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
      await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
      await click('Përgatit provën');
      try{await page.getByText('Faqja është gati për punë pa internet').waitFor()}
      catch(e){console.error(await page.locator('main').innerText());throw e}
    };
    await open();
    await prepare();
    assert.equal(await page.locator('select').first().locator('option').count(),1);
    assert.equal(await page.getByRole('button',{name:/Ruaj pa internet/}).isDisabled(),true);
    await ctx.setOffline(true);
    await click('Ruaj pa internet · 1,90 €');
    const pending=()=>page.getByText(/Ruajtur në pajisje/);
    await pending().waitFor();
    const id=(await page.locator('main').innerText()).match(/ID ([a-f0-9-]{36})/)[1];
    await page.close();
    page=await ctx.newPage();
    await open();
    await pending().waitFor();
    assert.ok((await page.locator('main').innerText()).includes(id));
    assert.equal(posted.length,0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await ctx.setOffline(false);
    await page.locator('[role=alert]').waitFor();
    await pending().waitFor();
    await page.reload();
    await page.getByText(/Sinkronizuar · Vetëm Klemora/).waitFor();
    assert.equal(posted.length,2);
    assert.equal(posted[1].clientId,id);
    assert.equal(session.history.length,1);
    assert.equal(posted[0].clientId,id);
    assert.equal(posted[0].target,'practice');
    assert.equal(posted[0].confirmTest,undefined);
    session.closed=false;
    session.canSend=true;
    await page.reload();
    await prepare();
    await page.locator('select').first().selectOption('test');
    await ctx.setOffline(true);
    page.once('dialog',d=>d.dismiss());
    await click('Ruaj pa internet · 1,90 €');
    assert.equal(await pending().count(),0);
    page.once('dialog',d=>d.accept());
    await click('Ruaj pa internet · 1,90 €');
    await pending().waitFor();
    for(let n=2;n<=10;n++){
      page.once('dialog',d=>d.accept());
      await click('Shto shitjen '+n+' nga 10 · 1,90 €');
      await page.getByText(n+' në pritje',{exact:false}).waitFor();
    }
    const ids=await page.locator('ol li').evaluateAll(items=>items.map(i=>i.textContent.split('ID ')[1]));
    assert.equal(new Set(ids).size,10);
    assert.equal(await page.getByRole('button',{name:/Shto shitjen/}).count(),0);
    await page.close();
    page=await ctx.newPage();
    await open();
    await page.getByText(/10 në pritje/).waitFor();
    await ctx.setOffline(false);
    await page.locator('[role=alert]').waitFor();
    await page.getByText(/8 në pritje/).waitFor();
    await ctx.setOffline(true);
    await page.close();
    page=await ctx.newPage();
    await open();
    await page.getByText(/8 në pritje/).waitFor();
    const second=await ctx.newPage();
    await second.goto(url);
    await second.getByText(/Ruajtur në pajisje/).waitFor();
    await ctx.setOffline(false);
    await Promise.all([page,second].map(p=>p.getByText(/0 në pritje/).waitFor()));
    assert.equal(posted.length,13);
    assert.equal(posted[2].target,'test');
    assert.equal(posted[2].confirmTest,true);
    await page.reload();
    await page.getByText(/10 shitje të konfirmuara · 19,00 € · 10 ID unike/).waitFor();
    assert.equal(session.history.length,11);
    assert.deepEqual(session.history.slice(0,10).reverse().map(h=>h.clientId),ids);
    assert.equal(posted[4].clientId,posted[5].clientId);
    assert.equal(await page.getByText(/Transaksioni 18446744073709551615/).count(),10);
    assert.equal(posted.length,13);
    await second.close();
    await prepare();
    await page.locator('select').first().selectOption('test');
    const delay=page.getByLabel('Vonesa ndërmjet shitjeve');
    assert.deepEqual(await delay.locator('option').evaluateAll(items=>items.map(i=>i.value)),['0','10','20','30']);
    await delay.selectOption('10');
    await page.getByRole('checkbox').check();
    await ctx.setOffline(true);
    for(const label of ['Ruaj pa internet · 1,90 €','Shto shitjen 2 nga 10 · 1,90 €']){
      page.once('dialog',d=>d.accept());
      await click(label);
    }
    await page.getByText(/2 në pritje/).waitFor();
    const peer=await ctx.newPage();
    await peer.goto(url);
    await peer.getByText(/2 në pritje/).waitFor();
    await ctx.setOffline(false);
    for(const tab of [page,peer])await tab.getByText(/Humbja e përgjigjes u simulua/).waitFor();
    await page.reload();
    await page.getByText(/Humbja e përgjigjes u simulua/).waitFor();
    assert.equal(posted.length,14);
    await click('Vazhdo sinkronizimin');
    await peer.getByText(/Shitja tjetër pas/).waitFor();
    assert.equal(posted[13].clientId,posted[14].clientId);
    await peer.getByRole('button',{name:'Pauzo sinkronizimin'}).click();
    await page.getByText(/Sinkronizimi është në pauzë/).waitFor();
    await ctx.setOffline(true);
    await page.reload();
    await page.getByText(/Sinkronizimi është në pauzë/).waitFor();
    await ctx.setOffline(false);
    await page.waitForTimeout(10500);
    assert.equal(posted.length,15);
    await click('Vazhdo sinkronizimin');
    for(const tab of [page,peer]){
      await tab.getByText(/2 shitje të konfirmuara · 3,80 € · 2 ID unike/).waitFor();
      await tab.getByText(/Tentativa drejt Klemorës 3 · Dublikime të parandaluara 1/).waitFor();
    }
    assert.equal(posted.length,16);
    assert.equal(session.history.length,13);
    assert.notEqual(posted[15].clientId,posted[14].clientId);
    await peer.close();
    await page.reload();
    await page.getByText(/Dublikime të parandaluara 1/).waitFor();
    await prepare();
    await page.getByLabel('Vonesa ndërmjet shitjeve').selectOption('10');
    await ctx.setOffline(true);
    await click('Ruaj pa internet · 1,90 €');
    await click('Shto shitjen 2 nga 10 · 1,90 €');
    await page.getByText(/2 në pritje/).waitFor();
    await ctx.setOffline(false);
    await page.getByText(/Shitja tjetër pas/).waitFor();
    await page.reload();
    await page.getByText(/0 në pritje/).waitFor({timeout:20000});
    await page.getByText(/Tentativa drejt Klemorës 2 · Dublikime të parandaluara 0/).waitFor({timeout:20000});
    assert.equal(posted.length,18);
    assert.ok(times[17]-times[16]>=10000);
    await prepare();
    unreachable=true;
    await click('Kontrollo lidhjen me Klemora');
    await page.getByText(/Klemora nuk arrihet/).waitFor();
    assert.ok(await page.getByRole('button',{name:/Ruaj pa internet/}).isEnabled());
    unreachable=false;
    await page.reload();
    await prepare();
    await page.locator('select').first().selectOption('test');
    await page.getByLabel('Vonesa ndërmjet shitjeve').selectOption('30');
    await ctx.setOffline(true);
    for(let i=1;i<=10;i++){
      page.once('dialog',d=>d.accept());
      await click(i===1?'Ruaj pa internet · 1,90 €':'Shto shitjen '+i+' nga 10 · 1,90 €');
      await page.getByText(i+' në pritje').waitFor();
    }
    await ctx.setOffline(false);
    await page.getByText(/Shitja tjetër pas/).waitFor();
    await click('Pauzo sinkronizimin');
    await page.getByText(/Sinkronizimi është në pauzë/).waitFor();
    const count=posted.length;
    const tomorrow=new Date(Date.now()+38*3600000);
    await page.clock.setFixedTime(tomorrow);
    await page.reload();
    await page.getByText(/Afati i provës ka kaluar/).waitFor();
    const ack=session.history[0];
    await ctx.route(path+'/recovery',async route=>{
      const {confirmArchive,...data}=route.request().postDataJSON();
      assert.equal(data.id,ack.clientId);
      assert.equal(data.rows.length,9);
      const report={...data,branch:1,pos:5,checkedAt:tomorrow.toISOString(),confirmed:[ack]};
      if(confirmArchive&&!session.archives){
        session.archives=[{...report,archivedAt:report.checkedAt}];
        return route.abort('failed');
      }
      return route.fulfill({json:session.archives?.[0]??report});
    });
    await click('Kontrollo ID-të me Klemora');
    await page.getByText(/Pa konfirmim në Klemora · 9 · 17,10/).waitFor();
    assert.ok(await page.getByText('Arkivo grupin pa ridërgim').isDisabled());
    await page.getByRole('checkbox').check();
    page.once('dialog',d=>d.accept());
    await click('Arkivo grupin pa ridërgim');
    await page.getByText(/Kontrollo sërish para/).waitFor();
    assert.equal(await page.locator('ol li').count(),9);
    await page.reload();
    await click('Kontrollo ID-të me Klemora');
    await page.getByRole('checkbox').check();
    page.once('dialog',d=>d.accept());
    await click('Përfundo arkivimin');
    await page.getByText(/0 në pritje/).waitFor();
    await page.getByText('Arkivi i provave të skaduara').waitFor();
    assert.equal(posted.length,count);
    assert.equal(session.archives.length,1);
    console.log('Expired 1+9 batch, consent, lost archive response and retry passed');
    console.log('SEF offline OK: disconnected storage, cold offline tab, replay, two tabs, consent and history');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
