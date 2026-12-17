import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  bigint,
} from 'drizzle-orm/pg-core';

/*
 * Hierarkia: Zyra e kontabilitetit (firm) -> Bizneset (tenant) -> Të dhënat kontabël.
 * Çdo tabelë me të dhëna të një biznesi ka `business_id` dhe mbrohet me RLS
 * (shih drizzle/0001_rls_and_ledger_rules.sql).
 */

export const accountType = pgEnum('account_type', ['asset', 'liability', 'equity', 'revenue', 'expense']);
export const entryStatus = pgEnum('entry_status', ['draft', 'posted']);
export const periodStatus = pgEnum('period_status', ['open', 'closed']);
export const firmRole = pgEnum('firm_role', ['owner', 'admin', 'member']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

// ---------- Globale (pa RLS sipas biznesit) ----------

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  fullName: text('full_name').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('users_email_uq').on(sql`lower(${t.email})`)]);

export const firms = pgTable('firms', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const firmMembers = pgTable('firm_members', {
  firmId: uuid('firm_id').notNull().references(() => firms.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: firmRole('role').notNull().default('member'),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.firmId, t.userId] })]);

/** Kategoritë e bizneseve: përcaktojnë shabllonin e planit kontabël dhe modulet. */
export const businessCategories = pgTable('business_categories', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  requiresFiscalization: boolean('requires_fiscalization').notNull().default(false),
  modules: text('modules').array().notNull().default(sql`'{}'::text[]`),
});

/** Rolet janë grupe lejesh. Lejet janë veprime të vogla si `journal.post`. */
export const roles = pgTable('roles', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  permissions: text('permissions').array().notNull(),
});

export const businesses = pgTable('businesses', {
  id: uuid('id').primaryKey().defaultRandom(),
  firmId: uuid('firm_id').notNull().references(() => firms.id),
  name: text('name').notNull(),
  /** Numri unik identifikues (NUI) */
  nui: text('nui'),
  /** Numri fiskal */
  fiscalNumber: text('fiscal_number'),
  vatNumber: text('vat_number'),
  vatRegistered: boolean('vat_registered').notNull().default(false),
  categoryKey: text('category_key').notNull().references(() => businessCategories.key),
  address: text('address'),
  municipality: text('municipality'),
  currency: text('currency').notNull().default('EUR'),
  createdAt: createdAt(),
}, (t) => [index('businesses_firm_idx').on(t.firmId)]);

export const businessMembers = pgTable('business_members', {
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  roleKey: text('role_key').notNull().references(() => roles.key),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.businessId, t.userId] }), index('business_members_user_idx').on(t.userId)]);

// ---------- Sipas biznesit (RLS) ----------

export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  type: accountType('type').notNull(),
  parentCode: text('parent_code'),
  /** Vetëm llogaritë analitike pranojnë regjistrime */
  isPostable: boolean('is_postable').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('accounts_business_code_uq').on(t.businessId, t.code)]);

export const fiscalPeriods = pgTable('fiscal_periods', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  month: integer('month').notNull(),
  status: periodStatus('status').notNull().default('open'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  closedBy: uuid('closed_by').references(() => users.id),
}, (t) => [
  uniqueIndex('fiscal_periods_uq').on(t.businessId, t.year, t.month),
  check('fiscal_periods_month_ck', sql`${t.month} between 1 and 12`),
]);

export const journalEntries = pgTable('journal_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  /** Numër rendor për biznes, jepet kur regjistrimi postohet */
  number: integer('number'),
  date: date('date').notNull(),
  description: text('description').notNull(),
  /** manual | invoice | payroll | bank | ... */
  source: text('source').notNull().default('manual'),
  status: entryStatus('status').notNull().default('draft'),
  reversalOf: uuid('reversal_of'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('journal_entries_number_uq').on(t.businessId, t.number),
  index('journal_entries_date_idx').on(t.businessId, t.date),
]);

export const journalLines = pgTable('journal_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  entryId: uuid('entry_id').notNull().references(() => journalEntries.id, { onDelete: 'cascade' }),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  debit: numeric('debit', { precision: 18, scale: 2 }).notNull().default('0'),
  credit: numeric('credit', { precision: 18, scale: 2 }).notNull().default('0'),
  memo: text('memo'),
  lineNo: integer('line_no').notNull(),
}, (t) => [
  index('journal_lines_entry_idx').on(t.entryId),
  index('journal_lines_account_idx').on(t.businessId, t.accountId),
  check('journal_lines_amount_ck', sql`${t.debit} >= 0 and ${t.credit} >= 0 and (${t.debit} = 0) <> (${t.credit} = 0)`),
]);

