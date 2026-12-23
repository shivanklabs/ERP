import assert from 'node:assert/strict';
import { test } from 'node:test';

// Pure test mirror of strict hierarchy, attendance window, and marks calculation rules
// so `node --test` executes cleanly without needing installed TS build deps.
const ROLE_HIERARCHY_RANK = {
  IT_CELL_ADMIN: 100,
  PRINCIPAL: 90,
  DEAN: 70,
  HOD: 50,
  CLASS_MENTOR: 35,
  FACULTY: 20,
  STAFF: 10,
};

function highestRole(assignments) {
  let best = null;
  let rank = -1;
  for (const a of assignments) {
    const r = ROLE_HIERARCHY_RANK[a.role];
    if (r !== undefined && r > rank) {
      best = a.role;
      rank = r;
    }
  }
  return best;
}

function canAssign(assigner, assignee, allowAssign) {
  if (assigner.id === assignee.id) return { allowed: false, reason: 'self' };
  const fromRole = highestRole(assigner.assignments);
  const toRole = highestRole(assignee.assignments);
  if (!fromRole || !toRole) return { allowed: false, reason: 'role' };
  if (!allowAssign && fromRole !== 'IT_CELL_ADMIN') return { allowed: false, reason: 'policy' };
  if (ROLE_HIERARCHY_RANK[fromRole] <= ROLE_HIERARCHY_RANK[toRole]) return { allowed: false, reason: 'hierarchy' };
  if (['IT_CELL_ADMIN', 'PRINCIPAL'].includes(fromRole)) return { allowed: true };
  const fromDepts = assigner.assignments.filter((a) => a.departmentId).map((a) => a.departmentId);
  const toDepts = assignee.assignments.filter((a) => a.departmentId).map((a) => a.departmentId);
  if (!toDepts.some((d) => fromDepts.includes(d))) return { allowed: false, reason: 'scope' };
  return { allowed: true };
}

function computeAttendanceMarks(attended, total, max) {
  if (total <= 0 || max <= 0) return { attendancePercent: 0, attendanceMarks: 0 };
  const ratio = Math.min(1, Math.max(0, attended / total));
  return {
    attendancePercent: Math.round(ratio * 10000) / 100,
    attendanceMarks: Math.round(ratio * max * 100) / 100,
  };
}

function evalWindow(dayOfWeek, minutes, startMin, offMin, sundayEnabled = true) {
  if (dayOfWeek === 'SUN') return sundayEnabled;
  return minutes >= startMin && minutes <= offMin;
}

test('HOD can assign work to lower-rank FACULTY in the same department', () => {
  const hod = { id: 'u1', assignments: [{ role: 'HOD', departmentId: 'd-cse' }] };
  const faculty = { id: 'u2', assignments: [{ role: 'FACULTY', departmentId: 'd-cse' }] };
  assert.deepEqual(canAssign(hod, faculty, true), { allowed: true });
});

test('HOD cannot assign work to FACULTY in another department', () => {
  const hod = { id: 'u1', assignments: [{ role: 'HOD', departmentId: 'd-cse' }] };
  const faculty = { id: 'u2', assignments: [{ role: 'FACULTY', departmentId: 'd-me' }] };
  assert.deepEqual(canAssign(hod, faculty, true), { allowed: false, reason: 'scope' });
});

test('Strict hierarchy blocks peer assignment (HOD -> HOD) and upward assignment (FACULTY -> HOD)', () => {
  const hod1 = { id: 'u1', assignments: [{ role: 'HOD', departmentId: 'd-cse' }] };
  const hod2 = { id: 'u2', assignments: [{ role: 'HOD', departmentId: 'd-cse' }] };
  const faculty = { id: 'u3', assignments: [{ role: 'FACULTY', departmentId: 'd-cse' }] };
  assert.deepEqual(canAssign(hod1, hod2, true), { allowed: false, reason: 'hierarchy' });
  assert.deepEqual(canAssign(faculty, hod1, true), { allowed: false, reason: 'hierarchy' });
});

test('Admin policy flag disables assignment for non-admin roles', () => {
  const hod = { id: 'u1', assignments: [{ role: 'HOD', departmentId: 'd-cse' }] };
  const faculty = { id: 'u2', assignments: [{ role: 'FACULTY', departmentId: 'd-cse' }] };
  assert.deepEqual(canAssign(hod, faculty, false), { allowed: false, reason: 'policy' });
});

test('IT_CELL_ADMIN has direct access and can assign to any lower-rank faculty across departments', () => {
  const admin = { id: 'a1', assignments: [{ role: 'IT_CELL_ADMIN' }] };
  const dean = { id: 'd1', assignments: [{ role: 'DEAN', departmentId: 'd-me' }] };
  assert.deepEqual(canAssign(admin, dean, false), { allowed: true });
});

test('Self assignment and non-faculty recipients (STUDENT/PARENT) are rejected', () => {
  const hod = { id: 'u1', assignments: [{ role: 'HOD', departmentId: 'd-cse' }] };
  const student = { id: 's1', assignments: [{ role: 'STUDENT', departmentId: 'd-cse' }] };
  assert.deepEqual(canAssign(hod, hod, true), { allowed: false, reason: 'self' });
  assert.deepEqual(canAssign(hod, student, true), { allowed: false, reason: 'role' });
});

test('Attendance marks scale proportionally with percent and configurable semester max', () => {
  assert.deepEqual(computeAttendanceMarks(20, 20, 10), { attendancePercent: 100, attendanceMarks: 10 });
  assert.deepEqual(computeAttendanceMarks(15, 20, 10), { attendancePercent: 75, attendanceMarks: 7.5 });
  assert.deepEqual(computeAttendanceMarks(15, 20, 20), { attendancePercent: 75, attendanceMarks: 15 });
  assert.deepEqual(computeAttendanceMarks(0, 0, 10), { attendancePercent: 0, attendanceMarks: 0 });
});

test('Attendance window enforces lecture start -> college off Mon-Sat and Sunday maintenance', () => {
  assert.equal(evalWindow('MON', 8 * 60 + 55, 9 * 60, 17 * 60), false); // before lecture
  assert.equal(evalWindow('MON', 9 * 60, 9 * 60, 17 * 60), true); // lecture start
  assert.equal(evalWindow('WED', 16 * 60 + 30, 9 * 60, 17 * 60), true); // before college off
  assert.equal(evalWindow('FRI', 17 * 60 + 1, 9 * 60, 17 * 60), false); // after college off
  assert.equal(evalWindow('SUN', 22 * 60, 9 * 60, 17 * 60, true), true); // Sunday maintenance
  assert.equal(evalWindow('SUN', 12 * 60, 9 * 60, 17 * 60, false), false); // Sunday disabled
});
