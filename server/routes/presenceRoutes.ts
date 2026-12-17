import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerConfig, getServerDb } from '../lib/env';
import {
  consumeRateLimit,
  getIpHash,
  getUserAgentLabel,
  logSecurityEvent,
  readJsonBody,
  sendJson,
} from '../lib/http';
import {
  buildCacheKey,
  CACHE_TTL,
  getInstitutionSettingsWithRedis,
  invalidateAttendanceMutationCaches,
  redisDeleteKeys,
  redisGetJson,
  redisSetJson,
} from '../lib/redis';
import {
  broadcastDivisionSessionSignal,
  buildCampusSnapshot,
  computeHaversineMeters,
  DEFAULT_APPROVED_DEVICES_LIMIT,
  DEFAULT_LIVE_SESSION_MINUTES,
  DEFAULT_QR_ROTATION_SECONDS,
  generateQrSlotBatch,
  getCachedActiveLiveSessionsByDivision,
  invalidateLiveSessionDivisionCache,
  isPresenceGuardFeatureEnabled,
  issueAttemptChallenge,
  issueDeviceBindChallenge,
  recordPresenceAttempt,
  validateCoordinates,
  verifyAttemptChallenge,
  verifyDeviceBindChallenge,
  verifyQrSlotToken,
  type CampusSecuritySnapshot,
} from '../services/presenceGuard';
import { executeSubmitAttendanceAtomic } from '../services/rpcBridge';
import { getSessionFromRequest, isAdminMfaSatisfied, verifyCsrfHeader, type ActiveSessionContext } from '../services/sessions';
import {
  inspectAndRegisterAttendanceDevice,
  inspectNativeKeystoreDeviceStatus,
  listTrustedDevicesForUser,
  registerOrInspectNativeKeystoreDevice,
  trustedDeviceCacheKey,
  verifyApprovedAttendanceDevice,
  verifyNativeKeystoreAttendanceDevice,
  verifyStudentTrustedDevice,
} from '../services/trustedDevices';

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

function sanitizeTokenForClient<T extends Record<string, unknown>>(row: T): Omit<T, 'qr_secret_salt'> {
  const clone = { ...row };
  delete clone.qr_secret_salt;
  return clone;
}

async function authorizeStaffForToken(
  session: ActiveSessionContext,
  tokenId: string
): Promise<
  | { ok: true; token: Record<string, unknown>; teacherId: string }
  | { ok: false; status: number; error: string }
> {
  const db = getServerDb();
  const { data: qr } = await db
    .from('qr_attendance_tokens')
    .select(
      '*, subject:subjects(id, code, name, lecture_type), division:divisions(id, name), time_slot:time_slots(id, label)'
    )
    .eq('id', tokenId)
    .maybeSingle();

  if (!qr) {
    return { ok: false, status: 404, error: 'Live attendance session not found.' };
  }

  if (session.role === 'admin') {
    if (!(await isAdminMfaSatisfied(session))) {
      return { ok: false, status: 403, error: 'Administrator MFA (AAL2) verification required.' };
    }
    return { ok: true, token: qr as Record<string, unknown>, teacherId: String(qr.teacher_id) };
  }

  if (session.role !== 'teacher') {
    return { ok: false, status: 403, error: 'Only assigned teachers or authorized administrators can manage live attendance.' };
  }

  const { data: teacherRow } = await db
    .from('teachers')
    .select('id, approval_status, is_active')
    .eq('profile_id', session.userId)
    .maybeSingle();

  if (!teacherRow || teacherRow.approval_status !== 'approved' || !teacherRow.is_active) {
    return { ok: false, status: 403, error: 'Active approved teacher profile required.' };
  }

  if (qr.teacher_id !== teacherRow.id) {
    return { ok: false, status: 403, error: 'You are not authorized to control another teacher’s live session.' };
  }

  return { ok: true, token: qr as Record<string, unknown>, teacherId: teacherRow.id };
}

async function resolveActiveStudent(session: ActiveSessionContext) {
  const db = getServerDb();
  const { data: st } = await db
    .from('students')
    .select('id, profile_id, full_name, roll_number, division_id, batch_id, semester_id, academic_year_id, verification_status, is_active')
    .eq('profile_id', session.userId)
    .eq('verification_status', 'verified')
    .eq('is_active', true)
    .maybeSingle();
  return st;
}

async function isStudentEligibleForToken(
  db: ReturnType<typeof getServerDb>,
  student: NonNullable<Awaited<ReturnType<typeof resolveActiveStudent>>>,
  token: Record<string, unknown>
): Promise<boolean> {
  if (token.division_id !== student.division_id) return false;
  if (token.batch_id && token.batch_id !== student.batch_id) return false;
  if (token.academic_year_id && student.academic_year_id && String(token.academic_year_id) !== String(student.academic_year_id)) {
    return false;
  }
  if (token.semester_id && student.semester_id && String(token.semester_id) !== String(student.semester_id)) {
    return false;
  }
  const subjectId = token.subject_id ? String(token.subject_id) : '';
  if (!subjectId) return true;

  const { data: myEnr } = await db
    .from('student_enrollments')
    .select('status')
    .eq('student_id', student.id)
    .eq('subject_id', subjectId)
    .eq('division_id', student.division_id)
    .maybeSingle();

  if (myEnr) {
    return myEnr.status === 'active';
  }

  const { count: explicitCount } = await db
    .from('student_enrollments')
    .select('id', { count: 'exact', head: true })
    .eq('subject_id', subjectId)
    .eq('division_id', student.division_id)
    .eq('status', 'active');

  if (typeof explicitCount === 'number' && explicitCount > 0) {
    return false;
  }
  return true;
}

function getSafeStudentPolicy(snapshot: Partial<CampusSecuritySnapshot> | Record<string, unknown> | null) {
  const snap = (snapshot ?? {}) as Record<string, unknown>;
  const rawLat = snap.latitude ?? snap.campus_latitude;
  const rawLng = snap.longitude ?? snap.campus_longitude;
  const campusLatitude = typeof rawLat === 'number' && Number.isFinite(rawLat) ? rawLat : null;
  const campusLongitude = typeof rawLng === 'number' && Number.isFinite(rawLng) ? rawLng : null;
  return {
    enablePresenceGuard: snap.enable_presence_guard !== false,
    campusName: String(snap.campus_name || 'Main Campus'),
    geofencingEnabled: Boolean(snap.geofencing_enabled),
    campusLatitude,
    campusLongitude,
    radiusMeters: Number(snap.radius_meters ?? snap.campus_radius_meters ?? 100),
    maxAccuracyMeters: Number(snap.max_accuracy_meters ?? snap.max_location_accuracy_meters ?? 100),
    rotationSeconds: Number(snap.rotation_seconds ?? DEFAULT_QR_ROTATION_SECONDS),
  };
}

