/** Lejet e vogla. Rolet janë grupe të tyre (shih db/reference-data.ts). */
export const PERMISSIONS = [
  'business.read',
  'business.manage',
  'members.manage',
  'accounts.read',
  'accounts.manage',
  'journal.read',
  'journal.create',
  'journal.post',
  'journal.reverse',
  'period.close',
  'reports.read',
  'partners.manage',
  'invoices.read',
  'invoices.create',
  'invoices.issue',
  'bank.read',
  'bank.manage',
  'opening.manage',
  'cash.read',
  'cash.manage',
  'fiscal.read',
  'fiscal.issue',
  'fiscal.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
