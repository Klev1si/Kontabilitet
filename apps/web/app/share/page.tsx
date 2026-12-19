'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, type Business, type Me } from '@/lib/api';
import { TopBar } from '@/components/top-bar';

type Kind = 'purchase_invoice' | 'sales_invoice' | 'bank_statement' | 'payroll' | 'contract' | 'other';
const KINDS: [Kind, string][] = [
  ['purchase_invoice', 'Faturë blerjeje'], ['sales_invoice', 'Faturë shitjeje'], ['bank_statement', 'Ekstrakt bankar'],
  ['payroll', 'Paga / punonjës'], ['contract', 'Kontratë'], ['other', 'Tjetër'],
];
const LAST = 'kontabilist.share.business';
const ymNow = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date()).slice(0, 7);
const size = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Skedarët që erdhën me "Ndaj" nga telefoni (i ruajti puna e faqes në /sw.js). */
async function sharedFiles(): Promise<{ files: File[]; note: string }> {
  if (!('caches' in window)) return { files: [], note: '' };
  const cache = await caches.open('kontabilist-share');
  const files: File[] = [];
  let note = '';
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    if (!res) continue;
    if (new URL(req.url).pathname === '/share/note') note = await res.text();
    else files.push(new File([await res.blob()], decodeURIComponent(res.headers.get('X-File-Name') ?? 'dokument'), { type: res.headers.get('Content-Type') ?? '' }));
  }
  return { files, note };
}
const clearShared = () => ('caches' in window ? caches.delete('kontabilist-share').catch(() => false) : Promise.resolve(false));

type Uploaded = { id: string; fileName: string };

