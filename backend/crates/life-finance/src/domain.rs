//! Pure ledger rules (no I/O). The database enforces the same rules; checking here gives fast, friendly errors.
//!
//! Money is `i64` minor units (cents) plus an ISO 4217 code. Debit is positive, credit is negative.
//! A transaction is valid when it has 2 to 50 non-zero postings and sums to zero **per currency**.
use life_core::AppError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, utoipa::ToSchema)]
pub struct PostingInput {
    pub account_id: Uuid,
    pub amount_minor: i64,
    pub currency: String,
    pub memo: Option<String>,
}

pub fn validate_postings(postings: &[PostingInput]) -> Result<(), AppError> {
    if !(2..=50).contains(&postings.len()) {
        return Err(AppError::BadRequest("a transaction needs between 2 and 50 postings".into()));
    }
    let mut sums: BTreeMap<&str, i128> = BTreeMap::new();
    for p in postings {
        if p.amount_minor == 0 {
            return Err(AppError::BadRequest("posting amounts must not be zero".into()));
        }
        if p.currency.len() != 3 || !p.currency.bytes().all(|b| b.is_ascii_uppercase()) {
            return Err(AppError::BadRequest(format!("invalid currency code {:?}", p.currency)));
        }
        if p.memo.as_deref().map(|m| m.chars().count() > 500).unwrap_or(false) {
            return Err(AppError::BadRequest("posting memo is limited to 500 characters".into()));
        }
        *sums.entry(p.currency.as_str()).or_default() += i128::from(p.amount_minor);
    }
    if let Some((cur, diff)) = sums.iter().find(|(_, s)| **s != 0) {
        return Err(AppError::BadRequest(format!("postings do not balance in {cur} (off by {diff} minor units)")));
    }
    Ok(())
}

/// Tags are lower-case, may start with '#', and use `[a-z0-9:_.-]` (e.g. `trip:japan-2027`).
pub fn normalize_tag(raw: &str) -> Option<String> {
    let t = raw.trim().trim_start_matches('#').to_lowercase();
    let mut chars = t.chars();
    let first_ok = chars.next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false);
    let rest_ok = t.chars().skip(1).all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '_' | '.' | '-'));
    (first_ok && rest_ok && t.len() <= 50).then_some(t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn posting(amount: i64, cur: &str) -> PostingInput {
        PostingInput { account_id: Uuid::nil(), amount_minor: amount, currency: cur.into(), memo: None }
    }

    #[test]
    fn simple_expense_is_valid() {
        assert!(validate_postings(&[posting(4520, "EUR"), posting(-4520, "EUR")]).is_ok());
    }

    #[test]
    fn unbalanced_is_rejected() {
        assert!(validate_postings(&[posting(4520, "EUR"), posting(-4519, "EUR")]).is_err());
    }

    #[test]
    fn each_currency_must_balance_on_its_own() {
        // 100 EUR cannot be offset by -100 USD.
        assert!(validate_postings(&[posting(100, "EUR"), posting(-100, "USD")]).is_err());
        assert!(validate_postings(&[posting(100, "EUR"), posting(-100, "EUR"), posting(5, "USD"), posting(-5, "USD")]).is_ok());
    }

    #[test]
    fn rejects_zero_single_and_bad_currency() {
        assert!(validate_postings(&[posting(0, "EUR"), posting(0, "EUR")]).is_err());
        assert!(validate_postings(&[posting(1, "EUR")]).is_err());
        assert!(validate_postings(&[posting(1, "eur"), posting(-1, "eur")]).is_err());
    }

    #[test]
    fn tags() {
        assert_eq!(normalize_tag(" #Trip:Japan-2027 ").as_deref(), Some("trip:japan-2027"));
        assert_eq!(normalize_tag("two words"), None);
        assert_eq!(normalize_tag("#"), None);
    }

    proptest! {
        // Any set of postings plus its negated total is balanced.
        #[test]
        fn balancing_entry_always_validates(amounts in proptest::collection::vec(1i64..1_000_000_000, 1..20)) {
            let total: i64 = amounts.iter().sum();
            let mut p: Vec<PostingInput> = amounts.iter().map(|a| posting(*a, "EUR")).collect();
            p.push(posting(-total, "EUR"));
            prop_assert!(validate_postings(&p).is_ok());
        }

        // Changing any single amount by one minor unit breaks the balance.
        #[test]
        fn off_by_one_never_validates(amounts in proptest::collection::vec(2i64..1_000_000_000, 1..20), i in 0usize..20) {
            let total: i64 = amounts.iter().sum();
            let mut p: Vec<PostingInput> = amounts.iter().map(|a| posting(*a, "EUR")).collect();
            p.push(posting(-total, "EUR"));
            let idx = i % p.len();
            p[idx].amount_minor += 1;
            if p[idx].amount_minor != 0 {
                prop_assert!(validate_postings(&p).is_err());
            }
        }
    }
}
