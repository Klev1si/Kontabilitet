import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { checkUpload, type UploadedFile } from '../attachments/attachments.service';
import { parseInvoiceText } from './parse';
import { extractText } from './text';
import { packedSale } from './packed-sale';

const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
const invalid = (message: string): never => { throw new BadRequestException(message); };

function decimal(value: string, places: number) {
  const raw = value.trim().replace(/\s*€$/, '');
  const s = /^\d{1,3}(\.\d{3})+,\d+$/.test(raw) ? raw.replace(/\./g, '') : raw;
  if (!/^\d+(?:[.,]\d+)?$/.test(s) || (s.split(/[.,]/)[1]?.length ?? 0) > places) return null;
  return s.replace(',', '.');
}

function line(description: string, qty: string, price: string, vat: string, unit = '', code = '', discount = '0') {
  const quantity = decimal(qty, 3);
  const unitPrice = decimal(price, 4);
  const rate = decimal(vat.trim().replace(/%$/, '').trim(), 2);
  if (!description || !quantity || !Number(quantity) || !unitPrice || !rate || ![0, 8, 18].includes(Number(rate))) return null;
  return { description, quantity, unitPrice, vatRate: String(Number(rate)), unit, code, discount };
}

type Row = NonNullable<ReturnType<typeof line>>;

export function salesTable(rows: string[][]) {
  const start = rows.findIndex(r => r.some(c => ['sasia', 'sasi', 'qty', 'quantity'].includes(normalize(c))));
  if (start < 0) return invalid('Nuk u gjet tabela e artikujve. Kontrollo titujt e kolonave.');
  const header = rows[start].map(normalize);
  const col = (...names: string[]) => header.findIndex(h => names.includes(h));
  const description = col('pershkrimi', 'artikulli', 'produkti', 'emri', 'description', 'product');
  const qty = col('sasia', 'sasi', 'qty', 'quantity');
  const price = col('cmimi pa tvsh', 'cmimi', 'cmimi per njesi', 'unit price', 'price');
  const vat = col('tvsh', 'tvsh %', 'tvsh (%)', 'vat', 'vat %');
  const code = col('kodi', 'shifra', 'code', 'sku');
  const unit = col('njesia', 'njesi', 'unit');
  if (Math.min(description, qty, price, vat) < 0) return invalid('Duhen kolonat Përshkrimi, Sasia, Çmimi pa TVSH dhe TVSH.');
  const items: Row[] = [];
  for (let i = start + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.some(Boolean)) continue;
    if (/^(total|totali|gjithsej)[: ]*$/.test(normalize(r.find(Boolean) ?? '')) && !r[qty]) continue;
    const item = line(r[description] ?? '', r[qty] ?? '', r[price] ?? '', r[vat] ?? '', r[unit], r[code]);
    if (!item) return invalid('Kontrollo rreshtin ' + (i + 1) + '. Sasia duhet të jetë pozitive, çmimi pa TVSH dhe TVSH 0, 8 ose 18%.');
    items.push(item);
    if (items.length > 500) return invalid('Një faturë lejon deri në 500 artikuj.');
  }
  if (!items.length) return invalid('Tabela nuk ka artikuj.');
  return items;
}

