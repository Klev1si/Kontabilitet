/**
 * Të dhëna demo për të provuar sistemin: një zyrë kontabiliteti me tre biznese dhe
 * një vit të tërë veprimtarie (faturat, pagesat, banka, arka, pagat, inventari,
 * importi, fiskalizimi, TVSH, kujtesat).
 *
 * Gjithçka kalon përmes API-së, që të zbatohen të njëjtat rregulla si në përdorim
 * të vërtetë (regjistrimet kontabël, lejet, RLS, kontrollet e stokut dhe arkës).
 *
 *   pnpm db:seed
 *
 * Hyrja: demo@kontabilist.test / demo-kontabilist (ndryshohet me DEMO_EMAIL, DEMO_PASSWORD).
 * Datat shkojnë nga 1 janari i vitit aktual deri sot.
 */
import 'dotenv/config';
import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import PDFDocument from 'pdfkit';
import { createApp } from '../app.factory';

// Email-et demo nuk dërgohen kurrë jashtë: vetëm regjistrohen.
delete process.env.SMTP_URL;
process.env.REMINDERS_ENABLED = 'false';

const EMAIL = process.env.DEMO_EMAIL ?? 'demo@kontabilist.test';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'demo-kontabilist';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

// ---------- Ndihmëse ----------

let seed = 20261;
function rand() {
  // mulberry32: i njëjti rezultat në çdo ekzekutim
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (a: number, b: number) => a + (b - a) * rand();
const int = (a: number, b: number) => Math.floor(between(a, b + 1));
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const money = (n: number) => r2(n).toFixed(2);

function kosovoDay(d: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(d);
}
function kosovoToday() {
  return kosovoDay(new Date());
}
const TODAY = kosovoToday();
const Y = Number(TODAY.slice(0, 4));
const CUR_MONTH = Number(TODAY.slice(5, 7));
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Data në muajin m (mund të jetë 13 = janari i vitit tjetër); null nëse është pas sot. */
function day(m: number, d: number): string | null {
  const y = Y + Math.floor((m - 1) / 12);
  const mm = ((m - 1) % 12) + 1;
  const s = `${y}-${pad(mm)}-${pad(Math.min(d, lastDay(y, mm)))}`;
  return s <= TODAY ? s : null;
}
function addDays(date: string, n: number) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const months = Array.from({ length: CUR_MONTH }, (_, i) => i + 1);

class Api {
  private cookie = '';
  constructor(private readonly base: string) {}
  async req(method: string, path: string, body?: unknown): Promise<J> {
    const res = await fetch(this.base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie();
    if (set.length) this.cookie = set.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const msg = Array.isArray(data?.message) ? data.message.join('; ') : data?.message ?? text;
      throw new Error(`${method} ${path} → ${res.status}: ${msg}`);
    }
    return data;
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b: unknown = {}) => this.req('POST', p, b);
  /** Ngarkimi i një skedari (multipart, fusha "file") */
  async upload(path: string, fileName: string, body: Buffer, type: string, fields: Record<string, string> = {}): Promise<J> {
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(body)], { type }), fileName);
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    const res = await fetch(this.base + path, { method: 'POST', headers: this.cookie ? { Cookie: this.cookie } : {}, body: fd });
    const data = (await res.json()) as J;
    if (!res.ok) throw new Error(`POST ${path} → ${res.status}: ${data?.message}`);
    return data;
  }
  put = (p: string, b: unknown) => this.req('PUT', p, b);
  patch = (p: string, b: unknown) => this.req('PATCH', p, b);
}

/** Një PDF e thjeshtë si "dokument i skanuar" për bashkëngjitjet demo. */
function demoPdf(title: string, lines: string[]): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A5', margin: 40 });
  const chunks: Buffer[] = [];
  pdf.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((r) => pdf.on('end', () => r(Buffer.concat(chunks))));
  pdf.font('Helvetica-Bold').fontSize(14).text(title);
  pdf.moveDown().font('Helvetica').fontSize(10);
  for (const l of lines) pdf.text(l);
  pdf.end();
  return done;
}

type BankTx = { date: string; text: string; party: string; ref: string; amount: number; match?: { allocations?: { invoiceId: string; amount: string }[]; lines?: { accountId: string; amount: string }[] } };

/** Një biznes me ndihmëset e veta. */
class Biz {
  acc: Record<string, string> = {};
  bank: BankTx[] = [];
  bankId = '';
  cashId = '';
  cashBal = 0;
  refNo = 0;
  stats = { sales: 0, purchases: 0, bankTx: 0, cashDocs: 0 };
  constructor(readonly api: Api, readonly id: string, readonly name: string) {}
  p = (path: string) => `/businesses/${this.id}${path}`;
  async load() {
    this.acc = Object.fromEntries((await this.api.get(this.p('/accounts'))).map((a: J) => [a.code, a.id]));
  }
  partner(body: object) {
    return this.api.post(this.p('/partners'), body).then((r: J) => r.id as string);
  }
  async invoice(body: J, issue = true): Promise<{ id: string; total: number; issueDate: string; dueDate: string | null; number: string }> {
    const d = await this.api.post(this.p('/invoices'), body);
    if (body.kind === 'sales') this.stats.sales++;
    else this.stats.purchases++;
    if (!issue) return { id: d.id, total: Number(d.total), issueDate: body.issueDate, dueDate: body.dueDate ?? null, number: d.number };
    await this.api.post(this.p(`/invoices/${d.id}/issue`));
    const full = await this.api.get(this.p(`/invoices/${d.id}`));
    return { id: d.id, total: Number(full.total), issueDate: body.issueDate, dueDate: full.dueDate, number: full.number };
  }
  ref(prefix: string) {
    return `${prefix}${String(++this.refNo).padStart(5, '0')}`;
  }
  /** Lëvizje në ekstraktin bankar (shuma pozitive = hyrje). */
  tx(t: Omit<BankTx, 'ref'> & { ref?: string }) {
    if (t.date > TODAY) return;
    this.bank.push({ ref: t.ref ?? this.ref('TR'), ...t });
  }
  payInvoiceByBank(inv: { id: string; number: string }, date: string, amount: number, party: string, incoming: boolean) {
    this.tx({ date, text: `${incoming ? 'Pagesë për faturën' : 'Pagesë e faturës'} ${inv.number}`, party, amount: incoming ? amount : -amount, match: { allocations: [{ invoiceId: inv.id, amount: money(amount) }] } });
  }
  /** Pagesa e faturës së shitjes sipas planit; me arkë kur lejohet, përndryshe me bankë (kufiri 2.000 € në ditë me një partner). */
  async payInvoice(inv: { id: string; number: string }, plan: { how: 'cash' | 'bank'; date: string; amount: number }, party: string) {
    if (plan.how === 'cash') {
      try {
        await this.cash({ kind: 'receipt', date: plan.date, description: `Pagesë në dorë, fatura ${inv.number}`, allocations: [{ invoiceId: inv.id, amount: money(plan.amount) }] });
        return;
      } catch (e) {
        if (!String((e as Error).message).includes('Vendimi Nr. 19/2026')) throw e;
        this.stats.cashDocs--;
      }
    }
    this.payInvoiceByBank(inv, plan.date, plan.amount, party, true);
  }
  async cash(body: J) {
    this.stats.cashDocs++;
    const r = await this.api.post(this.p('/cash/documents'), { cashRegisterId: this.cashId, ...body });
    this.cashBal += (body.kind === 'receipt' ? 1 : -1) * Number(r.amount);
    return r;
  }
  /** Paratë e tepërta të arkës derdhen në bankë (Dt banka / Kr arka). */
  deposit(date: string | null, keep = 300) {
    const amount = Math.floor((this.cashBal - keep) / 50) * 50;
    if (!date || !this.bankId || amount < 300) return;
    this.cashBal -= amount;
    this.tx({ date, text: 'Derdhje e parave nga arka', party: this.name, amount, match: { lines: [{ accountId: this.acc['1100'], amount: money(amount) }] } });
  }
  /** Importon gjithë ekstraktin njëherësh dhe përputh çdo lëvizje me atë që paguan. */
  async importBank() {
    const rows = [...this.bank].sort((a, b) => a.date.localeCompare(b.date));
    const fmt = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
    const num = (n: number) => n.toFixed(2).replace('.', ',');
    const csv = ['Data;Përshkrimi;Pala;Referenca;Debi;Kredi', ...rows.map((t) => [fmt(t.date), t.text, t.party, t.ref, t.amount < 0 ? num(-t.amount) : '', t.amount > 0 ? num(t.amount) : ''].join(';'))].join('\n');
    await this.api.post(this.p(`/bank/accounts/${this.bankId}/import`), {
      format: 'csv', fileName: `ekstrakti-${Y}.csv`, content: csv, hasHeader: true, dateFormat: 'DD.MM.YYYY', decimal: ',',
      mapping: { date: 0, description: [1], counterparty: 2, reference: 3, debit: 4, credit: 5 },
    });
    const list: J[] = await this.api.get(this.p(`/bank/transactions?bankAccountId=${this.bankId}`));
    const byRef = new Map(list.map((t) => [t.reference, t.id]));
    for (const t of rows) {
      if (!t.match) continue;
      await this.api.post(this.p(`/bank/transactions/${byRef.get(t.ref)}/match`), t.match);
    }
    this.stats.bankTx = rows.length;
  }
  async payroll(employees: { id: string; gross: number }[], untilMonth: number) {
    for (const m of months) {
      if (m > untilMonth) break;
      const payDate = day(m + 1, 5);
      if (!payDate) break;
      const run = await this.api.post(this.p('/payroll/runs'), { year: Y, month: m, payDate, lines: employees.map((e) => ({ employeeId: e.id, gross: money(e.gross) })) });
      this.tx({ date: payDate, text: `Pagat ${pad(m)}/${Y}`, party: 'Punonjësit', amount: -Number(run.net), match: { lines: [{ accountId: this.acc['2300'], amount: run.net }] } });
      const atk = day(m + 1, 14);
      if (atk) {
        const pension = r2(Number(run.pensionEmployee) + Number(run.pensionEmployer));
        const lines = [{ accountId: this.acc['2320'], amount: money(pension) }];
        if (Number(run.tax) > 0) lines.push({ accountId: this.acc['2310'], amount: run.tax });
        this.tx({ date: atk, text: `Tatimi dhe kontributet ${pad(m)}/${Y}`, party: 'ATK / Trusti', amount: -r2(pension + Number(run.tax)), match: { lines } });
        // Deklarata e pagave e dorëzuar në EDI (paneli e quan afatin të kryer vetëm me këtë shënim)
        await this.api.post(this.p('/declarations'), { kind: 'payroll', year: Y, month: m, filedOn: day(m + 1, 12) ?? atk, reference: `EDI-P-${pad(m)}` });
      }
    }
  }
  /** Deklaratat e TVSH-së të dorëzuara më 18 të muajit pasues (muaji i fundit mbetet pa shënim, për panelin). */
  async vatDeclarations() {
    for (const m of months) {
      const filedOn = day(m + 1, 18);
      if (!filedOn) break;
      await this.api.post(this.p('/declarations'), { kind: 'vat', year: Y, month: m, filedOn, reference: `EDI-TVSH-${pad(m)}` });
    }
  }
  /** Këstet tremujore të tatimit në të ardhura: deklarohen dhe paguhen deri më 15 të muajit pas tremujorit. */
  async prepayments(settings: J | null, how: 'bank' | 'cash', quarters = [1, 2, 3, 4], payDay = 14) {
    if (settings) await this.api.put(this.p(`/prepayments/${Y}/settings`), settings);
    for (const q of quarters) {
      const due = day(q * 3 + 1, payDay);
      if (!due) break;
      const d = await this.api.post(this.p(`/prepayments/${Y}/${q}`), {});
      if (Number(d.amount) <= 0) continue;
      const text = `Kësti i tatimit në të ardhura T${q}/${Y}`;
      if (how === 'bank') this.tx({ date: due, text, party: 'ATK', amount: -Number(d.amount), match: { lines: [{ accountId: this.acc['2400'], amount: d.amount }] } });
      else await this.cash({ kind: 'payment', date: due, person: 'ATK', description: text, lines: [{ accountId: this.acc['2400'], amount: d.amount }] });
    }
  }
  /** TVSH-ja e muajit paguhet deri më 20 të muajit pasues. */
  async payVat() {
    for (const m of months) {
      const due = day(m + 1, 19);
      if (!due) break;
      const v = await this.api.get(this.p(`/vat?year=${Y}&month=${m}`));
      const payable = Number(v.summary.payable);
      if (payable > 0) this.tx({ date: due, text: `TVSH ${pad(m)}/${Y}`, party: 'ATK', amount: -payable, match: { lines: [{ accountId: this.acc['2200'], amount: money(payable) }] } });
    }
  }
  bankFees() {
    for (const m of months) {
      const d = day(m, 28);
      if (d) this.tx({ date: d, text: 'Tarifë mirëmbajtjeje e llogarisë', party: '', amount: -3.5, match: { lines: [{ accountId: this.acc['5600'], amount: '3.50' }] } });
    }
  }
  /** Amortizimi mujor deri në muajin e dhënë (muajt pa asgjë për të amortizuar kapërcehen). */
  async depreciate(until: number) {
    for (const m of months) {
      if (m > until) break;
      const p = await this.api.post(this.p('/assets/depreciation/preview'), { year: Y, month: m });
      if (p.lines.length) await this.api.post(this.p('/assets/depreciation'), { year: Y, month: m });
    }
  }
  async closePeriods(until: number) {
    for (const m of months) if (m <= until) await this.api.post(this.p(`/periods/${Y}/${m}/close`));
  }
}

