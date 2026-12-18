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

// Budgets -------------------------------------------------------------------------------------------------------
export interface Budget { id: string; account_id: string | null; account_path: string | null; tag: string | null; currency: string; amount_minor: number; rollover: boolean; starts_on: string; ends_on: string | null }
export interface BudgetStatus {
  id: string; account_id: string | null; account_path: string | null; tag: string | null; currency: string; month: string; amount_minor: number; rollover: boolean;
  /** What earlier months left over (negative: overspent); 0 without rollover. */
  carried_minor: number; spent_minor: number;
  /** amount + carried - spent */
  remaining_minor: number;
}
export interface BudgetHistoryRow { month: string; amount_minor: number; carried_minor: number; spent_minor: number }

// Attachments ----------------------------------------------------------------------------------------------
export interface Attachment { file_id: string; kind: "receipt" | "invoice" | "other"; original_name: string | null; mime_type: string; size_bytes: number | null; attached_at: string }

// Projects ---------------------------------------------------------------------------------------------------
export type ProjectStatus = "active" | "on_hold" | "done" | "archived";
export interface Project {
  id: string; name: string; description: string | null; status: ProjectStatus; starts_on: string | null; due_on: string | null;
  tag: string | null; budget_id: string | null; budget_label: string | null;
  currency: string; budget_minor: number | null;
  tasks_open: number; tasks_done: number; tasks_overdue: number; next_due: string | null;
  cost_minor: number; price_minor: number; projected_minor: number; progress: number;
  costs: { currency: string; spent_minor: number }[];
}
export type TaskStatus = "todo" | "doing" | "done";
export interface Task {
  id: string; project_id: string; category_id: string | null; title: string; notes: string | null; status: TaskStatus; due_on: string | null; completed_at: string | null;
  cost_minor: number; price_minor: number | null; effort: number | null; effort_unit: "hours" | "days"; progress: number;
}
export type ItemKind = "product" | "supply" | "expense";
export interface Item { id: string; project_id: string; category_id: string | null; kind: ItemKind; name: string; notes: string | null; quantity: number; unit: string | null; cost_minor: number; price_minor: number | null }
export interface Category { id: string; name: string; position: number }
export interface Person { contact_id: string; name: string; kind: "person" | "organization"; email: string | null; phone: string | null; role: string | null }
export interface Dashboard {
  currency: string; budget_minor: number | null; estimate_minor: number; actual_minor: number; projected_minor: number; progress: number;
  tasks: { total: number; done: number; overdue: number }; effort: { hours: number; days: number }; people: number;
  by_kind: { kind: "activity" | ItemKind; count: number; cost_minor: number; price_minor: number }[];
  by_category: { id: string | null; name: string; count: number; cost_minor: number; price_minor: number; progress: number }[];
  ledger: { currency: string; spent_minor: number }[];
  next_tasks: { id: string; title: string; due_on: string; progress: number; overdue: boolean }[];
}
export interface UpcomingTask { id: string; project_id: string; project_name: string; title: string; status: TaskStatus; due_on: string; overdue: boolean }
export interface ProjectTx { transaction_id: string; booking_date: string; description: string; currency: string; cost_minor: number; via: "tag" | "linked" | "both" }

// AI ------------------------------------------------------------------------------------------------------------
export interface AiProvider { id: string; name: string; kind: "anthropic" | "openai_compat"; base_url: string; model: string; has_key: boolean; is_default: boolean; enabled: boolean }
export interface AiSuggestion { row_id: string; category_id: string; category_path: string; confidence: number; reason: string }
export interface ReceiptResult { merchant: string | null; date: string | null; total_minor: number | null; currency: string | null; description: string | null; category_id: string | null; notes: string | null; model: string }
export interface PlanSuggestion {
  model: string;
  categories: { name: string; activities: { title: string; effort: number | null; effort_unit: "hours" | "days"; cost_minor: number }[]; items: { kind: ItemKind; name: string; quantity: number; unit: string | null; cost_minor: number }[] }[];
}
