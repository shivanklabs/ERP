import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAgeHours,
  detectModuleFromPath,
  sanitizeRequestPath,
  shouldBlockPortalRequest,
} from '../src/incidentHelpers.ts';

test('sanitizeRequestPath strips query strings and caps length', () => {
  assert.equal(sanitizeRequestPath('/api/student/profile?token=secret&debug=1'), '/api/student/profile');
  assert.equal(sanitizeRequestPath('///api//library///books?q=abc'), '/api/library/books');
  const longPath = `/api/admin/${'a'.repeat(300)}`;
  assert.equal(sanitizeRequestPath(longPath).length, 200);
});

test('detectModuleFromPath maps API routes to owning portal module', () => {
  assert.equal(detectModuleFromPath('/api/admin/users?page=2'), 'admin');
  assert.equal(detectModuleFromPath('/api/faculty/dashboard'), 'faculty');
  assert.equal(detectModuleFromPath('/api/student/gatepasses'), 'student');
  assert.equal(detectModuleFromPath('/api/library/books'), 'library');
  assert.equal(detectModuleFromPath('/api/parent/children'), 'parent');
  assert.equal(detectModuleFromPath('/api/exam/results'), 'exam');
  assert.equal(detectModuleFromPath('/api/finance/ledger'), 'finance');
  assert.equal(detectModuleFromPath('/api/comm/threads'), 'comm');
  assert.equal(detectModuleFromPath('/api/auth/login'), 'auth');
  assert.equal(detectModuleFromPath('/api/health'), 'other');
});

test('shouldBlockPortalRequest blocks non-admins on maintenance or disabled module while exempting IT_CELL_ADMIN', () => {
  const maintenanceOn = {
    maintenanceMode: true,
    maintenanceMessage: 'Planned downtime until 11 PM.',
    modules: { faculty: true, student: true, library: true, parent: true, exam: true, finance: true, comm: true },
  };
  assert.deepEqual(shouldBlockPortalRequest(maintenanceOn, 'student', false), {
    blocked: true,
    message: 'Planned downtime until 11 PM.',
  });
  assert.equal(shouldBlockPortalRequest(maintenanceOn, 'student', true).blocked, false);

  const libraryOff = {
    maintenanceMode: false,
    maintenanceMessage: '',
    modules: { faculty: true, student: true, library: false, parent: true, exam: true, finance: true, comm: true },
  };
  assert.equal(shouldBlockPortalRequest(libraryOff, 'library', false).blocked, true);
  assert.equal(shouldBlockPortalRequest(libraryOff, 'student', false).blocked, false);
  assert.equal(shouldBlockPortalRequest(libraryOff, 'library', true).blocked, false);
});

test('computeAgeHours returns rounded non-negative elapsed hours', () => {
  const now = new Date('2026-12-23T12:00:00.000Z');
  const thirtyHoursAgo = new Date('2026-12-22T06:00:00.000Z');
  const future = new Date('2026-12-24T00:00:00.000Z');
  assert.equal(computeAgeHours(thirtyHoursAgo, now), 30);
  assert.equal(computeAgeHours(future, now), 0);
});
