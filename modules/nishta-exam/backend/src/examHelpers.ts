import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';

export {
  ExamError,
  computeMarkMetrics,
  computeSgpa,
  csvCell,
  escapeRegex,
  facultyDepartmentIds,
  hasRole,
  hodDepartmentIds,
  isExamAdmin,
  isFaculty,
  isHod,
  isStudent,
  resolveExamPortalCapabilities,
  roundTwo,
  xmlEscape,
  type ExamActorLike,
  type MarkComputationInput,
  type MarkComputationResult,
} from './examPolicy.js';

export async function recordExamAudit(
  actor: Actor,
  action: string,
  summary: string,
  targetId?: string,
  targetLabel?: string,
  metadata: Record<string, unknown> = {},
) {
  await AuditLog.create({
    action,
    actorId: actor.id,
    actorLabel: actor.loginId,
    targetId,
    targetLabel,
    summary,
    metadata,
  });
}
