import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import StatusIndicator from "@cloudscape-design/components/status-indicator";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { get, qs } from "../api/client";
import type { MonthlyRow, Me } from "../api/types";
import { lastMonths, monthEnd, monthStart } from "../lib/months";
import { incomeSpentSeries, pickCurrency } from "../lib/trends";
import { ErrorAlert, RLink } from "./common";
import { MonthChart } from "./MonthChart";

/** Income, spending and net for the last 12 months, for the overview page. */
export function IncomeSpentCard({ me }: { me: Me }) {
  const months = useMemo(() => lastMonths(12), []);
  const from = monthStart(months[0]);
  const to = monthEnd(months[months.length - 1]);
  const rows = useQuery({ queryKey: ["reports", "trend-summary", from, to], queryFn: () => get<MonthlyRow[]>(`/finance/reports/monthly-summary${qs({ from, to })}`) });
  const base = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const currency = pickCurrency([...new Set((rows.data ?? []).map((r) => r.currency))], base);
  return (
    <Container header={<Header variant="h2" actions={<RLink to="/trends">More trends</RLink>}>Last 12 months</Header>}>
      {rows.isPending && <StatusIndicator type="loading">Loading</StatusIndicator>}
      <ErrorAlert error={rows.error} />
      {rows.isSuccess && <MonthChart months={months} series={incomeSpentSeries(rows.data, months, currency)} currency={currency} height={220} ariaLabel="Income, spending and net per month" />}
    </Container>
  );
}
