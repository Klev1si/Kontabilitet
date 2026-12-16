import { describe, expect, it } from 'vitest';
import { calculatePayslip, grossFromNet, rulesFor } from './payroll-math';

const std = { employmentType: 'primary' as const, employeePensionRate: '5', employerPensionRate: '5' };
const r2026 = rulesFor(2026, 12);

describe('Llogaritja e pagës', () => {
  it('1,000 € bruto te punëdhënësi kryesor: pension 50, tatim 66, neto 884', () => {
    expect(calculatePayslip({ ...std, gross: '1000' }, r2026)).toEqual({
      gross: '1000.00', employeePension: '50.00', employerPension: '50.00', taxable: '950.00', tax: '66.00', net: '884.00', employerCost: '1050.00',
    });
  });

  it('pagat e ulëta: deri në 250 € të tatueshme nuk ka tatim', () => {
    expect(calculatePayslip({ ...std, gross: '250' }, r2026)).toMatchObject({ taxable: '237.50', tax: '0.00', net: '237.50' });
    expect(calculatePayslip({ ...std, gross: '500' }, r2026)).toMatchObject({ taxable: '475.00', tax: '18.50', net: '456.50' });
    expect(calculatePayslip({ ...std, gross: '0' }, r2026)).toMatchObject({ tax: '0.00', net: '0.00' });
  });

  it('punëdhënësi dytësor: 10% fikse', () => {
    expect(calculatePayslip({ ...std, employmentType: 'secondary', gross: '600' }, r2026)).toMatchObject({ employeePension: '30.00', taxable: '570.00', tax: '57.00', net: '513.00' });
  });

  it('kontributi vullnetar i punonjësit zbritet nga baza e tatimit; ai i punëdhënësit jo', () => {
    expect(calculatePayslip({ ...std, employeePensionRate: '10', employerPensionRate: '15', gross: '1000' }, r2026)).toMatchObject({
      employeePension: '100.00', employerPension: '150.00', taxable: '900.00', tax: '61.00', net: '839.00', employerCost: '1150.00',
    });
  });

  it('shkallët e vjetra para shtatorit 2024', () => {
    expect(calculatePayslip({ ...std, gross: '500' }, rulesFor(2024, 8))).toMatchObject({ tax: '25.30', net: '449.70' });
    expect(rulesFor(2024, 9)).toBe(r2026);
  });

  it('nga neto te bruto', () => {
    expect(grossFromNet('884', std, r2026)).toMatchObject({ gross: '1000.00', net: '884.00' });
    const p = grossFromNet('600', std, r2026);
    expect(Number(p.net)).toBeGreaterThanOrEqual(600);
    expect(Number(calculatePayslip({ ...std, gross: (Number(p.gross) - 0.01).toFixed(2) }, r2026).net)).toBeLessThan(600);
  });
});
