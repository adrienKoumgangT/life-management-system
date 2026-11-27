const MESSAGES: Record<string, string> = {
  unbalanced: "The postings do not add up to zero in every currency.",
  placeholder_account_cannot_hold_postings: "One of the accounts is only a group; choose a sub-account.",
  currency_mismatch: "A posting uses a different currency than its account.",
  account_closed: "One of the accounts was closed before this date.",
  version_conflict: "This transaction was changed elsewhere. Close and reopen it, then try again.",
  transaction_is_void: "This transaction has been voided and cannot be edited.",
  contact_exists: "A contact with this name already exists.",
  payee_exists: "A payee with this name already exists.",
  account_exists: "An account with this name already exists in that place.",
  already_seeded: "This ledger already has accounts.",
  balance_not_zero: "An account can only be closed when its balance is zero.",
  invalid_tag: "Tags use letters, digits and : _ . - only, no spaces.",
  too_many_tags: "A transaction can have up to 20 tags.",
  invalid_transaction: "Some of the values are not valid.",
};

export function explain(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return MESSAGES[raw] ?? raw.replace(/_/g, " ");
}
