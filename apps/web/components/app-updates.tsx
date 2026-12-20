'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { buildDate, currentBuild, history, readBuild, versionLabel } from '@/lib/app-version';

const snoozeKey = 'km.update.later';
const interval = 5 * 60_000;
type Status = 'idle' | 'checking' | 'current' | 'available' | 'failed' | 'applying';
type Updates = { status: Status; target: string | null; check: () => void; apply: () => void };
const UpdateContext = createContext<Updates | null>(null);

function postponed(build: string) {
  try {
    const value = JSON.parse(localStorage.getItem(snoozeKey) || 'null');
    return value?.build === build && Number(value.until) > Date.now();
  } catch { return false; }
}

async function fetchBuild() {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch('/app-version', { cache: 'no-store', signal: controller.signal });
    if (!res.ok) throw new Error('Versioni nuk u lexua');
    return readBuild(await res.json());
  } finally {
    window.clearTimeout(timer);
  }
}

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('idle');
  const [target, setTarget] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const inFlight = useRef(false);
  const later = useRef<{ build: string; until: number } | null>(null);

  const check = useCallback(async (apply = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setStatus(apply ? 'applying' : 'checking');
    try {
      const build = await fetchBuild();
      if (build === currentBuild) {
        setVisible(false); setTarget(null); setStatus('current');
        return;
      }
      if (apply) {
        // Only reload after consent and a fresh successful response. Keep offline sales and caches.
        window.location.reload();
        return;
      }
      setTarget(build);
      setStatus('available');
      const muted = later.current;
      setVisible(!(muted?.build === build && muted.until > Date.now()) && !postponed(build));
    } catch {
      setStatus('failed');
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    function refresh() {
      if (document.visibilityState === 'visible') void check();
    }
    refresh();
    const timer = window.setInterval(refresh, interval);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('pageshow', refresh);
    function sync(event: StorageEvent) {
      if (event.key === snoozeKey) refresh();
    }
    window.addEventListener('storage', sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('storage', sync);
    };
  }, [check]);

  function defer() {
    if (!target) return;
    later.current = { build: target, until: Date.now() + 6 * 60 * 60_000 };
    try { localStorage.setItem(snoozeKey, JSON.stringify(later.current)); } catch { /* Session only. */ }
    setVisible(false);
  }
  function apply() {
    if (target && window.confirm('Faqja do të ringarkohet. Ruaj ndryshimet e papërfunduara para se të vazhdosh. Të përditësohet tani?')) {
      void check(true);
    }
  }
  const busy = status === 'checking' || status === 'applying';
  return <UpdateContext.Provider value={{ status, target, check: () => void check(), apply }}>
    {children}
    {visible && target && <aside aria-label="Përditësimi i aplikacionit"
      className="fixed inset-x-3 z-[80] mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:left-auto sm:right-5 sm:w-96 print:hidden"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)' }}>
      <div aria-live="polite">
        <h2 className="flex items-center gap-2 font-semibold"><span className="h-2 w-2 rounded-full bg-green-600" />Version i ri i disponueshëm</h2>
        <p className="mt-1 text-sm text-slate-600">KM Kontabiliteti · {versionLabel(target)}</p>
        {status === 'failed' && <p className="mt-2 text-sm text-amber-800">Lidhja dështoi. Provo përsëri kur të kesh internet.</p>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy} onClick={apply}>Përditëso tani</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={defer}>Më vonë</button>
      </div>
    </aside>}
  </UpdateContext.Provider>;
}

export function UpdateSettings() {
  const updates = useContext(UpdateContext);
  if (!updates) return null;
  const { status, target, check, apply } = updates;
  const busy = status === 'checking' || status === 'applying';
  return <section className="card space-y-4 text-sm" id="perditesimet">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold">Përditësimet e aplikacionit</h2>
      <button type="button" className="btn-secondary" disabled={busy} onClick={check}>Kontrollo për përditësime</button>
    </div>
    <dl className="grid gap-3 sm:grid-cols-2">
      <div><dt className="text-slate-500">Versioni aktual</dt><dd className="font-medium tabular-nums">{versionLabel(currentBuild)}</dd></div>
      <div><dt className="text-slate-500">Përditësimi i fundit</dt>
        <dd><time dateTime={currentBuild} suppressHydrationWarning>{buildDate(currentBuild)}</time></dd>
      </div>
    </dl>
    <div role="status" className="flex flex-wrap items-center gap-2">
      {status === 'current' && <span className="text-green-700">Ke versionin më të fundit.</span>}
      {status === 'failed' && <span className="text-amber-800">Kontrolli dështoi. Verifiko lidhjen dhe provo përsëri.</span>}
      {busy && (status === 'applying' ? 'Duke përditësuar…' : 'Duke kontrolluar…')}
      {target && status === 'available' && <>
        <span>Versioni {versionLabel(target)} është gati.</span>
        <button type="button" className="btn" onClick={apply}>Përditëso tani</button>
      </>}
    </div>
    <details className="border-t border-slate-200 pt-3">
      <summary className="cursor-pointer font-medium">Historiku i ndryshimeve</summary>
      <ol className="mt-3 space-y-4">
        <li>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h3 className="font-semibold">Njoftimet për përditësime</h3>
            <time dateTime={currentBuild} suppressHydrationWarning className="text-xs text-slate-500">{buildDate(currentBuild)}</time>
          </div>
          <p>Tani mund të zgjedhësh kur ta ringarkosh aplikacionin. “Më vonë” e shtyn njoftimin për gjashtë orë.</p>
        </li>
        {history.map(entry => <li key={entry.title}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h3 className="font-semibold">{entry.title}</h3><span className="text-xs text-slate-500">{entry.date}</span>
          </div>
          <ul className="list-disc space-y-1 pl-5">{entry.changes.map(change => <li key={change}>{change}</li>)}</ul>
        </li>)}
      </ol>
    </details>
  </section>;
}
