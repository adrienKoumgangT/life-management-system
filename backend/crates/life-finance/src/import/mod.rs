//! Statement parsing (CSV, OFX, QIF), duplicate fingerprints, merchant keys and the categorisation rules engine.
//! Everything here is pure: bytes in, rows out. Database work lives in `import_repo`.
pub mod amount;
mod csv_parser;
pub mod fingerprint;
mod ofx;
pub mod pdf;
mod qif;
pub mod rules;

use chrono::NaiveDate;
use life_core::AppError;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

pub const MAX_ROWS: usize = 5000;
pub const MAX_IMPORT_BYTES: usize = 10 * 1024 * 1024;
const MAX_WARNINGS: usize = 50;

/// One statement line. `amount_minor` is from the account's point of view: positive = money in, negative = money out.
#[derive(Debug, Clone, Serialize)]
pub struct RawRow {
    pub row_no: i32,
    pub booking_date: NaiveDate,
    pub value_date: Option<NaiveDate>,
    pub description: String,
    pub amount_minor: i64,
    pub external_id: Option<String>,
    pub raw: serde_json::Value,
}

/// How to read a file. Everything is optional: the defaults detect the delimiter, the columns, the decimal
/// separator and the date format, which is enough for exports such as the Intesa Sanpaolo CSV.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct ParseOptions {
    /// CSV delimiter, e.g. "," or ";". Detected when absent.
    pub delimiter: Option<char>,
    /// "auto" (default), "dot" (1,234.56) or "comma" (1.234,56).
    pub decimal: Option<String>,
    /// chrono format such as "%d.%m.%Y". When absent, common European and ISO formats are tried.
    pub date_format: Option<String>,
    /// Flip every amount (some banks export spending as positive numbers in a single amount column).
    pub invert_sign: Option<bool>,
    /// Header names to use instead of the detected ones.
    pub columns: Option<ColumnNames>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct ColumnNames {
    pub date: Option<String>,
    pub value_date: Option<String>,
    pub description: Option<String>,
    pub debit: Option<String>,
    pub credit: Option<String>,
    pub amount: Option<String>,
    pub external_id: Option<String>,
}

#[derive(Debug, Default)]
pub struct Parsed {
    pub rows: Vec<RawRow>,
    pub warnings: Vec<String>,
    /// Currency declared by the file itself (OFX), if any.
    pub currency: Option<String>,
}

impl Parsed {
    pub(crate) fn warn(&mut self, msg: impl Into<String>) {
        match self.warnings.len().cmp(&MAX_WARNINGS) {
            std::cmp::Ordering::Less => self.warnings.push(msg.into()),
            std::cmp::Ordering::Equal => self.warnings.push("more warnings were left out".into()),
            std::cmp::Ordering::Greater => {}
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Csv,
    Ofx,
    Qif,
    /// Read by the PDF service, not by `parse`.
    Pdf,
}

impl Format {
    pub fn parse(s: &str) -> Option<Self> {
        match s.to_ascii_lowercase().as_str() {
            "csv" => Some(Self::Csv),
            "ofx" | "qfx" => Some(Self::Ofx),
            "qif" => Some(Self::Qif),
            "pdf" => Some(Self::Pdf),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Csv => "csv",
            Self::Ofx => "ofx",
            Self::Qif => "qif",
            Self::Pdf => "pdf",
        }
    }
}

/// UTF-8 (with or without BOM), falling back to Latin-1/Windows-1252-style single bytes.
pub fn decode(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    }
}

pub fn parse(format: Format, bytes: &[u8], currency: &str, opts: &ParseOptions) -> Result<Parsed, AppError> {
    let text = decode(bytes);
    let parsed = match format {
        Format::Csv => csv_parser::parse(&text, currency, opts)?,
        Format::Ofx => ofx::parse(&text, currency, opts)?,
        Format::Qif => qif::parse(&text, currency, opts)?,
        Format::Pdf => return Err(AppError::BadRequest("PDF statements are read by the PDF service, not by the text parsers".into())),
    };
    finalize(parsed)
}

/// Checks every format has to pass (at least one row, not too many) and numbers the rows.
pub(crate) fn finalize(mut parsed: Parsed) -> Result<Parsed, AppError> {
    if parsed.rows.is_empty() {
        let hint = parsed.warnings.first().map(|w| format!(" ({w})")).unwrap_or_default();
        return Err(AppError::BadRequest(format!("no transactions found in the file{hint}")));
    }
    if parsed.rows.len() > MAX_ROWS {
        return Err(AppError::BadRequest(format!("the file has more than {MAX_ROWS} rows; split it by period")));
    }
    for (i, r) in parsed.rows.iter_mut().enumerate() {
        r.row_no = i as i32 + 1;
    }
    Ok(parsed)
}

pub(crate) fn collapse_ws(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_strips_bom_and_handles_latin1() {
        assert_eq!(decode(b"\xEF\xBB\xBFabc"), "abc");
        assert_eq!(decode(&[0x63, 0x61, 0x66, 0xE9]), "café");
    }

    #[test]
    fn empty_file_is_an_error() {
        assert!(parse(Format::Csv, b"data,importo\n", "EUR", &ParseOptions::default()).is_err());
    }
}
