'use client';

import Link from 'next/link';
import { DeviceHealth } from './device-health';
import { useEffect, useState } from 'react';
import { api, type Account, type CashRegister } from '@/lib/api';
import { ENV_LABEL, KEY_STORE_LABEL, type FiscalDevice, type FiscalEnv, type FiscalSettings } from '@/lib/fiscal';

type TestStep = { label: string; ok: boolean; couponId?: string; couponNo?: number; status?: string; transactionNo?: string | null; error?: string | null };

export function Setup({ businessId, settings, devices, canManage, onChange }: {
  businessId: string; settings: FiscalSettings; devices: FiscalDevice[]; canManage: boolean; onChange: () => Promise<void>;
}) {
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
    if (!confirm(`Prova me ATK me pajisjen "${d.name}" dërgon kuponë në mjedisin Test dhe krijon regjistrime në librat e këtij biznesi. Nëse prova ndërpritet, shitjet mund të mbeten pa u kthyer ose anuluar. Vazhdo?`)) return;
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

  const saveSettings = () => run(() => api(`/businesses/${businessId}/fiscal/settings`, { method: 'PUT', json: s }), 'Cilësimet u ruajtën.');

  async function addDevice() {
    if (!form) return;
    const ok = await run(() => api(`/businesses/${businessId}/fiscal/devices`, { method: 'POST', json: form }),
      settings.environment === 'simulation' ? 'Pajisja u shtua në simulim.' : 'Pajisja u regjistrua te ATK dhe mori certifikatën.');
    if (ok) setForm(null);
  }

  const toggle = (d: FiscalDevice) =>
    run(() => api(`/businesses/${businessId}/fiscal/devices/${d.id}`, { method: 'PATCH', json: { active: !d.active } }), d.active ? `${d.name} u çaktivizua.` : `${d.name} u aktivizua.`);

  const openForm = () => {
    const sameEnv = devices.filter((d) => d.environment === settings.environment);
    setForm({
      name: `Arka ${sameEnv.length + 1}`, branchId: '1', posId: String(Math.max(0, ...sameEnv.map((d) => d.posId)) + 1), location: '',
      cashRegisterId: registers[0]?.id ?? '', revenueAccountId: revenue.find((a) => a.code === '4100')?.id ?? revenue[0]?.id ?? '',
    });
  };

  return (
    <div className="space-y-6">
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <DeviceHealth businessId={businessId} devices={devices} refresh={onChange} />

      <section className="card space-y-4">
        <h2 className="text-lg font-semibold">Mjedisi i fiskalizimit</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {(['simulation', 'test', 'production'] as FiscalEnv[]).map((env) => (
            <label key={env} className={`cursor-pointer rounded-md border p-3 text-sm ${s.environment === env ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-200'}`}>
              <input type="radio" name="env" className="mr-2" checked={s.environment === env} disabled={!canManage} onChange={() => setS({ ...s, environment: env })} />
              <span className="font-medium">{ENV_LABEL[env]}</span>
              <p className="mt-1 text-xs text-slate-500">
                {env === 'simulation' && 'Kuponët nënshkruhen dhe kontabilizohen, por nuk dërgohen te ATK. Vetëm për provë.'}
                {env === 'test' && 'Shërbimi testues i ATK-së: regjistrimi i POS-it dhe dërgimi i kuponëve pa efekt fiskal.'}
                {env === 'production' && 'Kuponë fiskalë të vërtetë, të dërguar te ATK.'}
              </p>
            </label>
          ))}
        </div>
        {s.environment === 'test' && <p className="text-sm text-amber-800">Këtu përdoret identifikuesi i biznesit. Për kontrollin personal pa regjistrime në libra, hap <a href="/sef" className="underline">SEF · Profili i zhvilluesit</a>.</p>}
        {s.environment !== 'simulation' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="fno">Numri i fiskalizimit (nga EDI i ATK-së)</label>
              <input id="fno" className="input" disabled={!canManage} value={s.fiscalizationNo ?? ''} onChange={(e) => setS({ ...s, fiscalizationNo: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="appid">ID e aplikacionit (softueri i certifikuar)</label>
              <input id="appid" className="input" inputMode="numeric" disabled={!canManage} value={s.applicationId ?? ''} onChange={(e) => setS({ ...s, applicationId: e.target.value })} />
            </div>
          </div>
        )}
        {s.environment === 'simulation' && (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            Në simulim kuponët postohen në libra (arka, të hyrat, TVSH) si shitje të vërteta, por nuk kanë vlerë fiskale.
            Përdore në një biznes prove ose anuloji kuponët e provës.
          </p>
        )}
        {canManage && <button className="btn" disabled={busy || JSON.stringify(s) === JSON.stringify(settings)} onClick={saveSettings}>Ruaj</button>}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Pajisjet (POS)</h2>
          {canManage && !form && <button className="btn-secondary" onClick={openForm}>+ Pajisje në mjedisin {ENV_LABEL[settings.environment].toLowerCase()}</button>}
        </div>
        {settings.keyStore && (
          <p className={`rounded-md p-3 text-sm ${settings.keyStore === 'aws-kms' ? 'bg-green-50 text-green-800' : settings.environment === 'production' ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-600'}`}>
            {settings.keyStore === 'aws-kms'
              ? 'Çelësat e pajisjeve të reja krijohen në AWS KMS dhe nuk dalin kurrë prej andej; serveri vetëm kërkon nënshkrimin.'
              : 'Çelësat e pajisjeve të reja ruhen në server të enkriptuar. Për prodhim ATK kërkon që çelësi të mos dalë nga pajisja: vendos FISCAL_KEY_STORE=aws-kms.'}
          </p>
        )}

        {form && (
          <div className="card space-y-3">
            {settings.environment !== 'simulation' && (
              <p className="text-sm text-slate-600">
                Pajisja regjistrohet te ATK me numrin e fiskalizimit: krijohet çelës i ri, ATK nënshkruan CSR-në dhe kthen certifikatën.
                Dega dhe ID e POS-it duhet të përputhen me ato të deklaruara në EDI.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <div><label className="label" htmlFor="dn">Emri</label><input id="dn" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div><label className="label" htmlFor="db">ID e degës</label><input id="db" className="input" inputMode="numeric" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} /></div>
              <div><label className="label" htmlFor="dp">ID e POS-it</label><input id="dp" className="input" inputMode="numeric" value={form.posId} onChange={(e) => setForm({ ...form, posId: e.target.value })} /></div>
              <div><label className="label" htmlFor="dl">Vendi</label><input id="dl" className="input" placeholder="p.sh. Prishtinë" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></div>
              <div>
                <label className="label" htmlFor="dr">Arka</label>
                <select id="dr" className="input" value={form.cashRegisterId} onChange={(e) => setForm({ ...form, cashRegisterId: e.target.value })}>
                  {registers.length === 0 && <option value="">— shto një arkë te “Arka” —</option>}
                  {registers.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.ledgerCode})</option>)}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="da">Llogaria e të hyrave</label>
                <select id="da" className="input" value={form.revenueAccountId} onChange={(e) => setForm({ ...form, revenueAccountId: e.target.value })}>
                  {revenue.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                </select>
              </div>
            </div>
            <div className="flex gap-2">
              <button className="btn" disabled={busy || !form.cashRegisterId || form.location.trim().length < 2} onClick={addDevice}>
                {busy ? 'Duke regjistruar…' : settings.environment === 'simulation' ? 'Shto pajisjen' : 'Regjistro te ATK'}
              </button>
              <button className="btn-secondary" onClick={() => setForm(null)}>Anulo</button>
            </div>
          </div>
        )}

        {test && (
          <div className={`card space-y-2 ${test.ok ? 'border-green-300 bg-green-50' : 'border-red-300 bg-red-50'}`}>
            <h3 className="font-semibold">{test.ok ? '✓ ATK i pranoi të katër kuponët' : '✗ Prova me ATK nuk kaloi'} · {test.device}</h3>
            <ol className="space-y-1 text-sm">
              {test.steps.map((x, k) => (
                <li key={k} className={x.ok ? 'text-green-900' : 'text-red-800'}>
                  {x.ok ? '✓' : '✗'} {x.label}
                  {x.couponId && <> · <Link className="underline" href={`/b/${businessId}/fiscal/${x.couponId}`}>kuponi nr. {x.couponNo}</Link></>}
                  {x.transactionNo && <> · ATK #{x.transactionNo}</>}
                  {!x.ok && x.status && <> · {x.status === 'pending' ? 'në pritje (pa lidhje)' : 'refuzuar'}</>}
                  {!x.ok && x.error && <div className="ml-4 text-xs">{x.error}</div>}
                </li>
              ))}
            </ol>
            {!test.ok && <p className="text-xs text-slate-600">Hapat pas një dështimi nuk provohen. Kontrollo NUI-në, numrin e fiskalizimit dhe ID e aplikacionit, pastaj provo sërish.</p>}
          </div>
        )}

        <div className="card overflow-x-auto p-0">
          <table className="table min-w-[760px]">
            <thead><tr><th>Pajisja</th><th className="w-24">Dega / POS</th><th>Vendi</th><th>Arka</th><th className="w-20">Të hyrat</th><th className="w-36">Mjedisi</th><th className="w-28" /></tr></thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id} className={d.active ? '' : 'text-slate-400'}>
                  <td>{d.name}{!d.active && <span className="ml-1 rounded bg-slate-200 px-1.5 text-xs text-slate-600">Joaktive</span>}</td>
                  <td className="tabular-nums">{d.branchId} / {d.posId}</td>
                  <td>{d.location}</td>
                  <td>{d.cashRegisterName}</td>
                  <td>{d.revenueAccountCode}</td>
                  <td>{ENV_LABEL[d.environment]}
                    <div className={`text-xs ${d.keyStore === 'aws-kms' ? 'text-green-700' : 'text-slate-500'}`}>{KEY_STORE_LABEL[d.keyStore]}</div></td>
                  <td className="space-x-3 whitespace-nowrap text-right">
                    {canManage && d.active && d.environment === 'test' && settings.environment === 'test' && (
                      <button className="text-xs text-blue-700 hover:underline" disabled={busy || d.certificate?.blocked} onClick={() => selfTest(d)}>Prova me ATK</button>
                    )}
                    {canManage && <button className="text-xs text-slate-500 hover:text-slate-900" disabled={busy} onClick={() => toggle(d)}>{d.active ? 'Çaktivizo' : 'Aktivizo'}</button>}
                  </td>
                </tr>
              ))}
              {devices.length === 0 && <tr><td colSpan={7} className="text-center text-slate-500">Nuk ka ende pajisje.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
