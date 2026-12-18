import Box from "@cloudscape-design/components/box";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import MixedLineBarChart from "@cloudscape-design/components/mixed-line-bar-chart";
import ProgressBar from "@cloudscape-design/components/progress-bar";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Table from "@cloudscape-design/components/table";
import { useQuery } from "@tanstack/react-query";
import { get } from "../api/client";
import type { Dashboard } from "../api/types";
import { fmt, fmtCompact } from "../lib/money";
import { COLORS } from "../lib/trends";
import { ErrorAlert, Stat } from "./common";

const KIND: Record<string, string> = { activity: "Activities", product: "Products", supply: "Supplies", expense: "Expenses" };
const effortText = (h: number, d: number) => [h ? `${h} h` : "", d ? `${d} d` : ""].filter(Boolean).join(" + ") || "–";

/** Budget, estimate, actual and progress of a project at a glance. */
export function ProjectDashboard({ projectId }: { projectId: string }) {
  const q = useQuery({ queryKey: ["projects", "dashboard", projectId], queryFn: () => get<Dashboard>(`/projects/${projectId}/dashboard`) });
  const d = q.data;
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!d) return <Box color="text-body-secondary">Loading</Box>;
  const cur = d.currency;
  const remaining = d.budget_minor != null ? d.budget_minor - d.projected_minor : null;
  const budgetPct = d.budget_minor ? Math.min(100, Math.round((d.projected_minor / d.budget_minor) * 100)) : null;
  const over = remaining != null && remaining < 0;

  return (
    <SpaceBetween size="l">
      <Container header={<Header variant="h2" description="Estimate is the sum of the costs; actual is the sum of the prices known so far; projected uses the price where known and the cost otherwise.">Money</Header>}>
        <SpaceBetween size="m">
          <ColumnLayout columns={3} variant="text-grid">
            <Stat label="Total budget">{d.budget_minor != null ? fmt(d.budget_minor, cur) : "–"}</Stat>
            <Stat label="Estimate (cost)">{fmt(d.estimate_minor, cur)}</Stat>
            <Stat label="Actual (price)">{fmt(d.actual_minor, cur)}</Stat>
            <Stat label="Projected">{fmt(d.projected_minor, cur)}</Stat>
            <Stat label={over ? "Over budget by" : "Left of budget"} tone={remaining == null ? undefined : over ? "bad" : "good"}>
              {remaining != null ? fmt(Math.abs(remaining), cur) : "–"}
            </Stat>
          </ColumnLayout>
          {budgetPct != null && <ProgressBar value={budgetPct} label="Projected cost against the total budget" status={over ? "error" : "in-progress"} resultText={over ? "Over budget" : undefined} />}
          {d.ledger.length > 0 && (
            <Box color="text-body-secondary">Recorded in the ledger (real transactions): {d.ledger.map((l) => fmt(l.spent_minor, l.currency)).join(" + ")}</Box>
          )}
        </SpaceBetween>
      </Container>

      <Container header={<Header variant="h2">Progress</Header>}>
        <SpaceBetween size="m">
          <ProgressBar value={d.progress} label="Overall progress of the activities (weighted by effort)" />
          <ColumnLayout columns={4} variant="text-grid">
            <Stat label="Activities done">{d.tasks.done}/{d.tasks.total}</Stat>
            <Stat label="Overdue" tone={d.tasks.overdue > 0 ? "bad" : undefined}>{d.tasks.overdue}</Stat>
            <Stat label="Planned effort">{effortText(d.effort.hours, d.effort.days)}</Stat>
            <Stat label="People">{d.people}</Stat>
          </ColumnLayout>
        </SpaceBetween>
      </Container>

      <Container header={<Header variant="h2">Cost and price by category</Header>}>
        <MixedLineBarChart
          series={[
            { type: "bar", title: "Cost (estimate)", color: COLORS.net, data: d.by_category.map((c) => ({ x: c.name, y: c.cost_minor })), valueFormatter: (v: number) => fmt(v, cur) },
            { type: "bar", title: "Price (actual)", color: COLORS.spent, data: d.by_category.map((c) => ({ x: c.name, y: c.price_minor })), valueFormatter: (v: number) => fmt(v, cur) },
          ]}
          xScaleType="categorical"
          height={240}
          hideFilter
          ariaLabel="Cost and price by category"
          yTickFormatter={(v) => fmtCompact(v, cur)}
          i18nStrings={{ filterLabel: "Filter series", filterPlaceholder: "Filter series", filterSelectedAriaLabel: "selected", legendAriaLabel: "Legend", chartAriaRoleDescription: "chart" }}
          empty={<Box color="text-body-secondary">Nothing planned yet.</Box>}
        />
      </Container>

      <ColumnLayout columns={2}>
        <Table variant="container" items={d.by_category} trackBy="name" header={<Header variant="h2">By category</Header>}
          empty={<Box color="text-body-secondary" textAlign="center">No categories yet.</Box>}
          columnDefinitions={[
            { id: "name", header: "Category", cell: (c) => c.name },
            { id: "progress", header: "Progress", width: 150, cell: (c) => <ProgressBar value={c.progress} variant="standalone" ariaLabel={`Progress of ${c.name}`} /> },
            { id: "cost", header: "Cost", cell: (c) => <span className="num">{fmt(c.cost_minor, cur)}</span> },
            { id: "price", header: "Price", cell: (c) => <span className="num">{fmt(c.price_minor, cur)}</span> },
          ]} />
        <Table variant="container" items={d.by_kind} trackBy="kind" header={<Header variant="h2">By type</Header>}
          empty={<Box color="text-body-secondary" textAlign="center">Nothing planned yet.</Box>}
          columnDefinitions={[
            { id: "kind", header: "Type", cell: (k) => KIND[k.kind] ?? k.kind },
            { id: "count", header: "Lines", cell: (k) => k.count },
            { id: "cost", header: "Cost", cell: (k) => <span className="num">{fmt(k.cost_minor, cur)}</span> },
            { id: "price", header: "Price", cell: (k) => <span className="num">{fmt(k.price_minor, cur)}</span> },
          ]} />
      </ColumnLayout>

      <Container header={<Header variant="h2">Next deadlines</Header>}>
        {d.next_tasks.length === 0 ? <Box color="text-body-secondary">No open activity has a due date.</Box> : (
          <SpaceBetween size="xs">
            {d.next_tasks.map((t) => (
              <div key={t.id}>
                <Box variant="span" fontWeight="bold" color={t.overdue ? "text-status-error" : undefined}>{t.due_on}</Box> {t.title} <Box variant="span" color="text-body-secondary">({t.progress}%)</Box>
              </div>
            ))}
          </SpaceBetween>
        )}
      </Container>
    </SpaceBetween>
  );
}
