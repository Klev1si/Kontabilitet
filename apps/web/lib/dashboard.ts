export type Deadline = { key: string; label: string; due: string; daysLeft: number; done: boolean; amount?: string; note?: string; href: string };
export type Task = { key: string; label: string; count: number; href: string; tone: 'warn' | 'info' };
type Sum = { revenue: string; expenses: string; result: string; label: string };
type OpenInvoice = { id: string; number: string | null; partnerName: string; dueDate: string | null; issueDate: string; remaining: string };
type Open = {
  open: string; openCount: number; overdue: string; overdueCount: number; dueSoon: string; dueSoonCount: number;
  top: (OpenInvoice & { daysOverdue: number })[];
  upcoming: (OpenInvoice & { daysLeft: number })[];
};

export type BusinessDashboard = {
  date: string; business: { name: string; vatRegistered: boolean };
  deadlines: Deadline[]; tasks: Task[];
  finance: { month: Sum; previousMonth: Sum; year: Sum; trend: { month: string; revenue: string; expenses: string }[] } | null;
  liquidity: { accounts: { kind: 'bank' | 'cash'; id: string; name: string; code: string; balance: string }[]; total: string } | null;
  receivables: Open | null; payables: Open | null;
  fiscalToday: { count: number; total: string } | null;
};

export type OfficeDashboard = {
  date: string;
  businesses: {
    id: string; name: string; nui: string | null; role: string; tasks: Task[];
    overdueReceivables: string | null; overdueCount: number; nextDeadline: Deadline | null; cash: string | null; result: string | null;
  }[];
};

const MONTHS_SHORT = ['Jan', 'Shk', 'Mar', 'Pri', 'Maj', 'Qer', 'Kor', 'Gus', 'Sht', 'Tet', 'Nën', 'Dhj'];
export const monthShort = (ym: string) => MONTHS_SHORT[Number(ym.slice(5, 7)) - 1];
export const fmtDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/** "pas 5 ditësh", "sot", "vonuar 3 ditë" */
export function daysLabel(n: number) {
  if (n === 0) return 'sot';
  if (n === 1) return 'nesër';
  if (n > 0) return `pas ${n} ditësh`;
  return `kaloi ${-n} ditë më parë`;
}
