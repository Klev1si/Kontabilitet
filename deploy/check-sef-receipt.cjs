// Synthetic receipt only. No credentials or requests to the fiscal service.
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright-core');
const {BinaryBitmap,DecodeHintType,HybridBinarizer,QRCodeReader,RGBLuminanceSource}=
  require(require.resolve('@zxing/library',{paths:[require('node:path').resolve('apps/web')]}));
const {inflateSync}=require('node:zlib');
const path=require('node:path');
const at='2026-12-28T01:02:03.000Z';
const copy={env:'test',coupon:'1797809136551',transaction:'12345678901234567890',reference:'1797809136550',
  issued:at,daily:13,offline:false,software:'Klemora',version:'1.0.0',operator:'Operator Test',location:'Prizren',
  branch:1,pos:6,personalHint:'••••0000',verification:'1234567890123456',kind:'return',payment:'cash',
  amount:190,vat:22,base:168,discount:10,items:[
    {name:'Provë A',unit:'copë',qty:2,price:5000,tax:'8',discount:10,total:90},
    {name:'Provë B',unit:'copë',qty:1,price:10000,tax:'18',discount:0,total:100}],
  groups:[{letter:'D',base:83,vat:7},{letter:'E',base:85,vat:15}],
  qr:Buffer.from(Array.from({length:69},(_,i)=>i)).toString('base64')+'|'+Buffer.alloc(72,17).toString('base64')};
const receipts=[{coupon:copy.reference,transaction:'5678',step:'cash',at,reference:'0'},
  {coupon:copy.coupon,transaction:copy.transaction,step:'return',at,reference:copy.reference,printable:true}];
const profile={revision:'v1',posId:6,branchId:1,software:'Klemora',version:'1.0.0',fullName:copy.operator,
  retest:{mode:'test',registered:at,next:'card',runs:[{software:'Klemora',version:'1.0.0',started:at,receipts}]}};

