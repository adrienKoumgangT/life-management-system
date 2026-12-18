import Alert from "@cloudscape-design/components/alert";
import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import CopyToClipboard from "@cloudscape-design/components/copy-to-clipboard";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import SpaceBetween from "@cloudscape-design/components/space-between";
import StatusIndicator from "@cloudscape-design/components/status-indicator";
import { DataTable } from "../components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, get, post } from "../api/client";
import type { Me, SessionRow, TokenRow } from "../api/types";
import { ConfirmModal, ErrorAlert } from "../components/common";

export function SecurityPage({ me }: { me: Me }) {
  return (
    <SpaceBetween size="l">
      <Header variant="h1">Security</Header>
      <TotpCard me={me} />
      <SessionsCard />
      {me.permissions.includes("core:token:manage") && <TokensCard me={me} />}
    </SpaceBetween>
  );
}

function TotpCard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const [setup, setSetup] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["me"] });

  const begin = useMutation({ mutationFn: () => post<{ secret: string; otpauth_url: string }>("/auth/totp/begin"), onSuccess: setSetup });
  const confirm = useMutation({
    mutationFn: () => post<{ recovery_codes: string[] }>("/auth/totp/confirm", { code: code.trim() }),
    onSuccess: (r) => { setRecovery(r.recovery_codes); setSetup(null); setCode(""); refresh(); },
  });
  const disable = useMutation({ mutationFn: () => del("/auth/totp"), onSuccess: () => { setConfirmOff(false); refresh(); }, onError: () => setConfirmOff(false) });

  return (
    <Container header={<Header variant="h2" description="Protect sign-in with a code from an authenticator app.">Authenticator app</Header>}>
      <SpaceBetween size="m">
        {me.user.totp_enabled ? (
          <SpaceBetween size="s">
            <StatusIndicator type="success">Two-step sign-in is on{me.recovery_codes_remaining != null ? ` · ${me.recovery_codes_remaining} recovery codes left` : ""}</StatusIndicator>
            <div><Button onClick={() => setConfirmOff(true)}>Turn off</Button></div>
          </SpaceBetween>
        ) : setup ? (
          <form onSubmit={(e) => { e.preventDefault(); if (code.trim().length === 6) confirm.mutate(); }}>
            <SpaceBetween size="m">
              <Box>Add this key to your authenticator app, then enter the 6-digit code it shows.</Box>
              <SpaceBetween size="xs" direction="horizontal">
                <code className="secret">{setup.secret}</code>
                <CopyToClipboard copyButtonAriaLabel="Copy key" copyErrorText="Could not copy" copySuccessText="Copied" textToCopy={setup.secret} variant="icon" />
              </SpaceBetween>
              <Box color="text-body-secondary">Or open on your phone: <a href={setup.otpauth_url}>otpauth link</a></Box>
              <FormField label="Code"><Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.detail.value)} /></FormField>
              <SpaceBetween direction="horizontal" size="xs">
                <Button onClick={() => { setSetup(null); setCode(""); confirm.reset(); }}>Cancel</Button>
                <Button variant="primary" formAction="submit" disabled={code.trim().length !== 6} loading={confirm.isPending}>Turn on</Button>
              </SpaceBetween>
            </SpaceBetween>
          </form>
        ) : (
          <div><Button variant="primary" onClick={() => begin.mutate()} loading={begin.isPending}>Set up</Button></div>
        )}
        {recovery && (
          <Alert type="warning" header="Save these recovery codes now" dismissible onDismiss={() => setRecovery(null)} dismissAriaLabel="I saved them"
            action={<CopyToClipboard copyButtonText="Copy codes" copyErrorText="Could not copy" copySuccessText="Copied" textToCopy={recovery.join("\n")} />}>
            They are shown once and each works once.
            <pre className="pre">{recovery.join("\n")}</pre>
          </Alert>
        )}
        <ErrorAlert error={begin.error ?? confirm.error ?? disable.error} />
      </SpaceBetween>
      {confirmOff && <ConfirmModal title="Turn off two-step sign-in" confirmLabel="Turn off" message="Your account will be protected by the password alone." onDismiss={() => setConfirmOff(false)} onConfirm={() => disable.mutate()} />}
    </Container>
  );
}

