'use client';

import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { api, type Me } from '@/lib/api';
import { fmtDate } from '@/lib/dashboard';

type Status = { enabled: boolean; enabledAt: string | null; pending: boolean; recoveryCodesLeft: number; requiredBy: string[] };
type FirmStatus = { requireTwoFactor: boolean; members: { fullName: string; email: string; enabled: boolean }[] };

const codeInput = { inputMode: 'numeric' as const, autoComplete: 'one-time-code', placeholder: '000000', maxLength: 20 };

/** Kodet rezervë shfaqen vetëm një herë: kopjo ose shkarko. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = `Kontabilist: kodet rezervë të verifikimit me dy hapa\nSecili kod përdoret vetëm një herë.\n\n${codes.join('\n')}\n`;
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-4">
      <p className="text-sm font-medium text-amber-900">Ruaji këto kode tani: nuk do t’i shohësh më.</p>
      <p className="text-sm text-amber-900">
        Nëse humb telefonin, me një nga këto kode kyçesh dhe çaktivizon ose rikrijon verifikimin. Secili kod vlen një herë.
      </p>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm sm:grid-cols-5">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button className="btn-secondary" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))}>{copied ? 'U kopjuan' : 'Kopjo'}</button>
        <a className="btn-secondary" download="kontabilist-kodet-rezerve.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}>Shkarko .txt</a>
        <button className="btn" onClick={onDone}>I ruajta</button>
      </div>
    </div>
  );
}

export function TwoFactorSettings({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [step, setStep] = useState<'idle' | 'password' | 'scan' | 'disable' | 'regenerate'>('idle');
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string }>();
  const [codes, setCodes] = useState<string[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Status>('/auth/2fa').then(setStatus, (e) => setError(e.message)), []);
  // `me` rifreskohet edhe kur ndryshon kërkesa e zyrës: rilexo statusin (p.sh. a lejohet çaktivizimi).
  useEffect(() => { load(); }, [load, me]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const field = (e: React.FormEvent<HTMLFormElement>, name: string) => String(new FormData(e.currentTarget).get(name) ?? '');

  if (!status) return null;
  return (
    <div className="card space-y-4" id="2fa">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Verifikimi me dy hapa</h2>
          <p className="mt-1 text-sm text-slate-600">
            Pas fjalëkalimit, kërkohet edhe një kod 6-shifror nga aplikacioni në telefon (Google Authenticator, Microsoft Authenticator,
            1Password etj.). Kështu askush s’hyn në kontabilitetin e klientëve vetëm me fjalëkalimin tënd.
          </p>
        </div>
        <span className={`whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${status.enabled ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-700'}`}>
          {status.enabled ? 'Aktiv' : 'Joaktiv'}
        </span>
      </div>

      {me.twoFactorSetupRequired && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          Zyra {status.requiredBy.join(', ')} kërkon verifikimin me dy hapa. Aktivizoje që të vazhdosh me punën.
        </p>
      )}

      {codes ? (
        <RecoveryCodes codes={codes} onDone={() => { setCodes(undefined); onChanged(); }} />
      ) : status.enabled ? (
        <>
          <p className="text-sm text-slate-600">
            Aktiv që nga {fmtDate(status.enabledAt!.slice(0, 10))}. Kode rezervë të papërdorura: <b>{status.recoveryCodesLeft}</b>
            {status.recoveryCodesLeft <= 3 && <span className="text-amber-700"> · krijo të reja që të mos mbetesh pa to</span>}
          </p>
          {step === 'idle' && (
            <div className="flex flex-wrap gap-2">
              <button className="btn-secondary" onClick={() => setStep('regenerate')}>Kode rezervë të reja</button>
              {status.requiredBy.length === 0 && <button className="btn-secondary" onClick={() => setStep('disable')}>Çaktivizo</button>}
            </div>
          )}
          {step === 'regenerate' && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
              e.preventDefault();
              const code = field(e, 'code');
              run(async () => {
                setCodes((await api<{ recoveryCodes: string[] }>('/auth/2fa/recovery-codes', { method: 'POST', json: { code } })).recoveryCodes);
                setStep('idle');
                await load();
              });
            }}>
              <div>
                <label className="label" htmlFor="rc-code">Kodi nga aplikacioni</label>
                <input className="input w-36 font-mono" id="rc-code" name="code" required autoFocus {...codeInput} />
              </div>
              <button className="btn" disabled={busy}>Krijo</button>
              <button type="button" className="btn-secondary" onClick={() => setStep('idle')}>Anulo</button>
              <p className="w-full text-xs text-slate-500">Kodet e vjetra nuk vlejnë më.</p>
            </form>
          )}
          {step === 'disable' && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
              e.preventDefault();
              const password = field(e, 'password');
              const code = field(e, 'code');
              run(async () => {
                await api('/auth/2fa/disable', { method: 'POST', json: { password, code } });
                setStep('idle');
                await load();
                onChanged();
              });
            }}>
              <div>
                <label className="label" htmlFor="d-pass">Fjalëkalimi</label>
                <input className="input" id="d-pass" name="password" type="password" required autoComplete="current-password" />
              </div>
              <div>
                <label className="label" htmlFor="d-code">Kodi ose kodi rezervë</label>
                <input className="input w-40 font-mono" id="d-code" name="code" required {...codeInput} />
              </div>
              <button className="btn bg-red-700 hover:bg-red-800" disabled={busy}>Çaktivizo</button>
              <button type="button" className="btn-secondary" onClick={() => setStep('idle')}>Anulo</button>
            </form>
          )}
        </>
      ) : (
        <>
          {step === 'idle' && <button className="btn" onClick={() => setStep('password')}>Aktivizo</button>}
          {step === 'password' && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
              e.preventDefault();
              const password = field(e, 'password');
              run(async () => {
                const s = await api<{ secret: string; uri: string }>('/auth/2fa/setup', { method: 'POST', json: { password } });
                setSetup({ ...s, qr: await QRCode.toDataURL(s.uri, { errorCorrectionLevel: 'M', margin: 1, width: 220 }) });
                setStep('scan');
              });
            }}>
              <div>
                <label className="label" htmlFor="s-pass">Konfirmo fjalëkalimin</label>
                <input className="input" id="s-pass" name="password" type="password" required autoFocus autoComplete="current-password" />
              </div>
              <button className="btn" disabled={busy}>Vazhdo</button>
              <button type="button" className="btn-secondary" onClick={() => setStep('idle')}>Anulo</button>
            </form>
          )}
          {step === 'scan' && setup && (
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              const code = field(e, 'code');
              run(async () => {
                setCodes((await api<{ recoveryCodes: string[] }>('/auth/2fa/enable', { method: 'POST', json: { code } })).recoveryCodes);
                setStep('idle');
                setSetup(undefined);
                await load();
              });
            }}>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
                <li>Në aplikacionin e autentifikimit zgjidh “Shto llogari” dhe skano kodin QR.</li>
                <li>Shkruaj këtu kodin 6-shifror që shfaqet për Kontabilist.</li>
              </ol>
              <div className="flex flex-wrap items-center gap-5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={setup.qr} alt="Kodi QR për aplikacionin e autentifikimit" width={180} height={180} className="rounded border border-slate-200" />
                <div className="space-y-2 text-sm">
                  <div className="text-slate-600">S’mund ta skanosh? Shkruaje me dorë:</div>
                  <code className="block break-all rounded bg-slate-100 px-2 py-1 font-mono text-xs">{setup.secret.match(/.{1,4}/g)!.join(' ')}</code>
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="label" htmlFor="e-code">Kodi</label>
                  <input className="input w-36 text-center font-mono tracking-widest" id="e-code" name="code" required autoFocus {...codeInput} />
                </div>
                <button className="btn" disabled={busy}>Aktivizo</button>
                <button type="button" className="btn-secondary" onClick={() => { setStep('idle'); setSetup(undefined); }}>Anulo</button>
              </div>
            </form>
          )}
        </>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

/** Pronari ose administratori i zyrës: kërkon verifikimin me dy hapa nga të gjithë anëtarët. */
export function FirmTwoFactor({ firm, meEnabled, onChanged }: { firm: { id: string; name: string }; meEnabled: boolean; onChanged: () => void }) {
  const [s, setS] = useState<FirmStatus>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<FirmStatus>(`/auth/firms/${firm.id}/two-factor`).then(setS, (e) => setError(e.message));
  }, [firm.id]);

  async function toggle(v: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      setS(await api<FirmStatus>(`/auth/firms/${firm.id}/two-factor`, { method: 'PUT', json: { requireTwoFactor: v } }));
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!s) return error ? <p className="text-sm text-red-700">{error}</p> : null;
  const missing = s.members.filter((m) => !m.enabled).length;
  return (
    <div className="card space-y-3">
      <h2 className="font-semibold">Siguria e zyrës · {firm.name}</h2>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={s.requireTwoFactor} disabled={busy || (!s.requireTwoFactor && !meEnabled)} onChange={(e) => toggle(e.target.checked)} />
        <span>
          Kërko verifikimin me dy hapa nga të gjithë anëtarët e zyrës
          <span className="block text-slate-500">
            {!meEnabled && !s.requireTwoFactor
              ? 'Aktivizoje së pari për veten, më lart.'
              : 'Kush s’e ka, në kyçjen e radhës mund vetëm ta aktivizojë, pa qasje në biznese derisa ta bëjë. Sesionet e hapura vazhdojnë deri në 12 orë.'}
          </span>
        </span>
      </label>
      <table className="w-full text-sm">
        <tbody>
          {s.members.map((m) => (
            <tr key={m.email} className="border-t border-slate-100">
              <td className="py-1.5">{m.fullName}</td>
              <td className="py-1.5 text-slate-500">{m.email}</td>
              <td className="py-1.5 text-right">
                <span className={`rounded px-2 py-0.5 text-xs ${m.enabled ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>
                  {m.enabled ? 'Me dy hapa' : 'Vetëm fjalëkalim'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {s.requireTwoFactor && missing > 0 && <p className="text-sm text-amber-700">{missing} anëtarë duhet ta aktivizojnë në kyçjen e radhës.</p>}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
