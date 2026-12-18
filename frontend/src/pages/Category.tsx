import Box from "@cloudscape-design/components/box";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import ProgressBar from "@cloudscape-design/components/progress-bar";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { get, qs } from "../api/client";
import { useAccounts } from "../api/queries";
import type { CategoryBreakdownRow, CategoryTrendRow, Me, MonthlyRow, Tx } from "../api/types";
import { ErrorAlert, RLink, Stat } from "../components/common";
import { MonthChart } from "../components/MonthChart";
import { TrendControls } from "../components/TrendControls";
import { TxList } from "../components/TxList";
import { fmt } from "../lib/money";
import { lastMonths, monthEnd, monthLabel, monthStart } from "../lib/months";
import { COLORS, completed, mean, pickCurrency, seriesFor, sum, type Series } from "../lib/trends";
import { useAiPage } from "../lib/aiPanel";

export function CategoryPage({ me }: { me: Me }) {
  const { id = "" } = useParams();
  const [n, setN] = useState(12);
  const [chosen, setChosen] = useState<string>();
  const accounts = useAccounts();
  const account = accounts.data?.find((a) => a.id === id);
  useAiPage("category", account?.full_path, id);
  const all = useMemo(() => lastMonths(24), []);
  const from = monthStart(all[0]);
  const to = monthEnd(all[all.length - 1]);
  const months = all.slice(all.length - n);

  const trend = useQuery({ queryKey: ["reports", "cat-trend", id, from, to], queryFn: () => get<CategoryTrendRow[]>(`/finance/reports/category-trend${qs({ account_id: id, from, to })}`), enabled: !!id });
  const breakdown = useQuery({
    queryKey: ["reports", "cat-breakdown", id, months[0], to],
    queryFn: () => get<CategoryBreakdownRow[]>(`/finance/reports/category-breakdown${qs({ account_id: id, from: monthStart(months[0]), to })}`),
    enabled: !!id,
  });
  const summary = useQuery({ queryKey: ["reports", "trend-summary", from, to], queryFn: () => get<MonthlyRow[]>(`/finance/reports/monthly-summary${qs({ from, to })}`) });
  const txs = useQuery({ queryKey: ["tx", "category", id], queryFn: () => get<Tx[]>(`/finance/transactions${qs({ account_id: id, limit: 15 })}`), enabled: !!id });

  const base = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const currencies = [...new Set((trend.data ?? []).map((r) => r.currency))];
  const currency = pickCurrency(currencies, base, chosen);
  const values = seriesFor(trend.data, currency, months, (r) => r.total_minor);
  const average = mean(completed(values));
  const series: Series[] = [
    { key: "total", label: account?.name ?? "Total", color: account?.kind === "income" ? COLORS.income : COLORS.spent, values },
    { key: "avg", label: "Average (complete months)", color: COLORS.net, values: months.map(() => average), kind: "line", dashed: true },
  ];
  const peak = values.reduce((best, v, i) => (v > values[best] ? i : best), 0);
  const total = sum(values);

  // Share of all spending (or of all income) over the same months.
  const spentTotal = sum(seriesFor(summary.data, currency, months, (r) => r.expense_minor));
  const incomeTotal = sum(seriesFor(summary.data, currency, months, (r) => r.income_minor));
  const denominator = account?.kind === "expense" ? spentTotal : account?.kind === "income" ? incomeTotal : 0;

  const idOf = (path: string) => accounts.data?.find((a) => a.full_path === path)?.id;
  const parent = account?.parent_id ? accounts.data?.find((a) => a.id === account.parent_id) : undefined;
  const parts = (breakdown.data ?? []).filter((r) => r.currency === currency);
  const biggest = Math.max(...parts.map((r) => r.total_minor), 1);

  if (accounts.isSuccess && !account) return <Box color="text-status-error">That category does not exist. <RLink to="/accounts">Back to accounts</RLink></Box>;

  return (
    <SpaceBetween size="l">
      <Box>{parent ? <RLink to={`/categories/${parent.id}`}>← {parent.full_path}</RLink> : <RLink to="/trends">← Trends</RLink>}</Box>
      <Header variant="h1" description={`Includes everything in its sub-categories. Figures are in ${currency}.`}
        actions={<TrendControls currencies={currencies} currency={currency} onCurrency={setChosen} n={n} onN={setN} />}>
        {account?.full_path ?? "Category"}
      </Header>
      <ErrorAlert error={trend.error ?? breakdown.error ?? summary.error} />

      <Container>
        <ColumnLayout columns={4} variant="text-grid">
          <Stat label="This month so far">{fmt(values[values.length - 1] ?? 0, currency)}</Stat>
          <Stat label="Average per month">{fmt(average, currency)}</Stat>
          <Stat label={`Highest month${values[peak] ? ` (${monthLabel(months[peak])})` : ""}`}>{fmt(values[peak] ?? 0, currency)}</Stat>
          <Stat label={denominator > 0 ? `Share of ${account?.kind === "income" ? "income" : "spending"}` : `Last ${n} months`}>
            {denominator > 0 ? `${Math.round((total / denominator) * 100)}%` : fmt(total, currency)}
          </Stat>
        </ColumnLayout>
      </Container>

      <Container header={<Header variant="h2">Month by month</Header>}>
        <MonthChart months={months} series={series} currency={currency} ariaLabel={`${account?.full_path ?? "Category"} per month`} />
      </Container>

      {parts.length > 1 && (
        <Container header={<Header variant="h2">What it is made of (last {n} months)</Header>}>
          <SpaceBetween size="s">
            {parts.map((r) => {
              const child = idOf(r.child_path);
              const label = r.child_path === account?.full_path ? "(booked directly here)" : r.child_path.slice((account?.full_path.length ?? 0) + 1);
              return (
                <ProgressBar key={r.child_path} value={Math.max(0, (r.total_minor / biggest) * 100)} variant="standalone" additionalInfo={fmt(r.total_minor, currency)}
                  label={child && child !== id ? <RLink to={`/categories/${child}`}>{label}</RLink> : label} />
              );
            })}
          </SpaceBetween>
        </Container>
      )}

      <Container header={<Header variant="h2" actions={<RLink to={`/transactions?account=${id}`}>All transactions</RLink>}>Latest transactions</Header>}>
        {txs.data && txs.data.length > 0 ? <TxList rows={txs.data} /> : <Box color="text-body-secondary">No transactions in this category.</Box>}
      </Container>
    </SpaceBetween>
  );
}
