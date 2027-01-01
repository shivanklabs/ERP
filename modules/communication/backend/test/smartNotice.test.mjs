import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  buildCircularRefNumber,
  extractEntitiesFromText,
  formatSmartNotice,
} from '../src/noticeFormalizer.ts';
import {
  canUserDownloadAttachment,
  detectSensitiveAttachmentPrivacyRisk,
  extractTextFromPdfBuffer,
  MAX_NOTICE_ATTACHMENT_BYTES,
  noticeFileMatchesMime,
} from '../src/noticeAttachments.ts';
import { intersectAllowedScope } from '../src/audienceScopeService.ts';

describe('Phase 1 Smart Notice — Auto-Formalizer & Reference Generator', () => {
  it('generates sequential circular reference numbers in CAMPUS/<DEPT>/<YEAR>/<SEQ> format', () => {
    assert.equal(buildCircularRefNumber('bca', 1, 2027), 'CAMPUS/BCA/2027/001');
    assert.equal(buildCircularRefNumber('exam cell', 42, 2027), 'CAMPUS/EXAMCELL/2027/042');
  });

  it('formats rough Hinglish/informal text into FORMAL circular and INFORMAL quick card', () => {
    const formal = formatSmartNotice({
      title: 'class shifted',
      rawBody: 'kal 10 baje ki DBMS class 12 baje room 204 me hogi',
      category: 'GENERAL_NOTICE',
      formatMode: 'FORMAL',
      refNumber: 'CAMPUS/BCA/2027/005',
      issuedByName: 'Dr. Sharma',
      issuedByDesignation: 'Faculty (BCA)',
      departmentName: 'Computer Applications',
      issuedAt: new Date('2027-01-01T05:00:00Z'),
    });
    assert.match(formal.header, /CAMPUSOS COLLEGE ERP/);
    assert.match(formal.renderedText, /CAMPUS\/BCA\/2027\/005/);
    assert.equal(formal.subject, 'Class shifted');
    assert.match(formal.body, /All concerned students and faculty are hereby informed/);

    const informal = formatSmartNotice({
      title: 'quick update',
      rawBody: 'bring lab manual tomorrow',
      category: 'GENERAL_NOTICE',
      formatMode: 'INFORMAL',
      refNumber: '',
      issuedByName: 'Dr. Sharma',
      issuedByDesignation: 'Faculty (BCA)',
      departmentName: 'Computer Applications',
      issuedAt: new Date('2027-01-01T05:00:00Z'),
    });
    assert.equal(informal.refNumber, '');
    assert.match(informal.renderedText, /Bring lab manual tomorrow\./);
  });
});

describe('Phase 1 Smart Notice — Deterministic Entity & Signal Extractor', () => {
  it('extracts semesters, sections, programs, course codes, roll ranges, Hinglish time hints, and intents', () => {
    const res = extractEntitiesFromText(
      'BCA Sem 4 Sec A CS301: kal 10 baje short attendance warning for 24BCA001-24BCA020 and fee due reminder',
    );
    assert.ok(res.semesters.includes(4));
    assert.ok(res.sections.includes('A'));
    assert.ok(res.programTokens.includes('BCA'));
    assert.ok(res.courseCodes.includes('CS301'));
    assert.equal(res.rollRanges.length, 1);
    assert.equal(res.rollRanges[0].startPrefix, '24BCA');
    assert.equal(res.rollRanges[0].startNum, 1);
    assert.equal(res.rollRanges[0].endNum, 20);
    assert.equal(res.timeHints.dayOffset, 1);
    assert.equal(res.timeHints.hour24, 10);
    assert.equal(res.mentionsLowAttendance, true);
    assert.equal(res.mentionsFeeDue, true);
  });
});

