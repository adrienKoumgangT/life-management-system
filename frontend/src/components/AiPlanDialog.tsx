import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { get, post } from "../api/client";
import type { Category, PlanSuggestion, Project } from "../api/types";
import { fmt } from "../lib/money";
import { AiProviderPick } from "./AiProviderPick";
import { ErrorAlert } from "./common";

/** Asks the model for a plan (categories, activities, products, supplies, expenses with estimated costs); you choose what to add. */
export function AiPlanDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const qc = useQueryClient();
  const [provider, setProvider] = useState("");
  const [off, setOff] = useState<Set<string>>(new Set());
  const ask = useMutation({
    mutationFn: () => post<PlanSuggestion>("/ai/project-plan", { name: project.name, description: project.description, currency: project.currency, budget_minor: project.budget_minor, provider_id: provider || null }),
    onSuccess: () => setOff(new Set()),
  });
  const plan = ask.data;
  const key = (ci: number, kind: "a" | "i", i: number) => `${ci}:${kind}:${i}`;
  const toggle = (k: string) => setOff((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const add = useMutation({
    mutationFn: async () => {
      if (!plan) return 0;
      const existing = await get<Category[]>(`/projects/${project.id}/categories`);
      const ids = new Map(existing.map((c) => [c.name.toLowerCase(), c.id]));
      let n = 0;
      for (const [ci, c] of plan.categories.entries()) {
        const acts = c.activities.filter((_, i) => !off.has(key(ci, "a", i)));
        const items = c.items.filter((_, i) => !off.has(key(ci, "i", i)));
        if (acts.length + items.length === 0) continue;
        let cid = ids.get(c.name.toLowerCase());
        if (!cid) { cid = (await post<{ id: string }>(`/projects/${project.id}/categories`, { name: c.name })).id; ids.set(c.name.toLowerCase(), cid); }
        for (const a of acts) { await post(`/projects/${project.id}/tasks`, { title: a.title, category_id: cid, effort: a.effort, effort_unit: a.effort_unit, cost_minor: a.cost_minor }); n++; }
        for (const i of items) { await post(`/projects/${project.id}/items`, { kind: i.kind, name: i.name, category_id: cid, quantity: i.quantity, unit: i.unit, cost_minor: i.cost_minor }); n++; }
      }
      return n;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["projects"] }); onClose(); },
  });
  const chosen = plan ? plan.categories.reduce((t, c, ci) => t + c.activities.filter((_, i) => !off.has(key(ci, "a", i))).length + c.items.filter((_, i) => !off.has(key(ci, "i", i))).length, 0) : 0;

  return (
    <Modal visible size="large" onDismiss={onClose} header="Suggest a plan with AI"
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onClose}>Close</Button>
        {plan && <Button variant="primary" disabled={chosen === 0} loading={add.isPending} onClick={() => add.mutate()}>Add {chosen} selected line{chosen === 1 ? "" : "s"}</Button>}
      </SpaceBetween></Box>}>
      <SpaceBetween size="m">
        <Alert type="info">Sends the project name, description, currency and total budget to your model provider. The suggestions are estimates: nothing is added until you choose lines and confirm, and you can edit every cost afterwards.</Alert>
        <ErrorAlert error={ask.error ?? add.error} />
        <AiProviderPick value={provider} onChange={setProvider} />
        <div><Button variant={plan ? "normal" : "primary"} loading={ask.isPending} onClick={() => ask.mutate()}>{plan ? "Ask again" : "Suggest a plan"}</Button></div>
        {plan && plan.categories.map((c, ci) => (
          <SpaceBetween key={ci} size="xxs">
            <Box variant="h4">{c.name}</Box>
            {c.activities.map((a, i) => (
              <Checkbox key={`a${i}`} checked={!off.has(key(ci, "a", i))} onChange={() => toggle(key(ci, "a", i))}>
                Activity: {a.title}{a.effort != null ? ` · ${a.effort} ${a.effort_unit === "days" ? "d" : "h"}` : ""} · {fmt(a.cost_minor, project.currency)}
              </Checkbox>
            ))}
            {c.items.map((it, i) => (
              <Checkbox key={`i${i}`} checked={!off.has(key(ci, "i", i))} onChange={() => toggle(key(ci, "i", i))}>
                {it.kind[0].toUpperCase() + it.kind.slice(1)}: {it.name} · {it.quantity}{it.unit ? ` ${it.unit}` : ""} · {fmt(it.cost_minor, project.currency)}
              </Checkbox>
            ))}
          </SpaceBetween>
        ))}
        {plan && <Box color="text-body-secondary">Answered by {plan.model}.</Box>}
      </SpaceBetween>
    </Modal>
  );
}
