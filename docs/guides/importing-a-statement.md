# Importing a bank statement

Works with the CSV that `tools/pdf-to-csv` makes from an Intesa Sanpaolo PDF, with other banks' CSV exports, and with OFX/QFX and QIF files.
A sample is in `docs/samples/intesa-example.csv`.

## 1. Get a file
- **Intesa PDF:** `python tools/pdf-to-csv/intesa_estratto_conto_reader.py statement.pdf -o statement.csv`
- **Any bank CSV:** the importer finds the columns by name. Recognised: date (`data_operazione`, `data`, `date`…), value date (`data_valuta`),
  description (`descrizione`, `causale`, `description`…), debit/credit (`addebiti`/`accrediti`, `uscite`/`entrate`, `debit`/`credit`) or one
  signed amount (`importo`, `amount`). Delimiter, decimal separator (`38.76` and `1.043,00`) and date format (`02.01.2025`, `02/01/2025`,
  `2025-01-02`) are detected.

## 2. Read it
**Import → New import.** Choose the ledger account the statement belongs to (for example `Assets:Bank:Checking`, or a card under
`Liabilities`) and the file, then **Read statement**. If the lines look wrong (wrong dates or amounts), open *File settings*: set the delimiter,
the decimal separator or the date format, or flip the signs for banks that export spending as positive numbers, and read again after
discarding the first attempt.

## 3. Review
Nothing is in your ledger yet. Each line has an **action**:
- **Create**: becomes a transaction (statement account and the category you choose).
- **Link to my entry**: the line matches something you typed by hand (same amount, within 4 days). That entry is marked reconciled; no duplicate.
- **Skip**: ignore the line. Lines already imported before are skipped automatically.

Tabs: **Needs attention** (no decision or no category), **Matches**, **Duplicates**, **Skipped**. Pick a category from the list, or select several lines and
set one category for all of them. **More** lets you set payee, person, tags and a cleaner description.

**Make rule from this line** creates a rule such as “contains `conad supermercato`, money out → Expenses:Food:Groceries”. Rules are applied to the
lines still waiting and to every later import, so the review gets shorter each month. Lines without a rule get the category you used for the
same shop before (tagged *learned*). Manage rules on the **Rules** page.

## 4. Commit
**Commit** is available when no line is undecided and every line to create has a category. It writes everything in one step. Check
**Accounts**: the balance should now match the statement. Compare the register of the account with the bank at the statement's last date.

## 5. If something is wrong
- Not committed yet: **Discard**, adjust the file settings, read again.
- Already committed: **Roll back** (with a reason). Created transactions are voided, linked entries return to how they were, and the lines can be imported again.
- A single wrong transaction: edit or void it in **Transactions**; voiding frees its line for a later import.

## Importing the same period twice
Safe. Lines already in the ledger are recognised, also when two files overlap (for example January 1–20 and January 15–31). Two identical purchases on the
same day stay two lines.

## Good to know
- **Transfers between two of your own accounts** appear in both statements. Create it once (category = the other account) and **skip** the
  matching line in the other statement.
- The first import into a ledger you already filled by hand is the best test: most lines should show up under **Matches**.
- Files are limited to 10 MB and 5000 lines; split bigger exports by period.
