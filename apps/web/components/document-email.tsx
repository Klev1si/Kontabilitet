'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

type Sent = { id: string; to: string; subject: string; status: 'pending' | 'sent' | 'logged' | 'failed'; error: string | null; createdAt: string; sentBy: string | null };
const STATUS: Record<Sent['status'], string> = { pending: 'në pritje', sent: 'dërguar', logged: 'regjistruar (pa SMTP)', failed: 'dështoi' };
const when = (iso: string) => new Intl.DateTimeFormat('sq-AL', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/**
 * Dërgimi i një dokumenti me email (PDF bashkëngjitur) dhe historiku i dërgimeve: fatura (`/invoices/:id`) ose nota e
 * kreditit / kthimi te furnitori (`/credit-notes/:id`). `base` është shtegu i dokumentit në API.
 */
export function DocumentEmail({ base, partnerEmail, canSend, heading = 'Fatura me email', sendLabel = 'Dërgo faturën', placeholder = 'email@klienti.com', defaultMessage, showPdf = true, xml = false }: {
  base: string; partnerEmail: string | null; canSend: boolean; heading?: string; sendLabel?: string; placeholder?: string; defaultMessage?: string; showPdf?: boolean;
  /** Dokumenti ka e-faturë UBL (shitje e lëshuar): lidhja për shkarkim dhe bashkëngjitja e XML-së në email. */
  xml?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(partnerEmail ?? '');
  const [message, setMessage] = useState('');
  const [attachXml, setAttachXml] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [history, setHistory] = useState<Sent[]>([]);
  const load = () => api<Sent[]>(`${base}/emails`).then(setHistory, () => undefined);
  useEffect(() => { load(); }, [base]); // eslint-disable-line react-hooks/exhaustive-deps

  async function send() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<Sent>(`${base}/email`, { method: 'POST', json: { to: to || null, message: message || null, attachXml: xml && attachXml } });
      if (r.status === 'failed') setError(`Dërgimi dështoi: ${r.error}`);
      else setOpen(false);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-medium text-slate-600">{heading}</h2>
        <span className="flex-1" />
        {showPdf && <a className="btn-secondary" href={`/api${base}/pdf`} target="_blank" rel="noreferrer">Hap PDF-në</a>}
        {xml && <a className="btn-secondary" href={`/api${base}/ubl`} title="E-fatura UBL 2.1 / EN 16931 për programet e kontabilitetit të klientit">Shkarko e-faturën (XML)</a>}
        {canSend && <button className="btn-secondary" onClick={() => setOpen((o) => !o)}>Dërgo me email</button>}
      </div>
      {open && (
        <div className="card space-y-3 border-blue-200 bg-blue-50/40">
          <div>
            <label className="label" htmlFor="mail-to">Te</label>
            <input id="mail-to" className="input max-w-md" type="email" value={to} placeholder={placeholder} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="mail-msg">Mesazhi (opsional)</label>
            <textarea id="mail-msg" className="input max-w-2xl" rows={3} value={message} placeholder={defaultMessage ?? 'Ju dërgojmë bashkëngjitur faturën. Faleminderit për bashkëpunimin.'}
              onChange={(e) => setMessage(e.target.value)} />
          </div>
          <div className="flex items-center gap-3">
            <button className="btn" disabled={busy || !to} onClick={send}>{busy ? 'Duke dërguar…' : sendLabel}</button>
            <span className="text-xs text-slate-500">PDF-ja bashkëngjitet automatikisht.</span>
            {xml && (
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" checked={attachXml} onChange={(e) => setAttachXml(e.target.checked)} /> Bashkëngjit edhe e-faturën (XML)
              </label>
            )}
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {history.length > 0 && (
        <ul className="space-y-0.5 text-xs text-slate-600">
          {history.map((h) => (
            <li key={h.id}>
              {when(h.createdAt)} · te {h.to} · <span className={h.status === 'failed' ? 'text-red-700' : h.status === 'sent' ? 'text-green-700' : ''}>{STATUS[h.status]}</span>
              {h.sentBy && <> · {h.sentBy}</>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
