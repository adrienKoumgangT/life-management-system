import type { Account, Balance } from "../api/types";

/** Ledger amounts are debit +, credit -. Show liabilities, income and equity with their natural (positive) sign. */
export const natural = (kind: string, minor: number) => (kind === "asset" || kind === "expense" ? minor : -minor);

export const postable = (a: Account) => !a.is_placeholder && !a.closed_on;

export interface TreeNode { account: Account; depth: number }

/** Accounts arrive sorted by path, which is already a pre-order walk of the tree. */
export function withDepth(accounts: Account[]): TreeNode[] {
  return accounts.map((account) => ({ account, depth: account.full_path.split(":").length - 1 }));
}

export function balancesOf(id: string, balances: Balance[]): Balance[] {
  return balances.filter((b) => b.account_id === id);
}

export const KIND_LABEL: Record<string, string> = {
  asset: "Asset", liability: "Liability", income: "Income", expense: "Expense", equity: "Equity",
};
