export type Employee = {
  id: string; firstName: string; lastName: string; personalNo: string; position: string | null; startDate: string; endDate: string | null;
  primaryEmployer: boolean; grossSalary: string; iban: string | null;
};

export type PayrollLine = {
  hrDetail?: {base:string; transfer:string;employeeExtra:number;employerExtra:number;
    changes:{id:string;kind:string;label:string;amount:string}[]} | null;
  employeeId: string; employeeName: string; personalNo: string; primaryEmployer: boolean;
  gross: string; pensionEmployee: string; pensionEmployer: string; taxable: string; tax: string; net: string;
};
type Totals = { gross: string; pensionEmployee: string; pensionEmployer: string; tax: string; net: string };

export type PayrollPreview = {
  review:string;
  year: number; month: number; payDate: string; entryDate: string; rulesFrom: string; due: string;
  lines: PayrollLine[]; totals: Totals & { taxable: string };
  payable: { tax: string; pension: string; net: string }; employerCost: string;
};

export type PayrollRunSummary = Totals & {
  id: string; year: number; month: number; payDate: string; status: 'posted' | 'cancelled'; employeeCount: number; createdAt: string;
};

export type PayrollRun = PayrollRunSummary & {
  rulesFrom: string; due: string; journalEntryId: string; reversalEntryId: string | null; cancelledAt: string | null;
  lines: (PayrollLine & { id: string; lineNo: number; position: string | null; iban: string | null })[];
  payable: { tax: string; pension: string; net: string }; employerCost: string;
};

export const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];
export const period = (year: number, month: number) => `${MONTHS[month - 1]} ${year}`;

export const monthStart = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}-01`;
export const monthEnd = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
/** Punonjësi ka qenë në punë të paktën një ditë të muajit. */
export const employedIn = (e: Employee, y: number, m: number) => e.startDate <= monthEnd(y, m) && (!e.endDate || e.endDate >= monthStart(y, m));
