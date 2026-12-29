import mongoose, { Types } from 'mongoose';
import { invalidateHierarchyGraph } from '../../../../shared/auth/backend/hierarchyGraph.js';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { enqueueNotificationOutbox } from '../../../../shared/utils/notificationOutbox.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { CommGroup } from '../../../communication/database/models/CommGroup.js';
import { CourseOffering } from '../../../../shared/academics-core/index.js';
import { CourseTeachingBinding } from '../../database/models/CourseTeachingBinding.js';
import { FacultyAppointment, type AppointmentType } from '../../database/models/FacultyAppointment.js';
import type { WorkspaceManifest } from '../../shared/contracts.js';
import { isCollegeWideActor } from './facultyPolicy.js';
import { FacultyServiceError } from './facultyService.js';

export interface CreateAppointmentInput {
  facultyUserId: string;
  appointmentType: AppointmentType;
  title: string;
  customModuleKey?: string;
  classId?: string;
  section?: string;
  semester?: number | null;
  courseOfferingId?: string | null;
  courseCode?: string;
  subjectLabel?: string;
  academicYear?: string;
  notes?: string;
  notifyByEmail?: boolean;
}

/**
 * Purpose: Check whether an actor is authorized to appoint or revoke faculty duties.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Boolean true only for HOD, DEAN, PRINCIPAL, or IT_CELL_ADMIN.
 * Side Effects: None.
 */
function canAppointFaculty(actor: Actor, manifest: WorkspaceManifest): boolean {
  if (isCollegeWideActor(actor)) return true;
  return ['DEAN', 'HOD'].includes(manifest.highestRole);
}

/**
 * Purpose: Synchronize matching STUDENT_CHAT CommGroup membership when a faculty is appointed to or handed over a class.
 * Inputs: departmentId, classId, facultyUserId to add, and optional previousFacultyUserId to remove.
 * Outputs: Promise<void>.
 * Side Effects: Updates CommGroup.memberIds atomically without failing appointment creation on transient errors.
 */
async function syncClassCommGroups(
  departmentId: Types.ObjectId,
  classId: string,
  newFacultyId: Types.ObjectId,
  previousFacultyId?: Types.ObjectId | null,
): Promise<void> {
  const cleanClass = classId.trim().toUpperCase();
  if (!cleanClass) return;
  const escaped = cleanClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = {
    deletedAt: null,
    groupType: { $ne: 'FACULTY_OFFICIAL' },
    departmentId,
    $or: [
      { classLabel: { $regex: escaped, $options: 'i' } },
      { name: { $regex: escaped, $options: 'i' } },
    ],
  };
  try {
    await CommGroup.updateMany(matcher, { $addToSet: { memberIds: newFacultyId } });
    if (previousFacultyId && String(previousFacultyId) !== String(newFacultyId)) {
      const stillActiveElsewhere = await FacultyAppointment.exists({
        facultyUserId: previousFacultyId,
        departmentId,
        classId: cleanClass,
        status: 'active',
        deletedAt: null,
      });
      if (!stillActiveElsewhere) {
        await CommGroup.updateMany(matcher, { $pull: { memberIds: previousFacultyId } });
      }
    }
  } catch {
    // Non-fatal: hierarchyGraph remains the authoritative enforcement layer on group access.
  }
}

/**
 * Purpose: List faculty appointments visible to the actor (HOD/Dean/Admin see dept scope; regular faculty see their own).
 * Inputs: Actor, WorkspaceManifest, and optional facultyUserId/classId/status filters.
 * Outputs: Array of appointment DTOs enriched with faculty name and department code.
 * Side Effects: Read-only MongoDB queries.
 */
