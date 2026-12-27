import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAttendanceDelta,
  computeMonthlyAttendanceUpdate,
  isSafeOptionalHttpsUrl,
  isStartBeforeEnd,
  isValidClockTime,
} from '../src/academicAdminPolicy.ts';

test('isValidClockTime and isStartBeforeEnd enforce valid 24-hour intervals', () => {
  assert.equal(isValidClockTime('09:00'), true);
  assert.equal(isValidClockTime('23:59'), true);
  assert.equal(isValidClockTime('24:00'), false);
  assert.equal(isValidClockTime('9:00'), false);

  assert.equal(isStartBeforeEnd('09:00', '10:00'), true);
  assert.equal(isStartBeforeEnd('10:00', '09:00'), false);
  assert.equal(isStartBeforeEnd('10:00', '10:00'), false);
});

test('isSafeOptionalHttpsUrl permits empty or https URLs and blocks javascript/http', () => {
  assert.equal(isSafeOptionalHttpsUrl(''), true);
  assert.equal(isSafeOptionalHttpsUrl('https://college.example.edu/syllabus.pdf'), true);
  assert.equal(isSafeOptionalHttpsUrl('http://insecure.example.com'), false);
  assert.equal(isSafeOptionalHttpsUrl('javascript:alert(1)'), false);
});

test('computeAttendanceDelta handles new marks and idempotent same-day updates', () => {
  assert.deepEqual(computeAttendanceDelta(null, 'present'), { deltaTotal: 1, deltaAttended: 1 });
  assert.deepEqual(computeAttendanceDelta(null, 'late'), { deltaTotal: 1, deltaAttended: 1 });
  assert.deepEqual(computeAttendanceDelta(null, 'absent'), { deltaTotal: 1, deltaAttended: 0 });

  assert.deepEqual(computeAttendanceDelta('absent', 'present'), { deltaTotal: 0, deltaAttended: 1 });
  assert.deepEqual(computeAttendanceDelta('present', 'absent'), { deltaTotal: 0, deltaAttended: -1 });
  assert.deepEqual(computeAttendanceDelta('present', 'late'), { deltaTotal: 0, deltaAttended: 0 });
});

test('computeMonthlyAttendanceUpdate inserts new months and clamps non-negative totals', () => {
  const initial = computeMonthlyAttendanceUpdate([], '2026-12', 'Dec 2026', 1, 1);
  assert.deepEqual(initial, [{ month: '2026-12', label: 'Dec 2026', totalClasses: 1, attendedClasses: 1 }]);

  const updated = computeMonthlyAttendanceUpdate(initial, '2026-12', 'Dec 2026', 0, -1);
  assert.deepEqual(updated, [{ month: '2026-12', label: 'Dec 2026', totalClasses: 1, attendedClasses: 0 }]);

  const multi = computeMonthlyAttendanceUpdate(updated, '2026-11', 'Nov 2026', 2, 2);
  assert.equal(multi[0].month, '2026-11');
  assert.equal(multi[1].month, '2026-12');
});
