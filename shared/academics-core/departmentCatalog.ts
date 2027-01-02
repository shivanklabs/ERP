import mongoose from 'mongoose';
import { Department } from '../../modules/shivank-admin/database/models/Department.js';
import { Program } from '../../modules/shivank-admin/database/models/Program.js';
import { AttendanceRecord } from './models/AttendanceRecord.js';
import { CourseOffering } from './models/CourseOffering.js';
import { StudentEnrollment } from './models/StudentEnrollment.js';
import { StudentProfile } from './models/StudentProfile.js';
import { TimetableSlot, WEEK_DAYS } from './models/TimetableSlot.js';

export interface CatalogStaffDetails {
  employeeCode: string;
  designation: string;
  qualification: string;
  specialization: string;
  experienceYears: number;
  joiningDate: string;
  phone: string;
  alternateEmail: string;
  currentAddress: string;
}

export interface CatalogFacultyRef {
  _id: string;
  loginId: string;
  displayName: string;
  email: string;
  avatarUrl?: string;
  status: string;
  roles: string[];
  classIds: string[];
  staffDetails?: Partial<CatalogStaffDetails>;
}

export interface CatalogBindingRef {
  courseOfferingId: string;
  classId: string;
  section: string;
  currentFacultyUserId: string;
  facultyName: string;
  facultyLoginId: string;
  facultyEmail: string;
}

export interface DepartmentCatalogCounts {
  programCount: number;
  courseCount: number;
  classCount: number;
  studentCount: number;
}

export interface CatalogProgramItem {
  _id: string;
  code: string;
  name: string;
  degreeType: string;
  durationSemesters: number;
  description: string;
  highlights: string[];
  eligibility: string;
  totalSeats: number;
  isActive: boolean;
  courseCount: number;
  studentCount: number;
}

export interface CatalogCourseItem {
  _id: string;
  courseCode: string;
  title: string;
  classId: string;
  section: string;
  semester: number;
  credits: number;
  facultyName: string;
  assignedFaculty: Array<{ id: string; loginId: string; displayName: string; email: string }>;
  classMentors: Array<{ id: string; loginId: string; displayName: string; email: string }>;
  programId: string | null;
  programCode: string;
  programName: string;
  description: string;
  highlights: string[];
  syllabusUrl: string;
  enrolledCount: number;
}

export interface CatalogTimetableItem {
  _id: string;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  courseCode: string;
  courseTitle: string;
  classId: string;
  semester: number;
  room: string;
  slotType: string;
  facultyName: string;
}

export interface CatalogStudentCourseRef {
  courseOfferingId: string;
  courseCode: string;
  title: string;
  semester: number;
  credits: number;
  facultyName: string;
  source: 'enrolled' | 'class_offering';
}

export interface CatalogStudentItem {
  userId: string | null;
  studentId: string;
  rollNumber: string;
  fullName: string;
  classId: string;
  semester: number;
  program: string;
  programId: string | null;
  academicYear: string;
  admissionBatch: string;
  mentorName: string;
  collegeEmail: string;
  phone: string;
  alternateEmail: string;
  guardianContactName: string;
  guardianPhone: string;
  currentAddress: string;
  attendedClasses: number;
  totalClasses: number;
  attendancePercent: number | null;
  enrolledCourses: CatalogStudentCourseRef[];
  status: string;
}

export interface CatalogClassItem {
  classId: string;
  semester: number;
  programCode: string;
  programName: string;
  studentCount: number;
  courseCount: number;
  timetableCount: number;
  mentors: Array<{ id: string; loginId: string; displayName: string; email: string; phone: string; designation: string }>;
  faculty: Array<{ id: string; loginId: string; displayName: string; email: string; courses: string[] }>;
  courseCodes: string[];
  students: CatalogStudentItem[];
  timetableSlots: CatalogTimetableItem[];
}

export interface CatalogFacultyItem extends CatalogFacultyRef {
  staffDetails: CatalogStaffDetails;
  assignedCourses: Array<{ id: string; courseCode: string; title: string; classId: string; section: string }>;
}

