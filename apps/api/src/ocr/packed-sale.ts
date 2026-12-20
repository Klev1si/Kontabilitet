import { BadRequestException } from '@nestjs/common';

// Faturat me barkod, pako, sasi në copë dhe rabate në fund të tabelës.
// Llogaritjet monetare bëhen në cent. Rreshtat e paplotë nuk importohen pjesërisht.
export function packedSale(text: string) {
  const rows = text.split(/\r?\n/).map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const indexed = /^\d+[.)]?\s+[-–]?\s*\d{13}\s/;
  if (!rows.some(s => indexed.test(s)) || !rows.some(s => /^Totali pa TVSH/i.test(s))) return null;
  const fail = (): never => {
    throw new BadRequestException('Rreshtat, rabatet ose TVSH-ja nuk përputhen me faturën. Kontrollo skedarin ose përdor modelin Excel.');
  };
  const cents = (s: string) => Number(s.replace(/[.,]/g, ''));
  const euro = (n: number) => (n / 100).toFixed(2);
  const amount = (s: string) => {
    const m = s.match(/€\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})$/);
    return m ? cents(m[1]) : fail();
  };
  const gross = amount(rows.find(s => /^Totali pa TVSH/i.test(s))!);
  const rebateRows = rows.filter(s => /^rabat/i.test(s));
  const rebates = rebateRows.map(amount);
  const listing = rebateRows.findIndex(s => /listim/i.test(s));
  const vatRow = rows.find(s => /^TVSH\s/i.test(s)) ?? '';
  const rate = vatRow.match(/^TVSH\s+(18|8|0)\s*%/i)?.[1];
  if (!rate || !gross) return fail();
  const vat = amount(vatRow);
  const net = gross - rebates.reduce((a, b) => a + b, 0);
  if (net < 0 || Math.abs(Math.round(net * Number(rate) / 100) - vat) > 1) return fail();
  const payable = rows.find(s => /^P[eëé]r Pages[eëé]/i.test(s));
  if (payable && amount(payable) !== net + vat) return fail();
  const discount = Math.round((gross - net) * 10000 / gross);
  let sum = 0, netCheck = 0, vatCheck = 0;
  const items = rows.filter(s => indexed.test(s)).map((s, index) => {
    const m = s.match(/^(\d+)[.)]?\s+[-–]?\s*(\d{13})\s+(.+?)\s+(\d+)\s+cop[eëé]\s+(\d+)\s+€\s*([\d.]+,\d{2})\s+€\s*([\d.]+,\d{2})$/i);
    if (!m || Number(m[1]) !== index + 1 || !Number(m[5])) return fail();
    const value = amount(s);
    if (cents(m[6]) * Number(m[5]) !== value) return fail();
    sum += value;
    const base = Math.floor((value * (10000 - discount) + 5000) / 10000);
    netCheck += base;
    vatCheck += Math.round(base * Number(rate) / 100);
    return { description: m[3], barcode: m[2], packs: m[4], unit: 'copë', quantity: m[5],
      unitPrice: euro(cents(m[6])), vatRate: rate, discount: (discount / 100).toFixed(2), code: '' };
  });
  if (sum !== gross) return fail();
  const roundingDifference = Math.abs(netCheck - net) + Math.abs(vatCheck - vat);
  if (roundingDifference > Math.ceil(items.length / 2) + 1) return fail();
  const header = rows.findIndex(s => /^\S+ \S+ \d{2}\.\d{2}\.\d{4}$/.test(s));
  const [number, order, date] = header >= 0 ? rows[header].split(' ') : [];
  const buyer = header >= 0 ? rows[header + 1]?.split(/\bB\.?\s*I\.?\s+/i)[1] : undefined;
  const nui = rows.find(s => /TV(?:SH)?\s*:.*\bNUI\s*:/i.test(s))?.match(/\bNUI\s*:\s*(\d{9})\b/i)?.[1];
  const warnings = [];
  if (roundingDifference) warnings.push('Rrumbullakimi sipas rreshtave ndryshon nga PDF-ja. Kontrollo bazën dhe TVSH-në para lëshimit.');
  if (!payable) warnings.push('Totali u llogarit nga artikujt, rabatet dhe TVSH-ja. Krahasoje me shumën për pagesë në PDF.');
  return { items, customer: buyer, nui, number, order, issueDate: date?.split('.').reverse().join('-'),
    total: euro(net + vat), gross: euro(gross), rebates: rebates.map(euro), listing, vat: euro(vat), warnings, summary: [] };
}
