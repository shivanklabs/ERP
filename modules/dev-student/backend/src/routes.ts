import { Router } from 'express';
import { z } from 'zod';
import { actorFrom, requireAuthenticated } from '../../../../shared/auth/backend/sessionAuth.js';
import { AssignmentSubmission } from '../../database/models/AssignmentSubmission.js';
import { ExamServiceRequest } from '../../database/models/ExamServiceRequest.js';
import { getModulePolicyValue } from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { GatepassRequest } from '../../database/models/GatepassRequest.js';
import { PlacementApplication } from '../../database/models/PlacementApplication.js';
import { PlacementDrive } from '../../database/models/PlacementDrive.js';
import { ProfileChangeRequest } from '../../database/models/ProfileChangeRequest.js';
import {
  StudentEnrollment,
  TimetableSlot,
  updateStudentDisplayPreferences,
  WEEK_DAYS,
} from '../../../../shared/academics-core/index.js';
import { StudentAssignment } from '../../database/models/StudentAssignment.js';
import { StudentComplaint } from '../../database/models/StudentComplaint.js';
import {
  fetchStudentExamContract,
  fetchStudentFeeContract,
  fetchStudentLibraryContract,
  requestStudentBookReissue,
} from './contracts/crossModuleContracts.js';
import { requireStudentAccess, requireStudentCsrf, studentProfileFrom } from './middleware/studentAuth.js';
import { isSafeStudentAvatarUrl } from './studentPolicy.js';
import {
  getStudentAttendanceSummary,
  getStudentCoursesAndAssignments,
  getStudentDashboard,
  getStudentProfileDetail,
  listInspectableStudents,
} from './studentService.js';

export const studentRouter = Router();

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i);

const safeAvatarSchema = z.string().trim().max(28000).refine(
  isSafeStudentAvatarUrl,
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
  requestedGuardianContactName: z.string().trim().min(2, 'Enter a valid guardian name.').max(120).or(z.literal('')).optional(),
  requestedGuardianPhone: z.string().trim().regex(/^[+\d\s()-]{7,20}$/, 'Enter a valid guardian phone number.').or(z.literal('')).optional(),
  requestedCurrentAddress: z.string().trim().min(5, 'Enter a valid current address.').max(300).or(z.literal('')).optional(),
  reason: z.string().trim().min(5, 'Enter a reason (at least 5 characters).').max(400),
}).strict().refine(
  (body) => Boolean(
    body.requestedPhone ||
    body.requestedAlternateEmail ||
    body.requestedGuardianContactName ||
    body.requestedGuardianPhone ||
    body.requestedCurrentAddress,
  ),
  'Specify at least one field to change (phone, alternate email, guardian name/phone, or address).',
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
    const items = await listInspectableStudents(q);
    res.json({ data: { items } });
  } catch (error) {
    next(error);
  }
});

studentRouter.use(requireStudentAccess);

studentRouter.get('/dashboard', async (_req, res, next) => {
  try {
    const data = await getStudentDashboard(studentProfileFrom(res));
    res.json({ data });
  } catch (error) {
    next(error);
  }
});

studentRouter.get('/profile', async (_req, res, next) => {
  try {
    const data = await getStudentProfileDetail(studentProfileFrom(res));
    res.json({ data });
  } catch (error) {
    next(error);
  }
});

studentRouter.patch('/profile/contact', async (req, res, next) => {
  try {
    const profile = studentProfileFrom(res);
    const input = contactUpdateSchema.parse(req.body);

    // Enforce pure Read + Self-Service Request boundary: official guardian/address fields
    // must go through ProfileChangeRequest for Admin/Department approval.
    if (
      input.guardianContactName !== undefined ||
      input.guardianPhone !== undefined ||
      input.currentAddress !== undefined
    ) {
      res.status(403).json({
        error: 'Official contact, guardian, and address fields cannot be modified directly. Submit a Profile Change Request (/api/student/profile/contact-request) for department approval.',
      });
      return;
    }

    if (input.avatarUrl === undefined) {
      res.status(400).json({ error: 'Provide avatarUrl to update display preferences.' });
      return;
    }

    const updated = await updateStudentDisplayPreferences(
      profile.studentId,
      String(profile.departmentId),
      { avatarUrl: input.avatarUrl },
    );

    if (!updated) {
      res.status(404).json({ error: 'Student profile not found.' });
      return;
    }

    res.json({
      data: {
        ...profile,
        avatarUrl: updated.avatarUrl ?? '',
        guardianContactName: profile.guardianContactName ?? '',
        guardianPhone: profile.guardianPhone ?? '',
        currentAddress: profile.currentAddress ?? '',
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
      requestedGuardianContactName: input.requestedGuardianContactName ?? '',
      requestedGuardianPhone: input.requestedGuardianPhone ?? '',
      requestedCurrentAddress: input.requestedCurrentAddress ?? '',
      reason: input.reason,
      status: 'pending',
    });

    res.status(201).json({
      data: {
        id: String(created._id),
        requestedPhone: created.requestedPhone,
        requestedAlternateEmail: created.requestedAlternateEmail,
        requestedGuardianContactName: created.requestedGuardianContactName,
        requestedGuardianPhone: created.requestedGuardianPhone,
        requestedCurrentAddress: created.requestedCurrentAddress,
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
    const data = await getStudentAttendanceSummary(studentProfileFrom(res), {
      scopeRaw: typeof req.query.scope === 'string' ? req.query.scope : undefined,
      requestedMonth: typeof req.query.month === 'string' ? req.query.month : undefined,
      semesterParam: typeof req.query.semester === 'string' ? req.query.semester : undefined,
    });
    res.json({ data });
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
    const data = await getStudentCoursesAndAssignments(studentProfileFrom(res));
    res.json({ data });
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