/** Si paguhen faturat e shitjes: shumica me bankë, disa me para në dorë, disa vonë ose aspak. */
function salesPaymentPlan(inv: { issueDate: string; dueDate: string | null; total: number }, lateCustomer: boolean) {
  const due = inv.dueDate ?? inv.issueDate;
  const recent = inv.issueDate >= addDays(TODAY, -120);
  const x = rand();
  // Klientët e vonuar: faturat e muajve të fundit mbeten pa paguar, të vjetrat paguhen me vonesë.
  if (lateCustomer) {
    if (recent && x < 0.45) return null;
    return { how: 'bank' as const, date: addDays(due, int(10, 45)), amount: inv.total };
  }
  if (x < 0.7) return { how: 'bank' as const, date: addDays(due, int(-6, 4)), amount: inv.total };
  // Me para në dorë vetëm deri në 2.000 € (Vendimi Nr. 19/2026); mbi këtë paguhet me bankë.
  if (x < 0.82) return { how: inv.total <= 2000 ? 'cash' as const : 'bank' as const, date: addDays(inv.issueDate, int(0, 3)), amount: inv.total };
  if (x < 0.87) return { how: 'bank' as const, date: addDays(due, int(0, 10)), amount: r2(inv.total * pick([0.3, 0.5, 0.6])) };
  if (x < 0.97) return { how: 'bank' as const, date: addDays(due, int(8, 30)), amount: inv.total };
  return recent ? null : { how: 'bank' as const, date: addDays(due, int(30, 60)), amount: inv.total };
}

// ---------- 1. Market Dardania: tregti me pakicë, TVSH, inventar, fiskalizim, import ----------

const ITEMS = [
  { code: 'K001', barcode: '3800100000017', name: 'Kafe espresso 1kg', unit: 'kg', vat: 18, cost: 8.2, sale: 14.75, monthly: 40 },
  { code: 'K002', barcode: '3800100000024', name: 'Kafe turke 500g', unit: 'copë', vat: 18, cost: 2.9, sale: 4.8, monthly: 120 },
  { code: 'S001', barcode: '3800100000031', name: 'Sheqer 1kg', unit: 'kg', vat: 8, cost: 0.72, sale: 1.2, monthly: 300 },
  { code: 'M001', barcode: '3800100000048', name: 'Miell T-500 25kg', unit: 'thes', vat: 8, cost: 11.5, sale: 17.9, monthly: 30 },
  { code: 'V001', barcode: '3800100000055', name: 'Vaj luledielli 1L', unit: 'copë', vat: 8, cost: 1.35, sale: 2.2, monthly: 400 },
  { code: 'Q001', barcode: '3800100000062', name: 'Qumësht 1L', unit: 'copë', vat: 8, cost: 0.62, sale: 0.99, monthly: 500 },
  { code: 'U001', barcode: '3800100000079', name: 'Ujë mineral 1.5L', unit: 'copë', vat: 18, cost: 0.22, sale: 0.45, monthly: 1200 },
  { code: 'L001', barcode: '3800100000086', name: 'Lëng portokalli 1L', unit: 'copë', vat: 18, cost: 0.85, sale: 1.6, monthly: 300 },
  { code: 'C001', barcode: '3800100000093', name: 'Çokollatë qumështi 100g', unit: 'copë', vat: 18, cost: 0.55, sale: 1.1, monthly: 400 },
  { code: 'D001', barcode: '3800100000109', name: 'Detergjent rrobash 3L', unit: 'copë', vat: 18, cost: 3.1, sale: 5.5, monthly: 60 },
  // Peshohet: etiketa e peshores 21 00123 PPPPP K (PLU 00123, pesha në gramë) gjen artikullin me barkodin 2100123
  { code: 'DJ01', barcode: '2100123', name: 'Djathë i bardhë (në peshore)', unit: 'kg', vat: 8, cost: 4.2, sale: 6.9, monthly: 60 },
];
const FOOD = ['K001', 'K002', 'S001', 'M001', 'V001', 'C001', 'DJ01'];
const DRINKS = ['Q001', 'U001', 'L001'];

