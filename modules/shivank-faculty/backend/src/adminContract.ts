import mongoose from 'mongoose';
import {
  assertNotStale,
  ControlPlaneError,
  registerAdminContract,
  type AdminModuleContract,
} from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { CustomModuleDefinition } from '../../database/models/CustomModuleDefinition.js';

/**
 * Purpose: Typed Admin Control Plane contract for shivank-faculty exposing HOD builder / attendance threshold
 * policies and emergency custom-module pause override.
 * Inputs: Registered via registerFacultyAdminContract() during server startup.
 * Outputs: AdminModuleContract for 'faculty'.
 * Side Effects: Pauses CustomModuleDefinition when executed by IT_CELL_ADMIN with reason and concurrency check.
 */
export const facultyAdminContract: AdminModuleContract = {
  moduleId: 'faculty',
  label: 'Faculty & HOD Portal',
  description: 'Dynamic Workspace Builder toggle, defaulter threshold, and custom module emergency pause.',
  policies: [
    {
      key: 'allowCustomModuleBuilder',
      label: 'Allow HOD Custom Module Builder',
      type: 'boolean',
      defaultValue: true,
    },
    {
      key: 'lowAttendanceWarningThreshold',
      label: 'Low-Attendance Warning Threshold (%)',
      type: 'number',
      defaultValue: 75,
      min: 50,
      max: 100,
    },
  ],
  overrides: {
    pauseCustomModule: {
      key: 'pauseCustomModule',
      label: 'Pause Custom Module',
      description: 'Immediately pauses a HOD-designed CustomModuleDefinition with 409 concurrency check.',
      danger: true,
      handler: async ({ targetId, expectedUpdatedAt }) => {
        if (!mongoose.isValidObjectId(targetId)) {
          throw new ControlPlaneError(400, 'Invalid CustomModuleDefinition ID.');
        }
        const mod = await CustomModuleDefinition.findOne({ _id: targetId, deletedAt: null });
        if (!mod) throw new ControlPlaneError(404, 'Custom module not found.');
        assertNotStale(expectedUpdatedAt, (mod as { updatedAt?: Date }).updatedAt);

        const before = { moduleKey: mod.moduleKey, title: mod.title, status: mod.status };
        mod.status = 'paused';
        await mod.save();

        return {
          before,
          after: { moduleKey: mod.moduleKey, title: mod.title, status: 'paused' },
          targetLabel: mod.moduleKey,
          summary: `Paused custom module ${mod.moduleKey} via Control Plane.`,
        };
      },
    },
  },
};

/**
 * Purpose: Register shivank-faculty's Admin Control Plane contract during API server startup.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Adds facultyAdminContract to AdminContractRegistry.
 */
export function registerFacultyAdminContract(): void {
  registerAdminContract(facultyAdminContract);
}
