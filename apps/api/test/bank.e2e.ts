import 'reflect-metadata';
import ExcelJS from 'exceljs';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

const CSV = [
  'Data;Përshkrimi;Pala;Referenca;Debi;Kredi',
  ';Saldo fillestare;;;;0,00',
  '05.11.2026;Pagesa e fatures 2026-0001;Hotel Prishtina;R1;;118,00',
  '06.11.2026;Pagese e pjesshme 2026-0002;Restorant Liburnia;R2;;30,00',
  '07.11.2026;Fatura KEK-1;KEK SH.A.;R3;236,00;',
  '08.11.2026;Tarifë mirëmbajtjeje;;;2,50;',
  '08.11.2026;Tarifë mirëmbajtjeje;;;2,50;',
  '09.11.2026;Pagese per dy fatura;Restorant Liburnia;R6;;147,00',
].join('\n');
const csvBody = (content: string) => ({
  format: 'csv', fileName: 'nentor.csv', content, hasHeader: true, dateFormat: 'DD.MM.YYYY', decimal: ',',
  mapping: { date: 0, description: [1], counterparty: 2, reference: 3, debit: 4, credit: 5 },
});

describe('Banka: importi, përputhja dhe pagesat e faturave', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let bankId: string;
  const inv: Record<string, string> = {};
  let tx: Record<string, { id: string; amount: string; suggestions: { invoiceId: string }[] }> = {};

  const tb = async () => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=2026-12-31`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const invoice = (id: string) => http.get(`/businesses/${b}/invoices/${id}`).then((r) => r.body);
  const loadTx = async () => {
    const r = await http.get(`/businesses/${b}/bank/transactions?bankAccountId=${bankId}`);
    tx = Object.fromEntries(r.body.map((t: { reference: string | null; id: string; description: string }, i: number) => [t.reference ?? `fee${i}`, t]));
    return r.body;
  };
  const match = (id: string, body: object) => http.post(`/businesses/${b}/bank/transactions/${id}/match`).send(body);

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Banka', fullName: 'Test', email: 'banka@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Biznesi Banka', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    const p = async (name: string, supplier = false) =>
      (await http.post(`/businesses/${b}/partners`).send({ name, isCustomer: !supplier, isSupplier: supplier })).body.id;
    const hotel = await p('Hotel Prishtina SH.A.');
    const lib = await p('Restorant Liburnia');
    const kek = await p('KEK SH.A.', true);
    const mk = async (key: string, body: object) => {
      const d = await http.post(`/businesses/${b}/invoices`).send(body);
      inv[key] = d.body.id;
      expect((await http.post(`/businesses/${b}/invoices/${d.body.id}/issue`)).status).toBe(200);
    };
    const line = (price: number, account = '4100') => [{ description: 'x', accountId: acc[account], quantity: 1, unitPrice: price, vatRate: 18 }];
    await mk('S1', { kind: 'sales', partnerId: hotel, issueDate: '2026-11-01', lines: line(100) }); // 118
    await mk('S2', { kind: 'sales', partnerId: lib, issueDate: '2026-11-02', lines: line(50) }); // 59
    await mk('S3', { kind: 'sales', partnerId: lib, issueDate: '2026-11-03', lines: line(100) }); // 118
    await mk('P1', { kind: 'purchase', partnerId: kek, issueDate: '2026-11-04', number: 'KEK-1', lines: line(200, '5400') }); // 236
  });

  it('paraqet paraprakisht ekstraktin Excel pa krijuar transaksione', async () => {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Banka');
    sheet.addRow(['Data', 'Shuma', 'Përshkrimi']);
    sheet.addRow([new Date('2026-11-03T00:00:00Z'), 123.45, 'Test; "A"']);
    const content = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const url = '/businesses/' + b + '/bank/preview-xlsx';
    const r = await http.post(url).send({ content }).expect(201);
    expect(r.body.csv).toContain('"2026-11-03";"123.45";"Test; ""A"""');
    await http.post(url).send({ content: 'bad!' }).expect(400);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('llogaria e parë bankare përdor 1110, e dyta krijon 1111', async () => {
    const r = await http.post(`/businesses/${b}/bank/accounts`).send({ name: 'ProCredit', iban: 'XK05 1212 0123 4567 8906' });
    expect(r.status).toBe(201);
    bankId = r.body.id;
    expect(r.body).toMatchObject({ iban: 'XK051212012345678906', ledgerAccountId: acc['1110'] });
    const r2 = await http.post(`/businesses/${b}/bank/accounts`).send({ name: 'Raiffeisen' });
    const accounts = await http.get(`/businesses/${b}/accounts`);
    const a1111 = accounts.body.find((a: { code: string }) => a.code === '1111');
    expect(a1111).toMatchObject({ name: 'Banka · Raiffeisen', type: 'asset' });
    expect(r2.body.ledgerAccountId).toBe(a1111.id);
    expect((await http.post(`/businesses/${b}/bank/accounts`).send({ name: 'X', ledgerAccountId: acc['5300'] })).status).toBe(400);
  });

  it('importon CSV; i njëjti ekstrakt nuk importohet dy herë; dy tarifa identike mbeten dy', async () => {
    const r = await http.post(`/businesses/${b}/bank/accounts/${bankId}/import`).send(csvBody(CSV));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ imported: 6, skipped: 0, from: '2026-11-05', to: '2026-11-09' });
    const again = await http.post(`/businesses/${b}/bank/accounts/${bankId}/import`).send(csvBody(CSV));
    expect(again.body).toMatchObject({ imported: 0, skipped: 6 });
    // Ekstrakt që mbivendoset: vetëm rreshti i ri hyn
    const overlap = CSV + '\n10.11.2026;Komision transferi;;R7;1,20;';
    expect((await http.post(`/businesses/${b}/bank/accounts/${bankId}/import`).send(csvBody(overlap))).body).toMatchObject({ imported: 1, skipped: 6 });
    const all = await loadTx();
    expect(all).toHaveLength(7);
    expect(all.filter((t: { description: string }) => t.description === 'Tarifë mirëmbajtjeje')).toHaveLength(2);
  });

  it('sugjeron faturën e duhur', async () => {
    expect(tx.R1.suggestions[0].invoiceId).toBe(inv.S1);
    expect(tx.R3.suggestions[0].invoiceId).toBe(inv.P1);
  });

  it('pagesë e plotë: Dt banka / Kr 1200; fatura del e paguar', async () => {
    const r = await match(tx.R1.id, { allocations: [{ invoiceId: inv.S1, amount: '118.00' }] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'matched', payments: [expect.objectContaining({ number: '2026-0001', amount: '118.00' })] });
    expect(await invoice(inv.S1)).toMatchObject({ paid: '118.00', remaining: '0.00' });
    const t = await tb();
    expect(t['1110']).toEqual(['118.00', '0.00']);
    expect(t['1200']).toEqual(['295.00', '118.00']);
    expect((await match(tx.R1.id, { allocations: [{ invoiceId: inv.S1, amount: '118.00' }] })).status).toBe(400);
  });

  it('pagesë e pjesshme, pastaj një pagesë për dy fatura; nuk lejon të paguash më shumë se mbetet', async () => {
    expect((await match(tx.R2.id, { allocations: [{ invoiceId: inv.S2, amount: '30' }] })).status).toBe(200);
    expect(await invoice(inv.S2)).toMatchObject({ paid: '30.00', remaining: '29.00' });
    const over = await match(tx.R6.id, { allocations: [{ invoiceId: inv.S2, amount: '30' }, { invoiceId: inv.S3, amount: '117' }] });
    expect(over.status).toBe(400);
    expect(over.body.message).toContain('mbeten për pagesë vetëm 29.00');
    const wrongSum = await match(tx.R6.id, { allocations: [{ invoiceId: inv.S3, amount: '118' }] });
    expect(wrongSum.status).toBe(400);
    expect(wrongSum.body.message).toContain('duhet të jetë sa transaksioni (147.00)');
    const ok = await match(tx.R6.id, { allocations: [{ invoiceId: inv.S2, amount: '29' }, { invoiceId: inv.S3, amount: '118' }] });
    expect(ok.status).toBe(200);
    expect(await invoice(inv.S2)).toMatchObject({ remaining: '0.00' });
    expect(await invoice(inv.S3)).toMatchObject({ remaining: '0.00' });
  });

  it('dalja paguan faturë blerjeje (Dt 2100), jo shitjeje; tarifat në 5600', async () => {
    const wrong = await match(tx.R3.id, { allocations: [{ invoiceId: inv.S1, amount: '236' }] });
    expect(wrong.status).toBe(400);
    expect((await match(tx.R3.id, { allocations: [{ invoiceId: inv.P1, amount: '236' }] })).status).toBe(200);
    const fees = (await loadTx()).filter((t: { description: string }) => t.description === 'Tarifë mirëmbajtjeje');
    expect((await match(fees[0].id, { lines: [{ accountId: acc['5600'], amount: '2.50' }] })).status).toBe(200);
    // Llogaria e vetë bankës nuk lejohet si kundërpalë
    expect((await match(fees[1].id, { lines: [{ accountId: acc['1110'], amount: '2.50' }] })).status).toBe(400);
    const t = await tb();
    expect(t['2100']).toEqual(['236.00', '236.00']);
    expect(t['5600']).toEqual(['2.50', '0.00']);
    expect(t['1110']).toEqual(['295.00', '238.50']);
  });

  it('shpërfillja kërkon arsye dhe kthehet', async () => {
    const fee = (await loadTx()).find((t: { description: string; status: string }) => t.description === 'Tarifë mirëmbajtjeje' && t.status === 'unmatched');
    expect((await http.post(`/businesses/${b}/bank/transactions/${fee.id}/ignore`).send({ ignored: true })).status).toBe(400);
    const r = await http.post(`/businesses/${b}/bank/transactions/${fee.id}/ignore`).send({ ignored: true, note: 'E kthyer nga banka' });
    expect(r.body).toMatchObject({ status: 'ignored', note: 'E kthyer nga banka' });
    expect((await http.post(`/businesses/${b}/bank/transactions/${fee.id}/ignore`).send({ ignored: false })).body.status).toBe('unmatched');
  });

  it('fatura me pagesa nuk anulohet; heqja e përputhjes e kthen borxhin', async () => {
    const c = await http.post(`/businesses/${b}/invoices/${inv.S1}/cancel`).send({});
    expect(c.status).toBe(400);
    expect(c.body.message).toContain('ka pagesa');
    // Regjistrimi bankar nuk stornohet nga faqja e regjistrimeve
    const t1 = (await loadTx()).find((t: { reference: string }) => t.reference === 'R1');
    expect((await http.post(`/businesses/${b}/journal/${t1.journalEntryId}/reverse`).send({})).status).toBe(400);
    const u = await http.post(`/businesses/${b}/bank/transactions/${t1.id}/unmatch`).send({});
    expect(u.status).toBe(200);
    expect(u.body).toMatchObject({ status: 'unmatched', journalEntryId: null, payments: [] });
    expect(await invoice(inv.S1)).toMatchObject({ paid: '0.00', remaining: '118.00' });
    const t = await tb();
    expect(t['1110']).toEqual(['295.00', '356.50']); // storno kreditoi bankën me 118
    // Tani mund të përputhet sërish
    expect((await match(t1.id, { allocations: [{ invoiceId: inv.S1, amount: '118' }] })).status).toBe(200);
  });

  it('lista e faturave tregon sa është paguar', async () => {
    const r = await http.get(`/businesses/${b}/invoices?kind=sales`);
    expect(r.body.map((i: { number: string; paid: string }) => [i.number, i.paid]).sort()).toEqual([
      ['2026-0001', '118.00'], ['2026-0002', '59.00'], ['2026-0003', '118.00'],
    ]);
  });

  it('baza: të dhënat nga banka nuk ndryshohen; pagesat nuk kalojnë totalin', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [b]);
      await expect(c.query(`update bank_transactions set amount = 1 where id = $1`, [tx.R2.id])).rejects.toThrow(/nuk ndryshohen/);
      await c.query('rollback');
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [b]);
      await expect(c.query(
        `insert into invoice_payments (business_id, invoice_id, bank_transaction_id, amount, date) values ($1, $2, $3, 1, '2026-11-06')`,
        [b, inv.S2, tx.R2.id],
      )).rejects.toThrow(/kalojnë totalin/);
      await c.query('rollback');
    } finally {
      await c.end();
    }
  });

  it('CAMT.053 me IBAN tjetër refuzohet; me IBAN-in e duhur importohet', async () => {
    const camt = (iban: string) => `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
      <Acct><Id><IBAN>${iban}</IBAN></Id></Acct>
      <Ntry><Amt Ccy="EUR">50.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-11-20</Dt></BookgDt><AcctSvcrRef>C1</AcctSvcrRef>
      <NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Klient</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Parapagim</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
    </Stmt></BkToCstmrStmt></Document>`;
    const bad = await http.post(`/businesses/${b}/bank/accounts/${bankId}/import`).send({ format: 'camt053', content: camt('XK050000000000000000') });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('IBAN');
    const ok = await http.post(`/businesses/${b}/bank/accounts/${bankId}/import`).send({ format: 'camt053', content: camt('XK051212012345678906') });
    expect(ok.body).toMatchObject({ imported: 1, skipped: 0 });
  });

  it('lista e llogarive: saldo nga libri dhe numri i të papërputhurave', async () => {
    const r = await http.get(`/businesses/${b}/bank/accounts`);
    const pc = r.body.find((a: { name: string }) => a.name === 'ProCredit');
    // 118 + 30 + 147 - 236 - 2,50 = 56,50
    expect(pc).toMatchObject({ ledgerCode: '1110', balance: '56.50', unmatched: 3, lastDate: '2026-11-20' });
  });

  it('klienti sheh bankën, por nuk importon e nuk përputh', async () => {
    const agent = request.agent(app.getHttpServer());
    const reg = await agent.post('/auth/register').send({ firmName: 'Klient Banka', fullName: 'Klienti Banka', email: 'klient-banka@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: reg.body.userId, roleKey: 'client_owner' });
    expect((await agent.get(`/businesses/${b}/bank/transactions`)).status).toBe(200);
    expect((await agent.post(`/businesses/${b}/bank/accounts/${bankId}/import`).send(csvBody(CSV))).status).toBe(403);
    expect((await agent.post(`/businesses/${b}/bank/transactions/${tx.R2.id}/unmatch`).send({})).status).toBe(403);
  });
});
