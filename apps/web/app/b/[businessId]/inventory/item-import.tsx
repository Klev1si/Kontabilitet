'use client';

import { useState } from 'react';
import { api, eur } from '@/lib/api';

type Row = {
  line: number; code: string | null; barcode: string | null; name: string | null; unit: string | null; vatRate: string | null; salePrice: string | null;
  action: 'create' | 'update' | 'same' | 'error'; error?: string; changes?: Record<string, [string | boolean | null, string | boolean | null]>;
};
type Result = { committed: boolean; summary: { create: number; update: number; same: number; error: number; columns: string[] }; rows: Row[] };

const FIELD: Record<string, string> = { code: 'Kodi', barcode: 'Barkodi', name: 'Emri', unit: 'Njësia', vatRate: 'TVSH', salePrice: 'Çmimi', active: 'Aktiv' };
const show = (k: string, v: string | boolean | null) =>
  v === null ? '—' : typeof v === 'boolean' ? (v ? 'aktiv' : 'joaktiv') : k === 'salePrice' ? `${eur(v)} €` : k === 'vatRate' ? `${v}%` : v;

/**
 * Lista e artikujve nga Excel/CSV: së pari parashikimi (çfarë krijohet, çfarë ndryshon, gabimet), pastaj ruajtja.
 * E njëjta tabelë shkarkohet me "Shkarko listën", ndryshohen çmimet në Excel dhe ngarkohet sërish.
 */
export function ItemImport({ businessId, onCancel, onDone }: { businessId: string; onCancel: () => void; onDone: (msg: string) => void }) {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function send(f: File, commit: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api<Result>(`/businesses/${businessId}/inventory/items/import${commit ? '?commit=1' : ''}`, { method: 'POST', body: fd });
      if (commit) {
        const s = r.summary;
        onDone(`U krijuan ${s.create} artikuj, u ndryshuan ${s.update}${s.error ? `; ${s.error} rreshta me gabime u anashkaluan` : ''}.`);
      } else setPreview(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const s = preview?.summary;
  const listed = preview?.rows.filter((r) => r.action !== 'same') ?? [];
  return (
    <div className="card space-y-4">
      <div>
        <h2 className="font-medium">Importo artikujt nga Excel ose CSV</h2>
        <p className="text-sm text-slate-600">
          Shtyllat njihen nga titujt: <b>Kodi</b>, <b>Barkodi</b>, <b>Emri</b>, <b>Njësia</b>, <b>TVSH</b> (18, 8 ose 0), <b>Çmimi</b> (me TVSH) dhe <b>Aktiv</b> (po/jo).
          Artikulli gjendet sipas kodit (ose barkodit kur s'ka kod): ekzistuesit ndryshojnë vetëm në fushat që janë plotësuar, të rinjtë krijohen.
          Më e lehta: <a className="text-blue-700 hover:underline" href={`/api/businesses/${businessId}/inventory/items/export.xlsx`}>shkarko listën aktuale</a>, ndrysho në Excel dhe ngarkoje.
        </p>
        <p className="mt-1 text-xs text-slate-500">Në Excel ruaj barkodet si tekst, që të mos humbin zerot në fillim.</p>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <input type="file" aria-label="Skedari i artikujve" accept=".xlsx,.csv,.txt" className="text-sm"
          onChange={(e) => { const f = e.target.files?.[0]; setFile(f); setPreview(undefined); if (f) send(f, false); }} />
        <button className="btn-secondary" onClick={onCancel}>Mbyll</button>
      </div>
      {busy && !preview && <p className="text-sm text-slate-500">Duke lexuar skedarin…</p>}
      {s && file && (
        <>
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="rounded bg-green-100 px-2 py-0.5 text-green-800">{s.create} të rinj</span>
            <span className="rounded bg-blue-100 px-2 py-0.5 text-blue-800">{s.update} ndryshime</span>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">{s.same} pa ndryshim</span>
            {s.error > 0 && <span className="rounded bg-red-100 px-2 py-0.5 text-red-800">{s.error} me gabime (anashkalohen)</span>}
            <span className="text-slate-500">Shtyllat e njohura: {s.columns.map((c) => FIELD[c] ?? c).join(', ')}</span>
          </div>
          {listed.length > 0 && (
            <div className="max-h-96 overflow-auto rounded border border-slate-200">
              <table className="table">
                <thead className="sticky top-0 bg-white"><tr><th className="w-16">Rreshti</th><th className="w-24">Veprimi</th><th>Kodi · Emri</th><th>Çfarë</th></tr></thead>
                <tbody>
                  {listed.slice(0, 500).map((r) => (
                    <tr key={r.line} className={r.action === 'error' ? 'bg-red-50' : ''}>
                      <td className="tabular-nums text-slate-500">{r.line}</td>
                      <td>{r.action === 'create' ? 'I ri' : r.action === 'update' ? 'Ndryshim' : 'Gabim'}</td>
                      <td>{r.code}{r.name && ` · ${r.name}`}</td>
                      <td className="text-sm">
                        {r.action === 'error' && <span className="text-red-700">{r.error}</span>}
                        {r.action === 'create' && <span className="text-slate-600">{[r.barcode, r.salePrice && `${eur(r.salePrice)} €`, r.vatRate && `TVSH ${r.vatRate}%`, r.unit].filter(Boolean).join(' · ')}</span>}
                        {r.changes && Object.entries(r.changes).map(([k, [a, b]]) => (
                          <div key={k}>{FIELD[k] ?? k}: <span className="text-slate-500 line-through">{show(k, a)}</span> → <b>{show(k, b)}</b></div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {listed.length > 500 && <p className="p-2 text-xs text-slate-500">… dhe {listed.length - 500} të tjerë</p>}
            </div>
          )}
          <button className="btn" disabled={busy || s.create + s.update === 0} onClick={() => send(file, true)}>
            {busy ? 'Duke ruajtur…' : `Ruaj ${s.create + s.update} artikuj`}
          </button>
        </>
      )}
    </div>
  );
}
