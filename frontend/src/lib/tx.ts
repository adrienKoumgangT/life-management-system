import type { Tx } from "../api/types";
import { fmt } from "./money";

/** Headline amount = sum of debits per currency (the size of the movement). */
export const headline = (t: Tx) => {
  const m = new Map<string, number>();
  for (const p of t.postings) if (p.amount_minor > 0) m.set(p.currency, (m.get(p.currency) ?? 0) + p.amount_minor);
  return [...m].map(([c, v]) => fmt(v, c)).join(" + ");
};
