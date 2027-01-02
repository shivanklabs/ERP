# Shivank — Admin Portal

**Path:** `modules/shivank-admin`  
**Owner:** Shivank  
**Status:** Admin core and independent-review fixes were merged through PR #1; dashboard/bootstrap/policy-test follow-up was merged through PR #6 on 2026-12-13. The current `main` integration also includes the Student Portal update from PR #7.

## Implemented

- Shared ERP frontend shell with responsive admin navigation, login, session handling, password change, dashboard, user/role administration, department administration, audit log view, and role-delegation settings.
- Express/Mongoose routes and models for accounts, departments, audit events, and admin settings.
- Account creation with generated login IDs and one-time temporary passwords; first login requires a password change. Account activation/deactivation, reset, role filtering, search, and server-side pagination are supported.
- Department create/update/activate/deactivate, faculty counts, HOD assignment by active HOD login ID, department status filtering, and department-scoped access.
- Dashboard reports active student login-account counts, active faculty and department counts, and real audit events. Student-account counts are not official enrollment totals. Data owned by student, finance, academics, attendance, and examinations remains unavailable for college-wide summaries until owner APIs connect.
- Parent-account creation fails closed until a verified guardian/student link integration is available. IT Cell administrator provisioning is kept to the bootstrap process.

## Security and ownership rules

- Backend enforces role and assigned department/class scope, temporary-password gates, CSRF checks, login throttling, secure cookie settings, password hashing, input validation, and audit records for sensitive account/delegation/department changes.
- Admin mutations require session CSRF. Target management must satisfy both the delegation matrix and the actor's department/class scope. A HOD cannot manage peer HOD accounts under the default delegation matrix.
- Password reset/change deletes the target's other session records from Mongo's `sessions` collection by matching the serialized `session.userId`; change-password retains only the current session until it is regenerated.
- Failed login attempts use IP and normalized login ID rate limits; successful requests do not count toward the failed-attempt limit. Admin temporary-password responses are marked no-store.
- A Class Mentor can create/manage student login accounts only for their assigned class. Student profile/admission data stays owned by the Student Portal.
- Admin controls; department workflows stay with their owning modules. No payment gateway or duplicate student records.
- Built-in `node:test` policy tests (`npm run test:admin`) cover peer-HOD denial, department and class scope, CSRF checks for mutation methods, studentId role validation, and narrowed delegation.
- MongoDB-backed HTTP integration tests (`npm run test:admin:http` in `apps/api/test/adminHttp.test.ts`, using isolated database `college_erp_admin_http_test`) verify auth/CSRF/rate-limiting, temporary-password gate, department CRUD & partial unique code index, scoped `GET/PATCH /departments/:id` and HOD assignment, user provisioning/visibility/peer-HOD/cross-department/Class-Mentor scope, password-reset session invalidation, delegation narrowing, dashboard counts, and audit log scoping.

## Known integration gaps

- Finance, examinations, gate passes, notifications, and cross-module reports lack owner APIs/configuration. Student Portal has personal course/attendance/timetable routes, but no college-wide admin aggregate contract; those dashboard summaries remain placeholders.
- Student/faculty profile details beyond account identity and assignments require the owning module's data contracts.
- Local MongoDB/API startup, bootstrap duplicate protection, health, login, dashboard, web loading/proxy, and the Department partial unique index were verified on 2026-12-13. On 2026-12-14, both pure policy tests (`npm run test:admin`, 10/10) and MongoDB-backed HTTP authorization/mutation tests (`npm run test:admin:http`, 9/9) passed against an isolated test DB (`college_erp_admin_http_test`), catching and fixing a department scope overwrite bug (`scopedDepartmentFilter`) and a `CLASS_MENTOR` `?role=` filter overwrite in `GET /users`.
- Current installed versions: connect-mongo 5.1.0, Mongoose 8.24.13, with MongoDB driver 6.22.0 (via connect-mongo) and 6.20.0 (via Mongoose). Security upgrade requires user approval because connect-mongo 6 / Mongoose 9 are major-version changes.
- Work is maintained on the Git `shivank` branch. PRs #1, #6, and #8 are merged; never push feature work directly to `main`.

