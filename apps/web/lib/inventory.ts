export type Warehouse = { id: string; name: string; isDefault: boolean; active: boolean };

export type Item = {
  packs?: {id:string;label:string;barcode:string;factor:string}[]|null;
  id: string; code: string; barcode: string | null; name: string; unit: string; vatRate: string; salePrice: string; minQuantity?: string | null;
  stockAccountId: string; stockAccountCode: string; revenueAccountId: string; revenueAccountCode: string; active: boolean;
  totalQuantity: string; totalValue: string; avgCost: string | null;
  /** stock: me gjendje në magazinë; recipe: pjatë pa stok (në shitje dalin përbërësit) */
  kind: 'stock' | 'recipe';
  /** Numri i përbërësve të recetës / normës */
  components: number;
  /** Sasia në magazinën e filtruar (ose gjithsej) */
  quantity: string;
};

export type StockKind = 'receipt' | 'issue' | 'transfer' | 'count' | 'sale' | 'purchase' | 'pos' | 'sale_return' | 'purchase_return' | 'pos_return' | 'production';
export const KIND_LABEL: Record<StockKind, string> = {
  receipt: 'Hyrje në magazinë', issue: 'Dalje nga magazina', transfer: 'Transferim', count: 'Inventarizim',
  sale: 'Shitje me faturë', purchase: 'Blerje me faturë', pos: 'Shitje me kupon fiskal', sale_return: 'Kthim nga blerësi', purchase_return: 'Kthim te furnitori', pos_return: 'Kthim në arkën fiskale', production: 'Prodhim',
};

/** Receta ose norma e prodhimit me koston e sotme të përbërësve. */
export type Recipe = {
  itemId: string; kind: 'stock' | 'recipe';
  components: { itemId: string; code: string; name: string; unit: string; quantity: string; avgCost: string | null; cost: string }[];
  cost: string; missingCost: boolean; salePriceNet: string; margin: string; marginPct: number | null;
};
/** Llojet që krijohen me dorë te Inventari */
export const MANUAL_KINDS = ['receipt', 'issue', 'transfer', 'count'] as const;

export type StockDocSummary = {
  id: string; number: string; kind: StockKind; status: 'posted' | 'cancelled'; date: string; description: string;
  warehouseName: string; toWarehouseName: string | null; invoiceId: string | null; couponId: string | null; creditNoteId: string | null; value: string; lines: number;
};

export type StockDoc = {
  id: string; number: string; kind: StockKind; kindLabel: string; status: 'posted' | 'cancelled'; date: string; description: string;
  warehouseId: string; warehouseName: string; toWarehouseId: string | null; toWarehouseName: string | null;
  invoiceId: string | null; couponId: string | null; creditNoteId: string | null; journalEntryId: string | null; reversalEntryId: string | null;
  cancelDate: string | null; createdAt: string;
  counterpart: { code: string; name: string } | null;
  lines: { itemId: string; code: string; name: string; unit: string; warehouseId: string; warehouseName: string; quantity: string; value: string; unitCost: string; reversal: boolean; date: string }[];
};

export type ItemCard = {
  item: { id: string; code: string; name: string; unit: string }; from: string; to: string;
  opening: { quantity: string; value: string }; closing: { quantity: string; value: string };
  lines: { seq: number; date: string; quantity: string; value: string; reversal: boolean; documentId: string; number: string; kind: StockKind; kindLabel: string;
    description: string; invoiceId: string | null; warehouseName: string; balanceQuantity: string; balanceValue: string }[];
};

export type Valuation = {
  date: string; warehouseId: string | null; total: string;
  rows: { id: string; code: string; name: string; unit: string; stockAccountCode: string; quantity: string; value: string; avgCost: string | null }[];
  ledgerCheck: { ok: boolean; accounts: { code: string; name: string; ledger: string; stock: string }[] } | null;
};