async function test(){
  const mobile=process.env.SEF_BROWSER==='webkit';
  const browser=mobile?await webkit.launch({headless:true,executablePath:webkit.executablePath()}):await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({serviceWorkers:'block',...(mobile?devices['iPhone 13']:{viewport:{width:390,height:844}})});
    page.setDefaultTimeout(10000);
    page.on('pageerror',err=>console.error(err));
    let opens=0;
    await page.route('**/api/**',route=>{
      const req=route.request();
      if(req.url().endsWith('/receipt')){
        assert.deepEqual(req.postDataJSON(),{revision:'v1',coupon:copy.coupon});
        opens++;
        return route.fulfill({json:copy});
      }
      assert.equal(req.method(),'GET');
      return route.fulfill({json:req.url().endsWith('/auth/me')?{fullName:copy.operator,id:'test',email:'test@example.org'}:{profile}});
    });
    await page.goto(process.env.SEF_URL+'/sef');
    await page.getByText('Kuponi QR / PDF',{exact:true}).click();
    await page.getByText('Hap kuponin',{exact:true}).click();
    for(const mm of [80,58]){
      await page.getByLabel('Gjerësia e letrës').selectOption(String(mm));
      const [file]=await Promise.all([page.waitForEvent('download'),page.getByText('Shkarko PDF',{exact:true}).click()]);
      if(process.env.SEF_PDF_DIR)await file.saveAs(path.join(process.env.SEF_PDF_DIR,mm+'.pdf'));
      const pdf=require('node:fs').readFileSync(await file.path());
      const raw=pdf.toString('latin1');
      assert.ok(raw.includes('/MediaBox [0 0 '+(mm*72/25.4).toFixed(3)+' '));
      const width=mm*8;
      assert.ok(raw.includes('/Width '+width+' '));
      const gray=inflateSync(pdf.subarray(raw.indexOf('stream\n')+7));
      let bottom=gray.length/width-150;
      const ink=y=>gray.subarray(y*width,(y+1)*width).includes(0);
      while(bottom>0&&!ink(bottom))bottom--;
      let top=bottom;
      while(top>0&&ink(top))top--;
      const pixels=gray.subarray((top-15)*width,(bottom+17)*width);
      const bitmap=new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(new Uint8ClampedArray(pixels),width,pixels.length/width)));
      assert.equal(new QRCodeReader().decode(bitmap,new Map([[DecodeHintType.PURE_BARCODE,true]])).getText(),copy.qr);
      const photo=await page.getByAltText('Kopja e kuponit të provës').evaluate((img,{top,bottom})=>{
        const c=document.createElement('canvas');
        c.width=c.height=bottom-top+32;
        c.getContext('2d').drawImage(img,(c.width-img.naturalWidth)/2,15-top);
        return c.toDataURL().split(',')[1];
      },{top,bottom});
      await page.locator('#qendra input[type=file]').setInputFiles({name:'qr.png',mimeType:'image/png',buffer:Buffer.from(photo,'base64')});
      const result=page.locator('#qendra [role=status]');
      await page.getByText('QR nga fotografia përputhet.',{exact:true}).waitFor();
      for(const angle of [0.13,Math.PI/2,Math.PI,0.04,-0.05]){
        const jpeg=await page.evaluate(async ({photo,angle})=>{
          const img=new Image();img.src='data:image/png;base64,'+photo;await img.decode();
          const c=document.createElement('canvas');c.width=2100;c.height=2800;
          const ctx=c.getContext('2d');
          ctx.fillStyle='#eeeeec';ctx.fillRect(0,0,c.width,c.height);
          ctx.translate(1050,1400);ctx.rotate(angle);ctx.transform(1,0,.065,.95,0,0);
          if(angle<0)ctx.filter='invert(100%)';
          if(angle===0.04){
            // Simulate pixels of a monitor in a phone photograph.
            const small=document.createElement('canvas');small.width=small.height=215;
            small.getContext('2d').drawImage(img,0,0,215,215);
            ctx.drawImage(small,-800,-800,1600,1600);
            ctx.fillStyle='rgba(0,0,0,.48)';
            for(let x=-800;x<800;x+=7.5)ctx.fillRect(x,-800,2,1600);
          }else ctx.drawImage(img,-800,-800,1600,1600);
          return c.toDataURL('image/jpeg',.8).split(',')[1];
        },{photo,angle});
        const input=page.locator('#qendra input[type=file]');
        await input.setInputFiles({name:'phone.jpg',mimeType:'image/jpeg',buffer:Buffer.from(jpeg,'base64')});
        await page.waitForFunction(()=>!document.querySelector('#qendra input[type=file]').disabled);
        console.log(mm,angle,await result.last().textContent());
        assert.equal(await result.last().textContent(),'QR nga fotografia përputhet.');
      }
    }
    await page.getByText('Testo lexuesin pa kamerë').click();
    await page.getByText(/Lexuesi e lexoi figurën origjinale/).waitFor();
    await page.getByText('Zmadho QR për fotografim').click();
    const enlarged=await page.getByAltText('QR i zmadhuar për fotografim').getAttribute('src');
    const upload=page.locator('#qendra input[type=file]');
    await upload.setInputFiles({name:'bad.jpg',mimeType:'image/jpeg',buffer:Buffer.from('broken')});
    await page.getByText(/Fotoja nuk u hap/).waitFor();
    const qr=require(require.resolve('qrcode',{paths:[path.resolve('apps/web')]}));
    await upload.setInputFiles({name:'other.png',mimeType:'image/png',buffer:await qr.toBuffer('other receipt')});
    await page.getByText('QR nga fotografia nuk përputhet.',{exact:true}).waitFor();
    await upload.setInputFiles({name:'large.png',mimeType:'image/png',buffer:Buffer.from(enlarged.split(',')[1],'base64')});
    await page.getByText('QR nga fotografia përputhet.',{exact:true}).waitFor();
    await page.getByLabel('Kuponi i serisë').selectOption(copy.reference);
    await page.getByText(/mungon nënshkrimi origjinal/).waitFor();
    assert.equal(await page.getByText('Shkarko PDF',{exact:true}).count(),0);
    assert.equal(opens,1);
    console.log('SEF receipt: both PDF widths, decoded QR, photo and legacy receipt passed');
  }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
