import { InMemoryCacheAdapter, type CacheAdapter } from './cacheAdapter.js';
import { Department } from '../../../modules/shivank-admin/database/models/Department.js';
import { User } from '../../../modules/shivank-admin/database/models/User.js';
import { CourseTeachingBinding } from '../../../modules/shivank-faculty/database/models/CourseTeachingBinding.js';
import { FacultyAppointment } from '../../../modules/shivank-faculty/database/models/FacultyAppointment.js';
import { CourseOffering } from '../../academics-core/index.js';
import { StudentProfile } from '../../academics-core/index.js';

export const GRAPH_ROLE_RANK: Record<string, number> = {
  IT_CELL_ADMIN: 100,
  PRINCIPAL: 90,
  DEAN: 70,
  HOD: 50,
  EXAM_ADMIN: 45,
  CLASS_MENTOR: 25,
  FACULTY: 20,
  STAFF: 15,
  STUDENT: 5,
  PARENT: 1,
};

export interface GraphDepartmentNode {
  id: string;
  code: string;
  name: string;
  hodUserId: string | null;
}

export interface GraphAssignment {
  role: string;
  departmentId?: string | null;
  classId?: string | null;
}

export interface GraphUserRecord {
  id: string;
  status: string;
  assignments: GraphAssignment[];
}

export interface GraphBindingEdge {
  courseOfferingId: string;
  departmentId: string;
  classId: string;
  section: string;
  courseCode: string;
  courseTitle: string;
  facultyUserId: string;
}

export interface GraphStudentRecord {
  studentId: string;
  departmentId: string;
  classId: string;
}

export interface GraphAppointmentNode {
  id: string;
  facultyUserId: string;
  departmentId: string;
  appointmentType: string;
  title: string;
  classId: string;
  section: string;
  courseCode: string;
  subjectLabel: string;
  customModuleKey: string;
}

export interface HierarchyGraphSnapshot {
  builtAt: number;
  deptById: Map<string, GraphDepartmentNode>;
  collegeWideUserIds: Set<string>;
  userHighestRole: Map<string, string>;
  userHighestRank: Map<string, number>;
  deanToDepts: Map<string, Set<string>>;
  hodToDepts: Map<string, Set<string>>;
  deptToHods: Map<string, Set<string>>;
  deptToFaculty: Map<string, Set<string>>;
  deptToCourses: Map<string, Set<string>>;
  deptToStudents: Map<string, Set<string>>;
  facultyToBindings: Map<string, GraphBindingEdge[]>;
  facultyToAppointments: Map<string, GraphAppointmentNode[]>;
  classToFaculty: Map<string, Set<string>>;
  classToStudents: Map<string, Set<string>>;
}

const DEFAULT_TTL_MS = 15_000;
const HIERARCHY_CACHE_KEY = 'hierarchy-snapshot';
const hierarchyCache: CacheAdapter<HierarchyGraphSnapshot> = new InMemoryCacheAdapter<HierarchyGraphSnapshot>(4);
let inflightBuild: Promise<HierarchyGraphSnapshot> | null = null;

/**
 * Purpose: Add a value to a Map<string, Set<string>> index cleanly without boilerplate.
 * Inputs: Target map, key string, and member value string.
 * Outputs: None.
 * Side Effects: Mutates map by inserting a new Set when key is absent and adding value.
 */
function addToSetMap(map: Map<string, Set<string>>, key: string, value: string): void {
  if (!key || !value) return;
  let bucket = map.get(key);
  if (!bucket) {
    bucket = new Set<string>();
    map.set(key, bucket);
  }
  bucket.add(value);
}

/**
 * Purpose: Resolve a user's highest institutional role and numeric rank from their assignments list.
 * Inputs: Array of GraphAssignment entries.
 * Outputs: Object containing role string and numeric rank.
 * Side Effects: None.
 */
export function resolveHighestGraphRole(assignments: GraphAssignment[]): { role: string; rank: number } {
  let bestRole = 'USER';
  let bestRank = 0;
  for (const a of assignments) {
    const rank = GRAPH_ROLE_RANK[a.role] ?? 0;
    if (rank > bestRank) {
      bestRank = rank;
      bestRole = a.role;
    }
  }
  return { role: bestRole, rank: bestRank };
}

