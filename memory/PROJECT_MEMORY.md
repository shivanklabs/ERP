# College ERP project memory

## Mission

Build a secure College ERP as one integrated modular monolith for students, faculty, administration, parents, library, and finance workflows.

## Current status

- Stack selected and Admin Portal foundation implemented locally: React + TypeScript + Vite; Node.js + TypeScript + Express; MongoDB + Mongoose; npm workspaces.
- `F:\ERP` is a Git checkout connected to `https://github.com/shivanklabs/ERP.git`; inspect the active branch and worktree before Git operations. Admin changes belong on `shivank`; do not push feature changes to `main`.
- Admin implementation includes the common admin shell and auth flow, account/role management, department CRUD and HOD assignment, dashboard, audit logs, settings, models, API registration, and bootstrap script. See `memory/modules/shivank-admin.md` for details and integration gaps.
- Library implementation (`modules/saurabh-library`, merged in PR #5 & PR #10) includes department-scoped Faculty Librarian appointment (Dean/Principal/IT Cell Admin), department book CRUD, cross-department catalog & borrow/waitlist requests, direct issue/return/renew/lost circulation, ₹5/day overdue fine calculation (with department grace days & holiday exclusions), offline fine settlement, targeted online resources auto-synced with `dev-student` `CourseOffering` + Faculty subject notes desk, CSV bulk book/mapping import & defaulters export, No-Dues clearance checks + `StudentPortal` read-only card, live `LibraryContractProvider` + Finance/Parent contract hooks, configurable `LibraryPolicy`, and In-App alerts + env-driven SMS/WhatsApp webhook dispatch (`LibraryAlert`). See `memory/modules/saurabh-library.md` for details.
- Parent Portal implementation (`modules/shivank-parent`) includes `ParentProfile`, `GuardianStudentLink` (multi-guardian and multi-child verified read-only links with per-scope flags), `GuardianInquiry`, `ParentNotification`, strict read-only backend enforcement (`/api/parent`), staff guardian verification/provisioning desk, synthetic seed script (`npm run seed:parent`), policy tests (`npm run test:parent`), and React `/parent` views wired into `apps/api/src/server.ts`, `apps/web/src/main.tsx`, and `apps/web/src/App.tsx`. See `memory/modules/shivank-parent.md` for details.
- Finance/academics/attendance/exam/student profile workflows remain dependent on their owning module APIs. Do not infer those features from UI placeholders.
- Admin API and web startup were checked against local MongoDB on 2026-12-13. The current isolated Admin worktree lacks installed workspace dependencies, so its latest production build could not run; do not install without approval.
- Repository `https://github.com/shivanklabs/ERP.git` is public with default branch `main`; the connected GitHub account reports push access. Initial bootstrap README commit: `e92a7db732aa7c75cd7bc8f147dcb7ceca448a82`.
- Admin core PR [#1](https://github.com/shivanklabs/ERP/pull/1) and dashboard/bootstrap/policy-test follow-up PR [#6](https://github.com/shivanklabs/ERP/pull/6) are merged. Student Portal expansion PR [#7](https://github.com/shivanklabs/ERP/pull/7) is also merged; see the newest session checkpoints for current integration state.
- GitHub branches created: `main`, `shivank`, `nistha`, `dev`, `saurabh`, and `yash`. The four member branches were created from the scaffold head so all team folders are present. All currently report `protected: false`.
- The local `F:\ERP` folder has Git metadata. Keep module work on its owning branch and preserve concurrent member work.

## Team ownership

- Shivank: `modules/shivank-admin`, `modules/shivank-parent`, core architecture and integration.
- Nistha: `modules/nishta-exam`.
- Dev: `modules/dev-student`.
- Saurabh: `modules/saurabh-library`.
- Yash: `modules/yash-finance`.

Parent Portal is owned by Shivank; there are five team members.

## Agreed requirements from the master brief

- One integrated frontend, one integrated backend, and one MongoDB database (`college_erp`).
- A common login system; backend authorization by role and assigned scope.
- Verified guardian-student links and initially read-only parent access.
- Class Mentors may create and manage student accounts only in their assigned class unless explicitly delegated.
- Use synthetic data, secure password hashing, and audit sensitive account operations.
- Soft-delete by default; keep schemas and migrations version-controlled.
- Local-first development; do not expose the development machine publicly.
- Do not implement an actual payment gateway without approval.

## Pending decisions

See `docs/ARCHITECTURE_PLAN.md`, `docs/UI_DESIGN_SYSTEM.md`, and `memory/shared/decisions.md`. Accepted stack, security, and **Swiss Academic Design System** UI/UX rules are recorded there; role/workflow integration questions remain documented.

## Collaboration preferences and safeguards

- Explanations should use Hinglish in Roman script when practical, be direct, and name changed files.
- Read `memory/PROJECT_MEMORY.md` once at a new session start or when prior context is missing. During an active session, do not reread all project memory for each task; consult the latest session checkpoint and only the relevant module/shared memory when the next step or context is unclear. See root `AGENTS.md`.
- Inspect actual files and Git status before edits; distinguish confirmed state from proposals.
- Keep changes small. Ask before unapproved refactors, renames, deletions, dependency/configuration changes, or migrations.
- Team/module guidance is not filesystem security. Do not claim strict write isolation, branch protections, or AI permission enforcement unless actually configured and verified.
- Local development is the initial target. Production/staging planning can wait, while avoiding unsafe foundations.

## Session log

### 2026-12-13

- Inspected the empty workspace and confirmed there was no Git repository or existing code.
- Created the planning scaffold and baseline documentation after the user authorized creation.
- No dependencies were installed and no application code was generated.
- Read the portable project memory; reconciled it with the actual current workspace and preserved its unresolved decisions and collaboration rules.
- Confirmed GitHub connector access after installation. Verified the private repository was empty, initialized `main` with a README bootstrap commit, pushed the complete planning scaffold to `shivank`, and opened draft PR #1. No feature implementation was added and the PR was not merged.
- Created missing module-owner branches `nistha`, `dev`, `saurabh`, and `yash` from the scaffold branch. Verified all six expected branch refs; none is protected yet.

### 2026-12-13 — Admin Portal implementation

- User approved the React + TypeScript + Vite, Express + TypeScript, MongoDB + Mongoose stack and requested the Admin Portal core be completed.
- Added npm workspace structure, shared session auth, Admin API/models/bootstrap script, and integrated Admin UI.
- Added server-side user search/pagination and safe department status filtering; added persistent HOD assignment tied to an active HOD account and audit event.
- `npm.cmd run build` passed for both the web production bundle and API TypeScript compilation.
- At initial implementation time, MongoDB was unavailable and end-to-end checks were not verified. A local MongoDB run was completed later; see the newest Admin checkpoint. Authorization test script was added later using Node's built-in runner.
- npm install previously reported 3 critical advisories; npm audit endpoint was unreachable. No dependency upgrades were applied.
- Local branch/worktree and remote state have since been initialized and verified; see the current session checkpoint for the active branch and sync status.

### 2026-12-13 — Saurabh Library Portal implementation

- Implemented `modules/saurabh-library` (`DepartmentLibrarian`, `LibraryBook`, `BookIssue`, `BookRequest` models; Zod validators, service, controllers, and `/api/library` router; React `LibraryPortal` and `LibrarianDeskViews`).
- Enforced server-side authentication, temporary-password gate, CSRF checks, Dean/Admin librarian appointment scope, department-only Faculty Librarian control, cross-department borrowing, atomic copy counts, soft deletes, and ₹5/day overdue fine calculation with offline settlement.
- Wired `modules/saurabh-library` into root `package.json`, `apps/api/tsconfig.json`, `apps/web/tsconfig.json`, `apps/api/src/server.ts`, and `apps/web/src/App.tsx` + `apps/web/src/main.tsx`.
- `npm.cmd run build` passed for both `college-erp-web` and `college-erp-api` at implementation time; Library-specific database flows remain unverified.

- 2026-12-13 independent review: Admin CSRF, delegation/scope checks, shared temporary-password gate, session invalidation, rate limits, validation and no-store fixes are implemented; docs/checkpoint updated. The built-in Admin policy tests were later added; dependency upgrades remain approval-gated.

### 2026-12-14 — Shivank Parent Portal implementation

- Implemented `modules/shivank-parent` (`ParentProfile`, `GuardianStudentLink`, `ParentNotification` models; Zod validators, pure `policy.ts`, `parentAuth.ts` middleware, `parentService.ts`, `parentController.ts`, `/api/parent` router, `seed-shivank-parent.ts`, and React `ParentPortal` + `GuardianLinkManager` + `ParentViews`).
- Enforced strictly read-only parent access to verified linked children across academics, attendance, published results (`nishta-exam` contract), authorized fee status (`yash-finance` contract), library summary (`saurabh-library` contract), and notifications, supporting multiple guardians and multiple children.
- Wired `modules/shivank-parent` into `shared/auth/backend/sessionAuth.ts`, `apps/api/src/server.ts`, `apps/api/tsconfig.json`, `apps/web/tsconfig.json`, `apps/web/src/main.tsx`, `apps/web/src/App.tsx`, `modules/shivank-admin/frontend/src/AdminPortal.tsx`, `package.json`, and `apps/api/package.json`.
- `npm.cmd run build` passed for both `college-erp-web` (`tsc --noEmit && vite build`) and `college-erp-api` (`tsc -p tsconfig.json`) after installing approved workspace dependencies (`package-lock.json` updated for `saurabh-library` and `shivank-parent` workspaces). `npm.cmd run test:parent` (11 checks) and `npm.cmd run test:admin` (12 checks) passed on Node v26.13.0.

### 2026-12-28 — Synced Checkpoint (PRs #66–#98)

- Live production deploys on Render (`college-erp-oagb.onrender.com`, Singapore, Brotli edge) with Brevo HTTPS email API.
- Shipped: Institutional Hierarchy Graph (`shared/auth/backend/hierarchyGraph.ts`), HOD/Dean full multi-dept authority, Teacher academic notes workbench with Admin/Govt data lock, HOD Dynamic Workspace Builder Phase 1 (`CustomModuleDefinition`/`CustomModuleRecord`, 5 templates), Super Admin Unified Data Control Center (6 tabs, portal switcher hidden inside `/admin`), `AUDIT_REPORT.md` + `FIX_TRACKER.md` (12 bugs fixed in PR #97), `admin.md`, and `superAdminDataRouter` auth/CSRF mount-order fix (PR #98).
- Updated `AGENTS.md` with mandatory **Rulebook Read & PR Memory Gate** (every branch, every agent, every PR), **Ponytail Lean Code Standard**, and **ERP Backend Engineering Rules**.
- See `memory/sessions/2026-12-28-admin-faculty-dean-superadmin.md` and `memory/modules/shivank-admin.md` for full details.
