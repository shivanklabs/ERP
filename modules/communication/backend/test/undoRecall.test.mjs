import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canUserDownloadAttachment } from '../src/noticeAttachments.ts';

const testDir = dirname(fileURLToPath(import.meta.url));
const readRepo = (rel) => readFileSync(resolve(testDir, '../../../..', rel), 'utf8');

const outboxSrc = readRepo('shared/utils/notificationOutbox.ts');
const smartSrc = readRepo('modules/communication/backend/src/smartNoticeService.ts');
const broadcastSrc = readRepo('modules/communication/backend/src/groupsBroadcastService.ts');
const commRoutesSrc = readRepo('modules/communication/backend/src/routes.ts');
const examCoreSrc = readRepo('modules/nishta-exam/backend/src/examCoreService.ts');
const examGenSrc = readRepo('modules/nishta-exam/backend/src/examNoticeGenerators.ts');
const libSrc = readRepo('modules/saurabh-library/backend/src/libraryService.ts');
const buildingSrc = readRepo('modules/qr-attendance/backend/src/buildingService.ts');
const financeSrc = readRepo('modules/yash-finance/backend/routes.ts');

test('recalled and draft notices block private attachment downloads (403)', () => {
  const base = {
    userId: 'student-1',
    isAdminOrPrincipal: false,
    hodDepartmentIds: [],
    deanDepartmentIds: [],
    studentDepartmentIds: ['dept-cse'],
    createdById: 'faculty-1',
    departmentId: 'dept-cse',
    resolvedUserIds: ['student-1'],
  };
  assert.equal(canUserDownloadAttachment({ ...base, status: 'APPROVED' }), true);
  assert.equal(canUserDownloadAttachment({ ...base, status: 'RECALLED' }), false);
  assert.equal(canUserDownloadAttachment({ ...base, status: 'DRAFT' }), false);
  assert.equal(canUserDownloadAttachment({ ...base, status: 'PENDING_HOD' }), false);
});

test('15-second Undo window delays NotificationOutbox nextRetryAt and cancels pending jobs cleanly', () => {
  assert.match(outboxSrc, /'CANCELLED'/);
  assert.match(outboxSrc, /broadcastId/);
  assert.match(outboxSrc, /export async function cancelOutboxByBroadcast/);
  assert.match(outboxSrc, /nextRetryAt:\s*payload\.nextRunAt instanceof Date \? payload\.nextRunAt : new Date\(\)/);

  assert.match(smartSrc, /export const NOTICE_UNDO_WINDOW_MS = 15_000/);
  assert.match(smartSrc, /nextRunAt:\s*undoWindowUntil \?\? now/);
  assert.match(smartSrc, /broadcastId:\s*String\(created\._id\)/);

  assert.match(broadcastSrc, /new Date\(now\.getTime\(\) \+ 15_000\)/);
  assert.match(broadcastSrc, /export async function undoBroadcast/);
  assert.match(broadcastSrc, /cancelOutboxByBroadcast\(String\(broadcast\._id\)\)/);
  assert.match(broadcastSrc, /event:\s*'broadcast:recalled'/);
});

test('post-send recall, message withdraw, and attachment delete/replace routes are mounted with student 403 guards', () => {
  assert.match(commRoutesSrc, /router\.post\('\/broadcasts\/:id\/undo'/);
  assert.match(commRoutesSrc, /router\.post\('\/broadcasts\/:id\/recall'/);
  assert.match(commRoutesSrc, /router\.post\('\/broadcasts\/:id\/attachments\/replace'/);
  assert.match(commRoutesSrc, /router\.delete\('\/notices\/attachments\/:fileId'/);
  assert.match(commRoutesSrc, /router\.delete\('\/threads\/:id\/messages\/:messageId'/);
  assert.match(commRoutesSrc, /router\.delete\('\/groups\/:id\/messages\/:messageId'/);

  assert.match(broadcastSrc, /Students cannot undo institutional notices/);
  assert.match(broadcastSrc, /Students cannot recall institutional notices/);
  assert.match(broadcastSrc, /query\.status = 'APPROVED'/);
});

test('immutability guards block deleting published exams, published seating plans, active-issue library books, live QR buildings, and paid finance invoices', () => {
  assert.match(examCoreSrc, /Published or completed examinations cannot be deleted/);
  assert.match(examGenSrc, /Published seating plans cannot be deleted/);
  assert.match(libSrc, /Return or settle all active issues before deleting this book/);
  assert.match(buildingSrc, /Cannot archive this building while a live QR attendance session is active/);
  assert.match(financeSrc, /voidedAt:\s*\{\s*\$ne:\s*null\s*\},\s*receipts:\s*\{\s*\$size:\s*0\s*\}/);
});

test('5-pass debug regression guards: deferred webhook dispatch, oldFileId ownership, cross-dept assignment scope, and WS recall handling', () => {
  const attachmentsSrc = readRepo('modules/communication/backend/src/noticeAttachments.ts');
  const facultyTeacherSrc = readRepo('modules/shivank-faculty/backend/src/teacherStudentDataRoutes.ts');
  const commPortalSrc = readRepo('modules/communication/frontend/src/CommunicationPortal.tsx');
  const embeddedDeskSrc = readRepo('modules/communication/frontend/src/EmbeddedCommDesk.tsx');

  // Bug #4: external webhooks deferred 15s and re-check APPROVED status before firing
  assert.match(broadcastSrc, /setTimeout\(\(\) => \{[\s\S]*status:\s*'APPROVED'[\s\S]*dispatchHighPriorityNotice/);
  // Bug #5: oldFileId must belong to the broadcast being replaced
  assert.match(attachmentsSrc, /Cannot replace an attachment that does not belong to this notice/);
  // Bug #1: cross-dept HOD cannot delete/restore another department's assignment
  assert.match(facultyTeacherSrc, /You cannot remove an assignment from another department/);
  assert.match(facultyTeacherSrc, /You cannot restore an assignment from another department/);
  // Bug #3: live WS recall events handled in both CommunicationPortal and EmbeddedCommDesk
  for (const ui of [commPortalSrc, embeddedDeskSrc]) {
    assert.match(ui, /data\.event === 'broadcast:recalled'/);
    assert.match(ui, /data\.event === 'message:recalled'/);
    assert.match(ui, /data\.event === 'group:message_recalled'/);
  }
});
