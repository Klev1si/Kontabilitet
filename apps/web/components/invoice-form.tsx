'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectSelect, useProjects } from '@/components/project-select';
import { api, eur, issueInvoice, type Account, type Invoice, type InvoiceKind, type Partner, type WithholdingCategory } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { PartnerForm } from '@/components/partner-form';
import type { Item, Warehouse } from '@/lib/inventory';

/** Propozimi i API-së nga leximi i faturës së blerjes (asgjë nuk ruhet pa e konfirmuar përdoruesi). */
type InvoiceReading = {
  engine: 'local' | 'claude' | 'ubl';
  source: 'pdf-text' | 'pdf-ocr' | 'image-ocr' | 'claude' | 'ubl';
  supplier: { nui: string | null; vatNumber: string | null; name: string | null };
  number: string | null;
  issueDate: string | null;
  dueDate: string | null;
  total: string | null;
  lines: { vatRate: number; base: string; vat: string }[];
  items: { description: string; quantity: string; unitPrice: string; vatRate: number }[];
  warnings: string[];
  confidence: 'high' | 'medium' | 'low';
  partner: { id: string; name: string; matchedBy: 'nui' | 'vat' | 'name' } | null;
  accountId: string | null;
  duplicateOf: { id: string; number: string | null } | null;
};

type SaleImport = {
  warnings?: string[];
  order?: string; gross?: string; rebates?: string[]; listing?: number; vat?: string;
  customer?: string; nui?: string; number?: string; issueDate?: string; dueDate?: string; total?: string;
  items: { description: string; code: string; barcode?: string; packs?: string; unit: string; quantity: string; unitPrice: string; vatRate: string; discount: string }[];
  summary: { base: string; vatRate: number }[];
};

type Line = {
  landed?:boolean;
  itemId: string;
  /** Projekti / qendra e kostos (bosh = pa projekt) */
  projectId: string;
  description: string;
  accountId: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountPercent: string;
  vatRate: string;
  /** I liruar nga TVSH (jo 0% me të drejtë zbritjeje); vetëm me normë 0 */
  vatExempt: boolean;
  /** Blerje: TVSH zbritet apo shkon në kosto */
  vatDeductible: boolean;
};

/** Trajtimi i TVSH-së në një fushë: "18", "18nd" (pa zbritje), "8", "8nd", "0", "exempt". */
const vatCode = (l: Pick<Line, 'vatRate' | 'vatExempt' | 'vatDeductible'>) => (l.vatExempt ? 'exempt' : `${l.vatRate}${l.vatDeductible || l.vatRate === '0' ? '' : 'nd'}`);
const fromVatCode = (c: string): Pick<Line, 'vatRate' | 'vatExempt' | 'vatDeductible'> =>
  c === 'exempt' ? { vatRate: '0', vatExempt: true, vatDeductible: true } : { vatRate: c.replace('nd', ''), vatExempt: false, vatDeductible: !c.endsWith('nd') };

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const num = (v: string) => Number((v || '0').replace(',', '.'));

/** Numër dhjetor si BigInt i shkallëzuar me `scale` shifra (p.sh. "14.9", 4 -> 149000n). */
function scaled(v: string, scale: number): bigint {
  const m = (v || '0').trim().replace(',', '.').match(/^(\d*)(?:\.(\d*))?$/);
  if (!m) return 0n;
  return BigInt((m[1] || '0') + (m[2] ?? '').slice(0, scale).padEnd(scale, '0'));
}
/** Pjesëtim me rrumbullakim gjysmë lart (vlera jo-negative). */
const divRound = (a: bigint, b: bigint) => (a * 2n + b) / (2n * b);

/**
 * Parapamje në shfletues me aritmetikë të saktë (si decimal.js në API), që shuma këtu
 * të jetë e njëjtë me atë që del në faturë. Kthen cent.
 */
function preview(l: Line) {
  const q = scaled(l.quantity, 3);
  const p = scaled(l.unitPrice, 4);
  const keep = 10000n - scaled(l.discountPercent, 2); // (100 - zbritja) me 2 decimale
  const net = divRound(q * p * keep, 10n ** 9n); // shkalla 3+4+2+2 = 11 -> cent (2)
  const vat = divRound(net * scaled(l.vatRate, 2), 10000n);
  return { net: Number(net) / 100, vat: Number(vat) / 100, total: Number(net + vat) / 100 };
}
const round2 = (v: number) => Math.round(v * 100) / 100;

const LABELS: Record<InvoiceKind, { title: string; partner: string; accountHint: string }> = {
  sales: { title: 'Faturë shitjeje', partner: 'Klienti', accountHint: 'Llogaria e të hyrave' },
  purchase: { title: 'Faturë blerjeje', partner: 'Furnitori', accountHint: 'Shpenzimi ose aseti' },
};

/**
 * Njësoj si `lineAccountAllowed` në API: shitje -> të hyrat; blerje -> shpenzime, stoqe (13xx),
 * parapagime (15xx), pajisje (16xx). Klientët, furnitorët, TVSH dhe paraja i plotëson sistemi.
 */
const CONTROL_CODES = ['1200', '1400', '2100', '2200'];
function lineAccountAllowed(kind: InvoiceKind, a: Account) {
  if (!a.isPostable || !a.isActive || CONTROL_CODES.includes(a.code)) return false;
  if (kind === 'sales') return a.type === 'revenue';
  if (a.type === 'expense') return true;
  return a.type === 'asset' && /^1[356]/.test(a.code) && a.code !== '1690';
}