## Website CMS (completed on `core_website`, pending MongoDB runtime & Vite build check with installed `node_modules`)
- Data-driven public website CMS: `WebsiteContent` singleton stores section content, visibility, and ordering; `AdmissionInquiry` stores submitted admission contacts; uploaded JPEG/PNG/WebP images are stored in GridFS bucket `websiteMedia` (5 MB max, magic-byte verified).
- Public routes: `GET /api/public/website-content`, `POST /api/public/admission-inquiries` (rate limited, honeypot checked, and programme validated against published options), and `GET /api/public/website-media/:id`.
- IT Cell-only admin routes are mounted at `/api/admin/website`: section read/update, paginated inquiry list with status filter, inquiry status/archive, and media list/upload/archive. Admin router's existing auth and CSRF middleware wraps these routes.
- Admin UI adds `Website content` editor (`WebsiteContentEditor.tsx`) with section JSON editor, GridFS media upload/list/copy/archive gallery, and paginated inquiry triage table. Root public site (`CollegeWebsite.tsx`) fetches published MongoDB content with `defaultWebsiteContent` fallback and submits inquiries.
- Seed script is `modules/shivank-admin/backend/scripts/seed-website-content.ts` (`npm run seed:website`); run explicitly after setting API environment, it only inserts defaults if absent.
- Pure Node tests (`npm run test:admin`: 15/15 including `websiteCms.test.mjs`), TypeScript syntax/component checks on CMS files passed; full `vite build` / MongoDB runtime round-trip remains pending an environment with installed workspace `node_modules`.

