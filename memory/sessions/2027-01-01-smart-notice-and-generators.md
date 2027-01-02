# Session Checkpoint — 2027-01-01: Smart Notice Studio, Scope Sandbox & ERP Generators

- **Branch:** `new-test-design`
- **Scope:** Phase 1 (Scope-Isolated Smart Notice Studio & Auto-Formalizer), Phase 2 (Exam/Finance Auto-Generators & GridFS Photo/PDF Upload), Phase 3 (Security/Isolation Audit, Bug Fixes & Verification).
- **Guardrails honored:** Zero hosting/CI changes (`render.yaml`, `.github/workflows/keep-alive.yml` untouched), zero unapproved npm packages, Department-first `shared/academics-core` respected, async `NotificationOutbox` only.

## Key Deliverables
1. **Smart Notice Studio & Auto-Formalizer (`modules/communication`):**
   - Extended `CommBroadcast` (`formatMode`, `refNumber`, `formattedBody`, `targetScope`, `resolutionMeta`, `attachments`).
   - Added `noticeFormalizer.ts`, `audienceScopeService.ts`, `smartNoticeService.ts`, and 3-tab `SmartNoticeComposer.tsx` (**Write & Format** | **Generate from ERP** | **Upload Photo / PDF**).
   - Added `POST /api/comm/notices/{resolve-audience,preview-format,smart,attachments}` and `GET /api/comm/notices/attachments/:fileId`.
   - GridFS `noticeAttachments` (3 MB cap, `5mb` route body limit, magic-byte MIME validation, digital PDF text extraction, pluggable OCR adapter, `detectSensitiveAttachmentPrivacyRisk`).
2. **Exam Cell Generators (`modules/nishta-exam`):**
   - Added `Examination.expectedResultDate` / `resultAnnouncementNote`, `AdmitCard.entries.seatLabel`, `ExamSeatingPlan`, pure `examSeatingMath.ts`, and `examNoticeGenerators.ts`.
   - Atomic `withTransaction` publishing syncs seat labels into `AdmitCard` and enqueues seat alerts via `NotificationOutbox`.
3. **Finance Fee Notice Studio (`modules/yash-finance`):**
   - Added `feeNoticeStudio.ts` (`POST /api/finance/notices/{preview,send}`) and `FeeNoticeStudio.tsx` tab in `FinancePortal.tsx` targeting overdue/upcoming invoices + verified guardians via `NotificationOutbox` & `ParentNotification`.
4. **Student Unified Feed (`modules/dev-student`):**
   - Merged `CommBroadcast` + `StudentAnnouncement` into dashboard announcements feed in `studentService.ts`.

## Phase 3 Bugs Found & Fixed
- Restricted college-wide notice scope from bare `STAFF` role to verified `scope.isFinanceStaff`.
- Clamped crafted manual out-of-scope `courseOfferingIds` and out-of-scope program tokens (`PROGRAM_OUT_OF_SCOPE`) strictly to `[]` via `intersectAllowedScope`.
- Filtered `listBroadcasts` targeted `resolvedUserIds` so students never see other students' targeted notices; exposed `refNumber`, `formatMode`, and `attachments` links in `HodBroadcastsView`.
- Returned `400` on direct 0-recipient faculty submissions without `requestCommonPortalPush`.
- Fixed Sunday timetable lookup mapping (`0` returns `null`) and removed discarded `Department.exists(...)` query.
- Aligned `ParentNotification.insertMany` in Exam & Finance generators strictly to `ParentNotification` schema fields.
- Extracted pure `canUserDownloadAttachment` guard and switched `test:exam` to `tsx --test`.

## Verification Summary
- `npm run lint:boundaries`: **271 files scanned across modules/shared/apps, 0 violations**
- `npm run build`: `college-erp-web` (`tsc --noEmit && vite build`, `4.21s`) + `college-erp-api` (`tsc`, 0 errors)
- All 11 test suites: **123 pass, 0 fail, 1 skip** (`test:finance` HTTP test env-gated).
- `render.yaml` & `.github/workflows/keep-alive.yml`: untouched.

## Hotfix Follow-Up — Render Deploy `npm ci` Lockfile Sync (2027-01-01)
- **Root cause:** PR #120 added `"shared/academics-core"` to root `package.json` `workspaces`, leaving `package-lock.json` out of sync. Render's `npm ci --include=dev` failed on both PR #120 and PR #121 (`Missing: @college-erp/shared-academics-core@0.1.0 from lock file`), leaving live Render stuck on the pre-PR-#120 build (`{"data":{"status":"ok"}}`).
- **Fix:** Ran `npm install --package-lock-only` (+10/-1 lines in `package-lock.json` strictly registering `@college-erp/shared-academics-core`). Zero new dependencies or version bumps.
- **Verification:** `npm ci --dry-run --include=dev` exits `0`; `198` compiled JS files in `apps/api/dist` have `0` missing relative imports.

## Red-Team Security Hardening Follow-Up (2027-01-01)
- **Gap #1 (`saurabh-library`):** Restricted `getFinanceContractForStudent` via pure `canReadStudentLibraryFineLedger` (blocks cross-dept `FACULTY` and unverified `STAFF`; allows self, `IT_CELL_ADMIN`, `PRINCIPAL`, verified `FinanceAccess`, or owning-dept `HOD`/`DEAN`/`DepartmentLibrarian`).
- **Gap #2 (`nishta-exam`):** Scoped `FACULTY` in `listResults` strictly to `facultyDepartmentIds(actor)` (`403` when unassigned).
- **Gap #3 (`apps/api` & `shivank-admin`):** Replaced login & `/forgot/request` account-enumerating errors with generic messages; updated `adminHttp.test.ts`; bumped generated temporary passwords from `6` to `10` characters in `routes.ts`, `facultyAccountRequestRoutes.ts`, and `facultyReplacementRoutes.ts`.
- **Gap #4 (`shivank-admin`):** Added `requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR')` to `GET /api/admin/programs` and `GET /api/admin/academic-terms`.

