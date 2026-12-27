import mongoose from 'mongoose';
import { invalidateHierarchyGraph } from '../../../../shared/auth/backend/hierarchyGraph.js';
import {
  assertNotStale,
  ControlPlaneError,
  registerAdminContract,
  type AdminModuleContract,
} from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { CommGroup } from '../../database/models/CommGroup.js';

/**
 * Purpose: Typed Admin Control Plane contract for communication module exposing messaging policy flags
 * and audited soft-archive override for CommGroup records.
 * Inputs: Registered via registerCommunicationAdminContract() during server startup.
 * Outputs: AdminModuleContract for 'communication'.
 * Side Effects: Archives CommGroup and invalidates hierarchyGraph when executed by IT_CELL_ADMIN.
 */
export const communicationAdminContract: AdminModuleContract = {
  moduleId: 'communication',
  label: 'Communication Desk',
  description: 'Group creation/email alert flags and emergency group archive overrides.',
  policies: [
    {
      key: 'allowStudentGroupCreation',
      label: 'Allow Student Group Creation',
      type: 'boolean',
      defaultValue: true,
    },
    {
      key: 'externalEmailAlertsEnabled',
      label: 'Enable Brevo Email Notice Alerts',
      type: 'boolean',
      defaultValue: true,
    },
  ],
  overrides: {
    archiveGroup: {
      key: 'archiveGroup',
      label: 'Archive Communication Group',
      description: 'Soft-archives a CommGroup (preserves message audit history) with 409 concurrency check.',
      danger: true,
      handler: async ({ targetId, expectedUpdatedAt }) => {
        if (!mongoose.isValidObjectId(targetId)) {
          throw new ControlPlaneError(400, 'Invalid CommGroup ID.');
        }
        const group = await CommGroup.findOne({ _id: targetId, deletedAt: null });
        if (!group) throw new ControlPlaneError(404, 'CommGroup not found.');
        assertNotStale(expectedUpdatedAt, (group as { updatedAt?: Date }).updatedAt);

        const before = { groupCode: group.groupCode, name: group.name, status: group.status };
        group.status = 'archived';
        group.deletedAt = new Date();
        await group.save();
        invalidateHierarchyGraph();

        return {
          before,
          after: { groupCode: group.groupCode, name: group.name, status: 'archived' },
          targetLabel: group.groupCode,
          summary: `Archived communication group ${group.groupCode} via Control Plane.`,
        };
      },
    },
  },
};

/**
 * Purpose: Register communication's Admin Control Plane contract during API server startup.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Adds communicationAdminContract to AdminContractRegistry.
 */
export function registerCommunicationAdminContract(): void {
  registerAdminContract(communicationAdminContract);
}