/**
 * Purpose: Build a pure, cycle-free in-memory Directed Acyclic Hierarchy Graph (DAG) and O(1) Scope Maps from normalized records.
 * Inputs: Normalized departments, users, active course-teaching bindings, and active student records.
 * Outputs: Immutable-style HierarchyGraphSnapshot with pre-indexed college/department/faculty/class/student maps.
 * Side Effects: None (pure function — directly unit-testable without MongoDB).
 */
export function buildHierarchyGraphFromRecords(input: {
  departments: GraphDepartmentNode[];
  users: GraphUserRecord[];
  bindings: GraphBindingEdge[];
  students: GraphStudentRecord[];
  appointments?: GraphAppointmentNode[];
}): HierarchyGraphSnapshot {
  const deptById = new Map<string, GraphDepartmentNode>();
  const collegeWideUserIds = new Set<string>();
  const userHighestRole = new Map<string, string>();
  const userHighestRank = new Map<string, number>();
  const deanToDepts = new Map<string, Set<string>>();
  const hodToDepts = new Map<string, Set<string>>();
  const deptToHods = new Map<string, Set<string>>();
  const deptToFaculty = new Map<string, Set<string>>();
  const deptToCourses = new Map<string, Set<string>>();
  const deptToStudents = new Map<string, Set<string>>();
  const facultyToBindings = new Map<string, GraphBindingEdge[]>();
  const facultyToAppointments = new Map<string, GraphAppointmentNode[]>();
  const classToFaculty = new Map<string, Set<string>>();
  const classToStudents = new Map<string, Set<string>>();

  for (const dept of input.departments) {
    deptById.set(dept.id, dept);
    if (dept.hodUserId) {
      addToSetMap(deptToHods, dept.id, dept.hodUserId);
      addToSetMap(hodToDepts, dept.hodUserId, dept.id);
    }
  }

  for (const user of input.users) {
    if (user.status !== 'active') continue;
    const { role, rank } = resolveHighestGraphRole(user.assignments);
    userHighestRole.set(user.id, role);
    userHighestRank.set(user.id, rank);

    if (role === 'IT_CELL_ADMIN' || role === 'PRINCIPAL') {
      collegeWideUserIds.add(user.id);
    }

    for (const a of user.assignments) {
      const deptId = a.departmentId?.trim() || '';
      if (a.role === 'DEAN') {
        if (!deptId) {
          collegeWideUserIds.add(user.id);
        } else {
          addToSetMap(deanToDepts, user.id, deptId);
        }
      } else if (a.role === 'HOD' && deptId) {
        addToSetMap(hodToDepts, user.id, deptId);
        addToSetMap(deptToHods, deptId, user.id);
      } else if ((a.role === 'FACULTY' || a.role === 'CLASS_MENTOR') && deptId) {
        // Normalize legacy CLASS_MENTOR into the unified faculty bucket.
        addToSetMap(deptToFaculty, deptId, user.id);
      }
    }
  }

  for (const binding of input.bindings) {
    const classKey = binding.classId.trim().toUpperCase();
    const list = facultyToBindings.get(binding.facultyUserId) ?? [];
    list.push(binding);
    facultyToBindings.set(binding.facultyUserId, list);
    if (classKey) {
      addToSetMap(classToFaculty, classKey, binding.facultyUserId);
    }
    if (binding.departmentId && binding.courseCode) {
      addToSetMap(deptToCourses, binding.departmentId, binding.courseCode.trim().toUpperCase());
    }
  }

  for (const student of input.students) {
    const classKey = student.classId.trim().toUpperCase();
    if (student.departmentId) {
      addToSetMap(deptToStudents, student.departmentId, student.studentId);
    }
    if (classKey) {
      addToSetMap(classToStudents, classKey, student.studentId);
    }
  }

  for (const appt of input.appointments ?? []) {
    const list = facultyToAppointments.get(appt.facultyUserId) ?? [];
    list.push(appt);
    facultyToAppointments.set(appt.facultyUserId, list);
    if (appt.classId && (appt.appointmentType === 'SUBJECT_TEACHER' || appt.appointmentType === 'CLASS_COORDINATOR')) {
      addToSetMap(classToFaculty, appt.classId.trim().toUpperCase(), appt.facultyUserId);
    }
  }

  return {
    builtAt: Date.now(),
    deptById,
    collegeWideUserIds,
    userHighestRole,
    userHighestRank,
    deanToDepts,
    hodToDepts,
    deptToHods,
    deptToFaculty,
    deptToCourses,
    deptToStudents,
    facultyToBindings,
    facultyToAppointments,
    classToFaculty,
    classToStudents,
  };
}

