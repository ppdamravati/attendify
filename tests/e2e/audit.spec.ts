import { expect, test, type Page } from '@playwright/test';
import QRCode from 'qrcode';

function attachDiagnostics(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const serverErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Ignore browser extension/network noise unrelated to first-party bundle unless >=500
      if (!txt.includes('Failed to load resource: the server responded with a status of 401')) {
        consoleErrors.push(txt);
      }
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 500 && res.url().startsWith('http://127.0.0.1:4173')) {
      serverErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  return { consoleErrors, pageErrors, serverErrors };
}

async function mockAuthenticatedRole(page: Page, role: 'student' | 'teacher' | 'admin') {
  const profileId = `prof-${role}-e2e`;
  const settings = {
    id: 'inst-1',
    institution_name: 'Attendify Staging Institute',
    min_attendance_percentage: 75,
    enable_qr_attendance: true,
    require_login_email_verification_policy: 'new_device',
  };

  await page.addInitScript(() => {
    sessionStorage.setItem('attendify-tab-session-active', '1');
  });

  await page.route('**/api/auth/session', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        authenticated: true,
        restricted: false,
        csrfToken: `csrf-${role}-e2e`,
        aalLevel: role === 'admin' ? 'aal2' : 'aal1',
        hasVerifiedMfa: role === 'admin',
        settings,
        profile: {
          id: profileId,
          full_name: `E2E ${role.toUpperCase()}`,
          email: `${role}@college.edu`,
          role,
          status: 'active',
        },
        teacher:
          role === 'teacher'
            ? {
                id: 'teach-e2e-1',
                profile_id: profileId,
                faculty_id: 'FAC101',
                approval_status: 'approved',
                is_active: true,
              }
            : null,
        student:
          role === 'student'
            ? {
                id: 'stud-e2e-1',
                profile_id: profileId,
                full_name: 'E2E STUDENT',
                email: 'student@college.edu',
                roll_number: 'BCA101',
                prn_number: 'PRN2026001',
                course_id: 'c1',
                academic_year_id: 'ay1',
                semester_id: 'sem1',
                division_id: 'div1',
                verification_status: 'verified',
                is_active: true,
              }
            : null,
      }),
    });
  });

  await page.route('**/api/dashboard/notifications/unread', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: 2 }) });
  });

  await page.route('**/api/dashboard/student/overview', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        subjectStats: [
          {
            subject_id: 'sub1',
            subject_code: 'BCA501',
            subject_name: 'Cloud Computing',
            teacher_name: 'Prof. Sharma',
            total_conducted: 20,
            present_count: 17,
            absent_count: 3,
            late_count: 0,
            approved_leave_count: 0,
            effective_attended: 17,
            attendance_percentage: 85,
          },
        ],
        typeBreakdown: { theoryTotal: 20, theoryAttended: 17, practicalTotal: 0, practicalAttended: 0 },
        todayLectures: [],
        calendarEvents: [],
        announcements: [],
        recentRecords: [],
        compactRecords: [],
      }),
    });
  });

  await page.route('**/api/dashboard/student/subjects', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        subjects: [
          {
            subject_id: 'sub1',
            subject_code: 'BCA501',
            subject_name: 'Cloud Computing',
            teacher_name: 'Prof. Sharma',
            total_conducted: 20,
            present_count: 17,
            absent_count: 3,
            late_count: 0,
            approved_leave_count: 0,
            effective_attended: 17,
            attendance_percentage: 85,
          },
        ],
      }),
    });
  });

  await page.route('**/api/dashboard/teacher/overview', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        assignments: [
          {
            id: 'assign-1',
            teacher_id: 'teach-e2e-1',
            subject_id: 'sub1',
            division_id: 'div1',
            academic_year_id: 'ay1',
            semester_id: 'sem1',
            subject: { id: 'sub1', code: 'BCA501', name: 'Cloud Computing', lecture_type: 'Theory' },
            division: { id: 'div1', name: 'Division A', semester: { id: 'sem1', name: 'Semester 5', course: { code: 'BCA', name: 'BCA' } } },
          },
        ],
        todayLectures: [],
        todaySessions: [],
        recentSessions: [],
        drafts: [],
        pendingCorrections: 0,
      }),
    });
  });

  await page.route('**/api/presence/student/active*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        presenceGuardEnabled: true,
        serverNowMs: Date.now(),
        activeSession: {
          id: 'pg-sess-e2e-1',
          subject_id: 'sub1',
          division_id: 'div1',
          batch_id: null,
          session_date: '2026-12-16',
          lecture_type: 'Theory',
          started_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 120_000).toISOString(),
          rotation_seconds: 5,
          subject: { id: 'sub1', code: 'BCA501', name: 'Cloud Computing' },
          teacher: { id: 'teach-e2e-1', profile: { full_name: 'Prof. Patil' } },
          time_slot: { id: 'slot-1', label: '09:00 - 10:00' },
        },
        myCheckin: null,
        deviceStatus: { state: 'approved', deviceId: 'dev-e2e-1' },
        campusPolicy: {
          enablePresenceGuard: true,
          campusName: 'HVPM Main Campus',
          geofencingEnabled: true,
          campusLatitude: 20.9374,
          campusLongitude: 77.7796,
          radiusMeters: 100,
          maxAccuracyMeters: 100,
          rotationSeconds: 5,
        },
      }),
    });
  });

  await page.route('**/api/presence/teacher/sessions/active', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, presenceGuardEnabled: true, serverNowMs: Date.now(), sessions: [] }),
    });
  });

  await page.route('**/api/admin/campus-security', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        campusSecurity: {
          enable_presence_guard: true,
          campus_name: 'HVPM Main Campus',
          campus_latitude: 20.9374,
          campus_longitude: 77.7796,
          campus_radius_meters: 100,
          geofencing_enabled: true,
          max_location_accuracy_meters: 100,
          approved_attendance_devices_limit: 1,
          live_attendance_session_minutes: 2,
        },
        deviceRequests: [],
      }),
    });
  });

  await page.route('**/api/dashboard/admin/overview', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        stats: {
          totalStudents: 400,
          pendingStudents: 2,
          totalTeachers: 20,
          pendingTeachersAndInvites: 0,
          activeDepartments: 1,
          activeCourses: 1,
          activeClasses: 6,
          totalSubjects: 18,
          todaySessions: 4,
          pendingTodaySubmissions: 1,
          todayAttendancePct: 88.5,
          pendingCorrections: 1,
          pendingLeaves: 2,
          totalAssessedFines: 500,
        },
        trendData: [{ day: '12-15', rate: 88.5 }],
        logs: [],
      }),
    });
  });

  await page.route('**/api/dashboard/timetable', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, timeSlots: [], divisions: [], batches: [], subjects: [], teachers: [], entries: [], todaySessions: [] }),
    });
  });

  await page.route('**/api/dashboard/system-health', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        checkedAt: new Date().toISOString(),
        redis: {
          configured: true,
          connected: true,
          pingMs: 14.2,
          dbSize: 12,
          circuitOpen: false,
          telemetry: { hits: 100, misses: 2, sets: 2, invalidations: 1, errors: 0, bypassedByCircuit: 0, commandsEstimated: 105, hitRatePct: 98.0 },
          dailyReferenceLimit: 16666,
          usagePct: 0.6,
        },
        database: { connected: true, latencyMs: 42.1, error: null },
        sessions: { activeCount: 5 },
        brevo: { budget: 300, attemptedToday: 2, acceptedToday: 2, failedToday: 0, remainingEstimated: 298, byCategory: { security: 0, registration: 2, recovery: 0, approval: 0, notification: 0 }, sentToday: 2, dailyBudget: 300, usagePct: 0.7 },
        api: { sampleCount: 10, routes: [], recentSlowRequests: [], totalRequests: 10, failedRequests: 0, failureRatePct: 0 },
        warnings: [],
      }),
    });
  });

  await page.route('**/api/db/rest', async (route) => {
    const reqJson = route.request().postDataJSON() as { pathAndQuery?: string } | null;
    const pq = reqJson?.pathAndQuery ?? '';
    if (pq.includes('rpc/student_qr_checkin')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, qr_token_id: 'qr1', subject_id: 'sub1', subject_code: 'BCA501', subject_name: 'Cloud Computing', session_date: '2026-12-15' }),
      });
      return;
    }
    if (pq.includes('/rest/v1/teacher_subject_assignments')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'assign-1',
            teacher_id: 'teach-e2e-1',
            subject_id: 'sub1',
            division_id: 'div1',
            academic_year_id: 'ay1',
            semester_id: 'sem1',
            subject: { id: 'sub1', code: 'BCA501', name: 'Cloud Computing', lecture_type: 'Theory' },
            division: { id: 'div1', name: 'Division A' },
          },
        ]),
      });
      return;
    }
    if (pq.includes('/rest/v1/time_slots')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'slot-1', label: '09:00 - 10:00', start_time: '09:00', end_time: '10:00', sort_order: 1, is_active: true }]),
      });
      return;
    }
    if (pq.includes('/rest/v1/qr_attendance_tokens')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(null),
      });
      return;
    }
    if (pq.includes('/rest/v1/institution_settings')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'inst-e2e-1',
          institution_name: 'Attendify College',
          institution_code: 'AIT-01',
          min_attendance_percentage: 75,
          warning_threshold_percentage: 80,
          late_policy: 'count_as_present',
          require_correction_approval: true,
          allow_student_self_registration: true,
          timezone: 'Asia/Kolkata',
        }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
}

