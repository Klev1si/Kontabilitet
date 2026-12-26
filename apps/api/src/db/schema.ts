import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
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
  // Terminal-only waiters use dining_staff credentials instead.
  email: text('email'),
  passwordHash: text('password_hash'),
  sessionVersion: integer('session_version').notNull().default(0),
  fullName: text('full_name').notNull(),
  /** Verifikimi me dy hapa (TOTP): sekreti i enkriptuar, aktiv kur `twoFactorEnabledAt` ka vlerë */
  twoFactorSecret: text('two_factor_secret'),
  /** Sekreti i ri që pret konfirmimin me kodin e parë */
  twoFactorPending: text('two_factor_pending'),
  twoFactorEnabledAt: timestamp('two_factor_enabled_at', { withTimezone: true }),
  /** Hapi i fundit TOTP i pranuar, që i njëjti kod të mos përdoret dy herë */
  twoFactorLastStep: bigint('two_factor_last_step', { mode: 'number' }),
  twoFactorFailures: integer('two_factor_failures').notNull().default(0),
  twoFactorLockedUntil: timestamp('two_factor_locked_until', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  check('users_credentials_ck', sql`(${t.email} is not null and ${t.passwordHash} is not null) or
    (${t.email} is null and ${t.passwordHash} is null and ${t.twoFactorSecret} is null and ${t.twoFactorPending} is null)`),
  uniqueIndex('users_email_uq').on(sql`lower(${t.email})`),
  check('users_two_factor_ck', sql`${t.twoFactorEnabledAt} is null or ${t.twoFactorSecret} is not null`),
]);

export const sefTestCouponId = pgSequence('sef_test_coupon_id');

export const sefDeveloperProfiles = pgTable('sef_developer_profiles', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  profileEnc: text('profile_enc').notNull(),
  revision: uuid('revision').notNull(),
});

/** Kodet rezervë të verifikimit me dy hapa (ruhet vetëm hash-i; secili përdoret një herë) */
export const userRecoveryCodes = pgTable('user_recovery_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('user_recovery_codes_uq').on(t.userId, t.codeHash)]);

export const firms = pgTable('firms', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  /** Anëtarët e zyrës duhet të kenë verifikimin me dy hapa */
  requireTwoFactor: boolean('require_two_factor').notNull().default(false),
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
  /** Data nga e cila biznesi është në TVSH; bosh = që nga fillimi. Dokumentet para saj trajtohen pa TVSH. */
  vatRegisteredFrom: date('vat_registered_from'),
  /** Forma juridike: bi (biznes individual), shpk, sha, op (ortakëri), other */
  legalForm: text('legal_form'),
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

/**
 * Viti i mbyllur: rezultati (të hyrat − shpenzimet) kalon në 3200 me regjistrimin `closing` më 31.12
 * dhe të 12 muajt mbyllen. Rihapja bën storno dhe e fshin rreshtin.
 */
export const fiscalYears = pgTable('fiscal_years', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  /** Mungon kur viti nuk kishte të hyra apo shpenzime */
  closingEntryId: uuid('closing_entry_id').references((): AnyPgColumn => journalEntries.id),
  result: numeric('result', { precision: 18, scale: 2 }).notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
  closedBy: uuid('closed_by').notNull().references(() => users.id),
}, (t) => [uniqueIndex('fiscal_years_uq').on(t.businessId, t.year)]);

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
  /** Projekti / qendra e kostos: raporti i projektit lexon vetëm këto rreshta */
  projectId: uuid('project_id').references((): AnyPgColumn => projects.id),
}, (t) => [
  index('journal_lines_entry_idx').on(t.entryId),
  index('journal_lines_project_idx').on(t.projectId).where(sql`${t.projectId} is not null`),
  index('journal_lines_account_idx').on(t.businessId, t.accountId),
  check('journal_lines_amount_ck', sql`${t.debit} >= 0 and ${t.credit} >= 0 and (${t.debit} = 0) <> (${t.credit} = 0)`),
]);

export const auditLog = pgTable('audit_log', {
  seq: bigint('seq', { mode: 'number' }).notNull().default(0),
  prevHash: text('prev_hash').notNull().default(''),
  hash: text('hash').notNull().default(''),
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').references(() => businesses.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: uuid('entity_id'),
  data: jsonb('data'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('audit_log_chain_uq').on(t.businessId, t.seq), index('audit_log_business_idx').on(t.businessId, t.at)]);

// ---------- Faturat (shitje dhe blerje) ----------

export const invoiceKind = pgEnum('invoice_kind', ['sales', 'purchase']);
export const invoiceStatus = pgEnum('invoice_status', ['draft', 'issued', 'cancelled']);

/** Klientët dhe furnitorët e një biznesi. */
export const partners = pgTable('partners', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  nui: text('nui'),
  /** Numri personal (10 shifra) i personit fizik: për deklarimin e tatimit të mbajtur në burim (p.sh. qiradhënësi) */
  personalNumber: text('personal_number'),
  farmerType: text('farmer_type'),
  farmerNumber: text('farmer_number'),
  farmerTaxId: text('farmer_tax_id'),
  vatNumber: text('vat_number'),
  address: text('address'),
  city: text('city'),
  email: text('email'),
  phone: text('phone'),
  isCustomer: boolean('is_customer').notNull().default(true),
  isSupplier: boolean('is_supplier').notNull().default(false),
  /** Shteti (ISO 3166, dy shkronja). Jashtë Kosovës (XK): eksport ose shërbime jashtë në librin e shitjeve të EDI-së */
  country: text('country').notNull().default('XK'),
  createdAt: createdAt(),
}, (t) => [
  index('partners_business_idx').on(t.businessId, t.name),
  check('partners_farmer_profile', sql`(${t.farmerType} is null and ${t.farmerNumber} is null and ${t.farmerTaxId} is null)
    or (${t.farmerType} is not null and ${t.farmerType} in ('individual','business') and ${t.isSupplier})`),
  check('partners_country_ck', sql`${t.country} ~ '^[A-Z]{2}$'`),
]);

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  kind: invoiceKind('kind').notNull(),
  status: invoiceStatus('status').notNull().default('draft'),
  /**
   * Shitje: numri origjinal i importuar ose numri automatik në lëshim (p.sh. 2026-0001).
   * Blerje: numri i faturës së furnitorit, shkruhet nga përdoruesi.
   */
  number: text('number'),
  /** Numri rendor brenda vitit, vetëm për shitjet */
  sequence: integer('sequence'),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  issueDate: date('issue_date').notNull(),
  dueDate: date('due_date'),
  currency: text('currency').notNull().default('EUR'),
  notes: text('notes'),
  subtotal: numeric('subtotal', { precision: 18, scale: 2 }).notNull().default('0'),
  vatTotal: numeric('vat_total', { precision: 18, scale: 2 }).notNull().default('0'),
  total: numeric('total', { precision: 18, scale: 2 }).notNull().default('0'),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  issuedAt: timestamp('issued_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  /** Faturë e papaguar nga para fillimit, e hyrë me gjendjen fillestare: pa rreshta, nuk hyn në librat e TVSH-së */
  opening: boolean('opening').notNull().default(false),
  /** Magazina për rreshtat me artikuj */
  warehouseId: uuid('warehouse_id').references((): AnyPgColumn => warehouses.id),
  /** Tatimi i mbajtur në burim (vetëm blerje): kategoria (qira, interes...), norma në % dhe shuma mbi bazën neto */
  whtCategory: text('wht_category'),
  whtRate: numeric('wht_rate', { precision: 5, scale: 2 }),
  whtAmount: numeric('wht_amount', { precision: 18, scale: 2 }).notNull().default('0'),
  createdAt: createdAt(),
}, (t) => [
  index('invoices_list_idx').on(t.businessId, t.kind, t.issueDate),
  check('invoices_wht_ck', sql`(${t.whtCategory} is null) = (${t.whtRate} is null)
    and (${t.whtCategory} is null or (${t.kind} = 'purchase' and not ${t.opening} and ${t.whtRate} > 0 and ${t.whtRate} < 100))
    and ${t.whtAmount} = case when ${t.whtCategory} is null then 0 else round(${t.subtotal} * ${t.whtRate} / 100, 2) end
    and ${t.whtAmount} < greatest(${t.total}, 0.01)`),
  // Faturat hapëse të anuluara (gjendja fillestare e rihapur) lirojnë numrin për postimin e ri.
  uniqueIndex('invoices_sales_number_uq').on(t.businessId, t.number).where(sql`${t.kind} = 'sales' and not (${t.opening} and ${t.status} = 'cancelled')`),
  uniqueIndex('invoices_purchase_number_uq').on(t.businessId, t.partnerId, t.number).where(sql`${t.kind} = 'purchase' and ${t.status} <> 'cancelled'`),
  check('invoices_totals_ck', sql`${t.total} = ${t.subtotal} + ${t.vatTotal}`),
  check('invoices_due_ck', sql`${t.dueDate} is null or ${t.dueDate} >= ${t.issueDate}`),
]);

