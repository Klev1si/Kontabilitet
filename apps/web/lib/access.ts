/** Leja që kërkon secila faqe e biznesit (segmenti pas /b/:id). 'admin' = pronari/administratori i zyrës. */
const ROUTES: [RegExp, string][] = [
  [/^invoices\/new$/, 'invoices.create'],
  [/^invoices\/[^/]+\/edit$/, 'invoices.create'],
  [/^credit-notes\/new$/, 'invoices.issue'],
  [/^(sales|purchases|imports|partners|reminders|invoices|credit-notes|purchase-credit-notes)(\/|$)/, 'invoices.read'],
  [/^fiscal(\/|$)/, 'fiscal.read'],
  [/^inventory(\/|$)/, 'inventory.read'],
  [/^bank(\/|$)/, 'bank.read'],
  [/^cash(\/|$)/, 'cash.read'],
  [/^payroll(\/|$)/, 'payroll.read'],
  [/^assets(\/|$)/, 'assets.read'],
  [/^(vat|reports|trial-balance)(\/|$)/, 'reports.read'],
  [/^(journal|opening|periods|accounts)(\/|$)/, 'journal.read'],
  [/^audit(\/|$)/, 'audit.read'],
  [/^documents(\/|$)/, 'documents.upload'],
  [/^users(\/|$)/, 'members.manage'],
];

export function routePermission(rest: string): string | null {
  return ROUTES.find(([re]) => re.test(rest))?.[1] ?? null;
}

export function hasAccess(access: { role: string; permissions: string[] }, needed: string | null) {
  if (!needed) return true;
  if (needed === 'admin') return access.role.startsWith('firm_');
  return access.permissions.includes(needed);
}