export const auditLog = pgTable('audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').references(() => businesses.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: uuid('entity_id'),
  data: jsonb('data'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  /**
   * Zinxhiri hash (kërkesë e ATK-së për integritetin e auditimit). I vendos trigger-i në bazë:
   * seq rendor për biznes, prev_hash = hash i rreshtit të mëparshëm, hash = SHA-256(prev_hash | përmbajtja).
   */
  seq: bigint('seq', { mode: 'number' }).notNull().default(0),
  prevHash: text('prev_hash').notNull().default(''),
  hash: text('hash').notNull().default(''),
}, (t) => [index('audit_log_business_idx').on(t.businessId, t.at), uniqueIndex('audit_log_chain_uq').on(t.businessId, t.seq)]);

/**
 * Ngjarjet e sigurisë së llogarive (kërkesë e ATK-së për SEF): regjistrim, hyrje, hyrje e dështuar,
 * dalje, ndryshim fjalëkalimi. Vetëm shtohen; nuk ndryshohen dhe nuk fshihen.
 */
export const authEvents = pgTable('auth_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id),
  /** Email-i i shkruar (edhe kur llogaria nuk ekziston) */
  email: text('email').notNull(),
  kind: text('kind').notNull(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('auth_events_user_idx').on(t.userId, t.at),
  check('auth_events_kind_ck', sql`${t.kind} in ('register', 'login', 'login_failed', 'logout', 'password_changed')`),
]);

// ---------- Stoku i mallrave (RLS) ----------

/**
 * Artikujt: mallrat (me stok) dhe shërbimet (pa stok). Llogaritë e parazgjedhura përdoren te faturat:
 * blerja e mallit debiton llogarinë e stokut, shitja kredit-on të hyrat dhe kalon koston te kosto e mallit të shitur.
 */
export const items = pgTable('items', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  /** goods = mall me stok; service = shërbim pa stok */
  kind: text('kind').notNull().default('goods'),
  unit: text('unit').notNull().default('copë'),
  barcode: text('barcode'),
  /** Çmimi i shitjes pa TVSH (parazgjedhje te fatura) */
  salePrice: numeric('sale_price', { precision: 18, scale: 4 }),
  vatRate: numeric('vat_rate', { precision: 5, scale: 2 }).notNull().default('18'),
  /** Llogaria e stokut (1300 …), vetëm për mallrat */
  inventoryAccountId: uuid('inventory_account_id').references(() => accounts.id),
  /** Kosto e mallit të shitur (5100 …), vetëm për mallrat */
  cogsAccountId: uuid('cogs_account_id').references(() => accounts.id),
  /** Llogaria e të hyrave (4100/4200 …) */
  revenueAccountId: uuid('revenue_account_id').references(() => accounts.id),
  /** Llogaria e shpenzimit kur blihet shërbimi (5xxx) */
  expenseAccountId: uuid('expense_account_id').references(() => accounts.id),
  /** Sasia minimale: raporti e shënon artikullin kur gjendja bie nën të */
  minQuantity: numeric('min_quantity', { precision: 18, scale: 3 }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('items_business_code_uq').on(t.businessId, sql`lower(${t.code})`),
  uniqueIndex('items_business_barcode_uq').on(t.businessId, t.barcode).where(sql`${t.barcode} is not null`),
  check('items_kind_ck', sql`${t.kind} in ('goods', 'service')`),
  check('items_rate_ck', sql`${t.vatRate} in (0, 8, 18)`),
  check('items_goods_accounts_ck', sql`${t.kind} = 'service' or (${t.inventoryAccountId} is not null and ${t.cogsAccountId} is not null)`),
]);

export const warehouses = pgTable('warehouses', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('warehouses_business_code_uq').on(t.businessId, sql`lower(${t.code})`)]);

/**
 * Dokumentet e stokut që nuk vijnë nga faturat: gjendja fillestare, rregullimi pas inventarizimit
 * dhe transferimi mes magazinave. Anulimi bën storno të regjistrimit dhe lëvizje të kundërta.
 */
