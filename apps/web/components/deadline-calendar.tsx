'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useCan } from '@/components/business-context';
import { api, eur } from '@/lib/api';

export type CalendarItem = {
  key: string; kind: 'vat' | 'withholding' | 'payroll' | 'prepayment' | 'annual_return' | 'agreement' | 'request' | 'payables' | 'receivables' | 'event';
  title: string; date: string; done: boolean; overdue: boolean; daysLeft: number; amount?: string; note?: string; href: string;
  eventId?: string; remindDays?: number; repeat?: string; businessId: string; businessName: string;
};
type Event = { id: string; title: string; date: string; repeat: 'none' | 'monthly' | 'quarterly' | 'yearly'; until: string | null; note: string | null; amount: string | null; remindDays: number };

const GROUPS = {
  tax: { label: 'Tatimet', kinds: ['vat', 'withholding', 'payroll', 'prepayment', 'annual_return', 'agreement'], dot: 'bg-blue-600', chip: 'bg-blue-50 text-blue-900 border-blue-200' },
  invoices: { label: 'Faturat', kinds: ['payables', 'receivables'], dot: 'bg-slate-500', chip: 'bg-slate-50 text-slate-800 border-slate-200' },
  documents: { label: 'Dokumentet', kinds: ['request'], dot: 'bg-violet-600', chip: 'bg-violet-50 text-violet-900 border-violet-200' },
  own: { label: 'Afatet e veta', kinds: ['event'], dot: 'bg-emerald-600', chip: 'bg-emerald-50 text-emerald-900 border-emerald-200' },
} as const;
type Group = keyof typeof GROUPS;
const groupOf = (k: CalendarItem['kind']) => (Object.keys(GROUPS) as Group[]).find((g) => (GROUPS[g].kinds as readonly string[]).includes(k))!;
const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];
const DAYS = ['Hën', 'Mar', 'Mër', 'Enj', 'Pre', 'Sht', 'Die'];
const REPEAT: Record<Event['repeat'], string> = { none: 'Një herë', monthly: 'Çdo muaj', quarterly: 'Çdo tremujor', yearly: 'Çdo vit' };
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date());
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const relative = (n: number) => (n < 0 ? `kaloi ${-n} ${-n === 1 ? 'ditë' : 'ditë'} më parë` : n === 0 ? 'sot' : n === 1 ? 'nesër' : `pas ${n} ditësh`);

