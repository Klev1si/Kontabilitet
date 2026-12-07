import PDFDocument from 'pdfkit';
import { dmy, fmtNumber } from '../exports/table-doc';

export type CreditNotePdfInput = {
  business: {
    name: string; nui: string | null; fiscalNumber: string | null; vatNumber: string | null;
    address: string | null; municipality: string | null;
  };
  note: {
    kind: 'sales' | 'purchase'; title: string; documentNumber: string; supplierNumber: string | null; status: string;
    issueDate: string; createdAt: string | Date; createdByName: string | null; reason: string; returnGoods: boolean;
    subtotal: string; vatTotal: string; total: string;
    invoice: { number: string | null; issueDate: string };
    partner: { name: string; nui: string | null; personalNumber: string | null; vatNumber: string | null; address: string | null; city: string | null; phone: string | null; email: string | null };
    lines: {
      lineNo: number; itemCode: string | null; description: string; unit: string | null; quantity: string; unitPrice: string;
      discountPercent: string; discount: string; extraDiscountPercent: string; extraDiscount: string; unitCost: string;
      vatRate: string; vatExempt: boolean; net: string; vat: string; total: string;
    }[];
    vatBreakdown: { rate: string; net: string; vat: string }[];
  };
};

const M = 30;
const FONT = 'Helvetica';
const BOLD = 'Helvetica-Bold';
const neg = (v: string, d = 2) => (Number(v) ? fmtNumber(-Number(v), d) : fmtNumber(0, d));

