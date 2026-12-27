# ERP Backend Fix Tracker (`FIX_TRACKER.md`)

> **Branch:** `faculty_login_issue_check` (approved by Shivank, merged via `origin/shivank` PR #97 into `main`)  
> **Source:** [AUDIT_REPORT.md](file:///C:/Users/Lenovo/.gemini/antigravity/worktrees/ERP/faculty_login_issue_check/AUDIT_REPORT.md) (Modules 1 & 2)

| Phase | Bug ID | File Path | Summary | Status |
|---|---|---|---|---|
| Phase 2 | `P0-01` | `modules/shivank-admin/backend/src/routes.ts:681-755` | Prevent HOD/Dean cross-dept faculty poaching & attaching FACULTY onto Super Admin/Principal/Dean | `[FIXED]` |
| Phase 2 | `P1-01` | `apps/api/src/routes/auth.ts:469-476` | Revoke active sessions via `deleteUserSessions()` after `/forgot/reset` password change | `[FIXED]` |
| Phase 2 | `P1-02` | `shared/auth/backend/sessionAuth.ts:56-62` | Validate `mongoose.isValidObjectId(userId)` + escape regex in `deleteUserSessions()` | `[FIXED]` |
| Phase 2 | `P1-04` | `modules/shivank-admin/backend/src/routes.ts:563-595` | Block `DEAN` from promoting `PRINCIPAL`/`DEAN` as department `HOD` | `[FIXED]` |
| Phase 3 | `P2-04` | `apps/api/src/routes/auth.ts:241-245` | Add `runValidators: true` to `update-notification-channel` | `[FIXED]` |
| Phase 3 | `P2-06` | `modules/shivank-admin/backend/src/routes.ts:504-518` | Call `invalidateHierarchyGraph()` on `PATCH /departments/:id` | `[FIXED]` |
| Phase 3 | `P2-07` | `modules/shivank-admin/backend/src/routes.ts:2240-2290` | Add `runValidators: true` + `invalidateHierarchyGraph()` on `POST /system/restore` | `[FIXED]` |
| Phase 3 | `P2-08` | `modules/shivank-admin/backend/src/routes.ts:535-560` | Add rollback on `Department.hodUserId` if `User.updateOne` fails during HOD removal | `[FIXED]` |
| Phase 4 | `P1-03` | `apps/api/src/routes/auth.ts:355-398` | Delete undelivered `PasswordResetCode` when email/SMS dispatch fails | `[FIXED]` |
| Phase 4 | `P2-02` | `apps/api/src/routes/auth.ts:294-319` | Allow spaces/hyphens when matching registered phone numbers in `/forgot/request` | `[FIXED]` |
| Phase 5 | `P2-01` | `apps/api/src/server.ts:302-330` | Map `mongoose.Error.CastError` to HTTP `400` in global error middleware | `[FIXED]` |
| Phase 5 | `P2-03` | `apps/api/src/server.ts:238-262` | Validate `isValidObjectId` and fail closed (`503`) during maintenance mode on DB error | `[FIXED]` |
| Phase 5 | `P2-05` | `apps/api/src/routes/auth.ts:207-218` | Already guarded by MongoDB unique index (`409`) | `[VERIFIED OK]` |
| Deferred | `P3-01` | `apps/api/src/server.ts:154` | `connect-mongo` client type cast (low priority, avoid dep upgrade) | `[SKIPPED - LOW]` |

## Final Verification Summary
- **Files Modified:** `shared/auth/backend/sessionAuth.ts`, `apps/api/src/routes/auth.ts`, `apps/api/src/server.ts`, `modules/shivank-admin/backend/src/routes.ts`
- **Build Gate:** `npm run build` (`college-erp-web` + `college-erp-api`) — **PASS (0 errors)**
- **Test Suites:**
  - `hierarchyGraph.test.mjs` (`tsx --test`): **5/5 PASS**
  - `test:admin`: **25/25 PASS**
  - `test:parent`: **11/11 PASS**
  - `test:faculty`: **8/8 PASS**
  - `test:exam`: **4/4 PASS**
  - `test:comm`: **10/10 PASS**
  - `test:finance`: **3/3 PASS** (1 HTTP DB contract test skipped)
- **Next Recommended Audit Scope:** Modules 3–9 (`shivank-faculty`, `dev-student`, `nishta-exam`, `saurabh-library`, `communication`, `shivank-parent`, `yash-finance`) whenever ready.
