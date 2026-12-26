'use client';

import Link from 'next/link';
import { InstallApp } from '@/components/pwa';
import { usePathname } from 'next/navigation';
import { hasAccess } from '@/lib/access';
import { useEffect, useRef, useState } from 'react';

type Item = { href: string; label: string; also?: string[]; perm?: string | string[] };
type Entry = Item | { label: string; items: Item[] };

const NAV: Entry[] = [
  { href: '', label: 'Paneli', perm: 'office' },
  { href: 'documents', label: 'Dokumentet', perm: 'documents.upload' },
  { href: 'calendar', label: 'Kalendari', perm: 'office' },
  {
    label: 'Shitjet',
    items: [
      { href: 'crm', label: 'Klientët CRM', perm: ['partners.manage','crm.agent'] },
      { href: 'commercial', label: 'Dokumentet komerciale', perm: 'invoices.read' },
      { href: 'sales', label: 'Faturat e shitjes', perm: 'invoices.read' },
      { href: 'credit-notes', label: 'Kthimet (nota krediti)', perm: 'invoices.read' },
      { href: 'fiscal', label: 'Fiskalizimi', perm: ['fiscal.read', 'fiscal.issue', 'dining.terminal', 'dining.prepare'] },
      { href: 'fiscal/backup', label: 'Blloku rezervë', perm: 'fiscal.read' },
      { href: 'reminders', label: 'Kujtesat për pagesë', perm: 'invoices.read' },
    ],
  },
  {
    label: 'Blerjet',
    items: [
      { href: 'procurement', label: 'Furnizimi dhe porositë', perm: ['inventory.manage','supply.request'] },
      { href: 'purchases', label: 'Faturat e blerjes', perm: 'invoices.read' },
      { href: 'farmers', label: 'Blerjet nga fermerët', perm: 'invoices.read' },
      { href: 'purchase-credit-notes', label: 'Kthimet te furnitorët', perm: 'invoices.read' },
      { href: 'imports', label: 'Importi', perm: 'invoices.read' },
    ],
  },
  { href: 'inventory', label: 'Inventari', perm: 'inventory.read' },
  { href: 'projects', label: 'Projektet', perm: 'projects.manage' },
  {
    label: 'Banka & Arka',
    items: [
      { href: 'payments', label: 'Pagesat e faturave', perm: 'invoices.read' },
      { href: 'bank', label: 'Banka', perm: 'bank.read' },
      { href: 'cash', label: 'Arka', perm: 'cash.read' },
    ],
  },
  { href: 'branches', label: 'Degët', perm: ['branches.manage','branches.local'] },
      { href: 'hr', label: 'Personeli', perm: ['payroll.manage','hr.self'] },
  { href: 'payroll', label: 'Pagat', perm: 'payroll.read' },
  {
    label: 'Tatimet',
    items: [
      { href: 'declarations', label: 'Qendra e deklarimeve', perm: 'reports.read' },
      { href: 'agreements', label: 'Marrëveshjet me ATK', perm: 'reports.read' },
      { href: 'vat', label: 'TVSH', perm: 'reports.read' },
      { href: 'withholding', label: 'Tatimi në burim', perm: 'reports.read' },
      { href: 'prepayments', label: 'Parapagimet tremujore', perm: 'reports.read' },
      { href: 'owner', label: 'Detyrimet e pronarit', perm: 'reports.read' },
      { href: 'annual-return', label: 'Deklarata vjetore', perm: 'reports.read' },
    ],
  },
  { href: 'partners', label: 'Partnerët', perm: 'invoices.read' },
  {
    label: 'Kontabiliteti',
    items: [
      { href: 'automation', label: 'Automatizimi', perm: 'journal.read' },
      { href: 'journal', label: 'Regjistrimet', perm: 'journal.read' },
      { href: 'accounts', label: 'Plani kontabël', perm: 'journal.read' },
      { href: 'opening', label: 'Gjendja fillestare', perm: 'journal.read' },
      { href: 'assets', label: 'Asetet fikse', perm: 'assets.read' },
      { href: 'periods', label: 'Periudhat', perm: 'journal.read' },
      { href: 'audit', label: 'Gjurmët e veprimeve', perm: 'audit.read' },
    ],
  },
  {
    label: 'Raportet',
    items: [
      { href: 'reports', label: 'Raportet financiare', also: ['trial-balance'], perm: 'reports.read' },
      { href: 'finance', label: 'Menaxhimi financiar', perm: 'reports.read' },
      { href: 'analytics', label: 'Analitika', perm: 'reports.read' },
    ],
  },
  {
    label: 'Biznesi',
    items: [
      { href: 'settings', label: 'Të dhënat e biznesit', perm: 'office' },
      { href: 'users', label: 'Përdoruesit', perm: 'members.manage' },
    ],
  },
];

function isGroup(e: Entry): e is { label: string; items: Item[] } {
  return 'items' in e;
}

/** Menyja sipas lejeve: pa qasje (ende pa u ngarkuar) shfaqet vetëm Paneli. */
function visibleNav(access?: { role: string; permissions: string[] }): Entry[] {
  const can = (i: Item) => (access ? hasAccess(access, i.perm ?? null) : !i.perm);
  return NAV.flatMap((e): Entry[] => {
    if (!isGroup(e)) return can(e) ? [e] : [];
    const items = e.items.filter(can);
    return items.length ? [{ ...e, items }] : [];
  });
}

