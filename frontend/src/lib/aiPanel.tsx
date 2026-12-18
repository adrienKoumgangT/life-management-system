import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type ActionStatus = "pending" | "running" | "done" | "dismissed" | "error";
/** A change the assistant prepared. Nothing happens until the user confirms; then the browser calls the normal endpoint. */
export interface ActionCard {
  id: string; type: string; title: string; summary: string; method: "POST" | "PUT" | "PATCH" | "DELETE"; path: string; body: unknown;
  idempotent?: boolean; invalidate: string[]; status: ActionStatus; error?: string;
}
export interface Turn { role: "user" | "assistant"; content: string; tools?: string[]; model?: string; actions?: ActionCard[]; /** Short follow-up replies shown as buttons under the latest answer. */ suggestions?: string[] }
/** Where the user is. Only this label (and an id) goes to the model, never what the page shows. */
export interface PageCtx { kind: string; label: string; id?: string }

export type PanelMode = "floating" | "docked";
export interface Geom { x: number; y: number; w: number; h: number }

interface Ctx {
  mode: PanelMode;
  setMode: (m: PanelMode) => void;
  geom: Geom | null;
  setGeom: (g: Geom) => void;
  turns: Turn[];
  setTurns: (f: (t: Turn[]) => Turn[]) => void;
  clear: () => void;
  page: PageCtx;
  setPage: (p: PageCtx | null) => void;
  open: boolean;
  setOpen: (o: boolean) => void;
  provider: string;
  setProvider: (id: string) => void;
}

const KEY = "life.ai.chat";
const MODE_KEY = "life.ai.mode";
const GEOM_KEY = "life.ai.geom";

function loadMode(): PanelMode {
  try { return localStorage.getItem(MODE_KEY) === "docked" ? "docked" : "floating"; } catch { return "floating"; }
}
function loadGeom(): Geom | null {
  try {
    const g = JSON.parse(localStorage.getItem(GEOM_KEY) ?? "null") as Geom | null;
    return g && [g.x, g.y, g.w, g.h].every(Number.isFinite) ? g : null;
  } catch { return null; }
}
const AiCtx = createContext<Ctx | null>(null);

const FALLBACK: Record<string, PageCtx> = {
  "": { kind: "overview", label: "Overview" }, transactions: { kind: "transactions", label: "Transactions" }, accounts: { kind: "accounts", label: "Accounts" },
  budgets: { kind: "budgets", label: "Budgets" }, projects: { kind: "projects", label: "Projects" }, import: { kind: "import", label: "Import statements" },
  trends: { kind: "trends", label: "Trends" }, reports: { kind: "reports", label: "Reports" },
};

function load(): Turn[] {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as Turn[]; } catch { return []; }
}

/** Chat state shared by the side panel and the Assistant page; kept in the tab's session so it survives navigation. */
export function AiPanelProvider({ pathname, children }: { pathname: string; children: ReactNode }) {
  const [turns, setTurnsState] = useState<Turn[]>(load);
  const [explicit, setPage] = useState<PageCtx | null>(null);
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState("");
  const [mode, setModeState] = useState<PanelMode>(loadMode);
  const [geom, setGeomState] = useState<Geom | null>(loadGeom);
  const setMode = useCallback((m: PanelMode) => { setModeState(m); try { localStorage.setItem(MODE_KEY, m); } catch { /* not remembered */ } }, []);
  const setGeom = useCallback((g: Geom) => { setGeomState(g); try { localStorage.setItem(GEOM_KEY, JSON.stringify(g)); } catch { /* not remembered */ } }, []);

  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(turns.slice(-40))); } catch { /* storage full or blocked: keep working in memory */ } }, [turns]);

  const value = useMemo<Ctx>(() => ({
    turns, setTurns: (f) => setTurnsState(f), clear: () => setTurnsState([]),
    page: explicit ?? FALLBACK[pathname.split("/")[1] ?? ""] ?? { kind: "other", label: "the app" },
    setPage, open, setOpen, provider, setProvider, mode, setMode, geom, setGeom,
  }), [turns, explicit, pathname, open, provider, mode, setMode, geom, setGeom]);
  return <AiCtx.Provider value={value}>{children}</AiCtx.Provider>;
}

export function useAiPanel(): Ctx {
  const c = useContext(AiCtx);
  if (!c) throw new Error("AiPanelProvider is missing");
  return c;
}

/** A page tells the assistant what it shows, for example `useAiPage("project", project.name, project.id)`. */
export function useAiPage(kind: string, label: string | undefined, id?: string) {
  const { setPage } = useAiPanel();
  useEffect(() => {
    if (!label) return;
    setPage({ kind, label, id });
    return () => setPage(null);
  }, [kind, label, id, setPage]);
}
