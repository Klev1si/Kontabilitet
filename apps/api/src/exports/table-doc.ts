/**
 * Modeli i përbashkët i një raporti për eksport: një ose më shumë tabela me kolona të tipizuara.
 * I njëjti model jep Excel-in (numra të vërtetë, që mblidhen) dhe PDF-në (formati shqip 1.234,56).
 */
export type ColKind = 'text' | 'money' | 'int' | 'date' | 'pct';
export type Col = { header: string; kind?: ColKind; /** gjerësia relative, afërsisht në karaktere */ width: number };
export type Cell = string | number | null;
export type RowStyle = 'group' | 'subtotal' | 'total' | 'muted';
export type Row = { cells: Cell[]; style?: RowStyle; indent?: number };
export type Section = { title?: string; columns: Col[]; rows: Row[]; notes?: string[]; /** pjesa e gjerësisë së faqes në PDF (0–1) */ widthPct?: number };
export type TableDoc = {
  fileName: string;
  title: string;
  business: { name: string; nui: string | null };
  period: string;
  sections: Section[];
  notes?: string[];
  landscape?: boolean;
};

export const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];
export const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** 1234.5 → "1.234,50"; negativët me "-" (shkronjat standarde të PDF-së nuk kanë shenjën minus tipografike). */
export function fmtNumber(v: string | number, decimals = 2) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return String(v);
  const [int, frac] = Math.abs(n).toFixed(decimals).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 && Number(Math.abs(n).toFixed(decimals)) !== 0 ? '-' : ''}${grouped}${frac ? `,${frac}` : ''}`;
}

/** Vlera e qelizës si tekst për PDF. */
export function cellText(v: Cell, kind: ColKind = 'text') {
  if (v === null || v === '') return '';
  if (kind === 'money') return fmtNumber(v, 2);
  if (kind === 'int') return fmtNumber(v, 0);
  if (kind === 'pct') return `${fmtNumber(v, Number.isInteger(Number(v)) ? 0 : 2)}%`;
  if (kind === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return dmy(v);
  return String(v);
}

/** Emri i skedarit pa shkronja të rrezikshme për header-in Content-Disposition. */
export function safeFileName(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();
}
