import { describe, expect, it } from 'vitest';
import { vatActiveOn } from './vat-status';

describe('vatActiveOn', () => {
  it('pa datë: gjithmonë kur është i regjistruar', () => {
    expect(vatActiveOn({ vatRegistered: true, vatRegisteredFrom: null }, '2020-01-01')).toBe(true);
    expect(vatActiveOn({ vatRegistered: false, vatRegisteredFrom: null }, '2026-01-01')).toBe(false);
  });
  it('me datë: nga ajo ditë e tutje', () => {
    const s = { vatRegistered: true, vatRegisteredFrom: '2026-09-15' };
    expect(vatActiveOn(s, '2026-09-14')).toBe(false);
    expect(vatActiveOn(s, '2026-09-15')).toBe(true);
  });
});
