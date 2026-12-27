# Finance records

Mongoose models are in models.ts. FinanceStructure holds a unique fee code, semester, amount and due date. FinanceInvoice snapshots the terms, award and embedded receipts. Amounts are integer paise. Only one active invoice per student and structure is allowed. Void metadata preserves the original record. FinanceFineReview stores the amount checked and decision per student and library issue. FinanceAccess stores IT Cell grants by user ID. Shared AuditLog records sensitive operations.

No migration is required for an empty local database. Keep unique indexes enabled. Receipts embed the recording account and optional reversal metadata. Receipt numbers remain reserved after a correction. Existing synthetic receipts use Demo clearing so they do not affect physical cash or bank totals.

The models in books.ts store vendor vouchers, other movements, annual budgets, manual bank matches and cash counts. Vendor bills retain their reviewer and settlement together. The journal derives debit and credit rows from these documents and invoices. Reversals post a separate opposite entry on the correction date. All money fields, including amount, limit and counted, use integer paise.

Report boundaries use India time. Cash and bank openings are computed from earlier recorded entries, starting at zero. Current reports scan source documents and paginate in the browser. Benchmark with expected college volumes and move aggregation to indexed period queries before a large deployment. The separate audit log write does not have a transaction guarantee with the source write on standalone MongoDB.
