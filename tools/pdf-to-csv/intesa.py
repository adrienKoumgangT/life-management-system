"""Intesa Sanpaolo "estratto conto" (current account statement) PDF -> transactions, checked against the statement itself.

The PDF has a text layer (often OCR output, so a thousands dot can show up as "è": "3è 905, 41" is 3.905,41). Each transaction is
a block: operation date, value date and a title on one line, the amount on that same line in the Addebiti (debit) or Accrediti
(credit) column, then detail lines. Whether an amount is a debit or a credit is read from the *column it sits in*, never from the
wording of the description.

Every statement carries its own control totals, and `extract` checks the rows against them:
    opening balance - debits + credits = closing balance
    sum of the debit rows  = "Totali" debit  /  sum of the credit rows = "Totali" credit
A check that fails means a line was misread (typically an OCR error): the caller must show that to the user.

Pure functions plus one PyMuPDF call, so the row logic is testable without a PDF.
"""
from __future__ import annotations

import re
from collections import namedtuple
from datetime import date

DATE_RE = re.compile(r"^\d{2}\.\d{2}\.\d{4}$")
# Italian amount: optional sign, optional parentheses, thousands separated by "." (or its OCR look-alikes è/é), a comma, two decimals.
AMOUNT_RE = re.compile(r"^([+-])?\(?((?:\d{1,3}(?:[.èé]\d{3})+)|\d+),(\d{2})\)?€?$")
# What a word of an amount can look like before the pieces are joined ("3è", "905,", "41", "€", "+794,").
AMOUNT_PIECE_RE = re.compile(r"^[+\-(]?[\dèé.,]*\)?€?$")
PADDING = "  "  # figure space: the bank pads fixed-width fields with it
FOOTER_RE = re.compile(r"^Pagina \d+ di \d+")

MAX_PAGES = 80
Word = namedtuple("Word", "x0 y0 x1 y1 text")
Line = namedtuple("Line", "y words")


class StatementError(ValueError):
    """The PDF is not a statement this reader understands."""


def clean(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace(" ", " ").replace(" ", " ")).strip()


def parse_amount(text: str) -> int | None:
    """'1è 043, 00' -> 104300, '-3.905,41' -> -390541, None when the text is not an amount. Minor units (cents)."""
    s = re.sub(rf"[\s{PADDING}]", "", text)
    m = AMOUNT_RE.match(s)
    if not m:
        return None
    sign, whole, cents = m.groups()
    value = int(re.sub(r"[.èé]", "", whole)) * 100 + int(cents)
    return -value if sign == "-" else value


def to_iso(d: str) -> str:
    day, month, year = d.split(".")
    return date(int(year), int(month), int(day)).isoformat()  # raises on an impossible date


GAP = 6.0  # points; pieces of one amount ("3è", "905,", "41") are closer than this


def explode(words: list[Word]) -> list[Word]:
    """Split words at the bank's figure-space padding: a title and its amount can arrive as one word ("DONALD'S______3,")."""
    out: list[Word] = []
    for w in words:
        if not any(c in w.text for c in PADDING):
            out.append(w)
            continue
        width = (w.x1 - w.x0) / max(len(w.text), 1)
        for m in re.finditer(rf"[^{PADDING}]+", w.text):
            out.append(Word(w.x0 + m.start() * width, w.y0, w.x0 + m.end() * width, w.y1, m.group()))
    return out


def is_piece(w: Word) -> bool:
    t = clean(w.text)
    return bool(AMOUNT_PIECE_RE.match(t)) and bool(re.search(r"[\d,]", t))


def split_amount(words: list[Word]) -> tuple[list[Word], list[Word]]:
    """(amount pieces, the rest): the run of amount-like pieces closing the line that reads as one amount."""
    if not words or not is_piece(words[-1]):
        return [], words
    start = len(words) - 1
    while start > 0 and is_piece(words[start - 1]) and words[start].x0 - words[start - 1].x1 <= GAP:
        start -= 1
    for k in range(start, len(words)):
        if parse_amount("".join(w.text for w in words[k:])) is not None:
            return words[k:], words[:k]
    return [], words


def group_lines(words: list[Word], tolerance: float = 3.0) -> list[Line]:
    """Words that sit on the same baseline (within `tolerance` points) form one line, left to right."""
    words = sorted((w for w in words if clean(w.text)), key=lambda w: (w.y0, w.x0))
    lines: list[list[Word]] = []
    for w in words:
        if lines and abs(w.y0 - lines[-1][0].y0) <= tolerance:
            lines[-1].append(w)
        else:
            lines.append([w])
    return [Line(l[0].y0, sorted(l, key=lambda w: w.x0)) for l in lines]


