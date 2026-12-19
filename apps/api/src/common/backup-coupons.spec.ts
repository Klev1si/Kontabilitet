import { describe, expect, it } from 'vitest';
import { nextFree, numberGaps, outageDeadlines } from './backup-coupons';

describe('blloku rezervë', () => {
  it('afatet: 48 orë për rregullim, pastaj 5 ditë për regjistrim', () => {
    const d = outageDeadlines(new Date('2026-03-02T08:00:00Z'));
    expect(d.repairBy.toISOString()).toBe('2026-03-04T08:00:00.000Z');
    expect(d.registerBy.toISOString()).toBe('2026-03-09T08:00:00.000Z');
  });

  it('vrimat dhe numri i radhës', () => {
    expect(numberGaps(101, [101, 102, 105, 104])).toEqual([103]);
    expect(numberGaps(1, [])).toEqual([]);
    expect(nextFree(101, 105, [101, 102, 104])).toBe(103);
    expect(nextFree(1, 2, [1, 2])).toBeNull();
  });
});
