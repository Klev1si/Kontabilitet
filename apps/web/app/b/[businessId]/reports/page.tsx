'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';

const REPORTS = [
  { href: 'analytics', title: 'Analitika', text: 'Trendi, marzhet, klientët dhe artikujt kryesorë, parashikimi i parasë për 8 javë.' },
  { href: 'reports/balance-sheet', title: 'Bilanci i gjendjes', text: 'Asetet, detyrimet dhe kapitali në një datë.' },
  { href: 'reports/income', title: 'Pasqyra e të ardhurave', text: 'Të hyrat, shpenzimet dhe fitimi për një periudhë, me krahasim me vitin e kaluar.' },
  { href: 'reports/cash-flow', title: 'Rrjedha e parasë', text: 'Nga fitimi te ndryshimi i parasë: veprimtaria, investimet dhe financimi (metoda indirekte).' },
  { href: 'reports/equity', title: 'Ndryshimet në kapital', text: 'Kapitali në fillim, rezultati, kontributet dhe tërheqjet, kapitali në fund.' },
  { href: 'trial-balance', title: 'Bilanci provues', text: 'Qarkullimi dhe saldo e çdo llogarie.' },
  { href: 'reports/ledger', title: 'Kartela e llogarisë', text: 'Çdo lëvizje e një llogarie, me saldo pas çdo rreshti.' },
  { href: 'reports/partner', title: 'Kartela e partnerit', text: 'Faturat dhe pagesat e një klienti ose furnitori.' },
  { href: 'reports/aging', title: 'Mosha e borxheve', text: 'Kush na detyrohet dhe kujt i detyrohemi, sipas ditëve të vonesës.' },
];

export default function ReportsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Raportet</h1>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {REPORTS.map((r) => (
          <Link key={r.href} href={`/b/${businessId}/${r.href}`} className="card block p-5 hover:border-blue-300 hover:shadow">
            <h2 className="font-medium text-blue-800">{r.title}</h2>
            <p className="mt-1 text-sm text-slate-600">{r.text}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
