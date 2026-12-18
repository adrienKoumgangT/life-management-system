import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import FileUpload from "@cloudscape-design/components/file-upload";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { post } from "../api/client";
import type { ReceiptResult } from "../api/types";
import { uploadFile } from "../lib/upload";
import { AiProviderPick } from "./AiProviderPick";
import { ErrorAlert } from "./common";

/** Upload a receipt or invoice, let the model read it, then continue in the transaction form with the values filled in. */
export function ReceiptDialog({ onRead, onClose }: { onRead: (r: ReceiptResult, fileId: string) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<File[]>([]);
  const [provider, setProvider] = useState("");
  const read = useMutation({
    mutationFn: async () => {
      const file = picked[0];
      if (!file) throw new Error("Choose a file first.");
      const fileId = await uploadFile(file);
      const r = await post<ReceiptResult>("/ai/receipt", { file_id: fileId, provider_id: provider || null });
      return { r, fileId };
    },
    onSuccess: ({ r, fileId }) => onRead(r, fileId),
  });
  return (
    <Modal visible onDismiss={onClose} header="New transaction from a receipt"
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={picked.length === 0} loading={read.isPending} onClick={() => read.mutate()}>Read the receipt</Button>
      </SpaceBetween></Box>}>
      <SpaceBetween size="m">
        <Alert type="info">The file is stored with your other files and sent to your model provider to be read. You check and complete the transaction before it is saved; the receipt is attached to it.</Alert>
        <ErrorAlert error={read.error} />
        <AiProviderPick value={provider} onChange={setProvider} />
        <FileUpload
          value={picked}
          onChange={(e) => setPicked(e.detail.value.slice(-1))}
          accept="application/pdf,image/*"
          i18nStrings={{ uploadButtonText: () => "Choose receipt", dropzoneText: () => "Drop a receipt here", removeFileAriaLabel: () => "Remove file", limitShowFewer: "Show fewer", limitShowMore: "Show more", errorIconAriaLabel: "Error" }}
          constraintText="A photo, a screenshot or a PDF (PDFs need a provider that reads them, such as Claude). Up to 8 MB."
        />
      </SpaceBetween>
    </Modal>
  );
}