def line_text(line: Line) -> str:
    return clean(" ".join(w.text for w in line.words))


def column_edges(lines: list[Line]) -> tuple[int, float, float, float] | None:
    """Index of the table header line and the right edges of its Addebiti and Accrediti columns."""
    for i, line in enumerate(lines):
        debit = next((w for w in line.words if clean(w.text) == "Addebiti"), None)
        credit = next((w for w in line.words if clean(w.text) == "Accrediti"), None)
        desc = next((w for w in line.words if clean(w.text) == "Descrizione"), None)
        if debit and credit and desc:
            return i, debit.x1, credit.x1, desc.x0
    return None


def amount_of(words: list[Word]) -> int | None:
    """Join the amount pieces of a line ("3è", "905,", "41", "€") and read them as one amount."""
    return parse_amount("".join(clean(w.text) for w in words))


def column_of(x1: float, debit_x1: float, credit_x1: float) -> str:
    return "debit" if abs(x1 - debit_x1) <= abs(x1 - credit_x1) else "credit"


def _new_row(line: Line, page_no: int, desc_x0: float) -> dict | None:
    first = line.words[0]
    if first.x0 > desc_x0 - 60 or not DATE_RE.match(clean(first.text)):
        return None
    rest = line.words[1:]
    value_date = None
    if rest and DATE_RE.match(clean(rest[0].text)) and rest[0].x0 < desc_x0 - 5:
        value_date, rest = clean(rest[0].text), rest[1:]
    amount_words, title = split_amount(rest)
    return {
        "op_date": clean(first.text), "value_date": value_date, "text": [clean(w.text) for w in title], "page": page_no,
        "amount_words": amount_words, "extra_amount_words": [],
    }


def _finish_row(row: dict, debit_x1: float, credit_x1: float, warnings: list[str]) -> dict:
    words = row["amount_words"] or row["extra_amount_words"]
    amount = None
    if words:
        value = amount_of(words)
        if value is not None and value > 0:
            amount = -value if column_of(max(w.x1 for w in words), debit_x1, credit_x1) == "debit" else value
    desc = clean(" ".join(row["text"]))
    if amount is None:
        warnings.append(f"Page {row['page']}: no readable amount for {row['op_date']} “{desc[:60]}”; the line was skipped.")
        return {}
    try:
        booking = to_iso(row["op_date"])
        value_date = to_iso(row["value_date"]) if row["value_date"] else None
    except ValueError:
        warnings.append(f"Page {row['page']}: impossible date {row['op_date']} for “{desc[:60]}”; the line was skipped.")
        return {}
    return {"booking_date": booking, "value_date": value_date, "description": desc, "amount_minor": amount, "page": row["page"]}


def _balance_after_date(line: Line) -> int | None:
    """'Saldo iniziale al 30.06.2026 +794, 70' / 'Saldo finale al 30.09.2026 a Vostro credito +171, 01 €'."""
    text = line_text(line)
    m = re.search(r"\d{2}\.\d{2}\.\d{4}(.*)$", text)
    if not m:
        return None
    tail = m.group(1).replace("a Vostro credito", " ").replace("a Vostro debito", " ")
    value = parse_amount(re.sub(r"€", "", tail))
    if value is not None and "debito" in m.group(1) and value > 0:
        value = -value
    return value


def _totals(line: Line, debit_x1: float, credit_x1: float) -> tuple[int | None, int | None]:
    """'Totali  3è 905, 41 €   3è 281, 72 €' -> (debits, credits): pieces left of the middle between the columns are debits."""
    mid = (debit_x1 + credit_x1) / 2
    pieces = [w for w in line.words[1:] if is_piece(w)]
    left = [w for w in pieces if w.x1 < mid]
    right = [w for w in pieces if w.x1 >= mid]
    return amount_of(left), amount_of(right)


