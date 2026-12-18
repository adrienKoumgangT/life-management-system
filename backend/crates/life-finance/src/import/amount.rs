//! Amount and date parsing. Money is exact: text -> integer minor units, never through floats.
use chrono::{Datelike, NaiveDate};
use life_core::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decimal {
    Auto,
    Dot,
    Comma,
}

impl Decimal {
    pub fn from_opt(s: Option<&str>) -> Result<Self, AppError> {
        match s.map(|v| v.to_ascii_lowercase()).as_deref() {
            None | Some("") | Some("auto") => Ok(Self::Auto),
            Some("dot") | Some("point") | Some(".") => Ok(Self::Dot),
            Some("comma") | Some(",") => Ok(Self::Comma),
            Some(other) => Err(AppError::BadRequest(format!("unknown decimal setting {other:?} (use auto, dot or comma)"))),
        }
    }
}

/// Decimal places of an ISO 4217 currency (the common exceptions; everything else has 2).
pub fn currency_digits(code: &str) -> u32 {
    match code {
        "JPY" | "KRW" | "VND" | "CLP" | "ISK" | "UGX" | "XAF" | "XOF" | "PYG" | "RWF" => 0,
        "BHD" | "KWD" | "JOD" | "OMR" | "TND" | "IQD" | "LYD" => 3,
        _ => 2,
    }
}

fn is_grouped(s: &str, sep: char) -> bool {
    // 1.234 / 12.345.678 (groups of exactly three after the first group)
    let mut parts = s.split(sep);
    let Some(first) = parts.next() else { return false };
    if first.is_empty() || first.len() > 3 || !first.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let rest: Vec<&str> = parts.collect();
    !rest.is_empty() && rest.iter().all(|g| g.len() == 3 && g.bytes().all(|b| b.is_ascii_digit()))
}

/// "38.76", "1.043,00", "-45,20", "(12.00)", "16.7" -> signed minor units. None when it is not an amount.
pub fn parse_amount(input: &str, mode: Decimal, digits: u32) -> Option<i64> {
    let mut s: String = input.chars().filter(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | '-' | '+' | '(' | ')')).collect();
    if s.is_empty() {
        return None;
    }
    let mut neg = false;
    if s.starts_with('(') && s.ends_with(')') {
        neg = true;
        s = s[1..s.len() - 1].to_string();
    }
    if let Some(rest) = s.strip_prefix('-') {
        neg = !neg;
        s = rest.to_string();
    } else if let Some(rest) = s.strip_prefix('+') {
        s = rest.to_string();
    }
    if let Some(rest) = s.strip_suffix('-') {
        neg = !neg;
        s = rest.to_string();
    }
    if s.is_empty() || s.chars().any(|c| matches!(c, '(' | ')' | '-' | '+')) {
        return None;
    }

    let (int_part, frac_part) = match mode {
        Decimal::Dot => split_decimal(&s.replace(',', ""), '.'),
        Decimal::Comma => split_decimal(&s.replace('.', ""), ','),
        Decimal::Auto => {
            let (has_dot, has_comma) = (s.contains('.'), s.contains(','));
            if has_dot && has_comma {
                let sep = if s.rfind('.') > s.rfind(',') { '.' } else { ',' };
                let other = if sep == '.' { ',' } else { '.' };
                split_decimal(&s.replace(other, ""), sep)
            } else if has_comma {
                if is_grouped(&s, ',') && s.matches(',').count() > 1 {
                    (s.replace(',', ""), String::new())
                } else {
                    split_decimal(&s, ',')
                }
            } else if has_dot {
                if is_grouped(&s, '.') {
                    (s.replace('.', ""), String::new()) // 1.043 is one thousand and forty-three
                } else {
                    split_decimal(&s, '.')
                }
            } else {
                (s.clone(), String::new())
            }
        }
    };
    if int_part.is_empty() && frac_part.is_empty() {
        return None;
    }
    if !int_part.bytes().all(|b| b.is_ascii_digit()) || !frac_part.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let digits = digits as usize;
    let (kept, extra) = if frac_part.len() > digits { frac_part.split_at(digits) } else { (frac_part.as_str(), "") };
    if extra.bytes().any(|b| b != b'0') {
        return None; // more precision than the currency has: refuse rather than round
    }
    let int_val: i128 = if int_part.is_empty() { 0 } else { int_part.parse().ok()? };
    let frac_padded = format!("{kept:0<digits$}");
    let frac_val: i128 = if digits == 0 { 0 } else { frac_padded.parse().ok()? };
    let minor = int_val.checked_mul(10i128.pow(digits as u32))?.checked_add(frac_val)?;
    let minor = i64::try_from(minor).ok()?;
    Some(if neg { -minor } else { minor })
}