export async function listAppointments(
  actor: Actor,
  manifest: WorkspaceManifest,
  filters: { facultyUserId?: string; classId?: string; status?: 'active' | 'revoked' | 'all' } = {},
) {
  const query: Record<string, unknown> = { deletedAt: null };
  if (filters.status !== 'all') {
    query.status = filters.status ?? 'active';
  }
  if (filters.classId?.trim()) {
    query.classId = filters.classId.trim().toUpperCase();
  }

  if (canAppointFaculty(actor, manifest)) {
    if (!isCollegeWideActor(actor)) {
      const deptIds = manifest.departmentIds
        .filter((id) => mongoose.isValidObjectId(id))
        .map((id) => new Types.ObjectId(id));
      if (!deptIds.length) return [];
      query.departmentId = { $in: deptIds };
    }
    if (filters.facultyUserId && mongoose.isValidObjectId(filters.facultyUserId)) {
      query.facultyUserId = new Types.ObjectId(filters.facultyUserId);
    }
  } else {
    query.facultyUserId = new Types.ObjectId(actor.id);
  }

  const [records, depts] = await Promise.all([
    FacultyAppointment.find(query).sort({ status: 1, createdAt: -1 }).limit(300).lean(),
    Department.find({ deletedAt: null }).select('_id code name').lean(),
  ]);
  const userIds = Array.from(new Set(records.map((r) => String(r.facultyUserId))));
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds.map((id) => new Types.ObjectId(id)) } })
        .select('_id displayName loginId')
        .lean()
    : [];
  const deptMap = new Map(depts.map((d) => [String(d._id), d]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  return records.map((r) => {
    const u = userMap.get(String(r.facultyUserId));
    const d = deptMap.get(String(r.departmentId));
    return {
      id: String(r._id),
      facultyUserId: String(r.facultyUserId),
      facultyName: u?.displayName ?? 'Faculty',
      facultyLoginId: u?.loginId ?? '',
      departmentId: String(r.departmentId),
      departmentCode: d?.code ?? '',
      departmentName: d?.name ?? '',
      appointmentType: r.appointmentType,
      title: r.title,
      customModuleKey: r.customModuleKey ?? '',
      classId: r.classId ?? '',
      section: r.section ?? '',
      semester: r.semester ?? null,
      courseOfferingId: r.courseOfferingId ? String(r.courseOfferingId) : null,
      courseCode: r.courseCode ?? '',
      subjectLabel: r.subjectLabel ?? '',
      academicYear: r.academicYear ?? '2026-27',
      notes: r.notes ?? '',
      appointedByLoginId: r.appointedByLoginId,
      status: r.status,
      createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
    };
  });
}

/**
 * Purpose: Appoint a faculty member as Subject Teacher, Class Coordinator, Functional Coordinator, or Custom Module lead.
 * Inputs: Actor, WorkspaceManifest, and validated CreateAppointmentInput.
 * Outputs: Created appointment DTO and optional email dispatch summary.
 * Side Effects: Inserts FacultyAppointment, auto-syncs CourseTeachingBinding & CommGroup, invalidates hierarchyGraph, logs AuditLog, optionally emails faculty via Brevo.
 */
export async function createAppointment(
  actor: Actor,
  manifest: WorkspaceManifest,
  input: CreateAppointmentInput,
) {
  if (!canAppointFaculty(actor, manifest)) {
    throw new FacultyServiceError(403, 'Only HOD, Dean, Principal, or IT Cell Admin can appoint faculty duties.');
  }
  if (!mongoose.isValidObjectId(input.facultyUserId)) {
    throw new FacultyServiceError(400, 'Invalid faculty user ID.');
  }

  const targetUser = await User.findOne({ _id: input.facultyUserId, status: 'active', deletedAt: null })
    .select('_id loginId displayName email assignments')
    .lean();
  if (!targetUser) {
    throw new FacultyServiceError(404, 'Active faculty account not found.');
  }

  const targetDeptAssignment = (targetUser.assignments ?? []).find(
    (a) => (a.role === 'FACULTY' || a.role === 'CLASS_MENTOR' || a.role === 'HOD') && a.departmentId,
  );
  const departmentId = targetDeptAssignment?.departmentId ? String(targetDeptAssignment.departmentId) : '';
  if (!departmentId) {
    throw new FacultyServiceError(400, 'Assign a department to this faculty member first before appointing duties.');
  }
  if (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(departmentId)) {
    throw new FacultyServiceError(403, 'You can only appoint faculty inside your assigned department(s).');
  }

  const deptOid = new Types.ObjectId(departmentId);
  const cleanClassId = (input.classId ?? '').trim().toUpperCase();
  const cleanSection = (input.section ?? '').trim().toUpperCase();
  let courseOfferingOid: Types.ObjectId | null = null;
  let resolvedCourseCode = (input.courseCode ?? '').trim().toUpperCase();
  let resolvedSubjectLabel = (input.subjectLabel ?? '').trim();

  if (input.courseOfferingId && mongoose.isValidObjectId(input.courseOfferingId)) {
    const course = await CourseOffering.findOne({ _id: input.courseOfferingId, deletedAt: null })
      .select('_id courseCode title')
      .lean();
    if (course) {
      courseOfferingOid = course._id as Types.ObjectId;
      resolvedCourseCode = resolvedCourseCode || String(course.courseCode ?? '').toUpperCase();
      resolvedSubjectLabel = resolvedSubjectLabel || String(course.title ?? '');
    }
  }

  let previousFacultyId: Types.ObjectId | null = null;
  // Auto-sync CourseTeachingBinding when appointing a Subject Teacher with a course & class.
  if (input.appointmentType === 'SUBJECT_TEACHER' && courseOfferingOid && cleanClassId && input.semester) {
    const sec = cleanSection || 'A';
    const existing = await CourseTeachingBinding.findOne({
      courseOfferingId: courseOfferingOid,
      classId: cleanClassId,
      section: sec,
      semester: input.semester,
      deletedAt: null,
    });
    if (existing) {
      previousFacultyId = existing.currentFacultyUserId as Types.ObjectId;
      if (String(previousFacultyId) !== String(targetUser._id)) {
        existing.handoverHistory.push({
          previousFacultyUserId: previousFacultyId,
          newFacultyUserId: targetUser._id as Types.ObjectId,
          changedByUserId: new Types.ObjectId(actor.id),
          reason: `HOD appointment: ${input.title}`,
          changedAt: new Date(),
        });
        existing.currentFacultyUserId = targetUser._id as Types.ObjectId;
        existing.status = 'active';
        await existing.save();
      }
    } else {
      await CourseTeachingBinding.create({
        courseOfferingId: courseOfferingOid,
        departmentId: deptOid,
        classId: cleanClassId,
        section: sec,
        semester: input.semester,
        academicYear: input.academicYear?.trim() || '2026-27',
        currentFacultyUserId: targetUser._id as Types.ObjectId,
        status: 'active',
      });
    }
  }

  const appointment = await FacultyAppointment.create({
    facultyUserId: targetUser._id,
    departmentId: deptOid,
    appointmentType: input.appointmentType,
    title: input.title.trim(),
    customModuleKey: (input.customModuleKey ?? '').trim().toUpperCase(),
    classId: cleanClassId,
    section: cleanSection,
    semester: input.semester ?? null,
    courseOfferingId: courseOfferingOid,
    courseCode: resolvedCourseCode,
    subjectLabel: resolvedSubjectLabel,
    academicYear: input.academicYear?.trim() || '2026-27',
    notes: (input.notes ?? '').trim(),
    appointedByUserId: new Types.ObjectId(actor.id),
    appointedByLoginId: actor.loginId,
    status: 'active',
  });

  if (cleanClassId && (input.appointmentType === 'SUBJECT_TEACHER' || input.appointmentType === 'CLASS_COORDINATOR')) {
    await syncClassCommGroups(deptOid, cleanClassId, targetUser._id as Types.ObjectId, previousFacultyId);
  }

  invalidateHierarchyGraph();

  await AuditLog.create({
    action: 'FACULTY_APPOINTMENT_CREATED',
    actorId: actor.id,
    actorLabel: actor.loginId,
    targetId: String(appointment._id),
    targetLabel: targetUser.loginId,
    summary: `Appointed ${targetUser.displayName} as ${appointment.title}${cleanClassId ? ` (${cleanClassId})` : ''}.`,
    metadata: {
      appointmentType: appointment.appointmentType,
      classId: cleanClassId || null,
      courseCode: resolvedCourseCode || null,
      customModuleKey: appointment.customModuleKey || null,
    },
  });

  let dispatch: Array<{ channel: string; status: string; detail?: string }> = [];
  if (input.notifyByEmail !== false && targetUser.email) {
    const portalUrl = `${resolveErpPublicUrl()}/faculty`;
    const detailLine = [
      `Position / Duty: ${appointment.title}`,
      cleanClassId ? `Class: ${cleanClassId}${cleanSection ? `-${cleanSection}` : ''}` : '',
      resolvedSubjectLabel ? `Subject: ${resolvedSubjectLabel}` : '',
      input.notes?.trim() ? `Notes: ${input.notes.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const queued = await enqueueNotificationOutbox({
      recipientName: targetUser.displayName,
      email: targetUser.email,
      subject: `CampusOS ERP — New Appointment: ${appointment.title}`,
      message: [
        `Hello ${targetUser.displayName},`,
        `You have been appointed by ${actor.displayName} (${manifest.highestRole}) in CampusOS ERP:`,
        detailLine,
        `Sign in at ${portalUrl} to view your updated classes, roster, and groups.`,
      ].join('\n\n'),
      preferredChannel: 'email',
    });
    dispatch = [{ channel: 'email' as const, status: 'SENT' as const, detail: `Queued via NotificationOutbox (${queued.id})` }];
  }

  return {
    id: String(appointment._id),
    title: appointment.title,
    appointmentType: appointment.appointmentType,
    classId: appointment.classId,
    dispatch,
  };
}

/**
 * Purpose: Revoke an active faculty appointment and immediately update class group access & the Hierarchy Graph.
 * Inputs: Actor, WorkspaceManifest, and appointmentId string.
 * Outputs: Updated status object.
 * Side Effects: Updates FacultyAppointment.status='revoked', syncs CommGroup, invalidates hierarchyGraph, writes AuditLog.
 */
export async function revokeAppointment(
  actor: Actor,
  manifest: WorkspaceManifest,
  appointmentId: string,
) {
  if (!canAppointFaculty(actor, manifest)) {
    throw new FacultyServiceError(403, 'Only HOD, Dean, Principal, or IT Cell Admin can revoke faculty appointments.');
  }
  if (!mongoose.isValidObjectId(appointmentId)) {
    throw new FacultyServiceError(400, 'Invalid appointment ID.');
  }
  const doc = await FacultyAppointment.findOne({ _id: appointmentId, deletedAt: null });
  if (!doc) throw new FacultyServiceError(404, 'Appointment not found.');
  if (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(String(doc.departmentId))) {
    throw new FacultyServiceError(403, 'You can only revoke appointments in your assigned department(s).');
  }
  if (doc.status === 'revoked') {
    return { id: String(doc._id), status: 'revoked' };
  }

  doc.status = 'revoked';
  doc.revokedAt = new Date();
  doc.revokedByLoginId = actor.loginId;
  await doc.save();

  if (doc.classId) {
    const stillActive = await FacultyAppointment.exists({
      facultyUserId: doc.facultyUserId,
      departmentId: doc.departmentId,
      classId: doc.classId,
      status: 'active',
      deletedAt: null,
    });
    if (!stillActive) {
      const escaped = doc.classId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      await CommGroup.updateMany(
        {
          deletedAt: null,
          groupType: { $ne: 'FACULTY_OFFICIAL' },
          departmentId: doc.departmentId,
          $or: [
            { classLabel: { $regex: escaped, $options: 'i' } },
            { name: { $regex: escaped, $options: 'i' } },
          ],
        },
        { $pull: { memberIds: doc.facultyUserId } },
      ).catch(() => undefined);
    }
  }

  invalidateHierarchyGraph();

  await AuditLog.create({
    action: 'FACULTY_APPOINTMENT_REVOKED',
    actorId: actor.id,
    actorLabel: actor.loginId,
    targetId: String(doc._id),
    targetLabel: doc.title,
    summary: `Revoked appointment "${doc.title}"${doc.classId ? ` (${doc.classId})` : ''}.`,
  });

  return { id: String(doc._id), status: 'revoked' };
}
