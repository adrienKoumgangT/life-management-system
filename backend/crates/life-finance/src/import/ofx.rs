//! OFX/QFX (both the 1.x SGML flavour and 2.x XML): reads every <STMTTRN> block.
use super::{amount::{self, Decimal}, collapse_ws, ParseOptions, Parsed, RawRow};
use life_core::AppError;
use regex::Regex;
use std::{collections::HashMap, sync::LazyLock};

static START: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<STMTTRN>").unwrap());
static END: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)</STMTTRN>").unwrap());
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<([A-Za-z0-9.]+)>([^<\r\n]*)").unwrap());
static CURDEF: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<CURDEF>\s*([A-Za-z]{3})").unwrap());

pub fn parse(text: &str, currency: &str, opts: &ParseOptions) -> Result<Parsed, AppError> {
    let mut out = Parsed::default();
    out.currency = CURDEF.captures(text).map(|c| c[1].to_uppercase());
    let digits = amount::currency_digits(out.currency.as_deref().unwrap_or(currency));
    let invert = opts.invert_sign.unwrap_or(false);

    let chunks: Vec<&str> = START.split(text).skip(1).collect();
    if chunks.is_empty() {
        return Err(AppError::BadRequest("no <STMTTRN> blocks found: is this an OFX file?".into()));
    }
    for (i, chunk) in chunks.into_iter().enumerate() {
        let chunk = END.split(chunk).next().unwrap_or(chunk);
        let mut tags: HashMap<String, String> = HashMap::new();
        for c in TAG.captures_iter(chunk) {
            tags.entry(c[1].to_uppercase()).or_insert_with(|| c[2].trim().to_string());
        }
        let n = i + 1;
        let date_digits: String = tags.get("DTPOSTED").map(|s| s.chars().take_while(|c| c.is_ascii_digit()).take(8).collect()).unwrap_or_default();
        let Some(booking_date) = amount::parse_date(&date_digits, Some("%Y%m%d")) else {
            out.warn(format!("transaction {n}: unreadable DTPOSTED"));
            continue;
        };
        let Some(mut amount_minor) = tags.get("TRNAMT").and_then(|s| amount::parse_amount(s, Decimal::Auto, digits)).filter(|a| *a != 0) else {
            out.warn(format!("transaction {n}: unreadable or zero TRNAMT"));
            continue;
        };
        if invert {
            amount_minor = -amount_minor;
        }
        let name = tags.get("NAME").map(String::as_str).unwrap_or("");
        let memo = tags.get("MEMO").map(String::as_str).unwrap_or("");
        let description = match (name.is_empty(), memo.is_empty() || memo == name) {
            (false, false) => format!("{name} - {memo}"),
            (false, true) => name.to_string(),
            (true, _) if !memo.is_empty() => memo.to_string(),
            _ => tags.get("TRNTYPE").cloned().unwrap_or_else(|| "(no description)".into()),
        };
        let raw: serde_json::Map<String, serde_json::Value> = tags.iter().map(|(k, v)| (k.clone(), serde_json::Value::String(v.clone()))).collect();
        out.rows.push(RawRow {
            row_no: 0,
            booking_date,
            value_date: None,
            description: collapse_ws(&description),
            amount_minor,
            external_id: tags.get("FITID").cloned().filter(|s| !s.is_empty()),
            raw: serde_json::Value::Object(raw),
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use crate::import::{parse, Format, ParseOptions};

    #[test]
    fn sgml_and_xml_flavours() {
        let sgml = "OFXHEADER:100\n<OFX>\n<CURDEF>EUR\n<BANKTRANLIST>\n<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>20250102120000[0:GMT]\n<TRNAMT>-38.76\n<FITID>abc1\n<NAME>CONAD\n<MEMO>POS 31/12\n</STMTTRN>\n<STMTTRN>\n<DTPOSTED>20250105\n<TRNAMT>1500.00\n<FITID>abc2\n<NAME>STIPENDIO\n</STMTTRN>\n</BANKTRANLIST>\n</OFX>";
        let p = parse(Format::Ofx, sgml.as_bytes(), "EUR", &ParseOptions::default()).unwrap();
        assert_eq!(p.rows.len(), 2);
        assert_eq!(p.currency.as_deref(), Some("EUR"));
        assert_eq!(p.rows[0].amount_minor, -3876);
        assert_eq!(p.rows[0].description, "CONAD - POS 31/12");
        assert_eq!(p.rows[0].external_id.as_deref(), Some("abc1"));
        assert_eq!(p.rows[1].amount_minor, 150000);

        let xml = "<OFX><STMTTRN><DTPOSTED>20250102</DTPOSTED><TRNAMT>-1.20</TRNAMT><FITID>x</FITID><NAME>Cafe</NAME></STMTTRN></OFX>";
        let p = parse(Format::Ofx, xml.as_bytes(), "EUR", &ParseOptions::default()).unwrap();
        assert_eq!(p.rows[0].amount_minor, -120);
    }

    #[test]
    fn not_an_ofx_file() {
        assert!(parse(Format::Ofx, b"hello", "EUR", &ParseOptions::default()).is_err());
    }
}
