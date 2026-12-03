//! CSV statements. Detects the delimiter, the header row and the columns; handles separate debit/credit
//! columns (Intesa Sanpaolo style) or one signed amount column.
use super::{
    amount::{self, Decimal},
    collapse_ws, ColumnNames, ParseOptions, Parsed, RawRow,
};
use life_core::AppError;

const DATE: &[&str] = &["data_operazione", "data", "date", "booking_date", "transaction_date", "data_contabile", "data_registrazione", "posting_date"];
const VALUE_DATE: &[&str] = &["data_valuta", "value_date", "valuta", "valuedate"];
const DESCRIPTION: &[&str] = &["descrizione", "description", "causale", "descrizione_operazione", "memo", "details", "narrative", "payee", "testo"];
const DEBIT: &[&str] = &["addebiti", "addebito", "uscite", "debit", "dare", "withdrawal"];
const CREDIT: &[&str] = &["accrediti", "accredito", "entrate", "credit", "avere", "deposit"];
const AMOUNT: &[&str] = &["importo", "amount", "valore", "importo_eur"];
const EXTERNAL_ID: &[&str] = &["fitid", "transaction_id", "riferimento", "reference", "cro", "id"];

fn bad(msg: impl Into<String>) -> AppError {
    AppError::BadRequest(msg.into())
}

/// "Data Operazione " -> "data_operazione"
fn norm_header(h: &str) -> String {
    let mut out = String::new();
    let mut last_underscore = true;
    for c in h.trim().trim_start_matches('\u{feff}').chars() {
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase());
            last_underscore = false;
        } else if !last_underscore {
            out.push('_');
            last_underscore = true;
        }
    }
    out.trim_end_matches('_').to_string()
}

fn detect_delimiter(text: &str) -> u8 {
    let line = text.trim_start_matches('\u{feff}').lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    [b',', b';', b'\t', b'|']
        .into_iter()
        .max_by_key(|d| (line.bytes().filter(|b| b == d).count(), *d == b','))
        .unwrap_or(b',')
}

struct Columns {
    date: usize,
    value_date: Option<usize>,
    description: Option<usize>,
    debit: Option<usize>,
    credit: Option<usize>,
    amount: Option<usize>,
    external_id: Option<usize>,
}

fn find(headers: &[String], explicit: Option<&String>, synonyms: &[&str]) -> Option<usize> {
    match explicit.filter(|s| !s.trim().is_empty()) {
        Some(name) => {
            let n = norm_header(name);
            headers.iter().position(|h| *h == n)
        }
        None => synonyms.iter().find_map(|s| headers.iter().position(|h| h == s)),
    }
}

fn resolve(headers: &[String], original: &[String], names: Option<&ColumnNames>) -> Result<Columns, AppError> {
    let d = ColumnNames::default();
    let n = names.unwrap_or(&d);
    let date = find(headers, n.date.as_ref(), DATE)
        .ok_or_else(|| bad(format!("no date column found; the file has: {}", original.join(", "))))?;
    let cols = Columns {
        date,
        value_date: find(headers, n.value_date.as_ref(), VALUE_DATE),
        description: find(headers, n.description.as_ref(), DESCRIPTION),
        debit: find(headers, n.debit.as_ref(), DEBIT),
        credit: find(headers, n.credit.as_ref(), CREDIT),
        amount: find(headers, n.amount.as_ref(), AMOUNT),
        external_id: find(headers, n.external_id.as_ref(), EXTERNAL_ID),
    };
    if cols.amount.is_none() && cols.debit.is_none() && cols.credit.is_none() {
        return Err(bad(format!("no amount column found (amount, or debit and credit); the file has: {}", original.join(", "))));
    }
    Ok(cols)
}

