// Hand-written for now; replace with generated types once the API publishes an OpenAPI document.
export interface User { id: string; email: string; display_name: string; locale: string; timezone: string; totp_enabled: boolean }
export interface Workspace { id: string; name: string; base_currency: string; role: string }
export interface Me {
  user: User;
  workspaces: Workspace[];
  current_workspace_id: string | null;
  permissions: string[];
  recovery_codes_remaining: number | null;
  auth: "session" | "token";
  last_strong_auth_at: string | null;
}
export interface Setup { needs_setup: boolean; registration_open: boolean }
export interface SessionRow { id: string; ip: string | null; user_agent: string | null; created_at: string; last_seen_at: string; expires_at: string; is_current: boolean }
export interface TokenRow { id: string; name: string; workspace_id: string | null; scopes: string[]; expires_at: string | null; last_used_at: string | null; created_at: string }
export interface Member { user_id: string; email: string; display_name: string; role: string; joined_at: string }
export interface FileRow { id: string; status: string; mime_type: string; size_bytes: number | null; original_name: string | null; created_at: string }
export interface AuditRow { id: number; occurred_at: string; actor_email: string | null; action: string; resource_type: string | null; resource_id: string | null; ip: string | null; metadata: Record<string, unknown> | null }
export const ROLES = ["owner", "admin", "member", "viewer", "accountant"] as const;
