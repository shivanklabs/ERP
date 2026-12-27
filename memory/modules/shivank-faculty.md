
## Live UX QA Fixes (2026-12-28)
- `facultyService.ts`: `resolveStrictStudentScopeFilter()` now includes `FacultyAppointment` and `CourseOffering` (`facultyName`) classes so Teacher/HOD `Students` and `Quick Student Search` match `Attendance`/`Marks`.
- `HodControlPanel.tsx` & `DynamicCustomModuleView.tsx`: Replaced `<a target="_blank">` CSV exports with in-place `fetch` + `Blob` downloads.
- `FacultyPortal.tsx`: Deferred `/api/faculty/bootstrap` until after `mustChangePassword` check (eliminates background `403`).
- `apps/web/src/App.tsx`: Removed `DEAN` from `ADMIN_ROLES`, routed `DEAN`/`HOD`/`FACULTY` to `/faculty`, and synced browser URL via `history.replaceState`.
