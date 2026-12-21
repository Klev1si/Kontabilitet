'use client';

import { BrandLogo } from '@/components/brand-logo';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, type Me } from '@/lib/api';
import { InstallApp } from '@/components/pwa';
import { ThemePicker } from '@/components/theme';
import { pendingCount } from '@/lib/offline-vault';

export function TopBar({ me, title, children }: { me?: Me; title?: React.ReactNode; children?: React.ReactNode }) {
  const router = useRouter();
  async function logout() {
    // Shitjet pa lidhje nuk fshihen (janë shitje të vërteta): mbeten këtu derisa dikush me leje të hapë arkën
    const waiting = await pendingCount().catch(() => -1);
    if (waiting < 0 && !confirm('Nuk u kontrolluan shitjet në pritje. Mos i pastro të dhënat e shfletuesit. Të dilni?')) return;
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
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 px-4 py-1 sm:flex-nowrap sm:px-6 sm:py-3">
        <Link href="/" className="inline-flex shrink-0 items-center max-sm:min-h-11"><BrandLogo compact /></Link>
        {title && (
          <>
            <span className="hidden text-slate-300 sm:inline" aria-hidden>/</span>
            <span className="min-w-0 truncate font-medium text-slate-800 max-sm:order-last max-sm:w-full max-sm:pb-2 max-sm:text-sm">{title}</span>
            <Link href="/" className="hidden whitespace-nowrap text-xs text-slate-500 sm:inline hover:text-slate-800 hover:underline">Ndrysho</Link>
          </>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-1 text-sm sm:gap-3">
          <InstallApp className="hidden sm:inline" />
          <ThemePicker compact />
          <Link href="/settings" className="truncate text-slate-600 hover:underline max-sm:py-3">{me ? me.fullName : 'Cilësimet'}</Link>
          <button onClick={logout} className="text-slate-600 hover:underline max-sm:size-11">Dil</button>
        </div>
      </div>
      {children && <div className="mx-auto max-w-6xl border-t border-slate-100 px-4 sm:px-6">{children}</div>}
    </header>
  );
}
