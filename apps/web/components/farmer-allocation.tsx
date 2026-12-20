import { eur } from '@/lib/api';
import { farmerPayment } from '@/lib/farmer-payment';

export type Allocation = { invoiceId: string; amount: string; treatment?: 'tax' | 'ordinary' };

export function paymentAllocation(a: Allocation, cents: number) {
  const value = (cents / 100).toFixed(2);
  const tax = a.treatment === 'tax' ? farmerPayment(value) : null;
  return {
    invoiceId: a.invoiceId,
    amount: tax ? (tax.net / 100).toFixed(2) : value,
    farmerGross: a.treatment === 'tax' ? value : a.treatment === 'ordinary' ? null : undefined,
  };
}

export function FarmerAllocation({ row, cents, onChange }: {
  row: Allocation; cents: number; onChange: (choice: Allocation['treatment']) => void;
}) {
  const calc = farmerPayment((cents / 100).toFixed(2));
  return <div className="basis-full space-y-1">
    <label className="block">Pagesa e fermerit · B.I.
      <select className="input" value={row.treatment ?? ''} onChange={e => onChange(e.target.value as Allocation['treatment'])}>
        <option value="">Konfirmo trajtimin e pagesës…</option>
        <option value="tax">Produkte bujqësore të kualifikuara · mbaj 3%</option>
        <option value="ordinary">Kam verifikuar që kjo pagesë nuk i nënshtrohet mbajtjes 3%</option>
      </select>
    </label>
    {row.treatment === 'tax' && <p aria-live="polite">Shëno këstin bruto në fushën e shumës.
      {calc ? <strong> Tatimi {eur(calc.tax / 100)} € · Neto {eur(calc.net / 100)} €</strong> : ' Kontrollo shumën.'}
    </p>}
  </div>;
}
