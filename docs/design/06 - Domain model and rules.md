## 6. Domain model and rules

### 6.1 Core entities

| Entity | Description | Key rules |
| --- | --- | --- |
| User | A person who can sign in | Email stored lower-case and unique; status active, disabled, or pending |
| Credential | Password, TOTP seed, recovery code (passkey later) | One password and one TOTP per user; recovery codes unique per user |
| Session | A signed-in device | Stores only the hash of the cookie value; can be `mfa_pending`; absolute expiry plus idle timeout |
| Workspace | The unit of data ownership and sharing | Every future data row belongs to one workspace |
| Membership | User in workspace with a role | At least one owner per workspace |
| Role and role permission | Named bundle of permissions | Seeded by migration |
| Resource grant | Permission on a single resource for one user | Requires membership |
| API token | Scoped machine credential | Stores only the hash of the secret; pinned to a workspace |
| Audit event | Immutable record of an action | Hash chained; update and delete are blocked by a trigger |
| File | Metadata of an object in storage | Status `pending` or `ready`; key unique |
| Outbox event and job | Reserved for asynchronous work | Not yet consumed |

| Table | Purpose |
| --- | --- |
| `core.contact` | People and organisations; archived instead of deleted; unique active name per workspace |
| `finance.account` | Account tree with path, type, currency, group flag, open and close dates |
| `finance.payee` | Payee with optional default account and optional contact |
| `finance.transaction` | Header: date, description, status, notes, payee, contact, version, idempotency key, void info |
| `finance.posting` | Account, signed amount in minor units, currency, memo, position |
| `finance.tag`, `finance.transaction_tag` | Tags and their links |
| `finance.transaction_revision` | Snapshot of every previous version (edit or void) |

All access goes through `api.*` routines (ADR 0001). The app role cannot read these tables.

`finance.import_batch`, `finance.staged_transaction`, `finance.import_rule`; new columns on `finance.transaction`: `import_batch_id`,
`import_fingerprint` (unique among non-void transactions), `merchant_key`. Routines: `api.import_*` and `api.rule_*` (migrations `0013`, `0014`).

### 6.2 Error codes

| Database SQLSTATE | HTTP | API `code` | Meaning |
| --- | --- | --- | --- |
| LF400 | 400 | bad\_request | Invalid input |
| LF403 | 403 | forbidden | Not allowed (also closed registration, non-member) |
| LF404 | 404 | not\_found | Missing resource |
| LF409 | 409 | conflict | Duplicate, last owner |
| LF423 | 423 | locked | Account temporarily locked |
| (none) | 401 | unauthorized, invalid\_credentials | Not signed in or wrong credentials |
| (none) | 403 | step\_up\_required | Re-authenticate and retry |
| other | 500 | internal | Logged server-side, generic message to client |


| Code (detail) | Status | Meaning |
| --- | --- | --- |
| unbalanced | 400 | Postings do not sum to zero in a currency |
| placeholder\_account\_cannot\_hold\_postings | 400 | A group account was used |
| currency\_mismatch | 400 | Posting currency differs from the account's |
| account\_closed | 400 | Account closed before the booking date |
| invalid\_tag, too\_many\_tags | 400 | Tag format or count |
| version\_conflict | 409 | Transaction changed since it was loaded |
| transaction\_is\_void | 409 | Voided transactions cannot be edited |
| balance\_not\_zero | 409 | Closing an account with a balance |
| already\_seeded, account\_exists, payee\_exists, contact\_exists | 409 | Duplicates |


### 6.3 Accounting rules

- **Sign convention:** debit is positive, credit is negative. The database stores this raw sign.
- **Display sign:** assets and expenses show as stored; liabilities, income and equity are shown negated so that 'money owed' and 'income earned' read as positive numbers.
- **Balanced:** for each transaction and each currency the postings add up to zero.
- **Accounts:** a path like `Expenses:Food:Groceries`. Names cannot contain a colon. A child inherits its parent's type.
- **Group accounts:** flagged as placeholder, only for structure and roll-up.
- **Opening balances:** recorded as a transaction against `Equity:Opening Balances`.

#### 6.3.1 Examples

| Event | Postings (account, amount in minor units) |
| --- | --- |
| Groceries 45.20 EUR from checking | Expenses:Food:Groceries +4520, Assets:Bank:Checking -4520 |
| Salary 2000.00 | Assets:Bank:Checking +200000, Income:Salary -200000 |
| Move 100.00 to savings | Assets:Bank:Savings +10000, Assets:Bank:Checking -10000 |
| Charge 30.00 on the credit card | Expenses:Shopping +3000, Liabilities:Credit Card -3000 |
| Pay the card 300.00 | Liabilities:Credit Card +30000, Assets:Bank:Checking -30000 |

#### 6.3.2 Report definitions

| Report | Definition |
| --- | --- |
| Income | Sum of credits to income accounts, as a positive number |
| Spent | Sum of debits to expense accounts (refunds reduce it) |
| Net | Income minus spent |
| Spending by category | Expense postings grouped by the first two path segments |
| Sent to a person | Outflows from asset accounts plus charges on liability accounts, in transactions that have that person |
| Received from a person | Inflows to asset accounts in transactions that have that person |

All reports skip voided transactions, group by currency, and use the booking date.

### 6.3.3 People and payees

A payee is the label on a transaction. A person is who the money went to or came from. A payee may be linked to a person. Details in ADR 0005.


