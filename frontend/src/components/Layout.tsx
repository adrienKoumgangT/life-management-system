import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { post, put } from "../api/client";
import type { Me } from "../api/types";

const NAV = [
  { to: "/", label: "Overview", end: true },
  { to: "/trends", label: "Trends" },
  { to: "/transactions", label: "Transactions" },
  { to: "/import", label: "Import" },
  { to: "/accounts", label: "Accounts" },
  { to: "/reports", label: "Reports" },
  { to: "/rules", label: "Rules" },
  { to: "/contacts", label: "People" },
  { to: "/files", label: "Files" },
  { to: "/members", label: "Members" },
  { to: "/security", label: "Security" },
  { to: "/audit", label: "Audit log" },
];

export function Layout({ me, children }: { me: Me; children: ReactNode }) {
  const qc = useQueryClient();
  const switchWs = useMutation({
    mutationFn: (workspace_id: string) => put("/me/workspace", { workspace_id }),
    onSuccess: () => qc.invalidateQueries(),
  });
  const logout = useMutation({
    mutationFn: () => post("/auth/logout"),
    onSuccess: () => qc.clear(),
  });

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">Life</div>
        <label className="ws">
          Workspace
          <select value={me.current_workspace_id ?? ""} onChange={(e) => switchWs.mutate(e.target.value)}>
            {me.workspaces.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
        </label>
        <nav>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end}>{n.label}</NavLink>
          ))}
        </nav>
        <div className="grow" />
        <div className="who">
          <strong>{me.user.display_name}</strong>
          <span className="muted">{me.user.email}</span>
          <button className="ghost" onClick={() => logout.mutate()}>Sign out</button>
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