export interface DepartmentCatalogDetail {
  department: { _id: string; code: string; name: string; description: string; status: string };
  leadership: {
    hod: CatalogFacultyItem | null;
    deans: CatalogFacultyItem[];
  };
  counts: {
    programs: number;
    courses: number;
    classes: number;
    students: number;
    faculty: number;
    timetableSlots: number;
  };
  programs: CatalogProgramItem[];
  courses: CatalogCourseItem[];
  classes: CatalogClassItem[];
  faculty: CatalogFacultyItem[];
  students: CatalogStudentItem[];
  timetable: CatalogTimetableItem[];
}

/**
 * Purpose: Compute live Program, CourseOffering, distinct Class/Section, and Student counts for one or more departments in parallel.
 * Inputs: Array of department MongoDB ObjectIds.
 * Outputs: Map keyed by departmentId string containing DepartmentCatalogCounts.
 * Side Effects: Executes read-only MongoDB aggregations on Program, CourseOffering, and StudentProfile.
 */
export async function getDepartmentCatalogCounts(
  deptIds: mongoose.Types.ObjectId[],
): Promise<Map<string, DepartmentCatalogCounts>> {
  const result = new Map<string, DepartmentCatalogCounts>();
  if (!deptIds.length) return result;
  for (const id of deptIds) {
    result.set(String(id), { programCount: 0, courseCount: 0, classCount: 0, studentCount: 0 });
  }

  const [programCounts, courseStats, studentStats] = await Promise.all([
    Program.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { departmentId: { $in: deptIds }, deletedAt: null } },
      { $group: { _id: '$departmentId', count: { $sum: 1 } } },
    ]),
    CourseOffering.aggregate<{ _id: mongoose.Types.ObjectId; count: number; classes: string[] }>([
      { $match: { departmentId: { $in: deptIds }, deletedAt: null } },
      { $group: { _id: '$departmentId', count: { $sum: 1 }, classes: { $addToSet: '$classId' } } },
    ]),
    StudentProfile.aggregate<{ _id: mongoose.Types.ObjectId; count: number; classes: string[] }>([
      { $match: { departmentId: { $in: deptIds }, deletedAt: null } },
      { $group: { _id: '$departmentId', count: { $sum: 1 }, classes: { $addToSet: '$classId' } } },
    ]),
  ]);

  const classSets = new Map<string, Set<string>>();
  for (const row of programCounts) {
    const entry = result.get(String(row._id));
    if (entry) entry.programCount = row.count;
  }
  for (const row of courseStats) {
    const key = String(row._id);
    const entry = result.get(key);
    if (entry) entry.courseCount = row.count;
    const set = classSets.get(key) ?? new Set<string>();
    for (const cls of row.classes ?? []) {
      if (typeof cls === 'string' && cls.trim()) set.add(cls.trim().toUpperCase());
    }
    classSets.set(key, set);
  }
  for (const row of studentStats) {
    const key = String(row._id);
    const entry = result.get(key);
    if (entry) entry.studentCount = row.count;
    const set = classSets.get(key) ?? new Set<string>();
    for (const cls of row.classes ?? []) {
      if (typeof cls === 'string' && cls.trim()) set.add(cls.trim().toUpperCase());
    }
    classSets.set(key, set);
  }
  for (const [key, set] of classSets.entries()) {
    const entry = result.get(key);
    if (entry) entry.classCount = set.size;
  }

  return result;
}

/**
 * Purpose: Normalize partial Mongoose staffDetails subdocument into safe explicit strings/numbers.
 * Inputs: Optional partial CatalogStaffDetails object.
 * Outputs: Complete CatalogStaffDetails object with empty defaults.
 * Side Effects: None.
 */
function normalizeStaffDetails(raw?: Partial<CatalogStaffDetails>): CatalogStaffDetails {
  return {
    employeeCode: raw?.employeeCode ?? '',
    designation: raw?.designation ?? '',
    qualification: raw?.qualification ?? '',
    specialization: raw?.specialization ?? '',
    experienceYears: typeof raw?.experienceYears === 'number' ? raw.experienceYears : 0,
    joiningDate: raw?.joiningDate ?? '',
    phone: raw?.phone ?? '',
    alternateEmail: raw?.alternateEmail ?? '',
    currentAddress: raw?.currentAddress ?? '',
  };
}

