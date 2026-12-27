# Admin Portal (`modules/shivank-admin`) — Complete Master Documentation & Research Dossier

> **Generated:** 2026-12-28  
> **Scope:** Complete record of every file, database model, API endpoint, middleware, frontend screen, security rule, test, known bug, and Git commit in `modules/shivank-admin` from project start (`2026-12-13`, `c109aed`) through current HEAD (`2026-12-26`, `ee12fd0` / PR #97).  
> **Purpose:** Single source of truth for research, onboarding, auditing, and planning future upgrades.

---

## 1. Module Overview & Role in ERP

- **Owner:** Shivank (`shivank-admin`)
- **Mount Points (in `apps/api/src/server.ts`):**
  - `/api/admin` → `adminRouter` (`modules/shivank-admin/backend/src/routes.ts`)
  - `/api/public` → `createWebsitePublicRouter(publicInquiryLimiter)` (`websitePublicRoutes.ts`)
  - `/api/public` → `createFacultyAccountRequestPublicRouter(publicInquiryLimiter)` (`facultyAccountRequestRoutes.ts`)
- **Frontend Route:** `/admin` (lazy-loaded `AdminPortal.tsx`, `~34.3 kB` gzip)
- **Authorized Roles:**
  - `IT_CELL_ADMIN` (Rank 100 — full Super Admin, system controls, Website CMS, Data Control Center, all cross-portal DB overrides)
  - `PRINCIPAL` (Rank 90 — college-wide academic/department/user oversight, Dean & HOD assignment)
  - `DEAN` (Rank 70 — multi-department oversight; default login now routes to `/faculty`, Admin endpoints remain scoped)
  - `HOD` (Rank 50 — single/assigned department oversight; default login routes to `/faculty`, Admin endpoints remain scoped)
  - `CLASS_MENTOR` (Rank 35 — legacy compatibility role scoped to assigned `classId` for student onboarding/attendance/gatepasses)
- **Key Design Decisions:**
  - Unified **Swiss Academic Design System** (`PortalShell`, `PageHeader`, `SectionBlock`, `FilterToolbar`, `DialogModal`, `StatusBadge`, `EmptyState`, `InlineNotice`, `SwissIcon`).
  - **Single Unified Super Admin Console** (PR #93): topbar portal switcher is **hidden** for `IT_CELL_ADMIN` (`portalSwitcher={isItCellAdmin ? undefined : portalSwitcher}`) so Admin operates from one console while direct URLs & backend cross-portal access remain intact.
  - **Shared Institutional Hierarchy Graph (DAG)** (`shared/auth/backend/hierarchyGraph.ts`): 15s TTL in-memory graph invalidated immediately on Admin structural mutations (`DEPARTMENTS`, `HOD`, `FACULTY`, `DEAN`, `RESTORE`, `COMM_GROUP`).
  - **Strict CSRF + Zod + Soft-Delete + AuditLog** on all mutating endpoints.

---

## 2. Complete File Inventory (`modules/shivank-admin/`)

### 2.1 Backend Source (`backend/src/`) — 14 files
| File | Size | Purpose |
|---|---:|---|
| `routes.ts` | 117,117 B | Core `adminRouter`: dashboard, departments, deans, HODs, dept faculty, users, student profiles, password resets, gatepasses, notifications, reports, system health/sessions/settings/errors/escalations/recovery vault, faculty policy, role details. |
| `academicAdminRoutes.ts` | 40,377 B | Scoped CRUD for Course Offerings (`/academics`), Timetable Slots (`/timetable`), and Attendance (`/attendance`, `/attendance/mark`, `/attendance/:id`). |
| `superAdminDataRoutes.ts` | 25,414 B | `IT_CELL_ADMIN`-only direct DB override center (`/api/admin/data/*`): Student 360°, Attendance override, Finance invoice void, Faculty & duties, Comm groups membership, Exam results publish/override, Library force-return & fine waive. |
| `facultyAccountRequestRoutes.ts` | 17,375 B | Public faculty self-registration (`GET /departments`, `POST /faculty-account-requests`) + Admin/Dean/HOD review queue (`approve` / `reject` with `later | requested | override` assignment modes + Brevo email temp credentials). |
| `facultyReplacementRoutes.ts` | 15,067 B | HOD/Dean requests to replace a faculty member with full replacement profile; Admin/Principal approval creates new account and optionally deactivates outgoing account. |
| `websiteAdminRoutes.ts` | 13,350 B | CMS editor routes for public college website sections, admission inquiry triage, and GridFS media upload/delete. |
| `websiteContentValidation.ts` | 8,527 B | Strict Zod validation schemas for all public website CMS sections and safe URL checks. |
| `securityPolicy.ts` | 8,328 B | `canManageTarget()`, `csrfMatches` wrappers, `buildNameLoginIdSlug()`, `isDeliverableEmailDomain()`, `normalizeValidPhone()`, role delegation defaults. |
| `examAdminRoutes.ts` | 7,442 B | Read-only live Examination Cell overview feed (`/api/admin/examinations/overview`). |
| `websitePublicRoutes.ts` | 5,500 B | Public routes for serving cached website content (60s/SWR), admission inquiry submission (rate-limited), and GridFS media streaming (30d cache). |
| `incidentHelpers.ts` | 3,766 B | `sanitizeRequestPath()`, `detectModuleFromPath()`, `shouldBlockPortalRequest()`, `computeAgeHours()`, `PortalControlsPolicy` types. |
| `academicAdminPolicy.ts` | 3,738 B | `isValidClockTime()`, `isStartBeforeEnd()`, `isSafeOptionalHttpsUrl()`, `computeAttendanceDelta()`, `computeMonthlyAttendanceUpdate()`. |
| `websitePolicy.ts` | 1,572 B | `isSafeWebsiteHref()` (XSS/protocol guard) and `websiteImageMatchesMime()` (JPEG/PNG/WebP magic-byte check). |
| `websiteMedia.ts` | 825 B | GridFS bucket helper for `websiteMedia`. |

### 2.2 Backend Scripts (`backend/scripts/`) — 2 files
- `bootstrapAdmin.ts` (1,260 B) — CLI bootstrap for initial `IT_CELL_ADMIN` account (loads `.env` without hard dependency).
- `seed-website-content.ts` (1,659 B) — Seeds `defaultWebsiteContent` into `WebsiteContent` collection.

### 2.3 Backend Tests (`backend/test/`) — 4 files (25 unit tests, 100% passing)
- `academicAdminPolicy.test.mjs` — clock time validation, HTTPS URL guard, attendance delta & monthly rollup.
- `incidentHelpers.test.mjs` — path sanitization, module detection, maintenance kill-switch exemption for `IT_CELL_ADMIN`, age hours.
- `securityPolicy.test.mjs` — HOD peer block, dept scope, class mentor scope, CSRF check across POST/PUT/PATCH/DELETE, studentId guard, narrowed delegation rules, announcement scope, studentDetailsAllowedForRole, default academic window.
- `websiteCms.test.mjs` — default website content schema integrity, `isSafeWebsiteHref()`, magic-byte MIME verification.

### 2.4 Database Models (`database/models/`) — 10 files
| Model | File | Key Fields & Indexes |
|---|---|---|
| `User` | `User.ts` | `loginId` (unique, uppercase), `displayName`, `email` (sparse, lower), `avatarUrl` (max 280KB), `staffDetails` (`employeeCode`, `designation`, `qualification`, `specialization`, `experienceYears`, `joiningDate`, `phone`, `alternateEmail`, `currentAddress`), `passwordHash` (`select: false`), `assignments[]` (`role`, `departmentId`, `classId`, `permissions`), `status` (`active|inactive`), `mustChangePassword`, `preferredNotificationChannel` (`email|whatsapp|sms|in_app`), `studentId` (unique sparse), `parentProfileId` (unique sparse), soft-delete fields. Compound indexes: `(assignments.role, status, deletedAt)`, `(assignments.departmentId, assignments.role, status, deletedAt)`, `(email, deletedAt)`. |
| `Department` | `Department.ts` | `code` (unique partial where `deletedAt: null`), `name`, `description`, `hodUserId` (ref `User`), `status`, soft-delete fields. |
| `AuditLog` | `AuditLog.ts` | `action` (indexed), `actorId` (indexed), `actorLabel`, `targetId`, `targetLabel`, `summary`, `metadata`, `createdAt` (indexed desc, immutable). |
| `AdminSetting` | `AdminSetting.ts` | `key` (unique: `'role-delegation'`, `'portal-controls'`, `'faculty-access-policy'`), `value` (Mixed), `updatedBy`. |
| `SystemErrorEvent` | `SystemErrorEvent.ts` | `requestId`, `module`, `method`, `path`, `statusCode`, `errorType`, `messageSummary`, `actorLoginId`, `resolved`, `resolvedBy`, `resolvedAt`, `resolutionNote`. **TTL index: auto-expires after 30 days.** |
| `PasswordResetCode` | `PasswordResetCode.ts` | `userId`, `email` (holds email or `phone:<last10>`), `codeHash` (`select: false`), `attempts` (max 10), `expiresAt` (**TTL 0s**), `usedAt`. |
| `FacultyAccountRequest` | `FacultyAccountRequest.ts` | Self-registration payload: `displayName`, `email`, `phone`, `alternateEmail`, `requestedRole`, `isSubjectTeacher`, `subjectsTaught`, `departmentId/Code/Name`, `employeeCode`, `designation`, `qualification`, `specialization`, `experienceYears`, `joiningDate`, `assignedClassSection`, `employmentType`, `gender`, `dateOfBirth`, `emergencyContact`, `cabinRoom`, `highestDegreeUniversity`, `passingYear`, `currentAddress`, `remarks`, review fields. |
| `FacultyReplacementRequest` | `FacultyReplacementRequest.ts` | `requestedBy/LoginId/Name/Role`, `departmentId/Code/Name`, `outgoingUserId/LoginId/Name/Role`, `reason`, `effectiveDate`, `deactivateOutgoing`, embedded `replacement` profile, `status` (`pending|approved|rejected`), review fields, `createdUserId/LoginId`. |
| `WebsiteContent` | `WebsiteContent.ts` | `key` (unique, default `'public-site'`), `content` (Mixed), `revision`, `updatedBy`. |
| `AdmissionInquiry` | `AdmissionInquiry.ts` | `name`, `phone`, `programme`, `status` (`new|contacted|resolved`), `statusUpdatedBy/At`, soft-delete fields. |

### 2.5 Frontend Source (`frontend/src/`) — 11 files
| Component File | Size | Purpose |
|---|---:|---|
| `AdminPortal.tsx` | 114,503 B | Main shell, login/temp-password screen, 24 sidebar sections, `Dashboard`, `Departments` (incl. HOD assign/remove, Faculty Manage/Switch, **Manage Deans** modal), `Users`/`Students`/`Faculty` tabs, `AuditLogs`, `Settings`, `IntegrationView`. |
| `AdminAcademicViews.tsx` | 44,805 B | `AdminAcademicsView` (Courses CRUD), `AdminTimetableView` (Timetable CRUD), `AdminAttendanceView` (Attendance ledger & mark/edit). |
| `SuperAdminDataCenter.tsx` | 25,853 B | Lazy-loaded (`4.03 kB` gzip) **`Data Control`** panel with **6 tabs**: Student 360° (attendance override), Faculty & Duties, **Exams** (publish/unpublish override), Finance Invoices (void), **Library** (force-return / waive fine), Comm Groups (add/remove members). |
| `AdminIntegrationViews.tsx` | 24,930 B | `GatePassesView`, `AdminNotificationsView` (auto-emails via Brevo), `AdminReportsView`. |
| `SuperAdminViews.tsx` | 23,131 B | `SystemHealthView`, `ActiveSessionsView` (online/offline dot + force logout). |
| `AdminRoleDetailsAndReplacements.tsx` | 22,333 B | Full Role Details modal (photo, staff/student profile edit) + HOD/Dean Faculty Replacement request/approval view. |
| `IncidentRecoveryViews.tsx` | 20,808 B | `ErrorLogsView`, `EscalationsQueueView`, `RecoveryVaultView` (soft-deleted Users & Departments restore). |
| `WebsiteContentEditor.tsx` | 19,558 B | Full public College Website CMS editor + media library + admission inquiries triage. |
| `FacultyRequestsView.tsx` | 17,516 B | Faculty account request approval queue (`Assign Later / Requested / Override` + Brevo credential dispatch status). Reusable inside both Admin and HOD portals. |
| `AdminExamView.tsx` | 14,086 B | Live Examination Cell overview table inside Admin Operations. |
| `FacultyPolicySettings.tsx` | 7,883 B | Dynamic capability matrix editor controlling Faculty Portal role permissions stored in `AdminSetting('faculty-access-policy')`. |

### 2.6 Shared (`shared/`) — 1 file
- `websiteContent.ts` (30,183 B) — Default website content JSON structure, section ordering, campus slides, programme directory, contact/footer data.

---

## 3. Complete Backend API Route Map

### 3.1 Mounted Sub-Routers inside `routes.ts`
| Line | Mount | Router |
|---:|---|---|
| 48 | `/api/admin/data` | `superAdminDataRouter` *(see **CRITICAL BUG NOTE** in Section 6!)* |
| 194 | `*` | `requireAuthenticated` |
| 195 | `*` | CSRF validation middleware (`X-CSRF-Token` on mutating methods) |
| 201 | `/api/admin/website` | `websiteAdminRouter` |
| 202 | `/api/admin` | `academicAdminRouter` |
| 2389 | `/api/admin/examinations` | `examAdminRouter` |
| 2390 | `/api/admin/faculty-replacements` | `facultyReplacementRouter` |
| 2391 | `/api/admin/faculty-account-requests` | `facultyAccountRequestAdminRouter` |

### 3.2 Core Routes (`routes.ts` — 38 endpoints)
- `GET /dashboard` — `IT_CELL_ADMIN, PRINCIPAL, DEAN, HOD` (live Course, Finance, Attendance, Exam, User metrics scoped by dept)
- `GET /departments` — `...adminRoles` (includes `hodName`, `deanNames[]`, `facultyCount`)
- `GET /deans` — `IT_CELL_ADMIN, PRINCIPAL`
- `PATCH /deans/:userId/departments` — `IT_CELL_ADMIN, PRINCIPAL` (multi-dept atomic update + `invalidateHierarchyGraph()`)
- `POST /departments` — `IT_CELL_ADMIN, PRINCIPAL`
- `PATCH /departments/:id` — `IT_CELL_ADMIN, PRINCIPAL, DEAN, HOD` (+ `invalidateHierarchyGraph()`)
- `PATCH /departments/:id/hod` — `IT_CELL_ADMIN, PRINCIPAL, DEAN` (assign/promote/remove with FACULTY fallback, executive guard, rollback on error, `invalidateHierarchyGraph()`)
- `GET /departments/:id/faculty` — `...adminRoles` (current members + add/switch candidates)
- `PATCH /departments/:id/faculty` — `...adminRoles` (enforces single dept per faculty, Switch Dept, unassigned pool, `P0-01` cross-dept poaching & executive role guard added in PR #97)
- `GET /departments/:id` — `...adminRoles, FACULTY`
- `GET /users` — `...adminRoles, CLASS_MENTOR` (includes live `isOnline` indicator)
- `POST /users` — `...adminRoles, CLASS_MENTOR` (6-char temp password, name-based loginId for faculty/staff, auto Brevo email dispatch)
- `GET /users/:id/details` & `PUT /users/:id/details` — `...adminRoles, CLASS_MENTOR`
- `PATCH /users/:id/status` — `...adminRoles, CLASS_MENTOR` (soft activate/deactivate)
- `POST /users/:id/reset-password` — `...adminRoles, CLASS_MENTOR` (generates 6-char temp password, auto-dispatches via user's preferred channel)
- `GET /students/:studentId/profile` & `PUT /students/:studentId/profile` — `...adminRoles, CLASS_MENTOR`
- `GET /audit-logs` — `...adminRoles`
- `GET /reports` — `...adminRoles`
- `GET /gatepasses` & `PATCH /gatepasses/:id/decision` — `...adminRoles, CLASS_MENTOR`
- `GET /notifications` & `POST /notifications` — `...adminRoles, CLASS_MENTOR` (auto Brevo email to recipients)
- `GET /settings/delegation` & `PUT /settings/delegation` — `IT_CELL_ADMIN`
- `GET /settings/faculty-policy` & `PUT /settings/faculty-policy` — `IT_CELL_ADMIN`
- `GET /system/health` — `IT_CELL_ADMIN`
- `GET /system/sessions` & `POST /system/sessions/:userId/revoke` — `IT_CELL_ADMIN`
- `GET /system/settings` & `PUT /system/settings` — `IT_CELL_ADMIN` (maintenance mode & per-module kill switches)
- `GET /system/errors` & `PATCH /system/errors/:id/resolve` — `IT_CELL_ADMIN`
- `GET /system/escalations` — `IT_CELL_ADMIN`
- `GET /system/deleted` & `POST /system/restore` — `IT_CELL_ADMIN` (now includes `runValidators: true` + `invalidateHierarchyGraph()`)

### 3.3 Academics, Timetable & Attendance (`academicAdminRoutes.ts` — 12 endpoints)
- `GET /academics`, `POST /academics`, `PATCH /academics/:id`, `DELETE /academics/:id`
- `GET /timetable`, `POST /timetable`, `PATCH /timetable/:id`, `DELETE /timetable/:id`
- `GET /attendance`, `POST /attendance/mark`, `PATCH /attendance/:id`

### 3.4 Super Admin Direct Data Control (`superAdminDataRoutes.ts` — 12 endpoints, `IT_CELL_ADMIN` only)
- `GET /data/student?q=` (Student 360° profile + attendance + invoices + gatepasses)
- `PATCH /data/attendance/:recordId` (direct override + AuditLog)
- `GET /data/finance/invoices?q=`
- `PATCH /data/finance/invoices/:invoiceNo/void` (soft-void + reason + AuditLog)
- `GET /data/faculty?q=` (roles, departments, active appointments)
- `GET /data/comm/groups?q=`
- `PATCH /data/comm/groups/:groupId/members` (`add` / `remove` + `invalidateHierarchyGraph()`)
- `GET /data/exams?q=` (ExamResult list)
- `PATCH /data/exams/results/:id` (override `resultStatus` / `isPublished` + reason + AuditLog)
- `GET /data/library?q=` (BookIssue list & fines)
- `PATCH /data/library/issues/:id/waive` (waive pending fine + reason + AuditLog)
- `PATCH /data/library/issues/:id/return` (force-return + reason + AuditLog)

### 3.5 Website CMS & Public (`websiteAdminRoutes.ts` + `websitePublicRoutes.ts` — 11 endpoints)
- Admin (`/api/admin/website/*`): `GET /content`, `PUT /content/:section`, `GET /inquiries`, `PATCH /inquiries/:id/status`, `DELETE /inquiries/:id`, `GET /media`, `POST /media`, `DELETE /media/:id`
- Public (`/api/public/*`): `GET /website-content`, `POST /admission-inquiries` (rate-limited), `GET /website-media/:id`

### 3.6 Faculty Requests, Replacements & Exam Overview (9 endpoints)
- Public: `GET /api/public/departments`, `POST /api/public/faculty-account-requests`
- Admin: `GET /api/admin/faculty-account-requests`, `PATCH /api/admin/faculty-account-requests/:id/review`
- Replacements: `GET /api/admin/faculty-replacements`, `POST /api/admin/faculty-replacements`, `PATCH /api/admin/faculty-replacements/:id/decision`
- Exams: `GET /api/admin/examinations/overview`

---

## 4. Admin Frontend Sidebar Structure (`AdminPortal.tsx` — 24 sections)

| Group | Sections |
|---|---|
| **Overview** | `Dashboard`, `Data Control` *(IT_CELL_ADMIN only, lazy `SuperAdminDataCenter`)* |
| **Management** | `Users & Roles`, `Students`, `Faculty`, `Faculty requests`, `Departments` *(HOD assign/remove, Faculty manage/switch, Manage Deans)*, `Finance overview`, `Academics` |
| **Operations** | `Timetable`, `Attendance`, `Examinations`, `Gate passes`, `Notifications`, `Communication` *(embedded `EmbeddedCommDesk`)*, `Reports` |
| **System** | `System health`, `Active sessions`, `Error logs`, `Escalations`, `Recovery vault`, `Website content`, `System settings`, `Audit logs` |

---

## 5. Security & Audit Controls Already Enforced
- Session auth (`express-session` + `connect-mongo`, `httpOnly`, `sameSite: 'strict'`, `secure` in prod, `touchAfter: 3600`).
- Double-checked CSRF token (`timingSafeEqual`) on mutating routes (with fresh `/api/auth/csrf` fetch on login/logout/change-password).
- Rate limiting on login, IP+loginId, OTP recovery, Login ID changes, and public inquiry/registration forms.
- Password hashing via `bcryptjs` (cost 12 on passwords, 10 on OTP codes); `passwordHash` & `codeHash` have `select: false`.
- Strict Zod schemas, `escapeRegex()` helper on MongoDB regex queries, soft-deletes (`deletedAt`, never hard-delete on operational records).
- Every sensitive action writes an immutable `AuditLog` entry.
- `P0-01` fix (PR #97): `PATCH /departments/:id/faculty` blocks HOD/Dean from poaching other departments' faculty or modifying executive accounts.
- `P1-04` fix (PR #97): `PATCH /departments/:id/hod` blocks `DEAN` from promoting `PRINCIPAL`/`DEAN` accounts as HOD.

---

## 6. Critical Wiring Bug (Fixed in PR #98)

> [!NOTE]
> **FIXED (`routes.ts:48` → `routes.ts:203`):**  
> `adminRouter.use('/data', superAdminDataRouter);` was previously mounted at **line 48** — before `requireAuthenticated` (line 194) and the CSRF middleware (line 195). It is now mounted **after** both middlewares so `/api/admin/data/*` strictly authenticates `IT_CELL_ADMIN` and enforces CSRF tokens on every mutation.

---

## 7. Complete Chronological Git History (`modules/shivank-admin` — 70 commits)

| Hash | Date | Author | Change Summary |
|---|---|---|---|
| `ee12fd0` | 2026-12-26 | shivanklabs | fix(erp): resolve all 12 verified audit bugs (P0-01, P1-01..04, P2-01..04, P2-06..08) & add AUDIT_REPORT/FIX_TRACKER |
| `70d254b` | 2026-12-26 | shivanklabs | fix(admin): exclude Data Control from IntegrationView fallback and guard undefined selected.title |
| `6a34c6d` | 2026-12-26 | shivanklabs | feat(admin): hide topbar portal switcher for IT_CELL_ADMIN & add Exams/Library direct DB override tabs to Data Control Center |
| `0423ec5` | 2026-12-26 | shivanklabs | feat(dean): grant multi-department full authority, fix mayAssign() & timetable scope leak, add Admin Manage Deans UI |
| `a4893de` | 2026-12-26 | shivanklabs | feat(admin): add lazy-loaded Super Admin Unified Data Control Center (Student 360, Faculty, Finance, Comm Groups) |
| `b8e7e11` | 2026-12-26 | shivanklabs | feat(admin): enforce single department per faculty with Switch Department flow |
| `f654edf` | 2026-12-26 | shivanklabs | fix(admin): allow unassigning faculty into unassigned FACULTY pool and clean placeholder on re-add |
| `cb41eec` | 2026-12-26 | shivanklabs | feat(admin): add Department Faculty manager (view, add existing faculty, remove, live graph invalidation) |
| `df9912d` | 2026-12-26 | shivanklabs | fix(auth): redirect directly to /erp login page on logout across all portals |
| `ff05172` | 2026-12-26 | shivanklabs | fix(admin): preserve FACULTY role when removing HOD and allow re-assigning orphaned accounts |
| `771d7f7` | 2026-12-26 | shivanklabs | perf(db): tune Mongoose connection pool and add hot compound indexes for launch readiness |
| `c9e2422` | 2026-12-26 | shivanklabs | feat(auth): add shared Institutional Hierarchy Graph (DAG) and O(1) scope maps across Faculty, Comm, and Admin |
| `9710de4` | 2026-12-26 | shivanklabs | feat(hod,admin): add search-first quick student lookup and strictly scope dashboard attendance/finance metrics by department |
| `bd5a434` | 2026-12-26 | shivanklabs | feat(admin): allow assigning any active Faculty/HOD to a department and add Remove HOD button |
| `cf3dd43` | 2026-12-26 | shivanklabs | fix(qa): show No records yet on connected feeds, fix modal viewport clipping, sync document.title, and show alert permission badge |
| `786ccc6` | 2026-12-26 | shivanklabs | feat(admin,comm): unify FACULTY role, add HOD assign-later/override approval, show email dispatch status, and close group detail bypass |
| `e10101f` | 2026-12-26 | shivanklabs | feat(admin,comm): connect live Finance/Attendance/Courses/Exam dashboard metrics and strict class+course group visibility with HOD default membership |
| `e8a9aa3` | 2026-12-26 | shivanklabs | feat(email): auto-email temp credentials on new user creation and email announcements to students/faculty |
| `944b8d9` | 2026-12-26 | shivanklabs | fix(security): harden auth/recovery CSRF, rate limits, regex escaping, logout cleanup, and auto-join race |
| `331a2c2` | 2026-12-26 | shivanklabs | feat(admin): auto-dispatch credentials via preferred channel on admin password reset |
| `313ddc1` | 2026-12-26 | shivanklabs | feat(auth,admin): add email/phone OTP recovery choice, strict email/phone checks, and live online/offline dot |
| `82c4902` | 2026-12-26 | shivanklabs | fix(auth): check CSRF before rate limit, raise campus IP limits, and fetch fresh CSRF on login in all portals |
| `862a995` | 2026-12-26 | shivanklabs | feat(notifications): enforce single user-preferred channel (email/whatsapp/sms/in_app) |
| `5d76a01` | 2026-12-26 | shivanklabs | feat(auth,admin): add auto Email/WhatsApp dispatch, OTP recovery, and Login ID change |
| `65512b3` | 2026-12-26 | shivanklabs | feat(admin,faculty): add login/logout audit timestamps and faculty self-registration request workflow |
| `f6d9c92` | 2026-12-26 | shivanklabs | perf(admin,faculty): instant shell hydration and parallel auth/bootstrap on refresh |
| `a372080` | 2026-12-25 | shivanklabs | perf(api): reuse mongo client with touchAfter, SWR website-content cache, 30d images, and lean auth projection |
| `027a71a` | 2026-12-25 | shivanklabs | fix(admin): move searchSuggestions hooks above early returns to fix React error #310 |
| `9bb4285` | 2026-12-25 | Shivank singh | Merge pull request #47 from shivanklabs/shivank |
| `3efc368` | 2026-12-25 | shivanklabs | perf(web,api): lazy-load all 8 portals, cache public website-content 60s, and immutable /assets headers |
| `19ab38e` | 2026-12-24 | shivanklabs | feat(comm): add server-side channel separation and embed EmbeddedCommDesk in all 6 portals |
| `bc0b2c4` | 2026-12-24 | Shivank singh | Merge pull request #43 from shivanklabs/ham_communication_module |
| `378c047` | 2026-12-24 | shivanklabs | feat(search): add reusable SearchSuggestInput and wire autocomplete across all portals |
| `a9e4895` | 2026-12-24 | shivanklabs | feat(admin): generate name-based login IDs for faculty and staff accounts |
| `52ee8d2` | 2026-12-24 | shivanklabs | feat(ui): add faculty temp-password form and surface exact API errors with requestId |
| `871af47` | 2026-12-24 | shivanklabs | fix(admin): mark Finance/Exam connected and preserve sessions on password reset |
| `77692ae` | 2026-12-24 | shivanklabs | feat(parent): restore Parent Portal routing and Guardian links button in Admin UI |
| `b575056` | 2026-12-24 | shivanklabs | fix(build): resolve TypeScript, shared UI, and lockfile errors blocking Render deploy |
| `ab78c46` | 2026-12-24 | shivanklabs | feat(admin): connect Operations Examinations tab to live Examination Cell data |
| `37605bb` | 2026-12-24 | shivanklabs | feat(admin): add full role details with photo and HOD/Dean faculty replacement requests |
| `145d565` | 2026-12-23 | shivanklabs | fix(web): expose all 8 portals on public website header, portal grid, and login gateway |
| `2f8f19a` | 2026-12-23 | shivanklabs | feat(admin): expose all 8 portals in switcher, health diagnostics, error filters, and controls |
| `019b649` | 2026-12-23 | shivanklabs | Merge remote-tracking branch 'origin/main' into shivank |
| `305d049` | 2026-12-23 | shivanklabs | feat(admin): add Super Admin health, sessions, portal controls, error logs, escalations, and recovery vault |
| `5a8520f` | 2026-12-23 | shivanklabs | feat(admin): add Faculty Portal access policy matrix and app routing |
| `e02ee21` | 2026-12-23 | shivanklabs | chore(seed): remove 50-student sample seed script |
| `6828148` | 2026-12-18 | shivanklabs | fix(seed): annotate courseDocs type for strict TypeScript build |
| `02d386b` | 2026-12-18 | shivanklabs | feat(seed): add 50-student multi-portal demo seed script |
| `e264a2c` | 2026-12-18 | shivanklabs | fix(auth): use 6-character passwords and direct permanent passwords for students |
| `876b8e0` | 2026-12-18 | shivanklabs | feat(admin): add scoped Academics, Timetable, and Attendance management |
| `c8f2599` | 2026-12-18 | shivanklabs | fix(admin): restore role dropdown in Create faculty modal |
| `f9836c9` | 2026-12-17 | shivanklabs | fix(admin): reuse existing escapeRegex helper in routes |
| `5f8e15a` | 2026-12-17 | shivanklabs | feat(admin): add full student profile onboarding and edit endpoints/UI |
| `6c7c3d0` | 2026-12-17 | shivanklabs | fix(admin): hide redundant role filter on Students and Faculty tabs |
| `2cb4000` | 2026-12-17 | shivanklabs | fix(admin): lock account creation role to STUDENT/FACULTY on respective tabs |
| `d26c058` | 2026-12-17 | shivanklabs | fix(web): separate Admissions and Academics sections with unique nav targets |
| `a9db8bf` | 2026-12-17 | shivanklabs | fix(api): resolve express-rate-limit and dotenv imports from workspace root |
| `098351b` | 2026-12-17 | shivanklabs | chore(web): temporarily comment out Parent Portal from frontend and website |
| `4e667b7` | 2026-12-17 | shivanklabs | feat(website-cms): complete public website CMS, media library, inquiry triage, and tests |
| `a824239` | 2026-12-15 | Nistha | feat(exam): implement Examination Cell Portal (nishta-exam) with RBAC, workflows, and Swiss Academic UI |
| `960252e` | 2026-12-14 | shivanklabs | feat(ui): apply Swiss Academic Design System across Student, Library, and Parent portals |
| `863f3b6` | 2026-12-14 | shivanklabs | feat(ui): implement Swiss Academic Design System shell and Admin Portal reference |
| `2bd985e` | 2026-12-14 | shivanklabs | chore(merge): sync main (admin HTTP tests and library enhancements) into create_bala_module |
| `7deaec1` | 2026-12-14 | shivanklabs | fix(build): resolve backend relative imports, remove duplicate route block, and sync root lockfile |
| `48e5fd8` | 2026-12-14 | shivanklabs | feat(admin): connect gate-pass approval, notifications, and scoped reports |
| `c43d8f1` | 2026-12-14 | shivanklabs | test(admin): add MongoDB-backed HTTP auth tests and fix scope filters |
| `7bc1b6d` | 2026-12-14 | shivanklabs | feat(parent): add parent portal UI, app wiring, and memory update |
| `b6c9584` | 2026-12-13 | shivanklabs | test(admin): cover scoped authorization policies |
| `a89b6a9` | 2026-12-13 | shivanklabs | feat(admin): show scoped student account totals |
| `fa9fb9d` | 2026-12-13 | shivanklabs | fix(admin): load bootstrap env without dotenv dependency |
| `18f8e13` | 2026-12-13 | Shivank singh | fix(security): harden admin authorization and sessions |
| `37e39e3` | 2026-12-13 | Shivank singh | feat(admin): implement secure admin portal core |
| `c109aed` | 2026-12-13 | Shivank singh | chore: add modular monolith planning scaffold |
