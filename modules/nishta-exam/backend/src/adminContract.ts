import mongoose, { Types } from 'mongoose';
import {
  assertNotStale,
  ControlPlaneError,
  registerAdminContract,
  type AdminModuleContract,
} from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { ExamResult, RESULT_STATUSES } from '../../database/models/ExamResult.js';

/**
 * Purpose: Typed Admin Control Plane contract for nishta-exam exposing exam policy metadata
 * and safe result status/publish override backed by ExamResult validation.
 * Inputs: Registered via registerExamAdminContract() during server startup.
 * Outputs: AdminModuleContract for 'exam'.
 * Side Effects: Updates ExamResult only when executed by IT_CELL_ADMIN with reason and concurrency check.
 */
export const examAdminContract: AdminModuleContract = {
  moduleId: 'exam',
  label: 'Examination Cell',
  description: 'Result publication policies and audited exam result overrides.',
  policies: [
    {
      key: 'allowResultPublish',
      label: 'Allow Result Publication',
      type: 'boolean',
      defaultValue: true,
      description: 'Controls whether finalized exam results can be published to students/parents.',
    },
    {
      key: 'allowRevaluationRequests',
      label: 'Allow Revaluation Requests',
      type: 'boolean',
      defaultValue: true,
    },
    {
      key: 'revaluationWindowDays',
      label: 'Revaluation Window (Days)',
      type: 'number',
      defaultValue: 7,
      min: 1,
      max: 30,
    },
  ],
  overrides: {
    overrideResultStatus: {
      key: 'overrideResultStatus',
      label: 'Override Exam Result Status / Publish',
      description: 'Updates ExamResult.resultStatus and/or isPublished flag with 409 concurrency check.',
      danger: true,
      handler: async ({ actor, targetId, payload, expectedUpdatedAt }) => {
        if (!mongoose.isValidObjectId(targetId)) {
          throw new ControlPlaneError(400, 'Invalid ExamResult ID.');
        }
        const doc = await ExamResult.findOne({ _id: targetId, deletedAt: null });
        if (!doc) throw new ControlPlaneError(404, 'ExamResult not found.');
        assertNotStale(expectedUpdatedAt, doc.updatedAt);

        const nextStatus = payload.resultStatus;
        if (nextStatus !== undefined && !(RESULT_STATUSES as readonly string[]).includes(String(nextStatus))) {
          throw new ControlPlaneError(400, `Invalid resultStatus. Allowed: ${RESULT_STATUSES.join(', ')}.`);
        }

        const before = {
          studentId: doc.studentId,
          resultStatus: doc.resultStatus,
          isPublished: Boolean(doc.isPublished),
        };
        if (nextStatus !== undefined) {
          doc.resultStatus = String(nextStatus) as (typeof RESULT_STATUSES)[number];
        }
        if (typeof payload.isPublished === 'boolean') {
          doc.isPublished = payload.isPublished;
          doc.publishedAt = payload.isPublished ? new Date() : null;
          doc.publishedBy = payload.isPublished ? new Types.ObjectId(actor.id) : null;
        }
        await doc.save();

        return {
          before,
          after: {
            studentId: doc.studentId,
            resultStatus: doc.resultStatus,
            isPublished: Boolean(doc.isPublished),
          },
          targetLabel: doc.studentId,
          summary: `Overrode ExamResult for ${doc.studentId} (${doc.resultStatus}, published=${doc.isPublished}).`,
        };
      },
    },
  },
};

/**
 * Purpose: Register nishta-exam's Admin Control Plane contract during API server startup.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Adds examAdminContract to AdminContractRegistry.
 */
export function registerExamAdminContract(): void {
  registerAdminContract(examAdminContract);
}
