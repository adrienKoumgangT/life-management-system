import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { del, get, post } from "../api/client";
import type { Me, SessionRow, TokenRow } from "../api/types";

export function SecurityPage({ me }: { me: Me }) {
  return (
    <>
      <h1>Security</h1>
      <TotpCard me={me} />
      <SessionsCard />
      {me.permissions.includes("core:token:manage") && <TokensCard me={me} />}
    </>
  );
}

function TotpCard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const [setup, setSetup] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["me"] });

  const begin = useMutation({ mutationFn: () => post<{ secret: string; otpauth_url: string }>("/auth/totp/begin"), onSuccess: setSetup });
  const confirm = useMutation({
    mutationFn: () => post<{ recovery_codes: string[] }>("/auth/totp/confirm", { code }),
    onSuccess: (r) => { setRecovery(r.recovery_codes); setSetup(null); setCode(""); refresh(); },
  });
  const disable = useMutation({ mutationFn: () => del("/auth/totp"), onSuccess: refresh });

  const submit = (e: FormEvent) => { e.preventDefault(); confirm.mutate(); };

  return (
    <section className="card">
      <h2>Authenticator app</h2>
      {me.user.totp_enabled ? (
        <>
          <p>Two-step sign-in is on. {me.recovery_codes_remaining != null && <span className="muted">{me.recovery_codes_remaining} recovery codes left.</span>}</p>
          <button className="ghost danger" onClick={() => window.confirm("Turn off two-step sign-in?") && disable.mutate()}>Turn off</button>
        </>
      ) : setup ? (
        <form onSubmit={submit}>
          <p>Add this key to your authenticator app, then enter the 6-digit code it shows.</p>
          <p><code className="secret">{setup.secret}</code></p>
          <p className="muted">Or open on your phone: <a href={setup.otpauth_url}>otpauth link</a></p>
          <label>Code<input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <button disabled={code.length !== 6 || confirm.isPending}>Turn on</button>
        </form>
      ) : (
        <>
          <p className="muted">Protect sign-in with a code from an authenticator app.</p>
          <button onClick={() => begin.mutate()} disabled={begin.isPending}>Set up</button>
        </>
      )}
      {recovery && (
        <div className="notice">
          <strong>Save these recovery codes now. They are shown once and each works once.</strong>
          <pre>{recovery.join("\n")}</pre>
          <button className="ghost" onClick={() => setRecovery(null)}>I saved them</button>
        </div>
      )}
      {(begin.error ?? confirm.error ?? disable.error) && <p className="error">{(begin.error ?? confirm.error ?? disable.error)!.message}</p>}
    </section>
  );
}

function SessionsCard() {
  const qc = useQueryClient();
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => get<SessionRow[]>("/auth/sessions") });
  const revoke = useMutation({ mutationFn: (id: string) => del(`/auth/sessions/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }) });
  return (
    <section className="card">
      <h2>Signed-in devices</h2>
      <table>
        <thead><tr><th>Device</th><th>IP</th><th>Last active</th><th /></tr></thead>
        <tbody>
          {sessions.data?.map((s) => (
            <tr key={s.id}>
              <td>{(s.user_agent ?? "Unknown").slice(0, 60)} {s.is_current && <span className="tag">this device</span>}</td>
              <td className="muted">{s.ip ?? ""}</td>
              <td className="muted">{new Date(s.last_seen_at).toLocaleString()}</td>
              <td className="end">{!s.is_current && <button className="ghost danger" onClick={() => revoke.mutate(s.id)}>Sign out</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function TokensCard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => get<TokenRow[]>("/tokens") });
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [created, setCreated] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["tokens"] });

  const create = useMutation({
    mutationFn: () => post<{ token: string }>("/tokens", { name, scopes }),
    onSuccess: (r) => { setCreated(r.token); setName(""); setScopes([]); refresh(); },
  });
  const revoke = useMutation({ mutationFn: (id: string) => del(`/tokens/${id}`), onSuccess: refresh });
  const toggle = (p: string) => setScopes((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate(); };

  return (
    <section className="card">
      <h2>API tokens</h2>
      <p className="muted">For scripts and integrations. A token can only hold permissions you have, and works in the current workspace.</p>
      <form onSubmit={submit}>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <fieldset>
          <legend>Permissions</legend>
          <div className="checks">
            {me.permissions.map((p) => (
              <label key={p} className="check"><input type="checkbox" checked={scopes.includes(p)} onChange={() => toggle(p)} />{p}</label>
            ))}
          </div>
        </fieldset>
        <button disabled={!name || scopes.length === 0 || create.isPending}>Create token</button>
      </form>
      {create.error && <p className="error">{create.error.message}</p>}
      {created && (
        <div className="notice">
          <strong>Copy this token now. It will not be shown again.</strong>
          <pre>{created}</pre>
          <button className="ghost" onClick={() => setCreated(null)}>Done</button>
        </div>
      )}
      <table>
        <thead><tr><th>Name</th><th>Permissions</th><th>Expires</th><th>Last used</th><th /></tr></thead>
        <tbody>
          {tokens.data?.map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td className="muted">{t.scopes.length} permissions</td>
              <td className="muted">{t.expires_at ? new Date(t.expires_at).toLocaleDateString() : "never"}</td>
              <td className="muted">{t.last_used_at ? new Date(t.last_used_at).toLocaleString() : "never"}</td>
              <td className="end"><button className="ghost danger" onClick={() => revoke.mutate(t.id)}>Revoke</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