/** Dërgo dokument nga telefoni: "Ndaj" nga galeria/emaili/skaneri, ose foto direkt me kamerën. */
export default function SharePage() {
  const [me, setMe] = useState<Me>();
  const [businesses, setBusinesses] = useState<Business[]>();
  const [businessId, setBusinessId] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [kind, setKind] = useState<Kind>('purchase_invoice');
  const [period, setPeriod] = useState(ymNow());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<Uploaded[]>();
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('shared') === 'error') setError('Skedarët e ndarë nuk u pranuan. Zgjidhini këtu.');
    Promise.all([api<Me>('/auth/me'), api<Business[]>('/businesses')]).then(([m, list]) => {
      setMe(m);
      const ok = list.filter((b) => b.access?.permissions.includes('documents.upload'));
      setBusinesses(ok);
      const last = localStorage.getItem(LAST);
      setBusinessId(ok.find((b) => b.id === last)?.id ?? (ok.length === 1 ? ok[0].id : ''));
    }, (e) => setError(e.message));
    sharedFiles().then(({ files: f, note: n }) => {
      if (f.length) setFiles(f);
      if (n) setNote(n);
    }, () => undefined);
  }, []);

  const business = businesses?.find((b) => b.id === businessId);
  const canRecord = business?.access?.permissions.includes('invoices.create');

  async function submit() {
    if (!businessId) return;
    setBusy(true);
    setError(undefined);
    const out: Uploaded[] = [];
    try {
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        fd.append('kind', kind);
        if (period) fd.append('period', period);
        if (note.trim()) fd.append('note', note.trim().slice(0, 500));
        out.push(await api<Uploaded>(`/businesses/${businessId}/client-documents`, { method: 'POST', body: fd }));
      }
      localStorage.setItem(LAST, businessId);
      await clearShared();
      setDone(out);
      setFiles([]);
    } catch (e) {
      setError(`${out.length ? `U dërguan ${out.length}; ` : ''}"${files[out.length]?.name}": ${(e as Error).message}`);
      setFiles(files.slice(out.length));
      if (out.length) setDone(out);
    } finally {
      setBusy(false);
    }
  }

  const add = (list: FileList | null) => list && setFiles((fs) => [...fs, ...Array.from(list)].slice(0, 10));

  return (
    <div className="min-h-screen bg-slate-50">
      <TopBar me={me} title="Dërgo dokument" />
      <main className="mx-auto max-w-xl space-y-4 p-4 sm:p-6">
        {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        {done && done.length > 0 && (
          <div className="card space-y-2 border-emerald-200 bg-emerald-50/50">
            <p className="font-medium text-emerald-800">{done.length === 1 ? 'Dokumenti u dërgua' : `U dërguan ${done.length} dokumente`} te {business?.name}.</p>
            <ul className="space-y-1 text-sm">
              {done.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2">
                  <span className="truncate">{d.fileName}</span>
                  {canRecord && kind === 'purchase_invoice' && (
                    <Link className="ml-auto text-blue-700 hover:underline" href={`/b/${businessId}/invoices/new?kind=purchase&document=${d.id}`}>Regjistro faturën →</Link>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex gap-4 text-sm">
              <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/documents`}>Te Dokumentet</Link>
              <button className="text-blue-700 hover:underline" onClick={() => setDone(undefined)}>Dërgo tjetër</button>
            </div>
          </div>
        )}

        {!done && (
          <div className="card space-y-4">
            <div>
              <label className="label" htmlFor="s-biz">Biznesi</label>
              {businesses && businesses.length === 0
                ? <p className="text-sm text-slate-600">Nuk keni biznes ku mund të dërgoni dokumente.</p>
                : (
                  <select id="s-biz" className="input" value={businessId} onChange={(e) => setBusinessId(e.target.value)}>
                    <option value="">Zgjidh…</option>
                    {businesses?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Fotografo dokumentin" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
              <input ref={picker} type="file" multiple accept="application/pdf,image/*" className="hidden" aria-label="Zgjidh skedarët" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
              <button type="button" className="flex flex-col items-center gap-1 rounded-md border-2 border-dashed border-slate-300 p-4 text-sm text-slate-700 hover:border-blue-400" onClick={() => camera.current?.click()}>
                <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden><path d="M4 8h3l2-3h6l2 3h3v11H4z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><circle cx="12" cy="13" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                Fotografo
              </button>
              <button type="button" className="flex flex-col items-center gap-1 rounded-md border-2 border-dashed border-slate-300 p-4 text-sm text-slate-700 hover:border-blue-400" onClick={() => picker.current?.click()}>
                <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden><path d="M6 3h8l4 4v14H6z M14 3v4h4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
                PDF ose foto
              </button>
            </div>

            {files.length > 0 && (
              <ul className="space-y-2">
                {files.map((f, i) => (
                  <li key={i} className="flex items-center gap-3 rounded-md border border-slate-200 bg-white p-2 text-sm">
                    <Thumb file={f} />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <span className="text-xs text-slate-500">{size(f.size)}</span>
                    <button className="text-xs text-red-700 hover:underline" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Hiq</button>
                  </li>
                ))}
              </ul>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="s-kind">Lloji</label>
                <select id="s-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                  {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="s-period">Muaji</label>
                <input id="s-period" type="month" className="input" value={period} onChange={(e) => setPeriod(e.target.value)} />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="s-note">Shënim (opsional)</label>
              <input id="s-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="p.sh. e paguar me kesh" />
            </div>
            <button className="btn w-full" disabled={busy || !businessId || !files.length} onClick={submit}>
              {busy ? 'Duke dërguar…' : files.length > 1 ? `Dërgo ${files.length} dokumente` : 'Dërgo te zyra'}
            </button>
            <p className="text-xs text-slate-500">
              Nga telefoni: në galeri, email ose aplikacionin e skanimit shtypni <b>Ndaj</b> dhe zgjidhni <b>KM Kontabiliteti</b> (pasi ta keni instaluar aplikacionin).
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

function Thumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file.type.startsWith('image/')) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt="" className="h-10 w-10 rounded object-cover" /> : <span className="flex h-10 w-10 items-center justify-center rounded bg-red-50 text-[10px] font-semibold text-red-700">PDF</span>;
}