/** Data dhe ora në Kosovë, p.sh. 27.11.2026 11:04:07 */
function kosovoDateTime(v: string | Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(v));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('day')}.${g('month')}.${g('year')} ${g('hour')}:${g('minute')}:${g('second')}`;
}

/**
 * Dokumenti i kthimit / notës së kreditit (A4 horizontal), me kolonat e zakonshme të dokumentit "Kthimi i mallit te furnitori":
 * shifra, njësia, sasia, çmimi, rabati (% dhe €), rabati ekstra, kostoja, vlera pa TVSH, TVSH dhe vlera me TVSH, të gjitha me minus.
 * Poshtë: Kalkuloi (kush e regjistroi) dhe Kontrolloi, me vend për vulën. E anuluara ka mbishkrimin "ANULUAR".
 */
export function renderCreditNotePdf(p: CreditNotePdfInput): Promise<Buffer> {
  const { business: b, note: n } = p;
  const title = `${n.title} ${n.documentNumber}`;
  const pdf = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: M, bottom: M, left: M, right: M }, bufferPages: true, info: { Title: title, Author: b.name, Creator: 'Kontabilist' } });
  const chunks: Buffer[] = [];
  pdf.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => pdf.on('end', () => resolve(Buffer.concat(chunks))));
  const W = pdf.page.width - 2 * M;
  const purchase = n.kind === 'purchase';
  const ids = (x: { nui: string | null; fiscalNumber?: string | null; vatNumber: string | null; personalNumber?: string | null }) =>
    [x.nui ? `NUI: ${x.nui}` : x.personalNumber ? `Nr. personal: ${x.personalNumber}` : null, x.fiscalNumber ? `Nr. fiskal: ${x.fiscalNumber}` : null, x.vatNumber ? `Nr. TVSH: ${x.vatNumber}` : null]
      .filter(Boolean).join(', ');

  // Tri kutitë e kokës: biznesi ynë · dokumenti · subjekti (partneri)
  const top = M;
  const boxH = 92;
  const w1 = W * 0.36;
  const w2 = W * 0.28;
  const w3 = W - w1 - w2 - 16;
  const x2 = M + w1 + 8;
  const x3 = x2 + w2 + 8;
  pdf.save().lineWidth(0.7).strokeColor('#334155').rect(M, top, w1, boxH).stroke().rect(x3, top, w3, boxH).stroke().restore();

  pdf.font(BOLD).fontSize(13).fillColor('#0f172a').text(b.name, M + 7, top + 7, { width: w1 - 14 });
  pdf.font(FONT).fontSize(8).fillColor('#1e293b');
  for (const s of [ids(b), [b.address, b.municipality].filter(Boolean).join(', ')].filter(Boolean)) pdf.text(s, M + 7, pdf.y + 2, { width: w1 - 14 });

  const meta: [string, string][] = [
    ['Dokumenti', n.title],
    ['Nr. dok.', n.documentNumber],
    ...(n.supplierNumber ? [['Nr. i notës së furnitorit', n.supplierNumber] as [string, string]] : []),
    ['Për faturën', `${n.invoice.number ?? ''} (${dmy(n.invoice.issueDate)})`],
    ['Viti', n.issueDate.slice(0, 4)],
    ['Data', dmy(n.issueDate)],
    ['Data e validimit', kosovoDateTime(n.createdAt)],
  ];
  let my = top + 3;
  for (const [k, v] of meta) {
    const big = k === 'Nr. dok.';
    pdf.font(FONT).fontSize(7.5).fillColor('#475569').text(k, x2, my + (big ? 3 : 0), { width: w2 * 0.38, align: 'right' });
    pdf.font(BOLD).fontSize(big ? 12 : 8).fillColor('#0f172a').text(v, x2 + w2 * 0.38 + 6, my, { width: w2 * 0.62 - 6 });
    my = pdf.y + (big ? 2 : 1.5);
  }

  pdf.font(BOLD).fontSize(10).fillColor('#0f172a').text(`${purchase ? 'Furnitori' : 'Blerësi'}: ${n.partner.name}`, x3 + 7, top + 7, { width: w3 - 14 });
  pdf.font(FONT).fontSize(8).fillColor('#1e293b');
  const partnerLines = [
    ids(n.partner),
    [n.partner.address, n.partner.city].filter(Boolean).join(', '),
    [n.partner.phone ? `Tel.: ${n.partner.phone}` : null, n.partner.email].filter(Boolean).join(' · '),
    `Numri i faturës: ${n.invoice.number ?? ''}`,
  ].filter(Boolean);
  for (const s of partnerLines) pdf.text(s, x3 + 7, pdf.y + 2, { width: w3 - 14 });

  let y = Math.max(top + boxH, my) + 12;

  // Tabela e rreshtave
  const cols = [
    { h: 'Nr', w: 0.03, r: true }, { h: 'Shifra', w: 0.065, r: false }, { h: 'Përshkrimi', w: 0.215, r: false }, { h: 'Njësia', w: 0.05, r: false },
    { h: 'Sasia', w: 0.055, r: true }, { h: 'Çmimi', w: 0.06, r: true }, { h: 'Rab (%)', w: 0.045, r: true }, { h: 'Rab (€)', w: 0.055, r: true },
    { h: 'Ekstra rab. (%)', w: 0.055, r: true }, { h: 'Vlera e ekstra rab.', w: 0.065, r: true }, { h: 'Kosto', w: 0.055, r: true },
    { h: 'Vlera pa TVSH', w: 0.07, r: true }, { h: 'TVSH (%)', w: 0.045, r: true }, { h: 'TVSH (€)', w: 0.06, r: true }, { h: 'Vlera me TVSH', w: 0.07, r: true },
  ];
  const xs = cols.map((_, i) => M + cols.slice(0, i).reduce((a, c) => a + c.w * W, 0));
  const header = () => {
    pdf.font(BOLD).fontSize(7.5).fillColor('#0f172a');
    const h = Math.max(...cols.map((c) => pdf.heightOfString(c.h, { width: c.w * W - 4 }))) + 6;
    pdf.save().rect(M, y, W, h).fill('#e2e8f0').restore();
    cols.forEach((c, i) => pdf.text(c.h, xs[i] + 2, y + 3, { width: c.w * W - 4, align: c.r ? 'right' : 'left' }));
    y += h;
    pdf.save().lineWidth(0.8).strokeColor('#334155').moveTo(M, y).lineTo(M + W, y).stroke().restore();
  };
  header();
  pdf.font(FONT).fontSize(8);
  const sign = n.returnGoods ? -1 : 1;
  for (const l of n.lines) {
    const h = Math.max(13, pdf.heightOfString(l.description, { width: cols[2].w * W - 4 }) + 5);
    if (y + h > pdf.page.height - M - 110) { pdf.addPage(); y = M; header(); pdf.font(FONT).fontSize(8); }
    const q = Number(l.quantity);
    const cells = [
      String(l.lineNo), l.itemCode ?? '', l.description, l.unit ?? '', fmtNumber(sign * q, Number.isInteger(q) ? 2 : 3), fmtNumber(l.unitPrice),
      fmtNumber(l.discountPercent), neg(l.discount), fmtNumber(l.extraDiscountPercent), neg(l.extraDiscount), fmtNumber(l.unitCost),
      neg(l.net), l.vatExempt ? 'Liruar' : fmtNumber(l.vatRate), neg(l.vat), neg(l.total),
    ];
    pdf.fillColor('#0f172a');
    cells.forEach((v, i) => pdf.text(v, xs[i] + 2, y + 3, { width: cols[i].w * W - 4, align: cols[i].r ? 'right' : 'left', lineBreak: i === 2 }));
    y += h;
    pdf.save().lineWidth(0.3).strokeColor('#94a3b8').moveTo(M, y).lineTo(M + W, y).stroke().restore();
  }
  // Rreshti i totaleve
  const sum = (k: 'discount' | 'extraDiscount') => n.lines.reduce((a, l) => a + Number(l[k]), 0).toFixed(2);
  const qtySum = n.lines.reduce((a, l) => a + Number(l.quantity), 0);
  pdf.save().rect(M, y, W, 16).fill('#f1f5f9').restore();
  pdf.font(BOLD).fontSize(8).fillColor('#0f172a');
  const tot: [number, string][] = [
    [3, 'Totalet'], [4, fmtNumber(sign * qtySum, Number.isInteger(qtySum) ? 2 : 3)], [7, neg(sum('discount'))], [9, neg(sum('extraDiscount'))],
    [11, neg(n.subtotal)], [13, neg(n.vatTotal)], [14, neg(n.total)],
  ];
  for (const [i, v] of tot) pdf.text(v, xs[i] + 2, y + 4, { width: cols[i].w * W - 4, align: i === 3 ? 'left' : 'right', lineBreak: false });
  y += 24;

  // Arsyeja, TVSH sipas normës
  if (y > pdf.page.height - M - 100) { pdf.addPage(); y = M; }
  pdf.font(BOLD).fontSize(8).fillColor('#0f172a').text('Arsyeja: ', M, y, { continued: true }).font(FONT).text(n.reason, { width: W * 0.6 });
  y = pdf.y + 3;
  pdf.font(FONT).fontSize(8).fillColor('#334155')
    .text(`TVSH sipas normës: ${n.vatBreakdown.map((v) => `${fmtNumber(v.rate, 0)}%: baza ${neg(v.net)} €, TVSH ${neg(v.vat)} €`).join(' · ')}`, M, y, { width: W * 0.7 });
  y = pdf.y + 26;

  // Nënshkrimet
  if (y > pdf.page.height - M - 60) { pdf.addPage(); y = M + 20; }
  const sw = 170;
  pdf.font(FONT).fontSize(9).fillColor('#0f172a').text('Kalkuloi', M, y).text('Kontrolloi', M + W - sw, y, { width: sw, align: 'right' });
  pdf.font(FONT).fontSize(8.5).fillColor('#334155').text(n.createdByName ?? '', M, y + 18, { width: sw });
  const lineY = y + 32;
  pdf.save().lineWidth(0.6).strokeColor('#0f172a').moveTo(M, lineY).lineTo(M + sw, lineY).stroke()
    .moveTo(M + W - sw, lineY).lineTo(M + W, lineY).stroke().restore();
  pdf.font(FONT).fontSize(7.5).fillColor('#94a3b8').text('V.V.', M + W / 2 - 20, y + 14, { width: 40, align: 'center' });
  if (purchase) {
    pdf.font(FONT).fontSize(8).fillColor('#334155').text('Pranoi (furnitori)', M + W / 2 - 90, lineY + 26, { width: 180, align: 'center' });
    pdf.save().lineWidth(0.6).strokeColor('#0f172a').moveTo(M + W / 2 - 90, lineY + 22).lineTo(M + W / 2 + 90, lineY + 22).stroke().restore();
  }

  const range = pdf.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    pdf.switchToPage(range.start + i);
    if (n.status === 'cancelled') {
      pdf.save().rotate(-20, { origin: [pdf.page.width / 2, pdf.page.height / 2] })
        .font(BOLD).fontSize(90).fillColor('#dc2626').fillOpacity(0.15)
        .text('ANULUAR', 0, pdf.page.height / 2 - 45, { width: pdf.page.width, align: 'center', lineBreak: false }).restore();
    }
    pdf.page.margins.bottom = 0;
    pdf.font(FONT).fontSize(7).fillColor('#64748b').fillOpacity(1)
      .text(`${title} · ${b.name}`, M, pdf.page.height - M + 8, { width: W - 80, lineBreak: false })
      .text(`${i + 1} \\ ${range.count}`, M + W - 80, pdf.page.height - M + 8, { width: 80, align: 'right', lineBreak: false });
  }
  pdf.end();
  return done;
}
