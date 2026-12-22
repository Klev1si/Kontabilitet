'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { queued } from '@/lib/offline-pos';
import { kosovoToday, type FiscalDevice } from '@/lib/fiscal';

type Row = Record<string, unknown>;
type Result = { device: { environment: string; branch: number; pos: number }; records: Row[]; localIds: string[] };
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' });
const fields = ['id','number','verification','status','type','reference','soldAt','line','name','category','unit','quantity',
  'price','discount','discountPercent','tax','amount','total','payments'];
function cell(value: unknown) {
  const raw = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
  return '"' + (/^\s*[=+@-]/.test(raw) ? "'" : '') + raw.replaceAll('"','""') + '"';
}

export function AuthorityExport({ businessId, device }: { businessId: string; device: FiscalDevice }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const date = String(form.get('date'));
    setBusy(true);
    setMessage('');
    try {
      const sales = (await queued(businessId)).filter(s => s.deviceId === device.id && day.format(new Date(s.soldAt)) === date);
      const data = await api<Result>(`/businesses/${businessId}/fiscal/reports/untransmitted`, {
        method: 'POST', json: { deviceId: device.id, date, confirmed: form.has('confirmed'),
          authority: form.get('authority'), reference: form.get('reference'), localIds: sales.map(s => s.clientId) },
      });
      const ids = new Set(data.localIds);
      const local = sales.filter(s => ids.has(s.clientId)).flatMap(s => s.items.map((i, index) => ({
        id: s.clientId, status: 'local', type: 'sale', soldAt: s.soldAt, line: index + 1, name: i.name,
        category: i.categoryId ?? 1, unit: i.unit ?? 'copë', quantity: i.quantity, price: i.unitPrice,
        discountPercent: i.discountPercent ?? '0', tax: i.tax, total: s.total, payments: s.payments,
      })));
      const rows: Row[] = [...data.records, ...local];
      if (!rows.length) { setMessage('Nuk ka të dhëna për këtë përzgjedhje.'); return; }
      const { environment, branch, pos } = data.device;
      const csv = [['environment','branch','pos',...fields], ...rows.map(r => [environment, branch, pos, ...fields.map(k => r[k])])]
        .map(line => line.map(cell).join(';')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `sef-${environment}-${branch}-${pos}-${date}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setMessage(`U përgatitën ${rows.length} rreshta. Totali dhe pagesat përsëriten për çdo artikull të të njëjtit kupon.`);
    } catch (err) { setMessage((err as Error).message); }
    finally { setBusy(false); }
  }
  return <details className="border-t pt-3 text-sm">
    <summary className="cursor-pointer font-medium">Eksport për autoritetin · {device.name} · POS {device.posId}</summary>
    <form className="mt-3 grid max-w-lg gap-3" onSubmit={submit}>
      <p>Vetëm me kërkesë zyrtare. Përfshin kuponët në pritje, refuzimet të shënuara veçmas dhe shitjet e pasinkronizuara vetëm në këtë shfletues. Kërkon lidhje me serverin. Nuk dërgon të dhëna te ATK.</p>
      <label>Data e shitjes<input className="input" type="date" name="date" defaultValue={kosovoToday()} max={kosovoToday()} required /></label>
      <label>Autoriteti kërkues<input className="input" name="authority" required minLength={2} maxLength={120} /></label>
      <label>Referenca e kërkesës<input className="input" name="reference" required minLength={2} maxLength={120} /></label>
      <label><input type="checkbox" name="confirmed" required /> Konfirmoj se kam kërkesë zyrtare për këto të dhëna.</label>
      <button className="btn-secondary" disabled={busy}>Shkarko CSV</button>
      <p role="status">{message}</p>
    </form>
  </details>;
}