export const stockDocuments = pgTable('stock_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  /** p.sh. ST-2026-00001, jepet nga baza */
  number: text('number'),
  seqYear: integer('seq_year'),
  seq: integer('seq'),
  date: date('date').notNull(),
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  /** Vetëm transferimi: magazina ku hyn malli */
  toWarehouseId: uuid('to_warehouse_id').references(() => warehouses.id),
  /** Llogaria kundërpartie e regjistrimit (p.sh. 3100 te gjendja fillestare, 5900 te mungesat) */
  counterAccountId: uuid('counter_account_id').references(() => accounts.id),
  notes: text('notes'),
  status: text('status').notNull().default('posted'),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  cancelEntryId: uuid('cancel_entry_id').references(() => journalEntries.id),
  cancelReason: text('cancel_reason'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
}, (t) => [
  uniqueIndex('stock_documents_seq_uq').on(t.businessId, t.seqYear, t.seq),
  index('stock_documents_date_idx').on(t.businessId, t.date),
  check('stock_documents_kind_ck', sql`${t.kind} in ('opening', 'adjustment', 'transfer')`),
  check('stock_documents_status_ck', sql`${t.status} in ('posted', 'cancelled')`),
  check('stock_documents_transfer_ck', sql`(${t.kind} = 'transfer') = (${t.toWarehouseId} is not null) and (${t.toWarehouseId} is null or ${t.toWarehouseId} <> ${t.warehouseId})`),
  check('stock_documents_counter_ck', sql`(${t.kind} = 'transfer') = (${t.counterAccountId} is null)`),
]);

/**
 * Lëvizjet e stokut: vetëm shtohen. Sasia dhe vlera janë me shenjë (+ hyrje, − dalje).
 * Anulimi i dokumentit shton lëvizje të kundërta (reversal_of). Kostoja: mesatarja e ponderuar në datën e lëvizjes.
 */