/**
 * Purpose: Build the full top-down Department -> Program -> Course -> Class/Section catalog including leadership, full staff/student profile cards, attendance %, mentors, and fixed timetable matching.
 * Inputs: Target departmentId string plus pre-loaded authorized faculty/mentor user refs and course teaching bindings.
 * Outputs: DepartmentCatalogDetail object, or null if the department does not exist.
 * Side Effects: Executes parallel read-only queries on Department, Program, CourseOffering, StudentProfile, StudentEnrollment, AttendanceRecord, and TimetableSlot.
 */
export async function getDepartmentCatalogDetail(
  departmentId: string,
  options: {
    facultyUsers: CatalogFacultyRef[];
    bindings?: CatalogBindingRef[];
  },
): Promise<DepartmentCatalogDetail | null> {
  if (!mongoose.isValidObjectId(departmentId)) return null;
  const deptId = new mongoose.Types.ObjectId(departmentId);
  const department = await Department.findOne({ _id: deptId, deletedAt: null })
    .select('_id code name description status hodUserId')
    .lean();
  if (!department) return null;

  const [programs, courses, students] = await Promise.all([
    Program.find({ departmentId: deptId, deletedAt: null })
      .select('_id code name degreeType durationSemesters description highlights eligibility totalSeats isActive')
      .sort({ code: 1 })
      .lean(),
    CourseOffering.find({ departmentId: deptId, deletedAt: null })
      .select('courseCode title classId section semester credits facultyName programId description highlights syllabusUrl')
      .sort({ semester: 1, classId: 1, courseCode: 1 })
      .limit(300)
      .lean(),
    StudentProfile.find({ departmentId: deptId, deletedAt: null })
      .select(
        'userId studentId rollNumber fullName classId semester program programId academicYear admissionBatch mentorName collegeEmail phone alternateEmail guardianContactName guardianPhone currentAddress status',
      )
      .sort({ classId: 1, rollNumber: 1 })
      .limit(600)
      .lean(),
  ]);

  const courseIds = courses.map((c) => c._id);
  const studentIds = students.map((s) => s.studentId);
  const classIdSet = new Set<string>();
  const courseCodeSet = new Set<string>();
  for (const c of courses) {
    if (c.classId) classIdSet.add(c.classId.toUpperCase());
    if (c.courseCode) courseCodeSet.add(c.courseCode.toUpperCase());
  }
  for (const s of students) {
    if (s.classId) classIdSet.add(s.classId.toUpperCase());
  }
  const allClassIds = Array.from(classIdSet).sort();
  const allCourseCodes = Array.from(courseCodeSet);

  // Fix: TimetableSlot does not carry departmentId; match via department classIds or courseCodes.
  const timetableOr: Array<Record<string, unknown>> = [];
  if (allClassIds.length) timetableOr.push({ classId: { $in: allClassIds } });
  if (allCourseCodes.length) timetableOr.push({ courseCode: { $in: allCourseCodes } });

  const [enrollmentCounts, studentEnrollmentRows, rawTimetable, attendanceAgg] = await Promise.all([
    courseIds.length
      ? StudentEnrollment.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
          { $match: { courseOfferingId: { $in: courseIds }, status: 'enrolled', deletedAt: null } },
          { $group: { _id: '$courseOfferingId', count: { $sum: 1 } } },
        ])
      : Promise.resolve([]),
    studentIds.length
      ? StudentEnrollment.find({ studentId: { $in: studentIds }, status: 'enrolled', deletedAt: null })
          .select('studentId courseOfferingId courseCode semester')
          .lean()
      : Promise.resolve([]),
    timetableOr.length
      ? TimetableSlot.find({ deletedAt: null, $or: timetableOr })
          .select('dayOfWeek startTime endTime courseCode courseTitle classId semester room slotType facultyName')
          .limit(400)
          .lean()
      : Promise.resolve([]),
    studentIds.length
      ? AttendanceRecord.aggregate<{ _id: string; attended: number; total: number }>([
          { $match: { studentId: { $in: studentIds }, deletedAt: null } },
          { $group: { _id: '$studentId', attended: { $sum: '$attendedClasses' }, total: { $sum: '$totalClasses' } } },
        ])
      : Promise.resolve([]),
  ]);

  const dayRank = new Map<string, number>(WEEK_DAYS.map((d, i) => [d, i]));
  const timetable: CatalogTimetableItem[] = [...rawTimetable]
    .sort((a, b) => {
      const da = dayRank.get(a.dayOfWeek) ?? 99;
      const db = dayRank.get(b.dayOfWeek) ?? 99;
      if (da !== db) return da - db;
      if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
      return a.classId.localeCompare(b.classId);
    })
    .map((t) => ({
      _id: String(t._id),
      dayOfWeek: t.dayOfWeek,
      startTime: t.startTime,
      endTime: t.endTime,
      courseCode: t.courseCode,
      courseTitle: t.courseTitle,
      classId: t.classId.toUpperCase(),
      semester: t.semester,
      room: t.room,
      slotType: t.slotType ?? 'lecture',
      facultyName: t.facultyName,
    }));

  const enrolledMap = new Map(enrollmentCounts.map((e) => [String(e._id), e.count]));
  const programMap = new Map(programs.map((p) => [String(p._id), p]));
  const bindingsByCourse = new Map<string, CatalogBindingRef[]>();
  for (const b of options.bindings ?? []) {
    const list = bindingsByCourse.get(b.courseOfferingId) ?? [];
    list.push(b);
    bindingsByCourse.set(b.courseOfferingId, list);
  }

  const attendanceMap = new Map(attendanceAgg.map((a) => [a._id, { attended: a.attended, total: a.total }]));
  const mentorsByClass = new Map<
    string,
    Array<{ id: string; loginId: string; displayName: string; email: string; phone: string; designation: string }>
  >();
  for (const u of options.facultyUsers) {
    if (!u.roles.includes('CLASS_MENTOR')) continue;
    const sd = normalizeStaffDetails(u.staffDetails);
    for (const cls of u.classIds) {
      const norm = cls.trim().toUpperCase();
      if (!norm) continue;
      const list = mentorsByClass.get(norm) ?? [];
      if (!list.some((m) => m.id === u._id)) {
        list.push({ id: u._id, loginId: u.loginId, displayName: u.displayName, email: u.email, phone: sd.phone, designation: sd.designation });
      }
      mentorsByClass.set(norm, list);
    }
  }

  const courseById = new Map(courses.map((c) => [String(c._id), c]));
  const coursesByClassSem = new Map<string, typeof courses>();
  const coursesByClass = new Map<string, typeof courses>();
  for (const c of courses) {
    const normCls = c.classId.toUpperCase();
    const keySem = `${normCls}::${c.semester}`;
    const semList = coursesByClassSem.get(keySem) ?? [];
    semList.push(c);
    coursesByClassSem.set(keySem, semList);
    const clsList = coursesByClass.get(normCls) ?? [];
    clsList.push(c);
    coursesByClass.set(normCls, clsList);
  }
  const enrollmentsByStudent = new Map<string, CatalogStudentCourseRef[]>();
  for (const row of studentEnrollmentRows) {
    const course = courseById.get(String(row.courseOfferingId));
    const list = enrollmentsByStudent.get(row.studentId) ?? [];
    list.push({
      courseOfferingId: String(row.courseOfferingId),
      courseCode: course?.courseCode ?? row.courseCode,
      title: course?.title ?? row.courseCode,
      semester: course?.semester ?? row.semester,
      credits: course?.credits ?? 0,
      facultyName: course?.facultyName ?? '',
      source: 'enrolled',
    });
    enrollmentsByStudent.set(row.studentId, list);
  }

  const mappedStudents: CatalogStudentItem[] = students.map((s) => {
    const att = attendanceMap.get(s.studentId) ?? { attended: 0, total: 0 };
    const normCls = s.classId.toUpperCase();
    const explicitCourses = enrollmentsByStudent.get(s.studentId) ?? [];
    const fallbackOfferings =
      explicitCourses.length === 0
        ? (coursesByClassSem.get(`${normCls}::${s.semester}`) ?? coursesByClass.get(normCls) ?? [])
        : [];
    const enrolledCourses: CatalogStudentCourseRef[] =
      explicitCourses.length > 0
        ? explicitCourses.sort((a, b) => a.courseCode.localeCompare(b.courseCode))
        : fallbackOfferings
            .map((c) => ({
              courseOfferingId: String(c._id),
              courseCode: c.courseCode,
              title: c.title,
              semester: c.semester,
              credits: c.credits,
              facultyName: c.facultyName,
              source: 'class_offering' as const,
            }))
            .sort((a, b) => a.courseCode.localeCompare(b.courseCode));
    return {
      userId: s.userId ? String(s.userId) : null,
      studentId: s.studentId,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      classId: normCls,
      semester: s.semester,
      program: s.program ?? '',
      programId: s.programId ? String(s.programId) : null,
      academicYear: s.academicYear ?? '',
      admissionBatch: s.admissionBatch ?? '',
      mentorName: s.mentorName ?? '',
      collegeEmail: s.collegeEmail ?? '',
      phone: s.phone ?? '',
      alternateEmail: s.alternateEmail ?? '',
      guardianContactName: s.guardianContactName ?? '',
      guardianPhone: s.guardianPhone ?? '',
      currentAddress: s.currentAddress ?? '',
      attendedClasses: att.attended,
      totalClasses: att.total,
      attendancePercent: att.total > 0 ? Math.round((att.attended / att.total) * 1000) / 10 : null,
      enrolledCourses,
      status: s.status,
    };
  });

  const mappedCourses: CatalogCourseItem[] = courses.map((c) => {
    const cid = String(c._id);
    const cls = c.classId.toUpperCase();
    const prog = c.programId ? programMap.get(String(c.programId)) : undefined;
    const bound = (bindingsByCourse.get(cid) ?? []).map((b) => ({
      id: b.currentFacultyUserId,
      loginId: b.facultyLoginId,
      displayName: b.facultyName,
      email: b.facultyEmail,
    }));
    const fallbackFaculty =
      bound.length > 0
        ? bound
        : options.facultyUsers
            .filter((u) => u.displayName.trim().toLowerCase() === (c.facultyName ?? '').trim().toLowerCase())
            .map((u) => ({ id: u._id, loginId: u.loginId, displayName: u.displayName, email: u.email }));

    return {
      _id: cid,
      courseCode: c.courseCode,
      title: c.title,
      classId: cls,
      section: c.section || 'A',
      semester: c.semester,
      credits: c.credits,
      facultyName: c.facultyName,
      assignedFaculty: fallbackFaculty,
      classMentors: mentorsByClass.get(cls) ?? [],
      programId: c.programId ? String(c.programId) : null,
      programCode: prog?.code ?? '',
      programName: prog?.name ?? '',
      description: c.description ?? '',
      highlights: Array.isArray(c.highlights) ? c.highlights.filter(Boolean) : [],
      syllabusUrl: c.syllabusUrl ?? '',
      enrolledCount: enrolledMap.get(cid) ?? 0,
    };
  });

  const programCourseCount = new Map<string, number>();
  const programStudentCount = new Map<string, number>();
  for (const c of mappedCourses) {
    if (c.programId) programCourseCount.set(c.programId, (programCourseCount.get(c.programId) ?? 0) + 1);
  }
  for (const s of mappedStudents) {
    if (s.programId) programStudentCount.set(s.programId, (programStudentCount.get(s.programId) ?? 0) + 1);
  }

  const mappedPrograms: CatalogProgramItem[] = programs.map((p) => {
    const pid = String(p._id);
    return {
      _id: pid,
      code: p.code,
      name: p.name,
      degreeType: p.degreeType,
      durationSemesters: p.durationSemesters,
      description: p.description ?? '',
      highlights: Array.isArray(p.highlights) ? p.highlights.filter(Boolean) : [],
      eligibility: p.eligibility ?? '',
      totalSeats: p.totalSeats ?? 0,
      isActive: Boolean(p.isActive),
      courseCount: programCourseCount.get(pid) ?? 0,
      studentCount: programStudentCount.get(pid) ?? 0,
    };
  });

  const facultyCoursesMap = new Map<string, CatalogFacultyItem['assignedCourses']>();
  for (const c of mappedCourses) {
    for (const f of c.assignedFaculty) {
      const list = facultyCoursesMap.get(f.id) ?? [];
      list.push({ id: c._id, courseCode: c.courseCode, title: c.title, classId: c.classId, section: c.section });
      facultyCoursesMap.set(f.id, list);
    }
  }

  const mappedFaculty: CatalogFacultyItem[] = options.facultyUsers.map((u) => ({
    ...u,
    staffDetails: normalizeStaffDetails(u.staffDetails),
    assignedCourses: facultyCoursesMap.get(u._id) ?? [],
  }));

  const hodIdStr = department.hodUserId ? String(department.hodUserId) : '';
  const hod =
    mappedFaculty.find((u) => hodIdStr && u._id === hodIdStr) ??
    mappedFaculty.find((u) => u.roles.includes('HOD')) ??
    null;
  const deans = mappedFaculty.filter((u) => u.roles.includes('DEAN'));

  const classes: CatalogClassItem[] = allClassIds.map((cls) => {
    const clsCourses = mappedCourses.filter((c) => c.classId === cls);
    const clsStudents = mappedStudents.filter((s) => s.classId === cls);
    const clsSlots = timetable.filter((t) => t.classId === cls);
    const sem = clsCourses[0]?.semester ?? clsStudents[0]?.semester ?? clsSlots[0]?.semester ?? 1;
    const progCode = clsCourses.find((c) => c.programCode)?.programCode ?? clsStudents.find((s) => s.program)?.program ?? '';
    const progName = clsCourses.find((c) => c.programName)?.programName ?? progCode;

    const facMap = new Map<string, { id: string; loginId: string; displayName: string; email: string; courses: string[] }>();
    for (const c of clsCourses) {
      if (c.assignedFaculty.length > 0) {
        for (const f of c.assignedFaculty) {
          const existing = facMap.get(f.id) ?? { ...f, courses: [] };
          if (!existing.courses.includes(c.courseCode)) existing.courses.push(c.courseCode);
          facMap.set(f.id, existing);
        }
      } else if (c.facultyName) {
        const key = `name:${c.facultyName.toLowerCase()}`;
        const existing = facMap.get(key) ?? { id: key, loginId: '', displayName: c.facultyName, email: '', courses: [] };
        if (!existing.courses.includes(c.courseCode)) existing.courses.push(c.courseCode);
        facMap.set(key, existing);
      }
    }

    return {
      classId: cls,
      semester: sem,
      programCode: progCode,
      programName: progName,
      studentCount: clsStudents.length,
      courseCount: clsCourses.length,
      timetableCount: clsSlots.length,
      mentors: mentorsByClass.get(cls) ?? [],
      faculty: Array.from(facMap.values()),
      courseCodes: clsCourses.map((c) => c.courseCode),
      students: clsStudents,
      timetableSlots: clsSlots,
    };
  });

  return {
    department: {
      _id: String(department._id),
      code: department.code,
      name: department.name,
      description: department.description ?? '',
      status: department.status,
    },
    leadership: { hod, deans },
    counts: {
      programs: mappedPrograms.length,
      courses: mappedCourses.length,
      classes: classes.length,
      students: mappedStudents.length,
      faculty: mappedFaculty.length,
      timetableSlots: timetable.length,
    },
    programs: mappedPrograms,
    courses: mappedCourses,
    classes,
    faculty: mappedFaculty,
    students: mappedStudents,
    timetable,
  };
}
