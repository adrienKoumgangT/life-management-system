import Box from "@cloudscape-design/components/box";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import DatePicker from "@cloudscape-design/components/date-picker";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import Container from "@cloudscape-design/components/container";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { get, qs } from "../api/client";
import { useAccounts } from "../api/queries";
import type { RegisterRow } from "../api/types";
import { ErrorAlert, RLink } from "../components/common";
import { natural } from "../lib/accounts";
import { fmt } from "../lib/money";

const LIMIT = 500;

export function RegisterPage() {
  const { id = "" } = useParams();
  const accounts = useAccounts();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const account = accounts.data?.find((a) => a.id === id);
  const rows = useQuery({
    queryKey: ["register", id, from, to],
    queryFn: () => get<RegisterRow[]>(`/finance/accounts/${id}/register${qs({ children: true, limit: LIMIT, from, to })}`),
    enabled: !!id,
  });
  const kind = account?.kind ?? "asset";
  const invalidRange = !!from && !!to && from > to;

  return (
    <SpaceBetween size="l">
      <Box><RLink to="/accounts">← Accounts</RLink></Box>
      <Header variant="h1" description="Newest first. The balance is the running total after each line, per currency.">{account?.full_path ?? "Account"}</Header>
      <Container>
        <ColumnLayout columns={3}>
          <FormField label="From"><DatePicker value={from} onChange={(e) => setFrom(e.detail.value)} placeholder="YYYY/MM/DD" /></FormField>
          <FormField label="To" errorText={invalidRange ? "The end date is before the start date." : undefined}>
            <DatePicker value={to} onChange={(e) => setTo(e.detail.value)} placeholder="YYYY/MM/DD" />
          </FormField>
        </ColumnLayout>
      </Container>
      <ErrorAlert error={rows.error} />
      <DataTable
        id="register"
        title="Transactions"
        pageSize={50}
        loading={rows.isPending && !!id}
        items={invalidRange ? [] : rows.data ?? []}
        countSuffix={rows.data?.length === LIMIT ? "+" : ""}
        trackBy={(r) => `${r.transaction_id}-${r.booking_date}-${r.amount_minor}-${r.balance_minor}`}
        searchText={(r) => `${r.description} ${r.payee_name ?? ""} ${r.contact_name ?? ""} ${r.counter_accounts ?? ""}`}
        searchPlaceholder="Find a transaction"
        emptyText="No transactions in this period."
        columnDefinitions={[
          { id: "date", header: "Date", cell: (r) => r.booking_date },
          { id: "desc", header: "Description", cell: (r) => (
            <div>
              {r.description}
              {(r.payee_name || r.contact_name) && <Box color="text-body-secondary" fontSize="body-s">{[r.payee_name, r.contact_name && `to/from ${r.contact_name}`].filter(Boolean).join(" · ")}</Box>}
            </div>
          ) },
          { id: "other", header: "Other side", cell: (r) => <Box color="text-body-secondary" fontSize="body-s">{r.counter_accounts}</Box> },
          { id: "amount", header: "Amount", cell: (r) => { const a = natural(kind, r.amount_minor); return <span className="num"><Box color={a < 0 ? "text-status-error" : "text-status-success"} display="inline">{fmt(a, r.currency)}</Box></span>; } },
          { id: "balance", header: "Balance", cell: (r) => <span className="num">{fmt(natural(kind, r.balance_minor), r.currency)}</span> },
        ]}
      />
    </SpaceBetween>
  );
}
