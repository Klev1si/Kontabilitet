'use client';

export const titles = {
  register: 'Regjistro POS-in e provës',
  cash: 'Shitje me para në dorë · 1,90 €',
  return: 'Kthim i plotë · 1,90 €',
  card: 'Shitje me kartelë · 0,20 €',
  cancel: 'Anulim i shitjes me kartelë · 0,20 €',
  mixed: 'Shitje me TVSH 0%, 8%, 18% · 2,90 €',
  partial: 'Kthim i pjesshëm · 1,00 €',
};
type Step = keyof typeof titles;
const stages = {
  verify: 'Verifikimi i të dhënave · /ca/verify',
  prepareCsr: 'Përgatitja e kërkesës për certifikatë',
  signCsr: 'Nënshkrimi i certifikatës · /ca/signcsr',
  certificate: 'Kontrolli i certifikatës së kthyer',
  prepareCoupon: 'Përgatitja dhe nënshkrimi i kuponit',
  sendCoupon: 'Dërgimi i kuponit · /pos/coupon',
};
export type Evidence={kind:'prices'|'portal'|'offline'|'qr'|'xz'|'network'|'daily';at:string;ok:boolean;details:string;
  coupon?:string;transaction?:string;type?:string;total?:number;vat?:number;discount?:number};
export type Receipt = { printable?:boolean; fromPayload?:boolean; prices?:{name:string;price4:string;quantity:string;totalCents:string}[]; step: Step; coupon: string; reference: string; transaction: string; at: string };
export type RetestState = {
  xz?:import('./xz').TestXZ;
  mode: 'test' | 'mock' | null; registered?: string; next: Step;
  last?: { step: Step; at: string; status: 'pending' | 'unknown' | 'failed' | 'rejected'; message?: string;
    stage?: keyof typeof stages; coupon?: string; http?: number; reason?: string };
  runs: { software: string; version: string; started: string; failures?: {step: Step;at:string;coupon?:string;status:string;http?:number}[]; evidence?:Evidence[]; receipts: Receipt[] }[];
};
const stamp = (date: string) => new Date(date).toLocaleString('sq-AL');

