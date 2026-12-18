import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Textarea from "@cloudscape-design/components/textarea";
import StatusIndicator from "@cloudscape-design/components/status-indicator";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api, post } from "../api/client";
import { explain } from "../lib/errors";
import { useAiPanel, type ActionCard, type Turn } from "../lib/aiPanel";
import { AiProviderPick } from "./AiProviderPick";
import { ErrorAlert } from "./common";

// Loaded on first use so the sign-in and the pages stay small.
const Markdown = lazy(() => import("./Markdown"));

const TOOL_LABEL: Record<string, string> = {
  get_monthly_summary: "monthly summary", get_spending_by_category: "spending by category", get_account_balances: "balances", search_transactions: "transactions",
  get_budget_status: "budgets", list_projects: "projects", list_accounts: "accounts", get_project_dashboard: "project",
  propose_create_transaction: "proposal", propose_add_task: "proposal", propose_add_item: "proposal",
};
const EXAMPLES = ["How much did I spend on food last month?", "Which budgets am I over this month?", "Which projects are behind or over budget?", "Add a 12.50 lunch expense for today"];
// The browser only ever sends what the assistant prepared to these endpoints.
const ALLOWED = /^\/(finance\/transactions|projects\/[0-9a-f-]{36}\/(tasks|items))$/;
const STATUS_WORD = { pending: "waiting for the user", running: "waiting for the user", done: "confirmed and saved", dismissed: "dismissed by the user", error: "failed" } as const;

/** What the model sees of earlier turns: the text plus what happened to each proposal. */
const forModel = (t: Turn) => ({
  role: t.role,
  content: t.content + (t.actions ?? []).map((a) => `\n[action: ${a.summary} → ${STATUS_WORD[a.status]}]`).join(""),
});

