/**
 * Shablloni fillestar i planit kontabël. Është pikënisje e thjeshtuar sipas praktikës në Kosovë
 * (SKK/SNRF) dhe duhet rishikuar nga një kontabilist para përdorimit në prodhim.
 * Llogaritë me një shifër janë grupe (jo-analitike).
 */
export type TemplateAccount = {
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  parentCode?: string;
  isPostable?: boolean;
};

export const BASE_CHART: TemplateAccount[] = [
  { code: '1', name: 'Asetet', type: 'asset', isPostable: false },
  { code: '1100', name: 'Paraja në arkë', type: 'asset', parentCode: '1' },
  { code: '1110', name: 'Paraja në bankë', type: 'asset', parentCode: '1' },
  { code: '1200', name: 'Llogaritë e arkëtueshme - klientët', type: 'asset', parentCode: '1' },
  { code: '1210', name: 'Të arkëtueshme nga furnitorët për kthime', type: 'asset', parentCode: '1' },
  { code: '1300', name: 'Stoqet', type: 'asset', parentCode: '1' },
  { code: '1400', name: 'TVSH e zbritshme', type: 'asset', parentCode: '1' },
  { code: '1500', name: 'Parapagimet', type: 'asset', parentCode: '1' },
  { code: '1510', name: 'Tatimi në fitim i parapaguar', type: 'asset', parentCode: '1' },
  { code: '1600', name: 'Pajisjet dhe makineritë', type: 'asset', parentCode: '1' },
  { code: '1690', name: 'Amortizimi i akumuluar', type: 'asset', parentCode: '1' },

  { code: '2', name: 'Detyrimet', type: 'liability', isPostable: false },
  { code: '2100', name: 'Llogaritë e pagueshme - furnitorët', type: 'liability', parentCode: '2' },
  { code: '2120', name: 'Detyrimet për kthime klientëve', type: 'liability', parentCode: '2' },
  { code: '2150', name: 'Detyrimet ndaj doganës', type: 'liability', parentCode: '2' },
  { code: '2200', name: 'TVSH e pagueshme', type: 'liability', parentCode: '2' },
  { code: '2300', name: 'Pagat e pagueshme', type: 'liability', parentCode: '2' },
  { code: '2310', name: 'Tatimi në paga i pagueshëm', type: 'liability', parentCode: '2' },
  { code: '2320', name: 'Kontributet pensionale të pagueshme', type: 'liability', parentCode: '2' },
  { code: '2330', name: 'Tatimi i mbajtur në burim i pagueshëm', type: 'liability', parentCode: '2' },
  { code: '2400', name: 'Tatimi në fitim i pagueshëm', type: 'liability', parentCode: '2' },
  { code: '2500', name: 'Kreditë', type: 'liability', parentCode: '2' },

  { code: '3', name: 'Kapitali', type: 'equity', isPostable: false },
  { code: '3100', name: 'Kapitali i pronarit', type: 'equity', parentCode: '3' },
  { code: '3150', name: 'Tërheqjet e pronarit', type: 'equity', parentCode: '3' },
  { code: '3200', name: 'Fitimi i mbajtur', type: 'equity', parentCode: '3' },
  { code: '3300', name: 'Fitimi i vitit', type: 'equity', parentCode: '3' },

  { code: '4', name: 'Të hyrat', type: 'revenue', isPostable: false },
  { code: '4100', name: 'Të hyrat nga shitja e mallrave', type: 'revenue', parentCode: '4' },
  { code: '4200', name: 'Të hyrat nga shërbimet', type: 'revenue', parentCode: '4' },
  { code: '4900', name: 'Të hyra të tjera', type: 'revenue', parentCode: '4' },

  { code: '5', name: 'Shpenzimet', type: 'expense', isPostable: false },
  { code: '5100', name: 'Kosto e mallrave të shitura', type: 'expense', parentCode: '5' },
  { code: '5200', name: 'Pagat', type: 'expense', parentCode: '5' },
  { code: '5210', name: 'Kontributet pensionale të punëdhënësit', type: 'expense', parentCode: '5' },
  { code: '5300', name: 'Qiraja', type: 'expense', parentCode: '5' },
  { code: '5400', name: 'Shërbimet komunale', type: 'expense', parentCode: '5' },
  { code: '5500', name: 'Amortizimi', type: 'expense', parentCode: '5' },
  { code: '5600', name: 'Shpenzimet bankare', type: 'expense', parentCode: '5' },
  { code: '5800', name: 'Shpenzimi i tatimit në fitim', type: 'expense', parentCode: '5' },
  { code: '5900', name: 'Shpenzime të tjera', type: 'expense', parentCode: '5' },
];

/** Llogari shtesë sipas kategorisë së biznesit. */
export const CATEGORY_EXTRAS: Record<string, TemplateAccount[]> = {
  hospitality: [{ code: '4110', name: 'Të hyrat nga ushqimi dhe pijet', type: 'revenue', parentCode: '4' }],
  construction: [
    { code: '1350', name: 'Punimet në vazhdim', type: 'asset', parentCode: '1' },
    { code: '4250', name: 'Të hyrat nga punimet e ndërtimit', type: 'revenue', parentCode: '4' },
    { code: '5110', name: 'Materialet e ndërtimit', type: 'expense', parentCode: '5' },
    { code: '5150', name: 'Nënkontraktorët', type: 'expense', parentCode: '5' },
  ],
  manufacturing: [
    { code: '1310', name: 'Lëndët e para', type: 'asset', parentCode: '1' },
    { code: '1320', name: 'Produktet e gatshme', type: 'asset', parentCode: '1' },
  ],
  ngo: [{ code: '4300', name: 'Grantet dhe donacionet', type: 'revenue', parentCode: '4' }],
};

export function chartForCategory(category: string): TemplateAccount[] {
  return [...BASE_CHART, ...(CATEGORY_EXTRAS[category] ?? [])].sort((a, b) => a.code.localeCompare(b.code));
}
