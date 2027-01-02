# ERP agent working rules

## MANDATORY ENTRY GATE: Rulebook Read & PR Memory Update (Every Branch, Every Agent, Every Contributor)

- **Hard Gate #1 — Read the rulebook first:** Before starting ANY work on ANY branch, every AI agent and every contributor (new or existing) MUST read `AGENTS.md` in full. Do not write or edit a single line of code without reading this rulebook first.
- **Hard Gate #2 — Update `memory/` in EVERY PR:** Every pull request that adds/changes features, fixes bugs, modifies APIs/schemas/architecture, or changes project rules MUST update:
  - a dated checkpoint in `memory/sessions/YYYY-MM-DD-*.md`
  - the affected `memory/modules/<module>.md`
  - `memory/shared/*.md` whenever API contracts, DB schemas, security rules, or architecture change
  - `memory/PROJECT_MEMORY.md` when overall project status changes
- **No exceptions — hard stop:** If either condition is not fulfilled, the work/PR is **BLOCKED** and must NOT be merged or considered complete.

## Project memory reading

- At the start of a new session, or when prior context is missing, read `memory/PROJECT_MEMORY.md` once.
- During an active session, use the conversation and latest verified project state. Do not reread the full project memory just because a new task arrives.
- If context or the next action is unclear, check the newest `memory/sessions/` checkpoint first, then only the relevant module/shared memory. Read the full project memory again only when broader context is needed.
- Before editing, inspect the target files and the actual Git state. Do not treat memory as proof that a planned feature exists.
- Update project memory for significant decisions, features, API/schema changes, architecture changes, and meaningful session checkpoints.

## Project safeguards

- Respect module ownership and use pull requests into `main`; do not push feature work directly to `main`.
- **No new branches or worktrees without Shivank's approval:** Do NOT create any new Git branch or worktree unless Shivank explicitly asks for one. Most extra/ongoing work should be done on the `core_website` branch.
- Keep review work visible continuously: commit and push each meaningful, reviewable work chunk promptly, and keep the feature PR current so Claude and teammates can review before the whole task/session is finished. Do not wait until session end to publish accumulated work.
- Session work must be saved and synced: before ending a task/session, make sure all agent-authored changes are committed in small logical commit(s) on the authorized module/feature branch and pushed to the remote. If the current branch is `main`, create/use the correct feature branch and open/update a PR; never push feature commits directly to `main`.
- Before each sync, inspect the branch and remote state and bring the working branch up to date without force-pushing. Stage only files changed for the current task; preserve unrelated user or team changes. After syncing, verify the remote head and report the branch, commit hash(es), and PR link. If Git or the remote is unavailable, explain the blocker and do not claim the work is synced.
- Do not install dependencies or change app/database configuration without approval.
- Dependency compatibility and team consistency:
  - Treat Windows 10 as a supported development platform. Before proposing a dependency or version change, verify it supports Windows 10 and the project's selected Node.js runtime, including any native binaries or install scripts. If compatibility cannot be verified, do not add it; ask first.
  - Keep one authoritative `package-lock.json` at the repository root. Team members use the same approved lockfile; do not create per-module lockfiles or install/update dependency trees independently.
  - If a dependency is used by multiple workspaces, keep its declared version compatible and consistent across them, and resolve one shared version in the root lockfile where possible. Check the resolved tree with `npm ls` before proposing the change.
  - Any dependency/version change still requires user approval, then must be committed with the root manifest and lockfile together on the owning branch.
- **Strict Local-Folder-Only Installation Rule:**
  - **ZERO Global / System Installs:** Never run `npm install -g`, `winget`, `choco`, `pip install --user`, or write tools/caches/configs into Windows system directories (`C:\Windows`, `C:\Program Files`, `%APPDATA%`, `%LOCALAPPDATA%`).
  - **Project-Scoped Only:** Every package, CLI, runtime cache, or helper script MUST stay inside the active repository folder (`./node_modules`, `./.tools`, `./.local-cache`).
  - **Git Hygiene:** Keep `./.tools/`, `./.local-cache/`, and `./.secrets/` listed in `.gitignore` so local tooling or keys are never committed.
  - **No Unapproved Installs:** Always ask before adding any new npm package or binary, even locally.
