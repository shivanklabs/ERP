# ERP Backend Principal Engineering Audit Report (`AUDIT_REPORT.md`)

> **Mode:** Strict Read-Only Audit (zero source files modified)  
> **Date:** 2026-12-26  
> **Branch Audited:** `faculty_login_issue_check` (`a743145`, tree matches `origin/main` at `7c6a090` — Merge PR #96)  
> **Status:** Module 1 of 9 audited (`apps/api/src`, `shared/auth/backend`, `shared/utils`)

---

## 1. Branch & Repo Health Summary

| Metric | Value |
|---|---|
| Local Branch / HEAD | `faculty_login_issue_check` (`a743145`) |
| `origin/main` HEAD | `7c6a090` (PR #96) |
| Total Backend Source Files | **139 files** (`apps/api`: 2, `shared/auth`: 4, `shared/utils`: 1, `modules/communication`: 13, `modules/dev-student`: 19, `modules/nishta-exam`: 19, `modules/saurabh-library`: 18, `modules/shivank-admin`: 27, `modules/shivank-faculty`: 20, `modules/shivank-parent`: 11, `modules/yash-finance`: 5) |
| Modules Audited So Far | **2 / 9** (`apps/api/src` + `shared/auth/backend` + `shared/utils`, `modules/shivank-admin`) |
| Findings So Far | **P0:** 1 · **P1:** 4 · **P2:** 8 · **P3:** 1 |

### Module Scan Progress
- [x] **Module 1:** `apps/api/src`, `shared/auth/backend`, `shared/utils` (7 files)
- [x] **Module 2:** `modules/shivank-admin/backend` + `database/models` (27 files)
- [ ] **Module 3:** `modules/shivank-faculty/backend` + `database/models` (20 files)
- [ ] **Module 4:** `modules/dev-student/backend` + `database/models` (19 files)
- [ ] **Module 5:** `modules/nishta-exam/backend` + `database/models` (19 files)
- [ ] **Module 6:** `modules/saurabh-library/backend` + `database/models` (18 files)
- [ ] **Module 7:** `modules/communication/backend` + `database/models` (13 files)
- [ ] **Module 8:** `modules/shivank-parent/backend` + `database/models` (11 files)
- [ ] **Module 9:** `modules/yash-finance/backend` + `database/models` (5 files)

---

## 2. Module 1 Findings — `apps/api/src`, `shared/auth/backend`, `shared/utils`

### P1 — High (Broken Security Lifecycle / Async & Logic Bugs)

#### `P1-01`: Password reset via `/forgot/reset` never invalidates existing active sessions
- **Location:** `apps/api/src/routes/auth.ts:467-473` -> `POST /api/auth/forgot/reset`
- **What Breaks:** If an attacker steals or retains a valid `college_erp.sid` session cookie and the victim recovers their account and sets a new password via `/forgot/reset`, the attacker's existing session remains active for up to 8 hours.
- **Why It Happens:** Unlike `POST /api/auth/change-password` (line 161), which calls `await deleteUserSessions(String(account._id), req.sessionID)`, `/forgot/reset` saves `account.passwordHash` and exits without calling `deleteUserSessions(String(account._id))`.
- **Exact Fix:** Call `await deleteUserSessions(String(account._id));` immediately after `await account.save();` on line 471 (and emit an audit metadata flag confirming sessions were revoked).

#### `P1-02`: `deleteUserSessions()` uses unescaped `$regex` string interpolation on MongoDB session blob
- **Location:** `shared/auth/backend/sessionAuth.ts:56-60` -> `deleteUserSessions()`
- **What Breaks:** Two failure modes: (1) If any non-hex `userId` ever reaches `deleteUserSessions()`, it is interpolated raw into MongoDB `$regex`, creating a regex-injection/ReDoS risk; (2) If `connect-mongo` serializes JSON with whitespace or key ordering changes, `"userId":"..."` may fail to match and silently leave sessions alive.
- **Why It Happens:** `const filter = { session: { $regex: \`"userId":"${userId}"\` } };` relies on substring regex over serialized session JSON without `mongoose.isValidObjectId(userId)` or regex escaping.
- **Exact Fix:** Validate `mongoose.isValidObjectId(userId)` first (return early/throw if invalid) and escape regex metacharacters before querying (or store `userId` as a top-level indexed field in a custom serializer).

#### `P1-03`: Failed OTP dispatch in `/forgot/request` still triggers 60-second cooldown lock
- **Location:** `apps/api/src/routes/auth.ts:346-398` -> `POST /api/auth/forgot/request`
- **What Breaks:** If Brevo returns HTTP 401/429/500 or times out, the user receives `502`/`503` saying the code could not be sent — and when they retry immediately (e.g., after fixing email or trying again), they are blocked for 60 seconds with `429: A recovery code was already sent just now`.
- **Why It Happens:** `PasswordResetCode.create(...)` persists the unused OTP row at line 354 *before* `dispatchAccountNotification()` runs at line 378, and the failure branch at lines 387-397 does not delete the undelivered OTP record.
- **Exact Fix:** Inside the `if (!primaryResult || primaryResult.status !== 'SENT')` block (line 388), delete the just-created `PasswordResetCode` document so failed deliveries never lock out legitimate retries.

---

### P2 — Medium (Validation Gaps, Edge Cases, Error Handling)

#### `P2-01`: Centralized error handler does not map `mongoose.Error.CastError` to HTTP `400`
- **Location:** `apps/api/src/server.ts:302-320` -> Express global error middleware
- **What Breaks:** Any endpoint that misses an `ObjectId.isValid()` check throws `CastError` and returns HTTP `500 An unexpected server error occurred` plus logs a false-positive `SystemErrorEvent` alarm.
- **Why It Happens:** Lines 306-318 explicitly handle `ValidationError`, `ZodError`, and duplicate key `11000`, but omit `error instanceof mongoose.Error.CastError`.
- **Exact Fix:** Add `else if (error instanceof mongoose.Error.CastError) { statusCode = 400; errorType = 'MongooseCastError'; publicMessage = 'Invalid resource identifier.'; }`.

#### `P2-02`: Phone recovery regex fails when stored mobile numbers contain spaces or hyphens
- **Location:** `apps/api/src/routes/auth.ts:294-319` -> `POST /api/auth/forgot/request`
- **What Breaks:** A user registered with `phone: "+91 98765 43210"` or `"987-654-3210"` enters `9876543210` and gets `404: No active account is registered with this mobile number`.
- **Why It Happens:** `new RegExp(\`${last10}$\`)` only matches contiguous trailing digits, not formatted phone strings containing spaces/hyphens.
- **Exact Fix:** Normalize stored phone digits at write time (or match `[\\s-]*` between digits when querying legacy unnormalized records).

#### `P2-03`: `portalAvailabilityGuard()` fails open on database errors and lacks `isValidObjectId` check
- **Location:** `apps/api/src/server.ts:238-255` -> `portalAvailabilityGuard()`
- **What Breaks:** During maintenance mode (`maintenanceMode: true`), if a transient DB read fails inside the guard while verifying `IT_CELL_ADMIN`, the `catch { next(); }` block lets **all** non-admin traffic through maintenance mode.
- **Why It Happens:** Line 242 queries `User.findOne({ _id: req.session.userId })` without validating ObjectId format, and line 251 unconditionally calls `next()` inside `catch`.
- **Exact Fix:** Check `mongoose.isValidObjectId(req.session.userId)` before querying; when `controls.maintenanceMode === true` and role lookup fails, fail closed with `503`.

#### `P2-04`: `POST /api/auth/update-notification-channel` omits `runValidators: true`
- **Location:** `apps/api/src/routes/auth.ts:241-244` -> `POST /api/auth/update-notification-channel`
- **What Breaks:** Violates the project's Mongoose update rule (`{ new: true, runValidators: true }`); schema-level validation is bypassed on update (currently mitigated only by Zod enum validation at line 240).
- **Why It Happens:** Options object only passes `{ new: true }`.
- **Exact Fix:** Pass `{ new: true, runValidators: true }` on line 243.

#### `P2-05`: `POST /api/auth/update-login-id` uses `account.save()` without handling concurrent duplicate race explicitly
- **Location:** `apps/api/src/routes/auth.ts:207-218` -> `POST /api/auth/update-login-id`
- **What Breaks:** Check-then-save (`User.exists` -> `account.save()`) works cleanly via MongoDB unique index (caught globally as `409`), but `hierarchyGraph` isn't affected only because it stores `_id` — however `loginAt` and audit logs still carry the old `loginId` until re-login. No crash, minor UX inconsistency.
- **Exact Fix:** Catch MongoDB `11000` locally or return a clear `409` message specific to Login ID collisions (already returns `409` globally with generic duplicate message).

---

### P3 — Low (Cleanup & Maintainability)

#### `P3-01`: Unnecessary double type-assertion for `connect-mongo` client
- **Location:** `apps/api/src/server.ts:154` -> `MongoStore.create(...)`
- **What Breaks:** Runtime works; `as unknown as Parameters<typeof MongoStore.create>[0]['client']` weakens static type checking around Mongoose/MongoDB driver version upgrades.
- **Why It Happens:** Type mismatch between `mongoose`'s bundled `mongodb` types and `connect-mongo`'s declared peer type.
- **Exact Fix:** Keep as-is until `connect-mongo` peer types align; avoid upgrading `mongodb` independently without verifying Windows 10 + `npm ls` compatibility.

---

## 3. Module 2 Findings — `modules/shivank-admin` (27 files)

### P0 — Critical (Cross-Department IDOR / Privilege Escalation)

#### `P0-01`: `PATCH /api/admin/departments/:id/faculty` lets an HOD or Dean poach faculty from ANY department or attach roles to Super Admins
- **Location:** `modules/shivank-admin/backend/src/routes.ts:681-738` -> `PATCH /api/admin/departments/:id/faculty`
- **What Breaks:** An authenticated `HOD` of Dept A sends `{ action: "add", loginId: "FAC-DEPT-B" }` targeting Dept A's ID. The handler verifies only that Dept A is in the HOD's scope — it **never** checks whether the target user belongs to a lower role or another department. It silently strips `FAC-DEPT-B`'s Dept B assignment and moves them into Dept A (or appends a `FACULTY` role onto an `IT_CELL_ADMIN`/`PRINCIPAL` account).
- **Why It Happens:** Line 696 runs `User.findOne({ loginId: payload.loginId.toUpperCase(), deletedAt: null })` with no `canManageTarget()` check, no role whitelist excluding `IT_CELL_ADMIN`/`PRINCIPAL`/`DEAN`, and no restriction preventing non-college-wide actors from switching faculty out of another department.
- **Exact Fix:** Restrict `action: 'add'`/`'remove'` so `target` must not hold `IT_CELL_ADMIN`/`PRINCIPAL`/`DEAN` unless actor is `IT_CELL_ADMIN`/`PRINCIPAL`; restrict cross-department faculty switching strictly to `IT_CELL_ADMIN` and `PRINCIPAL` (or a `DEAN` who covers **both** source and target departments).

---

### P1 — High (Hierarchy Bypass & Authorization Gap)

#### `P1-04`: `PATCH /api/admin/departments/:id/hod` lets a DEAN assign a PRINCIPAL as HOD
- **Location:** `modules/shivank-admin/backend/src/routes.ts:563-586` -> `PATCH /api/admin/departments/:id/hod`
- **What Breaks:** A `DEAN` (Rank 70) overseeing Dept A can call `PATCH /api/admin/departments/:deptA/hod` with a `PRINCIPAL` (Rank 90) `loginId` and mutate the Principal's `assignments[]` array by appending `{ role: 'HOD', departmentId: deptA }`.
- **Why It Happens:** Line 570 allows `['HOD', 'FACULTY', 'CLASS_MENTOR', 'DEAN', 'PRINCIPAL']` unconditionally without enforcing that `actorRank > targetRank` (or restricting `DEAN`/`PRINCIPAL` target promotion to `IT_CELL_ADMIN`).
- **Exact Fix:** Require `inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL')` before promoting any `PRINCIPAL` or `DEAN` account into a department `HOD` assignment, and run `canManageTarget()` when actor is `DEAN`.

---

### P2 — Medium (Stale Cache & Mongoose Guardrails)

#### `P2-06`: `PATCH /api/admin/departments/:id` does not invalidate `hierarchyGraph` after status/code/name changes
- **Location:** `modules/shivank-admin/backend/src/routes.ts:504-517` -> `PATCH /api/admin/departments/:id`
- **What Breaks:** After deactivating a department or renaming its code, `getHierarchySnapshot()` continues serving the stale department node for up to 15 seconds.
- **Why It Happens:** Missing `invalidateHierarchyGraph()` call after `Department.findOneAndUpdate(...)` succeeds.
- **Exact Fix:** Call `invalidateHierarchyGraph();` right after line 512.

#### `P2-07`: `POST /api/admin/system/restore` does not invalidate `hierarchyGraph` and omits `runValidators: true`
- **Location:** `modules/shivank-admin/backend/src/routes.ts:2209-2254` -> `POST /api/admin/system/restore`
- **What Breaks:** Restored users and departments are invisible to the cached hierarchy graph for up to 15 seconds; Mongoose update options omit `runValidators: true`.
- **Why It Happens:** Both `User.findOneAndUpdate` (line 2214) and `Department.findOneAndUpdate` (line 2235) pass `{ new: true }` only and never call `invalidateHierarchyGraph()`.
- **Exact Fix:** Pass `{ new: true, runValidators: true }` and call `invalidateHierarchyGraph()` on both user and department restore branches.

#### `P2-08`: `PATCH /api/admin/departments/:id/hod` & `faculty` mutations leave non-transactional multi-collection writes
- **Location:** `modules/shivank-admin/backend/src/routes.ts:535-601` & `681-735`
- **What Breaks:** If `User.updateOne` fails after `Department.updateOne({ $set: { hodUserId: null } })` (line 535), the department loses its HOD while the user still holds `{ role: 'HOD', departmentId }` in `assignments[]`.
- **Why It Happens:** Two separate collection writes without rollback or MongoDB session transaction (only the assign path at line 599 has a compensating rollback for `Department`, not for `User`).
- **Exact Fix:** Wrap `Department` + `User` updates in rollback-safe logic or a MongoDB transaction when replica set is active.

---

## Next Step
Confirm to continue scanning **Module 3: `modules/shivank-faculty` (20 files)** and appending findings to `AUDIT_REPORT.md`.
