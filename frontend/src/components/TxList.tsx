import Box from "@cloudscape-design/components/box";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Table from "@cloudscape-design/components/table";
import type { Tx } from "../api/types";
import { headline } from "../lib/tx";
import { TagList } from "./TxCells";

/** Compact read-only list of transactions. */
export function TxList({ rows }: { rows: Tx[] }) {
  return (
    <Table
      variant="embedded"
      items={rows}
      trackBy="id"
      columnDefinitions={[
        { id: "date", header: "Date", cell: (t) => <Box>{t.booking_date}</Box>, width: 120 },
        { id: "desc", header: "Description", cell: (t) => <SpaceBetween size="xxs"><strong>{t.description}</strong><TagList t={t} /></SpaceBetween> },
        { id: "acc", header: "Accounts", cell: (t) => t.postings.map((p, i) => <Box key={i} color="text-body-secondary" fontSize="body-s">{p.account_path}</Box>) },
        { id: "amount", header: "Amount", cell: (t) => <span className="num">{headline(t)}</span>, width: 140 },
      ]}
    />
  );
}
