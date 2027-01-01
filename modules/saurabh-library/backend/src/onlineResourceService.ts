import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { CourseOffering } from '../../../../shared/academics-core/index.js';
import { ClassCourseMapping } from '../../database/models/ClassCourseMapping.js';
import { OnlineResource, type ResourceScope, type ResourceType } from '../../database/models/OnlineResource.js';
import { ResourceBookmark } from '../../database/models/ResourceBookmark.js';
import {
  assertDepartmentLibrarian,
  assertDepartmentResourcePublisher,
  escapeRegex,
  hasRole,
  isEligibleBorrower,
  LibraryError,
  loadDepartmentMap,
  writeAudit,
} from './libraryService.js';

export type StudentTargetingProfile = {
  isStudentOnly: boolean;
  departmentIds: string[];
  classIds: string[];
  courseCodes: string[];
};

export type ResourceAudienceSpec = {
  departmentId: string;
  visibilityScope: ResourceScope;
  targetDepartmentIds: string[];
  targetClassIds: string[];
  targetCourseCodes: string[];
};

/**
 * Purpose: Generate a unique uppercase RES-XXXXXXXX code for online resources.
 * Inputs: None.
 * Outputs: Resource code string.
 * Side Effects: None.
 */
function generateResourceCode(): string {
  return `RES-${randomBytes(4).toString('hex').toUpperCase()}`;
}

/**
 * Purpose: Evaluate whether a resource matches a student's department, class, and mapped course profile.
 * Inputs: resource audience specification, profile StudentTargetingProfile.
 * Outputs: Boolean true when the student is allowed to access/see the resource.
 * Side Effects: None.
 */
export function matchesStudentResourceAccess(
  resource: ResourceAudienceSpec,
  profile: StudentTargetingProfile,
): boolean {
  if (resource.visibilityScope === 'all_college') {
    return true;
  }
  if (resource.visibilityScope === 'department') {
    const allowedDepartments = resource.targetDepartmentIds.length ? resource.targetDepartmentIds : [resource.departmentId];
    return profile.departmentIds.some((deptId) => allowedDepartments.includes(deptId));
  }

  // visibilityScope === 'targeted': every configured dimension must match the student's profile.
  if (resource.targetDepartmentIds.length > 0) {
    const matchesDept = profile.departmentIds.some((deptId) => resource.targetDepartmentIds.includes(deptId));
    if (!matchesDept) return false;
  }
  if (resource.targetClassIds.length > 0) {
    const matchesClass = profile.classIds.some((classId) => resource.targetClassIds.includes(classId));
    if (!matchesClass) return false;
  }
  if (resource.targetCourseCodes.length > 0) {
    const matchesCourse = profile.courseCodes.some((code) => resource.targetCourseCodes.includes(code));
    if (!matchesCourse) return false;
  }
  return (
    resource.targetDepartmentIds.length > 0 ||
    resource.targetClassIds.length > 0 ||
    resource.targetCourseCodes.length > 0
  );
}

/**
 * Purpose: Resolve a student's effective departmentIds, classIds, and mapped courseCodes using User assignments and ClassCourseMapping.
 * Inputs: actor authenticated user actor.
 * Outputs: StudentTargetingProfile with matched courses.
 * Side Effects: Queries ClassCourseMapping collection.
 */
