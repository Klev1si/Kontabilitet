import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { PERMISSIONS, type Permission } from '../common/permissions';
import { businessCategories, roles } from './schema';

const read: Permission[] = ['business.read', 'accounts.read', 'journal.read', 'reports.read', 'invoices.read', 'bank.read', 'cash.read', 'fiscal.read', 'payroll.read', 'inventory.read', 'assets.read'];

export const ROLE_DEFINITIONS: { key: string; name: string; permissions: Permission[] }[] = [
  { key: 'chief_accountant', name: 'Kontabilisti kryesor', permissions: [...PERMISSIONS] },
  {
    key: 'accountant',
    name: 'Kontabilisti',
    permissions: [...read, 'journal.create', 'journal.post', 'partners.manage', 'invoices.create', 'invoices.issue', 'bank.manage', 'cash.manage', 'fiscal.issue', 'fiscal.manage', 'payroll.manage', 'inventory.manage', 'assets.manage', 'documents.upload', 'documents.manage', 'calendar.manage', 'projects.manage'],
  },
  { key: 'payroll', name: 'Llogaritësi i pagave', permissions: ['business.read', 'payroll.read', 'payroll.manage'] },
  { key: 'cashier', name: 'Arkëtari / shitësi', permissions: ['business.read', 'accounts.read', 'invoices.read', 'cash.read', 'cash.manage', 'fiscal.read', 'fiscal.issue', 'inventory.read'] },
  // Portali i klientit: sheh raportet, faturat dhe borxhet, ngarkon dokumente; jo regjistrimet kontabël.
  { key: 'client_owner', name: 'Pronari i biznesit (klient)', permissions: [...read.filter((p) => p !== 'journal.read'), 'documents.upload', 'calendar.manage'] },
  { key: 'auditor', name: 'Auditori', permissions: [...read, 'audit.read'] },
];

export const CATEGORY_DEFINITIONS = [
  { key: 'retail', name: 'Tregti me pakicë', requiresFiscalization: true, modules: ['pos', 'inventory'] },
  { key: 'wholesale', name: 'Tregti me shumicë', requiresFiscalization: false, modules: ['inventory'] },
  { key: 'services', name: 'Shërbime profesionale', requiresFiscalization: true, modules: [] },
  { key: 'hospitality', name: 'Restorante dhe bare', requiresFiscalization: true, modules: ['pos', 'inventory', 'recipes'] },
  { key: 'construction', name: 'Ndërtim', requiresFiscalization: false, modules: ['projects'] },
  { key: 'manufacturing', name: 'Prodhim', requiresFiscalization: false, modules: ['inventory', 'production'] },
  { key: 'transport', name: 'Transport', requiresFiscalization: false, modules: [] },
  { key: 'agriculture', name: 'Bujqësi', requiresFiscalization: false, modules: ['inventory'] },
  { key: 'ngo', name: 'OJQ', requiresFiscalization: false, modules: ['projects'] },
  { key: 'individual', name: 'Biznes individual', requiresFiscalization: true, modules: [] },
];

/** Idempotent: mund të ekzekutohet pas çdo migrimi. */
export async function seedReferenceData(db: NodePgDatabase) {
  for (const r of ROLE_DEFINITIONS) {
    await db
      .insert(roles)
      .values(r)
      .onConflictDoUpdate({ target: roles.key, set: { name: r.name, permissions: r.permissions } });
  }
  for (const c of CATEGORY_DEFINITIONS) {
    await db
      .insert(businessCategories)
      .values(c)
      .onConflictDoUpdate({
        target: businessCategories.key,
        set: { name: c.name, requiresFiscalization: c.requiresFiscalization, modules: c.modules },
      });
  }
  await db.execute(sql`select 1`);
}
