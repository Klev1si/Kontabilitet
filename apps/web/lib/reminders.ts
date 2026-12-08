export type EmailStatus = 'pending' | 'sent' | 'logged' | 'failed';
export const EMAIL_STATUS: Record<EmailStatus, { label: string; cls: string }> = {
  pending: { label: 'Në dërgim', cls: 'bg-slate-100 text-slate-700' },
  sent: { label: 'Dërguar', cls: 'bg-green-100 text-green-800' },
  logged: { label: 'Vetëm regjistruar', cls: 'bg-amber-100 text-amber-800' },
  failed: { label: 'Dështoi', cls: 'bg-red-100 text-red-800' },
};
export type ReminderSettings = { enabled: boolean; steps: number[]; replyTo: string | null; message: string | null; defaultMessage: string; smtp: boolean };
export type DueGroup = {
  partnerId: string; partnerName: string; email: string | null; repeat: boolean;
  invoices: { id: string; number: string; issueDate: string; dueDate: string | null; total: string; remaining: string; daysOverdue: number; step: number }[];
};
export type EmailResult = { id: string; to: string; subject: string; status: EmailStatus; error: string | null };
export type EmailSummary = EmailResult & { kind: string; createdAt: string; sentAt: string | null; sentBy: string | null; invoices: string | null };
export type Email = EmailSummary & { text: string; html: string; replyTo: string | null };
export type ReminderHistory = { id: string; step: number; date: string; remaining: string; daysOverdue: number; createdAt: string; emailId: string; to: string; subject: string; status: EmailStatus; error: string | null; sentBy: string | null };
