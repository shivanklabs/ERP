import { Router } from 'express';
import mongoose from 'mongoose';
import {
  CourseOffering,
  Department,
  Program,
  StudentProfile,
  TimetableSlot,
} from '../../../../shared/academics-core/index.js';
import { actorFrom, requireAuthenticated, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { StudentAnnouncement } from '../../../../modules/dev-student/database/models/StudentAnnouncement.js';
import { User } from '../../../../modules/shivank-admin/database/models/User.js';
import { CourseTeachingBinding } from '../../../../modules/shivank-faculty/database/models/CourseTeachingBinding.js';

export const quickSearchRouter = Router();

export interface QuickSearchResult {
  id: string;
  category: 'departments' | 'programs' | 'courses' | 'faculty' | 'students' | 'timetable' | 'notices';
  title: string;
  subtitle: string;
  meta?: string;
}

export interface QuickSearchScope {
  tier: 'college' | 'department' | 'faculty' | 'student' | 'none';
  departmentIds: string[];
  classIds: string[];
  studentId: string | null;
}

/**
 * Purpose: Escape user search input before constructing a safe case-insensitive MongoDB regex.
 * Inputs: Raw search string.
 * Outputs: Escaped regex pattern string.
 * Side Effects: None.
 */
function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Purpose: Classify an authenticated Actor into a strict RBAC quick-search visibility tier.
 * Inputs: Authenticated Actor with role assignments and optional studentId.
 * Outputs: QuickSearchScope object governing allowed search collections and filters.
 * Side Effects: None.
 */
export function resolveQuickSearchScope(actor: Actor): QuickSearchScope {
  const roles = new Set(actor.assignments.map((a) => a.role));
  const deptIds = Array.from(
    new Set(
      actor.assignments
        .map((a) => (a.departmentId ? String(a.departmentId) : ''))
        .filter((id) => mongoose.isValidObjectId(id)),
    ),
  );
  const classIds = Array.from(
    new Set(
      actor.assignments
        .map((a) => (a.classId ? a.classId.trim().toUpperCase() : ''))
        .filter(Boolean),
    ),
  );

  if (roles.has('IT_CELL_ADMIN') || roles.has('PRINCIPAL')) {
    return { tier: 'college', departmentIds: deptIds, classIds, studentId: null };
  }
  if (roles.has('DEAN') || roles.has('HOD')) {
    return {
      tier: deptIds.length > 0 ? 'department' : 'none',
      departmentIds: deptIds,
      classIds,
      studentId: null,
    };
  }
  if (roles.has('FACULTY') || roles.has('CLASS_MENTOR')) {
    return {
      tier: 'faculty',
      departmentIds: deptIds,
      classIds,
      studentId: null,
    };
  }
  if (roles.has('STUDENT') && actor.studentId) {
    return {
      tier: 'student',
      departmentIds: deptIds,
      classIds,
      studentId: actor.studentId,
    };
  }
  return { tier: 'none', departmentIds: [], classIds: [], studentId: null };
}

/**
 * Purpose: Execute a lean, strictly RBAC-scoped universal quick search (max 5 results per category, zero passwordHash).
 * Inputs: Authenticated GET /api/quick-search?q=... (minimum 2 characters, max 60).
 * Outputs: JSON { data: { items: QuickSearchResult[] } }.
 * Side Effects: Executes parallel read-only indexed queries with .select() and .lean().
 */
quickSearchRouter.get('/', requireAuthenticated, async (req, res, next) => {
  try {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (rawQ.length < 2) {
      res.json({ data: { items: [] } });
      return;
    }
    const rx = new RegExp(escapeRegex(rawQ.slice(0, 60)), 'i');
    const actor = actorFrom(res);
    const scope = resolveQuickSearchScope(actor);
    const items: QuickSearchResult[] = [];

    if (scope.tier === 'college' || scope.tier === 'department') {
      const deptOids = scope.departmentIds.map((id) => new mongoose.Types.ObjectId(id));
      const deptMatch = scope.tier === 'college' ? { deletedAt: null } : { _id: { $in: deptOids }, deletedAt: null };
      const scopedDeptRef = scope.tier === 'college' ? { deletedAt: null } : { departmentId: { $in: deptOids }, deletedAt: null };

      const [depts, progs, courses, faculty, students] = await Promise.all([
        Department.find({ ...deptMatch, $or: [{ name: rx }, { code: rx }] })
          .select('_id code name')
          .limit(5)
          .lean(),
        Program.find({ ...scopedDeptRef, $or: [{ name: rx }, { code: rx }] })
          .select('_id code name degreeType departmentId')
          .limit(5)
          .lean(),
        CourseOffering.find({ ...scopedDeptRef, $or: [{ courseCode: rx }, { title: rx }, { classId: rx }] })
          .select('_id courseCode title classId semester departmentId')
          .limit(5)
          .lean(),
        User.find({
          status: 'active',
          deletedAt: null,
          ...(scope.tier === 'department'
            ? { assignments: { $elemMatch: { departmentId: { $in: deptOids }, role: { $in: ['DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR'] } } } }
            : { 'assignments.role': { $in: ['DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR'] } }),
          $or: [{ displayName: rx }, { loginId: rx }, { email: rx }],
        })
          .select('_id loginId displayName assignments.role')
          .limit(5)
          .lean(),
        StudentProfile.find({ ...scopedDeptRef, $or: [{ fullName: rx }, { rollNumber: rx }, { studentId: rx }, { classId: rx }] })
          .select('studentId rollNumber fullName classId semester departmentId')
          .limit(5)
          .lean(),
      ]);

      for (const d of depts) {
        items.push({ id: String(d._id), category: 'departments', title: d.name, subtitle: 'Academic Department', meta: d.code });
      }
      for (const p of progs) {
        items.push({ id: String(p._id), category: 'programs', title: p.name, subtitle: `${p.degreeType} Program`, meta: p.code });
      }
      for (const c of courses) {
        items.push({ id: String(c._id), category: 'courses', title: `${c.courseCode} — ${c.title}`, subtitle: `Class ${c.classId} · Sem ${c.semester}`, meta: c.classId });
      }
      for (const f of faculty) {
        const roles = Array.from(new Set((f.assignments ?? []).map((a) => a.role))).join(', ');
        items.push({ id: String(f._id), category: 'faculty', title: f.displayName, subtitle: roles || 'Faculty', meta: f.loginId });
      }
      for (const s of students) {
        items.push({ id: s.studentId, category: 'students', title: s.fullName, subtitle: `Roll ${s.rollNumber} · ${s.classId} (Sem ${s.semester})`, meta: s.studentId });
      }
    } else if (scope.tier === 'faculty') {
      const deptOids = scope.departmentIds.map((id) => new mongoose.Types.ObjectId(id));
      const bindings = await CourseTeachingBinding.find({
        currentFacultyUserId: new mongoose.Types.ObjectId(actor.id),
        status: 'active',
        deletedAt: null,
      })
        .select('courseOfferingId classId')
        .lean();
      const boundOfferingIds = bindings.map((b) => b.courseOfferingId);
      const allowedClasses = Array.from(new Set([...scope.classIds, ...bindings.map((b) => b.classId.toUpperCase())]));

      const [courses, students, faculty] = await Promise.all([
        boundOfferingIds.length > 0
          ? CourseOffering.find({ _id: { $in: boundOfferingIds }, deletedAt: null, $or: [{ courseCode: rx }, { title: rx }, { classId: rx }] })
              .select('_id courseCode title classId semester')
              .limit(5)
              .lean()
          : Promise.resolve([]),
        allowedClasses.length > 0
          ? StudentProfile.find({ classId: { $in: allowedClasses }, deletedAt: null, $or: [{ fullName: rx }, { rollNumber: rx }, { studentId: rx }] })
              .select('studentId rollNumber fullName classId semester')
              .limit(5)
              .lean()
          : Promise.resolve([]),
        deptOids.length > 0
          ? User.find({
              status: 'active',
              deletedAt: null,
              assignments: { $elemMatch: { departmentId: { $in: deptOids }, role: { $in: ['HOD', 'FACULTY', 'CLASS_MENTOR'] } } },
              $or: [{ displayName: rx }, { loginId: rx }],
            })
              .select('_id loginId displayName assignments.role')
              .limit(5)
              .lean()
          : Promise.resolve([]),
      ]);

      for (const c of courses) {
        items.push({ id: String(c._id), category: 'courses', title: `${c.courseCode} — ${c.title}`, subtitle: `Class ${c.classId} · Sem ${c.semester}`, meta: c.classId });
      }
      for (const s of students) {
        items.push({ id: s.studentId, category: 'students', title: s.fullName, subtitle: `Roll ${s.rollNumber} · ${s.classId} (Sem ${s.semester})`, meta: s.studentId });
      }
      for (const f of faculty) {
        items.push({ id: String(f._id), category: 'faculty', title: f.displayName, subtitle: 'Department Staff', meta: f.loginId });
      }
    } else if (scope.tier === 'student' && scope.studentId) {
      const profile = await StudentProfile.findOne({ studentId: scope.studentId, deletedAt: null })
        .select('classId semester departmentId')
        .lean();
      if (profile) {
        const [courses, slots, notices] = await Promise.all([
          CourseOffering.find({ classId: profile.classId, semester: profile.semester, deletedAt: null, $or: [{ courseCode: rx }, { title: rx }, { facultyName: rx }] })
            .select('_id courseCode title facultyName')
            .limit(5)
            .lean(),
          TimetableSlot.find({ classId: profile.classId, semester: profile.semester, deletedAt: null, $or: [{ courseCode: rx }, { courseTitle: rx }, { dayOfWeek: rx }, { room: rx }] })
            .select('_id dayOfWeek startTime endTime courseCode courseTitle room')
            .limit(5)
            .lean(),
          StudentAnnouncement.find({
            deletedAt: null,
            $and: [
              { $or: [{ title: rx }, { message: rx }] },
              {
                $or: [
                  { audienceScope: 'all' },
                  { audienceScope: 'department', departmentId: profile.departmentId },
                  { audienceScope: 'class', classId: profile.classId },
                ],
              },
            ],
          })
            .select('_id title category')
            .limit(5)
            .lean(),
        ]);

        for (const c of courses) {
          items.push({ id: String(c._id), category: 'courses', title: `${c.courseCode} — ${c.title}`, subtitle: `Faculty: ${c.facultyName}` });
        }
        for (const t of slots) {
          items.push({ id: String(t._id), category: 'timetable', title: `${t.courseCode} — ${t.courseTitle}`, subtitle: `${t.dayOfWeek} ${t.startTime}–${t.endTime} · ${t.room}` });
        }
        for (const n of notices) {
          items.push({ id: String(n._id), category: 'notices', title: n.title, subtitle: `${n.category.toUpperCase()} Notice` });
        }
      }
    }

    res.json({ data: { items } });
  } catch (error) {
    next(error);
  }
});
