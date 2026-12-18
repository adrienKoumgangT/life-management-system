//! QIF: one record per block, a one-letter code per line, records end with '^'.
use super::{amount::{self, Decimal}, collapse_ws, ParseOptions, Parsed, RawRow};
use chrono::{Datelike, NaiveDate};
use life_core::AppError;

#[derive(Default)]
struct Record {
    date: Option<String>,
    amount: Option<String>,
    payee: Option<String>,
    memo: Option<String>,
    number: Option<String>,
    category: Option<String>,
}

/// QIF dates look like 02/01/2025 or 2/1'25; the order (day first or month first) is not marked, so it is configurable.
fn qif_date(raw: &str, format: Option<&str>) -> Option<NaiveDate> {
    let s = raw.trim().replace('\'', "/20").replace(' ', "");
    match format {
        Some(f) => NaiveDate::parse_from_str(&s, f).ok(),
        None => ["%d/%m/%Y", "%Y-%m-%d", "%d.%m.%Y", "%d/%m/%y"].iter().find_map(|f| NaiveDate::parse_from_str(&s, f).ok().filter(|d| d.year() >= 1900)),
    }
}

pub fn parse(text: &str, currency: &str, opts: &ParseOptions) -> Result<Parsed, AppError> {
    let digits = amount::currency_digits(currency);
    let invert = opts.invert_sign.unwrap_or(false);
    let mut out = Parsed::default();
    let mut cur = Record::default();
    let mut n = 0usize;
    let mut seen_any = false;

    let flush = |rec: Record, n: usize, out: &mut Parsed| {
        let Some(date_text) = rec.date.as_deref() else {
            out.warn(format!("record {n}: no date"));
            return;
        };
        let Some(booking_date) = qif_date(date_text, opts.date_format.as_deref()) else {
            out.warn(format!("record {n}: unreadable date {date_text:?} (set the date format if it is month first)"));
            return;
        };
        // QIF amounts are written with a dot decimal and optional commas as thousands separators
        let Some(mut amount_minor) = rec.amount.as_deref().and_then(|s| amount::parse_amount(s, Decimal::Dot, digits)).filter(|a| *a != 0) else {
            out.warn(format!("record {n}: unreadable or zero amount"));
            return;
        };
        if invert {
            amount_minor = -amount_minor;
        }
        let description = match (rec.payee.as_deref().unwrap_or(""), rec.memo.as_deref().unwrap_or("")) {
            ("", "") => "(no description)".to_string(),
            (p, "") => p.to_string(),
            ("", m) => m.to_string(),
            (p, m) if p == m => p.to_string(),
            (p, m) => format!("{p} - {m}"),
        };
        out.rows.push(RawRow {
            row_no: 0,
            booking_date,
            value_date: None,
            description: collapse_ws(&description),
            amount_minor,
            external_id: rec.number.clone().filter(|s| !s.is_empty()),
            raw: serde_json::json!({ "date": rec.date, "amount": rec.amount, "payee": rec.payee, "memo": rec.memo, "number": rec.number, "category": rec.category }),
        });
    };

    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        let mut chars = line.chars();
        let Some(code) = chars.next() else { continue };
        let value = chars.as_str().trim().to_string();
        match code {
            '!' => {}
            '^' => {
                n += 1;
                if seen_any {
                    flush(std::mem::take(&mut cur), n, &mut out);
                }
                seen_any = false;
            }
            'D' => { cur.date = Some(value); seen_any = true; }
            'T' => { cur.amount = Some(value); seen_any = true; }
            'U' => { if cur.amount.is_none() { cur.amount = Some(value); } }
            'P' => cur.payee = Some(value),
            'M' => cur.memo = Some(value),
            'N' => cur.number = Some(value),
            'L' => cur.category = Some(value),
            _ => {}
        }
    }
    if seen_any {
        flush(cur, n + 1, &mut out);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use crate::import::{parse, Format, ParseOptions};

    #[test]
    fn basic_records() {
        let qif = "!Type:Bank\nD02/01/2025\nT-38.76\nPCONAD\nMPOS\n^\nD05/01/2025\nT1,500.00\nPStipendio\n^\n";
        let p = parse(Format::Qif, qif.as_bytes(), "EUR", &ParseOptions::default()).unwrap();
        assert_eq!(p.rows.len(), 2);
        assert_eq!(p.rows[0].amount_minor, -3876);
        assert_eq!(p.rows[0].description, "CONAD - POS");
        assert_eq!(p.rows[1].amount_minor, 150000);
    }

    #[test]
    fn month_first_needs_a_format() {
        let qif = "D01/02/2025\nT-1.00\nPX\n^\n";
        let p = parse(Format::Qif, qif.as_bytes(), "EUR", &ParseOptions { date_format: Some("%m/%d/%Y".into()), ..Default::default() }).unwrap();
        assert_eq!(p.rows[0].booking_date.to_string(), "2025-01-02");
    }
}
