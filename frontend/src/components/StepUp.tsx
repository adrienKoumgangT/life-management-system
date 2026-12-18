import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Form from "@cloudscape-design/components/form";
import FormField from "@cloudscape-design/components/form-field";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { post, setStepUpHandler } from "../api/client";

const Ctx = createContext<() => Promise<void>>(() => Promise.resolve());
export const useStepUp = () => useContext(Ctx);

interface Pending { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void }

/** Registers a global handler: any API call that answers `step_up_required` opens this dialog, then retries. */
export function StepUpProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<Pending | null>(null);

  // Several requests can ask at once (e.g. a page loading three queries); they all share one dialog.
  const request = useCallback(() => {
    if (pending.current) return pending.current.promise;
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    pending.current = { promise, resolve, reject };
    setPassword("");
    setCode("");
    setError(null);
    setOpen(true);
    return promise;
  }, []);

  useEffect(() => {
    setStepUpHandler(request);
    return () => setStepUpHandler(null);
  }, [request]);

  const finish = (outcome: "ok" | Error) => {
    const p = pending.current;
    pending.current = null;
    setOpen(false);
    if (outcome === "ok") p?.resolve(); else p?.reject(outcome);
  };

  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await post("/auth/step-up", { password, code: code.trim() || undefined });
      finish("ok");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Re-authentication failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Ctx.Provider value={request}>
      {children}
      <Modal
        visible={open}
        onDismiss={() => finish(new Error("Re-authentication cancelled"))}
        header="Confirm it’s you"
        footer={
          <Box float="right"><SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" onClick={() => finish(new Error("Re-authentication cancelled"))}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!password} onClick={submit}>Continue</Button>
          </SpaceBetween></Box>
        }
      >
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Form>
            <SpaceBetween size="m">
              <Box color="text-body-secondary">This action needs a recent sign-in. Enter your password to continue.</Box>
              <FormField label="Password">
                <Input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.detail.value)} />
              </FormField>
              <FormField label="Authenticator or recovery code" description="Only if two-step sign-in is on.">
                <Input autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.detail.value)} />
              </FormField>
              {error && <Alert type="error">{error}</Alert>}
            </SpaceBetween>
          </Form>
        </form>
      </Modal>
    </Ctx.Provider>
  );
}
