import Button from "@cloudscape-design/components/button";
import FileUpload from "@cloudscape-design/components/file-upload";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { get } from "../api/client";
import type { FileRow } from "../api/types";
import { ErrorAlert } from "../components/common";
import { uploadFile } from "../lib/upload";

const size = (n: number | null) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export function FilesPage() {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<File[]>([]);
  const files = useQuery({ queryKey: ["files"], queryFn: () => get<FileRow[]>("/files") });

  const upload = useMutation({
    mutationFn: (file: File) => uploadFile(file),
    onSuccess: () => { setPicked([]); qc.invalidateQueries({ queryKey: ["files"] }); },
  });

  const download = useMutation({
    mutationFn: async (id: string) => {
      const r = await get<{ url: string }>(`/files/${id}/download-url`);
      window.location.assign(r.url);
    },
  });

  return (
    <SpaceBetween size="l">
      <Header variant="h1">Files</Header>
      <SpaceBetween size="s">
        <FileUpload
          value={picked}
          onChange={(e) => setPicked(e.detail.value)}
          i18nStrings={{ uploadButtonText: (multiple) => (multiple ? "Choose files" : "Choose file"), dropzoneText: () => "Drop file to upload", removeFileAriaLabel: (i) => `Remove file ${i + 1}`, limitShowFewer: "Show fewer", limitShowMore: "Show more", errorIconAriaLabel: "Error" }}
          constraintText="Uploaded straight to storage."
          showFileLastModified
        />
        <div>
          <Button variant="primary" disabled={picked.length === 0} loading={upload.isPending} onClick={() => picked[0] && upload.mutate(picked[0])}>Upload</Button>
        </div>
        <ErrorAlert error={upload.error} />
        <ErrorAlert error={download.error} />
      </SpaceBetween>
      <DataTable
        id="files"
        title="Stored files"
        loading={files.isPending}
        items={files.data ?? []}
        trackBy="id"
        searchText={(f) => `${f.original_name ?? ""} ${f.mime_type}`}
        searchPlaceholder="Find a file"
        defaultSort={{ columnId: "added", descending: true }}
        emptyText="No files yet. Choose a file above to upload it to storage."
        columnDefinitions={[
          { id: "name", header: "Name", sortingField: "original_name", cell: (f) => f.original_name ?? "(unnamed)" },
          { id: "type", header: "Type", sortingField: "mime_type", cell: (f) => f.mime_type },
          { id: "size", header: "Size", sortingField: "size_bytes", cell: (f) => size(f.size_bytes) },
          { id: "added", header: "Added", sortingField: "created_at", cell: (f) => new Date(f.created_at).toLocaleString() },
          { id: "act", header: "", cell: (f) => <Button variant="inline-link" disabled={f.status !== "ready"} onClick={() => download.mutate(f.id)}>Download</Button> },
        ]}
      />
    </SpaceBetween>
  );
}
