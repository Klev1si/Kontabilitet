/** Kërkimi i artikullit në arkë: barkodi nga lexuesi, barkodi i peshores, kodi ose emri. */

export type ScanItem = { packs?:{label:string;barcode:string;factor:string}[]|null; id: string; code: string; barcode: string | null; name: string; salePrice: string };

/** Shifra e kontrollit EAN-8/EAN-13/UPC-A (GTIN). */
export function gtinValid(code: string) {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const d = code.split('').map(Number);
  const check = d.pop()!;
  const sum = d.reverse().reduce((s, n, i) => s + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/**
 * Etiketa e peshores (EAN-13 me prefiks 20–29): 2 shifra prefiksi, 5 shifra kodi i artikullit (PLU),
 * 5 shifra pesha në gramë, shifra e kontrollit. P.sh. 2100123012507 → PLU 00123, 1,250 kg.
 * Artikulli gjendet me barkodin = 7 shifrat e para (2100123) ose me kodin = PLU (00123 ose 123).
 */
export function scaleLabel(code: string) {
  if (!/^2\d{12}$/.test(code) || !gtinValid(code)) return null;
  const plu = code.slice(2, 7);
  const grams = Number(code.slice(7, 12));
  if (grams <= 0) return null;
  return { prefix7: code.slice(0, 7), plu, quantity: (grams / 1000).toFixed(3) };
}

export type ScanResult<T> =
  | { item: T; quantity: string; weighed: boolean }
  | { error: string };

/**
 * "3*3800123456789" shet 3 copë. Barkodet (vetëm shifra) kërkohen saktësisht, pa kërkim sipas emrit,
 * që skanimi i një barkodi të panjohur të mos shtojë gabimisht një artikull tjetër.
 */
export function findItem<T extends ScanItem>(items: T[], raw: string, source: 'input' | 'camera' = 'input'): ScanResult<T> | null {
  let term = raw.trim();
  if (!term) return null;
  let times: number | null = null;
  const m = source === 'input' && /^(\d{1,4}(?:[.,]\d{1,3})?)\s*[*xX×]\s*(.+)$/.exec(term);
  if (m) {
    times = Number(m[1].replace(',', '.'));
    term = m[2].trim();
    if (!(times > 0)) return { error: 'Sasia para * duhet të jetë pozitive' };
  }
  const qty = (q: number) => String(Number((q * (times ?? 1)).toFixed(3)));
  const t = term.toLowerCase();
  // UPC-A mund të lexohet si EAN-13 me zero në fillim.
  const alternate = source === 'camera' && gtinValid(term)
    ? term.length === 12 ? '0' + term : /^0\d{12}$/.test(term) ? term.slice(1) : null
    : null;
  const exact = items.find((i) => i.barcode === term)
    ?? (alternate && items.find((i) => i.barcode === alternate))
    ?? items.find((i) => i.code.toLowerCase() === t);
  if(!exact)for(const item of items){
    const pack=item.packs?.find(p=>p.barcode===term||p.barcode===alternate);
    if(pack){
      const units=Number(pack.factor)*(times??1);
      if(Math.abs(units*1000-Math.round(units*1000))>0.000001)return {error:'Sasia në njësinë bazë lejon deri në tri shifra pas presjes.'};
      return {item,quantity:qty(Number(pack.factor)),weighed:false};
    }
  }
  if (exact) return { item: exact, quantity: qty(1), weighed: false };

  if (/^\d+$/.test(term)) {
    const s = scaleLabel(term);
    if (s) {
      const plu = String(Number(s.plu));
      const it = items.find((i) => i.barcode === s.prefix7) ?? items.find((i) => i.code === s.plu || i.code === plu);
      if (it) return { item: it, quantity: qty(Number(s.quantity)), weighed: true };
    }
    return { error: `Barkodi ${term} nuk është në listën e artikujve` };
  }
  if (source === 'camera') return { error: `Barkodi ${term} nuk është në listën e artikujve` };
  const it = items.find((i) => `${i.code} · ${i.name}`.toLowerCase() === t)
    ?? items.find((i) => i.name.toLowerCase() === t)
    ?? items.find((i) => i.name.toLowerCase().includes(t));
  return it ? { item: it, quantity: qty(1), weighed: false } : { error: `Nuk u gjet artikulli "${term}"` };
}