/**
 * Purpose: Clear the cached hierarchy graph immediately after any structural Admin or HOD mutation.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Resets in-memory cachedSnapshot to null so the next read rebuilds fresh state.
 */
export function invalidateHierarchyGraph(): void {
  hierarchyCache.delete(HIERARCHY_CACHE_KEY);
}

/**
 * Purpose: Return the cached HierarchyGraphSnapshot, rebuilding in parallel from MongoDB only when TTL expires or invalidated.
 * Inputs: Optional ttlMs (defaults to 15,000 ms).
 * Outputs: Promise resolving to HierarchyGraphSnapshot.
 * Side Effects: Performs one batched read-only Promise.all against MongoDB on cache miss.
 */
export async function getHierarchySnapshot(ttlMs = DEFAULT_TTL_MS): Promise<HierarchyGraphSnapshot> {
  const cached = hierarchyCache.get(HIERARCHY_CACHE_KEY);
  if (cached && Date.now() - cached.builtAt < ttlMs) {
    return cached;
  }
  if (inflightBuild) return inflightBuild;

  inflightBuild = (async () => {
    const [departments, users, bindings, courses, students, appointments] = await Promise.all([
      Department.find({ status: 'active', deletedAt: null }).select('_id code name hodUserId').lean(),
      User.find({ status: 'active', deletedAt: null }).select('_id status assignments').lean(),
      CourseTeachingBinding.find({ status: 'active', deletedAt: null })
        .select('courseOfferingId departmentId classId section currentFacultyUserId')
        .lean(),
      CourseOffering.find({ deletedAt: null }).select('_id courseCode title').lean(),
      StudentProfile.find({ deletedAt: null }).select('studentId departmentId classId').lean(),
      FacultyAppointment.find({ status: 'active', deletedAt: null })
        .select('_id facultyUserId departmentId appointmentType title classId section courseCode subjectLabel customModuleKey')
        .lean(),
    ]);

    const courseMap = new Map(courses.map((c) => [String(c._id), c]));

    const snapshot = buildHierarchyGraphFromRecords({
      departments: departments.map((d) => ({
        id: String(d._id),
        code: d.code,
        name: d.name,
        hodUserId: d.hodUserId ? String(d.hodUserId) : null,
      })),
      users: users.map((u) => ({
        id: String(u._id),
        status: u.status,
        assignments: (u.assignments ?? []).map((a) => ({
          role: a.role,
          departmentId: a.departmentId ? String(a.departmentId) : null,
          classId: a.classId ?? null,
        })),
      })),
      bindings: bindings.map((b) => {
        const course = courseMap.get(String(b.courseOfferingId));
        return {
          courseOfferingId: String(b.courseOfferingId),
          departmentId: String(b.departmentId),
          classId: String(b.classId ?? '').trim().toUpperCase(),
          section: String(b.section ?? '').trim().toUpperCase(),
          courseCode: String(course?.courseCode ?? '').trim().toUpperCase(),
          courseTitle: String(course?.title ?? '').trim().toUpperCase(),
          facultyUserId: String(b.currentFacultyUserId),
        };
      }),
      students: students.map((s) => ({
        studentId: s.studentId,
        departmentId: s.departmentId ? String(s.departmentId) : '',
        classId: String(s.classId ?? '').trim().toUpperCase(),
      })),
      appointments: appointments.map((a) => ({
        id: String(a._id),
        facultyUserId: String(a.facultyUserId),
        departmentId: String(a.departmentId),
        appointmentType: a.appointmentType,
        title: a.title,
        classId: String(a.classId ?? '').trim().toUpperCase(),
        section: String(a.section ?? '').trim().toUpperCase(),
        courseCode: String(a.courseCode ?? '').trim().toUpperCase(),
        subjectLabel: String(a.subjectLabel ?? '').trim().toUpperCase(),
        customModuleKey: String(a.customModuleKey ?? '').trim().toUpperCase(),
      })),
    });

    hierarchyCache.set(HIERARCHY_CACHE_KEY, snapshot, ttlMs);
    return snapshot;
  })();

  try {
    return await inflightBuild;
  } finally {
    inflightBuild = null;
  }
}

