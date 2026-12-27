import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, requireAnyRole, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { Department } from '../../database/models/Department.js';
import { ExamNotification } from '../../../nishta-exam/database/models/ExamNotification.js';
import { ExamResult } from '../../../nishta-exam/database/models/ExamResult.js';
import { ExamTimetable } from '../../../nishta-exam/database/models/ExamTimetable.js';
import { EXAM_STATUSES, Examination } from '../../../nishta-exam/database/models/Examination.js';
import { RevaluationRequest } from '../../../nishta-exam/database/models/RevaluationRequest.js';

export const examAdminRouter = Router();

const overviewQuerySchema = z.object({
  status: z.enum(['ALL', ...EXAM_STATUSES]).default('ALL'),
  q: z.string().trim().max(80).default(''),
});

/**
 * Purpose: Escape special regular-expression characters in user-supplied search queries.
 * Inputs: Raw search string.
 * Outputs: Escaped regex-safe string.
 * Side Effects: None.
 */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Purpose: Extract unique department ObjectId strings assigned to an administrative actor.
 * Inputs: Authenticated Actor.
 * Outputs: Array of MongoDB ObjectId strings.
 * Side Effects: None.
 */
function actorDepartmentIds(actor: Actor): mongoose.Types.ObjectId[] {
  const ids = [...new Set(actor.assignments.map((entry) => entry.departmentId).filter((id): id is string => Boolean(id)))];
  return ids.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id));
}

/**
 * Purpose: Fetch live Examination Cell overview (examinations, timetables, results, revaluations, notifications) scoped by role.
 * Inputs: Authenticated Admin/Principal/Dean/HOD GET request with optional status and search query.
 * Outputs: JSON response containing summary counts and scoped Examination Cell lists.
 * Side Effects: Reads Examination, ExamTimetable, ExamResult, RevaluationRequest, ExamNotification, and Department collections.
 */
examAdminRouter.get('/overview', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { status, q } = overviewQuerySchema.parse(req.query);
    const collegeWide = actor.assignments.some((entry) => ['IT_CELL_ADMIN', 'PRINCIPAL'].includes(entry.role));
    const deptIds = actorDepartmentIds(actor);

    const examDeptFilter: Record<string, unknown> = collegeWide
      ? {}
      : deptIds.length
        ? { $or: [{ departmentId: { $in: deptIds } }, { departmentId: null }] }
        : { _id: null };

    const scopedDeptFilter: Record<string, unknown> = collegeWide
      ? {}
      : deptIds.length
        ? { departmentId: { $in: deptIds } }
        : { _id: null };

    const examFilter: Record<string, unknown> = { deletedAt: null, ...examDeptFilter };
    if (status !== 'ALL') examFilter.status = status;
    if (q) {
      const regex = new RegExp(escapeRegex(q), 'i');
      examFilter.$or = [{ examCode: regex }, { title: regex }, { academicYear: regex }];
    }

    const [
      totalExaminations,
      scheduledOrOngoing,
      publishedTimetables,
      publishedResults,
      pendingRevaluations,
      examinations,
      timetables,
      results,
      revaluations,
      notifications,
      departments,
    ] = await Promise.all([
      Examination.countDocuments({ deletedAt: null, ...examDeptFilter }),
      Examination.countDocuments({ deletedAt: null, status: { $in: ['SCHEDULED', 'ONGOING'] }, ...examDeptFilter }),
      ExamTimetable.countDocuments({ deletedAt: null, isPublished: true, ...scopedDeptFilter }),
      ExamResult.countDocuments({ deletedAt: null, isPublished: true, ...scopedDeptFilter }),
      RevaluationRequest.countDocuments({ deletedAt: null, status: { $in: ['SUBMITTED', 'UNDER_REVIEW'] }, ...scopedDeptFilter }),
      Examination.find(examFilter).sort({ startDate: -1 }).limit(30).lean(),
      ExamTimetable.find({ deletedAt: null, ...scopedDeptFilter }).sort({ examDate: 1 }).limit(30).lean(),
      ExamResult.find({ deletedAt: null, ...scopedDeptFilter }).sort({ updatedAt: -1 }).limit(25).lean(),
      RevaluationRequest.find({ deletedAt: null, ...scopedDeptFilter }).sort({ createdAt: -1 }).limit(20).lean(),
      ExamNotification.find({ deletedAt: null, ...examDeptFilter }).sort({ isPinned: -1, createdAt: -1 }).limit(15).lean(),
      Department.find({ deletedAt: null }).select('_id code name').lean(),
    ]);

    const deptMap = new Map(departments.map((d) => [String(d._id), `${d.code} · ${d.name}`]));

    res.json({
      data: {
        scope: collegeWide ? 'college_wide' : 'department_scoped',
        summary: {
          totalExaminations,
          scheduledOrOngoing,
          publishedTimetables,
          publishedResults,
          pendingRevaluations,
        },
        examinations: examinations.map((item) => ({
          id: String(item._id),
          examCode: item.examCode,
          title: item.title,
          academicYear: item.academicYear,
          semester: item.semester,
          examType: item.examType,
          status: item.status,
          departmentLabel: item.departmentId ? deptMap.get(String(item.departmentId)) ?? 'Department' : 'College-wide',
          startDate: item.startDate,
          endDate: item.endDate,
          durationMinutes: item.durationMinutes,
        })),
        timetables: timetables.map((item) => ({
          id: String(item._id),
          subjectCode: item.subjectCode,
          subjectTitle: item.subjectTitle,
          departmentLabel: deptMap.get(String(item.departmentId)) ?? 'Department',
          semester: item.semester,
          examDate: item.examDate,
          startTime: item.startTime,
          endTime: item.endTime,
          roomNumber: item.roomNumber,
          isPublished: item.isPublished,
        })),
        results: results.map((item) => ({
          id: String(item._id),
          studentId: item.studentId,
          rollNumber: item.rollNumber,
          studentName: item.studentName,
          classId: item.classId,
          semester: item.semester,
          percentage: item.percentage,
          sgpa: item.sgpa,
          resultStatus: item.resultStatus,
          isPublished: item.isPublished,
        })),
        revaluations: revaluations.map((item) => ({
          id: String(item._id),
          requestNumber: item.requestNumber,
          studentId: item.studentId,
          studentName: item.studentName,
          subjectCode: item.subjectCode,
          requestType: item.requestType,
          status: item.status,
          originalTotalMarks: item.originalTotalMarks,
          revisedTotalMarks: item.revisedTotalMarks,
        })),
        notifications: notifications.map((item) => ({
          id: String(item._id),
          title: item.title,
          message: item.message,
          category: item.category,
          isPinned: item.isPinned,
          createdByName: item.createdByName,
          createdAt: item.createdAt,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});
