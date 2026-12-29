
## Live UX QA Fixes (2026-12-28)
- `facultyService.ts`: `resolveStrictStudentScopeFilter()` now includes `FacultyAppointment` and `CourseOffering` (`facultyName`) classes so Teacher/HOD `Students` and `Quick Student Search` match `Attendance`/`Marks`.
- `HodControlPanel.tsx` & `DynamicCustomModuleView.tsx`: Replaced `<a target="_blank">` CSV exports with in-place `fetch` + `Blob` downloads.
- `FacultyPortal.tsx`: Deferred `/api/faculty/bootstrap` until after `mustChangePassword` check (eliminates background `403`).
- `apps/web/src/App.tsx`: Removed `DEAN` from `ADMIN_ROLES`, routed `DEAN`/`HOD`/`FACULTY` to `/faculty`, and synced browser URL via `history.replaceState`.

## Smart Anti-Proxy QR Attendance (2026-12-30)
- `FacultyAcademicDesks.tsx`: Added `Smart QR Attendance` | `Manual Daily Sheet` toggle inside `FacultyAttendanceDesk`, embedding `TeacherQrAttendanceView` (`modules/qr-attendance/`). Manual sheet behavior preserved unchanged.
- `modules/qr-attendance/`: Added `CampusBuilding`, `QrAttendanceSession`, `QrAttendanceRecord` models, HMAC/2-Frame/PIN crypto, hybrid geofence soft-flagging, one-device DB unique index, Random-3 spot-check, `/api/attendance/*` routes, `adminContract.ts`, and WS events on `/api/comm/ws`. Final submit syncs idempotently into `FacultyAttendanceSession` and `AttendanceRecord`.
