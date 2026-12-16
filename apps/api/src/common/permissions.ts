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
  'period.reopen',
  'reports.read',
  'partners.manage',
  'invoices.read',
  'invoices.create',
  'invoices.issue',
  'invoices.cancel',
  'payments.read',
  'payments.create',
  'payments.cancel',
  /** Stoku: artikujt, magazinat dhe gjendja */
  'inventory.read',
  /** Artikujt, magazinat, gjendja fillestare, rregullimet dhe transferimet */
  'inventory.manage',
  /** Pagat: punonjësit dhe listat mujore (të dhëna të ndjeshme) */
  'payroll.read',
  'payroll.manage',
  /** Postimi, pagesa dhe anulimi i listës së pagave */
  'payroll.post',
  /** Pajisja fiskale dhe regjistrimi i saj te ATK-ja */
  'fiscal.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
