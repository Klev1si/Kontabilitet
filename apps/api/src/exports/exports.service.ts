import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { eq } from 'drizzle-orm';
import { AssetsService } from '../assets/assets.service';
import { TAX_CATEGORIES } from '../assets/depreciation';
import type { BusinessContext } from '../businesses/business-access';
import { DbService } from '../db/db.service';
import { businesses } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import { ReportsService, type ReportGroup } from '../reports/reports.service';
import { FORM_SECTIONS } from '../vat/edi';
import { VatService } from '../vat/vat.service';
import { renderPdf } from './pdf';
import { MONTHS, dmy, fmtNumber, safeFileName, type Col, type Row, type Section, type TableDoc } from './table-doc';
import { renderXlsx } from './xlsx';

export type ExportFormat = 'xlsx' | 'pdf';
const range = (from: string, to: string) => `${dmy(from)} – ${dmy(to)}`;

const PARTNER_TYPE = { invoice: 'Faturë', opening: 'Faturë (fillestare)', cancellation: 'Anulim', payment: 'Pagesë' } as const;
const SOURCE: Record<string, string> = {
  manual: 'Me dorë', invoice: 'Faturë', bank: 'Banka', cash: 'Arka', opening: 'Fillestare', fiscal: 'Kupon fiskal',
  payroll: 'Pagat', inventory: 'Magazina', closing: 'Mbyllja e vitit', customs: 'Doganë', reversal: 'Storno', assets: 'Asetet',
};

/** Ndërton raportet si TableDoc dhe i jep si Excel ose PDF. Të dhënat vijnë nga të njëjtat shërbime si faqet. */
@Injectable()
export class ExportsService {
  constructor(
    private readonly dbs: DbService,
    private readonly reports: ReportsService,
    private readonly ledger: LedgerService,
    private readonly vat: VatService,
    private readonly assets: AssetsService,
  ) {}

  async render(doc: TableDoc, format: ExportFormat) {
    const body = format === 'xlsx' ? await renderXlsx(doc) : await renderPdf(doc);
    return {
      body,
      fileName: `${safeFileName(doc.fileName)}.${format}`,
      contentType: format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf',
    };
  }

