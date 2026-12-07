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

// Import (M3) ------------------------------------------------------------------------------------------------
export interface ImportBatch {
  id: string; account_id: string; account_path: string; file_id: string | null; filename: string | null; format: string; currency: string;
  status: "review" | "committed" | "rolled_back" | "discarded"; warnings: string[]; created_at: string; committed_at: string | null;
  rolled_back_at: string | null; rollback_reason: string | null; row_count: number; exact_count: number; possible_count: number;
  create_count: number; link_count: number; skip_count: number; undecided_count: number; needs_category_count: number; created_tx: number;
}
export interface Proposal {
  category_account_id: string | null; payee_id: string | null; contact_id: string | null; tags: string[]; description: string | null;
  source: string; rule_id: string | null; rule_name: string | null;
}
export interface StagedRow {
  id: string; row_no: number; booking_date: string; value_date: string | null; description: string; amount_minor: number; currency: string;
  merchant_key: string; external_id: string | null; dup_kind: "exact" | "possible" | null; decision: "create" | "link" | "skip" | null;
  proposal: Proposal; match_transaction_id: string | null; match_description: string | null; match_date: string | null; transaction_id: string | null;
}
export interface RuleConditions {
  account_id?: string | null; contains: string[]; contains_any: string[]; regex?: string | null; direction?: "in" | "out" | null;
  amount_min_minor?: number | null; amount_max_minor?: number | null;
}
export interface RuleActions { category_account_id?: string | null; payee_id?: string | null; contact_id?: string | null; tags: string[]; description?: string | null }
export interface ImportRule { id: string; name: string; priority: number; active: boolean; conditions: RuleConditions; actions: RuleActions }

// Trends ------------------------------------------------------------------------------------------------------
export interface NetWorthRow { month: string; currency: string; assets_minor: number; liabilities_minor: number; net_minor: number }
export interface CategoryMonthlyRow { month: string; category: string; currency: string; total_minor: number }
export interface CategoryTrendRow { month: string; currency: string; total_minor: number; tx_count: number }
export interface CategoryBreakdownRow { child_path: string; currency: string; total_minor: number; tx_count: number }
export interface ContactTrendRow { month: string; currency: string; sent_minor: number; received_minor: number; tx_count: number }
