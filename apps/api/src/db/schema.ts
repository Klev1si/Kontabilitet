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
}, (t) => [index('audit_log_business_idx').on(t.businessId, t.at)]);
