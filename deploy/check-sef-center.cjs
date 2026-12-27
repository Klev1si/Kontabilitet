const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');

async function run(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    const at='2026-12-20T10:30:00.000Z';
    const run={software:'Klemora',version:'1.0',started:at,evidence:[],receipts:['cash','return','card','cancel'].map((step,i)=>({
      step,coupon:String(i+1),reference:i%2?String(i):'0',transaction:'1000000000000000000'+i,at}))};
    run.receipts[0].prices=[{name:'Provë A',price4:'5000',quantity:'2',totalCents:'90'},
      {name:'Provë B',price4:'10000',quantity:'1',totalCents:'100'}];
    const profile={...run,revision:'1',branchId:1,posId:5,fullName:'Test',email:'test@example.com',location:'Test',
      retest:{mode:'mock',registered:at,next:'cash',runs:[run]}};
    const total={count:4,sales:210,returns:190,cancellations:20,net:0,vat:0,discount:0};
    const summary={total,matched:1,differences:0,priceIssues:1,pricesChecked:1,
      payments:{cash:{...total,count:2,sales:190,cancellations:0},card:{...total,count:2,sales:20,returns:0}},
      tax:[{rate:18,base:0,vat:0,gross:0}],
      rows:run.receipts.map((r,i)=>({...r,started:at,software:'Klemora',version:'1.0',
        payment:i<2?'cash':'card',kind:['sale','return','sale','cancel'][i],gross:i<2?190:20,vat:i<2?22:3,
        discount:i<2?10:0,matched:i===0?true:null,prices:i===0?false:null}))};
    const day=at.slice(0,10);
    profile.retest.xz={today:day,days:[{...summary,day}],series:[{...summary,started:at}],history:[{...summary,day:'2026-12-19',number:1,closed:'2026-12-19T23:00:00.000Z'}]};
    await page.route('**/api/**',r=>{
      const req=r.request();
      if(req.method()==='POST'){
        const data=req.postDataJSON();
        requests.push(data);
        if(data.closeDay)profile.retest.xz.history.push({...summary,day,number:2,closed:at});
        if(data.input?.kind==='prices')run.evidence.push({...data.input,at,ok:false,details:'Dallime në çmimi ×100'});
        else if(data.input)run.evidence.push({...data.input,at,ok:true,details:'Përputhet'});
        if(data.step){
          run.receipts.push({step:data.step,coupon:'5',transaction:'12345',reference:'0',at});
          profile.retest.next='partial';
        }
        profile.revision+='1';
        return r.fulfill({json:profile});
      }
      return r.fulfill({json:req.url().includes('/sef/developer')?{profile}:{id:'test',fullName:'Test',email:'test@example.com'}});
    });
    await page.goto(process.env.SEF_URL+'/sef');
    const center=page.locator('#qendra');
    const click=name=>center.getByRole('button',{name,exact:true}).click();
    await click('Simulo ndërprerjen');
    await center.getByText(/1 prova të ruajtura/).waitFor();
    await click('Krahaso me ATK');
    const details=center.locator('details').first();
    await details.locator('summary').click();
    for(const [name,value] of Object.entries({transaction:'10000000000000000000',total:'1,90',vat:'0.22',discount:'0,10'}))
      await details.locator('[name='+name+']').fill(value);
    await details.locator('select').selectOption('sale');
    await details.locator('button').click();
    await center.getByText(/1\/4 me totale dhe transaksione/).waitFor();
    assert.equal(requests[1].input.transaction,'10000000000000000000');
    assert.equal(requests[1].input.total,190);
    await click('Prova manuale');
    const form=center.locator('form').first();
    await form.locator('textarea').fill('QR u lexua');
    await form.locator('select').selectOption('yes');
    await form.locator('button').click();
    await center.getByText(/3 prova të ruajtura/).waitFor();
    await click('Çmimet');
    await center.locator('summary').first().click();
    await center.getByText(/Vlerat janë rindërtuar/).waitFor();
    const fields={price0:'50.0000',quantity0:'2',total0:'0,9000',price1:'100.0000',quantity1:'1.0000',total1:'1.0000'};
    for(const [name,value] of Object.entries(fields))await center.locator('[name='+name+']').fill(value);
    await click('Kontrollo çmimet dhe ruaj');
    await center.getByText(/çmimi ×100/).waitFor();
    assert.equal(requests[3].input.items[0].total,'0,9000');
    assert.equal(requests[3].input.items[1].price,'100.0000');
    await click('Raporti');
    const [file]=await Promise.all([page.waitForEvent('download'),click('Shkarko raportin (.txt)')]);
    const report=await fs.readFile(await file.path(),'utf8');
    assert.match(report,/çmimi ×100/);
    assert.match(report,/10000000000000000000/);
    assert.doesNotMatch(report,/test@example/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await click('Skenarët');
    page.once('dialog',d=>d.dismiss());
    await center.getByText(/^Dërgo ·/).click();
    assert.equal(requests.length,4);
    page.once('dialog',d=>d.accept());
    await center.getByText(/^Dërgo ·/).click();
    await center.getByText(/^Dërgo · Kthim/).waitFor();
    assert.equal(requests[4].step,'mixed');
    assert.equal(requests[4].confirmTest,true);
    await click('Raportet X / Z');
    await center.getByText(/Raporti X · Seria/).waitFor();
    assert.equal(await center.getByText('Mbyll ditën me Z').count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const [x]=await Promise.all([page.waitForEvent('download'),click('Shkarko X (.txt)')]);
    const text=await fs.readFile(await x.path(),'utf8');
    assert.match(text,/10000000000000000003/);
    assert.match(text,/Raporti X/);
    assert.doesNotMatch(text,/test@example/);
    const [preview]=await Promise.all([page.waitForEvent('popup'),click('Printo / PDF')]);
    assert.match(await preview.locator('pre').textContent(),/Raporti X/);
    assert.doesNotMatch(await preview.locator('pre').textContent(),/test@example/);
    await preview.close();
    await click('X · Dita');
    page.once('dialog',d=>d.dismiss());
    await click('Mbyll ditën me Z');
    assert.equal(requests.length,5);
    page.once('dialog',d=>d.accept());
    await click('Mbyll ditën me Z');
    await click('Shiko raportin e ruajtur');
    await center.getByText('Raporti Z nr. 2 · '+day).waitFor();
    assert.equal(requests[5].confirmClose,true);
    assert.equal(requests[5].closeDay,day);
    const [z]=await Promise.all([page.waitForEvent('download'),click('Shkarko Z (.txt)')]);
    assert.match(await fs.readFile(await z.path(),'utf8'),/Mbyllur më/);
    await center.locator('select').last().selectOption('2026-12-19');
    await center.getByText('Raporti Z nr. 1 · 2026-12-19').waitFor();
    await click('Skenarët');
    await center.getByText('Dita e sotme është mbyllur me Z.').waitFor();
    assert.equal(await center.getByText(/^Dërgo ·/).count(),0);
    assert.deepEqual(errors,[]);
    console.log('SEF X/Z, mobile, prices, comparison, evidence, report, cancel and confirm OK');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
