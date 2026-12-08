import { describe, expect, it } from 'vitest';
import { suggest } from './bank.service';
import { StatementError, detectDelimiter, fingerprints, parseAmount, parseCamt053, parseCsv, parseDate, parseMt940, splitCsv } from './statement-parsers';

describe('CSV', () => {
  it('ndan fushat me thonjëza, ndarës brenda tyre dhe CRLF', () => {
    expect(splitCsv('a;"b;c";"d ""x"""\r\n1;2;3\r\n\r\n', ';')).toEqual([['a', 'b;c', 'd "x"'], ['1', '2', '3']]);
  });

  it('gjen ndarësin', () => {
    expect(detectDelimiter('Data;Përshkrimi;Shuma\n')).toBe(';');
    expect(detectDelimiter('"Data, ora",Shuma,Ref\n')).toBe(',');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
  });

  it('lexon shumat në formate të ndryshme', () => {
    expect(parseAmount('1.234,50', ',')?.toFixed(2)).toBe('1234.50');
    expect(parseAmount('-1 234,50', ',')?.toFixed(2)).toBe('-1234.50');
    expect(parseAmount('(12,00)', ',')?.toFixed(2)).toBe('-12.00');
    expect(parseAmount('12,00-', ',')?.toFixed(2)).toBe('-12.00');
    expect(parseAmount('€ 1,234.5', '.')?.toFixed(2)).toBe('1234.50');
    expect(parseAmount('+5 EUR', '.')?.toFixed(2)).toBe('5.00');
    expect(parseAmount('', ',')).toBeNull();
    expect(parseAmount('abc', ',')).toBeNull();
  });

  it('lexon datat dhe refuzon datat e pamundshme', () => {
    expect(parseDate('05.11.2026', 'DD.MM.YYYY')).toBe('2026-11-05');
    expect(parseDate('5/11/2026', 'DD/MM/YYYY')).toBe('2026-11-05');
    expect(parseDate('11/05/2026', 'MM/DD/YYYY')).toBe('2026-11-05');
    expect(parseDate('2026-11-05 14:33', 'YYYY-MM-DD')).toBe('2026-11-05');
    expect(parseDate('31.02.2026', 'DD.MM.YYYY')).toBeNull();
  });

  it('ekstrakt me kolonat debi/kredi; anashkalon saldon dhe rreshtat bosh', () => {
    const csv = [
      'Data;Përshkrimi;Pala;Referenca;Debi;Kredi',
      ';Saldo fillestare;;;;1.000,00',
      '05.11.2026;Pagesë fatura 2026-0001;Hotel Prishtina;REF1;;306,24',
      '06.11.2026;Tarifë mirëmbajtjeje;;REF2;2,50;',
      '06.11.2026;"Pagesë; KEK";KEK SH.A.;REF3;248,27;',
    ].join('\n');
    const rows = parseCsv(csv, {
      hasHeader: true, dateFormat: 'DD.MM.YYYY', decimal: ',',
      mapping: { date: 0, description: [1], counterparty: 2, reference: 3, debit: 4, credit: 5 },
    });
    expect(rows).toEqual([
      { date: '2026-11-05', amount: '306.24', description: 'Pagesë fatura 2026-0001', counterparty: 'Hotel Prishtina', reference: 'REF1' },
      { date: '2026-11-06', amount: '-2.50', description: 'Tarifë mirëmbajtjeje', counterparty: null, reference: 'REF2' },
      { date: '2026-11-06', amount: '-248.27', description: 'Pagesë; KEK', counterparty: 'KEK SH.A.', reference: 'REF3' },
    ]);
  });

  it('ekstrakt me një kolonë shume me shenjë', () => {
    const rows = parseCsv('2026-11-05,"Transfer, hyrje",1500.00\n2026-11-07,Komision,-1.20\n', {
      hasHeader: false, dateFormat: 'YYYY-MM-DD', decimal: '.', mapping: { date: 0, amount: 2, description: [1] },
    });
    expect(rows.map((r) => [r.date, r.amount, r.description])).toEqual([
      ['2026-11-05', '1500.00', 'Transfer, hyrje'],
      ['2026-11-07', '-1.20', 'Komision'],
    ]);
  });

  it('gabim i qartë kur data nuk lexohet', () => {
    expect(() => parseCsv('2026-11-05;10\n', { hasHeader: false, dateFormat: 'DD.MM.YYYY', decimal: ',', mapping: { date: 0, amount: 1, description: [] } }))
      .toThrow(/Rreshti 1: data "2026-11-05"/);
  });
});

