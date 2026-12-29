# Shared architecture

## Current implementation

The College ERP runs as a single **modular monolith** deployed on one Node.js process (`render.yaml`, `region: singapore`, `plan: free`) with **12 npm workspaces**, 9 domain modules, and a **Department-first `shared/academics-core/`** canonical layer:

- Frontend: `apps/web` (React 19, TypeScript, Vite 7, Swiss Academic Design System in `docs/UI_DESIGN_SYSTEM.md`, lazy-loaded portal chunks with isolated `vendor-react`, `history.pushState` routing).
- Backend: `apps/api` (Node.js, TypeScript, Express 5, Mongoose 8, Zod 4, `ws` 8, `connect-mongo` sessions, `helmet`, `cors`, `express-rate-limit`).
- **Department-first Academic Core (`shared/academics-core/`):** `Department -> Program -> AcademicTerm (AcademicSemester) -> CourseOffering -> TimetableSlot -> AcademicHoliday -> CampusBuilding -> StudentProfile -> StudentEnrollment -> AttendanceRecord`, keeping existing MongoDB collection names (`studentprofiles`, `studentenrollments`, `attendancerecords`, `courseofferings`, `timetableslots`, `academicholidays`, `campusbuildings`) intact via explicit collection options and registered at API bootstrap (`apps/api/src/server.ts`). All cross-module imports across `modules/`, `shared/`, and `apps/` point to `shared/academics-core/index.js` (enforced by `npm run lint:boundaries`).
- **Pure Read + Self-Service Student Portal (`dev-student`):** Owns strictly student self-service submissions/requests (`AssignmentSubmission`, `GatepassRequest`, `ProfileChangeRequest`, `ExamServiceRequest`, `PlacementApplication`, `StudentComplaint`, etc.). Institutional master data (`StudentProfile`, `StudentEnrollment`, `AttendanceRecord`) is read from `shared/academics-core`; official contact/guardian/address changes must go through `ProfileChangeRequest`, while only cosmetic `avatarUrl` uses the whitelisted `updateStudentDisplayPreferences` core helper. Zero sibling modules depend on `dev-student` for master data.
- **Shared utilities (`shared/`):**
  - `shared/auth/backend/`: `sessionAuth.ts` (including 5-minute `requireStepUpAuth`), `userSessionIndex.ts` (pure O(log n) indexed invalidation — zero `$regex` scan), `transaction.ts`, `cacheAdapter.ts` (`CacheAdapter` & `SocketRegistryAdapter`), `hierarchyGraph.ts`, `csrf.js`.
  - `shared/db/withTransaction.ts`: replica-set-aware ACID transaction wrapper with graceful standalone fallback.
  - `shared/utils/notificationOutbox.ts`: async MongoDB `NotificationOutbox` (`PENDING | PROCESSING | SENT | DEAD_LETTER`) with 5s poller and exponential backoff retries — **all 9 notification dispatch sites** enqueue via `enqueueNotificationOutbox` without blocking HTTP handlers.
- Modules: `shivank-admin` (`Program`, `AcademicTerm`, `academicStructureRoutes.ts`, `adminSystemRoutes.ts`, modular `frontend/src/admin/` views), `shivank-faculty`, `shivank-parent`, `dev-student` (pure Read + Self-Service Request Portal + `studentService.ts`, `studentPolicy.ts`), `saurabh-library`, `nishta-exam`, `yash-finance` (`Idempotency-Key` on receipts + step-up auth on reversals/budgets), `communication` (`wsHub.ts` with `disconnectUserSockets` code `4001`), and `qr-attendance` (`qrShared.ts`, `buildingService.ts`, `qrSessionCore.ts`, `qrScanService.ts`, `qrReportsService.ts`, `attendanceService.ts` facade).

## Authentication, security & campus-network reliability

- **NAT-safe rate limiting:** `loginLimiter` uses composite `ip:loginId` (15/15m, `skipSuccessfulRequests: true`), `loginIdLimiter` uses a distributed ceiling (50/15m + `[SECURITY_ALERT]`) to prevent single-attacker campus-wide lockouts, `forgotLimiter` uses `ip:contact`, and `commWriteLimiter` / `qrMarkLimiter` key by `req.session.userId`.
- **WebSocket revocation & jitter:** `disconnectUserSockets(userId)` closes active sockets (`code 4001`) on logout, password change/reset, admin session revoke, and account deactivation; WS clients use ±25% jittered exponential backoff.
- **Step-up re-authentication:** `POST /api/auth/step-up` grants a 5-minute `stepUpUntil` window enforced by `requireStepUpAuth` on finance reversals/budgets, Admin delegation/faculty-policy updates, and Exam result publishing.
- **Body limits & kill-switch:** Global `32kb` JSON cap with explicit route-level `5mb` (`/api/admin/website`) and `2mb` (`/api/admin/data`, `/api/faculty/hod/students/bulk-update`, `/api/library/manage/books/bulk`, `/api/library/manage/mappings/bulk`); `/api/attendance` uses independent `portalAvailabilityGuard('attendance')`.
- **Unified 3-way attendance sync:** `computeCanonicalAttendanceSummary` (`shared/academics-core/attendanceSync.ts`) and `withTransaction` protect QR submission (`attendanceService.ts`), Faculty manual edits (`facultyAcademicService.ts`), and Admin attendance overrides (`academicAdminRoutes.ts`).

## Automated verification & boundary guardrails

- `npm run lint:boundaries` (`tools/check-module-boundaries.mjs`): scans `modules/`, `shared/`, and `apps/` blocking cross-module imports of internal academic models.
- All 11 automated suites: `test:admin` (32), `test:qr` (15), `test:parent` (11), `test:comm` (10), `test:faculty` (9), `test:core` (7), `test:student` (6), `test:exam` (5), `test:hierarchy` (5), `test:library` (4), `test:finance` (3 unit + 1 env-gated HTTP integration).
