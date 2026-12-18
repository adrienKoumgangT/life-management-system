import Alert from "@cloudscape-design/components/alert";
import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, post, put } from "../api/client";
import { useAiProviders } from "../api/queries";
import type { AiProvider } from "../api/types";
import { ConfirmModal, ErrorAlert, Pick } from "../components/common";
import { DataTable } from "../components/DataTable";
import { explain } from "../lib/errors";

type Kind = AiProvider["kind"];
const PRESETS: { id: string; label: string; kind: Kind; base_url: string; model: string; key: boolean }[] = [
  { id: "claude", label: "Claude (Anthropic)", kind: "anthropic", base_url: "https://api.anthropic.com", model: "claude-sonnet-5-5", key: true },
  { id: "openai", label: "OpenAI", kind: "openai_compat", base_url: "https://api.openai.com/v1", model: "gpt-4o", key: true },
  { id: "gemini", label: "Google Gemini", kind: "openai_compat", base_url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.0-flash", key: true },
  { id: "deepseek", label: "DeepSeek", kind: "openai_compat", base_url: "https://api.deepseek.com", model: "deepseek-chat", key: true },
  { id: "ollama", label: "Local model (Ollama on this computer)", kind: "openai_compat", base_url: "http://host.docker.internal:11434/v1", model: "llama3.1", key: false },
  { id: "other", label: "Other (OpenAI-compatible server)", kind: "openai_compat", base_url: "", model: "", key: true },
];

export function AiSettingsPage() {
  const qc = useQueryClient();
  const providers = useAiProviders();
  const [editing, setEditing] = useState<AiProvider | "new" | null>(null);
  const [deleting, setDeleting] = useState<AiProvider | null>(null);
  const [result, setResult] = useState<{ id: string; text: string; ok: boolean } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["ai", "providers"] });
  const makeDefault = useMutation({ mutationFn: (p: AiProvider) => post(`/ai/providers/${p.id}/default`), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (p: AiProvider) => del(`/ai/providers/${p.id}`), onSuccess: () => { setDeleting(null); refresh(); }, onError: () => setDeleting(null) });
  const test = useMutation({
    mutationFn: (p: AiProvider) => post<{ model: string; reply: string }>(`/ai/providers/${p.id}/test`, {}),
    onSuccess: (r, p) => setResult({ id: p.id, ok: true, text: `${p.name} answered: “${r.reply}” (${r.model})` }),
    onError: (e, p) => setResult({ id: p.id, ok: false, text: `${p.name}: ${explain(e)}` }),
  });

  return (
    <SpaceBetween size="l">
      <Header variant="h1" description="Choose which AI model the assistant, receipt reading, import categorisation and project planning use. You can add several and switch between them at any time.">AI settings</Header>
      <Alert type="info" header="What is sent, and when">
        Nothing is sent to a model unless someone starts an AI action. Each action sends only what it needs (it says so in its dialog), and every request is recorded in the audit log without its content.
        API keys are stored encrypted and are never shown again. A local model keeps everything on your computer.
      </Alert>
      <ErrorAlert error={providers.error ?? makeDefault.error ?? remove.error} />
      {result && <Alert type={result.ok ? "success" : "error"} dismissible onDismiss={() => setResult(null)}>{result.text}</Alert>}
      <DataTable
        id="ai-providers"
        title="Providers"
        loading={providers.isPending}
        items={providers.data ?? []}
        trackBy="id"
        paginate={false}
        emptyText="No provider yet. Add one to turn the AI features on."
        actions={<Button variant="primary" onClick={() => setEditing("new")}>Add provider</Button>}
        columnDefinitions={[
          { id: "name", header: "Name", sortingField: "name", cell: (p) => <>{p.name} {p.is_default && <Badge color="green">default</Badge>} {!p.enabled && <Badge color="grey">off</Badge>}</> },
          { id: "model", header: "Model", sortingField: "model", cell: (p) => p.model },
          { id: "url", header: "Address", cell: (p) => p.base_url },
          { id: "key", header: "API key", cell: (p) => (p.has_key ? "stored" : "none") },
          { id: "act", header: "", width: 330, cell: (p) => (
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="inline-link" loading={test.isPending && test.variables?.id === p.id} onClick={() => test.mutate(p)}>Test</Button>
              {!p.is_default && p.enabled && <Button variant="inline-link" onClick={() => makeDefault.mutate(p)}>Make default</Button>}
              <Button variant="inline-link" onClick={() => setEditing(p)}>Edit</Button>
              <Button variant="inline-link" onClick={() => setDeleting(p)}>Delete</Button>
            </SpaceBetween>
          ) },
        ]}
      />
      {editing && <ProviderDialog provider={editing === "new" ? undefined : editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
      {deleting && <ConfirmModal title="Delete provider" confirmLabel="Delete" message={`Delete “${deleting.name}”? Its stored key is removed.`} onDismiss={() => setDeleting(null)} onConfirm={() => remove.mutate(deleting)} />}
    </SpaceBetween>
  );
}

function ProviderDialog({ provider, onSaved, onCancel }: { provider?: AiProvider; onSaved: () => void; onCancel: () => void }) {
  const [preset, setPreset] = useState(provider ? "" : "claude");
  const first = PRESETS[0];
  const [name, setName] = useState(provider?.name ?? first.label.split(" ")[0]);
  const [kind, setKind] = useState<Kind>(provider?.kind ?? first.kind);
  const [url, setUrl] = useState(provider?.base_url ?? first.base_url);
  const [model, setModel] = useState(provider?.model ?? first.model);
  const [key, setKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [enabled, setEnabled] = useState(provider?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);

  const pick = (id: string) => {
    setPreset(id);
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    setKind(p.kind); setUrl(p.base_url); setModel(p.model);
    if (!name.trim() || PRESETS.some((x) => x.label.split(" ")[0] === name)) setName(p.label.split(" ")[0]);
  };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), kind, base_url: url.trim(), model: model.trim(), api_key: key.trim() || null, clear_key: clearKey, enabled };
      return provider ? put(`/ai/providers/${provider.id}`, body) : post("/ai/providers", body);
    },
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });
  const submit = () => {
    setError(null);
    if (!name.trim() || !url.trim() || !model.trim()) return setError("Fill in the name, address and model.");
    save.mutate();
  };
  return (
    <Modal visible size="medium" onDismiss={onCancel} header={provider ? "Edit provider" : "Add provider"}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={submit}>{provider ? "Save" : "Add provider"}</Button>
      </SpaceBetween></Box>}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SpaceBetween size="m">
          <ErrorAlert error={error} />
          {!provider && <FormField label="Provider"><Pick value={preset} onChange={pick} options={PRESETS.map((p) => ({ value: p.id, label: p.label }))} /></FormField>}
          <FormField label="Name"><Input value={name} onChange={(e) => setName(e.detail.value)} /></FormField>
          <FormField label="Address" description={kind === "anthropic" ? "Claude's API address." : "The server's OpenAI-style address, ending in /v1 for most. From Docker, a model on this computer is at host.docker.internal."}>
            <Input value={url} onChange={(e) => setUrl(e.detail.value)} inputMode="url" />
          </FormField>
          <FormField label="Model" description="The model's name as the provider calls it."><Input value={model} onChange={(e) => setModel(e.detail.value)} /></FormField>
          <FormField label="API key" description={provider?.has_key ? "A key is stored. Leave empty to keep it, or type a new one to replace it." : "Leave empty for a local model that needs none."}>
            <Input value={key} onChange={(e) => setKey(e.detail.value)} type="password" autoComplete="off" />
          </FormField>
          {provider?.has_key && <Checkbox checked={clearKey} onChange={(e) => setClearKey(e.detail.checked)}>Remove the stored key</Checkbox>}
          {provider && <Checkbox checked={enabled} onChange={(e) => setEnabled(e.detail.checked)}>Enabled</Checkbox>}
        </SpaceBetween>
      </form>
    </Modal>
  );
}
