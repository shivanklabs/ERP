import dotenv from 'dotenv';
import mongoose from 'mongoose';
import {
  AcademicTerm,
  AttendanceRecord,
  CourseOffering,
  Department,
  Program,
  StudentEnrollment,
  StudentProfile,
} from '../shared/academics-core/index.js';
import { ClassCourseMapping } from '../modules/saurabh-library/database/models/ClassCourseMapping.js';

dotenv.config();
dotenv.config({ path: '.env' });

type BackfillCounters = {
  scanned: number;
  wouldUpdate: number;
  updated: number;
  skippedAlreadyLinked: number;
  unmatched: number;
};

/**
 * Purpose: Normalize a string token for case-insensitive lookup against Department/Program/AcademicTerm records.
 * Inputs: Raw legacy string value.
 * Outputs: Uppercased trimmed string.
 * Side Effects: None.
 */
function norm(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

/**
 * Purpose: Safely resolve a matching AcademicTerm ObjectId from a numeric semester and optional academicYear string.
 * Inputs: Semester number, optional academicYear, and preloaded AcademicTerm lookup structures.
 * Outputs: Matching ObjectId or null when ambiguous/absent.
 * Side Effects: None.
 */
function resolveTermId(
  semester: number | null,
  academicYear: string,
  terms: Array<{ _id: mongoose.Types.ObjectId; academicYear: string; semesterType: string; isCurrent: boolean }>,
): mongoose.Types.ObjectId | null {
  if (!terms.length) return null;
  const targetType = semester && semester > 0 ? (semester % 2 === 1 ? 'ODD' : 'EVEN') : '';
  const yr = norm(academicYear);
  if (yr && targetType) {
    const exact = terms.find((t) => norm(t.academicYear) === yr && t.semesterType === targetType);
    if (exact) return exact._id;
  }
  if (targetType) {
    const currentByParity = terms.find((t) => t.isCurrent && t.semesterType === targetType);
    if (currentByParity) return currentByParity._id;
  }
  const current = terms.find((t) => t.isCurrent);
  return current ? current._id : null;
}

/**
 * Purpose: Idempotently backfill missing departmentId / programId / academicTermId ObjectId refs across
 * CourseOffering, StudentProfile, and ClassCourseMapping without deleting or modifying legacy string fields.
 * Inputs: CLI flags (`--apply` to persist writes; defaults to safe `--dry-run`).
 * Outputs: Structured JSON summary logged to stdout.
 * Side Effects: Reads MongoDB; writes `$set` patches ONLY when `--apply` is supplied.
 */
async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const dryRun = !apply;
  const mongoUri = process.env.MONGODB_URI?.trim();
  if (!mongoUri) {
    console.error('MONGODB_URI is required to run backfillAcademicRefs.');
    process.exit(1);
  }

  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
  try {
    const [departments, programs, terms] = await Promise.all([
      Department.find({ deletedAt: null }).select('_id code name').lean(),
      Program.find({ deletedAt: null }).select('_id code name departmentId').lean(),
      AcademicTerm.find({ deletedAt: null }).select('_id academicYear termCode semesterType isCurrent').lean(),
    ]);

    const deptByCode = new Map(departments.map((d) => [norm(d.code), d._id]));
    const deptByName = new Map(departments.map((d) => [norm(d.name), d._id]));
    const programsByDept = new Map<string, Array<{ _id: mongoose.Types.ObjectId; code: string; name: string }>>();
    for (const p of programs) {
      const key = String(p.departmentId);
      const list = programsByDept.get(key) ?? [];
      list.push({ _id: p._id, code: p.code, name: p.name });
      programsByDept.set(key, list);
    }

    const resolveProgramId = (deptId: unknown, legacyProgram: string): mongoose.Types.ObjectId | null => {
      if (!deptId) return null;
      const list = programsByDept.get(String(deptId)) ?? [];
      if (!list.length) return null;
      const token = norm(legacyProgram);
      if (token) {
        const hit = list.find((p) => norm(p.code) === token || norm(p.name) === token || norm(p.name).includes(token));
        if (hit) return hit._id;
      }
      return list.length === 1 ? list[0]._id : null;
    };

    const report: Record<string, BackfillCounters> = {
      CourseOffering: { scanned: 0, wouldUpdate: 0, updated: 0, skippedAlreadyLinked: 0, unmatched: 0 },
      StudentProfile: { scanned: 0, wouldUpdate: 0, updated: 0, skippedAlreadyLinked: 0, unmatched: 0 },
      StudentEnrollment: { scanned: 0, wouldUpdate: 0, updated: 0, skippedAlreadyLinked: 0, unmatched: 0 },
      AttendanceRecord: { scanned: 0, wouldUpdate: 0, updated: 0, skippedAlreadyLinked: 0, unmatched: 0 },
      ClassCourseMapping: { scanned: 0, wouldUpdate: 0, updated: 0, skippedAlreadyLinked: 0, unmatched: 0 },
    };

    const courseDeptById = new Map<string, mongoose.Types.ObjectId>();
    const studentDeptById = new Map<string, mongoose.Types.ObjectId>();

    // 1. CourseOffering
    const courses = await CourseOffering.find({ deletedAt: null })
      .select('_id departmentId programId academicTermId semester classId')
      .lean();
    for (const c of courses) {
      if (c.departmentId) courseDeptById.set(String(c._id), c.departmentId);
      report.CourseOffering.scanned += 1;
      const patch: Record<string, mongoose.Types.ObjectId> = {};
      if (!c.programId) {
        const progId = resolveProgramId(c.departmentId, c.classId);
        if (progId) patch.programId = progId;
      }
      if (!c.academicTermId) {
        const termId = resolveTermId(c.semester ?? null, '', terms);
        if (termId) patch.academicTermId = termId;
      }
      if (Object.keys(patch).length === 0) {
        if (c.programId && c.academicTermId) report.CourseOffering.skippedAlreadyLinked += 1;
        else report.CourseOffering.unmatched += 1;
        continue;
      }
      report.CourseOffering.wouldUpdate += 1;
      if (apply) {
        await CourseOffering.updateOne({ _id: c._id }, { $set: patch });
        report.CourseOffering.updated += 1;
      }
    }

    // 2. StudentProfile
    const students = await StudentProfile.find({ deletedAt: null })
      .select('_id studentId departmentId departmentCode departmentName programId academicTermId program semester academicYear')
      .lean();
    for (const s of students) {
      report.StudentProfile.scanned += 1;
      const patch: Record<string, mongoose.Types.ObjectId> = {};
      const resolvedDept = s.departmentId ?? deptByCode.get(norm(s.departmentCode)) ?? deptByName.get(norm(s.departmentName)) ?? null;
      if (resolvedDept) studentDeptById.set(s.studentId, resolvedDept);
      if (!s.departmentId && resolvedDept) patch.departmentId = resolvedDept;
      if (!s.programId) {
        const progId = resolveProgramId(resolvedDept, s.program ?? '');
        if (progId) patch.programId = progId;
      }
      if (!s.academicTermId) {
        const termId = resolveTermId(s.semester ?? null, s.academicYear ?? '', terms);
        if (termId) patch.academicTermId = termId;
      }
      if (Object.keys(patch).length === 0) {
        if (s.departmentId && s.programId && s.academicTermId) report.StudentProfile.skippedAlreadyLinked += 1;
        else report.StudentProfile.unmatched += 1;
        continue;
      }
      report.StudentProfile.wouldUpdate += 1;
      if (apply) {
        await StudentProfile.updateOne({ _id: s._id }, { $set: patch });
        report.StudentProfile.updated += 1;
      }
    }

    // 3. StudentEnrollment — derive departmentId/programId/academicTermId from linked StudentProfile or CourseOffering.
    const enrollments = await StudentEnrollment.find({ deletedAt: null })
      .select('_id studentId courseOfferingId departmentId programId academicTermId semester')
      .lean();
    for (const e of enrollments) {
      report.StudentEnrollment.scanned += 1;
      const patch: Record<string, mongoose.Types.ObjectId> = {};
      const resolvedDept = e.departmentId ?? studentDeptById.get(e.studentId) ?? courseDeptById.get(String(e.courseOfferingId)) ?? null;
      if (!e.departmentId && resolvedDept) patch.departmentId = resolvedDept;
      if (!e.academicTermId) {
        const termId = resolveTermId(e.semester ?? null, '', terms);
        if (termId) patch.academicTermId = termId;
      }
      if (Object.keys(patch).length === 0) {
        if (e.departmentId && e.academicTermId) report.StudentEnrollment.skippedAlreadyLinked += 1;
        else report.StudentEnrollment.unmatched += 1;
        continue;
      }
      report.StudentEnrollment.wouldUpdate += 1;
      if (apply) {
        await StudentEnrollment.updateOne({ _id: e._id }, { $set: patch });
        report.StudentEnrollment.updated += 1;
      }
    }

    // 4. AttendanceRecord — derive departmentId/academicTermId from linked StudentProfile or CourseOffering.
    const attRecords = await AttendanceRecord.find({ deletedAt: null })
      .select('_id studentId courseOfferingId departmentId academicTermId semester academicYear')
      .lean();
    for (const a of attRecords) {
      report.AttendanceRecord.scanned += 1;
      const patch: Record<string, mongoose.Types.ObjectId> = {};
      const resolvedDept = a.departmentId ?? studentDeptById.get(a.studentId) ?? courseDeptById.get(String(a.courseOfferingId)) ?? null;
      if (!a.departmentId && resolvedDept) patch.departmentId = resolvedDept;
      if (!a.academicTermId) {
        const termId = resolveTermId(a.semester ?? null, a.academicYear ?? '', terms);
        if (termId) patch.academicTermId = termId;
      }
      if (Object.keys(patch).length === 0) {
        if (a.departmentId && a.academicTermId) report.AttendanceRecord.skippedAlreadyLinked += 1;
        else report.AttendanceRecord.unmatched += 1;
        continue;
      }
      report.AttendanceRecord.wouldUpdate += 1;
      if (apply) {
        await AttendanceRecord.updateOne({ _id: a._id }, { $set: patch });
        report.AttendanceRecord.updated += 1;
      }
    }

    // 5. ClassCourseMapping
    const mappings = await ClassCourseMapping.find({ deletedAt: null })
      .select('_id departmentId programId academicTermId classId semester')
      .lean();
    for (const m of mappings) {
      report.ClassCourseMapping.scanned += 1;
      const patch: Record<string, mongoose.Types.ObjectId> = {};
      if (!m.programId) {
        const progId = resolveProgramId(m.departmentId, m.classId ?? '');
        if (progId) patch.programId = progId;
      }
      if (!m.academicTermId) {
        const parsedSem = Number.parseInt(String(m.semester ?? ''), 10);
        const termId = resolveTermId(Number.isFinite(parsedSem) ? parsedSem : null, '', terms);
        if (termId) patch.academicTermId = termId;
      }
      if (Object.keys(patch).length === 0) {
        if (m.programId && m.academicTermId) report.ClassCourseMapping.skippedAlreadyLinked += 1;
        else report.ClassCourseMapping.unmatched += 1;
        continue;
      }
      report.ClassCourseMapping.wouldUpdate += 1;
      if (apply) {
        await ClassCourseMapping.updateOne({ _id: m._id }, { $set: patch });
        report.ClassCourseMapping.updated += 1;
      }
    }

    console.log(JSON.stringify({ mode: dryRun ? 'DRY_RUN' : 'APPLY', referenceCounts: { departments: departments.length, programs: programs.length, academicTerms: terms.length }, report }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('backfillAcademicRefs failed:', error instanceof Error ? error.message : 'unknown');
  process.exit(1);
});
