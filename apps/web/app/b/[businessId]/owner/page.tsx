'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur, type Account } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

type Regime = 'small' | 'real';
type Settings = {
  regime: Regime;
  ownerName: string | null;
  ownerPersonalNo: string | null;
  servicesAccountCodes: string[];
  advanceMethod: 'estimate' | 'prior_year';
  priorYearTax: string | null;
};
type Quarter = {
  quarter: number; from: string; to: string; deadline: string; status: 'open' | 'due' | 'paid' | 'overdue'; form: 'IS' | 'IL';
  tradeIncome: string; servicesIncome: string; revenue: string; expenses: string; profit: string;
  taxDue: string; tradeTax?: string; servicesTax?: string; minimumApplied?: boolean; estimatedAnnualTax?: string | null;
  pensionMinimum: string; pensionSuggested: string; taxPaid: string; pensionPaid: string; taxOutstanding: string; pensionOutstanding: string;
};
type Payment = { id: string; year: number; quarter: number; kind: 'tax' | 'pension'; date: string; amount: string; note: string | null; cancelledAt: string | null };
type Overview = {
  year: number; today: string; settings: Settings; quarters: Quarter[];
  annual: {
    form: 'PD' | null; deadline?: string; revenue: string; expenses: string; profit: string; tax: string; advancesPaid: string; pensionPaid: string;
    balance?: string; pensionDeduction?: string; taxable?: string; finalPaid?: string; toPay?: string; toRefund?: string;
    brackets?: { upTo: string | null; rate: string }[];
  };
  payments: Payment[];
  deadlines: { date: string; title: string; detail: string; amount?: string; status: string }[];
  warnings: string[];
};

const STATUS: Record<Quarter['status'], { label: string; cls: string }> = {
  open: { label: 'Në vazhdim', cls: 'bg-slate-100 text-slate-700' },
  due: { label: 'Për t’u paguar', cls: 'bg-amber-100 text-amber-800' },
  paid: { label: 'Paguar', cls: 'bg-green-100 text-green-800' },
  overdue: { label: 'Me vonesë', cls: 'bg-red-100 text-red-800' },
};

