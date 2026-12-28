'use client';

import {useEffect,useState} from 'react';
import {api} from '@/lib/api';
import {thermalPdf} from '../b/[businessId]/fiscal/thermal-pdf';
import {titles,type Receipt} from './retest-panel';
import {largeQr,PhotoError,renderCopy,scan,type Copy} from './paper';

export function ReceiptLab({receipts,revision}:{receipts:Receipt[];revision:string}){
  const [selected,select]=useState('');
  const receipt=receipts.find(r=>r.coupon===selected)??receipts[receipts.length-1];
  if(!receipt)return <p>Kjo seri ende nuk ka kupon të konfirmuar.</p>;
  return <>
    <label>Kuponi i serisë
      <select className="input" value={receipt.coupon} onChange={e=>select(e.target.value)}>
        {receipts.map(r=><option key={r.coupon} value={r.coupon}>{r.coupon} · {titles[r.step]}</option>)}
      </select>
    </label>
    {receipt.printable?<Viewer key={receipt.coupon} receipt={receipt} revision={revision}/>:
      <p>Për këtë kupon mungon nënshkrimi origjinal i QR-së. Zgjidh një kupon të ri të konfirmuar. Kuponët e vjetër nuk ridërgohen.</p>}
  </>;
}

function Viewer({receipt,revision}:{receipt:Receipt;revision:string}){
  const [copy,setCopy]=useState<Copy>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [mm,width]=useState(80);
  async function open(){
    setBusy(true);setError('');
    try{
      const data=await api<Copy>('/sef/developer/receipt',{method:'POST',cache:'no-store',json:{revision,coupon:receipt.coupon}});
      if(data.coupon!==receipt.coupon||data.transaction!==receipt.transaction||data.reference!==receipt.reference)
        throw Error('Kuponi nuk përputhet me historikun.');
      setCopy(data);
    }catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }
  return <>
    <p>Kopje prove pa vlerë fiskale. Hapja dhe riprintimi nuk dërgojnë shitje. QR përmban numrin personal. Mbaji privatë kuponin dhe PDF-në.</p>
    {error&&<p role="alert">{error}</p>}
    {!copy?<button className="btn" disabled={busy} onClick={open}>{busy?'Po verifikohet…':'Hap kuponin'}</button>:<>
      <label>Gjerësia e letrës
        <select className="input" value={mm} onChange={e=>width(Number(e.target.value))}>
          <option value="80">80 mm</option><option value="58">58 mm</option>
        </select>
      </label>
      <Preview key={mm} mm={mm} copy={copy}/>
    </>}
  </>;
}

function Preview({copy,mm}:{copy:Copy;mm:number}){
  const [paper,setPaper]=useState<{src:string;pdf:string;zoom:string}>();
  const [error,setError]=useState('');
  const [result,setResult]=useState('Pa kontroll nga fotografia');
  const [diagnostic,setDiagnostic]=useState('');
  const [reading,setReading]=useState(false);
  useEffect(()=>{
    let disposed=false,url='';
    async function prepare(){
      const canvas=await renderCopy(copy,mm);
      const zoom=await largeQr(copy.qr);
      const blob=await thermalPdf(canvas,mm);
      if(disposed)return;
      url=URL.createObjectURL(blob);
      setPaper({zoom,src:canvas.toDataURL(),pdf:url});
    }
    prepare().catch(()=>setError('Gjenerimi ose leximi i QR-së dështoi. Provo gjerësinë tjetër ose një shfletues të përditësuar.'));
    return ()=>{disposed=true;if(url)URL.revokeObjectURL(url)};
  },[copy,mm]);
  if(error)return <p role="alert">{error}</p>;
  if(!paper)return <p role="status">Po kontrollohet QR…</p>;
  const name='SEF-'+copy.env+'-'+copy.coupon+'-'+mm+'mm';
  const checks='Serveri verifikoi nënshkrimet e kuponit dhe QR-së. QR u lexua nga figura dhe përputhet.';
  const report=['Klemora · '+copy.env+' · '+new Date().toISOString(),'Dega '+copy.branch+' · POS '+copy.pos,
    'Kuponi '+copy.coupon+' · Transaksioni '+copy.transaction,'Lëshuar më '+copy.issued,
    'Simulim në '+mm+' mm · PDF i gjeneruar',checks,result,'Printimi fizik dhe certifikimi nuk verifikohen nga ky raport.'].join('\n');
  return <>
    <p>{checks}</p>
    <div className="flex flex-wrap gap-2">
      <a className="btn" download={name+'.pdf'} href={paper.pdf}>Shkarko PDF</a>
      <a className="btn-secondary" target="_blank" rel="noopener noreferrer" href={paper.pdf}>Hap PDF për printim</a>
      <a className="btn-secondary" download={name+'.txt'} href={'data:text/plain;charset=utf-8,'+encodeURIComponent(report)}>Shkarko kontrollin (.txt)</a>
    </div>
    <p>Simulim i letrës {mm} mm. Për printim zgjidh madhësinë reale (100%).</p>
    <details>
      <summary className="cursor-pointer underline">Zmadho QR për fotografim</summary>
      <p>Fotografoje drejt nga ekrani tjetër. Lër të dukshëm kufirin e bardhë. Nëse sheh vija, ndrysho pak largësinë.</p>
      <img className="mx-auto w-full max-w-xl" src={paper.zoom} alt="QR i zmadhuar për fotografim"/>
    </details>
    <img className="mx-auto max-w-full" style={{width:mm+'mm'}} src={paper.src} alt="Kopja e kuponit të provës"/>
    <button type="button" className="btn-secondary" disabled={reading} onClick={async()=>{
      setReading(true);setDiagnostic('Po testohet lexuesi…');
      try{
        const png=Uint8Array.from(atob(paper.zoom.split(',')[1]),c=>c.charCodeAt(0));
        const decoded=await scan(new Blob([png],{type:'image/png'}));
        setDiagnostic(decoded===copy.qr?'Lexuesi e lexoi figurën origjinale.':'Figura origjinale nuk përputhet.');
      }catch{setDiagnostic('Lexuesi nuk e lexoi figurën origjinale.')}
      finally{setReading(false)}
    }}>Testo lexuesin pa kamerë</button>
    <p aria-live="polite">{diagnostic} Ky test nuk verifikon fotografinë.</p>
    <label className="block">Kontrollo foton e QR-së nga telefoni. Fotoja lexohet vetëm në këtë pajisje.
      <input className="block max-w-full" type="file" accept="image/*" disabled={reading} onChange={async e=>{
        const file=e.target.files?.[0];if(!file)return;
        e.target.value='';setReading(true);setResult('Po lexohet fotografia…');
        try{setResult(await scan(file)===copy.qr?'QR nga fotografia përputhet.':'QR nga fotografia nuk përputhet.')}
        catch(e){setResult(e instanceof PhotoError?'Fotoja nuk u hap. Zgjidh një foto JPEG ose PNG.':'QR nuk u lexua. Provo kontrollin pa kamerë dhe krahaso rezultatin në Safari ose Chrome.')}
        finally{setReading(false)}
      }}/>
    </label>
    <p role="status">{result}</p>
  </>;
}
