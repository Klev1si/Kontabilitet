'use client';

import { TestCenter } from './test-center';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { TopBar } from '@/components/top-bar';
import { api, type Me } from '@/lib/api';
import { RetestPanel, type RetestState } from './retest-panel';

type Profile = {
  retest: RetestState;
  revision: string; fullName: string; email: string; software: string; version: string;
  personalHint: string; appHint: string; fiscalHint: string; location: string;
  posId: number; branchId: number; previousTest: string | null;
};
type Check = {
  mode: 'local'; csr: boolean;
  steps: { type: 'sale' | 'return' | 'cancel'; kind: 'cash' | 'card'; payload: boolean; signatures: boolean }[];
};
const endpoint = '/sef/developer';
const labels = { sale: 'Shitje', return: 'Kthim', cancel: 'Anulim' };

export default function DeveloperPage() {
  const [me, setMe] = useState<Me>();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [result, setResult] = useState<Check>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: 'no-store' as const };
    Promise.all([api<Me>('/auth/me', options), api<{ profile: Profile | null }>(endpoint, options)])
      .then(([user, data]) => { if (!controller.signal.aborted) { setMe(user); setProfile(data.profile); } },
        e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(''); setMessage(''); setResult(undefined);
    try { await action(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (key: string) => String(f.get(key) ?? '').trim();
    void run(async () => {
      const saved = await api<Profile>(endpoint, { method: 'PUT', json: {
        revision: profile?.revision ?? null, applicant: 'individual',
        fullName: value('fullName'), email: value('email'), software: value('software'), version: value('version'),
        personalNumber: value('personalNumber') || undefined, applicationId: value('applicationId') || undefined,
        fiscalizationNo: value('fiscalizationNo') || undefined, location: value('location'),
        branchId: Number(value('branchId')), posId: Number(value('posId')), previousTest: value('previousTest') || null,
      } });
      setProfile(saved); setDirty(false); setMessage('Profili u ruajt. Mund të kryesh kontrollin teknik.');
    });
  }

  return <>
    <TopBar me={me} />
    <main className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
      <Link href="/" className="text-sm underline">← Bizneset</Link>
      <header className="space-y-2">
        {profile&&<a className="btn-secondary" href="#qendra">Qendra e testimit ATK ↓</a>}
        <h1 className="text-2xl font-semibold">SEF · Profili i zhvilluesit</h1>
        <p className="text-sm">Person fizik · Provat janë të ndara nga librat, stoku dhe pajisjet e klientëve. Vetëm hapat e konfirmuar të ritestimit dërgohen te ATK Test.</p>
      </header>
      {!me && !error && <p>Duke ngarkuar…</p>}
      {me && <form key={profile?.revision ?? 'new'} className="card space-y-5" onSubmit={save}
        onChange={() => { setDirty(true); setMessage(''); setResult(undefined); setError(''); }}>
        <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 font-semibold">Aplikuesi dhe softueri</legend>
          <label>Emri dhe mbiemri<input className="input" name="fullName" maxLength={120} required defaultValue={profile?.fullName ?? me.fullName} /></label>
          <label>Email<input className="input" name="email" type="email" required defaultValue={profile?.email ?? me.email} /></label>
          <label>Emri i SEF<input className="input" name="software" maxLength={100} required defaultValue={profile?.software ?? 'Klemora'} /></label>
          <label>Versioni i SEF<input className="input" name="version" maxLength={40} required defaultValue={profile?.version ?? '1.0.0'} /></label>
        </fieldset>
        <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">Të dhënat e testimit</legend>
          <p className="text-sm sm:col-span-2">Përdor të dhënat e testimit si person fizik nga emaili i ATK-së. Identifikuesit ruhen të enkriptuar. {profile && 'Lëri bosh fushat me maskë për të mbajtur vlerat ekzistuese.'}</p>
          <label>Numri personal<input className="input" name="personalNumber" type="password" autoComplete="off" inputMode="numeric" pattern="[0-9]{10}" required={!profile} placeholder={profile?.personalHint ?? '10 shifra'} /></label>
          <label>ID e aplikimit (Application ID)<input className="input" name="applicationId" type="password" autoComplete="off" inputMode="numeric" pattern="[0-9]{1,18}" required={!profile} placeholder={profile?.appHint} /></label>
          <label>Nr. i fiskalizimit<input className="input" name="fiscalizationNo" type="password" autoComplete="off" maxLength={40} required={!profile} placeholder={profile?.fiscalHint} /></label>
          <label>Lokacioni i provës<input className="input" name="location" maxLength={80} required defaultValue={profile?.location} /></label>
          <label>ID e degës<input className="input" type="number" name="branchId" min={1} max={999999} required defaultValue={profile?.branchId ?? 1} /></label>
          <label>ID e POS-it<input className="input" type="number" name="posId" min={1} max={999999} required defaultValue={profile?.posId ?? 1} /></label>
          <label className="sm:col-span-2">Data e provës së kaluar me sukses (opsionale)
            <input className="input" type="date" name="previousTest" defaultValue={profile?.previousTest ?? ''} />
            <span className="text-xs">Shënim personal. Rezultatin zyrtar verifikoje në portalin e ATK-së.</span>
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" disabled={busy || (!!profile && !dirty)}>Ruaj profilin</button>
          {profile && <button className="btn-secondary" type="button" disabled={busy} onClick={() => {
            if (!confirm('Fshirja e profilit heq edhe çelësat lokalë, certifikatat dhe historikun e provave. Regjistrimet te ATK mbeten. Të vazhdohet?')) return;
            void run(async () => {
              await api(endpoint, { method: 'DELETE', json: { revision: profile.revision } });
              setProfile(null); setDirty(false); setMessage('Profili u fshi.');
            });
          }}>Fshi profilin</button>}
        </div>
      </form>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {message && <p role="status">{message}</p>}
      {profile && <section className="card space-y-3">
        <h2 className="font-semibold">Kontrolli teknik · {profile.software} {profile.version}</h2>
        <p className="text-sm">Gjeneron një kërkesë prove për certifikatë (CSR) dhe katër kuponë me çelës të përkohshëm. Nuk verifikon vlefshmërinë e identifikuesve te ATK.</p>
        <button className="btn" disabled={busy || dirty} onClick={() => void run(async () => {
          setResult(await api<Check>(endpoint + '/preflight', { method: 'POST', json: { revision: profile.revision } }));
        })}>{dirty ? 'Ruaj ndryshimet para kontrollit' : 'Kontrollo pa dërguar'}</button>
        {result && <div role="status" className="space-y-2 text-sm">
          <p>Nënshkrimi i CSR · {result.csr ? 'Në rregull' : 'Dështoi'}</p>
          {result.steps.map((s,i) => <div key={i} className="flex flex-wrap justify-between gap-2 border-t py-2">
            <strong>{i + 1}. {labels[s.type]} · {s.kind === 'cash' ? 'Arkë' : 'Kartelë'}</strong>
            <span>Kuponi {s.payload ? '✓' : '✗'} · Nënshkrimet {s.signatures ? '✓' : '✗'}</span>
          </div>)}
        </div>}
      </section>}
      {profile?.retest.registered&&<section className="card space-y-2">
        <h2 className="font-semibold">Prova praktike pa internet</h2>
        <p className="text-sm">Ruaj një shitje prove në pajisje, rihap faqen pa rrjet dhe verifiko sinkronizimin. Mund të provosh lidhjen me Klemora edhe pas mbylljes Z.</p>
        <a className="btn-secondary" href="/sef/offline">Hap provën offline</a>
      </section>}
      {profile && <TestCenter revision={profile.revision} state={profile.retest} pos={profile.posId} branch={profile.branchId}
        dirty={dirty} busy={busy} save={(body)=>void run(async()=>{
          const path='step' in body?'/retest':'/evidence';
          setProfile(await api<Profile>(endpoint+path,{method:'POST',json:{revision:profile.revision,...body}}));
        })}/>}
      {profile && me && <RetestPanel state={profile.retest} accountId={me.id} busy={busy} dirty={dirty}
        branch={profile.branchId} pos={profile.posId} hint={profile.personalHint}
        send={step => void run(async () => {
          const data = await api<Profile>(endpoint + '/retest', {
            method: 'POST', json: { revision: profile.revision, step, confirmTest: true },
          });
          setProfile(data);
        })} />}
      <aside className="card space-y-2">
        <h2 className="font-semibold">Testimi zyrtar</h2>
        <p className="text-sm">Nëse ke kryer provën më parë, kontrollo rezultatin me ID-në e aplikimit dhe numrin e fiskalizimit nga emaili i ATK-së.</p>
        <a className="underline" href="https://apps.atk-ks.org/sefaplikimi/PreApplication/VerifyTests" target="_blank" rel="noreferrer">Verifiko testimet te ATK ↗</a>
      </aside>
    </main>
  </>;
}
