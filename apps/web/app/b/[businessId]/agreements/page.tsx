'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Attachments } from '@/components/attachments';
import { useCan } from '@/components/business-context';
import { api, eur } from '@/lib/api';

type Receipt = { id: string; reference: string; paidOn: string; amount: string };
type Installment = { position: number; amount: string; due: string; remaining: string; overdue: boolean; history: Receipt[] };
type Statement = { asOf: string; balance: string; interest: string | null; penalties: string | null; expected: string; difference: string };
type Plan = { id: string; reference: string; signedOn: string; amount: string; paid: string; remaining: string; installments: Installment[]; statements: Statement[] };
type Data = { today: string; plans: Plan[] };
const day = (d: string) => d.split('-').reverse().join('.');
const money = (v: string) => eur(v) + ' €';
const cents = (s: string) => {
  const [whole, fraction = ''] = s.split(/[.,]/);
  return /^\d+$/.test(whole) && /^\d{0,2}$/.test(fraction) ? BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) : 0n;
};
const display = (v: bigint) => String(v / 100n) + ',' + String(v % 100n).padStart(2, '0') + ' €';
type Save = (url: string, json: object) => Promise<void>;

function Amount({ label, name, optional, max }: { label: string; name: string; optional?: boolean; max?: string }) {
  return <label className="min-w-0">{label} (€)
    <input className="input" name={name} inputMode="decimal" type="number" step="0.01" min="0" max={max}
      required={!optional} defaultValue={max} placeholder="0,00" />
  </label>;
}

function NewPlan({ today, save }: { today: string; save: Save }) {
  const [rows, setRows] = useState([{ due: '', amount: '' }]);
  const [total, setTotal] = useState('');
  const sum = rows.reduce((v, r) => v + cents(r.amount), 0n);
  function change(index: number, key: 'amount' | 'due', value: string) {
    setRows(rows.map((r, i) => i === index ? { ...r, [key]: value } : r));
  }
  return <form className="card space-y-4 text-sm" onSubmit={e => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (window.confirm('A përputhen të gjitha datat dhe shumat me marrëveshjen e nënshkruar?')) {
      void save('', { reference: form.get('reference'), signedOn: form.get('signedOn'), amount: total, installments: rows });
    }
  }}>
    <h2 className="font-semibold">Regjistro marrëveshjen e nënshkruar</h2>
    <div className="grid gap-3 sm:grid-cols-3">
      <label>Nr. ose referenca e marrëveshjes<input className="input" required name="reference" maxLength={120} /></label>
      <label>Data e nënshkrimit<input className="input" required name="signedOn" type="date" max={today} /></label>
      <label>Totali i planit (€)<input className="input" required type="number" step="0.01" min="0.01" value={total} onChange={e => setTotal(e.target.value)} /></label>
    </div>
    <p>Shëno të gjitha këstet sipas dokumentit, përfshirë pagesën e parë. Pastaj regjistro pagesat e kryera.</p>
    <details className="rounded-md bg-slate-50 p-3">
      <summary className="cursor-pointer font-medium">Çfarë të kontrolloj në dokument?</summary>
      <p className="mt-2">Sipas <a className="underline" href="https://www.atk-ks.org/pyetje-dhe-pergjigje-per-borxhet-tatimore/" target="_blank" rel="noreferrer">pyetjes 45 të ATK-së</a>, kushtet e përgjithshme përfshijnë pagesën fillestare prej së paku 20%, afatin deri në 12 muaj dhe së paku një pagesë çdo tre muaj. Kontrollo edhe dorëzimin dhe pagesën e detyrimeve të tjera në afat.</p>
      <p className="mt-2">Nëse plani i nënshkruar ndryshon, verifikoje me ATK-në. Ruaj datat dhe shumat e dokumentit.</p>
    </details>
    <div className="space-y-2">{rows.map((row, i) => <div key={i} className="grid grid-cols-2 items-end gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-[1fr_1fr_auto]">
      <label className="min-w-0">Kësti {i + 1} · Afati<input className="input" required type="date" value={row.due} min={rows[i-1]?.due || undefined} onChange={e => change(i, 'due', e.target.value)} /></label>
      <label className="min-w-0">Shuma (€)<input className="input" type="number" inputMode="decimal" step="0.01" min="0.01" required value={row.amount} onChange={e => change(i, 'amount', e.target.value)} /></label>
      {rows.length > 1 && <button className="btn-secondary" type="button" onClick={() => setRows(rows.filter((_, n) => n !== i))}>Hiq këstin {i + 1}</button>}
    </div>)}</div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <button className="btn-secondary" type="button" onClick={() => setRows([...rows, { due: '', amount: '' }])}>+ Shto këst</button>
      <span role="status">Shuma e kësteve <strong>{display(sum)}</strong>{sum !== cents(total) && ' · Kontrollo totalin'}</span>
      <button className="btn" disabled={sum === 0n || sum !== cents(total)}>Ruaj planin</button>
    </div>
  </form>;
}

