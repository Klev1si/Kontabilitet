export type Kpi = { value: string; previous: string; change: number | null };
export type PartnerRow = { id: string | null; name: string; amount: string; previous: string; change: number | null; share: number | null; open: string; daysToPay: number | null };
export type ItemRow = { id: string; code: string; name: string; unit: string; qty: string; revenue: string; cost: string; margin: string; marginPct: number | null };
export type Week = { start: string; end: string; inflow: string; outflow: string; balance: string; items: { label: string; amount: string; kind: 'in' | 'out' }[] };

export type Analytics = {
  period: { from: string; to: string };
  previous: { from: string; to: string };
  kpis: {
    revenue: Kpi;
    grossProfit: Kpi & { margin: number | null; previousMargin: number | null };
    expenses: Kpi;
    result: Kpi & { margin: number | null; previousMargin: number | null };
    cash: Kpi;
    receivables: { value: string; overdue: string; dso: number | null };
    payables: { value: string; overdue: string; dpo: number | null };
  };
  monthly: { month: string; revenue: string; cogs: string; expenses: string; result: string; cash: string }[];
  expenses: { total: string; rows: { code: string; name: string; amount: string; previous: string; change: number | null; share: number | null }[] };
  customers: { total: string; count: number; rows: PartnerRow[] };
  suppliers: { total: string; count: number; rows: PartnerRow[] };
  items: { count: number; top: ItemRow[]; lowMargin: ItemRow[] };
  forecast: { start: string; weeks: Week[]; lowest: { week: string; balance: string }; doubtful: string };
  insights: { tone: 'good' | 'warn' | 'info'; text: string; href?: string }[];
};

export type OfficeAnalytics = {
  period: { from: string; to: string };
  businesses: { id: string; name: string; revenue: string; revenueChange: number | null; result: string; margin: number | null; cash: string; receivables: string; receivablesOverdue: string }[];
  totals: { revenue: string; result: string; cash: string; receivables: string; receivablesOverdue: string };
};
