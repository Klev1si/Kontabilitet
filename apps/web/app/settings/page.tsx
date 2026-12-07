'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, type Me } from '@/lib/api';
import { TopBar } from '@/components/top-bar';
import { FirmTwoFactor, TwoFactorSettings } from '@/components/two-factor-settings';
import { LoginHistory } from '@/components/login-history';

type Prefs = { deadlineDigest: boolean; digestDays: number[] };

export default function SettingsPage() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const params = useSearchParams();
  const recoveryLeft = params.get('recovery');
  const [me, setMe] = useState<Me>();
  const [prefs, setPrefs] = useState<Prefs>();
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();

  const loadMe = useCallback(() => api<Me>('/auth/me').then((m) => {
    setMe(m);
    // Me sesion të kufizuar (zyra kërkon 2FA) lejohet vetëm aktivizimi.
    if (!m.twoFactorSetupRequired) api<Prefs>('/me/notifications').then(setPrefs, (e) => setError(e.message));
  }, (e) => setError(e.message)), []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  async function toggle(v: boolean) {
    setMsg(undefined);
    try {
      setPrefs(await api<Prefs>('/me/notifications', { method: 'PUT', json: { deadlineDigest: v } }));
      setMsg(v ? 'Njoftimet për afatet janë aktive.' : 'Njoftimet për afatet u ndalën.');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <TopBar me={me} />
      <main className="mx-auto max-w-3xl space-y-5 p-6">
        <h1 className="text-2xl font-semibold">Cilësimet</h1>
        {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {me && (
          <div className="card text-sm">
            <div className="font-medium">{me.fullName}</div>
            <div className="text-slate-500">{me.email}</div>
          </div>
        )}
        {recoveryLeft !== null && (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            U kyçe me një kod rezervë. Të kanë mbetur {recoveryLeft}. Nëse e ke humbur telefonin, krijo kode të reja ose çaktivizo dhe riaktivizo verifikimin me telefonin e ri.
          </p>
        )}
        {me && <TwoFactorSettings me={me} onChanged={loadMe} />}
        {me && !me.twoFactorSetupRequired && me.firms.filter((f) => f.role === 'owner' || f.role === 'admin').map((f) => (
          <FirmTwoFactor key={f.id} firm={f} meEnabled={me.twoFactorEnabled} onChanged={loadMe} />
        ))}
        {me && !me.twoFactorSetupRequired && <LoginHistory />}
        {me && !me.twoFactorSetupRequired && me.firms.filter((f) => f.role === 'owner' || f.role === 'admin').map((f) => (
          <LoginHistory key={`logins-${f.id}`} firm={f} />
        ))}
        {prefs && (
          <div className="card space-y-3">
            <h2 className="font-semibold">Njoftimet me email</h2>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={prefs.deadlineDigest} onChange={(e) => toggle(e.target.checked)} />
              <span>
                Më dërgo email për afatet e bizneseve të mia
                <span className="block text-slate-500">
                  {prefs.digestDays.filter((d) => d > 0).join(' dhe ')} ditë para afatit dhe ditën e afatit (TVSH, pagat), me detyrat urgjente
                  si kuponët fiskalë të refuzuar dhe lëvizjet bankare pa përputhje. Një email në ditë, vetëm kur ka diçka.
                </span>
              </span>
            </label>
            {msg && <p className="text-sm text-green-700">{msg}</p>}
          </div>
        )}
      </main>
    </>
  );
}