  private async business(ctx: BusinessContext) {
    const [b] = await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select({ name: businesses.name, nui: businesses.nui }).from(businesses).where(eq(businesses.id, ctx.businessId)));
    return b;
  }

  async trialBalance(ctx: BusinessContext, from?: string, to?: string): Promise<TableDoc> {
    const tb = await this.ledger.trialBalance(ctx, from, to);
    let bd = new Decimal(0);
    let bc = new Decimal(0);
    const rows: Row[] = tb.lines.map((l) => {
      bd = bd.plus(l.balanceDebit);
      bc = bc.plus(l.balanceCredit);
      return { cells: [l.code, l.name, l.debit, l.credit, l.balanceDebit, l.balanceCredit] };
    });
    rows.push({ style: 'total', cells: ['', 'Gjithsej', tb.totalDebit, tb.totalCredit, bd.toFixed(2), bc.toFixed(2)] });
    return {
      fileName: `bilanci-provues-${to ?? 'sot'}`, title: 'Bilanci provues', business: await this.business(ctx),
      period: from && to ? range(from, to) : to ? `Deri më ${dmy(to)}` : 'Të gjitha regjistrimet e postuara',
      sections: [{
        columns: [
          { header: 'Kodi', width: 8 }, { header: 'Llogaria', width: 36 }, { header: 'Debi', kind: 'money', width: 14 },
          { header: 'Kredi', kind: 'money', width: 14 }, { header: 'Saldo debi', kind: 'money', width: 14 }, { header: 'Saldo kredi', kind: 'money', width: 14 },
        ],
        rows,
      }],
    };
  }

  async incomeStatement(ctx: BusinessContext, from: string, to: string, compare: boolean): Promise<TableDoc> {
    const r = await this.reports.incomeStatement(ctx, from, to, compare);
    const cols: Col[] = [{ header: 'Kodi', width: 8 }, { header: 'Llogaria', width: 40 }, { header: range(from, to), kind: 'money', width: 18 }];
    if (compare) cols.push({ header: range(r.previousFrom!, r.previousTo!), kind: 'money', width: 18 });
    const rows: Row[] = [];
    const line = (cells: (string | null)[], prev: string | undefined, style?: Row['style'], indent?: number) =>
      rows.push({ cells: compare ? [...cells, prev ?? null] : cells, style, indent });
    const group = (g: ReportGroup) => {
      line(['', g.label, null], undefined, 'group');
      for (const l of g.lines) line([l.code, l.name, l.amount], l.previous, undefined, 1);
      line(['', `Gjithsej ${g.label.toLowerCase()}`, g.total], g.previous, 'subtotal');
    };
    const [revenue, cogs, expenses] = r.groups;
    group(revenue);
    if (cogs.lines.length || cogs.total !== '0.00') {
      group(cogs);
      line(['', 'Fitimi bruto', r.grossProfit], 'previousGrossProfit' in r ? r.previousGrossProfit : undefined, 'subtotal');
    }
    group(expenses);
    const net = Number(r.netResult);
    line(['', net >= 0 ? 'Fitimi neto' : 'Humbja neto', r.netResult], 'previousNetResult' in r ? r.previousNetResult : undefined, 'total');
    return {
      fileName: `pasqyra-e-te-ardhurave-${from}-${to}`, title: 'Pasqyra e të ardhurave', business: await this.business(ctx),
      period: range(from, to) + (compare ? ` · krahasuar me ${range(r.previousFrom!, r.previousTo!)}` : ''),
      sections: [{ columns: cols, rows }],
    };
  }

  async balanceSheet(ctx: BusinessContext, date: string): Promise<TableDoc> {
    const r = await this.reports.balanceSheet(ctx, date);
    const cols: Col[] = [{ header: 'Kodi', width: 8 }, { header: 'Llogaria', width: 46 }, { header: `Më ${dmy(date)}`, kind: 'money', width: 18 }];
    const block = (groups: ReportGroup[], totalLabel: string, total: string): Row[] => [
      ...groups.flatMap((g): Row[] => [
        { style: 'group', cells: ['', g.label, null] },
        ...g.lines.map((l): Row => ({ indent: 1, cells: [l.code, l.name, l.amount] })),
        { style: 'subtotal', cells: ['', `Gjithsej ${g.label.toLowerCase()}`, g.total] },
      ]),
      { style: 'total', cells: ['', totalLabel, total] },
    ];
    return {
      fileName: `bilanci-i-gjendjes-${date}`, title: 'Bilanci i gjendjes', business: await this.business(ctx), period: `Më ${dmy(date)}`,
      sections: [
        { title: 'Asetet', columns: cols, rows: block(r.assets, 'Gjithsej asetet', r.totalAssets) },
        { title: 'Detyrimet dhe kapitali', columns: cols, rows: block([...r.liabilities, ...r.equity], 'Gjithsej detyrimet dhe kapitali', r.totalLiabilitiesAndEquity) },
      ],
      notes: r.balanced ? [] : ['Kujdes: asetet nuk barazohen me detyrimet dhe kapitalin.'],
    };
  }

  async accountLedger(ctx: BusinessContext, accountId: string, from: string, to: string): Promise<TableDoc> {
    const r = await this.reports.accountLedger(ctx, accountId, from, to);
    const rows: Row[] = [
      { style: 'muted', cells: [from, null, 'Saldo fillestare', null, null, null, r.opening] },
      ...r.lines.map((l): Row => ({
        cells: [l.date, l.number, l.memo && !l.description.includes(l.memo) ? `${l.description} · ${l.memo}` : l.description, SOURCE[l.source] ?? l.source, l.debit, l.credit, l.balance],
      })),
      { style: 'total', cells: [to, null, 'Gjithsej dhe saldo përfundimtare', null, r.totalDebit, r.totalCredit, r.closing] },
    ];
    return {
      fileName: `kartela-${r.account.code}-${from}-${to}`, title: `Kartela e llogarisë ${r.account.code} ${r.account.name}`,
      business: await this.business(ctx), period: range(from, to), landscape: true,
      sections: [{
        columns: [
          { header: 'Data', kind: 'date', width: 11 }, { header: 'Nr.', kind: 'int', width: 7 }, { header: 'Përshkrimi', width: 52 },
          { header: 'Burimi', width: 12 }, { header: 'Debi', kind: 'money', width: 14 }, { header: 'Kredi', kind: 'money', width: 14 },
          { header: 'Saldo', kind: 'money', width: 15 },
        ],
        rows,
      }],
      notes: ['Saldo = debi - kredi.'],
    };
  }

  async partnerStatement(ctx: BusinessContext, partnerId: string, kind: 'sales' | 'purchase', from: string, to: string): Promise<TableDoc> {
    const r = await this.reports.partnerStatement(ctx, partnerId, kind, from, to);
    const sales = kind === 'sales';
    const rows: Row[] = [
      { style: 'muted', cells: [from, null, 'Saldo fillestare', null, null, null, r.opening] },
      ...r.lines.map((l): Row => ({ cells: [l.date, l.number, PARTNER_TYPE[l.type], l.reference, l.charge, l.settle, l.balance] })),
      { style: 'total', cells: [to, null, 'Gjithsej dhe saldo', null, r.totalCharge, r.totalSettle, r.closing] },
    ];
    const p = r.partner;
    return {
      fileName: `kartela-${p.name}-${from}-${to}`, title: `Kartela e ${sales ? 'klientit' : 'furnitorit'}: ${p.name}`,
      business: await this.business(ctx),
      period: `${range(from, to)}${p.nui ? ` · NUI ${p.nui}` : ''}${p.address || p.city ? ` · ${[p.address, p.city].filter(Boolean).join(', ')}` : ''}`,
      sections: [{
        columns: [
          { header: 'Data', kind: 'date', width: 11 }, { header: 'Fatura', width: 16 }, { header: 'Lloji', width: 16 }, { header: 'Referenca', width: 26 },
          { header: sales ? 'Faturuar' : 'Detyrim', kind: 'money', width: 14 }, { header: sales ? 'Paguar' : 'Paguar', kind: 'money', width: 14 },
          { header: 'Saldo', kind: 'money', width: 14 },
        ],
        rows,
      }],
      notes: [sales ? 'Saldo pozitive: klienti na detyrohet.' : 'Saldo pozitive: ne i detyrohemi furnitorit.'],
    };
  }

  async aging(ctx: BusinessContext, kind: 'sales' | 'purchase', date: string): Promise<TableDoc> {
    const r = await this.reports.aging(ctx, kind, date);
    const keys = r.buckets.map((b) => b.key);
    type Inv = { number: string; issueDate: string; dueDate: string | null; remaining: string; daysOverdue: number; bucket: string };
    const rows: Row[] = r.partners.flatMap((p): Row[] => [
      { style: 'group', cells: [p.partnerName, null, null, null, ...keys.map((k) => (p.buckets as Record<string, string>)[k]), p.total] },
      ...(p.invoices as Inv[]).map((i): Row => ({
        indent: 1, cells: [i.number, i.issueDate, i.dueDate, i.daysOverdue, ...keys.map((k) => (k === i.bucket ? i.remaining : null)), i.remaining],
      })),
    ]);
    rows.push({ style: 'total', cells: ['Gjithsej', null, null, null, ...keys.map((k) => (r.totals as Record<string, string>)[k]), r.total] });
    const sales = kind === 'sales';
    return {
      fileName: `${sales ? 'borxhet-e-klienteve' : 'detyrimet-ndaj-furnitoreve'}-${date}`,
      title: sales ? 'Mosha e borxheve të klientëve' : 'Mosha e detyrimeve ndaj furnitorëve', business: await this.business(ctx),
      period: `Më ${dmy(date)}`, landscape: true,
      sections: [{
        columns: [
          { header: 'Partneri / fatura', width: 30 }, { header: 'Data', kind: 'date', width: 11 }, { header: 'Afati', kind: 'date', width: 11 },
          { header: 'Ditë', kind: 'int', width: 7 },
          ...r.buckets.map((b): Col => ({ header: b.label, kind: 'money', width: 13 })), { header: 'Gjithsej', kind: 'money', width: 14 },
        ],
        rows,
      }],
      notes: ['Ditë: ditët pas afatit të pagesës.', `Llogaria ${r.ledgerAccount} në librin kryesor: ${fmtNumber(r.ledgerBalance)} €${r.difference !== '0.00' ? ` (diferenca ${fmtNumber(r.difference)} €)` : ' (përputhet)'}.`],
    };
  }

  async vatPeriod(ctx: BusinessContext, year: number, month: number): Promise<TableDoc> {
    const v = await this.vat.period(ctx, year, month);
    const s = v.summary;
    const summary: Row[] = [
      { style: 'group', cells: ['Shitjet', null] },
      { indent: 1, cells: ['Baza e tatueshme 18%', s.taxable18] }, { indent: 1, cells: ['TVSH 18%', s.outputVat18] },
      { indent: 1, cells: ['Baza e tatueshme 8%', s.taxable8] }, { indent: 1, cells: ['TVSH 8%', s.outputVat8] },
      { indent: 1, cells: ['Furnizime 0% (me të drejtë zbritjeje)', s.zeroRated] },
      { indent: 1, cells: ['Furnizime të liruara', s.exempt] },
      { style: 'subtotal', cells: ['TVSH e llogaritur', s.outputVat] },
      { style: 'group', cells: ['Blerjet', null] },
      { indent: 1, cells: ['Blerjet pa TVSH (baza)', s.purchasesNet] },
      { indent: 1, cells: ['TVSH e zbritshme 18%', s.inputVat18] }, { indent: 1, cells: ['TVSH e zbritshme 8%', s.inputVat8] },
      { indent: 1, cells: ['prej saj TVSH e paguar në import', s.importVat] },
      { style: 'subtotal', cells: ['TVSH e zbritshme', s.inputVat] },
      { indent: 1, cells: ['TVSH e pazbritshme (në kosto, jashtë llogaritjes)', s.nonDeductibleVat] },
      { indent: 1, cells: ['Teprica e bartur nga muaji i kaluar', s.carriedIn] },
      { style: 'total', cells: [Number(s.netVat) >= 0 ? 'TVSH për pagesë' : 'Tepricë (kredi) që bartet', Number(s.netVat) >= 0 ? s.payable : s.credit] },
    ];
    const bookCols = (sales: boolean): Col[] => [
      { header: 'Nr.', kind: 'int', width: 5 }, { header: 'Data', kind: 'date', width: 11 }, { header: 'Dokumenti', width: 15 },
      { header: sales ? 'Blerësi' : 'Shitësi', width: 26 }, { header: 'NUI', width: 11 },
      { header: 'Baza 18%', kind: 'money', width: 12 }, { header: 'TVSH 18%', kind: 'money', width: 11 }, { header: 'Baza 8%', kind: 'money', width: 11 },
      { header: 'TVSH 8%', kind: 'money', width: 10 }, { header: 'Baza 0%', kind: 'money', width: 11 }, { header: 'Të liruara', kind: 'money', width: 11 },
      { header: 'Totali', kind: 'money', width: 12 },
    ];
    const book = (b: typeof v.sales): Row[] => [
      ...b.rows.map((r, i): Row => ({
        style: r.event === 'cancelled' ? 'muted' : undefined,
        cells: [i + 1, r.bookDate,
          `${r.number}${r.documentType === 'credit_note' ? (r.event === 'cancelled' ? ' (anulim NK)' : ' (NK)') : r.event === 'cancelled' ? ' (anulim)' : r.documentType === 'customs' ? ' (doganë)' : ''}`,
          r.partnerName, r.partnerNui, r.net18, r.vat18, r.net8, r.vat8, r.net0, r.netExempt, r.total],
      })),
      { style: 'total', cells: [null, null, null, 'Gjithsej', null, b.totals.net18, b.totals.vat18, b.totals.net8, b.totals.vat8, b.totals.net0, b.totals.netExempt, b.totals.total] },
    ];
    return {
      fileName: `tvsh-${year}-${String(month).padStart(2, '0')}`, title: `TVSH: ${MONTHS[month - 1]} ${year}`, business: await this.business(ctx),
      period: `${range(v.period.from, v.period.to)} · afati i deklarimit dhe pagesës ${dmy(v.period.due)}`, landscape: true,
      sections: [
        { title: 'Përmbledhja', columns: [{ header: 'Përshkrimi', width: 50 }, { header: 'Shuma', kind: 'money', width: 16 }], rows: summary, widthPct: 0.5 },
        { title: 'Libri i shitjeve', columns: bookCols(true), rows: book(v.sales) },
        { title: 'Libri i blerjeve', columns: bookCols(false), rows: book(v.purchases) },
      ],
      notes: v.ledgerCheck.ok ? ['Librat përputhen me llogaritë 2200 dhe 1400 në librin kryesor.']
        : v.ledgerCheck.accounts.filter((c) => c.difference !== '0.00').map((c) => `Kujdes: ${c.label} në libër ${fmtNumber(c.ledger)} €, në librat e TVSH-së ${fmtNumber(c.books)} €.`),
    };
  }

  async cashFlow(ctx: BusinessContext, from: string, to: string): Promise<TableDoc> {
    const r = await this.reports.cashFlow(ctx, from, to);
    const rows: Row[] = [];
    for (const g of r.groups) {
      rows.push({ style: 'group', cells: [g.label, null] });
      for (const l of g.lines) rows.push({ indent: 1, cells: [l.code ? `${l.code} ${l.name}` : l.name, l.amount] });
      rows.push({ style: 'subtotal', cells: [`Gjithsej: ${g.label.toLowerCase()}`, g.total] });
    }
    rows.push({ style: 'total', cells: ['Ndryshimi neto i parasë', r.netChange] });
    rows.push({ cells: ['Paraja në fillim të periudhës (arka dhe banka)', r.openingCash] });
    rows.push({ style: 'total', cells: ['Paraja në fund të periudhës', r.closingCash] });
    return {
      fileName: `rrjedha-e-parase-${from}-${to}`, title: 'Pasqyra e rrjedhës së parasë (metoda indirekte)', business: await this.business(ctx), period: range(from, to),
      sections: [{ columns: [{ header: 'Përshkrimi', width: 60 }, { header: 'Shuma', kind: 'money', width: 16 }], rows, widthPct: 0.75 }],
      notes: [r.reconciled ? 'Ndryshimi i parasë përputhet me saldot e llogarive 11xx.' : 'Kujdes: ndryshimi i parasë nuk përputhet me saldot e llogarive 11xx.'],
    };
  }

  async equityChanges(ctx: BusinessContext, from: string, to: string): Promise<TableDoc> {
    const r = await this.reports.equityChanges(ctx, from, to);
    const columns: Col[] = [
      { header: 'Përshkrimi', width: 40 },
      ...r.columns.map((c): Col => ({ header: `${c.code} ${c.name}`, kind: 'money', width: 16 })),
      { header: 'Rezultati i pambyllur', kind: 'money', width: 16 }, { header: 'Gjithsej', kind: 'money', width: 16 },
    ];
    const rows: Row[] = r.rows.map((x) => ({
      style: x.style, cells: [x.label.replace(/\d{4}-\d{2}-\d{2}/, (d) => dmy(d)), ...r.columns.map((c) => x.cells[c.id]), x.unclosed, x.total],
    }));
    return {
      fileName: `ndryshimet-ne-kapital-${from}-${to}`, title: 'Pasqyra e ndryshimeve në kapital', business: await this.business(ctx), period: range(from, to), landscape: true,
      sections: [{ columns, rows }],
    };
  }

  /** Formulari i deklaratës së TVSH-së (TV) me numrat e kutive, për ta kopjuar në EDI. */
  async vatForm(ctx: BusinessContext, year: number, month: number): Promise<TableDoc> {
    const e = await this.vat.edi(ctx, year, month);
    const b = e.form.boxes;
    const sections: Section[] = FORM_SECTIONS.map((sec) => ({
      title: sec.title,
      columns: [{ header: 'Përshkrimi', width: 52 }, { header: 'Kutia', width: 7 }, { header: 'Baza', kind: 'money', width: 15 }, { header: 'Kutia', width: 7 }, { header: 'TVSH', kind: 'money', width: 15 }],
      rows: sec.rows.map(([label, base, vat]): Row => ({
        style: ['30', '67', '72'].includes(vat ?? '') ? 'total' : undefined,
        cells: [label, base ? `[${base}]` : null, base ? b[base] : null, vat ? `[${vat}]` : null, vat ? b[vat] : null],
      })),
    }));
    const biz = await this.business(ctx);
    return {
      fileName: `deklarata-tvsh-${year}-${String(month).padStart(2, '0')}`, title: `Deklarata e TVSH-së (TV): ${MONTHS[month - 1]} ${year}`, business: biz,
      period: `[1] Periudha ${String(month).padStart(2, '0')}/${year} · [3] Nr. fiskal ${biz.nui ?? '—'} · [4] ${biz.name} · afati ${dmy(e.period.due)}`,
      sections,
      notes: [
        'Shifrat dalin nga librat e shitjeve dhe blerjeve sipas kutive të ATK-së. TVSH llogaritet nga baza (18% ose 8%), si në EDI.',
        ...e.warnings,
      ],
    };
  }

  async assetRegister(ctx: BusinessContext): Promise<TableDoc> {
    const r = await this.assets.list(ctx);
    const month = (iso: string | null) => (iso ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
    const rows: Row[] = r.assets.map((a) => ({
      style: a.status === 'disposed' ? 'muted' : undefined,
      cells: [a.label, a.name, a.account?.code ?? '', a.acquisitionDate, a.lifeMonths, a.cost, a.accumulated, a.bookValue,
        month(a.depreciatedThrough), a.status === 'disposed' ? `Nxjerrë ${dmy(a.disposedAt!)}` : a.fullyDepreciated ? 'Amortizuar plotësisht' : 'Aktiv'],
    }));
    rows.push({ style: 'total', cells: [null, 'Gjithsej asetet aktive', null, null, null, r.totals.cost, r.totals.accumulated, r.totals.bookValue, null, null] });
    const today = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Belgrade' }).slice(0, 10);
    return {
      fileName: `regjistri-i-aseteve-${today}`, title: 'Regjistri i aseteve fikse', business: await this.business(ctx), period: `Më ${dmy(today)}`, landscape: true,
      sections: [{
        columns: [
          { header: 'Nr.', width: 9 }, { header: 'Aseti', width: 34 }, { header: 'Llogaria', width: 8 }, { header: 'Blerë më', kind: 'date', width: 11 },
          { header: 'Jeta (muaj)', kind: 'int', width: 8 }, { header: 'Kosto', kind: 'money', width: 13 }, { header: 'I akumuluar', kind: 'money', width: 13 },
          { header: 'Vlera neto', kind: 'money', width: 13 }, { header: 'Amortizuar deri', width: 11 }, { header: 'Statusi', width: 18 },
        ],
        rows,
      }],
      notes: r.ledgerCheck.ok ? [`Regjistri përputhet me llogaritë ${r.ledgerCheck.accounts.map((a) => a.code).join(', ')} në librin kryesor.`]
        : r.ledgerCheck.accounts.filter((a) => a.difference !== '0.00').map((a) => `Kujdes: ${a.code} ${a.name} në libër ${fmtNumber(a.ledger)} €, në regjistër ${fmtNumber(a.register)} €.`),
    };
  }

  async assetTax(ctx: BusinessContext, year: number): Promise<TableDoc> {
    const r = await this.assets.taxReport(ctx, year);
    const cat = (k: string) => TAX_CATEGORIES.find((c) => c.key === k)?.name ?? k;
    const sections: Section[] = [
      {
        title: 'Sipas kategorive',
        columns: [
          { header: 'Kategoria', width: 34 }, { header: 'Norma', kind: 'pct', width: 8 }, { header: 'Asete', kind: 'int', width: 7 },
          { header: 'Kosto', kind: 'money', width: 14 }, { header: `Tatimore ${year}`, kind: 'money', width: 14 }, { header: `Në libër ${year}`, kind: 'money', width: 14 },
        ],
        rows: [
          ...r.categories.map((c): Row => ({ cells: [c.name, c.rate, c.count, c.cost, c.tax, c.book] })),
          { style: 'total', cells: ['Gjithsej', null, null, null, r.totals.tax, r.totals.book] },
        ],
        notes: [`Diferenca tatimore - libër: ${fmtNumber(r.totals.difference)} €.`],
      },
      {
        title: 'Sipas aseteve',
        columns: [
          { header: 'Nr.', width: 9 }, { header: 'Aseti', width: 30 }, { header: 'Kategoria', width: 22 }, { header: 'Norma', kind: 'pct', width: 7 },
          { header: 'Blerë më', kind: 'date', width: 11 }, { header: 'Muaj', kind: 'int', width: 6 }, { header: 'Kosto', kind: 'money', width: 12 },
          { header: 'Më parë', kind: 'money', width: 12 }, { header: 'Këtë vit', kind: 'money', width: 12 }, { header: 'Në libër', kind: 'money', width: 12 },
        ],
        rows: r.assets.map((a): Row => ({
          cells: [`AF-${String(a.number).padStart(4, '0')}`, a.name, cat(a.taxCategory), a.taxRate, a.acquisitionDate, a.months, a.cost, a.before, a.amount, a.book],
        })),
      },
    ];
    return {
      fileName: `amortizimi-tatimor-${year}`, title: `Amortizimi tatimor ${year}`, business: await this.business(ctx),
      period: `01.01.${year} – 31.12.${year}`, landscape: true, sections,
      notes: ['Linear me normën e secilit aset nga muaji i blerjes, deri te kosto. Verifikoni normat me ligjin në fuqi para deklarimit.'],
    };
  }
}
