import { BadRequestException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { asc, eq, inArray } from 'drizzle-orm';
import type { BusinessContext } from '../businesses/business-access';
import { DbService } from '../db/db.service';
import { accounts, items } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import { InventoryService } from './inventory.service';

/**
 * Lista e artikujve nga Excel (.xlsx) ose CSV: krijon artikujt e rinj dhe ndryshon çmimin, barkodin,
 * emrin, njësinë ose TVSH-në e atyre që ekzistojnë (sipas kodit, ose sipas barkodit kur s'ka kod).
 * Shtyllat njihen nga titujt (Kodi, Barkodi, Emri, Njësia, TVSH, Çmimi, Aktiv), në çfarëdo radhe.
 */

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 20000;

type Field = 'code' | 'barcode' | 'name' | 'unit' | 'vatRate' | 'salePrice' | 'active';
const HEADERS: Record<Field, string[]> = {
  code: ['kodi', 'kod', 'code', 'sku', 'shifra', 'plu', 'kodi i artikullit'],
  barcode: ['barkodi', 'barkod', 'barcode', 'bar code', 'ean', 'ean13', 'ean-13', 'gtin'],
  name: ['emri', 'emertimi', 'pershkrimi', 'artikulli', 'produkti', 'name', 'description', 'emri i artikullit'],
  unit: ['njesia', 'nj', 'njesia matese', 'unit', 'uom', 'njm'],
  vatRate: ['tvsh', 'tvsh %', 'tvsh%', 'norma e tvsh', 'vat', 'vat %', 'tax'],
  salePrice: ['cmimi', 'qmimi', 'cmimi shitjes', 'cmimi i shitjes', 'qmimi i shitjes', 'qmimi shitjes', 'cmimi me tvsh', 'qmimi me tvsh', 'price', 'sale price', 'pvp'],
  active: ['aktiv', 'active', 'statusi'],
};
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ç/gi, 'c').toLowerCase().replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
const FIELD_OF = new Map(Object.entries(HEADERS).flatMap(([f, names]) => names.map((n) => [n, f as Field])));

export type ImportRow = {
  line: number;
  code: string | null; barcode: string | null; name: string | null; unit: string | null; vatRate: string | null; salePrice: string | null; active: boolean | null;
  action: 'create' | 'update' | 'same' | 'error';
  error?: string;
  /** Për ndryshimet: fusha → [e vjetra, e reja] */
  changes?: Record<string, [string | boolean | null, string | boolean | null]>;
  itemId?: string;
};

/** Vlera e qelizës si tekst: barkodet numerike në Excel pa notacion shkencor (3.8E+12 → 3800000000000). */
function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? BigInt(Math.round(v)).toString() : String(v);
  if (typeof v === 'boolean') return v ? 'po' : 'jo';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
  }
  return String(v);
}

/** CSV me ; , ose tab, thonjëza dhe BOM. */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = [';', '\t', ','].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function readTable(file: { originalname: string; buffer: Buffer }): Promise<string[][]> {
  const name = file.originalname.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) {
    let text = new TextDecoder('utf-8').decode(file.buffer);
    // Excel në Windows ruan CSV në Windows-1252: shkronjat ë/ç dalin si �
    if (text.includes('�')) text = new TextDecoder('windows-1252').decode(file.buffer);
    return parseCsv(text);
  }
  if (!name.endsWith('.xlsx')) throw new BadRequestException('Ngarko një skedar Excel (.xlsx) ose CSV');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException('Skedari Excel nuk lexohet (ruaje si .xlsx)');
  }
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
  if (!ws) throw new BadRequestException('Skedari është bosh');
  const out: string[][] = [];
  ws.eachRow({ includeEmpty: true }, (r) => {
    const vals: string[] = [];
    for (let c = 1; c <= ws.columnCount; c++) vals.push(cellText(r.getCell(c).value).trim());
    out[r.number - 1] = vals;
  });
  return Array.from(out, (r) => r ?? []);
}

/** Rreshti i titujve: i pari ku njihet emri dhe (kodi ose barkodi). */
function header(table: string[][]) {
  for (let i = 0; i < Math.min(table.length, 20); i++) {
    const cols = new Map<Field, number>();
    table[i].forEach((h, j) => {
      const f = FIELD_OF.get(norm(h));
      if (f && !cols.has(f)) cols.set(f, j);
    });
    if (cols.has('name') && (cols.has('code') || cols.has('barcode'))) return { row: i, cols };
  }
  throw new BadRequestException('Nuk u gjetën titujt e shtyllave: duhen të paktën "Emri" dhe "Kodi" ose "Barkodi" (pastaj "Çmimi", "TVSH", "Njësia")');
}

