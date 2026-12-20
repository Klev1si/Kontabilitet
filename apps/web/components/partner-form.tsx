'use client';

import { useState } from 'react';
import { api, type Partner } from '@/lib/api';

export function PartnerForm({
  businessId, partner, defaults, onSaved, onCancel, farmer = false,
}: {
  businessId: string;
  partner?: Partner;
  farmer?: boolean;
  defaults?: Partial<Pick<Partner, 'isCustomer' | 'isSupplier' | 'name' | 'nui' | 'vatNumber'>>;
  onSaved: (p: Partner) => void;
  onCancel?: () => void;
}) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState(partner?.farmerType ?? '');

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    e.stopPropagation();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => (f.get(k) as string) || null;
    setBusy(true);
    setError(undefined);
    try {
      const body = {
        farmerType: profile || null, farmerNumber: s('farmerNumber'), farmerTaxId: s('farmerTaxId'),
        name: f.get('name'), nui: s('nui'), personalNumber: s('personalNumber'), vatNumber: s('vatNumber'), address: s('address'), city: s('city'),
        email: s('email'), phone: s('phone'), country: f.get('country') || 'XK', isCustomer: f.get('isCustomer') === 'on', isSupplier: f.get('isSupplier') === 'on',
      };
      const saved = partner
        ? await api<Partner>(`/businesses/${businessId}/partners/${partner.id}`, { method: 'PUT', json: body })
        : await api<Partner>(`/businesses/${businessId}/partners`, { method: 'POST', json: body });
      onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const v = partner;
  const isCustomer = v?.isCustomer ?? defaults?.isCustomer ?? true;
  const isSupplier = v?.isSupplier ?? defaults?.isSupplier ?? false;

  return (
    <form onSubmit={submit} className="grid gap-3 md:grid-cols-4">
      <div className="md:col-span-2">
        <label className="label" htmlFor="p-name">Emri</label>
        <input className="input" id="p-name" name="name" required minLength={2} defaultValue={v?.name ?? defaults?.name ?? undefined} />
      </div>
      <div>
        <label className="label" htmlFor="p-nui">NUI</label>
        <input className="input" id="p-nui" name="nui" pattern="\d{9}" title="9 shifra" defaultValue={v?.nui ?? defaults?.nui ?? ''} />
      </div>
      <div>
        <label className="label" htmlFor="p-vat">Nr. i TVSH-së</label>
        <input className="input" id="p-vat" name="vatNumber" defaultValue={v?.vatNumber ?? defaults?.vatNumber ?? ''} />
      </div>
      <div>
        <label className="label" htmlFor="p-personal">Nr. personal</label>
        <input className="input" id="p-personal" name="personalNumber" pattern="\d{10}" title="10 shifra: për persona fizikë (qiradhënës, fermerë) që marrin pagesa me tatim në burim" placeholder="Person fizik" defaultValue={v?.personalNumber ?? ''} />
      </div>
      <div>
        <label className="label" htmlFor="p-address">Adresa</label>
        <input className="input" id="p-address" name="address" defaultValue={v?.address ?? ''} />
      </div>
      <div>
        <label className="label" htmlFor="p-city">Qyteti</label>
        <input className="input" id="p-city" name="city" defaultValue={v?.city ?? ''} />
      </div>
      <div>
        <label className="label" htmlFor="p-phone">Telefoni</label>
        <input className="input" id="p-phone" name="phone" defaultValue={v?.phone ?? ''} />
      </div>
      <div>
        <label className="label" htmlFor="p-email">Email</label>
        <input className="input" id="p-email" name="email" type="email" defaultValue={v?.email ?? ''} />
      </div>
      <div>
        <label className="label" htmlFor="p-country">Shteti</label>
        <select className="input" id="p-country" name="country" defaultValue={v?.country ?? 'XK'}
          title="Jashtë Kosovës: shitjet me 0% dalin si eksport ose shërbime jashtë në librin e shitjes për EDI">
          {COUNTRIES.some(([c]) => c === v?.country) || !v?.country ? null : <option value={v.country}>{v.country}</option>}
          {COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
        </select>
      </div>
      <label className="label">Profili i fermerit
        <select className="input" required={farmer} value={profile} onChange={e => setProfile(e.target.value)}>
          <option value="">{farmer ? 'Zgjidh llojin' : 'Pa profil fermeri'}</option>
          <option value="individual">Fermer pa biznes të regjistruar</option>
          <option value="business">Fermer me biznes të regjistruar</option>
        </select>
      </label>
      {profile && <>
        <label className="label">NIF i fermerit (MBPZHR)
          <input className="input" name="farmerNumber" maxLength={50} defaultValue={v?.farmerNumber ?? ''} />
        </label>
        <label className="label">Nr. fiskal (ATK)
          <input className="input" name="farmerTaxId" maxLength={50} defaultValue={v?.farmerTaxId ?? ''} />
        </label>
      </>}
      <div className="flex flex-wrap items-end gap-4 text-sm md:col-span-4">
        <label className="flex items-center gap-2"><input type="checkbox" name="isCustomer" defaultChecked={isCustomer} /> Klient</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="isSupplier" required={!!profile} defaultChecked={isSupplier} /> Furnitor</label>
        <span className="flex-1" />
        {onCancel && <button type="button" className="btn-secondary" onClick={onCancel}>Anulo</button>}
        <button className="btn" disabled={busy}>{partner ? 'Ruaj' : 'Shto partnerin'}</button>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 md:col-span-4">{error}</p>}
    </form>
  );
}

const COUNTRIES: [string, string][] = [
  ['XK', 'Kosova'], ['AL', 'Shqipëria'], ['MK', 'Maqedonia e Veriut'], ['RS', 'Serbia'], ['ME', 'Mali i Zi'], ['DE', 'Gjermania'], ['CH', 'Zvicra'],
  ['AT', 'Austria'], ['IT', 'Italia'], ['FR', 'Franca'], ['NL', 'Holanda'], ['BE', 'Belgjika'], ['SE', 'Suedia'], ['GB', 'Britania e Madhe'],
  ['US', 'SHBA'], ['TR', 'Turqia'], ['GR', 'Greqia'], ['HR', 'Kroacia'], ['SI', 'Sllovenia'], ['BG', 'Bullgaria'], ['CN', 'Kina'],
];
