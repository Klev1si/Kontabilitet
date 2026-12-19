import { describe, expect, it } from 'vitest';
import { autoPick, mentionsNumber, suggest, type Candidates } from './matcher';

const cands = (over: Partial<Candidates> = {}): Candidates => ({
  invoices: [
    { id: 'i1', kind: 'sale', number: '2026-00001', partnerId: 'pA', partnerName: 'Klienti A SH.P.K.', issueDate: '2026-11-01', balance: '118.00' },
    { id: 'i2', kind: 'sale', number: '2026-00002', partnerId: 'pA', partnerName: 'Klienti A SH.P.K.', issueDate: '2026-11-02', balance: '59.00' },
    { id: 'i3', kind: 'purchase', number: 'B-77', partnerId: 'pB', partnerName: 'Furnitori B', issueDate: '2026-11-03', balance: '236.00' },
  ],
  payments: [],
  partners: [
    { id: 'pA', name: 'Klienti A SH.P.K.', nui: '811000001', kind: 'customer' },
    { id: 'pB', name: 'Furnitori Bregu', nui: null, kind: 'supplier' },
  ],
  partnerAccounts: new Map(),
  accounts: new Map([['5600', { id: 'a5600', code: '5600', name: 'Shpenzimet bankare' }]]),
  ...over,
});

describe('Përputhja automatike', () => {
  it('numri i faturës në tekst, edhe pa zerot', () => {
    expect(mentionsNumber('pagese per fat. 2026/1', '2026-00001')).toBe(true);
    expect(mentionsNumber('Fatura nr 2026-00012', '2026-00001')).toBe(false);
    expect(mentionsNumber('B-77 dhe B-78', 'B-77')).toBe(true);
    expect(mentionsNumber('AB-770', 'B-77')).toBe(false);
  });

  it('fatura e përmendur me shumë të njëjtë → e sigurt', () => {
    const s = suggest({ date: '2026-11-10', amount: '118.00', description: 'Pagesë fatura 2026-00001' }, cands());
    expect(s[0]).toMatchObject({ type: 'new_payment', partnerId: 'pA', score: 95, allocations: [{ invoiceId: 'i1', amount: '118.00' }], advance: '0.00' });
    expect(autoPick(s)).toBe(s[0]);
  });

  it('emri i palës + shuma e një fature', () => {
    const s = suggest({ date: '2026-11-10', amount: '59', description: 'Transfer', counterparty: 'KLIENTI A SHPK' }, cands());
    expect(s[0]).toMatchObject({ type: 'new_payment', partnerId: 'pA', allocations: [{ invoiceId: 'i2', amount: '59.00' }] });
    expect(s[0].score).toBeGreaterThanOrEqual(80);
  });

  it('IBAN i njohur shpërndan te faturat më të vjetra', () => {
    const s = suggest({ date: '2026-11-10', amount: '150', description: 'x', counterpartyAccount: 'XK05 1212 0000' }, cands({ partnerAccounts: new Map([['XK0512120000', 'pA']]) }));
    expect(s[0]).toMatchObject({ partnerId: 'pA', score: 80, allocations: [{ invoiceId: 'i1', amount: '118.00' }, { invoiceId: 'i2', amount: '32.00' }] });
  });

  it('pagesa e regjistruar me dorë ka përparësi dhe nuk dyfishohet', () => {
    const s = suggest(
      { date: '2026-11-10', amount: '-236.00', description: 'Furnitori Bregu' },
      cands({ payments: [{ id: 'pay1', kind: 'disbursement', date: '2026-11-09', amount: '236.00', partnerId: 'pB', partnerName: 'Furnitori Bregu', reference: null }] }),
    );
    expect(s[0]).toMatchObject({ type: 'payment', paymentId: 'pay1' });
    expect(autoPick(s)).toBe(s[0]);
  });

  it('provizioni bankar → 5600', () => {
    const s = suggest({ date: '2026-11-12', amount: '-2.50', description: 'Provizion mirëmbajtje llogarie' }, cands());
    expect(s[0]).toMatchObject({ type: 'entry', accountCode: '5600' });
    expect(autoPick(s)).toBeDefined();
  });

  it('vetëm shuma: sugjerim, por jo automatik', () => {
    const s = suggest({ date: '2026-11-12', amount: '236', description: '' }, cands());
    expect(s).toEqual([]); // hyrje 236 ≠ asnjë faturë shitjeje
    const t = suggest({ date: '2026-11-12', amount: '59', description: 'transfer' }, cands());
    expect(t[0]).toMatchObject({ score: 60, partnerId: 'pA' });
    expect(autoPick(t)).toBeUndefined();
  });

  it('dy pagesa me të njëjtën shumë: nuk zgjidhet vetë', () => {
    const p = (id: string) => ({ id, kind: 'receipt' as const, date: '2026-11-10', amount: '10.00', partnerId: 'pA', partnerName: 'A', reference: null });
    const s = suggest({ date: '2026-11-10', amount: '10', description: '' }, cands({ payments: [p('x'), p('y')] }));
    expect(s).toHaveLength(2);
    expect(autoPick(s)).toBeUndefined();
  });
});
