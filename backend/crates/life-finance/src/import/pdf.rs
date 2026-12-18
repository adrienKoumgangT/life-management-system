//! PDF statements. The PDF itself is read by the separate PDF service (`tools/pdf-to-csv/server.py`, Python and PyMuPDF);
//! this module turns the service's answer into statement rows and into the notes shown on the review page.
//!
//! The service checks its rows against the statement's own totals and opening/closing balances. A failed check is returned to
//! the user as a warning that says what differs, so a misread line (typically an OCR error) is noticed before anything is committed.
use super::{finalize, Parsed, RawRow};
use chrono::NaiveDate;
use life_core::AppError;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub struct PdfStatement {
    pub bank: String,
    pub currency: String,
    pub opening_minor: Option<i64>,
    pub closing_minor: Option<i64>,
    pub rows: Vec<PdfRow>,
    #[serde(default)]
    pub checks: Vec<PdfCheck>,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct PdfRow {
    pub booking_date: String,
    pub value_date: Option<String>,
    pub description: String,
    /// From the account's point of view: positive = money in, negative = money out.
    pub amount_minor: i64,
    #[serde(default)]
    pub page: i64,
}

#[derive(Debug, Deserialize)]
pub struct PdfCheck {
    pub name: String,
    pub expected_minor: i64,
    pub found_minor: i64,
    pub ok: bool,
}

fn money(minor: i64) -> String {
    let (sign, abs) = (if minor < 0 { "-" } else { "" }, minor.unsigned_abs());
    let whole = (abs / 100).to_string();
    let mut grouped = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(c);
    }
    format!("{sign}{grouped}.{:02}", abs % 100)
}

fn date(s: &str, what: &str) -> Result<NaiveDate, AppError> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| AppError::BadRequest(format!("the PDF reader returned an invalid {what}: {s}")))
}

pub fn into_parsed(st: PdfStatement) -> Result<Parsed, AppError> {
    let mut parsed = Parsed { currency: Some(st.currency.to_uppercase()), ..Parsed::default() };
    for r in &st.rows {
        parsed.rows.push(RawRow {
            row_no: 0,
            booking_date: date(&r.booking_date, "date")?,
            value_date: r.value_date.as_deref().map(|d| date(d, "value date")).transpose()?,
            description: super::collapse_ws(&r.description),
            amount_minor: r.amount_minor,
            external_id: None,
            raw: serde_json::json!({ "page": r.page }),
        });
    }
    // Problems first, so they are at the top of the list on the review page.
    for c in st.checks.iter().filter(|c| !c.ok) {
        parsed.warn(format!(
            "Check failed: {}. The statement says {} but the lines add up to {}. A line was probably misread: compare the lines with the PDF before you commit.",
            c.name, money(c.expected_minor), money(c.found_minor)
        ));
    }
    for w in &st.warnings {
        parsed.warn(w.clone());
    }
    if !st.checks.is_empty() && st.checks.iter().all(|c| c.ok) {
        let balances = match (st.opening_minor, st.closing_minor) {
            (Some(o), Some(c)) => format!(" Opening balance {}, closing balance {}.", money(o), money(c)),
            _ => String::new(),
        };
        parsed.warn(format!("Reconciled: the {} lines match the statement's totals and balances.{balances}", st.rows.len()));
    }
    finalize(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn statement(json: serde_json::Value) -> PdfStatement {
        serde_json::from_value(json).unwrap()
    }

    fn base() -> serde_json::Value {
        serde_json::json!({
            "bank": "intesa", "currency": "eur", "opening_minor": 79470, "closing_minor": 17101,
            "rows": [
                { "booking_date": "2026-07-01", "value_date": "2026-06-27", "description": "Pagamento POS  PRESSO  Amazon", "amount_minor": -299, "page": 2 },
                { "booking_date": "2026-07-08", "value_date": null, "description": "Bonifico a Vostro favore", "amount_minor": 15000, "page": 2 }
            ],
            "checks": [ { "name": "total debits", "expected_minor": 299, "found_minor": 299, "ok": true } ],
            "warnings": []
        })
    }

    #[test]
    fn rows_become_statement_rows() {
        let p = into_parsed(statement(base())).unwrap();
        assert_eq!(p.currency.as_deref(), Some("EUR"));
        assert_eq!(p.rows.len(), 2);
        assert_eq!(p.rows[0].row_no, 1);
        assert_eq!(p.rows[0].amount_minor, -299);
        assert_eq!(p.rows[0].description, "Pagamento POS PRESSO Amazon");
        assert_eq!(p.rows[0].value_date, NaiveDate::from_ymd_opt(2026, 6, 27));
        assert_eq!(p.rows[1].amount_minor, 15000);
    }

    #[test]
    fn matching_totals_are_reported_as_reconciled() {
        let p = into_parsed(statement(base())).unwrap();
        assert_eq!(p.warnings.len(), 1);
        assert!(p.warnings[0].starts_with("Reconciled: the 2 lines match"), "{}", p.warnings[0]);
        assert!(p.warnings[0].contains("Opening balance 794.70, closing balance 171.01"));
    }

    #[test]
    fn a_failed_check_is_a_warning_that_says_what_differs() {
        let mut j = base();
        j["checks"] = serde_json::json!([{ "name": "total debits", "expected_minor": 390541, "found_minor": 390641, "ok": false }]);
        let p = into_parsed(statement(j)).unwrap();
        assert!(p.warnings[0].starts_with("Check failed: total debits."));
        assert!(p.warnings[0].contains("3,905.41") && p.warnings[0].contains("3,906.41"), "{}", p.warnings[0]);
        assert!(!p.warnings.iter().any(|w| w.starts_with("Reconciled")));
    }

    #[test]
    fn a_statement_without_rows_is_an_error() {
        let mut j = base();
        j["rows"] = serde_json::json!([]);
        assert!(into_parsed(statement(j)).is_err());
    }

    #[test]
    fn an_invalid_date_from_the_reader_is_refused() {
        let mut j = base();
        j["rows"][0]["booking_date"] = "2026-02-31".into();
        assert!(into_parsed(statement(j)).is_err());
    }

    #[test]
    fn money_is_grouped_and_signed() {
        assert_eq!(money(390541), "3,905.41");
        assert_eq!(money(-5), "-0.05");
        assert_eq!(money(100000000), "1,000,000.00");
    }
}
