import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

const pdf = (lines: string[]) =>
  new Promise<Buffer>((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const parts: Buffer[] = [];
    doc.on('data', (c: Buffer) => parts.push(c));
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.fontSize(11);
    for (const l of lines) doc.text(l);
    doc.end();
  });

/** Leximi automatik i faturave të blerjes: tekst PDF, foto, furnitori, llogaria, dyfishimi dhe lejet. */
describe('Leximi i faturave (OCR)', () => {
  let office: ReturnType<typeof request.agent>;
  let owner: ReturnType<typeof request.agent>;
  let cashier: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let supplier: string;
  let invoicePdf: Buffer;

  const reg = async (firmName: string, fullName: string, email: string) => {
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName, fullName, email, password: 'fjalekalim-i-gjate' });
    expect(r.status).toBe(201);
    return { agent, userId: r.body.userId as string, firmId: r.body.firmId as string };
  };
  const read = (agent: ReturnType<typeof request.agent>, file: Buffer, name: string) => agent.post(`/businesses/${b}/ocr/invoice`).attach('file', file, name);

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    const o = await reg('Zyra OCR', 'Drita Kontabiliste', 'zyra-ocr@test.ks');
    office = o.agent;
    b = (await office.post('/businesses').send({ firmId: o.firmId, name: 'Market Dardania', nui: '810123456', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await office.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    const w = await reg('Pronari OCR', 'Besnik Pronari', 'pronari-ocr@test.ks');
    owner = w.agent;
    expect((await office.post(`/businesses/${b}/members`).send({ userId: w.userId, roleKey: 'client_owner' })).status).toBe(201);
    const c = await reg('Arka OCR', 'Ola Arkëtare', 'arka-ocr@test.ks');
    cashier = c.agent;
    expect((await office.post(`/businesses/${b}/members`).send({ userId: c.userId, roleKey: 'cashier' })).status).toBe(201);
    supplier = (await office.post(`/businesses/${b}/partners`).send({ name: 'Agro-Distribucioni', nui: '810200001', isCustomer: false, isSupplier: true })).body.id;
    // Një blerje e mëparshme te ky furnitor në llogarinë 5900 (mallra)
    const prev = await office.post(`/businesses/${b}/invoices`).send({ kind: 'purchase', partnerId: supplier, issueDate: '2026-10-01', number: 'AD/2026/1001',
      lines: [{ description: 'Miell', accountId: acc['5900'], quantity: '1', unitPrice: '50', vatRate: 18 }] });
    expect(prev.status).toBe(201);
    invoicePdf = await pdf([
      'AGRO-DISTRIBUCIONI SH.P.K.', 'Fushë Kosovë', 'NUI: 810200001   Nr. TVSH: 330200001', '',
      'Faturë nr. AD/2026/1453', 'Data e faturës: 03.11.2026', 'Afati i pagesës: 18.11.2026', '',
      'Blerësi: Market Dardania Sh.p.k.  NUI 810123456', '',
      'Miell T-500 25 kg    10    12,00    120,00', 'Bukë 1 kg    50    0,40    20,00', '',
      'Baza 8%: 120,00   TVSH 8%: 9,60', 'Baza 18%: 20,00   TVSH 18%: 3,60', 'Totali për pagesë: 153,20 €',
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('PDF me tekst: furnitori sipas NUI-së, llogaria e zakonshme dhe shumat sipas normës', async () => {
    expect((await office.get(`/businesses/${b}/ocr/engine`)).body).toEqual({ engine: 'local' });
    const r = await read(office, invoicePdf, 'fatura.pdf');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      engine: 'local', source: 'pdf-text', number: 'AD/2026/1453', issueDate: '2026-11-03', dueDate: '2026-11-18', total: '153.20',
      supplier: { nui: '810200001', vatNumber: '330200001' }, partner: { id: supplier, matchedBy: 'nui' }, accountId: acc['5900'], duplicateOf: null,
    });
    expect(r.body.lines).toEqual([{ vatRate: 8, base: '120.00', vat: '9.60' }, { vatRate: 18, base: '20.00', vat: '3.60' }]);
  });

  it('paralajmëron kur fatura me të njëjtin numër është regjistruar tashmë', async () => {
    const inv = await office.post(`/businesses/${b}/invoices`).send({ kind: 'purchase', partnerId: supplier, issueDate: '2026-11-03', number: 'AD/2026/1453',
      lines: [{ description: 'Miell', accountId: acc['5900'], quantity: '1', unitPrice: '120', vatRate: 8 }] });
    expect(inv.status).toBe(201);
    const r = await read(office, invoicePdf, 'fatura.pdf');
    expect(r.body.duplicateOf).toEqual({ id: inv.body.id, number: 'AD/2026/1453' });
    expect(r.body.warnings[0]).toContain('është regjistruar tashmë');
  });

  it('fotoja e dërguar nga pronari lexohet nga zyra; furnitori i ri sugjerohet', async () => {
    const photo = readFileSync(join(__dirname, 'fixtures/fatura-foto.jpg'));
    const up = await owner.post(`/businesses/${b}/client-documents`).attach('file', photo, 'fatura.jpg');
    expect(up.status).toBe(201);
    expect((await owner.get(`/businesses/${b}/client-documents/${up.body.id}/read`)).status).toBe(403);
    const r = await office.get(`/businesses/${b}/client-documents/${up.body.id}/read`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ source: 'image-ocr', number: 'HP-2026-0918', issueDate: '2026-11-24', dueDate: '2026-12-09', total: '140.42',
      supplier: { nui: '810200003', vatNumber: '330200003' }, partner: null });
    expect(r.body.lines).toEqual([{ vatRate: 18, base: '119.00', vat: '21.42' }]);
    expect(r.body.warnings).toContain('Furnitori nuk është ende te partnerët: shtojeni me "+ I ri"');
  }, 30_000);

  it('arkëtari nuk lexon fatura; skedarët e tjerë refuzohen', async () => {
    expect((await read(cashier, invoicePdf, 'fatura.pdf')).status).toBe(403);
    expect((await office.post(`/businesses/${b}/ocr/invoice`)).status).toBe(400);
    expect((await read(office, Buffer.from('jo pdf'), 'shenim.txt')).status).toBe(400);
  });

  it('kur Claude nuk arrihet, kthehet te leximi lokal me paralajmërim', async () => {
    const saved = { e: process.env.OCR_ENGINE, u: process.env.ANTHROPIC_BASE_URL, k: process.env.ANTHROPIC_API_KEY };
    Object.assign(process.env, { OCR_ENGINE: 'claude', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_API_KEY: 'test' });
    try {
      expect((await office.get(`/businesses/${b}/ocr/engine`)).body).toEqual({ engine: 'claude' });
      const r = await read(office, invoicePdf, 'fatura.pdf');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ engine: 'local', number: 'AD/2026/1453', total: '153.20' });
      expect(r.body.warnings).toContain('Leximi me Claude nuk u krye; u përdor leximi lokal');
    } finally {
      for (const [k, v] of [['OCR_ENGINE', saved.e], ['ANTHROPIC_BASE_URL', saved.u], ['ANTHROPIC_API_KEY', saved.k]] as const)
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }, 30_000);
});
