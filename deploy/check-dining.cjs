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
    const jobs=[];
    await page.routeWebSocket(/^wss?:\/\/localhost(?:\.qz\.io)?:/,socket=>socket.onMessage(message=>{
      if(message==='ping') return;
      const {uid,call,params}=JSON.parse(message);
      if(call==='print') jobs.push(params);
      const result=call==='getVersion'?'2.2.5':call==='printers.find'?['POS','HOT','COLD']:null;
      socket.send(JSON.stringify({uid,result}));
    }));
    const item = { name: 'Artikull i provës', unit: 'copë', unitPrice: '0.5000', quantity: '1.000',
      tax: '8', total: '0.50', discount: '0.00', discountPercent: '0.00' };
    const c = {
      id: 'c1', type: 'cancel', cancellationReason: 'Gabim në shitje', reference: { couponNo: 3, id: 'c0' },
      receiptHeader: { name: 'Biznesi historik', nui: '123456789', branchId: 1, posId: 3, location: 'Prizren' },
      operator: 'Operator Test', operatorCode: 'ABCD12345678', couponNo: 4, dailyNo: 2, environment: 'test',
      issuedOffline: true, status: 'sent', issuedAt: '2026-10-01T14:37:00Z', returns: [], verificationNo: '1000000000000000',
      qrCode: 'test'.repeat(48), payments: [{kind:'cash', amount:'1.00'}], total: '1.00', totalTax:'0.07', totalNoTax:'0.93',
      taxGroups: [{ tax: '8', letter: 'D', net:'0.93', vat:'0.07', gross:'1.00' }],
      items: [{ ...item, lineNo: 1 }, { ...item, lineNo: 2 }],
    };
    let originals=0;
    const business={id:'b1',name:'Kafe',categoryKey:'hospitality',access:{role:'dining_terminal',permissions:['business.read','dining.terminal']}};
    const shift={id:'shift',name:'Ana',environment:'simulation',opened:new Date().toISOString(),cash:'0',card:'0',receipts:0};
    const states={tables:8,menu:[{id:'i1',code:'E1',name:'Espresso',price:'1.5000'},
      {id:'i2',code:'U1',name:'Ujë mineral',price:'1.0000'},
      {id:'i3',code:'S1',name:'Sanduiç me djathë dhe domate',price:'3.5000'}],devices:[{id:'d1',name:'POS 1'}],
      paid:[],environment:'simulation',shift:null,orders:[{table:2,guests:2,name:'Beni',opened:shift.opened,mine:null}]};
    const ticket={environment:'simulation',orderRevision:1,printId:null,printSent:false,id:'t1',table:3,station:'bar',qty:2,name:'Espresso',note:'Pa sheqer',waiter:'Ana',
      created:new Date().toISOString(),status:'new',version:1};
    const devices=[];
    const staff=[{id:'a',name:'Ana',enabled:true}];
    let saved,locked=false,floorReads=0,orderRequests=0;
    await page.route('**/api/**',route=>{
      const req=route.request(), path=new URL(req.url()).pathname.split('/').pop();
      let json=business;
      if(path==='c1') json=c;
      if(path==='prints') json={kind:++originals===1?'original':'copy'};
      if(path==='print'){
        const body=req.postDataJSON();
        if(body.action==='claim'){
          assert.equal(ticket.printId,body.previous);
          ticket.printId='job1'; ticket.printSent=false;
        }else{
          assert.equal(body.printId,ticket.printId);
          ticket.printSent=true;
        }
        json={printId:ticket.printId};
      }
      if(path==='prep'){
        if(req.method()==='POST'){
          assert.deepEqual(req.postDataJSON(),{id:ticket.id,revision:ticket.version});
          ticket.status=['working','ready','served'][ticket.version++ - 1];
          json={ok:true};
        } else json=ticket.status==='served'?[]:[ticket];
      }
      if(path==='dining') json={terminal:business.access.role==='dining_terminal',manager:business.access.role==='firm_owner',
        staff,tables:8,open:[],reservations:[],shifts:[]};
      if(path==='tablets'){
        if(req.method()==='POST'){
          const body=req.postDataJSON();
          assert.deepEqual(body,{label:'Kuzhina 1',station:'kitchen'});
          devices.push({...body,id:'station1',activated:null,expires:new Date(Date.now()+600000).toISOString()});
          json={id:'station1',expires:devices[0].expires,code:'ABCD-2345-EFGH'};
        }else json=devices;
      }
      if(path==='revoke'){devices.length=0;json={ok:true}}
      if(path==='waiters'){
        const body=req.postDataJSON();
        assert.deepEqual(body,{name:'Era Gashi',pin:'012345'});
        staff.push({id:'era',name:body.name,enabled:true,terminalOnly:true});
        json={id:'era'};
      }
      if(['health','coupons','accounts','registers'].includes(path)) json=[];
      if(path==='mobile'){
        states.mobile=req.postDataJSON().dismiss?[]:[{table:1,id:'mobile',lines:null}];
        json=link;
      }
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
    const phone=await browser.newPage({viewport:{width:360,height:780},serviceWorkers:'block'});
    const link={business:'b1',key:'a'.repeat(64)};
    let requested;
    await phone.route('**/api/dining-guest',route=>{
      const body=route.request().postDataJSON();
      assert.equal(body.key,link.key);
      requested=body.lines;
      return route.fulfill({json:requested?{ok:true}:{table:1,menu:states.menu}});
    });
    await phone.goto(new URL(url).origin+'/menu#b1/'+link.key);
    await phone.getByRole('button',{name:'Shto Espresso'}).click();
    await phone.getByRole('button',{name:/Dërgo te kamarieri.*1.50/}).click();
    await phone.getByText(/Kërkesa u dërgua/).waitFor();
    assert.deepEqual(requested,[{id:'i1',qty:1}]);
    await phone.close();
    const terminalAccess=business.access;
    business.access={role:'firm_owner',permissions:['business.read','members.manage','fiscal.read']};
    await page.goto(url+'?tab=setup');
    await page.waitForLoadState('networkidle');
    if(errors.length) throw new Error(errors.join(' / '));
    await page.getByLabel('Emri i kamarierit').fill('Era Gashi');
    await page.getByLabel('PIN me 6 shifra').fill('012345');
    await btn('Shto kamarierin').click();
    await page.getByText(/U shtua Era Gashi/).waitFor();
    assert.equal(await page.getByLabel('PIN me 6 shifra').inputValue(),'');
    await page.getByText('Vetëm terminal · PIN aktiv').waitFor();
    await page.getByText('Tabletat e kuzhinës dhe banakut').click();
    await page.getByLabel('Emri i tabletit').fill('Kuzhina 1');
    await btn('Krijo kod aktivizimi').click();
    await page.getByText('ABCD-2345-EFGH').waitFor();
    const tablet=await browser.newPage({viewport:{width:820,height:1000},hasTouch:true,serviceWorkers:'block'});
    tablet.setDefaultTimeout(14000);
    tablet.on('pageerror',e=>errors.push(e.message));
    let active=false;
    let tabletRows=[{...ticket,id:'k1',station:'kitchen',name:'Pica',orderRevision:1,note:''}];
    await tablet.route('**/api/tablets/**',route=>{
      const req=route.request(),last=new URL(req.url()).pathname.split('/').pop();
      if(last==='activate'){
        assert.equal(req.postDataJSON().code,'ABCD-2345-EFGH');
        active=true;devices[0].activated=new Date().toISOString();
      }
      if(!active||!devices.length) return route.fulfill({status:403,json:{message:'Joaktive'}});
      if(last==='prep') return route.fulfill({json:[...tabletRows,ticket]});
      return route.fulfill({json:devices[0]});
    });
    await tablet.goto(new URL(url).origin+'/tablet');
    await tablet.getByLabel('Kodi i aktivizimit').fill('ABCD-2345-EFGH');
    const tbtn=name=>tablet.getByRole('button',{name,exact:true});
    await tbtn('Aktivizo').tap();
    await tablet.getByText('2 × Pica').waitFor();
    await tablet.reload();
    await tablet.getByText('2 × Pica').waitFor();
    assert.equal(await tablet.getByText(/Espresso|Të gjitha|Banaku/).count(),0);
    await tablet.locator('summary').filter({hasText:'Printerët'}).click();
    assert.equal(await tablet.getByLabel('Banaku',{exact:true}).count(),0);
    assert.equal(await tablet.getByLabel('Kuzhina',{exact:true}).count(),1);
    await tablet.evaluate(()=>{
      const create=AudioContext.prototype.createOscillator;
      window.signals=0;
      AudioContext.prototype.createOscillator=function(){window.signals++;return create.call(this)};
    });
    await tbtn('Aktivizo zërin').tap();
    await tbtn('Fik zërin').waitFor();
    tabletRows.push({...tabletRows[0],id:'k2',name:'Sallatë'});
    await tbtn('Rifresko').tap();
    await tablet.getByText('2 × Sallatë').waitFor();
    assert.equal(await tablet.evaluate(()=>window.signals),2);
    await tbtn('Ekran i plotë').tap();
    await tbtn('Dil nga ekrani i plotë').tap();
    await btn('Hiq qasjen').waitFor();
    page.once('dialog',dialog=>dialog.accept());
    await btn('Hiq qasjen').click();
    await btn('Hiq qasjen').waitFor({state:'hidden'});
    await tablet.getByLabel('Kodi i aktivizimit').waitFor();
    assert.equal(await tablet.getByText('2 × Pica').count(),0);
    await tablet.close();
    business.access=terminalAccess;
    await page.goto(url);
    await btn('Era Gashi').waitFor();
    assert.equal(await btn('Shto kamarierin').count(),0);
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
    const simulator=page.locator('summary').filter({hasText:'Simulatori i printerëve'});
    await simulator.click();
    await page.getByLabel('Gjendja · Kuzhina').selectOption('paper');
    await btn('Simulo · Kuzhina').click();
    await page.getByText(/Mungon letra/).waitFor();
    assert.equal(await btn('Shkarko PDF').count(),0);
    await page.getByLabel('Gjendja · Kuzhina').selectOption('ready');
    await btn('Riprovo').click();
    await page.getByAltText('Fleta virtuale · Kuzhina').waitFor();
    await btn('Riprinto si kopje').click();
    await btn(/Kuzhina · 80 mm · Kopje/).waitFor();
    await page.getByLabel('Gjendja · Banaku').selectOption('offline');
    await btn('Simulo · Banaku').click();
    await page.getByText(/Printeri është shkëputur/).waitFor();
    await page.getByLabel('Gjendja · Banaku').selectOption('ready');
    await btn('Riprovo').click();
    await page.getByAltText('Fleta virtuale · Banaku').waitFor();
    for(const width of [58,76,80,100]){
      await page.getByLabel('Gjerësia · Arka').selectOption(String(width));
      await btn('Simulo · Arka').click();
      await btn(new RegExp('Arka · '+width+' mm · Printuar')).waitFor();
      const pending=page.waitForEvent('download');
      await btn('Shkarko PDF').click();
      const pdf=await pending;
      const file=await pdf.path();
      const raw=require('node:fs').readFileSync(file).toString('latin1');
      assert.ok(raw.startsWith('%PDF-1.4'));
      const points=Number(raw.match(/MediaBox \[0 0 ([\d.]+)/)[1]);
      assert.ok(Math.abs(points*25.4/72-width)<0.01);
      const offset=Number(raw.match(/startxref\n(\d+)/)[1]);
      assert.equal(raw.slice(offset,offset+4),'xref');
      if(process.env.CHECK_THERMAL_PDF){
        const pdfjs=await import('../apps/api/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
        const task=pdfjs.getDocument({data:new Uint8Array(require('node:fs').readFileSync(file))});
        const doc=await task.promise;
        const sheet=await doc.getPage(1);
        assert.equal(doc.numPages,1);
        assert.ok((await sheet.getOperatorList()).fnArray.includes(pdfjs.OPS.paintImageXObject));
        await task.destroy();
      }
    }
    await btn('Pastro historikun').click();
    assert.equal(await btn('Shkarko PDF').count(),0);
    assert.equal(jobs.length,0);
    assert.equal(originals,0);
    await simulator.click();
    await btn('Ruaj porosinë').click();
    await btn(/01 E imja/).click();
    await btn(/Mbyll tavolinën.*3[.,]50/).click();
    await btn(/01 E lirë/).waitFor();
    await btn(/01 E lirë/).click();
    await btn('Provo porosi të përzier').click();
    await btn('Ruaj porosinë').click();
    const bar=page.getByRole('region',{name:'Ekrani i provës · Banaku'});
    const kitchen=page.getByRole('region',{name:'Ekrani i provës · Kuzhina'});
    await bar.getByText('2 × Espresso').waitFor();
    await kitchen.getByText('1 × Pica Margarita').waitFor();
    assert.match(await bar.innerText(),/Pa sheqer/);
    assert.match(await kitchen.innerText(),/Pa ullinj/);
    assert.doesNotMatch(await bar.innerText(),/Pica|ullinj/);
    assert.doesNotMatch(await kitchen.innerText(),/Espresso|sheqer/);
    for(const name of ['Fillo përgatitjen','Shëno gati']) await bar.getByRole('button',{name}).click();
    await btn(/01 E imja.*Gati.*Espresso/).waitFor();
    assert.match(await kitchen.innerText(),/Porosi e re/);
    await btn(/01 E imja/).click();
    await btn(/Espresso/).click();
    await btn('Ruaj porosinë').click();
    await bar.getByText('1 × Espresso',{exact:true}).waitFor();
    assert.match(await bar.innerText(),/Dërgimi 2/);
    assert.doesNotMatch(await kitchen.innerText(),/Dërgimi 2/);
    await btn(/01 E imja/).click();
    await btn(/Mbyll tavolinën.*8[.,]00/).click();
    await btn(/01 E lirë/).waitFor();
    assert.equal(await bar.count(),0);
    await btn('Dil nga prova').click();
    assert.equal(orderRequests,0);
    await btn('Hap turnin tim').click();
    await btn(/01 E lirë/).waitFor();
    assert.ok(await btn(/02 E zënë/).isDisabled());
    await btn(/01 E lirë/).click();
    await btn('Hap menynë QR').click();
    await page.getByAltText('Skano menynë e tavolinës').waitFor();
    page.once('dialog',dialog=>dialog.accept());
    await btn('Mbyll QR').click();
    await btn('Hap menynë QR').waitFor();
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
    states.paid=[{id:'c1',table:3,number:4,total:'1.00',payment:'cash'}];
    business.access={role:'cashier',permissions:['business.read','fiscal.issue','cash.shift']};
    await page.goto(url+'?tab=pos');
    await btn(/01 E imja/).waitFor();
    assert.equal(await page.getByLabel('Kërko artikull').count(),0);
    assert.equal(await btn('Ndërro kamarierin').count(),0);
    assert.equal(await page.locator('a[href$="/dining"]').count(),0);
    await btn(/Turni im ·/).click();
    await btn(/Nr. 4/).click();
    await page.locator('.sef-paper').waitFor();
    assert.equal(await simulator.count(),0);
    c.environment='simulation';
    await btn('Tavolinat').first().click();
    await btn(/Turni im ·/).click();
    await btn(/Nr. 4/).click();
    await simulator.click();
    await btn('Simulo · Arka').click();
    await page.getByAltText('Fleta virtuale · Arka').waitFor();
    assert.equal(originals,0);
    assert.equal(jobs.length,0);
    await simulator.click();
    await page.locator('summary').filter({hasText:'Printerët'}).click();
    await btn('Kërko printerët').click();
    await page.getByText('3 printerë').waitFor();
    await page.getByLabel('Arka fiskale',{exact:true}).selectOption('POS');
    await btn(/^Printo$/).click();
    await btn(/Printo kopjen/).waitFor();
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.innerText==='Printo kopjen' && !b.disabled));
    assert.equal(jobs[0]?.printer.name,'POS',await page.locator('body').innerText());
    assert.equal(originals,1);
    // Read the raster delivered to the driver, including the QR rendered inside the receipt.
    const raster=await page.evaluate(async data=>{
      const img=new Image();
      img.src='data:image/png;base64,'+data;
      await img.decode();
      const paper=document.querySelector('.sef-paper').getBoundingClientRect();
      const qr=document.querySelector('.sef-paper img').getBoundingClientRect();
      const scale=img.width/paper.width;
      const canvas=document.createElement('canvas');
      const w=canvas.width=Math.round(qr.width*scale);
      const h=canvas.height=Math.round(qr.height*scale);
      const ctx=canvas.getContext('2d');
      ctx.drawImage(img,-Math.round((qr.x-paper.x)*scale),-Math.round((qr.y-paper.y)*scale));
      return {w,h,pixels:Array.from(ctx.getImageData(0,0,w,h).data.filter((_,i)=>i%4===0))};
    },jobs[0].data[0].data);
    const {BinaryBitmap,HybridBinarizer,QRCodeReader,RGBLuminanceSource}=require(require.resolve('@zxing/library',{paths:[require('node:path').resolve('apps/web')]}));
    const source=new RGBLuminanceSource(Uint8ClampedArray.from(raster.pixels),raster.w,raster.h);
    assert.equal(new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source))).getText(),c.qrCode);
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
    await simulator.click();
    await btn('Simulo · Banaku').click();
    await page.getByAltText('Fleta virtuale · Banaku').waitFor();
    assert.equal(ticket.printId,null);
    assert.equal(jobs.length,1);
    await simulator.click();
    await page.locator('summary').filter({hasText:'Printerët'}).click();
    await btn('Kërko printerët').click();
    await page.getByText('3 printerë').waitFor();
    await page.getByLabel('Kuzhina',{exact:true}).selectOption('HOT');
    await page.getByLabel('Banaku',{exact:true}).selectOption('COLD');
    await btn('Provo · Kuzhina').click();
    await page.getByText('U dërgua te printeri.').waitFor();
    await page.getByLabel(/Printo automatikisht · Banaku/).check();
    await btn('Riprinto').waitFor();
    assert.equal(ticket.printSent,true);
    assert.deepEqual(jobs.map(j=>j.printer.name),['POS','HOT','COLD']);
    assert.ok(jobs.every(j=>j.data[0].data.startsWith('iVBOR')));
    await page.reload();
    await btn('Riprinto').waitFor();
    assert.equal(jobs.length,3);
    await btn(/Kuzhina · 0/).click();
    await page.getByText('Nuk ka porosi në pritje.').waitFor();
    await btn(/Banaku · 1/).click();
    await page.getByText('Pa sheqer').waitFor();
    await btn('Fillo përgatitjen').click();
    await btn('Gati').click();
    await btn('Shërbyer').click();
    await page.getByText('Nuk ka porosi në pritje.').waitFor();
    assert.equal(ticket.status,'served');
    Object.assign(ticket,{id:'t2',station:'kitchen',status:'cancelled',printSent:false,printId:null});
    await btn('Rifresko').click();
    await btn(/Kuzhina · 1/).click();
    await btn('Printo anulimin').click();
    await btn('Riprinto').waitFor();
    assert.equal(jobs.length,4);
    assert.equal(jobs[3].printer.name,'HOT');
    assert.match(jobs[3].options.jobName,/ANULIM/);
    assert.equal(floorReads,before);
    assert.deepEqual(errors,[]);
    console.log('Dining PIN, table ownership, menu, saved order, responsive layout, lock, prep board, printer routing, QR and cancellation passed');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
