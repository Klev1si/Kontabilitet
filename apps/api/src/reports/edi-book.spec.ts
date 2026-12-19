import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { columnsFor, ediXlsx } from './edi-book';

describe('Librat e EDI-t', () => {
  for (const kind of ['sale', 'purchase'] as const) {
    it(kind + ' ruan numrin, kolonat dhe formulat në Excel', async () => {
      const base = kind === 'sale' ? '12' : '35';
      const total = kind === 'sale' ? '30' : '67';
      const file = await ediXlsx(kind, '2026-11-30', [{
        no: 1, date: '2026-11-04', number: '0007', partnerName: 'Partneri', partnerId: '012345678',
        partnerVatNumber: '', values: { [base]: '100.00', K1: '18.00', [total]: '18.00' },
      }]);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(file as unknown as ArrayBuffer);
      const row = wb.worksheets[0].getRow(4);
      const cell = (key: string) => row.getCell(7 + columnsFor(kind).findIndex(c => c.key === key));
      expect(row.getCell(3).value).toBe('0007');
      expect(row.getCell(5).value).toBe('012345678');
      expect(cell(base).value).toBe(100);
      expect(cell('K1').formula).toContain('18%');
      expect(cell(total).result).toBe(18);
    });
  }
});
