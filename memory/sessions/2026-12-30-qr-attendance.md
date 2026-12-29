# Session — 2026-12-30 (Smart Anti-Proxy QR Attendance Module)

## Goal

Plan and integrate a production-ready **Smart Anti-Proxy QR Attendance Module** into the existing College ERP on branch `new-test-design`, matching the repository's tech stack, session/CSRF auth, RBAC, WebSocket hub, aggregate attendance sync, and Swiss Academic Design System.

## Work completed

- Completed Phase 1 codebase discovery and obtained approval on `implementation_plan.md` (including role-aware hierarchy: Teacher direct Course → Class → Session; Admin/HOD top-down Department → Course → Session → Student drill-down).
- Installed minimal pure-JS frontend packages (`qrcode@^1.5.4`, `jsqr@^1.4.0`, `@types/qrcode@^1.5.6`) in `college-erp-web` using the single root `package-lock.json`.
- Created new Mongoose models (`CampusBuilding`, `QrAttendanceSession`, `QrAttendanceRecord`) avoiding naming collision with existing `dev-student` `AttendanceRecord`.
- Implemented shared isomorphic crypto/geofence/spot-check helpers (`modules/qr-attendance/shared/qrCrypto.ts`), Node HMAC service (`cryptoService.ts`), core lifecycle & sync service (`attendanceService.ts`), Admin Control Plane contract (`adminContract.ts`), and CSRF-protected REST router (`createQrAttendanceRouter`).
- Extended existing authenticated WS hub (`modules/communication/backend/src/wsHub.ts`) with `attendance:scan`, `attendance:locked`, and `attendance:override` events.
- Built Swiss Academic React views: `TeacherQrAttendanceView`, `StudentQrAttendanceView` (strict camera-only, zero file upload), `AdminQrAttendanceReports` (top-down drill-down), and `CampusBuildingsManager`.
- Wired module cleanly into `FacultyAttendanceDesk`, `AttendanceTimetableView`, and `AdminAttendanceView`.
- Added unit tests (`modules/qr-attendance/backend/test/qrPolicy.test.mjs`) and `"test:qr"` script.

## Files changed

- New: `modules/qr-attendance/{database/models/*,shared/*,backend/src/*,backend/test/qrPolicy.test.mjs,frontend/src/*}`
- Modified: `package.json`, `package-lock.json`, `apps/web/package.json`, `apps/api/tsconfig.json`, `apps/web/tsconfig.json`, `apps/api/src/server.ts`, `modules/communication/backend/src/wsHub.ts`, `modules/shivank-admin/backend/src/incidentHelpers.ts`, `modules/shivank-faculty/frontend/src/FacultyAcademicDesks.tsx`, `modules/dev-student/frontend/src/components/AcademicViews.tsx`, `modules/shivank-admin/frontend/src/AdminAcademicViews.tsx`.

## Decisions made

- Named new per-session record model `QrAttendanceRecord` to avoid colliding with `dev-student`'s aggregate `AttendanceRecord`.
- On **Final Submit** (and post-submit overrides), sync idempotently into existing `FacultyAttendanceSession` and `AttendanceRecord` using `computeSessionAttendanceDeltas`.
- Teacher view is action-first (assigned Course & Class directly); Admin/HOD view is top-down (`Department -> Course -> Session -> Student`).
- Enrollment checks prefer `StudentEnrollment` and fall back to active `StudentProfile.classId` when no enrollment documents exist for a course.
- `respectAttendanceWindow` defaults to `false` in Admin Control Plane (`qr-attendance` contract) and can be toggled by `IT_CELL_ADMIN`.

## API or schema changes

- New collections: `campusbuildings`, `qrattendancesessions`, `qrattendancerecords` (with unique `{ sessionId, studentId }` and partial unique `{ sessionId, deviceHash }`).
- New REST prefix: `/api/attendance/*` (`buildings`, `sessions/start`, `sessions/active`, `sessions/:id`, `sessions/:id/controls`, `sessions/:id/lock`, `records/:id/override`, `sessions/:id/manual-override`, `sessions/:id/submit`, `reports/sessions`, `reports/drilldown`, `student/active`, `mark`, `student/history`).
- Extended `/api/comm/ws` events with `attendance:scan`, `attendance:locked`, `attendance:override`.

## Security considerations

- Ephemeral 32-byte `sessionSecret` stored with `select: false`; returned only to active owner/admin.
- Opaque `erp1.<sessionId>.<slot>.<sig12>` token rotated locally every 5s (Web Crypto HMAC-SHA256); backend validates `currentSlot` and `currentSlot - 1` via `timingSafeEqual`.
- Optional Strict 2-Frame `A`/`B` 500ms split and 20s 6-digit PIN fallback.
- Geofencing soft-flags `OUTSIDE_RADIUS` / `GEO_UNAVAILABLE` (never hard-blocks).
- One-device lock enforced at MongoDB level via partial unique index; manual/system rows omit `deviceHash`.
- All mutating endpoints enforce session auth, `X-CSRF-Token`, Zod strict schemas, role checks, and rate limiting on `POST /mark`.