async function resolveStudentProfile(actor: Actor): Promise<StudentTargetingProfile> {
  const isStudent = hasRole(actor, 'STUDENT');
  const isStaffOrFaculty = hasRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR', 'STAFF');
  const isStudentOnly = isStudent && !isStaffOrFaculty;

  const directDeptIds = [
    ...new Set(
      actor.assignments
        .map((entry) => entry.departmentId)
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  const classIds = [
    ...new Set(
      actor.assignments
        .map((entry) => entry.classId?.trim().toUpperCase())
        .filter((value): value is string => Boolean(value)),
    ),
  ];

  const mappingFilter: Record<string, unknown> = { status: 'active', deletedAt: null };
  const offeringFilter: Record<string, unknown> = { deletedAt: null };
  if (classIds.length && directDeptIds.length) {
    const orRules = [
      { classId: { $in: classIds }, departmentId: { $in: directDeptIds } },
      { classId: { $in: classIds } },
    ];
    mappingFilter.$or = orRules;
    offeringFilter.$or = orRules;
  } else if (classIds.length) {
    mappingFilter.classId = { $in: classIds };
    offeringFilter.classId = { $in: classIds };
  } else if (directDeptIds.length) {
    mappingFilter.departmentId = { $in: directDeptIds };
    offeringFilter.departmentId = { $in: directDeptIds };
  } else {
    return { isStudentOnly, departmentIds: [], classIds: [], courseCodes: [] };
  }

  const [mappings, offerings] = await Promise.all([
    ClassCourseMapping.find(mappingFilter).select('departmentId classId courseCode').lean(),
    CourseOffering.find(offeringFilter).select('departmentId classId courseCode').lean(),
  ]);

  const inferredDeptIds = [
    ...mappings.map((item) => String(item.departmentId)),
    ...offerings.map((item) => String(item.departmentId)),
  ];
  const departmentIds = [...new Set([...directDeptIds, ...inferredDeptIds])];
  const courseCodes = [
    ...new Set([
      ...mappings.map((item) => item.courseCode.toUpperCase()),
      ...offerings.map((item) => item.courseCode.toUpperCase()),
    ]),
  ];

  return { isStudentOnly, departmentIds, classIds, courseCodes };
}

/**
 * Purpose: List department Class-Course mappings merged with auto-synced dev-student CourseOffering records.
 * Inputs: actor Faculty Librarian or department Faculty teacher, query { departmentId, classId }.
 * Outputs: Deduplicated array of course mappings tagged with source ('course_offering' | 'library_mapping').
 * Side Effects: Queries ClassCourseMapping and CourseOffering collections.
 */
export async function listDepartmentCourseMappings(
  actor: Actor,
  query: { departmentId: string; classId?: string },
) {
  await assertDepartmentResourcePublisher(actor, query.departmentId);
  const mappingFilter: Record<string, unknown> = { departmentId: query.departmentId, deletedAt: null };
  const offeringFilter: Record<string, unknown> = { departmentId: query.departmentId, deletedAt: null };
  if (query.classId?.trim()) {
    const normalizedClass = query.classId.trim().toUpperCase();
    mappingFilter.classId = normalizedClass;
    offeringFilter.classId = normalizedClass;
  }

  const [manualRows, offeringRows] = await Promise.all([
    ClassCourseMapping.find(mappingFilter).sort({ classId: 1, courseCode: 1 }).limit(200).lean(),
    CourseOffering.find(offeringFilter).sort({ classId: 1, courseCode: 1 }).limit(200).lean(),
  ]);

  const combined = new Map<string, {
    _id: string;
    departmentId: string;
    classId: string;
    courseCode: string;
    courseName: string;
    semester: string;
    status: string;
    source: 'course_offering' | 'library_mapping';
  }>();

  for (const offer of offeringRows) {
    const key = `${offer.classId}:${offer.courseCode}`;
    combined.set(key, {
      _id: `offering-${String(offer._id)}`,
      departmentId: String(offer.departmentId),
      classId: offer.classId,
      courseCode: offer.courseCode,
      courseName: offer.title,
      semester: `Sem ${offer.semester}`,
      status: 'active',
      source: 'course_offering',
    });
  }

  for (const row of manualRows) {
    const key = `${row.classId}:${row.courseCode}`;
    combined.set(key, {
      _id: String(row._id),
      departmentId: String(row.departmentId),
      classId: row.classId,
      courseCode: row.courseCode,
      courseName: row.courseName,
      semester: row.semester ?? '',
      status: row.status,
      source: 'library_mapping',
    });
  }

  return [...combined.values()].sort((a, b) =>
    a.classId.localeCompare(b.classId) || a.courseCode.localeCompare(b.courseCode),
  );
}

/**
 * Purpose: Create a Department + Class + Course mapping inside the librarian's department.
 * Inputs: actor Faculty Librarian, payload validated mapping fields.
 * Outputs: Created mapping summary.
 * Side Effects: Inserts ClassCourseMapping document and writes AuditLog.
 */
export async function createCourseMapping(
  actor: Actor,
  payload: { departmentId: string; classId: string; courseCode: string; courseName: string; semester: string },
) {
  await assertDepartmentResourcePublisher(actor, payload.departmentId);
  const created = await ClassCourseMapping.create({
    ...payload,
    status: 'active',
    createdBy: actor.id,
    updatedBy: actor.id,
  });

  try {
    await writeAudit(
      actor,
      'LIBRARY_COURSE_MAPPING_CREATED',
      `Mapped class ${created.classId} to course ${created.courseCode}.`,
      String(created._id),
      `${created.classId}:${created.courseCode}`,
      { departmentId: payload.departmentId, classId: created.classId, courseCode: created.courseCode },
    );
  } catch (error) {
    await ClassCourseMapping.deleteOne({ _id: created._id });
    throw error;
  }

  return {
    _id: String(created._id),
    classId: created.classId,
    courseCode: created.courseCode,
    courseName: created.courseName,
  };
}

/**
 * Purpose: Soft-delete a Class-Course mapping owned by the librarian's department.
 * Inputs: actor Faculty Librarian, mappingId ClassCourseMapping ObjectId.
 * Outputs: Deletion confirmation.
 * Side Effects: Sets deletedAt/deletedBy on ClassCourseMapping and logs AuditLog.
 */
export async function deleteCourseMapping(actor: Actor, mappingId: string) {
  const mapping = await ClassCourseMapping.findOne({ _id: mappingId, deletedAt: null });
  if (!mapping) {
    throw new LibraryError(404, 'Class-course mapping not found.');
  }
  await assertDepartmentLibrarian(actor, String(mapping.departmentId));

  mapping.status = 'inactive';
  mapping.deletedAt = new Date();
  mapping.deletedBy = new mongoose.Types.ObjectId(actor.id);
  mapping.deletionReason = 'Removed by department librarian.';
  await mapping.save();

  await writeAudit(
    actor,
    'LIBRARY_COURSE_MAPPING_DELETED',
    `Removed mapping ${mapping.classId} -> ${mapping.courseCode}.`,
    String(mapping._id),
    `${mapping.classId}:${mapping.courseCode}`,
    { departmentId: String(mapping.departmentId) },
  );

  return { _id: String(mapping._id), deleted: true };
}

/**
 * Purpose: Restore a previously soft-deleted Class-Course mapping owned by the librarian's department (10s Undo support).
 * Inputs: actor Faculty Librarian, mappingId ClassCourseMapping ObjectId.
 * Outputs: Restore confirmation.
 * Side Effects: Clears deletedAt/deletedBy on ClassCourseMapping, reactivates status, and logs AuditLog.
 */
export async function restoreCourseMapping(actor: Actor, mappingId: string) {
  const mapping = await ClassCourseMapping.findOne({ _id: mappingId, deletedAt: { $ne: null } });
  if (!mapping) throw new LibraryError(404, 'Archived class-course mapping not found.');
  await assertDepartmentLibrarian(actor, String(mapping.departmentId));
  mapping.status = 'active';
  mapping.deletedAt = null;
  mapping.deletedBy = null;
  mapping.deletionReason = '';
  await mapping.save();
  await writeAudit(actor, 'LIBRARY_COURSE_MAPPING_RESTORED', `Restored mapping ${mapping.classId} -> ${mapping.courseCode}.`, String(mapping._id), `${mapping.classId}:${mapping.courseCode}`, { departmentId: String(mapping.departmentId) });
  return { _id: String(mapping._id), restored: true };
}

/**
 * Purpose: List accessible Class-Course mappings for dropdowns and student course profile display.
 * Inputs: actor eligible college member.
 * Outputs: Array of active mappings scoped to student's class/department when student-only.
 * Side Effects: Queries ClassCourseMapping and Department collections.
 */
export async function listAccessibleCourseMappings(actor: Actor) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Library resources are unavailable for this account type.');
  }
  const profile = await resolveStudentProfile(actor);
  const mappingFilter: Record<string, unknown> = { status: 'active', deletedAt: null };
  const offeringFilter: Record<string, unknown> = { deletedAt: null };
  if (profile.isStudentOnly) {
    if (!profile.classIds.length && !profile.departmentIds.length) {
      return [];
    }
    const orClauses: Array<Record<string, unknown>> = [];
    if (profile.classIds.length) orClauses.push({ classId: { $in: profile.classIds } });
    if (profile.departmentIds.length) orClauses.push({ departmentId: { $in: profile.departmentIds } });
    mappingFilter.$or = orClauses;
    offeringFilter.$or = orClauses;
  }

  const [manualRows, offeringRows] = await Promise.all([
    ClassCourseMapping.find(mappingFilter).sort({ classId: 1, courseCode: 1 }).limit(200).lean(),
    CourseOffering.find(offeringFilter).sort({ classId: 1, courseCode: 1 }).limit(200).lean(),
  ]);
  const deptMap = await loadDepartmentMap([
    ...manualRows.map((row) => row.departmentId),
    ...offeringRows.map((row) => row.departmentId),
  ]);

  const deduped = new Map<string, {
    _id: string;
    departmentId: string;
    departmentCode: string;
    departmentName: string;
    classId: string;
    courseCode: string;
    courseName: string;
    semester: string;
    source: 'course_offering' | 'library_mapping';
  }>();

  for (const offer of offeringRows) {
    const dept = deptMap.get(String(offer.departmentId));
    const key = `${String(offer.departmentId)}:${offer.classId}:${offer.courseCode}`;
    deduped.set(key, {
      _id: `offering-${String(offer._id)}`,
      departmentId: String(offer.departmentId),
      departmentCode: dept?.code ?? '—',
      departmentName: dept?.name ?? 'Department',
      classId: offer.classId,
      courseCode: offer.courseCode,
      courseName: offer.title,
      semester: `Sem ${offer.semester}`,
      source: 'course_offering',
    });
  }

  for (const row of manualRows) {
    const dept = deptMap.get(String(row.departmentId));
    const key = `${String(row.departmentId)}:${row.classId}:${row.courseCode}`;
    deduped.set(key, {
      _id: String(row._id),
      departmentId: String(row.departmentId),
      departmentCode: dept?.code ?? '—',
      departmentName: dept?.name ?? 'Department',
      classId: row.classId,
      courseCode: row.courseCode,
      courseName: row.courseName,
      semester: row.semester ?? '',
      source: 'library_mapping',
    });
  }

  return [...deduped.values()].sort((a, b) =>
    a.classId.localeCompare(b.classId) || a.courseCode.localeCompare(b.courseCode),
  );
}

