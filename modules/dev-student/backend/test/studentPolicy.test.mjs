import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  evaluateStudentAccessPolicy,
  isSafeStudentAvatarUrl,
  roundAttendancePercent,
} from '../src/studentPolicy.ts';

describe('dev-student policy & RBAC isolation', () => {
  it('allows a student to read and update only their own studentId', () => {
    const student = { studentId: 'STU-001', assignments: [{ role: 'STUDENT' }] };
    assert.deepEqual(evaluateStudentAccessPolicy(student, 'GET', 'stu-001'), { allowed: true, mode: 'SELF' });
    assert.deepEqual(evaluateStudentAccessPolicy(student, 'POST'), { allowed: true, mode: 'SELF' });

    const cross = evaluateStudentAccessPolicy(student, 'GET', 'STU-002');
    assert.equal(cross.allowed, false);
    assert.equal(cross.statusCode, 403);
  });

  it('blocks unlinked student accounts and non-student/non-admin roles', () => {
    const unlinked = { assignments: [{ role: 'STUDENT' }] };
    assert.equal(evaluateStudentAccessPolicy(unlinked, 'GET').allowed, false);

    const faculty = { assignments: [{ role: 'FACULTY' }] };
    assert.equal(evaluateStudentAccessPolicy(faculty, 'GET').allowed, false);
  });

  it('allows IT_CELL_ADMIN read-only inspection and blocks mutations', () => {
    const admin = { assignments: [{ role: 'IT_CELL_ADMIN' }] };
    assert.deepEqual(evaluateStudentAccessPolicy(admin, 'GET', 'STU-009'), { allowed: true, mode: 'ADMIN_INSPECT' });
    const mutate = evaluateStudentAccessPolicy(admin, 'POST', 'STU-009');
    assert.equal(mutate.allowed, false);
    assert.equal(mutate.statusCode, 403);
  });
});

describe('dev-student attendance summary & validation edge cases', () => {
  it('computes attendance percentages safely across zero, normal, and clamped inputs', () => {
    assert.equal(roundAttendancePercent(0, 0), null);
    assert.equal(roundAttendancePercent(3, 4), 75);
    assert.equal(roundAttendancePercent(2, 3), 66.7);
    assert.equal(roundAttendancePercent(12, 10), 100);
    assert.equal(roundAttendancePercent(-2, 10), 0);
  });

  it('accepts safe avatar URLs and rejects javascript/svg payloads', () => {
    assert.equal(isSafeStudentAvatarUrl(''), true);
    assert.equal(isSafeStudentAvatarUrl('https://example.com/a.png'), true);
    assert.equal(isSafeStudentAvatarUrl('data:image/png;base64,iVBORw0KGgo='), true);
    assert.equal(isSafeStudentAvatarUrl('javascript:alert(1)'), false);
    assert.equal(isSafeStudentAvatarUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  });

  it('enforces pure Read + Self-Service Request boundary in dev-student routes', () => {
    const routesSrc = readFileSync(new URL('../src/routes.ts', import.meta.url), 'utf8');
    assert.match(routesSrc, /updateStudentDisplayPreferences\(/);
    assert.match(routesSrc, /ProfileChangeRequest\.create\(/);
    assert.doesNotMatch(routesSrc, /StudentProfile\.findOneAndUpdate\(/);
    assert.doesNotMatch(routesSrc, /StudentEnrollment\.(create|update|findOneAndUpdate|delete)/);
    assert.doesNotMatch(routesSrc, /AttendanceRecord\.(create|update|findOneAndUpdate|delete)/);
  });

  it('supports ProfileChangeRequest for guardianPhone and currentAddress with Admin transactional approval', () => {
    const modelSrc = readFileSync(new URL('../../database/models/ProfileChangeRequest.ts', import.meta.url), 'utf8');
    const routesSrc = readFileSync(new URL('../src/routes.ts', import.meta.url), 'utf8');
    const adminSrc = readFileSync(new URL('../../../shivank-admin/backend/src/academicStructureRoutes.ts', import.meta.url), 'utf8');
    assert.match(modelSrc, /requestedGuardianPhone/);
    assert.match(modelSrc, /requestedCurrentAddress/);
    assert.match(routesSrc, /requestedGuardianPhone/);
    assert.match(routesSrc, /requestedCurrentAddress/);
    assert.match(adminSrc, /\/profile-change-requests\/:id/);
    assert.match(adminSrc, /withTransaction\(/);
    assert.match(adminSrc, /PROFILE_CHANGE_REQUEST_APPROVED/);
  });
});
