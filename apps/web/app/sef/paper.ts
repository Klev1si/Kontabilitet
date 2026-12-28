import QRCode from 'qrcode';

export type Copy={
  env:'test'|'mock';coupon:string;reference:string;transaction:string;issued:string;daily:number;offline:boolean;
  software:string;version:string;operator:string;location:string;branch:number;pos:number;personalHint:string;
  verification:string;kind:'sale'|'cancel'|'return';payment:'cash'|'card';amount:number;vat:number;base:number;
  discount:number;items:{name:string;unit:string;qty:number;price:number;tax:string;discount:number;total:number}[];
  groups:{letter:string;base:number;vat:number}[];qr:string;
};

export async function readQr(image:HTMLCanvasElement){
  const {BinaryBitmap,DecodeHintType,HybridBinarizer,QRCodeReader,RGBLuminanceSource}=await import('@zxing/library');
  const {width,height}=image;
  const pixels=image.getContext('2d')!.getImageData(0,0,width,height).data;
  const gray=new Uint8ClampedArray(width*height);
  for(let i=0;i<gray.length;i++)gray[i]=(pixels[4*i]+2*pixels[4*i+1]+pixels[4*i+2])/4;
  const bitmap=new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray,width,height)));
  try{return new QRCodeReader().decode(bitmap,new Map([[DecodeHintType.TRY_HARDER,true]])).getText()}
  catch{return new QRCodeReader().decode(bitmap,new Map([[DecodeHintType.PURE_BARCODE,true]])).getText()}
}

export class PhotoError extends Error {}

type Detector=new(options:{formats:string[]})=>{
  detect(source:HTMLCanvasElement):Promise<{rawValue:string}[]>;
};

// A second independent decoder handles contrast inversion and different finder patterns.
async function decodePhoto(canvas:HTMLCanvasElement){
  const {default:jsQR}=await import('jsqr');
  const {width,height}=canvas;
  const {data}=canvas.getContext('2d')!.getImageData(0,0,width,height);
  const result=jsQR(data,width,height,{inversionAttempts:'attemptBoth'});
  if(result?.data)return result.data;
  // Suppress screen stripes and gradients using a local black/white threshold.
  const sums=new Uint32Array((width+1)*(height+1));
  const stride=width+1;
  for(let y=0;y<height;y++){
    let sum=0;
    for(let x=0;x<width;x++){
      const p=(y*width+x)*4;
      sum+=(data[p]+2*data[p+1]+data[p+2])>>2;
      sums[(y+1)*stride+x+1]=sum+sums[y*stride+x+1];
    }
  }
  const radius=Math.max(8,Math.floor(Math.min(width,height)/32));
  for(let y=0;y<height;y++){
    const a=Math.max(0,y-radius),b=Math.min(height,y+radius+1);
    for(let x=0;x<width;x++){
      const l=Math.max(0,x-radius),r=Math.min(width,x+radius+1);
      const total=sums[b*stride+r]-sums[b*stride+l]-sums[a*stride+r]+sums[a*stride+l];
      const p=(y*width+x)*4;
      const intensity=(data[p]+2*data[p+1]+data[p+2])/4;
      data[p]=data[p+1]=data[p+2]=intensity<total/((b-a)*(r-l))-7?0:255;
    }
  }
  return jsQR(data,width,height,{inversionAttempts:'dontInvert'})?.data;
}