## 2026-12-28 Update (Synced through PR #98)
- Full exhaustive inventory saved in root [admin.md](../../admin.md) (14 backend files, 2 scripts, 4 test files / 25 tests, 10 models, 11 frontend components, 24 sidebar sections, 70+ commits).
- **Super Admin Data Control Center** (`superAdminDataRoutes.ts` + lazy `SuperAdminDataCenter.tsx`, `4.03 kB` gzip): 6 direct DB override tabs (`Student 360°`, `Faculty & Duties`, `Exams`, `Finance Invoices`, `Library`, `Comm Groups`); topbar portal switcher hidden for `IT_CELL_ADMIN` inside `/admin`.
- **Multi-Dept Deans & Dept Faculty Manager:** Added `GET/PATCH /admin/deans`, `deanNames` on Departments table, `Manage Deans` multi-checkbox modal, single-dept-per-faculty `Switch Department` flow, HOD removal fallback preserving `FACULTY` role.
- **Security Fixes (PR #97 & PR #98):**
  - `P0-01`: `PATCH /departments/:id/faculty` blocks HOD/Dean from poaching other departments' faculty or modifying executive accounts.
  - `P1-04`: `PATCH /departments/:id/hod` blocks `DEAN` from promoting `PRINCIPAL`/`DEAN` accounts to HOD.
  - `P2-06/07/08`: Added `invalidateHierarchyGraph()`, `runValidators: true`, and HOD-removal rollback.
  - `routes.ts:48 -> 203`: Moved `adminRouter.use('/data', superAdminDataRouter)` **after** `requireAuthenticated` and CSRF middleware.
- **Control Plane Contract & Middleware Guard Test (2026-12-28):** Added `## Admin Control Plane Contract (Mandatory for All Modules)` to `AGENTS.md` and `modules/shivank-admin/backend/test/adminRouterOrder.test.mjs` locking `/data` mount ordering and `IT_CELL_ADMIN` guard.
- **Control Plane Engine Phase 2–3 (2026-12-28):** Added `AdminOverrideRequest` model (compound indexes `{ status: 1, createdAt: -1 }` and `{ moduleId: 1, status: 1 }`), `controlPlaneRegistry.ts` (30s TTL cached `getModulePolicyValue()` + immediate invalidation on `PUT`), `controlPlaneRoutes.ts` (minimal `.select()` + `.lean()` projections), minimal `Module Policies` (cached across tab switches) & `Emergency Requests` sub-tabs inside `SuperAdminDataCenter.tsx`, unit tests (`controlPlane.test.mjs`), **all 7 ERP module contracts** wired in `apps/api/src/server.ts` (`library`, `exam`, `finance`, `student`, `parent`, `communication`, `faculty`), and **live runtime policy enforcement** across all 5 operational modules.
- **UX Workflow Polish (2026-12-28):** Replaced all 8 `window.prompt()` dialogs in `SuperAdminDataCenter.tsx` with a single reusable `DialogModal`, added a `View Diff` (`before`/`after`) modal on executed override requests, wired `Finance overview` directly to live invoices (`initialTab="finance"`), and added `Request Admin Override` button/modal in `HodControlPanel.tsx` (`/faculty`) calling `POST /api/admin/override-requests`.
- **Verified:** `npm run build` (0 errors), `test:admin` (25/25), `hierarchyGraph` (5/5), `test:parent` (11/11), `test:faculty` (8/8), `test:exam` (4/4), `test:comm` (10/10), `test:finance` (3/3).

## Live UX QA Fixes (2026-12-28)
- `POST /api/admin/users` auto-links `Department.hodUserId` and calls `invalidateHierarchyGraph()` when creating a `HOD` user with a department.
- `AdminPortal.tsx`: Replaced `window.prompt()` in `assignHod` with an in-app dropdown `DialogModal` (`GET /admin/departments/:id/faculty`), set `Switch Department` select default to empty placeholder (`-- Select faculty --`), updated department code `pattern="[-A-Z0-9]+"` (fixes RegExp `/v` console error), and made department required for `DEAN`/`HOD` account creation.
- Added `GET /api/admin/departments/:id/overview` (`routes.ts`, single `Promise.all` with `scopedDepartmentFilter`, `.select()`, `.lean()`) plus `studentCount`/`courseCount` aggregates on `GET /api/admin/departments`.
- Added **Department Data (`View Data`)** 4-tab modal (`Students` with Name/ID/Roll/Class filter, `Faculty`, `Courses`, `Timetable`) in `AdminPortal.tsx` `Departments` table.
- Simplified `AdminPortal.tsx` sidebar into 4 clear groups (`Daily Work`, `People & Academics`, `Campus`, `System`), hid duplicate `Finance overview` sidebar item (still reachable via Dashboard/Data Control), collapsed 5 rare tools (`System health`, `Active sessions`, `Error logs`, `Escalations`, `Recovery vault`) behind `More system tools…`, and replaced developer jargon in `SuperAdminDataCenter.tsx` caption.

## Department → Program → Course → Class/Section Drill-Down (2027-01-01)
- Extended `Program` (`description`, `highlights`, `eligibility`, `totalSeats`) and `academicStructureRoutes.ts` / `academicAdminRoutes.ts` (`programId`, `section`, `description`, `highlights` on courses).
- `routes.ts`: `GET /departments` now returns `programCount`, `courseCount`, `classCount`, `studentCount`, `facultyCount`; `GET /departments/:id/overview` delegates to `shared/academics-core/departmentCatalog.ts` (fixes empty `TimetableSlot` query, adds `programs[]` & `classes[]` with `CLASS_MENTOR` + `CourseTeachingBinding` faculty).
- `AdminDepartmentsView.tsx` replaced the 4-tab modal with inline full-width `DepartmentCatalogPanel.tsx` (**Explore** → `Programs | Courses | Classes & Sections | Faculty | Timetable`, Course/Class inspector modals, **+ Add Program**, **+ Add Course / Class**). `AdminAcademicViews.tsx` exposes matching optional fields.
- **Zero-Overflow Directory & Full Profile Cards (2027-01-01):** Replaced the clipped 10-column Departments table with stacked rows (**Open Department**), expanded `routes.ts` to project `staffDetails`, and rebuilt `DepartmentCatalogPanel.tsx` into 7 vertical headed sections with full `StaffProfileCard` (Leadership/Faculty) and `StudentProfileCard` (contact, guardian, mentor, address, batch, live attendance %).

## Permanent Admin-Only User Cascade Delete (2027-01-02)
- Flipped `ALLOW_TEST_HARD_DELETE` kill-switch to **default-ON** (`process.env.ALLOW_TEST_HARD_DELETE !== 'false'`) so `IT_CELL_ADMIN` always sees **`Delete User`** without extra env setup (still disableable anytime by setting `ALLOW_TEST_HARD_DELETE=false`).
- Hard-protected accounts permanently locked at both backend (`403`) and UI: `ADMIN01`, self, and last active `IT_CELL_ADMIN` (`dev` / `STU-71F87637` unlocked per explicit user request on 2027-01-02).
- Rate limit adjusted to `40 / 15m` keyed by `userId` (`apps/api/src/server.ts`).
- Also added soft-delete + 10s Undo toast (`UndoToast` in `shared/components`) across `Department`, `Program`, `Course`, `Timetable`, `Draft Exam`, and `Campus Building`.
- **2027-01-02 (Motion + Categorized Users & Roles):** Added `userCategories.ts` and categorized `Users & Roles` directory in `AdminPortal.tsx` (wrapping category filter pills with live counts + collapsible role-group headers, `limit=100`, single-category priority classification). Added zero-dependency `motion.css` fluid motion tokens, `ScrollReveal` for `CollegeWebsite`, and crisp `120ms–250ms` GPU-only transitions across `App.tsx`, `PortalShell`, `DialogModal` (`variant="fast"` for QR modals), `LoadingState`, `UndoToast`, and `SmartNoticeComposer`.
- **2027-01-02 (Student Enrolled Courses & Cascading Auto-Fill):** Added per-student `enrolledCourses` in `departmentCatalog.ts` + Student `ProfileDetailDrawer` in `DepartmentCatalogPanel.tsx`; wired `resolveDepartmentProgram` (`programId`) + idempotent `autoEnrollStudentInClassCourses` on `POST /admin/users` and `PUT /admin/students/:studentId/profile`; upgraded `Create student` / `Student details` modals in `AdminPortal.tsx` with cached DB-driven cascading `Department → Program → Class → Semester / Mentor` auto-fill and live auto-enroll course preview.
- **2027-01-02 (Username-Style Login IDs):** Added `formatUsernameLoginId` in `shared/academics-core/idGenerator.ts` and switched `uniqueLoginId`, `facultyAccountRequestRoutes`, and `facultyReplacementRoutes` to allocate readable `<FIRSTNAME><101+>` IDs (e.g. `SAURABH101`, `RAJESH101`) across students, faculty, and staff. Existing accounts untouched.
- **2027-01-02 (Back-Guard, Single Student ID & Reset UX):** Added stealth `/erp` Back-button history guard (`App.tsx` + `main.tsx` + `PortalShell` `navHistoryRef`), unified `studentId = loginId` (removed duplicate manual `Student ID` input in `Create student`), fixed `reset-password` response copy (`sessionPreserved: false`, `10-character` temp password), added separate `Copy ID` / `Copy Password` buttons, and auto-prefilled non-secret `loginId` on `/erp` sign-in.
- **2027-01-02 (Full-System ID/Password Unification + Admin Rename ID):** Added shared `generateTempPassword()` (10-char), unified Parent ID (`loginId = parentProfileId`, `formatUsernameLoginId`) + copy UX, fixed `FacultyPortal` `10-character` copy, added `'EXAM_ADMIN'` to `AdminPortal` `allowedRoles`, fixed `StudentPortal` `/erp` `popstate`, and added `IT_CELL_ADMIN`-only `PATCH /api/admin/users/:id/login-id` (locks `ADMIN01`) with inline `Save ID` controls in Student & Staff detail modals.
- **2027-01-02 (Pre-Azure Hardening):** Switched `ALLOW_TEST_HARD_DELETE` back to strict fail-closed (`=== 'true'`) in `auth.ts` and `routes.ts` (updated `testPurgeGuard.test.mjs`); added `*.pem`, `*.key`, `*.dump`, `*.bak` to `.gitignore`; added `"engines": { "node": ">=22.0.0" }` to root `package.json`.
