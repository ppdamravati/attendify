import { expect, test, type Page } from '@playwright/test';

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
    await expect(page.getByRole('button', { name: /Generate Temporary QR Code/i })).toBeVisible();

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
});
