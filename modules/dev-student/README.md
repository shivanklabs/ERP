# Dev — Student Portal (`modules/dev-student`)

Student-facing module of the College ERP modular monolith.

## Structure

- `database/models/` — Mongoose models in `college_erp` (`StudentProfile`, `CourseOffering`, `StudentEnrollment`, `TimetableSlot`, `AttendanceRecord`, `StudentAssignment`, `AssignmentSubmission`, `StudentAnnouncement`, `AcademicHoliday`, `GatepassRequest`, `StudentComplaint`, `ProfileChangeRequest`, `ExamServiceRequest`, `PlacementDrive`, `PlacementApplication`).
- `backend/src/` — Express router (`/api/student/*`), RBAC + `studentId` ownership middleware (`studentAuth.ts`), and cross-module contracts (`crossModuleContracts.ts`) for `nishta-exam`, `yash-finance`, and `saurabh-library`.
- `backend/scripts/seed-dev-student.ts` — Synthetic local data seeder (`npm run seed:student`).
- `frontend/src/` — React + TypeScript views mounted under `/student/*` in `apps/web`.

## Security & Ownership Rules

- Every `/api/student/*` endpoint requires an active authenticated session (`requireAuthenticated`), `STUDENT` role assignment, active `StudentProfile`, and `actor.studentId` ownership verification.
- Mutating requests (`POST`, `PATCH`) enforce `X-CSRF-Token` validation and strict Zod input schemas.
- Online payment gateways are disabled; fee and library fine payments remain read-only/challan-based until approved Finance integration.

## Local Seed & Build

```powershell
npm run seed:student(student id and password)
npm run build
```
npm run dev:web  
npm run dev:api