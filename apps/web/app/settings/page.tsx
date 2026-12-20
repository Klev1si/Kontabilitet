'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, type Me } from '@/lib/api';
import { TopBar } from '@/components/top-bar';
import { ThemePicker } from '@/components/theme';
import { UpdateSettings } from '@/components/app-updates';
import { FirmTwoFactor, TwoFactorSettings } from '@/components/two-factor-settings';
import { LoginHistory } from '@/components/login-history';
import { ChangePassword } from '@/components/change-password';

type Prefs = { deadlineDigest: boolean; digestDays: number[]; digestChoices: number[] };
type Feed = { active: boolean; createdAt: string | null; lastUsedAt: string | null };

export default function SettingsPage() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

function ProfileName({ name, onSaved }: { name: string; onSaved: (name: string) => void }) {
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const result = await api<{ fullName: string }>('/auth/profile', { method: 'PUT', json: { fullName: value.trim() } });
      onSaved(result.fullName);
      setValue(result.fullName);
      setMessage('Emri u ruajt.');
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <form className="mb-3 space-y-2" onSubmit={save}>
    <label className="label" htmlFor="profileName">Emri dhe mbiemri</label>
    <div className="flex flex-wrap gap-2">
      <input id="profileName" autoComplete="name" className="input min-w-0 flex-1" required minLength={2} maxLength={200}
        value={value} disabled={busy} onChange={e => { setValue(e.target.value); setMessage(''); }} />
      <button className="btn" disabled={busy || value.trim() === name || value.trim().length < 2}>Ruaj</button>
    </div>
    {message && <p role="status">{message}</p>}
  </form>;
}