## Stealth `/erp` Routing & Unauthorized Website Redirect (2027-01-01)
- `apps/web/src/App.tsx`: Verifies `/api/auth/me` and `canAccessPortal(requested, roles)` **before** downloading any lazy portal JS chunk (fixes stuck `"Loading portal…"` on `/admin` after deploys or unauthorized pokes); redirects unauthenticated or wrong-role direct portal URLs straight to `/` (`window.location.replace('/')`); hides active portal path cleanly behind `/erp` via `history.replaceState`; clears `campusos:chunk-reload-attempted` after clean mount.
- `apps/web/src/main.tsx`: Removed stale `sessionStorage` jump-to-`/admin` shortcut and dead route helpers; `RootGateway` delegates directly to `<App initialPortal initialRoles />` at `/erp`.
- `modules/dev-student/frontend/src/StudentPortal.tsx`: Keeps tab navigation purely in React state (no `/student/...` URL push).
- `modules/yash-finance/frontend/src/FinancePortal.tsx`: Logout redirects to `/erp` instead of `/finance`.

## Rulebook Update — Mandatory Pre-Merge Release Gate (2027-01-01)
- Updated `AGENTS.md` **Zero-Bug Policy & Pre-Merge Build Gate** to require all 7 gates before merging any PR into `main`: `npm ci --dry-run --include=dev`, `npm run lint:boundaries`, `npm run build`, compiled `apps/api/dist/` relative-import check, all 11 test suites, Auth/RBAC check, and post-merge live `/api/health` confirmation.

## Critical Live Hotfix — Static Asset Compression Deadlock (2027-01-01)
- **Root cause:** Live browser check proved `GET /assets/vendor-react-DfCPEHTg.js` (`221 kB`) hung forever (`status: 0`), blanking `/admin`, `/erp`, and `/`! Custom `createCompressionMiddleware()` wrapped `res.write()` without forwarding `drain` events or callbacks, deadlocking `stream.pipe(res)` on every multi-chunk response `> ~100 kB`.
- **Fix:** Updated `apps/api/src/middleware/compression.ts` to bypass `/assets/` and `/images/` (already compressed at Render/Cloudflare edge) AND forward `drain` + callbacks cleanly on streaming responses. Added real 300 KB multi-chunk HTTP streaming regression test in `shared/academics-core/test/coreIntegrity.test.mjs`.

## Flat Single-Slot Multi-Portal Navigation (2027-01-01)
- `apps/web/src/App.tsx`: Added `key={portal}` on `<Suspense>` to guarantee full unmount cleanup between portal switches (zero nested/ghost state), kept `replaceState` only (zero `pushState` back-chain), and removed ad-hoc `onSwitchToAdmin` / `onSwitchPortal` escape hatches.
- All 8 portals (`Admin`, `Faculty`, `Student`, `Library`, `Parent`, `Exam`, `Finance`, `Communication`): switched sign-out from `location.assign` / `location.href =` to `window.location.replace('/erp')` (and cleared session hints) so Back can never resurrect prior logged-in portal states.
- `modules/shivank-parent/frontend/src/ParentPortal.tsx`: Guarded fallback `"Admin Console"` button strictly to `IT_CELL_ADMIN` / `PRINCIPAL`.
- Added automated regression guard in `shared/academics-core/test/coreIntegrity.test.mjs`.

## Temp Password Reset Gate & Student QR Visibility Fixes (2027-01-01)
- `modules/shivank-admin/backend/src/routes.ts`: Fixed `POST /users` and `POST /users/:id/reset-password` which previously saved `mustChangePassword: !isStudent` (letting reset students bypass `<StudentPasswordChange />`). Now sets `mustChangePassword: true` for ALL roles (including students) and invalidates active sessions + WebSockets on password reset.
- `modules/dev-student/frontend/src/StudentPortal.tsx` & `modules/qr-attendance/frontend/src/StudentQrAttendanceView.tsx`: Surfaced lazy-loaded `StudentQrAttendanceView` (live camera QR + 6-digit PIN) directly on the Student Dashboard with a primary **Scan QR / Mark Attendance** button and an always-visible compact status bar when no lecture QR is open.