async function market(api: Api, firmId: string) {
  const b = new Biz(api, (await api.post('/businesses', { firmId, name: 'Market Dardania Sh.p.k.', categoryKey: 'retail', legalForm: 'shpk', vatRegistered: true, nui: '810123456', vatNumber: '330123456', address: 'Rr. Agim Ramadani 15', municipality: 'Prishtinë' })).id, 'Market Dardania Sh.p.k.');
  await b.load();
  b.bankId = (await api.post(b.p('/bank/accounts'), { name: 'Banka kryesore', iban: 'XK051212012345678906' })).id;
  b.cashId = (await api.post(b.p('/cash/registers'), { name: 'Arka kryesore' })).id;

  const sup = {
    food: await b.partner({ name: 'Agro-Distribucioni Sh.p.k.', isCustomer: false, isSupplier: true, nui: '810200001', email: 'shitja@agro-distribucioni.test', address: 'Fushë Kosovë' }),
    drinks: await b.partner({ name: 'Pije Freskuese Sh.p.k.', isCustomer: false, isSupplier: true, nui: '810200002', address: 'Ferizaj' }),
    clean: await b.partner({ name: 'Higjiena Plus Sh.p.k.', isCustomer: false, isSupplier: true, nui: '810200003' }),
    rent: await b.partner({ name: 'Qendra Tregtare Lakrishte', isCustomer: false, isSupplier: true, nui: '810200004' }),
    power: await b.partner({ name: 'Furnizimi me Energji Sh.a.', isCustomer: false, isSupplier: true, nui: '810200005' }),
    phone: await b.partner({ name: 'Rrjeti Telefonik Sh.a.', isCustomer: false, isSupplier: true, nui: '810200006' }),
    abroad: await b.partner({ name: 'Macchine Caffè Adriatica Srl', isCustomer: false, isSupplier: true, address: 'Bari, Itali' }),
  };
  const customers = [
    { name: 'Hotel Dukagjini', email: 'financa@hotel-dukagjini.test', late: false },
    { name: 'Restorant Liqeni', email: 'kontabiliteti@restorant-liqeni.test', late: true },
    { name: 'Kafe Ura', email: 'kafeura@example.test', late: false },
    { name: 'Kopshti i Fëmijëve Lulet', email: 'administrata@kopshti-lulet.test', late: false },
    { name: 'Shkolla Fillore Dielli', email: null, late: false },
    { name: 'Pastiçeri Ëmbëlsira', email: 'emb@example.test', late: true },
  ];
  const cust = [];
  for (const [i, c] of customers.entries()) {
    cust.push({ ...c, id: await b.partner({ name: c.name, isCustomer: true, nui: `81030000${i + 1}`, email: c.email, phone: `+383 44 100 ${200 + i}`, address: 'Prishtinë' }) });
  }

  // Artikujt dhe magazinat
  const item: Record<string, { id: string } & (typeof ITEMS)[number]> = {};
  for (const it of ITEMS) {
    const r = await api.post(b.p('/inventory/items'), { code: it.code, barcode: it.barcode, name: it.name, unit: it.unit, vatRate: it.vat, salePrice: money(it.sale) });
    item[it.code] = { ...it, id: r.id };
  }
  const main = (await api.get(b.p('/inventory/warehouses')))[0].id as string;
  const shop = (await api.post(b.p('/inventory/warehouses'), { name: 'Dyqani në qendër' })).id as string;
  const stock: Record<string, Record<string, number>> = { [main]: {}, [shop]: {} };
  for (const it of ITEMS) {
    stock[main][it.code] = 0;
    stock[shop][it.code] = 0;
  }

  // Gjendja fillestare më 1 janar: banka, arka, kapitali dhe faturat e hapura nga viti i kaluar
  await api.put(b.p('/opening'), {
    date: `${Y}-01-01`,
    lines: [
      { accountId: b.acc['1110'], debit: '24500' },
      { accountId: b.acc['1100'], debit: '650' },
      { accountId: b.acc['3100'], credit: '20000' },
      { accountId: b.acc['3200'], credit: money(24500 + 650 + 1416 - 20000 - 944) },
    ],
    invoices: [
      { kind: 'sales', partnerId: cust[0].id, number: `${Y - 1}-0418`, issueDate: `${Y - 1}-12-18`, dueDate: `${Y}-01-17`, amount: '1416' },
      { kind: 'purchase', partnerId: sup.food, number: 'AD-9921', issueDate: `${Y - 1}-12-22`, dueDate: `${Y}-01-21`, amount: '944' },
    ],
  });
  await api.post(b.p('/opening/post'));
  b.cashBal = 650;
  const openInv: J[] = await api.get(b.p('/invoices'));
  for (const inv of openInv.filter((i) => i.opening)) {
    const date = inv.kind === 'sales' ? `${Y}-01-15` : `${Y}-01-20`;
    b.payInvoiceByBank(inv, date, Number(inv.total), inv.partnerName ?? '', inv.kind === 'sales');
  }

  const unpaidPurchases: { inv: J; party: string }[] = [];
  for (const m of months) {
    const season = 0.85 + 0.3 * Math.sin(((m - 3) / 12) * 2 * Math.PI) + between(-0.05, 0.05);

    // Qiraja, energjia, telefonia
    const rentDate = day(m, 1);
    if (rentDate) {
      const inv = await b.invoice({ kind: 'purchase', partnerId: sup.rent, number: `QL-${Y}-${pad(m)}`, issueDate: rentDate, dueDate: day(m, 5) ?? rentDate, lines: [{ description: `Qiraja e lokalit ${pad(m)}/${Y}`, accountId: b.acc['5300'], quantity: 1, unitPrice: 600, vatRate: 0 }] });
      b.payInvoiceByBank(inv, addDays(rentDate, 3), inv.total, 'Qendra Tregtare Lakrishte', false);
    }
    const powerDate = day(m, 10);
    if (powerDate) {
      const kwh = r2((m <= 2 || m >= 11 ? 260 : 190) * between(0.9, 1.1));
      const inv = await b.invoice({ kind: 'purchase', partnerId: sup.power, number: `FE-${m}${int(1000, 9999)}`, issueDate: powerDate, dueDate: addDays(powerDate, 15), lines: [{ description: 'Energjia elektrike', accountId: b.acc['5400'], quantity: 1, unitPrice: kwh, vatRate: 8 }] });
      b.payInvoiceByBank(inv, addDays(powerDate, int(8, 14)), inv.total, 'Furnizimi me Energji Sh.a.', false);
    }
    const phoneDate = day(m, 12);
    if (phoneDate) {
      const inv = await b.invoice({ kind: 'purchase', partnerId: sup.phone, number: `RT-${Y}${pad(m)}-77`, issueDate: phoneDate, dueDate: addDays(phoneDate, 10), lines: [{ description: 'Interneti dhe telefonia', accountId: b.acc['5900'], quantity: 1, unitPrice: 39.9, vatRate: 18 }] });
      b.payInvoiceByBank(inv, addDays(phoneDate, 9), inv.total, 'Rrjeti Telefonik Sh.a.', false);
    }

    // Blerja e mallrave
    const buy = async (supplier: string, party: string, codes: string[], d: number, prefix: string, terms: number) => {
      const date = day(m, d);
      if (!date) return;
      const lines = codes.map((c) => {
        const it = item[c];
        const qty = Math.max(1, Math.round(it.monthly * 3 * season * between(0.9, 1.15)));
        stock[main][c] += qty;
        return { description: it.name, accountId: b.acc['1300'], itemId: it.id, quantity: qty, unitPrice: r4(it.cost * between(0.97, 1.04)), vatRate: it.vat };
      });
      const inv = await b.invoice({ kind: 'purchase', partnerId: supplier, number: `${prefix}-${Y}${pad(m)}${int(10, 99)}`, issueDate: date, dueDate: addDays(date, terms), warehouseId: main, lines });
      const payDate = addDays(date, terms + int(-3, 2));
      if (payDate <= addDays(TODAY, -1)) b.payInvoiceByBank(inv, payDate, inv.total, party, false);
      else unpaidPurchases.push({ inv, party });
    };
    await buy(sup.food, 'Agro-Distribucioni Sh.p.k.', FOOD, 2, 'AD', 30);
    await buy(sup.drinks, 'Pije Freskuese Sh.p.k.', DRINKS, 3, 'PF', 15);
    if (m % 2 === 1) await buy(sup.clean, 'Higjiena Plus Sh.p.k.', ['D001'], 4, 'HP', 20);

    // Transferim në dyqan dhe mall i skaduar
    const trDate = day(m, 6);
    if (trDate) {
      const lines = ['U001', 'C001', 'L001', 'K002'].map((c) => {
        const q = Math.floor(stock[main][c] * 0.12);
        stock[main][c] -= q;
        stock[shop][c] += q;
        return { itemId: item[c].id, quantity: q };
      }).filter((l) => l.quantity > 0);
      await api.post(b.p('/inventory/documents'), { kind: 'transfer', date: trDate, warehouseId: main, toWarehouseId: shop, description: 'Furnizimi i dyqanit në qendër', lines });
    }
    const exDate = day(m, 25);
    if (exDate && stock[shop].L001 >= 4) {
      const q = int(2, 4);
      stock[shop].L001 -= q;
      await api.post(b.p('/inventory/documents'), { kind: 'issue', date: exDate, warehouseId: shop, description: 'Lëng me afat të skaduar', counterpartAccountId: b.acc['5900'], lines: [{ itemId: item.L001.id, quantity: q }] });
    }

    // Shitjet me faturë
    const count = int(10, 14);
    for (let k = 0; k < count; k++) {
      const date = day(m, 5 + Math.floor((k * 22) / count) + int(0, 2));
      if (!date) break;
      const c = pick(cust);
      const codes = [...ITEMS].sort(() => rand() - 0.5).slice(0, int(2, 4)).map((i) => i.code);
      const lines = codes.map((code) => {
        const it = item[code];
        const qty = Math.min(Math.floor(stock[main][code]), Math.floor((stock[main][code] * 0.88) / (count - k) * between(0.6, 1.3)));
        if (qty < 1) return null;
        stock[main][code] -= qty;
        return { description: it.name, accountId: b.acc['4100'], itemId: it.id, quantity: qty, unitPrice: r4((it.sale / (1 + it.vat / 100)) * between(0.97, 1.0)), vatRate: it.vat };
      }).filter(Boolean);
      if (!lines.length) continue;
      const inv = await b.invoice({ kind: 'sales', partnerId: c.id, issueDate: date, dueDate: addDays(date, 15), warehouseId: main, lines });
      const plan = salesPaymentPlan(inv, c.late);
      if (!plan || plan.date > TODAY) continue;
      await b.payInvoice(inv, plan, c.name);
    }

    // Shpenzime të vogla nga arka
    const cashDate = day(m, 18);
    if (cashDate) await b.cash({ kind: 'payment', date: cashDate, person: 'Arben Hoxha', description: 'Material pastrimi dhe zyre', lines: [{ accountId: b.acc['5900'], amount: money(between(18, 45)) }] });
    b.deposit(day(m, 27));
  }

  // Import nga Italia: makinë kafeje (pajisje), me deklaratë doganore
  const impDate = day(5, 14);
  if (impDate) {
    const inv = await b.invoice({ kind: 'purchase', partnerId: sup.abroad, number: 'MCA-2026-311', issueDate: impDate, dueDate: addDays(impDate, 30), lines: [{ description: 'Makinë kafeje profesionale me dy grupe', accountId: b.acc['1600'], quantity: 1, unitPrice: 3200, vatRate: 0 }] });
    const duty = 320;
    const vat = r2((3200 + duty) * 0.18);
    const dudDate = addDays(impDate, 3);
    await api.post(b.p('/customs'), { number: `DUD-${Y}-${int(10000, 99999)}`, date: dudDate, purchaseInvoiceId: inv.id, customsValue: '3200', duty: money(duty), excise: '0', vatBase18: money(3200 + duty), vat18: money(vat), vatBase8: '0', vat8: '0', costAccountId: b.acc['1600'], creditAccountId: b.acc['2150'] });
    b.tx({ date: addDays(dudDate, 1), text: 'Dogana dhe TVSH në import', party: 'Dogana e Kosovës', amount: -r2(duty + vat), match: { lines: [{ accountId: b.acc['2150'], amount: money(duty + vat) }] } });
    b.payInvoiceByBank(inv, addDays(impDate, 28), 3200, 'Macchine Caffè Adriatica Srl', false);
    // Kosto e asetit = vlera + dogana (TVSH-ja e importit zbritet)
    await api.post(b.p('/assets'), { name: 'Makinë kafeje profesionale me dy grupe', accountId: b.acc['1600'], acquisitionDate: dudDate, cost: money(3200 + duty), lifeMonths: 60, taxCategory: 'machinery', notes: `Import nga Italia, fatura MCA-2026-311` });
  }

  // Numërimi i magazinës në fund të muajit të kaluar: pak mungesa
  const countDate = day(CUR_MONTH - 1, 28);
  if (countDate) {
    const book: J[] = await api.get(b.p(`/inventory/items?warehouseId=${main}`));
    const lines = book.filter((i) => ['C001', 'V001', 'U001'].includes(i.code)).map((i) => ({ itemId: i.id, counted: String(Math.max(0, Math.floor(Number(i.quantity)) - int(1, 6))) }));
    await api.post(b.p('/inventory/documents'), { kind: 'count', date: countDate, warehouseId: main, description: 'Inventarizimi mujor', lines });
  }

  // Punonjësit dhe pagat
  const staff = [
    { firstName: 'Arben', lastName: 'Hoxha', position: 'Menaxher i dyqanit', gross: 850 },
    { firstName: 'Drita', lastName: 'Berisha', position: 'Arkëtare', gross: 520 },
    { firstName: 'Ilir', lastName: 'Krasniqi', position: 'Magazinier', gross: 480 },
  ];
  const emp = [];
  for (const [i, s] of staff.entries()) {
    const r = await api.post(b.p('/payroll/employees'), { firstName: s.firstName, lastName: s.lastName, position: s.position, personalNo: `11${String(i + 1).padStart(8, '0')}`, startDate: `${Y - 2}-03-01`, grossSalary: money(s.gross), iban: `XK0512120000000001${pad(i + 1)}` });
    emp.push({ id: r.id, gross: s.gross });
  }
  await b.payroll(emp, CUR_MONTH - 1);
  await b.payVat();
  b.bankFees();
  // Dy lëvizje pa përputhur, që të shihen te detyrat
  b.tx({ date: day(CUR_MONTH, 2) ?? TODAY, text: 'Pagesë pa referencë', party: 'Klient i panjohur', amount: 250 });
  b.tx({ date: day(CUR_MONTH, 3) ?? TODAY, text: 'Komision për transfertë ndërkombëtare', party: '', amount: -12 });
  // Këstet sipas fitimit të vërtetë të vitit (viti i parë në aplikacion)
  await b.prepayments({ regime: 'corporate', method: 'actual' }, 'bank');
  await b.importBank();

  // Fiskalizimi: pajisja dhe kuponët e sotëm (mjedisi i simulimit)
  const device = (await api.post(b.p('/fiscal/devices'), { name: 'Arka 1', branchId: 1, posId: 1, location: 'Prishtinë', cashRegisterId: b.cashId, revenueAccountId: b.acc['4100'] })).id;
  const book: J[] = await api.get(b.p(`/inventory/items?warehouseId=${main}`));
  const qty = Object.fromEntries(book.map((i) => [i.code, Number(i.quantity)]));
  let coupons = 0;
  let lastCoupon: J | undefined;
  for (let k = 0; k < 14; k++) {
    const its = [...ITEMS].sort(() => rand() - 0.5).slice(0, int(1, 4)).map((it) => {
      const q = int(1, 3);
      if (qty[it.code] < q) return null;
      qty[it.code] -= q;
      return { name: it.name, unit: it.unit, itemId: item[it.code].id, quantity: String(q), unitPrice: money(it.sale), tax: String(it.vat) };
    }).filter(Boolean) as J[];
    if (!its.length) continue;
    const total = money(its.reduce((s, i) => s + Number(i.quantity) * Number(i.unitPrice), 0));
    lastCoupon = await api.post(b.p('/fiscal/coupons'), { deviceId: device, items: its, payments: [{ kind: rand() < 0.7 ? 'cash' : 'card', amount: total }] });
    coupons++;
  }
  // Një kupon me zbritje 10% në rresht (te ATK: TotalDiscount)
  const promo = ITEMS.find((it) => qty[it.code] >= 4);
  if (promo) {
    const grossC = 2 * Math.round(promo.sale * 100);
    const totalC = grossC - Math.round(grossC / 10);
    await api.post(b.p('/fiscal/coupons'), {
      deviceId: device, payments: [{ kind: 'cash', amount: (totalC / 100).toFixed(2) }],
      items: [{ name: promo.name, unit: promo.unit, itemId: item[promo.code].id, quantity: '2', unitPrice: money(promo.sale), tax: String(promo.vat), discountPercent: '10' }],
    });
    qty[promo.code] -= 2;
    coupons++;
  }
  // Një blerës kthen në arkë një copë nga rreshti i parë i kuponit të fundit: kupon kthimi, paratë i kthehen në dorë
  if (lastCoupon) {
    await api.post(b.p(`/fiscal/coupons/${lastCoupon.id}/return`), { items: [{ lineNo: 1, quantity: '1' }], refundKind: 'cash' });
    coupons++;
  }

  // Blloku rezervë: arka ra para pak orësh (mungesë rryme); shitjet u shkruan në kupona letre dhe u regjistruan
  // pas rikthimit me kohën e letrës. Një kupon letre u prish dhe shënohet si i tillë.
  const outStart = new Date(Math.floor((Date.now() - 3 * 3_600_000) / 60_000) * 60_000);
  if (kosovoDay(outStart).slice(0, 7) === TODAY.slice(0, 7)) {
    const bookId = (await api.post(b.p('/fiscal/backup/books'), { deviceId: device, series: 'MD', firstNo: 1, lastNo: 50, receivedOn: day(CUR_MONTH, 1) ?? TODAY, note: 'Vulosur nga ATK-ja, zyra rajonale Prishtinë' })).id;
    const outageId = (await api.post(b.p('/fiscal/backup/outages'), { deviceId: device, startedAt: outStart.toISOString(), reason: 'Mungesë e rrymës, kompjuteri i arkës nuk ndizej' })).id;
    const paper = ITEMS.filter((it) => qty[it.code] >= 3).slice(0, 3);
    let no = 1;
    for (const [k, it] of paper.entries()) {
      if (k === 1) {
        await api.post(b.p('/fiscal/backup/void'), { bookId, outageId, number: no++, reason: 'Shuma u shkrua gabim, kuponi u gris' });
      }
      const at = new Date(outStart.getTime() + (20 + k * 30) * 60_000).toISOString();
      const total = money(2 * it.sale);
      await api.post(b.p('/fiscal/backup/coupons'), {
        bookId, number: no++, issuedAt: at, payments: [{ kind: 'cash', amount: total }],
        items: [{ name: it.name, unit: it.unit, itemId: item[it.code].id, quantity: '2', unitPrice: money(it.sale), tax: String(it.vat) }],
      });
      qty[it.code] -= 2;
      coupons++;
    }
    await api.patch(b.p(`/fiscal/backup/outages/${outageId}`), { endedAt: new Date(outStart.getTime() + 110 * 60_000).toISOString(), notice: 'Rryma u kthye, arka punon sërish' });
  }

  // Kthimet nga blerësit (nota krediti): malli i kthyer hyn në magazinë dhe ul borxhin e faturës;
  // zbritja pas faturës së paguar në dorë krijon detyrim për kthim (2120) që paguhet nga arka.
  const retItem = [...ITEMS].filter((i) => (qty as Record<string, number>)[i.code] >= 10).sort((x, y) => y.sale - x.sale)[0];
  const retCode = retItem.code;
  const retInv = await b.invoice({
    kind: 'sales', partnerId: cust[0].id, issueDate: TODAY, dueDate: addDays(TODAY, 15), warehouseId: main,
    lines: [{ description: retItem.name, accountId: b.acc['4100'], itemId: item[retCode].id, quantity: 6, unitPrice: r4(retItem.sale / (1 + retItem.vat / 100)), vatRate: retItem.vat }],
  });
  const retFull = await api.get(b.p(`/invoices/${retInv.id}`));
  await api.post(b.p('/credit-notes'), {
    invoiceId: retInv.id, issueDate: TODAY, reason: 'Kthim malli: dy pako me paketim të dëmtuar', returnGoods: true, warehouseId: main,
    lines: [{ invoiceLineId: retFull.lines[0].id, quantity: 2 }],
  });
  const cashPaid = (await api.get(b.p('/invoices?kind=sales&status=issued'))).find((i: J) => Number(i.paid) === Number(i.total) && i.issueDate < TODAY);
  if (cashPaid) {
    const full = await api.get(b.p(`/invoices/${cashPaid.id}`));
    const line = full.lines[0];
    const disc = await api.post(b.p('/credit-notes'), {
      invoiceId: full.id, issueDate: TODAY, reason: 'Zbritje 10% pas faturës: malli u dorëzua me vonesë',
      lines: [{ invoiceLineId: line.id, quantity: line.quantity, unitPrice: r4(Number(line.unitPrice) * 0.1) }],
    });
    await b.cash({ kind: 'payment', date: TODAY, partnerId: full.partnerId, description: `Kthim parash për notën e kreditit ${disc.number}`, lines: [{ accountId: b.acc['2120'], amount: disc.refund }] });
  }

  // Kthim te furnitori: mall me defekt nga një blerje e paguar; furnitori na detyrohet (1210) dhe e kthen në arkë.
  const paidBuys = (await api.get(b.p('/invoices?kind=purchase&status=issued'))).filter((i: J) => Number(i.paid) === Number(i.total) && i.issueDate < TODAY);
  for (const pb of paidBuys) {
    const full = await api.get(b.p(`/invoices/${pb.id}`));
    const line = full.lines.find((l: J) => l.itemId && (qty as Record<string, number>)[l.itemCode] >= 5 && Number(l.quantity) >= 2);
    if (!line) continue;
    // Dokumenti e lëshojmë ne ("Kthim malli te furnitori", KF-…), pa notë të furnitorit, me rabatin ekstra 3% të marrëveshjes
    const sn = await api.post(b.p('/credit-notes'), {
      invoiceId: full.id, issueDate: TODAY, reason: 'Kthim te furnitori: dy njësi me defekt', returnGoods: true,
      lines: [{ invoiceLineId: line.id, quantity: 2, extraDiscountPercent: 3 }],
    });
    await api.post(b.p(`/credit-notes/${sn.id}/email`), { to: 'kthime@furnitori.test', message: 'Ju dërgojmë dokumentin e kthimit për dy njësitë me defekt.' });
    await b.cash({ kind: 'receipt', date: TODAY, partnerId: full.partnerId, description: `Kthim parash nga furnitori për dokumentin ${sn.ownNumber}`, lines: [{ accountId: b.acc['1210'], amount: sn.refund }] });
    break;
  }

  // Drafte që presin
  await b.invoice({ kind: 'sales', partnerId: cust[2].id, issueDate: TODAY, dueDate: addDays(TODAY, 15), warehouseId: main, lines: [{ description: item.K001.name, accountId: b.acc['4100'], itemId: item.K001.id, quantity: 2, unitPrice: 11.5, vatRate: 18 }] }, false);
  await b.invoice({ kind: 'purchase', partnerId: sup.clean, number: `HP-${Y}-DRAFT`, issueDate: TODAY, lines: [{ description: 'Qese plastike', accountId: b.acc['5900'], quantity: 500, unitPrice: 0.04, vatRate: 18 }] }, false);

  await b.depreciate(CUR_MONTH - 1);
  await api.put(b.p('/reminders/settings'), { enabled: true, steps: [3, 15, 30], replyTo: 'financa@market-dardania.test', message: '' });
  const rem = await api.post(b.p('/reminders/run'), { date: TODAY });
  await b.closePeriods(CUR_MONTH - 2);
  await b.vatDeclarations();
  // Fatura e fundit e lëshuar dërgohet me email (pa SMTP vetëm regjistrohet)
  const lastSale = (await api.get(b.p('/invoices?kind=sales&status=issued')))[0];
  if (lastSale) await api.post(b.p(`/invoices/${lastSale.id}/email`), { to: 'financa@hotel-dukagjini.test', message: 'Ju dërgojmë faturën e muajit. Faleminderit!' }).catch(() => undefined);
  // Turnet e arkës: një i mbyllur me mungesë 0,40 €; turnin e pasdites e hap arkëtarja (shih shopFloor)
  const reg = (await api.get(b.p('/cash/registers'))).find((r: J) => r.id === b.cashId);
  const s1 = await api.post(b.p(`/cash/registers/${b.cashId}/shifts`), { counted: reg.balance, note: 'Turni i mëngjesit' });
  await api.post(b.p(`/cash/shifts/${s1.id}/close`), { counted: (Number(reg.balance) - 0.4).toFixed(2), note: 'Mungojnë 40 cent: kusur i gabuar' });
  return { b, coupons, reminders: rem };
}

