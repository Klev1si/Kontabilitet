'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, type Me } from '@/lib/api';
import { InstallApp } from '@/components/pwa';

export function TopBar({ me, title, children }: { me?: Me; title?: React.ReactNode; children?: React.ReactNode }) {
  const router = useRouter();
  async function logout() {
    // Shitjet pa lidhje nuk fshihen (janë shitje të vërteta): mbeten këtu derisa dikush me leje të hapë arkën
    const waiting = Object.keys(localStorage).filter((k) => k.startsWith('kontabilist.offline-sales.'))
      .reduce((n, k) => n + (JSON.parse(localStorage.getItem(k) ?? '[]') as unknown[]).length, 0);
    if (waiting > 0 && !confirm(`${waiting} shitje pa lidhje ende nuk janë dërguar. Mbeten në këtë shfletues dhe dërgohen kur të hapet sërish arka. Të dilni?`)) return;
    await api('/auth/logout', { method: 'POST' });
    // Kopjet e të dhënave për arkën pa lidhje i përkasin këtij përdoruesi
    if ('caches' in window) {
      await caches.delete('kontabilist-data').catch(() => undefined);
      await caches.delete('kontabilist-share').catch(() => undefined);
    }
    router.push('/login');
  }
  return (
    <header className="border-b border-slate-200 bg-white print:hidden">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
        <Link href="/" className="font-semibold text-blue-800">KM Kontabiliteti</Link>
        {title && (
          <>
            <span className="text-slate-300" aria-hidden>/</span>
            <span className="min-w-0 truncate font-medium text-slate-800">{title}</span>
            <Link href="/" className="hidden whitespace-nowrap text-xs text-slate-500 sm:inline hover:text-slate-800 hover:underline">Ndrysho</Link>
          </>
        )}
        <div className="ml-auto flex items-center gap-4 text-sm">
          <InstallApp className="hidden sm:inline" />
          <Link href="/settings" className="whitespace-nowrap text-slate-600 hover:underline">{me ? me.fullName : 'Cilësimet'}</Link>
          <button onClick={logout} className="text-slate-600 hover:underline">Dil</button>
        </div>
      </div>
      {children && <div className="mx-auto max-w-6xl border-t border-slate-100 px-4 sm:px-6">{children}</div>}
    </header>
  );
}
