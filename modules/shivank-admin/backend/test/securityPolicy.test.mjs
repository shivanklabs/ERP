import test from 'node:test';
import assert from 'node:assert/strict';
import { adminRequestHasValidCsrf, buildDefaultAcademicWindow, canAccessStudentScope, canManageTarget, canPublishAnnouncementScope, studentDetailsAllowedForRole, studentIdAllowedForRole } from '../src/securityPolicy.ts';

const delegation = {
  IT_CELL_ADMIN: ['PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR', 'STUDENT', 'PARENT', 'STAFF'],
  PRINCIPAL: ['DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR', 'STAFF'],
  DEAN: ['HOD', 'FACULTY', 'CLASS_MENTOR', 'STAFF'],
  HOD: ['FACULTY', 'CLASS_MENTOR', 'STAFF'],
  CLASS_MENTOR: ['STUDENT'],
};

test('HOD cannot manage a peer HOD', () => {
  assert.equal(canManageTarget({ assignments: [{ role: 'HOD', departmentId: 'dept-a' }] }, [{ role: 'HOD', departmentId: 'dept-a' }], delegation), false);
});

test('department scope blocks cross-department management', () => {
  assert.equal(canManageTarget({ assignments: [{ role: 'HOD', departmentId: 'dept-a' }] }, [{ role: 'STAFF', departmentId: 'dept-b' }], delegation), false);
});

test('class mentor can manage students only in their assigned class', () => {
  const mentor = { assignments: [{ role: 'CLASS_MENTOR', classId: 'CS-A' }] };
  assert.equal(canManageTarget(mentor, [{ role: 'STUDENT', classId: 'CS-A' }], delegation), true);
  assert.equal(canManageTarget(mentor, [{ role: 'STUDENT', classId: 'CS-B' }], delegation), false);
});

test('missing CSRF is rejected for every admin mutation method', async (t) => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    await t.test(method, () => assert.equal(adminRequestHasValidCsrf(method, 'session-token', undefined), false));
  }
  assert.equal(adminRequestHasValidCsrf('GET', 'session-token', undefined), true);
});

test('studentId is rejected for non-student roles', () => {
  assert.equal(studentIdAllowedForRole('HOD', 'S-001'), false);
  assert.equal(studentIdAllowedForRole('STUDENT', 'S-001'), true);
  assert.equal(studentIdAllowedForRole('HOD'), true);
});

test('narrowed delegation rules stop management within an otherwise valid scope', () => {
  const narrowed = { ...delegation, HOD: ['STAFF'] };
  const actor = { assignments: [{ role: 'HOD', departmentId: 'dept-a' }] };
  assert.equal(canManageTarget(actor, [{ role: 'FACULTY', departmentId: 'dept-a' }], narrowed), false);
  assert.equal(canManageTarget(actor, [{ role: 'STAFF', departmentId: 'dept-a' }], narrowed), true);
});

test('canAccessStudentScope enforces department and class boundaries for operational requests', () => {
  assert.equal(canAccessStudentScope({ assignments: [{ role: 'PRINCIPAL' }] }, 'dept-a', 'CS-A'), true);
  assert.equal(canAccessStudentScope({ assignments: [{ role: 'HOD', departmentId: 'dept-a' }] }, 'dept-a', 'CS-A'), true);
  assert.equal(canAccessStudentScope({ assignments: [{ role: 'HOD', departmentId: 'dept-a' }] }, 'dept-b', 'ME-A'), false);
  assert.equal(canAccessStudentScope({ assignments: [{ role: 'CLASS_MENTOR', classId: 'CS-A' }] }, 'dept-a', 'cs-a'), true);
  assert.equal(canAccessStudentScope({ assignments: [{ role: 'CLASS_MENTOR', classId: 'CS-A' }] }, 'dept-a', 'CS-B'), false);
});

test('canPublishAnnouncementScope restricts college-wide announcements and enforces department/class scope', () => {
  assert.equal(canPublishAnnouncementScope({ assignments: [{ role: 'IT_CELL_ADMIN' }] }, 'all'), true);
  assert.equal(canPublishAnnouncementScope({ assignments: [{ role: 'DEAN', departmentId: 'dept-a' }] }, 'all'), false);
  assert.equal(canPublishAnnouncementScope({ assignments: [{ role: 'DEAN', departmentId: 'dept-a' }] }, 'department', 'dept-a'), true);
  assert.equal(canPublishAnnouncementScope({ assignments: [{ role: 'DEAN', departmentId: 'dept-a' }] }, 'department', 'dept-b'), false);
  assert.equal(canPublishAnnouncementScope({ assignments: [{ role: 'CLASS_MENTOR', classId: 'CS-A' }] }, 'class', undefined, 'cs-a'), true);
  assert.equal(canPublishAnnouncementScope({ assignments: [{ role: 'CLASS_MENTOR', classId: 'CS-A' }] }, 'class', undefined, 'CS-B'), false);
});

test('studentDetailsAllowedForRole rejects student profile payloads on non-student roles', () => {
  assert.equal(studentDetailsAllowedForRole('FACULTY', { rollNumber: 'R-100' }), false);
  assert.equal(studentDetailsAllowedForRole('HOD', undefined), true);
  assert.equal(studentDetailsAllowedForRole('STUDENT', { rollNumber: 'R-100' }), true);
});

test('buildDefaultAcademicWindow derives academicYear and 4-year admissionBatch cleanly', () => {
  assert.deepEqual(buildDefaultAcademicWindow(new Date('2026-08-15T00:00:00Z')), {
    academicYear: '2026-27',
    admissionBatch: '2026-2030',
  });
  assert.deepEqual(buildDefaultAcademicWindow(new Date('2026-03-10T00:00:00Z')), {
    academicYear: '2025-26',
    admissionBatch: '2025-2029',
  });
});