/**
 * Purpose: Format OnlineResource documents with batched department names.
 * Inputs: rows lean OnlineResource documents.
 * Outputs: Normalized online resource DTOs.
 * Side Effects: Queries Department collection in batch.
 */
async function formatResourceRows(
  rows: Array<{
    _id: unknown;
    resourceCode: string;
    departmentId: unknown;
    createdBy?: unknown;
    title: string;
    authorOrPublisher?: string;
    resourceType: ResourceType;
    resourceUrl: string;
    description?: string;
    visibilityScope: ResourceScope;
    targetDepartmentIds: unknown[];
    targetClassIds: string[];
    targetCourseCodes: string[];
    semester?: string;
    viewCount?: number;
    status: string;
    createdAt: Date;
  }>,
  viewerUserId?: string,
  isDepartmentLibrarian: boolean = false,
) {
  const deptIds = rows.flatMap((row) => [row.departmentId, ...row.targetDepartmentIds]) as Array<
    string | mongoose.Types.ObjectId
  >;
  const resourceIds = rows.map((row) => row._id as string | mongoose.Types.ObjectId);
  const [deptMap, bookmarkCounts, viewerBookmarks] = await Promise.all([
    loadDepartmentMap(deptIds),
    resourceIds.length
      ? ResourceBookmark.aggregate<{ _id: unknown; count: number }>([
          { $match: { resourceId: { $in: resourceIds } } },
          { $group: { _id: '$resourceId', count: { $sum: 1 } } },
        ])
      : Promise.resolve([]),
    viewerUserId && resourceIds.length
      ? ResourceBookmark.find({ userId: viewerUserId, resourceId: { $in: resourceIds } })
          .select('resourceId')
          .lean()
      : Promise.resolve([]),
  ]);
  const bookmarkCountMap = new Map(bookmarkCounts.map((item) => [String(item._id), item.count]));
  const bookmarkedSet = new Set(viewerBookmarks.map((item) => String(item.resourceId)));

  return rows.map((row) => {
    const ownerDept = deptMap.get(String(row.departmentId));
    const targetDepartments = row.targetDepartmentIds
      .map((id) => deptMap.get(String(id)))
      .filter((entry): entry is { _id: string; code: string; name: string } => Boolean(entry));
    const idStr = String(row._id);

    return {
      _id: idStr,
      resourceCode: row.resourceCode,
      departmentId: String(row.departmentId),
      departmentCode: ownerDept?.code ?? '—',
      departmentName: ownerDept?.name ?? 'Department',
      title: row.title,
      authorOrPublisher: row.authorOrPublisher ?? '',
      resourceType: row.resourceType,
      resourceUrl: row.resourceUrl,
      description: row.description ?? '',
      visibilityScope: row.visibilityScope,
      targetDepartmentIds: row.targetDepartmentIds.map((id) => String(id)),
      targetDepartments,
      targetClassIds: row.targetClassIds,
      targetCourseCodes: row.targetCourseCodes,
      semester: row.semester ?? '',
      viewCount: row.viewCount ?? 0,
      bookmarkCount: bookmarkCountMap.get(idStr) ?? 0,
      bookmarked: bookmarkedSet.has(idStr),
      canEdit: Boolean(isDepartmentLibrarian || (viewerUserId && row.createdBy && String(row.createdBy) === viewerUserId)),
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

/**
 * Purpose: List online resources managed in a department by its appointed Librarian or published by department Faculty teachers.
 * Inputs: actor Faculty Librarian or department Faculty teacher, query filters including departmentId.
 * Outputs: Paginated list of department online resources with per-item canEdit flag.
 * Side Effects: Queries OnlineResource and Department collections.
 */
export async function listDepartmentResources(
  actor: Actor,
  query: {
    departmentId: string;
    q?: string;
    status?: 'active' | 'archived';
    resourceType?: ResourceType;
    classId?: string;
    courseCode?: string;
    page: number;
    limit: number;
  },
) {
  const mode = await assertDepartmentResourcePublisher(actor, query.departmentId);
  const filter: Record<string, unknown> = { departmentId: query.departmentId, deletedAt: null };
  if (mode === 'faculty') {
    filter.createdBy = actor.id;
  }
  if (query.status) filter.status = query.status;
  if (query.resourceType) filter.resourceType = query.resourceType;
  if (query.classId?.trim()) filter.targetClassIds = query.classId.trim().toUpperCase();
  if (query.courseCode?.trim()) filter.targetCourseCodes = query.courseCode.trim().toUpperCase();
  if (query.q) {
    const safeQuery = escapeRegex(query.q);
    filter.$or = [
      { title: { $regex: safeQuery, $options: 'i' } },
      { resourceCode: { $regex: safeQuery, $options: 'i' } },
      { authorOrPublisher: { $regex: safeQuery, $options: 'i' } },
      { targetCourseCodes: { $regex: safeQuery, $options: 'i' } },
      { targetClassIds: { $regex: safeQuery, $options: 'i' } },
    ];
  }

  const [rows, total] = await Promise.all([
    OnlineResource.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    OnlineResource.countDocuments(filter),
  ]);

  return {
    items: await formatResourceRows(rows, actor.id, mode === 'librarian'),
    total,
    page: query.page,
    pages: Math.max(1, Math.ceil(total / query.limit)),
  };
}

/**
 * Purpose: Create an online book/study resource mapped to departments, classes, and courses.
 * Inputs: actor Faculty Librarian, payload validated resource fields.
 * Outputs: Created resource summary.
 * Side Effects: Inserts OnlineResource document and writes AuditLog.
 */
export async function createDepartmentResource(
  actor: Actor,
  payload: {
    departmentId: string;
    title: string;
    authorOrPublisher: string;
    resourceType: ResourceType;
    resourceUrl: string;
    description: string;
    visibilityScope: ResourceScope;
    targetDepartmentIds?: string[];
    targetClassIds?: string[];
    targetCourseCodes?: string[];
    semester: string;
  },
) {
  await assertDepartmentResourcePublisher(actor, payload.departmentId);

  const requestedDeptIds = payload.targetDepartmentIds?.length
    ? [...new Set(payload.targetDepartmentIds)]
    : payload.visibilityScope === 'all_college'
      ? []
      : [payload.departmentId];

  if (requestedDeptIds.length) {
    const activeCount = await Department.countDocuments({
      _id: { $in: requestedDeptIds },
      status: 'active',
      deletedAt: null,
    });
    if (activeCount !== requestedDeptIds.length) {
      throw new LibraryError(400, 'One or more target departments are invalid or inactive.');
    }
  }

  const created = await OnlineResource.create({
    resourceCode: generateResourceCode(),
    departmentId: payload.departmentId,
    title: payload.title,
    authorOrPublisher: payload.authorOrPublisher,
    resourceType: payload.resourceType,
    resourceUrl: payload.resourceUrl,
    description: payload.description,
    visibilityScope: payload.visibilityScope,
    targetDepartmentIds: requestedDeptIds,
    targetClassIds: payload.visibilityScope === 'targeted' ? (payload.targetClassIds ?? []) : [],
    targetCourseCodes: payload.visibilityScope === 'targeted' ? (payload.targetCourseCodes ?? []) : [],
    semester: payload.semester,
    status: 'active',
    createdBy: actor.id,
    updatedBy: actor.id,
  });

  try {
    await writeAudit(
      actor,
      'LIBRARY_RESOURCE_CREATED',
      `Published online resource ${created.resourceCode} (${created.title}).`,
      String(created._id),
      created.resourceCode,
      {
        departmentId: payload.departmentId,
        visibilityScope: created.visibilityScope,
        targetClassIds: created.targetClassIds,
        targetCourseCodes: created.targetCourseCodes,
      },
    );
  } catch (error) {
    await OnlineResource.deleteOne({ _id: created._id });
    throw error;
  }

  return { _id: String(created._id), resourceCode: created.resourceCode, title: created.title };
}

/**
 * Purpose: Update an online resource's metadata or department/class/course targeting within the librarian's department.
 * Inputs: actor Faculty Librarian, resourceId OnlineResource ObjectId, patch partial update payload.
 * Outputs: Updated resource summary.
 * Side Effects: Updates OnlineResource and writes AuditLog.
 */
export async function updateDepartmentResource(
  actor: Actor,
  resourceId: string,
  patch: Partial<{
    title: string;
    authorOrPublisher: string;
    resourceType: ResourceType;
    resourceUrl: string;
    description: string;
    visibilityScope: ResourceScope;
    targetDepartmentIds: string[];
    targetClassIds: string[];
    targetCourseCodes: string[];
    semester: string;
    status: 'active' | 'archived';
  }>,
) {
  const resource = await OnlineResource.findOne({ _id: resourceId, deletedAt: null });
  if (!resource) {
    throw new LibraryError(404, 'Online resource not found.');
  }
  const mode = await assertDepartmentResourcePublisher(actor, String(resource.departmentId));
  if (mode === 'faculty' && String(resource.createdBy) !== actor.id) {
    throw new LibraryError(403, 'Teachers may only update online resources they published.');
  }

  const nextScope = patch.visibilityScope ?? resource.visibilityScope;
  const nextDeptIds = patch.targetDepartmentIds ?? resource.targetDepartmentIds.map((id) => String(id));
  const nextClassIds = nextScope === 'targeted' ? [...new Set(patch.targetClassIds ?? resource.targetClassIds)] : [];
  const nextCourseCodes = nextScope === 'targeted' ? [...new Set(patch.targetCourseCodes ?? resource.targetCourseCodes)] : [];

  if (nextScope === 'targeted' && !nextDeptIds.length && !nextClassIds.length && !nextCourseCodes.length) {
    throw new LibraryError(400, 'Targeted resources must keep at least one department, class, or course target.');
  }

  if (patch.targetDepartmentIds?.length) {
    const activeCount = await Department.countDocuments({
      _id: { $in: patch.targetDepartmentIds },
      status: 'active',
      deletedAt: null,
    });
    if (activeCount !== patch.targetDepartmentIds.length) {
      throw new LibraryError(400, 'One or more target departments are invalid or inactive.');
    }
  }

  Object.assign(resource, patch, {
    visibilityScope: nextScope,
    targetDepartmentIds: nextScope === 'all_college' ? [] : nextDeptIds,
    targetClassIds: nextClassIds,
    targetCourseCodes: nextCourseCodes,
    updatedBy: new mongoose.Types.ObjectId(actor.id),
  });
  await resource.save();

  await writeAudit(
    actor,
    'LIBRARY_RESOURCE_UPDATED',
    `Updated online resource ${resource.resourceCode}.`,
    String(resource._id),
    resource.resourceCode,
    { departmentId: String(resource.departmentId) },
  );

  return { _id: String(resource._id), resourceCode: resource.resourceCode, status: resource.status };
}

/**
 * Purpose: Soft-delete an online resource owned by the librarian's department.
 * Inputs: actor Faculty Librarian, resourceId OnlineResource ObjectId, reason optional note.
 * Outputs: Deletion confirmation.
 * Side Effects: Soft-deletes OnlineResource and writes AuditLog.
 */
export async function deleteDepartmentResource(actor: Actor, resourceId: string, reason?: string) {
  const resource = await OnlineResource.findOne({ _id: resourceId, deletedAt: null });
  if (!resource) {
    throw new LibraryError(404, 'Online resource not found.');
  }
  const mode = await assertDepartmentResourcePublisher(actor, String(resource.departmentId));
  if (mode === 'faculty' && String(resource.createdBy) !== actor.id) {
    throw new LibraryError(403, 'Teachers may only delete online resources they published.');
  }

  resource.status = 'archived';
  resource.deletedAt = new Date();
  resource.deletedBy = new mongoose.Types.ObjectId(actor.id);
  resource.deletionReason = reason ?? 'Removed by department librarian.';
  resource.updatedBy = new mongoose.Types.ObjectId(actor.id);
  await resource.save();

  await writeAudit(
    actor,
    'LIBRARY_RESOURCE_DELETED',
    `Soft-deleted online resource ${resource.resourceCode}.`,
    String(resource._id),
    resource.resourceCode,
    { departmentId: String(resource.departmentId) },
  );

  return { _id: String(resource._id), deleted: true };
}

/**
 * Purpose: Restore a previously soft-deleted online resource owned by the librarian's department (10s Undo support).
 * Inputs: actor Faculty Librarian, resourceId OnlineResource ObjectId.
 * Outputs: Restore confirmation.
 * Side Effects: Clears deletedAt/deletedBy on OnlineResource, restores active status, and logs AuditLog.
 */
export async function restoreDepartmentResource(actor: Actor, resourceId: string) {
  const resource = await OnlineResource.findOne({ _id: resourceId, deletedAt: { $ne: null } });
  if (!resource) throw new LibraryError(404, 'Archived online resource not found.');
  const mode = await assertDepartmentResourcePublisher(actor, String(resource.departmentId));
  if (mode === 'faculty' && String(resource.createdBy) !== actor.id) {
    throw new LibraryError(403, 'Teachers may only restore online resources they published.');
  }
  resource.status = 'active';
  resource.deletedAt = null;
  resource.deletedBy = null;
  resource.deletionReason = '';
  resource.updatedBy = new mongoose.Types.ObjectId(actor.id);
  await resource.save();
  await writeAudit(actor, 'LIBRARY_RESOURCE_RESTORED', `Restored online resource ${resource.resourceCode}.`, String(resource._id), resource.resourceCode, { departmentId: String(resource.departmentId) });
  return { _id: String(resource._id), restored: true };
}

/**
 * Purpose: Browse active online book resources, strictly enforcing department/class/course targeting for students.
 * Inputs: actor authenticated eligible member, query filter/pagination parameters.
 * Outputs: Paginated targeted/visible online resources plus the user's resolved targeting profile.
 * Side Effects: Queries Department, ClassCourseMapping, and OnlineResource collections.
 */
export async function browseTargetedOnlineResources(
  actor: Actor,
  query: {
    q?: string;
    departmentId?: string;
    classId?: string;
    courseCode?: string;
    resourceType?: ResourceType;
    targetedOnly?: 'true' | 'false';
    bookmarkedOnly?: 'true' | 'false';
    page: number;
    limit: number;
  },
) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Online resources are unavailable for this account type.');
  }

  const [profile, activeDepartments, myBookmarks] = await Promise.all([
    resolveStudentProfile(actor),
    Department.find({ status: 'active', deletedAt: null }).select('_id').lean(),
    query.bookmarkedOnly === 'true'
      ? ResourceBookmark.find({ userId: actor.id }).select('resourceId').lean()
      : Promise.resolve([]),
  ]);
  const activeDeptIds = activeDepartments.map((dept) => dept._id);

  const filter: Record<string, unknown> = {
    status: 'active',
    deletedAt: null,
    departmentId: { $in: activeDeptIds },
  };
  if (query.bookmarkedOnly === 'true') {
    const bookmarkedIds = myBookmarks.map((b) => b.resourceId);
    if (!bookmarkedIds.length) {
      return { profile, items: [], total: 0, page: query.page, pages: 1 };
    }
    filter._id = { $in: bookmarkedIds };
  }
  if (query.departmentId) {
    filter.$or = [{ departmentId: query.departmentId }, { targetDepartmentIds: query.departmentId }];
  }
  if (query.resourceType) filter.resourceType = query.resourceType;
  if (query.classId?.trim()) filter.targetClassIds = query.classId.trim().toUpperCase();
  if (query.courseCode?.trim()) filter.targetCourseCodes = query.courseCode.trim().toUpperCase();
  if (query.targetedOnly === 'true') filter.visibilityScope = 'targeted';
  if (query.q) {
    const safeQuery = escapeRegex(query.q);
    const searchClauses = [
      { title: { $regex: safeQuery, $options: 'i' } },
      { authorOrPublisher: { $regex: safeQuery, $options: 'i' } },
      { description: { $regex: safeQuery, $options: 'i' } },
      { targetCourseCodes: { $regex: safeQuery, $options: 'i' } },
      { targetClassIds: { $regex: safeQuery, $options: 'i' } },
    ];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, { $or: searchClauses }];
      delete filter.$or;
    } else {
      filter.$or = searchClauses;
    }
  }

  const allCandidates = await OnlineResource.find(filter)
    .sort({ visibilityScope: 1, createdAt: -1 })
    .limit(500)
    .lean();

  const authorizedRows = profile.isStudentOnly
    ? allCandidates.filter((row) =>
        matchesStudentResourceAccess(
          {
            departmentId: String(row.departmentId),
            visibilityScope: row.visibilityScope,
            targetDepartmentIds: row.targetDepartmentIds.map((id) => String(id)),
            targetClassIds: row.targetClassIds,
            targetCourseCodes: row.targetCourseCodes,
          },
          profile,
        ),
      )
    : allCandidates;

  const total = authorizedRows.length;
  const start = (query.page - 1) * query.limit;
  const pagedRows = authorizedRows.slice(start, start + query.limit);

  return {
    profile,
    items: await formatResourceRows(pagedRows, actor.id),
    total,
    page: query.page,
    pages: Math.max(1, Math.ceil(total / query.limit)),
  };
}
