import { describe, expect, it } from 'vitest';
import { creditNoteJournalLines, invoiceJournalLines, invoiceTotals, lineAmounts, purchaseCreditNoteJournalLines, vatBreakdown } from './invoice-math';

const control = { receivables: 'AR', payables: 'AP', vatPayable: 'VATP', vatDeductible: 'VATD' };

describe('lineAmounts', () => {
  it('llogarit neto, TVSH dhe totalin', () => {
    expect(lineAmounts({ quantity: '3', unitPrice: '12.50', discountPercent: '0', vatRate: '18' })).toEqual({
      net: '37.50', vat: '6.75', total: '44.25',
    });
  });

  it('zbatoj zbritjen para TVSH-së dhe rrumbullakon gjysmën lart', () => {
    // 2 × 9.99 = 19.98; -10% = 17.982 -> 17.98; TVSH 8% = 1.4384 -> 1.44
    expect(lineAmounts({ quantity: '2', unitPrice: '9.99', discountPercent: '10', vatRate: '8' })).toEqual({
      net: '17.98', vat: '1.44', total: '19.42',
    });
    // 0.125 -> 0.13 (jo rrumbullakim bankar)
    expect(lineAmounts({ quantity: '1', unitPrice: '0.125', discountPercent: '0', vatRate: '0' }).net).toBe('0.13');
  });

  it('pa gabime nga numrat me presje lundruese', () => {
    expect(lineAmounts({ quantity: '0.1', unitPrice: '0.2', discountPercent: '0', vatRate: '0' }).net).toBe('0.02');
    expect(lineAmounts({ quantity: '1.005', unitPrice: '1000', discountPercent: '0', vatRate: '18' })).toEqual({
      net: '1005.00', vat: '180.90', total: '1185.90',
    });
  });
});

describe('totalet dhe përmbledhja e TVSH-së', () => {
  const lines = [
    { ...lineAmounts({ quantity: '1', unitPrice: '100', discountPercent: '0', vatRate: '18' }), vatRate: '18' },
    { ...lineAmounts({ quantity: '2', unitPrice: '25', discountPercent: '0', vatRate: '8' }), vatRate: '8.00' },
    { ...lineAmounts({ quantity: '1', unitPrice: '10', discountPercent: '0', vatRate: '18' }), vatRate: '18.00' },
  ];

  it('totali është shuma e rreshtave', () => {
    expect(invoiceTotals(lines)).toEqual({ subtotal: '160.00', vatTotal: '23.80', total: '183.80' });
  });

  it('grupon sipas normës (18 dhe 18.00 janë e njëjta)', () => {
    expect(vatBreakdown(lines)).toEqual([
      { rate: '18', net: '110.00', vat: '19.80' },
      { rate: '8', net: '50.00', vat: '4.00' },
    ]);
  });
});

describe('invoiceJournalLines', () => {
  const sum = (ls: { debit: string; credit: string }[], k: 'debit' | 'credit') => ls.reduce((s, l) => s + Number(l[k]), 0);

  it('shitje: Dt klientët / Kr të hyrat sipas llogarisë / Kr TVSH', () => {
    const ls = invoiceJournalLines({
      kind: 'sales', vatRegistered: true, control, memo: 'Klienti',
      lines: [
        { accountId: 'REV1', net: '100.00', vat: '18.00', total: '118.00' },
        { accountId: 'REV2', net: '50.00', vat: '4.00', total: '54.00' },
        { accountId: 'REV1', net: '10.00', vat: '1.80', total: '11.80' },
      ],
    });
    expect(ls.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ['AR', '183.80', '0'],
      ['REV1', '0', '110.00'],
      ['REV2', '0', '50.00'],
      ['VATP', '0', '23.80'],
    ]);
    expect(sum(ls, 'debit')).toBeCloseTo(sum(ls, 'credit'), 10);
  });

  it('blerje nga biznes i regjistruar për TVSH: TVSH e zbritshme', () => {
    const ls = invoiceJournalLines({
      kind: 'purchase', vatRegistered: true, control, memo: 'Furnitori',
      lines: [{ accountId: 'EXP', net: '200.00', vat: '36.00', total: '236.00' }],
    });
    expect(ls.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ['EXP', '200.00', '0'],
      ['VATD', '36.00', '0'],
      ['AP', '0', '236.00'],
    ]);
  });

  it('blerje nga biznes pa TVSH: TVSH hyn në kosto', () => {
    const ls = invoiceJournalLines({
      kind: 'purchase', vatRegistered: false, control, memo: 'Furnitori',
      lines: [{ accountId: 'EXP', net: '200.00', vat: '36.00', total: '236.00' }],
    });
    expect(ls.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ['EXP', '236.00', '0'],
      ['AP', '0', '236.00'],
    ]);
  });

  it('pa rresht TVSH kur TVSH është 0', () => {
    const ls = invoiceJournalLines({
      kind: 'sales', vatRegistered: true, control, memo: 'Eksport',
      lines: [{ accountId: 'REV', net: '500.00', vat: '0.00', total: '500.00' }],
    });
    expect(ls).toHaveLength(2);
  });
});

