import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  AttendanceRecord,
  computeCanonicalAttendanceSummary,
  StudentEnrollment,
  StudentProfile,
} from '../index.js';
import { computeOutboxBackoffMs } from '../../utils/notificationOutbox.js';

describe('Department-First Academics Core & Sync Integrity', () => {
  it('deduplicates same-day entries and produces deterministic percentages with zero 3-way drift', () => {
    const summary = computeCanonicalAttendanceSummary([
      { date: '2026-12-28', status: 'absent', topic: 'Old mark' },
      { date: '2026-12-28', status: 'present', topic: 'Corrected mark' },
      { date: '2026-12-29', status: 'present', topic: 'Trees' },
      { date: '2026-12-30', status: 'absent', topic: 'Graphs' },
    ]);
    assert.equal(summary.totalClasses, 3);
    assert.equal(summary.attendedClasses, 2);
    assert.equal(summary.percentage, 66.7);
    assert.equal(summary.recentLogs[0].topic, 'Graphs');
    assert.equal(summary.recentLogs[2].status, 'present');
  });

  it('handles empty attendance lists cleanly without NaN', () => {
    const empty = computeCanonicalAttendanceSummary([]);
    assert.equal(empty.totalClasses, 0);
    assert.equal(empty.attendedClasses, 0);
    assert.equal(empty.percentage, null);
    assert.deepEqual(empty.recentLogs, []);
  });

  it('computes exponential NotificationOutbox backoff capped at 15 minutes', () => {
    assert.equal(computeOutboxBackoffMs(1), 5_000);
    assert.equal(computeOutboxBackoffMs(2), 15_000);
    assert.equal(computeOutboxBackoffMs(3), 45_000);
    assert.equal(computeOutboxBackoffMs(10), 15 * 60 * 1000);
  });
});

