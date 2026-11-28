# ADR 0005: Contacts (people) and payees are different things

**Status:** accepted (M2)

- A **payee** is the label on a transaction: a shop, landlord, employer.
It can carry a default category (suggested in the form) and drives search and reports by merchant.
- A **contact** (`core.contact`, kind `person` or `organization`) is *who the money went to or came from*.
It lives in `core` because Travel and Projects will need people too.
- A transaction has an optional `payee_id` and an optional `contact_id`.
A payee may be linked to a contact; when a payee is chosen and no contact is given, the payee's contact is filled in.
(To record a transaction with no contact for such a payee, unlink the payee or use a different one.)
- "Sent" in the contact report means outflows from asset accounts plus charges on liability accounts;
"received" means inflows to asset accounts.
A transfer between your own accounts that is tagged with a contact would count on both sides, so do not attach contacts to own-account transfers.
- Contacts are archived, not deleted, so history stays readable.
Names are unique among active contacts (case-insensitive).
- Permissions: `core:contact:read` and `core:contact:write` (owner, admin, member write; viewer, accountant read).
