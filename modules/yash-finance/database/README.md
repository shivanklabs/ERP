# Finance records

Mongoose models are in models.ts. FinanceStructure holds a unique fee code, semester, amount and due date. FinanceInvoice snapshots the terms, award and embedded receipts. Amounts are integer paise. Only one active invoice per student and structure is allowed. Void metadata preserves the original record. FinanceFineReview stores the amount checked and decision per student and library issue. FinanceAccess stores IT Cell grants by user ID. Shared AuditLog records sensitive operations.

No migration is required for an empty local database. Keep unique indexes enabled. Only the isolated demo and test fixtures insert receipts pending an approved payment workflow.
