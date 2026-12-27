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
    const posted=[];
    let lost=true,unreachable=false;
    await ctx.route(path,async route=>{
      const req=route.request();
      if(unreachable)return route.abort('failed');
      if(req.method()==='GET')return route.fulfill({json:session});
      const data=req.postDataJSON();
      posted.push(data);
      const prior=session.history.find(h=>h.clientId===data.clientId);
      if(prior)return route.fulfill({json:prior});
      const ack={...data,synced:new Date().toISOString(),...(data.target==='test'?{transaction:'18446744073709551615',coupon:'100'}:{})};
      session.history.unshift(ack);
      if(lost){lost=false;return route.abort('failed')}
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
    assert.equal(await page.locator('option').count(),1);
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
    await page.locator('select').selectOption('test');
    await ctx.setOffline(true);
    page.once('dialog',d=>d.dismiss());
    await click('Ruaj pa internet · 1,90 €');
    assert.equal(await pending().count(),0);
    page.once('dialog',d=>d.accept());
    await click('Ruaj pa internet · 1,90 €');
    await pending().waitFor();
    const second=await ctx.newPage();
    await second.goto(url);
    await second.getByText(/Ruajtur në pajisje/).waitFor();
    await ctx.setOffline(false);
    await Promise.all([page,second].map(p=>p.getByText(/0 në pritje/).waitFor()));
    assert.equal(posted.length,3);
    assert.equal(posted[2].target,'test');
    assert.equal(posted[2].confirmTest,true);
    await page.reload();
    await page.getByText(/Transaksioni 18446744073709551615/).waitFor();
    assert.equal(posted.length,3);
    await prepare();
    unreachable=true;
    await click('Kontrollo lidhjen me Klemora');
    await page.getByText(/Klemora nuk arrihet/).waitFor();
    assert.ok(await page.getByRole('button',{name:/Ruaj pa internet/}).isEnabled());
    console.log('SEF offline OK: disconnected storage, cold offline tab, replay, two tabs, consent and history');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