- Keep changes small; do not make unapproved destructive changes, refactors, renames, or deletions.
- Enforce authorization in backend code when implementing features. Use synthetic data and never commit credentials or real student data.
- **Direct cross-portal Admin (`IT_CELL_ADMIN`) access:** `IT_CELL_ADMIN` is authorized to log directly into and access every ERP portal (`/admin`, `/student`, `/library`, `/parent`, and upcoming `/exam`, `/finance`) using the common institutional login/session without requiring a separate `STUDENT`, `PARENT`, or departmental assignment. Portal backends must recognize `IT_CELL_ADMIN` on the server side (returning `200`/portal workspace or admin inspection view rather than `403` role-rejection) while keeping all non-admin roles strictly scoped and auditing sensitive cross-portal admin operations.

## UI/UX & Swiss Academic Design System (Mandatory for All Portals)

- **Single unified identity:** Every ERP portal (`shivank-admin`, `dev-student`, `saurabh-library`, `shivank-parent`, `nishta-exam`, `yash-finance`) must follow the **Swiss Academic Design System** documented in `docs/UI_DESIGN_SYSTEM.md`. No module may invent an independent theme, color palette, typography scale, or shell layout.
- **Centralized tokens & shared components:** All portals must consume centralized CSS design tokens (`--bg-paper: #F7F6F2`, `--bg-rail: #F1EFE9`, `--ink-primary: #1A1A19`, `--accent-red: #B23A3A`, `--border-grid: #E5E3DC`, `--bg-surface: #FFFFFF`, `--radius-xs: 8px`, `--radius-sm: 12px`, `--radius-pill: 999px`) and shared layout/UI primitives under `shared/components/` (`PortalShell`, `PageHeader`, `DataTable`, `FilterToolbar`, `DialogModal`, `StatusBadge`, `EmptyState`, `LoadingState`).
- **Common Application Shell:** Every portal must share the same fixed left navigation (`248px` desktop, drawer on mobile) and sticky topbar containing breadcrumbs, page heading, integrated portal switcher (never floating/overlapping fixed buttons), search, notifications, and user profile menu.
- **Forbidden UI patterns:** Do not use generic AI-generated SaaS dashboard styling, gradient backgrounds, glassmorphism, decorative illustrations, emoji icons, heavy drop shadows, repetitive KPI card grids where structured tables/editorial strips fit better, or unnecessary animations. Use crisp monochrome SVG line icons instead of emojis or Unicode dingbats.
- **Design work isolation:** Do not install new UI/icon/CSS dependencies without approval, and do not modify backend APIs or database schemas during UI/design implementation tasks.

### Mandatory UX & Reality Rules (Lesson-Locked from PR #124–#128)