// ---------- 2. Studio Arkitekture Bardhi: shërbime, TVSH, pa inventar ----------

async function studio(api: Api, firmId: string) {
  const b = new Biz(api, (await api.post('/businesses', { firmId, name: 'Studio Arkitekture Bardhi', categoryKey: 'services', legalForm: 'bi', vatRegistered: true, nui: '810654321', vatNumber: '330654321', address: 'Rr. UÇK 44', municipality: 'Prishtinë' })).id, 'Studio Arkitekture Bardhi');
  await b.load();
  b.bankId = (await api.post(b.p('/bank/accounts'), { name: 'Llogaria e biznesit', iban: 'XK051301001234567891' })).id;
  b.cashId = (await api.post(b.p('/cash/registers'), { name: 'Arka e zyrës' })).id;
  await api.put(b.p('/opening'), { date: `${Y}-01-01`, lines: [{ accountId: b.acc['1110'], debit: '9200' }, { accountId: b.acc['1100'], debit: '300' }, { accountId: b.acc['1600'], debit: '4800' }, { accountId: b.acc['1690'], credit: '2190' }, { accountId: b.acc['3100'], credit: '5000' }, { accountId: b.acc['3200'], credit: '7110' }] });
  await api.post(b.p('/opening/post'));
  // Pajisjet e sjella nga vitet e kaluara: kosto dhe amortizimi i akumuluar në gjendjen fillestare, jeta e mbetur nga janari
  await api.post(b.p('/assets'), { name: 'Kompjuterë dhe monitorë (4 vende pune)', accountId: b.acc['1600'], acquisitionDate: `${Y - 3}-03-10`, cost: '3000', openingAccumulated: '1650', lifeMonths: 27, depreciationStart: `${Y}-01-01`, taxCategory: 'computers' });
  await api.post(b.p('/assets'), { name: 'Ploter A0 HP DesignJet', accountId: b.acc['1600'], acquisitionDate: `${Y - 2}-06-20`, cost: '1800', openingAccumulated: '540', lifeMonths: 42, depreciationStart: `${Y}-01-01`, taxCategory: 'computers' });
  b.cashBal = 300;

  const clients = [
    { name: 'Ndërtimi Kosova Sh.p.k.', email: 'zyra@ndertimi-kosova.test', late: false, size: 1 },
    { name: 'Komuna e Demo-s', email: 'prokurimi@komuna-demo.test', late: true, size: 1.4 },
    { name: 'Rezidenca Arbëria', email: 'info@rezidenca-arberia.test', late: false, size: 0.8 },
    { name: 'Agim Gashi', email: 'agim.gashi@example.test', late: false, size: 0.4 },
  ];
  const cl = [];
  for (const [i, c] of clients.entries()) cl.push({ ...c, id: await b.partner({ name: c.name, nui: i < 3 ? `81040000${i + 1}` : null, email: c.email }) });
  const landlord = await b.partner({ name: 'Pronat Bardhi', isCustomer: false, isSupplier: true });
  const software = await b.partner({ name: 'Licenca CAD Sh.p.k.', isCustomer: false, isSupplier: true, nui: '810500001' });
  const print = await b.partner({ name: 'Shtypshkronja Vizioni', isCustomer: false, isSupplier: true, nui: '810500002' });
  const dinner = await b.partner({ name: 'Restorant Pishat', isCustomer: false, isSupplier: true, nui: '810500003' });
  const services = ['Projekt ideor', 'Projekt zbatues', 'Mbikëqyrje punimesh', 'Leje ndërtimi: dokumentacioni', 'Vizualizime 3D'];

  for (const m of months) {
    const rd = day(m, 1);
    if (rd) {
      const inv = await b.invoice({ kind: 'purchase', partnerId: landlord, number: `QB-${pad(m)}`, issueDate: rd, dueDate: day(m, 5) ?? rd, lines: [{ description: 'Qiraja e zyrës', accountId: b.acc['5300'], quantity: 1, unitPrice: 450, vatRate: 0 }] });
      b.payInvoiceByBank(inv, addDays(rd, 2), inv.total, 'Pronat Bardhi', false);
    }
    const sd = day(m, 7);
    if (sd) {
      const inv = await b.invoice({ kind: 'purchase', partnerId: software, number: `LC-${Y}-${pad(m)}`, issueDate: sd, dueDate: addDays(sd, 10), lines: [{ description: 'Abonimi në programin CAD (3 licenca)', accountId: b.acc['5900'], quantity: 3, unitPrice: 59, vatRate: 18 }] });
      b.payInvoiceByBank(inv, addDays(sd, 6), inv.total, 'Licenca CAD Sh.p.k.', false);
    }
    if (m % 2 === 0 && day(m, 19)) {
      // Darkë pune me klientë: TVSH e përfaqësimit nuk zbritet (shkon në kosto)
      const d = day(m, 19)!;
      const inv = await b.invoice({ kind: 'purchase', partnerId: dinner, number: `RP-${pad(m)}19`, issueDate: d, dueDate: d, lines: [{ description: 'Darkë pune me investitorin', accountId: b.acc['5900'], quantity: 1, unitPrice: 72, vatRate: 18, vatDeductible: false }] });
      b.payInvoiceByBank(inv, d, inv.total, 'Restorant Pishat', false);
    }
    if (m % 3 === 0 && day(m, 16)) {
      const d = day(m, 16)!;
      const inv = await b.invoice({ kind: 'purchase', partnerId: print, number: `SV-${int(100, 999)}`, issueDate: d, dueDate: addDays(d, 20), lines: [{ description: 'Printim planesh A0', accountId: b.acc['5900'], quantity: int(20, 60), unitPrice: 3.5, vatRate: 18 }] });
      if (addDays(d, 18) < TODAY) b.payInvoiceByBank(inv, addDays(d, 18), inv.total, 'Shtypshkronja Vizioni', false);
    }
    const count = int(3, 5);
    for (let k = 0; k < count; k++) {
      const date = day(m, int(8, 27));
      if (!date) continue;
      const c = pick(cl);
      const inv = await b.invoice({ kind: 'sales', partnerId: c.id, issueDate: date, dueDate: addDays(date, 30), lines: [{ description: pick(services), accountId: b.acc['4200'], quantity: 1, unitPrice: r2(between(600, 3200) * c.size), vatRate: 18 }] });
      const plan = salesPaymentPlan(inv, c.late);
      if (!plan || plan.date > TODAY) continue;
      await b.payInvoice(inv, plan, c.name);
    }
    b.deposit(day(m, 28), 500);
  }
  // Laptop i ri në mars: fatura e blerjes në 1600, pastaj në regjistrin e aseteve
  const lapDate = day(3, 12);
  if (lapDate) {
    const tech = await b.partner({ name: 'TechPoint Sh.p.k.', isCustomer: false, isSupplier: true, nui: '810500003' });
    const inv = await b.invoice({ kind: 'purchase', partnerId: tech, number: `TP-${Y}-0412`, issueDate: lapDate, dueDate: addDays(lapDate, 10), lines: [{ description: 'Laptop për vizualizime 3D', accountId: b.acc['1600'], quantity: 1, unitPrice: 1650, vatRate: 18 }] });
    b.payInvoiceByBank(inv, addDays(lapDate, 8), inv.total, 'TechPoint Sh.p.k.', false);
    const asset = await api.post(b.p('/assets'), { name: 'Laptop për vizualizime 3D', accountId: b.acc['1600'], acquisitionDate: lapDate, cost: '1650', lifeMonths: 36, taxCategory: 'computers', notes: `Fatura TP-${Y}-0412` });
    // Fatura e skanuar te blerja dhe garancia te aseti
    const scan = await demoPdf(`TechPoint Sh.p.k. · Fatura TP-${Y}-0412`, [`Data: ${lapDate}`, 'Laptop për vizualizime 3D: 1.650,00 € + TVSH 18% 297,00 € = 1.947,00 €']);
    await api.upload(b.p(`/attachments?entity=invoice&entityId=${inv.id}`), `TP-${Y}-0412.pdf`, scan, 'application/pdf');
    await api.upload(b.p(`/attachments?entity=asset&entityId=${asset.id}`), 'Garancia-laptop-24-muaj.pdf',
      await demoPdf('Fletëgarancia', ['Laptop për vizualizime 3D', 'Garancia: 24 muaj nga data e blerjes', `Blerë më ${lapDate} te TechPoint Sh.p.k.`]), 'application/pdf');
  }
  // Klient nga Gjermania: shërbime jashtë Kosovës me 0% (kutia [10a] në librin e shitjes për EDI)
  const exportDate = day(CUR_MONTH - 1, 12);
  if (exportDate) {
    const weber = await b.partner({ name: 'Architekturbüro Weber GmbH', country: 'DE', email: 'office@weber-architektur.test', address: 'Leopoldstraße 12', city: 'München' });
    await b.invoice({ kind: 'sales', partnerId: weber, issueDate: exportDate, dueDate: addDays(exportDate, 30), lines: [{ description: 'Vizualizime 3D për projektin "Wohnpark Ost"', accountId: b.acc['4200'], quantity: 1, unitPrice: 2400, vatRate: 0 }] });
  }
  const staff = [
    { firstName: 'Blerta', lastName: 'Bardhi', position: 'Arkitekte kryesore', gross: 1400 },
    { firstName: 'Faton', lastName: 'Morina', position: 'Arkitekt', gross: 900 },
    { firstName: 'Teuta', lastName: 'Rexhepi', position: 'Asistente administrative', gross: 550 },
  ];
  const emp = [];
  for (const [i, s] of staff.entries()) {
    const r = await api.post(b.p('/payroll/employees'), { firstName: s.firstName, lastName: s.lastName, position: s.position, personalNo: `12${String(i + 1).padStart(8, '0')}`, startDate: `${Y - 3}-09-01`, grossSalary: money(s.gross), iban: `XK0513010000000002${pad(i + 1)}` });
    emp.push({ id: r.id, gross: s.gross });
  }
  await b.payroll(emp, CUR_MONTH - 1);
  await b.payVat();
  b.bankFees();
  // Shoqëri me fitim edhe vitin e kaluar: këstet sipas tatimit të deklaruar për vitin e kaluar (110% / 4)
  await b.prepayments({ regime: 'corporate', method: 'prior_year', priorYearTax: '1450' }, 'bank');
  // Drafti i deklaratës vjetore: rregullimet që kontabilisti i di para fundit të vitit
  await api.put(b.p(`/annual-return/${Y}`), { adjustments: [
    { kind: 'representation', description: 'Dreka me klientët', amount: '950' },
    { kind: 'fines', description: 'Gjobë për vonesë në deklarim', amount: '125' },
  ] });
  await b.importBank();
  await b.depreciate(CUR_MONTH - 1);
  await api.put(b.p('/reminders/settings'), { enabled: true, steps: [5, 20, 45], replyTo: 'financa@studio-bardhi.test', message: '' });
  const rem = await api.post(b.p('/reminders/run'), { date: TODAY });
  await b.closePeriods(CUR_MONTH - 2);
  await b.vatDeclarations();
  return { b, reminders: rem };
}

