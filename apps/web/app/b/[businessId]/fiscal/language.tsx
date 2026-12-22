'use client';

import { useEffect, useState } from 'react';
import { ENV_LABEL, TAX_LABEL, PAYMENT_LABEL, STATUS_LABEL } from '@/lib/fiscal';

const paymentsSr: typeof PAYMENT_LABEL = {
  cash: 'Gotovina', card: 'Kartica', voucher: 'Vaučer', cheque: 'Ček', crypto: 'Kriptovaluta', other: 'Ostalo',
};
const statusesSr: typeof STATUS_LABEL = { pending: 'Na čekanju', sent: 'Poslato', rejected: 'Odbijeno' };

// Only translate known local errors. Preserve messages supplied by the server.
const offlineMessagesSr = new Map([
  ['Ruajtja e sigurt kërkon HTTPS dhe shfletues të përditësuar.', 'Bezbedno čuvanje zahteva HTTPS i ažuriran pregledač.'],
  ['Nuk u konfirmua leximi ose ruajtja e radhës së enkriptuar. Mos i fshi të dhënat e shfletuesit. Kontrollo hapësirën dhe provo përsëri.',
    'Čitanje ili čuvanje šifrovanog reda nije potvrđeno. Ne brišite podatke pregledača. Proverite slobodan prostor i pokušajte ponovo.'],
  ['Përgjigjja e sinkronizimit është e paplotë. Shitjet mbeten në radhë.', 'Odgovor na sinhronizaciju je nepotpun. Prodaje ostaju u redu.'],
  ['Serveri e refuzoi shitjen', 'Server je odbio prodaju'],
]);

export function offlineMessage(message: string, sr: boolean) {
  return sr ? offlineMessagesSr.get(message) ?? message : message;
}

export function usePosLanguage() {
  const [sr, setSr] = useState(false);
  useEffect(() => {
    try { setSr(localStorage.getItem('pos.language') === 'sr'); } catch {}
  }, []);
  const selector = (
    <label className="flex items-center gap-2 text-sm print:hidden">
      Gjuha e arkës / Jezik kase
      <select className="rounded border p-2" value={sr ? 'sr' : 'sq'} onChange={e => {
        setSr(e.target.value === 'sr');
        try { localStorage.setItem('pos.language', e.target.value); } catch {}
      }}><option value="sq">Shqip</option><option value="sr">Srpski (latinica)</option></select>
    </label>
  );
  return {
    sr, selector, lang: sr ? 'sr-Latn' : 'sq',
    t: (sq: string, latin: string) => sr ? latin : sq,
    environments: sr ? { ...ENV_LABEL, simulation: 'Simulacija', production: 'Produkcija (ATK)' } : ENV_LABEL,
    taxes: sr ? { ...TAX_LABEL, exempt: 'Oslobođeno' } : TAX_LABEL,
    payments: sr ? paymentsSr : PAYMENT_LABEL,
    statuses: sr ? statusesSr : STATUS_LABEL,
  };
}

export type PosLanguage = ReturnType<typeof usePosLanguage>;
