# Attendify 2.0 — Smart Attendance. Smarter Education.

**Attendance made smarter. Education made simpler.**

Attendify is an enterprise-grade, mobile-first online attendance management SaaS platform built with React 18, TypeScript, Tailwind CSS, Recharts, and Supabase (PostgreSQL, Auth, Row Level Security, PL/pgSQL RPCs, and Realtime).

Developed & engineered by **Parth Deshmukh**.

---

## Enterprise Capabilities & Portals

Attendify implements unified authentication (`/login`) with automatic server-controlled routing across **5 institutional roles**:

1. **Student Portal (`/student/dashboard`)**
   - Real-time overall attendance %, separate **Theory** and **Practical** attendance percentages, conducted/attended/missed/remaining lecture counts, and last-updated timestamp.
   - 4-Tier **Attendance Risk Indicator** (`Safe`, `Attention`, `High Risk`, `Critical Shortage`), **Smart Recovery Planner**, and **Exam Eligibility Checker** (`/student/eligibility`).
   - **Intelligent Fine Calculator & Dues** (`/student/fines`): clearly separates hypothetical policy estimates from officially approved fine assessments, tracks receipts, and supports fine disputes.
   - **Online Leave Management** (`/student/leaves`): Medical, Personal, Emergency, College Event, and Sports/Cultural leave applications with document links and cancellation controls.
   - **QR Lecture Check-In** (`/student/qr-checkin`): check in to active lectures via QR link or 6-digit PIN when enabled by institutional policy.
   - **Interactive Calendar, Subject Analytics, Correction Requests, and Private Streaks**.

2. **Teacher Portal (`/teacher/dashboard`)**
   - **Smart Attendance Recording** (`/teacher/take-attendance`): Course, Year, Semester, Division, Practical Batch, Assigned Subject, Date (`Asia/Kolkata`), Time Slot, and Lecture Type, with keyboard shortcuts (`P`/`A`/`L`/`E`), drafts, undo, and atomic submission.
   - **Time-Windowed Edits & Audited Corrections**: Edit attendance directly within the administrator-configured edit window (`update_session_attendance_within_window`), or submit audited corrections once locked.
   - **Smart Class Analytics** (`/teacher/analytics`): Class attendance rates, daily trends, defaulter lists, and 3+ consecutive absence detection.
   - **Leave & Correction Reviews** (`/teacher/leaves`, `/teacher/corrections`) and **Optional QR Attendance Generator** (`/teacher/qr-attendance`).
   - **Reports** (`/teacher/reports`): Export CSV, Excel (`.xls`), PDF, and Print-ready class reports.

