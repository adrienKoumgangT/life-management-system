import AppLayout from "@cloudscape-design/components/app-layout";
import Flashbar from "@cloudscape-design/components/flashbar";
import SideNavigation, { type SideNavigationProps } from "@cloudscape-design/components/side-navigation";
import TopNavigation from "@cloudscape-design/components/top-navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { post, put } from "../api/client";
import type { Me } from "../api/types";
import { explain } from "../lib/errors";

const SECTIONS: { title: string; items: { to: string; label: string }[] }[] = [
  { title: "Money", items: [
    { to: "/", label: "Overview" },
    { to: "/transactions", label: "Transactions" },
    { to: "/accounts", label: "Accounts" },
    { to: "/trends", label: "Trends" },
    { to: "/reports", label: "Reports" },
  ] },
  { title: "Import", items: [
    { to: "/import", label: "Import statements" },
    { to: "/rules", label: "Categorisation rules" },
  ] },
  { title: "Data", items: [
    { to: "/contacts", label: "People and payees" },
    { to: "/files", label: "Files" },
  ] },
  { title: "Administration", items: [
    { to: "/members", label: "Members" },
    { to: "/security", label: "Security" },
    { to: "/audit", label: "Audit log" },
  ] },
];

// Detail pages belong to a section of the navigation.
const PARENT: Record<string, string> = { "/categories": "/trends" };
const ALL = SECTIONS.flatMap((s) => s.items.map((i) => i.to));

function activeHref(pathname: string): string {
  const first = "/" + (pathname.split("/")[1] ?? "");
  const section = PARENT[first] ?? first;
  return ALL.includes(section) ? section : "/";
}

export function Layout({ me, children }: { me: Me; children: ReactNode }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [dismissed, setDismissed] = useState(false);

  const switchWs = useMutation({
    mutationFn: (workspace_id: string) => put("/me/workspace", { workspace_id }),
    onMutate: () => setDismissed(false),
    onSuccess: () => qc.invalidateQueries(),
  });
  const logout = useMutation({
    mutationFn: () => post("/auth/logout"),
    onSuccess: () => {
      // Drop everything that belonged to this user, then re-ask who we are: the 401 shows the sign-in page.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      qc.invalidateQueries({ queryKey: ["me"] });
    },
  });

  const items: SideNavigationProps.Item[] = SECTIONS.map((s) => ({
    type: "section-group", title: s.title, items: s.items.map((i) => ({ type: "link", text: i.label, href: i.to })),
  }));
  const ws = me.workspaces.find((w) => w.id === me.current_workspace_id);
  const error = switchWs.error ?? logout.error;

  return (
    <>
      <div id="top-nav">
        <TopNavigation
          identity={{ href: "/", title: "Life", onFollow: (e) => { e.preventDefault(); nav("/"); } }}
          utilities={[
            {
              type: "menu-dropdown",
              text: ws ? ws.name : "No workspace",
              description: ws ? `${ws.role} · ${ws.base_currency}` : undefined,
              iconName: "folder",
              items: me.workspaces.map((w) => ({ id: w.id, text: w.name, description: w.role, disabled: w.id === me.current_workspace_id })),
              onItemClick: (e) => switchWs.mutate(e.detail.id),
            },
            {
              type: "menu-dropdown",
              text: me.user.display_name,
              description: me.user.email,
              iconName: "user-profile",
              items: [{ id: "security", text: "Security" }, { id: "logout", text: "Sign out" }],
              onItemClick: (e) => (e.detail.id === "logout" ? logout.mutate() : nav("/security")),
            },
          ]}
        />
      </div>
      <AppLayout
        headerSelector="#top-nav"
        toolsHide
        navigation={
          <SideNavigation
            activeHref={activeHref(pathname)}
            items={items}
            onFollow={(e) => {
              if (e.detail.external) return;
              e.preventDefault();
              nav(e.detail.href);
            }}
          />
        }
        notifications={error && !dismissed ? (
          <Flashbar items={[{ type: "error", dismissible: true, onDismiss: () => setDismissed(true), content: explain(error), id: "layout-error" }]} />
        ) : undefined}
        content={children}
      />
    </>
  );
}
