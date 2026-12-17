# modules/dev-student/backend

Express router (`src/routes.ts`), RBAC/ownership middleware (`src/middleware/studentAuth.ts`), cross-module read-only contracts (`src/contracts/crossModuleContracts.ts`), and synthetic local development seed script (`scripts/seed-dev-student.ts`).

Mounted at `/api/student` in `apps/api/src/server.ts`.
