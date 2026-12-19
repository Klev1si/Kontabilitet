import { describe, expect, it } from 'vitest';
import { parseAmount, parseInvoiceText } from './parse';

describe('Leximi i faturës nga teksti', () => {
  it('shumat në formatet e zakonshme', () => {
    expect(parseAmount('1.234,56')).toBe(1234.56);
    expect(parseAmount('1,234.56')).toBe(1234.56);
    expect(parseAmount('1 234,56')).toBe(1234.56);
    expect(parseAmount('12.000')).toBe(12000);
    expect(parseAmount('99,9')).toBeNull();
  });

  it('fatura shqip me dy norma TVSH-je, blerësi i përjashtuar dhe "%" i lexuar keq nga OCR', () => {
    const p = parseInvoiceText([
      'AGRO-DISTRIBUCIONI SH.P.K.', 'Fushë Kosovë', 'NUI: 810200001   Nr. TVSH: 330200001',
      'Faturë nr. AD/2026/1453', 'Data e faturës: 03.11.2026', 'Afati i pagesës: 18.11.2026',
      'Blerësi: Market Dardania Sh.p.k.', 'NUI 810123456',
      'Miell T-500 25 kg  10  12,00  120,00', 'Bukë 1 kg 50 0,40 20,00',
      'TVSH 8%: 9,60', 'TVSH 1896: 3,60', 'Totali për pagesë: 153,20 €',
    ].join('\n'), { nui: '810123456' });
    expect(p.supplier).toEqual({ nui: '810200001', vatNumber: '330200001', name: 'AGRO-DISTRIBUCIONI SH.P.K.' });
    expect(p).toMatchObject({ number: 'AD/2026/1453', issueDate: '2026-11-03', dueDate: '2026-11-18', total: '153.20', confidence: 'high' });
    expect(p.lines).toEqual([{ vatRate: 8, base: '120.00', vat: '9.60' }, { vatRate: 18, base: '20.00', vat: '3.60' }]);
  });

  it('fatura në anglisht me mijëshe dhe vetëm bazë + total', () => {
    const p = parseInvoiceText(['Macchine Caffè Adriatica Srl', 'Invoice No. 2026-778', 'Date: 2026-10-14', 'Subtotal 1,250.00', 'Total amount due EUR 1,475.00'].join('\n'));
    expect(p).toMatchObject({ number: '2026-778', issueDate: '2026-10-14', total: '1475.00' });
    expect(p.lines).toEqual([{ vatRate: 18, base: '1250.00', vat: '225.00' }]);
  });

  it('vetëm totali: supozohet 18% me paralajmërim', () => {
    const p = parseInvoiceText('Kupon\nGjithsej 23,60');
    expect(p.lines).toEqual([{ vatRate: 18, base: '20.00', vat: '3.60' }]);
    expect(p.warnings).toContain('U gjet vetëm totali: supozohet TVSH 18%');
    expect(p.confidence).toBe('low');
  });

  it('baza dhe TVSH-ja e së njëjtës normë në një rresht', () => {
    const p = parseInvoiceText(['Baza 8%: 120,00   TVSH 8%: 9,60', 'Baza 18%: 20,00   TVSH 18%: 3,60', 'Totali: 153,20'].join('\n'));
    expect(p.lines).toEqual([{ vatRate: 8, base: '120.00', vat: '9.60' }, { vatRate: 18, base: '20.00', vat: '3.60' }]);
    expect(p.total).toBe('153.20');
  });
});