pub fn parse(text: &str, currency: &str, opts: &ParseOptions) -> Result<Parsed, AppError> {
    let delimiter = opts.delimiter.filter(|c| c.is_ascii()).map(|c| c as u8).unwrap_or_else(|| detect_delimiter(text));
    let mut rdr = csv::ReaderBuilder::new().delimiter(delimiter).flexible(true).trim(csv::Trim::All).from_reader(text.as_bytes());
    let original: Vec<String> = rdr.headers().map_err(|e| bad(format!("cannot read the CSV header: {e}")))?.iter().map(str::to_string).collect();
    let headers: Vec<String> = original.iter().map(|h| norm_header(h)).collect();
    let cols = resolve(&headers, &original, opts.columns.as_ref())?;
    let mode = Decimal::from_opt(opts.decimal.as_deref())?;
    let digits = amount::currency_digits(currency);
    let invert = opts.invert_sign.unwrap_or(false);
    let date_format = opts.date_format.as_deref();

    let mut out = Parsed::default();
    for (i, record) in rdr.records().enumerate() {
        let line = i + 2;
        let rec = match record {
            Ok(r) => r,
            Err(e) => {
                out.warn(format!("line {line}: unreadable ({e})"));
                continue;
            }
        };
        if rec.iter().all(|f| f.trim().is_empty()) {
            continue;
        }
        let get = |idx: usize| rec.get(idx).unwrap_or("").trim();

        let date_text = get(cols.date);
        let Some(booking_date) = amount::parse_date(date_text, date_format) else {
            out.warn(format!("line {line}: unreadable date {date_text:?}"));
            continue;
        };

        let cell = |idx: Option<usize>| -> Result<Option<i64>, String> {
            match idx.map(&get) {
                None | Some("") => Ok(None),
                Some(s) => amount::parse_amount(s, mode, digits).map(Some).ok_or_else(|| format!("unreadable amount {s:?}")),
            }
        };
        let signed = match cell(cols.amount) {
            Ok(v) => v,
            Err(e) => {
                out.warn(format!("line {line}: {e}"));
                continue;
            }
        };
        let amount_minor = match signed {
            Some(a) => Some(a),
            None => match (cell(cols.credit), cell(cols.debit)) {
                (Ok(c), Ok(d)) => match (c, d) {
                    (Some(c), Some(d)) => Some(c.abs() - d.abs()),
                    (Some(c), None) => Some(c.abs()),
                    (None, Some(d)) => Some(-d.abs()),
                    (None, None) => None,
                },
                (Err(e), _) | (_, Err(e)) => {
                    out.warn(format!("line {line}: {e}"));
                    continue;
                }
            },
        };
        let Some(mut amount_minor) = amount_minor.filter(|a| *a != 0) else {
            out.warn(format!("line {line}: no amount"));
            continue;
        };
        if invert {
            amount_minor = -amount_minor;
        }

        let description = cols.description.map(|i| collapse_ws(get(i))).filter(|d| !d.is_empty()).unwrap_or_else(|| "(no description)".into());
        let raw: serde_json::Map<String, serde_json::Value> =
            original.iter().enumerate().map(|(i, h)| (h.clone(), serde_json::Value::String(get(i).to_string()))).collect();
        out.rows.push(RawRow {
            row_no: 0,
            booking_date,
            value_date: cols.value_date.and_then(|i| amount::parse_date(get(i), date_format)),
            description,
            amount_minor,
            external_id: cols.external_id.map(|i| get(i).to_string()).filter(|s| !s.is_empty()),
            raw: serde_json::Value::Object(raw),
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use crate::import::{parse, Format, ParseOptions};
    use chrono::NaiveDate;

    const INTESA: &str = "data_operazione,data_valuta,descrizione,addebiti,accrediti\n\
02.01.2025,31.12.2024,Pagamento Tramite POS CONAD SUPERMERCATO VIA TENN31/12- 15:08 - Carta n.5167 XXXX XXXX XX17ABI : 09517 COD.5399321/000025,38.76,\n\
03.01.2025,02.01.2025,Pagamento Tramite POS PULCINELLA DI TAFURI .. VIA02/01- 20:08 - Carta n.5167 XXXX XXXX XX17ABI : 02008 COD.4744038/000015,16.7,\n\
15.01.2025,15.01.2025,Bonifico a Vostro favore Disposto da Mario Rossi,,1500.00\n";

    fn run(csv: &str, opts: ParseOptions) -> crate::import::Parsed {
        parse(Format::Csv, csv.as_bytes(), "EUR", &opts).unwrap()
    }

    #[test]
    fn intesa_export_works_without_any_setup() {
        let p = run(INTESA, ParseOptions::default());
        assert_eq!(p.rows.len(), 3);
        assert_eq!(p.rows[0].booking_date, NaiveDate::from_ymd_opt(2025, 1, 2).unwrap());
        assert_eq!(p.rows[0].value_date, NaiveDate::from_ymd_opt(2024, 12, 31));
        assert_eq!(p.rows[0].amount_minor, -3876); // debit = money out
        assert_eq!(p.rows[1].amount_minor, -1670); // "16.7"
        assert_eq!(p.rows[2].amount_minor, 150000); // credit = money in
        assert_eq!(p.rows[0].row_no, 1);
        assert_eq!(p.rows[2].row_no, 3);
        assert!(p.rows[0].description.starts_with("Pagamento Tramite POS CONAD"));
        assert!(p.warnings.is_empty());
    }

    #[test]
    fn bom_semicolon_and_italian_numbers() {
        let csv = "\u{feff}Data;Descrizione;Importo\n05/01/2025;Stipendio;1.500,00\n06/01/2025;Caffe;-1,20\n";
        let p = run(csv, ParseOptions::default());
        assert_eq!(p.rows.iter().map(|r| r.amount_minor).collect::<Vec<_>>(), vec![150000, -120]);
    }

    #[test]
    fn invert_sign_for_banks_that_export_spending_as_positive() {
        let csv = "date,description,amount\n2025-01-02,Shop,10.00\n";
        let p = run(csv, ParseOptions { invert_sign: Some(true), ..Default::default() });
        assert_eq!(p.rows[0].amount_minor, -1000);
    }

    #[test]
    fn explicit_columns_override_detection() {
        let csv = "Quando,Cosa,Quanto\n2025-01-02,Shop,-3.50\n";
        let opts = ParseOptions {
            columns: Some(crate::import::ColumnNames {
                date: Some("Quando".into()),
                description: Some("Cosa".into()),
                amount: Some("Quanto".into()),
                ..Default::default()
            }),
            ..Default::default()
        };
        assert_eq!(run(csv, opts).rows[0].amount_minor, -350);
    }

    #[test]
    fn bad_lines_become_warnings_not_failures() {
        let csv = "data,descrizione,importo\n02.01.2025,ok,1.00\nnot a date,x,2.00\n03.01.2025,no amount,\n\n04.01.2025,fine,3.00\n";
        let p = run(csv, ParseOptions::default());
        assert_eq!(p.rows.len(), 2);
        assert_eq!(p.warnings.len(), 2);
    }

    #[test]
    fn missing_columns_give_a_helpful_error() {
        let err = parse(Format::Csv, b"foo,bar\n1,2\n", "EUR", &ParseOptions::default()).unwrap_err();
        assert!(err.to_string().contains("no date column"));
    }

    #[test]
    fn windows_1252_bytes() {
        let mut bytes = b"data,descrizione,importo\n02.01.2025,Caff".to_vec();
        bytes.push(0xE8); // è
        bytes.extend_from_slice(b",-1.20\n");
        let p = parse(Format::Csv, &bytes, "EUR", &ParseOptions::default()).unwrap();
        assert_eq!(p.rows[0].description, "Caffè");
    }
}
