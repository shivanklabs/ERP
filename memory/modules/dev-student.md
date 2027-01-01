# Dev — Student Portal

**Path:** `modules/dev-student`  
**Owner:** Dev  
**Status:** Implemented and verified on `dev` branch (API, MongoDB models, synthetic seed script, cross-module contracts, and React `/student/*` views).

## Implemented components

- **Database models (`modules/dev-student/database/models/`):**
  - `StudentProfile` (`studentprofiles`): canonical profile keyed by `studentId` and `rollNumber`, including `program`, `avatarUrl`, editable address/guardian fields, and soft-delete metadata (`deletedAt`).
  - `CourseOffering`, `StudentEnrollment`, `TimetableSlot`, `AttendanceRecord` (with `monthlyStats` + `academicYear`), `StudentAssignment` (with `materials`), `AssignmentSubmission`, and `StudentAnnouncement`.
  - `GatepassRequest`, `StudentComplaint`, `ProfileChangeRequest`, `AcademicHoliday`, `ExamServiceRequest`, `PlacementDrive`, and `PlacementApplication`.
- **Backend (`modules/dev-student/backend/src/`):**
  - `middleware/studentAuth.ts`: shared session auth (`requireAuthenticated`), `X-CSRF-Token` validation, `STUDENT` role check, active `StudentProfile`, and `actor.studentId` ownership checks (`401`/`403`).
  - `contracts/crossModuleContracts.ts`: read-only contracts for `nishta-exam` (published results, internal marks breakdown, upcoming exams), `yash-finance` (read-only fee ledger/receipts; online payments disabled pending approval), and `saurabh-library` (book issue/due/reissue dates, overdue fine calculation, and online reissue).
  - `routes.ts`: `/api/student` endpoints for `/dashboard`, `/profile`, `/profile/contact`, `/profile/contact-request`, `/gatepasses`, `/complaints`, `/attendance?scope=month|semester|year`, `/timetable`, `/courses`, `/assignments/:assignmentId/submit`, `/results`, `/results/requests`, `/fees`, `/library`, `/library/reissue/:issueId`, `/placement`, and `/placement/:driveId/apply`.
  - `scripts/seed-dev-student.ts`: synthetic local development seeder (`npm run seed:student`).
- **Frontend (`modules/dev-student/frontend/src/`):**
  - `StudentPortal.tsx`, `api.ts`, `student.css`, `components/Charts.tsx`, `components/AcademicViews.tsx`, `components/ContractViews.tsx`, and `components/CampusServicesView.tsx` under `/student/*`.
- **Shared & core integration:**
  - `shared/auth/backend/sessionAuth.ts` exposes `studentId?: string` on `Actor`.
  - `apps/api/src/server.ts` mounts `/api/student` and falls back to root `.env`.
  - `apps/web/src/main.tsx` routes `/` by role (`RootGateway`) and serves `/student/*` (`StudentPortal`) and `/admin/*` (`AdminPortal`).

## Phase 1–3 Unified Notices Update (2027-01-01)

- `studentService.ts` now merges approved `CommBroadcast` notices (matched to `profile.userId` or untargeted department broadcasts) with `StudentAnnouncement` in the Student dashboard feed, displaying `refNumber` prefixes when present.
- Added `userId?: string` to `HydratedStudentProfile` in `middleware/studentAuth.ts` for targeted broadcast matching.
- Master student models (`StudentProfile`, `StudentEnrollment`, `AttendanceRecord`) remain canonically owned by `shared/academics-core`.
