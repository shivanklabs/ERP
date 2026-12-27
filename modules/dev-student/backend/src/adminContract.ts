import mongoose from 'mongoose';
import {
  assertNotStale,
  ControlPlaneError,
  registerAdminContract,
  type AdminModuleContract,
} from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { AttendanceRecord } from '../../database/models/AttendanceRecord.js';

/**
 * Purpose: Typed Admin Control Plane contract for dev-student exposing attendance/gatepass policy
 * metadata and audited attendance count override.
 * Inputs: Registered via registerStudentAdminContract() during server startup.
 * Outputs: AdminModuleContract for 'student'.
 * Side Effects: Updates AttendanceRecord only when executed by IT_CELL_ADMIN with reason and concurrency check.
 */
export const studentAdminContract: AdminModuleContract = {
  moduleId: 'student',
  label: 'Student Portal',
  description: 'Attendance threshold rules, gatepass toggle, and attendance record overrides.',
  policies: [
    {
      key: 'minAttendancePercent',
      label: 'Minimum Attendance Required (%)',
      type: 'number',
      defaultValue: 75,
      min: 50,
      max: 100,
    },
    {
      key: 'allowGatepassRequests',
      label: 'Allow Gatepass Requests',
      type: 'boolean',
      defaultValue: true,
    },
    {
      key: 'studentReadOnlyMode',
      label: 'Student Read-Only Mode',
      type: 'boolean',
      defaultValue: false,
    },
  ],
  overrides: {
    overrideAttendance: {
      key: 'overrideAttendance',
      label: 'Override Attendance Totals',
      description: 'Corrects attendedClasses / totalClasses on an AttendanceRecord with 409 concurrency check.',
      danger: true,
      handler: async ({ targetId, payload, expectedUpdatedAt }) => {
        if (!mongoose.isValidObjectId(targetId)) {
          throw new ControlPlaneError(400, 'Invalid AttendanceRecord ID.');
        }
        const rec = await AttendanceRecord.findOne({ _id: targetId, deletedAt: null });
        if (!rec) throw new ControlPlaneError(404, 'AttendanceRecord not found.');
        assertNotStale(expectedUpdatedAt, (rec as { updatedAt?: Date }).updatedAt);

        const attended = Number(payload.attendedClasses);
        const total = Number(payload.totalClasses);
        if (!Number.isInteger(attended) || !Number.isInteger(total) || attended < 0 || total < 0 || attended > total) {
          throw new ControlPlaneError(400, 'Provide valid integers where 0 <= attendedClasses <= totalClasses.');
        }

        const before = {
          studentId: rec.studentId,
          courseCode: rec.courseCode,
          attendedClasses: rec.attendedClasses,
          totalClasses: rec.totalClasses,
        };
        rec.attendedClasses = attended;
        rec.totalClasses = total;
        await rec.save();

        return {
          before,
          after: {
            studentId: rec.studentId,
            courseCode: rec.courseCode,
            attendedClasses: rec.attendedClasses,
            totalClasses: rec.totalClasses,
          },
          targetLabel: `${rec.studentId}:${rec.courseCode}`,
          summary: `Overrode attendance for ${rec.studentId} (${rec.courseCode}) to ${attended}/${total}.`,
        };
      },
    },
  },
};

/**
 * Purpose: Register dev-student's Admin Control Plane contract during API server startup.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Adds studentAdminContract to AdminContractRegistry.
 */
export function registerStudentAdminContract(): void {
  registerAdminContract(studentAdminContract);
}
