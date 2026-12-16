'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, type Me } from '@/lib/api';

export function TopBar({ me, children }: { me?: Me; children?: React.ReactNode }) {
  const router = useRouter();
  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    router.push('/login');
  }
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3">
        <Link href="/" className="font-semibold text-blue-800">KM Kontabiliteti</Link>
        <nav className="flex flex-1 gap-4 text-sm">{children}</nav>
        {me && <Link href="/security" className="text-sm text-slate-500 hover:underline" title="Siguria e llogarisë">{me.fullName}</Link>}
        {!me && <Link href="/security" className="text-sm text-slate-500 hover:underline">Siguria</Link>}
        <button onClick={logout} className="text-sm text-slate-600 hover:underline">Dil</button>
      </div>
    </header>
  );
}
