'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

const labels = { system: 'Sipas pajisjes', light: 'E çelët', dark: 'E errët' };
type Mode = keyof typeof labels;
const key = 'km.theme';
const query = '(prefers-color-scheme: dark)';
const Theme = createContext<{ mode: Mode; choose: (mode: Mode) => void } | null>(null);

function valid(value: string | null): Mode {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode | null>(null);
  useEffect(() => {
    setMode(valid(document.documentElement.dataset.mode ?? null));
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) setMode(valid(event.newValue));
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  useEffect(() => {
    if (!mode) return;
    const selected = mode;
    const media = window.matchMedia(query);
    function apply() {
      const dark = selected === 'dark' || (selected === 'system' && media.matches);
      document.documentElement.dataset.mode = selected;
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b1220' : '#1e40af');
    }
    apply();
    if (selected !== 'system') return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [mode]);

  function choose(next: Mode) {
    try { localStorage.setItem(key, next); } catch { /* Ruhet vetëm në këtë faqe. */ }
    setMode(next);
  }
  return <Theme.Provider value={{ mode: mode ?? 'system', choose }}>{children}</Theme.Provider>;
}

export function ThemePicker({ compact = false }: { compact?: boolean }) {
  const theme = useContext(Theme);
  if (!theme) return null;
  const options = Object.entries(labels).map(([value, name]) => <option key={value} value={value}>{name}</option>);
  if (!compact) return (
    <label className="flex flex-wrap items-center justify-between gap-3 text-sm font-medium">
      Pamja e aplikacionit
      <select className="input max-w-48" value={theme.mode} onChange={e => theme.choose(e.target.value as Mode)}>{options}</select>
    </label>
  );
  return (
    <label className="relative grid size-11 shrink-0 place-items-center rounded-lg text-slate-700 hover:bg-slate-100 focus-within:ring-2 focus-within:ring-blue-500 print:hidden"
      title={'Pamja e aplikacionit · ' + labels[theme.mode]}>
      <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {theme.mode === 'system' ? <><rect x="2" y="4" width="20" height="14" rx="2" /><path d="M12 18v3m-4 0h8" /></>
          : theme.mode === 'dark' ? <path d="M21 14a9 9 0 0 1-11-11 9.2 9.2 0 1 0 11 11Z" />
          : <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>}
      </svg>
      <select className="absolute inset-0 size-full cursor-pointer text-base opacity-0" aria-label="Pamja e aplikacionit"
        value={theme.mode} onChange={e => theme.choose(e.target.value as Mode)}>{options}</select>
    </label>
  );
}