1. **Max-3-Tap Journey Rule (PR #125 fix):** No new feature is "Done" until its primary user has a direct 1–2 click entry button right on their Home Dashboard. Never bury core features inside hidden sub-tabs and call the task finished.
2. **Progressive Disclosure & Zero-Overflow Rule (PR #127/#128 fix):** Show at most **5 scannable fields** by default on any list row or card. Put full details (15+ profile fields, guardian info, address, history) inside a click-to-open **Right-Side Drawer / Detail Modal**. Horizontal scrollbars or clipped content on **any viewport (`375px` mobile through desktop)** are strictly banned.
3. **Direct Action & Zero Silent Clicks (PR #126 fix):** Open primary quick actions (QR Scan, Quick Notice, View Profile, Add Course) directly in a **Modal or Side Drawer** instead of redirecting pages. Every action button MUST show an immediate loading/`disabled` state plus a clear Success/Error Toast or inline message.
4. **Actionable Empty States & Plain College Language:** Never render bare `"No data found"` dead-ends — always pair empty states with the next clear action button (e.g., `"No programs yet — [+ Add First Program]"`). Never leak internal DB/code jargon (`CourseTeachingBinding`, `AcademicTerm`, `resolve-audience`, `Outbox`) into UI labels; use plain college wording (`Assigned Teachers`, `Semester / Session`, `Check Recipients`).
5. **Real Browser & Non-Empty Data Reality Check (PR #124/#127 fix):** Never mark a PR ready on mocked unit tests alone. After any UI or middleware change, run `npm run build` + boot the API/browser to verify: (a) JS/CSS assets load `200 OK` without hanging, (b) real API calls return non-empty realistic data, and (c) `375px` mobile layout stays intact with zero overflow.
6. **UI-First Spec Check Before Coding:** Before starting any UI task, write a **4-line User Flow** (`Start Screen -> Click -> Result -> Error/Empty state`) first, then implement.

## Zero-Bug Policy & Pre-Merge Build Gate (Mandatory)

- **Zero-bug standard:** Every AI agent and contributor must treat production stability as non-negotiable. Do not open, push as ready, or merge any PR with known compile errors, failing tests, runtime crashes, broken auth/CSRF flows, or unverified UI changes.
- **Mandatory pre-merge release gate (NO EXCEPTIONS before opening/merging ANY PR into `main`):** Every PR must pass ALL checks below cleanly with **zero errors** so production deploys never break on Render:
  1. `npm ci --dry-run --include=dev` — confirms root `package.json` (including all `workspaces`) and `package-lock.json` are 100% in sync (prevents Render `EUSAGE` deploy failures!).
  2. `npm run lint:boundaries` — confirms `0` cross-module import violations across `modules/`, `shared/`, and `apps/`.
  3. `npm run build` (`college-erp-web` `tsc --noEmit && vite build` AND `college-erp-api` `tsc`).
  4. Verify compiled `apps/api/dist/` has `0` unresolved relative `.js` imports (prevents runtime `ERR_MODULE_NOT_FOUND` crashes on start).
  5. **All 11 test suites** (`test:admin`, `test:qr`, `test:comm`, `test:parent`, `test:faculty`, `test:exam`, `test:finance`, `test:student`, `test:library`, `test:core`, `test:hierarchy`) — `0` failures.
  6. **Auth/RBAC & stealth check:** No route missing server-side `requireAuthenticated` / `requireAnyRole` / `CSRF`, and no unauthorized direct URL access or account enumeration introduced.
  7. **Post-merge Render verification:** After merging into `main`, verify live `GET /api/health` returns `HTTP 200` with `db: "connected"` before considering the release complete.
  - **Hard rule:** Never merge a PR blindly or on "looks fine". If ANY gate fails or is unverified, **STOP — do NOT merge** until the root cause is fixed and re-verified.
- **React Rules of Hooks:** Always declare hooks (`useState`, `useEffect`, `useMemo`, `useCallback`, `useRef`) unconditionally at the top of every component — **never** after an early `return` or inside a conditional branch (prevents `Minified React error #310` post-login crashes).
- **Auth, CSRF & Shared UI Contract Checks:**
  - Verify props against actual component signatures in `shared/components/src/` before rendering (`SwissAuthCard`, `StatusBadge`, `EmptyState`, `InlineNotice`, `DialogModal`, `SectionBlock`, `LoadingState`).
  - Always fetch `/api/auth/csrf` and send `X-CSRF-Token` on `POST /api/auth/login`, `logout`, password changes, and every mutating API request.
  - Keep post-login route guards aligned with each role's owning portal.
- **No silent white screens:** Keep `PortalErrorBoundary` and stale-chunk auto-reload active, and always surface exact user-safe API error messages with HTTP status and `[Ref: requestId]` (never raw stack traces).
- **Merge checklist:** Before approving or merging any PR, confirm: clean diff with no unintended files/duplication, zero conflict markers, passing build + tests, no hardcoded secrets/credentials, and no duplicate branches left behind.

## Lean Code & Ponytail Standard (Mandatory)

- **Always use `ponytail` mode (`full` default)** on every coding, bugfix, refactoring, and review task unless explicitly told otherwise.
- **Smallest complete change:** Write the minimum code that fully solves the task. Reuse existing helpers, shared UI primitives, and installed dependencies — never add abstractions, wrappers, options, or "for later" code nobody asked for.
- **Deletion beats addition:** Remove dead code, unused imports, redundant helpers, and unnecessary lines while keeping every trust-boundary check, Zod validation, CSRF guard, auth scope check, error handler, and AuditLog intact.
- **Debug before merging:** Never ship or merge without running `npm run build` and the relevant module tests (`test:admin`, `test:parent`, `test:faculty`, `test:exam`, `test:comm`, `test:finance`).

## Admin Control Plane Contract (Mandatory for All Modules)

- No module owner may directly edit `modules/shivank-admin` to expose module rules or emergency override actions.
- Every module must export a typed `adminContract.ts` from its own backend folder defining its configurable `policies` (JSON-schema-like metadata) and safe `overrides` (backed by module service methods, never raw DB updates).
- All Admin-invoked mutations must enforce optimistic concurrency (`409 Conflict` on stale updates), require a non-empty `reason`, and write a `before`/`after` JSON diff to `AuditLog`.
- `IT_CELL_ADMIN` retains full cross-portal control via the Control Plane without duplicating daily clerical UIs inside Admin.

## ERP Backend Engineering Rules (Node.js + Express + MongoDB)

### 1. Mandatory Research Phase (NEVER Skip)
Before writing or editing ANY code:
- Inspect `package.json` to confirm module system (CommonJS `require` vs ESM `import`), installed packages, and scripts.
- Read ALL relevant existing files first: Mongoose models, controllers, routes, auth/RBAC middlewares, and central error handlers.
- Never guess field names, enum values, `ref` names, middleware signatures, or `req.user` properties. Verify them directly from the codebase.

### 2. Plan-First Gate
For any new feature or multi-file change:
1. First present a brief plan:
   - Existing files read and key patterns found
   - Files to create/modify
   - API endpoints, request/response contract, and role permissions
   - Edge cases handled
2. Wait for user confirmation before writing code (unless the user explicitly says "implement directly").

### 3. Strict Node.js, Express & MongoDB Guardrails
- **Module Consistency:** Match the project's existing import/export style and folder structure strictly.
- **Input & ID Validation:** Validate all `req.body`, `req.params`, and `req.query` inputs. Always check `mongoose.Types.ObjectId.isValid(id)` before querying by ID.
- **No Mass Assignment:** Never pass raw `req.body` directly into `Model.create()` or `findByIdAndUpdate()`. Explicitly whitelist allowed fields.
- **Safe Updates:** Always use `{ new: true, runValidators: true }` on Mongoose updates.
- **Auth & RBAC:** Never create an ERP route without verifying authentication and role-based access middleware matching existing routes.
- **Error Handling & Responses:** Wrap async handlers properly (or use the project's existing async wrapper) and strictly match the project's standard JSON response format. Never swallow errors silently.
- **Multi-Step Writes:** If an operation updates multiple collections (e.g., fee + ledger, attendance + summary), check if transactions or rollback handling is needed.

### 4. Zero-Bug Self-Verification (After Editing)
Before marking any task complete:
- Trace the full request lifecycle: Route -> Middleware -> Validation -> Controller -> Model -> Response.
- Verify every import path and exported function name exists.
- Run syntax/lint checks (`node --check <modified-file>` or existing npm lint/test scripts) and fix all errors.
- Do not leave `TODO`s, mock data, or half-wired routes.
