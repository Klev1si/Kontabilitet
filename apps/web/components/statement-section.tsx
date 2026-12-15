import { eur } from '@/lib/api';

export type StatementLine = { id: string; code: string; name: string; amount: string };

/** Një seksion i një pasqyre financiare: llogaritë dhe totali. */
export function StatementSection({ title, lines, total, totalLabel, empty }: {
  title: string; lines: StatementLine[]; total: string; totalLabel: string; empty: string;
}) {
  return (
    <div className="card p-0">
      <h2 className="border-b border-slate-200 px-4 py-3 font-semibold">{title}</h2>
      <table className="table">
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td className="w-20 tabular-nums text-slate-500">{l.code}</td>
              <td>{l.name}</td>
              <td className="num">{eur(l.amount)}</td>
            </tr>
          ))}
          {lines.length === 0 && <tr><td colSpan={3} className="text-center text-slate-500">{empty}</td></tr>}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td colSpan={2} className="px-3 py-2">{totalLabel}</td>
            <td className="num px-3 py-2">{eur(total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
