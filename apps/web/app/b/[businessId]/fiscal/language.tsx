'use client';

import { useEffect, useState } from 'react';
import { PAYMENT_LABEL, STATUS_LABEL } from '@/lib/fiscal';

const paymentsSr: typeof PAYMENT_LABEL = {
  cash: 'Gotovina', card: 'Kartica', voucher: 'Vaučer', cheque: 'Ček', crypto: 'Kriptovaluta', other: 'Ostalo',
};
const statusesSr: typeof STATUS_LABEL = { pending: 'Na čekanju', sent: 'Poslato', rejected: 'Odbijeno' };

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
    payments: sr ? paymentsSr : PAYMENT_LABEL,
    statuses: sr ? statusesSr : STATUS_LABEL,
  };
}

export type PosLanguage = ReturnType<typeof usePosLanguage>;
