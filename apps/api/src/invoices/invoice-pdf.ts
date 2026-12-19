import PDFDocument from 'pdfkit';
import { dmy, fmtNumber } from '../exports/table-doc';

export type InvoicePdfInput = {
  business: {
    logo?: string | null;
    layout?: 'classic' | 'modern';
    accent?: string;
    closing?: string;
    name: string; nui: string | null; fiscalNumber: string | null; vatNumber: string | null; vatRegistered: boolean;
    address: string | null; municipality: string | null; ibans: { bank: string; iban: string }[];
  };
  invoice: {
    number: string | null; status: string; issueDate: string; dueDate: string | null; notes: string | null;
    subtotal: string; vatTotal: string; total: string; whtAmount: string; paid: string; remaining: string;
    partner: { name: string; nui: string | null; personalNumber: string | null; vatNumber: string | null; address: string | null; city: string | null };
    lines: { lineNo: number; description: string; quantity: string; unit: string | null; unitPrice: string; discountPercent: string; vatRate: string; vatExempt: boolean; net: string; vat: string; total: string }[];
    vatBreakdown: { rate: string; net: string; vat: string }[];
  };
};

const M = 42;
const FONT = 'Helvetica';
const BOLD = 'Helvetica-Bold';

/**
 * PDF-ja e faturës së shitjes (A4): shitësi, blerësi, rreshtat, TVSH sipas normës, totali dhe llogaritë bankare.
 * Fatura e anuluar ka mbishkrimin "ANULUAR".
 */
