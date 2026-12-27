import { Router } from 'express';
import { z } from 'zod';
import { actorFrom, requireAuthenticated } from '../../../../shared/auth/backend/sessionAuth.js';
import { AcademicHoliday } from '../../database/models/AcademicHoliday.js';
import { AssignmentSubmission } from '../../database/models/AssignmentSubmission.js';
import { AttendanceRecord } from '../../database/models/AttendanceRecord.js';
import { CourseOffering } from '../../database/models/CourseOffering.js';
import { ExamServiceRequest } from '../../database/models/ExamServiceRequest.js';
import { getModulePolicyValue } from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { GatepassRequest } from '../../database/models/GatepassRequest.js';
import { PlacementApplication } from '../../database/models/PlacementApplication.js';
import { PlacementDrive } from '../../database/models/PlacementDrive.js';
import { ProfileChangeRequest } from '../../database/models/ProfileChangeRequest.js';
import { StudentAnnouncement } from '../../database/models/StudentAnnouncement.js';
import { StudentAssignment } from '../../database/models/StudentAssignment.js';
import { StudentComplaint } from '../../database/models/StudentComplaint.js';
import { StudentEnrollment } from '../../database/models/StudentEnrollment.js';
import { StudentProfile } from '../../database/models/StudentProfile.js';
import { TimetableSlot, WEEK_DAYS } from '../../database/models/TimetableSlot.js';
import {
  fetchStudentExamContract,
  fetchStudentFeeContract,
  fetchStudentLibraryContract,
  requestStudentBookReissue,
} from './contracts/crossModuleContracts.js';
import { requireStudentAccess, requireStudentCsrf, studentProfileFrom } from './middleware/studentAuth.js';

export const studentRouter = Router();

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i);

const safeAvatarSchema = z.string().trim().max(28000).refine(
  (value) =>
    value === '' ||
    /^https?:\/\/\S+$/i.test(value) ||
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value),
  'Avatar must be an http(s) URL or a small PNG/JPEG/WEBP image.',
);

const contactUpdateSchema = z.object({
  avatarUrl: safeAvatarSchema.optional(),
  guardianContactName: z.string().trim().min(2).max(120).or(z.literal('')).optional(),
  guardianPhone: z.string().trim().regex(/^[+\d\s()-]{7,20}$/, 'Enter a valid guardian phone number.').or(z.literal('')).optional(),
  currentAddress: z.string().trim().max(300).optional(),
}).strict().refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update.');

const contactChangeRequestSchema = z.object({
  requestedPhone: z.string().trim().regex(/^[+\d\s()-]{7,20}$/, 'Enter a valid mobile number (7-20 digits).').or(z.literal('')).optional(),
  requestedAlternateEmail: z.string().trim().email('Enter a valid email address.').max(254).or(z.literal('')).optional(),
  reason: z.string().trim().min(5, 'Enter a reason (at least 5 characters).').max(400),
}).strict().refine(
  (body) => Boolean(body.requestedPhone || body.requestedAlternateEmail),
  'Specify a new mobile number, alternate email, or both.',
);

const gatepassCreateSchema = z.object({
  passType: z.enum(['day_out', 'weekend', 'medical', 'home']).default('day_out'),
  destination: z.string().trim().min(2).max(160),
  reason: z.string().trim().min(5).max(400),
  outDate: z.string().trim().min(4).max(40),
  returnDate: z.string().trim().min(4).max(40),
}).strict();

const complaintCreateSchema = z.object({
  category: z.enum(['academic', 'hostel', 'facility', 'transport', 'other']).default('academic'),
  subject: z.string().trim().min(4).max(160),
  description: z.string().trim().min(10).max(1000),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
}).strict();

const assignmentSubmissionSchema = z.object({
  submissionText: z.string().trim().min(5, 'Enter a submission note of at least 5 characters.').max(2000),
  attachmentUrl: z.string().trim().url('Provide a valid http(s) attachment URL.').max(500).refine(
    (value) => /^https?:\/\//i.test(value),
    'Attachment URL must start with http:// or https://.',
  ).or(z.literal('')).optional(),
}).strict();

