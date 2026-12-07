'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ProjectSelect, useProjects } from '@/components/project-select';
import { api, eur, type Account, type EntrySummary } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

type Line = { accountId: string; debit: string; credit: string; memo: string; projectId: string };
type EntryDetail = EntrySummary & {
  lines: { id: string; accountCode: string; accountName: string; debit: string; credit: string; memo: string | null }[];
};

const emptyLine = (): Line => ({ accountId: '', debit: '', credit: '', memo: '', projectId: '' });
const today = () => new Date().toISOString().slice(0, 10);
const cents = (v: string) => Math.round(Number(v || 0) * 100);

/** Regjistrimet që vijnë nga një dokument korrigjohen te dokumenti, jo me storno këtu. */
const LOCKED: Record<string, string> = {
  invoice: 'Nga një faturë: anulimi bëhet te fatura.',
  customs: 'Nga një deklaratë doganore: anulimi bëhet te Importi.',
  bank: 'Nga banka: hiqe përputhjen te Banka.',
  cash: 'Nga një mandat: anulimi bëhet te Arka.',
  opening: 'Gjendja fillestare: ndryshohet duke e rihapur te Gjendja fillestare.',
  closing: 'Mbyllja e vitit: stornohet duke e rihapur vitin te Periudhat.',
  fiscal: 'Nga një kupon fiskal: anulohet te Fiskalizimi.',
  payroll: 'Nga një listëpagesë: anulohet te Pagat.',
  inventory: 'Nga një dokument magazine: anulohet te Inventari ose me faturën/kuponin.',
};