export function renderInvoicePdf(p: InvoicePdfInput): Promise<Buffer> {
  const { business: b, invoice: inv } = p;
  const title = `${b.vatRegistered ? 'Faturë tatimore' : 'Faturë'} ${inv.number ?? '(draft)'}`;
  const pdf = new PDFDocument({ size: 'A4', margins: { top: M, bottom: M, left: M, right: M }, bufferPages: true, info: { Title: title, Author: b.name, Creator: 'Kontabilist' } });
  const chunks: Buffer[] = [];
  pdf.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => pdf.on('end', () => resolve(Buffer.concat(chunks))));
  const W = pdf.page.width - 2 * M;
  const modern = b.layout === 'modern';
  const accent = b.accent ?? '#0f172a';
  const heading = modern ? '#ffffff' : accent;
  const money = (v: string) => `${fmtNumber(v)} €`;

  // Shitësi (majtas) dhe të dhënat e faturës (djathtas)
  if (b.logo) pdf.image(Buffer.from(b.logo, 'base64'), M, M, { fit: [128, 48] });
  pdf.font(BOLD).fontSize(14).fillColor(accent).text(b.name, M, M + (b.logo ? 56 : 0), { width: W * 0.55 });
  pdf.font(FONT).fontSize(9).fillColor('#334155');
  const seller = [
    [b.address, b.municipality].filter(Boolean).join(', '),
    b.nui ? `NUI: ${b.nui}` : null,
    b.fiscalNumber ? `Nr. fiskal: ${b.fiscalNumber}` : null,
    b.vatNumber ? `Nr. TVSH: ${b.vatNumber}` : null,
  ].filter(Boolean) as string[];
  for (const s of seller) pdf.text(s, M, pdf.y + 1, { width: W * 0.55 });
  const leftBottom = pdf.y;

  const rx = M + W * 0.6;
  const rw = W * 0.4;
  pdf.font(BOLD).fontSize(16).fillColor(accent).text(b.vatRegistered ? 'FATURË TATIMORE' : 'FATURË', rx, M, { width: rw, align: 'right' });
  pdf.font(FONT).fontSize(9).fillColor('#334155');
  const meta: [string, string][] = [['Numri', inv.number ?? '—'], ['Data', dmy(inv.issueDate)]];
  if (inv.dueDate) meta.push(['Afati i pagesës', dmy(inv.dueDate)]);
  let my = pdf.y + 4;
  for (const [k, v] of meta) {
    pdf.font(FONT).text(k, rx, my, { width: rw * 0.5 });
    pdf.font(BOLD).text(v, rx + rw * 0.5, my, { width: rw * 0.5, align: 'right' });
    my = Math.max(my + 13, pdf.y + 2);
  }

  // Blerësi
  let y = Math.max(leftBottom, my) + 16;
  pdf.font(BOLD).fontSize(8).fillColor(accent).text('BLERËSI', M + 8, y + 7);
  pdf.font(BOLD).fontSize(10.5).fillColor('#0f172a').text(inv.partner.name, M + 8, y + 18, { width: W * 0.55 - 16 });
  pdf.font(FONT).fontSize(9).fillColor('#334155');
  const buyer = [
    [inv.partner.address, inv.partner.city].filter(Boolean).join(', '),
    inv.partner.nui ? `NUI: ${inv.partner.nui}` : inv.partner.personalNumber ? `Nr. personal: ${inv.partner.personalNumber}` : null,
    inv.partner.vatNumber ? `Nr. TVSH: ${inv.partner.vatNumber}` : null,
  ].filter(Boolean) as string[];
  let by = pdf.y + 1;
  for (const s of buyer) { pdf.text(s, M + 8, by, { width: W * 0.55 - 16 }); by = pdf.y + 1; }
  const buyerHeight = Math.max(74, by - y + 7);
  if (modern) pdf.save().rect(M, y, 3, buyerHeight).fill(accent).restore();
  else pdf.save().roundedRect(M, y, W * 0.55, buyerHeight, 4).lineWidth(0.6).strokeColor('#cbd5e1').stroke().restore();
  y += buyerHeight + 16;

  // Rreshtat
  const cols = [
    { h: 'Nr.', w: 0.05, r: false }, { h: 'Përshkrimi', w: 0.33, r: false }, { h: 'Sasia', w: 0.09, r: true }, { h: 'Njësia', w: 0.07, r: false },
    { h: 'Çmimi', w: 0.1, r: true }, { h: 'Zbr.', w: 0.06, r: true }, { h: 'TVSH', w: 0.07, r: true }, { h: 'Pa TVSH', w: 0.11, r: true }, { h: 'Me TVSH', w: 0.12, r: true },
  ];
  const xs = cols.map((_, i) => M + cols.slice(0, i).reduce((a, c) => a + c.w * W, 0));
  const header = () => {
    pdf.save().rect(M, y, W, 18).fill(modern ? accent : '#eef2f6').restore();
    pdf.font(BOLD).fontSize(8).fillColor(heading);
    cols.forEach((c, i) => pdf.text(c.h, xs[i] + 3, y + 5, { width: c.w * W - 6, align: c.r ? 'right' : 'left', lineBreak: false }));
    y += 20;
  };
  header();
  pdf.font(FONT).fontSize(8.5);
  for (const l of inv.lines) {
    const desc = l.description;
    const h = Math.max(14, pdf.heightOfString(desc, { width: cols[1].w * W - 6 }) + 5);
    if (y + h > pdf.page.height - M - 150) { pdf.addPage(); y = M; header(); pdf.font(FONT).fontSize(8.5); }
    const qty = Number(l.quantity);
    const cells = [
      String(l.lineNo), desc, fmtNumber(l.quantity, Number.isInteger(qty) ? 0 : 3), l.unit ?? '', fmtNumber(l.unitPrice),
      Number(l.discountPercent) ? `${fmtNumber(l.discountPercent, 0)}%` : '', l.vatExempt ? 'Liruar' : `${fmtNumber(l.vatRate, 0)}%`, fmtNumber(l.net), fmtNumber(l.total),
    ];
    pdf.fillColor('#0f172a');
    cells.forEach((v, i) => pdf.text(v, xs[i] + 3, y + 3, { width: cols[i].w * W - 6, align: cols[i].r ? 'right' : 'left', lineBreak: i === 1 }));
    y += h;
    pdf.save().lineWidth(0.3).strokeColor('#e2e8f0').moveTo(M, y).lineTo(M + W, y).stroke().restore();
  }

  // TVSH sipas normës (majtas) dhe totalet (djathtas)
  y += 12;
  if (y > pdf.page.height - M - 150) { pdf.addPage(); y = M; }
  const top = y;
  pdf.font(BOLD).fontSize(8.5).fillColor('#0f172a').text('TVSH sipas normës', M, y);
  y = pdf.y + 3;
  pdf.font(FONT).fontSize(8.5).fillColor('#334155');
  for (const v of inv.vatBreakdown) {
    pdf.text(`${fmtNumber(v.rate, 0)}%: baza ${money(v.net)}, TVSH ${money(v.vat)}`, M, y, { width: W * 0.5 });
    y = pdf.y + 2;
  }
  const totals: [string, string, boolean][] = [['Gjithsej pa TVSH', inv.subtotal, false], ['TVSH', inv.vatTotal, false], ['GJITHSEJ PËR PAGESË', inv.total, true]];
  if (Number(inv.whtAmount)) totals.push(['Tatimi i mbajtur në burim nga blerësi', inv.whtAmount, false]);
  if (Number(inv.paid)) totals.push(['Paguar', inv.paid, false], ['Mbetet', inv.remaining, true]);
  let ty = top;
  for (const [k, v, bold] of totals) {
    pdf.font(bold ? BOLD : FONT).fontSize(bold ? 10 : 9).fillColor(bold ? heading : '#0f172a');
    const height = Math.max(17, pdf.heightOfString(k, { width: W * 0.25 }) + 6,
      pdf.heightOfString(money(v), { width: W * 0.2 - 6 }) + 6);
    if (bold) pdf.save().rect(M + W * 0.55, ty - 3, W * 0.45, height).fill(modern ? accent : '#f1f5f9').restore();
    pdf.text(k, M + W * 0.55 + 6, ty, { width: W * 0.25 });
    pdf.text(money(v), M + W * 0.8, ty, { width: W * 0.2 - 6, align: 'right' });
    ty += height;
  }
  y = Math.max(y, ty) + 16;

  if (inv.notes) {
    pdf.font(BOLD).fontSize(8.5).fillColor('#0f172a').text('Shënime', M, y);
    pdf.font(FONT).fontSize(8.5).fillColor('#334155').text(inv.notes, M, pdf.y + 2, { width: W });
    y = pdf.y + 12;
  }
  if (b.ibans.length) {
    pdf.font(BOLD).fontSize(8.5).fillColor('#0f172a').text('Pagesa', M, y);
    pdf.font(FONT).fontSize(8.5).fillColor('#334155')
      .text(`${b.ibans.map((x) => `${x.bank}: ${x.iban}`).join(' · ')}. Në përshkrimin e pagesës shënoni numrin e faturës${inv.number ? ` ${inv.number}` : ''}.`, M, pdf.y + 2, { width: W });
  }

  if (b.closing) {
    pdf.font(BOLD).fontSize(9).fillColor(accent);
    const start = b.ibans.length ? pdf.y + 14 : y;
    const fits = start + pdf.heightOfString(b.closing, { width: W }) <= pdf.page.height - M;
    if (!fits) pdf.addPage();
    pdf.text(b.closing, M, fits ? start : M, { width: W });
  }

  // Mbishkrimi dhe fundi i faqeve
  const range = pdf.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    pdf.switchToPage(range.start + i);
    if (modern) pdf.save().rect(M, M - 18, W, 4).fill(accent).restore();
    if (inv.status === 'cancelled') {
      pdf.save().rotate(-30, { origin: [pdf.page.width / 2, pdf.page.height / 2] })
        .font(BOLD).fontSize(90).fillColor('#dc2626').fillOpacity(0.15)
        .text('ANULUAR', 0, pdf.page.height / 2 - 45, { width: pdf.page.width, align: 'center', lineBreak: false }).restore();
    }
    pdf.page.margins.bottom = 0;
    pdf.font(FONT).fontSize(7).fillColor('#64748b').fillOpacity(1)
      .text(`${title} · ${b.name}`, M, pdf.page.height - M + 10, { width: W - 80, height: 10, ellipsis: true })
      .text(`Faqja ${i + 1} nga ${range.count}`, M + W - 80, pdf.page.height - M + 10, { width: 80, align: 'right', lineBreak: false });
  }
  pdf.end();
  return done;
}
