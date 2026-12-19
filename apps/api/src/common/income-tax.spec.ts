import { describe, expect, it } from 'vitest';
import { annualProfitTax, annualReturnDue, grossQuarterTax, prepaymentDue, quarterRange } from './income-tax';

describe('parapagimet tremujore: afatet dhe normat', () => {
  it('tremujorët dhe afatet: 15 prill, 15 korrik, 15 tetor, 15 janar; vjetorja 31 mars', () => {
    expect(quarterRange(2025, 1)).toEqual({ from: '2025-01-01', to: '2025-03-31' });
    expect(quarterRange(2024, 4)).toEqual({ from: '2024-10-01', to: '2024-12-31' });
    expect([1, 2, 3, 4].map((q) => prepaymentDue(2025, q))).toEqual(['2025-04-15', '2025-07-15', '2025-10-15', '2026-01-15']);
    expect(annualReturnDue(2025)).toBe('2026-03-31');
  });

  it('TAK 10%; TAP me shkallët vjetore 0 / 8 / 10% (më parë 0 / 4 / 8 / 10%); humbja = 0', () => {
    expect(annualProfitTax('corporate', '12345.67', 2025).toFixed(2)).toBe('1234.57');
    // 3.000 × 0% + 2.400 × 8% + 4.600 × 10%
    expect(annualProfitTax('personal', '10000', 2025).toFixed(2)).toBe('652.00');
    // Rregullat para 23.08.2024: 960 × 0% + 2.040 × 4% + 2.400 × 8% + 4.600 × 10%
    expect(annualProfitTax('personal', '10000', 2023).toFixed(2)).toBe('733.60');
    expect(annualProfitTax('corporate', '-500', 2025).toFixed(2)).toBe('0.00');
    expect(annualProfitTax('gross_trade', '10000', 2025).toFixed(2)).toBe('0.00');
  });

  it('sipas qarkullimit: 3% ose 9%, minimumi 37,50 € kur ka të hyra, 0 pa të hyra', () => {
    expect(grossQuarterTax('gross_trade', '5000').toFixed(2)).toBe('150.00');
    expect(grossQuarterTax('gross_services', '5000').toFixed(2)).toBe('450.00');
    expect(grossQuarterTax('gross_trade', '200').toFixed(2)).toBe('37.50');
    expect(grossQuarterTax('gross_services', '0').toFixed(2)).toBe('0.00');
    expect(grossQuarterTax('corporate', '5000').toFixed(2)).toBe('0.00');
  });
});