function SessionsCard() {
  const qc = useQueryClient();
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => get<SessionRow[]>("/auth/sessions") });
  const revoke = useMutation({ mutationFn: (id: string) => del(`/auth/sessions/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }) });
  return (
    <>
      <ErrorAlert error={revoke.error ?? sessions.error} />
      <DataTable
        id="sessions"
        title="Signed-in devices"
        loading={sessions.isPending}
        items={sessions.data ?? []}
        trackBy="id"
        defaultSort={{ columnId: "seen", descending: true }}
        paginate={false}
        emptyText="No sessions"
        columnDefinitions={[
          { id: "dev", header: "Device", cell: (s) => <span>{(s.user_agent ?? "Unknown").slice(0, 80)}{s.is_current && <> <Badge color="green">this device</Badge></>}</span> },
          { id: "ip", header: "IP", cell: (s) => s.ip ?? "" },
          { id: "seen", header: "Last active", sortingField: "last_seen_at", cell: (s) => new Date(s.last_seen_at).toLocaleString() },
          { id: "act", header: "", cell: (s) => !s.is_current && <Button variant="inline-link" onClick={() => revoke.mutate(s.id)}>Sign out</Button> },
        ]}
      />
    </>
  );
}

function TokensCard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => get<TokenRow[]>("/tokens") });
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [created, setCreated] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<TokenRow | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["tokens"] });

  const create = useMutation({
    mutationFn: () => post<{ token: string }>("/tokens", { name: name.trim(), scopes }),
    onSuccess: (r) => { setCreated(r.token); setName(""); setScopes([]); refresh(); },
  });
  const revoke = useMutation({ mutationFn: (id: string) => del(`/tokens/${id}`), onSuccess: () => { setRevoking(null); refresh(); }, onError: () => setRevoking(null) });
  const toggle = (p: string) => setScopes((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));
  const valid = name.trim().length > 0 && scopes.length > 0;

  return (
    <SpaceBetween size="l">
      <form onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate(); }}>
        <Container header={<Header variant="h2" description="For scripts and integrations. A token can only hold permissions you have, and works in the current workspace.">API tokens</Header>}>
          <SpaceBetween size="m">
            <FormField label="Name"><Input value={name} onChange={(e) => setName(e.detail.value)} /></FormField>
            <FormField label="Permissions">
              <ColumnLayout columns={3}>
                {me.permissions.map((p) => <Checkbox key={p} checked={scopes.includes(p)} onChange={() => toggle(p)}>{p}</Checkbox>)}
              </ColumnLayout>
            </FormField>
            <div><Button variant="primary" formAction="submit" disabled={!valid} loading={create.isPending}>Create token</Button></div>
            <ErrorAlert error={create.error} />
            {created && (
              <Alert type="warning" header="Copy this token now. It will not be shown again." dismissible onDismiss={() => setCreated(null)}
                action={<CopyToClipboard copyButtonText="Copy token" copyErrorText="Could not copy" copySuccessText="Copied" textToCopy={created} />}>
                <pre className="pre">{created}</pre>
              </Alert>
            )}
          </SpaceBetween>
        </Container>
      </form>
      <ErrorAlert error={revoke.error ?? tokens.error} />
      <DataTable
        id="tokens"
        title="Existing tokens"
        loading={tokens.isPending}
        items={tokens.data ?? []}
        trackBy="id"
        searchText={(t) => t.name}
        searchPlaceholder="Find a token"
        defaultSort={{ columnId: "name" }}
        emptyText="No tokens"
        columnDefinitions={[
          { id: "name", header: "Name", sortingField: "name", cell: (t) => t.name },
          { id: "scopes", header: "Permissions", cell: (t) => `${t.scopes.length} permissions` },
          { id: "exp", header: "Expires", sortingField: "expires_at", cell: (t) => (t.expires_at ? new Date(t.expires_at).toLocaleDateString() : "never") },
          { id: "used", header: "Last used", sortingField: "last_used_at", cell: (t) => (t.last_used_at ? new Date(t.last_used_at).toLocaleString() : "never") },
          { id: "act", header: "", cell: (t) => <Button variant="inline-link" onClick={() => setRevoking(t)}>Revoke</Button> },
        ]}
      />
      {revoking && <ConfirmModal title="Revoke token" confirmLabel="Revoke" message={<>Revoke <strong>{revoking.name}</strong>? Anything using it stops working.</>} onDismiss={() => setRevoking(null)} onConfirm={() => revoke.mutate(revoking.id)} />}
    </SpaceBetween>
  );
}
