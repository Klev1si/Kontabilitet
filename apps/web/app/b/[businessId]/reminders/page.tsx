'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { useQueryParams } from '../reports/shell';
import { EMAIL_STATUS, type DueGroup, type EmailResult, type EmailSummary, type ReminderSettings } from '@/lib/reminders';

const TABS = [['due', 'Për t’u dërguar sot'], ['settings', 'Cilësimet'], ['emails', 'Email-et e dërguara']] as const;

function Reminders() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const canSend = business?.access?.permissions.includes('invoices.issue') ?? false;
  const [q, setQ] = useQueryParams({ tab: 'due' });
  const [settings, setSettings] = useState<ReminderSettings>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<ReminderSettings>(`/businesses/${businessId}/reminders/settings`).then(setSettings, (e) => setError(e.message));
  }, [businessId]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Kujtesat për pagesë</h1>
        <p className="text-sm text-slate-500">
          Email klientëve për faturat e papaguara pas afatit: një email për klient, me të gjitha faturat që kanë arritur hapin e radhës.
        </p>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {settings && !settings.smtp && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          Serveri nuk ka SMTP të konfiguruar: email-et regjistrohen këtu, por nuk dërgohen. Vendos <code>SMTP_URL</code> dhe <code>MAIL_FROM</code> në <code>apps/api/.env</code>.
        </p>
      )}
      <div className="flex gap-3 border-b border-slate-200">
        {TABS.map(([k, label]) => (
          <button key={k} onClick={() => setQ({ tab: k })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${q.tab === k ? 'border-blue-600 font-medium text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
            {label}
          </button>
        ))}
      </div>
      {q.tab === 'due' && settings && <Due businessId={businessId} settings={settings} canSend={canSend} />}
      {q.tab === 'settings' && settings && <Settings businessId={businessId} settings={settings} canSend={canSend} onSaved={setSettings} />}
      {q.tab === 'emails' && <Emails businessId={businessId} />}
    </div>
  );
}

