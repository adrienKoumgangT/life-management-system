import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import ExpandableSection from "@cloudscape-design/components/expandable-section";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import ProgressBar from "@cloudscape-design/components/progress-bar";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Table, { type TableProps } from "@cloudscape-design/components/table";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, get, post, put } from "../api/client";
import type { Category, Item, ItemKind, Project, Task } from "../api/types";
import { explain } from "../lib/errors";
import { fmt } from "../lib/money";
import { ConfirmModal, ErrorAlert } from "./common";
import { AiPlanDialog } from "./AiPlanDialog";
import { ItemForm, KIND_LABEL } from "./ItemForm";
import { TaskForm } from "./TaskForm";

const today = () => new Date().toISOString().slice(0, 10);
const KINDS: ItemKind[] = ["product", "supply", "expense"];
const PLURAL: Record<ItemKind, string> = { product: "Products", supply: "Supplies", expense: "Expenses" };

const sum = (xs: { cost_minor: number; price_minor: number | null }[]) => ({
  cost: xs.reduce((a, x) => a + x.cost_minor, 0),
  price: xs.reduce((a, x) => a + (x.price_minor ?? 0), 0),
});

/** The plan of a project: per category, its activities, products, supplies and expenses with cost (estimate) and price (real). */
export function ProjectPlan({ project, canWrite, canAi = false }: { project: Project; canWrite: boolean; canAi?: boolean }) {
  const qc = useQueryClient();
  const id = project.id;
  const cur = project.currency;
  const categories = useQuery({ queryKey: ["projects", "categories", id], queryFn: () => get<Category[]>(`/projects/${id}/categories`) });
  const tasks = useQuery({ queryKey: ["projects", "tasks", id], queryFn: () => get<Task[]>(`/projects/${id}/tasks`) });
  const items = useQuery({ queryKey: ["projects", "items", id], queryFn: () => get<Item[]>(`/projects/${id}/items`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["projects"] });

  const [task, setTask] = useState<{ task?: Task; category: string | null } | null>(null);
  const [item, setItem] = useState<{ kind: ItemKind; item?: Item; category: string | null } | null>(null);
  const [catDialog, setCatDialog] = useState<{ category?: Category } | null>(null);
  const [delCat, setDelCat] = useState<Category | null>(null);
  const [aiPlan, setAiPlan] = useState(false);

  const toggle = useMutation({
    mutationFn: (t: Task) => put(`/tasks/${t.id}`, {
      title: t.title, notes: t.notes, due_on: t.due_on, category_id: t.category_id, cost_minor: t.cost_minor, price_minor: t.price_minor,
      effort: t.effort, effort_unit: t.effort_unit, status: t.status === "done" ? "todo" : "done", progress: t.status === "done" ? 0 : 100,
    }),
    onSuccess: refresh,
  });
  const delTask = useMutation({ mutationFn: (t: Task) => del(`/tasks/${t.id}`), onSuccess: refresh });
  const delItem = useMutation({ mutationFn: (i: Item) => del(`/items/${i.id}`), onSuccess: refresh });
  const removeCategory = useMutation({ mutationFn: (c: Category) => del(`/categories/${c.id}`), onSuccess: () => { setDelCat(null); refresh(); }, onError: () => setDelCat(null) });

  const cats = categories.data ?? [];
  const allTasks = tasks.data ?? [];
  const allItems = items.data ?? [];
  const groups: { cat: Category | null; key: string }[] = [...cats.map((c) => ({ cat: c, key: c.id })), { cat: null, key: "none" }];

  const money = (minor: number | null) => (minor == null ? <Box color="text-body-secondary" variant="span">–</Box> : <span className="num">{fmt(minor, cur)}</span>);

  const taskColumns = (): TableProps.ColumnDefinition<Task>[] => [
    ...(canWrite ? [{ id: "done", header: "", width: 44, cell: (t: Task) => <Checkbox checked={t.status === "done"} onChange={() => toggle.mutate(t)} ariaLabel={`Mark ${t.title} done`} /> }] : []),
    { id: "title", header: "Activity", cell: (t) => <span style={t.status === "done" ? { textDecoration: "line-through" } : undefined}>{t.title}</span> },
    { id: "due", header: "Due", width: 120, cell: (t) => t.due_on
      ? <Box variant="span" color={t.status !== "done" && t.due_on < today() ? "text-status-error" : undefined}>{t.due_on}</Box> : "–" },
    { id: "effort", header: "Effort", width: 90, cell: (t) => (t.effort != null ? `${t.effort} ${t.effort_unit === "days" ? "d" : "h"}` : "–") },
    { id: "progress", header: "Progress", width: 170, cell: (t) => <ProgressBar value={t.progress} variant="standalone" ariaLabel={`Progress of ${t.title}`} /> },
    { id: "cost", header: "Cost", width: 110, cell: (t) => money(t.cost_minor) },
    { id: "price", header: "Price", width: 110, cell: (t) => money(t.price_minor) },
    ...(canWrite ? [{ id: "act", header: "", width: 120, cell: (t: Task) => (
      <SpaceBetween direction="horizontal" size="xs">
        <Button variant="inline-link" onClick={() => setTask({ task: t, category: t.category_id })}>Edit</Button>
        <Button variant="inline-link" onClick={() => delTask.mutate(t)}>Delete</Button>
      </SpaceBetween>
    ) }] : []),
  ];

  const itemColumns = (): TableProps.ColumnDefinition<Item>[] => [
    { id: "name", header: "Name", cell: (i) => i.name },
    { id: "qty", header: "Quantity", width: 110, cell: (i) => `${i.quantity}${i.unit ? ` ${i.unit}` : ""}` },
    { id: "cost", header: "Cost", width: 110, cell: (i) => money(i.cost_minor) },
    { id: "price", header: "Price", width: 110, cell: (i) => money(i.price_minor) },
    ...(canWrite ? [{ id: "act", header: "", width: 120, cell: (i: Item) => (
      <SpaceBetween direction="horizontal" size="xs">
        <Button variant="inline-link" onClick={() => setItem({ kind: i.kind, item: i, category: i.category_id })}>Edit</Button>
        <Button variant="inline-link" onClick={() => delItem.mutate(i)}>Delete</Button>
      </SpaceBetween>
    ) }] : []),
  ];

  return (
    <SpaceBetween size="l">
      <ErrorAlert error={categories.error ?? tasks.error ?? items.error ?? toggle.error ?? delTask.error ?? delItem.error ?? removeCategory.error} />
      {canWrite && (
        <SpaceBetween direction="horizontal" size="xs">
          <Button iconName="add-plus" onClick={() => setCatDialog({})}>Add category</Button>
          {canAi && <Button iconName="gen-ai" onClick={() => setAiPlan(true)}>Suggest a plan with AI</Button>}
        </SpaceBetween>
      )}

      {groups.map(({ cat, key }) => {
        const ts = allTasks.filter((t) => (t.category_id ?? null) === (cat?.id ?? null));
        const is = allItems.filter((i) => (i.category_id ?? null) === (cat?.id ?? null));
        if (!cat && ts.length === 0 && is.length === 0) return null;
        const t = sum([...ts, ...is]);
        return (
          <ExpandableSection key={key} variant="container" defaultExpanded
            headerText={cat?.name ?? "Uncategorised"}
            headerDescription={`Cost ${fmt(t.cost, cur)} · Price ${fmt(t.price, cur)}`}
            headerActions={cat && canWrite && (
              <SpaceBetween direction="horizontal" size="xs">
                <Button onClick={() => setCatDialog({ category: cat })}>Rename</Button>
                <Button onClick={() => setDelCat(cat)}>Delete</Button>
              </SpaceBetween>
            )}>
            <SpaceBetween size="l">
              <Table variant="embedded" items={ts} trackBy="id" columnDefinitions={taskColumns()}
                header={<Header variant="h3" counter={`(${ts.length})`} actions={canWrite && <Button onClick={() => setTask({ category: cat?.id ?? null })}>Add activity</Button>}>Activities</Header>}
                empty={<Box color="text-body-secondary" textAlign="center">No activities.</Box>} />
              {KINDS.map((k) => {
                const rows = is.filter((i) => i.kind === k);
                return (
                  <Table key={k} variant="embedded" items={rows} trackBy="id" columnDefinitions={itemColumns()}
                    header={<Header variant="h3" counter={`(${rows.length})`} actions={canWrite && <Button onClick={() => setItem({ kind: k, category: cat?.id ?? null })}>Add {KIND_LABEL[k].toLowerCase()}</Button>}>{PLURAL[k]}</Header>}
                    empty={<Box color="text-body-secondary" textAlign="center">None.</Box>} />
                );
              })}
            </SpaceBetween>
          </ExpandableSection>
        );
      })}

      {aiPlan && <AiPlanDialog project={project} onClose={() => setAiPlan(false)} />}
      {task && <TaskForm projectId={id} currency={cur} categories={cats} task={task.task} categoryId={task.category} onCancel={() => setTask(null)} onSaved={() => { setTask(null); refresh(); }} />}
      {item && <ItemForm projectId={id} currency={cur} categories={cats} kind={item.kind} item={item.item} categoryId={item.category} onCancel={() => setItem(null)} onSaved={() => { setItem(null); refresh(); }} />}
      {catDialog && <CategoryDialog projectId={id} category={catDialog.category} onCancel={() => setCatDialog(null)} onSaved={() => { setCatDialog(null); refresh(); }} />}
      {delCat && <ConfirmModal title="Delete category" confirmLabel="Delete" message={`Delete “${delCat.name}”? Its activities, products, supplies and expenses are kept as uncategorised.`} onDismiss={() => setDelCat(null)} onConfirm={() => removeCategory.mutate(delCat)} />}
    </SpaceBetween>
  );
}

function CategoryDialog({ projectId, category, onSaved, onCancel }: { projectId: string; category?: Category; onSaved: () => void; onCancel: () => void }) {
  const [name, setName] = useState(category?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => (category ? put(`/categories/${category.id}`, { name: name.trim() }) : post(`/projects/${projectId}/categories`, { name: name.trim() })),
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });
  const submit = () => { setError(null); if (!name.trim()) return setError("Give the category a name."); save.mutate(); };
  return (
    <Modal visible onDismiss={onCancel} header={category ? "Rename category" : "New category"}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={submit}>{category ? "Save" : "Add category"}</Button>
      </SpaceBetween></Box>}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SpaceBetween size="s">
          <ErrorAlert error={error} />
          <FormField label="Name" constraintText="For example Packing, Transport, Furniture."><Input value={name} onChange={(e) => setName(e.detail.value)} autoFocus /></FormField>
        </SpaceBetween>
      </form>
    </Modal>
  );
}