/** Kalendari i afateve: muaji si rrjetë ose lista e afateve të ardhshme; me `businessId` një biznes, pa të të gjitha bizneset. */
export function DeadlineCalendar({ businessId }: { businessId?: string }) {
  const can = useCan();
  const manage = !!businessId && can('calendar.manage');
  const now = today();
  const [view, setView] = useState<'month' | 'list'>(() => (typeof window !== 'undefined' && window.innerWidth < 768 ? 'list' : 'month'));
  const [month, setMonth] = useState(now.slice(0, 7));
  const [items, setItems] = useState<CalendarItem[]>();
  const [hidden, setHidden] = useState<Group[]>([]);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<Partial<Event> | null>(null);
  const [selected, setSelected] = useState<string>();

  const range = useMemo(() => {
    if (view === 'list') {
      const from = iso(new Date(Date.parse(`${now}T00:00:00Z`) - 60 * 86_400_000));
      return { from, to: iso(new Date(Date.parse(`${now}T00:00:00Z`) + 90 * 86_400_000)) };
    }
    const [y, m] = month.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1));
    const start = new Date(first.getTime() - ((first.getUTCDay() + 6) % 7) * 86_400_000);
    return { from: iso(start), to: iso(new Date(start.getTime() + 41 * 86_400_000)) };
  }, [view, month, now]);

  const load = () => {
    const base = businessId ? `/businesses/${businessId}/calendar` : '/calendar';
    api<CalendarItem[]>(`${base}?from=${range.from}&to=${range.to}`).then(setItems, (e) => setError(e.message));
  };
  useEffect(() => { setItems(undefined); load(); }, [businessId, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = (items ?? []).filter((i) => !hidden.includes(groupOf(i.kind)) && (!onlyOpen || !i.done));
  const link = (i: CalendarItem) => `/b/${i.businessId}/${i.href}`;
  const shift = (n: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`);
  };
  const toggleDone = async (i: CalendarItem) => {
    if (!i.eventId) return;
    await api(`/businesses/${i.businessId}/calendar/events/${i.eventId}/${i.done ? 'undone' : 'done'}`, { method: 'POST', json: { occurrence: i.date } }).then(load, (e) => setError(e.message));
  };
  const openEvent = async (i: CalendarItem) => {
    const list = await api<Event[]>(`/businesses/${i.businessId}/calendar/events`);
    setEditing(list.find((e) => e.id === i.eventId) ?? null);
  };

  const open = visible.filter((i) => !i.done);
  const overdue = open.filter((i) => i.overdue && i.kind !== 'payables' && i.kind !== 'receivables');
  const dayItems = (d: string) => visible.filter((i) => i.date === d);
  const days = Array.from({ length: 42 }, (_, k) => iso(new Date(Date.parse(`${range.from}T00:00:00Z`) + k * 86_400_000)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-sm">
          {(['month', 'list'] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} className={`rounded px-3 py-1 ${view === v ? 'bg-blue-700 text-white' : 'text-slate-700'}`}>{v === 'month' ? 'Muaji' : 'Lista'}</button>
          ))}
        </div>
        {view === 'month' && (
          <div className="flex items-center gap-1">
            <button className="btn-secondary px-2" aria-label="Muaji i kaluar" onClick={() => shift(-1)}>‹</button>
            <span className="w-36 text-center font-medium">{MONTHS[Number(month.slice(5, 7)) - 1]} {month.slice(0, 4)}</span>
            <button className="btn-secondary px-2" aria-label="Muaji tjetër" onClick={() => shift(1)}>›</button>
            {month !== now.slice(0, 7) && <button className="ml-1 text-sm text-blue-700 hover:underline" onClick={() => setMonth(now.slice(0, 7))}>Sot</button>}
          </div>
        )}
        <span className="flex-1" />
        {manage && <button className="btn" onClick={() => setEditing({ date: selected ?? now, repeat: 'none', remindDays: 3 })}>Afat i ri</button>}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {(Object.keys(GROUPS) as Group[]).map((g) => (
          <label key={g} className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={!hidden.includes(g)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((x) => x !== g) : [...hidden, g])} />
            <span className={`h-2 w-2 rounded-full ${GROUPS[g].dot}`} />{GROUPS[g].label}
          </label>
        ))}
        <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />Vetëm të pakryerat</label>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {overdue.length > 0 && (
        <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">
          {overdue.length === 1 ? '1 afat ka kaluar' : `${overdue.length} afate kanë kaluar`} pa u shënuar si i kryer: {overdue.slice(0, 3).map((i) => `${i.title}${businessId ? '' : ` (${i.businessName})`}`).join('; ')}{overdue.length > 3 && '…'}
        </p>
      )}

      {editing && businessId && (
        <EventForm businessId={businessId} event={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}

      {!items ? <p className="text-sm text-slate-500">Duke u ngarkuar…</p> : view === 'month' ? (
        <div className="card overflow-hidden p-0">
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-medium text-slate-600">
            {DAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {days.map((d) => {
              const list = dayItems(d);
              const out = d.slice(0, 7) !== month;
              return (
                <div key={d} onClick={() => setSelected(d)}
                  className={`min-h-28 border-b border-r border-slate-100 p-1.5 text-xs ${out ? 'bg-slate-50/60 text-slate-400' : ''} ${selected === d ? 'ring-2 ring-inset ring-blue-300' : ''}`}>
                  <div className={`mb-1 flex h-6 w-6 items-center justify-center rounded-full ${d === now ? 'bg-blue-700 font-semibold text-white' : ''}`}>{Number(d.slice(8))}</div>
                  <div className="space-y-1">
                    {list.slice(0, 4).map((i) => (
                      <Link key={i.key} href={i.kind === 'event' ? '#' : link(i)} title={`${i.title}${businessId ? '' : ` · ${i.businessName}`}${i.amount ? ` · ${eur(i.amount)} €` : ''}`}
                        onClick={(e) => { if (i.kind === 'event') { e.preventDefault(); if (businessId && manage) openEvent(i); } }}
                        className={`block truncate rounded border px-1 py-0.5 ${GROUPS[groupOf(i.kind)].chip} ${i.done ? 'line-through opacity-60' : ''} ${i.overdue && !['payables', 'receivables'].includes(i.kind) ? 'border-red-400 text-red-800' : ''}`}>
                        {i.done ? '✓ ' : ''}{i.title.replace(/^Dokument i kërkuar: /, '')}{businessId ? '' : ` · ${i.businessName}`}
                      </Link>
                    ))}
                    {list.length > 4 && <button className="text-slate-500 hover:underline" onClick={() => { setSelected(d); setView('list'); }}>+{list.length - 4} të tjera</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="card divide-y divide-slate-100 p-0">
          {visible.length === 0 && <p className="p-4 text-sm text-slate-500">Asnjë afat në 60 ditët e kaluara dhe 90 të ardhshme.</p>}
          {visible.filter((i) => !i.done || i.daysLeft >= -7).map((i) => (
            <div key={i.key + i.businessId} className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm ${i.done ? 'opacity-60' : ''}`}>
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${GROUPS[groupOf(i.kind)].dot}`} />
              <div className="w-36 shrink-0">
                <div className="font-medium">{dmy(i.date)}</div>
                <div className={`text-xs ${i.overdue && !['payables', 'receivables'].includes(i.kind) ? 'font-medium text-red-700' : 'text-slate-500'}`}>{i.done ? 'e kryer' : relative(i.daysLeft)}</div>
              </div>
              <div className="min-w-0 flex-1">
                <Link href={i.kind === 'event' ? `/b/${i.businessId}/calendar` : link(i)} className={`font-medium hover:underline ${i.done ? 'line-through' : ''}`}>{i.title}</Link>
                <div className="text-xs text-slate-500">
                  {!businessId && <>{i.businessName} · </>}
                  {[i.repeat && i.repeat !== 'none' ? REPEAT[i.repeat as Event['repeat']] : '', i.note].filter(Boolean).join(' · ')}
                </div>
              </div>
              {i.amount && <span className="tabular-nums">{eur(i.amount)} €</span>}
              {i.kind === 'event' && businessId && can('calendar.manage') && (
                <>
                  <button className="text-xs text-emerald-700 hover:underline" onClick={() => toggleDone(i)}>{i.done ? 'Rihap' : 'Shëno të kryer'}</button>
                  <button className="text-xs text-slate-600 hover:underline" onClick={() => openEvent(i)}>Ndrysho</button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-slate-500">
        Afatet ligjore llogariten nga të dhënat e biznesit dhe quhen të kryera kur deklarata shënohet si e dorëzuar. Njoftimet me email dhe kalendarin e telefonit i rregulloni te <Link className="text-blue-700 hover:underline" href="/settings">Cilësimet</Link>.
      </p>
    </div>
  );
}

function EventForm({ businessId, event, onClose, onSaved }: { businessId: string; event: Partial<Event>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    title: event.title ?? '', date: event.date ?? today(), repeat: event.repeat ?? 'none', until: event.until ?? '',
    note: event.note ?? '', amount: event.amount ?? '', remindDays: event.remindDays ?? 3,
  });
  const [error, setError] = useState<string>();
  const base = `/businesses/${businessId}/calendar/events`;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(undefined);
    const json = { ...f, until: f.repeat !== 'none' && f.until ? f.until : null, amount: f.amount || null, note: f.note || null };
    try {
      await api(event.id ? `${base}/${event.id}` : base, { method: event.id ? 'PUT' : 'POST', json });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const remove = async () => {
    if (!event.id || !confirm(`Të fshihet afati "${event.title}" me të gjitha përsëritjet?`)) return;
    await api(`${base}/${event.id}`, { method: 'DELETE' }).then(onSaved, (e) => setError(e.message));
  };
  return (
    <form onSubmit={save} className="card grid gap-3 border-blue-200 sm:grid-cols-6">
      <div className="flex items-center justify-between sm:col-span-6">
        <h2 className="font-medium">{event.id ? 'Ndrysho afatin' : 'Afat i ri'}</h2>
        <button type="button" className="text-sm text-slate-500 hover:underline" onClick={onClose}>Mbyll</button>
      </div>
      <div className="sm:col-span-3"><label className="label" htmlFor="e-title">Emri</label>
        <input id="e-title" className="input" required minLength={3} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="p.sh. Qiraja e dyqanit, Licenca e punës" /></div>
      <div className="sm:col-span-1"><label className="label" htmlFor="e-date">Data</label>
        <input id="e-date" type="date" className="input" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor="e-amount">Shuma (opsionale)</label>
        <input id="e-amount" className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(',', '.') })} placeholder="0.00" /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor="e-repeat">Përsëritja</label>
        <select id="e-repeat" className="input" value={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.value as Event['repeat'] })}>
          {Object.entries(REPEAT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select></div>
      <div className="sm:col-span-2"><label className="label" htmlFor="e-until">Deri më (opsionale)</label>
        <input id="e-until" type="date" className="input" disabled={f.repeat === 'none'} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor="e-remind">Njoftimi me email</label>
        <select id="e-remind" className="input" value={f.remindDays} onChange={(e) => setF({ ...f, remindDays: Number(e.target.value) })}>
          {[0, 1, 2, 3, 5, 7, 14, 30].map((n) => <option key={n} value={n}>{n === 0 ? 'Vetëm ditën e afatit' : `${n} ditë para dhe ditën e afatit`}</option>)}
        </select></div>
      <div className="sm:col-span-6"><label className="label" htmlFor="e-note">Shënim</label>
        <input id="e-note" className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
      {error && <p className="text-sm text-red-700 sm:col-span-6">{error}</p>}
      <div className="flex gap-2 sm:col-span-6">
        <button className="btn">Ruaj</button>
        {event.id && <button type="button" className="btn-secondary text-red-700" onClick={remove}>Fshi</button>}
      </div>
    </form>
  );
}
