import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import FileUpload from "@cloudscape-design/components/file-upload";
import FormField from "@cloudscape-design/components/form-field";
import Modal from "@cloudscape-design/components/modal";
import SegmentedControl from "@cloudscape-design/components/segmented-control";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Table from "@cloudscape-design/components/table";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, get, post } from "../api/client";
import type { Attachment, Tx } from "../api/types";
import { uploadFile } from "../lib/upload";
import { ErrorAlert } from "./common";

type Kind = Attachment["kind"];
const size = (n: number | null) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const KIND_LABEL: Record<Kind, string> = { receipt: "Receipt", invoice: "Invoice", other: "Other" };

/** Receipts and invoices of one transaction: list, download, upload and attach, detach. */
export function AttachmentsModal({ tx, canWrite, onClose }: { tx: Tx; canWrite: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const key = ["tx", "attachments", tx.id];
  const [picked, setPicked] = useState<File[]>([]);
  const [kind, setKind] = useState<Kind>("receipt");
  const list = useQuery({ queryKey: key, queryFn: () => get<Attachment[]>(`/finance/transactions/${tx.id}/attachments`) });

  const attach = useMutation({
    mutationFn: async () => {
      const file = picked[0];
      if (!file) return;
      const fileId = await uploadFile(file);
      await post(`/finance/transactions/${tx.id}/attachments`, { file_id: fileId, kind });
    },
    onSuccess: () => { setPicked([]); qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["files"] }); },
  });
  const detach = useMutation({
    mutationFn: (fileId: string) => del(`/finance/transactions/${tx.id}/attachments/${fileId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  const download = useMutation({
    mutationFn: async (id: string) => { window.location.assign((await get<{ url: string }>(`/files/${id}/download-url`)).url); },
  });

  return (
    <Modal visible size="large" onDismiss={onClose} header={`Receipts and invoices: ${tx.description}`}
      footer={<Box float="right"><Button variant="primary" onClick={onClose}>Close</Button></Box>}>
      <SpaceBetween size="m">
        <ErrorAlert error={list.error ?? attach.error ?? detach.error ?? download.error} />
        <Table
          variant="embedded"
          loading={list.isPending}
          items={list.data ?? []}
          trackBy="file_id"
          empty={<Box color="text-body-secondary" textAlign="center">Nothing attached yet.</Box>}
          columnDefinitions={[
            { id: "name", header: "File", cell: (a) => a.original_name ?? "(unnamed)" },
            { id: "kind", header: "Type", cell: (a) => KIND_LABEL[a.kind], width: 110 },
            { id: "size", header: "Size", cell: (a) => size(a.size_bytes), width: 90 },
            { id: "act", header: "", width: 170, cell: (a) => (
              <SpaceBetween direction="horizontal" size="xs">
                <Button variant="inline-link" onClick={() => download.mutate(a.file_id)}>Download</Button>
                {canWrite && <Button variant="inline-link" onClick={() => detach.mutate(a.file_id)}>Remove</Button>}
              </SpaceBetween>
            ) },
          ]}
        />
        {canWrite && (
          <SpaceBetween size="s">
            <FormField label="Type"><SegmentedControl selectedId={kind} onChange={(e) => setKind(e.detail.selectedId as Kind)} options={[{ id: "receipt", text: "Receipt" }, { id: "invoice", text: "Invoice" }, { id: "other", text: "Other" }]} /></FormField>
            <FileUpload
              value={picked}
              onChange={(e) => setPicked(e.detail.value.slice(-1))}
              accept="application/pdf,image/*"
              i18nStrings={{ uploadButtonText: () => "Choose file", dropzoneText: () => "Drop file to upload", removeFileAriaLabel: () => "Remove file", limitShowFewer: "Show fewer", limitShowMore: "Show more", errorIconAriaLabel: "Error" }}
              constraintText="A PDF or an image. Uploaded straight to storage."
            />
            <div><Button variant="primary" disabled={picked.length === 0} loading={attach.isPending} onClick={() => attach.mutate()}>Upload and attach</Button></div>
          </SpaceBetween>
        )}
      </SpaceBetween>
    </Modal>
  );
}