export const invoiceLines = pgTable('invoice_lines', {
  landed: boolean('landed').notNull().default(false),
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'cascade' }),
  lineNo: integer('line_no').notNull(),
  description: text('description').notNull(),
  /** Llogaria e të hyrave (shitje) ose e shpenzimit/asetit (blerje) */
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
  unit: text('unit'),
  unitPrice: numeric('unit_price', { precision: 18, scale: 4 }).notNull(),
  discountPercent: numeric('discount_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  vatRate: numeric('vat_rate', { precision: 5, scale: 2 }).notNull(),
  net: numeric('net', { precision: 18, scale: 2 }).notNull(),
  vat: numeric('vat', { precision: 18, scale: 2 }).notNull(),
  total: numeric('total', { precision: 18, scale: 2 }).notNull(),
  /** Artikulli i stokut (opsional): shitja nxjerr nga magazina, blerja fut në magazinë */
  itemId: uuid('item_id').references((): AnyPgColumn => items.id),
  /** Furnizim i liruar nga TVSH (pa të drejtë zbritjeje), ndryshe nga 0% (p.sh. eksporti). Vetëm me normë 0. */
  vatExempt: boolean('vat_exempt').notNull().default(false),
  /** Blerje: TVSH zbritet (1400) apo shkon në kosto. Vendoset përfundimisht në lëshim (pa TVSH në atë datë = jo). */
  vatDeductible: boolean('vat_deductible').notNull().default(true),
  /** Projekti / qendra e kostos (opsional): të hyrat ose kosto e rreshtit i ngarkohen projektit */
  projectId: uuid('project_id').references((): AnyPgColumn => projects.id),
}, (t) => [
  index('invoice_lines_invoice_idx').on(t.invoiceId),
  check('invoice_lines_exempt_ck', sql`not ${t.vatExempt} or ${t.vatRate} = 0`),
  check('invoice_lines_vat_rate_ck', sql`${t.vatRate} in (0, 8, 18)`),
  check('invoice_lines_qty_ck', sql`${t.quantity} > 0 and ${t.unitPrice} >= 0`),
  check('invoice_lines_discount_ck', sql`${t.discountPercent} between 0 and 100`),
  check('invoice_lines_total_ck', sql`${t.total} = ${t.net} + ${t.vat}`),
]);

// ---------- Importi: deklaratat doganore ----------

export const customsStatus = pgEnum('customs_status', ['posted', 'cancelled']);

/**
 * Deklarata doganore e importit. TVSH paguhet në doganë dhe zbritet në muajin e deklaratës.
 * Mallin e faturon furnitori i huaj (faturë blerjeje me TVSH 0%); këtu hyjnë TVSH, dogana dhe akciza.
 */
export const customsDeclarations = pgTable('customs_declarations', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  status: customsStatus('status').notNull().default('posted'),
  /** Numri i deklaratës doganore (DUD) */
  number: text('number').notNull(),
  date: date('date').notNull(),
  /** Fatura e furnitorit të huaj, nëse është regjistruar */
  purchaseInvoiceId: uuid('purchase_invoice_id').references(() => invoices.id),
  /** Vlera doganore e mallit: vetëm për informim, mallin e regjistron fatura e furnitorit */
  customsValue: numeric('customs_value', { precision: 18, scale: 2 }).notNull().default('0'),
  duty: numeric('duty', { precision: 18, scale: 2 }).notNull().default('0'),
  excise: numeric('excise', { precision: 18, scale: 2 }).notNull().default('0'),
  vatBase18: numeric('vat_base_18', { precision: 18, scale: 2 }).notNull().default('0'),
  vat18: numeric('vat_18', { precision: 18, scale: 2 }).notNull().default('0'),
  vatBase8: numeric('vat_base_8', { precision: 18, scale: 2 }).notNull().default('0'),
  vat8: numeric('vat_8', { precision: 18, scale: 2 }).notNull().default('0'),
  /** TVSH e importit zbritet vetëm kur biznesi është në TVSH në datën e deklaratës */
  vatDeductible: boolean('vat_deductible').notNull().default(true),
  /** Gjithsej e paguar në doganë: dogana + akciza + TVSH */
  total: numeric('total', { precision: 18, scale: 2 }).notNull(),
  /** Llogaria ku hyn dogana dhe akciza (zakonisht 1300 Stoqet) */
  costAccountId: uuid('cost_account_id').notNull().references(() => accounts.id),
  /** Nga paguhet: banka/arka, ose 2150 Detyrimet ndaj doganës */
  creditAccountId: uuid('credit_account_id').notNull().references(() => accounts.id),
  notes: text('notes'),
  journalEntryId: uuid('journal_entry_id').notNull().references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index('customs_declarations_date_idx').on(t.businessId, t.date),
  uniqueIndex('customs_declarations_number_uq').on(t.businessId, t.number).where(sql`${t.status} <> 'cancelled'`),
  check('customs_declarations_amounts_ck', sql`${t.customsValue} >= 0 and ${t.duty} >= 0 and ${t.excise} >= 0 and ${t.vatBase18} >= 0 and ${t.vat18} >= 0 and ${t.vatBase8} >= 0 and ${t.vat8} >= 0`),
  check('customs_declarations_total_ck', sql`${t.total} = ${t.duty} + ${t.excise} + ${t.vat18} + ${t.vat8} and ${t.total} > 0`),
]);

// ---------- Banka: llogaritë, ekstraktet, transaksionet, pagesat e faturave ----------

export const bankTxStatus = pgEnum('bank_tx_status', ['unmatched', 'matched', 'ignored']);

/** Llogari bankare e biznesit, e lidhur me një llogari analitike 11xx në planin kontabël. */
export const bankAccounts = pgTable('bank_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  iban: text('iban'),
  currency: text('currency').notNull().default('EUR'),
  ledgerAccountId: uuid('ledger_account_id').notNull().references(() => accounts.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('bank_accounts_ledger_uq').on(t.businessId, t.ledgerAccountId),
  uniqueIndex('bank_accounts_iban_uq').on(t.businessId, t.iban),
]);

export const bankImports = pgTable('bank_imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  bankAccountId: uuid('bank_account_id').notNull().references(() => bankAccounts.id),
  fileName: text('file_name'),
  format: text('format').notNull(),
  imported: integer('imported').notNull(),
  skipped: integer('skipped').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
});

export const bankTransactions = pgTable('bank_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  bankAccountId: uuid('bank_account_id').notNull().references(() => bankAccounts.id),
  importId: uuid('import_id').notNull().references(() => bankImports.id),
  date: date('date').notNull(),
  /** Pozitiv: hyrje në llogari. Negativ: dalje. */
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  description: text('description').notNull().default(''),
  counterparty: text('counterparty'),
  reference: text('reference'),
  /** Gjurmë e rreshtit për të mos e importuar dy herë */
  fingerprint: text('fingerprint').notNull(),
  status: bankTxStatus('status').notNull().default('unmatched'),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  note: text('note'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('bank_transactions_fingerprint_uq').on(t.bankAccountId, t.fingerprint),
  index('bank_transactions_list_idx').on(t.businessId, t.bankAccountId, t.date),
  check('bank_transactions_amount_ck', sql`${t.amount} <> 0`),
]);

export const bankConnectionStatus = pgEnum('bank_connection_status', ['active', 'paused', 'error']);

/**
 * Lidhja direkte me bankën (Open Banking / NextGenPSD2 ose sandbox): transaksionet merren vetë dhe hyjnë si importe
 * të zakonshme. Një lidhje për llogari bankare. `secret` (tokeni i qasjes) ruhet i enkriptuar.
 */
export const bankConnections = pgTable('bank_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  bankAccountId: uuid('bank_account_id').notNull().references(() => bankAccounts.id),
  provider: text('provider').notNull(),
  status: bankConnectionStatus('status').notNull().default('active'),
  /** Identifikuesi i llogarisë te banka (resourceId në PSD2) */
  externalAccountId: text('external_account_id').notNull(),
  consentId: text('consent_id'),
  secret: text('secret'),
  consentValidUntil: date('consent_valid_until'),
  /** Nga cila datë merren transaksionet në sinkronizimin e parë */
  syncFrom: date('sync_from').notNull(),
  lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
  lastSyncedTo: date('last_synced_to'),
  lastImported: integer('last_imported'),
  lastError: text('last_error'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('bank_connections_account_uq').on(t.bankAccountId),
]);

/** Pjesa e një transaksioni bankar që paguan një faturë (pagesë e pjesshme ose disa fatura me një pagesë). */
export const invoicePayments = pgTable('invoice_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  /** Pagesa vjen ose nga banka, ose nga arka (saktësisht njëra) */
  bankTransactionId: uuid('bank_transaction_id').references(() => bankTransactions.id, { onDelete: 'cascade' }),
  cashDocumentId: uuid('cash_document_id').references((): AnyPgColumn => cashDocuments.id),
  /** Ose nga nota e kreditit që ul borxhin e faturës origjinale (kompensim) */
  creditNoteId: uuid('credit_note_id').references((): AnyPgColumn => creditNotes.id),
  /** Ose tatimi i mbajtur në burim: pjesa e faturës që i paguhet ATK-së, jo furnitorit */
  withholding: boolean('withholding').notNull().default(false),
  /** amount settles the gross invoice balance. Cash/bank movement is amount less farmerTax. */
  farmerTax: numeric('farmer_tax', { precision: 18, scale: 2 }),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  date: date('date').notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('invoice_payments_invoice_idx').on(t.invoiceId),
  index('farmer_payment_period_idx').on(t.businessId, t.date).where(sql`${t.farmerTax} is not null`),
  check('farmer_tax_ck', sql`${t.farmerTax} is null or (not ${t.withholding} and ${t.creditNoteId} is null and ${t.farmerTax} = round(${t.amount} * 0.03, 2))`),
  index('invoice_payments_tx_idx').on(t.bankTransactionId),
  index('invoice_payments_cash_idx').on(t.cashDocumentId),
  check('invoice_payments_amount_ck', sql`${t.amount} > 0`),
  check('invoice_payments_source_ck', sql`num_nonnulls(${t.bankTransactionId}, ${t.cashDocumentId}, ${t.creditNoteId}) + ${t.withholding}::int = 1`),
  uniqueIndex('invoice_payments_credit_note_uq').on(t.creditNoteId),
  uniqueIndex('invoice_payments_withholding_uq').on(t.invoiceId).where(sql`${t.withholding}`),
]);

export const creditNoteStatus = pgEnum('credit_note_status', ['issued', 'cancelled']);

/**
 * Nota e kreditit (kthim malli ose zbritje pas faturës) për një faturë shitjeje të lëshuar.
 * Ul shitjen dhe TVSH-në e daljes në muajin e lëshimit të notës. Shuma ul borxhin e faturës (`applied`);
 * pjesa që e kalon borxhin e mbetur (fatura ishte paguar) i kthehet klientit (`refund`, llogaria 2120).
 */
