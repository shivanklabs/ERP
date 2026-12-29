# Database schema

## Runtime

The application connects to one MongoDB database selected by `MONGODB_URI` (example database name `college_erp`). Mongoose models are defined under `modules/shivank-admin/database/models/`. Mongo sessions are stored in the `sessions` collection by `connect-mongo`.

## Implemented Admin models

- **User** (`users`): normalized unique `loginId`, display name, optional normalized email, password hash (`select: false`), role assignments (`role`, optional department ObjectId, optional class ID, permissions), active/inactive status, `mustChangePassword`, stable optional `studentId`, optional `parentProfileId`, and soft-delete metadata. Timestamps enabled. Indexes cover role/status/deletion and unique sparse student ID; login ID is unique.
- **Department** (`departments`): unique code among non-deleted records (partial unique index), name, description, `hodUserId` reference, active/inactive status, soft-delete metadata, timestamps.
- **AuditLog** (`auditlogs`): action, actor User ObjectId and label, optional target ID/label, summary and mixed metadata. Indexes on action, actor ID and descending creation time. Passwords, tokens and unnecessary personal data must never be recorded.
- **AdminSetting** (`adminsettings`): unique key, mixed value and updater User ObjectId, timestamps. `role-delegation` stores assignable-role policy.
- **sessions** (connect-mongo): server session documents; reset/password-change invalidation deletes user sessions by matching serialized `session.userId`, and password change preserves only the current session until it is regenerated.

## Ownership boundary

Student login records carry a stable `studentId` reference only. Canonical student profiles/admissions remain owned by the Student Portal. Finance, examinations, timetable, attendance, parent links and other module schemas/services are not implemented here. No database-backed integration was verified in this environment.

## Website CMS models
- **WebsiteContent** (`websitecontents`): singleton key `public-site`, mixed validated section content, revision, updater reference, timestamps. Content includes website identity, header, hero, about, notices/events, academics, campus/gallery, portals, testimonials, footer, inquiry options, visibility/order, and copy.
- **AdmissionInquiry** (`admissioninquiries`): name, phone, programme, status (`new|contacted|resolved`), status audit actor/time, archive actor/time, timestamps. Indexed by status, deletion, and creation time.
- **websiteMedia.files/chunks**: MongoDB GridFS bucket `websiteMedia`, metadata includes MIME type, original name, uploader, archive marker; accepts JPEG/PNG/WebP up to 5 MiB after signature validation.

## Smart Anti-Proxy QR Attendance models (`modules/qr-attendance/database/models/`)

- **CampusBuilding** (`campusbuildings`): unique active `code` (partial index), `name`, optional `departmentId`, `lat`/`lng`, `defaultRadiusMeters` (default `50`), `roomPrefixes`, `status`, `deletedAt`.
- **QrAttendanceSession** (`qrattendancesessions`): `courseOfferingId`, `departmentId`, `classId`, `section`, `semester`, `date`, `topic`, `teacherUserId`, `sessionSecret` (`select: false`), `status` (`ACTIVE|LOCKED|SUBMITTED|CANCELLED`), `scanMode` (`SINGLE_SCAN|DUAL_SCAN`), `phase` (`CHECK_IN|CHECK_OUT`), `strictTwoFrame`, `pinEnabled`, `locationRef`, `startedAt`, `lockedAt`, `submittedAt`, `enrolledCount`, `spotCheckStudentIds`, `deletedAt`. Indexes on teacher active sessions, course/class/date/status, and department/course/date drill-down.
- **QrAttendanceRecord** (`qrattendancerecords`): distinct name from `dev-student`'s aggregate `AttendanceRecord`. Holds `sessionId`, `courseOfferingId`, `studentId`, `rollNumber`, `studentName`, `status` (`PRESENT|ABSENT|PENDING_CHECKOUT`), `source` (`QR_SCAN|PIN_ENTRY|MANUAL_OVERRIDE|SYSTEM_FINALIZE`), optional `deviceHash` (omitted on manual/system rows), `checkInAt`, `checkOutAt`, `scanMeta`, `flags`, `riskScore`, `spotCheckStatus`, and immutable `auditLog[]`. Unique indexes on `{ sessionId: 1, studentId: 1 }` and partial unique `{ sessionId: 1, deviceHash: 1 }` where `deviceHash` is a non-empty string.
