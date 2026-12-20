import type { Metadata, Viewport } from 'next';
import { PwaRegister } from '@/components/pwa';
import { ThemeProvider } from '@/components/theme';
import { UpdateProvider } from '@/components/app-updates';
import './globals.css';

export const metadata: Metadata = {
  title: 'KM Kontabiliteti',
  description: 'Kontabiliteti për zyrat dhe bizneset në Kosovë',
  applicationName: 'KM Kontabiliteti',
  appleWebApp: { capable: true, title: 'KM Kontabiliteti', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: '#1e40af',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="sq" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `(function(){
          var root=document.documentElement, mode='system';
          try { var saved=localStorage.getItem('km.theme'); if(saved==='dark'||saved==='light') mode=saved; } catch {}
          root.dataset.mode=mode;
          root.dataset.theme=mode==='dark'||(mode==='system'&&matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light';
        })()` }} />
      </head>
      <body>
        <ThemeProvider><UpdateProvider>{children}</UpdateProvider></ThemeProvider>
        <PwaRegister />
      </body>
    </html>
  );
}
