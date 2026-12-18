import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import DatePicker from "@cloudscape-design/components/date-picker";
import FormField from "@cloudscape-design/components/form-field";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Textarea from "@cloudscape-design/components/textarea";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { post, put } from "../api/client";
import type { Category, Task, TaskStatus } from "../api/types";
import { explain } from "../lib/errors";
import { toInput, toMinor } from "../lib/money";
import { ErrorAlert, Pick } from "./common";

const STATUS: { value: TaskStatus; label: string }[] = [{ value: "todo", label: "To do" }, { value: "doing", label: "In progress" }, { value: "done", label: "Done" }];

interface Props {
  projectId: string;
  currency: string;
  categories: Category[];
  /** Edit this activity; without it a new one is created. */
  task?: Task;
  /** Category preselected for a new activity. */
  categoryId?: string | null;
  onSaved: () => void;
  onCancel: () => void;
}

/** Create or edit an activity (task): schedule, effort, progress, estimated cost and real price. */
export function TaskForm({ projectId, currency, categories, task, categoryId, onSaved, onCancel }: Props) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [category, setCategory] = useState(task ? task.category_id ?? "" : categoryId ?? "");
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? "todo");
  const [due, setDue] = useState(task?.due_on ?? "");
  const [effort, setEffort] = useState(task?.effort != null ? String(task.effort) : "");
  const [unit, setUnit] = useState<"hours" | "days">(task?.effort_unit ?? "hours");
  const [progress, setProgress] = useState(String(task?.progress ?? 0));
  const [cost, setCost] = useState(task ? toInput(task.cost_minor, currency) : "");
  const [price, setPrice] = useState(task?.price_minor != null ? toInput(task.price_minor, currency) : "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (body: object) => (task ? put(`/tasks/${task.id}`, body) : post(`/projects/${projectId}/tasks`, body)),
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });

  const submit = () => {
    setError(null);
    if (!title.trim()) return setError("Give the activity a title.");
    const costMinor = cost.trim() ? toMinor(cost, currency) : 0;
    const priceMinor = price.trim() ? toMinor(price, currency) : null;
    if (costMinor === null || costMinor < 0) return setError(`The cost is an amount in ${currency}, such as 120 or 120.50.`);
    if (price.trim() && (priceMinor === null || priceMinor < 0)) return setError(`The price is an amount in ${currency}, such as 120 or 120.50.`);
    const eff = effort.trim() ? Number(effort.replace(",", ".")) : null;
    if (eff !== null && (!Number.isFinite(eff) || eff < 0)) return setError("Effort is a number of hours or days.");
    const prog = Number(progress);
    if (!Number.isInteger(prog) || prog < 0 || prog > 100) return setError("Progress is a whole number from 0 to 100.");
    save.mutate({
      title: title.trim(), notes: notes.trim() || null, status, due_on: due || null, category_id: category || null,
      cost_minor: costMinor, price_minor: priceMinor, effort: eff, effort_unit: unit, progress: prog,
    });
  };

  return (
    <Modal visible size="large" onDismiss={onCancel} header={task ? "Edit activity" : "New activity"}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={submit}>{task ? "Save" : "Add activity"}</Button>
      </SpaceBetween></Box>}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SpaceBetween size="m">
          <ErrorAlert error={error} />
          <FormField label="Title"><Input value={title} onChange={(e) => setTitle(e.detail.value)} autoFocus /></FormField>
          <FormField label="Notes" constraintText="Optional."><Textarea value={notes} onChange={(e) => setNotes(e.detail.value)} rows={2} /></FormField>
          <ColumnLayout columns={2}>
            <FormField label="Category"><Pick value={category} onChange={setCategory} empty="Uncategorised" options={categories.map((c) => ({ value: c.id, label: c.name }))} /></FormField>
            <FormField label="Due date"><DatePicker value={due} onChange={(e) => setDue(e.detail.value)} placeholder="YYYY/MM/DD" /></FormField>
            <FormField label="Status" description="Done sets the progress to 100; 100 sets done."><Pick value={status} onChange={(v) => setStatus(v as TaskStatus)} options={STATUS} /></FormField>
            <FormField label="Progress (%)"><Input value={progress} onChange={(e) => setProgress(e.detail.value)} inputMode="numeric" /></FormField>
            <FormField label="Effort" description="Time you expect it to take."><Input value={effort} onChange={(e) => setEffort(e.detail.value)} inputMode="decimal" placeholder="e.g. 4" /></FormField>
            <FormField label="Effort unit"><Pick value={unit} onChange={(v) => setUnit(v as "hours" | "days")} options={[{ value: "hours", label: "Hours" }, { value: "days", label: "Days" }]} /></FormField>
            <FormField label={`Cost (${currency})`} description="What you expect to spend."><Input value={cost} onChange={(e) => setCost(e.detail.value)} inputMode="decimal" /></FormField>
            <FormField label={`Price (${currency})`} description="What it really cost, once known."><Input value={price} onChange={(e) => setPrice(e.detail.value)} inputMode="decimal" /></FormField>
          </ColumnLayout>
        </SpaceBetween>
      </form>
    </Modal>
  );
}
