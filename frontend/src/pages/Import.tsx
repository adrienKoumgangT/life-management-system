import Badge from "@cloudscape-design/components/badge";
import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Checkbox from "@cloudscape-design/components/checkbox";
import Container from "@cloudscape-design/components/container";
import ExpandableSection from "@cloudscape-design/components/expandable-section";
import FileUpload from "@cloudscape-design/components/file-upload";
import Form from "@cloudscape-design/components/form";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { get, post } from "../api/client";
import { useAccounts } from "../api/queries";
import type { ImportBatch, Me } from "../api/types";
import { ErrorAlert, Pick, RLink } from "../components/common";
import { postable } from "../lib/accounts";
import { uploadFile } from "../lib/upload";

const STATUS: Record<ImportBatch["status"], { label: string; color: "blue" | "green" | "grey" | "red" }> = {
  review: { label: "In review", color: "blue" }, committed: { label: "Committed", color: "green" },
  rolled_back: { label: "Rolled back", color: "red" }, discarded: { label: "Discarded", color: "grey" },
};

function formatOf(file: File): string {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return ext === "ofx" || ext === "qfx" ? "ofx" : ext === "qif" ? "qif" : ext === "pdf" ? "pdf" : "csv";
}

export function ImportPage({ me }: { me: Me }) {
  const nav = useNavigate();
  const accounts = useAccounts();
  const batches = useQuery({ queryKey: ["imports"], queryFn: () => get<ImportBatch[]>("/finance/imports") });
  const canRun = me.permissions.includes("finance:import:run");
  const [accountId, setAccountId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [delimiter, setDelimiter] = useState("");
  const [decimal, setDecimal] = useState("auto");
  const [dateFormat, setDateFormat] = useState("");
  const [invert, setInvert] = useState(false);
  const file = files[0] ?? null;
  const isPdf = !!file && formatOf(file) === "pdf";

  const start = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose a file");
      const fileId = await uploadFile(file);
      const options: Record<string, unknown> = {};
      if (delimiter) options.delimiter = delimiter[0];
      if (decimal !== "auto") options.decimal = decimal;
      if (dateFormat.trim()) options.date_format = dateFormat.trim();
      if (invert) options.invert_sign = true;
      return post<{ id: string }>("/finance/imports", { file_id: fileId, account_id: accountId, format: formatOf(file), options });
    },
    onSuccess: (r) => nav(`/import/${r.id}`),
  });
  const statementAccounts = (accounts.data ?? []).filter((a) => postable(a) && (a.kind === "asset" || a.kind === "liability"));

  return (
    <SpaceBetween size="l">
      <Header variant="h1" description="Bring in a bank statement (CSV, OFX, QIF, or the PDF estratto conto of Intesa Sanpaolo). Nothing is written to your ledger until you have reviewed it and pressed Commit."
        actions={<RLink to="/rules">Categorisation rules</RLink>}>Import statements</Header>

      {canRun && (
        <form onSubmit={(e) => { e.preventDefault(); if (file && accountId) start.mutate(); }}>
          <Container header={<Header variant="h2">New import</Header>}>
            <Form actions={<Button variant="primary" formAction="submit" disabled={!file || !accountId} loading={start.isPending}>{start.isPending ? "Reading…" : "Read statement"}</Button>}>
              <SpaceBetween size="m">
                <FormField label="Account the statement belongs to">
                  <Pick value={accountId} onChange={setAccountId} options={statementAccounts.map((a) => ({ value: a.id, label: a.full_path }))} />
                </FormField>
                <FormField label="Statement file">
                  <FileUpload
                    value={files}
                    onChange={(e) => setFiles(e.detail.value.slice(0, 1))}
                    accept=".csv,.ofx,.qfx,.qif,.txt,.pdf"
                    i18nStrings={{ uploadButtonText: () => "Choose file", dropzoneText: () => "Drop the statement here", removeFileAriaLabel: (i) => `Remove file ${i + 1}`, limitShowFewer: "Show fewer", limitShowMore: "Show more", errorIconAriaLabel: "Error" }}
                  />
                </FormField>
                {isPdf && (
                  <Alert type="info" header="PDF statement">
                    The PDF is read as an Intesa Sanpaolo <em>estratto conto</em>. The lines are checked against the totals and balances printed on the statement, and the review page tells you whether they match.
                    The PDF needs a text layer (a bank download has one; a phone photo does not).
                  </Alert>
                )}
                {!isPdf && <ExpandableSection headerText="File settings (only needed if the preview looks wrong)">
                  <SpaceBetween size="m">
                    <ColumnLayout columns={4}>
                      <FormField label="Delimiter"><Input value={delimiter} placeholder="auto" onChange={(e) => setDelimiter(e.detail.value.slice(0, 1))} /></FormField>
                      <FormField label="Decimal separator">
                        <Pick value={decimal} onChange={setDecimal} options={[{ value: "auto", label: "Detect" }, { value: "dot", label: "Dot (1,234.56)" }, { value: "comma", label: "Comma (1.234,56)" }]} />
                      </FormField>
                      <FormField label="Date format"><Input value={dateFormat} placeholder="%d.%m.%Y" onChange={(e) => setDateFormat(e.detail.value)} /></FormField>
                      <FormField label="Signs"><Checkbox checked={invert} onChange={(e) => setInvert(e.detail.checked)}>Flip signs</Checkbox></FormField>
                    </ColumnLayout>
                    <Box color="text-body-secondary" fontSize="body-s">Columns are found by name (data_operazione, data_valuta, descrizione, addebiti, accrediti, or date, description, amount…). Statements with separate debit and credit columns, like the Intesa Sanpaolo export, work as they are.</Box>
                  </SpaceBetween>
                </ExpandableSection>}
                <ErrorAlert error={start.error} />
              </SpaceBetween>
            </Form>
          </Container>
        </form>
      )}

      <ErrorAlert error={batches.error} />
      <DataTable
        id="imports"
        title="Imports"
        loading={batches.isPending}
        items={batches.data ?? []}
        trackBy="id"
        searchText={(b) => `${b.filename ?? ""} ${b.account_path} ${STATUS[b.status].label} ${b.format}`}
        searchPlaceholder="Find an import"
        defaultSort={{ columnId: "when", descending: true }}
        emptyText="Nothing imported yet."
        columnDefinitions={[
          { id: "when", header: "When", sortingField: "created_at", cell: (b) => new Date(b.created_at).toLocaleString() },
          { id: "file", header: "File", sortingField: "filename", cell: (b) => <span>{b.filename ?? "(file)"} <Badge>{b.format}</Badge></span> },
          { id: "acc", header: "Account", sortingField: "account_path", cell: (b) => b.account_path },
          { id: "status", header: "Status", sortingField: "status", cell: (b) => <Badge color={STATUS[b.status].color}>{STATUS[b.status].label}</Badge> },
          { id: "rows", header: "Rows", cell: (b) => b.status === "committed"
            ? `${b.created_tx} created, ${b.link_count} linked`
            : `${b.row_count - b.exact_count - b.possible_count} new, ${b.possible_count} matches, ${b.exact_count} duplicates` },
          { id: "act", header: "", cell: (b) => <RLink to={`/import/${b.id}`}>{b.status === "review" ? "Review" : "Open"}</RLink> },
        ]}
      />
    </SpaceBetween>
  );
}
