import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import DatePicker from "@cloudscape-design/components/date-picker";
import FormField from "@cloudscape-design/components/form-field";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Textarea from "@cloudscape-design/components/textarea";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { post, put, get } from "../api/client";
import type { Budget, Project, ProjectStatus } from "../api/types";
import { toInput, toMinor } from "../lib/money";
import { explain } from "../lib/errors";
import { ErrorAlert, Pick } from "./common";

const STATUS_LABEL: Record<ProjectStatus, string> = { active: "Active", on_hold: "On hold", done: "Done", archived: "Archived" };

/** Create or edit a project, shown as a dialog. */
export function ProjectForm({ project, baseCurrency = "EUR", onSaved, onCancel }: { project?: Project; baseCurrency?: string; onSaved: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? "active");
  const [startsOn, setStartsOn] = useState(project?.starts_on ?? "");
  const [dueOn, setDueOn] = useState(project?.due_on ?? "");
  const [tag, setTag] = useState(project?.tag ?? "");
  const [budgetId, setBudgetId] = useState(project?.budget_id ?? "");
  const [currency, setCurrency] = useState(project?.currency ?? baseCurrency);
  const [total, setTotal] = useState(project?.budget_minor != null ? toInput(project.budget_minor, project.currency) : "");
  const [error, setError] = useState<string | null>(null);
  const budgets = useQuery({ queryKey: ["budgets", "list"], queryFn: () => get<Budget[]>("/finance/budgets") });

  const save = useMutation({
    mutationFn: async (body: object) => {
      if (project) { await put(`/projects/${project.id}`, body); return project.id; }
      return (await post<{ id: string }>("/projects", body)).id;
    },
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });

  const submit = () => {
    setError(null);
    if (!name.trim()) return setError("Give the project a name.");
    if (startsOn && dueOn && dueOn < startsOn) return setError("The due date is before the start date.");
    const cur = currency.trim().toUpperCase();
    if (!project && !/^[A-Z]{3}$/.test(cur)) return setError("A currency is three letters, such as EUR.");
    const budgetMinor = total.trim() ? toMinor(total, cur) : null;
    if (total.trim() && (budgetMinor === null || budgetMinor < 0)) return setError(`The total budget is an amount in ${cur}, such as 5000 or 5000.50.`);
    save.mutate({
      budget_minor: budgetMinor, currency: project ? undefined : cur,
      name: name.trim(), description: description.trim() || null, status, starts_on: startsOn || null, due_on: dueOn || null,
      tag: tag.trim() || null, budget_id: budgetId || null,
    });
  };

  return (
    <Modal visible size="medium" onDismiss={onCancel} header={project ? "Edit project" : "New project"}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={submit}>{project ? "Save" : "Create project"}</Button>
      </SpaceBetween></Box>}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SpaceBetween size="m">
          <ErrorAlert error={error} />
          <FormField label="Name"><Input value={name} onChange={(e) => setName(e.detail.value)} autoFocus /></FormField>
          <FormField label="Description" constraintText="Optional."><Textarea value={description} onChange={(e) => setDescription(e.detail.value)} rows={3} /></FormField>
          {project && (
            <FormField label="Status">
              <Pick value={status} onChange={(v) => setStatus(v as ProjectStatus)} options={(Object.keys(STATUS_LABEL) as ProjectStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
            </FormField>
          )}
          <ColumnLayout columns={2}>
            <FormField label="Start date"><DatePicker value={startsOn} onChange={(e) => setStartsOn(e.detail.value)} placeholder="YYYY/MM/DD" /></FormField>
            <FormField label="Due date"><DatePicker value={dueOn} onChange={(e) => setDueOn(e.detail.value)} placeholder="YYYY/MM/DD" /></FormField>
          </ColumnLayout>
          <ColumnLayout columns={2}>
            <FormField label="Total budget" description="All the money you have for this project. Optional."><Input value={total} onChange={(e) => setTotal(e.detail.value)} inputMode="decimal" /></FormField>
            <FormField label="Currency" description={project ? "Fixed once the project exists." : "Used for every amount in the project."}><Input value={currency} disabled={!!project} onChange={(e) => setCurrency(e.detail.value)} /></FormField>
          </ColumnLayout>
          <FormField label="Tag" description="Transactions with this tag count as the project's cost. You can also link single transactions by hand." constraintText="For example trip:japan-2027. Optional.">
            <Input value={tag} onChange={(e) => setTag(e.detail.value)} />
          </FormField>
          <FormField label="Budget" description="Compare the cost with a budget from the Budgets page. Optional.">
            <Pick value={budgetId} onChange={setBudgetId} empty="None" options={(budgets.data ?? []).map((b) => ({ value: b.id, label: `${b.account_path ?? `#${b.tag}`} (${b.currency})` }))} />
          </FormField>
        </SpaceBetween>
      </form>
    </Modal>
  );
}

export { STATUS_LABEL };