const examServiceRequestSchema = z.object({
  requestType: z.enum(['revaluation', 'rechecking', 'exam_form']),
  semester: z.coerce.number().int().min(1).max(12),
  courseCode: z.string().trim().toUpperCase().max(24).optional(),
  subjects: z.array(z.string().trim().toUpperCase().min(2).max(24)).max(12).optional(),
  reason: z.string().trim().min(5, 'Provide details or reason (min 5 characters).').max(600),
}).strict();

const placementApplySchema = z.object({
  resumeUrl: z.string().trim().url('Provide a valid http(s) resume link.').max(500).refine(
    (value) => /^https?:\/\//i.test(value),
    'Resume URL must start with http:// or https://.',
  ),
  skills: z.string().trim().min(2).max(300),
  coverNote: z.string().trim().max(800).optional(),
}).strict();

studentRouter.use(requireAuthenticated, requireStudentCsrf);

/**
 * Purpose: List active StudentProfile records for IT_CELL_ADMIN inspection switching on the Student Portal.
 * Inputs: Optional query parameter q matching studentId, rollNumber, fullName, classId, or departmentCode.
 * Outputs: JSON { data: { items } } with student summary records, or 403 for non-IT_CELL_ADMIN callers.
 * Side Effects: Queries StudentProfile collection.
 */
