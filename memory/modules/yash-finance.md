# Yash — Finance Portal

2026-12-17 • Based on the team's yash branch. Finance owns modules/yash-finance, mounted at /finance and /api/finance. Only the shared application registration, routing and workspace files are needed outside Finance.

IT Cell can access directly and delegate college-wide Finance access to individual STAFF accounts. Student and verified guardian fee views use the existing contract. The ledger includes scholarship-adjusted invoices, receipt history, filtered totals and page CSV exports. Library review decisions never settle fines. Offline recording was approved separately. Live payment processing remains deferred.

See the module backend, database and frontend READMEs for local demo, tests and contracts. The isolated fixture uses finance_demo. No real financial records or credentials are included.

## Accountant workflows

Finance-only follow-up on the yash base. Adds group billing with preview, offline receipts and corrections, fee ageing, dual review for bills, manual settlements, income and transfers, manual bank matching, cash counts, April–March budgets, journals, period trial balance and operating reports. See the three Finance READMEs for scope and accounting assumptions. No new dependencies. The application never initiates a transfer. Tests use FINANCE_TEST_MONGO_PORT with a disposable database.

## Integration with main

Open /finance directly with the existing ERP credentials. Finance reuses the shared session and supports temporary password changes. Staff grants follow the account ID through login renames. Finance tests read through the existing Student, Parent and Communication APIs and exercise Library reviews. Other portals and shared routing remain unchanged. Use the Finance ledger to check reversals, since independent Admin calculations may differ.

## Phase 2–3 Fee Notice Studio (2027-01-01)

- Added `backend/feeNoticeStudio.ts` (`matchPendingInvoiceFilter`, `POST /api/finance/notices/{preview,send}`) and `frontend/src/FeeNoticeStudio.tsx` (**Fee notices** tab in `FinancePortal.tsx`).
- Supports `OVERDUE`, `DUE_WITHIN_DAYS`, and `ALL_PENDING` + optional `semester`/`departmentId` filters, verified guardian resolution via `GuardianStudentLink`, `AuditLog` (`FEE_NOTICE_SENT`), and async `NotificationOutbox` / `ParentNotification` dispatch.
- `test:finance`: **5 unit pass, 0 fail, 1 env-gated HTTP skip**.
