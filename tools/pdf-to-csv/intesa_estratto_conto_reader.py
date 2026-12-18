#!/usr/bin/env python3
"""Intesa Sanpaolo "estratto conto" PDF -> CSV, for people who prefer to check the file before importing it.

    python intesa_estratto_conto_reader.py statement.pdf -o transactions.csv

The app can read the PDF directly (Import page, "PDF"); this script gives the same rows as a CSV with the columns
data_operazione, data_valuta, descrizione, addebiti, accrediti (dates DD.MM.YYYY, amounts with a dot and two decimals).
The rows come from `intesa.py`, which checks them against the statement's own totals and balances; the result is printed,
and the exit status is 2 when a check fails (the CSV is still written, so you can look at it).
"""
import argparse
import csv
import re
import sys

import intesa

FIELDNAMES = ["data_operazione", "data_valuta", "descrizione", "addebiti", "accrediti"]


def eur(minor):
    return f"{minor / 100:,.2f}"


def dmy(iso):
    return "" if not iso else ".".join(reversed(iso.split("-")))


def write_csv(rows, out):
    w = csv.DictWriter(out, fieldnames=FIELDNAMES)
    w.writeheader()
    for r in rows:
        amount = r["amount_minor"]
        w.writerow({
            "data_operazione": dmy(r["booking_date"]), "data_valuta": dmy(r["value_date"]), "descrizione": r["description"],
            "addebiti": f"{-amount / 100:.2f}" if amount < 0 else "", "accrediti": f"{amount / 100:.2f}" if amount > 0 else "",
        })


def main(argv=None):
    ap = argparse.ArgumentParser(description="Intesa Sanpaolo statement PDF to CSV")
    ap.add_argument("pdf", help="the estratto conto PDF")
    ap.add_argument("-o", "--output", help="CSV file to write (default: next to the PDF)")
    args = ap.parse_args(argv)
    out_path = args.output or re.sub(r"\.pdf$", "", args.pdf, flags=re.IGNORECASE) + ".csv"
    try:
        result = intesa.extract(args.pdf)
    except intesa.StatementError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    with open(out_path, "w", newline="", encoding="utf-8-sig") as f:
        write_csv(result["rows"], f)
    print(f"{len(result['rows'])} transactions written to {out_path}")
    for c in result["checks"]:
        print(f"  {'ok      ' if c['ok'] else 'MISMATCH'} {c['name']}: statement {eur(c['expected_minor'])}, rows {eur(c['found_minor'])}")
    for warning in result["warnings"]:
        print(f"  warning: {warning}", file=sys.stderr)
    if not result["reconciled"]:
        print("The rows do not add up to the statement: check the CSV against the PDF before importing it.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
