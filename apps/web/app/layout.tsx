import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'KM Kontabiliteti',
  description: 'Kontabiliteti për zyrat dhe bizneset në Kosovë',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="sq">
      <body>{children}</body>
    </html>
  );
}
