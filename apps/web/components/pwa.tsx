'use client';

import { useEffect, useState } from 'react';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Regjistron punën e faqes (vetëm në prodhim) dhe kap ftesën e instalimit që shfletuesi e jep vetëm një herë. */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
    const onPrompt = (e: Event) => {
      e.preventDefault();
      deferred = e as InstallEvent;
      notify();
    };
    const onInstalled = () => {
      deferred = null;
      notify();
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  return null;
}

export function isStandalone() {
  return typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);
}

/** Butoni "Instalo aplikacionin": Chrome/Edge/Android me ftesën e shfletuesit; iPhone me udhëzimin "Shto në ekranin bazë". */
export function InstallApp({ className = '' }: { className?: string }) {
  const [, tick] = useState(0);
  const [ios, setIos] = useState(false);
  const [help, setHelp] = useState(false);
  const [standalone, setStandalone] = useState(true);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    setStandalone(isStandalone());
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent));
    return () => { listeners.delete(l); };
  }, []);
  if (standalone || (!deferred && !ios)) return null;
  return (
    <span className={`relative ${className}`}>
      <button
        type="button"
        className="whitespace-nowrap text-blue-700 hover:underline"
        onClick={async () => {
          if (deferred) {
            await deferred.prompt();
            await deferred.userChoice.catch(() => undefined);
            deferred = null;
            notify();
          } else setHelp((v) => !v);
        }}
      >
        Instalo aplikacionin
      </button>
      {help && (
        <span className="absolute right-0 top-full z-40 mt-2 block w-64 rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-700 shadow-lg">
          Në Safari shtypni <b>Ndaj</b> (katrori me shigjetë) dhe pastaj <b>Shto në ekranin bazë</b>. Kontabilist hapet si aplikacion më vete.
        </span>
      )}
    </span>
  );
}