## One-Time QR Feature Hint Auto-Dismiss & Working Check Now (2027-01-01)
- `modules/qr-attendance/frontend/src/StudentQrAttendanceView.tsx`: Converted the empty-state QR banner into a one-time `"New Feature · Live QR / PIN Attendance"` hint (`localStorage` key `campusos:qr-feature-hint-seen:v1`) that auto-dismisses after 15s, on **Got it**, on **Check Now**, or on second login/visit (while real live sessions always appear!).
- **Check Now** now shows `"Checking…"`, opens the live scanner modal immediately if a session is open, navigates to `Attendance & Schedule` from Dashboard (`onCheckNowNavigate`), or displays clear `"Checked just now — no live lecture QR or 6-digit PIN is open yet."` feedback.
- **Direct Camera/PIN Modal Open (Same PR #126):** Removed page redirect completely — clicking **Scan QR / Mark Attendance** on the Student Dashboard OR **Check Now** immediately opens the **Live Camera QR + 6-Digit PIN** modal directly (works even before session polling finishes because the opaque QR token embeds `sessionId`, and PIN tab shows a clean selector + **Refresh Live Sessions** button).

## Priority 1 & 2 Full-ERP Link/Button UX Sweep (2027-01-01)
- **Priority 1 (Dead/self-bouncing links under stealth `/erp`):**
  - Updated all 16 portal shortcuts/cards in `websiteContent.ts` to `/erp` AND normalized any legacy DB-stored portal hrefs (`/admin`, `/student`, `/faculty`, `/parent`, `/library`, `/exam`, `/finance`, `/comm`) to `/erp` in `CollegeWebsite.tsx` (fixed `key={shortcut.label}`).
  - Replaced hardcoded `<a href="/admin">` / `<a href="/library">` links in `StudentPortal.tsx` with `/erp` and flat `onOpenLibrary()` tab switch.
  - Replaced `<a href="/parent">` in `AdminPortal.tsx` with flat `portalSwitcher` button.
  - Replaced `<a href="/finance">` in `SmartNoticeComposer.tsx` with clear Finance Portal sidebar instruction.
- **Priority 2 (Silent/double-click buttons):**
  - Added explicit `disabled`/loading states on `GroupsAndNoticesViews.tsx` (Approve/Reject), `AdminQrAttendanceReports.tsx` (Refresh), and `CampusBuildingsManager.tsx` (Archive).
  - Added explicit permission-denied/dismissed/unsupported feedback on `handleEnableAlerts` in `CommunicationPortal.tsx` and `EmbeddedCommDesk.tsx`.

## Department → Program → Course → Class/Section Drill-Down (2027-01-01)
- **Root gaps fixed:** (1) `GET /api/admin/departments/:id/overview` queried `TimetableSlot.find({ departmentId })`, always returning `[]` because `TimetableSlot` has no `departmentId` field; (2) `AdminDepartmentsView.tsx` omitted `studentCount`/`courseCount`/`programCount`/`classCount`; (3) `/api/admin/programs` had zero frontend UI; (4) `Program` and `CourseOffering` lacked overview/highlights fields.
- **Schema & Shared Helper (`shared/academics-core`):** Added optional `description`, `highlights`, `eligibility`, `totalSeats` to `Program`, and `section`, `description`, `highlights` to `CourseOffering`. Added `shared/academics-core/departmentCatalog.ts` (`getDepartmentCatalogCounts`, `getDepartmentCatalogDetail`) matching `TimetableSlot` by department `classIds` or `courseCodes`.
- **Backend & Frontend:** Upgraded `GET /api/admin/departments`, `GET /api/admin/departments/:id/overview`, `/api/admin/academics`, `/api/admin/programs`, and `hodManagementRoutes.ts` (`GET /departments/:departmentId/catalog`, Dean-only `POST/PATCH /programs`, extended `/courses`). Added reusable full-width `DepartmentCatalogPanel.tsx` wired into both `AdminDepartmentsView.tsx` and `HodControlPanel.tsx` (now showing the `Departments` tab for single-dept HODs too) plus `AdminAcademicViews.tsx`.
- **Tests:** Added HTTP regression test in `apps/api/test/adminHttp.test.ts` (asserts live counts, non-empty timetable, program/course/class links, and cross-dept 404) and route/guard test in `modules/shivank-faculty/backend/test/hodReadiness.test.mjs`.

## Department Full-Detail Profile Cards & Zero-Overflow Directory (2027-01-01)
- **Live feedback fixed (post-PR #127):** 10-column `.data-table` with `white-space: nowrap` clipped department names & actions horizontally, and catalog projections omitted `staffDetails`, student contact/guardian/batch/address fields, leadership cards, and attendance %.
- **Backend:** Extended `shared/academics-core/departmentCatalog.ts`, `modules/shivank-admin/backend/src/routes.ts`, and `modules/shivank-faculty/backend/src/hodManagementRoutes.ts` to return `leadership: { hod, deans }`, full faculty `staffDetails` (`passwordHash` strictly excluded), full `StudentProfile` details, and batched `AttendanceRecord` percentages (zero N+1).
- **Frontend:** Replaced clipped multi-column tables in `AdminDepartmentsView.tsx` and `HodControlPanel.tsx` with stacked zero-overflow department rows (**Open Department**). Rebuilt `DepartmentCatalogPanel.tsx` into 7 vertical headed sections (`1. Leadership` → `7. Timetable`) with quick-jump bar and full **StaffProfileCard** & **StudentProfileCard** views.

## Soft Swiss Paper Redesign & Visual Symmetry Fixes (2027-01-01)
- Audited live `/` and `/erp` at `1280×720`, `1440×900`, `390×844` via browser subagent; created interactive prototype (`soft_ui_prototypes.html`).
- `apps/web/src/styles.css` & `docs/UI_DESIGN_SYSTEM.md`: Upgraded to **Option A — Soft Swiss Paper** (`#F7F6F2` paper, `#E5E3DC` hairline, `8px` controls / `12px` cards / `999px` pills, subtle `--shadow-soft`, slim `6px` transparent-track scrollbars, unified `36px`/`30px` control height rhythm, clean single-row topbar, soft active sidebar pill without double inset border).
- Symmetry fixes on `/` & `/erp`: Fixed mobile `.cw-bulletin-items` horizontal overflow, added `scroll-margin-top: 132px` on `.cw-section`, aligned `.cw-notice-search` flush right, balanced `.cw-notices-grid`, changed `.cw-erp-grid` to `3×2`, de-boxed static `Partner Wing`, uniform mobile hero CTAs, full-width `Back to Website` + clean `Forgot Password?` link + placeholders + balanced `30px` spotlight caption pills & stronger bottom gradient scrim in `main.tsx`.

## Rulebook Hardening — 6 UX & Reality Rules (2027-01-01)
- Added `### Mandatory UX & Reality Rules (Lesson-Locked from PR #124–#128)` to `AGENTS.md`: Max-3-Tap Journey, Progressive Disclosure & Zero-Overflow, Direct Action & Zero Silent Clicks, Actionable Empty States & Plain College Language, Real Browser & Non-Empty Data Reality Check, and UI-First 4-Line Spec Check. Synced Soft Swiss Paper tokens line in `AGENTS.md`.

## Progressive Disclosure, Quick Search (`Ctrl+K`) & Today's Focus Strip (2027-01-01)
- Added reusable `ProfileDetailDrawer.tsx` (full-screen sheet on `<640px`, Escape + backdrop close, Copy ID / Call / Email / Jump to Class) and `QuickSearchModal.tsx` (`Ctrl+K` / `Cmd+K` debounced `250ms` command palette with keyboard nav) in `shared/components/src/`; wired trigger inside `PortalShell.tsx`.
- Added RBAC-scoped `GET /api/quick-search?q=...` (`apps/api/src/routes/quickSearch.ts`, `limit 5` per category, `.lean()`, `.select()`, zero `passwordHash`, `resolveQuickSearchScope` unit-tested in `coreIntegrity.test.mjs`).
- Upgraded `DepartmentCatalogPanel.tsx` to compact 5-field `StaffSummaryCard` / `StudentSummaryCard` opening `ProfileDetailDrawer` on click, actionable empty states (`+ Add First Program`, `+ Add First Course / Class`, `Clear Filters`), and `Archiving…` disabled loading state.
- Added role-based `todays-focus-strip` to Admin (`AdminDashboardView.tsx`), Faculty/HOD/Dean (`FacultyViews.tsx`), and Student (`StudentPortal.tsx`) homes; removed leaked `"Outbox"` (`SmartNoticeComposer.tsx`) and `"ObjectId"` (`HodControlPanel.tsx`) UI text.

## Deterministic IDs & Safe Multi-Disciplinary Realistic Seed (2027-01-01)
- Added `shared/academics-core/idGenerator.ts` (`formatClassId`, `formatNextStudentId`, `formatNextStaffId`) and replaced random hex fallback in `modules/shivank-admin/backend/src/routes.ts` (`uniqueLoginId`) with DB-queried sequential IDs (`25BCAFSD006`, `FAC-CSE-04`, `STF-003`).
- Added `scripts/seedRealisticCollege.ts` (`npm run seed:realistic`): **dry-run default**, destructive cleanup strictly gated behind `--apply --confirm-wipe` (and `--allow-prod-reset` when `NODE_ENV=production`), strictly preserves `ADMIN01` and student `dev` (re-anchoring `dev` to `CSE`/`BCA-FSD`/`BCA-FSD-S4-A` without touching `loginId`/`passwordHash`), and seeds 8 departments, 24 programs, 5 buildings, 3 holidays, active term, leadership/faculty (`staffDetails`), courses/bindings/Mon-Sat timetable, 72 students (`StudentProfile`), 24 verified parents (incl. cross-dept multi-child parent), attendance mix, finance invoices, exam/timetable/registrations/admit cards, library books/issues, broadcasts (`PENDING_HOD`), and pending `ProfileChangeRequest`.


## Env-Gated Admin Testing User Cascade Delete (2027-01-01)
- Added `evaluateTestPurgeGuard` & `isProtectedTestPurgeLoginId` in `modules/shivank-admin/backend/src/securityPolicy.ts`.
- Mounted `testPurgeLimiter` (`15 / 15m` per `userId`) on `DELETE /api/admin/users/:userId/test-purge` in `apps/api/src/server.ts` and exposed `allowTestHardDelete` on `GET /api/auth/me` strictly for `IT_CELL_ADMIN`.
- Implemented single-user atomic cascade purge (`withTransaction`) across 23 linked collections + `Department.hodUserId` unset + `deleteUserSessions` + `disconnectUserSockets` + `TEST_USER_HARD_DELETED` `AuditLog` + `invalidateHierarchyGraph()` in `modules/shivank-admin/backend/src/routes.ts`.
- Added `userId` projection on `CatalogStudentItem` (`shared/academics-core/departmentCatalog.ts`) and inline 2-tap **Test Delete User** controls in `AdminPortal.tsx` (`Users` table) and `DepartmentCatalogPanel.tsx` (`ProfileDetailDrawer`).
- Added `modules/shivank-admin/backend/test/testPurgeGuard.test.mjs`.


## Universal Scoped Soft-Delete, Replace & 15s Undo / Recall (2027-01-01)
- `shared/utils/notificationOutbox.ts`: added `CANCELLED` status, `broadcastId` index, `cancelledAt`, optional `nextRunAt` delay, and `cancelOutboxByBroadcast(broadcastId)`.
- `modules/communication`: added `DRAFT`/`RECALLED` statuses & `undoWindowUntil`/`recalledAt`/`recalledBy*`/`recallReason` on `CommBroadcast`, `deletedBy*` on `CommMessage`/`CommGroupMessage`, WS `broadcast:recalled`/`message:recalled`/`group:message_recalled`, 15s grace delay on publish, `POST /broadcasts/:id/undo`, `POST /broadcasts/:id/recall`, `POST /broadcasts/:id/attachments/replace`, `DELETE /notices/attachments/:fileId`, `DELETE /threads/:id/messages/:messageId`, `DELETE /groups/:id/messages/:messageId`.
- Added 15s Undo countdown toast & attachment Replace/Remove in `SmartNoticeComposer.tsx`, 2-tap **Withdraw / Recall** in `GroupsAndNoticesViews.tsx`, and 10s Undo toast in `DepartmentCatalogPanel.tsx`.
- Added scoped `POST .../restore` endpoints across Admin (`academics`, `timetable`, `programs`), QR (`buildings`, blocking archive during active LIVE/LOCKED QR sessions), Exam (`examinations` draft-only, `timetables`, `notifications`, `seating-plans` draft-only), Library (`books`, `mappings`, `resources`), Faculty (`tasks`, `hod/courses`, `hod/timetable`, `teacher-data/notes`, `teacher-data/assignments`, `announcements`), and Finance (`void/:invoiceNo/restore` unpaid only).
- Added `modules/communication/backend/test/undoRecall.test.mjs`.


## 5-Pass Debug & Security Audit Fixes (2027-01-01)
- Fixed **cross-dept HOD assignment delete/restore leak** in `modules/shivank-faculty/backend/src/teacherStudentDataRoutes.ts` by resolving `CourseOffering.departmentId` before allowing HOD/Dean actions.
- Fixed **announcement delete/restore dead owner / null-dept scope check** in `modules/shivank-faculty/backend/src/routes.ts` (`IT_CELL_ADMIN`/`PRINCIPAL` college-wide; `HOD`/`DEAN` strictly within `manifest.departmentIds`).
- Fixed **immediate external WhatsApp/SMS webhook bypassing 15s Undo window** in `modules/communication/backend/src/groupsBroadcastService.ts` (now deferred `15_000ms` via `.unref()`'d timer re-checking `status: 'APPROVED'`).
- Fixed **arbitrary `oldFileId` deletion risk** in `modules/communication/backend/src/noticeAttachments.ts` (`handleReplaceBroadcastAttachment` now verifies `oldFileId` belongs to `broadcast.attachments`).
- Wired live WS `'broadcast:recalled'`, `'message:recalled'`, and `'group:message_recalled'` handlers in `CommunicationPortal.tsx` and `EmbeddedCommDesk.tsx`, plus `isWithdrawn?: boolean` types in `types.ts`.
- Verified all 23 `test-purge` Mongoose models exist, `npm ci --dry-run --include=dev` passes, and `modules/dev-student/backend/src/` has `0` `.delete(` routes.


## Main Sync & 4-Cycle Portal Bug-Fix Pass (2027-01-01)
- Synced local `new-test-design` with `origin/main` (`2aa2a04`, PR #128) via `git merge --ff-only origin/main` (`0` ahead / `0` behind, zero conflicts, all uncommitted edits preserved).
- **Cycle 1 (Admin/Auth/Dept):** Fixed `DepartmentCatalogPanel.tsx` purge error hidden behind open drawer backdrop (`purgeError` now displays inline inside `ProfileDetailDrawer`); added `rowBusyId` double-submit guard to `Reset`/`Deactivate`/`Activate` buttons in `AdminPortal.tsx`.
- **Cycle 2 (Student/Parent/QR):** Improved `StudentQrAttendanceView.tsx` camera error handling to distinguish `NotFoundError` (no camera → PIN hint) and `NotReadableError` (camera busy) from permission denial.
- **Cycle 3 (Faculty/Comm):** Wired missing **Withdraw** button + italic muted `"Message withdrawn by sender"` styling on group chat bubbles in `GroupsAndNoticesViews.tsx` (with `withdrawingMsgId` double-submit guard).
- **Cycle 4 (Exam/Library/Finance):** Audited zero `TODO`/`FIXME`/`window.alert`/`window.prompt`, zero mass-assignment/stack leaks, zero hooks-after-return; verified full 7-gate release build & all 11 suites.


## Full-ERP Delete/Restore Parity & UI Wiring (2027-01-02)
- Ran automated backend↔frontend route parity scan (`102` backend files / `405` routes / `74` frontend files) — zero dead frontend API paths found; uncovered missing Department delete API and unwired Program/Timetable/Exam/Building Delete + 10s Undo UI controls.
- Added shared `UndoToast` primitive in `shared/components/src/Primitives.tsx` (exported from `shared/components/src/index.ts`).
- Backend: added `DELETE /api/admin/departments/:id` + `POST /api/admin/departments/:id/restore` (`IT_CELL_ADMIN`/`PRINCIPAL`, soft-archive preserving linked records) and `DELETE/POST /api/faculty/hod/programs/:programId(/restore)` (`DEAN`/`PRINCIPAL`/`IT_CELL_ADMIN`, dept-scoped).
- Frontend wired:
  - `AdminDepartmentsView.tsx`: 2-tap **Delete** button + 10s Undo toast on departments.
  - `DepartmentCatalogPanel.tsx`: **Delete** + 10s Undo on **Programs**, **Courses** (renamed from Archive), and **Timetable Slots**.
  - `AdminAcademicViews.tsx`: **Delete** + 10s Undo on `Academics` and `Timetable`.
  - `HodControlPanel.tsx`: **Delete** + 10s Undo on `Courses` and `Timetable`.
  - `ExamOperationsViews.tsx`: **Delete** (DRAFT-only) + 10s Undo on `Examinations`, plus 10s Undo on `Timetable`.
  - `CampusBuildingsManager.tsx`: **10s Undo** on building archive/delete.


## Unlock `dev` Delete Button (Keep `ADMIN01` Locked) (2027-01-02)
- Per explicit user instruction, removed `dev` / `STU-71F87637` / `150499` from `PROTECTED_TEST_PURGE_LOGINS` (`securityPolicy.ts`) and UI guards (`AdminPortal.tsx`, `DepartmentCatalogPanel.tsx`).
- Only `ADMIN01`, self, and last active `IT_CELL_ADMIN` remain permanently hard-locked (`403` + hidden button).
- Updated `modules/shivank-admin/backend/test/testPurgeGuard.test.mjs`.


## Zero-Dependency Water-Flow Motion Core + CollegeWebsite (`/`) (2027-01-02)
- Added `apps/web/src/styles/motion.css` (imported in `apps/web/src/styles.css`): `--ease-water`, `--dur-micro/ui/sheet/flow`, `.flow-hero-in/.flow-hero-1..4`, `.flow-reveal/.is-visible`, `.flow-stagger-1..4` (capped <=240ms), `.surface-lift`, `.press-feedback`, `.cw-scroll-progress`, `overflow-x: clip` on `.cw-page`, and full `prefers-reduced-motion: reduce` fallback.
- Added `shared/components/src/ScrollReveal.tsx` (exported from `shared/components/src/index.ts`): native `IntersectionObserver` (`threshold: 0.12`, `rootMargin: '0px 0px -40px 0px'`, `once: true` default, fails open if unavailable or reduced motion).
- Wired `2px` rAF-throttled passive `scaleX(...)` reading progress hairline, instant-LCP Hero CSS entrance, `<ScrollReveal>` across all major `CollegeWebsite` bands, `.surface-lift` on cards, and `.press-feedback` on Hero CTAs.

## Checkpoint: Categorized Users & Roles Directory
- Added [userCategories.ts](file:///f:/ERP/modules/shivank-admin/frontend/src/admin/userCategories.ts) with deterministic role-priority grouping (`Leadership & Administration`, `Deans & HODs`, `Officers & Staff`, `Faculty & Mentors`, `Students`, `Parents & Guardians`, `Other Accounts`).
- Updated `Users` view in [AdminPortal.tsx](file:///f:/ERP/modules/shivank-admin/frontend/src/AdminPortal.tsx) so `Users & Roles` loads up to `100` records per page, displays wrapping category filter pills with live counts, and groups accounts under collapsible category header rows inside the existing ledger table (with shared `renderUserRow` helper and zero changes to backend APIs or `Students`/`Faculty` flat tabs).
- Added scoped Swiss Academic styles in [styles.css](file:///f:/ERP/apps/web/src/styles.css) for `.user-category-strip`, `.user-category-pill`, and `.user-group-*`.

## Checkpoint: Motion Prompt 2 — Crisp Swiss Academic ERP Transitions
- Extended [motion.css](file:///f:/ERP/apps/web/src/styles/motion.css) with `120ms–250ms` GPU-only internal ERP transitions (`.erp-view-enter`, `.erp-tab-panel`, `.modal`, `.modal--fast`, `.quick-search-modal`, `.profile-drawer` right slide / `<640px` sheet, `.toast`, `.erp-undo-toast` + `.erp-undo-progress`, `.erp-skeleton` shimmer, `.btn`/`.nav-item`/`.portal-tab`/`.summary-card` polish, reduced-motion overrides).
- Wired `.erp-view-enter` in [App.tsx](file:///f:/ERP/apps/web/src/App.tsx) and `key={activeNavId}` `.erp-tab-panel` in [PortalShell.tsx](file:///f:/ERP/shared/components/src/PortalShell.tsx) (covers all 8 portals uniformly with zero list staggering).
- Added optional `variant="fast"` (`<= 140ms`) to `DialogModal`, shimmer bars to `LoadingState`, and GPU `scaleX` progress bar to `UndoToast` in [Primitives.tsx](file:///f:/ERP/shared/components/src/Primitives.tsx); wired `variant="fast"` into [StudentQrAttendanceView.tsx](file:///f:/ERP/modules/qr-attendance/frontend/src/StudentQrAttendanceView.tsx) and [TeacherQrAttendanceView.tsx](file:///f:/ERP/modules/qr-attendance/frontend/src/TeacherQrAttendanceView.tsx); wired `.erp-undo-toast` into [SmartNoticeComposer.tsx](file:///f:/ERP/modules/communication/frontend/src/SmartNoticeComposer.tsx); guarded `scrollIntoView` in [DepartmentCatalogPanel.tsx](file:///f:/ERP/modules/shivank-admin/frontend/src/admin/DepartmentCatalogPanel.tsx).

## Checkpoint: Student Enrolled Courses & Cascading Auto-Fill
- Updated [departmentCatalog.ts](file:///f:/ERP/shared/academics-core/departmentCatalog.ts) & [index.ts](file:///f:/ERP/shared/academics-core/index.ts) to attach `enrolledCourses` per student via one batched `StudentEnrollment.find` (with `class_offering` fallback for legacy un-enrolled students so live accounts immediately show their class courses).
- Updated [routes.ts](file:///f:/ERP/modules/shivank-admin/backend/src/routes.ts) (`POST /admin/users` & `PUT /admin/students/:studentId/profile`) with `resolveDepartmentProgram` (`programId` + name binding) and idempotent `autoEnrollStudentInClassCourses` (`StudentEnrollment.bulkWrite` `$setOnInsert`).
- Updated [DepartmentCatalogPanel.tsx](file:///f:/ERP/modules/shivank-admin/frontend/src/admin/DepartmentCatalogPanel.tsx) to show course count on `StudentSummaryCard` and an **Enrolled Courses** list inside the student `ProfileDetailDrawer`.
- Updated [AdminPortal.tsx](file:///f:/ERP/modules/shivank-admin/frontend/src/AdminPortal.tsx) so `Create student` & `Student details` modals fetch cached department options from `/admin/departments/:id/overview`, cascade `Department → Program → Class → Semester / Mentor`, and preview matching courses to auto-enroll on save.

## Checkpoint: Username-Style Login IDs (`SAURABH101`)
- Added `formatUsernameLoginId` in [idGenerator.ts](file:///f:/ERP/shared/academics-core/idGenerator.ts) (exported via [index.ts](file:///f:/ERP/shared/academics-core/index.ts)): strips honorific titles (`Dr.`, `Prof.`, `Mr.`, `Mrs.`, `Ms.`, etc.), takes first clean alphanumeric name stem (max 14 chars), and assigns sequential 3-digit suffix starting at `101` (e.g. `SAURABH101`, `SAURABH102`, `RAJESH101`).
- Switched `uniqueLoginId` ([routes.ts](file:///f:/ERP/modules/shivank-admin/backend/src/routes.ts)), `allocateFacultyLoginId` ([facultyAccountRequestRoutes.ts](file:///f:/ERP/modules/shivank-admin/backend/src/facultyAccountRequestRoutes.ts)), and `allocateLoginId` ([facultyReplacementRoutes.ts](file:///f:/ERP/modules/shivank-admin/backend/src/facultyReplacementRoutes.ts)) to `formatUsernameLoginId` (case-insensitive login already works for `Saurabh101`/`saurabh101`/`SAURABH101`). Existing account IDs remain untouched.

## Checkpoint: Back-Guard, Single Student ID & Credential Reset UX
- Fixed Browser Back ejecting logged-in users out to `/`: added `{ campusosErp: true }` stealth history guard + `campusos:erp-back` event in [App.tsx](file:///f:/ERP/apps/web/src/App.tsx) and [main.tsx](file:///f:/ERP/apps/web/src/main.tsx), plus in-portal `navHistoryRef` tab back-step in [PortalShell.tsx](file:///f:/ERP/shared/components/src/PortalShell.tsx).
- Unified Student ID & Login ID on `POST /admin/users` ([routes.ts](file:///f:/ERP/modules/shivank-admin/backend/src/routes.ts)): `studentId` is now optional and defaults to the generated username `loginId` (e.g. `SAURABH101`), removed duplicate manual `Student ID` input from `Create student` modal in [AdminPortal.tsx](file:///f:/ERP/modules/shivank-admin/frontend/src/AdminPortal.tsx), and fixed misleading `6-character` / `sessionPreserved: true` copy (`10-character` temp password, active sessions invalidated on reset).
- Added per-field `Copy ID` / `Copy Password` buttons + `Copy both & close` in [AdminPortal.tsx](file:///f:/ERP/modules/shivank-admin/frontend/src/AdminPortal.tsx), storing only non-secret `loginId` in `sessionStorage` (`campusos:last-login-id`) so [main.tsx](file:///f:/ERP/apps/web/src/main.tsx) auto-prefills the Login ID on the `/erp` sign-in screen.

## Checkpoint: Full-System ID/Password Unification & Admin Login ID Editor
- Centralized `generateTempPassword()` (10-char unambiguous alphabet) in [idGenerator.ts](file:///f:/ERP/shared/academics-core/idGenerator.ts) and wired across [routes.ts](file:///f:/ERP/modules/shivank-admin/backend/src/routes.ts), [facultyAccountRequestRoutes.ts](file:///f:/ERP/modules/shivank-admin/backend/src/facultyAccountRequestRoutes.ts), [facultyReplacementRoutes.ts](file:///f:/ERP/modules/shivank-admin/backend/src/facultyReplacementRoutes.ts), and [parentService.ts](file:///f:/ERP/modules/shivank-parent/backend/src/services/parentService.ts).
- Switched Parent creation in [parentService.ts](file:///f:/ERP/modules/shivank-parent/backend/src/services/parentService.ts) to unified `formatUsernameLoginId` (`parentProfileId = loginId`, eliminating random `PAR-`/`PARP-` hex IDs & 24-char base64url password). Upgraded [GuardianLinkManager.tsx](file:///f:/ERP/modules/shivank-parent/frontend/src/components/GuardianLinkManager.tsx) & [FacultyRequestsView.tsx](file:///f:/ERP/modules/shivank-admin/frontend/src/FacultyRequestsView.tsx) with separate `Copy ID` / `Copy Password` buttons and `campusos:last-login-id` pre-fill.
- Fixed stale `6-character` copy in [FacultyPortal.tsx](file:///f:/ERP/modules/shivank-faculty/frontend/src/FacultyPortal.tsx), added `'EXAM_ADMIN'` to `allowedRoles` in [AdminPortal.tsx](file:///f:/ERP/modules/shivank-admin/frontend/src/AdminPortal.tsx), and guarded `/erp` `popstate` in [StudentPortal.tsx](file:///f:/ERP/modules/dev-student/frontend/src/StudentPortal.tsx).
- Added `IT_CELL_ADMIN`-only `PATCH /api/admin/users/:id/login-id` (hard-locks `ADMIN01`, writes `AuditLog`) and inline `Save ID` controls inside `Account details` / `Student details` modals so every non-admin account ID can be updated cleanly from the live Admin Portal.

## Checkpoint: 20-Bug Full-ERP Hunt & Fix Pass
- Fixed 20 verified bugs across 10 files: login/change-password `disabled` double-submit guards across all 6 portals (`AdminPortal`, `FacultyPortal`, `StudentPortal`, `LibraryPortal`, `ParentPortal`, `ExamPortal`) + Library Clearance check; contradictory `12+ chars` copy in `ExamPortal`; stale login/lookup placeholders (`ExamPortal`, `FacultyPortal`, `LibraryExtrasViews`); raw `<a href="/erp">` replaced with `location.replace('/erp')` in `StudentPortal`; `Outbox`/`NotificationOutbox` jargon removed from `FeeNoticeStudio` and `LibraryExtrasViews`; duplicate stale `6-character` doc comments removed from `facultyAccountRequestRoutes.ts` & `facultyReplacementRoutes.ts`; dead `randomBytes`/`randomInt` imports removed from `shivank-admin/backend/src/routes.ts`.

## Checkpoint: Deep Bug Hunt Round 2 (Backend Integrity + Cancel/Validation Bugs)
- `libraryService.ts`: bounded book-return `$inc: { availableCopies: 1 }` with `deletedAt: null` + `$expr: { $lt: ['$availableCopies', '$totalCopies'] }` and added `runValidators: true` on issue/return updates.
- `adminSystemRoutes.ts`: handled both string and object `session` docs in Active Sessions (matching `routes.ts`).
- `examMarksResultService.ts` & `examCoreService.ts`: added `runValidators: true` on `ExamMark`/`AdmitCard` upserts and bounded `examCode.slice(0, 16)` so `admitCardNumber` never truncates student `rollNumber`.
- `AdminRoleDetailsAndReplacements.tsx` & `DynamicCustomModuleView.tsx`: fixed destructive Cancel bug where cancelling `window.prompt` still submitted approve/reject decisions; added `busy` double-submit guard to `decide()`.
- `LibrarianDeskViews.tsx` & `HodControlPanel.tsx`: added strict integer/range validation (`1–14` renew days, `1–30` loan days, `1–12` semester, non-empty class/roll) before API submission.
- `AdminPortal.tsx`, `FacultyRequestsView.tsx`, `GuardianLinkManager.tsx`: added `.catch(() => undefined)` on all `navigator.clipboard?.writeText(...)` calls to prevent unhandled promise rejections.

## Checkpoint: Surgical Pre-Azure Hardening
- Switched `ALLOW_TEST_HARD_DELETE` to strict fail-closed `=== 'true'` in [auth.ts](file:///f:/ERP/apps/api/src/routes/auth.ts) and [routes.ts](file:///f:/ERP/modules/shivank-admin/backend/src/routes.ts); updated [testPurgeGuard.test.mjs](file:///f:/ERP/modules/shivank-admin/backend/test/testPurgeGuard.test.mjs).
- Appended `*.pem`, `*.key`, `*.dump`, `*.bak` to [.gitignore](file:///f:/ERP/.gitignore).
- Added `"engines": { "node": ">=22.0.0" }` to root [package.json](file:///f:/ERP/package.json).
- Persisted **Strict Local-Folder-Only Installation Rule** in [AGENTS.md](file:///f:/ERP/AGENTS.md) and added `.tools/`, `.local-cache/`, `.secrets/` to [.gitignore](file:///f:/ERP/.gitignore).

## Checkpoint: Stealth `/erp` State Preservation, F5 Restore & Multi-Step Back/Forward (Option B)
- Added [erpNavState.ts](file:///f:/ERP/shared/components/src/erpNavState.ts), [KeepAliveTab.tsx](file:///f:/ERP/shared/components/src/KeepAliveTab.tsx) (lazy mount + native `hidden`), and [usePersistedPortalNav.ts](file:///f:/ERP/shared/components/src/usePersistedPortalNav.ts) (allowlisted `sessionStorage` restore + bounded LRU `maxAlive = 6`), exported from [index.ts](file:///f:/ERP/shared/components/src/index.ts).
- Added `[hidden] { display: none !important; }` safety rule in [motion.css](file:///f:/ERP/apps/web/src/styles/motion.css).
- Updated [PortalShell.tsx](file:///f:/ERP/shared/components/src/PortalShell.tsx): removed `<div key={activeNavId}>` remounting, added flat `{ campusosErp: true, portalKey, navId }` `pushState`/`popstate` under `/erp` (never leaving `/erp`), and saved/restored per-tab `window.scrollY`.
- Updated [App.tsx](file:///f:/ERP/apps/web/src/App.tsx) and [main.tsx](file:///f:/ERP/apps/web/src/main.tsx) to restore `readActivePortal()` (re-verified against `canAccessPortal`) on `F5` with zero `pushState(` in `App.tsx`.
- Wired `usePersistedPortalNav`, `KeepAliveTab`, and `clearErpNavState()` on sign-out across all 8 portals (`AdminPortal`, `FacultyPortal`, `StudentPortal`, `ExamPortal`, `FinancePortal`, `LibraryPortal`, `ParentPortal`, `CommunicationPortal`).
- Added regression guards in [coreIntegrity.test.mjs](file:///f:/ERP/shared/academics-core/test/coreIntegrity.test.mjs).