export default function OwnerTaxPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const base = `/businesses/${businessId}/owner-tax`;
  const requestedYear = Number(useSearchParams().get('year'));
  const [year, setYear] = useState(Number.isInteger(requestedYear) && requestedYear >= 2020 && requestedYear <= 2100 ? requestedYear : new Date().getFullYear());
  const [o, setO] = useState<Overview>();
  const [form, setForm] = useState<Settings>();
  const [codesText, setCodesText] = useState('');
  const [editing, setEditing] = useState(false);
  const [money, setMoney] = useState<Account[]>([]);
  const [revenueAccounts, setRevenueAccounts] = useState<Account[]>([]);
  const [pay, setPay] = useState<{ quarter: number; kind: 'tax' | 'pension'; amount: string; date: string; moneyAccountId: string }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<Overview>(`${base}/overview?year=${year}`);
    setO(r);
    setForm(r.settings);
    setCodesText(r.settings.servicesAccountCodes.join(', '));
  }, [base, year]);

  useEffect(() => {
    setError(undefined);
    load().catch((e) => setError(e.message));
  }, [load]);

  useEffect(() => {
    api<Account[]>(`/businesses/${businessId}/accounts`).then((a) => {
      setMoney(a.filter((x) => x.type === 'asset' && x.isPostable && x.isActive && /^11/.test(x.code)));
      setRevenueAccounts(a.filter((x) => x.type === 'revenue' && x.isPostable));
    }, () => undefined);
  }, [businessId]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const saveSettings = () => act(async () => {
    if (!form) return;
    await api(`${base}/settings`, {
      method: 'PUT',
      json: {
        ...form,
        servicesAccountCodes: codesText.split(/[,\s]+/).map((c) => c.trim()).filter(Boolean),
        priorYearTax: form.priorYearTax || null,
        ownerPersonalNo: form.ownerPersonalNo || null,
      },
    });
    setEditing(false);
  });

  const startPay = (q: Quarter, kind: 'tax' | 'pension') => setPay({
    quarter: q.quarter, kind,
    amount: kind === 'tax' ? q.taxOutstanding : (Number(q.pensionOutstanding) > 0 ? q.pensionOutstanding : q.pensionSuggested),
    date: o!.today < q.deadline ? o!.today : q.deadline,
    moneyAccountId: money[0]?.id ?? '',
  });

  if (!o || !form) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-slate-500">Duke u ngarkuar…</p>;
  const small = o.settings.regime === 'small';
  const upcoming = o.deadlines.filter((d) => d.date >= o.today).slice(0, 5);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Detyrimet e pronarit</h1>
          <p className="text-sm text-slate-600">
            Biznes individual: tatimi në të ardhura personale dhe kontributet pensionale të pronarit ·{' '}
            {small ? 'Biznes i vogël (deklarata tremujore IS)' : 'Të ardhura reale (këste IL + deklarata vjetore PD)'}
          </p>
        </div>
        <div className="flex items-end gap-2">
          <div>
            <label className="label" htmlFor="year">Viti</label>
            <select className="input" id="year" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {Array.from({ length: new Date().getFullYear() - 2018 }, (_, i) => new Date().getFullYear() + 1 - i).map(y => <option key={y}>{y}</option>)}
            </select>
          </div>
          {can('business.manage') && <button className="btn-secondary" onClick={() => setEditing((e) => !e)}>Cilësimet</button>}
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {o.warnings.map((w) => <p key={w} className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">{w}</p>)}

      {editing && (
        <div className="card space-y-4">
          <h2 className="text-lg font-semibold">Cilësimet e pronarit</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="label" htmlFor="regime">Mënyra e tatimit</label>
              <select className="input" id="regime" value={form.regime} onChange={(e) => setForm({ ...form, regime: e.target.value as Regime })}>
                <option value="small">Biznes i vogël: 3% / 9% e të hyrave bruto (IS)</option>
                <option value="real">Të ardhura reale: tatim mbi fitimin (IL + PD)</option>
              </select>
              <p className="mt-1 text-xs text-slate-500">Mbi 50,000 € të hyra bruto në vit, ose kur mban libra dhe e zgjedh, tatimi është mbi fitimin real.</p>
            </div>
            <div>
              <label className="label" htmlFor="codes">Llogaritë e të hyrave nga shërbimet (9%)</label>
              <input className="input" id="codes" value={codesText} onChange={(e) => setCodesText(e.target.value)} />
              <p className="mt-1 text-xs text-slate-500">
                Të tjerat tatohen si tregti (3%). Llogaritë: {revenueAccounts.map((a) => `${a.code} ${a.name}`).join(' · ')}
              </p>
            </div>
            <div>
              <label className="label" htmlFor="owner">Emri i pronarit</label>
              <input className="input" id="owner" value={form.ownerName ?? ''} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="pno">Numri personal i pronarit</label>
              <input className="input" id="pno" inputMode="numeric" value={form.ownerPersonalNo ?? ''} onChange={(e) => setForm({ ...form, ownerPersonalNo: e.target.value })} />
            </div>
            {form.regime === 'real' && (
              <>
                <div>
                  <label className="label" htmlFor="method">Këstet tremujore IL</label>
                  <select className="input" id="method" value={form.advanceMethod} onChange={(e) => setForm({ ...form, advanceMethod: e.target.value as Settings['advanceMethod'] })}>
                    <option value="estimate">¼ e tatimit të vlerësuar për vitin</option>
                    <option value="prior_year">110% e tatimit të vitit të kaluar / 4</option>
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="prior">Tatimi i vitit të kaluar (€)</label>
                  <input className="input" id="prior" inputMode="decimal" value={form.priorYearTax ?? ''} onChange={(e) => setForm({ ...form, priorYearTax: e.target.value })} />
                </div>
              </>
            )}
          </div>
          <button className="btn" disabled={busy} onClick={saveSettings}>Ruaj</button>
        </div>
      )}

      {upcoming.length > 0 && (
        <div className="card">
          <h2 className="mb-3 text-lg font-semibold">Afatet e radhës</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {upcoming.map((d) => (
              <li key={d.date + d.title} className="flex items-center justify-between gap-3 py-2">
                <div><span className="font-medium tabular-nums">{d.date}</span> · {d.title}<div className="text-xs text-slate-500">{d.detail}</div></div>
                {d.amount && Number(d.amount) > 0 && <span className="num font-medium">{eur(d.amount)} €</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card p-0">
        <div className="p-6 pb-2">
          <h2 className="text-lg font-semibold">Tremujorët {o.year}</h2>
          <p className="text-sm text-slate-600">
            Shifrat për deklaratën {small ? 'IS' : 'IL'} në EDI. Kontributi minimal pensional është 10% e pagës minimale për çdo muaj; mund të paguash deri në 30%.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Tremujori</th>
                {small ? (<><th className="num">Tregti (3%)</th><th className="num">Shërbime (9%)</th></>) : (<><th className="num">Të hyrat</th><th className="num">Shpenzimet</th><th className="num">Fitimi</th></>)}
                <th className="num">Tatimi</th><th className="num">Pensioni min.</th><th className="num">Paguar</th><th>Gjendja</th>
                {can('journal.post') && <th />}
              </tr>
            </thead>
            <tbody>
              {o.quarters.map((q) => (
                <tr key={q.quarter}>
                  <td><div className="font-medium">TM{q.quarter}</div><div className="text-xs text-slate-500">afati {q.deadline}</div></td>
                  {small ? (
                    <>
                      <td className="num">{eur(q.tradeIncome)}<div className="text-xs text-slate-500">{eur(q.tradeTax ?? 0)}</div></td>
                      <td className="num">{eur(q.servicesIncome)}<div className="text-xs text-slate-500">{eur(q.servicesTax ?? 0)}</div></td>
                    </>
                  ) : (
                    <><td className="num">{eur(q.revenue)}</td><td className="num">{eur(q.expenses)}</td><td className="num">{eur(q.profit)}</td></>
                  )}
                  <td className="num font-medium">
                    {eur(q.taxDue)}
                    {q.minimumApplied && <div className="text-xs font-normal text-slate-500">minimumi 37.50</div>}
                    {q.estimatedAnnualTax && <div className="text-xs font-normal text-slate-500">vit: {eur(q.estimatedAnnualTax)}</div>}
                  </td>
                  <td className="num">
                    {eur(q.pensionMinimum)}
                    {!small && q.pensionSuggested !== q.pensionMinimum && <div className="text-xs text-slate-500">10%: {eur(q.pensionSuggested)}</div>}
                  </td>
                  <td className="num text-xs">tatim {eur(q.taxPaid)}<br />pension {eur(q.pensionPaid)}</td>
                  <td><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[q.status].cls}`}>{STATUS[q.status].label}</span></td>
                  {can('journal.post') && (
                    <td className="whitespace-nowrap text-right">
                      <button className="text-sm text-blue-700 hover:underline" onClick={() => startPay(q, 'tax')}>Paguaj tatimin</button>
                      <span className="text-slate-300"> · </span>
                      <button className="text-sm text-blue-700 hover:underline" onClick={() => startPay(q, 'pension')}>Pensionin</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {pay && (
        <div className="card space-y-3 border-blue-200">
          <h2 className="text-lg font-semibold">
            {pay.kind === 'tax' ? 'Pagesa e tatimit' : 'Pagesa e kontributit pensional'} · {pay.quarter === 0 ? `PD ${o.year}` : `TM${pay.quarter} ${o.year}`}
          </h2>
          <p className="text-sm text-slate-600">Regjistrohet si tërheqje e pronarit (Db 3150 / Cr arka ose banka), sepse është detyrim personal i pronarit dhe jo shpenzim i biznesit.</p>
          <div className="grid gap-3 md:grid-cols-3">
            <div><label className="label" htmlFor="pamt">Shuma (€)</label><input className="input num" id="pamt" inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></div>
            <div><label className="label" htmlFor="pdate">Data</label><input className="input" id="pdate" type="date" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></div>
            <div>
              <label className="label" htmlFor="pacc">Nga</label>
              <select className="input" id="pacc" value={pay.moneyAccountId} onChange={(e) => setPay({ ...pay, moneyAccountId: e.target.value })}>
                {money.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </select>
            </div>
          </div>
          <div className="flex gap-2">
            <button className="btn" disabled={busy || !pay.moneyAccountId}
              onClick={() => act(async () => { await api(`${base}/payments`, { method: 'POST', json: { ...pay, year: o.year } }); setPay(undefined); })}>Regjistro pagesën</button>
            <button className="btn-secondary" onClick={() => setPay(undefined)}>Mbyll</button>
          </div>
        </div>
      )}

      <div className="card">
        <h2 className="mb-1 text-lg font-semibold">{small ? `Viti ${o.year}` : `Deklarata vjetore PD ${o.year}`}</h2>
        {small ? (
          <p className="mb-3 text-sm text-slate-600">Te biznesi i vogël tatimi paguhet çdo tremujor mbi të hyrat bruto. Kontrollo te ATK-ja nëse të kërkohet edhe deklaratë vjetore.</p>
        ) : (
          <p className="mb-3 text-sm text-slate-600">Afati: {o.annual.deadline}. Kontributet pensionale të paguara zbriten nga fitimi (deri në 30%).</p>
        )}
        <dl className="grid max-w-xl grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
          <dt>Të hyrat (pa TVSH)</dt><dd className="num">{eur(o.annual.revenue)}</dd>
          <dt>Shpenzimet</dt><dd className="num">{eur(o.annual.expenses)}</dd>
          <dt>Fitimi</dt><dd className="num">{eur(o.annual.profit)}</dd>
          {!small && (<>
            <dt>Zbritja për kontributet pensionale</dt><dd className="num">−{eur(o.annual.pensionDeduction ?? 0)}</dd>
            <dt className="font-medium">E ardhura e tatueshme</dt><dd className="num font-medium">{eur(o.annual.taxable ?? 0)}</dd>
          </>)}
          <dt className="font-medium">Tatimi {small ? 'i tremujorëve' : 'vjetor'}</dt><dd className="num font-medium">{eur(o.annual.tax)}</dd>
          <dt>Paguar me këste tremujore</dt><dd className="num">{eur(o.annual.advancesPaid)}</dd>
          {!small && (<>
            <dt>Paguar me deklaratën PD</dt><dd className="num">{eur(o.annual.finalPaid ?? 0)}</dd>
            {Number(o.annual.toRefund) > 0
              ? (<><dt className="font-semibold">Për rimbursim / bartje</dt><dd className="num font-semibold">{eur(o.annual.toRefund!)}</dd></>)
              : (<><dt className="font-semibold">Për të paguar me PD</dt><dd className="num font-semibold">{eur(o.annual.toPay ?? 0)}</dd></>)}
          </>)}
          <dt>Kontributet pensionale të paguara</dt><dd className="num">{eur(o.annual.pensionPaid)}</dd>
        </dl>
        {!small && o.annual.brackets && (
          <p className="mt-3 text-xs text-slate-500">
            Shkallët {o.year}: {o.annual.brackets.map((b, i, a) => `${b.rate}% ${b.upTo ? `deri ${eur(b.upTo)}` : `mbi ${eur(a[i - 1]?.upTo ?? 0)}`}`).join(' · ')}
          </p>
        )}
        {!small && can('journal.post') && Number(o.annual.toPay) > 0 && (
          <button className="btn-secondary mt-3" onClick={() => setPay({ quarter: 0, kind: 'tax', amount: o.annual.toPay!, date: o.today, moneyAccountId: money[0]?.id ?? '' })}>
            Paguaj diferencën e PD-së
          </button>
        )}
      </div>

      <div className="card p-0">
        <h2 className="p-6 pb-2 text-lg font-semibold">Pagesat e regjistruara</h2>
        {o.payments.length === 0 ? <p className="px-6 pb-6 text-sm text-slate-500">Asnjë pagesë për {o.year}.</p> : (
          <table className="table">
            <thead><tr><th>Data</th><th>Periudha</th><th>Lloji</th><th className="num">Shuma</th>{can('journal.reverse') && <th />}</tr></thead>
            <tbody>
              {o.payments.map((p) => (
                <tr key={p.id}>
                  <td className="tabular-nums">{p.date}</td>
                  <td>{p.quarter === 0 ? `PD ${p.year}` : `TM${p.quarter}`}</td>
                  <td>{p.kind === 'tax' ? 'Tatimi në të ardhura personale' : 'Kontributi pensional'}</td>
                  <td className="num">{eur(p.amount)}</td>
                  {can('journal.reverse') && (
                    <td className="text-right">
                      <button className="text-sm text-red-700 hover:underline" disabled={busy}
                        onClick={() => act(() => api(`${base}/payments/${p.id}/cancel`, { method: 'POST', json: {} }))}>Anulo</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <p className="text-xs text-slate-500">
        Programi llogarit shumat nga regjistrimet e postuara. Deklaratat IS, IL dhe PD dhe kontributet i plotëson dhe i dërgon vetë në EDI të ATK-së.
        Rregullat: ATK, seminari për deklarimin vjetor (shkurt 2025); paga minimale 425 € nga janari 2026 dhe 500 € nga korriku 2026.
      </p>
    </div>
  );
}
