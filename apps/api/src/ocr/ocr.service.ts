import { isUbl, parseUbl, type ParsedUbl } from '../einvoice/ubl';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AttachmentStorage } from '../attachments/storage';
import { checkUpload, type UploadedFile } from '../attachments/attachments.service';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { attachments, businesses, clientDocuments, invoices } from '../db/schema';
import { readSale } from './sales-import';
import { parseInvoiceText, type ParsedInvoice } from './parse';
import { extractText } from './text';

export type InvoiceReading = ParsedInvoice & {
  /** ubl: e-faturë XML (lexim i saktë, pa OCR) */
  engine: 'local' | 'claude' | 'ubl';
  source: string;
  /** Artikujt e faturës kur motori i lexon (Claude); përndryshe një rresht për çdo normë TVSH-je */
  items: { description: string; quantity: string; unitPrice: string; vatRate: 18 | 8 | 0 }[];
  partner: { id: string; name: string; matchedBy: 'nui' | 'vat' | 'name' } | null;
  accountId: string | null;
  duplicateOf: { id: string; number: string | null } | null;
  text: string;
};

const ClaudeInvoice = z.object({
  supplier: z.object({
    name: z.string().nullable().describe('Emri i shitësit/furnitorit (jo i blerësit)'),
    nui: z.string().nullable().describe('NUI / numri unik identifikues i furnitorit, 9 shifra'),
    vatNumber: z.string().nullable().describe('Numri i TVSH-së i furnitorit, zakonisht 9 shifra që fillojnë me 330'),
  }),
  number: z.string().nullable().describe('Numri i faturës siç është shkruar'),
  issueDate: z.string().nullable().describe('Data e faturës, YYYY-MM-DD'),
  dueDate: z.string().nullable().describe('Afati i pagesës, YYYY-MM-DD'),
  total: z.number().nullable().describe('Totali për pagesë me TVSH, në euro'),
  vatBreakdown: z.array(z.object({ rate: z.number().describe('18, 8 ose 0'), base: z.number().describe('Vlera pa TVSH'), vat: z.number() })),
  items: z.array(z.object({
    description: z.string(), quantity: z.number(),
    unitPrice: z.number().describe('Çmimi për njësi PA TVSH, pas zbritjeve'), vatRate: z.number().describe('18, 8 ose 0'),
  })).describe('Rreshtat e faturës; bosh kur nuk lexohen qartë'),
});

const rate = (n: number): 18 | 8 | 0 => (Math.abs(n - 18) < 0.5 ? 18 : Math.abs(n - 8) < 0.5 ? 8 : 0);
const isoDate = (d: string | null) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) ? d : null);

/**
 * Leximi automatik i faturave të blerjes (OCR). Motori lokal (parazgjedhur) punon pa internet: teksti i PDF-së ose
 * Tesseract për fotot, pastaj rregullat në parse.ts. Me OCR_ENGINE=claude dokumenti dërgohet te Claude për lexim më të saktë
 * (edhe artikujt); vetëm kur zyra e aktivizon vetë, sepse fatura del jashtë serverit.
 */
@Injectable()
export class OcrService {
  private readonly log = new Logger('OCR');
  private client: Anthropic | null = null;
  constructor(private readonly dbs: DbService, private readonly storage: AttachmentStorage) {}

  async readSalesUpload(ctx: BusinessContext, file: UploadedFile | undefined) {
    const { mime, sha256 } = checkUpload(file);
    if (mime === 'application/pdf') {
      const [existing] = await this.dbs.inBusiness(ctx.userId, ctx.businessId, tx =>
        tx.select({ number: invoices.number }).from(attachments)
          .innerJoin(invoices, eq(attachments.entityId, invoices.id))
          .where(and(eq(attachments.entity, 'invoice'), eq(attachments.sha256, sha256), isNull(attachments.deletedAt),
            eq(invoices.kind, 'sales'), eq(invoices.businessId, ctx.businessId))).limit(1));
      if (existing) throw new ConflictException(`Kjo PDF është bashkëngjitur tashmë te fatura e shitjes ${existing.number ?? '(draft)'}.`);
    }
    return readSale(file);
  }

  get engine(): 'local' | 'claude' {
    return process.env.OCR_ENGINE === 'claude' ? 'claude' : 'local';
  }