export const creditNotes = pgTable('credit_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  status: creditNoteStatus('status').notNull().default('issued'),
  /** Shitje: nota jonë për blerësin. Blerje: nota e furnitorit për ne. Njëlloj si fatura origjinale. */
  kind: invoiceKind('kind').notNull().default('sales'),
  /** Shitje: NK-2026-0001 (seri e veçantë, pa boshllëqe brenda vitit). Blerje: numri i dokumentit të furnitorit. */
  number: text('number').notNull(),
  sequence: integer('sequence'),
  /**
   * Blerje: numri ynë i dokumentit të kthimit/zbritjes (KF-2026-0001), seri pa boshllëqe brenda vitit. Kur dokumentin e lëshon
   * vetë biznesi (p.sh. "Kthim malli te furnitori") pa notë nga furnitori, `number` = ky numër.
   */
  ownNumber: text('own_number'),
  ownSequence: integer('own_sequence'),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  issueDate: date('issue_date').notNull(),
  reason: text('reason').notNull(),
  /** Malli kthehet në magazinë (përndryshe vetëm zbritje çmimi) */
  returnGoods: boolean('return_goods').notNull().default(false),
  warehouseId: uuid('warehouse_id').references((): AnyPgColumn => warehouses.id),
  subtotal: numeric('subtotal', { precision: 18, scale: 2 }).notNull(),
  vatTotal: numeric('vat_total', { precision: 18, scale: 2 }).notNull(),
  total: numeric('total', { precision: 18, scale: 2 }).notNull(),
  applied: numeric('applied', { precision: 18, scale: 2 }).notNull(),
  refund: numeric('refund', { precision: 18, scale: 2 }).notNull(),
  journalEntryId: uuid('journal_entry_id').notNull().references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('credit_notes_number_uq').on(t.businessId, t.number).where(sql`${t.kind} = 'sales'`),
  uniqueIndex('credit_notes_purchase_number_uq').on(t.businessId, t.partnerId, t.number).where(sql`${t.kind} = 'purchase' and ${t.status} <> 'cancelled'`),
  uniqueIndex('credit_notes_own_number_uq').on(t.businessId, t.ownNumber).where(sql`${t.ownNumber} is not null`),
  index('credit_notes_invoice_idx').on(t.invoiceId),
  index('credit_notes_list_idx').on(t.businessId, t.issueDate),
  check('credit_notes_totals_ck', sql`${t.total} = ${t.subtotal} + ${t.vatTotal} and ${t.total} > 0`),
  check('credit_notes_split_ck', sql`${t.applied} >= 0 and ${t.refund} >= 0 and ${t.applied} + ${t.refund} = ${t.total}`),
]);

export const creditNoteLines = pgTable('credit_note_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  creditNoteId: uuid('credit_note_id').notNull().references(() => creditNotes.id),
  /** Rreshti i faturës origjinale: llogaria, TVSH, artikulli dhe zbritja merren prej tij */
  invoiceLineId: uuid('invoice_line_id').notNull().references(() => invoiceLines.id),
  lineNo: integer('line_no').notNull(),
  description: text('description').notNull(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  itemId: uuid('item_id').references((): AnyPgColumn => items.id),
  quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
  unitPrice: numeric('unit_price', { precision: 18, scale: 4 }).notNull(),
  discountPercent: numeric('discount_percent', { precision: 5, scale: 2 }).notNull(),
  /** Rabati ekstra mbi çmimin pas zbritjes së faturës (p.sh. 3% te kthimi i mallit); 0 kur s'ka */
  extraDiscountPercent: numeric('extra_discount_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  vatRate: numeric('vat_rate', { precision: 5, scale: 2 }).notNull(),
  net: numeric('net', { precision: 18, scale: 2 }).notNull(),
  vat: numeric('vat', { precision: 18, scale: 2 }).notNull(),
  total: numeric('total', { precision: 18, scale: 2 }).notNull(),
  /** Merren nga rreshti i faturës */
  vatExempt: boolean('vat_exempt').notNull().default(false),
  vatDeductible: boolean('vat_deductible').notNull().default(true),
}, (t) => [
  index('credit_note_lines_note_idx').on(t.creditNoteId),
  index('credit_note_lines_invoice_line_idx').on(t.invoiceLineId),
  check('credit_note_lines_amounts_ck', sql`${t.quantity} > 0 and ${t.net} > 0 and ${t.total} = ${t.net} + ${t.vat}`),
  check('credit_note_lines_extra_discount_ck', sql`${t.extraDiscountPercent} >= 0 and ${t.extraDiscountPercent} < 100`),
]);

export const openingStatus = pgEnum('opening_status', ['draft', 'posted']);

/**
 * Gjendja fillestare e biznesit kur fillon të punojë në Klemora: saldot e llogarive dhe faturat e papaguara.
 * Si draft ruhet këtu (jsonb); postimi krijon regjistrimin kontabël dhe faturat hapëse.
 */
export const openingBalances = pgTable('opening_balances', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  date: date('date').notNull(),
  status: openingStatus('status').notNull().default('draft'),
  /** [{ accountId, debit, credit }] pa 1200 dhe 2100, që dalin nga faturat */
  lines: jsonb('lines').notNull().default(sql`'[]'::jsonb`),
  /** [{ kind, partnerId, number, issueDate, dueDate, amount }] */
  invoices: jsonb('invoices').notNull().default(sql`'[]'::jsonb`),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  updatedBy: uuid('updated_by').notNull().references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('opening_balances_business_uq').on(t.businessId),
]);

/** Arka: e para lidhet me 1100, të tjerat me 1101–1109. */
export const cashRegisters = pgTable('cash_registers', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  ledgerAccountId: uuid('ledger_account_id').notNull().references(() => accounts.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('cash_registers_ledger_uq').on(t.ledgerAccountId),
]);

export const cashDocKind = pgEnum('cash_doc_kind', ['receipt', 'payment']);
export const cashDocStatus = pgEnum('cash_doc_status', ['posted', 'cancelled']);

/** Mandat arkëtimi (MA) ose mandat pagese (MP): postohet menjëherë, anulohet me storno. */
export const cashDocuments = pgTable('cash_documents', {
  farmerRequestId: uuid('farmer_request_id'),
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  cashRegisterId: uuid('cash_register_id').notNull().references(() => cashRegisters.id),
  kind: cashDocKind('kind').notNull(),
  status: cashDocStatus('status').notNull().default('posted'),
  /** MA-2026-0001 / MP-2026-0001, i dhënë nga baza për çdo arkë */
  number: text('number'),
  sequence: integer('sequence'),
  date: date('date').notNull(),
  partnerId: uuid('partner_id').references(() => partners.id),
  /** Kush i dorëzoi / mori paratë */
  person: text('person'),
  description: text('description').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  journalEntryId: uuid('journal_entry_id').notNull().references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('cash_documents_number_uq').on(t.cashRegisterId, t.number),
  uniqueIndex('farmer_request_uq').on(t.businessId, t.farmerRequestId).where(sql`${t.farmerRequestId} is not null`),
  index('cash_documents_list_idx').on(t.businessId, t.cashRegisterId, t.date),
  check('cash_documents_amount_ck', sql`${t.amount} > 0`),
]);

// ---------- Fiskalizimi (SEF): pajisjet dhe kuponët fiskalë ----------

/** simulation: pa lidhje me ATK (demo dhe teste); test: fiskalizimi-test.atk-ks.org; production: fiskalizimi.atk-ks.org */
export const fiscalEnv = pgEnum('fiscal_env', ['simulation', 'test', 'production']);
export const fiscalCouponType = pgEnum('fiscal_coupon_type', ['sale', 'cancel', 'return']);
/** pending: i nënshkruar, pret dërgimin (p.sh. pa internet); sent: ATK e pranoi; rejected: ATK e refuzoi */
export const fiscalCouponStatus = pgEnum('fiscal_coupon_status', ['pending', 'sent', 'rejected']);

