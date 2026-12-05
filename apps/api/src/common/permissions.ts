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
] as const;

export type Permission = (typeof PERMISSIONS)[number];
