//! Row identity (duplicate detection) and merchant keys (category suggestions).
use super::{collapse_ws, RawRow};
use chrono::NaiveDate;
use regex::Regex;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::LazyLock};
use uuid::Uuid;

pub fn norm_description(s: &str) -> String {
    collapse_ws(&s.to_lowercase())
}

static PREFIX: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(pagamento\s+tramite\s+pos|pagamento\s+pos|pagamento\s+con\s+carta|acquisto\s+pos)\s+").unwrap()
});
// Everything from the first time stamp, card number, ABI or COD marker is bank noise.
static NOISE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(\d{1,2}/\d{1,2}\s*-?\s*\d{1,2}:\d{2}|\bcarta\s*n\.|\babi\s*:|\bcod\.).*$").unwrap()
});

/// "Pagamento Tramite POS CONAD SUPERMERCATO VIA TENN31/12- 15:08 - Carta n.5167 ..." -> "CONAD SUPERMERCATO VIA TENN".
/// The same shop gives the same key on every statement, which is what category suggestions are keyed on.
pub fn merchant_key(description: &str) -> String {
    let d = collapse_ws(description);
    let d = PREFIX.replace(&d, "").to_string();
    let d = NOISE.replace(&d, "").to_string();
    let key = collapse_ws(d.trim().trim_matches(|c: char| !c.is_alphanumeric()).to_uppercase().as_str());
    if key.is_empty() {
        collapse_ws(description).to_uppercase().chars().take(40).collect()
    } else {
        key.chars().take(80).collect()
    }
}

/// Identity of one statement row on one account. With a bank-assigned id (OFX FITID) that id is used; otherwise
/// date + amount + text, plus an occurrence counter so two identical purchases on one day stay two rows.
pub fn fingerprint(account_id: Uuid, row: &RawRow, currency: &str, occurrence: u32) -> String {
    let basis = match row.external_id.as_deref() {
        Some(id) if !id.is_empty() => format!("v1|{account_id}|id|{id}"),
        _ => format!("v1|{account_id}|{}|{}|{currency}|{}|{occurrence}", row.booking_date, row.amount_minor, norm_description(&row.description)),
    };
    let digest = Sha256::digest(basis.as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Fingerprints for a whole file. Re-importing the same file, or an overlapping period, reproduces the same values.
pub fn assign(account_id: Uuid, currency: &str, rows: &[RawRow]) -> Vec<String> {
    let mut seen: HashMap<(NaiveDate, i64, String), u32> = HashMap::new();
    rows.iter()
        .map(|r| {
            let counter = seen.entry((r.booking_date, r.amount_minor, norm_description(&r.description))).or_insert(0);
            let occurrence = *counter;
            *counter += 1;
            fingerprint(account_id, r, currency, occurrence)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(date: &str, amount: i64, desc: &str, ext: Option<&str>) -> RawRow {
        RawRow {
            row_no: 0,
            booking_date: NaiveDate::parse_from_str(date, "%Y-%m-%d").unwrap(),
            value_date: None,
            description: desc.into(),
            amount_minor: amount,
            external_id: ext.map(Into::into),
            raw: serde_json::Value::Null,
        }
    }

    #[test]
    fn merchant_keys_of_real_intesa_lines() {
        assert_eq!(
            merchant_key("Pagamento Tramite POS CONAD SUPERMERCATO VIA TENN31/12- 15:08 - Carta n.5167 XXXX XXXX XX17ABI : 09517 COD.5399321/000025"),
            "CONAD SUPERMERCATO VIA TENN"
        );
        assert_eq!(
            merchant_key("Pagamento Tramite POS CONAD SUPERMERCATO VIA TENN02/01- 10:22 - Carta n.5167 XXXX XXXX XX17ABI : 09517 COD.5399321/000025"),
            "CONAD SUPERMERCATO VIA TENN"
        );
        assert_eq!(
            merchant_key("Pagamento Tramite POS NEG 0735 ANCONA CINCI VIA G02/01- 17:54 - Carta n.5167 XXXX XXXX XX17ABI : 03069 COD.3008160/007485"),
            "NEG 0735 ANCONA CINCI VIA G"
        );
        assert_eq!(
            merchant_key("Pagamento Tramite POS PULCINELLA DI TAFURI .. VIA02/01- 20:08 - Carta n.5167 XXXX XXXX XX17ABI : 02008 COD.4744038/000015"),
            "PULCINELLA DI TAFURI .. VIA"
        );
        assert_eq!(merchant_key("Bonifico a Vostro favore Disposto da Mario Rossi"), "BONIFICO A VOSTRO FAVORE DISPOSTO DA MARIO ROSSI");
        assert_eq!(merchant_key("..."), "...");
    }

    #[test]
    fn identical_purchases_on_one_day_stay_distinct_but_reproducible() {
        let acc = Uuid::nil();
        let rows = vec![row("2025-01-03", -497, "Bar", None), row("2025-01-03", -497, "Bar", None), row("2025-01-04", -100, "Other", None)];
        let a = assign(acc, "EUR", &rows);
        assert_ne!(a[0], a[1]);
        assert_eq!(a, assign(acc, "EUR", &rows)); // same file again -> same fingerprints
        // an overlapping export that contains only the first of the two keeps the first fingerprint
        let b = assign(acc, "EUR", &rows[..1]);
        assert_eq!(a[0], b[0]);
    }

    #[test]
    fn account_and_bank_id_are_part_of_the_identity() {
        let r = row("2025-01-03", -497, "Bar", None);
        assert_ne!(fingerprint(Uuid::nil(), &r, "EUR", 0), fingerprint(Uuid::from_u128(1), &r, "EUR", 0));
        let with_id = row("2025-01-03", -497, "Bar (renamed by the bank)", Some("FIT1"));
        let with_id2 = row("2025-02-01", -1, "Completely different", Some("FIT1"));
        assert_eq!(fingerprint(Uuid::nil(), &with_id, "EUR", 0), fingerprint(Uuid::nil(), &with_id2, "EUR", 0));
    }
}
