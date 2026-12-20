// The SEF certification version is independent of the deployed web build.
export const currentBuild = process.env.NEXT_PUBLIC_KM_BUILD_AT!;

export function versionLabel(iso: string) {
  return iso.slice(0, 10).replaceAll('-', '.') + '-' + iso.slice(11, 19).replaceAll(':', '');
}

export function buildDate(iso: string) {
  return new Intl.DateTimeFormat('sq-AL', {
    timeZone: 'Europe/Belgrade', day: '2-digit', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(iso));
}

export function readBuild(data: unknown): string {
  const value = data && typeof data === 'object' && 'builtAt' in data ? data.builtAt : null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new Error('Version i pavlefshëm');
  }
  return value;
}

// Newest first. Add a dated entry when a user-facing change ships.
export const history = [
  {
    date: '20 dhjetor 2026', title: 'Fiskalizimi dhe tatimet',
    changes: [
      'Profili privat i zhvilluesit për SEF dhe kontrolli i kuponëve pa dërgim te ATK.',
      'Regjistri i fermerëve dhe tatimi në burim sipas kësteve të paguara.',
      'Qendra e deklarimeve, dëshmitë e pagesave dhe marrëveshjet me ATK.',
    ],
  },
  {
    date: '20 dhjetor 2026', title: 'Faturat e shitjes',
    changes: [
      'Importi nga PDF dhe Excel ruan numrin origjinal dhe kontrollon faturat e dyfishta.',
      'Kur mungon stoku, mund të vazhdosh pas konfirmimit.',
    ],
  },
  {
    date: '19 dhjetor 2026', title: 'Pamja e aplikacionit',
    changes: ['Zgjedhja mes temës së çelët, të errët dhe pamjes së pajisjes ruhet në shfletues.'],
  },
];
