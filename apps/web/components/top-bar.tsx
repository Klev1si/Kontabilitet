'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, type Me } from '@/lib/api';

export function TopBar({ me, title, children }: { me?: Me; title?: React.ReactNode; children?: React.ReactNode }) {
  const router = useRouter();
  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    router.push('/login');
  }
  return (
    <header className="border-b border-slate-200 bg-white print:hidden">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
        <Link href="/" className="font-semibold text-blue-800">Kontabilist</Link>
        {title && (
          <>
            <span className="text-slate-300" aria-hidden>/</span>
            <span className="min-w-0 truncate font-medium text-slate-800">{title}</span>
            <Link href="/" className="hidden whitespace-nowrap text-xs text-slate-500 sm:inline hover:text-slate-800 hover:underline">Ndrysho</Link>
          </>
        )}
        <div className="ml-auto flex items-center gap-4 text-sm">
          <Link href="/settings" className="whitespace-nowrap text-slate-600 hover:underline">{me ? me.fullName : 'Cilësimet'}</Link>
          <button onClick={logout} className="text-slate-600 hover:underline">Dil</button>
        </div>
      </div>
      {children && <div className="mx-auto max-w-6xl border-t border-slate-100 px-4 sm:px-6">{children}</div>}
    </header>
  );
}
