# Tracking a real month by hand

The goal of M2 is simple: record one real month and trust the numbers. This is the routine that works.

## One-time setup (20 minutes)

1. **Accounts → Create starter accounts.** Rename or add what you actually use (your real bank, cards, cash).
   Add one account per place money sits: `Assets:Bank:Intesa`, `Assets:Cash`, `Liabilities:Credit Card`.
2. **Opening balances.** On the day you start, record one transaction per account using **Custom split**:
   - `Assets:Bank:Intesa`  `+1234.56` (what is in the account today)
   - `Equity:Opening Balances`  `-1234.56`
   For a credit card you owe 300: `Liabilities:Credit Card  -300.00` and `Equity:Opening Balances  +300.00`.
   Check **Accounts**: every balance must match your bank app. Fix now, not later.
3. **People.** Add the people you regularly send money to (landlord, family, friends) on **People**.
   Add payees for places you visit often and set a default category; the form will suggest it.

## Every day (2 minutes)

Use **Transactions → New transaction**:

| You did | Mode | Fields |
|---|---|---|
| Bought groceries | Expense | Paid from `Assets:Bank:Checking`, Category `Expenses:Food:Groceries` |
| Got your salary | Income | Received into `Assets:Bank:Checking`, Source `Income:Salary` |
| Moved cash to savings | Transfer | From checking, To savings |
| Sent money to a friend | Expense | Category `Expenses:Gifts and Donations` (or similar), set **Person** |
| Paid rent, shared with a flatmate | Custom split | rent expense `+500`, flatmate's reimbursement against `Assets:...`, bank `-...` |

Tips: use **tags** for projects that cross categories (`trip:japan-2027`); mark things you have not seen on the statement
yet as **Pending**.

## Every week (5 minutes): reconcile

Open an account (Accounts → click it) and compare the **running balance** with the bank app at the same date.
If they differ, look for a missing or duplicated transaction on that day. Do not edit the balance: fix the transaction.

## Month end (10 minutes)

1. Reports → pick the month. Check **Income**, **Spent** and **Net**.
2. Scan **Where the money went** for categories that look wrong; open Transactions filtered by that account.
3. Check **People and organisations** for money sent or received.
4. Every account's balance should match the bank's closing balance on the last day.

## Fixing mistakes

- Wrong amount or category: **Edit**. The previous version is kept in the history and the change is in the audit log.
- Entered twice or not real: **Void** with a reason. It disappears from balances and reports.
- Never delete accounts; close them (balance must be zero) from the account settings when that screen arrives.

## Success check for M2

You can answer these from the app, and they match your bank statements:
what did I spend last month, per category; how much did I send to each person; what is the balance of every account.
