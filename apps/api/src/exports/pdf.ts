import PDFDocument from 'pdfkit';
import { cellText, dmy, type Section, type TableDoc } from './table-doc';

const MARGIN = 36;
const ROW_H = 14;
const FONT = 'Helvetica';
const BOLD = 'Helvetica-Bold';
const SIZE = 8;

/**
 * PDF me shkronjat standarde (Helvetica, kodimi WinAnsi: ë, ç, € janë brenda).
 * Tabela ka kokën në çdo faqe; në fund të faqes: data e gjenerimit dhe "Faqja x nga y".
 */
export function renderPdf(doc: TableDoc, now = new Date()): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: 'A4', layout: doc.landscape ? 'landscape' : 'portrait', margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    bufferPages: true, info: { Title: doc.title, Author: doc.business.name, Creator: 'Kontabilist' },
  });
  const chunks: Buffer[] = [];
  pdf.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => pdf.on('end', () => resolve(Buffer.concat(chunks))));

  const left = MARGIN;
  const width = pdf.page.width - 2 * MARGIN;
  const bottom = () => pdf.page.height - MARGIN - 18;

  // Koka e dokumentit
  pdf.font(FONT).fontSize(9).fillColor('#475569').text(`${doc.business.name}${doc.business.nui ? ` · NUI ${doc.business.nui}` : ''}`, left, MARGIN);
  pdf.font(BOLD).fontSize(15).fillColor('#0f172a').text(doc.title, left, pdf.y + 2);
  pdf.font(FONT).fontSize(9).fillColor('#475569').text(doc.period, left, pdf.y + 2);
  let y = pdf.y + 12;

  // Me pak hapësirë rezervë: pdfkit e thyen rreshtin edhe kur teksti e prek kufirin.
  const fit = (text: string, w: number) => {
    const max = w - 3;
    if (pdf.widthOfString(text) <= max) return text;
    let t = text;
    while (t.length > 1 && pdf.widthOfString(`${t}…`) > max) t = t.slice(0, -1);
    return `${t}…`;
  };

  const drawSection = (s: Section) => {
    const total = s.columns.reduce((a, c) => a + c.width, 0);
    const tableWidth = width * (s.widthPct ?? 1);
    const widths = s.columns.map((c) => (c.width / total) * tableWidth);
    const xs = widths.map((_, i) => left + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const right = (i: number) => ['money', 'int', 'pct'].includes(s.columns[i].kind ?? 'text');

    const header = () => {
      pdf.save().rect(left, y, tableWidth, ROW_H + 2).fill('#eef2f6').restore();
      pdf.font(BOLD).fontSize(SIZE).fillColor('#0f172a');
      s.columns.forEach((c, i) => {
        pdf.text(fit(c.header, widths[i] - 6), xs[i] + 3, y + 4, { width: widths[i] - 6, align: right(i) ? 'right' : 'left', lineBreak: false });
      });
      y += ROW_H + 2;
    };
    const ensure = (h: number, withHeader = true) => {
      if (y + h <= bottom()) return;
      pdf.addPage();
      y = MARGIN;
      if (withHeader) header();
    };

    if (s.title && s.title !== doc.title) {
      ensure(ROW_H * 3, false);
      pdf.font(BOLD).fontSize(10.5).fillColor('#0f172a').text(s.title, left, y);
      y = pdf.y + 4;
    }
    header();
    for (const row of s.rows) {
      ensure(ROW_H);
      const bold = row.style === 'group' || row.style === 'subtotal' || row.style === 'total';
      if (row.style === 'group') pdf.save().rect(left, y, tableWidth, ROW_H).fill('#f7f8fa').restore();
      if (row.style === 'subtotal' || row.style === 'total') {
        pdf.save().lineWidth(row.style === 'total' ? 1 : 0.5).strokeColor('#94a3b8').moveTo(left, y).lineTo(left + tableWidth, y).stroke().restore();
      }
      pdf.font(bold ? BOLD : FONT).fontSize(SIZE).fillColor(row.style === 'muted' ? '#64748b' : '#0f172a');
      row.cells.forEach((v, i) => {
        if (i >= widths.length) return;
        const pad = !right(i) && row.indent && (i === 0 || (i === 1 && !row.cells[0])) ? row.indent * 8 : 0;
        const text = fit(cellText(v, s.columns[i].kind), widths[i] - 6 - pad);
        pdf.text(text, xs[i] + 3 + pad, y + 3.5, { width: widths[i] - 6 - pad, align: right(i) ? 'right' : 'left', lineBreak: false });
      });
      y += ROW_H;
      if (!bold) pdf.save().lineWidth(0.25).strokeColor('#e2e8f0').moveTo(left, y).lineTo(left + tableWidth, y).stroke().restore();
    }
    for (const n of s.notes ?? []) {
      ensure(ROW_H * 2, false);
      pdf.font(FONT).fontSize(SIZE).fillColor('#475569').text(n, left, y + 6, { width });
      y = pdf.y;
    }
    y += 16;
  };

  doc.sections.forEach(drawSection);
  for (const n of doc.notes ?? []) {
    if (y + 24 > bottom()) { pdf.addPage(); y = MARGIN; }
    pdf.font(FONT).fontSize(SIZE).fillColor('#475569').text(n, left, y, { width });
    y = pdf.y + 4;
  }

  // Fundi i çdo faqeje
  const range = pdf.bufferedPageRange();
  // Ora e Kosovës (sv-SE jep "VVVV-MM-DD HH:MM:SS")
  const local = now.toLocaleString('sv-SE', { timeZone: 'Europe/Belgrade' });
  const stamp = `${dmy(local.slice(0, 10))} ${local.slice(11, 16)}`;
  for (let i = 0; i < range.count; i++) {
    pdf.switchToPage(range.start + i);
    pdf.page.margins.bottom = 0; // që teksti i fundit të mos hapë faqe të re
    const fy = pdf.page.height - MARGIN - 8;
    pdf.font(FONT).fontSize(7).fillColor('#64748b');
    pdf.text(`${doc.title} · ${doc.business.name} · gjeneruar më ${stamp} me Kontabilist`, left, fy, { width: width - 80, lineBreak: false });
    pdf.text(`Faqja ${i + 1} nga ${range.count}`, left + width - 80, fy, { width: 80, align: 'right', lineBreak: false });
  }
  pdf.end();
  return done;
}