export const fiscalSettings = pgTable('fiscal_settings', {
  businessId: uuid('business_id').primaryKey().references(() => businesses.id, { onDelete: 'cascade' }),
  environment: fiscalEnv('environment').notNull().default('simulation'),
  /** Numri i fiskalizimit nga EDI */
  fiscalizationNo: text('fiscalization_no'),
  /** ID e aplikacionit që jep ATK pas certifikimit të SEF-it */
  applicationId: bigint('application_id', { mode: 'bigint' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Pika e shitjes (POS): çdo pajisje ka çelësin dhe certifikatën e vet nga ATK. */
export const fiscalDevices = pgTable('fiscal_devices', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  environment: fiscalEnv('environment').notNull(),
  branchId: integer('branch_id').notNull(),
  posId: integer('pos_id').notNull(),
  location: text('location').notNull(),
  /** Paratë në dorë hyjnë në këtë arkë */
  cashRegisterId: uuid('cash_register_id').notNull().references(() => cashRegisters.id),
  /** Llogaria e të hyrave për shitjet me kupon */
  revenueAccountId: uuid('revenue_account_id').notNull().references(() => accounts.id),
  active: boolean('active').notNull().default(true),
  privateKeyEnc: text('private_key_enc').notNull(),
  publicKeyPem: text('public_key_pem').notNull(),
  certificatePem: text('certificate_pem'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('fiscal_devices_pos_uq').on(t.businessId, t.environment, t.branchId, t.posId).where(sql`${t.active}`),
  check('fiscal_devices_ids_ck', sql`${t.branchId} > 0 and ${t.posId} > 0`),
]);

export const fiscalCoupons = pgTable('fiscal_coupons', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').notNull().references(() => fiscalDevices.id),
  /** CouponId i ATK: unik për biznesin dhe mjedisin, me radhë */
  couponNo: bigint('coupon_no', { mode: 'number' }).notNull(),
  type: fiscalCouponType('type').notNull(),
  /** Kuponi i anulimit tregon kuponin origjinal */
  referenceId: uuid('reference_id').references((): AnyPgColumn => fiscalCoupons.id),
  environment: fiscalEnv('environment').notNull(),
  verificationNo: text('verification_no').notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  /** Data në Kosovë (Europe/Belgrade): për librin kryesor dhe librin e shitjeve */
  date: date('date').notNull(),
  operator: text('operator').notNull(),
  receiptHeader: jsonb('receipt_header').$type<{ name: string; nui: string | null; address: string | null; municipality: string | null; vatNumber: string | null; location: string; branchId: number; posId: number }>(),
  cancellationReason: text('cancellation_reason'),
  total: numeric('total', { precision: 18, scale: 2 }).notNull(),
  totalTax: numeric('total_tax', { precision: 18, scale: 2 }).notNull(),
  totalNoTax: numeric('total_no_tax', { precision: 18, scale: 2 }).notNull(),
  /** Zbritja gjithsej (shuma e zbritjeve të rreshtave), te ATK si TotalDiscount */
  totalDiscount: numeric('total_discount', { precision: 18, scale: 2 }).notNull().default('0'),
  /** [{ tax, letter, gross, net, vat }] në cent */
  taxGroups: jsonb('tax_groups').notNull(),
  /** [{ kind, amount }] */
  payments: jsonb('payments').notNull(),
  /** Protobuf PosCoupon në Base64 dhe nënshkrimi i tij: saktësisht çfarë dërgohet te ATK */
  detailsB64: text('details_b64').notNull(),
  signature: text('signature').notNull(),
  /** Teksti i kodit QR: CitizenCoupon në Base64 | nënshkrimi */
  qrCode: text('qr_code').notNull(),
  status: fiscalCouponStatus('status').notNull().default('pending'),
  transactionNo: text('transaction_no'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  journalEntryId: uuid('journal_entry_id').notNull().references(() => journalEntries.id),
  /** ID e shitjes nga arka (shfletuesi): i njëjti ID nuk lëshon dy kuponë, edhe kur përgjigjja humbet në rrugë */
  clientId: uuid('client_id'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('fiscal_coupons_no_uq').on(t.businessId, t.environment, t.couponNo),
  index('fiscal_receipt_day_idx').on(t.businessId, t.deviceId, t.date, t.couponNo),
  uniqueIndex('fiscal_coupons_client_uq').on(t.businessId, t.clientId),
  uniqueIndex('fiscal_coupons_cancel_uq').on(t.referenceId).where(sql`${t.type} = 'cancel'`),
  index('fiscal_coupons_reference_idx').on(t.referenceId),
  index('fiscal_coupons_list_idx').on(t.businessId, t.date),
  index('fiscal_coupons_pending_idx').on(t.businessId, t.status),
  check('fiscal_coupons_ref_ck', sql`(${t.type}::text in ('cancel', 'return')) = (${t.referenceId} is not null)`),
  check('fiscal_coupons_totals_ck', sql`${t.total} = ${t.totalTax} + ${t.totalNoTax} and ${t.total} > 0`),
  check('fiscal_coupons_discount_ck', sql`${t.totalDiscount} >= 0`),
]);

export const fiscalCouponItems = pgTable('fiscal_coupon_items', {
  categoryId: integer('category_id').notNull().default(1),
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  couponId: uuid('coupon_id').notNull().references(() => fiscalCoupons.id),
  lineNo: integer('line_no').notNull(),
  name: text('name').notNull(),
  unit: text('unit').notNull(),
  quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
  /** Çmimi për njësi me TVSH, në €0.0001 si te ATK */
  unitPrice: numeric('unit_price', { precision: 18, scale: 4 }).notNull(),
  total: numeric('total', { precision: 18, scale: 2 }).notNull(),
  /** exempt | 0 | 8 | 18 */
  tax: text('tax').notNull(),
  itemId: uuid('item_id').references((): AnyPgColumn => items.id),
  /** Zbritja në rresht: përqindja dhe shuma (vlera = sasia × çmimi − zbritja) */
  discountPercent: numeric('discount_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  discount: numeric('discount', { precision: 18, scale: 2 }).notNull().default('0'),
  /** Te kuponi i kthimit: rreshti i kuponit të shitjes që kthehet */
  sourceItemId: uuid('source_item_id').references((): AnyPgColumn => fiscalCouponItems.id),
}, (t) => [
  index('fiscal_coupon_items_coupon_idx').on(t.couponId),
  index('fiscal_coupon_items_source_idx').on(t.sourceItemId),
  check('fiscal_coupon_items_tax_ck', sql`${t.tax} in ('exempt', '0', '8', '18')`),
  check('fiscal_coupon_items_qty_ck', sql`${t.quantity} > 0 and ${t.unitPrice} >= 0 and ${t.total} > 0`),
  check('fiscal_coupon_items_discount_ck', sql`${t.discountPercent} >= 0 and ${t.discountPercent} < 100 and ${t.discount} >= 0`),
]);

// ---------- Pagat ----------

/** Punonjësi. Numri personal (10 shifra) është unik në biznes; punonjësi me paga nuk fshihet, por largohet me datë. */
export const employees = pgTable('employees', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  personalNo: text('personal_no').notNull(),
  position: text('position'),
  startDate: date('start_date').notNull(),
  endDate: date('end_date'),
  /** Punëdhënësi primar: shkallët 0/8/10%; sekondar: 10% e sheshtë */
  primaryEmployer: boolean('primary_employer').notNull().default(true),
  grossSalary: numeric('gross_salary', { precision: 18, scale: 2 }).notNull(),
  iban: text('iban'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('employees_personal_no_uq').on(t.businessId, t.personalNo),
  check('employees_personal_no_ck', sql`${t.personalNo} ~ '^[0-9]{10}$'`),
  check('employees_gross_ck', sql`${t.grossSalary} >= 0`),
  check('employees_dates_ck', sql`${t.endDate} is null or ${t.endDate} >= ${t.startDate}`),
]);

export const payrollStatus = pgEnum('payroll_status', ['posted', 'cancelled']);

/** Listëpagesa mujore: postohet menjëherë (regjistrimi në ditën e fundit të muajit), anulohet me storno. */
export const payrollRuns = pgTable('payroll_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  month: integer('month').notNull(),
  payDate: date('pay_date').notNull(),
  status: payrollStatus('status').notNull().default('posted'),
  /** Rregullat tatimore të zbatuara (data e fillimit të tyre) */
  rulesFrom: date('rules_from').notNull(),
  employeeCount: integer('employee_count').notNull(),
  gross: numeric('gross', { precision: 18, scale: 2 }).notNull(),
  pensionEmployee: numeric('pension_employee', { precision: 18, scale: 2 }).notNull(),
  pensionEmployer: numeric('pension_employer', { precision: 18, scale: 2 }).notNull(),
  tax: numeric('tax', { precision: 18, scale: 2 }).notNull(),
  net: numeric('net', { precision: 18, scale: 2 }).notNull(),
  journalEntryId: uuid('journal_entry_id').notNull().references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('payroll_runs_month_uq').on(t.businessId, t.year, t.month).where(sql`${t.status} = 'posted'`),
  check('payroll_runs_month_ck', sql`${t.month} between 1 and 12`),
  check('payroll_runs_totals_ck', sql`${t.net} = ${t.gross} - ${t.pensionEmployee} - ${t.tax} and ${t.net} >= 0 and ${t.pensionEmployer} >= 0`),
]);

export const payrollLines = pgTable('payroll_lines', {
  hrDetail: jsonb('hr_detail'),
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  runId: uuid('run_id').notNull().references(() => payrollRuns.id),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  lineNo: integer('line_no').notNull(),
  /** Kopje e të dhënave të punonjësit në kohën e pagës */
  employeeName: text('employee_name').notNull(),
  personalNo: text('personal_no').notNull(),
  primaryEmployer: boolean('primary_employer').notNull(),
  gross: numeric('gross', { precision: 18, scale: 2 }).notNull(),
  pensionEmployee: numeric('pension_employee', { precision: 18, scale: 2 }).notNull(),
  pensionEmployer: numeric('pension_employer', { precision: 18, scale: 2 }).notNull(),
  taxable: numeric('taxable', { precision: 18, scale: 2 }).notNull(),
  tax: numeric('tax', { precision: 18, scale: 2 }).notNull(),
  net: numeric('net', { precision: 18, scale: 2 }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('payroll_lines_employee_uq').on(t.runId, t.employeeId),
  check('payroll_lines_math_ck', sql`${t.gross} > 0 and ${t.pensionEmployee} >= 0 and ${t.pensionEmployer} >= 0 and ${t.tax} >= 0
    and ${t.taxable} = ${t.gross} - ${t.pensionEmployee} and ${t.net} = ${t.taxable} - ${t.tax} and ${t.net} >= 0`),
]);

// ---------- Inventari ----------

export const warehouses = pgTable('warehouses', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** Magazina ku shkojnë shitjet nga arka fiskale dhe faturat pa magazinë të zgjedhur */
  isDefault: boolean('is_default').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('warehouses_name_uq').on(t.businessId, t.name),
  uniqueIndex('warehouses_default_uq').on(t.businessId).where(sql`${t.isDefault}`),
]);

/** Artikulli i stokut. Çmimi i shitjes përfshin TVSH-në (si në pakicë); kosto mbahet nga lëvizjet. */
/** stock: artikull me gjendje në magazinë; recipe: pjatë/produkt pa stok, në shitje dalin përbërësit e recetës */
export const itemKind = pgEnum('item_kind', ['stock', 'recipe']);

export const items = pgTable('items', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  barcode: text('barcode'),
  name: text('name').notNull(),
  unit: text('unit').notNull().default('copë'),
  vatRate: numeric('vat_rate', { precision: 5, scale: 2 }).notNull().default('18'),
  minQuantity: numeric('min_quantity', { precision: 18, scale: 3 }),
  salePrice: numeric('sale_price', { precision: 18, scale: 4 }).notNull().default('0'),
  stockAccountId: uuid('stock_account_id').notNull().references(() => accounts.id),
  revenueAccountId: uuid('revenue_account_id').notNull().references(() => accounts.id),
  kind: itemKind('kind').notNull().default('stock'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('items_code_uq').on(t.businessId, t.code),
  uniqueIndex('items_barcode_uq').on(t.businessId, t.barcode),
  check('items_min_quantity_ck', sql`${t.minQuantity} >= 0`),
  check('items_vat_ck', sql`${t.vatRate} in (0, 8, 18)`),
  check('items_price_ck', sql`${t.salePrice} >= 0`),
]);

export const stockDocKind = pgEnum('stock_doc_kind', ['receipt', 'issue', 'transfer', 'count', 'sale', 'purchase', 'pos', 'sale_return', 'purchase_return', 'pos_return', 'production']);

/**
 * Receta (restorant) ose norma e prodhimit (fabrikë): sasia e përbërësit për 1 njësi të artikullit.
 * Përbërësit janë gjithmonë artikuj me stok.
 */
export const itemComponents = pgTable('item_components', {
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').notNull().references(() => items.id, { onDelete: 'cascade' }),
  componentId: uuid('component_id').notNull().references(() => items.id),
  lineNo: integer('line_no').notNull(),
  quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
}, (t) => [
  primaryKey({ columns: [t.itemId, t.componentId] }),
  index('item_components_component_idx').on(t.componentId),
  check('item_components_qty_ck', sql`${t.quantity} > 0`),
  check('item_components_self_ck', sql`${t.itemId} <> ${t.componentId}`),
]);
export const stockDocStatus = pgEnum('stock_doc_status', ['posted', 'cancelled']);

/**
 * Dokumenti i magazinës (MG-2026-0001). Hyrje, dalje, transferim dhe inventarizim bëhen me dorë;
 * shitja, blerja dhe arka fiskale krijohen nga fatura ose kuponi. Anulohet me lëvizje të kundërta.
 */
export const stockDocuments = pgTable('stock_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  kind: stockDocKind('kind').notNull(),
  status: stockDocStatus('status').notNull().default('posted'),
  number: text('number').notNull(),
  date: date('date').notNull(),
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  toWarehouseId: uuid('to_warehouse_id').references(() => warehouses.id),
  description: text('description').notNull(),
  /** Llogaria kundërparti për hyrje/dalje me dorë (p.sh. 3100, 5900) */
  counterpartAccountId: uuid('counterpart_account_id').references(() => accounts.id),
  invoiceId: uuid('invoice_id').references(() => invoices.id),
  couponId: uuid('coupon_id').references(() => fiscalCoupons.id),
  /** Kthimi i mallit me notë krediti (nga blerësi ose te furnitori) */
  creditNoteId: uuid('credit_note_id').references(() => creditNotes.id),
  /** Dalja e materialit për një projekt (p.sh. kantier): kosto i ngarkohet projektit */
  projectId: uuid('project_id').references((): AnyPgColumn => projects.id),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  cancelDate: date('cancel_date'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('stock_documents_number_uq').on(t.businessId, t.number),
  uniqueIndex('stock_documents_invoice_uq').on(t.invoiceId),
  uniqueIndex('stock_documents_coupon_uq').on(t.couponId),
  uniqueIndex('stock_documents_credit_note_uq').on(t.creditNoteId),
  index('stock_documents_list_idx').on(t.businessId, t.date),
  check('stock_documents_transfer_ck', sql`(${t.kind} = 'transfer') = (${t.toWarehouseId} is not null) and ${t.toWarehouseId} is distinct from ${t.warehouseId}`),
]);

/**
 * Lëvizja: sasia dhe vlera me shenjë (+ hyrje, − dalje). Rendi i postimit (`seq`) përcakton koston mesatare;
 * gjendja e artikullit = shuma e lëvizjeve, kështu vlera e stokut përputhet gjithmonë me llogaritë 13xx.
 */
export const stockMovements = pgTable('stock_movements', {
  id: uuid('id').primaryKey().defaultRandom(),
  seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  documentId: uuid('document_id').notNull().references(() => stockDocuments.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  date: date('date').notNull(),
  quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
  value: numeric('value', { precision: 18, scale: 2 }).notNull(),
  /** Lëvizje e anulimit të dokumentit */
  reversal: boolean('reversal').notNull().default(false),
  /** Përbërësi doli për shitjen e kësaj recete (pjate): kosto i takon recetës në analitikë */
  soldItemId: uuid('sold_item_id').references((): AnyPgColumn => items.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('stock_movements_seq_uq').on(t.seq),
  index('stock_movements_item_idx').on(t.itemId, t.warehouseId, t.date),
  index('stock_movements_doc_idx').on(t.documentId),
  check('stock_movements_sign_ck', sql`${t.quantity} <> 0 and (${t.value} = 0 or sign(${t.value}) = sign(${t.quantity}))`),
]);

// ---------- Email-et: kujtesat për pagesë dhe njoftimet për afatet ----------

/** Kujtesat automatike për faturat e papaguara: ditët pas afatit kur dërgohen. */
export const reminderSettings = pgTable('reminder_settings', {
  businessId: uuid('business_id').primaryKey().references(() => businesses.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  /** P.sh. {3,15,30}: kujtesa e parë 3 ditë pas afatit, e dyta pas 15, e treta pas 30 */
  steps: integer('steps').array().notNull().default(sql`'{3,15,30}'::integer[]`),
  /** Ku përgjigjet klienti (email-i i biznesit ose i kontabilistit) */
  replyTo: text('reply_to'),
  /** Teksti hyrës; mungon: teksti i paracaktuar */
  message: text('message'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check('reminder_settings_steps_ck', sql`cardinality(${t.steps}) between 1 and 6 and 0 < all(${t.steps}) and 366 > all(${t.steps})`)]);

export const emailKind = pgEnum('email_kind', ['invoice_reminder', 'deadline_digest', 'invoice', 'credit_note', 'document_request']);
/** logged: pa SMTP (zhvillim), mesazhi vetëm u regjistrua */
export const emailStatus = pgEnum('email_status', ['pending', 'sent', 'logged', 'failed']);

/** Çdo email që del: përmbajtja nuk ndryshon, vetëm statusi i dërgimit. */
export const emailOutbox = pgTable('email_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Email-et e një biznesi (kujtesat); null për njoftimet e përdoruesit */
  businessId: uuid('business_id').references(() => businesses.id, { onDelete: 'cascade' }),
  /** Marrësi kur është përdorues i aplikacionit (njoftimet për afatet) */
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  kind: emailKind('kind').notNull(),
  to: text('to').notNull(),
  replyTo: text('reply_to'),
  subject: text('subject').notNull(),
  text: text('text').notNull(),
  html: text('html').notNull(),
  status: emailStatus('status').notNull().default('pending'),
  error: text('error'),
  messageId: text('message_id'),
  /** Kush e dërgoi me dorë; null: automatikisht */
  createdBy: uuid('created_by').references(() => users.id),
  /** P.sh. "digest:<përdoruesi>:<data>": i njëjti njoftim nuk dërgohet dy herë */
  dedupeKey: text('dedupe_key'),
  /** Fatura që u dërgua si PDF bashkëngjitur (kind = 'invoice') */
  invoiceId: uuid('invoice_id').references(() => invoices.id),
  /** Nota e kreditit / kthimi që u dërgua si PDF (kind = 'credit_note') */
  creditNoteId: uuid('credit_note_id').references((): AnyPgColumn => creditNotes.id),
  createdAt: createdAt(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
}, (t) => [
  index('email_outbox_business_idx').on(t.businessId, t.createdAt),
  uniqueIndex('email_outbox_dedupe_uq').on(t.dedupeKey),
  check('email_outbox_owner_ck', sql`${t.businessId} is not null or ${t.userId} is not null`),
]);

/** Cilat fatura u kujtuan, me cilin email dhe në cilin hap (0 = me dorë). */
export const invoiceReminders = pgTable('invoice_reminders', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  emailId: uuid('email_id').notNull().references(() => emailOutbox.id),
  step: integer('step').notNull(),
  /** Data (në Kosovë) kur u dërgua: prej saj numërohen ditët deri te kujtesa tjetër */
  date: date('date').notNull(),
  /** Mbetja dhe ditët e vonesës kur u dërgua */
  remaining: numeric('remaining', { precision: 18, scale: 2 }).notNull(),
  daysOverdue: integer('days_overdue').notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('invoice_reminders_invoice_idx').on(t.invoiceId),
  uniqueIndex('invoice_reminders_step_uq').on(t.invoiceId, t.step).where(sql`${t.step} > 0`),
  check('invoice_reminders_step_ck', sql`${t.step} >= 0`),
]);

/** Parapëlqimet e përdoruesit për njoftimet me email. */
export const userSettings = pgTable('user_settings', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  deadlineDigest: boolean('deadline_digest').notNull().default(true),
  /** Ditët para afatit kur vjen njoftimi me email (0 = dita e afatit) */
  digestDays: integer('digest_days').array().notNull().default(sql`'{5,2,0}'::int[]`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Ftesat për përdoruesit e biznesit ----------

/**
 * Ftesë me email për t'u bashkuar me një biznes me një rol. Lidhja mban një token të rastësishëm;
 * në bazë ruhet vetëm hash-i i tij. Pranohet vetëm nga përdoruesi me të njëjtin email.
 */
export const invitations = pgTable('invitations', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  roleKey: text('role_key').notNull().references(() => roles.key),
  tokenHash: text('token_hash').notNull(),
  invitedBy: uuid('invited_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  acceptedBy: uuid('accepted_by').references(() => users.id),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (t) => [
  uniqueIndex('invitations_token_uq').on(t.tokenHash),
  uniqueIndex('invitations_pending_uq').on(t.businessId, sql`lower(${t.email})`).where(sql`${t.acceptedAt} is null and ${t.revokedAt} is null`),
  index('invitations_business_idx').on(t.businessId, t.createdAt),
]);

// ---------- Asetet fikse ----------

export const assetStatus = pgEnum('asset_status', ['active', 'disposed']);

/**
 * Aseti fiks: amortizim linear mujor. Kosto hyn në llogarinë 16xx nga fatura e blerjes, importi ose gjendja fillestare;
 * regjistri e ndjek atë dhe poston amortizimin (Dr 5500 / Cr 1690) dhe nxjerrjen nga përdorimi.
 */
export const fixedAssets = pgTable('fixed_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  number: integer('number').notNull(),
  name: text('name').notNull(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  acquisitionDate: date('acquisition_date').notNull(),
  cost: numeric('cost', { precision: 18, scale: 2 }).notNull(),
  salvage: numeric('salvage', { precision: 18, scale: 2 }).notNull().default('0'),
  /** Muajt e mbetur të amortizimit nga muaji i fillimit */
  lifeMonths: integer('life_months').notNull(),
  /** Dita e parë e muajit të parë që amortizohet */
  depreciationStart: date('depreciation_start').notNull(),
  /** Amortizimi i akumuluar para regjistrit (asetet e sjella me gjendjen fillestare) */
  openingAccumulated: numeric('opening_accumulated', { precision: 18, scale: 2 }).notNull().default('0'),
  taxCategory: text('tax_category').notNull(),
  /** Norma vjetore e amortizimit tatimor në %, e ndryshueshme */
  taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull(),
  notes: text('notes'),
  status: assetStatus('status').notNull().default('active'),
  disposedAt: date('disposed_at'),
  disposalEntryId: uuid('disposal_entry_id').references(() => journalEntries.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('fixed_assets_number_uq').on(t.businessId, t.number),
  check('fixed_assets_amounts_ck', sql`${t.cost} > 0 and ${t.salvage} >= 0 and ${t.openingAccumulated} >= 0
    and ${t.salvage} + ${t.openingAccumulated} <= ${t.cost}`),
  check('fixed_assets_life_ck', sql`${t.lifeMonths} between 1 and 1200`),
  check('fixed_assets_start_ck', sql`extract(day from ${t.depreciationStart}) = 1`),
  check('fixed_assets_tax_rate_ck', sql`${t.taxRate} between 0 and 100`),
  check('fixed_assets_disposal_ck', sql`(${t.status} = 'active') = (${t.disposedAt} is null and ${t.disposalEntryId} is null)`),
]);

/** Amortizimi mujor i të gjitha aseteve: një regjistrim në ditën e fundit të muajit; anulohet me storno. */
export const depreciationRuns = pgTable('depreciation_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  month: integer('month').notNull(),
  status: payrollStatus('status').notNull().default('posted'),
  total: numeric('total', { precision: 18, scale: 2 }).notNull(),
  journalEntryId: uuid('journal_entry_id').notNull().references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('depreciation_runs_month_uq').on(t.businessId, t.year, t.month).where(sql`${t.status} = 'posted'`),
  check('depreciation_runs_month_ck', sql`${t.month} between 1 and 12`),
  check('depreciation_runs_total_ck', sql`${t.total} > 0`),
]);

/** Amortizimi i një aseti për muajt [from_month, to_month]: nga një amortizim mujor ose nga nxjerrja nga përdorimi. */
export const depreciationLines = pgTable('depreciation_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  assetId: uuid('asset_id').notNull().references(() => fixedAssets.id),
  runId: uuid('run_id').references(() => depreciationRuns.id),
  /** Regjistrimi i nxjerrjes nga përdorimi, kur amortizimi i fundit postohet bashkë me të */
  disposalEntryId: uuid('disposal_entry_id').references(() => journalEntries.id),
  fromMonth: date('from_month').notNull(),
  toMonth: date('to_month').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('depreciation_lines_asset_idx').on(t.assetId),
  uniqueIndex('depreciation_lines_run_uq').on(t.runId, t.assetId),
  check('depreciation_lines_source_ck', sql`(${t.runId} is null) <> (${t.disposalEntryId} is null)`),
  check('depreciation_lines_months_ck', sql`${t.fromMonth} <= ${t.toMonth} and extract(day from ${t.fromMonth}) = 1 and extract(day from ${t.toMonth}) = 1`),
  check('depreciation_lines_amount_ck', sql`${t.amount} > 0`),
]);

// ---------- Parapagimet tremujore të tatimit në të ardhura ----------

/** Regjimi i tatimit në të ardhura dhe mënyra e llogaritjes së kësteve për një vit (mund të ndryshojë nga viti në vit). */
export const incomeTaxYears = pgTable('income_tax_years', {
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  regime: text('regime').notNull(),
  method: text('method').notNull(),
  /** Tatimi i vitit të kaluar sipas deklaratës vjetore; kur mungon, vlerësohet nga libri kryesor */
  priorYearTax: numeric('prior_year_tax', { precision: 18, scale: 2 }),
  updatedBy: uuid('updated_by').notNull().references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.businessId, t.year] }),
  check('income_tax_years_regime_ck', sql`${t.regime} in ('corporate', 'personal', 'gross_trade', 'gross_services', 'exempt')`),
  check('income_tax_years_method_ck', sql`${t.method} in ('prior_year', 'actual')`),
  check('income_tax_years_prior_ck', sql`${t.priorYearTax} is null or ${t.priorYearTax} >= 0`),
]);

export const prepaymentStatus = pgEnum('prepayment_status', ['posted', 'cancelled']);

/** Deklarata e kështit tremujor: Dt 1510 parapagimi / Kr 2400 detyrimi ndaj ATK-së, në ditën e fundit të tremujorit. */
export const taxPrepayments = pgTable('tax_prepayments', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  quarter: integer('quarter').notNull(),
  regime: text('regime').notNull(),
  method: text('method'),
  /** Baza: të ardhurat bruto të tremujorit, fitimi deri në fund të tremujorit, ose tatimi i vitit të kaluar */
  base: numeric('base', { precision: 18, scale: 2 }).notNull(),
  /** Shuma e llogaritur nga aplikacioni */
  computed: numeric('computed', { precision: 18, scale: 2 }).notNull(),
  /** Shuma e deklaruar (mund të ndryshojë nga e llogaritura, p.sh. me vlerësimin e kontabilistit) */
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  due: date('due').notNull(),
  note: text('note'),
  status: prepaymentStatus('status').notNull().default('posted'),
  /** Mungon kur kësti është 0 (deklarata dorëzohet, por pa regjistrim) */
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('tax_prepayments_quarter_uq').on(t.businessId, t.year, t.quarter).where(sql`${t.status} = 'posted'`),
  check('tax_prepayments_quarter_ck', sql`${t.quarter} between 1 and 4`),
  check('tax_prepayments_amount_ck', sql`${t.amount} >= 0 and ${t.computed} >= 0`),
  check('tax_prepayments_entry_ck', sql`(${t.amount} = 0) = (${t.journalEntryId} is null)`),
]);

export const incomeTaxReturnStatus = pgEnum('income_tax_return_status', ['draft', 'filed', 'cancelled']);

/**
 * Deklarata vjetore e tatimit në të ardhura. Drafti ruan rregullimet; me dorëzimin shifrat ngrijnë dhe
 * regjistrohet Dt 5800 / Kr 1510 (këstet) / Kr 2400 (pjesa e mbetur) më 31.12.
 */
export const incomeTaxReturns = pgTable('income_tax_returns', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  status: incomeTaxReturnStatus('status').notNull().default('draft'),
  /** Rregullimet e kontabilistit: [{ kind, description, amount }] */
  adjustments: jsonb('adjustments').notNull().default([]),
  /** Humbjet e viteve para aplikacionit: [{ year, amount }] */
  priorLosses: jsonb('prior_losses').notNull().default([]),
  regime: text('regime'),
  revenue: numeric('revenue', { precision: 18, scale: 2 }),
  expenses: numeric('expenses', { precision: 18, scale: 2 }),
  profit: numeric('profit', { precision: 18, scale: 2 }),
  adjustmentsTotal: numeric('adjustments_total', { precision: 18, scale: 2 }),
  taxableBeforeLosses: numeric('taxable_before_losses', { precision: 18, scale: 2 }),
  lossesUsed: numeric('losses_used', { precision: 18, scale: 2 }),
  taxable: numeric('taxable', { precision: 18, scale: 2 }),
  tax: numeric('tax', { precision: 18, scale: 2 }),
  prepayments: numeric('prepayments', { precision: 18, scale: 2 }),
  /** tax − prepayments: pozitiv = për pagesë, negativ = tepricë */
  payable: numeric('payable', { precision: 18, scale: 2 }),
  /** Llogaritja e plotë në kohën e dorëzimit (rreshtat e deklaratës) */
  snapshot: jsonb('snapshot'),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  reversalEntryId: uuid('reversal_entry_id').references(() => journalEntries.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  filedBy: uuid('filed_by').references(() => users.id),
  filedAt: timestamp('filed_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('income_tax_returns_year_uq').on(t.businessId, t.year).where(sql`${t.status} <> 'cancelled'`),
  check('income_tax_returns_filed_ck', sql`${t.status} = 'draft' or (${t.regime} is not null and ${t.revenue} is not null and ${t.expenses} is not null
    and ${t.profit} is not null and ${t.adjustmentsTotal} is not null and ${t.taxableBeforeLosses} is not null and ${t.lossesUsed} is not null
    and ${t.taxable} is not null and ${t.tax} is not null and ${t.prepayments} is not null and ${t.payable} is not null and ${t.filedAt} is not null)`),
  check('income_tax_returns_amounts_ck', sql`${t.tax} is null or (${t.tax} >= 0 and ${t.lossesUsed} >= 0 and ${t.prepayments} >= 0 and ${t.payable} = ${t.tax} - ${t.prepayments})`),
  check('income_tax_returns_entry_ck', sql`${t.status} = 'draft' or (${t.tax} = 0) = (${t.journalEntryId} is null)`),
]);

/**
 * Blloqet rezervë të kuponëve: kur arka fiskale nuk punon, shitja dokumentohet me kupon letre nga një bllok
 * i vulosur nga ATK-ja. Çdo bllok i përket një pajisjeje dhe ka një varg numrash.
 */
export const fiscalBackupBooks = pgTable('fiscal_backup_books', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').notNull().references(() => fiscalDevices.id),
  /** Seria e shtypur në bllok */
  series: text('series').notNull(),
  firstNo: integer('first_no').notNull(),
  lastNo: integer('last_no').notNull(),
  /** Data kur blloku u vulos / u mor nga ATK-ja */
  receivedOn: date('received_on').notNull(),
  note: text('note'),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index('fiscal_backup_books_device_idx').on(t.businessId, t.deviceId),
  check('fiscal_backup_books_range_ck', sql`${t.firstNo} >= 1 and ${t.lastNo} >= ${t.firstNo} and ${t.lastNo} - ${t.firstNo} < 10000`),
]);

/** Ndërprerja e arkës fiskale: nga kur deri kur pajisja nuk punoi dhe u përdor blloku rezervë. */
export const fiscalOutages = pgTable('fiscal_outages', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').notNull().references(() => fiscalDevices.id),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  /** Mungon derisa pajisja të rregullohet */
  endedAt: timestamp('ended_at', { withTimezone: true }),
  reason: text('reason').notNull(),
  /** Numri / shënimi i njoftimit te ATK-ja ose te servisi */
  notice: text('notice'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index('fiscal_outages_device_idx').on(t.businessId, t.deviceId, t.startedAt),
  uniqueIndex('fiscal_outages_open_uq').on(t.deviceId).where(sql`${t.endedAt} is null`),
  check('fiscal_outages_end_ck', sql`${t.endedAt} is null or ${t.endedAt} > ${t.startedAt}`),
]);

export const backupCouponStatus = pgEnum('backup_coupon_status', ['registered', 'void']);

/**
 * Kuponi i letrës nga blloku rezervë: ose regjistrohet në sistem si kupon fiskal me kohën origjinale,
 * ose shënohet i prishur (me arsye), që vargu i numrave të mbetet pa vrima.
 */
export const fiscalBackupCoupons = pgTable('fiscal_backup_coupons', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  bookId: uuid('book_id').notNull().references(() => fiscalBackupBooks.id),
  outageId: uuid('outage_id').notNull().references(() => fiscalOutages.id),
  number: integer('number').notNull(),
  /** Koha e shkruar në kuponin e letrës */
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  status: backupCouponStatus('status').notNull(),
  fiscalCouponId: uuid('fiscal_coupon_id').references(() => fiscalCoupons.id),
  voidReason: text('void_reason'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('fiscal_backup_coupons_no_uq').on(t.bookId, t.number),
  uniqueIndex('fiscal_backup_coupons_fiscal_uq').on(t.fiscalCouponId),
  index('fiscal_backup_coupons_outage_idx').on(t.outageId),
  check('fiscal_backup_coupons_status_ck', sql`(${t.status} = 'registered') = (${t.fiscalCouponId} is not null)
    and (${t.status} = 'void') = (${t.voidReason} is not null)`),
]);

/** Raport i brendshëm i arkës në çastin e mbylljes. */
export const fiscalInternalZ = pgTable('fiscal_internal_z', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id),
  registerId: uuid('register_id').notNull().references(() => cashRegisters.id),
  environment: fiscalEnv('environment').notNull(),
  reportDate: date('report_date').notNull(),
  number: integer('number').notNull(),
  closedBy: uuid('closed_by').notNull().references(() => users.id),
  closedAt: timestamp('closed_at', { withTimezone: true }).defaultNow().notNull(),
  snapshot: jsonb('snapshot').notNull(),
}, t => [
  uniqueIndex('internal_z_day').on(t.businessId, t.registerId, t.environment, t.reportDate),
  uniqueIndex('internal_z_number').on(t.businessId, t.environment, t.number),
  check('internal_z_positive', sql`${t.number} > 0`),
]);

/** Shitjet e arkës pa lidhje të regjistruara gjatë sinkronizimit. */
export const fiscalOfflineSales = pgTable('fiscal_offline_sales', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').notNull().references(() => fiscalDevices.id),
  /** Koha e shitjes sipas arkës */
  soldAt: timestamp('sold_at', { withTimezone: true }).notNull(),
  fiscalCouponId: uuid('fiscal_coupon_id').notNull().references(() => fiscalCoupons.id),
  /** Dërguar pas afatit të lejuar pa lidhje */
  late: boolean('late').notNull().default(false),
  syncedBy: uuid('synced_by').notNull().references(() => users.id),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('fiscal_offline_sales_coupon_uq').on(t.fiscalCouponId),
]);

// ---------- Deklaratat e dorëzuara ----------

export const declarationKind = pgEnum('declaration_kind', ['vat', 'withholding', 'payroll']);
export const declarationStatus = pgEnum('declaration_status', ['filed', 'cancelled']);

/**
 * Deklaratat mujore të dorëzuara në ATK (TVSH, tatimi në burim, pagat dhe kontributet).
 * Ruhet pamja e shifrave në kohën e dorëzimit; TVSH-ja bart tepricën nga deklarata e muajit të kaluar.
 */
export const taxDeclarations = pgTable('tax_declarations', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  kind: declarationKind('kind').notNull(),
  year: integer('year').notNull(),
  month: integer('month').notNull(),
  status: declarationStatus('status').notNull().default('filed'),
  /** Data e dorëzimit në EDI */
  filedOn: date('filed_on').notNull(),
  /** Numri i konfirmimit nga EDI (opsional) */
  reference: text('reference'),
  /** Shuma për pagesë sipas deklaratës */
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  /** TVSH: teprica që bartet në muajin pasues (0 kur kërkohet rimbursim) */
  carriedOut: numeric('carried_out', { precision: 18, scale: 2 }).notNull().default('0'),
  /** TVSH: teprica kërkohet të kthehet në vend që të bartet */
  refundRequested: boolean('refund_requested').notNull().default(false),
  snapshot: jsonb('snapshot').notNull(),
  note: text('note'),
  filedBy: uuid('filed_by').notNull().references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelledBy: uuid('cancelled_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('tax_declarations_filed_uq').on(t.businessId, t.kind, t.year, t.month).where(sql`${t.status} = 'filed'`),
  check('tax_declarations_month_ck', sql`${t.month} between 1 and 12 and ${t.year} between 2000 and 2100`),
  check('tax_declarations_amounts_ck', sql`${t.amount} >= 0 and ${t.carriedOut} >= 0 and not (${t.refundRequested} and ${t.carriedOut} > 0)`),
  check('tax_declarations_cancel_ck', sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)`),
]);

// ---------- Historiku i kyçjeve ----------

export const loginResult = pgEnum('login_result', ['success', 'bad_password', 'unknown_user', 'two_factor_required', 'two_factor_failed', 'two_factor_success']);

/**
 * Çdo provë kyçjeje: e suksesshme ose jo. `user_id` mungon kur email-i nuk ekziston. Shkruhet vetëm me funksionin
 * app_record_login (SECURITY DEFINER) dhe nuk ndryshon; përdoruesi sheh të vetat, pronari i zyrës ato të anëtarëve.
 */
export const loginEvents = pgTable('login_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  result: loginResult('result').notNull(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('login_events_user_idx').on(t.userId, t.at),
  index('login_events_email_idx').on(t.email, t.at),
]);

// ---------- Turnet e arkës ----------

export const cashShiftStatus = pgEnum('cash_shift_status', ['open', 'closed']);

/**
 * Turni i arkës: hapet me numërimin e parave në sirtar, mbyllet me numërimin përfundimtar.
 * E pritura = saldoja e llogarisë së arkës në libër në çastin e mbylljes; diferenca postohet (mungesë ose tepricë).
 */
export const cashShifts = pgTable('cash_shifts', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  cashRegisterId: uuid('cash_register_id').notNull().references(() => cashRegisters.id),
  status: cashShiftStatus('status').notNull().default('open'),
  openedBy: uuid('opened_by').notNull().references(() => users.id),
  openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
  /** Saldoja në libër dhe paratë e numëruara në hapje */
  openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }).notNull(),
  openingCounted: numeric('opening_counted', { precision: 18, scale: 2 }).notNull(),
  closedBy: uuid('closed_by').references(() => users.id),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  expected: numeric('expected', { precision: 18, scale: 2 }),
  counted: numeric('counted', { precision: 18, scale: 2 }),
  /** counted − expected: negativ mungesë, pozitiv tepricë */
  difference: numeric('difference', { precision: 18, scale: 2 }),
  /** Numërimi sipas prerjeve: { "50": 3, "0.5": 4 } */
  denominations: jsonb('denominations'),
  differenceEntryId: uuid('difference_entry_id').references(() => journalEntries.id),
  note: text('note'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('cash_shifts_open_uq').on(t.cashRegisterId).where(sql`${t.status} = 'open'`),
  index('cash_shifts_list_idx').on(t.businessId, t.cashRegisterId, t.openedAt),
  check('cash_shifts_closed_ck', sql`(${t.status} = 'closed') = (${t.closedAt} is not null and ${t.counted} is not null and ${t.expected} is not null and ${t.difference} is not null and ${t.closedBy} is not null)`),
  check('cash_shifts_amounts_ck', sql`${t.openingCounted} >= 0 and (${t.counted} is null or ${t.counted} >= 0)`),
]);

// ---------- Dokumentet e bashkëngjitura ----------

export const attachmentEntity = pgEnum('attachment_entity', ['invoice', 'asset', 'declaration', 'cash_document', 'journal_entry', 'customs', 'credit_note']);

/** Skedari ruhet jashtë bazës (disk ose S3) me çelësin `storage_key`; këtu vetëm metadata dhe gjurma SHA-256. */
export const attachments = pgTable('attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  entity: attachmentEntity('entity').notNull(),
  entityId: uuid('entity_id').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  storageKey: text('storage_key').notNull(),
  uploadedBy: uuid('uploaded_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  /** Fshirja: rreshti mbetet për gjurmë, skedari hiqet nga ruajtja */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: uuid('deleted_by').references(() => users.id),
}, (t) => [
  index('attachments_entity_idx').on(t.businessId, t.entity, t.entityId),
  check('attachments_size_ck', sql`${t.size} > 0 and ${t.size} <= 20971520`),
  check('attachments_sha_ck', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
  check('attachments_deleted_ck', sql`(${t.deletedAt} is null) = (${t.deletedBy} is null)`),
]);

// ---------- Portali i klientit ----------

export const clientDocumentKind = pgEnum('client_document_kind', ['purchase_invoice', 'sales_invoice', 'bank_statement', 'payroll', 'contract', 'other']);
export const clientDocumentStatus = pgEnum('client_document_status', ['new', 'processed', 'rejected', 'withdrawn']);
export const documentRequestStatus = pgEnum('document_request_status', ['open', 'fulfilled', 'cancelled']);

/**
 * Kërkesa e kontabilistit për një dokument nga klienti (p.sh. "Ekstrakti bankar i nëntorit"), me afat.
 * Plotësohet kur klienti ngarkon një dokument për të (ose kur kontabilisti e shënon të marrë); rihapet kur dokumenti refuzohet.
 */
export const documentRequests = pgTable('document_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  kind: clientDocumentKind('kind').notNull(),
  /** Muaji që mbulon dokumenti (dita e parë e muajit); null kur s'lidhet me muaj */
  period: date('period'),
  dueDate: date('due_date'),
  note: text('note'),
  status: documentRequestStatus('status').notNull().default('open'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  fulfilledAt: timestamp('fulfilled_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
}, (t) => [
  index('document_requests_business_idx').on(t.businessId, t.status, t.dueDate),
  check('document_requests_title_ck', sql`length(btrim(${t.title})) between 3 and 200`),
  check('document_requests_period_ck', sql`${t.period} is null or extract(day from ${t.period}) = 1`),
]);

/**
 * Dokumenti që klienti (ose zyra për të) ngarkon në portal: skanimi i faturës, ekstrakti, kontrata. Skedari ruhet si
 * bashkëngjitjet (disk, sipas SHA-256). Kontabilisti e përpunon (p.sh. regjistron faturën dhe skedari i bashkëngjitet asaj)
 * ose e refuzon me arsye; klienti e tërheq sa është i ri. Nuk fshihet.
 */
export const clientDocuments = pgTable('client_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  kind: clientDocumentKind('kind').notNull(),
  period: date('period'),
  note: text('note'),
  requestId: uuid('request_id').references(() => documentRequests.id),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  storageKey: text('storage_key').notNull(),
  status: clientDocumentStatus('status').notNull().default('new'),
  uploadedBy: uuid('uploaded_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  processedBy: uuid('processed_by').references(() => users.id),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  /** Shënimi i kontabilistit; arsyeja kur refuzohet */
  response: text('response'),
  /** Dokumenti në aplikacion që u krijua prej tij (p.sh. fatura e blerjes) dhe bashkëngjitja e skedarit atje */
  linkedEntity: attachmentEntity('linked_entity'),
  linkedEntityId: uuid('linked_entity_id'),
  attachmentId: uuid('attachment_id').references(() => attachments.id),
}, (t) => [
  index('client_documents_business_idx').on(t.businessId, t.status, t.createdAt),
  index('client_documents_request_idx').on(t.requestId),
  index('client_documents_storage_idx').on(t.storageKey),
  check('client_documents_size_ck', sql`${t.size} > 0 and ${t.size} <= 20971520`),
  check('client_documents_sha_ck', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
  check('client_documents_period_ck', sql`${t.period} is null or extract(day from ${t.period}) = 1`),
  check('client_documents_link_ck', sql`(${t.linkedEntity} is null) = (${t.linkedEntityId} is null)`),
]);

// ---------- Kalendari i afateve ----------

export const calendarRepeat = pgEnum('calendar_repeat', ['none', 'monthly', 'quarterly', 'yearly']);

/**
 * Afatet e veta të biznesit (qiraja, licenca, sigurimi i automjetit, kontrata që skadon...), krahas afateve ligjore
 * që kalendari i llogarit vetë. Përsëritja: çdo muaj, tremujor ose vit nga data e parë, deri në `until`.
 */
export const calendarEvents = pgTable('calendar_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  date: date('date').notNull(),
  repeat: calendarRepeat('repeat').notNull().default('none'),
  until: date('until'),
  note: text('note'),
  amount: numeric('amount', { precision: 18, scale: 2 }),
  /** Sa ditë para afatit vjen njoftimi me email (edhe ditën e afatit) */
  remindDays: integer('remind_days').notNull().default(3),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index('calendar_events_business_idx').on(t.businessId, t.date),
  check('calendar_events_title_ck', sql`length(btrim(${t.title})) between 3 and 200`),
  check('calendar_events_until_ck', sql`${t.until} is null or (${t.repeat} <> 'none' and ${t.until} >= ${t.date})`),
  check('calendar_events_remind_ck', sql`${t.remindDays} between 0 and 60`),
  check('calendar_events_amount_ck', sql`${t.amount} is null or ${t.amount} >= 0`),
]);

/** Një përsëritje e afatit të vet e shënuar si e kryer (p.sh. qiraja e nëntorit u pagua). */
export const calendarEventDone = pgTable('calendar_event_done', {
  eventId: uuid('event_id').notNull().references(() => calendarEvents.id, { onDelete: 'cascade' }),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  occurrence: date('occurrence').notNull(),
  doneBy: uuid('done_by').notNull().references(() => users.id),
  doneAt: timestamp('done_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.eventId, t.occurrence] })]);

/**
 * Lidhja e kalendarit për telefonin (Google/Apple/Outlook Calendar): një token sekret për përdorues; në bazë vetëm hash-i.
 * Kalendari i telefonit njofton vetë para afateve (VALARM).
 */
export const calendarFeeds = pgTable('calendar_feeds', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  createdAt: createdAt(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
}, (t) => [uniqueIndex('calendar_feeds_token_uq').on(t.tokenHash)]);

// ---------- Projektet (qendrat e kostos) dhe ndërtimi ----------

export const projectStatus = pgEnum('project_status', ['active', 'closed']);

/**
 * Projekti ose qendra e kostos: rreshtat e faturave, regjistrimet me dorë dhe daljet e materialit i ngarkohen atij.
 * Për ndërtimin: vlera e kontratës, buxheti i kostos, garancia që mban investitori dhe preventivi me situacionet.
 */
export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  /** Klienti / investitori (për situacionet) */
  partnerId: uuid('partner_id').references(() => partners.id),
  status: projectStatus('status').notNull().default('active'),
  startDate: date('start_date'),
  endDate: date('end_date'),
  /** Vlera e kontratës pa TVSH */
  contractValue: numeric('contract_value', { precision: 18, scale: 2 }),
  /** Buxheti i kostos */
  budget: numeric('budget', { precision: 18, scale: 2 }),
  /** Garancia që mban investitori nga çdo situacion (%), paguhet pas pranimit të punëve */
  retentionPercent: numeric('retention_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  /** Llogaria e të hyrave dhe TVSH-ja për faturat e situacioneve */
  revenueAccountId: uuid('revenue_account_id').references(() => accounts.id),
  vatRate: numeric('vat_rate', { precision: 5, scale: 2 }).notNull().default('18'),
  notes: text('notes'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('projects_code_uq').on(t.businessId, t.code),
  check('projects_code_ck', sql`${t.code} ~ '^[A-Za-z0-9._/-]{1,20}$'`),
  check('projects_name_ck', sql`length(btrim(${t.name})) between 2 and 200`),
  check('projects_dates_ck', sql`${t.endDate} is null or ${t.startDate} is null or ${t.endDate} >= ${t.startDate}`),
  check('projects_amounts_ck', sql`coalesce(${t.contractValue}, 0) >= 0 and coalesce(${t.budget}, 0) >= 0`),
  check('projects_retention_ck', sql`${t.retentionPercent} between 0 and 30`),
  check('projects_vat_ck', sql`${t.vatRate} in (0, 8, 18)`),
]);

/** Pozicioni i preventivit (paramasa dhe parallogaria): sasia e kontraktuar dhe çmimi për njësi. */
export const projectPositions = pgTable('project_positions', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  lineNo: integer('line_no').notNull(),
  code: text('code').notNull(),
  description: text('description').notNull(),
  unit: text('unit').notNull(),
  quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
  unitPrice: numeric('unit_price', { precision: 18, scale: 4 }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('project_positions_code_uq').on(t.projectId, t.code),
  check('project_positions_ck', sql`${t.quantity} > 0 and ${t.unitPrice} >= 0 and length(btrim(${t.description})) between 2 and 500
    and length(btrim(${t.code})) between 1 and 20 and length(btrim(${t.unit})) between 1 and 20`),
]);

/** Situacioni: punët e kryera deri në një datë (sasia kumulative); krijon faturën e shitjes për diferencën. */
export const projectSituations = pgTable('project_situations', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  number: integer('number').notNull(),
  date: date('date').notNull(),
  /** Fatura e situacionit; kur fatura anulohet ose drafti fshihet, situacioni nuk llogaritet më */
  invoiceId: uuid('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
  net: numeric('net', { precision: 18, scale: 2 }).notNull(),
  retention: numeric('retention', { precision: 18, scale: 2 }).notNull().default('0'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('project_situations_number_uq').on(t.projectId, t.number),
  check('project_situations_ck', sql`${t.net} > 0 and ${t.retention} >= 0 and ${t.retention} <= ${t.net}`),
]);

export const projectSituationLines = pgTable('project_situation_lines', {
  situationId: uuid('situation_id').notNull().references(() => projectSituations.id, { onDelete: 'cascade' }),
  businessId: uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' }),
  positionId: uuid('position_id').notNull().references(() => projectPositions.id),
  /** Sasia e kryer deri në datën e situacionit dhe sasia e faturuar në këtë situacion */
  cumulative: numeric('cumulative', { precision: 18, scale: 3 }).notNull(),
  quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
}, (t) => [
  primaryKey({ columns: [t.situationId, t.positionId] }),
  check('project_situation_lines_ck', sql`${t.quantity} > 0 and ${t.cumulative} >= ${t.quantity}`),
]);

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
