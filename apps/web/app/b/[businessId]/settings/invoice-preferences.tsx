'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

type Preferences = { bank: string; logo: string | null; layout: 'classic' | 'modern'; accent: string; closing: string };
const colors = [
  ['#0f172a', 'Grafit'], ['#1e40af', 'Blu'], ['#0f766e', 'Gjelbër e thellë'],
  ['#6b21a8', 'Vjollcë'], ['#9f1239', 'Bordo'],
];
type Bank = { id: string; name: string; iban: string | null };

async function png(file: File) {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 4_000_000) {
    throw new Error('Zgjidh një imazh PNG ose JPEG deri në 4 MB.');
  }
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 480 / image.width, 200 / image.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Nuk u përpunua imazhi.');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/png').split(',')[1];
    if (data.length > 400000) throw new Error('Zgjidh një logo më të vogël.');
    return data;
  } finally {
    image.close();
  }
}

export function InvoicePreferences({ businessId, name }: { businessId: string; name: string }) {
  const base = '/businesses/' + businessId;
  const [prefs, setPrefs] = useState<Preferences>();
  const [banks, setBanks] = useState<Bank[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([api<Preferences>(base + '/invoice-preferences'), api<Bank[]>(base + '/bank/accounts')])
      .then(([p, accounts]) => {
        if (!active) return;
        setBanks(accounts.filter(a => a.iban));
        setPrefs(p);
      }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [base]);

  async function update(action: () => Promise<Preferences>, saving = false) {
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      setPrefs(await action());
      setSaved(saving);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const modern = prefs?.layout === 'modern';
  const band = { backgroundColor: modern ? prefs?.accent : '#eef2f6', color: modern ? 'white' : prefs?.accent };
  function edit(next: Preferences) {
    setPrefs(next);
    setSaved(false);
    setError('');
  }

  return <section className="card space-y-4">
    <h2 className="text-lg font-semibold">Dizajni i faturës PDF</h2>
    <p className="text-sm text-slate-600">Këto cilësime vlejnë edhe kur shkarkon përsëri një faturë të mëparshme. Llogaritë e zgjedhura shfaqen edhe në kujtesat për pagesë.</p>
    {prefs && <fieldset disabled={busy} className="grid min-w-0 gap-6 lg:grid-cols-2">
      <div className="min-w-0 space-y-2 lg:order-last">
      <p className="text-xs text-slate-500">Pamje paraprake me të dhëna shembull</p>
      <div className="invoice-paper space-y-3 rounded-lg border bg-white p-4 text-xs text-slate-700 shadow-sm [overflow-wrap:anywhere]">
        {modern && <div className="h-1" style={{ backgroundColor: prefs.accent }} />}
        {prefs.logo && <img src={'data:image/png;base64,' + prefs.logo} alt="Logoja në PDF" className="mb-2 max-h-16 max-w-44" />}
        <div className="flex justify-between gap-3 text-sm" style={{ color: prefs.accent }}>
          <strong>{name}</strong><strong>FATURË</strong>
        </div>
        <div className={modern ? 'border-l-4 p-2' : 'rounded border p-2'} style={{ borderColor: modern ? prefs.accent : undefined }}>
          <b style={{ color: prefs.accent }}>BLERËSI</b><p>Klienti shembull</p>
        </div>
        <div className="flex justify-between p-2 font-semibold" style={band}><span>Përshkrimi</span><span>Me TVSH</span></div>
        <div className="flex justify-between px-2"><span>Shërbim</span><span>118,00 €</span></div>
        <div className="ml-auto flex w-fit gap-4 p-2 font-semibold" style={band}><span>Gjithsej</span><span>118,00 €</span></div>
        {banks.filter(a => prefs.bank === 'all' || prefs.bank === a.id).map(a =>
          <p key={a.id}>{a.name} · {a.iban}</p>)}
        <p className="font-semibold" style={{ color: prefs.accent }}>{prefs.closing}</p>
      </div>
      </div>
      <div className="min-w-0 space-y-4">
      <fieldset className="flex gap-4 text-sm">
        <legend className="mb-2 font-medium">Modeli</legend>
        {(['classic', 'modern'] as const).map(layout => <label key={layout}>
          <input type="radio" name="invoice-layout" checked={prefs.layout === layout} onChange={() => edit({ ...prefs, layout })} />
          {layout === 'classic' ? ' Klasik' : ' Modern'}
        </label>)}
      </fieldset>
      <fieldset className="flex flex-wrap gap-2 text-sm">
        <legend className="mb-2 font-medium">Ngjyra e faturës</legend>
        {colors.map(([accent, title]) => <button type="button" key={accent} title={title} aria-label={title}
          aria-pressed={prefs.accent === accent} className="size-10 rounded-full font-bold text-white"
          style={{ backgroundColor: accent }} onClick={() => edit({ ...prefs, accent })}>{prefs.accent === accent && '✓'}</button>)}
      </fieldset>
      <label className="block text-sm">Mesazhi në fund të faturës (opsional)
        <input className="input mt-1" maxLength={160} value={prefs.closing} placeholder="Faleminderit për bashkëpunimin!"
          onChange={e => edit({ ...prefs, closing: e.target.value })} />
        <span className="text-xs text-slate-500">{prefs.closing.length}/160</span>
      </label>
      <label className="block text-sm">Logoja për PDF (PNG ose JPEG, deri në 4 MB)
        <input type="file" className="mt-2 block w-full" accept="image/png,image/jpeg" onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void update(async () => ({ ...prefs, logo: await png(file) }));
        }} />
      </label>
      {prefs.logo && <button type="button" className="text-sm text-red-700 underline" onClick={() => {
        edit({ ...prefs, logo: null });
      }}>Hiq logon</button>}
      <label className="block text-sm">Llogaria për pagesë
        <select className="input mt-1" value={prefs.bank} onChange={e => {
          edit({ ...prefs, bank: e.target.value });
        }}>
          <option value="all">Të gjitha llogaritë me IBAN</option>
          <option value="none">Mos shfaq IBAN</option>
          {banks.map(a => <option key={a.id} value={a.id}>{a.name} · {a.iban}</option>)}
        </select>
      </label>
      <Link className="block text-sm text-blue-700 underline" href={'/b/' + businessId + '/bank'}>Menaxho llogaritë bankare</Link>
      <button type="button" className="btn" onClick={() => update(() =>
        api<Preferences>(base + '/invoice-preferences', { method: 'PUT', json: prefs }), true)}>
        {busy ? 'Duke përpunuar…' : 'Ruaj cilësimet e faturës'}
      </button>
      </div>
    </fieldset>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {saved && <p role="status" className="text-sm text-green-800">Cilësimet e faturës u ruajtën.</p>}
  </section>;
}
