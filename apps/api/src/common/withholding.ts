/**
 * Tatimi i mbajtur në burim (TMB) që biznesi ia mban furnitorit dhe ia paguan ATK-së.
 * Normat ruhen me datë fillimi; në faturë norma propozohet nga këtu, por kontabilisti mund ta ndryshojë
 * (p.sh. kur një marrëveshje për tatimin e dyfishtë e ul normën për jorezidentin).
 *
 * `verified: false`: norma nuk u konfirmua nga burimet zyrtare të ATK-së kur u shkrua ky kod; kontrolloje.
 */
export type WithholdingCategory = 'rent' | 'interest' | 'royalties' | 'winnings' | 'farmers' | 'scrap' | 'nonresident' | 'other';

export const WITHHOLDING_CATEGORIES: {
  key: WithholdingCategory;
  label: string;
  hint: string;
  rates: { from: string; rate: string }[];
  verified: boolean;
}[] = [
  { key: 'rent', label: 'Qiraja', hint: 'Qiraja e paguar personit fizik (pronarit të lokalit, banesës, tokës)', rates: [{ from: '2015-09-01', rate: '9' }], verified: true },
  { key: 'interest', label: 'Interesi', hint: 'Interesi i paguar për hua nga persona që nuk janë banka', rates: [{ from: '2015-09-01', rate: '10' }], verified: true },
  { key: 'royalties', label: 'Të drejtat pronësore', hint: 'Honorare autoriale, licenca, të drejta për përdorimin e pronës intelektuale', rates: [{ from: '2015-09-01', rate: '10' }], verified: true },
  { key: 'winnings', label: 'Fitimet nga lojërat e fatit', hint: 'Shpërblimet nga lotaritë dhe lojërat e fatit', rates: [{ from: '2015-09-01', rate: '10' }], verified: true },
  { key: 'farmers', label: 'Produkte bujqësore nga fermerët', hint: 'Blerja e produkteve bujqësore dhe blegtorale të papërpunuara nga fermerë individualë', rates: [{ from: '2015-09-01', rate: '3' }], verified: false },
  { key: 'scrap', label: 'Mbeturina dhe metale për riciklim', hint: 'Blerja e mbeturinave metalike dhe materialeve për riciklim nga persona fizikë', rates: [{ from: '2015-09-01', rate: '3' }], verified: false },
  { key: 'nonresident', label: 'Pagesa te jorezidentët', hint: 'Shërbime, interes ose të drejta të paguara personave jorezidentë; norma varet nga lloji dhe marrëveshja', rates: [{ from: '2015-09-01', rate: '10' }], verified: false },
  { key: 'other', label: 'Tjetër', hint: 'Pagesë tjetër me tatim në burim; shëno normën sipas ligjit', rates: [{ from: '2015-09-01', rate: '10' }], verified: false },
];

export const WITHHOLDING_KEYS = WITHHOLDING_CATEGORIES.map((c) => c.key) as [WithholdingCategory, ...WithholdingCategory[]];

export const withholdingCategory = (key: string) => WITHHOLDING_CATEGORIES.find((c) => c.key === key);

/** Norma e propozuar në datën e faturës */
export function defaultWithholdingRate(key: WithholdingCategory, date: string) {
  const c = withholdingCategory(key);
  let rate: string | null = null;
  for (const r of c?.rates ?? []) if (r.from <= date) rate = r.rate;
  return rate;
}

/** Afati i deklarimit dhe pagesës mujore (formulari WR në EDI): data 15 e muajit pasues. */
export function withholdingDue(year: number, month: number) {
  const y = month === 12 ? year + 1 : year;
  const m = month === 12 ? 1 : month + 1;
  return `${y}-${String(m).padStart(2, '0')}-15`;
}

/** Afati i listës vjetore të pagesave me tatim të mbajtur: 31 janari i vitit pasues. */
export const withholdingAnnualDue = (year: number) => `${year + 1}-01-31`;
