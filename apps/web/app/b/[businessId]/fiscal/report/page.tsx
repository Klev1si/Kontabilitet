'use client';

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
      setError((await res.json().catch(() => ({}))).message ?? 'Shkarkimi dështoi');
      return;
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `raporti-kontrollit-${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const types: [keyof ControlReport['byType'], string][] = [['sale', 'Shitje'], ['return', 'Kthime'], ['cancel', 'Anulime']];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <Link href={`/b/${businessId}/fiscal`} className="text-sm text-blue-700 hover:underline">← Fiskalizimi</Link>
          <h1 className="text-2xl font-semibold">Raporti i kontrollit</h1>
          <p className="text-sm text-slate-600">Nga kuponët e nënshkruar, sipas orës së Kosovës. Për raportin ditor zgjidh të njëjtën datë.</p>
        </div>
        <div className="flex items-end gap-3">
          <label className="label">Mjedisi<select className="input" value={env} onChange={e => setEnv(e.target.value)}>
            <option value="simulation">Simulim</option><option value="test">Test</option><option value="production">Prodhim</option>
          </select></label>
          <div><label className="label" htmlFor="from">Nga</label><input className="input" id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className="label" htmlFor="to">Deri</label><input className="input" id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <button className="btn-secondary" onClick={() => { const t = kosovoToday(); setFrom(t); setTo(t); }}>Sot</button>
          <button className="btn-secondary" onClick={downloadCsv}>CSV</button>
          <button className="btn" onClick={() => window.print()}>Printo</button>
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {rep && (
        <>
          <div className="hidden print:block">
            <h1 className="text-xl font-semibold">Raporti i kontrollit SEF · {business?.name}</h1>
            <p>Periudha: {rep.from} – {rep.to}</p>
          </div>

          <div className={`card text-sm ${rep.integrity.ok ? 'border-green-200 bg-green-50 text-green-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
            {rep.integrity.ok
              ? `Integriteti në rregull: ${rep.integrity.checked} nënshkrime të verifikuara, numrat e kuponëve pa boshllëqe.`
              : <>Kujdes: {rep.integrity.invalidSignatures.length > 0 && <>nënshkrim i pavlefshëm te kuponët {rep.integrity.invalidSignatures.join(', ')}. </>}
                {rep.integrity.gaps.length > 0 && <>mungojnë kuponët me numër {rep.integrity.gaps.join(', ')}.</>}</>}
          </div>

          {audit && (
            <div className={`card text-sm ${audit.ok ? 'text-green-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
              {audit.ok
                ? `Regjistri i auditimit në rregull: zinxhiri hash i ${audit.checked} veprimeve u verifikua.`
                : `Kujdes: regjistri i auditimit është prekur te veprimi nr. ${audit.brokenSeq} (${audit.reason}).`}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-4">
            <div className="card"><p className="text-sm text-slate-500">Kuponë</p><p className="text-xl font-semibold">{rep.coupons.count}</p>
              {rep.coupons.firstNo && <p className="text-xs text-slate-500">nr. {rep.coupons.firstNo} – {rep.coupons.lastNo}</p>}</div>
            <div className="card"><p className="text-sm text-slate-500">Neto me TVSH</p><p className="text-xl font-semibold">{eur(rep.net.total)}</p></div>
            <div className="card"><p className="text-sm text-slate-500">TVSH</p><p className="text-xl font-semibold">{eur(rep.net.tax)}</p></div>
            <div className="card"><p className="text-sm text-slate-500">Gjendja te ATK-ja</p>
              <p className="text-sm">Dërguar {rep.byStatus.sent} · Në pritje {rep.byStatus.pending} · Refuzuar {rep.byStatus.rejected}</p></div>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <section className="card">
              <h2 className="mb-2 font-semibold">Sipas llojit</h2>
              <table className="w-full text-sm">
                <thead className="text-left text-slate-500"><tr><th className="py-1">Lloji</th><th className="num">Nr.</th><th className="num">Totali</th><th className="num">TVSH</th></tr></thead>
                <tbody>
                  {types.map(([k, label]) => (
                    <tr key={k} className="border-t border-slate-100"><td className="py-1">{label}</td><td className="num">{rep.byType[k].count}</td><td className="num">{eur(rep.byType[k].total)}</td><td className="num">{eur(rep.byType[k].tax)}</td></tr>
                  ))}
                  <tr className="border-t border-slate-300 font-semibold"><td className="py-1">Neto</td><td /><td className="num">{eur(rep.net.total)}</td><td className="num">{eur(rep.net.tax)}</td></tr>
                </tbody>
              </table>
            </section>
            <section className="card">
              <h2 className="mb-2 font-semibold">Sipas normës së TVSH-së</h2>
              <table className="w-full text-sm">
                <thead className="text-left text-slate-500"><tr><th className="py-1">Norma</th><th className="num">Baza</th><th className="num">TVSH</th></tr></thead>
                <tbody>
                  {rep.byTaxRate.map((t) => (
                    <tr key={t.letter} className="border-t border-slate-100"><td className="py-1">{RATE[t.letter] ?? t.letter}</td><td className="num">{eur(t.base)}</td><td className="num">{eur(t.tax)}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="card">
              <h2 className="mb-2 font-semibold">Sipas mënyrës së pagesës</h2>
              <table className="w-full text-sm">
                <tbody>
                  {rep.byPayment.map((p) => (
                    <tr key={p.type} className="border-t border-slate-100"><td className="py-1">{p.type}</td><td className="num">{eur(p.amount)}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <section className="card">
            <h2 className="mb-2 font-semibold">Sipas ditës</h2>
            {rep.days.length === 0 ? <p className="text-sm text-slate-500">Asnjë kupon në këtë periudhë.</p> : (
              <table className="w-full text-sm">
                <thead className="text-left text-slate-500"><tr><th className="py-1">Data</th><th className="num">Kuponë</th><th className="num">Shitje</th><th className="num">Kthime</th><th className="num">Anulime</th><th className="num">Neto</th></tr></thead>
                <tbody>
                  {rep.days.map((d) => (
                    <tr key={d.date} className="border-t border-slate-100"><td className="py-1">{d.date}</td><td className="num">{d.count}</td><td className="num">{eur(d.sales)}</td><td className="num">{eur(d.returns)}</td><td className="num">{eur(d.cancels)}</td><td className="num font-medium">{eur(d.net)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <p className="text-xs text-slate-500">Gjeneruar më {new Date(rep.generatedAt).toLocaleString('sq-AL')}.</p>
        </>
      )}
    </div>
  );
}
