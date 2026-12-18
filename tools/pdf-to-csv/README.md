# PDF statements (Intesa Sanpaolo)

Reads an Intesa Sanpaolo *estratto conto* PDF and **checks what it read against the statement itself**.

- `intesa.py`: the reader (PyMuPDF). Whether an amount is a debit or a credit comes from the **column** it sits in (Addebiti or Accrediti), not from the wording.
  The PDF text layer is often OCR output (a thousands dot can show up as "è": `3è 905, 41` is 3.905,41); that is handled.
- Every statement carries control totals. After reading, three checks are made: the sum of the debit lines = the printed debit total, the sum of the credit
  lines = the printed credit total, and opening balance − debits + credits = closing balance. If one fails, a line was misread and the app says so on the
  review page before anything is committed. The three statements of 2026 reconcile exactly.
- `server.py`: a small HTTP service the API calls (`POST /v1/extract/intesa`, body = the PDF). Internal only: it publishes no port, runs read-only without
  privileges, and keeps nothing. It starts with `make up` (service `pdf` in `docker-compose.yml`).
- `intesa_estratto_conto_reader.py`: the same reader as a command line tool that writes a CSV, if you want to look at the rows first.

In the app: **Import** → choose the account → choose the PDF → *Read statement*. Re-importing a PDF (or a CSV of the same period) marks the lines that are already there as duplicates.

```bash
pip install -r requirements.txt
python intesa_estratto_conto_reader.py "statement.pdf" -o transactions.csv   # prints the three checks; exit status 2 if one fails
python -m unittest -v test_reader                                            # or: make pdf-test (synthetic statements, no real data)
```

Limits: only the Intesa Sanpaolo current account layout is read (another bank needs its own reader and endpoint); the PDF needs a text layer (a phone photo
does not have one); at most 80 pages and 20 MB. `data/` holds your own statements and is not part of the image.
`original_intesa_estratto_conto_reader.py.txt` is the first script, kept for comparison: on the Q3 2026 statement it read 5,199.66 of debits against 3,905.41 printed.
