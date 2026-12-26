'use client';

import { compareDay, type DailyCoupon } from '@/lib/sef-compare';
import { usePosLanguage } from '../language';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur, type AuditVerify, type ControlReport } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

const kosovoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date());
const RATE: Record<string, string> = { A: 'A · pa TVSH', C: 'C · 0%', D: 'D · 8%', E: 'E · 18%' };

/** Raporti i kontrollit të SEF-it: ditor (një datë) ose për periudhë, me kontrollin e integritetit. */
export default function ControlReportPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const { selector, lang, sr, t, payments, statuses } = usePosLanguage();
  const paymentNames = new Map([
    ['Para në dorë', payments.cash], ['Kartelë', payments.card], ['Kupon/vauçer', payments.voucher],
    ['Çek', payments.cheque], ['Kriptovalutë', payments.crypto], ['Tjetër', payments.other],
  ]);
  const business = useBusiness();
  const [env, setEnv] = useState("simulation");
  const [from, setFrom] = useState(kosovoToday());
  const [to, setTo] = useState(kosovoToday());
  const [rep, setRep] = useState<ControlReport>();
  const [error, setError] = useState<string>();
  const [audit, setAudit] = useState<AuditVerify>();

  useEffect(() => {
    api<AuditVerify>(`/businesses/${businessId}/audit-log/verify`).then(setAudit, () => undefined);
  }, [businessId]);

  useEffect(() => {
    let active = true;
    setRep(undefined);
    setError(undefined);
    api<ControlReport>(`/businesses/${businessId}/fiscal/reports/control?env=${env}&from=${from}&to=${to}`).then(data => { if (active) setRep(data); }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [businessId, env, from, to]);

  async function downloadCsv() {
    const res = await fetch(`/api/businesses/${businessId}/fiscal/reports/control.csv?env=${env}&from=${from}&to=${to}`, { credentials: 'include' });
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).message ?? t('Shkarkimi dështoi', 'Preuzimanje nije uspelo'));
      return;
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `raporti-kontrollit-${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const types: [keyof ControlReport['byType'], string][] = [['sale', t('Shitje', 'Prodaja')], ['return', t('Kthime', 'Povraćaji')], ['cancel', t('Anulime', 'Poništenja')]];

  return (
    <div lang={lang} className="space-y-6">
      {selector}
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <Link href={`/b/${businessId}/fiscal`} className="text-sm text-blue-700 hover:underline">{t('← Fiskalizimi', '← Fiskalizacija')}</Link>
          <h1 className="text-2xl font-semibold">{t('Raporti i kontrollit', 'Kontrolni izveštaj')}</h1>
          <p className="text-sm text-slate-600">{t('Nga kuponët e nënshkruar, sipas orës së Kosovës. Për raportin ditor zgjidh të njëjtën datë.', 'Na osnovu potpisanih računa, po lokalnom vremenu na Kosovu. Za dnevni izveštaj izaberite isti datum u oba polja.')}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="label">{t('Mjedisi', 'Okruženje')}<select className="input" value={env} onChange={e => setEnv(e.target.value)}>
            <option value="simulation">{t('Simulim', 'Simulacija')}</option><option value="test">Test</option><option value="production">{t('Prodhim', 'Produkcija')}</option>
          </select></label>
          <div><label className="label" htmlFor="from">{t('Nga', 'Od')}</label><input className="input" id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className="label" htmlFor="to">{t('Deri', 'Do')}</label><input className="input" id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <button className="btn-secondary" onClick={() => { const t = kosovoToday(); setFrom(t); setTo(t); }}>{t('Sot', 'Danas')}</button>
          <button className="btn-secondary" onClick={downloadCsv}>CSV</button>
          <button className="btn" onClick={() => window.print()}>{t('Printo', 'Štampaj')}</button>
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {rep && (
        <>
          {env!=='simulation' && from===to && rep.from===from && rep.to===to && rep.transactions &&
            <Compare key={env+rep.generatedAt} rows={rep.transactions} sr={sr} net={rep.net.total.toFixed(2)}/>}
          <div className="hidden print:block">
            <h1 className="text-xl font-semibold">{t('Raporti i kontrollit', 'Kontrolni izveštaj')} SEF · {business?.name}</h1>
            <p>{t('Periudha:', 'Period:')} {rep.from} – {rep.to}</p>
          </div>

          <div className={`card text-sm ${rep.integrity.ok ? 'border-green-200 bg-green-50 text-green-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
            {rep.integrity.ok
              ? t(`Integriteti në rregull: ${rep.integrity.checked} nënshkrime të verifikuara, numrat e kuponëve pa boshllëqe.`,
                  `Integritet je potvrđen. Broj proverenih potpisa je ${rep.integrity.checked}. Nema prekida u numeraciji računa.`)
              : <>{t('Kujdes:', 'Upozorenje:')} {rep.integrity.invalidSignatures.length > 0 && <>{t('nënshkrim i pavlefshëm te kuponët', 'nevažeći potpis na računima')} {rep.integrity.invalidSignatures.join(', ')}. </>}
                {rep.integrity.gaps.length > 0 && <>{t('mungojnë kuponët me numër', 'nedostaju računi sa brojevima')} {rep.integrity.gaps.join(', ')}.</>}</>}
          </div>

          {audit && (
            <div className={`card text-sm ${audit.ok ? 'text-green-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
              {audit.ok
                ? t(`Regjistri i auditimit në rregull: zinxhiri hash i ${audit.checked} veprimeve u verifikua.`,
                  `Dnevnik revizije je ispravan. Proveren je lanac heš vrednosti za ${audit.checked} radnji.`)
                : t(`Kujdes: regjistri i auditimit është prekur te veprimi nr. ${audit.brokenSeq} (${audit.reason}).`,
                  `Upozorenje! Dnevnik revizije je izmenjen kod radnje br. ${audit.brokenSeq} (${audit.reason}).`)}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-4">
            <div className="card"><p className="text-sm text-slate-500">{t('Kuponë', 'Računi')}</p><p className="text-xl font-semibold">{rep.coupons.count}</p>
              {rep.coupons.firstNo && <p className="text-xs text-slate-500">{t('nr.', 'br.')} {rep.coupons.firstNo} – {rep.coupons.lastNo}</p>}</div>
            <div className="card"><p className="text-sm text-slate-500">{t('Neto me TVSH', 'Neto sa PDV-om')}</p><p className="text-xl font-semibold">{eur(rep.net.total)}</p></div>
            <div className="card"><p className="text-sm text-slate-500">{t('TVSH', 'PDV')}</p><p className="text-xl font-semibold">{eur(rep.net.tax)}</p></div>
            <div className="card"><p className="text-sm text-slate-500">{t('Gjendja te ATK-ja', 'Status u ATK')}</p>
              <p className="text-sm">{statuses.sent} {rep.byStatus.sent} · {statuses.pending} {rep.byStatus.pending} · {statuses.rejected} {rep.byStatus.rejected}</p></div>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <section className="card">
              <h2 className="mb-2 font-semibold">{t('Sipas llojit', 'Po vrsti')}</h2>
              <table className="w-full text-sm">
                <thead className="text-left text-slate-500"><tr><th className="py-1">{t('Lloji', 'Vrsta')}</th><th className="num">{t('Nr.', 'Br.')}</th><th className="num">{t('Totali', 'Ukupno')}</th><th className="num">{t('TVSH', 'PDV')}</th></tr></thead>
                <tbody>
                  {types.map(([k, label]) => (
                    <tr key={k} className="border-t border-slate-100"><td className="py-1">{label}</td><td className="num">{rep.byType[k].count}</td><td className="num">{eur(rep.byType[k].total)}</td><td className="num">{eur(rep.byType[k].tax)}</td></tr>
                  ))}
                  <tr className="border-t border-slate-300 font-semibold"><td className="py-1">Neto</td><td /><td className="num">{eur(rep.net.total)}</td><td className="num">{eur(rep.net.tax)}</td></tr>
                </tbody>
              </table>
            </section>
            <section className="card">
              <h2 className="mb-2 font-semibold">{t('Sipas normës së TVSH-së', 'Po stopi PDV-a')}</h2>
              <table className="w-full text-sm">
                <thead className="text-left text-slate-500"><tr><th className="py-1">{t('Norma', 'Stopa')}</th><th className="num">{t('Baza', 'Osnovica')}</th><th className="num">{t('TVSH', 'PDV')}</th></tr></thead>
                <tbody>
                  {rep.byTaxRate.map((t) => (
                    <tr key={t.letter} className="border-t border-slate-100"><td className="py-1">{sr && t.letter === 'A' ? 'A · bez PDV-a' : RATE[t.letter] ?? t.letter}</td><td className="num">{eur(t.base)}</td><td className="num">{eur(t.tax)}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="card">
              <h2 className="mb-2 font-semibold">{t('Sipas mënyrës së pagesës', 'Po načinu plaćanja')}</h2>
              <table className="w-full text-sm">
                <tbody>
                  {rep.byPayment.map((p) => (
                    <tr key={p.type} className="border-t border-slate-100"><td className="py-1">{sr ? paymentNames.get(p.type) ?? p.type : p.type}</td><td className="num">{eur(p.amount)}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <section className="card">
            <h2 className="mb-2 font-semibold">{t('Sipas ditës', 'Po danu')}</h2>
            {rep.days.length === 0 ? <p className="text-sm text-slate-500">{t('Asnjë kupon në këtë periudhë.', 'Nema računa u ovom periodu.')}</p> : (
              <table className="w-full text-sm">
                <thead className="text-left text-slate-500"><tr><th className="py-1">{t('Data', 'Datum')}</th><th className="num">{t('Kuponë', 'Računi')}</th><th className="num">{t('Shitje', 'Prodaja')}</th><th className="num">{t('Kthime', 'Povraćaji')}</th><th className="num">{t('Anulime', 'Poništenja')}</th><th className="num">Neto</th></tr></thead>
                <tbody>
                  {rep.days.map((d) => (
                    <tr key={d.date} className="border-t border-slate-100"><td className="py-1">{d.date}</td><td className="num">{d.count}</td><td className="num">{eur(d.sales)}</td><td className="num">{eur(d.returns)}</td><td className="num">{eur(d.cancels)}</td><td className="num font-medium">{eur(d.net)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <p className="text-xs text-slate-500">{t('Gjeneruar më', 'Generisano')} {new Date(rep.generatedAt).toLocaleString(sr ? 'sr-Latn' : 'sq-AL')}.</p>
        </>
      )}
    </div>
  );
}

function Compare({rows,sr,net}:{rows:DailyCoupon[];sr:boolean;net:string}){
  const [input,setInput]=useState('');
  const result=input.trim()?compareDay(rows,input):null;
  return <details className="card space-y-3 print:hidden">
    <summary className="cursor-pointer font-semibold">{sr?'Poređenje sa portalom ATK':'Krahaso me portalin e ATK-së'}</summary>
    <p>{sr?'Po jedan red za svaki račun istog dana i okruženja. Povraćaji i poništenja su negativni. Podaci ostaju u pregledaču.':
      'Vendos nga një rresht për çdo kupon të së njëjtës ditë dhe mjedis. Kthimet dhe anulimet shënohen me minus. Të dhënat mbeten në shfletues.'}</p>
    <label className="block">{sr?'Broj računa; transakcija; iznos':'Nr. kuponit; transaksioni; shuma'}
      <textarea className="input mt-2 font-mono" rows={5} placeholder="123;456789;7.50" value={input} onChange={e=>setInput(e.target.value)}/>
    </label>
    {result && <div role="status">
      <p>Klemora {net} € · ATK {result.net} €</p>
      {result.issues.length || result.net!==net ? <p className="text-red-700">
        {sr?'Proverite redove (L) i račune (#)':'Kontrollo rreshtat (L) dhe kuponët (#)'} · {result.issues.length} · {result.issues.slice(0,50).join(', ')}
      </p>:<p>{sr?'Uneti podaci se slažu.':'Të dhënat e vendosura përputhen.'}</p>}
    </div>}
  </details>;
}