test.describe('Playwright Complete E2E, Error, Navigation, Security Header & Mobile Audit', () => {
  test('public routes render with zero console/page/500 errors, working navigation, FAQ, and 404 handling', async ({ page, request }) => {
    const diag = attachDiagnostics(page);

    // Passive OWASP / API health checks against live Vite middleware /api/health
    const healthRes = await request.get('/api/health');
    expect(healthRes.status()).toBe(200);
    expect(healthRes.headers()['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers()['cache-control']).toContain('no-store');

    const unauthRes = await request.get('/api/dashboard/student/overview');
    expect(unauthRes.status()).toBe(401);

    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Attendance made smarter/i })).toBeVisible();

    // Ensure no separate Teacher/Admin login buttons exposed publicly
    await expect(page.getByRole('link', { name: /Teacher Login/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Admin Login/i })).toHaveCount(0);

    // Interactive FAQ accordion works cleanly
    const faqBtn = page.locator('button', { hasText: /How does student registration/i }).first();
    if (await faqBtn.count()) {
      await faqBtn.click();
    }

    // Navigate via Get Started -> /register
    await page.getByRole('link', { name: /Get Started/i }).first().click();
    await expect(page).toHaveURL(/\/register/);

    // Navigate to Sign In (/login) and verify password toggle + Remember Me defaults unchecked
    await page.goto('/login');
    await expect(page.getByLabel('Remember me on this device')).not.toBeChecked();
    const pwdInput = page.locator('#login-password');
    await expect(pwdInput).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: /Show password/i }).click();
    await expect(pwdInput).toHaveAttribute('type', 'text');

    // Test 404 route renders cleanly without crashing
    await page.goto('/some/broken/nonexistent/route');
    await expect(page.getByText(/Page not found/i)).toBeVisible();

    expect(diag.pageErrors).toEqual([]);
    expect(diag.serverErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('student portal routes, QR URL token check-in, and RBAC restriction work without errors', async ({ page }) => {
    const diag = attachDiagnostics(page);
    await mockAuthenticatedRole(page, 'student');

    await page.goto('/student/dashboard');
    await expect(page.getByText(/Cloud Computing/i).first()).toBeVisible();

    // Test QR check-in page extracts ?token= automatically and submits cleanly
    await page.goto('/student/qr-checkin?token=demo987654');
    await expect(page.locator('input[type="text"]')).toHaveValue('demo987654');
    await page.getByRole('button', { name: /Verify & Check In/i }).click();
    await expect(page.getByText(/Check-In Verified/i)).toBeVisible();
    await expect(page.getByText(/BCA501/i).first()).toBeVisible();

    // Attempted privilege escalation to /admin/dashboard redirects student safely to /student/dashboard
    await page.goto('/admin/dashboard');
    await expect(page).toHaveURL(/\/student\/dashboard/);

    // Check student calculator & subjects routes render cleanly
    await page.goto('/student/calculator');
    await expect(page.getByRole('heading', { name: /Advanced Attendance Predictor/i })).toBeVisible();

    expect(diag.pageErrors).toEqual([]);
    expect(diag.serverErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('teacher QR lecture check-in page, attendance, and admin system-health render cleanly without errors', async ({ page }) => {
    const diag = attachDiagnostics(page);
    await mockAuthenticatedRole(page, 'teacher');

    await page.goto('/teacher/qr-attendance');
    await expect(page.getByRole('heading', { name: /QR Lecture Check-In/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Start Live Attendance/i })).toBeVisible();

    await page.goto('/teacher/dashboard');
    await expect(page.getByText(/Assigned Subjects/i).first()).toBeVisible();
    await expect(page.getByText(/Quick Attendance/i).first()).toBeVisible();

    await page.goto('/teacher/take-attendance');
    await expect(page.getByText(/Take Attendance/i).first()).toBeVisible();

    // Admin dashboard + System Health audit
    await page.unrouteAll();
    await mockAuthenticatedRole(page, 'admin');
    await page.goto('/admin/dashboard');
    await expect(page.getByText(/400/).first()).toBeVisible();

    await page.goto('/admin/system-health');
    await expect(page.getByText(/Upstash Redis|System Health/i).first()).toBeVisible();

    expect(diag.pageErrors).toEqual([]);
    expect(diag.serverErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('mobile and tablet responsive viewports (320px, 360px, 390px, 768px, 1280px) have zero horizontal overflow', async ({ page }) => {
    const diag = attachDiagnostics(page);
    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ authenticated: false, restricted: false }) });
    });
    await page.route('**/api/db/rest', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });
    await page.route('**/api/app/android-release', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
    });
    const viewports = [
      { width: 320, height: 640 },
      { width: 360, height: 740 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      for (const pathUrl of ['/', '/login', '/register']) {
        await page.goto(pathUrl);
        await page.waitForLoadState('networkidle');
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        expect(overflow.scrollWidth, `Horizontal overflow on ${pathUrl} at ${vp.width}px`).toBeLessThanOrEqual(
          overflow.innerWidth + 1
        );
      }
    }

    // Authenticated student dashboard at 320px & 390px mobile + 768px tablet
    await mockAuthenticatedRole(page, 'student');
    for (const vp of [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/student/dashboard');
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth, `Student dashboard overflow at ${vp.width}px`).toBeLessThanOrEqual(
        overflow.innerWidth + 1
      );
    }

    expect(diag.pageErrors).toEqual([]);
    expect(diag.serverErrors).toEqual([]);
  });

  test('multi-tab logout broadcasts session teardown across open tabs and handles React Router v7 routes', async ({ browser }) => {
    const context = await browser.newContext();
    let isAuthenticated = true;

    await context.addInitScript(() => {
      sessionStorage.setItem('attendify-tab-session-active', '1');
    });

    await context.route('**/api/auth/session', async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ authenticated: false, restricted: false }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          restricted: false,
          csrfToken: 'csrf-multitab',
          aalLevel: 'aal1',
          hasVerifiedMfa: false,
          settings: {
            id: 'inst-1',
            institution_name: 'Attendify Staging Institute',
            min_attendance_percentage: 75,
            enable_qr_attendance: true,
          },
          profile: {
            id: 'prof-s-mt',
            full_name: 'MultiTab Student',
            email: 'student.mt@college.edu',
            role: 'student',
            status: 'active',
          },
          student: {
            id: 'stud-mt-1',
            profile_id: 'prof-s-mt',
            full_name: 'MultiTab Student',
            email: 'student.mt@college.edu',
            roll_number: 'BCA404',
            prn_number: 'PRN2026404',
            course_id: 'c1',
            academic_year_id: 'ay1',
            semester_id: 'sem1',
            division_id: 'div1',
            verification_status: 'verified',
            is_active: true,
          },
        }),
      });
    });

    await context.route('**/api/auth/logout', async (route) => {
      isAuthenticated = false;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await context.route('**/api/dashboard/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, count: 0, subjectStats: [], typeBreakdown: {}, todayLectures: [], calendarEvents: [], announcements: [], recentRecords: [] }),
      });
    });

    await context.route('**/api/db/rest', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });

    const tab1 = await context.newPage();
    const tab2 = await context.newPage();
    await tab1.goto('/student/dashboard');
    await tab2.goto('/student/subjects');

    await expect(tab1.getByText('MultiTab Student').first()).toBeVisible();
    await expect(tab2).toHaveURL(/\/student\/subjects/);

    // Trigger Sign Out inside tab1
    const signOutBtn = tab1.getByRole('button', { name: /Sign Out|Log Out/i }).first();
    await signOutBtn.click();

    await expect(tab1).toHaveURL(/\/login/);
    // Tab 2 must immediately receive logout broadcast & redirect away from protected route
    await expect(tab2).toHaveURL(/\/login/, { timeout: 5000 });
    await context.close();
  });

  test('student email/password -> Email OTP verification -> /student/dashboard render, refresh, account switch, and API failure recovery', async ({ page }) => {
    const diag = attachDiagnostics(page);
    let loggedInRole: 'none' | 'student' | 'teacher' = 'none';
    let remainingDashboardFailures = 2;

    await page.route('**/api/auth/session', async (route) => {
      if (loggedInRole === 'none') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            authenticated: false,
            restricted: false,
            settings: {
              id: 'inst-1',
              institution_name: 'Attendify Staging Institute',
              min_attendance_percentage: 75,
              enable_qr_attendance: true,
              enable_turnstile: false,
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          restricted: false,
          csrfToken: `csrf-${loggedInRole}`,
          aalLevel: 'aal1',
          hasVerifiedMfa: false,
          settings: {
            id: 'inst-1',
            institution_name: 'Attendify Staging Institute',
            min_attendance_percentage: 75,
            enable_qr_attendance: true,
          },
          profile: {
            id: loggedInRole === 'student' ? 'prof-otp-stu' : 'prof-otp-tchr',
            full_name: loggedInRole === 'student' ? 'OTP Student User' : 'OTP Teacher User',
            email: loggedInRole === 'student' ? 'student@college.edu' : 'teacher@college.edu',
            role: loggedInRole,
            status: 'active',
            created_at: new Date().toISOString(),
          },
          student:
            loggedInRole === 'student'
              ? {
                  id: 'stud-otp-1',
                  profile_id: 'prof-otp-stu',
                  full_name: 'OTP Student User',
                  email: 'student@college.edu',
                  roll_number: 'BCA109',
                  prn_number: 'PRN2026109',
                  course_id: 'c1',
                  academic_year_id: 'ay1',
                  semester_id: 'sem1',
                  division_id: 'div1',
                  verification_status: 'verified',
                  is_active: true,
                }
              : null,
          teacher:
            loggedInRole === 'teacher'
              ? {
                  id: 'tchr-otp-1',
                  profile_id: 'prof-otp-tchr',
                  faculty_id: 'FAC109',
                  approval_status: 'approved',
                  is_active: true,
                }
              : null,
        }),
      });
    });

    await page.route('**/api/auth/login', async (route) => {
      const payload = route.request().postDataJSON() as { email?: string };
      if (payload?.email === 'teacher@college.edu') {
        loggedInRole = 'teacher';
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            role: 'teacher',
            accountStatus: 'active',
            csrfToken: 'csrf-teacher',
            profile: {
              id: 'prof-otp-tchr',
              full_name: 'OTP Teacher User',
              email: 'teacher@college.edu',
              role: 'teacher',
              status: 'active',
              created_at: new Date().toISOString(),
            },
            teacher: {
              id: 'tchr-otp-1',
              profile_id: 'prof-otp-tchr',
              faculty_id: 'FAC109',
              approval_status: 'approved',
              is_active: true,
            },
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          emailChallengeRequired: true,
          challengeId: 'ch-otp-1',
          maskedEmail: 'st***@college.edu',
          csrfToken: 'csrf-restricted',
        }),
      });
    });

    await page.route('**/api/auth/login-email-verify', async (route) => {
      loggedInRole = 'student';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          role: 'student',
          aalLevel: 'aal1',
          hasVerifiedMfa: false,
          csrfToken: 'csrf-student-verified',
          profile: {
            id: 'prof-otp-stu',
            full_name: 'OTP Student User',
            email: 'student@college.edu',
            role: 'student',
            status: 'active',
            created_at: new Date().toISOString(),
          },
          student: {
            id: 'stud-otp-1',
            profile_id: 'prof-otp-stu',
            full_name: 'OTP Student User',
            email: 'student@college.edu',
            roll_number: 'BCA109',
            prn_number: 'PRN2026109',
            course_id: 'c1',
            academic_year_id: 'ay1',
            semester_id: 'sem1',
            division_id: 'div1',
            verification_status: 'verified',
            is_active: true,
          },
        }),
      });
    });

    await page.route('**/api/auth/logout', async (route) => {
      loggedInRole = 'none';
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await page.route('**/api/dashboard/notifications/unread', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: 0 }) });
    });

    await page.route('**/api/dashboard/student/overview', async (route) => {
      if (remainingDashboardFailures > 0) {
        remainingDashboardFailures -= 1;
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Temporary outage' }) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          subjectStats: [],
          typeBreakdown: { theoryTotal: 0, theoryAttended: 0, practicalTotal: 0, practicalAttended: 0 },
          todayLectures: [],
          calendarEvents: [],
          announcements: [],
          recentRecords: [],
          compactRecords: [],
        }),
      });
    });

    await page.route('**/api/dashboard/teacher/overview', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          assignments: [],
          todayLectures: [],
          todaySessions: [],
          recentSessions: [],
          drafts: [],
          pendingCorrections: 0,
        }),
      });
    });

    await page.goto('/login');
    await page.fill('input[type="email"]', 'student@college.edu');
    await page.fill('input[type="password"]', 'ValidPass!2026');
    await page.click('button[type="submit"]');

    await expect(page.getByText('Verify Your Sign-In')).toBeVisible();
    const digits = page.locator('input[inputmode="numeric"]');
    for (let i = 0; i < 6; i += 1) {
      await digits.nth(i).fill(String(i + 1));
    }
    await page.click('button:has-text("Verify Device & Continue")');

    await expect(page).toHaveURL(/\/student\/dashboard/);
    await expect(page.getByText('OTP Student User').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByRole('main').getByRole('link', { name: 'Recovery Plan' })).toBeVisible();

    // F5 refresh stays on /student/dashboard cleanly
    await page.reload();
    await expect(page).toHaveURL(/\/student\/dashboard/);
    await expect(page.getByText('OTP Student User').first()).toBeVisible();

    // Switch account: Sign out -> Teacher login
    await page.getByRole('button', { name: /Sign Out/i }).first().click();
    await expect(page).toHaveURL(/\/login/);
    await page.fill('input[type="email"]', 'teacher@college.edu');
    await page.fill('input[type="password"]', 'ValidPass!2026');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/teacher\/dashboard/);
    await expect(page.getByText('OTP Teacher User').first()).toBeVisible();

    expect(diag.pageErrors).toEqual([]);
  });

  test('student trusted devices settings UI, revocation modals, and Sign Out & Forget This Device work cleanly', async ({ page }) => {
    const diag = attachDiagnostics(page);
    await mockAuthenticatedRole(page, 'student');

    let devices = [
      {
        id: 'td-cur-1',
        deviceLabel: 'Chrome 131 · Windows',
        userAgentSummary: 'Mozilla/5.0 Chrome/131',
        firstSeenAt: '2026-12-01T08:00:00.000Z',
        lastSeenAt: '2026-12-16T10:30:00.000Z',
        lastVerifiedOtpAt: '2026-12-01T08:00:00.000Z',
        expiresAt: '2027-03-01T08:00:00.000Z',
        isCurrent: true,
      },
      {
        id: 'td-other-2',
        deviceLabel: 'Firefox 130 · Android',
        userAgentSummary: 'Mozilla/5.0 Firefox/130',
        firstSeenAt: '2026-12-05T09:15:00.000Z',
        lastSeenAt: '2026-12-10T11:45:00.000Z',
        lastVerifiedOtpAt: '2026-12-05T09:15:00.000Z',
        expiresAt: '2027-03-05T09:15:00.000Z',
        isCurrent: false,
      },
    ];
    const logoutPayloads: Array<Record<string, unknown>> = [];

    await page.route('**/api/auth/trusted-devices/revoke-all', async (route) => {
      devices = [];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, revokedCount: 1 }) });
    });

    await page.route('**/api/auth/trusted-devices/td-*', async (route) => {
      if (route.request().method() === 'DELETE') {
        const id = route.request().url().split('/').pop();
        devices = devices.filter((d) => d.id !== id);
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, isCurrent: false }) });
        return;
      }
      await route.fallback();
    });

    await page.route('**/api/auth/trusted-devices', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, devices, trustWindowDays: 90 }) });
    });

    await page.route('**/api/auth/logout', async (route) => {
      const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
      logoutPayloads.push(payload);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await page.goto('/student/settings');
    await expect(page.getByText('Verified Trusted Browsers (2)')).toBeVisible();
    await expect(page.getByText('Chrome 131 · Windows')).toBeVisible();
    await expect(page.getByText('Current Device', { exact: true })).toBeVisible();
    await expect(page.getByText('Firefox 130 · Android')).toBeVisible();

    // Verify individual device removal works cleanly
    await page.getByRole('button', { name: 'Remove' }).nth(1).click();
    await expect(page.getByText('Verified Trusted Browsers (1)')).toBeVisible();

    // Verify Revoke All Trusted Devices confirmation modal & confirm
    await page.getByRole('button', { name: /Revoke All Trusted Devices/i }).click();
    await expect(page.getByText('Revoke All Trusted Devices?')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Revoke All' }).click();
    await expect(page.getByText('Verified Trusted Browsers (0)')).toBeVisible();

    // Verify sidebar "Sign out & forget this device" passes forgetDevice: true
    await Promise.all([
      page.waitForRequest((req) => req.url().includes('/api/auth/logout') && req.method() === 'POST'),
      page.getByRole('button', { name: /Sign out & forget this device/i }).first().click(),
    ]);
    expect(logoutPayloads[0]?.forgetDevice).toBe(true);

    expect(diag.pageErrors).toEqual([]);
    expect(diag.serverErrors).toEqual([]);
  });

  test('PresenceGuard Live student dashboard card, countdown, device badge, and Admin Campus Security UI render cleanly', async ({ page }) => {
    const diag = attachDiagnostics(page);
    const transparentPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64'
    );
    await page.route('**/*tile.openstreetmap.org/**', async (route) => {
      await route.fulfill({ status: 200, contentType: 'image/png', body: transparentPng });
    });
    await mockAuthenticatedRole(page, 'student');

    await page.goto('/student/dashboard');
    await expect(page.getByText(/Attendify PresenceGuard Live/i)).toBeVisible();
    await expect(page.getByText(/Approved Attendance Device Verified/i)).toBeVisible();
    await expect(page.getByText(/Campus Geofence: HVPM Main Campus \(100m radius/i)).toBeVisible();
    await expect(page.getByTestId('student-presence-map')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: /Verify Campus & Scan QR|Scan QR & Check In/i })).toBeVisible();

    await page.unrouteAll();
    await mockAuthenticatedRole(page, 'admin');
    await page.goto('/admin/settings');
    await expect(page.getByRole('heading', { name: /Campus & Attendance Security/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Use Current Location/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Save Campus & Attendance Security/i })).toBeVisible();

    expect(diag.pageErrors).toEqual([]);
    expect(diag.serverErrors).toEqual([]);
  });

  test('PresenceGuard real camera canvas QR decoding via jsQR, Step 4 reference ID, camera permission recovery, Admin geofence test, and Teacher live search', async ({ page }) => {
    const diag = attachDiagnostics(page);
    const livePgToken = 'PG1.mock-e2e-decoded-qr-token-value-12345';
    const qrImgDataUrl = await QRCode.toDataURL(`https://attendify.local/student/qr-checkin?pg=${livePgToken}`, {
      width: 280,
      margin: 2,
    });

    await page.addInitScript((imgUrl: string) => {
      const img = new Image();
      img.src = imgUrl;
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 320;
      const ctx = canvas.getContext('2d');
      const draw = () => {
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, 320, 320);
          if (img.complete) ctx.drawImage(img, 20, 20, 280, 280);
        }
      };
      img.onload = draw;
      window.setInterval(draw, 120);

      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => {
            if (window.location.search.includes('denyCamera=1')) {
              throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
            }
            return canvas.captureStream(10);
          },
        },
      });

      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (cb: (pos: unknown) => void) =>
            cb({
              coords: { latitude: 20.93742, longitude: 77.77961, accuracy: 12 },
              timestamp: Date.now(),
            }),
        },
      });
    }, qrImgDataUrl);

    await mockAuthenticatedRole(page, 'student');

    await page.route('**/api/presence/student/prepare', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          attemptChallenge: 'e2e-attempt-challenge-1',
          serverNowMs: Date.now(),
          campusPolicy: {
            enablePresenceGuard: true,
            campusName: 'HVPM Main Campus',
            geofencingEnabled: true,
            radiusMeters: 100,
            maxAccuracyMeters: 100,
            rotationSeconds: 5,
          },
        }),
      });
    });

    await page.route('**/api/presence/student/checkin', async (route) => {
      const payload = (route.request().postDataJSON() ?? {}) as { qrToken?: string };
      expect(payload.qrToken).toBe(livePgToken);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          checkinId: 'pgchk-9988aabbcc',
          checkedInAt: new Date().toISOString(),
          verificationStatus: 'verified',
          subjectCode: 'BCA501',
          subjectName: 'Cloud Computing',
          sessionDate: '2026-12-17',
          distanceMeters: 4,
        }),
      });
    });

    await page.goto('/student/dashboard');
    await page.getByRole('button', { name: /Verify Campus & Scan QR|Scan QR & Check In/i }).click();

    await expect(page.getByText(/Attendance Verified for BCA501/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Ref: PG-PGCHK-99/i)).toBeVisible();

    // Camera permission denied recovery UI
    await page.unrouteAll();
    await mockAuthenticatedRole(page, 'student');
    await page.route('**/api/presence/student/prepare', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          attemptChallenge: 'e2e-attempt-challenge-2',
          serverNowMs: Date.now(),
          campusPolicy: { enablePresenceGuard: true, campusName: 'HVPM', geofencingEnabled: true, radiusMeters: 100, maxAccuracyMeters: 100, rotationSeconds: 5 },
        }),
      });
    });
    await page.goto('/student/dashboard?denyCamera=1');
    await page.getByRole('button', { name: /Verify Campus & Scan QR|Scan QR & Check In/i }).click();
    await expect(page.getByText(/Camera Access Required/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Retry Camera/i })).toBeVisible();
    await page.getByRole('button', { name: 'Close scanner' }).click();

    // Admin Campus Security: Interactive OSM Map Picker + SVG preview + Test Current Location vs Boundary
    await page.unrouteAll();
    await mockAuthenticatedRole(page, 'admin');
    // Stub OSM map tiles with transparent 1x1 PNG so headless offline runs zero external requests
    const transparentPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64'
    );
    await page.route('**/*tile.openstreetmap.org/**', async (route) => {
      await route.fulfill({ status: 200, contentType: 'image/png', body: transparentPng });
    });
    await page.route('**/api/admin/campus-security/test-location', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          inside: true,
          accuracyOk: true,
          distanceMeters: 5,
          radiusMeters: 100,
          maxAccuracyMeters: 100,
          reportedAccuracyMeters: 12,
          campusName: 'HVPM Main Campus',
        }),
      });
    });
    await page.goto('/admin/settings');
    await expect(page.getByTestId('campus-geofence-map')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel('Interactive Campus Geofence Map')).toBeVisible();
    await expect(page.getByLabel('Visual Campus Geofence Boundary Preview')).toBeVisible();
    await page.getByRole('button', { name: /Test Current Location vs Boundary/i }).click();
    await expect(page.getByText('INSIDE BOUNDARY', { exact: true })).toBeVisible();

    // Teacher Live Command Centre: progress bar & student roster search filter
    await page.unrouteAll();
    await mockAuthenticatedRole(page, 'teacher');
    await page.route('**/api/presence/teacher/sessions/active', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          presenceGuardEnabled: true,
          serverNowMs: Date.now(),
          campusLocations: [],
          sessions: [
            {
              id: 'pg-live-t1',
              subject_id: 'sub1',
              division_id: 'div1',
              session_date: '2026-12-17',
              lecture_type: 'Theory',
              rotation_seconds: 5,
              expires_at: new Date(Date.now() + 90_000).toISOString(),
              is_active: true,
              campus_snapshot: { campus_name: 'HVPM Campus', geofencing_enabled: true, radius_meters: 100 },
              subject: { id: 'sub1', code: 'BCA501', name: 'Cloud Computing' },
              division: { id: 'div1', name: 'SY BCA A' },
            },
          ],
        }),
      });
    });
    await page.route('**/api/presence/teacher/sessions/pg-live-t1/qr', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          isActive: true,
          expired: false,
          serverNowMs: Date.now(),
          slots: [{ slot: 1, token: livePgToken, validFromMs: Date.now() - 1000, validUntilMs: Date.now() + 4500 }],
        }),
      });
    });
    await page.route('**/api/presence/teacher/sessions/pg-live-t1/live', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: {
            id: 'pg-live-t1',
            subject_id: 'sub1',
            division_id: 'div1',
            session_date: '2026-12-17',
            lecture_type: 'Theory',
            rotation_seconds: 5,
            expires_at: new Date(Date.now() + 90_000).toISOString(),
            is_active: true,
            campus_snapshot: { campus_name: 'HVPM Campus', geofencing_enabled: true, radius_meters: 100 },
            subject: { id: 'sub1', code: 'BCA501', name: 'Cloud Computing' },
            division: { id: 'div1', name: 'SY BCA A' },
          },
          serverNowMs: Date.now(),
          roster: [
            { id: 's1', full_name: 'Aarav Sharma', roll_number: 'BCA01', prn_number: 'PRN202601' },
            { id: 's2', full_name: 'Neha Verma', roll_number: 'BCA02', prn_number: 'PRN202602' },
          ],
          checkins: [{ id: 'c1', student_id: 's1', verification_status: 'verified', verification_method: 'presence_guard_auto', checked_in_at: new Date().toISOString() }],
          attempts: [],
          deviceRequests: [],
        }),
      });
    });

    await page.goto('/teacher/qr-attendance');
    await expect(page.getByText(/Live Class Check-In Completion/i)).toBeVisible();
    await expect(page.getByText('1 / 2 (50%)')).toBeVisible();
    await page.getByPlaceholder(/Search live roster by student name/i).fill('PRN202602');
    await expect(page.getByText('Neha Verma')).toBeVisible();
    await expect(page.getByText('Aarav Sharma')).not.toBeVisible();

    expect(diag.pageErrors).toEqual([]);
    expect(diag.serverErrors).toEqual([]);
  });

  test('two-context regression: student standby -> teacher starts -> auto sync & manual Sync -> location + camera QR verify once -> error & close recovery', async ({ browser, baseURL }) => {
    const teacherCtx = await browser.newContext();
    const studentCtx = await browser.newContext();
    const teacherPage = await teacherCtx.newPage();
    const studentPage = await studentCtx.newPage();
    const originUrl = baseURL || 'http://127.0.0.1:4173';

    try {
      let activeSession: Record<string, unknown> | null = null;
      let endedSession: Record<string, unknown> | null = null;
      let staleRedisEmptyUntilMs = Date.now() + 60_000;
      let forceFailSyncCount = 0;
      let checkinCount = 0;
      const syncRequests: string[] = [];

      const livePgToken = 'PG1.two-ctx-rotating-qr-token-5s-window-xyz';
      const qrImgDataUrl = await QRCode.toDataURL(`${originUrl}/student/qr-checkin?pg=${livePgToken}`, {
        width: 280,
        margin: 2,
      });

      await studentPage.addInitScript((imgUrl: string) => {
        const img = new Image();
        img.src = imgUrl;
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 320;
        const ctx = canvas.getContext('2d');
        const draw = () => {
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, 320, 320);
            if (img.complete) ctx.drawImage(img, 20, 20, 280, 280);
          }
        };
        img.onload = draw;
        window.setInterval(draw, 100);

        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: { getUserMedia: async () => canvas.captureStream(10) },
        });
        Object.defineProperty(navigator, 'geolocation', {
          configurable: true,
          value: {
            getCurrentPosition: (cb: (pos: unknown) => void) =>
              cb({ coords: { latitude: 20.93742, longitude: 77.77961, accuracy: 11 }, timestamp: Date.now() }),
          },
        });
      }, qrImgDataUrl);

      await studentPage.route('**/*tile.openstreetmap.org/**', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
            'base64'
          ),
        });
      });

      await mockAuthenticatedRole(teacherPage, 'teacher');
      await mockAuthenticatedRole(studentPage, 'student');

      await studentPage.route('**/api/presence/student/active*', async (route) => {
        const url = route.request().url();
        syncRequests.push(url);
        if (forceFailSyncCount > 0) {
          forceFailSyncCount -= 1;
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Temporary database timeout during sync.' }),
          });
          return;
        }
        const isManualBypass = url.includes('sync=1');
        const returnedActive = !isManualBypass && Date.now() < staleRedisEmptyUntilMs ? null : activeSession;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            presenceGuardEnabled: true,
            serverNowMs: Date.now(),
            activeSession: returnedActive,
            recentlyEndedSession: returnedActive ? null : endedSession,
            myCheckin: checkinCount > 0 ? { id: 'chk-two-1', verification_status: 'verified', verification_method: 'presence_guard_auto', checked_in_at: new Date().toISOString(), distance_meters: 3 } : null,
            deviceStatus: { state: 'approved', deviceId: 'dev-stu-pw' },
            campusPolicy: {
              enablePresenceGuard: true,
              campusName: 'Main Campus',
              geofencingEnabled: true,
              campusLatitude: 20.9374,
              campusLongitude: 77.7796,
              radiusMeters: 100,
              maxAccuracyMeters: 100,
              rotationSeconds: 5,
            },
          }),
        });
      });

      await studentPage.route('**/api/presence/student/prepare', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            attemptChallenge: 'two-ctx-challenge-1',
            serverNowMs: Date.now(),
            campusPolicy: { enablePresenceGuard: true, campusName: 'Main Campus', geofencingEnabled: true, radiusMeters: 100, maxAccuracyMeters: 100, rotationSeconds: 5 },
          }),
        });
      });

      await studentPage.route('**/api/presence/student/checkin', async (route) => {
        checkinCount += 1;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            checkinId: 'chk-two-1',
            checkedInAt: new Date().toISOString(),
            verificationStatus: 'verified',
            subjectCode: 'BCA501',
            subjectName: 'Cloud Computing',
            sessionDate: '2026-12-17',
            distanceMeters: 3,
          }),
        });
      });

      await teacherPage.route('**/api/presence/teacher/sessions/active', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, presenceGuardEnabled: true, serverNowMs: Date.now(), campusLocations: [], sessions: activeSession ? [activeSession] : [] }),
        });
      });

      await teacherPage.route('**/api/presence/teacher/sessions/start', async (route) => {
        activeSession = {
          id: 'pg-two-ctx-1',
          subject_id: 'sub1',
          division_id: 'div1',
          batch_id: null,
          session_date: '2026-12-17',
          lecture_type: 'Theory',
          started_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 120_000).toISOString(),
          rotation_seconds: 5,
          is_active: true,
          campus_snapshot: { campus_name: 'Main Campus', geofencing_enabled: true, radius_meters: 100 },
          subject: { id: 'sub1', code: 'BCA501', name: 'Cloud Computing' },
          division: { id: 'div1', name: 'SY BCA A' },
          teacher: { id: 'teach-e2e-1', profile: { full_name: 'Prof. Kulkarni' } },
          time_slot: { id: 'slot-1', label: '11:15 - 12:15' },
        };
        staleRedisEmptyUntilMs = 0;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            session: activeSession,
            serverNowMs: Date.now(),
            slots: [{ slot: 1, token: livePgToken, validFromMs: Date.now() - 1000, validUntilMs: Date.now() + 4500 }],
          }),
        });
      });

      await teacherPage.route('**/api/presence/teacher/sessions/pg-two-ctx-1/qr', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ isActive: true, expired: false, serverNowMs: Date.now(), slots: [{ slot: 1, token: livePgToken, validFromMs: Date.now() - 1000, validUntilMs: Date.now() + 4500 }] }),
        });
      });

      await teacherPage.route('**/api/presence/teacher/sessions/pg-two-ctx-1/live', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ session: activeSession, serverNowMs: Date.now(), roster: [], checkins: [], attempts: [], deviceRequests: [] }),
        });
      });

      // 1-3: Student opens QR Check-In page before teacher starts -> sees Waiting for teacher standby
      await teacherPage.goto('/teacher/qr-attendance');
      await studentPage.goto('/student/qr-checkin');
      await expect(studentPage.getByText('Waiting for teacher')).toBeVisible();
      await expect(studentPage.getByText(/Live Classroom Attendance Standby/i)).toBeVisible();

      // Verify explicit connection error + Retry Sync recovery (fail both initial try & 350ms transient retry)
      forceFailSyncCount = 2;
      await studentPage.getByRole('button', { name: /^Sync$/i }).click();
      await expect(studentPage.getByText(/Synchronization Error/i)).toBeVisible();
      await studentPage.getByRole('button', { name: /Retry Sync/i }).click();
      await expect(studentPage.getByText(/Synchronization Error/i)).not.toBeVisible();

      // 4-5: Teacher starts attendance in independent context -> student receives live session automatically on resume/poll
      const selectLocs = teacherPage.locator('select');
      await selectLocs.nth(0).selectOption({ index: 1 });
      await selectLocs.nth(1).selectOption({ index: 1 });
      await teacherPage.getByRole('button', { name: /Start Live Attendance/i }).click();
      await expect(teacherPage.getByAltText(/PresenceGuard 5-Second Rotating QR Code/i)).toBeVisible();

      await studentPage.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(studentPage.getByText('Live attendance available')).toBeVisible({ timeout: 9_000 });
      await expect(studentPage.getByText(/BCA501 — Cloud Computing/i).first()).toBeVisible();

      // 6: Manual Sync bypasses cache cleanly and shows last-synced timestamp + live Campus Boundary map
      await studentPage.getByRole('button', { name: /^Sync$/i }).click();
      await expect(studentPage.getByText(/Last synced:/i)).toBeVisible();
      await expect(studentPage.getByTestId('student-presence-map')).toBeVisible({ timeout: 10_000 });
      await studentPage.getByRole('button', { name: /Show Where I Am/i }).click();
      await expect(studentPage.getByText(/Inside Main Campus zone/i)).toBeVisible();
      expect(syncRequests.some((u) => u.includes('sync=1'))).toBe(true);

      // 7-10: Student verifies location -> opens camera -> decodes QR -> commits exactly once
      await studentPage.getByRole('button', { name: /Verify Campus & Scan QR/i }).click();
      await expect(studentPage.getByText(/Attendance Verified for BCA501/i)).toBeVisible({ timeout: 10_000 });
      expect(checkinCount).toBe(1);

      // Teacher closes session -> student sees Session closed state on next sync
      activeSession = null;
      endedSession = { id: 'pg-two-ctx-1', subjectCode: 'BCA501', subjectName: 'Cloud Computing', expiresAt: new Date().toISOString(), closedByTeacher: true };
      await studentPage.getByRole('button', { name: /^Sync$/i }).click();
      await expect(studentPage.getByText('Session closed')).toBeVisible();
    } finally {
      await teacherCtx.close();
      await studentCtx.close();
    }
  });
});