describe('CAMT.053', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>1</MsgId></GrpHdr>
    <Stmt>
      <Acct><Id><IBAN>XK051212012345678906</IBAN></Id></Acct>
      <Ntry>
        <Amt Ccy="EUR">306.24</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
        <BookgDt><Dt>2026-11-05</Dt></BookgDt><AcctSvcrRef>BK-1</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <Refs><EndToEndId>NOTPROVIDED</EndToEndId></Refs>
          <RltdPties><Dbtr><Nm>Hotel Prishtina SH.A.</Nm></Dbtr></RltdPties>
          <RmtInf><Ustrd>Pagesa e fatures 2026-0001</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">2.50</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><DtTm>2026-11-06T10:00:00</DtTm></BookgDt><AcctSvcrRef>BK-2</AcctSvcrRef>
        <AddtlNtryInf>Tarife mirembajtjeje</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">99.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>PDNG</Sts>
        <BookgDt><Dt>2026-11-07</Dt></BookgDt>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

  it('lexon hyrjet e regjistruara, palën, përshkrimin dhe IBAN-in', () => {
    const r = parseCamt053(xml);
    expect(r.iban).toBe('XK051212012345678906');
    expect(r.rows).toEqual([
      { date: '2026-11-05', amount: '306.24', description: 'Pagesa e fatures 2026-0001', counterparty: 'Hotel Prishtina SH.A.', reference: 'BK-1' },
      { date: '2026-11-06', amount: '-2.50', description: 'Tarife mirembajtjeje', counterparty: null, reference: 'BK-2' },
    ]);
  });

  it('refuzon XML që nuk është CAMT.053', () => {
    expect(() => parseCamt053('<Document><Other/></Document>')).toThrow(/CAMT.053/);
  });
});

describe('gjurmët', () => {
  it('dy tarifa identike mbeten dy; i njëjti skedar jep të njëjtat gjurmë', () => {
    const fee = { date: '2026-11-06', amount: '-2.50', description: 'Tarifë', counterparty: null, reference: null };
    const a = fingerprints([fee, fee]);
    expect(a[0]).not.toBe(a[1]);
    expect(fingerprints([fee, fee])).toEqual(a);
  });
});