// ---------- 4. Ndërtimi Dukagjini: ndërtim me projekte, preventiv dhe situacione ----------

const BOQ = [
  { code: '1.1', description: 'Gërmimi i dheut me makineri', unit: 'm³', quantity: '1200', unitPrice: '6.5' },
  { code: '1.2', description: 'Mbushja me zhavor dhe ngjeshja', unit: 'm³', quantity: '600', unitPrice: '14' },
  { code: '2.1', description: 'Betoni MB30 për themele dhe pllaka', unit: 'm³', quantity: '420', unitPrice: '115' },
  { code: '2.2', description: 'Armatura B500 e përpunuar dhe e vendosur', unit: 'kg', quantity: '38000', unitPrice: '1.15' },
  { code: '3.1', description: 'Muret me bllok qeramike 25 cm', unit: 'm²', quantity: '2600', unitPrice: '22' },
  { code: '4.1', description: 'Kulmi me konstruksion druri dhe tjegulla', unit: 'm²', quantity: '1400', unitPrice: '38' },
  { code: '5.1', description: 'Suvatimi i brendshëm', unit: 'm²', quantity: '5200', unitPrice: '7.5' },
  { code: '6.1', description: 'Dyer dhe dritare PVC', unit: 'copë', quantity: '120', unitPrice: '260' },
];
/** Sa përqind e çdo pozicioni është kryer në fund të secilit muaj të kantierit (kumulative). */
const PROGRESS: Record<string, number[]> = {
  '1.1': [0.7, 1, 1, 1, 1], '1.2': [0.3, 0.9, 1, 1, 1], '2.1': [0, 0.45, 0.85, 1, 1], '2.2': [0, 0.4, 0.8, 1, 1],
  '3.1': [0, 0, 0.25, 0.6, 0.85], '4.1': [0, 0, 0, 0.2, 0.55], '5.1': [0, 0, 0, 0, 0.15], '6.1': [0, 0, 0, 0, 0],
};

