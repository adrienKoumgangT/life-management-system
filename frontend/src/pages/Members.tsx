import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { del, get, patch, post } from "../api/client";
import { ROLES, type Me, type Member } from "../api/types";

export function MembersPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const can = (p: string) => me.permissions.includes(p);
  const members = useQuery({ queryKey: ["members", me.current_workspace_id], queryFn: () => get<Member[]>("/workspaces/members") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["members"] });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");

  const add = useMutation({ mutationFn: () => post("/workspaces/members", { email, role }), onSuccess: () => { setEmail(""); refresh(); } });
  const setRoleFor = useMutation({ mutationFn: (v: { id: string; role: string }) => patch(`/workspaces/members/${v.id}`, { role: v.role }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => del(`/workspaces/members/${id}`), onSuccess: refresh });

  const submit = (e: FormEvent) => { e.preventDefault(); add.mutate(); };
  const err = add.error ?? setRoleFor.error ?? remove.error;

  return (
    <>
      <h1>Members</h1>
      {can("core:member:invite") && (
        <form className="card row" onSubmit={submit}>
          <label className="grow">Add an existing user by email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Role<select value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
          <button disabled={!email || add.isPending}>Add member</button>
        </form>
      )}
      {err && <p className="error">{err.message}</p>}
      <section className="card">
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th /></tr></thead>
          <tbody>
            {members.data?.map((m) => (
              <tr key={m.user_id}>
                <td>{m.display_name}</td>
                <td className="muted">{m.email}</td>
                <td>
                  {can("core:member:manage") ? (
                    <select value={m.role} onChange={(e) => setRoleFor.mutate({ id: m.user_id, role: e.target.value })}>
                      {ROLES.map((r) => <option key={r}>{r}</option>)}
                    </select>
                  ) : m.role}
                </td>
                <td className="end">
                  {can("core:member:manage") && <button className="ghost danger" onClick={() => confirm(`Remove ${m.email}?`) && remove.mutate(m.user_id)}>Remove</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
