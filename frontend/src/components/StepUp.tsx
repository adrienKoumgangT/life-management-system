import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { post, setStepUpHandler } from "../api/client";

const Ctx = createContext<() => Promise<void>>(() => Promise.resolve());
export const useStepUp = () => useContext(Ctx);

/** Registers a global handler: any API call that answers `step_up_required` opens this dialog, then retries. */
export function StepUpProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ resolve: () => void; reject: (e: Error) => void } | null>(null);

  const request = useCallback(
    () =>
      new Promise<void>((resolve, reject) => {
        pending.current = { resolve, reject };
        setPassword("");
        setCode("");
        setError(null);
        setOpen(true);
      }),
    [],
  );

  useEffect(() => {
    setStepUpHandler(request);
    return () => setStepUpHandler(null);
  }, [request]);

  const cancel = () => {
    pending.current?.reject(new Error("Re-authentication cancelled"));
    setOpen(false);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post("/auth/step-up", { password, code: code || undefined });
      pending.current?.resolve();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Re-authentication failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Ctx.Provider value={request}>
      {children}
      {open && (
        <div className="backdrop" role="dialog" aria-modal="true" aria-labelledby="stepup-title">
          <form className="dialog" onSubmit={submit}>
            <h2 id="stepup-title">Confirm it’s you</h2>
            <p className="muted">This action needs a recent sign-in. Enter your password to continue.</p>
            <label>Password<input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            <label>Authenticator or recovery code (if enabled)<input autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></label>
            {error && <p className="error">{error}</p>}
            <div className="row end">
              <button type="button" className="ghost" onClick={cancel}>Cancel</button>
              <button disabled={busy || !password}>Continue</button>
            </div>
          </form>
        </div>
      )}
    </Ctx.Provider>
  );
}