export function ChatPanel({ compact = false, disabled = false, focusInput = false }: { compact?: boolean; disabled?: boolean; focusInput?: boolean }) {
  const { turns, setTurns, clear, page, provider, setProvider } = useAiPanel();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);

  const ask = useMutation({
    mutationFn: (history: Turn[]) => post<{ answer: string; suggestions?: string[]; tools_used: { name: string }[]; actions: Omit<ActionCard, "status">[]; model: string }>("/ai/chat", {
      provider_id: provider || null, messages: history.slice(-20).map(forModel), context: page,
    }),
    onSuccess: (r) => setTurns((t) => [...t, {
      role: "assistant", content: r.answer, model: r.model, suggestions: r.suggestions ?? [], tools: [...new Set(r.tools_used.map((u) => TOOL_LABEL[u.name] ?? u.name))].filter((x) => x !== "proposal"),
      actions: r.actions.map((a) => ({ ...a, status: "pending" as const })),
    }]),
  });
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [turns, ask.isPending]);

  const setAction = (id: string, patch: Partial<ActionCard>) =>
    setTurns((all) => all.map((t) => (t.actions ? { ...t, actions: t.actions.map((a) => (a.id === id ? { ...a, ...patch } : a)) } : t)));

  const confirm = async (a: ActionCard) => {
    if (!ALLOWED.test(a.path)) return setAction(a.id, { status: "error", error: "This action is not allowed." });
    setAction(a.id, { status: "running", error: undefined });
    try {
      await api(a.method, a.path, a.body, a.idempotent ? { "Idempotency-Key": a.id } : undefined);
      for (const k of a.invalidate) qc.invalidateQueries({ queryKey: [k] });
      setAction(a.id, { status: "done" });
    } catch (e) {
      setAction(a.id, { status: "error", error: explain(e) });
    }
  };

  const send = (q: string) => {
    const content = q.trim();
    if (!content || ask.isPending) return;
    // A proposal that was ignored is closed, so the model knows it was not confirmed.
    const next: Turn[] = [...turns.map((t) => (t.actions ? { ...t, actions: t.actions.map((a) => (a.status === "pending" ? { ...a, status: "dismissed" as const } : a)) } : t)), { role: "user", content }];
    setTurns(() => next);
    setText("");
    ask.mutate(next);
  };

  return (
    <SpaceBetween size="m">
      {turns.length === 0 && (
        <SpaceBetween size="xs">
          <Box color="text-body-secondary">Looking at: {page.label}. Try:</Box>
          {EXAMPLES.map((e) => <div key={e}><Button variant="inline-link" onClick={() => send(e)} disabled={disabled}>{e}</Button></div>)}
        </SpaceBetween>
      )}
      {turns.map((t, i) => (
        <div key={i} style={{ display: "flex", justifyContent: t.role === "user" ? "flex-end" : "flex-start" }}>
          <div style={{ maxWidth: compact ? "100%" : "80%", minWidth: 0, boxSizing: "border-box", overflowWrap: "anywhere", whiteSpace: t.role === "user" ? "pre-wrap" : "normal", padding: "8px 12px", borderRadius: 8, background: t.role === "user" ? "rgba(0,115,187,.25)" : "rgba(128,128,128,.15)" }}>
            {t.role === "assistant"
              ? <Suspense fallback={<Box variant="span" color="inherit">{t.content}</Box>}><Markdown>{t.content}</Markdown></Suspense>
              : <Box variant="span" color="inherit">{t.content}</Box>}
            {t.tools && t.tools.length > 0 && <Box variant="small" color="text-body-secondary" margin={{ top: "xs" }}>Looked at: {t.tools.map((x) => <Badge key={x}>{x}</Badge>)}</Box>}
            {t.actions?.map((a) => (
              <div key={a.id} style={{ marginTop: 8, padding: 8, border: "1px solid rgba(128,128,128,.5)", borderRadius: 6 }}>
                <Box variant="strong">{a.title}</Box>
                <Box>{a.summary}</Box>
                {(a.status === "pending" || a.status === "error" || a.status === "running") && (
                  <SpaceBetween direction="horizontal" size="xs">
                    <Button variant="primary" loading={a.status === "running"} onClick={() => confirm(a)}>{a.status === "error" ? "Try again" : "Confirm"}</Button>
                    <Button disabled={a.status === "running"} onClick={() => setAction(a.id, { status: "dismissed" })}>Dismiss</Button>
                  </SpaceBetween>
                )}
                {a.status === "done" && <StatusIndicator type="success">Saved</StatusIndicator>}
                {a.status === "dismissed" && <StatusIndicator type="stopped">Dismissed</StatusIndicator>}
                {a.status === "error" && <Box color="text-status-error">{a.error}</Box>}
              </div>
            ))}
          </div>
        </div>
      ))}
      {!ask.isPending && !disabled && turns.length > 0 && turns[turns.length - 1].role === "assistant" && (turns[turns.length - 1].suggestions?.length ?? 0) > 0 && (
        <SpaceBetween direction="horizontal" size="xs">
          {turns[turns.length - 1].suggestions!.map((sug) => <Button key={sug} onClick={() => send(sug)}>{sug}</Button>)}
        </SpaceBetween>
      )}
      {ask.isPending && <Box color="text-body-secondary">Thinking…</Box>}
      <ErrorAlert error={ask.error} />
      <div ref={end} />
      <form onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <SpaceBetween size="xs">
          <AiProviderPick value={provider} onChange={setProvider} />
          <Textarea autoFocus={focusInput} value={text} onChange={(e) => setText(e.detail.value)} placeholder={`Ask about ${page.label}, or ask for a change`} rows={2} disabled={disabled}
            onKeyDown={(e) => { if (e.detail.key === "Enter" && !e.detail.shiftKey) { e.preventDefault(); send(text); } }} />
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="primary" formAction="none" onClick={() => send(text)} disabled={disabled || !text.trim()} loading={ask.isPending}>Ask</Button>
            {turns.length > 0 && <Button onClick={clear}>New conversation</Button>}
          </SpaceBetween>
        </SpaceBetween>
      </form>
    </SpaceBetween>
  );
}
