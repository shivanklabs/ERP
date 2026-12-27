import mongoose from 'mongoose';
import {
  assertNotStale,
  ControlPlaneError,
  registerAdminContract,
  type AdminModuleContract,
} from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { GuardianStudentLink } from '../../database/models/GuardianStudentLink.js';

/**
 * Purpose: Typed Admin Control Plane contract for shivank-parent exposing read-only guard policy
 * metadata and audited guardian-link revocation override.
 * Inputs: Registered via registerParentAdminContract() during server startup.
 * Outputs: AdminModuleContract for 'parent'.
 * Side Effects: Revokes GuardianStudentLink when executed by IT_CELL_ADMIN with reason and concurrency check.
 */
export const parentAdminContract: AdminModuleContract = {
  moduleId: 'parent',
  label: 'Parent Portal',
  description: 'Read-only guardian policy flags and emergency guardian link revocation.',
  policies: [
    {
      key: 'readOnlyEnforced',
      label: 'Enforce Read-Only Parent Access',
      type: 'boolean',
      defaultValue: true,
      description: 'Keeps all verified guardian links strictly read-only.',
    },
    {
      key: 'allowGuardianInquiries',
      label: 'Allow Guardian Inquiries',
      type: 'boolean',
      defaultValue: true,
    },
  ],
  overrides: {
    revokeGuardianLink: {
      key: 'revokeGuardianLink',
      label: 'Revoke Guardian-Student Link',
      description: 'Marks a GuardianStudentLink as revoked immediately with 409 concurrency check.',
      danger: true,
      handler: async ({ targetId, reason, expectedUpdatedAt }) => {
        if (!mongoose.isValidObjectId(targetId)) {
          throw new ControlPlaneError(400, 'Invalid GuardianStudentLink ID.');
        }
        const link = await GuardianStudentLink.findOne({ _id: targetId, deletedAt: null });
        if (!link) throw new ControlPlaneError(404, 'GuardianStudentLink not found.');
        assertNotStale(expectedUpdatedAt, (link as { updatedAt?: Date }).updatedAt);

        const before = {
          parentProfileId: link.parentProfileId,
          studentId: link.studentId,
          verificationStatus: link.verificationStatus,
        };
        link.verificationStatus = 'revoked';
        link.verificationNote = reason;
        await link.save();

        return {
          before,
          after: {
            parentProfileId: link.parentProfileId,
            studentId: link.studentId,
            verificationStatus: link.verificationStatus,
          },
          targetLabel: `${link.parentProfileId}->${link.studentId}`,
          summary: `Revoked guardian link ${link.parentProfileId} -> ${link.studentId}.`,
        };
      },
    },
  },
};

/**
 * Purpose: Register shivank-parent's Admin Control Plane contract during API server startup.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Adds parentAdminContract to AdminContractRegistry.
 */
export function registerParentAdminContract(): void {
  registerAdminContract(parentAdminContract);
}
