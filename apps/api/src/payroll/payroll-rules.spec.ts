import { describe, expect, it } from 'vitest';
import { computeLine, dueDate, monthEnd, ruleFor, wageTax } from './payroll-rules';
import Decimal from 'decimal.js';

describe('rregullat e pagave', () => {
  const now = ruleFor('2026-11-30');

  it('shkallët 0 / 8 / 10% nga gushti 2024', () => {
    expect(now.validFrom).toBe('2024-08-23');
    expect(wageTax(new Decimal(250), true, now).toFixed(2)).toBe('0.00');
    expect(wageTax(new Decimal(450), true, now).toFixed(2)).toBe('16.00');
    expect(wageTax(new Decimal(950), true, now).toFixed(2)).toBe('66.00');
    expect(wageTax(new Decimal(950), false, now).toFixed(2)).toBe('95.00');
  });

  it('paga 1.000 € te punëdhënësi primar', () => {
    // pensioni 50, e tatueshme 950, tatimi 16 + 50 = 66, neto 884
    expect(computeLine('1000', true, now)).toEqual({
      gross: '1000.00', pensionEmployee: '50.00', pensionEmployer: '50.00', taxable: '950.00', tax: '66.00', net: '884.00',
    });
  });

  it('rregullat e vjetra 0 / 4 / 8 / 10% para 23.08.2024', () => {
    const old = ruleFor('2024-07-31');
    // 500 bruto → 475 e tatueshme: 0 + 170×4% + 200×8% + 25×10% = 6.80 + 16 + 2.50 = 25.30
    expect(computeLine('500', true, old).tax).toBe('25.30');
  });

  it('rrumbullakimi dhe datat', () => {
    expect(computeLine('333.33', true, now)).toMatchObject({ pensionEmployee: '16.67', taxable: '316.66', tax: '5.33', net: '311.33' });
    expect(monthEnd(2026, 2)).toBe('2026-02-28');
    expect(dueDate(2026, 12, now)).toBe('2027-01-15');
  });
});
