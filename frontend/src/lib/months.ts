// Month keys are "YYYY-MM". The API returns months as the first day ("YYYY-MM-01"); slice(0, 7) gives the key.
const pad = (n: number) => String(n).padStart(2, "0");

export const monthKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

/** The last n months ending with the current one, oldest first. */
export function lastMonths(n: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return out;
}

export const monthStart = (key: string) => `${key}-01`;

export function monthEnd(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return `${key}-${pad(new Date(y, m, 0).getDate())}`;
}

export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short", year: "2-digit" });
}