studentRouter.get('/admin/inspect-students', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    if (!actor.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN')) {
      res.status(403).json({ error: 'Only IT Cell Administrators can list students for portal inspection.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const filter: Record<string, unknown> = { status: 'active', deletedAt: null };
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { studentId: { $regex: escaped, $options: 'i' } },
        { rollNumber: { $regex: escaped, $options: 'i' } },
        { fullName: { $regex: escaped, $options: 'i' } },
        { classId: { $regex: escaped, $options: 'i' } },
        { departmentCode: { $regex: escaped, $options: 'i' } },
      ];
    }
    const rows = await StudentProfile.find(filter)
      .sort({ studentId: 1 })
      .limit(100)
      .select('studentId rollNumber fullName departmentCode classId program semester')
      .lean();
    res.json({
      data: {
        items: rows.map((row) => ({
          studentId: row.studentId,
          rollNumber: row.rollNumber,
          fullName: row.fullName,
          departmentCode: row.departmentCode,
          classId: row.classId,
          program: row.program ?? 'B.Tech',
          semester: row.semester,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.use(requireStudentAccess);

function todayWeekdayCode(): (typeof WEEK_DAYS)[number] {
  const dayIndex = new Date().getDay();
  const map: Record<number, (typeof WEEK_DAYS)[number]> = {
    0: 'MON',
    1: 'MON',
    2: 'TUE',
    3: 'WED',
    4: 'THU',
    5: 'FRI',
    6: 'SAT',
  };
  return map[dayIndex] ?? 'MON';
}

function roundPercent(attended: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((attended / total) * 1000) / 10;
}

studentRouter.get('/dashboard', async (_req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const activeDay = todayWeekdayCode();

    const [
      enrollments,
      classCourses,
      attendanceRecords,
      assignments,
      submissions,
      todaySlots,
      announcements,
      feeSummary,
      gatepassCount,
      complaintCount,
    ] = await Promise.all([
      StudentEnrollment.find({ studentId: profile.studentId, semester: profile.semester, status: 'enrolled', deletedAt: null }).lean(),
      CourseOffering.find({ departmentId: profile.departmentId, classId: profile.classId, semester: profile.semester, deletedAt: null }).select('_id').lean(),
      AttendanceRecord.find({ studentId: profile.studentId, semester: profile.semester, deletedAt: null }).sort({ courseCode: 1 }).lean(),
      StudentAssignment.find({ classId: profile.classId, semester: profile.semester, deletedAt: null }).sort({ dueDate: 1 }).lean(),
      AssignmentSubmission.find({ studentId: profile.studentId, deletedAt: null }).lean(),
      TimetableSlot.find({ classId: profile.classId, semester: profile.semester, dayOfWeek: activeDay, deletedAt: null })
        .sort({ startTime: 1 })
        .lean(),
      StudentAnnouncement.find({
        deletedAt: null,
        $or: [
          { audienceScope: 'all' },
          { audienceScope: 'department', departmentId: profile.departmentId },
          { audienceScope: 'class', classId: profile.classId },
        ],
      })
        .sort({ publishedAt: -1 })
        .limit(12)
        .lean(),
      fetchStudentFeeContract(profile.studentId),
      GatepassRequest.countDocuments({ studentId: profile.studentId, deletedAt: null }),
      StudentComplaint.countDocuments({ studentId: profile.studentId, deletedAt: null }),
    ]);

    const totalClasses = attendanceRecords.reduce((sum, record) => sum + record.totalClasses, 0);
    const attendedClasses = attendanceRecords.reduce((sum, record) => sum + record.attendedClasses, 0);
    const overallAttendancePercent = roundPercent(attendedClasses, totalClasses);

    const submittedIds = new Set(
      submissions
        .filter((item) => item.status !== 'pending')
        .map((item) => String(item.assignmentId)),
    );
    const pendingAssignments = assignments.filter((item) => !submittedIds.has(String(item._id)));

    res.json({
      data: {
        profile: {
          studentId: profile.studentId,
          rollNumber: profile.rollNumber,
          fullName: profile.fullName,
          program: profile.program,
          avatarUrl: profile.avatarUrl,
          departmentCode: profile.departmentCode,
          departmentName: profile.departmentName,
          classId: profile.classId,
          semester: profile.semester,
          academicYear: profile.academicYear,
          mentorName: profile.mentorName,
        },
        metrics: {
          enrolledCourses: new Set([
            ...enrollments.map((item) => String(item.courseOfferingId)),
            ...classCourses.map((item) => String(item._id)),
          ]).size,
          overallAttendancePercent,
          attendedClasses,
          totalClasses,
          pendingAssignments: pendingAssignments.length,
          gatepassesCount: gatepassCount,
          complaintsCount: complaintCount,
        },
        subjectAttendance: attendanceRecords.map((record) => ({
          courseCode: record.courseCode,
          courseTitle: record.courseTitle,
          attendedClasses: record.attendedClasses,
          totalClasses: record.totalClasses,
          percentage: roundPercent(record.attendedClasses, record.totalClasses) ?? 0,
        })),
        feeSummary: {
          available: feeSummary.available,
          totalBilled: feeSummary.totalBilled,
          totalPaid: feeSummary.totalPaid,
          totalDue: feeSummary.totalDue,
        },
        activeDay,
        todaySchedule: todaySlots.map((slot) => ({
          id: String(slot._id),
          dayOfWeek: slot.dayOfWeek,
          startTime: slot.startTime,
          endTime: slot.endTime,
          courseCode: slot.courseCode,
          courseTitle: slot.courseTitle,
          facultyName: slot.facultyName,
          room: slot.room,
          slotType: slot.slotType,
        })),
        upcomingAssignments: pendingAssignments.slice(0, 4).map((item) => ({
          id: String(item._id),
          courseCode: item.courseCode,
          title: item.title,
          dueDate: item.dueDate,
        })),
        announcements: announcements.map((item) => ({
          id: String(item._id),
          title: item.title,
          message: item.message,
          category: item.category,
          tone: item.tone,
          publishedAt: item.publishedAt,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/profile', async (_req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const [enrollments, changeRequests] = await Promise.all([
      StudentEnrollment.find({ studentId: profile.studentId, semester: profile.semester, deletedAt: null }).lean(),
      ProfileChangeRequest.find({ studentId: profile.studentId, deletedAt: null }).sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    const courseIdSet = new Set<string>(enrollments.map((e) => String(e.courseOfferingId)));
    const classCourseFilter = {
      departmentId: profile.departmentId,
      classId: profile.classId,
      semester: profile.semester,
      deletedAt: null,
    };
    const courseQuery =
      courseIdSet.size > 0
        ? { deletedAt: null, $or: [{ _id: { $in: [...courseIdSet] } }, classCourseFilter] }
        : classCourseFilter;
    const courses = await CourseOffering.find(courseQuery).sort({ courseCode: 1 }).lean();

    res.json({
      data: {
        ...profile,
        courses: courses.map((course) => ({
          courseCode: course.courseCode,
          title: course.title,
          credits: course.credits,
          facultyName: course.facultyName,
        })),
        changeRequests: changeRequests.map((reqItem) => ({
          id: String(reqItem._id),
          requestedPhone: reqItem.requestedPhone,
          requestedAlternateEmail: reqItem.requestedAlternateEmail,
          reason: reqItem.reason,
          status: reqItem.status,
          reviewNote: reqItem.reviewNote,
          createdAt: reqItem.createdAt,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.patch('/profile/contact', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const input = contactUpdateSchema.parse(req.body);

    const allowedUpdates: Partial<{
      avatarUrl: string;
      guardianContactName: string;
      guardianPhone: string;
      currentAddress: string;
    }> = {};

    if (input.avatarUrl !== undefined) allowedUpdates.avatarUrl = input.avatarUrl;
    if (input.guardianContactName !== undefined) allowedUpdates.guardianContactName = input.guardianContactName;
    if (input.guardianPhone !== undefined) allowedUpdates.guardianPhone = input.guardianPhone;
    if (input.currentAddress !== undefined) allowedUpdates.currentAddress = input.currentAddress;

    const updated = await StudentProfile.findOneAndUpdate(
      { studentId: profile.studentId, deletedAt: null },
      { $set: allowedUpdates },
      { new: true, runValidators: true },
    ).lean();

    if (!updated) {
      res.status(404).json({ error: 'Student profile not found.' });
      return;
    }

    res.json({
      data: {
        ...profile,
        avatarUrl: updated.avatarUrl ?? '',
        guardianContactName: updated.guardianContactName ?? '',
        guardianPhone: updated.guardianPhone ?? '',
        currentAddress: updated.currentAddress ?? '',
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.post('/profile/contact-request', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const input = contactChangeRequestSchema.parse(req.body);

    const created = await ProfileChangeRequest.create({
      studentId: profile.studentId,
      requestedPhone: input.requestedPhone ?? '',
      requestedAlternateEmail: (input.requestedAlternateEmail ?? '').toLowerCase(),
      reason: input.reason,
      status: 'pending',
    });

    res.status(201).json({
      data: {
        id: String(created._id),
        requestedPhone: created.requestedPhone,
        requestedAlternateEmail: created.requestedAlternateEmail,
        reason: created.reason,
        status: created.status,
        reviewNote: created.reviewNote,
        createdAt: created.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/gatepasses', async (_req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const items = await GatepassRequest.find({ studentId: profile.studentId, deletedAt: null })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();

    res.json({
      data: items.map((item) => ({
        id: String(item._id),
        passType: item.passType,
        destination: item.destination,
        reason: item.reason,
        outDate: item.outDate,
        returnDate: item.returnDate,
        status: item.status,
        remarks: item.remarks,
        createdAt: item.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.post('/gatepasses', async (req, res, next) => {
  try {
    const allowGatepass = await getModulePolicyValue('student', 'allowGatepassRequests', true);
    if (!allowGatepass) {
      res.status(403).json({ error: 'Gatepass submissions are temporarily disabled by IT Cell Admin policy.' });
      return;
    }
    const profile = studentProfileFrom(res);
    const input = gatepassCreateSchema.parse(req.body);
    const outDate = new Date(input.outDate);
    const returnDate = new Date(input.returnDate);

    if (Number.isNaN(outDate.getTime()) || Number.isNaN(returnDate.getTime())) {
      res.status(400).json({ error: 'Provide valid departure and return dates.' });
      return;
    }
    if (returnDate < outDate) {
      res.status(400).json({ error: 'Return date must be on or after the departure date.' });
      return;
    }

    const created = await GatepassRequest.create({
      studentId: profile.studentId,
      passType: input.passType,
      destination: input.destination,
      reason: input.reason,
      outDate,
      returnDate,
      status: 'pending',
    });

    res.status(201).json({
      data: {
        id: String(created._id),
        passType: created.passType,
        destination: created.destination,
        reason: created.reason,
        outDate: created.outDate,
        returnDate: created.returnDate,
        status: created.status,
        remarks: created.remarks,
        createdAt: created.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/complaints', async (_req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const items = await StudentComplaint.find({ studentId: profile.studentId, deletedAt: null })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();

    res.json({
      data: items.map((item) => ({
        id: String(item._id),
        category: item.category,
        subject: item.subject,
        description: item.description,
        priority: item.priority,
        status: item.status,
        resolutionNote: item.resolutionNote,
        createdAt: item.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.post('/complaints', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const input = complaintCreateSchema.parse(req.body);

    const created = await StudentComplaint.create({
      studentId: profile.studentId,
      category: input.category,
      subject: input.subject,
      description: input.description,
      priority: input.priority,
      status: 'open',
    });

    res.status(201).json({
      data: {
        id: String(created._id),
        category: created.category,
        subject: created.subject,
        description: created.description,
        priority: created.priority,
        status: created.status,
        resolutionNote: created.resolutionNote,
        createdAt: created.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/attendance', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const scopeRaw = typeof req.query.scope === 'string' ? req.query.scope : 'semester';
    const scope: 'semester' | 'month' | 'year' =
      scopeRaw === 'month' || scopeRaw === 'year' ? scopeRaw : 'semester';
    const requestedMonth = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const semesterParam = typeof req.query.semester === 'string' ? req.query.semester.trim() : '';
    const parsedSemester = semesterParam ? Number(semesterParam) : NaN;
    const activeSemester =
      Number.isInteger(parsedSemester) && parsedSemester >= 1 && parsedSemester <= 12
        ? parsedSemester
        : profile.semester;

    const queryFilter =
      scope === 'year'
        ? { studentId: profile.studentId, academicYear: profile.academicYear, deletedAt: null }
        : { studentId: profile.studentId, semester: activeSemester, deletedAt: null };

    const [records, semesterRows, holidays] = await Promise.all([
      AttendanceRecord.find(queryFilter).sort({ semester: -1, courseCode: 1 }).lean(),
      AttendanceRecord.distinct('semester', { studentId: profile.studentId, deletedAt: null }),
      AcademicHoliday.find({ date: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }, deletedAt: null })
        .sort({ date: 1 })
        .limit(10)
        .lean(),
    ]);

    const semestersAvailable = Array.from(
      new Set([...(semesterRows as number[]), profile.semester].filter((n) => Number.isInteger(n) && n >= 1)),
    ).sort((a, b) => b - a);

    const monthMap = new Map<string, string>();
    for (const rec of records) {
      for (const m of rec.monthlyStats ?? []) {
        if (!monthMap.has(m.month)) monthMap.set(m.month, m.label);
      }
    }
    const availableMonths = [...monthMap.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([month, label]) => ({ month, label }));

    const activeMonth = requestedMonth && monthMap.has(requestedMonth)
      ? requestedMonth
      : availableMonths[0]?.month ?? '';

    const subjects = records.map((item) => {
      if (scope === 'month' && activeMonth) {
        const monthStat = (item.monthlyStats ?? []).find((m) => m.month === activeMonth);
        const total = monthStat?.totalClasses ?? 0;
        const attended = monthStat?.attendedClasses ?? 0;
        return {
          id: String(item._id),
          semester: item.semester,
          courseCode: item.courseCode,
          courseTitle: item.courseTitle,
          totalClasses: total,
          attendedClasses: attended,
          percentage: roundPercent(attended, total),
          recentLogs: [...item.recentLogs]
            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
            .slice(0, 5),
        };
      }

      return {
        id: String(item._id),
        semester: item.semester,
        courseCode: item.courseCode,
        courseTitle: item.courseTitle,
        totalClasses: item.totalClasses,
        attendedClasses: item.attendedClasses,
        percentage: roundPercent(item.attendedClasses, item.totalClasses),
        recentLogs: [...item.recentLogs]
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
          .slice(0, 5),
      };
    });

    const totalClasses = subjects.reduce((sum, item) => sum + item.totalClasses, 0);
    const attendedClasses = subjects.reduce((sum, item) => sum + item.attendedClasses, 0);

    res.json({
      data: {
        scope,
        activeMonth,
        availableMonths,
        semester: activeSemester,
        semestersAvailable,
        academicYear: profile.academicYear,
        overallPercentage: roundPercent(attendedClasses, totalClasses),
        totalClasses,
        attendedClasses,
        subjects,
        upcomingHolidays: holidays.map((h) => ({
          id: String(h._id),
          title: h.title,
          date: h.date,
          holidayType: h.holidayType,
          description: h.description,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/timetable', async (_req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const slots = await TimetableSlot.find({
      classId: profile.classId,
      semester: profile.semester,
      deletedAt: null,
    })
      .sort({ startTime: 1 })
      .lean();

    const dayOrder = new Map(WEEK_DAYS.map((day, index) => [day, index]));
    const sorted = [...slots].sort((a, b) => {
      const dayDiff = (dayOrder.get(a.dayOfWeek) ?? 99) - (dayOrder.get(b.dayOfWeek) ?? 99);
      return dayDiff !== 0 ? dayDiff : a.startTime.localeCompare(b.startTime);
    });

    res.json({
      data: {
        classId: profile.classId,
        semester: profile.semester,
        days: WEEK_DAYS,
        slots: sorted.map((slot) => ({
          id: String(slot._id),
          dayOfWeek: slot.dayOfWeek,
          startTime: slot.startTime,
          endTime: slot.endTime,
          courseCode: slot.courseCode,
          courseTitle: slot.courseTitle,
          facultyName: slot.facultyName,
          room: slot.room,
          slotType: slot.slotType,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/courses', async (_req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const enrollments = await StudentEnrollment.find({
      studentId: profile.studentId,
      semester: profile.semester,
      deletedAt: null,
    }).lean();

    const courseIds = enrollments.map((item) => item.courseOfferingId);
    const classCourseFilter = {
      departmentId: profile.departmentId,
      classId: profile.classId,
      semester: profile.semester,
      deletedAt: null,
    };
    const courseQuery =
      courseIds.length > 0
        ? { deletedAt: null, $or: [{ _id: { $in: courseIds } }, classCourseFilter] }
        : classCourseFilter;
    const [offerings, assignments, submissions] = await Promise.all([
      CourseOffering.find(courseQuery).sort({ courseCode: 1 }).lean(),
      StudentAssignment.find({
        classId: profile.classId,
        semester: profile.semester,
        deletedAt: null,
      })
        .sort({ dueDate: 1 })
        .lean(),
      AssignmentSubmission.find({ studentId: profile.studentId, deletedAt: null }).lean(),
    ]);

    const enrollmentByCourseId = new Map(enrollments.map((item) => [String(item.courseOfferingId), item]));
    const submissionByAssignmentId = new Map(submissions.map((item) => [String(item.assignmentId), item]));

    res.json({
      data: {
        semester: profile.semester,
        courses: offerings.map((course) => ({
          id: String(course._id),
          courseCode: course.courseCode,
          title: course.title,
          credits: course.credits,
          facultyName: course.facultyName,
          syllabusUrl: course.syllabusUrl ?? '',
          materials: course.materials ?? [],
          enrollmentStatus: enrollmentByCourseId.get(String(course._id))?.status ?? 'enrolled',
        })),
        assignments: assignments.map((assignment) => {
          const submission = submissionByAssignmentId.get(String(assignment._id));
          return {
            id: String(assignment._id),
            courseCode: assignment.courseCode,
            courseTitle: assignment.courseTitle,
            title: assignment.title,
            description: assignment.description ?? '',
            dueDate: assignment.dueDate,
            maxMarks: assignment.maxMarks,
            resourceUrl: assignment.resourceUrl ?? '',
            materials: assignment.materials ?? [],
            submission: {
              status: submission?.status ?? 'pending',
              submittedAt: submission?.submittedAt ?? null,
              submissionText: submission?.submissionText ?? '',
              attachmentUrl: submission?.attachmentUrl ?? '',
              marksObtained: submission?.marksObtained ?? null,
              feedback: submission?.feedback ?? '',
            },
          };
        }),
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.post('/assignments/:assignmentId/submit', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const assignmentId = objectIdSchema.parse(req.params.assignmentId);
    const input = assignmentSubmissionSchema.parse(req.body);

    const assignment = await StudentAssignment.findOne({
      _id: assignmentId,
      classId: profile.classId,
      semester: profile.semester,
      deletedAt: null,
    }).lean();

    if (!assignment) {
      res.status(404).json({ error: 'Assignment not found for your enrolled class and semester.' });
      return;
    }

    const enrolled = await StudentEnrollment.exists({
      studentId: profile.studentId,
      courseOfferingId: assignment.courseOfferingId,
      status: 'enrolled',
      deletedAt: null,
    });
    if (!enrolled) {
      res.status(403).json({ error: 'You are not actively enrolled in this assignment course.' });
      return;
    }

    const existing = await AssignmentSubmission.findOne({
      assignmentId: assignment._id,
      studentId: profile.studentId,
      deletedAt: null,
    }).lean();

    if (existing?.status === 'graded') {
      res.status(409).json({ error: 'This assignment has already been graded and cannot be edited.' });
      return;
    }

    const now = new Date();
    const status = now > new Date(assignment.dueDate) ? 'late' : 'submitted';

    const saved = await AssignmentSubmission.findOneAndUpdate(
      { assignmentId: assignment._id, studentId: profile.studentId },
      {
        $set: {
          status,
          submittedAt: now,
          submissionText: input.submissionText,
          attachmentUrl: input.attachmentUrl ?? '',
          deletedAt: null,
        },
      },
      { new: true, upsert: true, runValidators: true },
    ).lean();

    res.json({
      data: {
        assignmentId: String(assignment._id),
        status: saved.status,
        submittedAt: saved.submittedAt,
        submissionText: saved.submissionText,
        attachmentUrl: saved.attachmentUrl,
        marksObtained: saved.marksObtained ?? null,
        feedback: saved.feedback ?? '',
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/results', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const semesterParam = typeof req.query.semester === 'string' ? req.query.semester.trim() : 'all';
    const [contractData, examRequests] = await Promise.all([
      fetchStudentExamContract(profile.studentId),
      ExamServiceRequest.find({ studentId: profile.studentId, deletedAt: null }).sort({ createdAt: -1 }).limit(20).lean(),
    ]);

    const resultSemesters = Array.from(new Set(contractData.publishedResults.map((r) => r.semester))).sort((a, b) => b - a);
    const internalSemesters = Array.from(new Set(contractData.internalMarks.map((m) => m.semester))).sort((a, b) => b - a);
    const semestersAvailable = Array.from(new Set([...resultSemesters, ...internalSemesters])).sort((a, b) => b - a);
    const parsedSemester = semesterParam !== 'all' ? Number(semesterParam) : null;
    const validSemester = parsedSemester && Number.isInteger(parsedSemester) ? parsedSemester : null;
    const filteredResults = validSemester
      ? contractData.publishedResults.filter((r) => r.semester === validSemester)
      : contractData.publishedResults;
    const filteredInternalMarks = validSemester
      ? contractData.internalMarks.filter((m) => m.semester === validSemester)
      : contractData.internalMarks;

    res.json({
      data: {
        ...contractData,
        studentMeta: {
          studentId: profile.studentId,
          loginId: profile.loginId,
          rollNumber: profile.rollNumber,
          fullName: profile.fullName,
          program: profile.program,
          departmentName: profile.departmentName,
          currentSemester: profile.semester,
        },
        semestersAvailable,
        resultSemesters,
        internalSemesters,
        selectedSemester: validSemester ? String(validSemester) : 'all',
        publishedResults: filteredResults,
        internalMarks: filteredInternalMarks,
        examRequests: examRequests.map((item) => ({
          id: String(item._id),
          requestType: item.requestType,
          semester: item.semester,
          courseCode: item.courseCode,
          subjects: item.subjects,
          reason: item.reason,
          status: item.status,
          createdAt: item.createdAt,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.post('/results/requests', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const input = examServiceRequestSchema.parse(req.body);

    const created = await ExamServiceRequest.create({
      studentId: profile.studentId,
      requestType: input.requestType,
      semester: input.semester,
      courseCode: input.courseCode ?? '',
      subjects: input.subjects ?? [],
      reason: input.reason,
      status: 'submitted',
    });

    res.status(201).json({
      data: {
        id: String(created._id),
        requestType: created.requestType,
        semester: created.semester,
        courseCode: created.courseCode,
        subjects: created.subjects,
        reason: created.reason,
        status: created.status,
        createdAt: created.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/fees', async (_req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const contractData = await fetchStudentFeeContract(profile.studentId);
    res.json({ data: contractData });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/library', async (_req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const contractData = await fetchStudentLibraryContract(profile.studentId);
    res.json({ data: contractData });
  } catch (error) {
    next(error);
  }
});

studentRouter.post('/library/reissue/:issueId', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const issueId = z.string().trim().min(2).max(60).parse(req.params.issueId);
    const result = await requestStudentBookReissue(profile.studentId, issueId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ data: result.book });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/placement', async (_req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const [drives, applications] = await Promise.all([
      PlacementDrive.find({ deletedAt: null }).sort({ deadline: 1 }).lean(),
      PlacementApplication.find({ studentId: profile.studentId, deletedAt: null }).lean(),
    ]);

    const appByDriveId = new Map(applications.map((item) => [String(item.driveId), item]));

    res.json({
      data: {
        drives: drives.map((drive) => {
          const app = appByDriveId.get(String(drive._id));
          return {
            id: String(drive._id),
            companyName: drive.companyName,
            role: drive.role,
            ctc: drive.ctc,
            location: drive.location,
            driveDate: drive.driveDate,
            deadline: drive.deadline,
            minCgpa: drive.minCgpa,
            eligibleBranches: drive.eligibleBranches,
            applyLink: drive.applyLink,
            description: drive.description,
            application: app
              ? {
                  id: String(app._id),
                  status: app.status,
                  resumeUrl: app.resumeUrl,
                  skills: app.skills,
                  coverNote: app.coverNote,
                  appliedAt: app.appliedAt,
                }
              : null,
          };
        }),
      },
    });
  } catch (error) {
    next(error);
  }
});

studentRouter.post('/placement/:driveId/apply', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const driveId = objectIdSchema.parse(req.params.driveId);
    const input = placementApplySchema.parse(req.body);

    const drive = await PlacementDrive.findOne({ _id: driveId, deletedAt: null }).lean();
    if (!drive) {
      res.status(404).json({ error: 'Placement drive not found.' });
      return;
    }

    if (new Date() > new Date(drive.deadline)) {
      res.status(409).json({ error: 'Application deadline for this placement drive has passed.' });
      return;
    }

    const saved = await PlacementApplication.findOneAndUpdate(
      { driveId: drive._id, studentId: profile.studentId },
      {
        $set: {
          resumeUrl: input.resumeUrl,
          skills: input.skills,
          coverNote: input.coverNote ?? '',
          status: 'applied',
          appliedAt: new Date(),
          deletedAt: null,
        },
      },
      { new: true, upsert: true, runValidators: true },
    ).lean();

    res.status(201).json({
      data: {
        id: String(saved._id),
        driveId: String(drive._id),
        status: saved.status,
        resumeUrl: saved.resumeUrl,
        skills: saved.skills,
        coverNote: saved.coverNote,
        appliedAt: saved.appliedAt,
      },
    });
  } catch (error) {
    next(error);
  }
});
