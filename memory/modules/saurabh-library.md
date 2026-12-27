# Saurabh — Library Portal

**Path:** `modules/saurabh-library`  
**Owner:** Saurabh  
**Status:** Merged into `main` via PR #5; cross-module `CourseOffering` sync, Faculty notes desk, `StudentLibraryContract`, Finance/Parent hooks, and env-driven notification webhook implemented on `saurabh`. Runtime API/MongoDB E2E checks remain pending local MongoDB connection.

## Implemented

- **Database models (`modules/saurabh-library/database/models/`):**
  - `DepartmentLibrarian`: One active appointed `FACULTY` librarian per department (`unique` partial index on `departmentId`), soft-delete fields.
  - `LibraryBook`: Department-scoped book catalog (`accessionCode`, `isbn`, `title`, `author`, `category`, `publisher`, `edition`, `shelfCode`, `totalCopies`, `availableCopies`, `status`), soft-delete metadata.
  - `BookIssue`: Issue/return/lost circulation ledger with `issueCode`, `borrowerUserId`, `borrowerLoginId`, optional stable `borrowerStudentId` reference, `borrowerDepartmentId`, `issuedAt`, `dueAt`, `returnedAt`, `renewCount`, `fineRatePerDay` (`5`), `overdueDays`, `fineAmount`, `fineStatus` (`none` | `pending` | `paid_offline` | `waived`), soft-delete metadata.
  - `BookRequest`: Cross-department borrow and out-of-stock FIFO `waitlist` queue (`pending` | `fulfilled` | `rejected` | `cancelled`, `notifiedAt`).
  - `ClassCourseMapping`: Optional department-scoped `classId -> courseCode/courseName/semester` override; auto-merges with `dev-student` `CourseOffering` records.
  - `OnlineResource`: Digital books, PDF notes, lab manuals, question banks, and reference links (`http://` / `https://` validated) with `visibilityScope` (`targeted` | `department` | `all_college`), `targetDepartmentIds`, `targetClassIds`, `targetCourseCodes`, `semester`, `viewCount`, `lastViewedAt`, soft-delete metadata.
  - `LibraryPolicy`: Per-department configurable role limits (`studentMaxIssues`, `facultyMaxIssues`, `staffMaxIssues`), `defaultLoanDays`, `fineRatePerDay`, `graceDays`, and `holidayDates`.
  - `ResourceBookmark`: Student/member bookmarks on online resources.
  - `LibraryAlert`: Automatic due-soon/overdue/waitlist-available and manual reminder alerts (`in_app` delivered live; `sms` and `whatsapp` use env-configured webhooks `LIBRARY_SMS_WEBHOOK_URL` / `LIBRARY_WHATSAPP_WEBHOOK_URL` + `LIBRARY_ALERT_WEBHOOK_SECRET` with `failed` retry support, or record `provider_not_configured` when unset).
- **Backend (`modules/saurabh-library/backend/src/`):**
  - Strict separation across `validators.ts`, `libraryHelpers.ts`, `libraryService.ts`, `onlineResourceService.ts`, `advancedLibraryService.ts`, `notificationProvider.ts`, `contracts.ts`, `controllers.ts`, and `routes.ts`, mounted at `/api/library` in `apps/api/src/server.ts`.
  - **Cross-Module Integration (`contracts.ts`):**
    - Registers live `LibraryContractProvider` into `dev-student` (`registerLibraryContractProvider` in `apps/api/src/server.ts`) so `/api/student/library` and `/api/student/library/reissue/:issueId` run on live `saurabh-library` records.
    - Exposes read-only `FinanceFineContract` (`/api/library/contracts/finance/:studentId`) and `ParentLibraryContract` (`/api/library/contracts/parent/child/:studentId`, fail-closed until `shivank-parent` registers a verified guardian-link verifier).
  - **Faculty Notes Access:** Department `FACULTY` teachers (without being Librarian) can publish, edit, and soft-delete their own subject notes/resources targeting auto-synced `CourseOffering` classes/courses.
  - Uses shared session auth (`requireAuthenticated`), `mustChangePassword` gate, CSRF validation on mutations (`csrfMatches`), Zod input validation, atomic `availableCopies` updates, and `AuditLog` entries.
  - **Hierarchy & Scope:** Only `IT_CELL_ADMIN`, `PRINCIPAL`, or a scoped `DEAN` can appoint/remove a department's Faculty Librarian (target must be an active `FACULTY` in that `departmentId`). Only that department's appointed Faculty Librarian can add/edit/soft-delete books, import CSV books/mappings, export defaulters CSV, configure department policy/holidays, check borrower No-Dues clearance, issue/return/renew/mark-lost, handle borrow/waitlist requests, send/retry reminders, or settle/waive fines offline for that department.
  - **Cross-department borrowing:** Eligible college members (`STUDENT`, `FACULTY`, `STAFF`, etc.; excluding `PARENT` fail-closed) can browse/search the catalog across all active departments, place borrow or waitlist requests, view their own issued books/fines/alerts/No-Dues clearance, and bookmark/open targeted online resources.
  - **Due date & ₹5/day fine:** Default 14-day loan (1–30 days configurable), live UTC-day overdue calculation at ₹5/day respecting department `graceDays` and `holidayDates`, finalized on return/lost with offline settlement/waiver tracking (no payment gateway).
- **Frontend (`modules/saurabh-library/frontend/src/` + `modules/dev-student/frontend/src/StudentPortal.tsx`):**
  - `libraryApi.ts`, `LibrarianDeskViews.tsx`, `OnlineResourceViews.tsx`, `LibraryExtrasViews.tsx`, and `LibraryPortal.tsx` integrated via `apps/web/src/App.tsx` + `apps/web/src/main.tsx` (including Faculty Notes Desk for non-librarian `FACULTY` teachers and read-only Library Summary & No-Dues card on `StudentPortal` dashboard).

## Known gaps / next steps

- MongoDB runtime and live browser E2E checks remain pending local MongoDB configuration (`MONGODB_URI`).
- External SMS/WhatsApp dispatch remains `provider_not_configured` until `LIBRARY_SMS_WEBHOOK_URL` / `LIBRARY_WHATSAPP_WEBHOOK_URL` are configured in `.env`.
- `yash-finance` and `shivank-parent` remain planning-only; Finance sync and Parent child-link verification stay fail-closed until those modules connect.

## 2026-12-28 Update — Admin Control Plane Pilot (`adminContract.ts`)
- Added `modules/saurabh-library/backend/src/adminContract.ts` exporting `libraryAdminContract` and `registerLibraryAdminContract()` (wired into `apps/api/src/server.ts`).
- Exposes policies: `fineRatePerDay` (0–100), `graceDays` (0–7), `defaultLoanDays` (1–30), `studentMaxIssues` (1–15).
- Exposes service-backed overrides (no raw DB updates): `forceReturn` (`returnIssuedBook`) and `waiveFine` (`updateIssueFineStatus`) with `expectedUpdatedAt` `409 Conflict` check, mandatory `reason`, and `{ before, after }` AuditLog snapshots.