function Agreement({ plan, today, businessId, save, write }: { plan: Plan; today: string; businessId: string; save: Save; write: boolean }) {
  const [pay, setPay] = useState<number>();
  const next = plan.installments.find(i => Number(i.remaining) > 0);
  return <article className="card space-y-4 text-sm" id={'plan-' + plan.id}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="break-all text-lg font-semibold">Nr. {plan.reference}</h2><p>Nënshkruar më {day(plan.signedOn)}</p></div>
      <p className={next?.overdue ? 'font-medium text-red-700' : 'font-medium'}>{next
        ? (next.overdue ? 'Afati i kaluar' : 'Afati i radhës') + ' · ' + day(next.due) + ' · ' + money(next.remaining)
        : 'Plani mbulohet nga pagesat e regjistruara. Verifiko gjendjen me ATK-në.'}</p>
    </header>
    <dl className="grid gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-3">
      {[['Totali i planit', plan.amount], ['Pagesa të regjistruara', plan.paid], ['Mbeten sipas planit', plan.remaining]].map(([title, v]) =>
        <div key={title}><dt className="text-slate-600">{title}</dt><dd className="num text-xl font-semibold">{money(v)}</dd></div>)}
    </dl>
    <div className="divide-y divide-slate-200">{plan.installments.map(i => {
      const paid = Number(i.remaining) === 0;
      return <section key={i.position} className="space-y-2 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><strong>Kësti {i.position} · {day(i.due)}</strong> · {money(i.amount)}
            <p className={paid ? 'text-green-700' : i.overdue ? 'text-red-700' : 'text-slate-600'}>
              {paid ? 'Paguar' : (i.overdue ? 'Afati ka kaluar' : i.history.length ? 'Paguar pjesërisht' : 'Në pritje') + ' · Mbeten ' + money(i.remaining)}
            </p>
          </div>
          {write && !paid && <button className="btn-secondary" onClick={() => setPay(pay === i.position ? undefined : i.position)}>{pay === i.position ? 'Mbyll' : 'Shëno pagesën'}</button>}
        </div>
        {i.history.map(p => <p key={p.id} className="break-words text-xs">{day(p.paidOn)} · {money(p.amount)} · {p.reference}{p.paidOn > i.due && ' · Pas afatit'}</p>)}
        {pay === i.position && <form className="grid items-end gap-3 sm:grid-cols-4" onSubmit={e => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          if (window.confirm('Regjistro ' + form.get('amount') + ' € te kësti ' + i.position + '?')) {
            void save('/' + plan.id + '/payments', { position: i.position, paidOn: form.get('paidOn'), amount: form.get('amount'), reference: form.get('reference') });
          }
        }}>
          <label>Data e pagesës<input className="input" type="date" required name="paidOn" max={today} defaultValue={today} /></label>
          <Amount label="Shuma" name="amount" max={i.remaining} />
          <label>Referenca e pagesës<input className="input" required name="reference" maxLength={120} /></label>
          <button className="btn">Ruaj pagesën</button>
        </form>}
      </section>;
    })}</div>
    <details className="space-y-3 border-t border-slate-200 pt-3">
      <summary className="cursor-pointer font-medium">Krahaso me pasqyrën e ATK-së ({plan.statements.length})</summary>
      <p>Përdor vetëm gjendjen për këtë marrëveshje në datën e pasqyrës. Interesi dhe gjobat shënohen veçmas për informacion dhe nuk i shtohen totalit.</p>
      {plan.statements.map(s => <div className="rounded-md bg-slate-50 p-3" key={s.asOf}>
        <strong>{day(s.asOf)} · ATK {money(s.balance)} · Sipas planit {money(s.expected)}</strong>
        <p>Diferenca (ATK − plani) {money(s.difference)}{Number(s.difference) !== 0 && ' · Kontrollo ndarjen e pagesave me ATK-në.'}</p>
        {s.interest !== null && <p>Interesi {money(s.interest)}</p>}
        {s.penalties !== null && <p>Gjobat {money(s.penalties)}</p>}
      </div>)}
      {write && <form className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={e => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (window.confirm('Ruaj gjendjen e kësaj marrëveshjeje sipas pasqyrës?')) {
          void save('/' + plan.id + '/statements', { asOf: f.get('asOf'), balance: f.get('balance'), interest: f.get('interest') || null, penalties: f.get('penalties') || null });
        }
      }}>
        <label>Data e pasqyrës<input className="input" name="asOf" type="date" min={plan.signedOn} max={today} required /></label>
        <Amount label="Gjendja në ATK" name="balance" />
        <Amount label="Interesi, opsional" name="interest" optional />
        <Amount label="Gjobat, opsionale" name="penalties" optional />
        <button className="btn">Ruaj pasqyrën</button>
      </form>}
    </details>
    <Attachments compact businessId={businessId} entity="declaration" entityId={plan.id} title="Marrëveshja, pasqyrat dhe dëshmitë e pagesave" />
  </article>;
}

