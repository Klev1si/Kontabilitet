'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useBusiness, useCan } from '@/components/business-context';
import { api, type Business, type Category } from '@/lib/api';
import { InvoicePreferences } from './invoice-preferences';

type LegalForm = { key: string; label: string };
type Form = {
  name: string; legalForm: string; nui: string; fiscalNumber: string; vatNumber: string;
  vatRegistered: boolean; vatRegisteredFrom: string; address: string; municipality: string;
};

const fromBusiness = (b: Business): Form => ({
  name: b.name, legalForm: b.legalForm ?? '', nui: b.nui ?? '', fiscalNumber: b.fiscalNumber ?? '', vatNumber: b.vatNumber ?? '',
  vatRegistered: b.vatRegistered, vatRegisteredFrom: b.vatRegisteredFrom ?? '', address: b.address ?? '', municipality: b.municipality ?? '',
});

/** Të dhënat e biznesit: emri, forma juridike, numrat në ATK dhe statusi i TVSH-së me datën e regjistrimit. */
export default function BusinessSettingsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const can = useCan();
  // Baza lejon ndryshimin vetëm për pronarin/administratorin e zyrës
  const editable = can('business.manage') && !!business?.access?.role.match(/^firm_(owner|admin)$/);
  const [form, setForm] = useState<Form>();
  const [forms, setForms] = useState<LegalForm[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<{ warnings: string[] }>();

  useEffect(() => {
    if (business && !form) setForm(fromBusiness(business));
  }, [business, form]);
  useEffect(() => {
    api<LegalForm[]>('/legal-forms').then(setForms, () => undefined);
    api<Category[]>('/categories').then(setCategories, () => undefined);
  }, []);

  const set = (patch: Partial<Form>) => {
    setSaved(undefined);
    setForm((f) => f && { ...f, ...patch });
  };

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<Business & { warnings: string[] }>(`/businesses/${businessId}`, {
        method: 'PUT',
        json: { ...form, legalForm: form.legalForm || null, vatRegisteredFrom: form.vatRegistered ? form.vatRegisteredFrom || null : null },
      });
      setForm(fromBusiness(r));
      setSaved({ warnings: r.warnings });
      window.dispatchEvent(new Event('kontabilist:business-updated'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!form || !business) return null;
  const field = (label: string, key: keyof Form, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <input className="input" value={form[key] as string} disabled={!editable} onChange={(e) => set({ [key]: e.target.value } as Partial<Form>)} {...props} />
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Të dhënat e biznesit</h1>
        <p className="text-sm text-slate-600">Dalin në fatura, kuponë, deklarata dhe raporte.</p>
      </div>
      {!editable && (
        <p className="rounded-md bg-slate-100 p-3 text-sm text-slate-700">Të dhënat i ndryshon pronari ose administratori i zyrës së kontabilitetit.</p>
      )}

      <div className="card grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">{field('Emri', 'name')}</div>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Forma juridike</span>
          <select className="input" value={form.legalForm} disabled={!editable} onChange={(e) => set({ legalForm: e.target.value })}>
            <option value="">— e pazgjedhur —</option>
            {forms.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </label>
        <div>
          <span className="mb-1 block text-sm font-medium text-slate-700">Veprimtaria</span>
          <p className="py-2 text-sm text-slate-700">{categories.find((c) => c.key === business.categoryKey)?.name ?? business.categoryKey}</p>
          <span className="block text-xs text-slate-500">Nuk ndryshon: prej saj varet plani kontabël.</span>
        </div>
        {field('NUI', 'nui', { inputMode: 'numeric', maxLength: 9 }, '9 shifra')}
        {field('Numri fiskal', 'fiscalNumber')}
        {field('Adresa', 'address')}
        {field('Komuna', 'municipality')}
      </div>

      <div className="card space-y-4">
        <h2 className="font-medium">TVSH</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.vatRegistered} disabled={!editable} onChange={(e) => set({ vatRegistered: e.target.checked })} />
          Biznesi është i regjistruar për TVSH
        </label>
        {form.vatRegistered && (
          <div className="grid gap-4 sm:grid-cols-2">
            {field('Numri i TVSH-së', 'vatNumber')}
            {field('I regjistruar nga data', 'vatRegisteredFrom', { type: 'date' }, 'Bosh nëse ishte në TVSH që para fillimit të librave këtu. Para kësaj date shitjet janë pa TVSH dhe TVSH e blerjeve shkon në kosto.')}
          </div>
        )}
        <p className="text-xs text-slate-500">
          Ndryshimi vlen për dokumentet e reja. Faturat, kuponët dhe deklaratat doganore të lëshuara e ruajnë TVSH-në me të cilën u lëshuan.
          Aplikacioni mban vetëm statusin e tanishëm dhe një datë regjistrimi: data nuk mund të vihet pas shitjeve që janë lëshuar me TVSH.
        </p>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {saved && (
        <div className={`rounded-md p-3 text-sm ${saved.warnings.length ? 'bg-amber-50 text-amber-900' : 'bg-green-50 text-green-800'}`}>
          <p>✓ U ruajt.</p>
          {saved.warnings.map((w) => <p key={w} className="mt-1">{w}</p>)}
        </div>
      )}
      {editable && <button className="btn" disabled={busy || form.name.trim().length < 2} onClick={save}>Ruaj</button>}
      {editable && <InvoicePreferences key={businessId} businessId={businessId} name={business.name} />}
    </div>
  );
}