describe('Batch 1 & Batch 3 Security Regression Guards', () => {
  it('enforces NAT-safe composite login limiter, WS 4001 revocation, and finance Idempotency-Key', () => {
    const authSrc = readFileSync(new URL('../../../apps/api/src/routes/auth.ts', import.meta.url), 'utf8');
    const wsHubSrc = readFileSync(new URL('../../../modules/communication/backend/src/wsHub.ts', import.meta.url), 'utf8');
    const postingSrc = readFileSync(new URL('../../../modules/yash-finance/backend/posting.ts', import.meta.url), 'utf8');
    assert.match(authSrc, /\$\{ipKeyGenerator\(req\.ip \?\? ''\)\}:\$\{loginId\}/);
    assert.match(authSrc, /disconnectUserSockets\(/);
    assert.match(wsHubSrc, /socket\.close\(4001/);
    assert.match(postingSrc, /Idempotency-Key/);
  });

  it('enforces step-up auth on finance, admin delegation/policy, and exam result publish', () => {
    const coreBarrel = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
    const adminRoutes = readFileSync(new URL('../../../modules/shivank-admin/backend/src/routes.ts', import.meta.url), 'utf8');
    const examRoutes = readFileSync(new URL('../../../modules/nishta-exam/backend/src/routes.ts', import.meta.url), 'utf8');
    const postingRoutes = readFileSync(new URL('../../../modules/yash-finance/backend/posting.ts', import.meta.url), 'utf8');
    assert.match(coreBarrel, /AcademicSemester/);
    assert.match(coreBarrel, /CourseOffering/);
    assert.match(coreBarrel, /CampusBuilding/);
    assert.match(adminRoutes, /put\('\/settings\/delegation',\s*requireAnyRole\('IT_CELL_ADMIN'\),\s*requireStepUpAuth/);
    assert.match(adminRoutes, /put\('\/settings\/faculty-policy',\s*requireAnyRole\('IT_CELL_ADMIN'\),\s*requireStepUpAuth/);
    assert.match(examRoutes, /post\('\/results\/:examinationId\/publish',\s*requireStepUpAuth/);
    assert.match(postingRoutes, /post\('\/reversals',\s*requireStepUpAuth/);
  });

  it('wires NotificationOutbox, 3-way canonical attendance sync, and distributed loginIdLimiter ceiling', () => {
    const authSrc = readFileSync(new URL('../../../apps/api/src/routes/auth.ts', import.meta.url), 'utf8');
    const serverSrc = readFileSync(new URL('../../../apps/api/src/server.ts', import.meta.url), 'utf8');
    const facultySvc = readFileSync(new URL('../../../modules/shivank-faculty/backend/src/facultyAcademicService.ts', import.meta.url), 'utf8');
    const adminAcad = readFileSync(new URL('../../../modules/shivank-admin/backend/src/academicAdminRoutes.ts', import.meta.url), 'utf8');

    assert.match(authSrc, /enqueueNotificationOutbox\(/);
    assert.doesNotMatch(authSrc, /dispatchAccountNotification\(/);
    assert.match(authSrc, /limit:\s*50/);
    assert.match(facultySvc, /withTransaction\(/);
    assert.match(facultySvc, /computeCanonicalAttendanceSummary\(/);
    assert.match(adminAcad, /withTransaction\(/);
    assert.match(adminAcad, /computeCanonicalAttendanceSummary\(/);
    assert.match(serverSrc, /\/api\/library\/manage\/books\/bulk/);
    assert.match(serverSrc, /\/api\/faculty\/hod\/students\/bulk-update/);
  });

  it('registers StudentProfile, StudentEnrollment, and AttendanceRecord with preserved collection names and departmentId index', () => {
    assert.equal(StudentProfile.modelName, 'StudentProfile');
    assert.equal(StudentProfile.collection.name, 'studentprofiles');
    assert.equal(Boolean(StudentProfile.schema.path('departmentId')), true);

    assert.equal(StudentEnrollment.modelName, 'StudentEnrollment');
    assert.equal(StudentEnrollment.collection.name, 'studentenrollments');
    assert.equal(Boolean(StudentEnrollment.schema.path('departmentId')), true);

    assert.equal(AttendanceRecord.modelName, 'AttendanceRecord');
    assert.equal(AttendanceRecord.collection.name, 'attendancerecords');
    assert.equal(Boolean(AttendanceRecord.schema.path('departmentId')), true);
  });

  it('wires native node:zlib compression and short Cache-Control on master GET endpoints', () => {
    const compSrc = readFileSync(new URL('../../../apps/api/src/middleware/compression.ts', import.meta.url), 'utf8');
    const serverSrc = readFileSync(new URL('../../../apps/api/src/server.ts', import.meta.url), 'utf8');
    const structSrc = readFileSync(new URL('../../../modules/shivank-admin/backend/src/academicStructureRoutes.ts', import.meta.url), 'utf8');
    const qrRoutesSrc = readFileSync(new URL('../../../modules/qr-attendance/backend/src/routes.ts', import.meta.url), 'utf8');
    assert.match(compSrc, /node:zlib/);
    assert.match(compSrc, /Vary', 'Accept-Encoding'/);
    assert.match(compSrc, /no-transform/);
    assert.match(compSrc, /stream\.on\('drain'/);
    assert.match(compSrc, /\/assets\//);
    assert.match(compSrc, /\/images\//);
    assert.match(serverSrc, /createCompressionMiddleware\(\)/);
    assert.match(structSrc, /private, max-age=30/);
    assert.match(qrRoutesSrc, /private, max-age=30/);
  });

  it('streams a 300KB multi-chunk JSON response through compression middleware without deadlocking', async () => {
    const http = await import('node:http');
    const { Readable } = await import('node:stream');
    const { brotliDecompressSync } = await import('node:zlib');
    const { createCompressionMiddleware } = await import('../../../apps/api/src/middleware/compression.ts');
    const express = (await import('express')).default;

    const payload = JSON.stringify({ data: 'x'.repeat(300_000) });
    const app = express();
    app.use(createCompressionMiddleware());
    app.get('/big', (_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      Readable.from(Array.from({ length: 10 }, (_, i) => payload.slice(i * 31_000, (i + 1) * 31_000))).pipe(res);
    });

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    try {
      const body = await new Promise((resolve, reject) => {
        const req = http.get(
          { host: '127.0.0.1', port: addr.port, path: '/big', headers: { 'Accept-Encoding': 'br' }, timeout: 3000 },
          (res) => {
            const parts = [];
            res.on('data', (c) => parts.push(c));
            res.on('end', () => resolve({ encoding: res.headers['content-encoding'], raw: Buffer.concat(parts) }));
            res.on('error', reject);
          },
        );
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(new Error('Compression stream deadlocked!')); });
      });
      assert.equal(body.encoding, 'br');
      assert.equal(brotliDecompressSync(body.raw).toString('utf8'), payload);
    } finally {
      server.close();
    }
  });

  it('enforces flat single-slot portal navigation without portal-by-portal back chains', () => {
    const appSrc = readFileSync(new URL('../../../apps/web/src/App.tsx', import.meta.url), 'utf8');
    assert.match(appSrc, /<Suspense key=\{portal\}/);
    assert.match(appSrc, /window\.history\.replaceState\(null, '', '\/erp'\)/);
    assert.doesNotMatch(appSrc, /pushState\(/);
    assert.doesNotMatch(appSrc, /onSwitchToAdmin=/);

    const portalFiles = [
      '../../../modules/shivank-admin/frontend/src/AdminPortal.tsx',
      '../../../modules/shivank-faculty/frontend/src/FacultyPortal.tsx',
      '../../../modules/dev-student/frontend/src/StudentPortal.tsx',
      '../../../modules/saurabh-library/frontend/src/LibraryPortal.tsx',
      '../../../modules/shivank-parent/frontend/src/ParentPortal.tsx',
      '../../../modules/nishta-exam/frontend/src/ExamPortal.tsx',
      '../../../modules/yash-finance/frontend/src/FinancePortal.tsx',
      '../../../modules/communication/frontend/src/CommunicationPortal.tsx',
    ];
    for (const rel of portalFiles) {
      const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
      assert.doesNotMatch(src, /location\.assign\(/, `${rel} must use location.replace`);
      assert.doesNotMatch(src, /location\.href\s*=\s*'\/erp'/, `${rel} must use location.replace`);
      assert.match(src, /window\.location\.replace\('\/erp'\)/, `${rel} must replace history on sign-out`);
    }
  });

  it('forces password change for all reset/created temp passwords and surfaces QR scanner on Student Dashboard', () => {
    const adminRoutes = readFileSync(new URL('../../../modules/shivank-admin/backend/src/routes.ts', import.meta.url), 'utf8');
    const studentPortal = readFileSync(new URL('../../../modules/dev-student/frontend/src/StudentPortal.tsx', import.meta.url), 'utf8');
    const qrView = readFileSync(new URL('../../../modules/qr-attendance/frontend/src/StudentQrAttendanceView.tsx', import.meta.url), 'utf8');

    assert.doesNotMatch(adminRoutes, /mustChangePassword:\s*!isStudent/);
    assert.doesNotMatch(adminRoutes, /mustChangePassword\s*=\s*!isStudent/);
    assert.match(adminRoutes, /deleteUserSessions\(String\(account\._id\)\)/);
    assert.match(studentPortal, /Scan QR \/ Mark Attendance/);
    assert.match(studentPortal, /openRequestTick=\{qrOpenTick\}/);
    assert.match(qrView, /Scan QR \/ Enter 6-Digit PIN/);
    assert.match(qrView, /campusos:qr-feature-hint-seen:v1/);
    assert.match(qrView, /Refresh Live Sessions/);
  });

  it('returns full department profile cards (leadership, staffDetails, student contact/guardian/attendance) without clipped directory tables', () => {
    const catalogSrc = readFileSync(new URL('../departmentCatalog.ts', import.meta.url), 'utf8');
    const adminRoutes = readFileSync(new URL('../../../modules/shivank-admin/backend/src/routes.ts', import.meta.url), 'utf8');
    const hodRoutes = readFileSync(new URL('../../../modules/shivank-faculty/backend/src/hodManagementRoutes.ts', import.meta.url), 'utf8');
    const adminDepts = readFileSync(new URL('../../../modules/shivank-admin/frontend/src/admin/AdminDepartmentsView.tsx', import.meta.url), 'utf8');
    const catalogUi = readFileSync(new URL('../../../modules/shivank-admin/frontend/src/admin/DepartmentCatalogPanel.tsx', import.meta.url), 'utf8');

    assert.match(catalogSrc, /leadership:\s*\{\s*hod,\s*deans\s*\}/);
    assert.match(catalogSrc, /AttendanceRecord\.aggregate/);
    assert.match(catalogSrc, /guardianContactName/);
    assert.match(catalogSrc, /guardianPhone/);
    assert.match(catalogSrc, /currentAddress/);
    assert.match(adminRoutes, /\.select\('_id loginId displayName email avatarUrl status assignments staffDetails'\)/);
    assert.match(hodRoutes, /\.select\('_id loginId displayName email avatarUrl status assignments staffDetails'\)/);
    assert.doesNotMatch(hodRoutes, /\.select\([^)]*passwordHash/);
    assert.match(adminDepts, /Open Department/);
    assert.doesNotMatch(adminDepts, /<th>Programs<\/th>/);
    assert.match(catalogUi, /StaffSummaryCard/);
    assert.match(catalogUi, /StudentSummaryCard/);
    assert.match(catalogUi, /ProfileDetailDrawer/);
    assert.match(catalogUi, /1\. Department Leadership/);
    assert.match(catalogUi, /6\. Students/);
    assert.match(catalogUi, /\+ Add First Program/);
  });

  it('enforces strict RBAC isolation in Quick Search (student, faculty, HOD, admin) and excludes passwordHash', async () => {
    const qsSrc = readFileSync(new URL('../../../apps/api/src/routes/quickSearch.ts', import.meta.url), 'utf8');
    assert.match(qsSrc, /requireAuthenticated/);
    assert.doesNotMatch(qsSrc, /\.select\([^)]*passwordHash/);
    assert.match(qsSrc, /CourseTeachingBinding/);
    assert.match(qsSrc, /limit\(5\)/);

    const { resolveQuickSearchScope } = await import('../../../apps/api/src/routes/quickSearch.ts');
    const deptA = '507f1f77bcf86cd799439011';

    assert.equal(
      resolveQuickSearchScope({ id: '1', loginId: 'IT1', displayName: 'Admin', assignments: [{ role: 'IT_CELL_ADMIN' }] }).tier,
      'college',
    );
    const hodScope = resolveQuickSearchScope({
      id: '2',
      loginId: 'HOD1',
      displayName: 'HOD A',
      assignments: [{ role: 'HOD', departmentId: deptA }],
    });
    assert.equal(hodScope.tier, 'department');
    assert.deepEqual(hodScope.departmentIds, [deptA]);

    assert.equal(
      resolveQuickSearchScope({ id: '3', loginId: 'HOD2', displayName: 'Unassigned HOD', assignments: [{ role: 'HOD' }] }).tier,
      'none',
    );
    assert.equal(
      resolveQuickSearchScope({ id: '4', loginId: 'FAC1', displayName: 'Faculty', assignments: [{ role: 'FACULTY', departmentId: deptA }] }).tier,
      'faculty',
    );
    const stuScope = resolveQuickSearchScope({
      id: '5',
      loginId: 'STU1',
      displayName: 'Student',
      studentId: 'STU-2026-001',
      assignments: [{ role: 'STUDENT', classId: 'BCA-2026-A' }],
    });
    assert.equal(stuScope.tier, 'student');
    assert.equal(stuScope.studentId, 'STU-2026-001');
  });

  it('generates deterministic sequential Student, Staff, and Class IDs with zero randomness', async () => {
    const { formatClassId, formatNextStaffId, formatNextStudentId } = await import('../idGenerator.ts');
    assert.equal(formatClassId('bca-fsd', 4, 'a'), 'BCA-FSD-S4-A');
    assert.equal(formatClassId('BTECH-AIML', 2, 'B'), 'BTECH-AIML-S2-B');

    assert.equal(formatNextStudentId(2025, 'BCA-FSD', []), '25BCAFSD001');
    assert.equal(formatNextStudentId(2025, 'BCA-FSD', ['25BCAFSD001', '25BCAFSD005', '25BCACS099']), '25BCAFSD006');

    assert.equal(formatNextStaffId('FAC', 'CSE', []), 'FAC-CSE-01');
    assert.equal(formatNextStaffId('FAC', 'CSE', ['FAC-CSE-01', 'FAC-CSE-03', 'FAC-LAW-09']), 'FAC-CSE-04');
    assert.equal(formatNextStaffId('STF', null, ['STF-002']), 'STF-003');
  });

  it('generates readable username-style login IDs (e.g. SAURABH101) for students and faculty', async () => {
    const { formatUsernameLoginId } = await import('../idGenerator.ts');
    assert.equal(formatUsernameLoginId('Saurabh Sharma', []), 'SAURABH101');
    assert.equal(formatUsernameLoginId('Saurabh Verma', ['SAURABH101', 'SAURABH105']), 'SAURABH106');
    assert.equal(formatUsernameLoginId('Dr. Rajesh Kumar', []), 'RAJESH101');
    assert.equal(formatUsernameLoginId('Prof. Anita Singh', ['RAJESH101']), 'ANITA101');
    assert.equal(formatUsernameLoginId('   ', [], 'STUDENT'), 'STUDENT101');
  });

  it('wires per-student enrolledCourses in department catalog and auto-enroll/programId sync in admin student flows', () => {
    const catalogSrc = readFileSync(new URL('../departmentCatalog.ts', import.meta.url), 'utf8');
    assert.match(catalogSrc, /export interface CatalogStudentCourseRef/);
    assert.match(catalogSrc, /StudentEnrollment\.find\(\{ studentId: \{ \$in: studentIds \}/);
    assert.match(catalogSrc, /enrolledCourses,/);

    const adminRoutesSrc = readFileSync(new URL('../../../modules/shivank-admin/backend/src/routes.ts', import.meta.url), 'utf8');
    assert.match(adminRoutesSrc, /async function resolveDepartmentProgram/);
    assert.match(adminRoutesSrc, /async function autoEnrollStudentInClassCourses/);
    assert.match(adminRoutesSrc, /await autoEnrollStudentInClassCourses\(/);
    assert.match(adminRoutesSrc, /enrolledCourseCount,/);

    const panelSrc = readFileSync(new URL('../../../modules/shivank-admin/frontend/src/admin/DepartmentCatalogPanel.tsx', import.meta.url), 'utf8');
    assert.match(panelSrc, /Enrolled Courses \(/);
  });

  it('preserves stealth /erp tab state with KeepAliveTab, F5 restore, and flat Browser Back/Forward without portal remount', async () => {
    const appSrc = readFileSync(new URL('../../../apps/web/src/App.tsx', import.meta.url), 'utf8');
    const shellSrc = readFileSync(new URL('../../components/src/PortalShell.tsx', import.meta.url), 'utf8');
    const mainSrc = readFileSync(new URL('../../../apps/web/src/main.tsx', import.meta.url), 'utf8');
    const navStateSrc = readFileSync(new URL('../../components/src/erpNavState.ts', import.meta.url), 'utf8');

    assert.doesNotMatch(appSrc, /pushState\(/);
    assert.match(appSrc, /readActivePortal\(/);
    assert.match(appSrc, /saveActivePortal\(/);
    assert.match(mainSrc, /readActivePortal\(/);

    assert.doesNotMatch(shellSrc, /<div key=\{activeNavId\}/);
    assert.match(shellSrc, /campusosErp:\s*true/);
    assert.match(shellSrc, /window\.addEventListener\('popstate'/);
    assert.match(shellSrc, /scrollByTabRef\.current\.set\(prevId,\s*window\.scrollY\)/);
    assert.match(shellSrc, /window\.scrollTo\(\{\s*top:\s*savedY\s*\}\)/);

    assert.match(navStateSrc, /validTabs\.includes\(saved as T\)/);
    assert.match(navStateSrc, /export function clearErpNavState/);

    // Verify allowlist validation & sign-out cleanup behavior with a mock sessionStorage.
    const store = new Map();
    const prevWindow = globalThis.window;
    globalThis.window = {
      sessionStorage: {
        get length() { return store.size; },
        key: (i) => Array.from(store.keys())[i] ?? null,
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); },
      },
    };
    try {
      const { saveActivePortal, readActivePortal, saveLastNavTab, readLastNavTab, clearErpNavState } = await import('../../components/src/erpNavState.ts');
      saveActivePortal('finance');
      assert.equal(readActivePortal(), 'finance');
      saveLastNavTab('finance', 'notices');
      assert.equal(readLastNavTab('finance', ['ledger', 'notices']), 'notices');
      assert.equal(readLastNavTab('finance', ['ledger']), null);
      store.set('unrelated:key', 'keep-me');
      clearErpNavState();
      assert.equal(readActivePortal(), null);
      assert.equal(readLastNavTab('finance', ['ledger', 'notices']), null);
      assert.equal(store.get('unrelated:key'), 'keep-me');
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }

    const portalFiles = [
      '../../../modules/shivank-admin/frontend/src/AdminPortal.tsx',
      '../../../modules/shivank-faculty/frontend/src/FacultyPortal.tsx',
      '../../../modules/dev-student/frontend/src/StudentPortal.tsx',
      '../../../modules/saurabh-library/frontend/src/LibraryPortal.tsx',
      '../../../modules/shivank-parent/frontend/src/ParentPortal.tsx',
      '../../../modules/nishta-exam/frontend/src/ExamPortal.tsx',
      '../../../modules/yash-finance/frontend/src/FinancePortal.tsx',
      '../../../modules/communication/frontend/src/CommunicationPortal.tsx',
    ];
    for (const rel of portalFiles) {
      const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
      assert.match(src, /usePersistedPortalNav/, `${rel} must use usePersistedPortalNav`);
      assert.match(src, /KeepAliveTab/, `${rel} must preserve tab state via KeepAliveTab`);
      assert.match(src, /clearErpNavState\(\)/, `${rel} must clear persisted nav state on sign-out`);
    }
  });
});
