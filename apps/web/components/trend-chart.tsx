'use client';

import { useState } from 'react';
import { eur } from '@/lib/api';
import { monthShort } from '@/lib/dashboard';

/** Kategoritë 1 dhe 2 të paletës (blu, portokalli): të verifikuara për daltonizëm dhe kontrast mbi të bardhë. */
const C = { revenue: '#257de0', expenses: '#f47230' };
type Row = { month: string; revenue: string; expenses: string };

/** Të hyrat dhe shpenzimet sipas muajit: shtylla të çiftuara, një bosht, tooltip me hover dhe tabelë si alternativë. */
export function TrendChart({ rows }: { rows: Row[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const W = 720, H = 220, L = 56, R = 8, T = 12, B = 24;
  const vals = rows.flatMap((r) => [Number(r.revenue), Number(r.expenses)]);
  const max = Math.max(...vals, 0);
  const min = Math.min(...vals, 0);
  const step = niceStep((max - min) / 4 || 1);
  const top = Math.ceil(max / step) * step || step;
  const bottom = Math.floor(min / step) * step;
  const y = (v: number) => T + ((top - v) / (top - bottom)) * (H - T - B);
  const ticks: number[] = [];
  for (let v = bottom; v <= top + 1e-9; v += step) ticks.push(v);
  const band = (W - L - R) / Math.max(1, rows.length);
  const axis = (v: number) => 100 * (v - bottom) / (top - bottom);
  const bw = Math.min(14, (band - 10) / 2);
  const empty = vals.every((v) => v === 0);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-4 text-sm text-slate-600">
          <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm" style={{ background: C.revenue }} />Të hyrat</span>
          <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm" style={{ background: C.expenses }} />Shpenzimet</span>
        </div>
        <button type="button" className="min-h-11 text-sm text-blue-700 hover:underline" onClick={() => { setHover(null); setTable(t => !t); }}>{table ? 'Shfaq grafikun' : 'Shfaq tabelën'}</button>
      </div>
      {table ? (
        <div className="overflow-x-auto">
        <table className="table text-sm">
          <thead><tr><th>Muaji</th><th className="num">Të hyrat</th><th className="num">Shpenzimet</th><th className="num">Rezultati</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month}><td>{monthShort(r.month)} {r.month.slice(0, 4)}</td><td className="num">{eur(r.revenue)}</td><td className="num">{eur(r.expenses)}</td>
                <td className="num">{eur(Number(r.revenue) - Number(r.expenses))}</td></tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        <>
        <div className="divide-y divide-slate-100 sm:hidden">
          {empty ? <p className="text-sm text-slate-500">Nuk ka ende të hyra apo shpenzime të regjistruara.</p> :
            rows.slice().reverse().map(r => (
              <details key={r.month}>
                <summary className="cursor-pointer py-3 text-sm">
                  {monthShort(r.month)} {r.month.slice(0, 4)}
                  <span className="ml-2 font-medium tabular-nums">Rezultati {eur(Number(r.revenue) - Number(r.expenses))} €</span>
                  <span className="mt-2 block space-y-1" aria-hidden>
                    {(['revenue', 'expenses'] as const).map(key => {
                      const end = axis(Number(r[key]));
                      return <span key={key} className="relative block h-2 rounded bg-slate-100">
                        <span className="absolute h-full rounded" style={{ background: C[key], left: Math.min(axis(0), end) + '%', width: Math.abs(end - axis(0)) + '%' }} />
                        {bottom < 0 && <span className="absolute h-full border-l border-slate-600" style={{ left: axis(0) + '%' }} />}
                      </span>;
                    })}
                  </span>
                </summary>
                <div className="space-y-1 pb-3 text-sm">
                  <Tip color={C.revenue} label="Të hyrat" v={r.revenue} />
                  <Tip color={C.expenses} label="Shpenzimet" v={r.expenses} />
                </div>
              </details>
            ))}
        </div>
        <div className="relative hidden sm:block">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Të hyrat dhe shpenzimet në ${rows.length} muaj`} onMouseLeave={() => setHover(null)}>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#94a3b8' : 'var(--chart-grid)'} strokeWidth={1} />
                <text x={L - 8} y={y(v) + 4} textAnchor="end" className="fill-slate-500 text-[10px] tabular-nums">{compact(v)}</text>
              </g>
            ))}
            {rows.map((r, i) => {
              const cx = L + band * i + band / 2;
              const bars = [['revenue', Number(r.revenue)], ['expenses', Number(r.expenses)]] as const;
              return (
                <g key={r.month} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
                  <rect x={L + band * i} y={T} width={band} height={H - T - B} fill={hover === i ? 'var(--chart-hover)' : 'transparent'} />
                  {bars.map(([k, v], j) => {
                    const x = cx - bw - 1 + j * (bw + 2);
                    const y0 = y(0), y1 = y(v);
                    const h = Math.abs(y1 - y0);
                    return h > 0 ? <path key={k} d={roundedBar(x, Math.min(y0, y1), bw, h, v >= 0)} fill={C[k]} /> : null;
                  })}
                  <text x={cx} y={H - 6} textAnchor="middle" className="fill-slate-500 text-[10px]">{monthShort(r.month)}</text>
                </g>
              );
            })}
          </svg>
          {empty && <p className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">Nuk ka ende të hyra apo shpenzime të regjistruara.</p>}
          {hover !== null && rows[hover] && !empty && (
            <div className="pointer-events-none absolute top-0 whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
              style={{ left: `${((L + band * hover + band / 2) / W) * 100}%`, transform: hover > rows.length / 2 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}>
              <div className="mb-1 font-medium text-slate-900">{monthShort(rows[hover].month)} {rows[hover].month.slice(0, 4)}</div>
              <Tip color={C.revenue} label="Të hyrat" v={rows[hover].revenue} />
              <Tip color={C.expenses} label="Shpenzimet" v={rows[hover].expenses} />
              <div className="mt-1 flex justify-between gap-4 border-t border-slate-100 pt-1 text-slate-700"><span>Rezultati</span>
                <span className="tabular-nums">{eur(Number(rows[hover].revenue) - Number(rows[hover].expenses))} €</span></div>
            </div>
          )}
        </div>
        </>
      )}
    </div>
  );
}

function Tip({ color, label, v }: { color: string; label: string; v: string }) {
  return (
    <div className="flex items-center justify-between gap-4 text-slate-700">
      <span className="flex items-center gap-1.5"><span className="inline-block size-2 rounded-sm" style={{ background: color }} />{label}</span>
      <span className="tabular-nums">{eur(v)} €</span>
    </div>
  );
}

function niceStep(raw: number) {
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
/** Shtyllë me qoshe 4px vetëm në skajin e të dhënës; baza mbetet e drejtë te zero. */
function roundedBar(x: number, y: number, w: number, h: number, up: boolean) {
  const r = Math.min(4, w / 2, h);
  return up
    ? `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`
    : `M${x},${y} V${y + h - r} Q${x},${y + h} ${x + r},${y + h} H${x + w - r} Q${x + w},${y + h} ${x + w},${y + h - r} V${y} Z`;
}
