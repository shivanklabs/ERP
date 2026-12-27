# Finance API

Mounted under /api/finance. All routes require an active session, completed password change and IT_CELL_ADMIN or an explicitly authorized STAFF account. Writes require the shared CSRF header. IT Cell alone manages grants. Grants give college-wide Finance access and are checked on each request.

| Endpoint | Purpose |
| --- | --- |
| GET /workspace | Actor name, access type and fee structures |
| POST /structures | Unique code, title, semester, ISO date and grossPaise |
| POST /invoices | Active studentId, code, scholarshipPaise and optional award name |
| POST /void | invoiceNo and reason, only before any receipt |
| GET /ledger | Exact ID search q, status, code and page. Totals across matched rows and 20 invoices per page |
| POST /batch | Preview or issue a fee for up to 100 IDs. Recheck the list after an interruption. Each invoice is independent and unique by student and fee. |
| POST /receipts | Record an already received payment with a unique slip or deposit reference. The atomic update checks current balance and invoice state. |
| POST /reversals | IT Cell correction with reason. The original stays in history. It cannot be reversed twice. |
| POST /vouchers, /decisions, /settlements | Submit vendor bill, review by another authorized user, then record full settlement |
| POST /movements | Record other income or a cash to bank transfer in either direction |
| POST /budgets | IT Cell sets a financial year limit per department and category |
| GET /books | from and to as inclusive ISO dates in India, year as the April start year. Includes current payables and dues regardless of range. |
| POST /matches | Check bank reference, direction and amount against one statement line |
| POST /counts | Save cash on hand, expected closing and discrepancy explanation |
| GET /fines | Current Library fines for studentId |
| POST /reviews | Match or dispute an issueCode and amountPaise against the live source |
| GET, POST /access | List grants or set enabled for a staff loginId |

The Student and guardian views consume the existing read-only provider. Original synthetic snapshots are shown only before the first live invoice. Library remains authoritative for settlements. Offline recording only. No gateway, transfer or refund execution is enabled.

## Verification

Run `npm run test:finance` from the root. To include the HTTP suite, set `$env:FINANCE_TEST_MONGO_PORT='27017'` in PowerShell with a local MongoDB running. The suite creates and drops only its own randomly named test database.

For an isolated local demonstration, point the ERP API at `mongodb://127.0.0.1:27017/finance_demo` using MONGODB_URI and follow the repository setup for the session secret and bootstrap admin. Run `npm run seed:finance` from the root to insert three synthetic invoices and two receipts. The script always uses the local finance_demo database on FINANCE_TEST_MONGO_PORT or 27017 and leaves existing rows intact. It creates no users. Seed the demo students separately with the repository's student seed against that same database to try issuing new invoices.
