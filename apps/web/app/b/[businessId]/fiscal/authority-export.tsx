'use client';

import type { PosLanguage } from './language';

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

export function AuthorityExport({ language, businessId, device }: { language: PosLanguage; businessId: string; device: FiscalDevice }) {
  const { t } = language;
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
      if (!rows.length) { setMessage(t('Nuk ka të dhëna për këtë përzgjedhje.', 'Nema podataka za ovaj izbor.')); return; }
      const { environment, branch, pos } = data.device;
      const csv = [['environment','branch','pos',...fields], ...rows.map(r => [environment, branch, pos, ...fields.map(k => r[k])])]
        .map(line => line.map(cell).join(';')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `sef-${environment}-${branch}-${pos}-${date}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setMessage(t(`U përgatitën ${rows.length} rreshta. Totali dhe pagesat përsëriten për çdo artikull të të njëjtit kupon.`,
        `Broj pripremljenih redova: ${rows.length}. Ukupan iznos i plaćanja ponavljaju se za svaki artikal istog računa.`));
    } catch (err) { setMessage((err as Error).message); }
    finally { setBusy(false); }
  }
  return <details className="border-t pt-3 text-sm">
    <summary className="cursor-pointer font-medium">{t('Eksport për autoritetin', 'Izvoz za nadležni organ')} · {device.name} · POS {device.posId}</summary>
    <form className="mt-3 grid max-w-lg gap-3" onSubmit={submit}>
      <p>{t('Vetëm me kërkesë zyrtare. Përfshin kuponët në pritje, refuzimet të shënuara veçmas dhe shitjet e pasinkronizuara vetëm në këtë shfletues. Kërkon lidhje me serverin. Nuk dërgon të dhëna te ATK.', 'Samo na službeni zahtev. Obuhvata račune na čekanju, posebno označene odbijene račune i nesinhronizovane prodaje samo iz ovog pregledača. Potrebna je veza sa serverom. Podaci se ne šalju u ATK.')}</p>
      <label>{t('Data e shitjes', 'Datum prodaje')}<input className="input" type="date" name="date" defaultValue={kosovoToday()} max={kosovoToday()} required /></label>
      <label>{t('Autoriteti kërkues', 'Organ koji je podneo zahtev')}<input className="input" name="authority" required minLength={2} maxLength={120} /></label>
      <label>{t('Referenca e kërkesës', 'Referenca zahteva')}<input className="input" name="reference" required minLength={2} maxLength={120} /></label>
      <label><input type="checkbox" name="confirmed" required /> {t('Konfirmoj se kam kërkesë zyrtare për këto të dhëna.',
            'Potvrđujem da imam službeni zahtev za ove podatke.')}</label>
      <button className="btn-secondary" disabled={busy}>{t('Shkarko CSV', 'Preuzmi CSV')}</button>
      <p role="status">{message}</p>
    </form>
  </details>;
}