  /** Fatura e ngarkuar nga klienti në portal. */
  async readClientDocument(ctx: BusinessContext, id: string) {
    const d = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [row] = await tx.select().from(clientDocuments).where(eq(clientDocuments.id, id));
      return row;
    });
    if (!d) throw new NotFoundException('Dokumenti nuk u gjet');
    return this.read(ctx, await this.storage.get(d.storageKey), d.mimeType);
  }

  /** Skedar i ngarkuar drejtpërdrejt në formën e faturës (nuk ruhet). */
  readUpload(ctx: BusinessContext, file: UploadedFile | undefined) {
    const { mime } = checkUpload(file);
    return this.read(ctx, file!.buffer, mime);
  }

  async read(ctx: BusinessContext, buffer: Buffer, mime: string): Promise<InvoiceReading> {
    const xml = mime === 'application/xml' || mime === 'text/xml' || isUbl(buffer);
    if (!xml && mime !== 'application/pdf' && !mime.startsWith('image/')) throw new BadRequestException('Lexohen PDF-të, fotot dhe e-faturat XML (UBL)');
    const own = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select({ nui: businesses.nui, vatNumber: businesses.vatNumber, fiscalNumber: businesses.fiscalNumber }).from(businesses).where(eq(businesses.id, ctx.businessId));
      return b;
    });
    let reading: Omit<InvoiceReading, 'partner' | 'accountId' | 'duplicateOf'>;
    if (xml) {
      reading = this.readUbl(buffer, own);
    } else if (this.engine === 'claude') {
      try {
        reading = await this.readWithClaude(buffer, mime, own);
      } catch (e) {
        // Pa lidhje ose pa çelës: motori lokal, me paralajmërim
        this.log.warn(`Leximi me Claude dështoi: ${(e as Error).message}`);
        reading = await this.readLocal(buffer, mime, own);
        reading.warnings.unshift('Leximi me Claude nuk u krye; u përdor leximi lokal');
      }
    } else {
      reading = await this.readLocal(buffer, mime, own);
    }
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.enrich(tx, reading));
  }

  /** E-fatura e furnitorit (UBL 2.1 / EN 16931): të dhënat merren drejtpërdrejt nga XML-ja. */
  private readUbl(buffer: Buffer, own: { nui: string | null; vatNumber: string | null }) {
    let u: ParsedUbl;
    try {
      u = parseUbl(buffer.toString('utf8'));
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    if (u.type === 'credit_note') throw new BadRequestException('Kjo është notë krediti e furnitorit: regjistrojeni te "Kthimet te furnitorët" në faturën përkatëse');
    const warnings = [...u.warnings];
    const mine = (v: string | null, o: string | null) => !v || !o || v === o;
    if (!mine(u.buyer.nui, own.nui) || !mine(u.buyer.vatNumber, own.vatNumber)) warnings.unshift(`Blerësi në e-faturë është ${u.buyer.name ?? 'tjetër'}, jo ky biznes`);
    const sum = u.lines.reduce((s, l) => s + Math.round(Number(l.base) * 100) + Math.round(Number(l.vat) * 100), 0);
    if (u.total && Math.round(Number(u.total) * 100) !== sum) warnings.push('Totali i e-faturës ndryshon nga shuma e TVSH-së sipas normave (mund të ketë parapagim ose rrumbullakim)');
    return {
      supplier: u.supplier, number: u.number, issueDate: u.issueDate, dueDate: u.dueDate, total: u.total, lines: u.lines,
      warnings, confidence: 'high' as const, engine: 'ubl' as const, source: 'ubl', text: '',
      items: u.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, vatRate: i.vatRate })),
    };
  }

  private async readLocal(buffer: Buffer, mime: string, own: { nui: string | null; vatNumber: string | null; fiscalNumber: string | null }) {
    const t = await extractText(buffer, mime);
    const p = parseInvoiceText(t.text, own);
    if (t.source !== 'pdf-text' && t.confidence !== undefined && t.confidence < 60) p.warnings.push('Fotoja lexohet me vështirësi: kontrolloni shifrat');
    return {
      ...p, engine: 'local' as const, source: t.source, text: t.text.slice(0, 6000),
      items: [], // leximi lokal nuk i ndan artikujt: forma përdor shumat sipas normës
    };
  }

  private async readWithClaude(buffer: Buffer, mime: string, own: { nui: string | null; vatNumber: string | null }) {
    this.client ??= new Anthropic();
    const data = buffer.toString('base64');
    const file = mime === 'application/pdf'
      ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data } }
      : { type: 'image' as const, source: { type: 'base64' as const, media_type: (['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mime) ? mime : 'image/jpeg') as 'image/jpeg', data } };
    const res = await this.client.beta.messages.parse({
      model: process.env.OCR_CLAUDE_MODEL || 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: 'Lexon fatura blerjeje të bizneseve në Kosovë për një program kontabiliteti. Kthe vetëm atë që shkruhet në dokument; '
        + 'kur një fushë nuk lexohet qartë, kthe null. Shumat në euro si numra (1.234,56 → 1234.56).',
      messages: [{
        role: 'user',
        content: [file, {
          type: 'text',
          text: `Lexo këtë faturë. Blerësi është biznesi ynë${own.nui ? ` (NUI ${own.nui}${own.vatNumber ? `, TVSH ${own.vatNumber}` : ''})` : ''}: `
            + 'te "supplier" vendos shitësin, jo blerësin.',
        }],
      }],
      output_config: { format: betaZodOutputFormat(ClaudeInvoice) },
    });
    if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error(`Claude nuk e lexoi faturën (${res.stop_reason})`);
    const o = res.parsed_output;
    const lines = o.vatBreakdown.filter((v) => v.base !== 0 || v.vat !== 0).map((v) => ({ vatRate: rate(v.rate), base: v.base.toFixed(2), vat: v.vat.toFixed(2) }));
    const warnings: string[] = [];
    const sum = lines.reduce((s, l) => s + Number(l.base) + Number(l.vat), 0);
    if (o.total !== null && lines.length && Math.abs(sum - o.total) > 0.05) warnings.push(`Shumat sipas TVSH-së (${sum.toFixed(2)} €) nuk barazohen me totalin`);
    const ownIds = new Set([own.nui, own.vatNumber].filter(Boolean));
    const nui = o.supplier.nui?.replace(/\D/g, '') || null;
    const vat = o.supplier.vatNumber?.replace(/\D/g, '') || null;
    return {
      supplier: { name: o.supplier.name, nui: nui && !ownIds.has(nui) ? nui : null, vatNumber: vat && !ownIds.has(vat) ? vat : null },
      number: o.number, issueDate: isoDate(o.issueDate), dueDate: isoDate(o.dueDate),
      total: o.total === null ? null : o.total.toFixed(2), lines, warnings,
      confidence: (warnings.length ? 'medium' : 'high') as ParsedInvoice['confidence'],
      engine: 'claude' as const, source: res.model, text: '',
      items: o.items.filter((i) => i.quantity > 0).map((i) => ({
        description: i.description.slice(0, 200), quantity: String(Number(i.quantity.toFixed(4))), unitPrice: String(Number(i.unitPrice.toFixed(4))), vatRate: rate(i.vatRate),
      })),
    };
  }

  /** Furnitori në partnerët e biznesit, llogaria e zakonshme e tij dhe fatura e dyfishtë (i njëjti numër te i njëjti furnitor). */
  private async enrich(tx: Tx, r: Omit<InvoiceReading, 'partner' | 'accountId' | 'duplicateOf'>): Promise<InvoiceReading> {
    let partner: InvoiceReading['partner'] = null;
    const find = async (cond: ReturnType<typeof sql>, matchedBy: 'nui' | 'vat' | 'name') => {
      const row = (await tx.execute<{ id: string; name: string }>(sql`select id, name from partners where ${cond} order by is_supplier desc, created_at limit 1`)).rows[0];
      return row ? { ...row, matchedBy } : null;
    };
    if (r.supplier.nui) partner = await find(sql`nui = ${r.supplier.nui}`, 'nui');
    if (!partner && r.supplier.vatNumber) partner = await find(sql`vat_number = ${r.supplier.vatNumber}`, 'vat');
    if (!partner && r.supplier.name) {
      const core = r.supplier.name.toLowerCase().replace(/\b(sh\.?p\.?k|sh\.?a|l\.?l\.?c|gmbh|srl|d\.?o\.?o)\.?/g, '').replace(/[^\p{L}\d ]/gu, ' ').trim().split(/\s+/).slice(0, 2).join(' ');
      if (core.length >= 3) partner = await find(sql`lower(name) like ${`%${core}%`}`, 'name');
    }
    // Llogaria: më e përdorura te blerjet e këtij furnitori, ose te blerjet e biznesit
    const acc = (await tx.execute<{ account_id: string }>(sql`
      select l.account_id from invoice_lines l join invoices i on i.id = l.invoice_id
       where i.kind = 'purchase' and i.status <> 'cancelled' ${partner ? sql`and i.partner_id = ${partner.id}` : sql``}
       group by l.account_id order by count(*) desc limit 1`)).rows[0]
      ?? (await tx.execute<{ account_id: string }>(sql`
      select l.account_id from invoice_lines l join invoices i on i.id = l.invoice_id
       where i.kind = 'purchase' and i.status <> 'cancelled' group by l.account_id order by count(*) desc limit 1`)).rows[0];
    let duplicateOf: InvoiceReading['duplicateOf'] = null;
    if (partner && r.number) {
      const dup = (await tx.execute<{ id: string; number: string | null }>(sql`
        select id, number from invoices where kind = 'purchase' and partner_id = ${partner.id} and status <> 'cancelled'
           and upper(regexp_replace(number, '\\s', '', 'g')) = upper(regexp_replace(${r.number}, '\\s', '', 'g')) limit 1`)).rows[0];
      if (dup) {
        duplicateOf = dup;
        r.warnings.unshift(`Fatura ${dup.number} e këtij furnitori është regjistruar tashmë`);
      }
    }
    if (!partner && (r.supplier.nui || r.supplier.name)) r.warnings.push('Furnitori nuk është ende te partnerët: shtojeni me "+ I ri"');
    return { ...r, partner: partner ? { id: partner.id, name: partner.name, matchedBy: partner.matchedBy } : null, accountId: acc?.account_id ?? null, duplicateOf };
  }
}
