import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import { colorBackgroundContainerContent, colorBorderDividerDefault } from "@cloudscape-design/design-tokens";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAiPanel, type Geom } from "../lib/aiPanel";
import { ChatPanel } from "./ChatPanel";

const MIN_W = 320;
const MIN_H = 320;
const MARGIN = 16;
const PHONE = 700;
// Below Cloudscape's dialogs (so a form that is open always wins) but above the page.
const Z = 1500;

const clamp = (g: Geom): Geom => {
  const w = Math.min(Math.max(g.w, MIN_W), Math.max(MIN_W, window.innerWidth - 2 * MARGIN));
  const h = Math.min(Math.max(g.h, MIN_H), Math.max(MIN_H, window.innerHeight - 2 * MARGIN));
  return { w, h, x: Math.min(Math.max(g.x, 0), Math.max(0, window.innerWidth - w)), y: Math.min(Math.max(g.y, 0), Math.max(0, window.innerHeight - h)) };
};
const initial = (): Geom => clamp({ w: 400, h: 560, x: window.innerWidth - 400 - 24, y: window.innerHeight - 560 - 24 });

/** The assistant as a floating window: drag it by its title, resize it from the corner, dock it to the side, close it with Esc. */
export function FloatingAssistant({ onDock }: { onDock: () => void }) {
  const { open, setOpen, geom, setGeom } = useAiPanel();
  const [g, setG] = useState<Geom>(() => (geom ? clamp(geom) : initial()));
  const [phone, setPhone] = useState(window.innerWidth < PHONE);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  useEffect(() => {
    const onResize = () => { setPhone(window.innerWidth < PHONE); setG((cur) => clamp(cur)); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Remember the size after the user resizes with the corner handle.
  useEffect(() => {
    const el = box.current;
    if (!el || phone || !open) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setG((cur) => (Math.abs(cur.w - r.width) > 2 || Math.abs(cur.h - r.height) > 2 ? { ...cur, w: r.width, h: r.height } : cur));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [phone, open]);

  // Escape closes the window from anywhere on the page, unless a dialog (an open form) is on top: then Escape belongs to that dialog.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[role=dialog][aria-modal=true]")) return;
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  const save = useCallback(() => setGeom(g), [g, setGeom]);
  useEffect(() => { if (open && !phone) { const t = setTimeout(save, 400); return () => clearTimeout(t); } }, [g, open, phone, save]);

  if (!open) return null;

  const onDown = (e: React.PointerEvent) => {
    if (phone || (e.target as HTMLElement).closest("button")) return;
    drag.current = { dx: e.clientX - g.x, dy: e.clientY - g.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    setG((cur) => clamp({ ...cur, x: e.clientX - drag.current!.dx, y: e.clientY - drag.current!.dy }));
  };
  const onUp = () => { drag.current = null; };

  const style: React.CSSProperties = phone
    ? { position: "fixed", inset: 0, zIndex: Z }
    : { position: "fixed", left: g.x, top: g.y, width: g.w, height: g.h, minWidth: MIN_W, minHeight: MIN_H, maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100vh - 16px)", resize: "both", zIndex: Z };

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-label="Assistant"
      style={{
        ...style, boxSizing: "border-box", display: "flex", flexDirection: "column", overflow: "hidden", background: colorBackgroundContainerContent,
        border: `1px solid ${colorBorderDividerDefault}`, borderRadius: phone ? 0 : 12, boxShadow: "0 8px 32px rgba(0,0,0,.45)",
      }}
    >
      <div
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 8px 8px 16px", cursor: phone ? "default" : "move", touchAction: "none", borderBottom: `1px solid ${colorBorderDividerDefault}`, userSelect: "none" }}
      >
        <Box variant="h3" padding="n">Assistant</Box>
        <div style={{ display: "flex", gap: 4 }}>
          {!phone && <Button variant="icon" iconName="view-vertical" ariaLabel="Dock to the side" onClick={onDock} />}
          <Button variant="icon" iconName="close" ariaLabel="Close the assistant" onClick={() => setOpen(false)} />
        </div>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12 }}>
        <ChatPanel compact focusInput />
      </div>
    </div>
  );
}

/** The round button that opens the floating assistant. */
export function AssistantLauncher() {
  const { open, setOpen } = useAiPanel();
  if (open) return null;
  return (
    <div style={{ position: "fixed", right: 24, bottom: 24, zIndex: Z }}>
      <Button variant="primary" iconName="gen-ai" ariaLabel="Open the assistant (Ctrl or Cmd + K)" onClick={() => setOpen(true)}>Assistant</Button>
    </div>
  );
}