function Due({ businessId, settings, canSend }: { businessId: string; settings: ReminderSettings; canSend: boolean }) {
  const [groups, setGroups] = useState<DueGroup[]>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ sent: number; failed: number; emails: EmailResult[] }>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => api<{ groups: DueGroup[] }>(`/businesses/${businessId}/reminders/due`).then((r) => setGroups(r.groups), (e) => setError(e.message)), [businessId]);
  useEffect(() => { load(); }, [load]);
  const sendable = groups?.filter((g) => g.email) ?? [];

  async function run() {
    setBusy(true);
    setError(undefined);
    try {
      setResult(await api(`/businesses/${businessId}/reminders/run`, { method: 'POST', json: {} }));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">
          {settings.enabled
            ? `Dërgimi automatik është aktiv: çdo mëngjes, ${settings.steps.join(', ')} ditë pas afatit.`
            : 'Dërgimi automatik është i fikur; kujtesat e listës mund t’i dërgosh me dorë.'}
        </p>
        {canSend && <button className="btn" disabled={busy || sendable.length === 0} onClick={run}>{busy ? 'Duke dërguar…' : `Dërgo tani (${sendable.length})`}</button>}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {result && (
        <p className={`rounded-md p-3 text-sm ${result.failed ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-800'}`}>
          {result.sent} email{result.sent === 1 ? '' : '-e'} {settings.smtp ? 'u dërguan' : 'u regjistruan'}{result.failed ? `, ${result.failed} dështuan (provohen sërish herën tjetër)` : ''}.
        </p>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="table min-w-[760px]">
          <thead><tr><th>Klienti</th><th>Fatura</th><th className="w-28">Afati</th><th className="w-28 num">Vonesa</th><th className="w-24 num">Hapi</th><th className="w-28 num">Mbetja</th></tr></thead>
          <tbody>
            {groups?.flatMap((g) => g.invoices.map((i, k) => (
              <tr key={i.id} className={g.email ? '' : 'text-slate-400'}>
                {k === 0 && (
                  <td rowSpan={g.invoices.length} className="align-top">
                    <div className="font-medium text-slate-900">{g.partnerName}</div>
                    <div className="text-xs">{g.email ?? <span className="text-amber-700">pa email: shtoje te Partnerët</span>}{g.repeat && ' · e përsëritur'}</div>
                  </td>
                )}
                <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${i.id}`}>{i.number}</Link></td>
                <td className="tabular-nums">{i.dueDate}</td>
                <td className="num text-red-700">{i.daysOverdue} ditë</td>
                <td className="num">{i.step} ditë</td>
                <td className="num">{eur(i.remaining)}</td>
              </tr>
            )))}
            {groups?.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-slate-500">Asnjë kujtesë për sot.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">Çdo hap dërgohet një herë për faturë; pas një kujtese (edhe me dorë) pritet të paktën 3 ditë. Faturat e paguara plotësisht nuk kujtohen.</p>
    </div>
  );
}

function Settings({ businessId, settings, canSend, onSaved }: { businessId: string; settings: ReminderSettings; canSend: boolean; onSaved: (s: ReminderSettings) => void }) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [steps, setSteps] = useState(settings.steps.join(', '));
  const [replyTo, setReplyTo] = useState(settings.replyTo ?? '');
  const [message, setMessage] = useState(settings.message ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      const nums = steps.split(/[,\s]+/).filter(Boolean).map(Number);
      const s = await api<ReminderSettings>(`/businesses/${businessId}/reminders/settings`, { method: 'PUT', json: { enabled, steps: nums, replyTo: replyTo || null, message: message || null } });
      onSaved(s);
      setSteps(s.steps.join(', '));
      setMsg({ ok: true, text: 'Cilësimet u ruajtën.' });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="card grid max-w-3xl gap-4">
      {msg && <p className={`rounded-md p-3 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} disabled={!canSend} onChange={(e) => setEnabled(e.target.checked)} />
        Dërgo kujtesat automatikisht çdo mëngjes
      </label>
      <div>
        <label className="label" htmlFor="rs-steps">Ditët pas afatit</label>
        <input id="rs-steps" className="input max-w-xs" value={steps} disabled={!canSend} onChange={(e) => setSteps(e.target.value)} />
        <p className="mt-1 text-xs text-slate-500">Deri në 6 hapa, p.sh. 3, 15, 30: kujtesa e parë 3 ditë pas afatit, pastaj pas 15 dhe 30 ditësh.</p>
      </div>
      <div>
        <label className="label" htmlFor="rs-reply">Përgjigjet e klientëve shkojnë te</label>
        <input id="rs-reply" className="input max-w-md" type="email" placeholder="financa@biznesi.com" value={replyTo} disabled={!canSend} onChange={(e) => setReplyTo(e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor="rs-msg">Teksti i kujtesës</label>
        <textarea id="rs-msg" className="input min-h-28" placeholder={settings.defaultMessage} value={message} disabled={!canSend} onChange={(e) => setMessage(e.target.value)} />
        <p className="mt-1 text-xs text-slate-500">Bosh: teksti i paracaktuar. Pas tekstit vjen lista e faturave, totali dhe llogaritë bankare të biznesit (nga Banka).</p>
      </div>
      {canSend && <div><button className="btn" disabled={busy}>Ruaj</button></div>}
    </form>
  );
}

function Emails({ businessId }: { businessId: string }) {
  const [list, setList] = useState<EmailSummary[]>();
  useEffect(() => { api<EmailSummary[]>(`/businesses/${businessId}/emails`).then(setList, () => setList([])); }, [businessId]);
  return (
    <div className="card overflow-x-auto p-0">
      <table className="table min-w-[860px]">
        <thead><tr><th className="w-40">Koha</th><th>Marrësi</th><th>Subjekti</th><th className="w-36">Faturat</th><th className="w-32">Dërgoi</th><th className="w-36">Statusi</th></tr></thead>
        <tbody>
          {list?.map((e) => (
            <tr key={e.id}>
              <td className="tabular-nums">{new Date(e.createdAt).toLocaleString('sq-AL', { dateStyle: 'short', timeStyle: 'short' })}</td>
              <td>{e.to}</td>
              <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/reminders/emails/${e.id}`}>{e.subject}</Link></td>
              <td className="text-xs">{e.invoices}</td>
              <td className="text-xs text-slate-600">{e.sentBy ?? 'automatikisht'}</td>
              <td><span className={`rounded px-1.5 text-xs ${EMAIL_STATUS[e.status].cls}`} title={e.error ?? undefined}>{EMAIL_STATUS[e.status].label}</span></td>
            </tr>
          ))}
          {list?.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-slate-500">Nuk ka ende email-e.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export default function RemindersPage() {
  return <Suspense><Reminders /></Suspense>;
}
