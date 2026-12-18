import AppLayout, { type AppLayoutProps } from "@cloudscape-design/components/app-layout";
import Box from "@cloudscape-design/components/box";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Flashbar from "@cloudscape-design/components/flashbar";
import SideNavigation, { type SideNavigationProps } from "@cloudscape-design/components/side-navigation";
import TopNavigation from "@cloudscape-design/components/top-navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { post, put } from "../api/client";
import { useAiProviders } from "../api/queries";
import { AiPanelProvider, useAiPanel } from "../lib/aiPanel";
import { ChatPanel } from "./ChatPanel";
import { AssistantLauncher, FloatingAssistant } from "./FloatingAssistant";
import Button from "@cloudscape-design/components/button";
import type { Me } from "../api/types";
import { explain } from "../lib/errors";

const SECTIONS: { title: string; items: { to: string; label: string }[] }[] = [
  { title: "Money", items: [
    { to: "/", label: "Overview" },
    { to: "/transactions", label: "Transactions" },
    { to: "/accounts", label: "Accounts" },
    { to: "/budgets", label: "Budgets" },
    { to: "/trends", label: "Trends" },
    { to: "/reports", label: "Reports" },
  ] },
  { title: "Assistant", items: [
    { to: "/assistant", label: "Ask your data" },
  ] },
  { title: "Projects", items: [
    { to: "/projects", label: "Projects" },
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
    { to: "/ai", label: "AI settings" },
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

/** The assistant in a side panel on every page, for people who may use the AI and when a provider is set up. */
function AssistantDrawer({ me, children, pathname }: { me: Me; children: (d: { drawers?: AppLayoutProps.Drawer[]; activeDrawerId: string | null; onDrawerChange: AppLayoutProps["onDrawerChange"] }) => ReactNode; pathname: string }) {
  const allowed = me.permissions.includes("core:ai:use");
  const providers = useAiProviders(allowed);
  const ready = allowed && (providers.data ?? []).some((p) => p.enabled);
  const { open, setOpen, mode, setMode } = useAiPanel();
  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen(!open); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ready, open, setOpen]);
  const drawers: AppLayoutProps.Drawer[] | undefined = ready && mode === "docked" ? [{
    id: "assistant", resizable: true, defaultSize: 420,
    trigger: { iconName: "gen-ai" },
    ariaLabels: { drawerName: "Assistant", triggerButton: "Open the assistant (Ctrl or Cmd + K)", closeButton: "Close the assistant", resizeHandle: "Resize the assistant" },
    content: <Box padding="s"><SpaceBetween size="s"><Header variant="h2" description="Asks about this page, or prepares a change for you to confirm." actions={<Button onClick={() => setMode("floating")}>Float</Button>}>Assistant</Header><ChatPanel compact /></SpaceBetween></Box>,
  }] : undefined;
  void pathname;
  return <>{children({ drawers, activeDrawerId: ready && mode === "docked" && open ? "assistant" : null, onDrawerChange: (e) => setOpen(e.detail.activeDrawerId === "assistant") })}
    {ready && mode === "floating" && <><AssistantLauncher /><FloatingAssistant onDock={() => setMode("docked")} /></>}</>;
}

export function Layout({ me, children }: { me: Me; children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <AiPanelProvider pathname={pathname}>
      <LayoutInner me={me} pathname={pathname}>{children}</LayoutInner>
    </AiPanelProvider>
  );
}

function LayoutInner({ me, children, pathname }: { me: Me; children: ReactNode; pathname: string }) {
  const qc = useQueryClient();
  const nav = useNavigate();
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
      <AssistantDrawer me={me} pathname={pathname}>{(d) => (
      <AppLayout
        headerSelector="#top-nav"
        toolsHide
        drawers={d.drawers}
        activeDrawerId={d.activeDrawerId}
        onDrawerChange={d.onDrawerChange}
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
      )}</AssistantDrawer>
    </>
  );
}
