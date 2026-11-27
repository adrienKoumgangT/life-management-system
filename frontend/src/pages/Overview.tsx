import type { Me } from "../api/types";

export function Overview({ me }: { me: Me }) {
  const ws = me.workspaces.find((w) => w.id === me.current_workspace_id);
  const groups = new Map<string, string[]>();
  for (const p of me.permissions) {
    const [module, ...rest] = p.split(":");
    groups.set(module, [...(groups.get(module) ?? []), rest.join(":")]);
  }
  return (
    <>
      <h1>{ws?.name ?? "No workspace"}</h1>
      <p className="muted">
        {ws ? <>You are <strong>{ws.role}</strong> here, base currency {ws.base_currency}.</> : "You are not a member of any workspace."}
      </p>
      <section className="card">
        <h2>What you can do</h2>
        {[...groups].map(([module, perms]) => (
          <p key={module}><strong>{module}</strong> <span className="muted">{perms.join(", ")}</span></p>
        ))}
        {groups.size === 0 && <p className="muted">No permissions in this workspace.</p>}
      </section>
      <section className="card">
        <h2>Coming next</h2>
        <p className="muted">CSV import and the review inbox arrive with milestone M3. Until then, record transactions by hand: start on the Accounts page.</p>
      </section>
    </>
  );
}
