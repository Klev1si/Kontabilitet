export type ProjectFigures = {
  revenue: string; costs: string; result: string; margin: number | null; billedPct: number | null; budgetPct: number | null; budgetLeft?: string | null;
};
export type ProjectRow = {
  id: string; code: string; name: string; status: 'active' | 'closed'; partnerId: string | null; partnerName: string | null;
  startDate: string | null; endDate: string | null; contractValue: string | null; budget: string | null; figures: ProjectFigures | null;
};
export type Position = {
  id: string; lineNo: number; code: string; description: string; unit: string; quantity: string; unitPrice: string;
  done: string; used: boolean; value: string; doneValue: string; donePct: number | null;
};
export type Situation = {
  id: string; number: number; date: string; net: string; retention: string; invoiceId: string | null; invoiceNumber: string | null;
  invoiceStatus: 'draft' | 'issued' | 'cancelled' | null; lines: number; valid: boolean;
};
export type ProjectDetail = ProjectRow & {
  retentionPercent: string; revenueAccountId: string | null; vatRate: string; notes: string | null;
  positions: Position[]; situations: Situation[]; boq: { contracted: string; done: string; donePct: number | null } | null; retentionHeld: string;
  costs: { code: string; name: string; amount: string }[];
  documents: { type: 'sales' | 'purchase' | 'stock' | 'journal'; id: string; number: string | null; date: string; partner: string | null; status: string; amount: string; href: string }[];
};
export type SituationSheet = {
  id: string; number: number; date: string; net: string; retention: string; invoiceId: string | null;
  lines: { code: string; description: string; unit: string; contracted: string; unitPrice: string; previous: string; quantity: string; cumulative: string; amount: string }[];
};
export const DOC_TYPE: Record<ProjectDetail['documents'][number]['type'], string> = {
  sales: 'Faturë shitjeje', purchase: 'Faturë blerjeje', stock: 'Dalje materiali', journal: 'Regjistrim',
};
/** Sasitë: deri në 3 decimale, pa zero të tepërta (12,5) */
export const qty = (v: string) => {
  const [i, d = ''] = Number(v).toFixed(3).split('.');
  const dec = d.replace(/0+$/, '');
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${dec ? `,${dec}` : ''}`;
};
export const pctLabel = (v: number | null) => (v === null ? '—' : `${String(v).replace('.', ',')}%`);