## Tests or checks

- `college-erp-web` `tsc --noEmit && vite build` passed.
- QR policy unit tests (`qrPolicy.test.mjs`): 5/5 passed.
- API build & full regression test suite results verified below before closing task.

## Open questions / next steps

- Mobile LAN testing of camera (`getUserMedia`), geolocation, and `crypto.subtle` requires HTTPS or `localhost`.
- End-to-end live MongoDB walkthrough recommended with 1 teacher and 2 student accounts across all 5 anti-proxy layers.

## Post-Build Audit & Low-Latency Optimization (2026-12-30)

- **Bug Fix (`StudentQrAttendanceView.tsx`):** Fixed critical camera-freeze bug where `scanLoop` stopped rescheduling after a failed scan (`400`/expired QR/network error); now clears stale A/B chunks and resumes scanning after 400ms cooldown.
- **Bug Fix (`TeacherQrAttendanceView.tsx`):** Reset `lastRenderedRef` when returning to `Live Session` tab so QR canvas never renders blank after viewing History.
- **Backend Latency (`attendanceService.ts`):**
  - Replaced `4N` per-session summary queries with `batchBuildSessionSummaries` (4 total queries using a single `QrAttendanceRecord.aggregate`).
  - Converted `lockQrSession`, `submitQrSession`, and `syncToLegacyAttendanceModels` to `bulkWrite` / `updateMany` / `{ ordered: false } insertMany`.
  - Replaced full `QrAttendanceRecord.find()` in `markStudentAttendance` with parallel indexed `countDocuments`.
- **Frontend Low-Network Latency (`qrClient.ts`, `StudentQrAttendanceView.tsx`, `TeacherQrAttendanceView.tsx`):**
  - Cached CSRF token (single auto-retry on stale `403`), cached Web Crypto `CryptoKey`, cached 20s PIN by `pinSlot`, and cached `deviceHash`.
  - Pre-warmed GPS with short-TTL cache (`getFastGpsSnapshot(600ms)`) so 5s QR tokens never expire waiting for indoor GPS.
  - Downsampled offscreen `jsQR` decode canvas to max `360px` wide; paused polling while `document.hidden`.
  - Incremental in-place WS `attendance:scan` updates (no REST refetch storm) + exponential backoff WS reconnect with catch-up sync.
  - In-place local updates on `override` and `manual-override` clicks.

## Clock Skew Fix (2026-12-30)

- Attached `X-Server-Time-Ms` response header on every `/api/attendance/*` response (`routes.ts`) and exposed it in CORS (`apps/api/src/server.ts`).
- Added pure Cristian RTT-midpoint + monotonic `performance.now()` helpers (`updateServerTimeAnchor`, `getSyncedNowMs`) in `qrCrypto.ts` (min-RTT winner, 10-min max anchor age).
- Updated `qrClient.ts` and `TeacherQrAttendanceView.tsx` to generate QR & PIN slots from `getSyncedServerNowMs()`, re-anchor on `visibilitychange` after `>30s` hidden, and display a subtle auto-sync note when `|offset| >= 3000ms`. Backend slot window kept strictly unchanged (`currentSlot` and `currentSlot - 1`).
- Added 4 unit tests to `qrPolicy.test.mjs` covering `+30s`/`-45s` skew, noisy 2G spike rejection, expiry refresh, monotonic clock jump immunity, and valid token signing from skewed wall clock.

## Automatic Timetable Integration (2026-12-30)

- Created `modules/qr-attendance/backend/src/timetableSync.ts` with pure IST (`Asia/Kolkata`) clock helpers, `resolveTimetableSlotForNow` (supports morning lecture + afternoon lab slots, 5m early / 10m late grace, live reschedule reflection), and `matchBuildingForRoom` (longest `roomPrefixes` match with department fallback).
- Fixed `getAttendanceWindowStatus` in `modules/shivank-faculty/backend/src/facultyAcademicService.ts` to use IST weekday (fixing UTC day bug 00:00–05:30 IST), filter `TimetableSlot` by `semester`, pick the active/upcoming slot instead of only the first slot, and return additive `lectureEndTime`, `room`, `slotType`, and `hasTimetableSlot`.
- Added `scheduleRef` snapshot to `QrAttendanceSession` so live sessions follow current timetable while historical sessions preserve original schedule.
- Added `GET /api/attendance/teacher/schedule` and updated `startQrSession` to auto-populate `scheduleRef`, auto-match `CampusBuilding` via room prefix, and auto-suggest `DUAL_SCAN` for labs.
- Updated `TeacherQrAttendanceView.tsx` with auto-synced **Today's Timetable** cards (one-click select + auto-select live slot) and scheduled time/room in active session header.
- Added 3 unit tests for IST crossover, live reschedule/multi-slot lab resolution, and room-prefix building matching.
