export type Role = { key: string; name: string; permissions: string[] };
export type Member = { userId: string; fullName: string; email: string; roleKey: string; roleName: string; since: string };
export type FirmAdmin = { userId: string; fullName: string; email: string; role: 'owner' | 'admin' };
export type PendingInvitation = { id: string; email: string; roleKey: string; roleName: string; createdAt: string; expiresAt: string; invitedBy: string; expired: boolean };
export type UsersOverview = { firmAdmins: FirmAdmin[]; members: Member[]; invitations: PendingInvitation[]; roles: Role[] };
export type InviteResult = { id: string; email: string; link: string; expiresAt: string; emailStatus: 'sent' | 'logged' | 'failed'; emailError: string | null };
export type InvitationPreview = {
  businessName: string; firmName: string; email: string; roleKey: string; roleName: string; invitedBy: string;
  expiresAt: string; status: 'pending' | 'accepted' | 'revoked' | 'expired'; userExists: boolean;
};

/** Radha në të cilën shfaqen rolet dhe çfarë lejon secili, me fjalë të thjeshta. */
export const ROLE_INFO: { key: string; text: string }[] = [
  { key: 'client_owner', text: 'Pronari i biznesit: sheh panelin, raportet, faturat dhe borxhet, por nuk ndryshon asgjë.' },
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
