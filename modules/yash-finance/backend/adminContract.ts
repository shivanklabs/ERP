import mongoose from 'mongoose';
import {
  assertNotStale,
  ControlPlaneError,
  registerAdminContract,
  type AdminModuleContract,
} from '../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { Invoice } from '../database/models.js';

/**
 * Purpose: Typed Admin Control Plane contract for yash-finance exposing fee policy metadata
 * and audited soft-void invoice override (never hard-deletes financial records).
 * Inputs: Registered via registerFinanceAdminContract() during server startup.
 * Outputs: AdminModuleContract for 'finance'.
 * Side Effects: Soft-voids FinanceInvoice when executed by IT_CELL_ADMIN with reason and concurrency check.
 */
export const financeAdminContract: AdminModuleContract = {
  moduleId: 'finance',
  label: 'Finance Cell',
  description: 'Fee policy flags and audited invoice soft-void overrides.',
  policies: [
    {
      key: 'readOnlyMode',
      label: 'Finance Read-Only Mode',
      type: 'boolean',
      defaultValue: false,
      description: 'Temporarily freeze new fee postings across the Finance portal.',
    },
    {
      key: 'lateFeeEnabled',
      label: 'Enable Late Fee Rules',
      type: 'boolean',
      defaultValue: false,
    },
    {
      key: 'defaultDueGraceDays',
      label: 'Invoice Due Grace Days',
      type: 'number',
      defaultValue: 7,
      min: 0,
      max: 30,
    },
  ],
  overrides: {
    voidInvoice: {
      key: 'voidInvoice',
      label: 'Void Fee Invoice',
      description: 'Soft-voids a FinanceInvoice (accepts invoiceNo or _id) with 409 concurrency check.',
      danger: true,
      handler: async ({ actor, targetId, reason, expectedUpdatedAt }) => {
        const filter = mongoose.isValidObjectId(targetId)
          ? { _id: targetId }
          : { invoiceNo: targetId.trim() };
        const inv = await Invoice.findOne(filter);
        if (!inv) throw new ControlPlaneError(404, 'Finance invoice not found.');
        assertNotStale(expectedUpdatedAt, (inv as { updatedAt?: Date }).updatedAt);
        if (inv.voidedAt) throw new ControlPlaneError(409, 'Invoice is already voided.');

        const before = {
          invoiceNo: inv.invoiceNo,
          studentId: inv.studentId,
          voidedAt: null,
          voidReason: inv.voidReason ?? '',
        };
        inv.voidedAt = new Date();
        inv.voidReason = reason;
        inv.voidedBy = actor.loginId;
        await inv.save();

        return {
          before,
          after: {
            invoiceNo: inv.invoiceNo,
            studentId: inv.studentId,
            voidedAt: inv.voidedAt.toISOString(),
            voidReason: reason,
          },
          targetLabel: inv.invoiceNo,
          summary: `Voided invoice ${inv.invoiceNo} (${inv.studentId}) via Control Plane.`,
        };
      },
    },
  },
};

/**
 * Purpose: Register yash-finance's Admin Control Plane contract during API server startup.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Adds financeAdminContract to AdminContractRegistry.
 */
export function registerFinanceAdminContract(): void {
  registerAdminContract(financeAdminContract);
}
