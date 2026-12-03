#!/usr/bin/env python3
"""Intesa Sanpaolo "estratto conto" PDF -> CSV, ready for the Import page.

    python intesa_estratto_conto_reader.py statement.pdf -o transactions.csv

Output columns: data_operazione, data_valuta, descrizione, addebiti, accrediti
(dates as DD.MM.YYYY, amounts with a dot and two decimals, e.g. 38.76).

This is the script that will become the PDF extraction service in milestone M5. Behaviour is unchanged from the
original; it is only tidied (command line, two-decimal amounts, no dead code) and the row logic is testable without a PDF.
"""
import argparse
import csv
import re
import sys
from collections import defaultdict

DATE_RE = re.compile(r"^\d{2}\.\d{2}\.\d{4}$")
# Italian amount: optional OCR junk, optional space after the comma
AMOUNT_TOKEN_RE = re.compile(r"^[l1èi]?\s*\d{1,3}(?:\.\s?\d{3})*,\s?\d{2}$")
# A single amount is a credit when the text says so; otherwise it is a debit.
CREDIT_HINTS = ("vostro favore",)
FIELDNAMES = ["data_operazione", "data_valuta", "descrizione", "addebiti", "accrediti"]


def normalize_amount(s):
    """'1.043,00' -> 1043.0, None when the text is not an amount."""
    s = s.strip()
    if not AMOUNT_TOKEN_RE.match(s):
        return None
    s = s.replace(" ", "")
    s = re.sub(r"[lèi]", "1", s, flags=re.IGNORECASE)
    try:
        return float(s.replace(".", "").replace(",", "."))
    except ValueError:
        return None


def find_amount_in_tokens(tokens):
    """Scan left to right and return (amount, start, end) of the first amount; handles a split like ['1.', '043,00']."""
    for i in range(len(tokens)):
        if i + 1 < len(tokens):
            amt = normalize_amount(tokens[i] + tokens[i + 1])
            if amt is not None:
                return amt, i, i + 2
        amt = normalize_amount(tokens[i])
        if amt is not None:
            return amt, i, i + 1
    return None, -1, -1


def parse_row(row):
    """Turn {'data_operazione', 'data_valuta', 'tokens'} into the output record."""
    tokens = row["tokens"]
    amt, s, e = find_amount_in_tokens(tokens)

    # Sometimes there are two amounts (debit and credit): look for a second one after the first.
    second_amt, s2, e2 = None, -1, -1
    if amt is not None:
        second_amt, s2, e2 = find_amount_in_tokens(tokens[e:])

    skip = []
    if amt is not None:
        skip.append((s, e))
    if second_amt is not None:
        skip.append((e + s2, e + e2))
    desc_tokens = [tok for i, tok in enumerate(tokens) if not any(a <= i < b for a, b in skip)]
    desc = re.sub(r"\s{2,}", " ", " ".join(desc_tokens).strip())

    debit = credit = None
    if amt is not None and second_amt is not None:
        debit, credit = amt, second_amt
    elif amt is not None:
        if any(hint in desc.lower() for hint in CREDIT_HINTS):
            credit = amt
        else:
            debit = amt

    return {
        "data_operazione": row["data_operazione"],
        "data_valuta": row["data_valuta"],
        "descrizione": desc,
        "addebiti": debit,
        "accrediti": credit,
    }


def extract_transactions(pdf_path):
    import pymupdf  # imported here so the row logic can be tested without PyMuPDF installed

    doc = pymupdf.open(pdf_path)
    all_rows = []
    for page in doc:
        lines = defaultdict(list)
        for w in page.get_text("words"):
            lines[round(w[1] / 3) * 3].append(w)

        pending = None
        for y in sorted(lines):
            tokens = [w[4] for w in sorted(lines[y], key=lambda w: w[0])]
            if not tokens:
                continue
            if DATE_RE.match(tokens[0]):
                if pending:
                    all_rows.append(pending)
                val_date = tokens[1] if len(tokens) > 1 and DATE_RE.match(tokens[1]) else ""
                pending = {
                    "data_operazione": tokens[0],
                    "data_valuta": val_date,
                    "tokens": tokens[2:] if val_date else tokens[1:],
                }
            elif pending is not None:
                pending["tokens"].extend(tokens)
        if pending:
            all_rows.append(pending)
    doc.close()
    return [parse_row(r) for r in all_rows]


def money(x):
    return "" if x is None else f"{x:.2f}"


def write_csv(rows, out):
    w = csv.DictWriter(out, fieldnames=FIELDNAMES)
    w.writeheader()
    for r in rows:
        w.writerow({**r, "addebiti": money(r["addebiti"]), "accrediti": money(r["accrediti"])})


def main(argv=None):
    ap = argparse.ArgumentParser(description="Intesa Sanpaolo statement PDF to CSV")
    ap.add_argument("pdf", help="the estratto conto PDF")
    ap.add_argument("-o", "--output", help="CSV file to write (default: next to the PDF)")
    args = ap.parse_args(argv)
    out_path = args.output or re.sub(r"\.pdf$", "", args.pdf, flags=re.IGNORECASE) + ".csv"
    rows = extract_transactions(args.pdf)
    with open(out_path, "w", newline="", encoding="utf-8-sig") as f:
        write_csv(rows, f)
    no_amount = sum(1 for r in rows if r["addebiti"] is None and r["accrediti"] is None)
    print(f"{len(rows)} transactions written to {out_path}")
    if no_amount:
        print(f"warning: {no_amount} lines have no amount (they will be skipped by the importer): check them in the CSV", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
