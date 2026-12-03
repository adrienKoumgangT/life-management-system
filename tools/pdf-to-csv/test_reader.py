import io
import unittest

import intesa_estratto_conto_reader as r


def row(tokens, op="02.01.2025", val="31.12.2024"):
    return r.parse_row({"data_operazione": op, "data_valuta": val, "tokens": tokens})


class AmountTests(unittest.TestCase):
    def test_amounts(self):
        self.assertEqual(r.normalize_amount("38,76"), 38.76)
        self.assertEqual(r.normalize_amount("1.043,00"), 1043.0)
        self.assertEqual(r.normalize_amount("l043,00"), 1043.0)  # OCR read a leading 1 as l (original behaviour)
        self.assertIsNone(r.normalize_amount("COD.5399321/000025"))
        self.assertIsNone(r.normalize_amount("15:08"))

    def test_split_amount(self):
        amt, s, e = r.find_amount_in_tokens(["x", "1.", "043,00"])
        self.assertEqual((amt, s, e), (1043.0, 1, 3))


class RowTests(unittest.TestCase):
    POS = ("Pagamento Tramite POS CONAD SUPERMERCATO VIA TENN31/12- 15:08 - Carta n.5167 XXXX XXXX XX17ABI : 09517 COD.5399321/000025").split()

    def test_pos_payment_is_a_debit(self):
        out = row(self.POS + ["38,76"])
        self.assertEqual(out["addebiti"], 38.76)
        self.assertIsNone(out["accrediti"])
        self.assertTrue(out["descrizione"].startswith("Pagamento Tramite POS CONAD"))
        self.assertNotIn("38,76", out["descrizione"])

    def test_vostro_favore_is_a_credit(self):
        out = row("Bonifico a Vostro favore Disposto da Mario Rossi 1.500,00".split())
        self.assertEqual(out["accrediti"], 1500.0)
        self.assertIsNone(out["addebiti"])

    def test_two_amounts_are_debit_then_credit(self):
        out = row("Storno commissioni 2,00 5,00".split())
        self.assertEqual((out["addebiti"], out["accrediti"]), (2.0, 5.0))
        self.assertEqual(out["descrizione"], "Storno commissioni")

    def test_no_amount(self):
        out = row("Saldo iniziale".split())
        self.assertEqual((out["addebiti"], out["accrediti"]), (None, None))


class CsvTests(unittest.TestCase):
    def test_csv_matches_the_importer_format(self):
        buf = io.StringIO()
        r.write_csv([row(RowTests.POS + ["38,76"]), row("Pagamento POS PULCINELLA 16,70".split())], buf)
        lines = buf.getvalue().splitlines()
        self.assertEqual(lines[0], "data_operazione,data_valuta,descrizione,addebiti,accrediti")
        self.assertTrue(lines[1].endswith(",38.76,"))
        self.assertTrue(lines[2].endswith(",16.70,"))  # two decimals, never 16.7


if __name__ == "__main__":
    unittest.main()
