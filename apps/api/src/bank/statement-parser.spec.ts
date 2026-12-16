import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { detectMapping, parseAmount, parseCsvText, parseDate, parseStatement } from './statement-parser';

describe('Leximi i ekstrakteve', () => {
  it('numrat me presje ose pikë dhjetore', () => {
    expect(parseAmount('1.234,56', ',')?.toFixed(2)).toBe('1234.56');
    expect(parseAmount('1,234.56', '.')?.toFixed(2)).toBe('1234.56');
    expect(parseAmount('-12,5', ',')?.toFixed(2)).toBe('-12.50');
    expect(parseAmount('(40.00)', '.')?.toFixed(2)).toBe('-40.00');
    expect(parseAmount('40.00-', '.')?.toFixed(2)).toBe('-40.00');
    expect(parseAmount('€ 1 000,00', ',')?.toFixed(2)).toBe('1000.00');
    expect(parseAmount('', ',')).toBeUndefined();
    expect(parseAmount('abc', ',')).toBeUndefined();
  });

  it('datat në formatet e zakonshme', () => {
    expect(parseDate('05.11.2026', 'dmy')).toBe('2026-11-05');
    expect(parseDate('05/11/2026 14:33', 'dmy')).toBe('2026-11-05');
    expect(parseDate('2026-11-05', 'dmy')).toBe('2026-11-05');
    expect(parseDate('05.11.26', 'dmy')).toBe('2026-11-05');
    expect(parseDate('11/05/2026', 'mdy')).toBe('2026-11-05');
    expect(parseDate(46331, 'dmy')).toBe('2026-11-05');
    expect(parseDate('31.02.2026', 'dmy')).toBeUndefined();
    expect(parseDate('Totali', 'dmy')).toBeUndefined();
  });

  it('CSV me titull, presje dhjetore dhe kolona Debi/Kredi (renditja nga më i riu)', async () => {
    const csv = [
      'Ekstrakti i llogarisë;;;;;;',
      'Llogaria: 1110 0000 0000 0001;;;;;;',
      ';;;;;;',
      'Data e transaksionit;Data e valutës;Përshkrimi;Pala;IBAN;Debi;Kredi;Bilanci',
      '12.11.2026;12.11.2026;Provizion mirëmbajtje llogarie;;;2,50;;1.235,50',
      '10.11.2026;10.11.2026;"Pagesë fatura 2026-00001; faleminderit";Klienti A SH.P.K.;XK05 1212 0123 4567 8906;;118,00;1.238,00',
      '03.11.2026;03.11.2026;Furnitori B;Furnitori B LLC;XK051301000000000001;100,00;;1.120,00',
      'Totali;;;;;102,50;118,00;',
    ].join('\r\n');
    const r = await parseStatement(Buffer.from(csv, 'utf8'), 'ekstrakti.csv');
    expect(r.format).toBe('csv');
    expect(r.mapping).toMatchObject({ headerRow: 3, decimal: ',', dateOrder: 'dmy' });
    expect(r.lines.map((l) => [l.date, l.amount])).toEqual([['2026-11-03', '-100.00'], ['2026-11-10', '118.00'], ['2026-11-12', '-2.50']]);
    expect(r.lines[1]).toMatchObject({ description: 'Pagesë fatura 2026-00001; faleminderit', counterparty: 'Klienti A SH.P.K.', counterpartyAccount: 'XK051212012345678906' });
    expect(r.openingBalance).toBe('1220.00');
    expect(r.closingBalance).toBe('1235.50');
    expect(r.warnings).toEqual([]);
  });

  it('CSV me një kolonë shume dhe kolonë D/K', async () => {
    const csv = 'Date,Description,Reference,Amount,D/C\n2026-11-04,Transfer,TRF-9,"1,250.00",C\n2026-11-05,ATM,,40.00,D\n';
    const r = await parseStatement(Buffer.from(csv), 'x.csv');
    expect(r.lines.map((l) => [l.amount, l.reference])).toEqual([['1250.00', 'TRF-9'], ['-40.00', undefined]]);
  });

  it('pa kolona të njohura: kthen titujt që përdoruesi t’i zgjedhë', async () => {
    const csv = 'A;B;C\n01.11.2026;xx;5,00\n';
    const r = await parseStatement(Buffer.from(csv), 'x.csv');
    expect(r.lines).toEqual([]);
    expect(r.headers).toEqual(['A', 'B', 'C']);
    const m = await parseStatement(Buffer.from(csv), 'x.csv', { headerRow: 0, columns: { date: 0, description: [1], amount: 2 }, dateOrder: 'dmy', decimal: ',' });
    expect(m.lines).toMatchObject([{ date: '2026-11-01', amount: '5.00', description: 'xx' }]);
  });

  it('Excel (.xlsx) me data si qeliza date dhe numra', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Lëvizjet');
    ws.addRow(['Banka', 'Raporti i lëvizjeve']);
    ws.addRow([]);
    ws.addRow(['Data', 'Përshkrimi', 'Debit', 'Credit', 'Balance']);
    ws.addRow([new Date(Date.UTC(2026, 10, 2)), 'Arkëtim', null, 59, 559]);
    ws.addRow([new Date(Date.UTC(2026, 10, 3)), 'Komision transferi', 1.5, null, 557.5]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await parseStatement(buf, 'ekstrakti.xlsx');
    expect(r.format).toBe('xlsx');
    expect(r.lines.map((l) => [l.date, l.amount, l.description])).toEqual([['2026-11-02', '59.00', 'Arkëtim'], ['2026-11-03', '-1.50', 'Komision transferi']]);
    expect(r.openingBalance).toBe('500.00');
    expect(r.closingBalance).toBe('557.50');
  });

  it('MT940', async () => {
    const mt = [
      ':20:STMT1',
      ':25:XK051212012345678906',
      ':28C:1/1',
      ':60F:C261101EUR1000,00',
      ':61:2611050105C118,00NTRFTRF-1//B123',
      ':86:Pagese fatura 2026-00001 Klienti A',
      ':61:261106D2,50NCHGNONREF//B124',
      ':86:?20Provizion?32BANKA',
      ':62F:C261106EUR1115,50',
      '-',
    ].join('\n');
    const r = await parseStatement(Buffer.from(mt), 'stmt.sta');
    expect(r.format).toBe('mt940');
    expect(r.lines).toMatchObject([
      { date: '2026-11-05', amount: '118.00', reference: 'TRF-1', description: 'Pagese fatura 2026-00001 Klienti A' },
      { date: '2026-11-06', amount: '-2.50', reference: 'B124', description: 'Provizion', counterparty: 'BANKA' },
    ]);
    expect(r.openingBalance).toBe('1000.00');
    expect(r.closingBalance).toBe('1115.50');
    expect(r.warnings).toEqual([]);
  });

  it('refuzon PDF dhe .xls të vjetër me mesazh të qartë', async () => {
    await expect(parseStatement(Buffer.from('%PDF-1.4'), 'a.pdf')).rejects.toThrow(/PDF/);
    await expect(parseStatement(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), 'a.xls')).rejects.toThrow(/xlsx/);
  });

  it('CSV me thonjëza dhe ndarës të ndryshëm', () => {
    expect(parseCsvText('a\tb\n"x\ty"\t2')).toEqual([['a', 'b'], ['x\ty', '2']]);
    expect(detectMapping([['Datum', 'Opis', 'Iznos']])).toMatchObject({ columns: { date: 0, description: [1], amount: 2 } });
  });
});
