# Attendify — Full-Stack Online Attendance Management System

**Smarter Attendance. Better Academic Success.**

Attendify is a production-ready, centralized online attendance management platform for academic institutions, built with React, TypeScript, Tailwind CSS, Recharts, and Supabase (PostgreSQL, Auth, Row Level Security, and Realtime).

---

## Key Features

- **Public SaaS Landing Page**: Interactive role previews (Teacher, Student, Admin), feature showcase, workflow walkthrough, and FAQ accordion.
- **Role-Based Authentication & Authorization**:
  - Separate Student, Teacher, and Administrator sign-in portals.
  - Teacher signup requires Faculty ID, Department, email verification, and **administrator approval**.
  - Student signup links directly to verified institutional enrollment records (PRN + Roll Number) or queues for admin verification.
  - Database triggers prevent users from self-assigning `admin` privileges.
- **Teacher Dashboard & Mobile Classroom Marking**:
  - Today's timetable with direct jump into attendance marking.
  - Dependent dropdowns (Course → Academic Year → Semester → Division → Assigned Subject) defaulting to `Asia/Kolkata` date.
  - Touch-friendly **Present / Absent / Late** buttons, **Mark All Present/Absent/Reset**, search, roll-number sorting, live counts, and confirmation modal.
  - Atomic submission via PostgreSQL `submit_attendance_atomic` RPC with database-level unique constraints preventing duplicate sessions or duplicate student records.
- **Student Dashboard & Smart Attendance Calculator**:
  - Real-time attendance updates via Supabase Realtime.
  - Overall donut chart, weekly breakdown bar chart, monthly trend area chart, and subject-wise Safe/Warning/Shortage cards.
  - Color-coded Calendar and Table attendance history with filters and correction request submission.
  - Smart Attendance Calculator supporting `0%`–`100%` targets, consecutive recovery counts, safe-miss buffers, late policies (`1.0`, `0.5`, `0.0`), approved leave toggles, and remaining-lecture feasibility analysis.
- **Administrator Console**:
  - Approve teachers, verify students, and manage Departments, Courses, Academic Years, Semesters, Divisions, Subjects, Time Slots, and Timetables.
  - Bulk CSV Student Import with file validation, duplicate detection, row-level errors, and preview confirmation.
  - Audited attendance correction approvals, institutional settings (`75%` default threshold), and permanent activity logs.
  - CSV, PDF, and print-friendly reports.
- **Progressive Web App (PWA)**:
  - Installable on Android, iOS, and desktop browsers with connectivity indicator and `NetworkOnly` caching policy for all Supabase endpoints.

---

## Technology Stack

- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, React Router, Lucide React, Recharts, jsPDF (`jspdf`, `jspdf-autotable`)
- **Backend**: Supabase Auth, Supabase PostgreSQL, Row Level Security (RLS), PL/pgSQL RPCs, Supabase Realtime, Edge Functions
- **PWA**: `vite-plugin-pwa` (Workbox)
- **Testing**: Vitest, React Testing Library, JSDOM
- **Deployment**: Vercel

---

## Folder Structure

```text
attendify/
├── public/
│   └── icons/                  # SVG & PNG PWA icons
├── src/
│   ├── components/
│   │   ├── layout/             # DashboardLayout (sidebar, header, mobile nav)
│   │   ├── routes/             # ProtectedRoute & role gating
│   │   ├── shared/             # TimetableView, NotificationsView, ReportsView, ProfileSettingsView
│   │   └── ui/                 # BrandLogo, Modal, Skeleton, StatusBadge, EmptyState, ConnectivityBanner
│   ├── contexts/               # AuthContext, ThemeContext, ToastContext, ConnectivityContext
│   ├── lib/                    # Supabase client configuration
│   ├── pages/
│   │   ├── admin/              # Admin overview, students, teachers, structure, allocations, settings, logs
│   │   ├── auth/               # Login, Teacher/Student registration, Forgot/Reset password
│   │   ├── student/            # Overview, subject cards, history calendar/table, smart calculator
│   │   └── teacher/            # Overview, take attendance, subjects, classes, history, corrections
│   ├── routes/                 # AppRoutes router configuration
│   ├── types/                  # TypeScript database interfaces
│   └── utils/                  # Attendance math, Asia/Kolkata helpers, CSV/PDF export & CSV parser
├── supabase/
│   ├── functions/              # Optional Edge Functions (shortage-digest)
│   ├── migrations/             # 001_initial_schema.sql, 002_rls_and_functions.sql
│   └── seed.sql                # Development & testing sample seed data
├── tests/                      # Vitest unit & component tests
├── .env.example                # Environment variable template
├── vercel.json                 # Vercel SPA rewrites & security headers
└── vite.config.ts              # Vite + PWA + Vitest config
```

---

## Required Software