def extract_from_pages(pages: list[list[Word]]) -> dict:
    """The statement from the words of each page (see `extract` for the PyMuPDF wrapper)."""
    rows: list[dict] = []
    warnings: list[str] = []
    opening = closing = total_debits = total_credits = None
    end_date = None
    pending: dict | None = None
    in_table = False
    done = False
    saw_table = False

    def close_pending() -> None:
        nonlocal pending
        if pending is not None:
            r = _finish_row(pending, edges_debit, edges_credit, warnings)
            if r:
                rows.append(r)
            pending = None

    edges_debit, edges_credit = 431.0, 531.0
    for page_no, words in enumerate(pages, start=1):
        lines = group_lines(explode(words))
        for line in lines:
            t = line_text(line)
            m = re.match(r"^AL (\d{2}\.\d{2}\.\d{4})$", t)
            if m and end_date is None:
                end_date = m.group(1)
        header = column_edges(lines)
        if header is None or done:
            # Page 1 (summary) and the pages after the table hold balances and fees, not movements.
            for line in lines:
                t = line_text(line)
                if done and closing is None and t.startswith("Saldo finale al"):
                    closing = _balance_after_date(line)
            continue
        saw_table = True
        idx, edges_debit, edges_credit, desc_x0 = header
        # The opening balance line sits above the first table header.
        for line in lines[:idx]:
            if line_text(line).startswith("Saldo iniziale al") and opening is None:
                opening = _balance_after_date(line)
        for line in lines[idx + 1:]:
            t = line_text(line)
            if FOOTER_RE.match(t):
                continue
            if t.startswith("Totali"):
                close_pending()
                total_debits, total_credits = _totals(line, edges_debit, edges_credit)
                done = True
                continue
            if done:
                if closing is None and t.startswith("Saldo finale al"):
                    closing = _balance_after_date(line)
                continue
            row = _new_row(line, page_no, desc_x0)
            if row is not None:
                close_pending()
                pending = row
            elif pending is not None:
                detail = [w for w in line.words if w.x0 >= desc_x0 - 5]
                pending["text"].extend(clean(w.text) for w in detail)
                # An amount can sit on a later line when the title wraps: only a right-aligned amount in a column counts.
                amount, _ = split_amount(detail)
                if amount and min(abs(amount[-1].x1 - edges_debit), abs(amount[-1].x1 - edges_credit)) <= 4:
                    pending["extra_amount_words"].extend(amount)
        if done:
            close_pending()
    close_pending()
    if not saw_table:
        raise StatementError("this does not look like an Intesa Sanpaolo statement (no movements table found)")
    return _result(rows, warnings, opening, closing, total_debits, total_credits, end_date)


def _result(rows, warnings, opening, closing, total_debits, total_credits, end_date) -> dict:
    debits = -sum(r["amount_minor"] for r in rows if r["amount_minor"] < 0)
    credits = sum(r["amount_minor"] for r in rows if r["amount_minor"] > 0)
    checks = []

    def check(name: str, expected: int | None, found: int) -> None:
        if expected is None:
            warnings.append(f"The statement's {name} could not be read, so that check was not made.")
            return
        checks.append({"name": name, "expected_minor": expected, "found_minor": found, "ok": expected == found})

    check("total debits", total_debits, debits)
    check("total credits", total_credits, credits)
    if opening is not None and closing is not None:
        check("closing balance (opening - debits + credits)", closing, opening - debits + credits)
    else:
        warnings.append("The opening or closing balance could not be read, so the balance check was not made.")
    return {
        "bank": "intesa", "currency": "EUR", "period_end": to_iso(end_date) if end_date else None,
        "opening_minor": opening, "closing_minor": closing, "total_debits_minor": total_debits, "total_credits_minor": total_credits,
        "rows": rows, "checks": checks, "warnings": warnings, "reconciled": bool(checks) and all(c["ok"] for c in checks) and not any("skipped" in w for w in warnings),
    }


def extract(pdf: bytes | str) -> dict:
    """Read a statement PDF (bytes or a path)."""
    import pymupdf  # imported here so the row logic can be tested without PyMuPDF installed

    doc = pymupdf.open(stream=pdf, filetype="pdf") if isinstance(pdf, (bytes, bytearray)) else pymupdf.open(pdf)
    try:
        if doc.page_count > MAX_PAGES:
            raise StatementError(f"the PDF has {doc.page_count} pages; at most {MAX_PAGES} are read")
        pages = [[Word(w[0], w[1], w[2], w[3], w[4]) for w in page.get_text("words")] for page in doc]
    finally:
        doc.close()
    if not any(pages):
        raise StatementError("the PDF has no text layer (a scan without OCR cannot be read)")
    return extract_from_pages(pages)