3. **Administrator Portal (`/admin/dashboard`)**
   - Institutional KPIs (Students, Faculty, Departments, Courses, Active Classes, Today's Rate, Pending Submissions, Pending Leaves, Assessed Fines) and daily trend analytics.
   - **Student & Faculty Lifecycle**: CSV import with validation + downloadable template, Bulk Promote Semester / Transfer Division / Archive Graduated, Practical Batches, Faculty Permission toggles (`can_approve_leaves`, `can_edit_within_window`), Password Reset links.
   - **Timetable Conflict Detection**: Real-time detection of Faculty, Classroom, and Division/Batch double-booking, plus extra & substitute lecture support.
   - **Attendance Policies & Portal Controls** (`/admin/settings`): Separate Overall/Subject/Theory/Practical thresholds, grace %, edit window & session lock hours, working days, custom report headers, and toggles for HOD, Parent, QR, and Fine modules.
   - **Fine Management System** (`/admin/fines`): Configure approved policies (Slab, Fixed Per Missed, Per % Below, Fixed Per Subject, Max Cap, Grace %), review/approve shortage assessments, apply concessions/waivers, and record manual payments with printable receipts.
   - **Targeted Announcements** (`/admin/announcements`), **Backups & Academic Archiving** (`/admin/backups`), and **HOD / Parent Access Control** (`/admin/portals`).

4. **HOD / Department Coordinator Portal (`/hod/dashboard`)**
   - Scoped strictly to departments assigned in `hod_departments`: department-wide attendance rate, faculty session counts, defaulter tracking, correction & leave review, department CSV/Excel/PDF reports, and departmental announcements.

5. **Parent / Guardian Portal (`/parent/dashboard`)**
   - Verified read-only portal linked via `parent_student_links`: student attendance summary, subject progress, shortage warnings, approved leaves, officially assessed fines, and institutional announcements.

---

## Technology Stack

- **Frontend**: React 18, TypeScript, Vite (with `React.lazy` code splitting), Tailwind CSS, React Router, Lucide React, Recharts, `qrcode`, jsPDF (`jspdf`, `jspdf-autotable`)
- **Backend**: Supabase Auth (including optional TOTP 2FA via `supabase.auth.mfa`), Supabase PostgreSQL, Row Level Security (RLS), PL/pgSQL `SECURITY DEFINER` RPCs, Supabase Realtime
- **PWA**: `vite-plugin-pwa` (Workbox configured with `NetworkOnly` for all Supabase API endpoints to prevent insecure private-data caching)
- **Testing**: Vitest, React Testing Library, JSDOM
- **Deployment**: Vercel

---

## Supabase Database Setup & Migrations

Run the SQL migrations in **Supabase Dashboard -> SQL Editor** in strict numerical order. All enterprise migrations are non-destructive:

1. `supabase/migrations/001_initial_schema.sql` — Core 20 normalized institutional tables, constraints, and indexes.
2. `supabase/migrations/002_rls_and_functions.sql` — Row Level Security policies, auth triggers, atomic attendance RPCs, and Realtime setup.
3. `supabase/migrations/003_attendify_2_0_upgrades.sql` — Drafts, teacher invitations, profile change requests, `approved_leave` status, and institutional policy extensions.
4. `supabase/migrations/004_fix_rls_cycles_and_defaults.sql` — Security-definer RLS cycle fixes and default `institution_settings`.
5. `supabase/migrations/005_enterprise_enhancement.sql` — Non-destructive enterprise upgrade adding `batches`, `login_history`, `hod_departments`, `parent_student_links`, `leave_applications`, `fine_policies`, `fine_assessments`, `fine_payments`, `announcements`, `qr_attendance_tokens`, `qr_checkins`, `demo_requests`, `backup_logs`, plus `update_session_attendance_within_window`, `review_leave_application`, `student_qr_checkin`, and `record_fine_payment` RPCs.
6. *(Optional Development Seed)* `supabase/seed.sql` — Fictional `@example.edu` sample records for local testing only.

### PostgreSQL Key RPC Endpoints

| RPC Function | Authorized Caller | Purpose |
|---|---|---|
| `submit_attendance_atomic` | Assigned Teacher / Admin | Atomically creates `attendance_sessions` (supporting `p_batch_id`) and inserts `attendance_records` |
| `update_session_attendance_within_window` | Session Teacher / Admin | Direct edit within configured `attendance_edit_window_minutes` with audit trail |
| `submit_teacher_correction` | Teacher | Audited attendance correction for submitted/locked sessions |
| `review_attendance_correction` | Teacher / HOD / Admin | Marks correction request `under_review`, `approved`, or `rejected` |
| `review_leave_application` | Teacher / HOD / Admin | Reviews leave requests with documented remarks & student notification |
| `student_qr_checkin` | Verified Active Student | Validates QR token/PIN expiry & division enrollment before recording check-in |
| `record_fine_payment` | Admin | Records manual payment, generates `RCPT-...` receipt, updates balance & notifies student |
| `get_student_subject_stats` | Student / Guardian / Staff | Computes real conducted, attended, absent, late, leave, and percentage metrics per subject |

---

## Environment Variables & Provisioning Accounts

1. Copy `.env.example` to `.env`:
   ```env
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
   VITE_APP_NAME=Attendify
   VITE_DEFAULT_TIMEZONE=Asia/Kolkata
   ```
   > Security note: Never expose `SUPABASE_SERVICE_ROLE_KEY` in frontend code or commit `.env`.

2. **First Admin Setup**: Create a user in **Supabase Auth -> Users -> Add User**, then promote their UUID in the SQL Editor:
   ```sql
   insert into public.profiles (id, email, full_name, role, status)
   values ('<USER_UUID>', 'admin@institution.edu', 'Institution Administrator', 'admin', 'active')
   on conflict (id) do update set role = 'admin', status = 'active';
   ```
3. **Provisioning Teachers, HODs & Guardians**:
   - **Teachers**: Admins generate controlled invitation tokens in `/admin/teachers`; teachers onboard via `/invite/teacher?token=...`.
   - **HODs & Parents**: Create standard accounts (or invite) and assign department/student links inside **Admin -> HOD & Parent Portals** (`/admin/portals`).

---

## Local Development & Verification Commands

```bash
npm install        # Install dependencies
npm run dev        # Start local Vite dev server
npx tsc -b         # Run strict TypeScript project type checking
npm run lint       # Run ESLint across the repository
npm test           # Run Vitest unit & component tests
npm run build      # Generate production dist/ bundle
npm run preview    # Preview built bundle locally
```

---

## Vercel Deployment

- Connect your GitHub repository in Vercel (**Framework Preset**: `Vite`, **Build Command**: `npm run build`, **Output Directory**: `dist`).
- Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_APP_NAME=Attendify`, and `VITE_DEFAULT_TIMEZONE=Asia/Kolkata` as **Config** environment variables in Vercel Project Settings.
- `vercel.json` configures SPA rewrites (`/(.*) -> /index.html`) and strict HTTP security headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`).

---

## Feature Checklist

- [x] Universal `/login` with server-controlled 5-role routing + optional TOTP 2FA + login history
- [x] Student-only public signup + admin-controlled Teacher invite workflow
- [x] Real-time Student Portal: Theory/Practical breakdown, 4-tier Risk, Recovery Planner, Exam Eligibility
- [x] Student Intelligent Fine Calculator + Official Dues + Leave Applications + QR Check-In
- [x] Teacher Portal: Batch-aware Attendance Marking, Keyboard Shortcuts, Drafts, In-Window Edits, Analytics, QR Generator
- [x] Admin Portal: Student Bulk Promote/Transfer/Archive, Timetable Conflict Detection, Policy Engine, Fines & Receipts, Targeted Announcements, Backups
- [x] Optional HOD Department Coordinator Portal & Verified Parent/Guardian Portal
- [x] Mobile-first bottom navigation, Dark/Light/System themes, Ctrl+K Command Palette, PWA support