- **Node.js** `>= 20.x` (tested on `v24.19.0`)
- **npm** `>= 10.x`
- **Git**
- A free **Supabase** account and project ([supabase.com](https://supabase.com))
- Optional: **Supabase CLI** (if pushing migrations from the terminal) and a **Vercel** account for hosting

---

## Installation & Local Setup

1. **Clone or open the repository**:
   ```bash
   git clone <your-github-repo-url>
   cd attendify
   ```

2. **Install dependencies**:
   ```bash
   npm install
   ```

3. **Configure environment variables**:
   Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and replace the placeholders with your Supabase project's **Project URL** and **Anon (public) key** (found in Supabase Dashboard → *Project Settings* → *API*):
   ```env
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
   VITE_APP_NAME=Attendify
   VITE_DEFAULT_TIMEZONE=Asia/Kolkata
   ```
   > **Security Notice**: Never place the `service_role` key in `.env` or any frontend code. Never commit `.env` to GitHub.

---

## Supabase Database Setup & Migrations

1. Open your Supabase Dashboard → **SQL Editor**.
2. Run [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql) to create all 20 normalized tables, constraints, indexes, and `updated_at` triggers.
3. Run [`supabase/migrations/002_rls_and_functions.sql`](supabase/migrations/002_rls_and_functions.sql) to enable Row Level Security on every table, configure auth signup triggers, create atomic RPCs (`submit_attendance_atomic`, `review_attendance_correction`, `submit_teacher_correction`, `get_student_subject_stats`), and enable Realtime publications.
4. *(Development / Testing only)* Run [`supabase/seed.sql`](supabase/seed.sql) to insert sample departments, courses, semesters, divisions, subjects, time slots, calendar holidays, and sample `@example.edu` student enrollment records. Do **not** run `seed.sql` in production.

### Supabase Auth Settings
- Under **Authentication → URL Configuration**:
  - Set **Site URL** to `http://localhost:5173` (development) or your Vercel URL (production).
  - Add `http://localhost:5173/**` and `https://your-app.vercel.app/**` to **Redirect URLs**.
- Keep **Confirm email** enabled for production security.

---

## Administrator Account Initialization

Because Attendify prohibits self-assigning `admin` privileges from the public signup UI:

1. Create your administrator user in **Supabase Dashboard → Authentication → Users → Add User** (e.g., `admin@yourcollege.edu`).
2. Copy the newly created user's UUID (`id`), then execute this SQL in the Supabase SQL Editor:
   ```sql
   insert into public.profiles (id, email, full_name, role, status)
   values (
     '<USER_UUID_HERE>',
     'admin@yourcollege.edu',
     'Institution Administrator',
     'admin',
     'active'
   )
   on conflict (id) do update
   set role = 'admin', status = 'active';
   ```
3. Sign in via `/login/admin` using those credentials.

---

## Development, Testing & Build Commands

```bash
# Start local development server
npm run dev

# Run TypeScript type check
npx tsc -b

# Run ESLint
npm run lint

# Run automated unit & integration tests (Vitest)
npm test

# Build production bundle (dist/)
npm run build

# Preview production build locally
npm run preview
```

---

## GitHub & Vercel Deployment

1. **Push to GitHub**:
   Ensure `.env` is ignored (`.gitignore` excludes `.env*`).
   ```bash
   git init
   git add .
   git commit -m "Initial Attendify full-stack implementation"
   git branch -M main
   git remote add origin https://github.com/<your-username>/attendify.git
   git push -u origin main
   ```

2. **Deploy to Vercel**:
   - Import the GitHub repository in Vercel.
   - Framework Preset: **Vite** (`npm run build`, output directory `dist`).
   - Add Environment Variables in Vercel Project Settings:
     - `VITE_SUPABASE_URL`
     - `VITE_SUPABASE_ANON_KEY`
     - `VITE_APP_NAME=Attendify`
     - `VITE_DEFAULT_TIMEZONE=Asia/Kolkata`
   - `vercel.json` is preconfigured with SPA rewrites and security headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`).

---

## Security Considerations

- **Row Level Security (RLS)** is enabled on all 20 PostgreSQL tables.
- **No Frontend-Only Authorization**: Every read and write is validated in PostgreSQL via `auth.uid()`, `is_admin()`, `current_teacher_id()`, and `current_student_id()`.
- **Duplicate Prevention**: `attendance_sessions` enforces `UNIQUE (subject_id, division_id, session_date, time_slot_id)` and `attendance_records` enforces `UNIQUE (session_id, student_id)`.
- **PWA Data Safety**: Service worker explicitly applies `NetworkOnly` to Supabase REST, Auth, and Realtime endpoints so private attendance records are never cached insecurely offline.

---

## Troubleshooting

- **"Supabase environment variables are not configured" banner**: Verify `.env` exists at the project root with valid `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then restart `npm run dev`.
- **Teacher stuck on "Administrator Approval Pending"**: Sign in as an Admin at `/login/admin`, open **Manage Teachers**, and click **Approve**.
- **Student stuck on "Enrollment Verification Pending"**: Sign in as an Admin, open **Manage Students**, and verify the student record (or ensure the student signed up with matching Roll Number & PRN from an imported record).
- **Duplicate session error on submit**: An attendance session for that exact subject, division, date, and time slot already exists in the database.
