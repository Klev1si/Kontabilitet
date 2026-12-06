import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { dueThrough, monthIndex, schedule, targetThrough, taxDepreciation } from './depreciation';

const a = { cost: '1000.00', salvage: '0', openingAccumulated: '0', lifeMonths: 36, depreciationStart: '2026-02-01' };

describe('amortizimi linear', () => {
  it('shuma kumulative e rrumbullakosur: 1000 / 36 muaj mbyllet saktë', () => {
    const s = schedule(a);
    expect(s).toHaveLength(36);
    expect(s[0]).toEqual({ month: '2026-02-01', amount: '27.78', accumulated: '27.78', bookValue: '972.22' });
    expect([s[1].amount, s[2].amount]).toEqual(['27.78', '27.77']);
    expect(s.at(-1)).toMatchObject({ month: '2029-01-01', accumulated: '1000.00', bookValue: '0.00' });
    expect(s.reduce((t, r) => t.plus(r.amount), new Decimal(0)).toFixed(2)).toBe('1000.00');
  });

  it('para fillimit 0, pas jetës vlera e plotë; vlera e mbetur dhe amortizimi i sjellë', () => {
    expect(targetThrough(a, monthIndex('2026-01-01')).toFixed(2)).toBe('0.00');
    expect(targetThrough(a, monthIndex('2035-01-01')).toFixed(2)).toBe('1000.00');
    const b = { ...a, salvage: '100', openingAccumulated: '300', lifeMonths: 12 };
    expect(schedule(b)[0]).toMatchObject({ amount: '50.00', accumulated: '350.00', bookValue: '650.00' });
    expect(schedule(b).at(-1)).toMatchObject({ accumulated: '900.00', bookValue: '100.00' });
  });

  it('kapja e muajve të mbetur: nga muaji pas të fundit të postuar deri te muaji i kërkuar', () => {
    const r = dueThrough(a, monthIndex('2026-04-01'), new Decimal(0), null)!;
    expect(r).toEqual({ fromMonth: '2026-02-01', toMonth: '2026-04-01', amount: new Decimal('83.33') });
    const n = dueThrough(a, monthIndex('2026-05-01'), new Decimal('83.33'), monthIndex('2026-04-01'))!;
    expect([n.fromMonth, n.toMonth, n.amount.toFixed(2)]).toEqual(['2026-05-01', '2026-05-01', '27.78']);
    expect(dueThrough(a, monthIndex('2026-04-01'), new Decimal('83.33'), monthIndex('2026-04-01'))).toBeNull();
    expect(dueThrough(a, monthIndex('2026-01-01'), new Decimal(0), null)).toBeNull();
  });

  it('tatimore: 20% nga muaji i blerjes, deri te kosto', () => {
    expect(taxDepreciation('1200', '20', '2026-07-15', null, 2026)).toEqual({ months: 6, before: '0.00', amount: '120.00', after: '120.00' });
    expect(taxDepreciation('1200', '20', '2026-07-15', null, 2027).amount).toBe('240.00');
    expect(taxDepreciation('1200', '20', '2026-07-15', null, 2031)).toMatchObject({ before: '1080.00', amount: '120.00' });
    expect(taxDepreciation('1200', '20', '2026-07-15', null, 2032).amount).toBe('0.00');
    expect(taxDepreciation('1200', '20', '2026-07-15', '2027-03-10', 2027)).toMatchObject({ months: 3, amount: '60.00' });
  });
});
