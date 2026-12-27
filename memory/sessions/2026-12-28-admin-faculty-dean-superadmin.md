# Session Checkpoint — 2026-12-28 (Admin, Faculty, Dean, Dynamic Workspace Builder & Audit Fixes)

## Scope Completed (PRs #66–#98)
- **Email & Notifications (PR #66–#71):** Replaced Make.com with direct Brevo HTTPS API (`v3/smtp/email`), auto-emailed temp credentials on user creation/reset and important notices; connected live Finance/Attendance/Course/Exam metrics on Admin Dashboard.
- **Hierarchy Graph (DAG) & Faculty/Dept Rules (PR #72–#86):**
  - Unified `FACULTY` role, HOD approve-later/override onboarding, downward-only directory hierarchy.
  - Added `shared/auth/backend/hierarchyGraph.ts` (O(1) scope maps, 15s TTL cache, invalidation hooks, 5/5 tests).
  - Fixed HOD removal fallback (never leaves `assignments: []`), single-department-per-faculty `Switch Department` flow, unified logout redirect to `/erp`.
  - Added **HOD Faculty Appointment & Custom Duty System** (`FacultyAppointment`, `/api/faculty/appointments`, graph/CommGroup auto-sync).
- **Super Admin Unified Console (PR #87, #93, #95, #98):**
  - Added `superAdminDataRoutes.ts` (`/api/admin/data/*`) & lazy `SuperAdminDataCenter.tsx` (`4.03 kB` gzip) with 6 tabs: Student 360°, Faculty & Duties, Exams, Finance Invoices, Library, Comm Groups.
  - Hid cluttered topbar portal switcher for `IT_CELL_ADMIN` inside `/admin` (direct URLs & backend cross-portal auth intact).
  - Fixed `IntegrationView` fallback crash on `Data Control` (PR #95) and moved `superAdminDataRouter` mount **after** `requireAuthenticated` + CSRF middleware (PR #98).
- **HOD, Dean & Teacher Full Scoped Authority (PR #88, #91, #92):**
  - `hodManagementRoutes.ts` + lazy `HodControlPanel.tsx`: Courses, Timetable, Roster Editor, `<75%` Defaulters + Brevo warning email, multi-dept switcher & `Departments` tab for Deans.
  - Fixed critical `mayAssign()` multi-dept bug and `POST/DELETE /timetable` dept scope leak; added `GET/PATCH /admin/deans` + `Manage Deans` modal; routed `DEAN` to `/faculty`.
  - `StudentAcademicNote` + `/api/faculty/teacher-data/*` + inline Student Card notes workbench with hard `403` lock on Admin/personal/govt fields.
- **HOD Dynamic Workspace Builder Phase 1 (PR #89):**
  - `CustomModuleDefinition`, `CustomModuleRecord`, `dynamicWorkspaceRoutes.ts` (runtime Zod validation compiled from schema, formula-injection-safe CSV export, expiry & HOD approval workflow).
  - Lazy `WorkspaceBuilderPanel.tsx` (`3.77 kB` gzip, 5 starter templates) + `DynamicCustomModuleView.tsx` (`2.52 kB` gzip) + dynamic `Assigned Modules` sidebar.
- **Runtime Bugfix, Audit & Rules (PR #90, #94, #96, #97, #98):**
  - Fixed `Q.map is not a function` crash by unwrapping `{ items }` on `/faculty/students` + `Array.isArray` guards (PR #90).
  - Added mandatory **Ponytail Lean Code Standard** (PR #94) and **ERP Backend Engineering Rules** (PR #96) to `AGENTS.md`.
  - Completed deep audit of Modules 1–2 (`AUDIT_REPORT.md`, `FIX_TRACKER.md`) and fixed all 12 verified bugs (`P0-01`, `P1-01..04`, `P2-01..04`, `P2-06..08`) in PR #97.
  - Added mandatory **Entry Gate: Rulebook Read & PR Memory Update** to `AGENTS.md` and saved exhaustive `admin.md` dossier (PR #98 / PR #113).
- Added **`## Admin Control Plane Contract (Mandatory for All Modules)`** to `AGENTS.md` and regression test `modules/shivank-admin/backend/test/adminRouterOrder.test.mjs` verifying `/data` is mounted after `requireAuthenticated` and CSRF middleware and restricted to `IT_CELL_ADMIN`.
- **Admin Control Plane Phase 2–3 (All 7 Modules + Runtime Policy Enforcement):** Added `AdminOverrideRequest.ts`, `controlPlaneRegistry.ts` (`getModulePolicyValue` + cache invalidation), `controlPlaneRoutes.ts`, `adminContract.ts` in all 7 modules (`saurabh-library`, `nishta-exam`, `yash-finance`, `dev-student`, `shivank-parent`, `communication`, `shivank-faculty`), registered all 7 in `apps/api/src/server.ts`, wired runtime policy enforcement in Library, Exam, Finance, Student, and Parent, added `Module Policies` & `Emergency Requests` sub-tabs in `SuperAdminDataCenter.tsx`, and added `controlPlane.test.mjs`.
- **Real-User UX Fixes (5/5):** Replaced all `window.prompt()` calls in `SuperAdminDataCenter.tsx` with `DialogModal`, added `View Diff` modal (`before`/`after` snapshots), wired `Finance overview` sidebar tab to live invoices (`initialTab="finance"`), and added `Request Admin Override` modal inside `HodControlPanel.tsx`.
- **Real-College Readiness Pack (`shivank-faculty`):** Added timetable clash detection (`409 Conflict` on overlapping room/class/faculty), course edit/archive (`PATCH/DELETE /courses/:courseId`), formula-safe CSV exports (`/export/roster.csv`, `/export/defaulters.csv`), bulk roster update (`POST /students/bulk-update`), wired `Archive` / `Export CSV` buttons in `HodControlPanel.tsx`, and added `hodReadiness.test.mjs`.

## Remaining Audit Scope
- Modules 3–9 in `AUDIT_REPORT.md` (`shivank-faculty`, `dev-student`, `nishta-exam`, `saurabh-library`, `communication`, `shivank-parent`, `yash-finance`) are queued for deep read-only audit.
