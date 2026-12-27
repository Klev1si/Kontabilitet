import Link from 'next/link';

export const metadata = { title: 'Pa lidhje · Klemora' };

/** Shfaqet nga puna e faqes kur rrjeti mungon dhe faqja e kërkuar nuk është ruajtur. */
export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon-192.png" alt="" width={72} height={72} className="mx-auto rounded-2xl" />
      <h1 className="text-xl font-semibold">Pa lidhje me internetin</h1>
      <p className="text-sm text-slate-600">
        Klemora ka nevojë për lidhje që të shfaqë të dhënat e fundit. Arka (Fiskalizimi) punon edhe pa lidhje nëse është hapur më parë në këtë pajisje:
        shitjet ruhen dhe dërgohen vetë kur kthehet interneti.
      </p>
      <a className="underline" href="/sef/offline">Rihap provën SEF të përgatitur</a>
      <div className="flex justify-center gap-3">
        <a className="btn" href="">Provo sërish</a>
        <Link className="btn-secondary" href="/">Fillimi</Link>
      </div>
    </main>
  );
}