export function RetestPanel({ state, accountId, busy, dirty, branch, pos, hint, send }: {
  state: RetestState; accountId: string; busy: boolean; dirty: boolean; branch: number; pos: number;
  hint: string; send: (step: Step) => void;
}) {
  const { mode, registered, next, last, runs } = state;
  const current = runs[0];
  const complete = (current?.receipts.length??0) >= 4;
  const closed=state.xz?.history.some(z=>z.day===state.xz?.today);
  const locked = closed || last?.status === 'pending' || last?.status === 'unknown';
  const target = mode === 'mock' ? 'Simulim' : 'ATK Test';

  function confirmStep() {
    const note = next === 'register'
      ? 'Do të dërgohen identifikuesit e profilit dhe kërkesa për certifikatë. Konfirmo që ky POS është i ri dhe i papërdorur në testimet e mëparshme.'
      : 'Do të dërgohet një kupon i nënshkruar në mjedisin e testimit.';
    if (window.confirm(target + ' · ' + titles[next] + '\n' +
        'Person fizik ' + hint + ' · Dega ' + branch + ' · POS ' + pos + '\n' + note + '\nTë vazhdohet?')) {
      send(next);
    }
  }

  return <section className="card space-y-4 text-sm" aria-label="Ritestimi SEF">
    <h2 className="text-base font-semibold">Ritestimi SEF · {mode ? target : 'Joaktiv'}</h2>
    {!mode ? <>
      <p>Dërgimi është i çaktivizuar. Administratori mund ta aktivizojë për këtë llogari në shërbimin API.</p>
      <details>
        <summary className="cursor-pointer font-medium">Konfigurimi në Railway</summary>
        <p className="mt-2">Te API → Variables vendos këto vlera. ID-ja e llogarisë nuk është numri personal.</p>
        <pre className="mt-2 whitespace-pre-wrap break-all rounded bg-slate-100 p-3 text-xs">{'SEF_TEST_USER_ID=' + accountId + '\nFISCAL_PROVIDER=sef-test\nATK_ALLOW_PROD=false'}</pre>
        <p className="mt-2">Ky konfigurim bllokon dërgimin e kuponëve të bizneseve. Nëse i përdor, konfiguro një shërbim të veçantë për provë.</p>
        <p className="mt-2">Mos ndrysho sekretin ekzistues të enkriptimit. Adresa e ATK Test duhet të jetë ajo zyrtare.</p>
      </details>
    </> : <>
      <p>Person fizik {hint} · Dega {branch} · POS {pos}</p>
      {registered ? <p className="text-green-700">Certifikata e provës u mor më {stamp(registered)}.</p> :
        <p className="rounded-md bg-amber-50 p-3 text-amber-900">Përdor një ID të re të POS-it për këtë provë. Nëse ke përdorur këtë POS jashtë këtij profili, ndrysho ID-në para regjistrimit.</p>}
      <ol className="divide-y divide-slate-200">
        {Object.entries(titles).slice(0,5).map(([key, label]) => {
          const receipt = current?.receipts.find(r => r.step === key);
          const ok = key === 'register' ? !!registered : !!receipt;
          return <li key={key} className="flex flex-wrap justify-between gap-2 py-2">
            <span>{label}</span>
            <span className={ok ? 'text-green-700' : 'text-slate-500'}>
              {receipt ? 'Nr. ' + receipt.coupon + ' · Transaksioni ' + receipt.transaction :
                ok ? 'Përfunduar' : next === key ? 'Hapi aktual' : 'Në pritje'}
            </span>
          </li>;
        })}
      </ol>
      {complete && <p role="status">Katër kuponët morën numër transaksioni. Verifiko rezultatin në portalin e ATK-së. Kjo nuk përbën certifikim.</p>}
      {last && <div role="alert" className="rounded-md bg-amber-50 p-3 text-amber-900">
        <strong>{titles[last.step]} · {stamp(last.at)}</strong>
        {last.stage && <p className="mt-1 font-medium">{stages[last.stage]}{last.http && ' · HTTP ' + last.http}{last.coupon && ' · Kuponi ' + last.coupon}</p>}
        <p>{last.message ?? 'Dërgimi u nis. Rifresko faqen për rezultatin. Nëse mbetet në pritje, verifikoje te ATK para se të përdorësh një POS tjetër.'}</p>
        {last.reason && <p>{last.reason}</p>}
        {last.http === 403 && <p className="mt-2">Verifiko provën në portal. Nëse refuzimi vazhdon, jepi mbështetjes së ATK-së hapin, orën, degën {branch} dhe POS-in {pos}.</p>}
        {!last.stage && last.status === 'rejected' && <p>Për këtë tentativë të mëparshme nuk u ruajt hollësia e refuzimit.</p>}
      </div>}
      {closed&&<p>Dita e sotme e këtij POS-i është mbyllur me Z. Rifresko faqen ditën tjetër për prova të reja.</p>}
      <button type="button" className="btn" hidden={next==='partial'} disabled={busy || dirty || locked} onClick={confirmStep}>
        {busy ? 'Duke përpunuar…' : dirty ? 'Ruaj profilin para ritestimit' : complete ? 'Fillo seri të re me shitje 1,90 €' : titles[next]}
      </button>
      <p className="text-slate-600">Çdo hap kërkon konfirmim. Rifreskimi i faqes nuk ridërgon kuponë.</p>
      {runs.length > 0 && <details>
        <summary className="cursor-pointer font-medium">Historiku i këtij POS-i · të gjitha seritë</summary>
        {runs.map(run => <div key={run.started} className="mt-3 space-y-1">
          <h3 className="font-medium">{run.software} {run.version} · {stamp(run.started)}</h3>
          {run.receipts.map(r => <p key={r.coupon}>Nr. {r.coupon} · {titles[r.step]}
            {r.reference !== '0' && ' · Referenca ' + r.reference} · Transaksioni {r.transaction} · {stamp(r.at)}</p>)}
        </div>)}
      </details>}
    </>}
  </section>;
}
