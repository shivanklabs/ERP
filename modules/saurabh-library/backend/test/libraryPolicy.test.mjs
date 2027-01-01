import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canReadStudentLibraryFineLedger } from '../src/contracts.ts';
import {
  buildCsvDocument,
  computeOverdueWithPolicy,
  DEFAULT_FINE_RATE_PER_DAY,
  escapeCsvCell,
  parseCsvRecords,
} from '../src/libraryHelpers.ts';

describe('saurabh-library overdue fine calculation & policy', () => {
  it('returns zero fine on or before due date', () => {
    const due = new Date('2026-12-10T00:00:00Z');
    assert.deepEqual(computeOverdueWithPolicy(due, new Date('2026-12-10T00:00:00Z')), {
      overdueDays: 0,
      fineAmount: 0,
      isOverdue: false,
    });
    assert.deepEqual(computeOverdueWithPolicy(due, new Date('2026-12-08T00:00:00Z')), {
      overdueDays: 0,
      fineAmount: 0,
      isOverdue: false,
    });
  });

  it('respects grace days, holiday exclusions, and custom per-day rate', () => {
    const due = new Date('2026-12-01T00:00:00Z');
    const returned = new Date('2026-12-06T00:00:00Z'); // 5 calendar days late
    assert.deepEqual(computeOverdueWithPolicy(due, returned), {
      overdueDays: 5,
      fineAmount: 5 * DEFAULT_FINE_RATE_PER_DAY,
      isOverdue: true,
    });

    // Exclude 2026-12-03 holiday and apply 1 grace day -> 5 - 1 holiday - 1 grace = 3 days * Rs 10 = 30
    assert.deepEqual(
      computeOverdueWithPolicy(due, returned, {
        ratePerDay: 10,
        graceDays: 1,
        holidayDates: ['2026-12-03'],
      }),
      { overdueDays: 3, fineAmount: 30, isOverdue: true },
    );

    // Grace days exceed elapsed days -> clamped to 0
    assert.deepEqual(computeOverdueWithPolicy(due, returned, { graceDays: 10 }), {
      overdueDays: 0,
      fineAmount: 0,
      isOverdue: false,
    });
  });
});

describe('saurabh-library CSV import & export safety', () => {
  it('parses quoted CSV fields with BOM, escaped quotes, and maxRows cap', () => {
    const csv = '\uFEFFTitle,Author,Copies\r\n"Algorithms, ""CLRS""",Cormen,5\r\nOS,Silberschatz,2\r\nExtra,Row,1';
    const rows = parseCsvRecords(csv, 2);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].title, 'Algorithms, "CLRS"');
    assert.equal(rows[0].copies, '5');
    assert.equal(rows[1].author, 'Silberschatz');
  });

  it('neutralizes formula injection prefixes in exported CSV cells', () => {
    assert.equal(escapeCsvCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
    assert.equal(escapeCsvCell('+123'), `"'+123"`);
    assert.equal(escapeCsvCell('@SUM(A1)'), `"'@SUM(A1)"`);
    const doc = buildCsvDocument(['Book', 'Fine'], [['=evil', 25]]);
    assert.ok(doc.includes(`"'=evil"`));
  });
});

describe('saurabh-library fine ledger authorization (Gap #1)', () => {
  it('blocks cross-department faculty and unverified STAFF while allowing self, admin, verified finance, and dept leaders', () => {
    assert.equal(canReadStudentLibraryFineLedger({
      isSelfStudent: false, isAdminOrPrincipal: false, isVerifiedFinanceStaff: false,
      scopedDepartmentIds: ['dept-mech'], targetDepartmentId: 'dept-bca',
    }), false);
    assert.equal(canReadStudentLibraryFineLedger({
      isSelfStudent: false, isAdminOrPrincipal: false, isVerifiedFinanceStaff: false,
      scopedDepartmentIds: [], targetDepartmentId: 'dept-bca',
    }), false);
    assert.equal(canReadStudentLibraryFineLedger({
      isSelfStudent: true, isAdminOrPrincipal: false, isVerifiedFinanceStaff: false,
      scopedDepartmentIds: [], targetDepartmentId: 'dept-bca',
    }), true);
    assert.equal(canReadStudentLibraryFineLedger({
      isSelfStudent: false, isAdminOrPrincipal: false, isVerifiedFinanceStaff: true,
      scopedDepartmentIds: [], targetDepartmentId: 'dept-bca',
    }), true);
    assert.equal(canReadStudentLibraryFineLedger({
      isSelfStudent: false, isAdminOrPrincipal: false, isVerifiedFinanceStaff: false,
      scopedDepartmentIds: ['dept-bca'], targetDepartmentId: 'dept-bca',
    }), true);
  });
});
