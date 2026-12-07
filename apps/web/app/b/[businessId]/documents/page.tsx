'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useCan } from '@/components/business-context';
import { api } from '@/lib/api';
import { useQueryParams } from '../reports/shell';

type Kind = 'purchase_invoice' | 'sales_invoice' | 'bank_statement' | 'payroll' | 'contract' | 'other';
type Request = {
  id: string; title: string; kind: Kind; period: string | null; dueDate: string | null; note: string | null; status: 'open' | 'fulfilled' | 'cancelled';
  createdAt: string; createdBy: string; documents: number; overdue: boolean;
};
type Doc = {
  id: string; kind: Kind; period: string | null; note: string | null; status: 'new' | 'processed' | 'rejected' | 'withdrawn';
  fileName: string; mimeType: string; size: number; createdAt: string; uploadedById: string; uploadedBy: string;
  requestId: string | null; requestTitle: string | null; processedAt: string | null; processedBy: string | null; response: string | null;
  linkedEntity: string | null; linkedEntityId: string | null; linkedLabel: string | null;
};

const KIND_LABEL: Record<Kind, string> = {
  purchase_invoice: 'Faturë blerjeje', sales_invoice: 'Faturë shitjeje', bank_statement: 'Ekstrakt bankar',
  payroll: 'Paga / punonjës', contract: 'Kontratë', other: 'Tjetër',
};
const STATUS: Record<Doc['status'], [string, string]> = {
  new: ['E re', 'bg-amber-100 text-amber-800'], processed: ['E përpunuar', 'bg-emerald-100 text-emerald-800'],
  rejected: ['E refuzuar', 'bg-red-100 text-red-800'], withdrawn: ['E tërhequr', 'bg-slate-100 text-slate-600'],
};
const TABS = [['new', 'Të reja'], ['processed', 'Të përpunuara'], ['rejected', 'Të refuzuara'], ['all', 'Të gjitha'], ['requests', 'Kërkesat']] as const;
const MONTHS = ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'];
const monthLabel = (d: string | null) => (d ? `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '');
const date = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)).replace(/\//g, '.').replace(',', '');
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);
const ymNow = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date()).slice(0, 7);
const ymPrev = () => { const [y, m] = ymNow().split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const LINKS: Record<string, (b: string, id: string) => string> = {
  invoice: (b, id) => `/b/${b}/invoices/${id}`, credit_note: (b, id) => `/b/${b}/credit-notes/${id}`, cash_document: (b, id) => `/b/${b}/cash/${id}`,
  asset: (b, id) => `/b/${b}/assets/${id}`, customs: (b, id) => `/b/${b}/imports`,
};

function Documents() {
  const { businessId } = useParams<{ businessId: string }>();
  const can = useCan();
  const manage = can('documents.manage');
  const [q, setQ] = useQueryParams({ tab: '' });
  const tab = q.tab || (manage ? 'new' : 'requests');
  const [requests, setRequests] = useState<Request[]>();
  const [docs, setDocs] = useState<Doc[]>();
  const [me, setMe] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [uploadFor, setUploadFor] = useState<Request | null>();
  const base = `/businesses/${businessId}`;

  const load = () => {
    api<Request[]>(`${base}/document-requests`).then(setRequests, (e) => setError(e.message));
    const status = tab === 'all' || tab === 'requests' ? '' : `?status=${tab}`;
    api<Doc[]>(`${base}/client-documents${status}`).then(setDocs, (e) => setError(e.message));
  };
  useEffect(() => { load(); }, [businessId, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api<{ id: string }>('/auth/me').then((m) => setMe(m.id), () => undefined); }, []);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setError(undefined);
    setNotice(undefined);
    try {
      await fn();
      if (done) setNotice(done);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const open = requests?.filter((r) => r.status === 'open') ?? [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Dokumentet</h1>
          <p className="text-sm text-slate-600">
            {manage
              ? 'Faturat, ekstraktet dhe dokumentet që ngarkon klienti, dhe ato që zyra ia kërkon. Çdo dokument regjistrohet ose refuzohet me arsye.'
              : 'Ngarkoni faturat e blerjes, ekstraktet bankare dhe dokumentet e tjera për zyrën e kontabilitetit. Mund të bëni foto me telefon.'}
          </p>
        </div>
        <button className="btn" onClick={() => setUploadFor(null)}>Ngarko dokument</button>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

      {uploadFor !== undefined && (
        <UploadCard base={base} request={uploadFor} onClose={() => setUploadFor(undefined)}
          onDone={(n) => { setUploadFor(undefined); setNotice(`U ngarkua ${n === 1 ? '1 dokument' : `${n} dokumente`}. Zyra e kontabilitetit njoftohet në panel.`); load(); }} />
      )}

      {open.length > 0 && tab !== 'requests' && (
        <div className="card space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">{manage ? 'Kërkesat e hapura ndaj klientit' : 'Dokumentet që pret zyra e kontabilitetit'}</h2>
            <button className="text-sm text-blue-700 hover:underline" onClick={() => setQ({ tab: 'requests' })}>Të gjitha kërkesat</button>
          </div>
          <RequestList list={open.slice(0, 6)} manage={manage} onUpload={setUploadFor} act={act} base={base} />
        </div>
      )}

      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {TABS.map(([k, label]) => (
          <button key={k} onClick={() => setQ({ tab: k })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === k ? 'border-blue-700 font-medium text-blue-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
            {label}{k === 'requests' && open.length > 0 && <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">{open.length}</span>}
          </button>
        ))}
      </div>

      {tab === 'requests'
        ? <RequestsTab base={base} requests={requests} manage={manage} onUpload={setUploadFor} act={act} />
        : <DocList docs={docs} manage={manage} me={me} businessId={businessId} base={base} act={act} tab={tab} />}
    </div>
  );
}

type Act = (fn: () => Promise<unknown>, done?: string) => Promise<void>;

function RequestList({ list, manage, onUpload, act, base }: { list: Request[]; manage: boolean; onUpload: (r: Request) => void; act: Act; base: string }) {
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {list.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <div className="min-w-0 flex-1">
            <div className={`font-medium ${r.status === 'cancelled' ? 'text-slate-400 line-through' : ''}`}>{r.title}</div>
            <div className="text-xs text-slate-500">
              {KIND_LABEL[r.kind]}{r.period && ` · ${monthLabel(r.period)}`}
              {r.dueDate && <span className={r.overdue ? 'font-medium text-red-700' : ''}> · afati {date(r.dueDate)}{r.overdue && ' (ka kaluar)'}</span>}
              {r.documents > 0 && ` · ${r.documents} ${r.documents === 1 ? 'dokument' : 'dokumente'}`}
              {r.note && ` · ${r.note}`}
            </div>
          </div>
          {r.status === 'fulfilled' && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">E plotësuar</span>}
          {r.status === 'cancelled' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">E anuluar</span>}
          {r.status === 'open' && <button className="btn-secondary" onClick={() => onUpload(r)}>Ngarko</button>}
          {manage && r.status === 'open' && (
            <>
              <button className="text-xs text-emerald-700 hover:underline" onClick={() => act(() => api(`${base}/document-requests/${r.id}/fulfill`, { method: 'POST' }))}>Shëno të marrë</button>
              <button className="text-xs text-red-700 hover:underline" onClick={() => confirm(`Të anulohet kërkesa "${r.title}"?`) && act(() => api(`${base}/document-requests/${r.id}/cancel`, { method: 'POST' }))}>Anulo</button>
            </>
          )}
          {manage && r.status === 'fulfilled' && (
            <button className="text-xs text-slate-600 hover:underline" onClick={() => act(() => api(`${base}/document-requests/${r.id}/reopen`, { method: 'POST' }))}>Rihap</button>
          )}
        </li>
      ))}
    </ul>
  );
}

function RequestsTab({ base, requests, manage, onUpload, act }: { base: string; requests?: Request[]; manage: boolean; onUpload: (r: Request) => void; act: Act }) {
  const [form, setForm] = useState({ title: '', kind: 'other' as Kind, period: '', dueDate: '', note: '' });
  const [period, setPeriod] = useState(ymPrev());
  const [showNew, setShowNew] = useState(false);
  return (
    <div className="space-y-4">
      {manage && (
        <div className="card space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="label" htmlFor="m-period">Kërkesat e muajit</label>
              <input id="m-period" type="month" className="input w-44" value={period} onChange={(e) => setPeriod(e.target.value)} />
            </div>
            <button className="btn" disabled={!period} onClick={() => act(async () => {
              const r = await api<unknown[]>(`${base}/document-requests/monthly`, { method: 'POST', json: { period } });
              if (!r.length) throw new Error(`Kërkesat për ${monthLabel(`${period}-01`)} janë krijuar tashmë`);
            }, `U krijuan kërkesat për ${monthLabel(`${period}-01`)} dhe klienti u njoftua me email.`)}>Krijo kërkesat e muajit</button>
            <button className="btn-secondary" onClick={() => setShowNew((v) => !v)}>Kërkesë e re</button>
            <p className="basis-full text-xs text-slate-500">Ekstrakti i çdo llogarie bankare, faturat e blerjes dhe ndryshimet në paga (kur ka punonjës), me afat më 5 të muajit pasues.</p>
          </div>
          {showNew && (
            <form className="grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2" onSubmit={(e) => {
              e.preventDefault();
              act(() => api(`${base}/document-requests`, { method: 'POST', json: { ...form, period: form.period || null, dueDate: form.dueDate || null } }), 'Kërkesa u dërgua te klienti.')
                .then(() => { setShowNew(false); setForm({ title: '', kind: 'other', period: '', dueDate: '', note: '' }); });
            }}>
              <div className="sm:col-span-2"><label className="label" htmlFor="r-title">Çfarë dokumenti kërkohet</label>
                <input id="r-title" className="input" required minLength={3} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="p.sh. Kontrata e qirasë për dyqanin e ri" /></div>
              <div><label className="label" htmlFor="r-kind">Lloji</label>
                <select id="r-kind" className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Kind })}>
                  {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="label" htmlFor="r-period">Muaji</label><input id="r-period" type="month" className="input" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} /></div>
                <div><label className="label" htmlFor="r-due">Afati</label><input id="r-due" type="date" className="input" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></div>
              </div>
              <div className="sm:col-span-2"><label className="label" htmlFor="r-note">Shënim për klientin</label>
                <input id="r-note" className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
              <div><button className="btn">Dërgo kërkesën</button></div>
            </form>
          )}
        </div>
      )}
      <div className="card">
        {!requests ? <p className="text-sm text-slate-500">Duke u ngarkuar…</p>
          : requests.length === 0 ? <p className="text-sm text-slate-500">{manage ? 'Asnjë kërkesë ende. Krijoni kërkesat e muajit me një klik.' : 'Zyra nuk ka kërkuar ende dokumente.'}</p>
            : <RequestList list={requests} manage={manage} onUpload={onUpload} act={act} base={base} />}
      </div>
    </div>
  );
}

function UploadCard({ base, request, onClose, onDone }: { base: string; request: Request | null; onClose: () => void; onDone: (n: number) => void }) {
  const [kind, setKind] = useState<Kind>(request?.kind ?? 'purchase_invoice');
  const [period, setPeriod] = useState(request?.period?.slice(0, 7) ?? ymNow());
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    let n = 0;
    try {
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        if (request) fd.append('requestId', request.id);
        else { fd.append('kind', kind); if (period) fd.append('period', period); }
        if (note) fd.append('note', note);
        await api(`${base}/client-documents`, { method: 'POST', body: fd });
        n++;
      }
      onDone(n);
    } catch (e) {
      setError(`${n ? `U ngarkuan ${n}; ` : ''}"${files[n]?.name}": ${(e as Error).message}`);
      setFiles(files.slice(n));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-3 border-blue-200">
      <div className="flex items-center justify-between">
        <h2 className="font-medium">{request ? `Ngarko: ${request.title}` : 'Ngarko dokument'}</h2>
        <button className="text-sm text-slate-500 hover:underline" onClick={onClose}>Mbyll</button>
      </div>
      {!request && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="u-kind">Lloji</label>
            <select id="u-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select></div>
          <div><label className="label" htmlFor="u-period">Muaji</label>
            <input id="u-period" type="month" className="input" value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
        </div>
      )}
      <div><label className="label" htmlFor="u-note">Shënim (opsional)</label>
        <input id="u-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="p.sh. e paguar me kesh" /></div>
      <div>
        <input ref={input} type="file" multiple className="hidden" accept="application/pdf,image/*,.xlsx,.xls,.csv,.xml,.docx"
          onChange={(e) => { setFiles([...files, ...Array.from(e.target.files ?? [])]); e.target.value = ''; }} />
        <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Fotografo dokumentin"
          onChange={(e) => { setFiles([...files, ...Array.from(e.target.files ?? [])]); e.target.value = ''; }} />
        <div className="flex gap-2">
          <button type="button" className="flex-1 rounded-md border-2 border-dashed border-slate-300 p-5 text-sm text-slate-600 hover:border-blue-400 hover:text-blue-800"
            onClick={() => input.current?.click()}>
            Zgjidh skedarët · PDF, foto, Excel deri në 20 MB
          </button>
          <button type="button" className="rounded-md border-2 border-dashed border-slate-300 px-5 text-sm text-slate-600 hover:border-blue-400 hover:text-blue-800"
            onClick={() => camera.current?.click()}>
            Fotografo
          </button>
        </div>
        {files.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {files.map((f, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="truncate">{f.name}</span><span className="text-xs text-slate-500">{size(f.size)}</span>
                <button className="ml-auto text-xs text-red-700 hover:underline" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Hiq</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button className="btn" disabled={busy || !files.length} onClick={submit}>{busy ? 'Duke ngarkuar…' : `Ngarko${files.length > 1 ? ` (${files.length})` : ''}`}</button>
    </div>
  );
}

function DocList({ docs, manage, me, businessId, base, act, tab }: { docs?: Doc[]; manage: boolean; me?: string; businessId: string; base: string; act: Act; tab: string }) {
  const [form, setForm] = useState<{ id: string; mode: 'process' | 'reject'; text: string }>();
  const can = useCan();
  if (!docs) return <p className="text-sm text-slate-500">Duke u ngarkuar…</p>;
  if (!docs.length) {
    return <div className="card text-sm text-slate-500">{tab === 'new' ? (manage ? 'Asnjë dokument i ri nga klienti.' : 'Asnjë dokument në pritje.') : 'Asnjë dokument.'}</div>;
  }
  return (
    <div className="card divide-y divide-slate-100 p-0">
      {docs.map((d) => {
        const [label, cls] = STATUS[d.status];
        const href = `/api${base}/client-documents/${d.id}/file?inline=1`;
        return (
          <div key={d.id} className="space-y-2 p-4 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className={`rounded-full px-2 py-0.5 text-xs ${cls}`}>{label}</span>
              <a className="min-w-0 truncate font-medium text-blue-700 hover:underline" href={href} target="_blank" rel="noreferrer">{d.fileName}</a>
              <span className="text-xs text-slate-500">{size(d.size)}</span>
              <span className="flex-1" />
              {manage && d.status === 'new' && (
                <>
                  {d.kind === 'purchase_invoice' && can('invoices.create') && (
                    <Link className="btn" href={`/b/${businessId}/invoices/new?kind=purchase&document=${d.id}`}>Regjistro si faturë blerjeje</Link>
                  )}
                  <button className="btn-secondary" onClick={() => setForm({ id: d.id, mode: 'process', text: '' })}>Shëno të përpunuar</button>
                  <button className="text-xs text-red-700 hover:underline" onClick={() => setForm({ id: d.id, mode: 'reject', text: '' })}>Refuzo</button>
                </>
              )}
              {d.status === 'new' && d.uploadedById === me && (
                <button className="text-xs text-slate-600 hover:underline" onClick={() => confirm(`Të tërhiqet "${d.fileName}"?`) && act(() => api(`${base}/client-documents/${d.id}/withdraw`, { method: 'POST' }), 'Dokumenti u tërhoq.')}>Tërhiq</button>
              )}
            </div>
            <div className="text-xs text-slate-500">
              {KIND_LABEL[d.kind]}{d.period && ` · ${monthLabel(d.period)}`} · ngarkuar nga {d.uploadedBy}, {when(d.createdAt)}
              {d.requestTitle && <> · për kërkesën “{d.requestTitle}”</>}
            </div>
            {d.note && <p className="text-slate-700">“{d.note}”</p>}
            {d.status !== 'new' && d.processedAt && (
              <p className={d.status === 'rejected' ? 'text-red-700' : 'text-slate-600'}>
                {d.status === 'processed' ? 'Përpunoi' : d.status === 'rejected' ? 'Refuzoi' : 'Tërhoqi'} {d.processedBy}, {when(d.processedAt)}
                {d.linkedLabel && d.linkedEntity && d.linkedEntityId && (
                  <> · {LINKS[d.linkedEntity]
                    ? <Link className="text-blue-700 hover:underline" href={LINKS[d.linkedEntity](businessId, d.linkedEntityId)}>{d.linkedLabel}</Link>
                    : d.linkedLabel}</>
                )}
                {d.response && <>: {d.response}</>}
              </p>
            )}
            {form?.id === d.id && (
              <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
                e.preventDefault();
                const p = form.mode === 'reject'
                  ? api(`${base}/client-documents/${d.id}/reject`, { method: 'POST', json: { reason: form.text } })
                  : api(`${base}/client-documents/${d.id}/process`, { method: 'POST', json: { note: form.text || null } });
                act(() => p, form.mode === 'reject' ? 'Dokumenti u refuzua; klienti e sheh arsyen.' : 'Dokumenti u shënua i përpunuar.').then(() => setForm(undefined));
              }}>
                <div className="min-w-64 flex-1">
                  <label className="label" htmlFor={`t-${d.id}`}>{form.mode === 'reject' ? 'Arsyeja (e sheh klienti)' : 'Shënim (opsional)'}</label>
                  <input id={`t-${d.id}`} className="input" autoFocus required={form.mode === 'reject'} minLength={form.mode === 'reject' ? 3 : 0}
                    value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })}
                    placeholder={form.mode === 'reject' ? 'p.sh. Fatura nuk lexohet, ju lutem ngarkoni origjinalin' : 'p.sh. Regjistruar te arka'} />
                </div>
                <button className={form.mode === 'reject' ? 'btn bg-red-700 hover:bg-red-800' : 'btn'}>{form.mode === 'reject' ? 'Refuzo' : 'Ruaj'}</button>
                <button type="button" className="btn-secondary" onClick={() => setForm(undefined)}>Anulo</button>
              </form>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function DocumentsPage() {
  return <Suspense><Documents /></Suspense>;
}
