# Attendify — Your Classroom. Connected.

**Attendance made smarter. Education made simpler.**

Attendify 2.0 is a full-stack, mobile-first online attendance management SaaS platform built with React, TypeScript, Tailwind CSS, Recharts, and Supabase (PostgreSQL, Auth, Row Level Security, and Realtime).

---

## What's New in Attendify 2.0

- **Universal Authentication (`/login`)**: Single split-screen login for Students, Teachers, and Administrators with automatic server-controlled role redirection (`/student/dashboard`, `/teacher/dashboard`, `/admin/dashboard`).
- **Controlled Onboarding**: Public registration (`/register`) is available only to students. Faculty join via administrator-issued invitation tokens (`/invite/teacher?token=...`), and administrators are provisioned securely in the backend.
- **Native-Style Mobile Navigation**: 5-tab mobile bottom bars tailored for Students (`Home`, `Attendance`, `Timetable`, `Calculator`, `Profile`) and Teachers (`Home`, `Attendance`, `Schedule`, `Reports`, `Profile`), plus safe-area padding and collapsible desktop sidebar.
- **Smart Attendance Health & Recovery Planner**: Deterministic `Excellent` / `Good` / `At Risk` / `Shortage` classification, consecutive recovery targets, projected recovery dates from weekly timetables, and quick prediction scenarios.
- **Subject Detail Pages & Interactive Calendar**: Dedicated `/student/subjects/:subjectId` analytics, mixed-attendance day breakdown calendar, monthly trend charts, and optional private Attendance Streaks & Milestones.
- **Attendance Drafts & Correction Review**: Teachers can save, resume, and discard unfinished lecture drafts (`attendance_drafts`) without affecting student percentages, and review student correction requests (`pending` → `under_review` → `approved`/`rejected`).
- **Global Search Command Palette**: Instant `Ctrl + K` / `Cmd + K` navigation across authorized pages, subjects, and rosters.
- **System / Light / Dark Theme**: Persisted theme mode with zero-flash initial loading and accessible contrast.

---

## Technology Stack

- **Frontend**: React 18, TypeScript, Vite (with `React.lazy` route splitting), Tailwind CSS, React Router, Lucide React, Recharts, jsPDF (`jspdf`, `jspdf-autotable`)
- **Backend**: Supabase Auth, Supabase PostgreSQL, Row Level Security (RLS), PL/pgSQL RPCs, Supabase Realtime, Edge Functions
- **PWA**: `vite-plugin-pwa` (Workbox with `NetworkOnly` for all Supabase endpoints)
- **Testing**: Vitest, React Testing Library, JSDOM
- **Deployment**: Vercel

---

## Supabase Database Setup & Non-Destructive Migrations

Run the SQL migrations in **Supabase Dashboard → SQL Editor** in numerical order:

1. [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql) — 20 normalized core tables, unique constraints, and indexes.
2. [`supabase/migrations/002_rls_and_functions.sql`](supabase/migrations/002_rls_and_functions.sql) — Row Level Security policies, auth triggers, atomic attendance RPCs, and Realtime publications.
3. [`supabase/migrations/003_attendify_2_0_upgrades.sql`](supabase/migrations/003_attendify_2_0_upgrades.sql) — Non-destructive Attendify 2.0 upgrade adding `attendance_drafts`, `teacher_invitations`, `profile_change_requests`, `approved_leave` support, `under_review` correction workflow, and institutional customization columns.
4. [`supabase/migrations/004_fix_rls_cycles_and_defaults.sql`](supabase/migrations/004_fix_rls_cycles_and_defaults.sql) — Security-definer RLS cycle fixes (`42P17`) and default `institution_settings` row.
5. *(Development / Testing only)* [`supabase/seed.sql`](supabase/seed.sql) — Sample institutional catalog and fictional `@example.edu` records.

---

## Environment Variables & Admin Initialization

1. Copy `.env.example` to `.env` and populate:
   ```env
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
   VITE_APP_NAME=Attendify
   VITE_DEFAULT_TIMEZONE=Asia/Kolkata
   ```
   > Never expose `SUPABASE_SERVICE_ROLE_KEY` in frontend code or commit `.env`.

2. Provision your first **Administrator** via **Supabase Auth → Users → Add User**, then promote that UUID in the SQL Editor:
   ```sql
   insert into public.profiles (id, email, full_name, role, status)
   values ('<USER_UUID>', 'admin@institution.edu', 'Institution Administrator', 'admin', 'active')
   on conflict (id) do update set role = 'admin', status = 'active';
   ```
   Sign in via `/login` — Attendify automatically redirects administrators to `/admin/dashboard`.

---

## Commands

```bash
npm install        # Install dependencies
npm run dev        # Start local dev server
npx tsc -b         # TypeScript type check
npm run lint       # ESLint check
npm test           # Run Vitest unit & component tests
npm run build      # Build production bundle (dist/)
npm run preview    # Preview production build locally
```

---

## Deployment (Vercel)

- Connect your GitHub repository in Vercel (Framework Preset: **Vite**, Build Command: `npm run build`, Output Directory: `dist`).
- Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_APP_NAME=Attendify`, and `VITE_DEFAULT_TIMEZONE=Asia/Kolkata` in Vercel Environment Variables.
- [`vercel.json`](vercel.json) configures SPA rewrites and HTTP security headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`).
