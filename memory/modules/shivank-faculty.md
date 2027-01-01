
## Live UX QA Fixes (2026-12-28)
- `facultyService.ts`: `resolveStrictStudentScopeFilter()` now includes `FacultyAppointment` and `CourseOffering` (`facultyName`) classes so Teacher/HOD `Students` and `Quick Student Search` match `Attendance`/`Marks`.
- `HodControlPanel.tsx` & `DynamicCustomModuleView.tsx`: Replaced `<a target="_blank">` CSV exports with in-place `fetch` + `Blob` downloads.
- `FacultyPortal.tsx`: Deferred `/api/faculty/bootstrap` until after `mustChangePassword` check (eliminates background `403`).
- `apps/web/src/App.tsx`: Removed `DEAN` from `ADMIN_ROLES`, routed `DEAN`/`HOD`/`FACULTY` to `/faculty`, and synced browser URL via `history.replaceState`.

## Smart Anti-Proxy QR Attendance (2026-12-30)
- `FacultyAcademicDesks.tsx`: Added `Smart QR Attendance` | `Manual Daily Sheet` toggle inside `FacultyAttendanceDesk`, embedding `TeacherQrAttendanceView` (`modules/qr-attendance/`). Manual sheet behavior preserved unchanged.
- `modules/qr-attendance/`: Added `CampusBuilding`, `QrAttendanceSession`, `QrAttendanceRecord` models, HMAC/2-Frame/PIN crypto, hybrid geofence soft-flagging, one-device DB unique index, Random-3 spot-check, `/api/attendance/*` routes, `adminContract.ts`, and WS events on `/api/comm/ws`. Final submit syncs idempotently into `FacultyAttendanceSession` and `AttendanceRecord`.

## Department Catalog Drill-Down & Program Management (2027-01-01)
- `hodManagementRoutes.ts`: `GET /hod/departments` adds `programCount`/`courseCount`/`classCount`/`studentCount`; added scoped `GET /hod/departments/:departmentId/catalog` (reusing `shared/academics-core/departmentCatalog.ts`), Dean/Principal/IT-Cell-only `POST/PATCH /hod/programs`, and optional `programId`/`section`/`description`/`highlights` on `POST/PATCH /hod/courses`.
- `HodControlPanel.tsx` & `FacultyPortal.tsx`: Enabled `Departments` tab for single-department HODs too, shows live counts, and opens the shared full-width `DepartmentCatalogPanel` (`mode="hod"`).
- **Zero-Overflow Directory & Full Profile Cards (2027-01-01):** Replaced the 9-column Departments table in `HodControlPanel.tsx` with stacked rows (**Open Department**) and projected `staffDetails` in `GET /hod/departments/:departmentId/catalog` for full leadership/faculty profile cards.