const price = (s: string) => {
  const v = s.replace(/€|eur/gi, '').replace(/\s/g, '');
  // 1.234,50 → 1234.50; 1,20 → 1.20
  const n = v.includes(',') && v.includes('.') ? v.replace(/\./g, '').replace(',', '.') : v.replace(',', '.');
  return /^\d{1,12}(\.\d{1,4})?$/.test(n) ? n : null;
};
const vat = (s: string) => {
  const n = Number(s.replace('%', '').replace(',', '.').trim());
  const pct = n > 0 && n < 1 ? Math.round(n * 100) : n;
  return [0, 8, 18].includes(pct) ? String(pct) : null;
};
const yes = (s: string) => (/^(po|yes|true|1|aktiv|po aktiv)$/i.test(s) ? true : /^(jo|no|false|0|joaktiv)$/i.test(s) ? false : null);
const sameNum = (a: string | null, b: string | null) => a !== null && b !== null && Number(a) === Number(b);

@Injectable()
export class ItemImportService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
    private readonly inventory: InventoryService,
  ) {}

  async run(ctx: BusinessContext, file: { originalname: string; size: number; buffer: Buffer } | undefined, commit: boolean) {
    if (!file?.buffer?.length) throw new BadRequestException('Zgjidh skedarin');
    if (file.size > MAX_IMPORT_BYTES) throw new BadRequestException('Skedari është më i madh se 5 MB');
    const table = await readTable(file);
    const h = header(table);
    const get = (r: string[], f: Field) => (h.cols.has(f) ? (r[h.cols.get(f)!] ?? '').trim() : '');
    const body = table.slice(h.row + 1).map((r, i) => ({ r, line: h.row + i + 2 })).filter(({ r }) => r.some((c) => c && c.trim()));
    if (body.length > MAX_ROWS) throw new BadRequestException(`Deri në ${MAX_ROWS} artikuj në një skedar`);

    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const existing = await tx.select().from(items).orderBy(asc(items.code));
      const byCode = new Map(existing.map((i) => [i.code.toLowerCase(), i]));
      const byBarcode = new Map(existing.filter((i) => i.barcode).map((i) => [i.barcode!, i]));
      const seenCode = new Map<string, number>();
      const seenBarcode = new Map<string, number>();
      /** Barkodet sipas artikullit pas importit, për kontrollin e dyfishimit */
      const barcodeOwner = new Map(existing.filter((i) => i.barcode).map((i) => [i.barcode!, i.id as string]));

      const rows: ImportRow[] = body.map(({ r, line }) => {
        const raw = { code: get(r, 'code'), barcode: get(r, 'barcode').replace(/\s/g, ''), name: get(r, 'name'), unit: get(r, 'unit'), vat: get(r, 'vatRate'), price: get(r, 'salePrice'), active: get(r, 'active') };
        const row: ImportRow = {
          line, code: raw.code || raw.barcode || null, barcode: raw.barcode || null, name: raw.name || null, unit: raw.unit || null,
          vatRate: raw.vat ? vat(raw.vat) : null, salePrice: raw.price ? price(raw.price) : null, active: raw.active ? yes(raw.active) : null, action: 'error',
        };
        const fail = (error: string) => ({ ...row, action: 'error' as const, error });
        if (!row.code) return fail('Mungon kodi dhe barkodi');
        if (row.code.length > 40) return fail('Kodi është më i gjatë se 40 shenja');
        if (row.barcode && !/^[0-9A-Za-z\-.]{1,40}$/.test(row.barcode)) return fail(`Barkodi "${row.barcode}" nuk është i vlefshëm`);
        if (raw.price && row.salePrice === null) return fail(`Çmimi "${raw.price}" nuk është numër`);
        if (raw.vat && row.vatRate === null) return fail(`TVSH "${raw.vat}": lejohen 18, 8 ose 0`);
        if (row.name && row.name.length > 200) return fail('Emri është më i gjatë se 200 shenja');
        if (row.unit && row.unit.length > 20) return fail('Njësia është më e gjatë se 20 shenja');
        const key = row.code.toLowerCase();
        if (seenCode.has(key)) return fail(`Kodi ${row.code} përsëritet (rreshti ${seenCode.get(key)})`);
        seenCode.set(key, line);
        if (row.barcode) {
          if (seenBarcode.has(row.barcode)) return fail(`Barkodi ${row.barcode} përsëritet (rreshti ${seenBarcode.get(row.barcode)})`);
          seenBarcode.set(row.barcode, line);
        }
        // Kur s'ka kod, artikulli gjendet sipas barkodit
        const cur = (raw.code ? byCode.get(key) : undefined) ?? (!raw.code && row.barcode ? byBarcode.get(row.barcode) : undefined);
        if (row.barcode) {
          const owner = barcodeOwner.get(row.barcode);
          if (owner && owner !== cur?.id) {
            const o = existing.find((i) => i.id === owner);
            return fail(`Barkodi ${row.barcode} i përket artikullit ${o?.code} ${o?.name}`);
          }
        }
        if (!cur) {
          if (!row.name || row.name.length < 2) return fail('Artikulli i ri: mungon emri');
          return { ...row, code: raw.code || row.code, action: 'create' };
        }
        const changes: NonNullable<ImportRow['changes']> = {};
        if (row.name && row.name !== cur.name) changes.name = [cur.name, row.name];
        if (row.barcode && row.barcode !== cur.barcode) changes.barcode = [cur.barcode, row.barcode];
        if (row.unit && row.unit !== cur.unit) changes.unit = [cur.unit, row.unit];
        if (row.vatRate && !sameNum(row.vatRate, cur.vatRate)) changes.vatRate = [String(Number(cur.vatRate)), row.vatRate];
        if (row.salePrice && !sameNum(row.salePrice, cur.salePrice)) changes.salePrice = [String(Number(cur.salePrice)), row.salePrice];
        if (row.active !== null && row.active !== cur.active) changes.active = [cur.active, row.active];
        if (changes.barcode) {
          if (cur.barcode) barcodeOwner.delete(cur.barcode);
          barcodeOwner.set(row.barcode!, cur.id);
        }
        return { ...row, code: cur.code, itemId: cur.id, action: Object.keys(changes).length ? 'update' : 'same', ...(Object.keys(changes).length ? { changes } : {}) };
      });

      const count = (a: ImportRow['action']) => rows.filter((r) => r.action === a).length;
      const summary = { create: count('create'), update: count('update'), same: count('same'), error: count('error'), columns: [...h.cols.keys()] };
      if (!commit) return { committed: false, summary, rows };

      const creates = rows.filter((r) => r.action === 'create');
      if (creates.length) {
        const accs = await tx.select({ id: accounts.id, code: accounts.code }).from(accounts).where(inArray(accounts.code, ['1300', '4100']));
        const acc = new Map(accs.map((a) => [a.code, a.id]));
        if (!acc.get('1300') || !acc.get('4100')) throw new BadRequestException('Mungojnë llogaritë 1300 dhe 4100 në planin kontabël');
        for (let i = 0; i < creates.length; i += 500) {
          await tx.insert(items).values(creates.slice(i, i + 500).map((r) => ({
            businessId: ctx.businessId, code: r.code!, barcode: r.barcode, name: r.name!, unit: r.unit ?? 'copë', vatRate: r.vatRate ?? '18',
            salePrice: r.salePrice ?? '0', active: r.active ?? true, stockAccountId: acc.get('1300')!, revenueAccountId: acc.get('4100')!,
          })));
        }
        await this.inventory.defaultWarehouse(tx, ctx);
      }
      const updates = rows.filter((r) => r.action === 'update');
      // Barkodet që kalojnë nga një artikull te tjetri: lirohen së pari, që të mos ndeshet indeksi unik
      const moving = updates.filter((r) => r.changes?.barcode).map((r) => r.itemId!);
      if (moving.length) await tx.update(items).set({ barcode: null }).where(inArray(items.id, moving));
      for (const r of updates) {
        const set = Object.fromEntries(Object.entries(r.changes!).map(([k, [, v]]) => [k, v]));
        await tx.update(items).set(set).where(eq(items.id, r.itemId!));
      }
      await this.ledger.audit(tx, ctx, 'import', 'item', undefined, { file: file.originalname, ...summary });
      return { committed: true, summary, rows: rows.filter((r) => r.action === 'error') };
    });
  }

  /** Lista e artikujve në Excel: shërben edhe si shabllon (ndrysho çmimet dhe ngarkoje sërish). */
  async export(ctx: BusinessContext) {
    const list = await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx.select().from(items).orderBy(asc(items.code)));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Artikujt');
    ws.columns = [
      { header: 'Kodi', key: 'code', width: 14 }, { header: 'Barkodi', key: 'barcode', width: 16 }, { header: 'Emri', key: 'name', width: 40 },
      { header: 'Njësia', key: 'unit', width: 9 }, { header: 'TVSH', key: 'vat', width: 7 }, { header: 'Çmimi', key: 'price', width: 10 }, { header: 'Aktiv', key: 'active', width: 7 },
    ];
    ws.getRow(1).font = { bold: true };
    ws.getColumn('barcode').numFmt = '@';
    ws.getColumn('code').numFmt = '@';
    ws.getColumn('price').numFmt = '0.00';
    for (const i of list) ws.addRow({ code: i.code, barcode: i.barcode ?? '', name: i.name, unit: i.unit, vat: Number(i.vatRate), price: Number(i.salePrice), active: i.active ? 'po' : 'jo' });
    if (!list.length) ws.addRow({ code: 'A001', barcode: '3800000000017', name: 'Shembull: Ujë 0,5 L', unit: 'copë', vat: 18, price: 0.5, active: 'po' });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