export function InvoiceForm({ commercial, businessId, kind, invoice, documentId, supplier }: { businessId: string; kind: InvoiceKind; invoice?: Invoice; documentId?: string; supplier?: string; commercial?:{title:string;kind:string;save:(payload:unknown)=>Promise<void>} }) {
  const router = useRouter();
  const business = useBusiness();
  const L = LABELS[kind];

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [showPartner, setShowPartner] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState(invoice?.warehouseId ?? '');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const [partnerId, setPartnerId] = useState(invoice?.partnerId ?? supplier ?? '');
  const supplierProfile = partners.find(p => p.id === partnerId);
  const farmerType = kind === 'purchase' && supplierProfile?.farmerType;
  const [issueDate, setIssueDate] = useState(invoice?.issueDate ?? today());
  // Shitja ka TVSH vetëm kur biznesi është në TVSH në datën e faturës (nga data e regjistrimit)
  const vatActive = !business || (business.vatRegistered && (!business.vatRegisteredFrom || issueDate >= business.vatRegisteredFrom));
  const vatAllowed = kind === 'purchase' || vatActive;
  const defaultRate = vatAllowed && farmerType !== 'individual' ? '18' : '0';
  const [dueDate, setDueDate] = useState(invoice?.dueDate ?? (kind === 'sales' ? plusDays(today(), 15) : ''));
  const [number, setNumber] = useState(invoice?.number ?? '');
  const [duplicate, setDuplicate] = useState<{ id: string; number: string; status: string } | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  useEffect(() => {
    setDuplicate(null);
    setCheckFailed(false);
    if (kind !== 'sales' || !number.trim() || number.trim().length > 50) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await api<{ duplicate: typeof duplicate }>(
          `/businesses/${businessId}/invoices/check-number?number=${encodeURIComponent(number.trim())}`,
          { signal: controller.signal, cache: 'no-store' },
        );
        if (!controller.signal.aborted && r.duplicate?.id !== invoice?.id) setDuplicate(r.duplicate);
      } catch {
        if (!controller.signal.aborted) setCheckFailed(true);
      }
    }, 300);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [businessId, kind, number, invoice?.id]);
  const [notes, setNotes] = useState(invoice?.notes ?? '');
  // Tatimi i mbajtur në burim (vetëm blerje): kategoria dhe norma; norma propozohet nga kategoria.
  const [whtCats, setWhtCats] = useState<WithholdingCategory[]>([]);
  const [whtCategory, setWhtCategory] = useState(invoice?.whtCategory ?? '');
  const [whtRate, setWhtRate] = useState(invoice?.whtRate ? String(Number(invoice.whtRate)) : '');
  const projects = useProjects(businessId);
  const [lines, setLines] = useState<Line[]>(
    invoice?.lines.map((l) => ({
      itemId: l.itemId ?? '', projectId: l.projectId ?? '', description: l.description, accountId: l.accountId, quantity: String(Number(l.quantity)), unit: l.unit ?? '',
      unitPrice: String(Number(l.unitPrice)), discountPercent: String(Number(l.discountPercent)), vatRate: String(Number(l.vatRate)),
      landed:l.landed, vatExempt: !!l.vatExempt, vatDeductible: l.vatDeductible !== false,
    })) ?? [],
  );

  const [applied,setApplied]=useState<string>();
  const [terms,setTerms]=useState<{client:string;personalDiscount?:string|null;prices:Record<string,string>;limit:string|null;debt:string}>();
  const prices=terms?.client===partnerId ? terms.prices : {};
  const [repricing,setRepricing]=useState(false);
  const [termsPending,setTermsPending]=useState(false);
  useEffect(()=>{
    if(kind!=='sales'||!partnerId){setTermsPending(false);return;}
    setTermsPending(true);
    let active=true;
    api<{personalDiscount?:string|null;prices:Record<string,string>;limit:string|null;debt:string}>('/businesses/'+businessId+'/commercial/terms/'+partnerId)
      .then(data=>{if(active){setTerms({...data,client:partnerId});setTermsPending(false)}},()=>{if(active){setTermsPending(false);setError('Çmimet e klientit nuk u ngarkuan. Kontrollo çmimet para ruajtjes.')}});
    return ()=>{active=false};
  },[businessId,kind,partnerId]);

  useEffect(()=>{
    if(!repricing||termsPending||!partnerId||terms?.client!==partnerId)return;
    setLines(rows=>rows.map(l=>l.itemId&&terms.prices[l.itemId]!==undefined?{...l,unitPrice:terms.prices[l.itemId]}:l));
    setRepricing(false);
  },[terms,repricing,termsPending,partnerId]);

  const lineAccounts = useMemo(
    () => accounts.filter((a) => lineAccountAllowed(kind, a)),
    [accounts, kind],
  );
  const defaultAccount = useMemo(() => {
    const preferred = kind === 'sales' ? ['4100', '4200'] : ['5900', '1300'];
    return lineAccounts.find((a) => preferred.includes(a.code))?.id ?? lineAccounts[0]?.id ?? '';
  }, [lineAccounts, kind]);

  const emptyLine = (): Line => ({
    itemId: '', projectId: '', description: '', accountId: defaultAccount, quantity: '1', unit: 'copë', unitPrice: '', discountPercent: '0', vatRate: defaultRate, vatExempt: false, vatDeductible: true,
  });

  useEffect(() => {
    Promise.all([
      api<Account[]>(`/businesses/${businessId}/accounts`),
      api<Partner[]>(`/businesses/${businessId}/partners`),
    ]).then(([a, p]) => {
      setAccounts(a);
      setPartners(p);
    }, (e) => setError(e.message));
    // Artikujt e magazinës (vetëm nëse përdoruesi e sheh inventarin).
    Promise.all([
      api<Item[]>(`/businesses/${businessId}/inventory/items`),
      api<Warehouse[]>(`/businesses/${businessId}/inventory/warehouses`),
    ]).then(([i, w]) => {
      setItems(i);
      setWarehouses(w.filter((x) => x.active));
    }, () => {});
  }, [businessId]);

  // Rreshti i parë shtohet kur dihet llogaria e paracaktuar.
  useEffect(() => {
    if (!invoice && defaultAccount && lines.length === 0) setLines([emptyLine()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultAccount]);

  const totals = useMemo(() => {
    const ps = lines.map(preview);
    const net = round2(ps.reduce((s, p) => s + p.net, 0));
    const vat = round2(ps.reduce((s, p) => s + p.vat, 0));
    return { net, vat, total: round2(net + vat) };
  }, [lines]);

  useEffect(() => {
    if (kind === 'purchase') api<WithholdingCategory[]>(`/businesses/${businessId}/withholding/categories`).then(setWhtCats, () => undefined);
  }, [kind, businessId]);
  const whtCat = whtCats.find((c) => c.key === whtCategory);
  const paymentTax = farmerType === 'individual' && business?.legalForm === 'bi' && supplierProfile?.country === 'XK'
    && !supplierProfile.nui && !supplierProfile.vatNumber && totals.vat === 0;
  const whtAmount = whtCategory && Number(whtRate) > 0 ? round2((totals.net * Number(whtRate)) / 100) : 0;

  const relevantPartners = partners.filter((p) => (kind === 'sales' ? p.isCustomer : p.isSupplier) || p.id === invoice?.partnerId);

  function choosePartner(id: string, partner?: Partner) {
    if(id!==partnerId && applied){
      setLines(rows=>rows.map(l=>l.discountPercent===applied?{...l,discountPercent:'0'}:l));
      setApplied(undefined);
    }
    if(kind==='sales' && id!==partnerId && !source){
      setTerms(undefined);
      setRepricing(!!id);
      setTermsPending(!!id);
      setLines(rows=>rows.map(l=>{
        const it=items.find(x=>x.id===l.itemId);
        if(!it || !partnerId || prices[l.itemId]===undefined)return l;
        return {...l,unitPrice:String(Math.round(Number(it.salePrice)/(1+Number(it.vatRate)/100)*10000)/10000)};
      }));
    }
    setPartnerId(id);
    if (kind !== 'purchase' || id === partnerId) return;
    setWhtCategory('');
    setWhtRate('');
    const individual = partner?.farmerType === 'individual';
    setLines(rows => rows.map(l => l.description || l.unitPrice || l.itemId ? l : { ...l, vatRate: individual ? '0' : '18' }));
  }

  // ---------- Leximi automatik i faturës së blerjes ----------
  const [reading, setReading] = useState<InvoiceReading>();
  const [readingBusy, setReadingBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const autoRead = useRef(false);
  const canRead = kind === 'purchase' && !invoice;
  const [source, setSource] = useState<{ file: File; data: SaleImport }>();
  const [attach, setAttach] = useState(true);
  const unlinked = source ? lines.filter(l => !l.itemId && l.description).length : 0;

  async function importSale(file: File) {
    setReadingBusy(true);
    setError(undefined);
    try {
      const body = new FormData();
      body.append('file', file);
      const data = await api<SaleImport>(`/businesses/${businessId}/ocr/sales`, { method: 'POST', body });
      const next = data.items.map(row => {
        const matches = items.filter(it => it.active && (row.barcode ? it.barcode === row.barcode : row.code
          ? it.code === row.code : it.name.trim().toLowerCase() === row.description.trim().toLowerCase()));
        const item = matches.length === 1 && (!row.unit || matches[0].unit.toLowerCase() === row.unit.toLowerCase()) ? matches[0] : undefined;
        return { ...emptyLine(), description: row.description, quantity: row.quantity, unitPrice: row.unitPrice,
          discountPercent: row.discount, vatRate: row.vatRate, unit: row.unit || item?.unit || 'copë',
          itemId: item?.id ?? '', accountId: item?.revenueAccountId ?? defaultAccount };
      });
      if (!next.length) {
        for (const row of data.summary) next.push({ ...emptyLine(), description: `Shitje · TVSH ${row.vatRate}%`, vatRate: String(row.vatRate), unitPrice: row.base });
      }
      if ((source || lines.some(l => l.description || l.unitPrice) || partnerId) &&
          !window.confirm('Të zëvendësohen rreshtat me të dhënat e skedarit të ri? Kontrollo edhe blerësin dhe datat.')) return;
      setSource({ file, data });
      setNumber(data.number ?? '');
      setLines(next.length ? next : [emptyLine()]);
      if (file.name.toLowerCase().endsWith('.pdf')) {
        const customers = partners.filter(p => p.isCustomer && (data.nui ? p.nui === data.nui : p.name.trim().toLowerCase() === data.customer?.trim().toLowerCase()));
        setPartnerId(customers.length === 1 ? customers[0].id : '');
        setIssueDate(data.issueDate || '');
        setDueDate(data.dueDate || '');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReadingBusy(false);
    }
  }

  function applyReading(r: InvoiceReading) {
    setReading(r);
    if (r.partner) choosePartner(r.partner.id, partners.find(p => p.id === r.partner?.id));
    if (r.number) setNumber(r.number);
    if (r.issueDate) setIssueDate(r.issueDate);
    if (r.dueDate) setDueDate(r.dueDate);
    const accountId = r.accountId && lineAccounts.some((a) => a.id === r.accountId) ? r.accountId : defaultAccount;
    const rate = (v: number) => (vatAllowed ? String(v) : '0');
    const next: Line[] = r.items.length
      ? r.items.map((it) => ({ ...emptyLine(), description: it.description, accountId, quantity: it.quantity, unitPrice: it.unitPrice, vatRate: rate(it.vatRate) }))
      : r.lines.map((l) => ({
          ...emptyLine(), accountId, unitPrice: l.base, vatRate: rate(l.vatRate),
          description: `${r.supplier.name ? `${r.supplier.name} · ` : ''}fatura ${r.number ?? ''}${r.lines.length > 1 ? ` · TVSH ${l.vatRate}%` : ''}`.trim(),
        }));
    if (next.length) setLines(next);
  }

  async function readFile(file: File) {
    setReadingBusy(true);
    setError(undefined);
    try {
      const fd = new FormData();
      fd.append('file', file);
      applyReading(await api<InvoiceReading>(`/businesses/${businessId}/ocr/invoice`, { method: 'POST', body: fd }));
    } catch (e) {
      setError(`Leximi i faturës: ${(e as Error).message}`);
    } finally {
      setReadingBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  // Dokumenti i klientit lexohet vetë sapo dihen llogaritë
  useEffect(() => {
    if (!canRead || !documentId || !defaultAccount || autoRead.current || !can('invoices.create')) return;
    autoRead.current = true;
    setReadingBusy(true);
    api<InvoiceReading>(`/businesses/${businessId}/client-documents/${documentId}/read`)
      .then(applyReading, (e) => setError(`Leximi i dokumentit: ${(e as Error).message}`))
      .finally(() => setReadingBusy(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, defaultAccount]);

  function setLine(i: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }

  /** Zgjedhja e artikullit plotëson përshkrimin, njësinë, llogarinë dhe (te shitja) çmimin pa TVSH. */
  function pickItem(i: number, itemId: string) {
    const it = items.find((x) => x.id === itemId);
    if (!it) return setLine(i, { itemId: '' });
    const rate = vatAllowed ? String(Number(it.vatRate)) : '0';
    const patch: Partial<Line> = { landed:false,itemId, description: it.name, unit: it.unit };
    if (source && lines[i].unitPrice !== '') return setLine(i, { itemId, accountId: it.revenueAccountId, unit: it.unit });
    if (kind === 'sales') {
      // Çmimi i artikullit përfshin TVSH-në; në faturë shkruhet pa TVSH (4 decimale).
      const net = Number(it.salePrice) / (1 + Number(it.vatRate) / 100);
      Object.assign(patch, { accountId: it.revenueAccountId, vatRate: rate, vatExempt: false, vatDeductible: true, unitPrice: prices[itemId] ?? (Number(it.salePrice) ? String(Math.round(net * 10000) / 10000) : '') });
    } else {
      Object.assign(patch, { accountId: it.stockAccountId });
    }
    setLine(i, patch);
  }
  const usesItems = lines.some((l) => l.itemId);
  const activeItems = items.filter((x) => x.active || lines.some((l) => l.itemId === x.id));

  async function save(thenIssue: boolean) {
    if (kind === 'purchase' && !relevantPartners.some(p => p.id === partnerId)) {
      setError('Zgjidh një furnitor nga lista.');
      return;
    }
    if (whtCategory === 'farmers' && paymentTax) {
      setError('Zgjidh «Pa tatim në burim» në faturë dhe konfirmo tatimin e fermerit gjatë pagesës.');
      return;
    }
    if (whtCategory === 'farmers' && !window.confirm('Ky veprim cakton tatimin mbi tërë bazën në datën e faturës. A është paguar e gjithë blerja atë ditë dhe a ke verifikuar bazën dhe normën?')) return;
    if (thenIssue && source?.data.gross && (Number(source.data.total) !== totals.total || Number(source.data.vat) !== totals.vat)) {
      setError('Totali ose TVSH-ja ndryshon nga PDF-ja. Kontrollo rreshtat ose ruaje si draft për shqyrtim.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const body = {
        kind, partnerId, issueDate, dueDate: dueDate || null, number: number.trim() || null, notes,
        warehouseId: usesItems && warehouseId ? warehouseId : null,
        lines: lines.map((l) => ({ ...l, itemId: l.itemId || null, projectId: l.projectId || null, unit: l.unit || null })),
        withholding: kind === 'purchase' && whtCategory ? { category: whtCategory, rate: whtRate || undefined } : null,
      };
      if(commercial){await commercial.save(body);return;}
      const saved = invoice
        ? await api<Invoice>(`/businesses/${businessId}/invoices/${invoice.id}`, { method: 'PUT', json: body })
        : await api<Invoice>(`/businesses/${businessId}/invoices`, { method: 'POST', json: body });
      // Dokumenti i ngarkuar nga klienti: shënohet i përpunuar dhe skedari i bashkëngjitet faturës
      if (documentId && !invoice) {
        await api(`/businesses/${businessId}/client-documents/${documentId}/process`, { method: 'POST', json: { entity: 'invoice', entityId: saved.id } })
          .catch((err) => console.warn('Dokumenti i klientit nuk u lidh', err));
      }
      if (source && attach && can('invoices.create')) {
        const fd = new FormData();
        fd.append('file', source.file);
        try {
          await api(`/businesses/${businessId}/attachments?entity=invoice&entityId=${saved.id}`, { method: 'POST', body: fd });
        } catch (e) {
          const message = 'Drafti u ruajt. Bashkëngjit skedarin nga faqja e faturës. ' + (e as Error).message;
          router.replace(`/b/${businessId}/invoices/${saved.id}/edit?error=${encodeURIComponent(message)}`);
          return;
        }
      }
      if (thenIssue) {
        try {
          await issueInvoice(businessId, saved.id);
        } catch (err) {
          // Drafti u ruajt; e hapim që përdoruesi ta shohë gabimin dhe ta rregullojë.
          router.replace(`/b/${businessId}/invoices/${saved.id}/edit?error=${encodeURIComponent((err as Error).message)}`);
          return;
        }
      }
      router.push(`/b/${businessId}/invoices/${saved.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const showProjects = projects.some((p) => p.status === 'active') || lines.some((l) => l.projectId);
  const valid = !readingBusy && !duplicate && (!source || !!number.trim()) && number.trim().length <= 50 &&
    partnerId && issueDate && lines.length > 0 && lines.every((l) => l.description && l.accountId && num(l.quantity) > 0 && l.unitPrice !== '' && (vatAllowed || l.vatRate === '0'));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{commercial?.title ?? (invoice ? `Ndrysho draftin · ${L.title.toLowerCase()}` : L.title)}</h1>
        {!commercial && <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/${kind === 'sales' ? 'sales' : 'purchases'}`}>← Lista</Link>}
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {documentId && !invoice && <ClientDocumentPreview businessId={businessId} id={documentId} />}

      {kind === 'sales' && !commercial && !invoice && !documentId && (
        <section className="card space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-medium">Importo një faturë shitjeje</h2>
            <input className="hidden" ref={fileInput} type="file" accept=".xlsx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-label="Fatura e shitjes" onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importSale(file);
              }} />
            <button type="button" className="btn-secondary" disabled={busy || readingBusy || !defaultAccount} onClick={() => fileInput.current?.click()}>
              {readingBusy ? 'Duke lexuar…' : 'Zgjidh PDF ose Excel'}
            </button>
          </div>
          <p>Excel (.xlsx) · Në fletën e parë përdor kolonat Përshkrimi, Sasia, Çmimi pa TVSH dhe TVSH (0, 8 ose 18). Kodi, Njësia dhe Nr. i faturës janë opsionale. Vendos çmimin pas zbritjes.{' '}
            <a className="underline" href={`/api/businesses/${businessId}/ocr/sales/template.xlsx`} download>Shkarko modelin Excel</a>
          </p>
          {source && <div className="space-y-2 break-words" role="status">
            <p className="font-medium">{source.file.name} · {source.data.items.length} artikuj të lexuar</p>
            {source.file.name.toLowerCase().endsWith('.pdf') && <>
              <p>Blerësi në PDF · {source.data.customer || 'I palexuar'} · Nr. {source.data.number || '—'} · Totali {source.data.total ?? '—'} €</p>
              {source.data.gross && <>
                <p>Porosia {source.data.order ?? '—'} · Para rabateve {source.data.gross} € · TVSH {source.data.vat} €</p>
                {source.data.rebates?.map((v, i) => <p key={i}>{i === source.data.listing ? 'Rabat për listim' : 'Rabat'} · {v} €</p>)}
                <p>{!source.data.rebates?.length ? 'Pa rabat.' : source.data.rebates.length === 1 ? 'Rabati është zbatuar në çdo rresht.' : 'Rabatet janë bashkuar në zbritjen e çdo rreshti.'} Stoku llogaritet në copë.</p>
                <details>
                  <summary className="cursor-pointer underline">Kontrollo barkodet dhe pakot në PDF</summary>
                  <ul>{source.data.items.map((item, i) => <li key={i}>{item.barcode} · {item.description} · {item.packs} pako · {item.quantity} copë</li>)}</ul>
                </details>
              </>}
              <p>Kontrollo numrin origjinal, rreshtat, datat, TVSH-në dhe totalin para ruajtjes.</p>
              {source.data.warnings?.map(w => <p key={w} className="font-semibold">{w}</p>)}
              {!source.data.items.length && <p>{source.data.summary.length ? 'U lexuan vetëm shumat sipas TVSH-së. Zëvendësoji me artikujt për të lëvizur stokun.' : 'Nuk u dalluan rreshtat. Plotësoji me dorë.'}</p>}
              {source.data.total && Math.abs(Number(source.data.total) - totals.total) >= 0.005 && <p role="alert" className="font-semibold">Totali i formularit ndryshon nga PDF-ja.</p>}
            </>}
            {unlinked > 0 && <p className="font-semibold">{unlinked} rreshta pa lidhje me magazinën. Zgjidh artikullin për kontrollin e stokut.</p>}
            {!vatAllowed && lines.some(l => l.vatRate !== '0') && <p role="alert">Kontrollo datën dhe TVSH-në. Normat e importuara nuk lejohen për këtë datë.</p>}
            {can('invoices.create') && <label className="flex items-center gap-2"><input type="checkbox" checked={attach} onChange={e => setAttach(e.target.checked)} /> Bashkëngjit origjinalin kur ruaj faturën</label>}
          </div>}
        </section>
      )}

      {canRead && (
        <div className="card space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1">
              <p className="font-medium">Lexo faturën automatikisht</p>
              <p className="text-sm text-slate-500">PDF, foto ose e-fatura XML (UBL) e furnitorit: plotësohen furnitori, numri, datat dhe shumat sipas TVSH-së. Kontrolloni para ruajtjes.</p>
            </div>
            <input ref={fileInput} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,.xml,application/xml,text/xml" className="hidden" aria-label="Skedari i faturës"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f); }} />
            <button type="button" className="btn-secondary" disabled={readingBusy} onClick={() => fileInput.current?.click()}>
              {readingBusy ? 'Duke lexuar…' : documentId ? 'Lexo një skedar tjetër' : 'Lexo faturën (PDF/foto/XML)'}
            </button>
          </div>
          {reading && <ReadingSummary r={reading} businessId={businessId} canAddPartner={can('partners.manage') && !reading.partner}
            onAddPartner={() => setShowPartner(true)} />}
        </div>
      )}

      <div className="card grid gap-4 md:grid-cols-4">
        <div className="md:col-span-2">
          <label className="label" htmlFor="partner">{L.partner}</label>
          <div className="flex gap-2">
            <select id="partner" className="input" value={partnerId} onChange={(e) => {
              const id = e.target.value;
              choosePartner(id, partners.find(p => p.id === id));
            }}>
              <option value="">Zgjidh…</option>
              {relevantPartners.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.nui ? ` · NUI ${p.nui}` : ''}</option>
              ))}
            </select>
            {can('partners.manage') && (
              <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => setShowPartner((s) => !s)}>+ I ri</button>
            )}
          </div>
        </div>
        <div>
          <label className="label" htmlFor="issueDate">{commercial ? 'Data e dokumentit' : 'Data e faturës'}</label>
          <input id="issueDate" className="input" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="dueDate">{commercial?.kind==='quote'?'Vlen deri më':'Afati i pagesës'}</label>
          <input id="dueDate" className="input" type="date" value={dueDate} min={issueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        {kind === 'purchase' ? (
          <div>
            <label className="label" htmlFor="number">Nr. i faturës së furnitorit</label>
            <input id="number" className="input" value={number} onChange={(e) => setNumber(e.target.value)} />
          </div>
        ) : commercial ? null : (
          <div className="md:col-span-2">
            <label className="label" htmlFor="number">Numri origjinal i faturës{source ? ' *' : ''}</label>
            <input id="number" className="input" value={number} maxLength={50} required={!!source}
              placeholder={source ? 'Shëno numrin nga dokumenti' : 'Automatik nëse lihet bosh'}
              onChange={e => setNumber(e.target.value)} />
            {source && !number.trim() && <p className="text-sm">Shëno numrin origjinal për të kontrolluar nëse fatura është regjistruar.</p>}
            {duplicate && <p role="alert" className="mt-2 text-sm font-medium text-red-700">
              Ky numër është përdorur.{' '}
              <Link className="underline" href={`/b/${businessId}/invoices/${duplicate.id}`}>Hap faturën {duplicate.number}</Link>
              {duplicate.status === 'draft' ? ' (draft)' : duplicate.status === 'cancelled' ? ' (e anuluar)' : ''}
            </p>}
            {checkFailed && <p role="status" className="text-sm">Kontrolli paraprak dështoi. Numri do të kontrollohet gjatë ruajtjes.</p>}
            {number.trim().length > 50 && <p role="alert">Numri duhet të ketë deri në 50 karaktere.</p>}
          </div>
        )}
        {usesItems && warehouses.length > 1 && (
          <div>
            <label className="label" htmlFor="warehouse">Magazina</label>
            <select id="warehouse" className="input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">{warehouses.find((w) => w.isDefault)?.name ?? 'Kryesore'} (kryesore)</option>
              {warehouses.filter((w) => !w.isDefault).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
        )}
        {showPartner && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4 md:col-span-4">
            <PartnerForm
              businessId={businessId}
              defaults={{
                isCustomer: kind === 'sales', isSupplier: kind === 'purchase',
                ...(reading && !reading.partner ? { name: reading.supplier.name ?? undefined, nui: reading.supplier.nui, vatNumber: reading.supplier.vatNumber } : {}),
              }}
              onSaved={(p) => {
                setPartners((ps) => [...ps, p].sort((a, b) => a.name.localeCompare(b.name)));
                choosePartner(p.id, p);
                setShowPartner(false);
              }}
            />
          </div>
        )}
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table invoice-lines" style={{ minWidth: 960 + (activeItems.length ? 180 : 0) + (showProjects ? 160 : 0) }}>
          <thead>
            <tr>
              {activeItems.length > 0 && <th className="w-44">Artikulli</th>}
              <th>Përshkrimi</th>
              <th className="w-48">{L.accountHint}</th>
              {showProjects && <th className="w-40">Projekti</th>}
              <th className="w-24 num">Sasia</th>
              <th className="w-20">Njësia</th>
              <th className="w-28 num">Çmimi</th>
              <th className="w-20 num">Zbritja %</th>
              <th className="w-24">TVSH</th>
              <th className="w-28 num">Totali</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                {activeItems.length > 0 && (
                  <td data-field="Artikulli" data-wide="">
                    <select className="input" value={l.itemId} disabled={termsPending} onChange={(e) => pickItem(i, e.target.value)} aria-label={`Artikulli i rreshtit ${i + 1}`}>
                      <option value="">—</option>
                      {activeItems.map((it) => <option key={it.id} value={it.id}>{it.code} · {it.name}</option>)}
                    </select>
                    {items.find(it=>it.id===l.itemId)?.packs?.map(p=><button key={p.id} className="block text-xs underline" type="button" onClick={()=>{
                      const n=prompt('Sa njësi të llojit '+p.label+'?','1');
                      if(!n)return;
                      const q=Number(n.replace(',','.'))*Number(p.factor);
                      if(!Number.isFinite(q)||q<=0||Math.abs(q*1000-Math.round(q*1000))>0.000001)return setError('Kontrollo sasinë e paketimit.');
                      setLine(i,{quantity:String(Number(q.toFixed(3)))});
                    }}>{p.label} × {Number(p.factor)} {l.unit}</button>)}
                  </td>
                )}
                <td data-field="Përshkrimi" data-wide=""><input className="input" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} aria-label={`Përshkrimi i rreshtit ${i + 1}`} /></td>
                <td data-field={L.accountHint} data-wide="">
                  <select className="input" value={l.accountId} disabled={kind === 'purchase' && !!l.itemId}
                    title={kind === 'purchase' && l.itemId ? 'Blerja e artikullit shkon te llogaria e tij e stokut' : undefined} onChange={(e) => setLine(i, { accountId: e.target.value })} aria-label={`Llogaria e rreshtit ${i + 1}`}>
                    {lineAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
                  </select>
                  {kind==='purchase'&&!l.itemId&&<label className="block text-xs"><input type="checkbox" checked={!!l.landed} onChange={e=>setLine(i,{landed:e.target.checked,accountId:e.target.checked?lines.find(x=>x.itemId)?.accountId??l.accountId:l.accountId})}/> Transport / doganë · ndaj sipas vlerës së mallrave të kësaj llogarie</label>}
                </td>
                {showProjects && (
                  <td data-field="Projekti" data-wide=""><ProjectSelect projects={projects} value={l.projectId} onChange={(projectId) => setLine(i, { projectId })} label={`Projekti i rreshtit ${i + 1}`} /></td>
                )}
                <td data-field="Sasia"><input className="input num" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} aria-label={`Sasia e rreshtit ${i + 1}`} /></td>
                <td data-field="Njësia"><input className="input" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} aria-label={`Njësia e rreshtit ${i + 1}`} /></td>
                <td data-field="Çmimi"><input className="input num" inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} aria-label={`Çmimi i rreshtit ${i + 1}`} />
                  {prices[l.itemId]!==undefined && <button type="button" className="text-xs underline" onClick={()=>setLine(i,{unitPrice:prices[l.itemId]})}>Çmimi i klientit · {prices[l.itemId]} €</button>}</td>
                <td data-field="Zbritja %"><input className="input num" inputMode="decimal" value={l.discountPercent} onChange={(e) => setLine(i, { discountPercent: e.target.value })} aria-label={`Zbritja e rreshtit ${i + 1}`} /></td>
                <td data-field="TVSH" data-wide="">
                  <select className="input" value={vatCode(l)} onChange={(e) => setLine(i, fromVatCode(e.target.value))} aria-label={`TVSH e rreshtit ${i + 1}`}
                    title="0%: furnizim me normë zero (p.sh. eksport). Liruar: pa TVSH dhe pa të drejtë zbritjeje. Pa zbritje: TVSH e blerjes shkon në kosto.">
                    {vatAllowed && <option value="18">18%</option>}
                    {kind === 'purchase' && vatActive && <option value="18nd">18% pa zbritje</option>}
                    {vatAllowed && <option value="8">8%</option>}
                    {kind === 'purchase' && vatActive && <option value="8nd">8% pa zbritje</option>}
                    <option value="0">0%</option>
                    <option value="exempt">Liruar</option>
                  </select>
                </td>
                <td data-field="Totali (€)" className="num">{eur(preview(l).total)}</td>
                <td>
                  {lines.length > 1 && (
                    <button type="button" className="text-slate-500 hover:text-red-600 max-md:min-h-11 max-md:min-w-11 max-md:text-red-700" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label={`Hiq rreshtin ${i + 1}`}><span className="md:hidden">Hiq </span>✕</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-start justify-between gap-6 p-4">
          <button className="btn-secondary" onClick={() => setLines((ls) => [...ls, emptyLine()])}>+ Rresht</button>
          <dl className="grid w-full sm:w-auto sm:min-w-64 grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <dt className="text-slate-500">Neto</dt><dd className="num">{eur(totals.net)}</dd>
            <dt className="text-slate-500">TVSH</dt><dd className="num">{eur(totals.vat)}</dd>
            <dt className="font-semibold">Totali (€)</dt><dd className="num font-semibold">{eur(totals.total)}</dd>
            {whtAmount > 0 && (
              <>
                <dt className="text-slate-500">Tatimi në burim {whtRate}%</dt><dd className="num">−{eur(whtAmount)}</dd>
                <dt className="font-semibold">Për furnitorin (€)</dt><dd className="num font-semibold">{eur(round2(totals.total - whtAmount))}</dd>
              </>
            )}
          </dl>
        </div>
      </div>

      {kind === 'purchase' && whtCats.length > 0 && (
        <div className="card space-y-3">
          <div>
            <h2 className="font-semibold">Tatimi i mbajtur në burim</h2>
            <p className="text-sm text-slate-500">
              Kur paguan qira, interes, të drejta pronësore, fermerë ose jorezidentë, tatimin e mban ti dhe ia paguan ATK-së deri më 15 të muajit pasues.
              Furnitorit i paguhet vetëm pjesa tjetër.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-64">
              <label className="label" htmlFor="wht-cat">Kategoria</label>
              <select id="wht-cat" className="input" value={whtCategory} onChange={(e) => {
                setWhtCategory(e.target.value);
                setWhtRate(whtCats.find((c) => c.key === e.target.value)?.rate ?? '');
              }}>
                <option value="">Pa tatim në burim</option>
                {whtCats.map((c) => <option key={c.key} value={c.key} disabled={paymentTax && c.key === 'farmers'}>{c.label} ({c.rate}%)</option>)}
              </select>
            </div>
            {whtCategory && (
              <div className="w-28">
                <label className="label" htmlFor="wht-rate">Norma %</label>
                <input id="wht-rate" className="input text-right" inputMode="decimal" value={whtRate} onChange={(e) => setWhtRate(e.target.value.replace(',', '.'))} />
              </div>
            )}
            {whtAmount > 0 && <div className="pb-2 text-sm">Tatimi: <b>{eur(whtAmount)} €</b> mbi bazën neto {eur(totals.net)} €</div>}
          </div>
          {farmerType && <p className="text-sm">Për lëndë të parë zgjidh artikullin e magazinës. Verifiko TVSH-në sipas dokumentit të blerjes. Profili i fermerit nuk provon të drejtën e kompensimit.</p>}
          {paymentTax ? <p className="text-sm">Për produktet e fermerit lëre faturën pa tatim në burim. Konfirmo mbajtjen 3% për secilin këst te Banka ose Arka.</p>
            : (farmerType === 'individual' || whtCategory === 'farmers') && <p className="text-sm text-amber-700">Verifiko trajtimin veçmas. Tatimi në faturë regjistrohet në datën e faturës.</p>}
          {whtCat && <p className="text-sm text-slate-500">{whtCat.hint}.</p>}
          {whtCat && !whtCat.verified && (
            <p className="text-sm text-amber-700">Norma e propozuar për këtë kategori duhet konfirmuar me ATK ose kontabilistin; ndryshoje nëse ligji parasheh tjetër.</p>
          )}
        </div>
      )}

      <div className="card">
        <label className="label" htmlFor="notes">Shënime në dokument</label>
        <textarea id="notes" className="input min-h-20" value={notes} onChange={(e) => setNotes(e.target.value)} />
        {!vatAllowed && <p className="mt-2 text-sm text-slate-500">Biznesi nuk është i regjistruar për TVSH, kështu faturat e shitjes kanë TVSH 0%.</p>}
      </div>

      {terms?.client===partnerId && terms.personalDiscount && Number(terms.personalDiscount)>0 &&
        <button type="button" className="btn-secondary" onClick={()=>{
          if(lines.some(l=>Number(l.discountPercent)>0)&&!window.confirm('Të zëvendësohen zbritjet në të gjithë rreshtat aktualë?'))return;
          const discountPercent=terms.personalDiscount!;
          setApplied(discountPercent);
          setLines(rows=>rows.map(l=>({...l,discountPercent})));
        }}>Apliko zbritjen personale {Number(terms.personalDiscount)}% në rreshtat aktualë</button>}
      {terms?.client===partnerId && terms.limit!==null && <p className="card text-sm">
        Borxhi aktual {eur(terms.debt)} € · Limiti {eur(terms.limit)} €
        {round2(Number(terms.debt)+totals.total)>Number(terms.limit) && <strong className="block text-amber-800">Kjo shitje do ta tejkalonte limitin e kreditit.</strong>}
      </p>}
      <div className="flex flex-col gap-3 sm:flex-row">
        {!commercial && can('invoices.issue') && (
          <button className="btn" disabled={busy || termsPending || !valid} onClick={() => save(true)}>
            {kind === 'sales' ? 'Ruaj dhe lësho' : 'Ruaj dhe regjistro'}
          </button>
        )}
        <button className="btn-secondary" disabled={busy || termsPending || !valid} onClick={() => save(false)}>{commercial?'Ruaj dokumentin':'Ruaj si draft'}</button>
      </div>
    </div>
  );
}

type ClientDoc = { id: string; fileName: string; mimeType: string; note: string | null; uploadedBy: string; createdAt: string };

const SOURCE: Record<InvoiceReading['source'], string> = { 'pdf-text': 'teksti i PDF-së', 'pdf-ocr': 'PDF e skanuar', 'image-ocr': 'foto', claude: 'Claude', ubl: 'e-fatura XML (e saktë, pa OCR)' };
const MATCH: Record<NonNullable<InvoiceReading['partner']>['matchedBy'], string> = { nui: 'sipas NUI-së', vat: 'sipas nr. të TVSH-së', name: 'sipas emrit' };

function ReadingSummary({ r, businessId, canAddPartner, onAddPartner }: { r: InvoiceReading; businessId: string; canAddPartner: boolean; onAddPartner: () => void }) {
  const tone = r.confidence === 'high' ? 'bg-emerald-50 text-emerald-800' : r.confidence === 'medium' ? 'bg-amber-50 text-amber-800' : 'bg-red-50 text-red-700';
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-xs font-medium ${tone}`}>
          {r.confidence === 'high' ? 'Lexim i sigurt' : r.confidence === 'medium' ? 'Lexim i pjesshëm' : 'Lexim i pasigurt'}
        </span>
        <span className="text-slate-500">nga {r.engine === 'claude' ? 'Claude' : SOURCE[r.source]}</span>
        {r.total && <span className="text-slate-700">· totali në faturë <b>{eur(r.total)}</b></span>}
        {r.partner
          ? <span className="text-slate-700">· furnitori <b>{r.partner.name}</b> ({MATCH[r.partner.matchedBy]})</span>
          : (r.supplier.name || r.supplier.nui) && (
            <span className="text-slate-700">· furnitori i lexuar: <b>{r.supplier.name ?? '—'}</b>{r.supplier.nui && ` · NUI ${r.supplier.nui}`}
              {canAddPartner && <button type="button" className="ml-2 text-blue-700 hover:underline" onClick={onAddPartner}>Shtoje te partnerët</button>}
            </span>
          )}
      </div>
      {r.duplicateOf && (
        <p className="rounded-md bg-red-50 p-2 text-red-700">
          Kujdes: kjo faturë duket e regjistruar tashmë —{' '}
          <Link className="underline" href={`/b/${businessId}/invoices/${r.duplicateOf.id}`}>hape faturën {r.duplicateOf.number}</Link>.
        </p>
      )}
      {r.warnings.filter((w) => !r.duplicateOf || !w.includes('regjistruar tashmë')).length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-amber-800">
          {r.warnings.filter((w) => !r.duplicateOf || !w.includes('regjistruar tashmë')).map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
    </div>
  );
}

/** Dokumenti që ngarkoi klienti, pranë formularit: kontabilisti e lexon dhe i shkruan të dhënat pa e hapur veç. */
function ClientDocumentPreview({ businessId, id }: { businessId: string; id: string }) {
  const [doc, setDoc] = useState<ClientDoc | null>();
  const [open, setOpen] = useState(true);
  useEffect(() => {
    api<ClientDoc[]>(`/businesses/${businessId}/client-documents?status=new`).then((l) => setDoc(l.find((d) => d.id === id) ?? null), () => setDoc(null));
  }, [businessId, id]);
  if (doc === undefined) return null;
  if (doc === null) return <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">Dokumenti i klientit nuk gjendet ose është përpunuar tashmë.</p>;
  const src = `/api/businesses/${businessId}/client-documents/${id}/file?inline=1`;
  return (
    <div className="card space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Dokumenti i klientit:</span>
        <a className="truncate text-blue-700 hover:underline" href={src} target="_blank" rel="noreferrer">{doc.fileName}</a>
        <span className="text-xs text-slate-500">ngarkuar nga {doc.uploadedBy}</span>
        <span className="flex-1" />
        <button className="text-xs text-slate-600 hover:underline" onClick={() => setOpen((v) => !v)}>{open ? 'Fshih' : 'Shfaq'}</button>
      </div>
      {doc.note && <p className="text-sm text-slate-700">“{doc.note}”</p>}
      {open && (doc.mimeType.startsWith('image/')
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt={doc.fileName} className="max-h-[55vh] w-full rounded border border-slate-200 object-contain" />
        : doc.mimeType === 'application/pdf'
          ? <iframe src={src} title={doc.fileName} className="h-[55vh] w-full resize-y rounded border border-slate-200" />
          : <p className="text-sm text-slate-500">Ky lloj skedari nuk shfaqet këtu; hapeni me lidhjen më sipër.</p>)}
      <p className="text-xs text-slate-500">Pas ruajtjes, dokumenti shënohet i përpunuar dhe i bashkëngjitet faturës.</p>
    </div>
  );
}
