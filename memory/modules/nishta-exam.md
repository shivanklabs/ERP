# Nishta — Examination Cell Portal

**Path:** `modules/nishta-exam`  
**Owner:** Nistha  
**Status:** Implemented locally; production build verification in progress / pending local MongoDB runtime verification.

## Implemented Models (`database/models/`)

- `AcademicSemester` (`academicsemesters`): academic year, semester number, code, status.
- `ExamSubject` (`examsubjects`): subject code, title, department, semester, credits, internal/external/practical max marks, passing percentage.
- `ExamFacultyAssignment` (`examfacultyassignments`): maps `FACULTY` / `EXAMINER` / `INVIGILATOR` users to subjects.
- `Examination` (`examinations`): exam code, title, academic year, semester, type (`INTERNAL`, `EXTERNAL`, `PRACTICAL`, `MID_TERM`, `END_TERM`), subjects, dates, duration, status/cancellation.
- `ExamRegistration` (`examregistrations`): student exam registration, roll number, subject list, eligibility (`ELIGIBLE`, `DETAINED`, `PENDING`).
- `ExamTimetable` (`examtimetables`): subject date, start/end time, room number (with overlap detection), seat capacity, publish status.
- `AdmitCard` (`admitcards`): auto-generated hall tickets for eligible registered students with exam entries and revocation support.
- `ExamMark` (`exammarks`): internal/external/practical marks, absent flag, computed total/percentage/grade/grade points, and HOD approval workflow (`DRAFT` → `SUBMITTED` → `RETURNED`/`HOD_APPROVED` → `PUBLISHED`).
- `ExamResult` (`examresults`): aggregated semester results, SGPA/CGPA, `PASS`/`FAIL`/`SUPPLEMENTARY`/`WITHHELD` status, and publication state.
- `RevaluationRequest` (`revaluationrequests`): student rechecking/revaluation requests, status tracking, and Examination Admin mark revision + result recomputation.
- `ExamNotification` (`examnotifications`): role/department/semester-targeted notices.

## Backend API & Contracts

- Router mounted at `/api/exam` (`modules/nishta-exam/backend/src/routes.ts`) enforcing `requireAuthenticated`, `mustChangePassword` gate, `csrfMatches` on mutations, and role/department/subject/student authorization.
- Registers live `ExamContractProvider` (`initExamContractProvider`) into `modules/dev-student/backend/src/contracts/crossModuleContracts.ts`.
- Synthetic seed script available via `npm run seed:exam`.
- Added `EXAM_ADMIN` role to `USER_ROLES` in `modules/shivank-admin/database/models/User.ts` and `modules/shivank-admin/backend/src/routes.ts`.

## Phase 2–3 Updates (2027-01-01)

- Added `expectedResultDate` / `resultAnnouncementNote` on `Examination`, `seatLabel` on `AdmitCard.entries`, and new `ExamSeatingPlan` model (`examseatingplans`).
- Added pure `examSeatingMath.ts` (`generateSeatingAllocations` with subject interleaving, deduplication, capacity check) and `examNoticeGenerators.ts` (`announceExpectedResultDate`, `buildDatesheetDraft`, `publishDatesheetCircular`, `generateSeatingPlanDraft`, `publishSeatingPlan` inside `withTransaction` + `NotificationOutbox` + `ParentNotification`).
- Mounted `/examinations/:examinationId/{announce-result-date,datesheet-draft,publish-datesheet}` and `/seating-plans/{generate,:id/publish}` on `examRouter`.
- Switched `test:exam` to `tsx --test` (**7/7 passing**).
