import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canAccessThread,
  canCreateThread,
  canUpdateThreadStatus,
  deanCoversDepartment,
  deriveActorScope,
} from '../src/policy.ts';

const DEPT_CSE = 'dept-cse';
const DEPT_ECE = 'dept-ece';
const DEPT_ME = 'dept-me';

function makeActor(overrides) {
  return {
    id: 'user-1',
    loginId: 'USER01',
    displayName: 'Test User',
    assignments: [],
    isFinanceStaff: false,
    isLibrarian: false,
    librarianDepartmentIds: [],
    ...overrides,
  };
}

test('multi-department Dean covers all assigned departments and not unassigned ones', () => {
  const dean = makeActor({
    id: 'dean-1',
    assignments: [
      { role: 'DEAN', departmentId: DEPT_CSE },
      { role: 'DEAN', departmentId: DEPT_ECE },
    ],
  });
  const scope = deriveActorScope(dean);
  assert.equal(scope.isDean, true);
  assert.equal(scope.isInstitutionalDean, false);
  assert.equal(deanCoversDepartment(scope, DEPT_CSE), true);
  assert.equal(deanCoversDepartment(scope, DEPT_ECE), true);
  assert.equal(deanCoversDepartment(scope, DEPT_ME), false);
});

test('Dean can directly communicate with HODs of multiple departments, Exam, Finance, and Librarian', () => {
  const dean = makeActor({
    id: 'dean-1',
    assignments: [
      { role: 'DEAN', departmentId: DEPT_CSE },
      { role: 'DEAN', departmentId: DEPT_ECE },
    ],
  });
  for (const targetCell of ['HOD', 'EXAM_CELL', 'FINANCE_CELL', 'LIBRARY']) {
    const decision = canCreateThread(dean, {
      type: 'COORDINATION',
      category: 'INTER_DEPT_WORK',
      targetCell,
      originDepartmentId: DEPT_CSE,
      targetDepartmentId: DEPT_ME,
      recipientRoles: [],
      recipientDepartmentIds: [],
      recipientIsFinance: targetCell === 'FINANCE_CELL',
      recipientIsLibrarian: targetCell === 'LIBRARY',
    });
    assert.equal(decision.allowed, true, `Dean should be allowed to message ${targetCell}`);
  }
});

test('Faculty cannot open casual cross-department chat with Dean/Principal/IT Cell but can send formal REQUEST', () => {
  const faculty = makeActor({
    id: 'fac-1',
    assignments: [{ role: 'FACULTY', departmentId: DEPT_CSE }],
  });
  for (const targetCell of ['PRINCIPAL', 'IT_CELL', 'DEAN']) {
    const denied = canCreateThread(faculty, {
      type: 'ISSUE',
      category: 'INTER_DEPT_WORK',
      targetCell,
      originDepartmentId: DEPT_CSE,
      targetDepartmentId: DEPT_ECE,
      recipientRoles: [],
      recipientDepartmentIds: [],
      recipientIsFinance: false,
      recipientIsLibrarian: false,
    });
    assert.equal(denied.allowed, false, `Faculty ISSUE to ${targetCell} must be blocked`);

    const allowed = canCreateThread(faculty, {
      type: 'REQUEST',
      category: 'INTER_DEPT_WORK',
      targetCell,
      originDepartmentId: DEPT_CSE,
      targetDepartmentId: DEPT_ECE,
      recipientRoles: [],
      recipientDepartmentIds: [],
      recipientIsFinance: false,
      recipientIsLibrarian: false,
    });
    assert.equal(allowed.allowed, true, `Faculty REQUEST to ${targetCell} must be allowed`);
  }
});

