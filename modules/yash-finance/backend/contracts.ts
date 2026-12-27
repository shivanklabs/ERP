import { registerFinanceContractProvider, type StudentFeeContractPayload } from '../../dev-student/backend/src/contracts/crossModuleContracts.js';
import { registerFinanceSyncProvider } from '../../saurabh-library/backend/src/contracts.js';
import { Invoice } from '../database/models.js';
import { statement } from './ledger.js';

export function initFinance() {
  registerFinanceSyncProvider({ isFinanceReady: () => true });
  registerFinanceContractProvider({
    async getStudentFeeSummary(studentId) {
      const bills = await Invoice.find({ studentId }).sort({ dueDate: 1 });
      if (bills.length) return statement(bills);
      // Registering a live provider bypasses the Student module's demo fallback.
      const demo = await Invoice.db.collection<StudentFeeContractPayload & { studentId: string }>(
        'student_finance_contract_snapshots'
      ).findOne({ studentId: studentId.toUpperCase() });
      const empty = statement([]);
      if (!demo) return { ...empty, available: false, source: 'unavailable', note: 'No fees published yet.' };
      return { ...empty, source: 'yash-finance-contract-snapshot', note: 'Read-only sample statement.',
        invoices: demo.invoices ?? [], receipts: demo.receipts ?? [], totalBilled: demo.totalBilled ?? 0,
        totalPaid: demo.totalPaid ?? 0, totalDue: demo.totalDue ?? 0 };
    },
  });
}
