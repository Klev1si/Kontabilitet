'use client';

import { useState } from 'react';
import { eur } from '@/lib/api';
import { fmtDate } from '@/lib/dashboard';
import type { Week } from '@/lib/analytics';

const BLUE = '#257de0';
const NEG = '#e5484d';

/**
 * Paraja e parashikuar në fund të çdo jave: një seri shtyllash me një bosht dhe vijë zero.
 * Javët nën zero shënohen edhe me tekst (jo vetëm me ngjyrë). Hover: hyrjet, daljet dhe pagesat kryesore.
 */
export function ForecastChart({ start, weeks }: { start: string; weeks: Week[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const W = 720, H = 200, L = 64, R = 8, T = 14, B = 26;
  const vals = [Number(start), ...weeks.map((w) => Number(w.balance))];
  const max = Math.max(...vals, 0), min = Math.min(...vals, 0);
  const step = nice((max - min) / 4 || 1);
  const top = Math.ceil(max / step) * step || step, bottom = Math.floor(min / step) * step;
  const y = (v: number) => T + ((top - v) / (top - bottom)) * (H - T - B);
  const ticks: number[] = [];
  for (let v = bottom; v <= top + 1e-9; v += step) ticks.push(v);
  const band = (W - L - R) / weeks.length;
  const bw = Math.min(28, band - 12);

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <button className="text-sm text-blue-700 hover:underline" onClick={() => setTable((t) => !t)}>{table ? 'Shfaq grafikun' : 'Shfaq tabelën'}</button>
      </div>
      {table ? (
        <table className="table text-sm">
          <thead><tr><th>Java</th><th className="num">Hyrje</th><th className="num">Dalje</th><th className="num">Paraja në fund</th></tr></thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.start}><td>{fmtDate(w.start)} – {fmtDate(w.end)}</td><td className="num">{eur(w.inflow)}</td><td className="num">{eur(w.outflow)}</td>
                <td className={`num ${Number(w.balance) < 0 ? 'font-medium text-red-700' : ''}`}>{eur(w.balance)}</td></tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Paraja e parashikuar sipas javës" onMouseLeave={() => setHover(null)}>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#94a3b8' : 'var(--chart-grid)'} />
                <text x={L - 8} y={y(v) + 4} textAnchor="end" className="fill-slate-500 text-[10px] tabular-nums">{compact(v)}</text>
              </g>
            ))}
            {weeks.map((w, i) => {
              const v = Number(w.balance);
              const cx = L + band * i + band / 2;
              const y0 = y(0), y1 = y(v), h = Math.abs(y1 - y0);
              return (
                <g key={w.start} onMouseEnter={() => setHover(i)}>
                  <rect x={L + band * i} y={T} width={band} height={H - T - B} fill={hover === i ? 'var(--chart-hover)' : 'transparent'} />
                  {h > 0 && <path d={bar(cx - bw / 2, Math.min(y0, y1), bw, h, v >= 0)} fill={v < 0 ? NEG : BLUE} />}
                  {v < 0 && <text x={cx} y={y1 + 12} textAnchor="middle" className="fill-red-700 text-[10px] font-medium">nën 0</text>}
                  <text x={cx} y={H - 8} textAnchor="middle" className="fill-slate-500 text-[10px]">{fmtDate(w.start).slice(0, 5)}</text>
                </g>
              );
            })}
          </svg>
          {hover !== null && (
            <div className="pointer-events-none absolute top-0 w-72 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
              style={{ left: `${((L + band * hover + band / 2) / W) * 100}%`, transform: hover >= weeks.length / 2 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}>
              <div className="mb-1 font-medium text-slate-900">Java {fmtDate(weeks[hover].start)} – {fmtDate(weeks[hover].end)}</div>
              <Row label="Hyrje" v={weeks[hover].inflow} />
              <Row label="Dalje" v={`-${weeks[hover].outflow}`} />
              <div className="mt-1 border-t border-slate-100 pt-1"><Row label="Paraja në fund" v={weeks[hover].balance} strong /></div>
              {weeks[hover].items.length > 0 && (
                <ul className="mt-1 space-y-0.5 border-t border-slate-100 pt-1 text-slate-600">
                  {weeks[hover].items.map((it, j) => (
                    <li key={j} className="flex justify-between gap-3"><span className="truncate">{it.label}</span><span className="tabular-nums">{it.kind === 'out' ? '−' : '+'}{eur(it.amount)}</span></li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ label, v, strong }: { label: string; v: string; strong?: boolean }) {
  return <div className={`flex justify-between gap-4 ${strong ? 'font-medium text-slate-900' : 'text-slate-700'}`}><span>{label}</span><span className="tabular-nums">{eur(v)} €</span></div>;
}
function nice(raw: number) {
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function compact(v: number) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toLocaleString('sq-AL', { maximumFractionDigits: 1 })} mln`;
  if (a >= 1e3) return `${(v / 1e3).toLocaleString('sq-AL', { maximumFractionDigits: 1 })} mijë`;
  return v.toLocaleString('sq-AL');
}
function bar(x: number, y: number, w: number, h: number, up: boolean) {
  const r = Math.min(4, w / 2, h);
  return up
    ? `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`
    : `M${x},${y} V${y + h - r} Q${x},${y + h} ${x + r},${y + h} H${x + w - r} Q${x + w},${y + h} ${x + w},${y + h - r} V${y} Z`;
}