export const stockMoves = pgTable('stock_moves', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  date: date('date').notNull(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
  value: numeric('value', { precision: 18, scale: 2 }).notNull(),
  /** purchase, purchase_return, sale, sale_return, opening, adjustment, transfer */
  source: text('source').notNull(),
  invoiceId: uuid('invoice_id').references(() => invoices.id),
  invoiceLineId: uuid('invoice_line_id').references(() => invoiceLines.id),
  documentId: uuid('document_id').references(() => stockDocuments.id),
  reversalOf: uuid('reversal_of'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index('stock_moves_item_idx').on(t.businessId, t.itemId, t.warehouseId, t.date),
  index('stock_moves_invoice_idx').on(t.invoiceId),
  index('stock_moves_document_idx').on(t.documentId),
  check('stock_moves_qty_ck', sql`${t.quantity} <> 0`),
  check('stock_moves_source_ck', sql`${t.source} in ('purchase', 'purchase_return', 'sale', 'sale_return', 'opening', 'adjustment', 'transfer')`),
  check('stock_moves_origin_ck', sql`(${t.invoiceId} is null) <> (${t.documentId} is null)`),
]);

// ---------- Faturat dhe partnerët (RLS) ----------

export const partnerKind = pgEnum('partner_kind', ['customer', 'supplier', 'both']);
export const invoiceKind = pgEnum('invoice_kind', ['sale', 'purchase']);
export const invoiceStatus = pgEnum('invoice_status', ['draft', 'issued', 'cancelled']);
/**
 * Gjendja e fiskalizimit të faturës së shitjes. Fiskalizimi bëhet përmes një SEF-i
 * të certifikuar nga ATK (shih src/fiscal/). `not_required` për blerjet dhe bizneset pa detyrim.
 */
export const fiscalStatus = pgEnum('fiscal_status', ['not_required', 'pending', 'fiscalized', 'failed']);

/** Klientët dhe furnitorët e një biznesi. */
export const partners = pgTable('partners', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  kind: partnerKind('kind').notNull().default('both'),
  name: text('name').notNull(),
  nui: text('nui'),
  vatNumber: text('vat_number'),
  address: text('address'),
  municipality: text('municipality'),
  email: text('email'),
  phone: text('phone'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [
  index('partners_business_idx').on(t.businessId, t.name),
  uniqueIndex('partners_business_nui_uq').on(t.businessId, t.nui).where(sql`${t.nui} is not null`),
]);

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  kind: invoiceKind('kind').notNull(),
  status: invoiceStatus('status').notNull().default('draft'),
  /** Faturë kreditore (korrigjuese): ul faturën origjinale; shumat ruhen pozitive, postimi bëhet në drejtim të kundërt */
  isCreditNote: boolean('is_credit_note').notNull().default(false),
  creditNoteOf: uuid('credit_note_of'),
  /** Shitje: jepet nga baza kur fatura lëshohet (p.sh. 2026-00001). Blerje: numri në faturën e furnitorit. */
  number: text('number'),
  seqYear: integer('seq_year'),
  seq: integer('seq'),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  issueDate: date('issue_date').notNull(),
  dueDate: date('due_date'),
  currency: text('currency').notNull().default('EUR'),
  notes: text('notes'),
  netTotal: numeric('net_total', { precision: 18, scale: 2 }).notNull().default('0'),
  vatTotal: numeric('vat_total', { precision: 18, scale: 2 }).notNull().default('0'),
  grossTotal: numeric('gross_total', { precision: 18, scale: 2 }).notNull().default('0'),
  /** Regjistrimi kontabël që krijohet kur fatura lëshohet/regjistrohet */
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  /** Storno e regjistrimit kur fatura anulohet */
  cancelEntryId: uuid('cancel_entry_id').references(() => journalEntries.id),
  cancelReason: text('cancel_reason'),
  fiscalStatus: fiscalStatus('fiscal_status').notNull().default('not_required'),
  fiscalProvider: text('fiscal_provider'),
  /** Identifikuesi që kthen SEF-i/ATK (p.sh. NIVF) */
  fiscalReference: text('fiscal_reference'),
  fiscalQrUrl: text('fiscal_qr_url'),
  fiscalError: text('fiscal_error'),
  fiscalizedAt: timestamp('fiscalized_at', { withTimezone: true }),
  /** Mënyra e pagesës që shkon te kuponi fiskal (cash, card, voucher, cheque, other) */
  paymentMethod: text('payment_method').notNull().default('other'),
  /**
   * Shitje e shënuar në kuponin letër nga blloku i fiskalizuar kur SEF-i nuk punonte (UA 01/2026 neni 45):
   * numri serik i shtypur në kupon dhe koha e shitjes. Regjistrohet brenda 48 orëve + 5 ditëve.
   */
  paperCouponNo: text('paper_coupon_no'),
  paperSoldAt: timestamp('paper_sold_at', { withTimezone: true }),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  issuedAt: timestamp('issued_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index('invoices_business_date_idx').on(t.businessId, t.kind, t.issueDate),
  uniqueIndex('invoices_sale_seq_uq').on(t.businessId, t.isCreditNote, t.seqYear, t.seq).where(sql`${t.kind} = 'sale'`),
  index('invoices_credit_note_of_idx').on(t.creditNoteOf),
  check('invoices_credit_note_ck', sql`${t.isCreditNote} = (${t.creditNoteOf} is not null)`),
  check('invoices_paper_ck', sql`(${t.paperCouponNo} is null) = (${t.paperSoldAt} is null) and (${t.paperCouponNo} is null or (${t.kind} = 'sale' and not ${t.isCreditNote}))`),
  uniqueIndex('invoices_paper_coupon_uq').on(t.businessId, t.paperCouponNo).where(sql`${t.paperCouponNo} is not null`),
  uniqueIndex('invoices_purchase_number_uq')
    .on(t.businessId, t.partnerId, t.number)
    .where(sql`${t.kind} = 'purchase' and ${t.status} <> 'cancelled'`),
  check('invoices_due_ck', sql`${t.dueDate} is null or ${t.dueDate} >= ${t.issueDate}`),
  check('invoices_totals_ck', sql`${t.grossTotal} = ${t.netTotal} + ${t.vatTotal}`),
  check('invoices_payment_method_ck', sql`${t.paymentMethod} in ('cash', 'card', 'voucher', 'cheque', 'other')`),
]);

export const invoiceLines = pgTable('invoice_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'cascade' }),
  lineNo: integer('line_no').notNull(),
  description: text('description').notNull(),
  unit: text('unit').notNull().default('copë'),
  quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
  unitPrice: numeric('unit_price', { precision: 18, scale: 4 }).notNull(),
  discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
  /** Norma e TVSH-së në Kosovë: 18 (standarde), 8 (e reduktuar), 0 (zero/e liruar) */
  vatRate: numeric('vat_rate', { precision: 5, scale: 2 }).notNull(),
  /** Arsyeja kur norma është 0 (eksport, i liruar, jashtë fushëveprimit) */
  vatExemptionReason: text('vat_exemption_reason'),
  /**
   * Kolona e librit të shitjeve në EDI (ATK) për rreshtat me 0% në faturat e shitjes:
   * 9 e liruar pa të drejtë kreditimi, 10a shërbime jashtë Kosovës, 10b ngarkesë e kundërt vendore,
   * 10c të tjera të liruara me të drejtë kreditimi, 11 eksport.
   */
  ediZeroCode: text('edi_zero_code'),
  /** Llogaria e të hyrave (shitje) ose e shpenzimit/asetit (blerje) */
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  /** Artikulli nga katalogu (opsional). Malli lëviz stokun kur fatura lëshohet. */
  itemId: uuid('item_id').references(() => items.id),
  /** Magazina nga del/hyn malli (vetëm për artikujt mall) */
  warehouseId: uuid('warehouse_id').references(() => warehouses.id),
  net: numeric('net', { precision: 18, scale: 2 }).notNull(),
  vat: numeric('vat', { precision: 18, scale: 2 }).notNull(),
  gross: numeric('gross', { precision: 18, scale: 2 }).notNull(),
}, (t) => [
  index('invoice_lines_invoice_idx').on(t.invoiceId),
  index('invoice_lines_item_idx').on(t.itemId),
  check('invoice_lines_warehouse_ck', sql`${t.warehouseId} is null or ${t.itemId} is not null`),
  check('invoice_lines_qty_ck', sql`${t.quantity} > 0 and ${t.unitPrice} >= 0`),
  check('invoice_lines_discount_ck', sql`${t.discountPct} between 0 and 100`),
  check('invoice_lines_edi_zero_ck', sql`${t.ediZeroCode} is null or (${t.vatRate} = 0 and ${t.ediZeroCode} in ('9', '10a', '10b', '10c', '11'))`),
  check('invoice_lines_rate_ck', sql`${t.vatRate} in (0, 8, 18)`),
  check('invoice_lines_net_ck', sql`${t.net} = round(${t.quantity} * ${t.unitPrice} * (100 - ${t.discountPct}) / 100, 2)`),
  check('invoice_lines_vat_ck', sql`${t.vat} = round(${t.net} * ${t.vatRate} / 100, 2)`),
  check('invoice_lines_gross_ck', sql`${t.gross} = ${t.net} + ${t.vat}`),
]);

