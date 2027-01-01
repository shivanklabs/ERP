import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, requireAnyRole, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AttendanceRecord, Program } from '../../../../shared/academics-core/index.js';
import { computeCanonicalAttendanceSummary, CourseOffering, TimetableSlot, WEEK_DAYS } from '../../../../shared/academics-core/index.js';
import { sessionOpt, withTransaction } from '../../../../shared/db/withTransaction.js';
import { StudentEnrollment } from '../../../../shared/academics-core/index.js';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { Department } from '../../database/models/Department.js';
import { User } from '../../database/models/User.js';
import {
  computeAttendanceDelta,
  computeMonthlyAttendanceUpdate,
  isSafeOptionalHttpsUrl,
  isStartBeforeEnd,
  isValidClockTime,
  type AttendanceMarkStatus,
} from './academicAdminPolicy.js';
import { canAccessStudentScope } from './securityPolicy.js';

export const academicAdminRouter = Router();

const adminRoles = ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'] as const;
const idSchema = z.string().regex(/^[a-f\d]{24}$/i);

const courseOfferingCreateSchema = z
  .object({
    courseCode: z.string().trim().toUpperCase().min(2).max(24),
    title: z.string().trim().min(2).max(160),
    credits: z.coerce.number().int().min(1).max(10),
    departmentId: idSchema,
    programId: idSchema.nullable().optional(),
    classId: z.string().trim().toUpperCase().min(1).max(80),
    section: z.string().trim().toUpperCase().min(1).max(16).optional().default('A'),
    semester: z.coerce.number().int().min(1).max(12),
    facultyName: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).optional().default(''),
    highlights: z.array(z.string().trim().min(1).max(120)).max(10).optional().default([]),
    syllabusUrl: z
      .string()
      .trim()
      .max(500)
      .optional()
      .default('')
      .refine(isSafeOptionalHttpsUrl, 'Syllabus URL must start with https:// or be left empty.'),
  })
  .strict();

