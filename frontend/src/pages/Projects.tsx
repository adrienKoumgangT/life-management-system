import Badge from "@cloudscape-design/components/badge";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import Header from "@cloudscape-design/components/header";
import ProgressBar from "@cloudscape-design/components/progress-bar";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Tabs from "@cloudscape-design/components/tabs";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { get, qs } from "../api/client";
import type { Me, Project, UpcomingTask } from "../api/types";
import { ErrorAlert, RLink } from "../components/common";
import { DataTable } from "../components/DataTable";
import { PortfolioDashboard } from "../components/PortfolioDashboard";
import { ProjectForm, STATUS_LABEL } from "../components/ProjectForm";
import { fmt } from "../lib/money";

export const costText = (p: Project) => (p.costs.length ? p.costs.map((c) => fmt(c.spent_minor, c.currency)).join(" + ") : "–");

export function ProjectsPage({ me }: { me: Me }) {
  const nav = useNavigate();
  const canWrite = me.permissions.includes("projects:project:write");
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const projects = useQuery({ queryKey: ["projects", "list", archived], queryFn: () => get<Project[]>(`/projects${qs({ archived })}`) });
  const upcoming = useQuery({ queryKey: ["projects", "upcoming"], queryFn: () => get<UpcomingTask[]>("/tasks/upcoming") });

  return (
    <SpaceBetween size="l">
      <Header variant="h1" description="Tasks and deadlines, with the money that belongs to them."
        actions={canWrite && <Button variant="primary" onClick={() => setCreating(true)}>New project</Button>}>Projects</Header>
      <ErrorAlert error={projects.error ?? upcoming.error} />

      <Tabs tabs={[
        { id: "dashboard", label: "Dashboard", content: <PortfolioDashboard projects={(projects.data ?? []).filter((p) => p.status !== "archived")} upcoming={upcoming.data ?? []} /> },
        { id: "all", label: "All projects", content: (
<DataTable
          id="projects"
          title="All projects"
          loading={projects.isPending}
          items={projects.data ?? []}
          trackBy="id"
          searchText={(p) => `${p.name} ${p.tag ?? ""} ${p.description ?? ""}`}
          searchPlaceholder="Find a project"
          defaultSort={{ columnId: "due", descending: false }}
          emptyText="No projects yet."
          actions={<Checkbox checked={archived} onChange={(e) => setArchived(e.detail.checked)}>Show archived</Checkbox>}
          columnDefinitions={[
            { id: "name", header: "Project", sortingField: "name", cell: (p) => <RLink to={`/projects/${p.id}`}>{p.name}</RLink> },
            { id: "status", header: "Status", sortingField: "status", cell: (p) => <Badge color={p.status === "active" ? "green" : p.status === "on_hold" ? "blue" : "grey"}>{STATUS_LABEL[p.status]}</Badge> },
            { id: "due", header: "Due", sortingField: "due_on", cell: (p) => p.due_on ?? "–" },
            { id: "tasks", header: "Tasks", cell: (p) => (
              <span>{p.tasks_done}/{p.tasks_done + p.tasks_open} done{p.tasks_overdue > 0 && <> <Badge color="red">{p.tasks_overdue} overdue</Badge></>}</span>
            ) },
            { id: "next", header: "Next deadline", sortingField: "next_due", cell: (p) => p.next_due ?? "–" },
            { id: "progress", header: "Progress", cell: (p) => <ProgressBar value={p.progress} variant="standalone" /> },
            { id: "budgetTotal", header: "Total budget", sortingField: "budget_minor", cell: (p) => (p.budget_minor != null ? <span className="num">{fmt(p.budget_minor, p.currency)}</span> : "–") },
            { id: "planned", header: "Estimate", sortingField: "cost_minor", cell: (p) => <span className="num">{fmt(p.cost_minor, p.currency)}</span> },
            { id: "actual", header: "Actual", sortingField: "price_minor", cell: (p) => <span className="num">{fmt(p.price_minor, p.currency)}</span> },
            { id: "cost", header: "Ledger cost", cell: (p) => <span className="num">{costText(p)}</span> },
            { id: "budget", header: "Budget", cell: (p) => (p.budget_label ? <RLink to="/budgets">{p.budget_label}</RLink> : "–") },
          ]}
        />
        ) },
      ]} />
      {creating && <ProjectForm baseCurrency={me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency} onCancel={() => setCreating(false)} onSaved={(id) => { setCreating(false); nav(`/projects/${id}`); }} />}
    </SpaceBetween>
  );
}