// ---------- Pagesat (RLS) ----------

/** receipt = arkëtim nga klienti; disbursement = pagesë te furnitori */
export const paymentKind = pgEnum('payment_kind', ['receipt', 'disbursement']);
export const paymentStatus = pgEnum('payment_status', ['posted', 'cancelled']);

export const payments = pgTable('payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  kind: paymentKind('kind').notNull(),
  status: paymentStatus('status').notNull().default('posted'),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  date: date('date').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  /** Llogaria e parasë: 1100 Arka, 1110 Banka ose tjetër llogari aseti */
  moneyAccountId: uuid('money_account_id').notNull().references(() => accounts.id),
  reference: text('reference'),
  notes: text('notes'),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  cancelEntryId: uuid('cancel_entry_id').references(() => journalEntries.id),
  cancelReason: text('cancel_reason'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
}, (t) => [
  index('payments_business_date_idx').on(t.businessId, t.kind, t.date),
  check('payments_amount_ck', sql`${t.amount} > 0`),
]);

/** Sa nga një pagesë mbyll secilën faturë. Pjesa e pashpërndarë mbetet si avans. */
export const paymentAllocations = pgTable('payment_allocations', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  paymentId: uuid('payment_id').notNull().references(() => payments.id, { onDelete: 'cascade' }),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
}, (t) => [
  index('payment_allocations_invoice_idx').on(t.invoiceId),
  index('payment_allocations_payment_idx').on(t.paymentId),
  check('payment_allocations_amount_ck', sql`${t.amount} > 0`),
]);

// ---------- Fiskalizimi (SEF i KM Kontabiliteti drejt ATK-së, RLS) ----------

/**
 * Pajisja fiskale (POS/SEF) e biznesit: identifikimi te ATK-ja dhe çelësi i vet ECDSA P-256.
 * Çelësi privat ruhet vetëm i enkriptuar dhe nuk del kurrë nga serveri.
 */
export const fiscalDevices = pgTable('fiscal_devices', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  /** test = mjedisi i testimit i ATK-së; prod vetëm pas certifikimit */
  env: text('env').notNull().default('test'),
  /** Numri i fiskalizimit nga EDI */
  fiscalizationNo: text('fiscalization_no').notNull(),
  branchId: text('branch_id').notNull(),
  posId: text('pos_id').notNull(),
  /** Kodi i aplikacionit (SEF) që jep ATK-ja pas certifikimit */
  applicationId: text('application_id').notNull(),
  location: text('location').notNull(),
  /** Lloji/kategoria e artikullit në kupon (fusha Type) */
  itemType: text('item_type').notNull().default('TT'),
  /** Emri i biznesit siç e kthen ATK-ja te verifikimi */
  atkBusinessName: text('atk_business_name'),
  publicKeyPem: text('public_key_pem'),
  privateKeyEnc: text('private_key_enc'),
  certificatePem: text('certificate_pem'),
  onboardedAt: timestamp('onboarded_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('fiscal_devices_business_uq').on(t.businessId),
  check('fiscal_devices_env_ck', sql`${t.env} in ('test', 'prod')`),
  check('fiscal_devices_ids_ck', sql`${t.branchId} ~ '^[0-9]{1,18}$' and ${t.posId} ~ '^[0-9]{1,18}$' and ${t.applicationId} ~ '^[0-9]{1,18}$'`),
]);

/**
 * Kuponi fiskal: krijohet dhe nënshkruhet një herë (bashkë me QR-në), pastaj dërgohet te ATK-ja.
 * Përmbajtja nuk ndryshon kurrë (WORM); ndryshon vetëm gjendja e dërgimit. Ridërgimi përdor të njëjtin nënshkrim.
 */
