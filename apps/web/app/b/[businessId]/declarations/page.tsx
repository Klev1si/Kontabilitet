'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Attachments } from '@/components/attachments';
import { useBusiness, useCan } from '@/components/business-context';
import { api, eur } from '@/lib/api';
import { addMoney, obligations, progress, type Center, type Obligation } from '@/lib/declaration-center';

const months = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];
const date = (iso: string) => iso.split('-').reverse().join('.');
const filters = ['Të gjitha', 'Për deklarim', 'Për pagesë', 'Me vonesë', 'Të mbyllura'];

export default function DeclarationCenterPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear() - (now.getMonth() === 0 ? 1 : 0));
  const [mode, setMode] = useState('');
  const selected = mode || (business?.legalForm === 'bi' || (!business?.legalForm &&
    (business?.categoryKey === 'individual' || /\bB\.?\s*I\.?$/i.test(business?.name.trim() ?? ''))) ? 'individual' : 'company');
  if (!business) return null;
  return (
    <main className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Qendra e deklarimeve</h1>
          <p className="mt-1 text-sm text-slate-600">Periudhat tatimore të vitit, përfshirë afatet që bien vitin tjetër.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <label className="text-sm">Viti tatimor
            <select className="input mt-1" value={year} onChange={e => setYear(Number(e.target.value))}>
              {Array.from({ length: now.getFullYear() - 2018 }, (_, i) => now.getFullYear() + 1 - i).map(y => <option key={y}>{y}</option>)}
            </select>
          </label>
          <label className="text-sm">Pamja
            <select className="input mt-1" value={selected} onChange={e => setMode(e.target.value)}>
              <option value="individual">Biznes individual</option>
              <option value="company">Shoqëri</option>
            </select>
          </label>
        </div>
      </div>
      {!business.legalForm && <p className="text-sm text-amber-800">Verifiko pamjen e zgjedhur. Forma ligjore mungon te <Link className="underline" href={'/b/' + businessId + '/settings'}>cilësimet e biznesit</Link>.</p>}
      <CenterBody key={businessId + year + selected} businessId={businessId} year={year} mode={selected} />
    </main>
  );
}

