import type { Metadata, Viewport } from 'next';
import { PwaRegister } from '@/components/pwa';
import './globals.css';

export const metadata: Metadata = {
  title: 'Kontabilist',
  description: 'Kontabiliteti për zyrat dhe bizneset në Kosovë',
  applicationName: 'Kontabilist',
  appleWebApp: { capable: true, title: 'Kontabilist', statusBarStyle: 'default' },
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
    <html lang="sq">
      <body>
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
