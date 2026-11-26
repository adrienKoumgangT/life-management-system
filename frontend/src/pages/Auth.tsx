import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { get, post } from "../api/client";
import type { Setup } from "../api/types";

export function AuthPage() {
  const qc = useQueryClient();
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => get<Setup>("/setup") });
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);

  const done = () => qc.invalidateQueries({ queryKey: ["me"] });
  const login = useMutation({
    mutationFn: () => post<{ mfa_required: boolean }>("/auth/login", { email, password }),
    onSuccess: (r) => (r.mfa_required ? setNeedsCode(true) : done()),
  });
  const register = useMutation({
    mutationFn: () => post("/auth/register", { email, display_name: name, password }),
    onSuccess: done,
  });
  const verify = useMutation({ mutationFn: () => post("/auth/mfa/verify", { code }), onSuccess: done });

  const registrationOpen = setup.data?.registration_open ?? false;
  const firstRun = setup.data?.needs_setup ?? false;
  const effectiveMode = firstRun ? "register" : mode;
  const active = needsCode ? verify : effectiveMode === "login" ? login : register;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (needsCode) verify.mutate();
    else if (effectiveMode === "login") login.mutate();
    else register.mutate();
  };

  const title = needsCode ? "Second factor" : firstRun ? "Create the first account" : effectiveMode === "login" ? "Sign in" : "Create account";

  return (
    <div className="center">
      <form className="card auth" onSubmit={submit}>
        <h1>{title}</h1>
        {firstRun && <p className="muted">This account will own the workspace. Registration closes afterwards.</p>}
        {needsCode ? (
          <label>
            Authenticator code or recovery code
            <input autoFocus autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
        ) : (
          <>
            {effectiveMode === "register" && (
              <label>Name<input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
            )}
            <label>Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label>
              Password
              <input type="password" autoComplete={effectiveMode === "login" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
              {effectiveMode === "register" && <span className="hint">At least 12 characters.</span>}
            </label>
          </>
        )}
        {active.error && <p className="error">{active.error.message}</p>}
        <button disabled={active.isPending}>{needsCode ? "Verify" : effectiveMode === "login" ? "Sign in" : "Create account"}</button>
        {!needsCode && !firstRun && registrationOpen && (
          <button type="button" className="ghost" onClick={() => setMode(mode === "login" ? "register" : "login")}>
            {mode === "login" ? "Create an account" : "I already have an account"}
          </button>
        )}
      </form>
    </div>
  );
}
