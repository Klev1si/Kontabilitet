'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur, type Account, type BankField, type BankMapping, type BankPreview, type BankStatement } from '@/lib/api';

const FIELDS: { key: Exclude<BankField, 'description'>; label: string }[] = [
  { key: 'date', label: 'Data *' },
  { key: 'amount', label: 'Shuma (me shenjë)' },
  { key: 'debit', label: 'Debi (dalje)' },
  { key: 'credit', label: 'Kredi (hyrje)' },
  { key: 'direction', label: 'D/K' },
  { key: 'counterparty', label: 'Pala' },
  { key: 'counterpartyAccount', label: 'IBAN i palës' },
  { key: 'reference', label: 'Referenca' },
  { key: 'balance', label: 'Bilanci' },
  { key: 'valueDate', label: 'Data e valutës' },
];

function toBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error('Skedari nuk u lexua'));
    r.readAsDataURL(file);
  });
}

export default function BankImportPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const [moneyAccounts, setMoneyAccounts] = useState<Account[]>([]);
  const [moneyAccountId, setMoneyAccountId] = useState('');
  const [file, setFile] = useState<{ name: string; content: string }>();
  const [preview, setPreview] = useState<BankPreview>();
  const [mapping, setMapping] = useState<BankMapping>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Account[]>(`/businesses/${businessId}/accounts`).then((a) => {
      const money = a.filter((x) => x.type === 'asset' && x.isPostable && x.isActive && x.code.startsWith('11') && x.code !== '1100');
      setMoneyAccounts(money);
      setMoneyAccountId((money.find((x) => x.code === '1110') ?? money[0])?.id ?? '');
    }, (e) => setError(e.message));
  }, [businessId]);

  async function runPreview(f = file, m?: BankMapping) {
    if (!f) return;
    setBusy(true);
    setError(undefined);
    try {
      const p = await api<BankPreview>(`/businesses/${businessId}/bank/preview`, {
        method: 'POST', json: { fileName: f.name, content: f.content, moneyAccountId: moneyAccountId || undefined, mapping: m },
      });
      setPreview(p);
      setMapping(p.mapping ?? m ?? (p.format !== 'mt940' ? { headerRow: 0, columns: {}, dateOrder: 'dmy', decimal: ',' } : undefined));
    } catch (err) {
      setPreview(undefined);
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function onFile(f: File | undefined) {
    setPreview(undefined);
    setMapping(undefined);
    if (!f) return setFile(undefined);
    if (f.size > 8 * 1024 * 1024) return setError('Skedari është më i madh se 8 MB');
    const next = { name: f.name, content: await toBase64(f) };
    setFile(next);
    await runPreview(next);
  }

  async function save() {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    try {
      const st = await api<BankStatement>(`/businesses/${businessId}/bank/statements`, {
        method: 'POST', json: { fileName: file.name, content: file.content, moneyAccountId, mapping: preview?.format === 'mt940' ? undefined : mapping },
      });
      router.replace(`/b/${businessId}/bank/${st.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const setCol = (key: Exclude<BankField, 'description'>, v: string) =>
    setMapping((m) => m && { ...m, columns: { ...m.columns, [key]: v === '' ? undefined : Number(v) } });
  const toggleDesc = (i: number) =>
    setMapping((m) => {
      if (!m) return m;
      const cur = m.columns.description ?? [];
      return { ...m, columns: { ...m.columns, description: cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort((a, b) => a - b) } };
    });

  const lines = preview?.lines ?? [];
  const totalIn = lines.reduce((s, l) => s + Math.max(0, Math.round(Number(l.amount) * 100)), 0) / 100;
  const totalOut = lines.reduce((s, l) => s + Math.min(0, Math.round(Number(l.amount) * 100)), 0) / 100;
  const fresh = lines.length - (preview?.duplicates ?? 0);

  return (
    <div className="space-y-6">
      <Link href={`/b/${businessId}/bank`} className="text-sm text-blue-700 hover:underline">← Ekstraktet bankare</Link>
      <h1 className="text-2xl font-semibold">Ngarko ekstraktin bankar</h1>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="card grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="acc">Llogaria bankare në librin kontabël</label>
          <select className="input" id="acc" value={moneyAccountId} onChange={(e) => { setMoneyAccountId(e.target.value); setPreview(undefined); setFile(undefined); }}>
            {moneyAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
          <p className="mt-1 text-xs text-slate-500">Për më shumë llogari bankare (p.sh. 1111 ProCredit, 1112 Raiffeisen) shtoji te Plani kontabël.</p>
        </div>
        <div>
          <label className="label" htmlFor="file">Skedari (Excel .xlsx, CSV ose MT940)</label>
          <input className="input" id="file" type="file" accept=".xlsx,.csv,.txt,.sta,.mt940,.940" disabled={!moneyAccountId}
            onChange={(e) => onFile(e.target.files?.[0]).catch((err) => setError(err.message))} />
          <p className="mt-1 text-xs text-slate-500">Në e-banking zgjidh "Ekstrakti / Lëvizjet e llogarisë" dhe eksporto si Excel ose CSV. PDF nuk lexohet.</p>
        </div>
      </div>

      {preview && mapping && preview.format !== 'mt940' && (
        <div className="card space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-semibold">Kolonat e skedarit</h2>
              <p className="text-sm text-slate-500">
                {preview.mapping ? 'U gjetën vetë. Ndryshoji vetëm nëse diçka nuk duket mirë më poshtë.' : 'Zgjidh cila kolonë është data, shuma dhe përshkrimi.'}
              </p>
            </div>
            <button className="btn-secondary" disabled={busy} onClick={() => runPreview(file, mapping)}>Rilexo me këto kolona</button>
          </div>
          <div className="grid gap-3 sm:grid-cols-5">
            <div>
              <label className="label" htmlFor="hr">Rreshti i titujve</label>
              <input className="input" id="hr" type="number" min={1} value={mapping.headerRow + 1}
                onChange={(e) => setMapping({ ...mapping, headerRow: Math.max(0, Number(e.target.value) - 1) })} />
            </div>
            <div>
              <label className="label" htmlFor="do">Data</label>
              <select className="input" id="do" value={mapping.dateOrder} onChange={(e) => setMapping({ ...mapping, dateOrder: e.target.value as BankMapping['dateOrder'] })}>
                <option value="dmy">dd.mm.vvvv</option><option value="mdy">mm/dd/vvvv</option><option value="ymd">vvvv-mm-dd</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="dec">Decimalet</label>
              <select className="input" id="dec" value={mapping.decimal} onChange={(e) => setMapping({ ...mapping, decimal: e.target.value as BankMapping['decimal'] })}>
                <option value=",">1.234,56</option><option value=".">1,234.56</option>
              </select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  {preview.headers.map((h, i) => (
                    <th key={i} className="min-w-36 align-top">
                      <select className="input mb-1 text-xs" aria-label={`Kolona ${i + 1}`}
                        value={FIELDS.find((f) => mapping.columns[f.key] === i)?.key ?? (mapping.columns.description?.includes(i) ? 'description' : '')}
                        onChange={(e) => {
                          const v = e.target.value;
                          // Hiq kolonën nga fusha e mëparshme
                          const cols = { ...mapping.columns };
                          for (const f of FIELDS) if (cols[f.key] === i) delete cols[f.key];
                          cols.description = (cols.description ?? []).filter((x) => x !== i);
                          setMapping({ ...mapping, columns: cols });
                          if (v === 'description') toggleDesc(i);
                          else if (v) setCol(v as Exclude<BankField, 'description'>, String(i));
                        }}>
                        <option value="">—</option>
                        <option value="description">Përshkrimi</option>
                        {FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                      </select>
                      <span className="block truncate text-xs">{h || `Kolona ${i + 1}`}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.sample.slice(0, 4).map((r, j) => (
                  <tr key={j}>{r.map((c, i) => <td key={i} className="max-w-48 truncate text-xs text-slate-600">{c}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {preview && (
        <div className="card space-y-4 p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div className="space-y-1 text-sm">
              <p>
                <b>{lines.length}</b> transaksione · hyrje <b className="text-green-700">{eur(totalIn)}</b> · dalje <b className="text-red-700">{eur(-totalOut)}</b>
                {preview.openingBalance && <> · bilanci {eur(preview.openingBalance)} → {eur(preview.closingBalance!)}</>}
              </p>
              {preview.duplicates > 0 && <p className="text-amber-700">{preview.duplicates} prej tyre janë importuar më parë dhe kapërcehen.</p>}
              {preview.alreadyImported && <p className="text-red-700">Ky skedar është importuar më {preview.alreadyImported.slice(0, 10)}.</p>}
              {preview.warnings.map((w) => <p key={w} className="text-amber-700">{w}</p>)}
              {preview.skipped.length > 0 && (
                <p className="text-slate-500">Rreshta të kapërcyer: {preview.skipped.slice(0, 5).map((s) => `${s.row} (${s.reason})`).join(', ')}{preview.skipped.length > 5 ? '…' : ''}</p>
              )}
            </div>
            <button className="btn" disabled={busy || fresh <= 0 || !!preview.alreadyImported} onClick={save}>
              {busy ? 'Duke importuar…' : `Importo ${fresh > 0 ? fresh : ''} transaksione`}
            </button>
          </div>
          <table className="table">
            <thead>
              <tr><th className="w-28">Data</th><th>Përshkrimi</th><th className="w-48">Pala</th><th className="w-32">Referenca</th><th className="num w-28">Shuma</th></tr>
            </thead>
            <tbody>
              {lines.slice(0, 100).map((l, i) => (
                <tr key={i}>
                  <td className="tabular-nums">{l.date}</td>
                  <td>{l.description}</td>
                  <td>{l.counterparty}{l.counterpartyAccount && <span className="block text-xs text-slate-500">{l.counterpartyAccount}</span>}</td>
                  <td>{l.reference}</td>
                  <td className={`num font-medium ${Number(l.amount) > 0 ? 'text-green-700' : 'text-red-700'}`}>{eur(l.amount)}</td>
                </tr>
              ))}
              {lines.length > 100 && <tr><td colSpan={5} className="text-center text-slate-500">… dhe {lines.length - 100} të tjera</td></tr>}
              {lines.length === 0 && <tr><td colSpan={5} className="text-center text-slate-500">Asnjë transaksion i lexuar. Zgjidh kolonat më lart.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