describe('Phase 1 Smart Notice — Scope Sandbox & Async Outbox Guards', () => {
  it('reads master models strictly from shared/academics-core and enqueues async NotificationOutbox', () => {
    const scopeSrc = readFileSync(new URL('../src/audienceScopeService.ts', import.meta.url), 'utf8');
    const smartSrc = readFileSync(new URL('../src/smartNoticeService.ts', import.meta.url), 'utf8');
    const routesSrc = readFileSync(new URL('../src/routes.ts', import.meta.url), 'utf8');

    assert.match(scopeSrc, /shared\/academics-core\/index\.js/);
    assert.match(scopeSrc, /universe\.allowedUserIds\.has/);
    assert.match(smartSrc, /enqueueNotificationOutbox\(/);
    assert.doesNotMatch(smartSrc, /dispatchAccountNotification\(/);
    assert.match(smartSrc, /PENDING_HOD/);
    assert.match(routesSrc, /\/notices\/resolve-audience/);
    assert.match(routesSrc, /\/notices\/preview-format/);
    assert.match(routesSrc, /\/notices\/smart/);
    assert.match(routesSrc, /\/notices\/attachments/);
    assert.match(routesSrc, /\/notices\/attachments\/:fileId/);
  });
});

describe('Phase 2 Notice Attachments — MIME Magic Bytes, PDF Extract & Privacy Guard', () => {
  it('validates JPEG, PNG, WEBP, and PDF magic bytes and rejects spoofed buffers', () => {
    assert.equal(noticeFileMatchesMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'), true);
    assert.equal(noticeFileMatchesMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]), 'image/png'), true);
    assert.equal(noticeFileMatchesMime(Buffer.from('RIFF\x00\x00\x00\x00WEBP'), 'image/webp'), true);
    assert.equal(noticeFileMatchesMime(Buffer.from('%PDF-1.7\n'), 'application/pdf'), true);
    assert.equal(noticeFileMatchesMime(Buffer.from('<script>alert(1)</script>'), 'application/pdf'), false);
    assert.equal(noticeFileMatchesMime(Buffer.from('%PDF-1.7'), 'image/png'), false);
  });

  it('extracts readable text snippets from digital PDF byte streams safely', () => {
    const samplePdf = Buffer.from('%PDF-1.4\nBT (BCA Sem 4 Sec A) Tj (Datesheet Exam Notice) Tj ET');
    const text = extractTextFromPdfBuffer(samplePdf);
    assert.match(text, /BCA Sem 4 Sec A/);
    assert.match(text, /Datesheet Exam Notice/);
  });

  it('flags sensitive privacy warnings on LOW_ATTENDANCE, FINE_ALERT, or multi-roll attachments', () => {
    assert.equal(detectSensitiveAttachmentPrivacyRisk('LOW_ATTENDANCE', 'class update').privacyWarning, true);
    assert.equal(detectSensitiveAttachmentPrivacyRisk('FINE_ALERT', 'notice').privacyWarning, true);
    assert.equal(detectSensitiveAttachmentPrivacyRisk('GENERAL_NOTICE', '24BCA001 and 24BCA002 list').privacyWarning, true);
    assert.equal(detectSensitiveAttachmentPrivacyRisk('GENERAL_NOTICE', '24BCA001-24BCA020').privacyWarning, true);
    assert.equal(detectSensitiveAttachmentPrivacyRisk('GENERAL_NOTICE', 'Holiday tomorrow campus closed').privacyWarning, false);
  });

  it('enforces 3MB cap and blocks unauthorized students or unapproved PENDING_HOD attachment downloads (403)', () => {
    assert.equal(MAX_NOTICE_ATTACHMENT_BYTES, 3 * 1024 * 1024);

    // Targeted APPROVED notice: only listed recipient, sender, HOD of dept, or Admin allowed.
    const studentBase = {
      isAdminOrPrincipal: false,
      hodDepartmentIds: [],
      deanDepartmentIds: [],
      studentDepartmentIds: ['dept-bca'],
      createdById: 'fac-1',
      departmentId: 'dept-bca',
      status: 'APPROVED',
      resolvedUserIds: ['stu-allowed'],
    };
    assert.equal(canUserDownloadAttachment({ ...studentBase, userId: 'stu-allowed' }), true);
    assert.equal(canUserDownloadAttachment({ ...studentBase, userId: 'stu-other-same-dept' }), false);
    assert.equal(canUserDownloadAttachment({ ...studentBase, userId: 'stu-other-dept', studentDepartmentIds: ['dept-mech'] }), false);
    assert.equal(canUserDownloadAttachment({ ...studentBase, userId: 'fac-1' }), true);
    assert.equal(canUserDownloadAttachment({ ...studentBase, userId: 'hod-bca', hodDepartmentIds: ['dept-bca'] }), true);
    assert.equal(canUserDownloadAttachment({ ...studentBase, userId: 'hod-mech', hodDepartmentIds: ['dept-mech'] }), false);
    assert.equal(canUserDownloadAttachment({ ...studentBase, userId: 'admin-1', isAdminOrPrincipal: true }), true);

    // Unapproved PENDING_HOD notice: student blocked even if listed.
    assert.equal(canUserDownloadAttachment({ ...studentBase, userId: 'stu-allowed', status: 'PENDING_HOD' }), false);
  });
});

describe('Phase 3 RBAC Breach & Isolation Verification', () => {
  it('clamps crafted manual targetUserIds and out-of-scope courseOfferingIds strictly against Allowed Universe', () => {
    const allowedUsers = new Set(['stu-1', 'stu-2']);
    const allowedCourses = new Set(['course-bca-1']);

    // Crafted manual user IDs mixing valid + out-of-scope students
    const mixed = intersectAllowedScope({
      candidateUserIds: ['stu-1', 'stu-2'],
      allowedUserIds: allowedUsers,
      requestedUserIds: ['stu-1', 'stu-other-dept', 'stu-other-sec'],
    });
    assert.deepEqual(mixed.safeUserIds, ['stu-1']);
    assert.equal(mixed.excludedOutOfScopeCount, 2);

    // Crafted out-of-scope course ID only -> MUST return empty array (never widen back to all allowed students)
    const badCourse = intersectAllowedScope({
      candidateUserIds: ['stu-1', 'stu-2'],
      allowedUserIds: allowedUsers,
      requestedCourseIds: ['course-btech-99'],
      allowedCourseIds: allowedCourses,
    });
    assert.deepEqual(badCourse.safeUserIds, []);
    assert.equal(badCourse.excludedOutOfScopeCount, 1);
  });

  it('guarantees verified finance scope, program-out-of-scope clamping, and recipient isolation in source guards', () => {
    const scopeSrc = readFileSync(new URL('../src/audienceScopeService.ts', import.meta.url), 'utf8');
    const listSrc = readFileSync(new URL('../src/groupsBroadcastService.ts', import.meta.url), 'utf8');
    const smartSrc = readFileSync(new URL('../src/smartNoticeService.ts', import.meta.url), 'utf8');

    assert.match(scopeSrc, /scope\.isExamAdmin \|\| scope\.isFinanceStaff/);
    assert.doesNotMatch(scopeSrc, /a\.role === 'STAFF'/);
    assert.match(scopeSrc, /PROGRAM_OUT_OF_SCOPE/);
    assert.match(listSrc, /'targetScope\.resolvedUserIds': new Types\.ObjectId\(ctx\.id\)/);
    assert.match(smartSrc, /No authorized recipients matched within your scope/);
  });
});
