import { describe, expect, it } from 'vitest';
import {
  annualIncomeTax, pensionDeduction, pensionMinimum, pensionSuggested, quarterDeadline, quarterRange, realQuarterAdvance, smallQuarterTax,
} from './owner-tax-math';

describe('Detyrimet e pronarit të biznesit individual', () => {
  it('tatimi tremujor IS sipas shembujve të ATK-së', () => {
    // Shembulli 1: tregti 5,000 + shërbime 2,000 → 330.00
    expect(smallQuarterTax(5000, 2000).tax.toFixed(2)).toBe('330.00');
    // Shembulli 2: tregti 2,000 + shërbime 800 → 132.00
    expect(smallQuarterTax(2000, 800).tax.toFixed(2)).toBe('132.00');
    // Shembulli 3: 33.00 ngrihet në minimumin 37.50
    const s = smallQuarterTax(500, 200);
    expect(s.computed.toFixed(2)).toBe('33.00');
    expect(s.tax.toFixed(2)).toBe('37.50');
    expect(s.minimumApplied).toBe(true);
    // pa të hyra: zero, por deklarohet
    expect(smallQuarterTax(0, 0).tax.toFixed(2)).toBe('0.00');
  });

  it('kontributi minimal pensional ndjek pagën minimale', () => {
    expect(pensionMinimum(2025, 4).toFixed(2)).toBe('105.00'); // 350 × 10% × 3
    expect(pensionMinimum(2026, 1).toFixed(2)).toBe('127.50'); // 425
    expect(pensionMinimum(2026, 3).toFixed(2)).toBe('150.00'); // 500
    expect(pensionSuggested(2026, 3, 4000).toFixed(2)).toBe('400.00');
    expect(pensionSuggested(2026, 3, -200).toFixed(2)).toBe('150.00');
  });

  it('TAP vjetor progresiv', () => {
    expect(annualIncomeTax(2026, 3000).toFixed(2)).toBe('0.00');
    expect(annualIncomeTax(2026, 5400).toFixed(2)).toBe('192.00');
    expect(annualIncomeTax(2026, 20000).toFixed(2)).toBe('1652.00'); // 192 + 14,600 × 10%
    expect(annualIncomeTax(2024, 5400).toFixed(2)).toBe('273.60'); // 81.60 + 192
  });

  it('zbritja e pensionit kufizohet në 30% të fitimit', () => {
    expect(pensionDeduction(10000, 500).toFixed(2)).toBe('500.00');
    expect(pensionDeduction(1000, 500).toFixed(2)).toBe('300.00');
  });

  it('këstet IL', () => {
    const q1 = realQuarterAdvance({ year: 2026, quarter: 1, method: 'estimate', ytdProfit: 5000, ytdPensionPaid: 0, advancesPaidBefore: 0 });
    // vit: 20,000 → 1,652 → ¼ = 413
    expect(q1.estimatedAnnualTax?.toFixed(2)).toBe('1652.00');
    expect(q1.advance.toFixed(2)).toBe('413.00');
    const q2 = realQuarterAdvance({ year: 2026, quarter: 2, method: 'estimate', ytdProfit: 10000, ytdPensionPaid: 0, advancesPaidBefore: 413 });
    expect(q2.advance.toFixed(2)).toBe('413.00');
    const b = realQuarterAdvance({ year: 2026, quarter: 1, method: 'prior_year', ytdProfit: 0, ytdPensionPaid: 0, advancesPaidBefore: 0, priorYearTax: 20000 });
    expect(b.advance.toFixed(2)).toBe('5500.00'); // shembulli i ATK-së
  });

  it('afatet dhe periudhat', () => {
    expect(quarterDeadline(2026, 1)).toBe('2026-04-15');
    expect(quarterDeadline(2026, 4)).toBe('2027-01-15');
    expect(quarterRange(2026, 1)).toEqual({ from: '2026-01-01', to: '2026-03-31' });
    expect(quarterRange(2024, 1).to).toBe('2024-03-31');
  });
});