export default function AgreementsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const can = useCan();
  return <Register key={businessId} businessId={businessId} write={can('journal.post')} />;
}

function Register({ businessId, write }: { businessId: string; write: boolean }) {
  const base = '/businesses/' + businessId + '/agreements';
  const [data, setData] = useState<Data>();
  const [version, setVersion] = useState(0);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const control = new AbortController();
    api<Data>(base, { signal: control.signal, cache: 'no-store' }).then(r => {
      if (!control.signal.aborted) setData(r);
    }).catch(e => { if (!control.signal.aborted) setError(e.message); });
    return () => control.abort();
  }, [base, version]);
  useEffect(() => {
    if (data && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [data]);
  async function save(path: string, json: object) {
    setBusy(true);
    setError('');
    try {
      await api(base + path, { method: 'POST', json });
      setCreating(false);
      setData(undefined);
      setVersion(n => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <main className="space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">Marrëveshjet me ATK</h1>
      {write && data && <button disabled={busy} className="btn" onClick={() => setCreating(!creating)}>{creating ? 'Mbyll' : '+ Regjistro marrëveshje'}</button>}
    </header>
    <div className="space-y-2 text-sm text-slate-600">
      <p>Kopjo planin e miratuar nga ATK-ja. Këtu mbahen shënime për pagesat e kryera. Nuk bëhet pagesë, postim në ditar ose konfirmim i mbylljes së borxhit.</p>
      <p><Link className="underline" href={'/b/' + businessId + '/declarations'}>Kontrollo edhe detyrimet e rregullta</Link> · <a className="underline" href="https://www.atk-ks.org/pyetje-dhe-pergjigje-per-borxhet-tatimore/" target="_blank" rel="noreferrer">Udhëzimet e ATK-së për borxhet</a></p>
    </div>
    {error && <p className="sticky top-2 z-10 rounded bg-red-50 p-3 text-sm text-red-800" role="alert">{error} {!data && <button className="underline" onClick={() => { setError(''); setVersion(n => n + 1); }}>Provo përsëri</button>}</p>}
    {!data && !error && <p role="status">Po ngarkohet plani…</p>}
    {data && <fieldset disabled={busy} className="min-w-0 space-y-4">
      {creating && <NewPlan today={data.today} save={save} />}
      {!creating && !data.plans.length && <p className="card text-sm">Nuk ka marrëveshje të regjistruara për këtë biznes.</p>}
      {data.plans.map(plan => <Agreement key={plan.id} businessId={businessId} plan={plan} today={data.today} write={write} save={save} />)}
    </fieldset>}
  </main>;
}
