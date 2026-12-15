/**
 * Llogaritja e rreshtit të faturës me numra të plotë (BigInt), që të përputhet saktë me API-në
 * dhe bazën: neto = round(sasia × çmimi × (100 − zbritja) / 100, 2), TVSH = round(neto × norma / 100, 2).
 */
function scaled(v: string, decimals: number): bigint | undefined {
  const s = v.trim().replace(',', '.');
  if (!/^\d+(\.\d*)?$/.test(s)) return undefined;
  const [int, frac = ''] = s.split('.');
  if (frac.length > decimals) return undefined;
  return BigInt(int + frac.padEnd(decimals, '0'));
}

export type LineAmounts = { net: number; vat: number; gross: number; valid: boolean };

/** Kthen shumat në cent. */
export function lineAmounts(quantity: string, unitPrice: string, discountPct: string, vatRate: string): LineAmounts {
  const q = scaled(quantity, 3);
  const p = scaled(unitPrice, 4);
  const d = scaled(discountPct || '0', 2);
  const r = BigInt(Number(vatRate) || 0);
  if (q === undefined || p === undefined || d === undefined || d > 10000n) return { net: 0, vat: 0, gross: 0, valid: false };
  const product = q * p * (10000n - d); // shkalla 10^3 * 10^4 * 10^2 = 10^9 (në përqindje)
  const net = (product + 500_000_000n) / 1_000_000_000n; // cent, rrumbullakim gjysma lart
  const vat = (net * r + 50n) / 100n;
  return { net: Number(net), vat: Number(vat), gross: Number(net + vat), valid: q > 0n };
}
