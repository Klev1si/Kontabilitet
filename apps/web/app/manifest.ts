import type { MetadataRoute } from 'next';

/** Aplikacioni i instalueshëm (telefon dhe desktop): hapet pa shiritin e shfletuesit dhe pranon fatura nga "Ndaj". */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'KM Kontabiliteti',
    short_name: 'KM Kontabiliteti',
    description: 'Kontabiliteti për zyrat dhe bizneset në Kosovë',
    lang: 'sq',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#f8fafc',
    theme_color: '#1e40af',
    categories: ['business', 'finance', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Dërgo dokument', short_name: 'Dokument', url: '/share', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Kalendari i afateve', short_name: 'Afatet', url: '/calendar', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
    // "Ndaj" nga galeria, kamera, email-i ose skaneri: PDF dhe foto shkojnë te Dokumentet e biznesit
    share_target: {
      action: '/share',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: { title: 'title', text: 'text', files: [{ name: 'file', accept: ['application/pdf', 'image/*', '.pdf', '.jpg', '.jpeg', '.png', '.heic', '.webp'] }] },
    },
  } as MetadataRoute.Manifest;
}