export const fiscalCoupons = pgTable('fiscal_coupons', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').notNull().references(() => fiscalDevices.id),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  /** CouponId: unik për biznesin, jepet nga baza */
  couponNo: integer('coupon_no'),
  /** sale = shitje, cancel = anulim, return = kthim */
  type: text('type').notNull(),
  /** Për anulimin/kthimin: numri i kuponit origjinal të shitjes */
  referenceCouponNo: integer('reference_coupon_no'),
  verificationNo: text('verification_no').notNull(),
  env: text('env').notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  /** PosCoupon Protobuf në Base64 dhe nënshkrimi i tij */
  details: text('details').notNull(),
  signature: text('signature').notNull(),
  /** Teksti i kodit QR (CitizenCoupon|nënshkrimi) */
  qrCode: text('qr_code').notNull(),
  reason: text('reason'),
  status: text('status').notNull().default('pending'),
  transactionNo: text('transaction_no'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  lastError: text('last_error'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('fiscal_coupons_no_uq').on(t.businessId, t.couponNo),
  uniqueIndex('fiscal_coupons_verification_uq').on(t.verificationNo),
  uniqueIndex('fiscal_coupons_invoice_type_uq').on(t.invoiceId, t.type),
  index('fiscal_coupons_due_idx').on(t.status, t.nextAttemptAt),
  check('fiscal_coupons_type_ck', sql`${t.type} in ('sale', 'cancel', 'return')`),
  check('fiscal_coupons_status_ck', sql`${t.status} in ('pending', 'sent', 'rejected')`),
  check('fiscal_coupons_ref_ck', sql`(${t.type} = 'sale') = (${t.referenceCouponNo} is null)`),
]);

/** Ngjarjet teknike të fiskalizimit (mungesë lidhjeje, rikthim, refuzim, onboarding), me datë dhe orë. */
export const fiscalEvents = pgTable('fiscal_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').references(() => fiscalDevices.id),
  couponId: uuid('coupon_id').references(() => fiscalCoupons.id),
  kind: text('kind').notNull(),
  detail: text('detail'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('fiscal_events_business_idx').on(t.businessId, t.at)]);

/**
 * Çdo printim i kuponit fiskal. Printimi i parë është origjinali; çdo printim tjetër shënohet
 * "KOPJE E KUPONIT" (kërkesë e ATK-së). Vetëm shtohen.
 */
export const fiscalCouponPrints = pgTable('fiscal_coupon_prints', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  couponId: uuid('coupon_id').notNull().references(() => fiscalCoupons.id),
  /** 1 = origjinali, 2+ = kopje */
  printNo: integer('print_no').notNull(),
  printedBy: uuid('printed_by').notNull().references(() => users.id),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('fiscal_coupon_prints_no_uq').on(t.couponId, t.printNo)]);

/**
 * Mbyllja e vitit: regjistrimi që kalon të hyrat dhe shpenzimet e vitit te 3200 (Fitimi i mbajtur).
 * Një mbyllje aktive për vit; rihapja e storno-n dhe e fshin rreshtin (mbetet në auditim).
 */
export const yearClosings = pgTable('year_closings', {
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  entryId: uuid('entry_id').notNull().references(() => journalEntries.id),
  netResult: numeric('net_result', { precision: 18, scale: 2 }).notNull(),
  closedBy: uuid('closed_by').notNull().references(() => users.id),
  closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.businessId, t.year] })]);

// ---------- Pagat (RLS) ----------

/** primary = punëdhënësi kryesor (tatim progresiv); secondary = punëdhënës dytësor (10% fikse) */
export const employmentType = pgEnum('employment_type', ['primary', 'secondary']);
export const payrollStatus = pgEnum('payroll_status', ['draft', 'posted', 'cancelled']);

export const employees = pgTable('employees', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  /** Numri personal (10 shifra) siç kërkohet në deklaratën mujore WM/CM */
  personalNo: text('personal_no').notNull(),
  position: text('position'),
  startDate: date('start_date').notNull(),
  endDate: date('end_date'),
  employmentType: employmentType('employment_type').notNull().default('primary'),
  /** Paga bruto mujore e kontratës */
  grossSalary: numeric('gross_salary', { precision: 18, scale: 2 }).notNull(),
  /** Kontributi pensional (Trusti), % e pagës bruto: minimumi 5, me vullnet deri në 15 */
  employeePensionRate: numeric('employee_pension_rate', { precision: 5, scale: 2 }).notNull().default('5'),
  employerPensionRate: numeric('employer_pension_rate', { precision: 5, scale: 2 }).notNull().default('5'),
  iban: text('iban'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('employees_personal_no_uq').on(t.businessId, t.personalNo),
  check('employees_gross_ck', sql`${t.grossSalary} >= 0`),
  check('employees_pension_ck', sql`${t.employeePensionRate} between 5 and 15 and ${t.employerPensionRate} between 5 and 15`),
]);