function Settings() {
  const params = useSearchParams();
  const recoveryLeft = params.get('recovery');
  const [me, setMe] = useState<Me>();
  const [prefs, setPrefs] = useState<Prefs>();
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();

  const loadMe = useCallback(() => api<Me>('/auth/me').then((m) => {
    setMe(m);
    // Me sesion të kufizuar (zyra kërkon 2FA) lejohet vetëm aktivizimi.
    if (!m.twoFactorSetupRequired) api<Prefs>('/me/notifications').then(setPrefs, (e) => setError(e.message));
  }, (e) => setError(e.message)), []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  async function save(next: { deadlineDigest: boolean; digestDays?: number[] }, done: string) {
    setMsg(undefined);
    try {
      setPrefs(await api<Prefs>('/me/notifications', { method: 'PUT', json: next }));
      setMsg(done);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const toggle = (v: boolean) => save({ deadlineDigest: v }, v ? 'Njoftimet për afatet janë aktive.' : 'Njoftimet për afatet u ndalën.');
  const toggleDay = (d: number) => {
    if (!prefs) return;
    const days = prefs.digestDays.includes(d) ? prefs.digestDays.filter((x) => x !== d) : [...prefs.digestDays, d];
    if (days.length) save({ deadlineDigest: prefs.deadlineDigest, digestDays: days }, 'Ditët e njoftimeve u ruajtën.');
  };

  return (
    <>
      <TopBar me={me} />
      <main className="mx-auto max-w-3xl space-y-5 p-6">
        <h1 className="text-2xl font-semibold">Cilësimet</h1>
        <div className="card space-y-2">
          <ThemePicker />
          <p className="text-xs text-slate-500">Zgjedhja ruhet në këtë shfletues. “Sipas pajisjes” ndjek pamjen e telefonit ose kompjuterit.</p>
        </div>
        {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {me && (
          <div className="card text-sm">
            {me.twoFactorSetupRequired ? <div className="font-medium">{me.fullName}</div> :
              <ProfileName name={me.fullName} onSaved={fullName => setMe({ ...me, fullName })} />}
            <div className="text-slate-500">{me.email}</div>
          </div>
        )}
        {me && !me.twoFactorSetupRequired && <ChangePassword />}
        {recoveryLeft !== null && (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            U kyçe me një kod rezervë. Të kanë mbetur {recoveryLeft}. Nëse e ke humbur telefonin, krijo kode të reja ose çaktivizo dhe riaktivizo verifikimin me telefonin e ri.
          </p>
        )}
        {me && <TwoFactorSettings me={me} onChanged={loadMe} />}
        {me && !me.twoFactorSetupRequired && me.firms.filter((f) => f.role === 'owner' || f.role === 'admin').map((f) => (
          <FirmTwoFactor key={f.id} firm={f} meEnabled={me.twoFactorEnabled} onChanged={loadMe} />
        ))}
        {me && !me.twoFactorSetupRequired && <LoginHistory />}
        {me && !me.twoFactorSetupRequired && me.firms.filter((f) => f.role === 'owner' || f.role === 'admin').map((f) => (
          <LoginHistory key={`logins-${f.id}`} firm={f} />
        ))}
        {prefs && (
          <div className="card space-y-3">
            <h2 className="font-semibold">Njoftimet me email</h2>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={prefs.deadlineDigest} onChange={(e) => toggle(e.target.checked)} />
              <span>
                Më dërgo email për afatet e bizneseve të mia
                <span className="block text-slate-500">
                  Për deklaratat (TVSH, pagat, tatimi në burim, këstet), dokumentet që kërkon zyra dhe afatet e veta të kalendarit, me detyrat urgjente
                  si kuponët fiskalë të refuzuar dhe lëvizjet bankare pa përputhje. Një email në ditë, vetëm kur ka diçka.
                </span>
              </span>
            </label>
            {prefs.deadlineDigest && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-6 text-sm">
                <span className="text-slate-600">Kur:</span>
                {[...prefs.digestChoices].sort((a, b) => b - a).map((d) => (
                  <label key={d} className="flex items-center gap-1.5">
                    <input type="checkbox" checked={prefs.digestDays.includes(d)} onChange={() => toggleDay(d)} />
                    {d === 0 ? 'ditën e afatit' : d === 1 ? '1 ditë para' : `${d} ditë para`}
                  </label>
                ))}
              </div>
            )}
            {msg && <p className="text-sm text-green-700">{msg}</p>}
          </div>
        )}
        {prefs && <CalendarFeed />}
        <UpdateSettings />
      </main>
    </>
  );
}

/** Lidhja e kalendarit për telefonin: afatet shfaqen te Google/Apple/Outlook Calendar me njoftimet e telefonit. */
function CalendarFeed() {
  const [feed, setFeed] = useState<Feed>();
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  useEffect(() => { api<Feed>('/me/calendar-feed').then(setFeed, (e) => setError(e.message)); }, []);
  const create = async () => {
    if (feed?.active && !confirm('Lidhja e vjetër do të ndalojë së punuari në telefonat ku është shtuar. Të krijohet një e re?')) return;
    try {
      const { token } = await api<{ token: string }>('/me/calendar-feed', { method: 'POST' });
      setUrl(`${window.location.origin}/api/calendar/feed/${token}.ics`);
      setFeed(await api<Feed>('/me/calendar-feed'));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const remove = async () => {
    if (!confirm('Të çaktivizohet lidhja? Afatet do të zhduken nga kalendari i telefonit.')) return;
    await api('/me/calendar-feed', { method: 'DELETE' }).then(async () => { setUrl(undefined); setFeed(await api<Feed>('/me/calendar-feed')); }, (e) => setError(e.message));
  };
  const webcal = url?.replace(/^https?:/, 'webcal:');
  const local = typeof window !== 'undefined' && /^(localhost|127\.|192\.168\.|10\.)/.test(window.location.hostname);
  return (
    <div className="card space-y-3 text-sm">
      <h2 className="font-semibold">Afatet në kalendarin e telefonit</h2>
      <p className="text-slate-600">
        Shtoni afatet e të gjitha bizneseve te Google Calendar, kalendari i iPhone-it ose Outlook. Telefoni ju njofton në orën 09:00 sipas ditëve të zgjedhura më sipër,
        dhe kalendari përditësohet vetë disa herë në ditë.
      </p>
      {error && <p className="text-red-700">{error}</p>}
      {url ? (
        <div className="space-y-2 rounded-md bg-slate-50 p-3">
          <p className="font-medium">Lidhja juaj (ruajeni si fjalëkalim, shfaqet vetëm tani):</p>
          <div className="flex gap-2">
            <input className="input font-mono text-xs" readOnly value={url} onFocus={(e) => e.target.select()} />
            <button className="btn-secondary whitespace-nowrap" onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true))}>{copied ? 'U kopjua' : 'Kopjo'}</button>
          </div>
          <div className="flex flex-wrap gap-3">
            <a className="text-blue-700 hover:underline" href={webcal}>Hap në iPhone / Outlook</a>
            <a className="text-blue-700 hover:underline" target="_blank" rel="noreferrer" href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal!)}`}>Shto te Google Calendar</a>
          </div>
          {local && <p className="text-amber-800">Kjo adresë është lokale: telefoni e lexon vetëm kur aplikacioni është në një server të arritshëm nga interneti.</p>}
        </div>
      ) : feed?.active ? (
        <p className="text-slate-600">Lidhja është aktive{feed.lastUsedAt ? `, lexuar së fundi më ${new Date(feed.lastUsedAt).toLocaleString('sq-AL', { timeZone: 'Europe/Belgrade' })}` : ', ende pa u lexuar'}.</p>
      ) : null}
      <div className="flex gap-2">
        <button className="btn" onClick={create}>{feed?.active ? 'Krijo lidhje të re' : 'Krijo lidhjen'}</button>
        {feed?.active && <button className="btn-secondary" onClick={remove}>Çaktivizo</button>}
      </div>
    </div>
  );
}
