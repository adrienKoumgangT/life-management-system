import { fmt, fmtCompact } from "../lib/money";
import { monthLabel } from "../lib/months";
import type { Series } from "../lib/trends";

interface Props {
  months: string[];
  series: Series[];
  currency: string;
  /** Stack the bar series instead of placing them side by side. */
  stacked?: boolean;
  height?: number;
  ariaLabel: string;
}

const W = 720;
const ML = 64;
const MR = 12;
const MT = 12;
const MB = 30;

function niceStep(raw: number): number {
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
}

/** Bars and lines per month, drawn as plain SVG (no chart library). Hover a bar or point for the exact amount. */
export function MonthChart({ months, series, currency, stacked = false, height = 260, ariaLabel }: Props) {
  const bars = series.filter((s) => (s.kind ?? "bar") === "bar");
  const lines = series.filter((s) => s.kind === "line");
  const n = months.length;

  let lo = 0;
  let hi = 0;
  for (let i = 0; i < n; i++) {
    if (stacked) {
      let pos = 0;
      let neg = 0;
      for (const s of bars) {
        const v = s.values[i] ?? 0;
        if (v >= 0) pos += v; else neg += v;
      }
      hi = Math.max(hi, pos);
      lo = Math.min(lo, neg);
    } else {
      for (const s of bars) { const v = s.values[i] ?? 0; hi = Math.max(hi, v); lo = Math.min(lo, v); }
    }
    for (const s of lines) { const v = s.values[i] ?? 0; hi = Math.max(hi, v); lo = Math.min(lo, v); }
  }
  if (n === 0 || (hi === 0 && lo === 0)) return <p className="muted">No data in this period.</p>;

  const step = niceStep((hi - lo) / 4);
  const top = Math.ceil(hi / step) * step;
  const bottom = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let t = bottom; t <= top + step / 2; t += step) ticks.push(t);

  const plotW = W - ML - MR;
  const plotH = height - MT - MB;
  const y = (v: number) => MT + ((top - v) / (top - bottom)) * plotH;
  const band = plotW / n;
  const left = (i: number) => ML + i * band;
  const every = Math.ceil(n / 12);

  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={ariaLabel}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={ML} x2={W - MR} y1={y(t)} y2={y(t)} className={t === 0 ? "axis0" : "grid"} />
            <text x={ML - 8} y={y(t) + 4} textAnchor="end" className="tick">{fmtCompact(t, currency)}</text>
          </g>
        ))}

        {months.map((m, i) => {
          let pos = 0;
          let neg = 0;
          return (
            <g key={m}>
              {bars.map((s, k) => {
                const v = s.values[i] ?? 0;
                let y1: number;
                let y2: number;
                let x: number;
                let w: number;
                if (stacked) {
                  x = left(i) + band * 0.15;
                  w = band * 0.7;
                  if (v >= 0) { y1 = y(pos + v); y2 = y(pos); pos += v; } else { y1 = y(neg); y2 = y(neg + v); neg += v; }
                } else {
                  w = (band * 0.7) / bars.length;
                  x = left(i) + band * 0.15 + k * w;
                  y1 = v >= 0 ? y(v) : y(0);
                  y2 = v >= 0 ? y(0) : y(v);
                }
                if (v === 0) return null;
                return (
                  <rect key={s.key} x={x} y={Math.min(y1, y2)} width={Math.max(w - (stacked ? 0 : 1), 1)} height={Math.max(Math.abs(y2 - y1), 1)} style={{ fill: s.color }}>
                    <title>{`${monthLabel(m)} · ${s.label}: ${fmt(v, currency)}`}</title>
                  </rect>
                );
              })}
              {i % every === 0 && <text x={left(i) + band / 2} y={height - 10} textAnchor="middle" className="tick">{monthLabel(m)}</text>}
            </g>
          );
        })}

        {lines.map((s) => (
          <g key={s.key}>
            <polyline fill="none" strokeWidth={2.25} strokeDasharray={s.dashed ? "5 4" : undefined} style={{ stroke: s.color }}
              points={months.map((_, i) => `${left(i) + band / 2},${y(s.values[i] ?? 0)}`).join(" ")} />
            {months.map((m, i) => (
              <circle key={m} cx={left(i) + band / 2} cy={y(s.values[i] ?? 0)} r={n > 14 ? 2.5 : 3.5} style={{ fill: s.color }}>
                <title>{`${monthLabel(m)} · ${s.label}: ${fmt(s.values[i] ?? 0, currency)}`}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <figcaption className="legend">
        {series.map((s) => (
          <span key={s.key} className="legend-item"><i style={{ background: s.color }} />{s.label}</span>
        ))}
      </figcaption>
    </figure>
  );
}