async function construction(api: Api, firmId: string) {
  const b = new Biz(api, (await api.post('/businesses', { firmId, name: 'Ndërtimi Dukagjini Sh.p.k.', categoryKey: 'construction', legalForm: 'shpk', vatRegistered: true, nui: '810999111', vatNumber: '330999111', address: 'Rr. Lidhja e Prizrenit 8', municipality: 'Prizren' })).id, 'Ndërtimi Dukagjini Sh.p.k.');
  await b.load();
  b.bankId = (await api.post(b.p('/bank/accounts'), { name: 'Llogaria e kantiereve', iban: 'XK051212012345678906' })).id;
  await api.put(b.p('/opening'), { date: `${Y}-01-01`, lines: [{ accountId: b.acc['1110'], debit: '80000' }, { accountId: b.acc['3100'], credit: '80000' }] });
  await api.post(b.p('/opening/post'));
  const investor = await b.partner({ name: 'Komuna e Prizrenit', nui: '810400099', email: 'prokurimi@komuna-prizren.test' });
  const privateClient = await b.partner({ name: 'Familja Berisha', email: 'berisha@example.test' });
  const concrete = await b.partner({ name: 'Betoni Dukagjini Sh.p.k.', isCustomer: false, isSupplier: true, nui: '810600001' });
  const steel = await b.partner({ name: 'Hekurana Sh.p.k.', isCustomer: false, isSupplier: true, nui: '810600002' });
  const roofer = await b.partner({ name: 'Kulmet Gashi (nënkontraktor)', isCustomer: false, isSupplier: true, nui: '810600003' });
  const blocks = await b.partner({ name: 'Tulltorja Rahoveci', isCustomer: false, isSupplier: true, nui: '810600004' });
  const cement = (await api.post(b.p('/inventory/items'), { code: 'CEM', name: 'Çimento 25 kg', unit: 'thes', vatRate: 18 })).id;
  const wh = (await api.get(b.p('/inventory/warehouses')))[0].id;

  // Kantieri nis 5 muaj para muajit aktual; situacioni çdo fund muaji, fatura lëshohet dhe paguhet pas 30 ditësh (minus garancia)
  const start = Math.max(1, CUR_MONTH - 5);
  const school = await api.post(b.p('/projects'), {
    code: 'SH-01', name: 'Shkolla fillore në Arbanë', partnerId: investor, startDate: day(start, 3), endDate: `${Y + 1}-06-30`,
    contractValue: '288800', budget: '235000', retentionPercent: '5', revenueAccountId: b.acc['4250'], vatRate: 18,
    notes: 'Kontrata me Komunën e Prizrenit, tenderi i hapur. Garancia 5% lirohet pas pranimit teknik.',
  });
  const project = await api.post(b.p(`/projects/${school.id}/positions`), { positions: BOQ });
  const pos = new Map<string, string>(project.positions.map((x: J) => [x.code, x.id]));
  // Projekt i dytë, i vogël: shtëpi private pa preventiv (vetëm qendër kostoje dhe faturë me projekt)
  const house = await api.post(b.p('/projects'), { code: 'SHT-02', name: 'Shtëpia Berisha (rinovim)', partnerId: privateClient, startDate: day(Math.max(1, CUR_MONTH - 2), 10), contractValue: '24000', budget: '17500', vatRate: 18 });
  let situations = 0;
  for (let k = 0; k < 5; k++) {
    const m = start + k;
    const d = (n: number) => day(m, n);
    if (!d(28) || m >= CUR_MONTH) break;
    const tag = { projectId: school.id };
    const conc = await b.invoice({ kind: 'purchase', partnerId: concrete, number: `BD-${pad(m)}-${int(100, 999)}`, issueDate: d(12)!, dueDate: addDays(d(12)!, 30),
      lines: [{ description: 'Beton MB30 me pompë', accountId: b.acc['5110'], quantity: [40, 150, 170, 60, 10][k], unitPrice: 78, vatRate: 18, ...tag }] });
    b.payInvoiceByBank(conc, addDays(conc.issueDate, 28), conc.total, 'Betoni Dukagjini Sh.p.k.', false);
    if (k >= 1 && k <= 3) {
      const st = await b.invoice({ kind: 'purchase', partnerId: steel, number: `HK-${Y}-${pad(m)}`, issueDate: d(8)!, dueDate: addDays(d(8)!, 20),
        lines: [{ description: 'Hekur armature B500, i prerë dhe i lakuar', accountId: b.acc['5110'], quantity: [0, 15000, 15000, 8000][k], unitPrice: 0.82, vatRate: 18, ...tag }] });
      b.payInvoiceByBank(st, addDays(st.issueDate, 19), st.total, 'Hekurana Sh.p.k.', false);
    }
    if (k >= 2) {
      const bl = await b.invoice({ kind: 'purchase', partnerId: blocks, number: `TR-${int(1000, 9999)}`, issueDate: d(5)!, dueDate: addDays(d(5)!, 30),
        lines: [{ description: 'Bllok qeramike 25 cm (paleta)', accountId: b.acc['5110'], quantity: [0, 0, 22, 30, 22][k], unitPrice: 310, vatRate: 18, ...tag }] });
      if (addDays(bl.issueDate, 30) < TODAY) b.payInvoiceByBank(bl, addDays(bl.issueDate, 30), bl.total, 'Tulltorja Rahoveci', false);
    }
    if (k >= 3) {
      await b.invoice({ kind: 'purchase', partnerId: roofer, number: `KG-${pad(m)}`, issueDate: d(25)!, dueDate: addDays(d(25)!, 45),
        lines: [{ description: 'Punimet e kulmit sipas kontratës së nënkontraktimit', accountId: b.acc['5150'], quantity: 1, unitPrice: [0, 0, 0, 5000, 9000][k], vatRate: 18, ...tag }] });
    }
    // Çimento në magazinë, pastaj dalje për kantierin
    const cem = await b.invoice({ kind: 'purchase', partnerId: concrete, number: `BD-C-${pad(m)}`, issueDate: d(3)!, dueDate: d(3)!,
      lines: [{ description: 'Çimento 25 kg', accountId: b.acc['1300'], itemId: cement, quantity: 300, unitPrice: 5.8, vatRate: 18 }] });
    b.payInvoiceByBank(cem, cem.issueDate, cem.total, 'Betoni Dukagjini Sh.p.k.', false);
    await api.post(b.p('/inventory/documents'), { kind: 'issue', date: d(20)!, warehouseId: wh, description: 'Çimento për kantierin e shkollës', counterpartAccountId: b.acc['5110'], ...tag, lines: [{ itemId: cement, quantity: 240 }] });
    // Paga e ekipit në kantier (regjistrim me dorë, e ngarkuar projektit)
    const wages = money([4500, 6000, 7000, 7000, 6500][k]);
    await api.post(b.p('/journal'), { date: d(28)!, description: `Paga e ekipit në kantier ${pad(m)}/${Y}`, post: true, lines: [
      { accountId: b.acc['5200'], debit: wages, projectId: school.id }, { accountId: b.acc['2300'], credit: wages }] });
    b.tx({ date: d(28)!, text: `Pagat e kantierit ${pad(m)}/${Y}`, party: 'Punonjësit', amount: -Number(wages), match: { lines: [{ accountId: b.acc['2300'], amount: wages }] } });
    // Situacioni i muajit
    const lines = BOQ.map((x) => ({ positionId: pos.get(x.code)!, cumulative: String(Math.round(Number(x.quantity) * PROGRESS[x.code][k])) }))
      .filter((l) => Number(l.cumulative) > 0);
    const s = await api.post(b.p(`/projects/${school.id}/situations`), { date: d(28)!, dueDate: addDays(d(28)!, 30), lines });
    situations++;
    // Situacioni i fundit mbetet në draft për ta parë kontabilisti
    if (m === CUR_MONTH - 1) continue;
    const inv = await api.post(b.p(`/invoices/${s.invoiceId}/issue`));
    const paid = r2(Number(inv.total) - Number(s.retention));
    if (addDays(d(28)!, 30) < TODAY) b.payInvoiceByBank({ id: inv.id, number: inv.number }, addDays(d(28)!, 30), paid, 'Komuna e Prizrenit', true);
  }
  const hd = day(Math.max(1, CUR_MONTH - 1), 15);
  if (hd) {
    await b.invoice({ kind: 'purchase', partnerId: blocks, number: `TR-${int(1000, 9999)}`, issueDate: hd, dueDate: addDays(hd, 30),
      lines: [{ description: 'Pllaka dhe ngjitës për banjot', accountId: b.acc['5110'], quantity: 1, unitPrice: 3800, vatRate: 18, projectId: house.id }] });
    await b.invoice({ kind: 'sales', partnerId: privateClient, issueDate: addDays(hd, 5), dueDate: addDays(hd, 20),
      lines: [{ description: 'Rinovimi i banjove dhe kuzhinës: faza e parë', accountId: b.acc['4250'], quantity: 1, unitPrice: 9500, vatRate: 18, projectId: house.id }] });
  }
  await b.payVat();
  b.bankFees();
  await b.importBank();
  return { b, situations };
}

// ---------- 5. Furra Dukagjini: prodhim me normë (buka, kroasanët) dhe recetë (sanduiçi) ----------

