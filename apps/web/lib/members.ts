export type Role = { key: string; name: string; permissions: string[] };
type Profile = { userId: string; fullName: string; email: string; twoFactorEnabled: boolean };
export type Member = Profile & { roleKey: string; roleName: string; since: string };
export type FirmAdmin = Profile & { role: 'owner' | 'admin' };
export type PendingInvitation = { id: string; email: string; roleKey: string; roleName: string; createdAt: string; expiresAt: string; invitedBy: string; expired: boolean };
export type UsersOverview = { firmAdmins: FirmAdmin[]; members: Member[]; invitations: PendingInvitation[]; roles: Role[]; permissionLabels: Record<string, string> };
export type InviteResult = { id: string; email: string; link: string; expiresAt: string; emailStatus: 'sent' | 'logged' | 'failed'; emailError: string | null };
export type InvitationPreview = {
  businessName: string; firmName: string; email: string; roleKey: string; roleName: string; invitedBy: string;
  expiresAt: string; status: 'pending' | 'accepted' | 'revoked' | 'expired'; userExists: boolean;
};

/** Radha në të cilën shfaqen rolet dhe çfarë lejon secili, me fjalë të thjeshta. */
export const ROLE_INFO: { key: string; text: string }[] = [
  { key: 'sales_agent', text: 'Sheh detyrat e veta dhe kontaktet përkatëse. Regjistron rezultatin e detyrës.' },
  { key: 'branch_manager', text: 'Sheh vetëm degën e caktuar, stafin, gjendjen e arkës, shitjet dhe stokun. Ndryshon çmimet e POS-it të asaj dege.' },
  { key: 'employee', text: 'Sheh të dhënat e veta, regjistron hyrjet dhe daljet dhe kërkon pushim.' },
  { key: 'supply_requester', text: 'Kërkon artikuj dhe ndjek kërkesat e veta pa parë kostot, faturat ose ofertat.' },
  { key: 'client_owner', text: 'Pronari i biznesit sheh panelin, raportet, faturat dhe borxhet. Mund të ngarkojë dokumente dhe të menaxhojë kalendarin.' },
  { key: 'dining_kitchen', text: 'Sheh, përgatit dhe printon vetëm porositë e kuzhinës.' },
  { key: 'dining_bar', text: 'Sheh, përgatit dhe printon vetëm porositë e banakut.' },
  { key: 'dining_prep', text: 'Përgatit porositë në kuzhinë ose banak, pa qasje te pagesat dhe arka.' },
  { key: 'dining_terminal', text: 'Llogari vetëm për kompjuterin e përbashkët. Çdo kamarier hyn veçmas me kodin e vet.' },
  { key: 'cashier', text: 'Vetëm shitja me kupon fiskal dhe turni i vet (hap, numëron dhe mbyll arkën). Nuk sheh panelin, faturat, kostot apo kontabilitetin.' },
  { key: 'cash_supervisor', text: 'Mbikëqyr arkat e dyqanit: shet, bën kthimet dhe anulimet e kuponëve, sheh raportin ditor, turnet dhe barazimet e të gjithë arkëtarëve, regjistron derdhjet në bankë dhe bllokun rezervë.' },
  { key: 'accountant', text: 'Regjistron faturat, bankën, arkën, pagat dhe inventarin; nuk mbyll periudhat.' },
  { key: 'chief_accountant', text: 'Të gjitha modulet, përfshirë mbylljen e periudhave dhe të vitit dhe përdoruesit e biznesit (fton, ndryshon rolet, heq qasjen; jo qasjen e vet).' },
  { key: 'payroll', text: 'Vetëm punonjësit dhe listëpagesat.' },
  { key: 'auditor', text: 'Vetëm lexim në të gjitha modulet.' },
];
export const roleText = (key: string) => ROLE_INFO.find((r) => r.key === key)?.text ?? '';
export const sortRoles = (roles: Role[]) =>
  [...roles].sort((a, b) => ROLE_INFO.findIndex((r) => r.key === a.key) - ROLE_INFO.findIndex((r) => r.key === b.key));

export function permissionChanges(before: string[], after: string[]) {
  return {
    gained: after.filter((p) => !before.includes(p)),
    lost: before.filter((p) => !after.includes(p)),
  };
}

export function matchesAccess(person: Member | FirmAdmin, query: string, role: string, factor: string) {
  const key = 'roleKey' in person ? person.roleKey : 'firm_' + person.role;
  const normalize = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  return (!role || key === role)
    && (!factor || person.twoFactorEnabled === (factor === 'on'))
    && normalize(person.fullName + ' ' + person.email).includes(normalize(query));
}
