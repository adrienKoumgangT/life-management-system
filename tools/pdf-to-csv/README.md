# PDF to CSV tools

`intesa_estratto_conto_reader.py` turns an Intesa Sanpaolo *estratto conto* PDF into the CSV the **Import** page reads:

```bash
pip install -r requirements.txt
python intesa_estratto_conto_reader.py "20250331_Estratto conto.pdf" -o transactions.csv
python -m unittest -v test_reader        # row logic tests, no PDF needed
```

Then in the app: **Import** → choose the account → upload `transactions.csv`.

- Columns: `data_operazione, data_valuta, descrizione, addebiti, accrediti`; dates `DD.MM.YYYY`; amounts with a dot and two decimals.
- A line with a single amount is a **debit** unless its text contains "vostro favore" (a credit). Two amounts are read as debit then credit.
- The script reports lines without an amount; the importer skips them and lists them as warnings. Check the CSV when that happens.
- `original_intesa_estratto_conto_reader.py.txt` is the script as first written, for comparison.

Milestone M5 turns this into a small service so the app can read PDFs directly.
