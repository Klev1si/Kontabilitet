'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { EMAIL_STATUS, type EmailResult, type ReminderHistory } from '@/lib/reminders';

/** Kujtesat për pagesë të një fature shitjeje: historia dhe dërgimi me dorë. */
export function InvoiceReminders({ businessId, invoiceId, partnerEmail, canSend, open }: {
  businessId: string; invoiceId: string; partnerEmail: string | null; canSend: boolean; open: boolean;
}) {
  const [history, setHistory] = useState<ReminderHistory[]>([]);
  const [form, setForm] = useState(false);
  const [to, setTo] = useState(partnerEmail ?? '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<EmailResult>();
  const [error, setError] = useState<string>();

  const load = useCallback(() => api<ReminderHistory[]>(`/businesses/${businessId}/invoices/${invoiceId}/reminders`).then(setHistory, () => {}), [businessId, invoiceId]);
  useEffect(() => { load(); }, [load]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<EmailResult>(`/businesses/${businessId}/invoices/${invoiceId}/remind`, { method: 'POST', json: { to: to || null, message: message || null } });
      setResult(r);
      if (r.status !== 'failed') setForm(false);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open && history.length === 0) return null;
  return (
    <section className="rounded-md border border-slate-200 p-3 text-sm print:hidden">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <span className="font-medium">Kujtesat për pagesë</span>
        {history.length === 0 && <span className="text-slate-500">Asnjë kujtesë e dërguar</span>}
        {open && canSend && !form && (
          <button className="ml-auto text-blue-700 hover:underline" onClick={() => { setForm(true); setResult(undefined); }}>Dërgo kujtesë me email →</button>
        )}
      </div>
      {result && (
        <p className={`mt-2 rounded p-2 ${result.status === 'failed' ? 'bg-red-50 text-red-700' : result.status === 'logged' ? 'bg-amber-50 text-amber-900' : 'bg-green-50 text-green-800'}`}>
          {result.status === 'failed' ? `Dërgimi te ${result.to} dështoi: ${result.error}`
            : result.status === 'logged' ? `Kujtesa u regjistrua, por nuk u dërgua: serveri nuk ka SMTP të konfiguruar.`
              : `Kujtesa u dërgua te ${result.to}.`}
        </p>
      )}
      {form && (
        <form onSubmit={send} className="mt-3 grid gap-3 rounded-md bg-slate-50 p-3 md:grid-cols-2">
          {error && <p className="rounded-md bg-red-50 p-2 text-red-700 md:col-span-2">{error}</p>}
          <div>
            <label className="label" htmlFor="rem-to">Marrësi</label>
            <input id="rem-to" className="input" type="email" value={to} placeholder="email@klienti.com" onChange={(e) => setTo(e.target.value)} required={!partnerEmail} />
            {!partnerEmail && <p className="mt-1 text-xs text-slate-500">Klienti nuk ka email te Partnerët; shënoje këtu ose shtoje te partneri.</p>}
          </div>
          <div className="md:col-span-2">
            <label className="label" htmlFor="rem-msg">Mesazhi (bosh: teksti i cilësimeve të kujtesave)</label>
            <textarea id="rem-msg" className="input min-h-20" value={message} onChange={(e) => setMessage(e.target.value)} />
            <p className="mt-1 text-xs text-slate-500">Email-i përfshin faturën me shumën e mbetur, afatin, ditët e vonesës dhe llogaritë bankare të biznesit.</p>
          </div>
          <div className="flex gap-3 md:col-span-2">
            <button className="btn" disabled={busy}>{busy ? 'Duke dërguar…' : 'Dërgo'}</button>
            <button type="button" className="btn-secondary" onClick={() => setForm(false)}>Anulo</button>
          </div>
        </form>
      )}
      {history.length > 0 && (
        <ul className="mt-2 space-y-1 text-slate-600">
          {history.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-x-2">
              <span className="tabular-nums">{h.date}</span>·
              <span>{h.step === 0 ? `me dorë${h.sentBy ? ` nga ${h.sentBy}` : ''}` : `hapi ${h.step} ditë pas afatit, ${h.sentBy ? `nisur nga ${h.sentBy}` : 'automatikisht'}`}</span>·
              <span>te {h.to}</span>·
              <span className="tabular-nums">{eur(h.remaining)} €</span>
              <span className={`rounded px-1.5 text-xs ${EMAIL_STATUS[h.status].cls}`} title={h.error ?? undefined}>{EMAIL_STATUS[h.status].label}</span>
              <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/reminders/emails/${h.emailId}`}>shih</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
