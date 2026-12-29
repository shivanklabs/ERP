import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ExamError,
  computeMarkMetrics,
  computeSgpa,
  csvCell,
  hodDepartmentIds,
  isExamAdmin,
  isFaculty,
  isHod,
  isStudent,
  xmlEscape,
} from '../src/examPolicy.ts';

test('computeMarkMetrics validates mark boundaries and computes total, grade, and pass state', () => {
  const passed = computeMarkMetrics({
    internalMarks: 27,
    externalMarks: 65,
    practicalMarks: 0,
    maxInternalMarks: 30,
    maxExternalMarks: 70,
    maxPracticalMarks: 0,
    passingPercentage: 40,
    isAbsent: false,
  });
  assert.equal(passed.totalMarks, 92);
  assert.equal(passed.percentage, 92);
  assert.equal(passed.grade, 'O');
  assert.equal(passed.gradePoints, 10);
  assert.equal(passed.passed, true);

  const failed = computeMarkMetrics({
    internalMarks: 10,
    externalMarks: 20,
    practicalMarks: 0,
    maxInternalMarks: 30,
    maxExternalMarks: 70,
    maxPracticalMarks: 0,
    passingPercentage: 40,
    isAbsent: false,
  });
  assert.equal(failed.totalMarks, 30);
  assert.equal(failed.grade, 'F');
  assert.equal(failed.gradePoints, 0);
  assert.equal(failed.passed, false);

  const absent = computeMarkMetrics({
    internalMarks: 25,
    externalMarks: 50,
    practicalMarks: 0,
    maxInternalMarks: 30,
    maxExternalMarks: 70,
    maxPracticalMarks: 0,
    passingPercentage: 40,
    isAbsent: true,
  });
  assert.equal(absent.totalMarks, 0);
  assert.equal(absent.grade, 'AB');
  assert.equal(absent.passed, false);

  assert.throws(
    () =>
      computeMarkMetrics({
        internalMarks: 35,
        externalMarks: 50,
        practicalMarks: 0,
        maxInternalMarks: 30,
        maxExternalMarks: 70,
        maxPracticalMarks: 0,
        passingPercentage: 40,
        isAbsent: false,
      }),
    ExamError,
  );
});

test('computeSgpa calculates credit-weighted SGPA accurately', () => {
  const sgpa = computeSgpa([
    { credits: 4, gradePoints: 10 },
    { credits: 3, gradePoints: 8 },
    { credits: 3, gradePoints: 9 },
  ]);
  assert.equal(sgpa, 9.1);
  assert.equal(computeSgpa([]), 0);
});

test('csvCell and xmlEscape neutralize formula injection prefixes', () => {
  assert.equal(csvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  assert.equal(csvCell('+cmd'), `"'+cmd"`);
  assert.equal(xmlEscape('@evil&<tag>'), `&apos;@evil&amp;&lt;tag&gt;`);
});

test('role and department scope helpers enforce Examination Cell boundaries', () => {
  const examAdmin = { assignments: [{ role: 'EXAM_ADMIN' }] };
  const hod = { assignments: [{ role: 'HOD', departmentId: 'dept-cse' }] };
  const faculty = { assignments: [{ role: 'FACULTY', departmentId: 'dept-cse' }] };
  const student = { assignments: [{ role: 'STUDENT', departmentId: 'dept-cse', classId: 'CSE-A' }] };

  assert.equal(isExamAdmin(examAdmin), true);
  assert.equal(isExamAdmin(hod), false);
  assert.equal(isHod(hod), true);
  assert.deepEqual(hodDepartmentIds(hod), ['dept-cse']);
  assert.equal(isFaculty(faculty), true);
  assert.equal(isStudent(student), true);
});

test('marks tampering guard rejects unauthorized roles and negative/out-of-range marks', () => {
  assert.equal(isExamAdmin({ assignments: [{ role: 'STUDENT' }] }), false);
  assert.equal(isExamAdmin({ assignments: [{ role: 'PARENT' }] }), false);
  assert.throws(
    () =>
      computeMarkMetrics({
        internalMarks: -1,
        externalMarks: 50,
        practicalMarks: 0,
        maxInternalMarks: 30,
        maxExternalMarks: 70,
        maxPracticalMarks: 0,
        passingPercentage: 40,
        isAbsent: false,
      }),
    ExamError,
  );
  assert.throws(
    () =>
      computeMarkMetrics({
        internalMarks: 20,
        externalMarks: 80,
        practicalMarks: 0,
        maxInternalMarks: 30,
        maxExternalMarks: 70,
        maxPracticalMarks: 0,
        passingPercentage: 40,
        isAbsent: false,
      }),
    ExamError,
  );
});