async function bakery(api: Api, firmId: string) {
  const b = new Biz(api, (await api.post('/businesses', { firmId, name: 'Furra Dukagjini Sh.p.k.', categoryKey: 'manufacturing', legalForm: 'shpk', vatRegistered: true, nui: '810999222', vatNumber: '330999222', address: 'Rr. Remzi Ademaj 21', municipality: 'Prizren' })).id, 'Furra Dukagjini Sh.p.k.');
  await b.load();
  b.bankId = (await api.post(b.p('/bank/accounts'), { name: 'Llogaria e furrës', iban: 'XK051212012345678914' })).id;
  // Llogaria e POS-it e lidhur me "bankën provë": lëvizjet vijnë vetë (Open Banking), pa import skedari.
  const pos = (await api.post(b.p('/bank/accounts'), { name: 'Llogaria e POS-it (e lidhur)' })).id;
  await api.post(b.p(`/bank/accounts/${pos}/connection`), { provider: 'sandbox', syncFrom: addDays(kosovoToday(), -45) });
  await api.put(b.p('/opening'), { date: `${Y}-01-01`, lines: [{ accountId: b.acc['1110'], debit: '15000' }, { accountId: b.acc['3100'], credit: '15000' }] });
  await api.post(b.p('/opening/post'));
  const item = async (body: J) => (await api.post(b.p('/inventory/items'), body)).id as string;
  const raw = { stockAccountId: b.acc['1310'], vatRate: 8 };
  const flour = await item({ ...raw, code: 'L01', name: 'Miell T-500', unit: 'kg' });
  const yeast = await item({ ...raw, code: 'L02', name: 'Maja e bukës', unit: 'kg' });
  const butter = await item({ ...raw, code: 'L03', name: 'Gjalpë', unit: 'kg', vatRate: 18 });
  const cheese = await item({ ...raw, code: 'L04', name: 'Djathë i bardhë', unit: 'kg' });
  const bread = await item({ code: 'P01', name: 'Bukë shtëpie 600 g', unit: 'copë', vatRate: 8, salePrice: '0.54', stockAccountId: b.acc['1320'] });
  const croissant = await item({ code: 'P02', name: 'Kroasant me gjalpë', unit: 'copë', vatRate: 18, salePrice: '0.71', stockAccountId: b.acc['1320'] });
  const sandwich = await item({ code: 'R01', name: 'Sanduiç me djathë', unit: 'copë', vatRate: 18, salePrice: '1.77', kind: 'recipe' });
  await api.put(b.p(`/inventory/items/${bread}/components`), { components: [{ itemId: flour, quantity: '0.42' }, { itemId: yeast, quantity: '0.008' }] });
  await api.put(b.p(`/inventory/items/${croissant}/components`), { components: [{ itemId: flour, quantity: '0.05' }, { itemId: butter, quantity: '0.025' }, { itemId: yeast, quantity: '0.002' }] });
  await api.put(b.p(`/inventory/items/${sandwich}/components`), { components: [{ itemId: bread, quantity: '0.5' }, { itemId: cheese, quantity: '0.06' }] });
  const mill = await b.partner({ name: 'Mulliri i Dukagjinit', isCustomer: false, isSupplier: true, nui: '810700001' });
  const dairy = await b.partner({ name: 'Bylmeti Sh.p.k.', isCustomer: false, isSupplier: true, nui: '810700002' });
  const shopNames = ['Market Dardania Sh.p.k.', 'Kafe Shadërvani', 'Shkolla "Lidhja e Prizrenit"'];
  const shops = [await b.partner({ name: shopNames[0], nui: '810123456' }), await b.partner({ name: shopNames[1] }), await b.partner({ name: shopNames[2] })];
  const wh = (await api.get(b.p('/inventory/warehouses')))[0].id;

  let runs = 0;
  for (const m of months.filter((x) => x >= CUR_MONTH - 2)) {
    const pd = day(m, 1);
    if (!pd) continue;
    const f = await b.invoice({ kind: 'purchase', partnerId: mill, number: `MD-${pad(m)}`, issueDate: pd, dueDate: addDays(pd, 15), lines: [
      { description: 'Miell T-500 (thasë 25 kg)', accountId: b.acc['1310'], itemId: flour, quantity: 3000, unitPrice: 0.46, vatRate: 8 },
      { description: 'Maja e bukës', accountId: b.acc['1310'], itemId: yeast, quantity: 60, unitPrice: 3.2, vatRate: 8 }] });
    b.payInvoiceByBank(f, addDays(pd, 14), f.total, 'Mulliri i Dukagjinit', false);
    const d = await b.invoice({ kind: 'purchase', partnerId: dairy, number: `BY-${pad(m)}`, issueDate: pd, dueDate: addDays(pd, 10), lines: [
      { description: 'Gjalpë 82%', accountId: b.acc['1310'], itemId: butter, quantity: 120, unitPrice: 6.9, vatRate: 18 },
      { description: 'Djathë i bardhë', accountId: b.acc['1310'], itemId: cheese, quantity: 40, unitPrice: 5.4, vatRate: 8 }] });
    b.payInvoiceByBank(d, addDays(pd, 9), d.total, 'Bylmeti Sh.p.k.', false);
    for (const wd of [3, 10, 17, 24]) {
      const date = day(m, wd);
      if (!date) break;
      await api.post(b.p('/inventory/production'), { date, warehouseId: wh, itemId: bread, quantity: '1500', extraCost: '180', extraAccountId: b.acc['5200'] });
      await api.post(b.p('/inventory/production'), { date, warehouseId: wh, itemId: croissant, quantity: '800', extraCost: '60', extraAccountId: b.acc['5200'] });
      runs += 2;
      const sd = day(m, wd + 3);
      if (!sd) continue;
      for (const [i, shop] of shops.entries()) {
        const inv = await b.invoice({ kind: 'sales', partnerId: shop, issueDate: sd, dueDate: addDays(sd, 15), lines: [
          { description: 'Bukë shtëpie 600 g', accountId: b.acc['4100'], itemId: bread, quantity: [700, 250, 300][i], unitPrice: 0.5, vatRate: 8 },
          { description: 'Kroasant me gjalpë', accountId: b.acc['4100'], itemId: croissant, quantity: [300, 250, 150][i], unitPrice: 0.6, vatRate: 18 },
          ...(i === 2 ? [{ description: 'Sanduiç me djathë', accountId: b.acc['4100'], itemId: sandwich, quantity: 120, unitPrice: 1.5, vatRate: 18 }] : [])] });
        if (addDays(sd, 15) < TODAY) b.payInvoiceByBank(inv, addDays(sd, 15), inv.total, shopNames[i], true);
      }
    }
  }
  await b.payVat();
  b.bankFees();
  await b.importBank();
  return { b, runs };
}

// ---------- 3. Berberi Ardi: biznes individual, pa TVSH, vetëm arkë ----------

async function barber(api: Api, firmId: string) {
  const b = new Biz(api, (await api.post('/businesses', { firmId, name: 'Berberi Ardi', categoryKey: 'individual', legalForm: 'bi', vatRegistered: false, nui: '810777888', address: 'Rr. Fehmi Agani 3', municipality: 'Prizren' })).id, 'Berberi Ardi');
  await b.load();
  b.cashId = (await api.post(b.p('/cash/registers'), { name: 'Arka' })).id;
  await api.put(b.p('/opening'), { date: `${Y}-01-01`, lines: [{ accountId: b.acc['1100'], debit: '400' }, { accountId: b.acc['3100'], credit: '400' }] });
  await api.post(b.p('/opening/post'));
  b.cashBal = 400;
  const hotel = await b.partner({ name: 'Hotel Prizreni', nui: '810600001', email: 'recepsioni@hotel-prizreni.test' });
  const supplier = await b.partner({ name: 'Kozmetika Shpk', isCustomer: false, isSupplier: true, nui: '810600002' });
  // Lokali është me qira nga një person fizik: 9% tatim në burim mbahet dhe i paguhet ATK-së deri më 15 të muajit pasues.
  const landlord = await b.partner({ name: 'Fatmir Gashi', personalNumber: '1003456789', isCustomer: false, isSupplier: true, address: 'Rr. Adem Jashari 12', city: 'Prizren' });
  let whtDue = 0;
  // Biznes individual me qarkullim nën 30.000 €: tatimi 9% i të hyrave bruto të tremujorit (shërbime)
  await api.put(b.p(`/prepayments/${Y}/settings`), { regime: 'gross_services' });
  for (const m of months) {
    const d1 = day(m, 3);
    if (!d1) break;
    await b.cash({ kind: 'receipt', date: d1, description: `Të hyrat në para të gatshme, java 1 (${pad(m)})`, lines: [{ accountId: b.acc['4200'], amount: money(between(380, 620)) }] });
    if (m > 1 && (m - 1) % 3 === 0) await b.prepayments(null, 'cash', [(m - 1) / 3], 3);
    if (whtDue > 0) {
      await b.cash({ kind: 'payment', date: d1, person: 'ATK', description: `Tatimi në burim për qiranë (${pad(m - 1)}/${Y})`, lines: [{ accountId: b.acc['2330'], amount: money(whtDue) }] });
      whtDue = 0;
    }
    const buy = await b.invoice({ kind: 'purchase', partnerId: supplier, number: `KZ-${pad(m)}${int(10, 99)}`, issueDate: d1, lines: [{ description: 'Produkte për flokë', accountId: b.acc['5900'], quantity: 1, unitPrice: r2(between(90, 160)), vatRate: 0 }] });
    await b.cash({ kind: 'payment', date: d1, description: 'Pagesë për Kozmetika Shpk', allocations: [{ invoiceId: buy.id, amount: money(buy.total) }] });
    const d2 = day(m, 15);
    if (d2) {
      await b.cash({ kind: 'receipt', date: d2, description: `Të hyrat në para të gatshme, java 3 (${pad(m)})`, lines: [{ accountId: b.acc['4200'], amount: money(between(420, 700)) }] });
      const rent = await b.invoice({
        kind: 'purchase', partnerId: landlord, number: `QIRA-${pad(m)}/${Y}`, issueDate: d2, withholding: { category: 'rent' },
        lines: [{ description: `Qiraja e lokalit ${pad(m)}/${Y}`, accountId: b.acc['5300'], quantity: 1, unitPrice: 220, vatRate: 0 }],
      });
      await b.cash({ kind: 'payment', date: d2, description: `Qiraja e lokalit, pa tatimin 9%`, allocations: [{ invoiceId: rent.id, amount: '200.20' }] });
      whtDue = 19.8;
    }
    const d4 = day(m, 28);
    const draw = Math.floor((b.cashBal - 250) / 50) * 50;
    if (d4 && draw > 0) await b.cash({ kind: 'payment', date: d4, person: 'Ardi Kelmendi', description: 'Tërheqje e pronarit për nevoja personale', lines: [{ accountId: b.acc['3100'], amount: money(draw) }] });
    const d3 = day(m, 20);
    if (d3 && m % 2 === 0) {
      const inv = await b.invoice({ kind: 'sales', partnerId: hotel, issueDate: d3, dueDate: addDays(d3, 10), lines: [{ description: 'Shërbime për mysafirët e hotelit', accountId: b.acc['4200'], quantity: int(8, 20), unitPrice: 8, vatRate: 0 }] });
      if (addDays(d3, 9) <= TODAY && m < CUR_MONTH - 2) await b.cash({ kind: 'receipt', date: addDays(d3, 9), description: `Pagesa e faturës ${inv.number}`, allocations: [{ invoiceId: inv.id, amount: money(inv.total) }] });
    }
  }
  return { b };
}

// ---------- Përdoruesit e bizneseve (me ftesë, si në përdorim të vërtetë) ----------

const PEOPLE = [
  { biz: 'market', email: 'pronari@market-dardania.test', roleKey: 'client_owner', fullName: 'Besnik Morina', label: 'pronari i Market Dardania (raportet + portali i dokumenteve)' },
  { biz: 'market', email: 'arka@market-dardania.test', roleKey: 'cashier', fullName: 'Drita Berisha', label: 'arkëtarja e Market Dardania (vetëm shitja dhe turni i vet)' },
  { biz: 'market', email: 'mbikeqyresi@market-dardania.test', roleKey: 'cash_supervisor', fullName: 'Fatmir Gashi', label: 'mbikëqyrësi i arkave të Market Dardania (kthimet, barazimet, derdhjet)' },
  { biz: 'studio', email: 'blerta@studio-bardhi.test', roleKey: 'client_owner', fullName: 'Blerta Bardhi', label: 'pronarja e Studio Bardhi (raportet + portali i dokumenteve)' },
  { biz: 'market', email: 'kryesori@zyra-demo.test', roleKey: 'chief_accountant', fullName: 'Liridona Hoxha', label: 'kontabilistja kryesore e Market Dardania (edhe përdoruesit)' },
  { biz: 'market', email: 'kontabilisti@zyra-demo.test', roleKey: 'accountant', fullName: 'Arben Kastrati', label: 'kontabilisti i Market Dardania (puna e përditshme)' },
  { biz: 'studio', email: 'kryesori.studio@zyra-demo.test', roleKey: 'chief_accountant', fullName: 'Valbona Shala', label: 'kontabilistja kryesore e Studio Bardhi (edhe përdoruesit)' },
] as const;

async function people(api: Api, base: string, biz: { market: Biz; studio: Biz }) {
  const out: Record<string, Api> = {};
  for (const p of PEOPLE) {
    const inv = await api.post(biz[p.biz].p('/invitations'), { email: p.email, roleKey: p.roleKey });
    const token = String(inv.link).split('/invite/')[1];
    const user = new Api(base);
    const preview = await user.get(`/invitations/${token}`);
    if (preview.userExists) {
      // Nga një ekzekutim i mëparshëm (DEMO_EMAIL tjetër): kyçet dhe pranon.
      await user.post('/auth/login', { email: p.email, password: PASSWORD });
      await user.post(`/invitations/${token}/accept`);
    } else {
      await user.post(`/invitations/${token}/register`, { fullName: p.fullName, password: PASSWORD });
    }
    out[p.email] = user;
  }
  // Një ftesë që pret ende përgjigje
  await api.post(biz.studio.p('/invitations'), { email: 'auditori@revizioni-demo.test', roleKey: 'auditor' });
  // Kontabilistja kryesore fton vetë llogaritësin e pagave (pret ende përgjigje)
  await out['kryesori@zyra-demo.test'].post(biz.market.p('/invitations'), { email: 'pagat@market-dardania.test', roleKey: 'payroll' });
  return out;
}

