import Button from "@cloudscape-design/components/button";
import Container from "@cloudscape-design/components/container";
import Form from "@cloudscape-design/components/form";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, get, patch, post } from "../api/client";
import { ROLES, type Me, type Member } from "../api/types";
import { ConfirmModal, ErrorAlert, Pick } from "../components/common";

const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: r }));

export function MembersPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const can = (p: string) => me.permissions.includes(p);
  const members = useQuery({ queryKey: ["members", me.current_workspace_id], queryFn: () => get<Member[]>("/workspaces/members") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["members"] });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [removing, setRemoving] = useState<Member | null>(null);

  const add = useMutation({ mutationFn: () => post("/workspaces/members", { email: email.trim(), role }), onSuccess: () => { setEmail(""); refresh(); } });
  const setRoleFor = useMutation({ mutationFn: (v: { id: string; role: string }) => patch(`/workspaces/members/${v.id}`, { role: v.role }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => del(`/workspaces/members/${id}`), onSuccess: () => { setRemoving(null); refresh(); }, onError: () => setRemoving(null) });

  const canManage = can("core:member:manage");

  return (
    <SpaceBetween size="l">
      <Header variant="h1">Members</Header>
      {can("core:member:invite") && (
        <form onSubmit={(e) => { e.preventDefault(); if (email.trim()) add.mutate(); }}>
          <Container header={<Header variant="h2">Add a member</Header>}>
            <Form actions={<Button variant="primary" formAction="submit" disabled={!email.trim()} loading={add.isPending}>Add member</Button>}>
              <SpaceBetween size="m" direction="horizontal">
                <FormField label="Email of an existing user"><Input type="email" value={email} onChange={(e) => setEmail(e.detail.value)} /></FormField>
                <FormField label="Role"><Pick value={role} onChange={setRole} options={ROLE_OPTIONS} /></FormField>
              </SpaceBetween>
            </Form>
          </Container>
        </form>
      )}
      <ErrorAlert error={add.error ?? setRoleFor.error ?? remove.error ?? members.error} />
      <DataTable
        id="members"
        title="People with access"
        loading={members.isPending}
        items={members.data ?? []}
        trackBy="user_id"
        searchText={(m) => `${m.display_name} ${m.email} ${m.role}`}
        searchPlaceholder="Find a member"
        defaultSort={{ columnId: "name" }}
        emptyText="No members"
        columnDefinitions={[
          { id: "name", header: "Name", sortingField: "display_name", cell: (m) => m.display_name },
          { id: "email", header: "Email", sortingField: "email", cell: (m) => m.email },
          { id: "role", header: "Role", sortingField: "role", cell: (m) => canManage
            ? <Pick value={m.role} ariaLabel={`Role of ${m.email}`} onChange={(r) => r !== m.role && setRoleFor.mutate({ id: m.user_id, role: r })} options={ROLE_OPTIONS} disabled={setRoleFor.isPending} />
            : m.role, minWidth: 160 },
          { id: "joined", header: "Joined", sortingField: "joined_at", cell: (m) => new Date(m.joined_at).toLocaleDateString() },
          { id: "act", header: "", cell: (m) => canManage && <Button variant="inline-link" onClick={() => setRemoving(m)}>Remove</Button> },
        ]}
      />
      {removing && (
        <ConfirmModal title="Remove member" confirmLabel="Remove" onDismiss={() => setRemoving(null)} onConfirm={() => remove.mutate(removing.user_id)}
          message={<>Remove <strong>{removing.email}</strong> from this workspace? They lose access immediately.</>} />
      )}
    </SpaceBetween>
  );
}
