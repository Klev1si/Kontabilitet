type Access = { role: string; permissions: string[] };
/** Leja (ose njëra nga lejet) për faqen. 'admin' = pronari/administratori i zyrës; 'office' = kushdo përveç arkës së dyqanit. */
type Need = string | string[];

/**
 * Arkëtari dhe mbikëqyrësi i arkave punojnë vetëm me arkën: pa panel financiar, kalendar afatesh
 * apo të dhëna të biznesit. Njihen nga mungesa e çdo leje "zyre".
 */
const OFFICE = ['invoices.read', 'reports.read', 'journal.read', 'payroll.read', 'bank.read', 'inventory.read', 'documents.upload', 'projects.manage'];
export function isPosOnly(access: Access) {
  return !OFFICE.some((p) => access.permissions.includes(p));
}

const ROUTES: [RegExp, Need][] = [
  [/^fiscal$/, ['fiscal.read', 'fiscal.issue', 'dining.terminal', 'dining.prepare']],
  [/^invoices\/new$/, 'invoices.create'],
  [/^invoices\/[^/]+\/edit$/, 'invoices.create'],
  [/^credit-notes\/new$/, 'invoices.issue'],
  [/^(sales|commercial|purchases|farmers|imports|partners|reminders|invoices|credit-notes|purchase-credit-notes)(\/|$)/, 'invoices.read'],
  [/^fiscal\/(backup|xz)(\/|$)/, 'fiscal.read'],
  [/^fiscal(\/|$)/, ['fiscal.read', 'fiscal.issue']],
  [/^procurement$/, ['inventory.manage','supply.request']],
  [/^inventory(\/|$)/, 'inventory.read'],
  [/^bank(\/|$)/, 'bank.read'],
  [/^cash(\/|$)/, 'cash.read'],
  [/^crm$/, ['partners.manage','crm.agent']],
  [/^branches$/, ['branches.manage','branches.local']],
  [/^hr$/, ['hr.self','payroll.manage']],
  [/^payroll(\/|$)/, 'payroll.read'],
  [/^assets(\/|$)/, 'assets.read'],
  [/^(vat|reports|trial-balance)(\/|$)/, 'reports.read'],
  [/^(automation|journal|opening|periods|accounts)(\/|$)/, 'journal.read'],
  [/^audit(\/|$)/, 'audit.read'],
  [/^documents(\/|$)/, 'documents.upload'],
  [/^users(\/|$)/, 'members.manage'],
  [/^projects(\/|$)/, 'projects.manage'],
  [/^(finance|analytics|agreements|declarations|owner|withholding|prepayments|annual-return)(\/|$)/, 'reports.read'],
  [/^(calendar|settings)(\/|$)/, 'office'],
];

export function routePermission(rest: string): Need | null {
  return ROUTES.find(([re]) => re.test(rest))?.[1] ?? null;
}

export function hasAccess(access: Access, needed: Need | null): boolean {
  if (!needed) return true;
  if (Array.isArray(needed)) return needed.some((n) => hasAccess(access, n));
  if (needed === 'admin') return access.role.startsWith('firm_');
  if (needed === 'office') return !isPosOnly(access);
  return access.permissions.includes(needed);
}