fn split_decimal(s: &str, sep: char) -> (String, String) {
    match s.rfind(sep) {
        Some(i) => (s[..i].to_string(), s[i + 1..].to_string()),
        None => (s.to_string(), String::new()),
    }
}

const DATE_FORMATS: &[&str] = &["%d.%m.%Y", "%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%Y/%m/%d", "%d.%m.%y", "%d/%m/%y", "%Y%m%d"];

pub fn parse_date(input: &str, format: Option<&str>) -> Option<NaiveDate> {
    let s = input.trim();
    match format {
        Some(f) => NaiveDate::parse_from_str(s, f).ok(),
        // `%Y` also accepts a two-digit year ("25" is year 0025), so implausible years fall through to the `%y` formats.
        None => DATE_FORMATS.iter().find_map(|f| NaiveDate::parse_from_str(s, f).ok().filter(|d| d.year() >= 1900)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: Decimal = Decimal::Auto;

    #[test]
    fn plain_and_trailing_zero_cut() {
        assert_eq!(parse_amount("38.76", A, 2), Some(3876));
        assert_eq!(parse_amount("16.7", A, 2), Some(1670)); // Python floats drop the trailing zero
        assert_eq!(parse_amount("1043.0", A, 2), Some(104300));
        assert_eq!(parse_amount("5", A, 2), Some(500));
    }

    #[test]
    fn italian_and_english_grouping() {
        assert_eq!(parse_amount("1.043,00", A, 2), Some(104300));
        assert_eq!(parse_amount("1,043.00", A, 2), Some(104300));
        assert_eq!(parse_amount("-45,20", A, 2), Some(-4520));
        assert_eq!(parse_amount("1.043", A, 2), Some(104300)); // grouped thousands, no decimals
        assert_eq!(parse_amount("1,234,567", A, 2), Some(123456700));
    }

    #[test]
    fn signs_and_symbols() {
        assert_eq!(parse_amount("(12.00)", A, 2), Some(-1200));
        assert_eq!(parse_amount("12.00-", A, 2), Some(-1200));
        assert_eq!(parse_amount("€ 1.234,50", A, 2), Some(123450));
        assert_eq!(parse_amount("+7,5", A, 2), Some(750));
    }

    #[test]
    fn explicit_modes() {
        assert_eq!(parse_amount("1,234", Decimal::Dot, 2), Some(123400));
        assert_eq!(parse_amount("1.234", Decimal::Comma, 2), Some(123400));
        assert_eq!(parse_amount("1.234,5", Decimal::Comma, 2), Some(123450));
    }

    #[test]
    fn refuses_garbage_and_extra_precision() {
        assert_eq!(parse_amount("", A, 2), None);
        assert_eq!(parse_amount("abc", A, 2), None);
        assert_eq!(parse_amount("1.2.3,4,5", A, 2), None);
        assert_eq!(parse_amount("38.761", A, 2), None);
        assert_eq!(parse_amount("38.760", A, 2), Some(3876));
    }

    #[test]
    fn currency_decimals() {
        assert_eq!(parse_amount("1500", A, 0), Some(1500));
        assert_eq!(parse_amount("1.500", A, 0), Some(1500));
        assert_eq!(parse_amount("1.234", Decimal::Dot, 3), Some(1234));
        assert_eq!(currency_digits("JPY"), 0);
        assert_eq!(currency_digits("EUR"), 2);
    }

    #[test]
    fn dates() {
        let d = NaiveDate::from_ymd_opt(2025, 1, 2).unwrap();
        assert_eq!(parse_date("02.01.2025", None), Some(d));
        assert_eq!(parse_date("2025-01-02", None), Some(d));
        assert_eq!(parse_date("02/01/2025", None), Some(d));
        assert_eq!(parse_date("20250102", None), Some(d));
        assert_eq!(parse_date("01/02/2025", Some("%m/%d/%Y")), Some(d));
        assert_eq!(parse_date("not a date", None), None);
    }

    #[test]
    fn two_digit_years_are_not_read_as_year_zero() {
        let d = NaiveDate::from_ymd_opt(2025, 1, 2).unwrap();
        assert_eq!(parse_date("02/01/25", None), Some(d));
        assert_eq!(parse_date("02.01.25", None), Some(d));
    }
}