const courseOfferingPatchSchema = z
  .object({
    courseCode: z.string().trim().toUpperCase().min(2).max(24).optional(),
    title: z.string().trim().min(2).max(160).optional(),
    credits: z.coerce.number().int().min(1).max(10).optional(),
    departmentId: idSchema.optional(),
    programId: idSchema.nullable().optional(),
    classId: z.string().trim().toUpperCase().min(1).max(80).optional(),
    section: z.string().trim().toUpperCase().min(1).max(16).optional(),
    semester: z.coerce.number().int().min(1).max(12).optional(),
    facultyName: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(1000).optional(),
    highlights: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
    syllabusUrl: z
      .string()
      .trim()
      .max(500)
      .refine(isSafeOptionalHttpsUrl, 'Syllabus URL must start with https:// or be left empty.')
      .optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update.');

const timetableCreateSchema = z
  .object({
    classId: z.string().trim().toUpperCase().min(1).max(80),
    semester: z.coerce.number().int().min(1).max(12),
    dayOfWeek: z.enum(WEEK_DAYS),
    startTime: z.string().trim().refine(isValidClockTime, 'Use HH:MM 24-hour time (e.g. 09:00).'),
    endTime: z.string().trim().refine(isValidClockTime, 'Use HH:MM 24-hour time (e.g. 10:00).'),
    courseCode: z.string().trim().toUpperCase().min(2).max(24),
    courseTitle: z.string().trim().min(2).max(160),
    facultyName: z.string().trim().min(2).max(120),
    room: z.string().trim().min(1).max(40),
    slotType: z.enum(['lecture', 'lab', 'tutorial']).default('lecture'),
  })
  .strict()
  .refine((body) => isStartBeforeEnd(body.startTime, body.endTime), 'Start time must be earlier than end time.');

const timetablePatchSchema = z
  .object({
    classId: z.string().trim().toUpperCase().min(1).max(80).optional(),
    semester: z.coerce.number().int().min(1).max(12).optional(),
    dayOfWeek: z.enum(WEEK_DAYS).optional(),
    startTime: z.string().trim().refine(isValidClockTime, 'Use HH:MM 24-hour time (e.g. 09:00).').optional(),
    endTime: z.string().trim().refine(isValidClockTime, 'Use HH:MM 24-hour time (e.g. 10:00).').optional(),
    courseCode: z.string().trim().toUpperCase().min(2).max(24).optional(),
    courseTitle: z.string().trim().min(2).max(160).optional(),
    facultyName: z.string().trim().min(2).max(120).optional(),
    room: z.string().trim().min(1).max(40).optional(),
    slotType: z.enum(['lecture', 'lab', 'tutorial']).optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update.');

const attendanceMarkSchema = z
  .object({
    courseOfferingId: idSchema,
    date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
    topic: z.string().trim().max(160).optional().default(''),
    entries: z
      .array(
        z
          .object({
            studentId: z.string().trim().toUpperCase().min(1).max(80),
            status: z.enum(['present', 'absent', 'late']),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();

const attendanceAdjustSchema = z
  .object({
    totalClasses: z.coerce.number().int().min(0).max(500),
    attendedClasses: z.coerce.number().int().min(0).max(500),
  })
  .strict()
  .refine((body) => body.attendedClasses <= body.totalClasses, 'Attended classes cannot exceed total classes.');

function inRole(actor: Actor, ...roles: string[]): boolean {
  return actor.assignments.some((entry) => roles.includes(entry.role));
}

function departmentScopeIds(actor: Actor): mongoose.Types.ObjectId[] {
  return actor.assignments
    .filter((entry) => ['DEAN', 'HOD'].includes(entry.role) && entry.departmentId && mongoose.isValidObjectId(entry.departmentId))
    .map((entry) => new mongoose.Types.ObjectId(entry.departmentId!));
}

function mentorClassIds(actor: Actor): string[] {
  return actor.assignments
    .filter((entry) => entry.role === 'CLASS_MENTOR' && entry.classId)
    .map((entry) => entry.classId!.trim().toUpperCase());
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Purpose: Build a MongoDB filter restricting CourseOffering queries to the acting admin or mentor's scope.
 * Inputs: Authenticated Actor.
 * Outputs: Mongoose query filter object.
 * Side Effects: None.
 */
function scopedCourseFilter(actor: Actor): Record<string, unknown> {
  if (inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL')) return { deletedAt: null };
  const clauses: Array<Record<string, unknown>> = [];
  const depts = departmentScopeIds(actor);
  const classes = mentorClassIds(actor);
  if (depts.length) clauses.push({ departmentId: { $in: depts } });
  if (classes.length) clauses.push({ classId: { $in: classes } });
  return clauses.length ? { deletedAt: null, $or: clauses } : { _id: null };
}

/**
 * Purpose: Build a MongoDB filter restricting StudentProfile queries to the acting admin or mentor's scope.
 * Inputs: Authenticated Actor.
 * Outputs: Mongoose filter object for StudentProfile.
 * Side Effects: None.
 */
function scopedStudentFilter(actor: Actor): Record<string, unknown> {
  if (inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL')) return { deletedAt: null };
  const clauses: Array<Record<string, unknown>> = [];
  const depts = departmentScopeIds(actor);
  const classes = mentorClassIds(actor);
  if (depts.length) clauses.push({ departmentId: { $in: depts } });
  if (classes.length) clauses.push({ classId: { $in: classes } });
  return clauses.length ? { deletedAt: null, $or: clauses } : { _id: null };
}

/**
 * Purpose: Resolve all classId values authorized for timetable viewing and management by the actor.
 * Inputs: Authenticated Actor.
 * Outputs: Null for college-wide actors, or array of authorized uppercase classId strings.
 * Side Effects: Queries CourseOffering and StudentProfile for department-scoped actors.
 */
async function authorizedClassIdsForTimetable(actor: Actor): Promise<string[] | null> {
  if (inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL')) return null;
  const classSet = new Set<string>(mentorClassIds(actor));
  const depts = departmentScopeIds(actor);
  if (depts.length) {
    const [courseClasses, studentClasses] = await Promise.all([
      CourseOffering.distinct('classId', { departmentId: { $in: depts }, deletedAt: null }),
      StudentProfile.distinct('classId', { departmentId: { $in: depts }, deletedAt: null }),
    ]);
    for (const c of [...courseClasses, ...studentClasses]) {
      if (typeof c === 'string' && c.trim()) classSet.add(c.trim().toUpperCase());
    }
  }
  return Array.from(classSet).sort();
}

/**
 * Purpose: Record an audit log entry for Admin academic, timetable, and attendance mutations.
 * Inputs: Authenticated Actor, action code, summary text, targetId, targetLabel, and optional metadata.
 * Outputs: Promise<void>.
 * Side Effects: Inserts a document into AuditLog.
 */
async function writeAcademicAudit(
  actor: Actor,
  action: string,
  summary: string,
  targetId?: string,
  targetLabel?: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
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

/**
 * Purpose: Auto-enroll active students matching a classId and semester into a newly created CourseOffering.
 * Inputs: CourseOffering document fields (_id, courseCode, classId, semester).
 * Outputs: Number of newly upserted StudentEnrollment records.
 * Side Effects: Performs bulkWrite upserts on StudentEnrollment collection.
 */
async function syncEnrollmentsForOffering(offering: {
  _id: mongoose.Types.ObjectId;
  courseCode: string;
  classId: string;
  semester: number;
}): Promise<number> {
  const students = await StudentProfile.find({
    classId: offering.classId,
    semester: offering.semester,
    status: 'active',
    deletedAt: null,
  })
    .select('studentId')
    .lean();
  if (!students.length) return 0;

  const result = await StudentEnrollment.bulkWrite(
    students.map((student) => ({
      updateOne: {
        filter: { studentId: student.studentId, courseOfferingId: offering._id },
        update: {
          $setOnInsert: {
            studentId: student.studentId,
            courseOfferingId: offering._id,
            courseCode: offering.courseCode,
            semester: offering.semester,
            status: 'enrolled',
            deletedAt: null,
          },
        },
        upsert: true,
      },
    })),
  );
  return result.upsertedCount;
}

academicAdminRouter.get('/academics', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const filter: Record<string, unknown> = { ...scopedCourseFilter(actor) };

    if (typeof req.query.departmentId === 'string' && idSchema.safeParse(req.query.departmentId).success) {
      filter.$and = [{ ...scopedCourseFilter(actor) }, { departmentId: new mongoose.Types.ObjectId(req.query.departmentId) }];
      delete filter.deletedAt;
      delete filter.$or;
    }
    if (typeof req.query.semester === 'string' && /^\d+$/.test(req.query.semester.trim())) {
      const sem = Number(req.query.semester.trim());
      if (sem >= 1 && sem <= 12) filter.semester = sem;
    }
    const q = typeof req.query.q === 'string' ? escapeRegex(req.query.q.trim()) : '';
    if (q) {
      const searchOr = [
        { courseCode: { $regex: q, $options: 'i' } },
        { title: { $regex: q, $options: 'i' } },
        { classId: { $regex: q, $options: 'i' } },
        { facultyName: { $regex: q, $options: 'i' } },
      ];
      filter.$and = [...(Array.isArray(filter.$and) ? filter.$and : []), { $or: searchOr }];
    }

    const collegeWide = inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');
    const deptIds = departmentScopeIds(actor);
    const deptFilter = collegeWide ? { status: 'active', deletedAt: null } : { _id: { $in: deptIds }, status: 'active', deletedAt: null };

    const [offerings, departments, facultyUsers] = await Promise.all([
      CourseOffering.find(filter).sort({ semester: 1, classId: 1, courseCode: 1 }).limit(200).lean(),
      Department.find(deptFilter).select('code name').sort({ name: 1 }).lean(),
      User.find({
        status: 'active',
        deletedAt: null,
        'assignments.role': { $in: ['FACULTY', 'HOD', 'DEAN', 'CLASS_MENTOR'] },
      })
        .select('displayName loginId')
        .sort({ displayName: 1 })
        .limit(200)
        .lean(),
    ]);

    const offeringIds = offerings.map((item) => item._id);
    const deptLookupIds = [...new Set(offerings.map((item) => String(item.departmentId)))].map((id) => new mongoose.Types.ObjectId(id));
    const [enrollmentCounts, offeringDepts, programs] = await Promise.all([
      offeringIds.length
        ? StudentEnrollment.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
            { $match: { courseOfferingId: { $in: offeringIds }, status: 'enrolled', deletedAt: null } },
            { $group: { _id: '$courseOfferingId', count: { $sum: 1 } } },
          ])
        : Promise.resolve([]),
      deptLookupIds.length
        ? Department.find({ _id: { $in: deptLookupIds } }).select('code name').lean()
        : Promise.resolve([]),
      Program.find(collegeWide ? { deletedAt: null } : { departmentId: { $in: deptIds }, deletedAt: null })
        .select('_id code name departmentId')
        .sort({ code: 1 })
        .lean(),
    ]);

    const deptMap = new Map(offeringDepts.map((d) => [String(d._id), d]));
    const programMap = new Map(programs.map((p) => [String(p._id), p]));
    const countMap = new Map(enrollmentCounts.map((e) => [String(e._id), e.count]));

    res.json({
      data: {
        items: offerings.map((item) => {
          const dept = deptMap.get(String(item.departmentId));
          const prog = item.programId ? programMap.get(String(item.programId)) : undefined;
          return {
            id: String(item._id),
            courseCode: item.courseCode,
            title: item.title,
            credits: item.credits,
            departmentId: String(item.departmentId),
            departmentCode: dept?.code ?? '',
            departmentName: dept?.name ?? '',
            programId: item.programId ? String(item.programId) : null,
            programCode: prog?.code ?? '',
            classId: item.classId,
            section: item.section ?? 'A',
            semester: item.semester,
            facultyName: item.facultyName,
            description: item.description ?? '',
            highlights: Array.isArray(item.highlights) ? item.highlights : [],
            syllabusUrl: item.syllabusUrl ?? '',
            enrolledCount: countMap.get(String(item._id)) ?? 0,
          };
        }),
        departments: departments.map((d) => ({ _id: String(d._id), code: d.code, name: d.name })),
        programs: programs.map((p) => ({ _id: String(p._id), code: p.code, name: p.name, departmentId: String(p.departmentId) })),
        facultyNames: [...new Set(facultyUsers.map((u) => u.displayName))],
      },
    });
  } catch (error) {
    next(error);
  }
});

academicAdminRouter.post('/academics', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const input = courseOfferingCreateSchema.parse(req.body ?? {});

    if (!canAccessStudentScope(actor, input.departmentId, input.classId)) {
      res.status(403).json({ error: 'You cannot create a course outside your authorized department scope.' });
      return;
    }

    const dept = await Department.findOne({ _id: input.departmentId, status: 'active', deletedAt: null }).select('code name').lean();
    if (!dept) {
      res.status(400).json({ error: 'Select an active department.' });
      return;
    }

    const existing = await CourseOffering.exists({
      courseCode: input.courseCode,
      classId: input.classId,
      semester: input.semester,
      deletedAt: null,
    });
    if (existing) {
      res.status(409).json({ error: 'This course code already exists for the selected class and semester.' });
      return;
    }

    if (input.programId) {
      const validProg = await Program.exists({ _id: input.programId, departmentId: input.departmentId, deletedAt: null });
      if (!validProg) {
        res.status(400).json({ error: 'Selected program does not belong to the chosen department.' });
        return;
      }
    }

    const created = await CourseOffering.create({
      courseCode: input.courseCode,
      title: input.title,
      credits: input.credits,
      departmentId: new mongoose.Types.ObjectId(input.departmentId),
      programId: input.programId ? new mongoose.Types.ObjectId(input.programId) : null,
      classId: input.classId,
      section: input.section || 'A',
      semester: input.semester,
      facultyName: input.facultyName,
      description: input.description,
      highlights: input.highlights,
      syllabusUrl: input.syllabusUrl,
      materials: [],
    });

    try {
      await writeAcademicAudit(
        actor,
        'COURSE_OFFERING_CREATED',
        `Created course ${created.courseCode} (${created.classId}, Sem ${created.semester}).`,
        String(created._id),
        created.courseCode,
        { departmentId: input.departmentId, classId: created.classId, semester: created.semester },
      );
    } catch (error) {
      await CourseOffering.updateOne({ _id: created._id }, { $set: { deletedAt: new Date() } });
      throw error;
    }

    const enrolledCount = await syncEnrollmentsForOffering(created);
    res.status(201).json({
      data: {
        id: String(created._id),
        courseCode: created.courseCode,
        classId: created.classId,
        semester: created.semester,
        enrolledCount,
      },
    });
  } catch (error) {
    next(error);
  }
});

academicAdminRouter.patch('/academics/:id', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid course offering ID.' });
      return;
    }
    const actor = actorFrom(res);
    const patch = courseOfferingPatchSchema.parse(req.body ?? {});

    const existing = await CourseOffering.findOne({ _id: req.params.id, deletedAt: null });
    if (!existing) {
      res.status(404).json({ error: 'Course offering not found.' });
      return;
    }

    const targetDeptId = patch.departmentId ?? String(existing.departmentId);
    const targetClassId = patch.classId ?? existing.classId;
    if (
      !canAccessStudentScope(actor, String(existing.departmentId), existing.classId) ||
      !canAccessStudentScope(actor, targetDeptId, targetClassId)
    ) {
      res.status(403).json({ error: 'You do not have permission to update this course offering.' });
      return;
    }

    if (patch.departmentId) {
      const deptActive = await Department.exists({ _id: patch.departmentId, status: 'active', deletedAt: null });
      if (!deptActive) {
        res.status(400).json({ error: 'Select an active department.' });
        return;
      }
    }

    const nextCode = patch.courseCode ?? existing.courseCode;
    const nextSem = patch.semester ?? existing.semester;
    const duplicate = await CourseOffering.exists({
      _id: { $ne: existing._id },
      courseCode: nextCode,
      classId: targetClassId,
      semester: nextSem,
      deletedAt: null,
    });
    if (duplicate) {
      res.status(409).json({ error: 'Another active course already uses that code, class, and semester.' });
      return;
    }

    const prevSnapshot = {
      courseCode: existing.courseCode,
      title: existing.title,
      credits: existing.credits,
      departmentId: existing.departmentId,
      classId: existing.classId,
      semester: existing.semester,
      facultyName: existing.facultyName,
      syllabusUrl: existing.syllabusUrl,
    };

    if (patch.programId) {
      const validProg = await Program.exists({ _id: patch.programId, departmentId: targetDeptId, deletedAt: null });
      if (!validProg) {
        res.status(400).json({ error: 'Selected program does not belong to the chosen department.' });
        return;
      }
    }

    existing.courseCode = nextCode;
    existing.title = patch.title ?? existing.title;
    existing.credits = patch.credits ?? existing.credits;
    existing.departmentId = new mongoose.Types.ObjectId(targetDeptId);
    if (patch.programId !== undefined) {
      existing.programId = patch.programId ? new mongoose.Types.ObjectId(patch.programId) : null;
    }
    existing.classId = targetClassId;
    if (patch.section !== undefined) existing.section = patch.section || 'A';
    existing.semester = nextSem;
    existing.facultyName = patch.facultyName ?? existing.facultyName;
    if (patch.description !== undefined) existing.description = patch.description;
    if (patch.highlights !== undefined) existing.highlights = patch.highlights;
    if (patch.syllabusUrl !== undefined) existing.syllabusUrl = patch.syllabusUrl;
    await existing.save();

    try {
      await writeAcademicAudit(
        actor,
        'COURSE_OFFERING_UPDATED',
        `Updated course ${existing.courseCode} (${existing.classId}, Sem ${existing.semester}).`,
        String(existing._id),
        existing.courseCode,
      );
    } catch (error) {
      Object.assign(existing, prevSnapshot);
      await existing.save();
      throw error;
    }

    if (prevSnapshot.courseCode !== existing.courseCode || prevSnapshot.semester !== existing.semester) {
      await Promise.all([
        StudentEnrollment.updateMany(
          { courseOfferingId: existing._id, deletedAt: null },
          { $set: { courseCode: existing.courseCode, semester: existing.semester } },
        ),
        AttendanceRecord.updateMany(
          { courseOfferingId: existing._id, deletedAt: null },
          { $set: { courseCode: existing.courseCode, courseTitle: existing.title, semester: existing.semester } },
        ),
      ]);
    } else if (prevSnapshot.title !== existing.title) {
      await AttendanceRecord.updateMany(
        { courseOfferingId: existing._id, deletedAt: null },
        { $set: { courseTitle: existing.title } },
      );
    }

    res.json({ data: { id: String(existing._id), courseCode: existing.courseCode } });
  } catch (error) {
    next(error);
  }
});

academicAdminRouter.delete('/academics/:id', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid course offering ID.' });
      return;
    }
    const actor = actorFrom(res);
    const existing = await CourseOffering.findOne({ _id: req.params.id, deletedAt: null });
    if (!existing) {
      res.status(404).json({ error: 'Course offering not found.' });
      return;
    }
    if (!canAccessStudentScope(actor, String(existing.departmentId), existing.classId)) {
      res.status(403).json({ error: 'You do not have permission to archive this course offering.' });
      return;
    }

    existing.deletedAt = new Date();
    await existing.save();
    try {
      await writeAcademicAudit(
        actor,
        'COURSE_OFFERING_ARCHIVED',
        `Archived course ${existing.courseCode} (${existing.classId}).`,
        String(existing._id),
        existing.courseCode,
      );
    } catch (error) {
      existing.deletedAt = null;
      await existing.save();
      throw error;
    }

    res.json({ data: { archived: true, id: String(existing._id) } });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: Restore a previously archived CourseOffering within the actor's authorized scope (10s Undo support).
 * Inputs: Course offering ObjectId param.
 * Outputs: JSON { data: { restored: true, id, courseCode } }.
 * Side Effects: Clears deletedAt on CourseOffering and writes COURSE_OFFERING_RESTORED to AuditLog.
 */
academicAdminRouter.post('/academics/:id/restore', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid course offering ID.' }); return; }
    const actor = actorFrom(res);
    const existing = await CourseOffering.findOne({ _id: req.params.id, deletedAt: { $ne: null } });
    if (!existing) { res.status(404).json({ error: 'Archived course offering not found.' }); return; }
    if (!canAccessStudentScope(actor, String(existing.departmentId), existing.classId)) {
      res.status(403).json({ error: 'You do not have permission to restore this course offering.' }); return;
    }
    existing.deletedAt = null;
    await existing.save();
    await writeAcademicAudit(actor, 'COURSE_OFFERING_RESTORED', `Restored course ${existing.courseCode} (${existing.classId}).`, String(existing._id), existing.courseCode);
    res.json({ data: { restored: true, id: String(existing._id), courseCode: existing.courseCode } });
  } catch (error) { next(error); }
});

academicAdminRouter.get('/timetable', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const allowedClasses = await authorizedClassIdsForTimetable(actor);
    const filter: Record<string, unknown> = { deletedAt: null };
    if (allowedClasses !== null) {
      filter.classId = allowedClasses.length ? { $in: allowedClasses } : { $in: [] };
    }

    if (typeof req.query.classId === 'string' && req.query.classId.trim()) {
      const requestedClass = req.query.classId.trim().toUpperCase();
      if (allowedClasses !== null && !allowedClasses.includes(requestedClass)) {
        res.json({ data: { items: [], classes: allowedClasses, courses: [] } });
        return;
      }
      filter.classId = requestedClass;
    }
    if (typeof req.query.semester === 'string' && /^\d+$/.test(req.query.semester.trim())) {
      const sem = Number(req.query.semester.trim());
      if (sem >= 1 && sem <= 12) filter.semester = sem;
    }
    if (typeof req.query.dayOfWeek === 'string' && WEEK_DAYS.includes(req.query.dayOfWeek.trim().toUpperCase() as (typeof WEEK_DAYS)[number])) {
      filter.dayOfWeek = req.query.dayOfWeek.trim().toUpperCase();
    }

    const [slots, courses, allScopedClasses] = await Promise.all([
      TimetableSlot.find(filter).sort({ startTime: 1 }).limit(300).lean(),
      CourseOffering.find(scopedCourseFilter(actor))
        .select('courseCode title classId semester facultyName')
        .sort({ classId: 1, semester: 1, courseCode: 1 })
        .lean(),
      allowedClasses !== null
        ? Promise.resolve(allowedClasses)
        : Promise.all([
            CourseOffering.distinct('classId', { deletedAt: null }),
            StudentProfile.distinct('classId', { deletedAt: null }),
            TimetableSlot.distinct('classId', { deletedAt: null }),
          ]).then(([c1, c2, c3]) => [...new Set([...c1, ...c2, ...c3].map((x) => String(x).toUpperCase()))].sort()),
    ]);

    const dayRank = new Map<string, number>(WEEK_DAYS.map((day, idx) => [day, idx]));
    const orderedSlots = [...slots].sort((a, b) => {
      const da = dayRank.get(a.dayOfWeek) ?? 99;
      const db = dayRank.get(b.dayOfWeek) ?? 99;
      if (da !== db) return da - db;
      if (a.classId !== b.classId) return a.classId.localeCompare(b.classId);
      return a.startTime.localeCompare(b.startTime);
    });

    res.json({
      data: {
        items: orderedSlots.map((slot) => ({
          id: String(slot._id),
          classId: slot.classId,
          semester: slot.semester,
          dayOfWeek: slot.dayOfWeek,
          startTime: slot.startTime,
          endTime: slot.endTime,
          courseCode: slot.courseCode,
          courseTitle: slot.courseTitle,
          facultyName: slot.facultyName,
          room: slot.room,
          slotType: slot.slotType,
        })),
        classes: allScopedClasses,
        courses: courses.map((c) => ({
          id: String(c._id),
          courseCode: c.courseCode,
          title: c.title,
          classId: c.classId,
          semester: c.semester,
          facultyName: c.facultyName,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

academicAdminRouter.post('/timetable', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const input = timetableCreateSchema.parse(req.body ?? {});

    const allowedClasses = await authorizedClassIdsForTimetable(actor);
    if (allowedClasses !== null && !allowedClasses.includes(input.classId)) {
      res.status(403).json({ error: 'You cannot schedule timetable slots for a class outside your scope.' });
      return;
    }

    const slot = await TimetableSlot.create(input);
    try {
      await writeAcademicAudit(
        actor,
        'TIMETABLE_SLOT_CREATED',
        `Scheduled ${slot.courseCode} for ${slot.classId} on ${slot.dayOfWeek} (${slot.startTime}-${slot.endTime}).`,
        String(slot._id),
        `${slot.classId} ${slot.dayOfWeek}`,
      );
    } catch (error) {
      await TimetableSlot.updateOne({ _id: slot._id }, { $set: { deletedAt: new Date() } });
      throw error;
    }

    res.status(201).json({ data: { id: String(slot._id) } });
  } catch (error) {
    next(error);
  }
});

academicAdminRouter.patch('/timetable/:id', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid timetable slot ID.' });
      return;
    }
    const actor = actorFrom(res);
    const patch = timetablePatchSchema.parse(req.body ?? {});

    const slot = await TimetableSlot.findOne({ _id: req.params.id, deletedAt: null });
    if (!slot) {
      res.status(404).json({ error: 'Timetable slot not found.' });
      return;
    }

    const allowedClasses = await authorizedClassIdsForTimetable(actor);
    const targetClass = patch.classId ?? slot.classId;
    if (allowedClasses !== null && (!allowedClasses.includes(slot.classId) || !allowedClasses.includes(targetClass))) {
      res.status(403).json({ error: 'You do not have permission to edit this timetable slot.' });
      return;
    }

    const nextStart = patch.startTime ?? slot.startTime;
    const nextEnd = patch.endTime ?? slot.endTime;
    if (!isStartBeforeEnd(nextStart, nextEnd)) {
      res.status(400).json({ error: 'Start time must be earlier than end time.' });
      return;
    }

    const prev = {
      classId: slot.classId,
      semester: slot.semester,
      dayOfWeek: slot.dayOfWeek,
      startTime: slot.startTime,
      endTime: slot.endTime,
      courseCode: slot.courseCode,
      courseTitle: slot.courseTitle,
      facultyName: slot.facultyName,
      room: slot.room,
      slotType: slot.slotType,
    };

    Object.assign(slot, patch);
    await slot.save();

    try {
      await writeAcademicAudit(
        actor,
        'TIMETABLE_SLOT_UPDATED',
        `Updated ${slot.courseCode} timetable slot for ${slot.classId} (${slot.dayOfWeek} ${slot.startTime}-${slot.endTime}).`,
        String(slot._id),
        `${slot.classId} ${slot.dayOfWeek}`,
      );
    } catch (error) {
      Object.assign(slot, prev);
      await slot.save();
      throw error;
    }

    res.json({ data: { id: String(slot._id) } });
  } catch (error) {
    next(error);
  }
});

academicAdminRouter.delete('/timetable/:id', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid timetable slot ID.' });
      return;
    }
    const actor = actorFrom(res);
    const slot = await TimetableSlot.findOne({ _id: req.params.id, deletedAt: null });
    if (!slot) {
      res.status(404).json({ error: 'Timetable slot not found.' });
      return;
    }

    const allowedClasses = await authorizedClassIdsForTimetable(actor);
    if (allowedClasses !== null && !allowedClasses.includes(slot.classId)) {
      res.status(403).json({ error: 'You do not have permission to remove this timetable slot.' });
      return;
    }

    slot.deletedAt = new Date();
    await slot.save();
    try {
      await writeAcademicAudit(
        actor,
        'TIMETABLE_SLOT_DELETED',
        `Removed ${slot.courseCode} slot for ${slot.classId} (${slot.dayOfWeek} ${slot.startTime}).`,
        String(slot._id),
        `${slot.classId} ${slot.dayOfWeek}`,
      );
    } catch (error) {
      slot.deletedAt = null;
      await slot.save();
      throw error;
    }

    res.json({ data: { removed: true, id: String(slot._id) } });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: Restore a previously removed TimetableSlot within the actor's authorized scope (10s Undo support).
 * Inputs: Timetable slot ObjectId param.
 * Outputs: JSON { data: { restored: true, id } }.
 * Side Effects: Clears deletedAt on TimetableSlot and writes TIMETABLE_SLOT_RESTORED to AuditLog.
 */
academicAdminRouter.post('/timetable/:id/restore', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid timetable slot ID.' }); return; }
    const actor = actorFrom(res);
    const slot = await TimetableSlot.findOne({ _id: req.params.id, deletedAt: { $ne: null } });
    if (!slot) { res.status(404).json({ error: 'Removed timetable slot not found.' }); return; }
    const allowedClasses = await authorizedClassIdsForTimetable(actor);
    if (allowedClasses !== null && !allowedClasses.includes(slot.classId)) {
      res.status(403).json({ error: 'You do not have permission to restore this timetable slot.' }); return;
    }
    slot.deletedAt = null;
    await slot.save();
    await writeAcademicAudit(actor, 'TIMETABLE_SLOT_RESTORED', `Restored ${slot.courseCode} slot for ${slot.classId} (${slot.dayOfWeek} ${slot.startTime}).`, String(slot._id), `${slot.classId} ${slot.dayOfWeek}`);
    res.json({ data: { restored: true, id: String(slot._id) } });
  } catch (error) { next(error); }
});

academicAdminRouter.get('/attendance', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const studentFilter: Record<string, unknown> = { ...scopedStudentFilter(actor), status: 'active' };
    if (typeof req.query.classId === 'string' && req.query.classId.trim()) {
      studentFilter.classId = req.query.classId.trim().toUpperCase();
    }

    const [students, courses] = await Promise.all([
      StudentProfile.find(studentFilter)
        .select('studentId rollNumber fullName classId semester academicYear')
        .sort({ classId: 1, rollNumber: 1 })
        .limit(400)
        .lean(),
      CourseOffering.find(scopedCourseFilter(actor))
        .select('courseCode title classId semester facultyName')
        .sort({ classId: 1, semester: 1, courseCode: 1 })
        .limit(200)
        .lean(),
    ]);

    const studentMap = new Map(students.map((s) => [s.studentId, s]));
    const studentIds = students.map((s) => s.studentId);

    const recordFilter: Record<string, unknown> = {
      studentId: { $in: studentIds },
      deletedAt: null,
    };
    if (typeof req.query.courseCode === 'string' && req.query.courseCode.trim()) {
      recordFilter.courseCode = req.query.courseCode.trim().toUpperCase();
    }
    if (typeof req.query.semester === 'string' && /^\d+$/.test(req.query.semester.trim())) {
      const sem = Number(req.query.semester.trim());
      if (sem >= 1 && sem <= 12) recordFilter.semester = sem;
    }
    const q = typeof req.query.q === 'string' ? escapeRegex(req.query.q.trim()) : '';

    const records = studentIds.length
      ? await AttendanceRecord.find(recordFilter).sort({ semester: -1, courseCode: 1, studentId: 1 }).limit(400).lean()
      : [];

    const mapped = records
      .map((rec) => {
        const student = studentMap.get(rec.studentId);
        const percent = rec.totalClasses > 0 ? Math.round((rec.attendedClasses / rec.totalClasses) * 1000) / 10 : 0;
        return {
          id: String(rec._id),
          studentId: rec.studentId,
          studentName: student?.fullName ?? rec.studentId,
          rollNumber: student?.rollNumber ?? '',
          classId: student?.classId ?? '',
          courseOfferingId: String(rec.courseOfferingId),
          courseCode: rec.courseCode,
          courseTitle: rec.courseTitle,
          semester: rec.semester,
          academicYear: rec.academicYear ?? '2026-27',
          attendedClasses: rec.attendedClasses,
          totalClasses: rec.totalClasses,
          percent,
          lastMarkedAt: rec.recentLogs[0]?.date ? new Date(rec.recentLogs[0].date).toISOString() : null,
        };
      })
      .filter((row) => {
        if (!q) return true;
        const regex = new RegExp(escapeRegex(q), 'i');
        return (
          regex.test(row.studentId) ||
          regex.test(row.studentName) ||
          regex.test(row.rollNumber) ||
          regex.test(row.courseCode) ||
          regex.test(row.courseTitle)
        );
      });

    const totalClasses = mapped.reduce((sum, r) => sum + r.totalClasses, 0);
    const totalAttended = mapped.reduce((sum, r) => sum + r.attendedClasses, 0);
    const overallPercent = totalClasses > 0 ? Math.round((totalAttended / totalClasses) * 1000) / 10 : null;

    res.json({
      data: {
        items: mapped,
        overallPercent,
        students: students.map((s) => ({
          studentId: s.studentId,
          rollNumber: s.rollNumber,
          fullName: s.fullName,
          classId: s.classId,
          semester: s.semester,
        })),
        courses: courses.map((c) => ({
          id: String(c._id),
          courseCode: c.courseCode,
          title: c.title,
          classId: c.classId,
          semester: c.semester,
        })),
        classes: [...new Set([...students.map((s) => s.classId), ...courses.map((c) => c.classId)])].sort(),
      },
    });
  } catch (error) {
    next(error);
  }
});

academicAdminRouter.post('/attendance/mark', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const input = attendanceMarkSchema.parse(req.body ?? {});

    const offering = await CourseOffering.findOne({ _id: input.courseOfferingId, deletedAt: null }).lean();
    if (!offering) {
      res.status(404).json({ error: 'Course offering not found.' });
      return;
    }
    if (!canAccessStudentScope(actor, String(offering.departmentId), offering.classId)) {
      res.status(403).json({ error: 'You do not have scope to mark attendance for this course.' });
      return;
    }

    const sessionDate = new Date(`${input.date}T09:00:00.000Z`);
    if (Number.isNaN(sessionDate.getTime())) {
      res.status(400).json({ error: 'Invalid attendance date.' });
      return;
    }
    const monthKey = input.date.slice(0, 7);
    const monthLabel = sessionDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

    const requestedIds = [...new Set(input.entries.map((e) => e.studentId))];
    const students = await StudentProfile.find({ studentId: { $in: requestedIds }, deletedAt: null })
      .select('studentId departmentId classId academicYear')
      .lean();
    const studentMap = new Map(students.map((s) => [s.studentId, s]));

    for (const sid of requestedIds) {
      const student = studentMap.get(sid);
      if (!student || !canAccessStudentScope(actor, String(student.departmentId), student.classId)) {
        res.status(403).json({ error: `Student ${sid} is not within your authorized scope.` });
        return;
      }
    }

    let updatedCount = 0;
    await withTransaction(async (txSession) => {
      const sOpt = sessionOpt(txSession);
      const existingRecords = await AttendanceRecord.find(
        {
          studentId: { $in: requestedIds },
          courseCode: offering.courseCode,
          semester: offering.semester,
          deletedAt: null,
        },
        null,
        sOpt,
      );
      const recordMap = new Map(existingRecords.map((r) => [r.studentId, r]));

      for (const entry of input.entries) {
        const student = studentMap.get(entry.studentId)!;
        const existing = recordMap.get(entry.studentId);

        if (existing) {
          const sameDayIdx = existing.recentLogs.findIndex(
            (log) => new Date(log.date).toISOString().slice(0, 10) === input.date,
          );
          const prevStatus =
            sameDayIdx >= 0 ? (existing.recentLogs[sameDayIdx].status as AttendanceMarkStatus) : undefined;
          const { deltaTotal, deltaAttended } = computeAttendanceDelta(prevStatus, entry.status);

          existing.totalClasses = Math.max(0, existing.totalClasses + deltaTotal);
          existing.attendedClasses = Math.min(existing.totalClasses, Math.max(0, existing.attendedClasses + deltaAttended));

          const canonical = computeCanonicalAttendanceSummary([
            ...existing.recentLogs.map((log) => ({
              date: new Date(log.date).toISOString().slice(0, 10),
              status: (log.status === 'present' ? 'present' : 'absent') as 'present' | 'absent',
              topic: log.topic ?? '',
            })),
            { date: input.date, status: entry.status, topic: input.topic },
          ]);

          existing.set('recentLogs', canonical.recentLogs);
          existing.set(
            'monthlyStats',
            computeMonthlyAttendanceUpdate(existing.monthlyStats, monthKey, monthLabel, deltaTotal, deltaAttended),
          );
          await existing.save(sOpt);
        } else {
          const { deltaTotal, deltaAttended } = computeAttendanceDelta(null, entry.status);
          const canonical = computeCanonicalAttendanceSummary([
            { date: input.date, status: entry.status, topic: input.topic },
          ]);
          await AttendanceRecord.create(
            [
              {
                studentId: entry.studentId,
                departmentId: offering.departmentId ?? student.departmentId,
                courseOfferingId: offering._id,
                courseCode: offering.courseCode,
                courseTitle: offering.title,
                semester: offering.semester,
                academicYear: student.academicYear ?? '2026-27',
                totalClasses: deltaTotal,
                attendedClasses: deltaAttended,
                monthlyStats: [{ month: monthKey, label: monthLabel, totalClasses: deltaTotal, attendedClasses: deltaAttended }],
                recentLogs: canonical.recentLogs,
              },
            ],
            sOpt,
          );
        }
        updatedCount += 1;
      }
    });

    await writeAcademicAudit(
      actor,
      'ATTENDANCE_MARKED',
      `Marked ${offering.courseCode} attendance (${input.date}) for ${updatedCount} student(s).`,
      String(offering._id),
      offering.courseCode,
      { date: input.date, count: updatedCount },
    );

    res.json({ data: { marked: updatedCount, date: input.date, courseCode: offering.courseCode } });
  } catch (error) {
    next(error);
  }
});