export async function scan(file:Blob){
  const url=URL.createObjectURL(file);
  const photo=new Image();
  const canvas=document.createElement('canvas');
  try{
    photo.src=url;
    try{await photo.decode()}catch{throw new PhotoError()}
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    if(!ctx)throw new PhotoError();
    const longest=Math.max(photo.naturalHeight,photo.naturalWidth);
    const Native=(window as Window & {BarcodeDetector?:Detector}).BarcodeDetector;
    // Smaller samples average out monitor pixels. White padding helps tight crops.
    for(const size of new Set([Math.min(1100,longest),740,510,360,Math.min(1650,longest)])){
      const ratio=size/longest;
      const w=Math.round(photo.naturalWidth*ratio),h=Math.round(photo.naturalHeight*ratio);
      canvas.width=w+64;canvas.height=h+64;
      ctx.fillStyle='white';ctx.fillRect(0,0,w+64,h+64);
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(photo,32,32,w,h);
      if(Native&&size===Math.min(1100,longest)){
        try{
          const codes=await new Native({formats:['qr_code']}).detect(canvas);
          if(codes.length===1&&codes[0].rawValue)return codes[0].rawValue;
        }catch{/* Some browsers expose the API without QR support. */}
      }
      if(size<=1100){
        try{
          const text=await decodePhoto(canvas);
          if(text)return text;
        }catch{/* ZXing also works if the second decoder could not load. */}
      }
      try{return await readQr(canvas)}catch{await new Promise(resolve=>setTimeout(resolve,0))}
    }
    throw Error('QR');
  }finally{
    canvas.width=canvas.height=0;
    photo.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

export function largeQr(qr:string){
  return QRCode.toDataURL(qr,{errorCorrectionLevel:'M',margin:6,scale:12});
}

const money=(n:number)=>(n/100).toFixed(2).replace('.',',');
const rates:Record<string,string>={C:'0%',D:'8%',E:'18%'};
const when=(s:string)=>new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Belgrade',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(s));

// Eight dots per mm. Draw the preview and PDF from the same lossless raster.
export async function renderCopy(c:Copy,mm:number){
  const paper=document.createElement('canvas');
  const width=paper.width=mm*8;
  paper.height=4800;
  const ctx=paper.getContext('2d')!;
  ctx.fillStyle='white';ctx.fillRect(0,0,width,paper.height);
  ctx.fillStyle='black';ctx.textBaseline='top';
  const m=32,span=width-2*m;
  let y=28;
  function line(label:string,value='',size=21,bold=false){
    ctx.font=(bold?'bold ':'')+size+'px Arial';
    const center=!value;
    const limit=span-(center?0:ctx.measureText(value).width+12);
    let row='';
    for(const char of label){
      if(ctx.measureText(row+char).width>limit){
        ctx.textAlign=center?'center':'left';
        ctx.fillText(row,center?width/2:m,y);y+=size+6;row='';
      }
      row+=char;
    }
    ctx.textAlign=center?'center':'left';ctx.fillText(row,center?width/2:m,y);
    if(value){ctx.textAlign='right';ctx.fillText(value,width-m,y)}
    y+=size+7;
  }
  function rule(){y+=8;ctx.fillRect(m,y,span,2);y+=12}
  line((c.env==='mock'?'SIMULIM':'ATK TEST')+' · PA VLERË FISKALE','',21,true);
  line('KOPJE E KUPONIT','',20,true);
  if(c.offline)line('OFFLINE · sinkronizuar','',20,true);
  rule();
  line(c.operator,'',25,true);line(c.location);
  line('Person fizik '+c.personalHint);
  line('Dega '+c.branch,'POS '+c.pos);
  line('ID SEF '+c.branch+'-'+c.personalHint+'-'+c.pos);
  line(c.software+' '+c.version,'',19);
  rule();
  line({sale:'KUPON FISKAL',return:'KUPON KTHIMI',cancel:'KUPON ANULIMI'}[c.kind],'',26,true);
  line('Nr. '+c.coupon,'Ditor '+c.daily,21,true);
  line(when(c.issued));
  if(c.reference!=='0')line('Referenca',c.reference);
  rule();
  const signed=(n:number)=>(c.kind==='sale'?'':'−')+money(n);
  for(const i of c.items){
    line(i.name+' · '+i.tax+'%',signed(i.total)+' €',23,true);
    line(i.qty+' '+i.unit,'× '+(i.price/10000).toFixed(4).replace('.',',')+' €');
    if(i.discount)line('Zbritje',money(i.discount)+' €');
    y+=6;
  }
  rule();
  line('Zbritje gjithsej',money(c.discount)+' €');
  line('TOTALI',signed(c.amount)+' €',31,true);
  line(c.payment==='cash'?'Para në dorë':'Kartelë',signed(c.amount)+' €');
  rule();
  function taxRow(a:string,b:string,d:string,e:string,bold=false){
    ctx.font=(bold?'bold ':'')+'20px Arial';
    ctx.textAlign='left';ctx.fillText(a,m,y);
    ctx.textAlign='right';
    [b,d,e].forEach((t,j)=>ctx.fillText(t,m+span*[.49,.72,1][j],y));
    y+=29;
  }
  taxRow('Norma','Pa TVSH','TVSH','Gjithsej',true);
  for(const g of c.groups)taxRow(g.letter+' '+rates[g.letter],signed(g.base),signed(g.vat),signed(g.base+g.vat));
  taxRow('Totali',signed(c.base),signed(c.vat),signed(c.amount),true);
  rule();
  line('Operatori · '+c.operator,'',19);
  line('Verifikimi',c.verification,19);
  line('Transaksioni',c.transaction,19);
  const qr=document.createElement('canvas');
  const modules=QRCode.create(c.qr,{errorCorrectionLevel:'M'}).modules.size;
  await QRCode.toCanvas(qr,c.qr,{errorCorrectionLevel:'M',margin:4,scale:Math.floor(span/(modules+8))});
  if(await readQr(qr)!==c.qr)throw Error('QR nuk përputhet me kuponin.');
  ctx.drawImage(qr,(width-qr.width)/2,y);y+=qr.height+8;
  const logo=new Image();logo.src='/rks.svg';await logo.decode();
  ctx.filter='brightness(0)';ctx.drawImage(logo,width/2-76,y,64,72);ctx.filter='none';
  ctx.font='bold 28px Arial';ctx.textAlign='left';
  ctx.fillText('RKS',width/2+3,y+5);ctx.fillText('MF',width/2+3,y+37);
  y+=82;line('e-kuponi','',22,true);
  if(y+28>paper.height)throw Error('Kuponi është tepër i gjatë.');
  const output=document.createElement('canvas');
  output.width=width;output.height=y+28;
  output.getContext('2d')!.drawImage(paper,0,0);
  return output;
}