function CenterBody({ businessId, year, mode }: { businessId: string; year: number; mode: string }) {
  const [data, setData] = useState<Center>();
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [filter, setFilter] = useState(0);
  const [month, setMonth] = useState(0);
  const [expanded, setExpanded] = useState('');
  const base = '/businesses/' + businessId + '/declarations';
  const root = '/b/' + businessId + '/';
  const can = useCan();
  useEffect(() => {
    const controller = new AbortController();
    api<Center>(base + '/center?year=' + year + '&mode=' + mode, { signal: controller.signal, cache: 'no-store' })
      .then(r => { if (!controller.signal.aborted) setData(r); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [version, year, mode, base]);
  function refresh() {
    setError('');
    setData(undefined);
    setVersion(v => v + 1);
  }
  if (error) return <div className="card" role="alert">{error} <button className="btn-secondary" onClick={refresh}>Provo përsëri</button></div>;
  if (!data) return <p role="status">Po ngarkohen deklarimet…</p>;
  const rows = obligations(data, year).filter(r => !month || r.month === month).map(r => ({ ...r, ...progress(r, data.today) }));
  const due = rows.filter(r => !r.open && r.remaining && Number(r.remaining) > 0);
  const next = rows.find(r => !r.settled && !r.overdue);
  const counts = [rows.length, rows.filter(r => !r.filed && !r.open).length, due.length,
    rows.filter(r => r.overdue).length, rows.filter(r => r.settled).length];
  const visible = rows.filter(r => [true, !r.filed && !r.open, due.includes(r), r.overdue, r.settled][filter]);
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <select aria-label="Muaji i periudhës" className="input max-w-56" value={month} onChange={e => setMonth(Number(e.target.value))}>
        <option value={0}>Të gjithë muajt</option>
        {months.map((name, i) => <option value={i + 1} key={name}>{name}</option>)}
      </select>
      <span className="text-sm text-slate-600">Gjendja më {date(data.today)} · <button className="underline" onClick={refresh}>Rifresko</button></span>
    </div>
    <section className="grid gap-3 sm:grid-cols-3" aria-label="Përmbledhja">
      <div className="card"><p className="text-sm">Mbeten për pagesë</p>
        <p className="num mt-1 text-2xl font-semibold">{eur(addMoney(due.map(r => r.remaining!)))} €</p>
        <p className="mt-1 text-xs text-slate-500">Vetëm shumat e njohura{data.owner && ', përfshirë vlerësimet e pronarit'}.</p>
      </div>
      <div className="card"><p className="text-sm">Afate të kaluara</p><p className={'mt-1 text-2xl font-semibold ' + (counts[3] ? 'text-red-700' : '')}>{counts[3]}</p>
        <p className="mt-1 text-xs text-slate-500">Deklarime ose pagesa pa konfirmim.</p></div>
      <div className="card"><p className="text-sm">Afati i ardhshëm</p>
        <p className="mt-1 text-xl font-semibold">{next ? date(next.due) : '—'}</p>
        <p className="mt-1 text-xs text-slate-500">{next?.title}</p>
      </div>
    </section>
    <div className="space-y-1 text-sm text-slate-600">
      <p>Dorëzo deklaratat në EDI dhe shëno konfirmimet këtu. Statuset bazohen në të dhënat e programit. Verifiko afatet me ATK-në.</p>
      <p>Këstet e borxheve të mëparshme ndiqen veçmas te <Link className="underline" href={root + 'agreements'}>Marrëveshjet me ATK</Link>.</p>
      <p>Qiraja dhe mbajtjet e tjera trajtohen te <Link href={root + 'withholding?year=' + year + '&month=' + (month || 1)} className="underline">Tatimi në burim</Link>. Tremujorët shfaqen në muajin e fundit të tyre.</p>
      {data.owner?.warnings.map(w => <p key={w} className="text-amber-800">{w}</p>)}
    </div>
    <div className="flex flex-wrap gap-2" aria-label="Filtro statusin">
      {filters.map((name, i) => <button key={name} aria-pressed={filter === i} className={filter === i ? 'btn' : 'btn-secondary'} onClick={() => setFilter(i)}>
        {name} ({counts[i]})
      </button>)}
    </div>
    <div className="space-y-3">
      {!visible.length && <p className="card text-sm">Nuk ka detyrime për këtë filtër.</p>}
      {visible.map(r => {
        const active = expanded === r.key;
        const mayConfirm = can('journal.post') && (r.kind !== 'payroll' || can('payroll.manage'));
        return <article className="card space-y-3" key={r.key}>
          <div className="grid items-center gap-3 lg:grid-cols-[1fr_auto_auto]">
            <div>
              <h2 className="font-semibold">{r.title}</h2>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className={'rounded px-2 py-1 ' + (r.settled ? 'bg-green-50 text-green-800' : r.filed ? 'bg-blue-50 text-blue-800' : 'bg-slate-100 text-slate-700')}>{r.label}</span>
                <span className={r.overdue ? 'font-semibold text-red-700' : 'text-slate-600'}>{r.overdue ? 'Me vonesë · ' : 'Afati '}{date(r.due)}</span>
              </div>
            </div>
            <div className="text-sm lg:text-right">
              <p className="text-xs text-slate-500">{r.open ? 'Periudhë e hapur' : r.remaining === null ? 'Pa deklaratë' : 'Mbeten'}</p>
              {!r.open && r.remaining !== null && <strong className="num">{eur(r.remaining)} €</strong>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Link className="btn-secondary" href={root + r.href}>{r.ownerPeriod ? 'Pronari' : r.filed ? 'Hap' : 'Përgatit'}</Link>
              <button className="btn-secondary" aria-expanded={active} onClick={() => setExpanded(active ? '' : r.key)}>{active ? 'Mbyll' : 'Detajet'}</button>
            </div>
          </div>
          {active && <div className="space-y-3 border-t border-slate-200 pt-3 text-sm">
            {r.filed && <p>Deklaruar {r.filedOn && date(r.filedOn)} {r.reference && ' · ' + r.reference}</p>}
            {r.amount != null && <p>{r.ownerPeriod ? 'Detyrimi i vlerësuar' : 'Shuma e deklaruar'} {eur(r.amount)} € · Paguar {eur(r.paid)} €</p>}
            {['vat', 'withholding', 'payroll'].includes(r.kind) && <MonthlyPreview base={base} row={r} year={year} />}
            {r.detail && <p>{r.detail} <Link href={root + r.href} className="underline">Regjistro pagesën te detyrimet e pronarit</Link></p>}
            {!r.filed && !r.ownerPeriod && <p>Përdor “Përgatit” për ta shqyrtuar periudhën dhe për të shënuar dorëzimin pas konfirmimit nga EDI.</p>}
            {r.payments.map(p => <p key={p.id}>{date(p.date)} · {p.kind === 'pension' ? 'Pension · ' : p.kind === 'tax' ? 'Tatim · ' : ''}{eur(p.amount)} € {p.reference && ' · ' + p.reference}</p>)}
            {mayConfirm && !r.open && (r.ownerPeriod ? !r.filed : r.filed && !r.settled) &&
              <Confirmation row={r} base={base} year={year} today={data.today} saved={refresh} />}
            {r.id && <Attachments compact businessId={businessId} entity="declaration" entityId={r.id} title="Konfirmimi i EDI-së dhe dëshmitë e pagesës" />}
          </div>}
        </article>;
      })}
    </div>
  </>;
}

type Estimate = {
  amount: string; carriedOut: string;
  snapshot: {
    outputVat: string; inputVat: string; carriedIn: string;
    tax: string; pensionEmployee: string; pensionEmployer: string;
    byCategory: { category: string; amount: string }[];
  };
};

function MonthlyPreview({ base, row, year }: { base: string; row: Obligation; year: number }) {
  const [estimate, setEstimate] = useState<Estimate>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<Estimate>(base + '/preview?year=' + year + '&month=' + row.month + '&kind=' + row.kind,
      { signal: controller.signal, cache: 'no-store' }).then(setEstimate).catch(e => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [base, year, row.month, row.kind]);
  if (error) return <p>{error}</p>;
  if (!estimate) return <p role="status">Po llogariten shumat…</p>;
  const s = estimate.snapshot;
  const fields = row.kind === 'vat'
    ? [['TVSH në shitje', s.outputVat], ['TVSH në blerje', s.inputVat], ['Bartur', s.carriedIn], ['Teprica', estimate.carriedOut]]
    : row.kind === 'payroll'
      ? [['Tatimi në paga', s.tax], ['Pensioni i punonjësve', s.pensionEmployee], ['Pensioni i punëdhënësit', s.pensionEmployer]]
      : [['Tatimi në qira', s.byCategory.find(c => c.category === 'rent')?.amount ?? '0']];
  return <div className="space-y-2 rounded-md border border-slate-200 p-3">
    <p className="font-medium">Sipas librave aktualë · {eur(estimate.amount)} € për pagesë</p>
    <dl className="flex flex-wrap gap-x-6 gap-y-2">{fields.map(([name, value]) =>
      <div key={name}><dt className="text-xs text-slate-500">{name}</dt><dd className="num">{eur(value)} €</dd></div>)}</dl>
    {row.id && Number(row.amount) !== Number(estimate.amount) && <p className="font-medium text-amber-800">
      Shuma e llogaritur ndryshon nga deklarata. Për pagesat përdoret shuma e deklaruar.
    </p>}
  </div>;
}

function Confirmation({ row, base, year, today, saved }: {
  row: Obligation; base: string; year: number; today: string; saved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const reference = String(form.get('reference')).trim();
    const date = form.get('date');
    const detail = row.ownerPeriod ? { type: 'owner', period: row.ownerPeriod }
      : { type: 'payment', id: row.id, amount: form.get('amount') };
    if (!reference || !window.confirm('Konfirmo ' + (row.ownerPeriod ? 'dorëzimin' : 'pagesën prej ' + form.get('amount') + ' €') + ' për ' + row.title + ' · ' + reference + '?')) return;
    setBusy(true);
    setError('');
    try {
      await api(base + '/confirmations', { method: 'POST', json: { ...detail, year, reference, date } });
      saved();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }
  return <form onSubmit={submit} className="space-y-3 rounded-lg bg-slate-50 p-3">
    <p>{row.ownerPeriod ? 'Shëno dorëzimin e kryer në EDI.' : 'Shëno vetëm pagesën e kryer. Ky konfirmim nuk krijon transaksion bankar ose regjistrim në ditar.'}</p>
    <div className="flex flex-wrap items-end gap-3">
      <label>Data<input className="input" name="date" type="date" required defaultValue={today} max={today} /></label>
      {!row.ownerPeriod && <label>Shuma (€)<input className="input" type="number" min="0.01" step="0.01" max={row.remaining!} required name="amount" defaultValue={row.remaining!} /></label>}
      <label className="min-w-40 flex-1">{row.ownerPeriod ? 'Referenca EDI' : 'Referenca e pagesës'}<input className="input" required maxLength={100} name="reference" /></label>
      <button className="btn" disabled={busy}>{busy ? 'Po ruhet…' : row.ownerPeriod ? 'Shëno deklarimin' : 'Konfirmo pagesën'}</button>
    </div>
    {error && <p className="text-red-700" role="alert">{error}</p>}
  </form>;
}
