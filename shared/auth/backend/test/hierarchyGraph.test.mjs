import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildHierarchyGraphFromRecords,
  getAccessibleClassKeys,
  getSubordinateUserIds,
  GRAPH_ROLE_RANK,
  matchesStudentGroupKeys,
} from '../hierarchyGraph.js';

function makeSampleGraph() {
  return buildHierarchyGraphFromRecords({
    departments: [
      { id: 'dept-bca', code: 'STM01', name: 'BCA', hodUserId: 'hod-bca' },
      { id: 'dept-cs', code: 'CS2026', name: 'Computer Science', hodUserId: 'hod-cs' },
    ],
    users: [
      { id: 'admin-1', status: 'active', assignments: [{ role: 'IT_CELL_ADMIN' }] },
      { id: 'principal-1', status: 'active', assignments: [{ role: 'PRINCIPAL' }] },
      { id: 'dean-bca', status: 'active', assignments: [{ role: 'DEAN', departmentId: 'dept-bca' }] },
      { id: 'hod-bca', status: 'active', assignments: [{ role: 'HOD', departmentId: 'dept-bca' }] },
      { id: 'hod-cs', status: 'active', assignments: [{ role: 'HOD', departmentId: 'dept-cs' }] },
      { id: 'fac-maths', status: 'active', assignments: [{ role: 'FACULTY', departmentId: 'dept-bca' }] },
      { id: 'fac-eng', status: 'active', assignments: [{ role: 'FACULTY', departmentId: 'dept-bca' }] },
      { id: 'fac-cs', status: 'active', assignments: [{ role: 'FACULTY', departmentId: 'dept-cs' }] },
      { id: 'fac-inactive', status: 'inactive', assignments: [{ role: 'FACULTY', departmentId: 'dept-bca' }] },
      { id: 'stu-1', status: 'active', assignments: [{ role: 'STUDENT', departmentId: 'dept-bca', classId: 'BCA01' }] },
    ],
    bindings: [
      {
        courseOfferingId: 'course-math',
        departmentId: 'dept-bca',
        classId: 'BCA01',
        section: 'A',
        courseCode: 'MATH101',
        courseTitle: 'MATHEMATICS',
        facultyUserId: 'fac-maths',
      },
    ],
    students: [
      { studentId: 'STU01', departmentId: 'dept-bca', classId: 'BCA01' },
      { studentId: 'STU02', departmentId: 'dept-bca', classId: 'BCA02' },
    ],
  });
}

test('HOD sees ONLY active faculty in own department (never self, Dean, or other dept)', () => {
  const g = makeSampleGraph();
  const subs = getSubordinateUserIds(g, 'hod-bca', GRAPH_ROLE_RANK.HOD);
  assert.equal(subs.has('fac-maths'), true);
  assert.equal(subs.has('fac-eng'), true);
  assert.equal(subs.has('hod-bca'), false);
  assert.equal(subs.has('dean-bca'), false);
  assert.equal(subs.has('hod-cs'), false);
  assert.equal(subs.has('fac-cs'), false);
  assert.equal(subs.has('fac-inactive'), false);
});

test('DEAN sees HOD and FACULTY strictly within assigned departments', () => {
  const g = makeSampleGraph();
  const subs = getSubordinateUserIds(g, 'dean-bca', GRAPH_ROLE_RANK.DEAN);
  assert.equal(subs.has('hod-bca'), true);
  assert.equal(subs.has('fac-maths'), true);
  assert.equal(subs.has('dean-bca'), false);
  assert.equal(subs.has('principal-1'), false);
  assert.equal(subs.has('hod-cs'), false);
  assert.equal(subs.has('fac-cs'), false);
});

test('IT_CELL_ADMIN sees all lower-rank users across departments', () => {
  const g = makeSampleGraph();
  const subs = getSubordinateUserIds(g, 'admin-1', GRAPH_ROLE_RANK.IT_CELL_ADMIN);
  assert.equal(subs.has('principal-1'), true);
  assert.equal(subs.has('dean-bca'), true);
  assert.equal(subs.has('hod-bca'), true);
  assert.equal(subs.has('hod-cs'), true);
  assert.equal(subs.has('fac-maths'), true);
  assert.equal(subs.has('admin-1'), false);
});

test('Faculty class+course group matching isolates BCA01 strictly to assigned teacher', () => {
  const g = makeSampleGraph();
  const mathsKeys = getAccessibleClassKeys(g, 'fac-maths');
  const engKeys = getAccessibleClassKeys(g, 'fac-eng');
  assert.equal(matchesStudentGroupKeys('STUDENT_CHAT', 'BCA01', 'BCA01 Official', mathsKeys), true);
  assert.equal(matchesStudentGroupKeys('STUDENT_CHAT', 'BCA02', 'BCA02 Official', mathsKeys), false);
  assert.equal(matchesStudentGroupKeys('STUDENT_CHAT', 'BCA01', 'BCA01 Official', engKeys), false);
  assert.equal(matchesStudentGroupKeys('FACULTY_OFFICIAL', 'BCA01', 'BCA Faculty', mathsKeys), false);
});

test('deptToHods always maps department HODs as default admins/members', () => {
  const g = makeSampleGraph();
  assert.equal(g.deptToHods.get('dept-bca')?.has('hod-bca'), true);
  assert.equal(g.deptToHods.get('dept-cs')?.has('hod-cs'), true);
  assert.equal(g.classToStudents.get('BCA01')?.has('STU01'), true);
  assert.equal(g.classToStudents.get('BCA01')?.has('STU02'), false);
});
