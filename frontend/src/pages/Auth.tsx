import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Container from "@cloudscape-design/components/container";
import Form from "@cloudscape-design/components/form";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { get, post } from "../api/client";
import type { Setup } from "../api/types";

const MIN_PASSWORD = 12;

export function AuthPage() {
  const qc = useQueryClient();
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => get<Setup>("/setup") });
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const done = () => qc.invalidateQueries({ queryKey: ["me"] });
  const login = useMutation({
    mutationFn: () => post<{ mfa_required: boolean }>("/auth/login", { email: email.trim(), password }),
    onSuccess: (r) => (r.mfa_required ? setNeedsCode(true) : done()),
  });
  const register = useMutation({
    mutationFn: () => post("/auth/register", { email: email.trim(), display_name: name.trim(), password }),
    onSuccess: done,
  });
  const verify = useMutation({ mutationFn: () => post("/auth/mfa/verify", { code: code.trim() }), onSuccess: done });

  const registrationOpen = setup.data?.registration_open ?? false;
  const firstRun = setup.data?.needs_setup ?? false;
  const effectiveMode = firstRun ? "register" : mode;
  const active = needsCode ? verify : effectiveMode === "login" ? login : register;

  const submit = () => {
    setLocalError(null);
    if (needsCode) return verify.mutate();
    if (effectiveMode === "login") return login.mutate();
    if (password.length < MIN_PASSWORD) return setLocalError(`The password needs at least ${MIN_PASSWORD} characters.`);
    if (!name.trim()) return setLocalError("Tell us your name.");
    register.mutate();
  };
  const switchMode = () => { setMode(mode === "login" ? "register" : "login"); setLocalError(null); login.reset(); register.reset(); };

  const title = needsCode ? "Second factor" : firstRun ? "Create the first account" : effectiveMode === "login" ? "Sign in" : "Create account";
  const error = localError ?? active.error?.message;

  return (
    <div className="center">
      <div className="auth-box">
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Container header={<Header variant="h1">{title}</Header>}>
            <Form actions={
              <SpaceBetween size="xs" direction="vertical">
                <Button variant="primary" formAction="submit" loading={active.isPending} fullWidth>
                  {needsCode ? "Verify" : effectiveMode === "login" ? "Sign in" : "Create account"}
                </Button>
                {!needsCode && !firstRun && registrationOpen && (
                  <Button fullWidth onClick={switchMode}>{mode === "login" ? "Create an account" : "I already have an account"}</Button>
                )}
              </SpaceBetween>
            }>
              <SpaceBetween size="m">
                {firstRun && <Box color="text-body-secondary">This account will own the workspace. Registration closes afterwards.</Box>}
                {needsCode ? (
                  <FormField label="Authenticator code or recovery code">
                    <Input autoFocus autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.detail.value)} />
                  </FormField>
                ) : (
                  <>
                    {effectiveMode === "register" && (
                      <FormField label="Name"><Input autoComplete="name" value={name} onChange={(e) => setName(e.detail.value)} /></FormField>
                    )}
                    <FormField label="Email">
                      <Input type="email" autoFocus autoComplete="username" value={email} onChange={(e) => setEmail(e.detail.value)} />
                    </FormField>
                    <FormField label="Password" constraintText={effectiveMode === "register" ? `At least ${MIN_PASSWORD} characters.` : undefined}>
                      <Input type="password" autoComplete={effectiveMode === "login" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.detail.value)} />
                    </FormField>
                  </>
                )}
                {error && <Alert type="error">{error}</Alert>}
              </SpaceBetween>
            </Form>
          </Container>
        </form>
      </div>
    </div>
  );
}
