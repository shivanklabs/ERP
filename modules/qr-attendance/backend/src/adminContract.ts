import mongoose from 'mongoose';
import {
  assertNotStale,
  ControlPlaneError,
  registerAdminContract,
  type AdminModuleContract,
} from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { QrAttendanceSession } from '../../database/models/QrAttendanceSession.js';

/**
 * Purpose: Typed Admin Control Plane contract for Smart Anti-Proxy QR Attendance exposing radius/window/spot-check
 * policies and a safe emergency forceLockSession override.
 * Inputs: Registered at API startup via registerQrAttendanceAdminContract().
 * Outputs: AdminModuleContract for 'qr-attendance'.
 * Side Effects: Locks an ACTIVE QrAttendanceSession on IT_CELL_ADMIN override with 409 concurrency protection.
 */
export const qrAttendanceAdminContract: AdminModuleContract = {
  moduleId: 'qr-attendance',
  label: 'Smart QR Attendance',
  description: 'Anti-proxy dynamic QR geofencing, attendance window enforcement, and spot-check controls.',
  policies: [
    {
      key: 'defaultRadiusMeters',
      label: 'Default Geofence Radius (meters)',
      type: 'number',
      defaultValue: 50,
      min: 10,
      max: 500,
    },
    {
      key: 'respectAttendanceWindow',
      label: 'Enforce College Attendance Time Window',
      type: 'boolean',
      defaultValue: false,
    },
    {
      key: 'spotCheckCount',
      label: 'Random Spot-Check Student Count',
      type: 'number',
      defaultValue: 3,
      min: 1,
      max: 10,
    },
  ],
  overrides: {
    forceLockSession: {
      key: 'forceLockSession',
      label: 'Force-Lock Live QR Session',
      description: 'Immediately invalidates an active QR/PIN session with optimistic concurrency check.',
      danger: true,
      handler: async ({ targetId, expectedUpdatedAt }) => {
        if (!mongoose.isValidObjectId(targetId)) {
          throw new ControlPlaneError(400, 'Invalid QrAttendanceSession ID.');
        }
        const session = await QrAttendanceSession.findOne({ _id: targetId, deletedAt: null });
        if (!session) throw new ControlPlaneError(404, 'QR attendance session not found.');
        assertNotStale(expectedUpdatedAt, (session as { updatedAt?: Date }).updatedAt);
        if (session.status !== 'ACTIVE') {
          throw new ControlPlaneError(409, `Session is already ${session.status}.`);
        }

        const before = { status: session.status, phase: session.phase };
        session.status = 'LOCKED';
        session.lockedAt = new Date();
        await session.save();

        return {
          before,
          after: { status: session.status, phase: session.phase },
          targetLabel: `${session.classId}-${session.section} ${session.date}`,
          summary: 'Force-locked active QR attendance session via Admin Control Plane.',
        };
      },
    },
  },
};

export function registerQrAttendanceAdminContract(): void {
  registerAdminContract(qrAttendanceAdminContract);
}
