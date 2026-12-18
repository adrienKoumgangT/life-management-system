import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import FormField from "@cloudscape-design/components/form-field";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, get, put } from "../api/client";
import { useContacts } from "../api/queries";
import type { Person } from "../api/types";
import { explain } from "../lib/errors";
import { ErrorAlert, Pick, RLink } from "./common";
import { DataTable } from "./DataTable";

/** People (contacts) involved in the project, each with a role. */
export function ProjectPeople({ projectId, canWrite }: { projectId: string; canWrite: boolean }) {
  const qc = useQueryClient();
  const people = useQuery({ queryKey: ["projects", "people", projectId], queryFn: () => get<Person[]>(`/projects/${projectId}/people`) });
  const [dialog, setDialog] = useState<{ person?: Person } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["projects"] });
  const remove = useMutation({ mutationFn: (p: Person) => del(`/projects/${projectId}/people/${p.contact_id}`), onSuccess: refresh });

  return (
    <SpaceBetween size="m">
      <ErrorAlert error={people.error ?? remove.error} />
      <DataTable
        id="project-people"
        title="People"
        description="Contacts involved in this project. Manage contacts on the People and payees page."
        loading={people.isPending}
        items={people.data ?? []}
        trackBy="contact_id"
        paginate={false}
        searchText={(p) => `${p.name} ${p.role ?? ""}`}
        emptyText="Nobody yet."
        actions={canWrite && <Button onClick={() => setDialog({})}>Add person</Button>}
        columnDefinitions={[
          { id: "name", header: "Name", sortingField: "name", cell: (p) => <RLink to={`/contacts/${p.contact_id}`}>{p.name}</RLink> },
          { id: "role", header: "Role", sortingField: "role", cell: (p) => p.role ?? "–" },
          { id: "email", header: "Email", cell: (p) => p.email ?? "–" },
          { id: "phone", header: "Phone", cell: (p) => p.phone ?? "–" },
          ...(canWrite ? [{ id: "act", header: "", width: 130, cell: (p: Person) => (
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="inline-link" onClick={() => setDialog({ person: p })}>Role</Button>
              <Button variant="inline-link" onClick={() => remove.mutate(p)}>Remove</Button>
            </SpaceBetween>
          ) }] : []),
        ]}
      />
      {dialog && <PersonDialog projectId={projectId} person={dialog.person} existing={(people.data ?? []).map((p) => p.contact_id)} onCancel={() => setDialog(null)} onSaved={() => { setDialog(null); refresh(); }} />}
    </SpaceBetween>
  );
}

function PersonDialog({ projectId, person, existing, onSaved, onCancel }: { projectId: string; person?: Person; existing: string[]; onSaved: () => void; onCancel: () => void }) {
  const contacts = useContacts();
  const [contact, setContact] = useState(person?.contact_id ?? "");
  const [role, setRole] = useState(person?.role ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => put(`/projects/${projectId}/people/${contact}`, { role: role.trim() || null }),
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });
  const options = (contacts.data ?? []).filter((c) => person || !existing.includes(c.id)).map((c) => ({ value: c.id, label: c.name }));
  return (
    <Modal visible onDismiss={onCancel} header={person ? `Role of ${person.name}` : "Add a person"}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={() => { setError(null); if (!contact) return setError("Choose a contact."); save.mutate(); }}>{person ? "Save" : "Add"}</Button>
      </SpaceBetween></Box>}>
      <SpaceBetween size="m">
        <ErrorAlert error={error} />
        {!person && <FormField label="Contact" description="No one in the list? Create them on the People and payees page first."><Pick value={contact} onChange={setContact} options={options} placeholder="Choose a contact" /></FormField>}
        <FormField label="Role" constraintText="For example Driver, Architect, Helper. Optional."><Input value={role} onChange={(e) => setRole(e.detail.value)} autoFocus /></FormField>
      </SpaceBetween>
    </Modal>
  );
}
