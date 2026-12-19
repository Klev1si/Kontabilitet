import ExcelJS from 'exceljs';
import { dmy, type Cell, type ColKind, type Section, type TableDoc } from './table-doc';

const NUM_FMT: Partial<Record<ColKind, string>> = { money: '#,##0.00;-#,##0.00', int: '#,##0', pct: '0.##"%"' };
const GRAY = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF2F6' } } as const;
const LIGHT = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7F8FA' } } as const;

function value(v: Cell, kind: ColKind = 'text'): ExcelJS.CellValue {
  if (v === null || v === '') return null;
  if (kind === 'money' || kind === 'int' || kind === 'pct') {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : String(v);
  }
  if (kind === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return new Date(Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10))));
  }
  return v;
}

/** Emri i fletës: deri në 31 shkronja, pa []:*?/\ */
const sheetName = (s: string, i: number, used: Set<string>) => {
  let n = s.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || `Fleta ${i + 1}`;
  while (used.has(n)) n = `${n.slice(0, 28)} ${i + 1}`;
  used.add(n);
  return n;
};

function writeSection(ws: ExcelJS.Worksheet, doc: TableDoc, s: Section) {
  const span = s.columns.length;
  const head = (text: string, font: Partial<ExcelJS.Font>) => {
    const r = ws.addRow([text]);
    r.font = font;
    if (span > 1) ws.mergeCells(r.number, 1, r.number, span);
  };
  head(s.title && doc.sections.length > 1 ? `${doc.title} · ${s.title}` : doc.title, { bold: true, size: 14 });
  head(`${doc.business.name}${doc.business.nui ? ` · NUI ${doc.business.nui}` : ''}`, { size: 10, color: { argb: 'FF475569' } });
  head(doc.period, { size: 10, color: { argb: 'FF475569' } });
  ws.addRow([]);

  const header = ws.addRow(s.columns.map((c) => c.header));
  header.font = { bold: true };
  header.eachCell((cell, i) => {
    cell.fill = GRAY;
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF94A3B8' } } };
    const k = s.columns[i - 1].kind;
    cell.alignment = { horizontal: k === 'money' || k === 'int' || k === 'pct' ? 'right' : 'left', vertical: 'middle', wrapText: true };
  });
  ws.views = [{ state: 'frozen', ySplit: header.number }];

  for (const row of s.rows) {
    const r = ws.addRow(row.cells.map((v, i) => value(v, s.columns[i]?.kind)));
    s.columns.forEach((c, i) => {
      const cell = r.getCell(i + 1);
      if (c.kind && NUM_FMT[c.kind]) cell.numFmt = NUM_FMT[c.kind]!;
      if (c.kind === 'date') cell.numFmt = 'dd.mm.yyyy';
      if (i === 0 && row.indent) cell.alignment = { indent: row.indent };
      if (i === 1 && row.indent && !s.columns[0].kind && typeof row.cells[0] !== 'string') cell.alignment = { indent: row.indent };
    });
    if (row.style === 'group') {
      r.font = { bold: true };
      r.eachCell({ includeEmpty: true }, (c) => { c.fill = LIGHT; });
    } else if (row.style === 'subtotal' || row.style === 'total') {
      r.font = { bold: true };
      r.eachCell({ includeEmpty: true }, (c) => {
        c.border = { top: { style: row.style === 'total' ? 'medium' : 'thin', color: { argb: 'FF94A3B8' } } };
      });
    } else if (row.style === 'muted') {
      r.font = { color: { argb: 'FF64748B' } };
    }
  }
  s.columns.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(c.width, c.kind === 'date' ? 11 : 6); });

  const notes = [...(s.notes ?? []), ...(doc.sections.length === 1 ? doc.notes ?? [] : [])];
  if (notes.length) {
    ws.addRow([]);
    for (const n of notes) {
      const r = ws.addRow([n]);
      r.font = { italic: true, size: 9, color: { argb: 'FF475569' } };
    }
  }
  ws.pageSetup = { orientation: doc.landscape ? 'landscape' : 'portrait', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${header.number}:${header.number}` };
}

export async function renderXlsx(doc: TableDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Kontabilist';
  wb.created = new Date();
  const used = new Set<string>();
  doc.sections.forEach((s, i) => writeSection(wb.addWorksheet(sheetName(s.title ?? doc.title, i, used)), doc, s));
  if (doc.sections.length > 1 && doc.notes?.length) {
    const ws = wb.getWorksheet(1)!;
    ws.addRow([]);
    for (const n of doc.notes) ws.addRow([n]).font = { italic: true, size: 9 };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export { dmy };