test('Student is strictly isolated to own department HOD/Faculty', () => {
  const student = makeActor({
    id: 'stu-1',
    assignments: [{ role: 'STUDENT', departmentId: DEPT_CSE }],
  });
  assert.equal(
    canCreateThread(student, {
      type: 'ISSUE',
      category: 'DEPT_ISSUE',
      targetCell: 'HOD',
      originDepartmentId: DEPT_CSE,
      targetDepartmentId: DEPT_CSE,
      recipientRoles: ['HOD'],
      recipientDepartmentIds: [DEPT_CSE],
      recipientIsFinance: false,
      recipientIsLibrarian: false,
    }).allowed,
    true,
  );
  assert.equal(
    canCreateThread(student, {
      type: 'ISSUE',
      category: 'DEPT_ISSUE',
      targetCell: 'HOD',
      originDepartmentId: DEPT_CSE,
      targetDepartmentId: DEPT_ECE,
      recipientRoles: ['HOD'],
      recipientDepartmentIds: [DEPT_ECE],
      recipientIsFinance: false,
      recipientIsLibrarian: false,
    }).allowed,
    false,
  );
  assert.equal(
    canCreateThread(student, {
      type: 'REQUEST',
      category: 'FINANCE_CELL',
      targetCell: 'FINANCE_CELL',
      originDepartmentId: DEPT_CSE,
      targetDepartmentId: null,
      recipientRoles: ['STAFF'],
      recipientDepartmentIds: [null],
      recipientIsFinance: true,
      recipientIsLibrarian: false,
    }).allowed,
    false,
  );
  // Student can send formal REQUEST directly to Principal, but not casual ISSUE.
  assert.equal(
    canCreateThread(student, {
      type: 'ISSUE',
      category: 'PRINCIPAL_REQUEST',
      targetCell: 'PRINCIPAL',
      originDepartmentId: DEPT_CSE,
      targetDepartmentId: null,
      recipientRoles: ['PRINCIPAL'],
      recipientDepartmentIds: [null],
      recipientIsFinance: false,
      recipientIsLibrarian: false,
    }).allowed,
    false,
  );
  assert.equal(
    canCreateThread(student, {
      type: 'REQUEST',
      category: 'PRINCIPAL_REQUEST',
      targetCell: 'PRINCIPAL',
      originDepartmentId: DEPT_CSE,
      targetDepartmentId: null,
      recipientRoles: ['PRINCIPAL'],
      recipientDepartmentIds: [null],
      recipientIsFinance: false,
      recipientIsLibrarian: false,
    }).allowed,
    true,
  );
});

test('HOD can read and process issues strictly within own department and not other departments', () => {
  const cseHod = makeActor({
    id: 'hod-cse',
    assignments: [{ role: 'HOD', departmentId: DEPT_CSE }],
  });
  const cseThread = {
    type: 'ISSUE',
    category: 'DEPT_ISSUE',
    status: 'OPEN',
    originDepartmentId: DEPT_CSE,
    targetDepartmentId: DEPT_CSE,
    targetCell: 'HOD',
    createdById: 'stu-1',
    participantIds: ['stu-1'],
  };
  const eceThread = {
    ...cseThread,
    originDepartmentId: DEPT_ECE,
    targetDepartmentId: DEPT_ECE,
  };
  assert.equal(canAccessThread(cseHod, cseThread).allowed, true);
  assert.equal(canUpdateThreadStatus(cseHod, cseThread, 'RESOLVED').allowed, true);
  assert.equal(canAccessThread(cseHod, eceThread).allowed, false);
  assert.equal(canUpdateThreadStatus(cseHod, eceThread, 'RESOLVED').allowed, false);
});

test('IT_CELL_ADMIN has direct cross-department access across all threads', () => {
  const admin = makeActor({
    id: 'admin-1',
    assignments: [{ role: 'IT_CELL_ADMIN' }],
  });
  const eceThread = {
    type: 'ISSUE',
    category: 'DEPT_ISSUE',
    status: 'OPEN',
    originDepartmentId: DEPT_ECE,
    targetDepartmentId: DEPT_ECE,
    targetCell: 'HOD',
    createdById: 'stu-2',
    participantIds: ['stu-2'],
  };
  assert.equal(canAccessThread(admin, eceThread).allowed, true);
  assert.equal(canUpdateThreadStatus(admin, eceThread, 'CLOSED').allowed, true);
});
