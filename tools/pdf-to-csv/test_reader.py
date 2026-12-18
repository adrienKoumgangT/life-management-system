"""Tests for the statement reader. They build statements from word positions, so no PDF (and no real bank data) is needed.

    python -m unittest -v test_reader
"""
import unittest

import intesa
from intesa import Word

PAD = " "
DEBIT_X1, CREDIT_X1, DESC_X0 = 430.0, 531.0, 162.0


def w(x0, y, text, x1=None):
    return Word(x0, y, x1 if x1 is not None else x0 + 4.4 * len(text), y + 8, text)


def header(y):
    return [w(23, y, "Data"), w(42, y, "Operazione"), w(94, y, "Data"), w(113, y, "Valuta"), w(162, y, "Descrizione", DESC_X0 + 42),
            w(398, y, "Addebiti", DEBIT_X1), w(498, y, "Accrediti", CREDIT_X1)]


def money(y, amount, column):
    """An amount as the bank prints it: right-aligned in its column, figure-space padded, split after the comma."""
    whole, cents = amount.split(",")
    edge = DEBIT_X1 + 2 if column == "debit" else CREDIT_X1
    return [w(edge - 70, y, PAD * 6 + whole + ",", edge - 10), w(edge - 9, y, cents, edge)]


def row(y, op, val, title, amount, column, details=()):
    words = [w(23, y, op), w(94, y, val)] + [w(DESC_X0, y, title)] + money(y, amount, column)
    for i, d in enumerate(details, start=1):
        words.append(w(DESC_X0, y + 11 * i, d))
    return words


def fused(y, op, val, title, amount, column):
    """The title and the amount arrive as ONE word, joined by padding (seen in the real statements)."""
    whole, cents = amount.split(",")
    edge = DEBIT_X1 + 2 if column == "debit" else CREDIT_X1
    big = Word(247, y, edge - 10, y + 8, title + PAD * 25 + whole + ",")
    return [w(23, y, op), w(94, y, val), w(162, y, "Pagamento"), w(206, y, "su"), big, w(edge - 9, y, cents, edge)]


def page(*groups, top=None):
    words = []
    for g in groups:
        words += g
    return (top or []) + words


STATEMENT_TOP = [w(298, 41, "AL"), w(318, 41, "30.09.2026")]


class Amounts(unittest.TestCase):
    def test_reads_italian_amounts_and_ocr_thousands(self):
        self.assertEqual(intesa.parse_amount("2, 99"), 299)
        self.assertEqual(intesa.parse_amount(PAD * 5 + "16," + "01"), 1601)
        self.assertEqual(intesa.parse_amount("1.043,00"), 104300)
        self.assertEqual(intesa.parse_amount("3è 905, 41 €"), 390541)  # "è" is a misread thousands dot
        self.assertEqual(intesa.parse_amount("+794, 70"), 79470)
        self.assertEqual(intesa.parse_amount("- 3è 905, 41"), -390541)

    def test_refuses_what_is_not_an_amount(self):
        for text in ["", "abc", "12", "12,5", "1,234", "17:20", "5167", "01/07-"]:
            self.assertIsNone(intesa.parse_amount(text), text)

    def test_dates(self):
        self.assertEqual(intesa.to_iso("01.07.2026"), "2026-07-01")
        with self.assertRaises(ValueError):
            intesa.to_iso("31.02.2026")


class Words(unittest.TestCase):
    def test_a_padded_word_is_split_into_title_and_amount(self):
        out = intesa.explode([Word(247, 0, 432, 8, "DONALD'S" + PAD * 20 + "3,")])
        self.assertEqual([x.text for x in out], ["DONALD'S", "3,"])
        self.assertAlmostEqual(out[-1].x1, 432, delta=0.01)

    def test_amount_is_the_contiguous_run_at_the_end_of_the_line(self):
        pieces = [w(162, 0, "ORE"), w(190, 0, "17"), w(300, 0, "1è", 312), w(314, 0, "043,", 335), w(336, 0, "00", 345)]
        amount, rest = intesa.split_amount(pieces)
        self.assertEqual(intesa.parse_amount("".join(p.text for p in amount)), 104300)
        self.assertEqual([p.text for p in rest], ["ORE", "17"])  # the stray number far to the left stays in the title

    def test_no_amount_when_the_line_does_not_end_with_one(self):
        amount, rest = intesa.split_amount([w(162, 0, "PRESSO"), w(200, 0, "Glovo")])
        self.assertEqual((amount, len(rest)), ([], 2))


def build(rows2, rows3, debit_total, credit_total, closing):
    p1 = [w(23, 100, "Riepilogo")]
    p2 = page([w(23, 138, "Saldo"), w(45, 138, "iniziale"), w(73, 138, "al"), w(84, 138, "30.06.2026"), w(454, 138, "+794,", 521), w(523, 138, "70", 532)],
              header(152), *rows2, top=STATEMENT_TOP)
    totals = [w(162, 400, "Totali")] + money(400, debit_total, "debit") + [w(434, 400, "€")] + money(400, credit_total, "credit") + [w(534, 400, "€")]
    final = [w(8, 420, "Saldo"), w(50, 420, "finale"), w(79, 420, "al"), w(90, 420, "30.09.2026"), w(351, 420, "a"), w(359, 420, "Vostro"), w(392, 420, "credito"), w(500, 420, closing.split(",")[0] + ",", 518), w(521, 420, closing.split(",")[1], 532)]
    p3 = page([w(23, 790, "Pagina")], header(99), *rows3, totals, final, top=STATEMENT_TOP)
    return [p1, p2, p3]


