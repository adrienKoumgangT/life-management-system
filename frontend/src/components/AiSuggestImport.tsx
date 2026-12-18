import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Table from "@cloudscape-design/components/table";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { patch, post } from "../api/client";
import type { AiSuggestion, StagedRow } from "../api/types";
import { fmt } from "../lib/money";
import { AiProviderPick } from "./AiProviderPick";
import { ErrorAlert } from "./common";

interface Props { batchId: string; rows: StagedRow[]; onApplied: (n: number) => void; onClose: () => void }

/** Asks the model for a category per uncategorised line, lets you review, then applies the chosen ones. */
export function AiSuggestImport({ batchId, rows, onApplied, onClose }: Props) {
  const [provider, setProvider] = useState("");
  const [picked, setPicked] = useState<AiSuggestion[]>([]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ask = useMutation({
    mutationFn: () => post<{ suggestions: AiSuggestion[]; model: string | null }>(`/ai/imports/${batchId}/suggest`, { provider_id: provider || null }),
    onSuccess: (r) => setPicked(r.suggestions.filter((s) => s.confidence >= 0.6)),
  });
  const apply = useMutation({
    mutationFn: async () => {
      await Promise.all(picked.map((s) => patch(`/finance/imports/${batchId}/rows/${s.row_id}`, { patch: { category_account_id: s.category_id, decision: "create" } })));
      return picked.length;
    },
    onSuccess: onApplied,
  });
  const list = ask.data?.suggestions ?? [];

  return (
    <Modal visible size="large" onDismiss={onClose} header="Suggest categories with AI"
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onClose}>Close</Button>
        {ask.data && <Button variant="primary" disabled={picked.length === 0} loading={apply.isPending} onClick={() => apply.mutate()}>Apply {picked.length} suggestion{picked.length === 1 ? "" : "s"}</Button>}
      </SpaceBetween></Box>}>
      <SpaceBetween size="m">
        <Alert type="info">
          Sends the date, description and amount of up to 80 uncategorised lines, and the names of your categories, to your model provider. Nothing is saved until you apply.
        </Alert>
        <ErrorAlert error={ask.error ?? apply.error} />
        <AiProviderPick value={provider} onChange={setProvider} />
        {!ask.data && <div><Button variant="primary" loading={ask.isPending} onClick={() => ask.mutate()}>Ask the AI</Button></div>}
        {ask.data && (
          <Table
            variant="embedded"
            items={list}
            trackBy="row_id"
            selectionType="multi"
            selectedItems={picked}
            onSelectionChange={(e) => setPicked(e.detail.selectedItems)}
            ariaLabels={{ selectionGroupLabel: "Suggestions", allItemsSelectionLabel: () => "select all", itemSelectionLabel: (_, s) => `select ${s.category_path}` }}
            empty={<Box color="text-body-secondary" textAlign="center">No suggestions: every line already has a category, or the model was not sure.</Box>}
            header={ask.data.model ? <Box color="text-body-secondary">Answered by {ask.data.model}. Review before applying; confident suggestions are ticked.</Box> : undefined}
            columnDefinitions={[
              { id: "date", header: "Date", cell: (s) => byId.get(s.row_id)?.booking_date ?? "", width: 110 },
              { id: "desc", header: "Description", cell: (s) => byId.get(s.row_id)?.description ?? "" },
              { id: "amount", header: "Amount", cell: (s) => { const r = byId.get(s.row_id); return r ? fmt(r.amount_minor, r.currency) : ""; }, width: 110 },
              { id: "cat", header: "Suggested category", cell: (s) => s.category_path },
              { id: "conf", header: "Sure", cell: (s) => `${Math.round(s.confidence * 100)}%`, width: 70 },
            ]}
          />
        )}
      </SpaceBetween>
    </Modal>
  );
}
