// Money is always an integer in minor units. Floats are used only to *display* a value.
const digitsCache = new Map<string, number>();

export function currencyDigits(cur: string): number {
  const hit = digitsCache.get(cur);
  if (hit !== undefined) return hit;
  let d = 2;
  try {
    d = new Intl.NumberFormat("en", { style: "currency", currency: cur }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    d = 2;
  }
  digitsCache.set(cur, d);
  return d;
}

/** "45.20" -> 4520. Returns null for anything that is not an exact amount in this currency. */
export function toMinor(input: string, cur: string): number | null {
  const d = currencyDigits(cur);
  const s = input.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const neg = s.startsWith("-");
  const [int, frac = ""] = s.replace("-", "").split(".");
  if (frac.length > d) return null;
  const minor = Number(int + frac.padEnd(d, "0"));
  if (!Number.isSafeInteger(minor)) return null;
  return neg ? -minor : minor;
}

/** 4520 -> "45.20" (plain, for editing in an input). */
export function toInput(minor: number, cur: string): string {
  const d = currencyDigits(cur);
  const abs = Math.abs(minor).toString().padStart(d + 1, "0");
  const int = abs.slice(0, abs.length - d);
  const frac = d > 0 ? "." + abs.slice(abs.length - d) : "";
  return (minor < 0 ? "-" : "") + int + frac;
}

/** 4520 -> "€45.20" for display. */
export function fmt(minor: number, cur: string): string {
  const d = currencyDigits(cur);
  return new Intl.NumberFormat(undefined, { style: "currency", currency: cur, minimumFractionDigits: d, maximumFractionDigits: d }).format(minor / 10 ** d);
}

/** 123456 -> "€1.2K" for chart axes. */
export function fmtCompact(minor: number, cur: string): string {
  const d = currencyDigits(cur);
  return new Intl.NumberFormat(undefined, { style: "currency", currency: cur, notation: "compact", maximumFractionDigits: 1 }).format(minor / 10 ** d);
}