# 794,70 - (2,99 + 16,00 + 1.043,10) + 958,00 = 690,61 ; debits 1.062,09 ; credits 958,00
ROWS2 = [
    fused(163, "01.07.2026", "27.06.2026", "POS", "2,99", "debit"),
    row(219, "08.07.2026", "08.07.2026", "Bonifico a Vostro favore disposto da: MITT.: ACME SRL", "958,00", "credit", ["COD.DISP.: 0126"]),
    row(275, "09.07.2026", "09.07.2026", "Pagamento Tramite POS", "16,00", "debit", ["IPER VIA ROMA 04/07- 18:47 -", "Carta n.5167 XXXX"]),
]
ROWS3 = [row(120, "10.07.2026", "10.07.2026", "Bonifico a Vostro debito", "1.043,10", "debit", ["AFFITTO"])]


class Statement(unittest.TestCase):
    def read(self, rows3=ROWS3, debit="1.062,09", credit="958,00", closing="+690,61"):
        return intesa.extract_from_pages(build(ROWS2, rows3, debit, credit, closing))

    def test_reads_rows_with_column_signs_and_reconciles(self):
        r = self.read()
        self.assertEqual([x["amount_minor"] for x in r["rows"]], [-299, 95800, -1600, -104310])
        self.assertEqual(r["rows"][0]["booking_date"], "2026-07-01")
        self.assertEqual(r["rows"][0]["value_date"], "2026-06-27")
        self.assertEqual((r["opening_minor"], r["closing_minor"], r["period_end"]), (79470, 69061, "2026-09-30"))
        self.assertTrue(r["reconciled"], r["checks"])
        self.assertEqual(len(r["checks"]), 3)

    def test_a_credit_is_decided_by_its_column_not_by_the_words(self):
        r = self.read()
        self.assertIn("Vostro debito", r["rows"][3]["description"])  # words say credit-like, column says debit
        self.assertLess(r["rows"][3]["amount_minor"], 0)

    def test_description_joins_title_and_details_without_padding(self):
        d = self.read()["rows"][2]["description"]
        self.assertEqual(d, "Pagamento Tramite POS IPER VIA ROMA 04/07- 18:47 - Carta n.5167 XXXX")
        self.assertNotIn(PAD, d)

    def test_a_row_with_the_amount_fused_to_its_title_is_read(self):
        r = self.read()
        self.assertEqual(r["rows"][0]["amount_minor"], -299)
        self.assertTrue(r["rows"][0]["description"].startswith("Pagamento su POS"))

    def test_a_misread_amount_fails_the_checks(self):
        bad = [row(120, "10.07.2026", "10.07.2026", "Bonifico", "1.043,19", "debit")]  # one digit off
        r = self.read(rows3=bad)
        self.assertFalse(r["reconciled"])
        failed = [c["name"] for c in r["checks"] if not c["ok"]]
        self.assertIn("total debits", failed)
        self.assertIn("closing balance (opening - debits + credits)", failed)

    def test_an_unreadable_amount_skips_the_row_and_says_so(self):
        bad = [[w(23, 120, "10.07.2026"), w(94, 120, "10.07.2026"), w(162, 120, "Bonifico"), w(400, 120, "1x3,10", 432)]]
        r = intesa.extract_from_pages(build(ROWS2, bad, "1.062,09", "958,00", "+690,61"))
        self.assertEqual(len(r["rows"]), 3)
        self.assertTrue(any("no readable amount" in x for x in r["warnings"]))
        self.assertFalse(r["reconciled"])

    def test_a_description_continues_on_the_next_page(self):
        pages = build(ROWS2, [[w(162, 110, "CONTINUA SULLA PAGINA DOPO")] + ROWS3[0]], "1.062,09", "958,00", "+690,61")
        r = intesa.extract_from_pages(pages)
        self.assertTrue(r["rows"][2]["description"].endswith("CONTINUA SULLA PAGINA DOPO"))
        self.assertTrue(r["reconciled"])

    def test_page_footers_do_not_leak_into_descriptions(self):
        pages = build(ROWS2, [[w(162, 800, "Pagina 3 di 3")]], "1.062,09", "958,00", "+690,61")
        self.assertNotIn("Pagina", " ".join(x["description"] for x in intesa.extract_from_pages(pages)["rows"]))

    def test_text_after_the_totals_line_is_not_a_movement(self):
        r = self.read()
        self.assertEqual(len(r["rows"]), 4)  # "Saldo finale" and the fee pages add nothing

    def test_a_document_without_a_movements_table_is_refused(self):
        with self.assertRaises(intesa.StatementError):
            intesa.extract_from_pages([[w(10, 10, "Fattura"), w(60, 10, "n.1")]])


if __name__ == "__main__":
    unittest.main()