export async function handlePresenceRoute(
  subPath: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const cfg = getServerConfig();
  if (!cfg.statusReport.supabaseConfigured) {
    return sendJson(res, 503, { error: 'Server database configuration missing.' }), true;
  }

  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== 'active') {
    return sendJson(res, 401, { error: 'Active authenticated session required.' }), true;
  }

  if (req.method !== 'GET' && !verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: 'Missing or invalid CSRF security header.' }), true;
  }

  const db = getServerDb();
  const ua = getUserAgentLabel(req);
  const ipHash = getIpHash(req);
  const settings = await getInstitutionSettingsWithRedis();

  // Feature-flag check (settings or env kill-switch)
  const guardEnabled = isPresenceGuardFeatureEnabled(settings);

  /* ============================================================================
   * TEACHER ENDPOINTS (/api/presence/teacher/*)
   * ============================================================================ */

  // 1. GET /api/presence/teacher/sessions/active
  if (subPath === '/teacher/sessions/active' && req.method === 'GET') {
    if (session.role !== 'teacher' && session.role !== 'admin') {
      return sendJson(res, 403, { error: 'Teacher or administrator privileges required.' }), true;
    }
    let teacherId: string | null = null;
    if (session.role === 'teacher') {
      const { data: tRow } = await db
        .from('teachers')
        .select('id, approval_status, is_active')
        .eq('profile_id', session.userId)
        .maybeSingle();
      if (!tRow || tRow.approval_status !== 'approved' || !tRow.is_active) {
        return sendJson(res, 403, { error: 'Active approved teacher profile required.' }), true;
      }
      teacherId = tRow.id;
    } else if (!(await isAdminMfaSatisfied(session))) {
      return sendJson(res, 403, { error: 'Administrator MFA (AAL2) required.' }), true;
    }

    let q = db
      .from('qr_attendance_tokens')
      .select('*, subject:subjects(id, code, name, lecture_type), division:divisions(id, name), time_slot:time_slots(id, label)')
      .eq('session_mode', 'presence_guard')
      .is('finalized_session_id', null)
      .order('created_at', { ascending: false })
      .limit(5);

    if (teacherId) q = q.eq('teacher_id', teacherId);

    const [{ data: rows }, { data: camLocs }] = await Promise.all([
      q,
      db
        .from('campus_locations')
        .select('id, name, department_id, radius_meters, max_accuracy_meters, is_default, department:departments(id, name)')
        .eq('is_active', true)
        .order('is_default', { ascending: false }),
    ]);
    const active = ((rows ?? []) as Array<Record<string, unknown>>).map(sanitizeTokenForClient);
    sendJson(res, 200, {
      ok: true,
      presenceGuardEnabled: guardEnabled,
      serverNowMs: Date.now(),
      sessions: active,
      campusLocations: camLocs ?? [],
      campusPolicy: getSafeStudentPolicy(settings),
    });
    return true;
  }

  // 2. POST /api/presence/teacher/sessions/start
  if (subPath === '/teacher/sessions/start' && req.method === 'POST') {
    if (!guardEnabled) {
      return sendJson(res, 503, { error: 'PresenceGuard Live Attendance is currently disabled by institution settings.' }), true;
    }
    if (session.role !== 'teacher' && session.role !== 'admin') {
      return sendJson(res, 403, { error: 'Only assigned teachers or administrators can start live attendance.' }), true;
    }
    if (session.role === 'admin' && !(await isAdminMfaSatisfied(session))) {
      return sendJson(res, 403, { error: 'Administrator MFA (AAL2) verification required.' }), true;
    }

    const body = await readJsonBody(req);
    const subjectId = String(body.subjectId ?? '').trim();
    const divisionId = String(body.divisionId ?? '').trim();
    const academicYearId = String(body.academicYearId ?? '').trim();
    const semesterId = String(body.semesterId ?? '').trim();
    const timeSlotId = String(body.timeSlotId ?? '').trim();
    const batchId = body.batchId ? String(body.batchId).trim() : null;
    const lectureType = ['Theory', 'Practical', 'Tutorial'].includes(String(body.lectureType ?? ''))
      ? String(body.lectureType)
      : 'Theory';
    const sessionDate = String(body.sessionDate ?? getTodayInKolkataServer()).trim();
    const durationMinutes = Math.min(
      60,
      Math.max(1, Math.round(Number(body.durationMinutes ?? settings?.live_attendance_session_minutes ?? DEFAULT_LIVE_SESSION_MINUTES)))
    );
    const teacherNotes = body.teacherNotes ? String(body.teacherNotes).trim().slice(0, 240) : null;

    if (!subjectId || !divisionId || !academicYearId || !semesterId || !timeSlotId) {
      return sendJson(res, 400, { error: 'Subject, division, academic year, semester, and time slot are required.' }), true;
    }

    let teacherId = '';
    if (session.role === 'teacher') {
      const { data: tRow } = await db
        .from('teachers')
        .select('id, approval_status, is_active')
        .eq('profile_id', session.userId)
        .maybeSingle();
      if (!tRow || tRow.approval_status !== 'approved' || !tRow.is_active) {
        return sendJson(res, 403, { error: 'Only approved active teachers can start live attendance.' }), true;
      }
      const { data: assign } = await db
        .from('teacher_subject_assignments')
        .select('id')
        .eq('teacher_id', tRow.id)
        .eq('subject_id', subjectId)
        .eq('division_id', divisionId)
        .maybeSingle();
      if (!assign) {
        return sendJson(res, 403, { error: 'You are not assigned to teach this subject for the selected division.' }), true;
      }
      teacherId = tRow.id;
    } else {
      const { data: assign } = await db
        .from('teacher_subject_assignments')
        .select('teacher_id')
        .eq('subject_id', subjectId)
        .eq('division_id', divisionId)
        .limit(1)
        .maybeSingle();
      if (!assign?.teacher_id) {
        return sendJson(res, 400, { error: 'Assign a teacher to this subject and division before opening live attendance.' }), true;
      }
      teacherId = assign.teacher_id;
    }

    // Resolve explicit or department-scoped active campus location (falling back to institution_settings)
    let resolvedCampusLocId: string | null = body.campusLocationId ? String(body.campusLocationId).trim() : null;
    const campusSnapshot = buildCampusSnapshot(settings);
    const { data: allCamLocs } = await db
      .from('campus_locations')
      .select('id, name, department_id, latitude, longitude, radius_meters, max_accuracy_meters, is_default')
      .eq('is_active', true);

    const activeCamList = (allCamLocs ?? []) as Array<{
      id: string;
      name: string;
      department_id: string | null;
      latitude: number;
      longitude: number;
      radius_meters: number;
      max_accuracy_meters: number;
      is_default: boolean;
    }>;

    let chosenLoc = resolvedCampusLocId
      ? activeCamList.find((c) => c.id === resolvedCampusLocId) ?? null
      : null;

    if (!chosenLoc && activeCamList.length > 0) {
      const { data: semRow } = await db
        .from('semesters')
        .select('course:courses(department_id)')
        .eq('id', semesterId)
        .maybeSingle();
      const deptId = (semRow as { course?: { department_id?: string } | null } | null)?.course?.department_id ?? null;
      chosenLoc =
        (deptId ? activeCamList.find((c) => c.department_id === deptId) : undefined) ??
        activeCamList.find((c) => c.is_default) ??
        activeCamList[0] ??
        null;
    }

    if (chosenLoc) {
      resolvedCampusLocId = chosenLoc.id;
      campusSnapshot.campus_name = chosenLoc.name;
      campusSnapshot.latitude = chosenLoc.latitude;
      campusSnapshot.longitude = chosenLoc.longitude;
      campusSnapshot.radius_meters = chosenLoc.radius_meters;
      campusSnapshot.max_accuracy_meters = chosenLoc.max_accuracy_meters;
    } else {
      resolvedCampusLocId = null;
    }

    if (campusSnapshot.geofencing_enabled && (campusSnapshot.latitude === null || campusSnapshot.longitude === null)) {
      return sendJson(res, 400, {
        error: 'Campus geofencing is enabled without coordinates. Configure Campus Latitude & Longitude in Admin Campus Security Settings first.',
      }), true;
    }

    // Ensure duplicate attendance session is not already submitted for this exact lecture slot
    let dupCheck = db
      .from('attendance_sessions')
      .select('id')
      .eq('subject_id', subjectId)
      .eq('division_id', divisionId)
      .eq('session_date', sessionDate)
      .eq('time_slot_id', timeSlotId)
      .limit(1);
    if (batchId) dupCheck = dupCheck.eq('batch_id', batchId);
    const { data: existingSubmitted } = await dupCheck.maybeSingle();
    if (existingSubmitted) {
      return sendJson(res, 409, { error: 'Attendance for this subject, division, date, and time slot has already been finalized.' }), true;
    }

    const nowMs = Date.now();
    const startedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + durationMinutes * 60 * 1000).toISOString();
    const qrSecretSalt = crypto.randomBytes(24).toString('base64url');
    const tokenCode = `pg_${crypto.randomBytes(12).toString('hex')}`;
    const shortPin = `PG-${crypto.randomInt(100000, 999999)}`;

    // Deactivate any older unfinalized sessions for the same teacher+slot to keep dashboard clean
    await db
      .from('qr_attendance_tokens')
      .update({ is_active: false, ended_at: startedAt })
      .eq('teacher_id', teacherId)
      .eq('division_id', divisionId)
      .eq('subject_id', subjectId)
      .is('finalized_session_id', null)
      .eq('is_active', true);

    const { data: inserted, error: insErr } = await db
      .from('qr_attendance_tokens')
      .insert({
        teacher_id: teacherId,
        subject_id: subjectId,
        division_id: divisionId,
        batch_id: batchId,
        academic_year_id: academicYearId,
        semester_id: semesterId,
        session_date: sessionDate,
        time_slot_id: timeSlotId,
        lecture_type: lectureType,
        token_code: tokenCode,
        short_pin: shortPin,
        expires_at: expiresAt,
        started_at: startedAt,
        is_active: true,
        session_mode: 'presence_guard',
        rotation_seconds: DEFAULT_QR_ROTATION_SECONDS,
        qr_secret_salt: qrSecretSalt,
        campus_location_id: resolvedCampusLocId,
        campus_snapshot: campusSnapshot,
        teacher_notes: teacherNotes,
      })
      .select('*, subject:subjects(id, code, name, lecture_type), division:divisions(id, name), time_slot:time_slots(id, label)')
      .single();

    if (insErr || !inserted) {
      return sendJson(res, 500, { error: insErr?.message || 'Unable to initialize live attendance session.' }), true;
    }

    const batch = generateQrSlotBatch({
      sessionId: inserted.id,
      secretSalt: qrSecretSalt,
      rotationSeconds: DEFAULT_QR_ROTATION_SECONDS,
      count: 6,
      nowMs,
    });

    await Promise.all([
      invalidateLiveSessionDivisionCache(divisionId),
      broadcastDivisionSessionSignal({ divisionId, event: 'started', sessionId: inserted.id }),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'PRESENCE_SESSION_STARTED',
        severity: 'info',
        targetResource: inserted.id,
        ipHash,
        userAgent: ua,
        metadata: {
          subjectId,
          divisionId,
          durationMinutes,
          geofencingEnabled: campusSnapshot.geofencing_enabled,
          radiusMeters: campusSnapshot.radius_meters,
        },
      }),
    ]);

    sendJson(res, 200, {
      ok: true,
      session: sanitizeTokenForClient(inserted as Record<string, unknown>),
      ...batch,
    });
    return true;
  }

  // Match /teacher/sessions/:id/<action>
  const teacherSessionMatch = subPath.match(/^\/teacher\/sessions\/([0-9a-f-]{36})\/(qr|live|extend|end|resolve-exception|finalize)$/i);
  if (teacherSessionMatch) {
    const [, tokenId, action] = teacherSessionMatch;
    const authz = await authorizeStaffForToken(session, tokenId);
    if (!authz.ok) {
      return sendJson(res, authz.status, { error: authz.error }), true;
    }
    const token = authz.token;
    const divisionId = String(token.division_id);

    if (action === 'qr' && req.method === 'GET') {
      const nowMs = Date.now();
      const expiresAtMs = new Date(String(token.expires_at)).getTime();
      const isOpen = Boolean(token.is_active) && !token.finalized_session_id && nowMs <= expiresAtMs;
      if (!isOpen || !token.qr_secret_salt) {
        sendJson(res, 200, {
          ok: true,
          isActive: false,
          expired: nowMs > expiresAtMs,
          finalized: Boolean(token.finalized_session_id),
          serverNowMs: nowMs,
          rotationSeconds: Number(token.rotation_seconds ?? DEFAULT_QR_ROTATION_SECONDS),
          expiresAt: token.expires_at,
          slots: [],
        });
        return true;
      }

      const batch = generateQrSlotBatch({
        sessionId: tokenId,
        secretSalt: String(token.qr_secret_salt),
        rotationSeconds: Number(token.rotation_seconds ?? DEFAULT_QR_ROTATION_SECONDS),
        count: 6,
        nowMs,
      });
      sendJson(res, 200, {
        ok: true,
        isActive: true,
        expired: false,
        finalized: false,
        expiresAt: token.expires_at,
        ...batch,
      });
      return true;
    }

    if (action === 'live' && req.method === 'GET') {
      const liveCacheKey = `${buildCacheKey('default', 'teacher', authz.teacherId, 'pg_live')}:${tokenId}`;
      const cachedLive = await redisGetJson<Record<string, unknown>>(liveCacheKey);
      if (cachedLive) {
        sendJson(res, 200, { ...cachedLive, serverNowMs: Date.now() });
        return true;
      }

      const [enrRes, divStuRes, chkRes, attRes, reqRes] = await Promise.all([
        db
          .from('student_enrollments')
          .select('student:students(id, full_name, roll_number, prn_number, batch_id, is_active)')
          .eq('division_id', divisionId)
          .eq('subject_id', String(token.subject_id))
          .eq('status', 'active'),
        db
          .from('students')
          .select('id, profile_id, full_name, roll_number, prn_number, batch_id')
          .eq('division_id', divisionId)
          .eq('verification_status', 'verified')
          .eq('is_active', true)
          .order('roll_number', { ascending: true }),
        db
          .from('qr_checkins')
          .select('*, student:students(id, full_name, roll_number, prn_number)')
          .eq('qr_token_id', tokenId)
          .order('checked_in_at', { ascending: false }),
        db
          .from('presence_guard_attempts')
          .select('*, student:students(id, full_name, roll_number)')
          .eq('qr_token_id', tokenId)
          .order('created_at', { ascending: false })
          .limit(60),
        db
          .from('attendance_device_requests')
          .select('*, student:students!inner(id, full_name, roll_number, division_id)')
          .eq('status', 'pending')
          .eq('student.division_id', divisionId)
          .order('created_at', { ascending: false })
          .limit(20),
      ]);

      let roster: Array<{ id: string; full_name: string; roll_number: string; prn_number: string; batch_id?: string | null }> = [];
      if (enrRes.data && enrRes.data.length > 0) {
        roster = (
          enrRes.data as unknown as Array<{
            student: { id: string; full_name: string; roll_number: string; prn_number: string; batch_id?: string | null; is_active?: boolean } | null;
          }>
        )
          .map((r) => r.student)
          .filter((s): s is { id: string; full_name: string; roll_number: string; prn_number: string; batch_id?: string | null; is_active?: boolean } =>
            Boolean(s && s.is_active !== false)
          );
      } else {
        roster = (divStuRes.data ?? []) as Array<{ id: string; full_name: string; roll_number: string; prn_number: string; batch_id?: string | null }>;
      }
      if (token.batch_id) {
        roster = roster.filter((s) => s.batch_id === token.batch_id);
      }

      const checkins = (chkRes.data ?? []) as Array<Record<string, unknown>>;
      const verifiedCount = checkins.filter(
        (c) => c.verification_status === 'verified' || c.verification_status === 'assisted_verified'
      ).length;
      const pendingCount = checkins.filter((c) => c.verification_status === 'pending_teacher').length;
      const rejectedCount = checkins.filter((c) => c.verification_status === 'rejected').length;

      const payload = {
        ok: true,
        session: sanitizeTokenForClient(token),
        roster,
        totalEnrolled: roster.length,
        verifiedCount,
        pendingCount,
        rejectedCount,
        checkins,
        attempts: attRes.data ?? [],
        deviceRequests: reqRes.data ?? [],
      };
      await redisSetJson(liveCacheKey, payload, CACHE_TTL.NOTIFICATION_COUNT > 5 ? 3 : 3);
      sendJson(res, 200, { ...payload, serverNowMs: Date.now() });
      return true;
    }

    if (action === 'extend' && req.method === 'POST') {
      if (token.finalized_session_id) {
        return sendJson(res, 409, { error: 'Cannot extend an already finalized attendance session.' }), true;
      }
      const body = await readJsonBody(req);
      const addMinutes = Math.min(15, Math.max(1, Math.round(Number(body.minutes ?? 2))));
      const baseMs = Math.max(Date.now(), new Date(String(token.expires_at)).getTime());
      const newExpiresAt = new Date(baseMs + addMinutes * 60 * 1000).toISOString();

      await db
        .from('qr_attendance_tokens')
        .update({ expires_at: newExpiresAt, is_active: true, ended_at: null })
        .eq('id', tokenId);

      const liveCacheKey = `${buildCacheKey('default', 'teacher', authz.teacherId, 'pg_live')}:${tokenId}`;
      await Promise.all([
        invalidateLiveSessionDivisionCache(divisionId),
        redisDeleteKeys([liveCacheKey]),
        broadcastDivisionSessionSignal({ divisionId, event: 'extended', sessionId: tokenId }),
      ]);
      sendJson(res, 200, { ok: true, expiresAt: newExpiresAt, serverNowMs: Date.now() });
      return true;
    }

    if (action === 'end' && req.method === 'POST') {
      const nowIso = new Date().toISOString();
      await db.from('qr_attendance_tokens').update({ is_active: false, ended_at: nowIso }).eq('id', tokenId);
      const liveCacheKey = `${buildCacheKey('default', 'teacher', authz.teacherId, 'pg_live')}:${tokenId}`;
      await Promise.all([
        invalidateLiveSessionDivisionCache(divisionId),
        redisDeleteKeys([liveCacheKey]),
        broadcastDivisionSessionSignal({ divisionId, event: 'ended', sessionId: tokenId }),
      ]);
      sendJson(res, 200, { ok: true, endedAt: nowIso });
      return true;
    }

    if (action === 'resolve-exception' && req.method === 'POST') {
      if (token.finalized_session_id) {
        return sendJson(res, 409, { error: 'Session already finalized. Use Attendance Corrections if changes are needed.' }), true;
      }
      const body = await readJsonBody(req);
      const studentId = String(body.studentId ?? '').trim();
      const decision = String(body.decision ?? '').trim();
      const reason = String(body.reason ?? '').trim();

      if (!studentId || !['assisted_verified', 'rejected'].includes(decision)) {
        return sendJson(res, 400, { error: 'Valid studentId and decision (assisted_verified or rejected) are required.' }), true;
      }
      if (reason.length < 5) {
        return sendJson(res, 400, { error: 'Mandatory verification resolution reason must be at least 5 characters.' }), true;
      }

      // Verify student belongs to this lecture division/batch
      const { data: st } = await db
        .from('students')
        .select('id, division_id, batch_id')
        .eq('id', studentId)
        .maybeSingle();
      if (!st || st.division_id !== divisionId || (token.batch_id && st.batch_id !== token.batch_id)) {
        return sendJson(res, 403, { error: 'Student is not enrolled in this lecture class/batch.' }), true;
      }

      const nowIso = new Date().toISOString();
      await db.from('qr_checkins').upsert(
        {
          qr_token_id: tokenId,
          student_id: studentId,
          verification_status: decision,
          verification_method: 'teacher_assisted',
          assisted_by: session.userId,
          assisted_reason: reason.slice(0, 240),
          failure_reason: decision === 'rejected' ? reason.slice(0, 240) : null,
          checked_in_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: 'qr_token_id,student_id' }
      );

      const liveCacheKey = `${buildCacheKey('default', 'teacher', authz.teacherId, 'pg_live')}:${tokenId}`;
      await Promise.all([
        recordPresenceAttempt({
          qrTokenId: tokenId,
          studentId,
          outcome: decision as 'assisted_verified' | 'rejected',
          deviceVerified: false,
          resolvedBy: session.userId,
          resolutionReason: reason.slice(0, 240),
        }),
        logSecurityEvent({
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          eventType: 'PRESENCE_EXCEPTION_RESOLVED',
          severity: decision === 'assisted_verified' ? 'warning' : 'info',
          targetUserId: studentId,
          targetResource: tokenId,
          ipHash,
          userAgent: ua,
          metadata: { decision, reason: reason.slice(0, 240) },
        }),
        redisDeleteKeys([liveCacheKey]),
      ]);

      sendJson(res, 200, { ok: true, verificationStatus: decision });
      return true;
    }

    if (action === 'finalize' && req.method === 'POST') {
      if (token.finalized_session_id) {
        return sendJson(res, 409, { error: 'This live session has already been finalized.', sessionId: token.finalized_session_id }), true;
      }

      const [enrRes, divStuRes, chkRes] = await Promise.all([
        db
          .from('student_enrollments')
          .select('student:students(id, batch_id, is_active)')
          .eq('division_id', divisionId)
          .eq('subject_id', String(token.subject_id))
          .eq('status', 'active'),
        db
          .from('students')
          .select('id, batch_id')
          .eq('division_id', divisionId)
          .eq('verification_status', 'verified')
          .eq('is_active', true),
        db.from('qr_checkins').select('student_id, verification_status').eq('qr_token_id', tokenId),
      ]);

      let rosterIds: string[] = [];
      if (enrRes.data && enrRes.data.length > 0) {
        rosterIds = (enrRes.data as unknown as Array<{ student: { id: string; batch_id?: string | null; is_active?: boolean } | null }>)
          .map((r) => r.student)
          .filter((s): s is { id: string; batch_id?: string | null; is_active?: boolean } =>
            Boolean(s && s.is_active !== false && (!token.batch_id || s.batch_id === token.batch_id))
          )
          .map((s) => s.id);
      } else {
        rosterIds = ((divStuRes.data ?? []) as Array<{ id: string; batch_id?: string | null }>)
          .filter((s) => !token.batch_id || s.batch_id === token.batch_id)
          .map((s) => s.id);
      }

      if (rosterIds.length === 0) {
        return sendJson(res, 400, { error: 'No verified active enrolled students found for this class.' }), true;
      }

      const verifiedSet = new Set(
        ((chkRes.data ?? []) as Array<{ student_id: string; verification_status?: string }>)
          .filter((c) => !c.verification_status || c.verification_status === 'verified' || c.verification_status === 'assisted_verified')
          .map((c) => c.student_id)
      );

      const recordsPayload = rosterIds.map((sid) => ({
        student_id: sid,
        status: verifiedSet.has(sid) ? 'present' : 'absent',
      }));

      const atomicRes = await executeSubmitAttendanceAtomic({
        session,
        payload: {
          p_subject_id: token.subject_id,
          p_division_id: divisionId,
          p_academic_year_id: token.academic_year_id,
          p_semester_id: token.semester_id,
          p_session_date: token.session_date,
          p_time_slot_id: token.time_slot_id,
          p_lecture_type: token.lecture_type,
          p_topic_covered: token.teacher_notes || 'Recorded via Attendify PresenceGuard Live',
          p_batch_id: token.batch_id ?? null,
          p_records: recordsPayload,
        },
      });

      if (!atomicRes.ok) {
        return sendJson(res, atomicRes.status, { error: atomicRes.message, code: atomicRes.code }), true;
      }

      const nowIso = new Date().toISOString();
      await db
        .from('qr_attendance_tokens')
        .update({ is_active: false, ended_at: nowIso, finalized_session_id: atomicRes.sessionId })
        .eq('id', tokenId);

      const liveCacheKey = `${buildCacheKey('default', 'teacher', authz.teacherId, 'pg_live')}:${tokenId}`;
      await Promise.all([
        invalidateLiveSessionDivisionCache(divisionId),
        redisDeleteKeys([liveCacheKey]),
        broadcastDivisionSessionSignal({ divisionId, event: 'finalized', sessionId: tokenId }),
        invalidateAttendanceMutationCaches({
          studentIds: rosterIds,
          teacherId: authz.teacherId,
          sessionDate: String(token.session_date),
        }),
      ]);

      sendJson(res, 200, {
        ok: true,
        finalizedSessionId: atomicRes.sessionId,
        presentCount: recordsPayload.filter((r) => r.status === 'present').length,
        absentCount: recordsPayload.filter((r) => r.status === 'absent').length,
      });
      return true;
    }
  }

  // Teacher / Admin review of student attendance-device replacement request
  if (subPath === '/teacher/device-requests/review' && req.method === 'POST') {
    if (session.role !== 'teacher' && session.role !== 'admin') {
      return sendJson(res, 403, { error: 'Authorized teacher or administrator privileges required.' }), true;
    }
    if (session.role === 'admin' && !(await isAdminMfaSatisfied(session))) {
      return sendJson(res, 403, { error: 'Administrator MFA (AAL2) required.' }), true;
    }
    const body = await readJsonBody(req);
    const requestId = String(body.requestId ?? '').trim();
    const decision = String(body.decision ?? '').trim();
    const notes = String(body.notes ?? '').trim();
    if (!requestId || !['approved', 'rejected'].includes(decision)) {
      return sendJson(res, 400, { error: 'Valid requestId and decision (approved or rejected) are required.' }), true;
    }

    const { data: reqRow } = await db
      .from('attendance_device_requests')
      .select('*, student:students(id, division_id, profile_id)')
      .eq('id', requestId)
      .eq('status', 'pending')
      .maybeSingle();

    if (!reqRow) {
      return sendJson(res, 404, { error: 'Pending device approval request not found.' }), true;
    }

    // If teacher, enforce division assignment scope
    if (session.role === 'teacher') {
      const { data: tRow } = await db.from('teachers').select('id').eq('profile_id', session.userId).maybeSingle();
      const stuDiv = (reqRow.student as { division_id?: string } | null)?.division_id;
      const { data: assign } = tRow && stuDiv
        ? await db.from('teacher_subject_assignments').select('id').eq('teacher_id', tRow.id).eq('division_id', stuDiv).limit(1).maybeSingle()
        : { data: null };
      if (!assign) {
        return sendJson(res, 403, { error: 'You may only review device requests for students in your assigned divisions.' }), true;
      }
    }

    const nowIso = new Date().toISOString();
    const limit = Math.min(5, Math.max(1, Number(settings?.approved_attendance_devices_limit ?? DEFAULT_APPROVED_DEVICES_LIMIT)));

    if (decision === 'approved' && reqRow.requested_device_id) {
      const { data: activeApproved } = await db
        .from('trusted_devices')
        .select('id, token_hash')
        .eq('user_id', reqRow.user_id)
        .eq('is_trusted', true)
        .eq('is_attendance_approved', true)
        .is('revoked_at', null)
        .is('attendance_device_revoked_at', null)
        .neq('id', reqRow.requested_device_id)
        .order('attendance_approved_at', { ascending: true });

      const existing = (activeApproved ?? []) as Array<{ id: string; token_hash: string | null }>;
      // Enforce limit by retiring oldest approved attendance device(s)
      const excessCount = existing.length + 1 - limit;
      if (excessCount > 0) {
        const toRevoke = existing.slice(0, excessCount);
        const revokeIds = toRevoke.map((d) => d.id);
        await db
          .from('trusted_devices')
          .update({
            is_attendance_approved: false,
            attendance_device_revoked_at: nowIso,
            attendance_device_revoked_reason: 'Replaced after authorized device request approval',
          })
          .in('id', revokeIds);
        const delKeys = toRevoke.filter((d) => d.token_hash).map((d) => trustedDeviceCacheKey(reqRow.user_id, d.token_hash!));
        if (delKeys.length > 0) await redisDeleteKeys(delKeys);
      }

      const { data: targetDev } = await db
        .from('trusted_devices')
        .update({
          is_attendance_approved: true,
          attendance_approved_at: nowIso,
          attendance_approved_by: session.userId,
          attendance_device_revoked_at: null,
          attendance_device_revoked_reason: null,
        })
        .eq('id', reqRow.requested_device_id)
        .eq('user_id', reqRow.user_id)
        .select('token_hash')
        .maybeSingle();

      if (targetDev?.token_hash) {
        await redisDeleteKeys([trustedDeviceCacheKey(reqRow.user_id, targetDev.token_hash)]);
      }
    }

    await Promise.all([
      db
        .from('attendance_device_requests')
        .update({
          status: decision,
          reviewed_by: session.userId,
          reviewed_at: nowIso,
          reviewer_notes: notes.slice(0, 240) || null,
        })
        .eq('id', requestId),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'ATTENDANCE_DEVICE_REQUEST_REVIEWED',
        severity: 'info',
        targetUserId: reqRow.user_id,
        targetResource: requestId,
        ipHash,
        userAgent: ua,
        metadata: { decision, deviceId: reqRow.requested_device_id },
      }),
    ]);

    sendJson(res, 200, { ok: true, status: decision });
    return true;
  }

  /* ============================================================================
   * STUDENT ENDPOINTS (/api/presence/student/*)
   * ============================================================================ */

  if (session.role !== 'student') {
    return sendJson(res, 403, { error: 'Verified active student privileges required.' }), true;
  }

  const student = await resolveActiveStudent(session);
  if (!student) {
    return sendJson(res, 403, { error: 'Active verified student profile required.' }), true;
  }

  // 1. GET /api/presence/student/active (adaptive division Redis cache + forced manual Sync bypass + enrollment match)
  if (subPath === '/student/active' && req.method === 'GET') {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const forceSync = reqUrl.searchParams.get('sync') === '1';
    if (forceSync) {
      const rlSync = await consumeRateLimit(`pg_sync:${session.userId}`, 25, 30, 5);
      if (!rlSync.allowed) {
        return sendJson(res, 429, { error: 'Too many manual sync taps. Wait a few seconds and retry.' }), true;
      }
    }

    let divisionTokens: Array<Record<string, unknown>> = [];
    let cacheHit = false;
    try {
      const cached = await getCachedActiveLiveSessionsByDivision<Array<Record<string, unknown>>>(
        student.division_id,
        async () => {
          const nowIso = new Date().toISOString();
          const { data, error } = await db
            .from('qr_attendance_tokens')
            .select(
              'id, teacher_id, subject_id, division_id, batch_id, academic_year_id, semester_id, session_date, time_slot_id, lecture_type, expires_at, started_at, ended_at, is_active, session_mode, rotation_seconds, campus_snapshot, finalized_session_id, teacher:teachers(id, profile:profiles!teachers_profile_id_fkey(full_name)), subject:subjects(id, code, name), time_slot:time_slots(id, label)'
            )
            .eq('division_id', student.division_id)
            .eq('session_mode', 'presence_guard')
            .eq('is_active', true)
            .is('finalized_session_id', null)
            .gt('expires_at', nowIso)
            .order('created_at', { ascending: false })
            .limit(5);
          if (error) {
            throw new Error(error.message || 'Unable to query active classroom sessions.');
          }
          return (data ?? []) as Array<Record<string, unknown>>;
        },
        { forceRefresh: forceSync }
      );
      divisionTokens = cached.data;
      cacheHit = cached.cacheHit;
    } catch (err) {
      return sendJson(res, 503, {
        error: err instanceof Error ? err.message : 'Unable to synchronize active sessions right now.',
      }), true;
    }

    const nowMs = Date.now();
    // Enforce live validity & student eligibility EVEN after a Redis cache read
    const liveCandidates = divisionTokens.filter(
      (t) =>
        Boolean(t.is_active) &&
        !t.finalized_session_id &&
        !t.ended_at &&
        new Date(String(t.expires_at)).getTime() > nowMs
    );

    const eligibleTokens: Array<Record<string, unknown>> = [];
    for (const tok of liveCandidates) {
      if (await isStudentEligibleForToken(db, student, tok)) {
        eligibleTokens.push(tok);
      }
    }
    const activeSession = eligibleTokens[0] ? sanitizeTokenForClient(eligibleTokens[0]) : null;

    // Optional recent expired/closed context (within 3 mins) so UI clearly distinguishes Session Expired vs Waiting
    let recentlyEndedSession: { id: string; subjectCode?: string | null; subjectName?: string | null; expiresAt: string; closedByTeacher: boolean } | null = null;
    if (!activeSession) {
      const recentCutoffIso = new Date(nowMs - 3 * 60_000).toISOString();
      const { data: endedRows } = await db
        .from('qr_attendance_tokens')
        .select('id, expires_at, ended_at, is_active, finalized_session_id, batch_id, subject:subjects(code, name)')
        .eq('division_id', student.division_id)
        .eq('session_mode', 'presence_guard')
        .gte('expires_at', recentCutoffIso)
        .order('created_at', { ascending: false })
        .limit(1);
      const ended = endedRows?.[0] as
        | { id: string; batch_id?: string | null; expires_at: string; ended_at?: string | null; is_active?: boolean; finalized_session_id?: string | null; subject?: { code?: string | null; name?: string | null } | null }
        | undefined;
      if (ended && (!ended.batch_id || ended.batch_id === student.batch_id)) {
        recentlyEndedSession = {
          id: ended.id,
          subjectCode: ended.subject?.code ?? null,
          subjectName: ended.subject?.name ?? null,
          expiresAt: ended.expires_at,
          closedByTeacher: Boolean(ended.ended_at || ended.finalized_session_id || ended.is_active === false),
        };
      }
    }

    const isNativeChannel = session.authChannel === 'native_bearer';
    const keystoreKeyId = reqUrl.searchParams.get('keystoreKeyId');
    const limit = Math.min(5, Math.max(1, Number(settings?.approved_attendance_devices_limit ?? DEFAULT_APPROVED_DEVICES_LIMIT)));

    const [deviceCheck, nativeCheck, myCheckinRes] = await Promise.all([
      isNativeChannel ? Promise.resolve(null) : verifyStudentTrustedDevice({ req, userId: session.userId, ua }),
      isNativeChannel
        ? inspectNativeKeystoreDeviceStatus({ userId: session.userId, keystoreKeyId, maxApprovedDevices: limit })
        : Promise.resolve(null),
      activeSession
        ? db
            .from('qr_checkins')
            .select('id, verification_status, verification_method, distance_meters, failure_reason, checked_in_at, assisted_reason')
            .eq('qr_token_id', String(activeSession.id))
            .eq('student_id', student.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    let deviceState:
      | 'approved'
      | 'unregistered_eligible'
      | 'limit_reached_needs_approval'
      | 'untrusted_login_required' = 'untrusted_login_required';
    let resolvedDeviceId: string | null = null;

    if (isNativeChannel && nativeCheck) {
      deviceState = nativeCheck.state === 'key_required' ? 'unregistered_eligible' : nativeCheck.state;
      resolvedDeviceId = nativeCheck.deviceId;
    } else if (deviceCheck?.trusted) {
      resolvedDeviceId = deviceCheck.deviceId;
      if (deviceCheck.isAttendanceApproved) {
        deviceState = 'approved';
      } else {
        const nowIso = new Date().toISOString();
        const { count } = await db
          .from('trusted_devices')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', session.userId)
          .eq('is_trusted', true)
          .eq('is_attendance_approved', true)
          .is('revoked_at', null)
          .is('attendance_device_revoked_at', null)
          .gt('expires_at', nowIso);
        deviceState = (count ?? 0) < limit ? 'unregistered_eligible' : 'limit_reached_needs_approval';
      }
    }

    sendJson(res, 200, {
      ok: true,
      presenceGuardEnabled: guardEnabled,
      serverNowMs: Date.now(),
      cacheHit,
      divisionId: student.division_id,
      activeSession: activeSession
        ? {
            ...activeSession,
            campusPolicy: getSafeStudentPolicy(
              (activeSession.campus_snapshot as Record<string, unknown> | null) ?? settings
            ),
          }
        : null,
      recentlyEndedSession,
      myCheckin: myCheckinRes.data ?? null,
      deviceStatus: {
        state: deviceState,
        deviceId: resolvedDeviceId,
        mode: isNativeChannel ? 'android_keystore' : 'web_cookie',
        deviceBindChallenge: isNativeChannel ? issueDeviceBindChallenge(session.userId) : undefined,
      },
      campusPolicy: getSafeStudentPolicy(
        (activeSession?.campus_snapshot as Record<string, unknown> | undefined) ?? settings
      ),
    });
    return true;
  }

  // 2. GET /api/presence/student/devices
  if (subPath === '/student/devices' && req.method === 'GET') {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const isNativeChannel = session.authChannel === 'native_bearer';
    const keystoreKeyId = reqUrl.searchParams.get('keystoreKeyId');
    const [devices, reqsRes, devCheck, nativeDevCheck] = await Promise.all([
      listTrustedDevicesForUser(req, session.userId),
      db
        .from('attendance_device_requests')
        .select('id, requested_device_label, reason, status, reviewer_notes, created_at, reviewed_at')
        .eq('user_id', session.userId)
        .order('created_at', { ascending: false })
        .limit(10),
      isNativeChannel ? Promise.resolve(null) : verifyApprovedAttendanceDevice({ req, userId: session.userId, ua }),
      isNativeChannel
        ? verifyNativeKeystoreAttendanceDevice({ userId: session.userId, keystoreKeyId, requireSignature: false })
        : Promise.resolve(null),
    ]);

    const currentApproved = isNativeChannel ? Boolean(nativeDevCheck?.approved) : Boolean(devCheck?.approved);
    const currentErrCode = isNativeChannel
      ? (nativeDevCheck?.approved ? null : nativeDevCheck?.code ?? 'ATTENDANCE_NOT_APPROVED')
      : (devCheck?.approved ? null : devCheck?.code ?? 'DEVICE_NOT_TRUSTED');

    sendJson(res, 200, {
      ok: true,
      devices,
      requests: reqsRes.data ?? [],
      approvedDevicesLimit: Number(settings?.approved_attendance_devices_limit ?? DEFAULT_APPROVED_DEVICES_LIMIT),
      currentDeviceApproved: currentApproved,
      currentDeviceErrorCode: currentErrCode,
      deviceBindChallenge: isNativeChannel ? issueDeviceBindChallenge(session.userId) : undefined,
    });
    return true;
  }

  // 3. POST /api/presence/student/devices/register-initial
  if (subPath === '/student/devices/register-initial' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const limit = Math.min(5, Math.max(1, Number(settings?.approved_attendance_devices_limit ?? DEFAULT_APPROVED_DEVICES_LIMIT)));

    let reg: { ok: boolean; code: string; deviceId?: string; error?: string };
    if (session.authChannel === 'native_bearer') {
      const challengeToken = String(body.deviceBindChallenge ?? '').trim();
      const challengeCheck = verifyDeviceBindChallenge(session.userId, challengeToken);
      if (!challengeCheck.ok) {
        return sendJson(res, 400, { error: challengeCheck.error, code: 'INVALID_KEY_PROOF' }), true;
      }
      reg = await registerOrInspectNativeKeystoreDevice({
        userId: session.userId,
        ua,
        keystoreKeyId: String(body.keystoreKeyId ?? '').trim(),
        publicKeySpkiBase64: String(body.publicKeySpkiBase64 ?? '').trim(),
        proofChallenge: challengeToken,
        signatureBase64: String(body.signatureBase64 ?? '').trim(),
        hardwareBacked: Boolean(body.hardwareBacked),
        securityLevel: typeof body.securityLevel === 'string' ? body.securityLevel : undefined,
        deviceLabel: typeof body.deviceLabel === 'string' ? body.deviceLabel : undefined,
        maxApprovedDevices: limit,
      });
    } else {
      reg = await inspectAndRegisterAttendanceDevice({
        req,
        userId: session.userId,
        ua,
        deviceFingerprint: typeof body.deviceFingerprint === 'string' ? body.deviceFingerprint : undefined,
        maxApprovedDevices: limit,
      });
    }

    if (!reg.ok) {
      return sendJson(
        res,
        reg.code === 'BOUND_TO_OTHER_STUDENT' || reg.code === 'APPROVAL_REQUIRED' ? 409 : 403,
        { error: reg.error, code: reg.code, deviceId: reg.deviceId ?? null }
      ), true;
    }

    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: session.authChannel === 'native_bearer' ? 'ANDROID_KEYSTORE_DEVICE_REGISTERED' : 'ATTENDANCE_DEVICE_REGISTERED',
      severity: 'info',
      targetUserId: session.userId,
      targetResource: reg.deviceId ?? null,
      ipHash,
      userAgent: ua,
      metadata: {
        platform: session.authChannel === 'native_bearer' ? 'android_native' : 'web',
        hardwareBacked: Boolean(body.hardwareBacked),
      },
    });

    sendJson(res, 200, { ok: true, code: reg.code, deviceId: reg.deviceId });
    return true;
  }

  // 4. POST /api/presence/student/devices/request-replacement
  if (subPath === '/student/devices/request-replacement' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const reason = String(body.reason ?? '').trim();
    if (reason.length < 6) {
      return sendJson(res, 400, { error: 'Please explain why you need an approved attendance device replacement (min 6 chars).' }), true;
    }

    let requestedDeviceId: string | null = null;
    if (session.authChannel === 'native_bearer') {
      const cleanKeyId = String(body.keystoreKeyId ?? '').trim();
      if (!cleanKeyId) {
        return sendJson(res, 400, { error: 'Register your Android device key first before submitting a replacement request.' }), true;
      }
      const { data: natRow } = await db
        .from('trusted_devices')
        .select('id')
        .eq('user_id', session.userId)
        .eq('keystore_key_id', cleanKeyId)
        .maybeSingle();
      if (!natRow) {
        return sendJson(res, 403, { error: 'Bind this Android device key first before requesting teacher/admin approval.' }), true;
      }
      requestedDeviceId = natRow.id;
    } else {
      const trusted = await verifyStudentTrustedDevice({ req, userId: session.userId, ua });
      if (!trusted.trusted) {
        return sendJson(res, 403, { error: 'Verify this browser via Email OTP login before requesting device approval.' }), true;
      }
      requestedDeviceId = trusted.deviceId;
    }

    const { data: pendingExist } = await db
      .from('attendance_device_requests')
      .select('id')
      .eq('user_id', session.userId)
      .eq('requested_device_id', requestedDeviceId)
      .eq('status', 'pending')
      .maybeSingle();

    if (pendingExist) {
      return sendJson(res, 409, { error: 'A pending approval request for this device is already awaiting review.' }), true;
    }

    const { data: insReq, error: reqErr } = await db
      .from('attendance_device_requests')
      .insert({
        student_id: student.id,
        user_id: session.userId,
        requested_device_id: requestedDeviceId,
        requested_device_label: (
          typeof body.deviceLabel === 'string' && body.deviceLabel.trim()
            ? body.deviceLabel.trim()
            : ua
        ).slice(0, 120),
        requested_ua_summary: ua.slice(0, 180),
        reason: reason.slice(0, 300),
        status: 'pending',
      })
      .select('id, status, created_at')
      .single();

    if (reqErr || !insReq) {
      return sendJson(res, 500, { error: 'Unable to submit device replacement request.' }), true;
    }

    sendJson(res, 200, { ok: true, request: insReq });
    return true;
  }

  // 5. POST /api/presence/student/prepare
  if (subPath === '/student/prepare' && req.method === 'POST') {
    if (!guardEnabled) {
      return sendJson(res, 503, { error: 'PresenceGuard Live Attendance is currently disabled.' }), true;
    }
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId ?? '').trim();
    if (!sessionId) {
      return sendJson(res, 400, { error: 'Live session ID is required.' }), true;
    }

    const devCheck =
      session.authChannel === 'native_bearer'
        ? await verifyNativeKeystoreAttendanceDevice({
            userId: session.userId,
            keystoreKeyId: typeof body.keystoreKeyId === 'string' ? body.keystoreKeyId : null,
            requireSignature: false,
          })
        : await verifyApprovedAttendanceDevice({ req, userId: session.userId, ua });

    if (!devCheck.approved) {
      return sendJson(res, 403, { error: devCheck.error, code: devCheck.code }), true;
    }

    const nowMs = Date.now();
    const { data: qr } = await db
      .from('qr_attendance_tokens')
      .select('id, subject_id, division_id, batch_id, academic_year_id, semester_id, is_active, expires_at, finalized_session_id, session_mode, campus_snapshot')
      .eq('id', sessionId)
      .maybeSingle();

    if (!qr || qr.session_mode !== 'presence_guard') {
      return sendJson(res, 404, { error: 'Live lecture session not found.' }), true;
    }
    if (!(await isStudentEligibleForToken(db, student, qr as Record<string, unknown>))) {
      return sendJson(res, 403, { error: 'You are not enrolled in this class/subject/batch session.' }), true;
    }
    if (!qr.is_active || qr.finalized_session_id || nowMs > new Date(String(qr.expires_at)).getTime()) {
      return sendJson(res, 410, { error: 'This live attendance session has already closed or expired.' }), true;
    }

    const attemptChallenge = issueAttemptChallenge({
      userId: session.userId,
      studentId: student.id,
      sessionId,
      deviceId: devCheck.deviceId,
      nowMs,
    });

    sendJson(res, 200, {
      ok: true,
      serverNowMs: nowMs,
      expiresAt: qr.expires_at,
      attemptChallenge,
      campusPolicy: getSafeStudentPolicy(qr.campus_snapshot as Record<string, unknown> | null),
      deviceId: devCheck.deviceId,
    });
    return true;
  }

  // 6. POST /api/presence/student/checkin (3-layer backend enforcement: Device -> Geofence -> 5s QR -> Atomic)
  if (subPath === '/student/checkin' && req.method === 'POST') {
    if (!guardEnabled) {
      return sendJson(res, 503, { error: 'PresenceGuard Live Attendance is disabled.' }), true;
    }

    const rl = await consumeRateLimit(`pg_chk:${session.userId}`, 30, 60, 30);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Too many check-in attempts. Wait a few seconds before scanning again.' }), true;
    }

    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId ?? '').trim();
    const rawQrToken = String(body.qrToken ?? '').trim();
    const attemptChallenge = String(body.attemptChallenge ?? '').trim();
    const accuracyRaw = body.accuracyMeters;
    const accuracyMeters = typeof accuracyRaw === 'number' ? accuracyRaw : Number(accuracyRaw);

    if (!sessionId || !rawQrToken) {
      return sendJson(res, 400, { error: 'Live session ID and scanned QR challenge are required.' }), true;
    }

    // Layer 1: Approved Attendance Device verification
    //  - Web/PWA: HttpOnly trusted device cookie
    //  - Native Android: Hardware-backed Android Keystore ECDSA signature over `attemptChallenge`
    const devCheck =
      session.authChannel === 'native_bearer'
        ? await verifyNativeKeystoreAttendanceDevice({
            userId: session.userId,
            keystoreKeyId: typeof body.keystoreKeyId === 'string' ? body.keystoreKeyId : null,
            challenge: attemptChallenge,
            signatureBase64: typeof body.deviceSignature === 'string' ? body.deviceSignature : '',
            requireSignature: true,
          })
        : await verifyApprovedAttendanceDevice({ req, userId: session.userId, ua });
    if (!devCheck.approved) {
      return sendJson(res, 403, { error: devCheck.error, code: devCheck.code }), true;
    }

    // Verify signed Attempt Challenge bound to this user, student, session & device
    const attCheck = verifyAttemptChallenge({
      token: attemptChallenge,
      userId: session.userId,
      studentId: student.id,
      sessionId,
      deviceId: devCheck.deviceId,
    });
    if (!attCheck.ok) {
      return sendJson(res, 403, { error: attCheck.error, code: 'ATTEMPT_CHALLENGE_INVALID' }), true;
    }

    // Load live session + snapshotted campus geofence + QR salt
    const nowMs = Date.now();
    const { data: qr } = await db
      .from('qr_attendance_tokens')
      .select('*, subject:subjects(code, name)')
      .eq('id', sessionId)
      .maybeSingle();

    if (!qr || qr.session_mode !== 'presence_guard') {
      return sendJson(res, 404, { error: 'Live attendance session not found.' }), true;
    }
    if (!(await isStudentEligibleForToken(db, student, qr as Record<string, unknown>))) {
      return sendJson(res, 403, { error: 'You are not enrolled in this subject, division, or practical batch.' }), true;
    }
    if (!qr.is_active || qr.finalized_session_id || nowMs > new Date(String(qr.expires_at)).getTime()) {
      return sendJson(res, 410, { error: 'Live attendance session has ended or expired.', code: 'SESSION_EXPIRED' }), true;
    }

    // Atomic duplicate-verification check before mutating or accepting
    const { data: existingCheckin } = await db
      .from('qr_checkins')
      .select('id, verification_status')
      .eq('qr_token_id', sessionId)
      .eq('student_id', student.id)
      .maybeSingle();

    if (
      existingCheckin &&
      (existingCheckin.verification_status === 'verified' || existingCheckin.verification_status === 'assisted_verified')
    ) {
      return sendJson(res, 409, {
        error: 'Attendance has already been verified for this lecture session.',
        code: 'DUPLICATE_CHECKIN',
      }), true;
    }

    // Layer 2: Campus Geofence Haversine verification using session snapshot
    const snapshot = (qr.campus_snapshot ?? {}) as Partial<CampusSecuritySnapshot>;
    let distanceMeters: number | null = null;
    let withinGeofence: boolean | null = null;

    if (snapshot.geofencing_enabled) {
      if (body.isMockLocation === true) {
        const msg =
          'Mock or simulated GPS provider detected on this Android device. Disable mock location apps and ask your teacher to assist if needed.';
        await recordPresenceAttempt({
          qrTokenId: sessionId,
          studentId: student.id,
          trustedDeviceId: devCheck.deviceId,
          outcome: 'rejected',
          failureCode: 'MOCK_LOCATION_SUSPECTED',
          failureReason: msg,
          reportedAccuracyMeters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
          withinGeofence: false,
          deviceVerified: true,
        });
        return sendJson(res, 403, { error: msg, code: 'MOCK_LOCATION_SUSPECTED' }), true;
      }

      if (typeof snapshot.latitude !== 'number' || typeof snapshot.longitude !== 'number') {
        return sendJson(res, 503, { error: 'Campus geofencing coordinates missing for this session.', code: 'CAMPUS_NOT_CONFIGURED' }), true;
      }

      const coordVal = validateCoordinates(body.latitude, body.longitude);
      if (!coordVal.ok) {
        await recordPresenceAttempt({
          qrTokenId: sessionId,
          studentId: student.id,
          trustedDeviceId: devCheck.deviceId,
          outcome: 'rejected',
          failureCode: 'LOCATION_MISSING',
          failureReason: coordVal.error,
          deviceVerified: true,
        });
        return sendJson(res, 400, { error: coordVal.error, code: 'LOCATION_MISSING' }), true;
      }

      const maxAcc = Number(snapshot.max_accuracy_meters ?? 100);
      if (!Number.isFinite(accuracyMeters) || accuracyMeters <= 0 || accuracyMeters > maxAcc) {
        const msg = `Location accuracy (${Number.isFinite(accuracyMeters) ? `${Math.round(accuracyMeters)}m` : 'unknown'}) exceeds campus threshold (${maxAcc}m). Move near a window or request Teacher-Assisted Verification.`;
        await recordPresenceAttempt({
          qrTokenId: sessionId,
          studentId: student.id,
          trustedDeviceId: devCheck.deviceId,
          outcome: 'rejected',
          failureCode: 'LOW_ACCURACY',
          failureReason: msg,
          reportedAccuracyMeters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
          withinGeofence: false,
          deviceVerified: true,
        });
        return sendJson(res, 403, { error: msg, code: 'LOW_ACCURACY', maxAccuracyMeters: maxAcc }), true;
      }

      distanceMeters = computeHaversineMeters(coordVal.lat, coordVal.lng, snapshot.latitude, snapshot.longitude);
      const maxRadius = Number(snapshot.radius_meters ?? 100);
      withinGeofence = distanceMeters <= maxRadius;

      if (!withinGeofence) {
        const msg = `Outside campus attendance boundary (${distanceMeters}m from ${snapshot.campus_name || 'campus'}, allowed radius ${maxRadius}m).`;
        await recordPresenceAttempt({
          qrTokenId: sessionId,
          studentId: student.id,
          trustedDeviceId: devCheck.deviceId,
          outcome: 'rejected',
          failureCode: 'OUTSIDE_CAMPUS',
          failureReason: msg,
          distanceMeters,
          reportedAccuracyMeters: Math.round(accuracyMeters),
          withinGeofence: false,
          deviceVerified: true,
        });
        await db.from('qr_checkins').upsert(
          {
            qr_token_id: sessionId,
            student_id: student.id,
            verification_status: 'rejected',
            verification_method: 'automatic',
            failure_reason: msg,
            distance_meters: distanceMeters,
            accuracy_meters: Math.round(accuracyMeters),
            device_id: devCheck.deviceId,
            checked_in_at: new Date(nowMs).toISOString(),
            updated_at: new Date(nowMs).toISOString(),
          },
          { onConflict: 'qr_token_id,student_id' }
        );
        return sendJson(res, 403, { error: msg, code: 'OUTSIDE_CAMPUS', distanceMeters, radiusMeters: maxRadius }), true;
      }
    }

    // Layer 3: Strict 5-second Cryptographic Rotating QR verification
    const qrVerify = verifyQrSlotToken({
      rawToken: rawQrToken,
      expectedSessionId: sessionId,
      secretSalt: String(qr.qr_secret_salt ?? ''),
      rotationSeconds: Number(qr.rotation_seconds ?? DEFAULT_QR_ROTATION_SECONDS),
      nowMs,
    });

    if (!qrVerify.ok) {
      await recordPresenceAttempt({
        qrTokenId: sessionId,
        studentId: student.id,
        trustedDeviceId: devCheck.deviceId,
        outcome: 'rejected',
        failureCode: qrVerify.code,
        failureReason: qrVerify.error,
        distanceMeters,
        reportedAccuracyMeters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
        withinGeofence,
        deviceVerified: true,
        qrWindowSlot: qrVerify.slot,
      });
      return sendJson(res, qrVerify.code === 'QR_EXPIRED' ? 410 : 403, {
        error: qrVerify.error,
        code: qrVerify.code,
      }), true;
    }

    // All 3 layers verified -> race-safe atomic insert or conditional rejected/pending->verified transition
    const checkedAtIso = new Date(nowMs).toISOString();
    const recordValues = {
      verification_status: 'verified',
      verification_method: 'automatic',
      failure_reason: null,
      distance_meters: distanceMeters,
      accuracy_meters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
      device_id: devCheck.deviceId,
      checked_in_at: checkedAtIso,
      updated_at: checkedAtIso,
    };

    if (!existingCheckin) {
      const { error: insErr } = await db.from('qr_checkins').insert({
        qr_token_id: sessionId,
        student_id: student.id,
        ...recordValues,
      });
      if (insErr) {
        return sendJson(res, insErr.code === '23505' ? 409 : 500, {
          error:
            insErr.code === '23505'
              ? 'Attendance has already been verified for this lecture session.'
              : 'Unable to record attendance check-in.',
          ...(insErr.code === '23505' ? { code: 'DUPLICATE_CHECKIN' } : {}),
        }), true;
      }
    } else {
      const { data: transitioned, error: updErr } = await db
        .from('qr_checkins')
        .update(recordValues)
        .eq('id', existingCheckin.id)
        .in('verification_status', ['rejected', 'pending_teacher'])
        .select('id')
        .maybeSingle();

      if (updErr) {
        return sendJson(res, 500, { error: 'Unable to record attendance check-in.' }), true;
      }
      if (!transitioned) {
        return sendJson(res, 409, {
          error: 'Attendance has already been verified for this lecture session.',
          code: 'DUPLICATE_CHECKIN',
        }), true;
      }
    }

    const liveCacheKey = `${buildCacheKey('default', 'teacher', String(qr.teacher_id), 'pg_live')}:${sessionId}`;
    await Promise.all([
      recordPresenceAttempt({
        qrTokenId: sessionId,
        studentId: student.id,
        trustedDeviceId: devCheck.deviceId,
        outcome: 'verified',
        distanceMeters,
        reportedAccuracyMeters: Number.isFinite(accuracyMeters) ? Math.round(accuracyMeters) : null,
        withinGeofence,
        deviceVerified: true,
        qrWindowSlot: qrVerify.slot,
      }),
      redisDeleteKeys([
        buildCacheKey('default', 'student', student.id, 'overview'),
        liveCacheKey,
      ]),
    ]);

    const sub = (qr as unknown as { subject?: { code?: string; name?: string } | null }).subject;
    sendJson(res, 200, {
      ok: true,
      verificationStatus: 'verified',
      checkedInAt: checkedAtIso,
      subjectCode: sub?.code ?? null,
      subjectName: sub?.name ?? null,
      sessionDate: qr.session_date,
      distanceMeters,
    });
    return true;
  }

  // 7. POST /api/presence/student/assist-request -> Teacher-assisted verification fallback with mandatory reason
  if (subPath === '/student/assist-request' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const sessionId = String(body.sessionId ?? '').trim();
    const issueType = String(body.issueType ?? 'location_unavailable').trim();
    const reason = String(body.reason ?? '').trim();

    if (!sessionId || reason.length < 5) {
      return sendJson(res, 400, { error: 'Live session ID and a clear explanation (min 5 characters) are required.' }), true;
    }

    const { data: qr } = await db
      .from('qr_attendance_tokens')
      .select('id, teacher_id, division_id, batch_id, is_active, expires_at, finalized_session_id')
      .eq('id', sessionId)
      .maybeSingle();

    if (!qr || qr.division_id !== student.division_id || (qr.batch_id && qr.batch_id !== student.batch_id)) {
      return sendJson(res, 404, { error: 'Active class session not found for your enrollment.' }), true;
    }
    if (qr.finalized_session_id) {
      return sendJson(res, 409, { error: 'Session already finalized. Submit an Attendance Correction request instead.' }), true;
    }

    const { data: existing } = await db
      .from('qr_checkins')
      .select('verification_status')
      .eq('qr_token_id', sessionId)
      .eq('student_id', student.id)
      .maybeSingle();

    if (existing && (existing.verification_status === 'verified' || existing.verification_status === 'assisted_verified')) {
      return sendJson(res, 409, { error: 'Your attendance for this session is already verified.' }), true;
    }

    const nowIso = new Date().toISOString();
    const fullReason = `[${issueType}] ${reason}`.slice(0, 240);
    await db.from('qr_checkins').upsert(
      {
        qr_token_id: sessionId,
        student_id: student.id,
        verification_status: 'pending_teacher',
        verification_method: 'teacher_assisted',
        failure_reason: fullReason,
        checked_in_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: 'qr_token_id,student_id' }
    );

    const liveCacheKey = `${buildCacheKey('default', 'teacher', String(qr.teacher_id), 'pg_live')}:${sessionId}`;
    await Promise.all([
      recordPresenceAttempt({
        qrTokenId: sessionId,
        studentId: student.id,
        outcome: 'pending_teacher',
        failureCode: issueType.toUpperCase(),
        failureReason: fullReason,
        deviceVerified: false,
      }),
      redisDeleteKeys([liveCacheKey]),
    ]);

    sendJson(res, 200, { ok: true, verificationStatus: 'pending_teacher' });
    return true;
  }

  return false;
}
