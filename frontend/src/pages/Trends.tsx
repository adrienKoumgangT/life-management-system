import Box from "@cloudscape-design/components/box";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import StatusIndicator from "@cloudscape-design/components/status-indicator";
import Table from "@cloudscape-design/components/table";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { get, qs } from "../api/client";
import { useAccounts } from "../api/queries";
import type { CategoryMonthlyRow, Me, MonthlyRow, NetWorthRow } from "../api/types";
import { ErrorAlert, RLink, Stat } from "../components/common";
import { MonthChart } from "../components/MonthChart";
import { TrendControls } from "../components/TrendControls";
import { fmt } from "../lib/money";
import { lastMonths, monthEnd, monthStart } from "../lib/months";
import { COLORS, PALETTE, completed, incomeSpentSeries, mean, pickCurrency, seriesFor, sum, type Series } from "../lib/trends";

const shortCategory = (c: string) => c.replace(/^Expenses:?/, "") || "Expenses";

export function TrendsPage({ me }: { me: Me }) {
  const [n, setN] = useState(12);
  const [chosen, setChosen] = useState<string>();
  const all = useMemo(() => lastMonths(24), []);
  const from = monthStart(all[0]);
  const to = monthEnd(all[all.length - 1]);
  const accounts = useAccounts();
  const summary = useQuery({ queryKey: ["reports", "trend-summary", from, to], queryFn: () => get<MonthlyRow[]>(`/finance/reports/monthly-summary${qs({ from, to })}`) });
  const worth = useQuery({ queryKey: ["reports", "net-worth", from, to], queryFn: () => get<NetWorthRow[]>(`/finance/reports/net-worth${qs({ from, to })}`) });
  const cats = useQuery({ queryKey: ["reports", "category-monthly", from, to], queryFn: () => get<CategoryMonthlyRow[]>(`/finance/reports/category-monthly${qs({ from, to, depth: 2, kind: "expense" })}`) });

  const base = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const currencies = [...new Set([...(summary.data ?? []), ...(worth.data ?? [])].map((r) => r.currency))];
  const currency = pickCurrency(currencies, base, chosen);
  const months = all.slice(all.length - n);

  const income = seriesFor(summary.data, currency, months, (r) => r.income_minor);
  const spent = seriesFor(summary.data, currency, months, (r) => r.expense_minor);
  const incomeDone = completed(income);
  const spentDone = completed(spent);
  const rate = sum(incomeDone) > 0 ? (sum(incomeDone) - sum(spentDone)) / sum(incomeDone) : null;

  const assets = seriesFor(worth.data, currency, months, (r) => r.assets_minor);
  const debts = seriesFor(worth.data, currency, months, (r) => r.liabilities_minor);
  const net = seriesFor(worth.data, currency, months, (r) => r.net_minor);
  const worthSeries: Series[] = [
    { key: "assets", label: "Assets", color: PALETTE[0], values: assets, kind: "line" },
    { key: "debts", label: "Owed", color: COLORS.spent, values: debts, kind: "line", dashed: true },
    { key: "net", label: "Net worth", color: COLORS.net, values: net, kind: "line" },
  ];
  const netChange = net.length > 1 ? net[net.length - 1] - net[0] : 0;

  // Spending per category: the six biggest, everything else as "Other".
  const catRows = (cats.data ?? []).filter((r) => r.currency === currency && months.includes(r.month.slice(0, 7)));
  const totals = new Map<string, number>();
  for (const r of catRows) totals.set(r.category, (totals.get(r.category) ?? 0) + r.total_minor);
  const ranked = [...totals].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]);
  const top = ranked.slice(0, 6);
  const rest = ranked.slice(6);
  const valuesFor = (names: string[]) => months.map((k) => catRows.filter((r) => names.includes(r.category) && r.month.slice(0, 7) === k).reduce((acc, r) => acc + r.total_minor, 0));
  const catSeries: Series[] = [
    ...top.map(([c], i) => ({ key: c, label: shortCategory(c), color: PALETTE[i], values: valuesFor([c]) })),
    ...(rest.length ? [{ key: "other", label: "Other", color: COLORS.other, values: valuesFor(rest.map(([c]) => c)) }] : []),
  ];
  const totalSpent = sum(ranked.map(([, v]) => v));
  const idOf = (path: string) => accounts.data?.find((a) => a.full_path === path)?.id;
  const perMonth = (name: string) => mean(completed(valuesFor([name])));

  const loading = summary.isPending || worth.isPending;

  return (
    <SpaceBetween size="l">
      <Header variant="h1" description={`How your money has been moving. Averages use complete months only; the current month is still running. Figures are in ${currency}.`}
        actions={<TrendControls currencies={currencies} currency={currency} onCurrency={setChosen} n={n} onN={setN} />}>Trends</Header>
      {loading && <StatusIndicator type="loading">Loading</StatusIndicator>}
      <ErrorAlert error={summary.error ?? worth.error ?? cats.error} />

      <Container>
        <ColumnLayout columns={4} variant="text-grid">
          <Stat label="Income per month" tone="good">{fmt(mean(incomeDone), currency)}</Stat>
          <Stat label="Spent per month">{fmt(mean(spentDone), currency)}</Stat>
          <Stat label="Saved" tone={rate !== null && rate < 0 ? "bad" : "good"}>{rate === null ? "—" : `${Math.round(rate * 100)}%`}</Stat>
          <Stat label="Net worth change" tone={netChange < 0 ? "bad" : "good"}>{fmt(netChange, currency)}</Stat>
        </ColumnLayout>
      </Container>

      <Container header={<Header variant="h2">Income and spending</Header>}>
        <MonthChart months={months} series={incomeSpentSeries(summary.data, months, currency)} currency={currency} ariaLabel="Income, spending and net per month" />
      </Container>

      <Container header={<Header variant="h2" description="Everything you own minus everything you owe, from your accounts.">Net worth at the end of each month</Header>}>
        <MonthChart months={months} series={worthSeries} currency={currency} ariaLabel="Assets, debts and net worth per month" />
      </Container>

      <Container header={<Header variant="h2">Where the spending goes</Header>}>
        <SpaceBetween size="l">
          <MonthChart months={months} series={catSeries} currency={currency} stacked ariaLabel="Spending per category and month" />
          <Table
            variant="embedded"
            items={ranked}
            trackBy={(r) => r[0]}
            empty={<Box textAlign="center" color="text-body-secondary">No spending in this period.</Box>}
            columnDefinitions={[
              { id: "cat", header: "Category", cell: ([c]) => { const id = idOf(c); return id ? <RLink to={`/categories/${id}`}>{shortCategory(c)}</RLink> : shortCategory(c); } },
              { id: "total", header: "Total", cell: ([, v]) => <span className="num">{fmt(v, currency)}</span> },
              { id: "share", header: "Share", cell: ([, v]) => <span className="num">{totalSpent > 0 ? `${Math.round((v / totalSpent) * 100)}%` : ""}</span> },
              { id: "pm", header: "Per month", cell: ([c]) => <span className="num">{fmt(perMonth(c), currency)}</span> },
            ]}
          />
        </SpaceBetween>
      </Container>
    </SpaceBetween>
  );
}