// ---------- Arka e dyqanit ----------

/** Mbikëqyrësi derdh paratë e turnit të mëngjesit në bankë; arkëtarja hap turnin e pasdites dhe shet. */
async function shopFloor(sup: Api, cashier: Api, b: Biz) {
  const regs: J[] = await sup.get(b.p('/cash/registers'));
  const bal = Number(regs.find((r) => r.id === b.cashId).balance);
  const banks: J[] = await sup.get(b.p('/cash/deposit-banks'));
  const amount = Math.max(0, Math.floor((bal - 150) / 10) * 10);
  if (amount > 0) {
    await sup.post(b.p(`/cash/registers/${b.cashId}/deposits`), { date: TODAY, amount: String(amount), bankAccountId: banks[0]?.id ?? null, reference: 'FD-1042' });
  }
  const left = (await cashier.get(b.p('/cash/registers'))).find((r: J) => r.id === b.cashId).balance;
  await cashier.post(b.p(`/cash/registers/${b.cashId}/shifts`), { counted: left, note: 'Turni i pasdites' });
  const device = (await cashier.get(b.p('/fiscal/devices'))).find((d: J) => d.active && d.cashRegisterId === b.cashId);
  const items: J[] = await cashier.get(b.p('/fiscal/items'));
  if (device && items.length) {
    const it = items[0];
    await cashier.post(b.p('/fiscal/coupons'), {
      deviceId: device.id, items: [{ itemId: it.id, name: it.name, quantity: '2', unitPrice: it.salePrice, tax: String(Number(it.vatRate)) }],
      payments: [{ kind: 'cash', amount: (Number(it.salePrice) * 2).toFixed(2) }],
    }).catch(() => undefined);
  }
  return amount;
}

// ---------- Portali i klientit ----------

/**
 * Zyra kërkon dokumentet e muajit të kaluar nga Market Dardania; pronari i ngarkon nga portali.
 * Një faturë regjistrohet si blerje (skedari i bashkëngjitet), ekstrakti shënohet i përpunuar, një foto refuzohet, një pret.
 */
async function portal(api: Api, owner: Api, b: Biz) {
  const prev = CUR_MONTH === 1 ? `${Y - 1}-12` : `${Y}-${pad(CUR_MONTH - 1)}`;
  const reqs: J[] = await api.post(b.p('/document-requests/monthly'), { period: prev });
  const bankReq = reqs.find((r) => r.kind === 'bank_statement');
  const buyReq = reqs.find((r) => r.kind === 'purchase_invoice');
  await api.post(b.p('/document-requests'), {
    title: 'Kontrata e re e qirasë për depon', kind: 'contract', dueDate: addDays(TODAY, 7), note: 'Na duhet për shpenzimin mujor të qirasë dhe tatimin në burim.',
  });

  const stmt = await owner.upload(b.p('/client-documents'), `Ekstrakti-${prev}.pdf`,
    await demoPdf('Banka kryesore · Ekstrakti i llogarisë', [`Periudha: ${prev}`, 'IBAN XK05 1212 0123 4567 8906', 'Lëvizjet e muajit sipas listës bashkëngjitur']), 'application/pdf', { requestId: bankReq.id });
  const partners: J[] = await api.get(b.p('/partners'));
  const clean = partners.find((p) => p.name === 'Higjiena Plus Sh.p.k.').id;
  const d = `${prev}-24`;
  const scan = await owner.upload(b.p('/client-documents'), `HP-${prev.replace('-', '')}-77.pdf`,
    await demoPdf('Higjiena Plus Sh.p.k. · Fatura HP-77', [`Data: ${d}`, 'Detergjent dyshemeje 5 L × 12 = 54,00 €', 'TVSH 18%: 9,72 € · Gjithsej: 63,72 €']),
    'application/pdf', { requestId: buyReq.id, note: 'E paguar me kesh nga arka.' });
  const blurry = await owner.upload(b.p('/client-documents'), 'IMG_20-fatura-karburanti.pdf',
    await demoPdf('(foto e paqartë)', ['… · KARBURANT · …', 'shuma nuk lexohet']), 'application/pdf', { requestId: buyReq.id });
  await owner.upload(b.p('/client-documents'), 'Fatura-Pije-Freskuese-PF-2311.pdf',
    await demoPdf('Pije Freskuese Sh.p.k. · Fatura PF-2311', [`Data: ${TODAY}`, 'Ujë mineral 0,5 L × 240 = 72,00 €', 'TVSH 18%: 12,96 € · Gjithsej: 84,96 €']),
    'application/pdf', { kind: 'purchase_invoice', period: TODAY.slice(0, 7), note: 'Fatura e sotme e furnizimit me ujë.' });

  const inv = await b.invoice({ kind: 'purchase', partnerId: clean, number: 'HP-77', issueDate: d, dueDate: d, lines: [{ description: 'Detergjent dyshemeje 5 L', accountId: b.acc['5900'], quantity: 12, unitPrice: 4.5, vatRate: 18 }] });
  await api.post(b.p(`/client-documents/${scan.id}/process`), { entity: 'invoice', entityId: inv.id });
  await api.post(b.p(`/client-documents/${stmt.id}/process`), { note: 'Lëvizjet u importuan te banka.' });
  await api.post(b.p(`/client-documents/${blurry.id}/reject`), { reason: 'Fotoja është e paqartë dhe shuma nuk lexohet. Ju lutem bëni foto nga afër ose ngarkoni PDF-në.' });
  return reqs.length + 1;
}

/** Afatet e veta të Market Dardania në kalendar: qiraja çdo muaj (e paguar muajin e kaluar), licenca dhe sigurimi i furgonit. */
async function calendarDemo(api: Api, b: Biz) {
  const rent = await api.post(b.p('/calendar/events'), { title: 'Qiraja e dyqanit (Qendra Lakrishte)', date: `${Y}-01-05`, repeat: 'monthly', amount: '1200', remindDays: 3, note: 'Pagesë me bankë, fatura vjen pas pagesës' });
  const prev = CUR_MONTH === 1 ? null : `${Y}-${pad(CUR_MONTH - 1)}-05`;
  if (prev) await api.post(b.p(`/calendar/events/${rent.id}/done`), { occurrence: prev });
  await api.post(b.p('/calendar/events'), { title: 'Rinovimi i lejes së punës (komuna)', date: addDays(TODAY, 12), repeat: 'yearly', amount: '150', remindDays: 7 });
  await api.post(b.p('/calendar/events'), { title: 'Sigurimi i furgonit të shpërndarjes', date: addDays(TODAY, 4), repeat: 'yearly', amount: '380', remindDays: 3 });
  return 3;
}

// ---------- Nisja ----------

async function main() {
  const app = await createApp({ logger: ['error', 'warn'] });
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const api = new Api(base);
  try {
    let firmId: string;
    try {
      firmId = (await api.post('/auth/register', { firmName: 'Zyra e Kontabilitetit Demo', fullName: 'Arta Krasniqi', email: EMAIL, password: PASSWORD })).firmId;
    } catch (e) {
      console.log(`\nPërdoruesi ${EMAIL} ekziston tashmë: të dhënat demo janë krijuar më parë.`);
      console.log('Për t’i krijuar sërish me një përdorues tjetër: DEMO_EMAIL=demo2@kontabilist.test pnpm db:seed\n');
      console.log(`(${(e as Error).message})`);
      return;
    }
    console.log(`Të dhënat demo deri më ${TODAY}…`);
    const t0 = Date.now();
    if (process.env.CODESPACES === 'true' && process.env.POS_CAMERA_DEMO === '1') {
      const name = 'Market Demo';
      const business = await api.post('/businesses', {
        firmId, name, categoryKey: 'retail', legalForm: 'shpk', vatRegistered: true,
        nui: '810123456', vatNumber: '330123456', address: 'Prishtinë', municipality: 'Prishtinë',
      });
      const b = new Biz(api, business.id, name);
      await b.load();
      const cash = await api.post(b.p('/cash/registers'), { name: 'Arka demo' });
      for (const [code, barcode, product, salePrice] of [
        ['K001', '4006381333931', 'Kafe demo', '4.80'],
        ['U001', '5901234123457', 'Ujë demo', '0.45'],
      ]) {
        await api.post(b.p('/inventory/items'), { code, barcode, name: product, unit: 'copë', vatRate: 18, salePrice });
      }
      await api.post(b.p('/fiscal/devices'), {
        name: 'Arka demo', branchId: 1, posId: 1, location: 'Prishtinë',
        cashRegisterId: cash.id, revenueAccountId: b.acc['4100'],
      });
      return;
    }
    const m = await market(api, firmId);
    console.log(`  ✓ ${m.b.name}: ${m.b.stats.sales} fatura shitjeje, ${m.b.stats.purchases} blerjeje, ${m.b.stats.bankTx} lëvizje bankare, ${m.b.stats.cashDocs} mandate arke, ${m.coupons} kuponë fiskalë, ${m.reminders?.sent ?? m.reminders?.emails?.length ?? 0} kujtesa`);
    const s = await studio(api, firmId);
    console.log(`  ✓ ${s.b.name}: ${s.b.stats.sales} fatura shitjeje, ${s.b.stats.purchases} blerjeje, ${s.b.stats.bankTx} lëvizje bankare`);
    const r = await barber(api, firmId);
    console.log(`  ✓ ${r.b.name}: ${r.b.stats.sales} fatura shitjeje, ${r.b.stats.purchases} blerjeje, ${r.b.stats.cashDocs} mandate arke`);
    const c = await construction(api, firmId);
    console.log(`  ✓ ${c.b.name}: 2 projekte, preventivi i shkollës me ${BOQ.length} pozicione dhe ${c.situations} situacione`);
    const k = await bakery(api, firmId);
    console.log(`  ✓ ${k.b.name}: normat e bukës dhe kroasantëve, ${k.runs} prodhime dhe receta e sanduiçit`);
    const users = await people(api, base, { market: m.b, studio: s.b });
    console.log(`  ✓ ${PEOPLE.length} përdorues të bizneseve dhe 2 ftesa në pritje (njëra nga kontabilistja kryesore)`);
    const dep = await shopFloor(users['mbikeqyresi@market-dardania.test'], users['arka@market-dardania.test'], m.b);
    console.log(`  ✓ Arka e dyqanit: derdhje ${dep} € në bankë nga mbikëqyrësi, turni i pasdites i hapur nga arkëtarja`);
    const n = await portal(api, users['pronari@market-dardania.test'], m.b);
    console.log(`  ✓ Portali: ${n} kërkesa për dokumente dhe 4 dokumente të ngarkuara nga pronari i Market Dardania`);
    console.log(`  ✓ Kalendari: ${await calendarDemo(api, m.b)} afate të veta te Market Dardania`);
    console.log(`\nGati për ${Math.round((Date.now() - t0) / 1000)} s. Hyr në http://localhost:3000 (fjalëkalimi për të gjithë: ${PASSWORD}):`);
    console.log(`  ${EMAIL.padEnd(32)} zyra e kontabilitetit (të gjitha bizneset)`);
    for (const p of PEOPLE) console.log(`  ${p.email.padEnd(32)} ${p.label}`);
    console.log('');
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error('\nGabim gjatë krijimit të të dhënave demo:\n', e instanceof Error ? e.message : e);
  process.exit(1);
});
