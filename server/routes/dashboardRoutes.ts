import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerConfig, getServerDb } from '../lib/env';
import { HttpError, sendJson } from '../lib/http';
import { getApiPerformanceSummary } from '../lib/perf';
import {
  buildCacheKey,
  CACHE_TTL,
  getInstitutionSettingsWithRedis,
  getTimetableEpoch,
  pingRedisHealth,
  redisCacheGetOrSet,
} from '../lib/redis';
import { getBrevoQuotaStats } from '../services/brevo';
import { getSessionFromRequest, isAdminMfaSatisfied } from '../services/sessions';

function getTodayInKolkataServer(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function getDowInKolkataServer(): number {
  const dayStr = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date());
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[dayStr] ?? 1;
}

function calcPct(attended: number, total: number): number {
  if (total <= 0) return 0;
  return Number(((attended / total) * 100).toFixed(1));
}

export async function handleDashboardRoute(
  subPath: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  if (req.method !== 'GET') return false;

  const cfg = getServerConfig();
  if (!cfg.statusReport.supabaseConfigured) {
    return sendJson(res, 503, { error: 'Server database configuration missing.' }), true;
  }

  // Strictly authorize user session and active status BEFORE touching any Redis cache
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== 'active') {
    return sendJson(res, 401, { error: 'Active authenticated session required.' }), true;
  }

  const db = getServerDb();
  const instId = 'default';
  const today = getTodayInKolkataServer();
  const dow = getDowInKolkataServer();
  const fenceKey = buildCacheKey(instId, 'fence', 'attendance');

  // 1. GET /api/dashboard/admin/overview (Redis TTL: 30s)
  if (subPath === '/admin/overview') {
    if (session.role !== 'admin') {
      return sendJson(res, 403, { error: 'Administrator privileges required.' }), true;
    }
    if (!(await isAdminMfaSatisfied(session))) {
      return sendJson(res, 403, { error: 'Administrator MFA (AAL2) enrollment and verification required.' }), true;
    }

    const cacheKey = buildCacheKey(instId, 'admin', 'overview');
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.DASHBOARD_SUMMARY,
      fenceKey,
      fetcher: async () => {
        const todayStartIso = `${today}T00:00:00+05:30`;
        const nowIso = new Date().toISOString();

        const [
          rpcResult,
          settingsRow,
          liveSessRes,
          liveCheckinsRes,
          liveExRes,
          devReqPendRes,
          camCountRes,
          shortageRecRes,
        ] = await Promise.all([
          db.rpc('get_admin_dashboard_overview', { p_today: today, p_dow: dow }),
          getInstitutionSettingsWithRedis(),
          db
            .from('qr_attendance_tokens')
            .select('id', { count: 'exact', head: true })
            .eq('session_mode', 'presence_guard')
            .eq('is_active', true)
            .is('finalized_session_id', null)
            .gt('expires_at', nowIso),
          db
            .from('qr_checkins')
            .select('id', { count: 'exact', head: true })
            .in('verification_status', ['verified', 'assisted_verified'])
            .gte('checked_in_at', todayStartIso),
          db
            .from('qr_checkins')
            .select('id', { count: 'exact', head: true })
            .in('verification_status', ['pending_teacher', 'rejected'])
            .gte('checked_in_at', todayStartIso),
          db
            .from('attendance_device_requests')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'pending'),
          db.from('campus_locations').select('id', { count: 'exact', head: true }).eq('is_active', true),
          db.from('attendance_records').select('student_id, status').limit(2000),
        ]);

        const minPct = Number(settingsRow?.min_attendance_percentage ?? 75);
        const byStudent = new Map<string, { attended: number; total: number }>();
        for (const r of (shortageRecRes.data ?? []) as Array<{ student_id: string; status: string }>) {
          const cur = byStudent.get(r.student_id) ?? { attended: 0, total: 0 };
          cur.total += 1;
          if (['present', 'late', 'approved_leave'].includes(r.status)) cur.attended += 1;
          byStudent.set(r.student_id, cur);
        }
        let shortageStudentsCount = 0;
        for (const v of byStudent.values()) {
          if (v.total > 0 && calcPct(v.attended, v.total) < minPct) {
            shortageStudentsCount += 1;
          }
        }

        const missionStats = {
          activeLiveSessionsCount: liveSessRes.count ?? 0,
          liveCheckinsTodayCount: liveCheckinsRes.count ?? 0,
          liveExceptionsCount: (liveExRes.count ?? 0) + (devReqPendRes.count ?? 0),
          shortageStudentsCount,
        };
        const campusGeofenceStatus = {
          geofencingEnabled: Boolean(settingsRow?.geofencing_enabled),
          enablePresenceGuard: settingsRow?.enable_presence_guard !== false,
          campusName: String(settingsRow?.campus_name ?? 'Main Campus'),
          radiusMeters: Number(settingsRow?.campus_radius_meters ?? 100),
          maxAccuracyMeters: Number(settingsRow?.max_location_accuracy_meters ?? 100),
          campusLocationsCount: camCountRes.count ?? 0,
          coordinatesConfigured:
            typeof settingsRow?.campus_latitude === 'number' && typeof settingsRow?.campus_longitude === 'number',
        };

        if (!rpcResult.error && rpcResult.data) {
          const payload = rpcResult.data as {
            stats?: Record<string, unknown>;
            trendData?: unknown;
            logs?: Array<Record<string, unknown>>;
          };
          const normalizedLogs = Array.isArray(payload.logs)
            ? payload.logs.map((l) => ({ ...l, actor_role: l.actor_role ?? 'system' }))
            : [];
          return {
            ok: true,
            source: 'rpc',
            ...payload,
            stats: { ...(payload.stats ?? {}), ...missionStats },
            campusGeofenceStatus,
            logs: normalizedLogs,
          };
        }

        const [
          stAll,
          stPend,
          tAll,
          tPend,
          invPend,
          deptRes,
          coursesRes,
          divRes,
          subRes,
          ttTodayRes,
          sessRes,
          todayRecRes,
          corrRes,
          leavesRes,
          finesRes,
          recentRecRes,
          logsRes,
        ] = await Promise.all([
          db.from('students').select('id', { count: 'exact', head: true }),
          db.from('students').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending'),
          db.from('teachers').select('id', { count: 'exact', head: true }),
          db.from('teachers').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
          db.from('teacher_invitations').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
          db.from('departments').select('id', { count: 'exact', head: true }),
          db.from('courses').select('id', { count: 'exact', head: true }),
          db.from('divisions').select('id', { count: 'exact', head: true }),
          db.from('subjects').select('id', { count: 'exact', head: true }),
          db.from('timetable_entries').select('id', { count: 'exact', head: true }).eq('day_of_week', dow).neq('status', 'cancelled'),
          db.from('attendance_sessions').select('id').eq('session_date', today),
          db.from('attendance_records').select('status, session:attendance_sessions!inner(session_date)').eq('session.session_date', today),
          db.from('attendance_corrections').select('id', { count: 'exact', head: true }).in('approval_status', ['pending', 'under_review']),
          db.from('leave_applications').select('id', { count: 'exact', head: true }).in('status', ['pending', 'under_review']),
          db.from('fine_assessments').select('assessed_amount, waived_amount, status'),
          db.from('attendance_records').select('status, session:attendance_sessions!inner(session_date)').order('marked_at', { ascending: false }).limit(300),
          db.from('activity_logs').select('*, actor:profiles(full_name, email)').order('created_at', { ascending: false }).limit(8),
        ]);

        const todayMarks = (todayRecRes.data as Array<{ status: string }> | null) ?? [];
        if (stAll.error && deptRes.error && subRes.error) {
          throw new HttpError(503, `Database temporarily unavailable: ${stAll.error.message}`);
        }
        const attendedToday = todayMarks.filter((r) => ['present', 'late', 'approved_leave'].includes(r.status)).length;
        const conductedToday = (sessRes.data ?? []).length;
        const scheduledToday = ttTodayRes.count ?? 0;

        const fineRows = (finesRes.data as Array<{ assessed_amount: number; waived_amount: number; status: string }> | null) ?? [];
        const totalAssessedFines = fineRows
          .filter((f) => !['disputed', 'estimated', 'rejected'].includes(f.status))
          .reduce((sum, f) => sum + Math.max(0, Number(f.assessed_amount) - Number(f.waived_amount)), 0);

        const byDay = new Map<string, { attended: number; total: number }>();
        ((recentRecRes.data as Array<{ status: string; session: { session_date: string } | null }> | null) ?? []).forEach((r) => {
          const dt = r.session?.session_date;
          if (!dt) return;
          const cur = byDay.get(dt) ?? { attended: 0, total: 0 };
          cur.total += 1;
          if (['present', 'late', 'approved_leave'].includes(r.status)) cur.attended += 1;
          byDay.set(dt, cur);
        });

        const trendData = [...byDay.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .slice(-10)
          .map(([dt, v]) => ({ day: dt.slice(5), rate: calcPct(v.attended, v.total) }));

        return {
          ok: true,
          source: 'fallback',
          stats: {
            totalStudents: stAll.count ?? 0,
            pendingStudents: stPend.count ?? 0,
            totalTeachers: tAll.count ?? 0,
            pendingTeachersAndInvites: (tPend.count ?? 0) + (invPend.count ?? 0),
            activeDepartments: deptRes.count ?? 0,
            activeCourses: coursesRes.count ?? 0,
            activeClasses: divRes.count ?? 0,
            totalSubjects: subRes.count ?? 0,
            todaySessions: conductedToday,
            pendingTodaySubmissions: Math.max(0, scheduledToday - conductedToday),
            todayAttendancePct: calcPct(attendedToday, todayMarks.length),
            pendingCorrections: corrRes.count ?? 0,
            pendingLeaves: leavesRes.count ?? 0,
            totalAssessedFines,
            ...missionStats,
          },
          campusGeofenceStatus,
          trendData,
          logs: (logsRes.data ?? []).map((l: Record<string, unknown>) => ({ ...l, actor_role: l.actor_role ?? 'system' })),
        };
      },
    });

    sendJson(res, 200, { ...data, cache: cacheStatus }, { 'X-Cache': cacheStatus.toUpperCase() });
    return true;
  }

  // 2. GET /api/dashboard/teacher/overview (Redis TTL: 30s)
  if (subPath === '/teacher/overview') {
    if (session.role !== 'teacher') {
      return sendJson(res, 403, { error: 'Teacher privileges required.' }), true;
    }

    let resolvedTeacherId = session.teacherId;
    if (resolvedTeacherId === undefined) {
      const { data: teacherRow } = await db
        .from('teachers')
        .select('id')
        .eq('profile_id', session.userId)
        .eq('approval_status', 'approved')
        .eq('is_active', true)
        .maybeSingle();
      resolvedTeacherId = teacherRow?.id ?? null;
    }

    if (!resolvedTeacherId) {
      return sendJson(res, 403, { error: 'Verified active teacher record required.' }), true;
    }

    const cacheKey = buildCacheKey(instId, 'teacher', resolvedTeacherId, 'overview');
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.DASHBOARD_SUMMARY,
      fenceKey,
      fetcher: async () => {
        const nowIso = new Date().toISOString();
        const [rpcRes, liveRes, leavesRes, devReqRes] = await Promise.all([
          db.rpc('get_teacher_dashboard_overview', {
            p_teacher_id: resolvedTeacherId,
            p_today: today,
            p_dow: dow,
          }),
          db
            .from('qr_attendance_tokens')
            .select('id, expires_at, subject:subjects(code, name), division:divisions(name)')
            .eq('teacher_id', resolvedTeacherId)
            .eq('session_mode', 'presence_guard')
            .eq('is_active', true)
            .is('finalized_session_id', null)
            .gt('expires_at', nowIso)
            .order('created_at', { ascending: false })
            .limit(3),
          db.from('leave_applications').select('id', { count: 'exact', head: true }).in('status', ['pending', 'under_review']),
          db.from('attendance_device_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        ]);

        const opsExtra = {
          activeLiveSessions: liveRes.data ?? [],
          pendingLeavesCount: leavesRes.count ?? 0,
          pendingDeviceRequestsCount: devReqRes.count ?? 0,
        };

        if (!rpcRes.error && rpcRes.data) {
          return { ok: true, source: 'rpc', ...(rpcRes.data as Record<string, unknown>), ...opsExtra };
        }

        const [assignRes, ttRes, sessTodayRes, sessRecentRes, draftRes, corrRes] = await Promise.all([
          db
            .from('teacher_subject_assignments')
            .select('*, subject:subjects(*), division:divisions(*, semester:semesters(*, course:courses(*)))')
            .eq('teacher_id', resolvedTeacherId),
          db
            .from('timetable_entries')
            .select('*, subject:subjects(*), division:divisions(*, semester:semesters(*, course:courses(*))), time_slot:time_slots(*)')
            .eq('teacher_id', resolvedTeacherId)
            .eq('day_of_week', dow),
          db.from('attendance_sessions').select('*').eq('teacher_id', resolvedTeacherId).eq('session_date', today),
          db
            .from('attendance_sessions')
            .select('*, subject:subjects(code, name), division:divisions(name)')
            .eq('teacher_id', resolvedTeacherId)
            .order('session_date', { ascending: false })
            .limit(7),
          db
            .from('attendance_drafts')
            .select('*, subject:subjects(code, name), division:divisions(name), time_slot:time_slots(label)')
            .eq('teacher_id', resolvedTeacherId)
            .order('updated_at', { ascending: false }),
          db
            .from('attendance_corrections')
            .select('id', { count: 'exact', head: true })
            .eq('teacher_id', resolvedTeacherId)
            .in('approval_status', ['pending', 'under_review']),
        ]);

        const sortedLectures = ((ttRes.data as Array<{ time_slot?: { sort_order?: number } }> | null) ?? []).sort(
          (a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)
        );
        if (assignRes.error && ttRes.error && sessRecentRes.error) {
          throw new HttpError(503, `Database temporarily unavailable: ${assignRes.error.message}`);
        }

        return {
          ok: true,
          source: 'fallback',
          assignments: assignRes.data ?? [],
          todayLectures: sortedLectures,
          todaySessions: sessTodayRes.data ?? [],
          recentSessions: sessRecentRes.data ?? [],
          drafts: draftRes.data ?? [],
          pendingCorrections: corrRes.count ?? 0,
          ...opsExtra,
        };
      },
    });

    sendJson(res, 200, { ...data, cache: cacheStatus }, { 'X-Cache': cacheStatus.toUpperCase() });
    return true;
  }

  // 3. GET /api/dashboard/student/overview (Redis TTL: 30s)
  if (subPath === '/student/overview') {
    if (session.role !== 'student') {
      return sendJson(res, 403, { error: 'Student privileges required.' }), true;
    }

    let studentRow: {
      id: string;
      division_id?: string | null;
      academic_year_id?: string | null;
      semester_id?: string | null;
      course_id?: string | null;
    } | null = null;

    if (session.studentId !== undefined) {
      studentRow = session.studentId
        ? {
            id: session.studentId,
            division_id: session.studentDivisionId,
            academic_year_id: session.studentAcademicYearId,
            semester_id: session.studentSemesterId,
            course_id: session.studentCourseId,
          }
        : null;
    } else {
      const { data: fetchedStudent } = await db
        .from('students')
        .select('id, division_id, academic_year_id, semester_id, course_id')
        .eq('profile_id', session.userId)
        .eq('verification_status', 'verified')
        .eq('is_active', true)
        .maybeSingle();
      studentRow = fetchedStudent;
    }

    if (!studentRow) {
      return sendJson(res, 403, { error: 'Verified active student record required.' }), true;
    }

    const cacheKey = buildCacheKey(instId, 'student', studentRow.id, 'overview');
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.DASHBOARD_SUMMARY,
      fenceKey,
      fetcher: async () => {
        const nowIso = new Date().toISOString();
        const [rpcRes, notifRes, devRes] = await Promise.all([
          db.rpc('get_student_dashboard_overview', {
            p_student_id: studentRow.id,
            p_today: today,
            p_dow: dow,
          }),
          db
            .from('notifications')
            .select('id, title, message, category, link, is_read, created_at')
            .eq('user_id', session.userId)
            .order('created_at', { ascending: false })
            .limit(4),
          db
            .from('trusted_devices')
            .select('id, is_attendance_approved, attendance_device_revoked_at')
            .eq('user_id', session.userId)
            .eq('is_trusted', true)
            .is('revoked_at', null)
            .gt('expires_at', nowIso),
        ]);

        const activeDevs = (devRes.data ?? []) as Array<{
          id: string;
          is_attendance_approved?: boolean | null;
          attendance_device_revoked_at?: string | null;
        }>;
        const studentExtras = {
          recentNotifications: notifRes.data ?? [],
          deviceSecuritySummary: {
            trustedLoginCount: activeDevs.length,
            approvedAttendanceCount: activeDevs.filter(
              (d) => d.is_attendance_approved && !d.attendance_device_revoked_at
            ).length,
          },
        };

        if (!rpcRes.error && rpcRes.data) {
          return { ok: true, source: 'rpc', ...(rpcRes.data as Record<string, unknown>), ...studentExtras };
        }

        const [statsRes, recRes, ttRes, calRes, annRes] = await Promise.all([
          db.rpc('get_student_subject_stats', { p_student_id: studentRow.id }),
          db
            .from('attendance_records')
            .select(
              'id, session_id, student_id, status, remarks, marked_at, session:attendance_sessions(session_date, lecture_type, subject_id, subject:subjects(code, name), time_slot:time_slots(start_time, end_time), teacher:teachers(profile:profiles!teachers_profile_id_fkey(full_name)))'
            )
            .eq('student_id', studentRow.id)
            .order('marked_at', { ascending: false })
            .limit(200),
          db
            .from('timetable_entries')
            .select('*, subject:subjects(id, code, name), time_slot:time_slots(*), teacher:teachers(profile:profiles!teachers_profile_id_fkey(full_name))')
            .eq('division_id', studentRow.division_id ?? '')
            .eq('day_of_week', dow)
            .neq('status', 'cancelled'),
          db
            .from('academic_calendar')
            .select('*')
            .eq('academic_year_id', studentRow.academic_year_id ?? '')
            .gte('event_date', today)
            .order('event_date')
            .limit(4),
          db.from('announcements').select('*').order('publish_at', { ascending: false }).limit(5),
        ]);

        type RecRow = {
          id: string;
          status: string;
          marked_at: string;
          session?: { session_date?: string; lecture_type?: string } | null;
        };
        if (statsRes.error && recRes.error && ttRes.error) {
          throw new HttpError(503, `Database temporarily unavailable: ${statsRes.error.message}`);
        }
        const allRecs = (recRes.data as RecRow[] | null) ?? [];
        const theoryList = allRecs.filter((r) => r.session?.lecture_type === 'Theory' || r.session?.lecture_type === 'Tutorial');
        const practicalList = allRecs.filter((r) => r.session?.lecture_type === 'Practical');

        const announcements = ((annRes.data as Array<Record<string, unknown>> | null) ?? []).filter(
          (a) =>
            (!a.expires_at || String(a.expires_at) > nowIso) &&
            (a.target_scope === 'all' ||
              a.target_scope === 'students' ||
              a.target_division_id === studentRow.division_id ||
              a.target_semester_id === studentRow.semester_id ||
              a.target_course_id === studentRow.course_id)
        );

        const sortedLectures = ((ttRes.data as Array<{ time_slot?: { sort_order?: number } }> | null) ?? []).sort(
          (a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)
        );

        return {
          ok: true,
          source: 'fallback',
          subjectStats: statsRes.data ?? [],
          typeBreakdown: {
            theoryTotal: theoryList.length,
            theoryAttended: theoryList.filter((r) => ['present', 'late', 'approved_leave'].includes(r.status)).length,
            practicalTotal: practicalList.length,
            practicalAttended: practicalList.filter((r) => ['present', 'late', 'approved_leave'].includes(r.status)).length,
          },
          todayLectures: sortedLectures,
          calendarEvents: calRes.data ?? [],
          announcements,
          recentRecords: allRecs.slice(0, 15),
          compactRecords: allRecs.map((r) => ({
            id: r.id,
            status: r.status,
            marked_at: r.marked_at,
            session: r.session ? { session_date: r.session.session_date, lecture_type: r.session.lecture_type } : null,
          })),
          ...studentExtras,
        };
      },
    });

    sendJson(res, 200, { ...data, cache: cacheStatus }, { 'X-Cache': cacheStatus.toUpperCase() });
    return true;
  }

  // 4. GET /api/dashboard/student/subjects (Redis TTL: 60s)
  if (subPath === '/student/subjects') {
    if (session.role !== 'student') {
      return sendJson(res, 403, { error: 'Student privileges required.' }), true;
    }
    let resolvedStudentId = session.studentId;
    if (resolvedStudentId === undefined) {
      const { data: studentRow } = await db
        .from('students')
        .select('id')
        .eq('profile_id', session.userId)
        .eq('verification_status', 'verified')
        .eq('is_active', true)
        .maybeSingle();
      resolvedStudentId = studentRow?.id ?? null;
    }

    if (!resolvedStudentId) {
      return sendJson(res, 403, { error: 'Verified active student record required.' }), true;
    }

    const cacheKey = buildCacheKey(instId, 'student', resolvedStudentId, 'subjects');
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.SUBJECT_ATTENDANCE,
      fenceKey,
      fetcher: async () => {
        const { data: statsData, error } = await db.rpc('get_student_subject_stats', {
          p_student_id: resolvedStudentId,
        });
        if (error) throw new Error(error.message);
        return { ok: true, subjects: statsData ?? [] };
      },
    });

    sendJson(res, 200, { ...data, cache: cacheStatus }, { 'X-Cache': cacheStatus.toUpperCase() });
    return true;
  }

  // 5. GET /api/dashboard/timetable (Redis TTL: 300s weekly schedule + 30s fenced today sessions)
  if (subPath === '/timetable') {
    let scopeKey: string = session.role;
    let scopeId = session.userId;
    let teacherId: string | null = null;
    let studentDivisionId: string | null = null;

    if (session.role === 'teacher') {
      if (session.teacherId !== undefined) {
        teacherId = session.teacherId;
      } else {
        const { data: tRow } = await db.from('teachers').select('id').eq('profile_id', session.userId).maybeSingle();
        teacherId = tRow?.id ?? null;
      }
      if (!teacherId) return sendJson(res, 403, { error: 'Teacher profile not found.' }), true;
      scopeId = teacherId;
    } else if (session.role === 'student') {
      if (session.studentDivisionId !== undefined) {
        studentDivisionId = session.studentDivisionId;
      } else {
        const { data: sRow } = await db.from('students').select('division_id').eq('profile_id', session.userId).maybeSingle();
        studentDivisionId = sRow?.division_id ?? null;
      }
      if (!studentDivisionId) return sendJson(res, 403, { error: 'Student profile not found.' }), true;
      scopeKey = 'student_div';
      scopeId = studentDivisionId;
    } else if (session.role === 'admin') {
      if (!(await isAdminMfaSatisfied(session))) {
        return sendJson(res, 403, { error: 'Administrator MFA (AAL2) enrollment and verification required.' }), true;
      }
      scopeKey = 'admin';
      scopeId = 'all';
    } else {
      return sendJson(res, 403, { error: 'Unsupported role for timetable endpoint.' }), true;
    }

    const ttEpoch = await getTimetableEpoch(instId);
    const cacheKey = buildCacheKey(instId, 'timetable', `v${ttEpoch}`, scopeKey, scopeId);
    const todaySessKey = buildCacheKey(instId, 'sessions', 'today', today);

    const [{ data: cachedSchedule, cacheStatus }, { data: todaySessions }] = await Promise.all([
      redisCacheGetOrSet({
        key: cacheKey,
        ttlSeconds: CACHE_TTL.TIMETABLE,
        fetcher: async () => {
          const [tsRes, divRes, batchRes, subRes, tRes, entriesRes] = await Promise.all([
            db.from('time_slots').select('*').eq('is_active', true).order('sort_order'),
            db.from('divisions').select('*, semester:semesters(name, course:courses(code))').order('name'),
            db.from('batches').select('*').order('name'),
            db.from('subjects').select('*').order('code'),
            db.from('teachers').select('*, profile:profiles!teachers_profile_id_fkey(full_name)').eq('approval_status', 'approved'),
            (() => {
              let q = db
                .from('timetable_entries')
                .select(
                  '*, batch:batches(id, name), subject:subjects(code, name), division:divisions(id, name, semester:semesters(id, course_id, academic_year_id, name, course:courses(code))), teacher:teachers!timetable_entries_teacher_id_fkey(id, profile:profiles!teachers_profile_id_fkey(full_name)), substitute_teacher:teachers!timetable_entries_substitute_teacher_id_fkey(id, profile:profiles!teachers_profile_id_fkey(full_name)), time_slot:time_slots(*)'
                );
              if (teacherId) {
                q = q.or(`teacher_id.eq.${teacherId},substitute_teacher_id.eq.${teacherId}`);
              } else if (studentDivisionId) {
                q = q.eq('division_id', studentDivisionId);
              }
              return q;
            })(),
          ]);
          if (tsRes.error && subRes.error && entriesRes.error) {
          throw new HttpError(503, `Database temporarily unavailable: ${tsRes.error.message}`);
        }
        return {
            timeSlots: tsRes.data ?? [],
            divisions: divRes.data ?? [],
            batches: batchRes.data ?? [],
            subjects: subRes.data ?? [],
            teachers: tRes.data ?? [],
            entries: entriesRes.data ?? [],
          };
        },
      }),
      redisCacheGetOrSet({
        key: todaySessKey,
        ttlSeconds: CACHE_TTL.DASHBOARD_SUMMARY,
        fenceKey,
        fetcher: async () => {
          const { data, error } = await db.from('attendance_sessions').select('*').eq('session_date', today);
          if (error) throw new HttpError(503, `Database temporarily unavailable: ${error.message}`);
          return data ?? [];
        },
      }),
    ]);

    sendJson(
      res,
      200,
      {
        ok: true,
        cache: cacheStatus,
        ...cachedSchedule,
        todaySessions: todaySessions ?? [],
      },
      { 'X-Cache': cacheStatus.toUpperCase() }
    );
    return true;
  }

  // 6. GET /api/dashboard/notifications/unread (Redis TTL: 15s)
  if (subPath === '/notifications/unread') {
    const cacheKey = buildCacheKey(instId, 'notif', 'unread', session.userId);
    const { data, cacheStatus } = await redisCacheGetOrSet({
      key: cacheKey,
      ttlSeconds: CACHE_TTL.NOTIFICATION_COUNT,
      fetcher: async () => {
        const [{ count, error }, itemsRes] = await Promise.all([
          db
            .from('notifications')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', session.userId)
            .eq('is_read', false),
          db
            .from('notifications')
            .select('id, title, message, category, link, is_read, created_at')
            .eq('user_id', session.userId)
            .order('created_at', { ascending: false })
            .limit(4),
        ]);
        if (error) throw new HttpError(503, `Database temporarily unavailable: ${error.message}`);
        return { count: count ?? 0, items: itemsRes.data ?? [] };
      },
    });
    sendJson(
      res,
      200,
      { ok: true, count: data.count, items: data.items ?? [], cache: cacheStatus },
      { 'X-Cache': cacheStatus.toUpperCase() }
    );
    return true;
  }

  // 7. GET /api/dashboard/system-health (Admin-only live Redis + DB + Brevo + API health diagnostics)
  if (subPath === '/system-health') {
    if (session.role !== 'admin') {
      return sendJson(res, 403, { error: 'Administrator privileges required.' }), true;
    }
    if (!(await isAdminMfaSatisfied(session))) {
      return sendJson(res, 403, { error: 'Administrator MFA (AAL2) enrollment and verification required.' }), true;
    }
    const dbStart = performance.now();
    const [
      redisHealth,
      dbHealthRes,
      activeSessRes,
      quota,
      settingsRes,
      outboxPendingRes,
      outboxFailedRes,
      outboxDeadRes,
      outboxSentRes,
      jobsCompletedRes,
      jobsFailedRes,
      recentJobErrorsRes,
      maintLatestRes,
      pushTokensRes,
      secErrorsRes,
    ] = await Promise.all([
      pingRedisHealth(),
      db.from('institution_settings').select('id').limit(1).maybeSingle(),
      db
        .from('auth_sessions')
        .select('id', { count: 'exact', head: true })
        .is('revoked_at', null)
        .gt('idle_expires_at', new Date().toISOString()),
      getBrevoQuotaStats(),
      db.from('institution_settings').select('daily_email_budget').limit(1).maybeSingle(),
      db.from('notification_outbox').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      db.from('notification_outbox').select('id', { count: 'exact', head: true }).eq('status', 'failed'),
      db.from('notification_outbox').select('id', { count: 'exact', head: true }).eq('status', 'dead_letter'),
      db.from('notification_outbox').select('id', { count: 'exact', head: true }).eq('status', 'sent'),
      db.from('background_job_executions').select('id', { count: 'exact', head: true }).eq('status', 'completed'),
      db.from('background_job_executions').select('id', { count: 'exact', head: true }).in('status', ['failed', 'dead_letter']),
      db
        .from('background_job_executions')
        .select('id, job_type, status, error_message, created_at')
        .in('status', ['failed', 'dead_letter'])
        .order('created_at', { ascending: false })
        .limit(8),
      db
        .from('system_maintenance_runs')
        .select('*')
        .eq('run_type', 'daily_maintenance')
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      db.from('push_device_tokens').select('id', { count: 'exact', head: true }).eq('is_active', true),
      db
        .from('security_audit_logs')
        .select('id, event_type, severity, created_at')
        .in('severity', ['high', 'critical'])
        .order('created_at', { ascending: false })
        .limit(6),
    ]);
    const dbPingMs = Number((performance.now() - dbStart).toFixed(1));
    const apiPerf = getApiPerformanceSummary();
    const totalApiReqs = apiPerf.routes.reduce((s, r) => s + r.count, 0);
    const totalApiErrors = apiPerf.routes.reduce((s, r) => s + r.errorCount, 0);

    // Free-tier reference thresholds (Upstash Redis 10,000/day free plan, Brevo 300/day, QStash 500/day)
    const dailyRedisLimitRef = 10_000;
    const estCommandsToday = redisHealth.telemetry.commandsEstimated;
    const redisPct = Math.min(100, Number(((estCommandsToday / dailyRedisLimitRef) * 100).toFixed(1)));
    const brevoBudget = Number(settingsRes.data?.daily_email_budget ?? quota.budget ?? 300);
    const sentToday = quota.attemptedToday;
    const brevoPct = brevoBudget > 0 ? Math.min(100, Number(((sentToday / brevoBudget) * 100).toFixed(1))) : 0;

    const warnings: Array<{ level: 'warning' | 'critical'; source: string; message: string }> = [];
    const addThresholdWarning = (source: string, pct: number, current: number, limit: number) => {
      if (pct >= 95) {
        warnings.push({ level: 'critical', source, message: `${source} at ${pct}% (${current}/${limit}) — exceeds 95% critical threshold.` });
      } else if (pct >= 85) {
        warnings.push({ level: 'warning', source, message: `${source} at ${pct}% (${current}/${limit}) — exceeds 85% high threshold.` });
      } else if (pct >= 70) {
        warnings.push({ level: 'warning', source, message: `${source} at ${pct}% (${current}/${limit}) — exceeds 70% advisory threshold.` });
      }
    };
    addThresholdWarning('Brevo Daily Email Quota', brevoPct, sentToday, brevoBudget);
    addThresholdWarning('Redis Instance Command Counter', redisPct, estCommandsToday, dailyRedisLimitRef);
    if (!redisHealth.configured || !redisHealth.connected) {
      warnings.push({
        level: 'warning',
        source: 'Upstash Redis',
        message: 'Redis unavailable or circuit open — falling back safely to PostgreSQL direct queries.',
      });
    }
    if (dbHealthRes.error) {
      warnings.push({
        level: 'critical',
        source: 'Supabase PostgreSQL',
        message: `Database connectivity error: ${dbHealthRes.error.message}`,
      });
    }
    const pendingJobsCount = outboxPendingRes.count ?? 0;
    const failedJobsCount = (outboxFailedRes.count ?? 0) + (outboxDeadRes.count ?? 0);
    if (failedJobsCount > 0) {
      warnings.push({
        level: 'warning',
        source: 'QStash Outbox',
        message: `${failedJobsCount} background job(s) require inspection or recovery sweep.`,
      });
    }

    sendJson(res, 200, {
      ok: true,
      checkedAt: new Date().toISOString(),
      configStatus: cfg.statusReport,
      redis: {
        ...redisHealth,
        dailyReferenceLimit: dailyRedisLimitRef,
        usagePct: redisPct,
      },
      database: {
        connected: !dbHealthRes.error,
        latencyMs: dbPingMs,
        error: dbHealthRes.error?.message ?? null,
      },
      sessions: {
        activeCount: activeSessRes.count ?? 0,
      },
      brevo: {
        ...quota,
        sentToday,
        dailyBudget: brevoBudget,
        usagePct: brevoPct,
      },
      jobs: {
        pendingOutbox: pendingJobsCount,
        failedOutbox: failedJobsCount,
        sentOutbox: outboxSentRes.count ?? 0,
        completedExecutions: jobsCompletedRes.count ?? 0,
        failedExecutions: jobsFailedRes.count ?? 0,
        activePushDevices: pushTokensRes.count ?? 0,
        qstashDailyFreeLimit: 500,
        lastMaintenance: maintLatestRes.data ?? null,
        recentJobErrors: recentJobErrorsRes.data ?? [],
        recentSecurityAlerts: secErrorsRes.data ?? [],
      },
      api: {
        ...apiPerf,
        totalRequests: totalApiReqs,
        failedRequests: totalApiErrors,
        failureRatePct: totalApiReqs > 0 ? Number(((totalApiErrors / totalApiReqs) * 100).toFixed(2)) : 0,
      },
      warnings,
    });
    return true;
  }

  // 8. GET /api/dashboard/perf (Legacy alias)
  if (subPath === '/perf') {
    if (session.role !== 'admin') {
      return sendJson(res, 403, { error: 'Administrator privileges required.' }), true;
    }
    sendJson(res, 200, { ok: true, ...getApiPerformanceSummary() });
    return true;
  }

  return false;
}