describe('lineAccountAllowed', () => {
  it('shitje vetëm në të hyra; blerje në shpenzime, stoqe, parapagime, pajisje', async () => {
    const { lineAccountAllowed } = await import('./invoice-math');
    expect(lineAccountAllowed('sales', { code: '4100', type: 'revenue' })).toBe(true);
    expect(lineAccountAllowed('sales', { code: '5300', type: 'expense' })).toBe(false);
    for (const code of ['1300', '1310', '1500', '1600']) expect(lineAccountAllowed('purchase', { code, type: 'asset' })).toBe(true);
    for (const code of ['1100', '1110', '1200', '1400', '1690']) expect(lineAccountAllowed('purchase', { code, type: 'asset' })).toBe(false);
    expect(lineAccountAllowed('purchase', { code: '5400', type: 'expense' })).toBe(true);
    expect(lineAccountAllowed('purchase', { code: '2100', type: 'liability' })).toBe(false);
  });
});

describe('creditNoteJournalLines', () => {
  const accounts = { receivables: 'AR', vatPayable: 'VAT', refunds: 'REF' };
  it('kthen të hyrat dhe TVSH në debi; kredi klienti sa kompensimi dhe 2120 sa kthimi', () => {
    const lines = creditNoteJournalLines({
      lines: [{ accountId: 'R1', net: '20.00', vat: '3.60', total: '23.60' }, { accountId: 'R1', net: '10.00', vat: '0.80', total: '10.80' }],
      applied: '30.00', refund: '4.40', accounts, memo: 'X',
    });
    expect(lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ['R1', '30.00', '0'], ['VAT', '4.40', '0'], ['AR', '0', '30.00'], ['REF', '0', '4.40'],
    ]);
  });
  it('pa TVSH dhe pa kthim: vetëm të hyrat dhe klienti', () => {
    const lines = creditNoteJournalLines({ lines: [{ accountId: 'R1', net: '5.00', vat: '0.00', total: '5.00' }], applied: '5.00', refund: '0', accounts, memo: 'X' });
    expect(lines.map((l) => l.accountId)).toEqual(['R1', 'AR']);
  });
});

describe('purchaseCreditNoteJournalLines', () => {
  const accounts = { payables: 'AP', vatDeductible: 'VATD', refunds: 'REF', cogs: 'COGS' };
  it('kthim malli: Kr stoku me koston mesatare, diferenca në kosto; Dt furnitori dhe 1210', () => {
    const lines = purchaseCreditNoteJournalLines({
      vatRegistered: true, applied: '20.00', refund: '3.60', accounts, memo: 'X',
      lines: [{ accountId: 'STK', net: '20.00', vat: '3.60', total: '23.60', item: true, stock: { accountId: 'STK', value: '22.00' } }],
    });
    expect(lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ['AP', '20.00', '0'], ['REF', '3.60', '0'], ['STK', '0', '22.00'], ['COGS', '2.00', '0'], ['VATD', '0', '3.60'],
    ]);
  });
  it('biznesi pa TVSH: rreshti kreditohet me TVSH, pa 1400; zbritja për artikull shkon në kosto', () => {
    const lines = purchaseCreditNoteJournalLines({
      vatRegistered: false, applied: '11.80', refund: '0', accounts, memo: 'X',
      lines: [{ accountId: 'STK', net: '10.00', vat: '1.80', total: '11.80', item: true, stock: null }],
    });
    expect(lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([['AP', '11.80', '0'], ['COGS', '0', '11.80']]);
  });
});

describe('TVSH e pazbritshme', () => {
  const control = { receivables: 'AR', payables: 'AP', vatPayable: 'VATP', vatDeductible: 'VATD' };
  it('blerja: rreshti i pazbritshëm e fut TVSH-në në kosto, tjetri në 1400', () => {
    const ls = invoiceJournalLines({
      kind: 'purchase', vatRegistered: true, control, memo: 'x',
      lines: [
        { accountId: 'STK', net: '200.00', vat: '36.00', total: '236.00' },
        { accountId: 'REP', net: '50.00', vat: '9.00', total: '59.00', vatDeductible: false },
      ],
    });
    expect(ls.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ['STK', '200.00', '0'], ['REP', '59.00', '0'], ['VATD', '36.00', '0'], ['AP', '0', '295.00'],
    ]);
  });
  it('shitja nuk ndikohet nga flamuri', () => {
    const ls = invoiceJournalLines({ kind: 'sales', vatRegistered: true, control, memo: 'x', lines: [{ accountId: 'REV', net: '100.00', vat: '18.00', total: '118.00', vatDeductible: false }] });
    expect(ls.find((l) => l.accountId === 'VATP')?.credit).toBe('18.00');
  });
  it('nota e furnitorit për rreshtin e pazbritshëm kreditohet me TVSH', () => {
    const ls = purchaseCreditNoteJournalLines({
      vatRegistered: true, applied: '59.00', refund: '0', memo: 'x', accounts: { payables: 'AP', vatDeductible: 'VATD', refunds: 'R', cogs: 'COGS' },
      lines: [{ accountId: 'REP', net: '50.00', vat: '9.00', total: '59.00', vatDeductible: false }],
    });
    expect(ls.map((l) => [l.accountId, l.debit, l.credit])).toEqual([['AP', '59.00', '0'], ['REP', '0', '59.00']]);
  });
});
