'use client';

import { useMemo, useState } from 'react';
import { api, type BankAccount } from '@/lib/api';
import {
  detectDelimiter, guessDateFormat, guessDecimal, guessRoles, readText, ROLES, splitCsv, type DateFormat, type Role,
} from '@/lib/statement';

type Result = { imported: number; skipped: number; from?: string; to?: string };

const DELIMS = [
  { value: ';', label: 'pikëpresje ;' },
  { value: ',', label: 'presje ,' },
  { value: '\t', label: 'tab' },
  { value: '|', label: 'vijë |' },
];

export function ImportPanel({ businessId, bank, onDone }: { businessId: string; bank: BankAccount; onDone: (r: Result) => void }) {
  const [file, setFile] = useState<{ name: string; text: string; kind: 'csv' | 'camt053' | 'mt940' }>();
  const [delimiter, setDelimiter] = useState(';');
  const [hasHeader, setHasHeader] = useState(true);
  const [roles, setRoles] = useState<Role[]>([]);
  const [dateFormat, setDateFormat] = useState<DateFormat>('DD.MM.YYYY');
  const [decimal, setDecimal] = useState<',' | '.'>(',');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => (file && file.kind === 'csv' ? splitCsv(file.text, delimiter, 40) : []), [file, delimiter]);
  const width = Math.max(0, ...rows.map((r) => r.length));

  function guess(text: string, d: string, header: boolean) {
    const r = splitCsv(text, d, 40);
    const g = guessRoles(r, header);
    setRoles(g);
    const body = r.slice(header ? 1 : 0);
    const col = (role: Role) => g.flatMap((x, i) => (x === role ? [i] : []));
    setDateFormat(guessDateFormat(body.map((x) => x[col('date')[0]] ?? '')));
    setDecimal(guessDecimal(body.flatMap((x) => [...col('amount'), ...col('debit'), ...col('credit')].map((i) => x[i] ?? ''))));
  }

  async function pick(f: File | undefined) {
    setError(undefined);
    if (!f) return setFile(undefined);
    if (f.size > 5_000_000) return setError('Skedari është më i madh se 5 MB. Ndaje ekstraktin në periudha më të shkurtra.');
    setFile(undefined);
    let text: string;
    const excel = /\.xlsx$/i.test(f.name);
    setBusy(true);
    try {
      if (excel) {
        if (f.size > 4_000_000) throw new Error('Skedari Excel duhet të jetë deri në 4 MB.');
        const content = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(new Error('Leximi dështoi.'));
          reader.readAsDataURL(f);
        });
        text = (await api<{ csv: string }>('/businesses/' + businessId + '/bank/preview-xlsx', { method: 'POST', json: { content } })).csv;
      } else text = await readText(f);
    } catch (e) {
      setError((e as Error).message);
      return;
    } finally {
      setBusy(false);
    }
    const kind = /\.xml$/i.test(f.name) || text.trimStart().startsWith('<') ? 'camt053'
      : /\.(sta|mt940|940)$/i.test(f.name) || (/^:(20|25):/m.test(text) && /^:(60F|61):/m.test(text)) ? 'mt940' : 'csv';
    setFile({ name: f.name, text, kind });
    if (kind === 'csv') {
      const d = excel ? ';' : detectDelimiter(text);
      setDelimiter(d);
      const first = splitCsv(text, d, 1)[0] ?? [];
      // Ka kokë nëse rreshti i parë nuk ka asnjë datë ose numër
      const header = !first.some((c) => /^\s*\d{1,4}[./-]\d{1,2}[./-]\d{1,4}/.test(c));
      setHasHeader(header);
      guess(text, d, header);
    }
  }

  const has = (r: Role) => roles.includes(r);
  const mappingError = file && file.kind === 'csv'
    ? !has('date') ? 'Zgjidh kolonën e datës'
      : !has('amount') && !(has('debit') && has('credit')) ? 'Zgjidh kolonën e shumës, ose kolonat debi dhe kredi'
        : has('amount') && (has('debit') || has('credit')) ? 'Zgjidh ose shumën me shenjë, ose debi/kredi, jo të dyja'
          : undefined
    : undefined;

  async function submit() {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    try {
      const idx = (r: Role) => { const i = roles.indexOf(r); return i < 0 ? undefined : i; };
      const body = file.kind !== 'csv'
        ? { format: file.kind, fileName: file.name, content: file.text }
        : {
            format: 'csv', fileName: file.name, content: file.text, delimiter, hasHeader, dateFormat, decimal,
            mapping: {
              date: idx('date'), amount: idx('amount'), debit: idx('debit'), credit: idx('credit'),
              description: roles.flatMap((r, i) => (r === 'description' ? [i] : [])),
              counterparty: idx('counterparty'), reference: idx('reference'),
            },
          };
      onDone(await api<Result>(`/businesses/${businessId}/bank/accounts/${bank.id}/import`, { method: 'POST', json: body }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label className="label" htmlFor="file">Ekstrakti për {bank.name}</label>
          <input id="file" disabled={busy} type="file" accept=".xlsx,.csv,.txt,.xml,.sta,.mt940,.940" className="block text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm hover:file:bg-slate-200"
            onChange={(e) => void pick(e.target.files?.[0])} />
        </div>
        <p className="max-w-xl text-xs text-slate-500">
          CSV nga e-banking (çdo bankë: kolonat i zgjedh më poshtë), XML CAMT.053 ose MT940 (SWIFT). Rreshtat që janë importuar më parë anashkalohen,
          kështu që mund të importosh ekstrakte që mbivendosen.
        </p>
      </div>

      {file && file.kind !== 'csv' && (
        <p className="text-sm text-slate-700">
          Ekstrakt {file.kind === 'mt940' ? 'MT940 (SWIFT)' : 'XML (CAMT.053)'}: <span className="font-medium">{file.name}</span>. Fushat lexohen vetë
          {file.kind === 'mt940' && ' dhe kontrollohet që saldo fillestare + lëvizjet = saldo përfundimtare'}.
        </p>
      )}

      {file && file.kind === 'csv' && (
        <>
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-40">
              <label className="label" htmlFor="delim">Ndarësi</label>
              <select id="delim" className="input" value={delimiter} onChange={(e) => { setDelimiter(e.target.value); guess(file.text, e.target.value, hasHeader); }}>
                {DELIMS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
              </select>
            </div>
            <div className="w-40">
              <label className="label" htmlFor="dfmt">Formati i datës</label>
              <select id="dfmt" className="input" value={dateFormat} onChange={(e) => setDateFormat(e.target.value as DateFormat)}>
                {(['DD.MM.YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'] as const).map((f) => <option key={f}>{f}</option>)}
              </select>
            </div>
            <div className="w-44">
              <label className="label" htmlFor="dec">Shumat</label>
              <select id="dec" className="input" value={decimal} onChange={(e) => setDecimal(e.target.value as ',' | '.')}>
                <option value=",">1.234,50</option>
                <option value=".">1,234.50</option>
              </select>
            </div>
            <label className="flex items-center gap-2 pb-2 text-sm">
              <input type="checkbox" checked={hasHeader} onChange={(e) => { setHasHeader(e.target.checked); guess(file.text, delimiter, e.target.checked); }} />
              Rreshti i parë është kokë
            </label>
          </div>

          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="table text-xs">
              <thead>
                <tr>
                  {Array.from({ length: width }, (_, i) => (
                    <th key={i} className="min-w-32 bg-slate-50 p-1">
                      <select aria-label={`Kolona ${i + 1}`} className="input py-1 text-xs" value={roles[i] ?? ''}
                        onChange={(e) => setRoles((r) => {
                          const n = [...r];
                          while (n.length < width) n.push('');
                          const v = e.target.value as Role;
                          // Çdo rol përveç përshkrimit përdoret vetëm një herë
                          if (v && v !== 'description') n.forEach((x, k) => { if (x === v) n[k] = ''; });
                          n[i] = v;
                          return n;
                        })}>
                        {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </select>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 8).map((r, k) => (
                  <tr key={k} className={hasHeader && k === 0 ? 'font-medium text-slate-500' : ''}>
                    {Array.from({ length: width }, (_, i) => (
                      <td key={i} className={`max-w-64 truncate ${roles[i] ? '' : 'text-slate-400'}`}>{r[i]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {mappingError && <p className="text-sm text-amber-800">{mappingError}</p>}
        </>
      )}

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {file && (
        <button className="btn" disabled={busy || !!mappingError} onClick={submit}>{busy ? 'Duke importuar…' : 'Importo'}</button>
      )}
    </div>
  );
}
