import Alert from "@cloudscape-design/components/alert";
import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import MixedLineBarChart from "@cloudscape-design/components/mixed-line-bar-chart";
import ProgressBar from "@cloudscape-design/components/progress-bar";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Table from "@cloudscape-design/components/table";
import { useMemo, useState } from "react";
import type { Project, UpcomingTask } from "../api/types";
import { fmt, fmtCompact } from "../lib/money";
import { COLORS } from "../lib/trends";
import { Pick, RLink, Stat } from "./common";
import { STATUS_LABEL } from "./ProjectForm";

const today = () => new Date().toISOString().slice(0, 10);
const isFuture = (p: Project) => !!p.starts_on && p.starts_on > today();
const range = (p: Project) => (p.starts_on || p.due_on ? `${p.starts_on ?? "…"} → ${p.due_on ?? "…"}` : "–");
const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);

/** All current and upcoming projects at a glance: money per currency, progress, overdue work and deadlines. */
export function PortfolioDashboard({ projects, upcoming }: { projects: Project[]; upcoming: UpcomingTask[] }) {
  const live = useMemo(() => projects.filter((p) => p.status === "active" || p.status === "on_hold"), [projects]);
  const current = live.filter((p) => !isFuture(p));
  const future = live.filter(isFuture);
  const currencies = useMemo(() => [...new Set(live.map((p) => p.currency))].sort(), [live]);
  const [chosen, setChosen] = useState("");
  const cur = currencies.includes(chosen) ? chosen : currencies[0] ?? "EUR";
  const inCur = live.filter((p) => p.currency === cur);
  const budgeted = inCur.filter((p) => p.budget_minor != null);
  const budget = sum(budgeted.map((p) => p.budget_minor ?? 0));
  const projectedBudgeted = sum(budgeted.map((p) => p.projected_minor));
  const left = budget - projectedBudgeted;
  const over = budgeted.filter((p) => p.projected_minor > (p.budget_minor ?? 0));
  const avgProgress = current.length ? Math.round(sum(current.map((p) => p.progress)) / current.length) : 0;
  const overdue = sum(live.map((p) => p.tasks_overdue));

  if (projects.length === 0) return <Container><Box color="text-body-secondary">No projects yet. Create one to see the dashboard.</Box></Container>;

  return (
    <SpaceBetween size="l">
      <Container header={<Header variant="h2" description="Projects that are active or on hold. Starting soon means the start date is in the future.">Overview</Header>}>
        <ColumnLayout columns={4} variant="text-grid">
          <Stat label="Current projects">{current.length}</Stat>
          <Stat label="Starting soon">{future.length}</Stat>
          <Stat label="Overdue activities" tone={overdue > 0 ? "bad" : undefined}>{overdue}</Stat>
          <Stat label="Average progress (current)">{avgProgress}%</Stat>
        </ColumnLayout>
      </Container>

      {live.length > 0 && (
        <Container header={<Header variant="h2" description="Each project has its own currency, so amounts are never added across currencies."
          actions={currencies.length > 1 && <FormField label="Currency"><Pick value={cur} onChange={setChosen} options={currencies.map((c) => ({ value: c, label: c }))} /></FormField>}>Money in {cur}</Header>}>
          <SpaceBetween size="m">
            <ColumnLayout columns={3} variant="text-grid">
              <Stat label="Total budgets">{budgeted.length ? fmt(budget, cur) : "–"}</Stat>
              <Stat label="Projected cost (all)">{fmt(sum(inCur.map((p) => p.projected_minor)), cur)}</Stat>
              <Stat label={left < 0 ? "Over budget by" : "Left of budgets"} tone={budgeted.length === 0 ? undefined : left < 0 ? "bad" : "good"}>{budgeted.length ? fmt(Math.abs(left), cur) : "–"}</Stat>
              <Stat label="Estimate (costs)">{fmt(sum(inCur.map((p) => p.cost_minor)), cur)}</Stat>
              <Stat label="Actual (prices known)">{fmt(sum(inCur.map((p) => p.price_minor)), cur)}</Stat>
              <Stat label="Projects with a budget">{budgeted.length}/{inCur.length}</Stat>
            </ColumnLayout>
            {over.length > 0 && (
              <Alert type="warning" header={`${over.length} project${over.length === 1 ? " is" : "s are"} projected over budget`}>
                {over.map((p) => <div key={p.id}><RLink to={`/projects/${p.id}`}>{p.name}</RLink>: {fmt(p.projected_minor - (p.budget_minor ?? 0), cur)} over</div>)}
              </Alert>
            )}
            <MixedLineBarChart
              series={[
                { type: "bar", title: "Total budget", color: COLORS.net, data: inCur.map((p) => ({ x: p.name, y: p.budget_minor ?? 0 })), valueFormatter: (v: number) => fmt(v, cur) },
                { type: "bar", title: "Projected cost", color: COLORS.spent, data: inCur.map((p) => ({ x: p.name, y: p.projected_minor })), valueFormatter: (v: number) => fmt(v, cur) },
              ]}
              xScaleType="categorical"
              height={260}
              hideFilter
              ariaLabel={`Budget and projected cost per project in ${cur}`}
              yTickFormatter={(v) => fmtCompact(v, cur)}
              i18nStrings={{ filterLabel: "Filter series", filterPlaceholder: "Filter series", filterSelectedAriaLabel: "selected", legendAriaLabel: "Legend", chartAriaRoleDescription: "chart" }}
              empty={<Box color="text-body-secondary">Nothing planned yet.</Box>}
            />
          </SpaceBetween>
        </Container>
      )}

      <Table
        variant="container"
        items={[...live].sort((a, b) => (a.starts_on ?? a.due_on ?? "9").localeCompare(b.starts_on ?? b.due_on ?? "9"))}
        trackBy="id"
        header={<Header variant="h2" counter={`(${live.length})`}>Current and upcoming projects</Header>}
        empty={<Box color="text-body-secondary" textAlign="center">No active projects.</Box>}
        columnDefinitions={[
          { id: "name", header: "Project", cell: (p) => <RLink to={`/projects/${p.id}`}>{p.name}</RLink> },
          { id: "status", header: "Status", cell: (p) => isFuture(p) ? <Badge color="blue">Starting soon</Badge> : <Badge color={p.status === "active" ? "green" : "grey"}>{STATUS_LABEL[p.status]}</Badge> },
          { id: "dates", header: "Dates", cell: (p) => range(p) },
          { id: "progress", header: "Progress", width: 160, cell: (p) => <ProgressBar value={p.progress} variant="standalone" ariaLabel={`Progress of ${p.name}`} /> },
          { id: "budget", header: "Budget", cell: (p) => (p.budget_minor != null ? <span className="num">{fmt(p.budget_minor, p.currency)}</span> : "–") },
          { id: "projected", header: "Projected", cell: (p) => <span className="num">{fmt(p.projected_minor, p.currency)}</span> },
          { id: "left", header: "Left", cell: (p) => {
            if (p.budget_minor == null) return "–";
            const l = p.budget_minor - p.projected_minor;
            return <Box variant="span" color={l < 0 ? "text-status-error" : "text-status-success"}><span className="num">{l < 0 ? "−" : ""}{fmt(Math.abs(l), p.currency)}</span></Box>;
          } },
          { id: "overdue", header: "Overdue", cell: (p) => (p.tasks_overdue > 0 ? <Badge color="red">{p.tasks_overdue}</Badge> : "–") },
        ]}
      />

      <Container header={<Header variant="h2" description="Open activities due in the next 14 days, and overdue ones, across all projects.">Deadlines</Header>}>
        {upcoming.length === 0 && <Box color="text-body-secondary">No deadlines in the next two weeks.</Box>}
        <SpaceBetween size="xs">
          {upcoming.map((t) => (
            <div key={t.id}>
              <Box variant="span" fontWeight="bold" color={t.overdue ? "text-status-error" : undefined}>{t.due_on}</Box>
              {" "}{t.title}{" · "}<RLink to={`/projects/${t.project_id}`}>{t.project_name}</RLink>
              {t.overdue && <> <Badge color="red">overdue</Badge></>}
            </div>
          ))}
        </SpaceBetween>
      </Container>
    </SpaceBetween>
  );
}