/** Lista mujore e pagave. Postimi krijon regjistrimin kontabël; pagesat e neto-s dhe të ATK-së regjistrohen veç. */
export const payrollRuns = pgTable('payroll_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  month: integer('month').notNull(),
  status: payrollStatus('status').notNull().default('draft'),
  /** Data e regjistrimit kontabël (zakonisht dita e fundit e muajit) */
  postingDate: date('posting_date').notNull(),
  gross: numeric('gross', { precision: 18, scale: 2 }).notNull().default('0'),
  employeePension: numeric('employee_pension', { precision: 18, scale: 2 }).notNull().default('0'),
  employerPension: numeric('employer_pension', { precision: 18, scale: 2 }).notNull().default('0'),
  tax: numeric('tax', { precision: 18, scale: 2 }).notNull().default('0'),
  net: numeric('net', { precision: 18, scale: 2 }).notNull().default('0'),
  notes: text('notes'),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  /** Pagesa e pagave neto te punonjësit */
  netPaidEntryId: uuid('net_paid_entry_id').references(() => journalEntries.id),
  /** Pagesa e tatimit dhe kontributeve te ATK-ja (deklarata WM/CM) */
  taxesPaidEntryId: uuid('taxes_paid_entry_id').references(() => journalEntries.id),
  cancelReason: text('cancel_reason'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
}, (t) => [
  uniqueIndex('payroll_runs_month_uq').on(t.businessId, t.year, t.month).where(sql`${t.status} <> 'cancelled'`),
  check('payroll_runs_month_ck', sql`${t.month} between 1 and 12`),
  check('payroll_runs_net_ck', sql`${t.net} = ${t.gross} - ${t.employeePension} - ${t.tax}`),
]);

export const payrollLines = pgTable('payroll_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  runId: uuid('run_id').notNull().references(() => payrollRuns.id, { onDelete: 'cascade' }),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  /** Kopje e të dhënave të punonjësit në momentin e llogaritjes */
  fullName: text('full_name').notNull(),
  personalNo: text('personal_no').notNull(),
  employmentType: employmentType('employment_type').notNull(),
  gross: numeric('gross', { precision: 18, scale: 2 }).notNull(),
  employeePensionRate: numeric('employee_pension_rate', { precision: 5, scale: 2 }).notNull(),
  employerPensionRate: numeric('employer_pension_rate', { precision: 5, scale: 2 }).notNull(),
  employeePension: numeric('employee_pension', { precision: 18, scale: 2 }).notNull(),
  employerPension: numeric('employer_pension', { precision: 18, scale: 2 }).notNull(),
  taxable: numeric('taxable', { precision: 18, scale: 2 }).notNull(),
  tax: numeric('tax', { precision: 18, scale: 2 }).notNull(),
  net: numeric('net', { precision: 18, scale: 2 }).notNull(),
}, (t) => [
  uniqueIndex('payroll_lines_employee_uq').on(t.runId, t.employeeId),
  check('payroll_lines_amounts_ck', sql`${t.gross} >= 0 and ${t.taxable} = ${t.gross} - ${t.employeePension} and ${t.net} = ${t.taxable} - ${t.tax}`),
]);

// ---------- Banka: ekstraktet bankare dhe barazimi (RLS) ----------

export const bankLineStatus = pgEnum('bank_line_status', ['open', 'reconciled', 'ignored']);

/** Një skedar ekstrakti i ngarkuar për një llogari bankare (11xx). I njëjti skedar nuk ngarkohet dy herë. */
export const bankStatements = pgTable('bank_statements', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  moneyAccountId: uuid('money_account_id').notNull().references(() => accounts.id),
  fileName: text('file_name').notNull(),
  fileSha256: text('file_sha256').notNull(),
  /** csv | xlsx | mt940 */
  format: text('format').notNull(),
  dateFrom: date('date_from').notNull(),
  dateTo: date('date_to').notNull(),
  /** Nga kolona e bilancit ose nga :60F:/:62F: i MT940, nëse ekzistojnë */
  openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }),
  closingBalance: numeric('closing_balance', { precision: 18, scale: 2 }),
  lineCount: integer('line_count').notNull(),
  skippedDuplicates: integer('skipped_duplicates').notNull().default(0),
  importedBy: uuid('imported_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('bank_statements_file_uq').on(t.businessId, t.moneyAccountId, t.fileSha256),
  index('bank_statements_business_idx').on(t.businessId, t.dateTo),
]);

