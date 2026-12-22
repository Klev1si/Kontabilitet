import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

export const widths = [58, 76, 80, 100];
// Render whole modules and keep the quiet zone when scaling to the printer.
export const receiptQr = (value: string) =>
  QRCode.toDataURL(value, { errorCorrectionLevel: 'M', margin: 4, scale: 6 });

// The printer belongs to this workstation, not to the shared business profile.
export function usePaperWidth() {
  const [width, setWidth] = useState(80);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem('pos.paper.mm'));
      if (widths.includes(saved)) setWidth(saved);
    } catch { /* Storage is optional. */ }
  }, []);
  function select(value: number) {
    if (!widths.includes(value)) return;
    setWidth(value);
    try { localStorage.setItem('pos.paper.mm', String(value)); } catch { /* Keep the session choice. */ }
  }
  return [width, select] as const;
}
