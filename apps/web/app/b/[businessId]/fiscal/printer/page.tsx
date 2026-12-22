'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { usePosLanguage } from '../language';
import { receiptQr, usePaperWidth, widths } from '../paper';

// Synthetic data only. No fiscal number, signature, or receipt print registration.
const sample = 'KLEMORA-TEST-86|' + 'AbCd0123456789+/'.repeat(14) + '|END-86';

export default function PrinterTest() {
  const { businessId } = useParams<{ businessId: string }>();
  const { lang, selector, t } = usePosLanguage();
  const [width, select] = usePaperWidth();
  const [qr, setQr] = useState('');
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    receiptQr(sample).then(setQr, () => setFailed(true));
  }, []);
  return <div lang={lang}>
    <div className="mb-5 max-w-2xl space-y-4 print:hidden">
      <Link className="text-sm text-blue-700" href={`/b/${businessId}/fiscal?tab=setup`}>← {t('Pajisjet', 'Uređaji')}</Link>
      {selector}
      <h1 className="text-2xl font-semibold">{t('Prova e printerit', 'Provera štampača')}</h1>
      <p>{t('Kjo provë nuk krijon shitje. Gjerësia e zgjedhur vlen edhe për kuponët në këtë shfletues.',
        'Ova proba ne stvara prodaju. Izabrana širina važi i za račune u ovom pregledaču.')}</p>
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>{t('Zgjidh të njëjtën letër te printeri. Printo në 100%, pa margjina, kokë ose fundfaqe.',
          'Izaberite isti papir na štampaču. Štampajte na 100%, bez margina, zaglavlja i podnožja.')}</li>
        <li>{t('Mat vijën 40 mm dhe kontrollo të dy skajet dhe shkronjat me shenja.',
          'Izmerite liniju od 40 mm i proverite obe ivice i slova sa dijakriticima.')}</li>
        <li>{t('Skano QR-në e printuar. Teksti duhet të fillojë me KLEMORA-TEST-86 dhe të mbarojë me END-86.',
          'Skenirajte odštampani QR kod. Tekst treba da počinje sa KLEMORA-TEST-86 i završava se sa END-86.')}</li>
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <label>{t('Letra', 'Papir')}
          <select className="ml-2 rounded border p-2" value={width} onChange={e => select(Number(e.target.value))}>
            {widths.map(w => <option key={w} value={w}>{w} mm</option>)}
          </select>
        </label>
        <button className="btn" disabled={!ready || failed} onClick={() => window.print()}>{t('Printo provën', 'Štampaj probu')}</button>
      </div>
      {failed && <p role="alert">{t('Kodi QR nuk u krijua. Rifresko faqen.', 'QR kod nije kreiran. Osvežite stranicu.')}</p>}
    </div>
    <style>{'@media print { @page { margin: 0 } }'}</style>
    <article className="receipt max-w-full break-inside-avoid bg-white p-[3mm] text-center font-mono text-black shadow print:shadow-none"
      style={{ width: width + 'mm', fontSize: width === 58 ? 10 : 12 }}>
      <strong>{t('PROVË · PA VLERË FISKALE', 'PROBA · BEZ FISKALNE VREDNOSTI')}</strong>
      <div className="flex justify-between"><span>|←</span>{width} mm<span>→|</span></div>
      <div>Ëë Çç Čč Ćć Đđ Šš Žž €</div>
      <div className="mx-auto my-2 w-[40mm] border-x border-b border-black">40 mm</div>
      {qr && <img src={qr} alt="QR TEST" className="mx-auto w-[44mm] max-w-full [image-rendering:pixelated]"
        onLoad={() => setReady(true)} onError={() => setFailed(true)} />}
      <div>KLEMORA-TEST-86 … END-86</div>
    </article>
  </div>;
}
