-- Statements can also be imported from PDF (Intesa Sanpaolo "estratto conto"): the batch records the format like the others.
ALTER TABLE finance.import_batch DROP CONSTRAINT import_batch_format_check;
ALTER TABLE finance.import_batch ADD CONSTRAINT import_batch_format_check CHECK (format IN ('csv', 'ofx', 'qif', 'pdf'));
