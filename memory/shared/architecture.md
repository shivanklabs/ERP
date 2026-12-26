# Shared architecture

## Current implementation

The College ERP uses a modular monolith: integrated frontend `apps/web` (React + TypeScript + Vite), API `apps/api` (Node.js + TypeScript + Express), and one MongoDB connection via Mongoose. npm workspaces include both apps, `modules/shivank-admin`, and `shared/auth`.

Feature code and Mongoose models stay in their owning `modules/` folders; integrated apps compose module routes/screens. Shared session authentication and authorization middleware live in `shared/auth/backend/sessionAuth.ts`. Admin routes are mounted at `/api/admin`; common authentication routes at `/api/auth`.

## Authentication/security flow

- Server-side Express sessions are persisted through connect-mongo; cookies are HttpOnly, SameSite strict and secure in production.
- Mutating requests require the per-session CSRF token (admin router-level validation and auth-route checks). Shared auth checks active users and enforces the temporary-password gate, allowing only auth change-password/me/logout while the gate is active.
- Authentication uses bcryptjs and failed login attempts are throttled by IP and normalized login ID. Password reset deletes the target user's persisted session rows; password change deletes other session rows by matching the JSON-serialized `session.userId` field in Mongo's `sessions` collection, then regenerates the current session.
- Admin authorization checks role delegation plus department/class scope in backend handlers. User/student profile data remains owner-module controlled.

## Integration boundaries and verification

- Stable student IDs are references only; canonical student profile data has one owner.
- Student Portal exposes student-scoped profile/course/attendance/timetable APIs, but they do not provide college-wide administrative summaries. Finance, course catalog, timetable, attendance, examination, parent-link, gate-pass and notification summaries are not integrated into Admin; Admin shows only active student login-account counts until owners expose authorized summary contracts.
- Node's built-in test runner covers pure Admin authorization policies without adding dependencies. MongoDB/API startup and basic auth/dashboard checks were verified on 2026-12-13; full mutation authorization flows remain unverified. The isolated Shivank worktree currently has no installed workspace dependencies; do not install without approval.
- Admin core PR #1 and dashboard/bootstrap/policy-test follow-up PR #6 are merged. Student Portal expansion PR #7 is merged as well; never push feature work directly to `main`.

## Public website CMS
- Public website UI in `apps/web/src/CollegeWebsite.tsx` loads content from `/api/public/website-content` (falling back to `defaultWebsiteContent`) and posts admission inquiries to `/api/public/admission-inquiries`. Public media is served from Mongo GridFS.
- CMS models/routes/editor live in `modules/shivank-admin` (with pure `websitePolicy.ts` tested by `node:test`); only `IT_CELL_ADMIN` can edit/publish, manage inquiries, and upload/archive media. `npm run seed:website` inserts the initial defaults explicitly without auto-seeding at startup.
