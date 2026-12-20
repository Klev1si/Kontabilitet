type Receipt = { id: string; reference: string | null; date: string; amount: string; kind?: 'tax' | 'pension' };
export type Obligation = {
  key: string; kind: string; month: number; title: string; due: string; end: string; href: string;
  id?: string; filedOn?: string; reference?: string; amount?: string; remaining: string | null;
  paid: string; payments: Receipt[]; ownerPeriod?: string; detail?: string;
};
type Owner = {
  quarters: {
    quarter: number; form: string; deadline: string; to: string; taxDue: string; pensionMinimum: string;
    taxOutstanding: string; pensionOutstanding: string; taxPaid: string; pensionPaid: string;
  }[];
  annual: { form: string | null; deadline: string; toPay: string; finalPaid: string };
  warnings: string[];
  payments: (Receipt & { quarter: number; kind: 'tax' | 'pension' })[];
  filings: { id: string; period: string; reference: string; date: string }[];
};
export type Center = { today: string; rows: Obligation[]; owner: Owner | null };
export const addMoney = (values: string[]) => {
  const total = values.reduce((n, v) => {
    const [units, fraction = ''] = v.split('.');
    return n + BigInt(units) * 100n + BigInt(fraction.padEnd(2, '0'));
  }, 0n);
  return String(total / 100n) + '.' + String(total % 100n).padStart(2, '0');
};

export function obligations(data: Center, year: number): Obligation[] {
  const rows = [...data.rows];
  const owner = data.owner;
  if (owner) {
    const ownerFields = (period: string, quarter: number) => {
      const filing = owner.filings.find(f => f.period === period);
      return {
        ownerPeriod: period, key: 'owner:' + period, kind: 'owner', href: 'owner?year=' + year,
        id: filing?.id, filedOn: filing?.date, reference: filing?.reference,
        payments: owner.payments.filter(p => p.quarter === quarter),
      };
    };
    for (const q of owner.quarters) {
      rows.push({
        ...ownerFields(q.form + '-' + q.quarter, q.quarter),
        title: q.form + ' · Tatimi dhe pensioni i pronarit · TM' + q.quarter + ' ' + year,
        month: q.quarter * 3, due: q.deadline, end: q.to,
        amount: addMoney([q.taxDue, q.pensionMinimum]), paid: addMoney([q.taxPaid, q.pensionPaid]),
        remaining: addMoney([q.taxOutstanding, q.pensionOutstanding]),
        detail: 'Mbeten për tatim ' + q.taxOutstanding + ' € dhe për pensionin minimal ' + q.pensionOutstanding + ' €.',
      });
    }
    const a = owner.annual;
    if (a.form === 'PD') rows.push({
      ...ownerFields('PD-0', 0), title: 'PD · Deklarata vjetore e pronarit · ' + year,
      month: 12, end: year + '-12-31', due: a.deadline, amount: addMoney([a.toPay, a.finalPaid]),
      remaining: a.toPay, paid: a.finalPaid,
    });
  }
  return rows.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
}

export function progress(row: Obligation, today: string) {
  const filed = !!row.id;
  const settled = filed && row.remaining !== null && Number(row.remaining) === 0;
  const open = !filed && today <= row.end;
  const overdue = !settled && today > row.due;
  const label = open ? 'Në vazhdim' : !filed ? 'Për deklarim' : settled
    ? Number(row.paid) > 0 ? 'Paguar' : 'Pa pagesë'
    : Number(row.paid) > 0 ? 'Paguar pjesërisht' : 'Deklaruar';
  return { settled, open, overdue, filed, label };
}