export function BusinessNav({ businessId, access }: { businessId: string; access?: { role: string; permissions: string[] } }) {
  const NAV = visibleNav(access);
  const pathname = usePathname();
  const base = `/b/${businessId}`;
  const [open, setOpen] = useState<string | null>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  const url = (i: Item) => (i.href ? `${base}/${i.href}` : base);
  const matches = (h: string) => pathname === `${base}/${h}` || pathname.startsWith(`${base}/${h}/`);
  const hrefs = NAV.flatMap((e) => ('items' in e ? e.items : [e])).flatMap((i) => (i.href ? [i.href, ...(i.also ?? [])] : []));
  // Faqja më e veçantë fiton: /fiscal/backup ndez "Blloku rezervë", jo edhe "Fiskalizimi"
  const active = (i: Item) =>
    i.href
      ? [i.href, ...(i.also ?? [])].some((h) => matches(h) && !hrefs.some((o) => o.startsWith(`${h}/`) && matches(o)))
      : pathname === base;

  // Mbyll menutë kur ndryshon faqja, kur klikohet jashtë ose me Escape.
  useEffect(() => {
    setOpen(null);
    menu.current?.close();
  }, [pathname]);
  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(null);
    }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const items = NAV.flatMap(e => isGroup(e) ? e.items : [e]);
  const shortcuts = ['','sales','purchases','documents','payroll','fiscal','calendar']
    .flatMap(href => items.filter(i => i.href === href)).slice(0, 3);
  const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
  const groups = [{ label: 'Kryesore', items: NAV.filter((e): e is Item => !isGroup(e)) }, ...NAV.filter(isGroup)]
    .map(g => ({ ...g, items: g.items.filter(i => normalize(g.label + ' ' + i.label).includes(normalize(search))) }))
    .filter(g => g.items.length);

  const tab = (on: boolean) =>
    `inline-flex items-center gap-1 whitespace-nowrap border-b-2 px-1 py-2.5 text-sm ${
      on ? 'border-blue-700 font-medium text-blue-700' : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
    }`;

  return (
    <div ref={ref}>
      {/* Ekrane të gjera: një rresht me grupe */}
      <nav className="hidden items-center gap-4 lg:flex" aria-label="Menyja e biznesit">
        {NAV.map((e) => {
          if (!isGroup(e)) {
            return (
              <Link key={e.label} href={url(e)} className={tab(active(e))} aria-current={active(e) ? 'page' : undefined}>
                {e.label}
              </Link>
            );
          }
          const on = e.items.some(active);
          const isOpen = open === e.label;
          return (
            <div key={e.label} className="relative">
              <button
                type="button"
                className={tab(on)}
                aria-expanded={isOpen}
                aria-haspopup="menu"
                onClick={() => setOpen(isOpen ? null : e.label)}
              >
                {e.label}
                <svg viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden>
                  <path d="M5.5 7.5 10 12l4.5-4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {isOpen && (
                <div role="menu" className="absolute left-0 top-full z-30 mt-1 min-w-52 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
                  {e.items.map((i) => (
                    <Link
                      key={i.href}
                      role="menuitem"
                      href={url(i)}
                      onClick={() => setOpen(null)}
                      className={`block px-4 py-2 text-sm ${active(i) ? 'bg-blue-50 font-medium text-blue-700' : 'text-slate-700 hover:bg-slate-50'}`}
                    >
                      {i.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <nav className="flex items-center justify-between gap-1 text-sm lg:hidden" aria-label="Qasje e shpejtë">
        {shortcuts.map(i => (
          <Link key={i.href} href={url(i)} aria-current={active(i) ? 'page' : undefined}
            className="flex min-h-11 min-w-0 items-center border-b-2 border-transparent text-slate-600 aria-[current=page]:border-blue-700 aria-[current=page]:text-blue-700">
            <span className="truncate">{i.href === 'sales' ? 'Shitjet' : i.href === 'purchases' ? 'Blerjet' : i.label}</span>
          </Link>
        ))}
        <button type="button" aria-haspopup="dialog" className="flex min-h-11 shrink-0 items-center gap-1 font-medium text-blue-800"
          onClick={() => menu.current?.showModal()}>
          <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.6" /></svg>
          Menyja
        </button>
      </nav>
      <dialog ref={menu} aria-label="Menyja e biznesit" onClose={() => setSearch('')}
        className="business-menu m-auto max-h-[90dvh] w-[min(94vw,32rem)] rounded-xl bg-white text-sm text-slate-800 shadow-xl backdrop:bg-slate-900/40">
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white px-4 pb-3">
          <div className="flex items-center justify-between gap-2">
            <strong className="truncate">{items.find(active)?.label ?? 'Menyja'}</strong>
            <button type="button" className="min-h-11 px-2 text-blue-700" onClick={() => menu.current?.close()}>Mbyll ✕</button>
          </div>
          <input className="input" type="search" placeholder="Kërko në meny" aria-label="Kërko në meny"
            value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <nav className="space-y-4 p-4" aria-label="Faqet e biznesit">
          {!groups.length && <p role="status">Nuk u gjet asnjë faqe.</p>}
          {groups.map(g => (
            <section key={g.label}>
              <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.label}</h2>
              <div className="grid grid-cols-2 gap-2">
                {g.items.map(i => <Link key={i.href} href={url(i)} onClick={() => menu.current?.close()}
                  aria-current={active(i) ? 'page' : undefined}
                  className="flex min-h-12 items-center rounded-lg bg-slate-50 px-3 py-2 [overflow-wrap:anywhere] aria-[current=page]:bg-blue-100 aria-[current=page]:text-blue-800">
                  {i.label}
                </Link>)}
              </div>
            </section>
          ))}
          <div className="grid border-t border-slate-200 text-blue-700">
            {access?.permissions.includes('documents.upload') && <Link href="/share" className="py-3">Dërgo dokument me foto</Link>}
            <Link href="/" className="py-3">Ndrysho biznesin</Link>
            <InstallApp className="mobile-install py-3" />
          </div>
        </nav>
      </dialog>
    </div>
  );
}
