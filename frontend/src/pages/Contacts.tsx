import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import Form from "@cloudscape-design/components/form";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import Toggle from "@cloudscape-design/components/toggle";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, patch, post } from "../api/client";
import { useAccounts, useContacts, usePayees } from "../api/queries";
import type { Contact, Me } from "../api/types";
import { ErrorAlert, Pick, RLink } from "../components/common";
import { postable } from "../lib/accounts";

interface Draft { name: string; kind: "person" | "organization"; email: string; phone: string; notes: string }
const empty: Draft = { name: "", kind: "person", email: "", phone: "", notes: "" };

export function ContactsPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const canContacts = me.permissions.includes("core:contact:write");
  const canPayees = me.permissions.includes("finance:transaction:write");
  const [showArchived, setShowArchived] = useState(false);
  const contacts = useContacts(showArchived);
  const payees = usePayees();
  const accounts = useAccounts();
  const [draft, setDraft] = useState<Draft>(empty);
  const [editing, setEditing] = useState<string | null>(null);
  const [payeeName, setPayeeName] = useState("");
  const [payeeAccount, setPayeeAccount] = useState("");
  const [payeeContact, setPayeeContact] = useState("");

  const refresh = () => { for (const k of ["contacts", "payees"]) qc.invalidateQueries({ queryKey: [k] }); };
  const save = useMutation({
    // The update replaces every field, so empty ones must be sent as null rather than "".
    mutationFn: () => {
      const body = { name: draft.name.trim(), kind: draft.kind, email: draft.email.trim() || null, phone: draft.phone.trim() || null, notes: draft.notes.trim() || null };
      return editing ? patch(`/contacts/${editing}`, body) : post("/contacts", body);
    },
    onSuccess: () => { setDraft(empty); setEditing(null); refresh(); },
  });
  const archive = useMutation({ mutationFn: (v: { id: string; archived: boolean }) => (v.archived ? del(`/contacts/${v.id}`) : post(`/contacts/${v.id}/restore`)), onSuccess: refresh });
  const addPayee = useMutation({
    mutationFn: () => post("/finance/payees", { name: payeeName.trim(), default_account_id: payeeAccount || null, contact_id: payeeContact || null }),
    onSuccess: () => { setPayeeName(""); setPayeeAccount(""); setPayeeContact(""); refresh(); },
  });

  const edit = (c: Contact) => { setEditing(c.id); setDraft({ name: c.name, kind: c.kind, email: c.email ?? "", phone: c.phone ?? "", notes: c.notes ?? "" }); save.reset(); };
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });

  return (
    <SpaceBetween size="l">
      <Header variant="h1" description="A person or organisation is who you send money to or receive it from. A payee is the name on the transaction (a shop, a landlord); it can suggest a category and be linked to a person.">People and payees</Header>
      <ErrorAlert error={contacts.error ?? payees.error} />

      <DataTable
        id="contacts"
        title="People and organisations"
        actions={<Toggle checked={showArchived} onChange={(e) => setShowArchived(e.detail.checked)}>Show archived</Toggle>}
        loading={contacts.isPending}
        items={contacts.data ?? []}
        trackBy="id"
        searchText={(c) => `${c.name} ${c.kind} ${c.email ?? ""} ${c.phone ?? ""} ${c.notes ?? ""}`}
        searchPlaceholder="Find a person or organisation"
        defaultSort={{ columnId: "name" }}
        emptyText="No one yet."
        columnDefinitions={[
          { id: "name", header: "Name", sortingField: "name", cell: (c) => (
            <div>
              <RLink to={`/contacts/${c.id}`}>{c.name}</RLink> <Badge>{c.kind === "person" ? "person" : "organisation"}</Badge>{c.archived_at && <> <Badge color="grey">archived</Badge></>}
              {c.notes && <Box color="text-body-secondary" fontSize="body-s">{c.notes}</Box>}
            </div>
          ) },
          { id: "contact", header: "Contact", cell: (c) => [c.email, c.phone].filter(Boolean).join(" · ") },
          { id: "tx", header: "Transactions", sortingField: "tx_count", cell: (c) => <span className="num">{c.tx_count > 0 ? <RLink to={`/transactions?contact=${c.id}`}>{c.tx_count}</RLink> : 0}</span> },
          { id: "act", header: "", cell: (c) => canContacts && (
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="inline-link" onClick={() => edit(c)}>Edit</Button>
              <Button variant="inline-link" onClick={() => archive.mutate({ id: c.id, archived: !c.archived_at })}>{c.archived_at ? "Restore" : "Archive"}</Button>
            </SpaceBetween>
          ) },
        ]}
      />
      <ErrorAlert error={archive.error} />

      {canContacts && (
        <form onSubmit={(e) => { e.preventDefault(); if (draft.name.trim()) save.mutate(); }}>
          <Container header={<Header variant="h2">{editing ? "Edit person or organisation" : "Add a person or organisation"}</Header>}>
            <Form actions={
              <SpaceBetween direction="horizontal" size="xs">
                {editing && <Button onClick={() => { setEditing(null); setDraft(empty); }}>Cancel</Button>}
                <Button variant="primary" formAction="submit" disabled={!draft.name.trim()} loading={save.isPending}>{editing ? "Save" : "Add"}</Button>
              </SpaceBetween>
            }>
              <SpaceBetween size="m">
                <ColumnLayout columns={3}>
                  <FormField label="Name"><Input value={draft.name} onChange={(e) => set({ name: e.detail.value })} /></FormField>
                  <FormField label="Type"><Pick value={draft.kind} onChange={(v) => set({ kind: v as Draft["kind"] })} options={[{ value: "person", label: "Person" }, { value: "organization", label: "Organisation" }]} /></FormField>
                  <FormField label="Email"><Input type="email" value={draft.email} onChange={(e) => set({ email: e.detail.value })} /></FormField>
                  <FormField label="Phone"><Input inputMode="tel" value={draft.phone} onChange={(e) => set({ phone: e.detail.value })} /></FormField>
                  <FormField label="Notes"><Input value={draft.notes} onChange={(e) => set({ notes: e.detail.value })} /></FormField>
                </ColumnLayout>
                <ErrorAlert error={save.error} />
              </SpaceBetween>
            </Form>
          </Container>
        </form>
      )}

      <DataTable
        id="payees"
        title="Payees"
        loading={payees.isPending}
        items={payees.data ?? []}
        trackBy="id"
        searchText={(p) => `${p.name} ${p.default_account_path ?? ""} ${p.contact_name ?? ""}`}
        searchPlaceholder="Find a payee"
        defaultSort={{ columnId: "name" }}
        emptyText="No payees yet."
        columnDefinitions={[
          { id: "name", header: "Payee", sortingField: "name", cell: (p) => p.name },
          { id: "cat", header: "Suggests category", sortingField: "default_account_path", cell: (p) => p.default_account_path ?? "" },
          { id: "person", header: "Linked person", sortingField: "contact_name", cell: (p) => p.contact_name ?? "" },
        ]}
      />
      {canPayees && (
        <form onSubmit={(e) => { e.preventDefault(); if (payeeName.trim()) addPayee.mutate(); }}>
          <Container header={<Header variant="h2">Add a payee</Header>}>
            <Form actions={<Button variant="primary" formAction="submit" disabled={!payeeName.trim()} loading={addPayee.isPending}>Add payee</Button>}>
              <SpaceBetween size="m">
                <ColumnLayout columns={3}>
                  <FormField label="Name"><Input value={payeeName} onChange={(e) => setPayeeName(e.detail.value)} /></FormField>
                  <FormField label="Default category">
                    <Pick value={payeeAccount} onChange={setPayeeAccount} empty="(none)" options={(accounts.data ?? []).filter((a) => postable(a) && a.kind === "expense").map((a) => ({ value: a.id, label: a.full_path }))} />
                  </FormField>
                  <FormField label="Linked person">
                    <Pick value={payeeContact} onChange={setPayeeContact} empty="(none)" options={(contacts.data ?? []).filter((c) => !c.archived_at).map((c) => ({ value: c.id, label: c.name }))} />
                  </FormField>
                </ColumnLayout>
                <ErrorAlert error={addPayee.error} />
              </SpaceBetween>
            </Form>
          </Container>
        </form>
      )}
    </SpaceBetween>
  );
}
