# College ERP

Integrated **College ERP** built as a **modular monolith** with one shared web application (`apps/web`), one shared API server (`apps/api`), shared session authentication (`shared/auth`), and one MongoDB database (`college_erp`).

---

## Live Deployment

- **Live URL:** https://college-erp-oagb.onrender.com/
- **ERP Login Gateway:** https://college-erp-oagb.onrender.com/erp
- **Verified (2026-12-23):** Public website (`/`) and `/erp` sign-in gateway load cleanly (HTTP 200, `/api/public/website-content` 200, `/api/auth/csrf` 200, no console/UI errors). Authenticated post-login portal flows were not exercised without credentials.

---

## Tech Stack

- **Frontend (`apps/web`):** React 19, TypeScript, Vite 7 (`http://localhost:5173`)
- **Backend (`apps/api`):** Node.js, Express 5, TypeScript (`NodeNext` ESM), Zod 4 (`http://127.0.0.1:3000`)
- **Database & Sessions:** MongoDB + Mongoose 8 (`college_erp`), `express-session` + `connect-mongo`, `bcryptjs`, `helmet`, `express-rate-limit`, CSRF tokens (`X-CSRF-Token`)

---

## Team Module Ownership & Status

| Owner | Module | Path | Status |
|---|---|---|---|
| Shivank | Admin Portal | `modules/shivank-admin` | Implemented (shared auth, users, roles, departments, audit logs, settings) |
| Shivank | Parent Portal | `modules/shivank-parent` | Planned scaffold |
| Nistha | Examination Portal | `modules/nishta-exam` | Planned scaffold (read-only contract consumed by Student Portal) |
| Dev | Student Portal | `modules/dev-student` | Implemented (dashboard, profile, attendance, courses, exams, fees, library, placement, gatepass/complaints) |
| Saurabh | Library Portal | `modules/saurabh-library` | Planned scaffold (read-only/reissue contract consumed by Student Portal) |
| Yash | Finance Portal | `modules/yash-finance` | Planned scaffold (read-only ledger/receipts contract consumed by Student Portal) |

---

## Architecture & Security Guardrails

- **Modular Monolith:** One integrated frontend (`apps/web`), one integrated API (`apps/api`), and one MongoDB database (`college_erp`). No standalone microservices or separate databases.
- **Shared Authentication & RBAC:** Session-cookie authentication (`college_erp.sid`) with `X-CSRF-Token` validation on mutations and backend-enforced role + record-ownership checks on every endpoint.
- **Cross-Module Boundaries:** Modules expose typed read-only contracts (e.g. `modules/dev-student/backend/src/contracts/crossModuleContracts.ts`) rather than tightly coupling to or modifying other owners' internal files.
- **Data & Secrets Safety:** Use synthetic data only during local development. Never commit `.env` files, real student data, or credentials.
- **Payment Guardrail:** No live payment gateway or real financial transaction processing is implemented without explicit approval. Online fee/fine payment buttons remain disabled pending approved Finance integration.

---

## Student Portal (`modules/dev-student`) Features

- **Dashboard (`/student/dashboard`):**
  - Enrolled courses, overall attendance %, pending assignments, and gatepass/complaint counters
  - Subject-wise attendance percentage **Bar Graph** (with 75% threshold line)
  - Total vs. Submitted / Due fee donut chart
  - Toggleable **Notices** & **Exam Notifications** panel
  - Quick actions for Gatepass, Complaints, Library, and Placements
- **Profile & Academic Details (`/student/profile`):**
  - Profile photo upload/URL, student address & guardian update, and current semester Course Information table
  - Mobile number & alternate email change requests (tracked with `pending` / `approved` / `rejected` status)
  - Secure account password change (`/api/auth/change-password`)
- **Attendance & Timetable (`/student/attendance`):**
  - Filterable attendance (`Month-wise`, `Semester-wise`, `Year-wise`), subject bar graph, upcoming campus holidays, and tabular weekly class timetable (`MON`–`SAT`)
- **Courses & Assignments (`/student/courses`):**
  - Enrolled subjects, syllabus/material links, assignment material chips (`dataset`, `rubric`, `template`, `reference`), and assignment submission modal
- **Exam Results & Forms (`/student/results`):**
  - Semester filter (`All Semesters` / per-semester) with college-labeled provisional marksheet table, internal assessment breakdown, and Revaluation / Rechecking / Full Exam forms
- **Fee Status & Receipts (`/student/fees`):**
  - Fee distribution chart, invoice breakdown, downloadable HTML receipts (with date, time, payment mode, amount, and remarks), and disabled online pay button (pending Finance gateway approval)
- **Library Management (`/student/library`):**
  - Issued books, issue/due dates, overdue fine calculation (`₹10/day`), online **Re-issue (+14d)** for eligible books, and Fine Settlement modal with downloadable challan
- **Placements (`/student/placement`):**
  - Upcoming company drives, external Apply Links, and inline Placement Application Form
- **Gatepass & Complaints (`/student/services`):**
  - Gatepass request submission/tracking and student grievance/facility complaint logging
- **Global Search:** Top search bar filters items live across all Student Portal pages.

---

## Requirements & Local Setup

### Prerequisites
- **Node.js** 20+ (verified with Node v24.13.1 and npm 11.8.0)
- **MongoDB** running locally on `127.0.0.1:27017`

### 1. Install Dependencies
```powershell
npm install
```

### 2. Configure Environment (`.env`)
Copy `.env.example` to `.env` in the repository root and set a random 32+ character `SESSION_SECRET`:
```powershell
Copy-Item .env.example .env
```
Required variables in `.env`:
- `NODE_ENV=development`
- `PORT=3000`
- `MONGODB_URI=mongodb://127.0.0.1:27017/college_erp`
- `SESSION_SECRET=<at-least-32-random-characters>` *(do not leave the placeholder text)*
- `WEB_ORIGIN=http://localhost:5173`

*(Never commit `.env` — it is ignored by `.gitignore`.)*

### 3. Start MongoDB & Seed Synthetic Data
Ensure MongoDB is running:
```powershell
Get-Service MongoDB
```
Seed synthetic student data (`STU24CSE001` / `STU-2024-001` and `STU24CSE002` / `STU-2024-002`):
```powershell
npm run seed:student
```
*(Prints a generated local dev password to your terminal, or uses `$env:SEED_STUDENT_PASSWORD` if set.)*

Optional one-time Admin bootstrap (requires `BOOTSTRAP_ADMIN_LOGIN` and a 16+ char `BOOTSTRAP_ADMIN_PASSWORD` in `.env`):
```powershell
npm run bootstrap-admin
```

### 4. Run Development Servers
Open two terminals in the repository root:

**Terminal 1 — API Server (`http://127.0.0.1:3000`):**
```powershell
npm run dev:api
```

**Terminal 2 — Web Client (`http://localhost:5173`):**
```powershell
npm run dev:web
```

### 5. Open in Browser
- **Unified Sign-In (auto-routes by role):** `http://localhost:5173/`
- **Student Portal:** `http://localhost:5173/student`
- **Admin Portal:** `http://localhost:5173/admin`

### 6. Production Build Check
```powershell
npm run build
```

---

## Git Workflow

- Do not push feature work directly to `main`.
- Develop on module branches (e.g. `dev`) and open a Pull Request into `main`.
