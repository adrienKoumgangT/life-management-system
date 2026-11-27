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

// Finance (M2) -----------------------------------------------------------------------------------------------
export type Kind = "asset" | "liability" | "income" | "expense" | "equity";
export interface Account { id: string; parent_id: string | null; name: string; full_path: string; kind: Kind; currency: string | null; institution: string | null; is_placeholder: boolean; opened_on: string | null; closed_on: string | null }
export interface Balance { account_id: string; currency: string; own_minor: number; total_minor: number }
export interface Payee { id: string; name: string; default_account_id: string | null; default_account_path: string | null; contact_id: string | null; contact_name: string | null; archived_at: string | null }
export interface Contact { id: string; kind: "person" | "organization"; name: string; email: string | null; phone: string | null; notes: string | null; archived_at: string | null; tx_count: number }
export interface TagRow { name: string; tx_count: number }
export interface Posting { account_id: string; account_path: string; amount_minor: number; currency: string; memo: string | null }
export interface Tx { id: string; booking_date: string; description: string; payee_id: string | null; payee_name: string | null; contact_id: string | null; contact_name: string | null; status: string; notes: string | null; version: number; source: string; created_at: string; updated_at: string; voided_at: string | null; void_reason: string | null; postings: Posting[]; tags: string[] }
export interface RegisterRow { transaction_id: string; booking_date: string; description: string; payee_name: string | null; contact_name: string | null; counter_accounts: string | null; memo: string | null; amount_minor: number; currency: string; balance_minor: number; status: string }
export interface MonthlyRow { month: string; currency: string; income_minor: number; expense_minor: number; net_minor: number }
export interface SpendingRow { category: string; currency: string; total_minor: number; tx_count: number }
export interface ContactReportRow { contact_id: string; contact_name: string; currency: string; sent_minor: number; received_minor: number; tx_count: number }