export default function JournalPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entries, setEntries] = useState<EntrySummary[]>([]);
  const [open, setOpen] = useState<EntryDetail>();
  const [error, setError] = useState<string>();
  const [showForm, setShowForm] = useState(false);

  const [date, setDate] = useState(today());
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<Line[]>([emptyLine(), emptyLine()]);
  const [busy, setBusy] = useState(false);
  const projects = useProjects(businessId);
  const showProjects = projects.some((p) => p.status === 'active');

  const load = useCallback(async () => {
    const [a, e] = await Promise.all([
      api<Account[]>(`/businesses/${businessId}/accounts`),
      api<EntrySummary[]>(`/businesses/${businessId}/journal`),
    ]);
    setAccounts(a.filter((x) => x.isPostable && x.isActive));
    setEntries(e);
  }, [businessId]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const totals = useMemo(() => {
    const d = lines.reduce((s, l) => s + cents(l.debit), 0);
    const c = lines.reduce((s, l) => s + cents(l.credit), 0);
    return { d, c, balanced: d === c && d > 0 };
  }, [lines]);

  function setLine(i: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }

  async function save(post: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/journal`, {
        method: 'POST',
        json: {
          date,
          description,
          post,
          lines: lines
            .filter((l) => l.accountId && (l.debit || l.credit))
            .map((l) => ({ accountId: l.accountId, debit: l.debit || '0', credit: l.credit || '0', memo: l.memo || undefined, projectId: l.projectId || null })),
        },
      });
      setDescription('');
      setLines([emptyLine(), emptyLine()]);
      setShowForm(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function action(id: string, kind: 'post' | 'reverse' | 'delete') {
    setError(undefined);
    try {
      if (kind === 'delete') await api(`/businesses/${businessId}/journal/${id}`, { method: 'DELETE' });
      else await api(`/businesses/${businessId}/journal/${id}/${kind}`, { method: 'POST', json: {} });
      setOpen(undefined);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function toggle(id: string) {
    if (open?.id === id) return setOpen(undefined);
    setOpen(await api<EntryDetail>(`/businesses/${businessId}/journal/${id}`));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Regjistrimet kontabël</h1>
        {can('journal.create') && (
          <button className="btn" onClick={() => setShowForm((s) => !s)}>{showForm ? 'Mbyll' : 'Regjistrim i ri'}</button>
        )}
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {showForm && (
        <div className="card space-y-4">
          <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
            <div>
              <label className="label" htmlFor="date">Data</label>
              <input className="input" id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="desc">Përshkrimi</label>
              <input className="input" id="desc" value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </div>
          <table className="table">
            <thead>
              <tr><th>Llogaria</th><th className="w-36 num">Debi</th><th className="w-36 num">Kredi</th>{showProjects && <th className="w-44">Projekti</th>}<th>Shënim</th><th className="w-10" /></tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    <select className="input" value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })} aria-label={`Llogaria e rreshtit ${i + 1}`}>
                      <option value="">Zgjidh llogarinë…</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>{a.code} · {a.name}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input className="input num" inputMode="decimal" value={l.debit} aria-label={`Debi rreshti ${i + 1}`}
                      onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} />
                  </td>
                  <td>
                    <input className="input num" inputMode="decimal" value={l.credit} aria-label={`Kredi rreshti ${i + 1}`}
                      onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} />
                  </td>
                  {showProjects && <td><ProjectSelect projects={projects} value={l.projectId} onChange={(projectId) => setLine(i, { projectId })} label={`Projekti i rreshtit ${i + 1}`} /></td>}
                  <td><input className="input" value={l.memo} onChange={(e) => setLine(i, { memo: e.target.value })} aria-label={`Shënim rreshti ${i + 1}`} /></td>
                  <td>
                    {lines.length > 2 && (
                      <button className="text-slate-400 hover:text-red-600" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label="Hiq rreshtin">✕</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="px-3 py-2">
                  <button className="btn-secondary" onClick={() => setLines((ls) => [...ls, emptyLine()])}>+ Rresht</button>
                </td>
                <td className="num px-3 py-2">{eur(totals.d / 100)}</td>
                <td className="num px-3 py-2">{eur(totals.c / 100)}</td>
                <td colSpan={2} className={`px-3 py-2 text-sm ${totals.balanced ? 'text-green-700' : 'text-amber-700'}`}>
                  {totals.balanced ? 'I balancuar' : `Diferenca: ${eur(Math.abs(totals.d - totals.c) / 100)}`}
                </td>
              </tr>
            </tfoot>
          </table>
          <div className="flex gap-3">
            {can('journal.post') && (
              <button className="btn" disabled={busy || !totals.balanced || !description} onClick={() => save(true)}>Posto</button>
            )}
            <button className="btn-secondary" disabled={busy || !totals.balanced || !description} onClick={() => save(false)}>Ruaj si draft</button>
          </div>
        </div>
      )}

      <div className="card p-0">
        <table className="table">
          <thead>
            <tr><th className="w-16">Nr.</th><th className="w-28">Data</th><th>Përshkrimi</th><th className="w-24">Statusi</th><th className="w-32 num">Shuma</th></tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <EntryRow key={e.id} e={e} open={open?.id === e.id ? open : undefined} onToggle={() => toggle(e.id)} onAction={action} can={can} />
            ))}
            {entries.length === 0 && (
              <tr><td colSpan={5} className="text-center text-slate-500">Nuk ka ende regjistrime.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EntryRow({
  e, open, onToggle, onAction, can,
}: {
  e: EntrySummary;
  open?: EntryDetail;
  onToggle: () => void;
  onAction: (id: string, kind: 'post' | 'reverse' | 'delete') => void;
  can: (p: string) => boolean;
}) {
  return (
    <>
      <tr className="cursor-pointer hover:bg-slate-50" onClick={onToggle}>
        <td className="tabular-nums">{e.number ?? '—'}</td>
        <td className="tabular-nums">{e.date}</td>
        <td>{e.description}</td>
        <td>
          <span className={`rounded px-2 py-0.5 text-xs ${e.status === 'posted' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>
            {e.status === 'posted' ? 'Postuar' : 'Draft'}
          </span>
        </td>
        <td className="num">{eur(e.total)}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} className="bg-slate-50">
            <table className="table">
              <tbody>
                {open.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="w-64">{l.accountCode} · {l.accountName}</td>
                    <td className="num w-32">{Number(l.debit) ? eur(l.debit) : ''}</td>
                    <td className="num w-32">{Number(l.credit) ? eur(l.credit) : ''}</td>
                    <td className="text-slate-500">{l.memo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-3 flex gap-2">
              {e.status === 'draft' && can('journal.post') && <button className="btn" onClick={() => onAction(e.id, 'post')}>Posto</button>}
              {e.status === 'draft' && can('journal.create') && <button className="btn-secondary" onClick={() => onAction(e.id, 'delete')}>Fshi draftin</button>}
              {e.status === 'posted' && !e.reversalOf && !(e.source in LOCKED) && can('journal.reverse') && (
                <button className="btn-secondary" onClick={() => onAction(e.id, 'reverse')}>Storno</button>
              )}
              {e.source in LOCKED && !e.reversalOf && <span className="self-center text-xs text-slate-500">{LOCKED[e.source]}</span>}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
