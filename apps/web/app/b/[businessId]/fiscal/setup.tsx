'use client';

import type { PosLanguage } from './language';

import Link from 'next/link';
import { VirtualPrinter } from './virtual-printer';
import { DeviceHealth } from './device-health';
import { useEffect, useState } from 'react';
import { api, type Account, type CashRegister } from '@/lib/api';
import { KEY_STORE_LABEL, type FiscalDevice, type FiscalEnv, type FiscalSettings } from '@/lib/fiscal';

const stepsSr = new Map([
  ['Shitje: dy norma TVSH (8% me zbritje 10%, 18%), para në dorë', 'Gotovinska prodaja sa dve stope PDV-a (8% uz popust od 10%, 18%)'],
  ['Kthim: të gjithë artikujt e shitjes (Return me ReferenceNo)', 'Povraćaj svih artikala (Return sa ReferenceNo)'],
  ['Shitje me kartelë', 'Prodaja karticom'],
  ['Anulim i shitjes me kartelë (Cancel me ReferenceNo)', 'Poništenje prodaje karticom (Cancel sa ReferenceNo)'],
]);

type TestStep = { label: string; ok: boolean; couponId?: string; couponNo?: number; status?: string; transactionNo?: string | null; error?: string | null };

export function Setup({ language, businessId, settings, devices, canManage, onChange }: { language: PosLanguage;
  businessId: string; settings: FiscalSettings; devices: FiscalDevice[]; canManage: boolean; onChange: () => Promise<void>;
}) {
  const { t, sr, lang, environments } = language;
  const [s, setS] = useState(settings);
  const [registers, setRegisters] = useState<CashRegister[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [form, setForm] = useState<{ name: string; branchId: string; posId: string; location: string; cashRegisterId: string; revenueAccountId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [test, setTest] = useState<{ device: string; ok: boolean; steps: TestStep[] }>();

  useEffect(() => setS(settings), [settings]);
  useEffect(() => {
    api<CashRegister[]>(`/businesses/${businessId}/cash/registers`).then(setRegisters, () => undefined);
    api<Account[]>(`/businesses/${businessId}/accounts`).then(setAccounts, () => undefined);
  }, [businessId]);
  const revenue = accounts.filter((a) => a.type === 'revenue' && a.isPostable && a.isActive);

  async function selfTest(d: FiscalDevice) {
    if (!confirm(t(`Prova me ATK me pajisjen "${d.name}" dërgon kuponë në mjedisin Test dhe krijon regjistrime në librat e këtij biznesi. Nëse prova ndërpritet, shitjet mund të mbeten pa u kthyer ose anuluar. Vazhdo?`,
      `Proba sa ATK za uređaj "${d.name}" šalje račune u testno okruženje i knjiži ih u knjigama ovog poslovnog subjekta. Ako se proba prekine, prodaje mogu ostati bez povraćaja ili poništenja. Nastaviti?`))) return;
    setBusy(true);
    setError(undefined);
    setTest(undefined);
    try {
      const r = await api<{ ok: boolean; steps: TestStep[] }>(`/businesses/${businessId}/fiscal/self-test`, { method: 'POST', json: { deviceId: d.id } });
      setTest({ device: d.name, ...r });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      await fn();
      await onChange();
      setNotice(ok);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const saveSettings = () => run(() => api(`/businesses/${businessId}/fiscal/settings`, { method: 'PUT', json: s }), t('Cilësimet u ruajtën.', 'Podešavanja su sačuvana.'));

  async function addDevice() {
    if (!form) return;
    const ok = await run(() => api(`/businesses/${businessId}/fiscal/devices`, { method: 'POST', json: form }),
      settings.environment === 'simulation' ? t('Pajisja u shtua në simulim.', 'Uređaj je dodat u simulaciju.') : t('Pajisja u regjistrua te ATK dhe mori certifikatën.', 'Uređaj je registrovan u ATK i dobio je sertifikat.'));
    if (ok) setForm(null);
  }

  const toggle = (d: FiscalDevice) =>
    run(() => api(`/businesses/${businessId}/fiscal/devices/${d.id}`, { method: 'PATCH', json: { active: !d.active } }), d.active
      ? t(`${d.name} u çaktivizua.`, `Uređaj ${d.name} je deaktiviran.`)
      : t(`${d.name} u aktivizua.`, `Uređaj ${d.name} je aktiviran.`));

  const openForm = () => {
    const sameEnv = devices.filter((d) => d.environment === settings.environment);
    setForm({
      name: `${t('Arka', 'Kasa')} ${sameEnv.length + 1}`, branchId: '1', posId: String(Math.max(0, ...sameEnv.map((d) => d.posId)) + 1), location: '',
      cashRegisterId: registers[0]?.id ?? '', revenueAccountId: revenue.find((a) => a.code === '4100')?.id ?? revenue[0]?.id ?? '',
    });
  };

  return (
    <div lang={lang} className="space-y-6">
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <Link className="btn-secondary" href={`/b/${businessId}/fiscal/printer`}>
        {t('Provo printerin dhe kodin QR', 'Proveri štampač i QR kod')}
      </Link>
      <VirtualPrinter key={businessId+settings.environment} environment={settings.environment}/>
      <DeviceHealth language={language} businessId={businessId} devices={devices} refresh={onChange} />

      <section className="card space-y-4">
        <h2 className="text-lg font-semibold">{t('Mjedisi i fiskalizimit', 'Okruženje za fiskalizaciju')}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {(['simulation', 'test', 'production'] as FiscalEnv[]).map((env) => (
            <label key={env} className={`cursor-pointer rounded-md border p-3 text-sm ${s.environment === env ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-200'}`}>
              <input type="radio" name="env" className="mr-2" checked={s.environment === env} disabled={!canManage} onChange={() => setS({ ...s, environment: env })} />
              <span className="font-medium">{environments[env]}</span>
              <p className="mt-1 text-xs text-slate-500">
                {env === 'simulation' && t('Kuponët nënshkruhen dhe kontabilizohen, por nuk dërgohen te ATK. Vetëm për provë.', 'Računi se potpisuju i knjiže, ali se ne šalju u ATK. Samo za probu.')}
                {env === 'test' && t('Shërbimi testues i ATK-së: regjistrimi i POS-it dhe dërgimi i kuponëve pa efekt fiskal.', 'Usluga za testiranje ATK omogućava registraciju POS-a i slanje računa bez fiskalnog efekta.')}
                {env === 'production' && t('Kuponë fiskalë të vërtetë, të dërguar te ATK.', 'Stvarni fiskalni računi koji se šalju u ATK.')}
              </p>
            </label>
          ))}
        </div>
        {s.environment === 'test' && <p className="text-sm text-amber-800">{t('Këtu përdoret identifikuesi i biznesit. Për kontrollin personal pa regjistrime në libra, hap', 'Ovde se koristi identifikator poslovnog subjekta. Za ličnu proveru bez knjiženja otvorite')} <a href="/sef" className="underline">{t('SEF · Profili i zhvilluesit', 'SEF · Profil programera')}</a>.</p>}
        {s.environment !== 'simulation' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="fno">{t('Numri i fiskalizimit (nga EDI i ATK-së)', 'Broj fiskalizacije (iz sistema EDI ATK)')}</label>
              <input id="fno" className="input" disabled={!canManage} value={s.fiscalizationNo ?? ''} onChange={(e) => setS({ ...s, fiscalizationNo: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="appid">{t('ID e aplikacionit (softueri i certifikuar)', 'ID aplikacije (sertifikovani softver)')}</label>
              <input id="appid" className="input" inputMode="numeric" disabled={!canManage} value={s.applicationId ?? ''} onChange={(e) => setS({ ...s, applicationId: e.target.value })} />
            </div>
          </div>
        )}
        {s.environment === 'simulation' && (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            {t('Në simulim kuponët postohen në libra (arka, të hyrat, TVSH) si shitje të vërteta, por nuk kanë vlerë fiskale. Përdore në një biznes prove ose anuloji kuponët e provës.',
            'U simulaciji se računi knjiže kao stvarne prodaje (blagajna, prihodi, PDV), ali nemaju fiskalnu vrednost. Koristite testno preduzeće ili poništite probne račune.')}
          </p>
        )}
        {canManage && <button className="btn" disabled={busy || JSON.stringify(s) === JSON.stringify(settings)} onClick={saveSettings}>{t('Ruaj', 'Sačuvaj')}</button>}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Pajisjet (POS)', 'Uređaji (POS)')}</h2>
          {canManage && !form && <button className="btn-secondary" onClick={openForm}>{t('+ Pajisje në mjedisin', '+ Dodaj uređaj ·')} {environments[settings.environment].toLowerCase()}</button>}
        </div>
        {settings.keyStore && (
          <p className={`rounded-md p-3 text-sm ${settings.keyStore === 'aws-kms' ? 'bg-green-50 text-green-800' : settings.environment === 'production' ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-600'}`}>
            {settings.keyStore === 'aws-kms'
              ? t('Çelësat e pajisjeve të reja krijohen në AWS KMS dhe nuk dalin kurrë prej andej; serveri vetëm kërkon nënshkrimin.', 'Ključevi novih uređaja se kreiraju i ostaju u AWS KMS. Server samo zahteva potpisivanje.')
              : t('Çelësat e pajisjeve të reja ruhen në server të enkriptuar. Për prodhim ATK kërkon që çelësi të mos dalë nga pajisja: vendos FISCAL_KEY_STORE=aws-kms.', 'Ključevi novih uređaja čuvaju se šifrovani na serveru. Za produkciju ATK zahteva da ključ ostane na uređaju. Podesite FISCAL_KEY_STORE=aws-kms.')}
          </p>
        )}

        {form && (
          <div className="card space-y-3">
            {settings.environment !== 'simulation' && (
              <p className="text-sm text-slate-600">
                {t('Pajisja regjistrohet te ATK me numrin e fiskalizimit: krijohet çelës i ri, ATK nënshkruan CSR-në dhe kthen certifikatën. Dega dhe ID e POS-it duhet të përputhen me ato të deklaruara në EDI.',
            'Uređaj se registruje u ATK pomoću broja fiskalizacije. Kreira se novi ključ, ATK potpisuje CSR i vraća sertifikat. Poslovnica i ID POS-a moraju odgovarati podacima prijavljenim u EDI.')}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <div><label className="label" htmlFor="dn">{t('Emri', 'Naziv')}</label><input id="dn" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div><label className="label" htmlFor="db">{t('ID e degës', 'ID poslovnice')}</label><input id="db" className="input" inputMode="numeric" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} /></div>
              <div><label className="label" htmlFor="dp">{t('ID e POS-it', 'ID POS-a')}</label><input id="dp" className="input" inputMode="numeric" value={form.posId} onChange={(e) => setForm({ ...form, posId: e.target.value })} /></div>
              <div><label className="label" htmlFor="dl">{t('Vendi', 'Lokacija')}</label><input id="dl" className="input" placeholder={t('p.sh. Prishtinë', 'npr. Priština')} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></div>
              <div>
                <label className="label" htmlFor="dr">{t('Arka', 'Kasa')}</label>
                <select id="dr" className="input" value={form.cashRegisterId} onChange={(e) => setForm({ ...form, cashRegisterId: e.target.value })}>
                  {registers.length === 0 && <option value="">{t('— shto një arkë te “Arka” —', '— dodajte kasu u odeljku „Kasa“ —')}</option>}
                  {registers.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.ledgerCode})</option>)}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="da">{t('Llogaria e të hyrave', 'Konto prihoda')}</label>
                <select id="da" className="input" value={form.revenueAccountId} onChange={(e) => setForm({ ...form, revenueAccountId: e.target.value })}>
                  {revenue.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                </select>
              </div>
            </div>
            <div className="flex gap-2">
              <button className="btn" disabled={busy || !form.cashRegisterId || form.location.trim().length < 2} onClick={addDevice}>
                {busy ? t('Duke regjistruar…', 'Registracija je u toku…') : settings.environment === 'simulation' ? t('Shto pajisjen', 'Dodaj uređaj') : t('Regjistro te ATK', 'Registruj u ATK')}
              </button>
              <button className="btn-secondary" onClick={() => setForm(null)}>{t('Anulo', 'Odustani')}</button>
            </div>
          </div>
        )}

        {test && (
          <div className={`card space-y-2 ${test.ok ? 'border-green-300 bg-green-50' : 'border-red-300 bg-red-50'}`}>
            <h3 className="font-semibold">{test.ok ? t('✓ ATK i pranoi të katër kuponët', '✓ ATK je prihvatila sva četiri računa') : t('✗ Prova me ATK nuk kaloi', '✗ Proba sa ATK nije uspela')} · {test.device}</h3>
            <ol className="space-y-1 text-sm">
              {test.steps.map((x, k) => (
                <li key={k} className={x.ok ? 'text-green-900' : 'text-red-800'}>
                  {x.ok ? '✓' : '✗'} {sr ? stepsSr.get(x.label) ?? x.label : x.label}
                  {x.couponId && <> · <Link className="underline" href={`/b/${businessId}/fiscal/${x.couponId}`}>{t('kuponi nr.', 'račun br.')} {x.couponNo}</Link></>}
                  {x.transactionNo && <> · ATK #{x.transactionNo}</>}
                  {!x.ok && x.status && <> · {x.status === 'pending' ? t('në pritje (pa lidhje)', 'na čekanju (bez veze)') : t('refuzuar', 'odbijeno')}</>}
                  {!x.ok && x.error && <div className="ml-4 text-xs">{x.error}</div>}
                </li>
              ))}
            </ol>
            {!test.ok && <p className="text-xs text-slate-600">{t('Hapat pas një dështimi nuk provohen. Kontrollo NUI-në, numrin e fiskalizimit dhe ID e aplikacionit, pastaj provo sërish.', 'Proverite NUI, broj fiskalizacije i ID aplikacije, pa pokušajte ponovo.')}</p>}
          </div>
        )}

        <div className="card overflow-x-auto p-0">
          <table className="table min-w-[760px]">
            <thead><tr><th>{t('Pajisja', 'Uređaj')}</th><th className="w-24">{t('Dega / POS', 'Poslovnica / POS')}</th><th>{t('Vendi', 'Lokacija')}</th><th>{t('Arka', 'Kasa')}</th><th className="w-20">{t('Të hyrat', 'Prihodi')}</th><th className="w-36">{t('Mjedisi', 'Okruženje')}</th><th className="w-28" /></tr></thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id} className={d.active ? '' : 'text-slate-400'}>
                  <td>{d.name}{!d.active && <span className="ml-1 rounded bg-slate-200 px-1.5 text-xs text-slate-600">{t('Joaktive', 'Neaktivan')}</span>}</td>
                  <td className="tabular-nums">{d.branchId} / {d.posId}</td>
                  <td>{d.location}</td>
                  <td>{d.cashRegisterName}</td>
                  <td>{d.revenueAccountCode}</td>
                  <td>{environments[d.environment]}
                    <div className={`text-xs ${d.keyStore === 'aws-kms' ? 'text-green-700' : 'text-slate-500'}`}>{sr && d.keyStore === 'local' ? 'Šifrovani lokalni ključ' : KEY_STORE_LABEL[d.keyStore]}</div></td>
                  <td className="space-x-3 whitespace-nowrap text-right">
                    {canManage && d.active && d.environment === 'test' && settings.environment === 'test' && (
                      <button className="text-xs text-blue-700 hover:underline" disabled={busy || d.certificate?.blocked} onClick={() => selfTest(d)}>{t('Prova me ATK', 'Proba sa ATK')}</button>
                    )}
                    {canManage && <button className="text-xs text-slate-500 hover:text-slate-900" disabled={busy} onClick={() => toggle(d)}>{d.active ? t('Çaktivizo', 'Deaktiviraj') : t('Aktivizo', 'Aktiviraj')}</button>}
                  </td>
                </tr>
              ))}
              {devices.length === 0 && <tr><td colSpan={7} className="text-center text-slate-500">{t('Nuk ka ende pajisje.', 'Još nema uređaja.')}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