academicAdminRouter.patch('/attendance/:id', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid attendance record ID.' });
      return;
    }
    const actor = actorFrom(res);
    const input = attendanceAdjustSchema.parse(req.body ?? {});

    const record = await AttendanceRecord.findOne({ _id: req.params.id, deletedAt: null });
    if (!record) {
      res.status(404).json({ error: 'Attendance record not found.' });
      return;
    }

    const student = await StudentProfile.findOne({ studentId: record.studentId, deletedAt: null })
      .select('departmentId classId')
      .lean();
    if (!student || !canAccessStudentScope(actor, String(student.departmentId), student.classId)) {
      res.status(403).json({ error: 'You do not have permission to adjust this attendance record.' });
      return;
    }

    const prevTotal = record.totalClasses;
    const prevAttended = record.attendedClasses;
    record.totalClasses = input.totalClasses;
    record.attendedClasses = input.attendedClasses;
    await record.save();

    try {
      await writeAcademicAudit(
        actor,
        'ATTENDANCE_UPDATED',
        `Adjusted ${record.courseCode} attendance for ${record.studentId} (${input.attendedClasses}/${input.totalClasses}).`,
        String(record._id),
        record.studentId,
      );
    } catch (error) {
      record.totalClasses = prevTotal;
      record.attendedClasses = prevAttended;
      await record.save();
      throw error;
    }

    res.json({ data: { id: String(record._id), totalClasses: record.totalClasses, attendedClasses: record.attendedClasses } });
  } catch (error) {
    next(error);
  }
});