/**
 * Purpose: Compute the exact Set of subordinate user IDs strictly below an actor in the hierarchy graph (Admin/Principal > Dean > HOD > Faculty).
 * Inputs: HierarchyGraphSnapshot, actorId string, and actorRank number.
 * Outputs: Set of authorized subordinate userId strings (never includes self, peers, or superiors).
 * Side Effects: None (O(1) map lookups).
 */
export function getSubordinateUserIds(
  snapshot: HierarchyGraphSnapshot,
  actorId: string,
  actorRank: number,
): Set<string> {
  const result = new Set<string>();
  const isCollegeWide = snapshot.collegeWideUserIds.has(actorId);

  const consider = (uid: string) => {
    if (!uid || uid === actorId) return;
    const targetRank = snapshot.userHighestRank.get(uid) ?? 0;
    if (targetRank < actorRank) {
      result.add(uid);
    }
  };

  if (isCollegeWide) {
    for (const uid of snapshot.userHighestRank.keys()) {
      consider(uid);
    }
    return result;
  }

  const deanDepts = snapshot.deanToDepts.get(actorId);
  if (deanDepts) {
    for (const deptId of deanDepts) {
      for (const hodId of snapshot.deptToHods.get(deptId) ?? []) consider(hodId);
      for (const facId of snapshot.deptToFaculty.get(deptId) ?? []) consider(facId);
    }
  }

  const hodDepts = snapshot.hodToDepts.get(actorId);
  if (hodDepts) {
    for (const deptId of hodDepts) {
      for (const facId of snapshot.deptToFaculty.get(deptId) ?? []) consider(facId);
    }
  }

  return result;
}

/**
 * Purpose: Collect normalized class/section/course keys assigned to a faculty member using O(1) graph maps.
 * Inputs: HierarchyGraphSnapshot, actorId, and optional explicit classId array from user assignments.
 * Outputs: Set of uppercase class/section/course keys (e.g., 'BCA01', 'BCA01-A', 'MATH101', 'MATHEMATICS').
 * Side Effects: None.
 */
export function getAccessibleClassKeys(
  snapshot: HierarchyGraphSnapshot,
  actorId: string,
  assignmentClassIds: string[] = [],
): Set<string> {
  const keys = new Set<string>();
  for (const cid of assignmentClassIds) {
    const clean = cid.trim().toUpperCase();
    if (clean) keys.add(clean);
  }
  const bindings = snapshot.facultyToBindings.get(actorId) ?? [];
  for (const b of bindings) {
    if (b.classId) {
      keys.add(b.classId);
      if (b.section) keys.add(`${b.classId}-${b.section}`);
    }
    if (b.courseCode.length >= 2) keys.add(b.courseCode);
    if (b.courseTitle.length >= 3) keys.add(b.courseTitle);
  }
  const appts = snapshot.facultyToAppointments.get(actorId) ?? [];
  for (const a of appts) {
    if (a.appointmentType === 'SUBJECT_TEACHER' || a.appointmentType === 'CLASS_COORDINATOR') {
      if (a.classId) {
        keys.add(a.classId);
        if (a.section) keys.add(`${a.classId}-${a.section}`);
      }
      if (a.courseCode.length >= 2) keys.add(a.courseCode);
      if (a.subjectLabel.length >= 3) keys.add(a.subjectLabel);
    }
  }
  return keys;
}

/**
 * Purpose: Return whether a regular faculty member matches a STUDENT_CHAT group based on graph class/course edges.
 * Inputs: groupType, classLabel, name, and faculty class/course key set.
 * Outputs: Boolean true when authorized.
 * Side Effects: None.
 */
export function matchesStudentGroupKeys(
  groupType: 'STUDENT_CHAT' | 'FACULTY_OFFICIAL',
  classLabel: string,
  name: string,
  classKeys: Set<string>,
): boolean {
  if (groupType === 'FACULTY_OFFICIAL' || classKeys.size === 0) return false;
  const label = `${classLabel} ${name}`.toUpperCase();
  for (const key of classKeys) {
    if (key.length >= 2 && label.includes(key)) {
      return true;
    }
  }
  return false;
}
