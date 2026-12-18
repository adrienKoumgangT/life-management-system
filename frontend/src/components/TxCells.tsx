import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import SpaceBetween from "@cloudscape-design/components/space-between";
import type { Tx } from "../api/types";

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
