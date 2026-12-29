# API contracts

## Current implementation

The API is mounted under `/api`; JSON responses use `{ data: ... }` on success and `{ error: "..." }` for handled errors. Zod validation errors return HTTP 400, duplicate keys 409, unauthenticated requests 401, and authorization/CSRF failures 403. Protected writes require `X-CSRF-Token` matching the signed-in session.

### Authentication (`/api/auth`)

- `GET /csrf` → `{ data: { token } }` and `Cache-Control: no-store`.
- `POST /login` body `{ loginId, password }` → `{ data: { signedIn: true } }`; CSRF required. Both IP and normalized login ID are throttled; successful requests do not count against failed-attempt limits.
- `GET /me` → actor identity, assignments and `mustChangePassword`; no-store.
- `POST /change-password` body `{ currentPassword, newPassword }` → `{ data: { changed: true } }`; CSRF required, other user sessions are deleted, and current session is regenerated.
- `POST /logout` → `{ data: { signedOut: true } }`; CSRF required.

When `mustChangePassword` is true, shared auth allows only `/auth/change-password`, `/auth/me`, and `/auth/logout`.

### Admin (`/api/admin`)

All routes require an authenticated active account. Any non-GET/HEAD/OPTIONS request requires CSRF. Role and scope checks are enforced by API middleware/handlers.

- `GET /dashboard` → `{ data: { students, faculty, departments, courses, feeCollection, pendingFees, attendance, examinations, recentActivity, notifications } }`. `students.value` counts active student login accounts (not canonical enrollment totals); it is college-wide for IT Cell/Principal and department-scoped for Dean/HOD. Faculty/department counts are also scoped for department administrators. Owner-module metrics not available to Admin remain `value: null` with a note.
- `GET /users?limit=&page=&q=&role=&status=` → `{ data: { items, total, page, pages } }`; maximum page size 100, page cap 10,000.
- `POST /users` body `{ displayName, email?, role, departmentId?, classId?, studentId? }` → 201 `{ data: { loginId, initialPassword } }`, no-store. Parent and IT Cell admin role assignment fail closed; `studentId` is only accepted for STUDENT; student accounts require `studentId` and `classId`.
- `PATCH /users/:id/status` body `{ status: "active" | "inactive" }` → `{ data: { id, status } }`.
- `POST /users/:id/reset-password` body `{}` → `{ data: { loginId, initialPassword } }`, no-store. Authorized based on the delegation matrix and scope; other sessions for target are deleted.
- `GET /departments?limit=&page=&q=` → `{ data: { items } }`.
- `GET /departments/:id` → `{ data: department }`.
- `POST /departments` and `PATCH /departments/:id` → `{ data: department }`.
- `PATCH /departments/:id/hod` body `{ loginId }` → `{ data: { departmentId, hodName, loginId } }`; chosen account must be active and already assigned HOD in that department.
- `GET /audit-logs?limit=&page=` → `{ data: { items } }`; college-wide visibility is limited to IT Cell/Principal, other admins see their own activity.
- `GET /settings/delegation` → `{ data: { delegationRules } }`; `PUT` with `{ delegationRules }` → `{ data: { delegationRules } }`; IT Cell only, configuration can narrow documented maximum grants.

The `limit` query parameter is an integer from 1 to 100; `page` is an integer from 1 to 10,000. Cross-module administrative summary contracts are not implemented until owning portals expose APIs. Local MongoDB/API startup, bootstrap duplicate protection, health, login, dashboard, web loading/proxy, and the Department partial unique index were verified on 2026-12-13; comprehensive mutation/authorization flows and automated tests remain unverified.

### Public website CMS
- `GET /api/public/website-content` → `{ data: WebsiteContent }`; published content is MongoDB-backed. `POST /api/public/admission-inquiries` accepts `{ name, phone, programme, company? }` and returns `{ data: { submitted: true } }`; limited to five submissions per IP per 15 minutes and validates programme against published options. `GET /api/public/website-media/:id` streams only approved stored image types.
- `/api/admin/website` is `IT_CELL_ADMIN`-only and inherits admin authentication/CSRF: `GET /content`, `PUT /content/:section` with `{ value }`, inquiry list/status/archive, and media list/upload/archive. Success responses use `{ data }`; errors use `{ error }`.
- Pure CMS policy/default tests pass (`npm run test:admin`); MongoDB runtime seed, media round-trip, and inquiry persistence remain pending execution with installed workspace dependencies.

### Smart Anti-Proxy QR Attendance (`/api/attendance`)

All routes require an authenticated active account; mutating requests require `X-CSRF-Token`. Uses existing `/api/comm/ws` WebSocket hub (`attendance:scan`, `attendance:locked`, `attendance:override`) for live headcount updates.

- `GET /buildings`, `POST /buildings`, `PATCH /buildings/:id`, `DELETE /buildings/:id` — campus building GPS fallback CRUD (writes limited to `IT_CELL_ADMIN`, `PRINCIPAL`, `DEAN`).
- `POST /sessions/start` — starts live QR session (`TEACHER_GPS` when `accuracy <= 25m`, else `BUILDING_FIXED`), returns ephemeral 32-byte `sessionSecret` solely to teacher/admin.
- `GET /sessions/active`, `GET /sessions/:id`, `PATCH /sessions/:id/controls` — resume, snapshot, or toggle `strictTwoFrame`, `pinEnabled`, or `phase` (`CHECK_IN` / `CHECK_OUT`).
- `GET /teacher/schedule` — live IST today timetable synced from `TimetableSlot` with `LIVE_NOW`/`UPCOMING`/`ENDED`, auto-matched `CampusBuilding` (`roomPrefixes`), and `suggestedScanMode` (`DUAL_SCAN` for labs).
- `POST /sessions/:id/lock` — invalidates QR/PIN, computes risk scores, selects Random-3 spot-check students.
- `PATCH /records/:id/override`, `POST /sessions/:id/manual-override` — immutable `auditLog`-tracked spot-check verification, proxy flag, or unscanned manual present (no `deviceHash`).
- `POST /sessions/:id/submit` — marks unscanned/incomplete dual-scan students `ABSENT` and idempotently syncs into `FacultyAttendanceSession` & `AttendanceRecord`.
- `GET /reports/sessions`, `GET /reports/drilldown` — teacher/HOD/admin reports with top-down `Department → Course → Session → Student` drill-down.
- `GET /student/active`, `POST /mark` (rate-limited, `STUDENT` only), `GET /student/history` — student active banner, QR/PIN submission with one-device lock & soft-flag geofencing.
