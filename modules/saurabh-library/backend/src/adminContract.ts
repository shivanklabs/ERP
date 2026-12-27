import mongoose from 'mongoose';
import {
  assertNotStale,
  ControlPlaneError,
  registerAdminContract,
  type AdminModuleContract,
} from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { BookIssue } from '../../database/models/BookIssue.js';
import { returnIssuedBook, updateIssueFineStatus } from './libraryService.js';

/**
 * Purpose: Typed Admin Control Plane contract for saurabh-library exposing configurable policies
 * and safe service-backed emergency overrides (never raw Mongoose updates).
 * Inputs: Registered via registerLibraryAdminContract() during server startup.
 * Outputs: AdminModuleContract for 'library'.
 * Side Effects: Delegates mutations to returnIssuedBook / updateIssueFineStatus.
 */
export const libraryAdminContract: AdminModuleContract = {
  moduleId: 'library',
  label: 'Library',
  description: 'Department circulation policies and emergency issue/fine overrides.',
  policies: [
    {
      key: 'fineRatePerDay',
      label: 'Fine Rate Per Day (INR)',
      type: 'number',
      defaultValue: 5,
      min: 0,
      max: 100,
      description: 'Default overdue fine charged per day when no department override exists.',
    },
    {
      key: 'graceDays',
      label: 'Grace Days',
      type: 'number',
      defaultValue: 0,
      min: 0,
      max: 7,
      description: 'Number of overdue days exempted before fine accrual starts.',
    },
    {
      key: 'defaultLoanDays',
      label: 'Default Loan Period (Days)',
      type: 'number',
      defaultValue: 14,
      min: 1,
      max: 30,
    },
    {
      key: 'studentMaxIssues',
      label: 'Student Max Concurrent Issues',
      type: 'number',
      defaultValue: 5,
      min: 1,
      max: 15,
    },
  ],
  overrides: {
    forceReturn: {
      key: 'forceReturn',
      label: 'Force Return Book',
      description: 'Marks an active BookIssue as returned via libraryService.returnIssuedBook.',
      danger: true,
      handler: async ({ actor, targetId, reason, expectedUpdatedAt }) => {
        if (!mongoose.isValidObjectId(targetId)) {
          throw new ControlPlaneError(400, 'Invalid Library BookIssue ID.');
        }
        const beforeDoc = await BookIssue.findOne({ _id: targetId, deletedAt: null })
          .select('issueCode status returnedAt fineAmount fineStatus updatedAt')
          .lean();
        if (!beforeDoc) throw new ControlPlaneError(404, 'Library BookIssue not found.');
        assertNotStale(expectedUpdatedAt, (beforeDoc as { updatedAt?: Date }).updatedAt);

        const before = {
          issueCode: beforeDoc.issueCode,
          status: beforeDoc.status,
          fineAmount: beforeDoc.fineAmount,
          fineStatus: beforeDoc.fineStatus,
        };
        const result = await returnIssuedBook(actor, targetId, reason);
        return {
          before,
          after: {
            issueCode: beforeDoc.issueCode,
            status: 'returned',
            fineAmount: result.fineAmount ?? beforeDoc.fineAmount,
            fineStatus: result.fineStatus ?? beforeDoc.fineStatus,
          },
          targetLabel: beforeDoc.issueCode,
          summary: `Force-returned ${beforeDoc.issueCode} via Control Plane.`,
        };
      },
    },
    waiveFine: {
      key: 'waiveFine',
      label: 'Waive Pending Fine',
      description: 'Waives a pending overdue fine via libraryService.updateIssueFineStatus.',
      danger: true,
      handler: async ({ actor, targetId, reason, expectedUpdatedAt }) => {
        if (!mongoose.isValidObjectId(targetId)) {
          throw new ControlPlaneError(400, 'Invalid Library BookIssue ID.');
        }
        const beforeDoc = await BookIssue.findOne({ _id: targetId, deletedAt: null })
          .select('issueCode status fineAmount fineStatus fineNote updatedAt')
          .lean();
        if (!beforeDoc) throw new ControlPlaneError(404, 'Library BookIssue not found.');
        assertNotStale(expectedUpdatedAt, (beforeDoc as { updatedAt?: Date }).updatedAt);

        const before = {
          issueCode: beforeDoc.issueCode,
          fineAmount: beforeDoc.fineAmount,
          fineStatus: beforeDoc.fineStatus,
          fineNote: beforeDoc.fineNote ?? '',
        };
        const result = await updateIssueFineStatus(actor, targetId, {
          fineStatus: 'waived',
          fineNote: reason,
        });
        return {
          before,
          after: {
            issueCode: beforeDoc.issueCode,
            fineAmount: result.fineAmount,
            fineStatus: result.fineStatus,
            fineNote: reason,
          },
          targetLabel: beforeDoc.issueCode,
          summary: `Waived ₹${result.fineAmount} fine on ${beforeDoc.issueCode} via Control Plane.`,
        };
      },
    },
  },
};

/**
 * Purpose: Register saurabh-library's Admin Control Plane contract during API server startup.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Adds libraryAdminContract to AdminContractRegistry.
 */
export function registerLibraryAdminContract(): void {
  registerAdminContract(libraryAdminContract);
}