/**
 * Rreshti i ekstraktit. Shuma me shenjë: + hyrje në bankë, − dalje.
 * Barazohet me një pagesë (ekzistuese ose të krijuar nga rreshti) ose me një regjistrim kontabël (p.sh. provizioni).
 */
export const bankStatementLines = pgTable('bank_statement_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  statementId: uuid('statement_id').notNull().references(() => bankStatements.id, { onDelete: 'cascade' }),
  moneyAccountId: uuid('money_account_id').notNull().references(() => accounts.id),
  lineNo: integer('line_no').notNull(),
  date: date('date').notNull(),
  valueDate: date('value_date'),
  description: text('description').notNull().default(''),
  counterparty: text('counterparty'),
  counterpartyAccount: text('counterparty_account'),
  reference: text('reference'),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  balance: numeric('balance', { precision: 18, scale: 2 }),
  /** Gjurma e rreshtit (data, shuma, referenca, përshkrimi, renditja) për të mos e importuar dy herë */
  fingerprint: text('fingerprint').notNull(),
  status: bankLineStatus('status').notNull().default('open'),
  paymentId: uuid('payment_id').references(() => payments.id),
  /** true kur pagesa u krijua nga ky rresht (zhbërja e anulon atë) */
  createdPayment: boolean('created_payment').notNull().default(false),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  ignoreReason: text('ignore_reason'),
  reconciledBy: uuid('reconciled_by').references(() => users.id),
  reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
}, (t) => [
  uniqueIndex('bank_lines_fingerprint_uq').on(t.businessId, t.moneyAccountId, t.fingerprint),
  uniqueIndex('bank_lines_payment_uq').on(t.paymentId).where(sql`${t.paymentId} is not null`),
  index('bank_lines_statement_idx').on(t.statementId, t.lineNo),
  check('bank_lines_amount_ck', sql`${t.amount} <> 0`),
]);

/** Llogaritë bankare (IBAN) të partnerëve, të mësuara nga barazimet; ndihmojnë përputhjen automatike. */
export const partnerBankAccounts = pgTable('partner_bank_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  partnerId: uuid('partner_id').notNull().references(() => partners.id, { onDelete: 'cascade' }),
  account: text('account').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('partner_bank_accounts_uq').on(t.businessId, t.account)]);

// ---------- Detyrimet e pronarit të biznesit individual ----------

export const ownerTaxRegime = pgEnum('owner_tax_regime', ['small', 'real']);
export const ownerAdvanceMethod = pgEnum('owner_advance_method', ['estimate', 'prior_year']);
export const ownerTaxPaymentKind = pgEnum('owner_tax_payment_kind', ['tax', 'pension']);

/** Cilësimet e tatimit personal (TAP) dhe të kontributeve të pronarit, një rresht për biznes. */
export const ownerTaxSettings = pgTable('owner_tax_settings', {
  businessId: uuid('business_id').primaryKey().references(() => businesses.id, { onDelete: 'cascade' }),
  /** small: IS, 3%/9% e të hyrave bruto; real: IL + PD, mbi fitimin */
  regime: ownerTaxRegime('regime').notNull().default('small'),
  ownerName: text('owner_name'),
  /** Numri personal i pronarit (10 shifra) */
  ownerPersonalNo: text('owner_personal_no'),
  /** Kodet e llogarive të të hyrave që tatohen si shërbime (9%); të tjerat si tregti (3%) */
  servicesAccountCodes: text('services_account_codes').array().notNull().default(sql`'{4200}'::text[]`),
  advanceMethod: ownerAdvanceMethod('advance_method').notNull().default('estimate'),
  /** Tatimi i vitit të kaluar, për metodën 110% */
  priorYearTax: numeric('prior_year_tax', { precision: 18, scale: 2 }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Pagesat e TAP-it dhe të kontributeve pensionale të pronarit (Db 3150 tërheqjet e pronarit / Cr arka ose banka). */
export const ownerTaxPayments = pgTable('owner_tax_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  /** 1–4 për tremujorët; 0 për pagesën përfundimtare të deklaratës vjetore */
  quarter: integer('quarter').notNull(),
  kind: ownerTaxPaymentKind('kind').notNull(),
  date: date('date').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  moneyAccountId: uuid('money_account_id').notNull().references(() => accounts.id),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  note: text('note'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
}, (t) => [
  index('owner_tax_payments_year_idx').on(t.businessId, t.year),
  check('owner_tax_payments_quarter_ck', sql`${t.quarter} between 0 and 4`),
  check('owner_tax_payments_amount_ck', sql`${t.amount} > 0`),
]);
