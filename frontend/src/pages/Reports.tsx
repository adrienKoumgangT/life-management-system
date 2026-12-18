import Box from "@cloudscape-design/components/box";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import DatePicker from "@cloudscape-design/components/date-picker";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import ProgressBar from "@cloudscape-design/components/progress-bar";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { get, qs } from "../api/client";
import { useAccounts } from "../api/queries";
import type { ContactReportRow, MonthlyRow, SpendingRow } from "../api/types";
import { ErrorAlert, RLink, Stat } from "../components/common";
import { fmt } from "../lib/money";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();

function groupBy<T extends { currency: string }>(rows: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.currency, [...(m.get(r.currency) ?? []), r]);
  return [...m];
}

export function ReportsPage() {
  const accounts = useAccounts();
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`);
  const [y, m] = month.split("-").map(Number);
  const from = iso(y, m, 1);
  const to = iso(y, m, lastDay(y, m));
  const start = new Date(y, m - 1 - 5, 1); // six months ending with the selected one
  const trendFrom = iso(start.getFullYear(), start.getMonth() + 1, 1);

  const trend = useQuery({ queryKey: ["reports", "trend", trendFrom, to], queryFn: () => get<MonthlyRow[]>(`/finance/reports/monthly-summary${qs({ from: trendFrom, to })}`) });
  const spending = useQuery({ queryKey: ["reports", "spending", from, to], queryFn: () => get<SpendingRow[]>(`/finance/reports/spending${qs({ from, to, depth: 2 })}`) });
  const people = useQuery({ queryKey: ["reports", "people", from, to], queryFn: () => get<ContactReportRow[]>(`/finance/reports/by-contact${qs({ from, to })}`) });

  const thisMonth = trend.data?.filter((r) => r.month.slice(0, 10) === from) ?? [];
  const byMonth = [...(trend.data ?? [])].sort((a, b) => b.month.localeCompare(a.month));

  return (
    <SpaceBetween size="l">
      <Header variant="h1" description="Figures are per currency; amounts in different currencies are never added together."
        actions={<FormField label="Month"><DatePicker granularity="month" value={month} onChange={(e) => e.detail.value && setMonth(e.detail.value.slice(0, 7))} placeholder="YYYY/MM" /></FormField>}>
        Reports
      </Header>
      <ErrorAlert error={trend.error ?? spending.error ?? people.error} />

      {thisMonth.map((r) => (
        <Container key={r.currency} header={<Header variant="h2">{month} in {r.currency}</Header>}>
          <ColumnLayout columns={3}>
            <Stat label="Income" tone="good">{fmt(r.income_minor, r.currency)}</Stat>
            <Stat label="Spent">{fmt(r.expense_minor, r.currency)}</Stat>
            <Stat label="Net" tone={r.net_minor < 0 ? "bad" : "good"}>{fmt(r.net_minor, r.currency)}</Stat>
          </ColumnLayout>
        </Container>
      ))}
      {trend.isSuccess && thisMonth.length === 0 && <Box color="text-body-secondary">Nothing recorded for {month} yet.</Box>}

      <Container header={<Header variant="h2">Where the money went</Header>}>
        <SpaceBetween size="l">
          {groupBy(spending.data ?? []).map(([cur, rows]) => {
            const max = Math.max(...rows.map((r) => r.total_minor), 1);
            return (
              <SpaceBetween size="s" key={cur}>
                <Header variant="h3">{cur}</Header>
                {rows.map((r) => {
                  const label = r.category.replace(/^Expenses:?/, "") || "Expenses";
                  const id = accounts.data?.find((a) => a.full_path === r.category)?.id;
                  return (
                    <ProgressBar key={r.category} value={Math.max(0, (r.total_minor / max) * 100)} label={id ? <RLink to={`/categories/${id}`}>{label}</RLink> : label}
                      additionalInfo={fmt(r.total_minor, cur)} variant="standalone" />
                  );
                })}
              </SpaceBetween>
            );
          })}
          {spending.isSuccess && spending.data.length === 0 && <Box color="text-body-secondary">No expenses this month.</Box>}
        </SpaceBetween>
      </Container>

      <DataTable
        id="report-people"
        title="People and organisations"
        description="Sent = money leaving your asset accounts or charged to a liability. Received = money arriving in an asset account."
        loading={people.isPending}
        items={people.data ?? []}
        trackBy={(r) => `${r.contact_id}-${r.currency}`}
        searchText={(r) => r.contact_name}
        searchPlaceholder="Find a person"
        defaultSort={{ columnId: "sent", descending: true }}
        emptyText="No transactions with a person this month."
        columnDefinitions={[
          { id: "name", header: "Name", sortingField: "contact_name", cell: (r) => <RLink to={`/contacts/${r.contact_id}`}>{r.contact_name}</RLink> },
          { id: "sent", header: "Sent", sortingField: "sent_minor", cell: (r) => <span className="num">{r.sent_minor ? fmt(r.sent_minor, r.currency) : ""}</span> },
          { id: "recv", header: "Received", sortingField: "received_minor", cell: (r) => <span className="num">{r.received_minor ? fmt(r.received_minor, r.currency) : ""}</span> },
          { id: "n", header: "Transactions", sortingField: "tx_count", cell: (r) => <span className="num">{r.tx_count}</span> },
        ]}
      />

      {groupBy(byMonth).map(([cur, rows]) => (
        <DataTable
          key={cur}
          id="report-months"
          title={`Last six months in ${cur}`}
          paginate={false}
          emptyText="No data"
          items={rows}
          trackBy="month"
          columnDefinitions={[
            { id: "month", header: "Month", sortingField: "month", cell: (r) => r.month.slice(0, 7) },
            { id: "income", header: "Income", sortingField: "income_minor", cell: (r) => <span className="num">{fmt(r.income_minor, cur)}</span> },
            { id: "spent", header: "Spent", sortingField: "expense_minor", cell: (r) => <span className="num">{fmt(r.expense_minor, cur)}</span> },
            { id: "net", header: "Net", sortingField: "net_minor", cell: (r) => <span className="num"><Box display="inline" color={r.net_minor < 0 ? "text-status-error" : "text-status-success"}>{fmt(r.net_minor, cur)}</Box></span> },
          ]}
        />
      ))}
    </SpaceBetween>
  );
}