export function salesPdf(text: string) {
  const packed = packedSale(text);
  if (packed) return packed;
  const info = parseInvoiceText(text);
  const items: Row[] = [];
  const buyer = text.match(/(?:^|\n)\s*(?:bler[eë]si|klienti|buyer|customer)\s*:?\s*([^\n]+)/i);
  const customer = buyer?.[1].trim();
  const nui = buyer && text.slice(buyer.index!).split('\n').slice(0, 6).join('\n').match(/\bNUI\s*:?\s*(\d{9})\b/i)?.[1];
  for (const row of text.split('\n')) {
    // Nr. | Përshkrimi | Sasia | Njësia | Çmimi | Zbr. | TVSH | Pa TVSH | Me TVSH
    const m = row.trim().match(/^\d+[.)]?\s+(.+?)\s+([\d.,]+)\s+(?:([^\s\d%]+)\s+)?([\d.,]+)\s+(?:(\d+)%\s+)?(18|8|0)\s*%\s+[\d.,]+\s+[\d.,]+\s*€?$/);
    if (!m) continue;
    // With a decimal comma in the price, the period groups thousands.
    const qty = m[4].includes(',') && /^\d{1,3}(\.\d{3})+$/.test(m[2]) ? m[2].replace(/\./g, '') : m[2];
    const item = line(m[1], qty, m[4], m[6], m[3], '', m[5]);
    if (item) items.push(item);
  }
  return { items, customer, nui, issueDate: info.issueDate, dueDate: info.dueDate, total: info.total,
    number: info.number ?? text.match(/\bNumri\s*:?\s+([\w./-]+)/i)?.[1],
    warnings: info.warnings.filter(w => /TVSH|total/i.test(w) && !/furnitor/i.test(w)),
    summary: items.length ? [] : info.lines };
}

export async function saleTemplate() {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Shitje');
  sheet.addRow(['Kodi', 'Përshkrimi', 'Sasia', 'Njësia', 'Çmimi pa TVSH', 'TVSH', 'Nr. i faturës']);
  sheet.addRow(['', 'Speca të konservuar', 5, 'copë', 2.5, 18]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((column, i) => { column.width = [16, 36, 12, 12, 20, 12, 22][i]; });
  sheet.getColumn(7).numFmt = '@';
  sheet.getColumn(1).numFmt = '@';
  return Buffer.from(await book.xlsx.writeBuffer());
}

export async function readSale(upload?: UploadedFile) {
  const { file, mime, name } = checkUpload(upload);
  if (mime === 'application/pdf') {
    try {
      const { text, truncated } = await extractText(file.buffer, mime, 3);
      const parsed = salesPdf(text);
      if (truncated) parsed.warnings.unshift('PDF-ja ka më shumë se 3 faqe. Plotëso rreshtat e faqeve të tjera manualisht.');
      return parsed;
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      return invalid('PDF-ja nuk u lexua. Provo një dokument pa fjalëkalim ose Excel.');
    }
  }
  if (!/\.xlsx$/i.test(name) || file.size > 5 * 1024 * 1024) return invalid('Zgjidh PDF ose Excel .xlsx deri në 5 MB.');
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(file.buffer as unknown as ArrayBuffer);
  } catch {
    return invalid('Skedari Excel nuk u lexua. Ruaje si .xlsx.');
  }
  const sheet = book.worksheets[0];
  if (!sheet || sheet.rowCount > 510 || sheet.columnCount > 64) return invalid('Përdor një fletë me deri në 510 rreshta dhe 64 kolona.');
  const rows = Array.from({ length: sheet.rowCount }, (_, i) => {
    const row = sheet.getRow(i + 1);
    return Array.from({ length: row.cellCount }, (_, j) => {
      const cell = row.getCell(j + 1);
      const value = cell.result ?? cell.value;
      if (typeof value === 'number' && cell.numFmt?.includes('%')) return String(Number((value * 100).toFixed(6))) + '%';
      return cell.text.trim();
    });
  });
  const items = salesTable(rows);
  const header = rows.findIndex(r => r.some(c => ['sasia', 'sasi', 'qty', 'quantity'].includes(normalize(c))));
  const column = rows[header].findIndex(c => ['nr. i fatures', 'nr. fatures', 'numri i fatures', 'invoice number'].includes(normalize(c)));
  const numbers = new Set(rows.slice(header + 1).map(r => r[column]).filter(Boolean));
  if (numbers.size > 1) return invalid('U gjetën disa numra faturash. Importo vetëm një faturë në secilin skedar.');
  return { items, number: [...numbers][0], summary: [] };
}
