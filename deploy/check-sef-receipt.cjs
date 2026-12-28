// Synthetic receipt only. No credentials or requests to the fiscal service.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {BinaryBitmap,HybridBinarizer,QRCodeReader,RGBLuminanceSource}=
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
  qr:Buffer.from(Array.from({length:105},(_,i)=>i)).toString('base64')+'|'+Buffer.alloc(72,17).toString('base64')};
const receipts=[{coupon:copy.reference,transaction:'5678',step:'cash',at,reference:'0'},
  {coupon:copy.coupon,transaction:copy.transaction,step:'return',at,reference:copy.reference,printable:true}];
const profile={revision:'v1',posId:6,branchId:1,software:'Klemora',version:'1.0.0',fullName:copy.operator,
  retest:{mode:'test',registered:at,next:'card',runs:[{software:'Klemora',version:'1.0.0',started:at,receipts}]}};

async function test(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844}});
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
      const pixels=gray.subarray(-width*(width+110),-110*width);
      const bitmap=new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(new Uint8ClampedArray(pixels),width,width)));
      assert.equal(new QRCodeReader().decode(bitmap).getText(),copy.qr);
      const photo=await page.getByAltText('Kopja e kuponit të provës').evaluate(img=>{
        const c=document.createElement('canvas');
        c.width=c.height=img.naturalWidth;
        c.getContext('2d').drawImage(img,0,c.height+110-img.naturalHeight);
        return c.toDataURL().split(',')[1];
      });
      await page.locator('#qendra input[type=file]').setInputFiles({name:'qr.png',mimeType:'image/png',buffer:Buffer.from(photo,'base64')});
      await page.getByText('QR nga fotografia përputhet.',{exact:true}).waitFor();
    }
    await page.getByLabel('Kuponi i serisë').selectOption(copy.reference);
    await page.getByText(/mungon nënshkrimi origjinal/).waitFor();
    assert.equal(await page.getByText('Shkarko PDF',{exact:true}).count(),0);
    assert.equal(opens,1);
    console.log('SEF receipt: both PDF widths, decoded QR, photo and legacy receipt passed');
  }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
