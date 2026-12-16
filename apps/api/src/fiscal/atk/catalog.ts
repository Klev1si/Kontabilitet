/**
 * Njësitë matëse dhe kategoritë e mallrave/shërbimeve për kuponin fiskal
 * (fushat `Unit` dhe `Type` të artikullit te PosCoupon).
 *
 * Burimi zyrtar: ATK, "Njësitë Matëse dhe Kategoritë e mallrave dhe shërbimeve" (29.09.2026),
 * https://apps.atk-ks.org/sefaplikimi/Home/Download/14
 *
 * KUJDES: lista zyrtare ende nuk është futur këtu. Deri atëherë përdoren vlerat që dihen nga
 * shembulli zyrtar i API-së (njësia "copë", kategoria "TT") dhe njësitë e zakonshme. Kur të vijë
 * dokumenti, zëvendëso të dy listat me kodet e sakta; `OFFICIAL` bëhet true.
 */
export const CATALOG_OFFICIAL = false;

export type CatalogEntry = { code: string; name: string };

export const ATK_UNITS: CatalogEntry[] = [
  { code: 'copë', name: 'Copë' },
  { code: 'kg', name: 'Kilogram' },
  { code: 'g', name: 'Gram' },
  { code: 'l', name: 'Litër' },
  { code: 'ml', name: 'Mililitër' },
  { code: 'm', name: 'Metër' },
  { code: 'm2', name: 'Metër katror' },
  { code: 'm3', name: 'Metër kub' },
  { code: 'pako', name: 'Pako' },
  { code: 'palë', name: 'Palë' },
  { code: 'orë', name: 'Orë' },
  { code: 'ditë', name: 'Ditë' },
  { code: 'muaj', name: 'Muaj' },
  { code: 'shërbim', name: 'Shërbim' },
];

export const ATK_CATEGORIES: CatalogEntry[] = [
  { code: 'TT', name: 'TT (vlera nga shembulli zyrtar i ATK-së)' },
];

export const DEFAULT_UNIT = 'copë';
export const DEFAULT_CATEGORY = 'TT';

export const isAtkUnit = (code: string) => ATK_UNITS.some((u) => u.code === code);
export const isAtkCategory = (code: string) => ATK_CATEGORIES.some((c) => c.code === code);
