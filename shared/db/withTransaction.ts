/**
 * Purpose: Canonical database transaction helper entrypoint re-exporting replica-set-aware withTransaction.
 * Inputs/Outputs: See shared/auth/backend/transaction.ts.
 * Side Effects: None.
 */
export { sessionOpt, withTransaction } from '../auth/backend/transaction.js';
