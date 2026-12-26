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
    permissions: [...read, 'journal.create', 'journal.post', 'partners.manage', 'invoices.create', 'invoices.issue', 'bank.manage', 'cash.manage', 'cash.shift', 'cash.deposit', 'fiscal.issue', 'fiscal.return', 'fiscal.price', 'fiscal.backup', 'fiscal.manage', 'payroll.manage', 'inventory.manage', 'assets.manage', 'documents.upload', 'documents.manage', 'calendar.manage', 'projects.manage'],
  },
  { key: 'sales_agent', name: 'Agjent shitjesh', permissions: ['crm.agent'] },
  { key: 'branch_manager', name: 'Menaxher dege', permissions: ['branches.local'] },
  { key: 'employee', name: 'Punonjës', permissions: ['business.read','hr.self'] },
  { key: 'supply_requester', name: 'Kërkues furnizimi', permissions: ['business.read','supply.request'] },
  { key: 'payroll', name: 'Llogaritësi i pagave', permissions: ['business.read', 'payroll.read', 'payroll.manage'] },
  // Arka e dyqanit: arkëtari vetëm shet dhe hap/mbyll turnin e vet; mbikëqyrësi bën kthimet, barazimet,
  // raportin ditor, derdhjet në bankë dhe bllokun rezervë. Asnjëri nuk sheh librat, faturat apo kostot.
  { key: 'cash_supervisor', name: 'Mbikëqyrësi i arkave', permissions: ['business.read', 'cash.read', 'cash.shift', 'cash.deposit', 'fiscal.read', 'fiscal.issue', 'fiscal.return', 'fiscal.price', 'fiscal.backup'] },
  { key: 'dining_kitchen', name: 'Kuzhinieri', permissions: ['business.read', 'dining.prepare'] },
  { key: 'dining_bar', name: 'Banakieri', permissions: ['business.read', 'dining.prepare'] },
  { key: 'dining_prep', name: 'Kuzhina dhe banaku', permissions: ['business.read', 'dining.prepare'] },
  { key: 'dining_terminal', name: 'Terminal gastronomia', permissions: ['business.read', 'dining.terminal'] },
  { key: 'cashier', name: 'Arkëtari / shitësi', permissions: ['business.read', 'cash.shift', 'fiscal.issue'] },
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
