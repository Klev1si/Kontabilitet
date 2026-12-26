'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { createScanner } from './camera-reader';

export default function CameraScanner({ onScan, inventory=false }: { inventory?:boolean; onScan: (code: string) => string | void }) {
  const video = useRef<HTMLVideoElement>(null);
  const scanner = useRef<ReturnType<typeof createScanner> | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [last, setLast] = useState<{ code: string; name: string | void }>();
  const scan = useEffectEvent((code: string) => setLast({ code, name: onScan(code) }));

  useEffect(() => {
    const preview = video.current;
    if (!open || !preview) return;
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;

    function stop() {
      stopped = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
      preview!.srcObject = null;
      scanner.current = null;
    }
    function close() {
      stop();
      setOpen(false);
    }
    function hide() {
      if (document.hidden) close();
    }
    function fail(reason: unknown) {
      if (stopped) return;
      close();
      const name = reason instanceof DOMException ? reason.name : '';
      setError(name === 'NotAllowedError' ? 'Lejo kamerën në cilësimet e shfletuesit dhe provo sërish.'
        : name === 'NotFoundError' ? 'Nuk u gjet kamerë në këtë pajisje.'
        : 'Skaneri u ndërpre. Kontrollo kamerën dhe provo sërish.');
    }
    async function start(player: HTMLVideoElement) {
      const { createScanner } = await import('./camera-reader');
      if (stopped) return;
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false,
      });
      if (stopped) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.getVideoTracks()[0].onended = fail;
      player.srcObject = stream;
      await player.play();
      if (stopped) return;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error();
      const reader = scanner.current = createScanner();
      timer = window.setInterval(() => {
        if (player.readyState < 2 || document.hidden) return;
        try {
          const w = player.videoWidth;
          const h = Math.min(160, player.videoHeight);
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          ctx.drawImage(player, 0, (player.videoHeight - h) / 2, w, h, 0, 0, w, h);
          const code = reader.read(ctx.getImageData(0, 0, w, h));
          if (code) scan(code);
        } catch (reason) { fail(reason); }
      }, 150);
    }
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', close);
    start(preview).catch(fail);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', close);
    };
  }, [open]);

  return (
    <div className="mt-2 space-y-2 text-sm">
      <button type="button" className="btn-secondary" aria-expanded={open} onClick={() => {
        setLast(undefined);
        setError('');
        if (!window.isSecureContext) return setError('Hape faqen me HTTPS për të përdorur kamerën.');
        if (!navigator.mediaDevices?.getUserMedia) return setError('Hape faqen në Safari ose Chrome për të përdorur kamerën.');
        setOpen(!open);
      }}>{open ? 'Mbyll kamerën' : inventory?'Skano me kamerë':'Skano me kamerë · Test'}</button>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {open && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 p-3">
          <div className="relative w-full max-w-xs overflow-hidden rounded-md bg-slate-900">
            <video ref={video} muted playsInline className="h-40 w-full object-contain" />
            <div className="absolute inset-x-4 top-1/2 h-0.5 bg-emerald-400" />
          </div>
          <div className="min-w-48 flex-1 space-y-2">
            <p>Vendos barkodin përgjatë vijës së gjelbër.</p>
            {last && <>
              <p role="status" className={last.name ? 'text-emerald-800' : 'text-red-700'}>
                {last.name ? 'U shtua ' + last.name : 'Barkod i panjohur'} · {last.code}
              </p>
              <button type="button" className="btn-secondary" onClick={() => {
                scanner.current?.rearm();
                setLast(undefined);
              }}>Skano sërish të njëjtin barkod</button>
            </>}
            <p className="text-xs text-amber-900">{inventory?'Çdo skanim shton sasinë në numërim. Kontrolloje para postimit.':'Edhe në simulim, lëshimi i kuponit regjistron shitjen në libra.'}</p>
          </div>
        </div>
      )}
    </div>
  );
}
