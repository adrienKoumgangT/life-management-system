import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useMemo } from "react";
import type { Kind, Tx } from "../api/types";
import { useAccounts } from "../api/queries";
import { headline } from "../lib/tx";

/** Payee, person and tags under a transaction's description. */
export function TagList({ t }: { t: Tx }) {
  const who = [t.payee_name, t.contact_name && `person: ${t.contact_name}`].filter(Boolean).join(" · ");
  if (!who && t.tags.length === 0) return null;
  return (
    <SpaceBetween size="xxs" direction="horizontal">
      {who && <Box color="text-body-secondary" fontSize="body-s">{who}</Box>}
      {t.tags.map((x) => <Badge key={x}>{x}</Badge>)}
    </SpaceBetween>
  );
}

export type TxType = "income" | "expense" | "transfer";

/** Income if any posting is on an income account, expense if on an expense account, else a transfer. */
export function txType(t: Tx, kinds: Map<string, Kind>): TxType {
  const ks = t.postings.map((p) => kinds.get(p.account_id));
  if (ks.includes("income")) return "income";
  if (ks.includes("expense")) return "expense";
  return "transfer";
}

/** Amount coloured by type: green income (+), red expense (−), neutral transfer. */
export function TxAmount({ t }: { t: Tx }) {
  const accounts = useAccounts();
  const kinds = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.id, a.kind] as const)), [accounts.data]);
  const type = txType(t, kinds);
  const sign = type === "income" ? "+" : type === "expense" ? "\u2212" : "";
  const color = type === "income" ? "text-status-success" : type === "expense" ? "text-status-error" : "inherit";
  return (
    <Box color={color} variant="span" fontWeight="bold">
      <span className="num" title={type}>{sign}{headline(t)}</span>
    </Box>
  );
}