describe('sugjerimet', () => {
  const open = [
    { id: 'i1', kind: 'sales' as const, number: '2026-0001', issueDate: '2026-11-01', total: '306.24', paid: '0.00', remaining: '306.24', partnerName: 'Hotel Prishtina SH.A.', partnerNui: '810555444' },
    { id: 'i2', kind: 'sales' as const, number: '2026-0002', issueDate: '2026-11-02', total: '306.24', paid: '0.00', remaining: '306.24', partnerName: 'Restorant Liburnia', partnerNui: null },
    { id: 'p1', kind: 'purchase' as const, number: 'KEK-0091', issueDate: '2026-11-03', total: '248.27', paid: '0.00', remaining: '248.27', partnerName: 'KEK SH.A.', partnerNui: null },
  ];

  it('numri i faturës dhe shuma e çojnë faturën e duhur në krye', () => {
    const s = suggest({ amount: '306.24', description: 'Pagesa e fatures 2026 0001', counterparty: 'HOTEL PRISHTINA', reference: null }, open);
    expect(s[0]).toMatchObject({ invoiceId: 'i1', reasons: ['shuma e mbetur', 'numri i faturës', 'emri i partnerit'] });
    expect(s[1]).toMatchObject({ invoiceId: 'i2', score: 50 });
  });

  it('daljet sugjerojnë vetëm fatura blerjeje', () => {
    const s = suggest({ amount: '-248.27', description: 'Pagesë', counterparty: 'KEK', reference: null }, open);
    expect(s.map((x) => x.invoiceId)).toEqual(['p1']);
  });

  it('një pagesë për disa fatura të të njëjtit partner sugjerohet si grup', () => {
    const lib = [
      { id: 'a', partnerId: 'L', kind: 'sales' as const, number: '2026-0002', issueDate: '2026-11-02', total: '59.00', paid: '0.00', remaining: '59.00', partnerName: 'Restorant Liburnia', partnerNui: null },
      { id: 'b', partnerId: 'L', kind: 'sales' as const, number: '2026-0003', issueDate: '2026-11-03', total: '118.00', paid: '20.00', remaining: '98.00', partnerName: 'Restorant Liburnia', partnerNui: null },
      { id: 'c', partnerId: 'H', kind: 'sales' as const, number: '2026-0004', issueDate: '2026-11-03', total: '157.00', paid: '0.00', remaining: '157.00', partnerName: 'Hotel', partnerNui: null },
    ];
    const s = suggest({ amount: '157.00', description: 'Pagese per dy fatura', counterparty: 'Restorant Liburnia', reference: null }, lib);
    expect(s.map((x) => [x.invoiceId, x.group])).toEqual([['a', true], ['b', true]]);
    // Pa emrin e partnerit, fatura e vetme me shumën e saktë fiton
    const t = suggest({ amount: '157.00', description: 'Transfer', counterparty: null, reference: null }, lib);
    expect(t[0]).toMatchObject({ invoiceId: 'c', group: false });
  });

  it('pa sugjerim kur nuk ka asnjë lidhje të fortë', () => {
    expect(suggest({ amount: '17.00', description: 'Diçka', counterparty: null, reference: null }, open)).toEqual([]);
  });
});

describe('MT940', () => {
  const mt = [
    '{1:F01BANKXKPRAXXX0000000000}{2:I940BANKXKPRXXXXN}{4:',
    ':20:STMT2611',
    ':25:XK05 1212 0123 4567 8906',
    ':28C:00011/001',
    ':60F:C261031EUR1000,00',
    ':61:2611030103CR306,24NTRFNONREF//B26110300012',
    ':86:/EREF/2026-0001/NAME/Hotel Prishtina Sh.p.k./REMI/Pagese fatura 2026-0001',
    ':61:2611050105D2,50NCHGNONREF',
    ':86:Tarife mirembajtjeje',
    ':61:261106D120,00NTRFPO-77//B261106',
    ':86:?00Urdherpagese?20Furnizim zyre?21fatura F-88?32Letra Sh.p.k.',
    ':61:261107RC10,00NTRFNONREF',
    ':86:Anulim i kreditimit',
    ':62F:C261107EUR1173,74',
    '-}',
  ].join('\r\n');

  it('lexon lëvizjet, IBAN-in, :86: në tre formatet dhe anulimet', () => {
    const r = parseMt940(mt);
    expect(r.iban).toBe('XK051212012345678906');
    expect(r.rows).toEqual([
      { date: '2026-11-03', amount: '306.24', description: 'Pagese fatura 2026-0001', counterparty: 'Hotel Prishtina Sh.p.k.', reference: '2026-0001' },
      { date: '2026-11-05', amount: '-2.50', description: 'Tarife mirembajtjeje', counterparty: null, reference: null },
      { date: '2026-11-06', amount: '-120.00', description: 'Furnizim zyre fatura F-88', counterparty: 'Letra Sh.p.k.', reference: 'PO-77' },
      { date: '2026-11-07', amount: '-10.00', description: 'Anulim i kreditimit', counterparty: null, reference: null },
    ]);
  });

  it('refuzon ekstraktin që nuk mbyllet me saldon dhe skedarët që s’janë MT940', () => {
    expect(() => parseMt940(mt.replace(':62F:C261107EUR1173,74', ':62F:C261107EUR1173,75'))).toThrow(/nuk përputhet/);
    expect(() => parseMt940('Data;Shuma\n1;2')).toThrow(StatementError);
  });
});
