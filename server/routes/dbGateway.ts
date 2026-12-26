import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerConfig, getServerDb, invalidateInstitutionSettingsCache, requestDatabase } from '../lib/env';
import { consumeRateLimit, getIpHash, hasForbiddenSelectEmbedding, logSecurityEvent, readJsonBody, sendJson } from '../lib/http';
import {
  invalidateAttendanceMutationCaches,
  invalidateInstitutionSettingsRedisCache,
  invalidateNotificationUnreadCache,
  invalidateTimetableCaches,
} from '../lib/redis';
import { handleGatewayRpc } from '../services/rpcBridge';
import { enqueueBackgroundJob } from '../services/qstash';
import { getSessionFromRequest, isAdminMfaSatisfied, verifyCsrfHeader, type ActiveSessionContext } from '../services/sessions';

const HARD_BLOCKED_TABLES = new Set([
  'app_runtime_config', 'app_documents', 'native_auth_codes', 'native_refresh_tokens', 'activate_invited_teacher',
  'auth_credentials',
  'auth_sessions',
  'otp_challenges',
  'mfa_totp_factors',
  'mfa_recovery_codes',
  'auth_rate_limits',
]);

const PUBLIC_GET_TABLES = new Set([
  'departments',
  'courses',
  'academic_years',
  'semesters',
  'divisions',
  'institution_settings',
]);

const STUDENT_OWNED_TABLES = new Set([
  'attendance_records',
  'student_enrollments',
  'fine_assessments',
  'fine_payments',
  'leave_applications',
  'attendance_corrections',
  'qr_checkins',
]);

const TEACHER_GET_TABLES = new Set([
  'subjects',
  'time_slots',
  'timetable_entries',
  'academic_calendar',
  'batches',
  'teachers',
  'announcements',
  'attendance_sessions',
  'attendance_records',
  'students',
  'student_enrollments',
  'teacher_subject_assignments',
  'attendance_drafts',
  'attendance_corrections',
  'leave_applications',
  'qr_attendance_tokens',
  'qr_checkins',
  'departments',
  'courses',
  'academic_years',
  'semesters',
  'divisions',
  'profiles',
]);

const HOD_GET_TABLES = new Set([
  'teachers',
  'courses',
  'departments',
  'subjects',
  'academic_years',
  'semesters',
  'divisions',
  'batches',
  'time_slots',
  'timetable_entries',
  'attendance_sessions',
  'attendance_records',
  'students',
  'student_enrollments',
  'attendance_corrections',
  'leave_applications',
  'announcements',
  'academic_calendar',
  'profiles',
]);

const PARENT_CATALOG_GET_TABLES = new Set([
  'announcements',
  'subjects',
  'time_slots',
  'timetable_entries',
  'academic_calendar',
  'fine_policies',
  'courses',
  'departments',
  'academic_years',
  'semesters',
  'divisions',
  'teachers',
  'attendance_sessions',
]);

const PARENT_STUDENT_SCOPED_TABLES = new Set([
  'attendance_records',
  'leave_applications',
  'fine_assessments',
  'fine_payments',
  'attendance_corrections',
]);

const SAFE_PROFILE_FIELDS = [
  'full_name',
  'phone',
  'avatar_url',
  'notification_preferences',
  'login_email_verification_enabled',
] as const;

function hasEncodedOrRawTraversal(raw: string): boolean {
  if (!raw.startsWith('/rest/v1/')) return true;
  if (/[\r\n\0\\]/.test(raw) || raw.includes('..') || raw.includes('//')) return true;
  if (/%(?:2e|2f|5c|00|25)/i.test(raw)) return true;

  let decoded = raw;
  for (let pass = 0; pass < 3; pass += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (/[\r\n\0\\]/.test(next) || next.includes('..') || next.includes('//')) return true;
      if (next === decoded) break;
      decoded = next;
    } catch {
      return true;
    }
  }
  return false;
}

function sanitizeSafeProfilePatch(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  const safePatch: Record<string, unknown> = {};
  for (const k of SAFE_PROFILE_FIELDS) {
    if (k in p) safePatch[k] = p[k];
  }
  return Object.keys(safePatch).length > 0 ? safePatch : null;
}

async function handleSharedSelfGateway(
  targetName: string,
  method: string,
  parsedUrl: URL,
  payload: unknown,
  preferHeader: string | undefined,
  session: ActiveSessionContext,
  cfg: ReturnType<typeof getServerConfig>,
  res: ServerResponse
): Promise<boolean | null> {
  if (method === 'GET' && ['notifications', 'login_history', 'trusted_devices'].includes(targetName)) {
    parsedUrl.searchParams.set('user_id', `eq.${session.userId}`);
    if (targetName === 'trusted_devices') {
      parsedUrl.searchParams.set(
        'select',
        'id,user_id,device_label,user_agent_summary,first_seen_at,last_seen_at,expires_at,is_trusted'
      );
    }
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
  }

  if (targetName === 'notifications' && method === 'PATCH') {
    parsedUrl.searchParams.set('user_id', `eq.${session.userId}`);
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
      targetName,
      userId: session.userId,
    });
  }

  if (targetName === 'trusted_devices' && method === 'DELETE') {
    parsedUrl.searchParams.set('user_id', `eq.${session.userId}`);
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
      targetName,
      userId: session.userId,
    });
  }

  if (targetName === 'profiles' && method === 'PATCH') {
    const safePatch = sanitizeSafeProfilePatch(payload);
    if (!safePatch) {
      return sendJson(res, 400, { error: 'No permitted profile fields supplied.' }), true;
    }
    parsedUrl.searchParams.set('id', `eq.${session.userId}`);
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res);
  }

  return null;
}

export async function handleRestGateway(
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  if (req.method !== 'POST') {
    return false;
  }

  const cfg = getServerConfig();
  if (!cfg.supabaseUrl || !cfg.supabaseSecretKey) {
    return sendJson(res, 503, { error: 'Database configuration missing on server.' }), true;
  }

  const body = await readJsonBody(req, 512_000);
  const method = String(body.method ?? 'GET').toUpperCase();
  if (!['GET', 'POST', 'PATCH', 'DELETE', 'HEAD'].includes(method)) {
    return sendJson(res, 405, { error: 'Unsupported HTTP method.' }), true;
  }

  const rawPathAndQuery = String(body.pathAndQuery ?? '');
  const preferHeader = typeof body.prefer === 'string' ? body.prefer : undefined;
  const payload = body.payload;

  if (hasEncodedOrRawTraversal(rawPathAndQuery)) {
    return sendJson(res, 400, { error: 'Invalid REST path' }), true;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawPathAndQuery, 'http://localhost');
  } catch {
    return sendJson(res, 400, { error: 'Malformed REST path' }), true;
  }
  if (parsedUrl.origin !== 'http://localhost' || !parsedUrl.pathname.startsWith('/rest/v1/')) {
    return sendJson(res, 400, { error: 'Invalid REST target path' }), true;
  }

  const pathAndQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
  const relPath = parsedUrl.pathname.replace(/^\/rest\/v1\//, '').replace(/\/+$/, '');
  const isRpc = relPath.startsWith('rpc/');
  const targetName = isRpc ? relPath.slice(4) : relPath;

  if (!/^[a-z0-9_]+$/.test(targetName)) {
    return sendJson(res, 400, { error: 'Malformed REST resource identifier.' }), true;
  }

  if (HARD_BLOCKED_TABLES.has(targetName)) {
    return sendJson(res, 403, { error: 'Direct access to protected security tables is prohibited.' }), true;
  }

  const selectParam = parsedUrl.searchParams.get('select');

  // Public catalog dropdown reads (GET only, no resource embedding permitted)
  if (!isRpc && method === 'GET' && PUBLIC_GET_TABLES.has(targetName)) {
    if (hasForbiddenSelectEmbedding(selectParam, 'public')) {
      return sendJson(res, 403, { error: 'Nested resource joins are not permitted on public queries.' }), true;
    }
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
  }

  // Public landing demo inquiry form (rate-limited, strict payload whitelist)
  if (!isRpc && method === 'POST' && targetName === 'demo_requests' && payload && typeof payload === 'object') {
    const rl = await consumeRateLimit(`demo_req:${getIpHash(req)}`, 8, 3600, 900);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Too many requests. Please wait before submitting again.' }), true;
    }
    const p = payload as Record<string, unknown>;
    const safeDemo = {
      full_name: String(p.full_name ?? '').trim().slice(0, 120),
      email: String(p.email ?? '').trim().toLowerCase().slice(0, 160),
      institution_name: String(p.institution_name ?? '').trim().slice(0, 180),
      role_title: p.role_title ? String(p.role_title).trim().slice(0, 120) : null,
      student_count_range: p.student_count_range ? String(p.student_count_range).trim().slice(0, 60) : null,
      message: p.message ? String(p.message).trim().slice(0, 1200) : null,
    };
    if (!safeDemo.full_name || !safeDemo.email || !safeDemo.institution_name) {
      return sendJson(res, 400, { error: 'Missing required demo request fields.' }), true;
    }
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, 'POST', '/rest/v1/demo_requests', safeDemo, preferHeader, res);
  }

  // Public invite preview lookup RPC (read-only token preview)
  if (isRpc && method === 'POST' && targetName === 'lookup_teacher_invitation' && payload && typeof payload === 'object') {
    const pToken = String((payload as Record<string, unknown>).p_token ?? '').trim();
    if (!pToken) {
      return sendJson(res, 400, { error: 'Invitation token required.' }), true;
    }
    return forwardRest(
      cfg.supabaseUrl,
      cfg.supabaseSecretKey,
      'POST',
      '/rest/v1/rpc/lookup_teacher_invitation',
      { p_token: pToken },
      preferHeader,
      res
    );
  }

  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== 'active') {
    return sendJson(res, 401, { error: 'Active authenticated session required.' }), true;
  }

  if (method !== 'GET' && !verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: 'Invalid or missing CSRF header.' }), true;
  }

  const db = getServerDb();

  // Strictly block client writes to immutable audit / email / registration / PresenceGuard server-only logs
  if (
    method !== 'GET' &&
    ['security_audit_logs', 'email_delivery_logs', 'notification_outbox', 'presence_guard_attempts', 'attendance_device_requests', 'campus_locations'].includes(
      targetName
    )
  ) {
    return sendJson(res, 403, { error: 'This security table cannot be modified directly.' }), true;
  }

  // Never allow qr_secret_salt projection on qr_attendance_tokens via REST gateway
  if (targetName === 'qr_attendance_tokens' && method === 'GET') {
    const safeQrCols =
      'id,teacher_id,subject_id,division_id,batch_id,academic_year_id,semester_id,session_date,time_slot_id,lecture_type,token_code,short_pin,expires_at,is_active,finalized_session_id,session_mode,rotation_seconds,started_at,ended_at,campus_snapshot,teacher_notes,created_at';
    if (!selectParam || selectParam.includes('*') || selectParam.includes('qr_secret_salt')) {
      parsedUrl.searchParams.set('select', safeQrCols);
    }
  }

  if (session.role === 'admin' && !(await isAdminMfaSatisfied(session))) {
    return sendJson(res, 403, { error: 'Administrator MFA (AAL2) enrollment and verification required.' }), true;
  }

  if (hasForbiddenSelectEmbedding(selectParam, session.role === 'admin' ? 'admin' : 'non_admin')) {
    return sendJson(res, 403, { error: 'Requested resource embedding is prohibited.' }), true;
  }

  // Handle SQL RPCs server-side via rpcBridge using the verified server session identity
  if (isRpc) {
    const rpcHandled = await handleGatewayRpc(
      targetName,
      (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>,
      session,
      res
    );
    if (rpcHandled) return true;
  }

  // Admin: already AAL2 verified above when TOTP enrolled
  if (session.role === 'admin') {
    let forwardPayload = payload;
    if (targetName === 'institution_settings' && method !== 'GET') {
      // Campus & Attendance Security fields MUST be updated via /api/admin/campus-security so old/new audit diffs are captured
      if (forwardPayload && typeof forwardPayload === 'object' && !Array.isArray(forwardPayload)) {
        const sanitized = { ...(forwardPayload as Record<string, unknown>) };
        for (const k of [
          'enable_presence_guard',
          'campus_name',
          'campus_latitude',
          'campus_longitude',
          'campus_radius_meters',
          'geofencing_enabled',
          'max_location_accuracy_meters',
          'approved_attendance_devices_limit',
          'live_attendance_session_minutes',
        ]) {
          delete sanitized[k];
        }
        forwardPayload = sanitized;
      }
      invalidateInstitutionSettingsCache();
    }

    if (method !== 'GET') {
      void logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'ADMIN_ACTION',
        outcome: 'success',
        severity: method === 'DELETE' ? 'warning' : 'info',
        targetResource: targetName,
        ipHash: getIpHash(req),
        metadata: { method, target: targetName },
      });
    }

    return forwardRest(
      cfg.supabaseUrl,
      cfg.supabaseSecretKey,
      method,
      `${parsedUrl.pathname}${parsedUrl.search}`,
      forwardPayload,
      preferHeader,
      res,
      {
        targetName,
        userId: session.userId,
      }
    );
  }

  // Student least-privilege isolation
  if (session.role === 'student') {
    let studentId = session.studentId;
    if (studentId === undefined) {
      const { data: st, error: stErr } = await db
        .from('students')
        .select('id')
        .eq('profile_id', session.userId)
        .eq('verification_status', 'verified')
        .eq('is_active', true)
        .maybeSingle();

      if (stErr) {
        const isTimeout = /abort|timeout|timed out/i.test(stErr.message);
        return sendJson(res, isTimeout ? 504 : 503, {
          error: isTimeout ? 'Database lookup timed out.' : 'Database connection temporarily unavailable.',
        }), true;
      }
      studentId = st?.id ?? null;
    }

    if (!studentId) {
      return sendJson(res, 403, { error: 'Verified active student record required.' }), true;
    }
    const st = { id: studentId };

    if (isRpc) {
      if (targetName === 'get_student_subject_stats' && payload && typeof payload === 'object') {
        const requestedId = (payload as Record<string, unknown>).p_student_id;
        if (typeof requestedId === 'string' && requestedId && requestedId !== st.id) {
          return sendJson(res, 403, { error: 'Students may only view their own attendance statistics.' }), true;
        }
        const safePayload = { ...(payload as Record<string, unknown>), p_student_id: st.id };
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safePayload, preferHeader, res);
      }
      if (['student_qr_checkin'].includes(targetName)) {
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res, {
          targetName,
          userId: session.userId,
          studentId: st.id,
        });
      }
      return sendJson(res, 403, { error: 'Unauthorized RPC for student role.' }), true;
    }

    const sharedHandled = await handleSharedSelfGateway(targetName, method, parsedUrl, payload, preferHeader, session, cfg, res);
    if (sharedHandled !== null) return sharedHandled;

    if (method === 'GET') {
      if (targetName === 'students') {
        const reqId = parsedUrl.searchParams.get('id');
        if (reqId && reqId !== `eq.${st.id}`) {
          return sendJson(res, 403, { error: 'Students may only read their own record.' }), true;
        }
        parsedUrl.searchParams.set('id', `eq.${st.id}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (STUDENT_OWNED_TABLES.has(targetName)) {
        const reqStudentId = parsedUrl.searchParams.get('student_id');
        if (reqStudentId && reqStudentId !== `eq.${st.id}`) {
          return sendJson(res, 403, { error: 'Access to another student record is prohibited.' }), true;
        }
        parsedUrl.searchParams.set('student_id', `eq.${st.id}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (['subjects', 'time_slots', 'timetable_entries', 'academic_calendar', 'batches', 'teachers', 'announcements', 'attendance_sessions', 'fine_policies'].includes(targetName)) {
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
      }
      return sendJson(res, 403, { error: 'Access denied for student role.' }), true;
    }

    // Student allowed mutations: ONLY own leave_applications (insert/cancel), attendance_corrections (insert), fine_assessments (dispute), profile_change_requests (insert)
    if (['leave_applications', 'attendance_corrections'].includes(targetName) && method === 'POST') {
      const safeBody = Array.isArray(payload)
        ? payload.map((row) => ({ ...(row as Record<string, unknown>), student_id: st.id }))
        : { ...(payload as Record<string, unknown>), student_id: st.id };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safeBody, preferHeader, res, {
        targetName,
        userId: session.userId,
        studentId: st.id,
      });
    }
    if (targetName === 'profile_change_requests' && method === 'POST' && payload && typeof payload === 'object') {
      const p = payload as Record<string, unknown>;
      const safeBody = {
        user_id: session.userId,
        student_id: st.id,
        requested_changes: p.requested_changes ?? {},
        reason: String(p.reason ?? '').trim().slice(0, 500),
      };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safeBody, preferHeader, res);
    }
    if (targetName === 'leave_applications' && method === 'PATCH') {
      parsedUrl.searchParams.set('student_id', `eq.${st.id}`);
      const safePatch = { status: 'cancelled' };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res, {
        targetName,
        userId: session.userId,
        studentId: st.id,
      });
    }
    if (targetName === 'fine_assessments' && method === 'PATCH' && payload && typeof payload === 'object') {
      const p = payload as Record<string, unknown>;
      parsedUrl.searchParams.set('student_id', `eq.${st.id}`);
      const safePatch = {
        status: 'disputed',
        dispute_reason: String(p.dispute_reason ?? '').trim().slice(0, 500),
      };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res, {
        targetName,
        userId: session.userId,
        studentId: st.id,
      });
    }
    return sendJson(res, 403, { error: 'Unauthorized mutation for student role.' }), true;
  }

  // Strict explicit RBAC for teacher role
  if (session.role === 'teacher') {
    if (isRpc) {
      return sendJson(res, 403, { error: 'Unauthorized RPC for teacher role.' }), true;
    }

    const { data: tRow, error: tErr } = await db
      .from('teachers')
      .select('id, approval_status, is_active')
      .eq('profile_id', session.userId)
      .maybeSingle();

    if (tErr) {
      const isTimeout = /abort|timeout|timed out/i.test(tErr.message);
      return sendJson(res, isTimeout ? 504 : 503, {
        error: isTimeout ? 'Database lookup timed out.' : 'Database connection temporarily unavailable.',
      }), true;
    }
    if (!tRow || tRow.approval_status !== 'approved' || !tRow.is_active) {
      return sendJson(res, 403, { error: 'Active approved teacher record required.' }), true;
    }

    const sharedHandled = await handleSharedSelfGateway(targetName, method, parsedUrl, payload, preferHeader, session, cfg, res);
    if (sharedHandled !== null) return sharedHandled;

    if (method === 'GET') {
      if (!TEACHER_GET_TABLES.has(targetName)) {
        return sendJson(res, 403, { error: 'Access denied for teacher role.' }), true;
      }
      if (targetName === 'attendance_drafts' || targetName === 'qr_attendance_tokens') {
        const reqTeacher = parsedUrl.searchParams.get('teacher_id');
        if (reqTeacher && reqTeacher !== `eq.${tRow.id}`) {
          return sendJson(res, 403, { error: 'Teachers may only access their own drafts and QR tokens.' }), true;
        }
        parsedUrl.searchParams.set('teacher_id', `eq.${tRow.id}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (targetName === 'qr_checkins') {
        const tokenFilter = parsedUrl.searchParams.get('qr_token_id');
        const tokenId = tokenFilter?.startsWith('eq.') ? tokenFilter.slice(3) : null;
        if (!tokenId) {
          return sendJson(res, 403, { error: 'QR check-in reads require an owned qr_token_id filter.' }), true;
        }
        const { data: ownTok } = await db
          .from('qr_attendance_tokens')
          .select('id')
          .eq('id', tokenId)
          .eq('teacher_id', tRow.id)
          .maybeSingle();
        if (!ownTok) {
          return sendJson(res, 403, { error: 'You do not own the requested QR attendance token.' }), true;
        }
      }
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
    }

    if (targetName === 'attendance_drafts' && ['POST', 'PATCH', 'DELETE'].includes(method)) {
      parsedUrl.searchParams.set('teacher_id', `eq.${tRow.id}`);
      const safePayload =
        method === 'POST' && payload && typeof payload === 'object'
          ? { ...(payload as Record<string, unknown>), teacher_id: tRow.id }
          : payload;
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePayload, preferHeader, res, {
        targetName,
        userId: session.userId,
      });
    }

    if (targetName === 'qr_attendance_tokens' && ['POST', 'PATCH', 'DELETE'].includes(method)) {
      if (method === 'POST' && payload && typeof payload === 'object') {
        const safePayload = { ...(payload as Record<string, unknown>), teacher_id: tRow.id };
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safePayload, preferHeader, res, {
          targetName,
          userId: session.userId,
        });
      }
      parsedUrl.searchParams.set('teacher_id', `eq.${tRow.id}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
        targetName,
        userId: session.userId,
      });
    }

    if (targetName === 'teacher_subject_assignments' && method === 'DELETE') {
      parsedUrl.searchParams.set('teacher_id', `eq.${tRow.id}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
        targetName,
        userId: session.userId,
      });
    }

    if (targetName === 'timetable_entries' && ['POST', 'PATCH'].includes(method) && payload && typeof payload === 'object') {
      const p = payload as Record<string, unknown>;
      if (typeof p.teacher_id === 'string' && p.teacher_id && p.teacher_id !== tRow.id) {
        return sendJson(res, 403, { error: 'Teachers may only manage their own timetable entries.' }), true;
      }
      if (method === 'PATCH') {
        parsedUrl.searchParams.set('teacher_id', `eq.${tRow.id}`);
      }
      const safeBody = { ...p, teacher_id: tRow.id };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safeBody, preferHeader, res, {
        targetName,
        userId: session.userId,
      });
    }

    return sendJson(res, 403, { error: 'Unauthorized mutation for teacher role.' }), true;
  }

  // Strict explicit RBAC for HOD role
  if (session.role === 'hod') {
    if (isRpc) {
      return sendJson(res, 403, { error: 'Unauthorized RPC for HOD role.' }), true;
    }

    const { data: hodRows, error: hodErr } = await db
      .from('hod_departments')
      .select('department_id')
      .eq('profile_id', session.userId);

    if (hodErr) {
      const isTimeout = /abort|timeout|timed out/i.test(hodErr.message);
      return sendJson(res, isTimeout ? 504 : 503, {
        error: isTimeout ? 'Database lookup timed out.' : 'Database connection temporarily unavailable.',
      }), true;
    }
    const hodDeptIds = (hodRows ?? []).map((r) => String(r.department_id)).filter(Boolean);
    if (hodDeptIds.length === 0) {
      return sendJson(res, 403, { error: 'Active department assignment required for HOD access.' }), true;
    }

    const sharedHandled = await handleSharedSelfGateway(targetName, method, parsedUrl, payload, preferHeader, session, cfg, res);
    if (sharedHandled !== null) return sharedHandled;

    if (method === 'GET') {
      if (!HOD_GET_TABLES.has(targetName)) {
        return sendJson(res, 403, { error: 'Access denied for HOD role.' }), true;
      }
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
    }

    if (targetName === 'announcements' && method === 'POST' && payload && typeof payload === 'object') {
      const p = payload as Record<string, unknown>;
      const deptId = String(p.target_department_id ?? '');
      if (!deptId || !hodDeptIds.includes(deptId)) {
        return sendJson(res, 403, { error: 'HOD announcements must target an assigned department.' }), true;
      }
      const safeBody = {
        ...p,
        target_scope: 'department',
        target_department_id: deptId,
        created_by: session.userId,
      };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, safeBody, preferHeader, res, {
        targetName,
        userId: session.userId,
      });
    }

    return sendJson(res, 403, { error: 'Unauthorized mutation for HOD role.' }), true;
  }

  // Strict explicit RBAC for Parent role
  if (session.role === 'parent') {
    const { data: links, error: linkErr } = await db
      .from('parent_student_links')
      .select('student_id')
      .eq('parent_profile_id', session.userId)
      .eq('verification_status', 'verified');

    if (linkErr) {
      const isTimeout = /abort|timeout|timed out/i.test(linkErr.message);
      return sendJson(res, isTimeout ? 504 : 503, {
        error: isTimeout ? 'Database lookup timed out.' : 'Database connection temporarily unavailable.',
      }), true;
    }
    const linkedStudentIds = (links ?? []).map((l) => String(l.student_id)).filter(Boolean);

    if (isRpc) {
      if (targetName === 'get_student_subject_stats' && payload && typeof payload === 'object') {
        const reqStudent = String((payload as Record<string, unknown>).p_student_id ?? '');
        if (!reqStudent || !linkedStudentIds.includes(reqStudent)) {
          return sendJson(res, 403, { error: 'Parent access is restricted to verified linked students.' }), true;
        }
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, { p_student_id: reqStudent }, preferHeader, res);
      }
      return sendJson(res, 403, { error: 'Unauthorized RPC for parent role.' }), true;
    }

    const sharedHandled = await handleSharedSelfGateway(targetName, method, parsedUrl, payload, preferHeader, session, cfg, res);
    if (sharedHandled !== null) return sharedHandled;

    if (method === 'GET') {
      if (PARENT_STUDENT_SCOPED_TABLES.has(targetName)) {
        if (linkedStudentIds.length === 0) {
          return sendJson(res, 403, { error: 'No verified student links found for parent account.' }), true;
        }
        const reqStudent = parsedUrl.searchParams.get('student_id');
        if (reqStudent) {
          const singleId = reqStudent.startsWith('eq.') ? reqStudent.slice(3) : null;
          if (!singleId || !linkedStudentIds.includes(singleId)) {
            return sendJson(res, 403, { error: 'Access denied for unlinked student record.' }), true;
          }
        } else {
          parsedUrl.searchParams.set('student_id', `in.(${linkedStudentIds.join(',')})`);
        }
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (PARENT_CATALOG_GET_TABLES.has(targetName)) {
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
      }
      return sendJson(res, 403, { error: 'Access denied for parent role.' }), true;
    }

    return sendJson(res, 403, { error: 'Unauthorized mutation for parent role.' }), true;
  }

  return sendJson(res, 403, { error: 'Forbidden' }), true;
}

async function runPostCommitInvalidation(
  ctx: { targetName?: string; userId?: string; studentId?: string } | undefined,
  method: string,
  payload: unknown
): Promise<void> {
  if (!ctx?.targetName || method === 'GET' || method === 'HEAD') return;
  const target = ctx.targetName;
  const db = getServerDb();

  try {
    if (target === 'institution_settings') {
      await invalidateInstitutionSettingsRedisCache();
      return;
    }

    if (target === 'notifications' && ctx.userId) {
      await invalidateNotificationUnreadCache(ctx.userId);
      return;
    }

    if (['timetable_entries', 'time_slots', 'subjects', 'divisions', 'batches', 'academic_calendar', 'announcements'].includes(target)) {
      await Promise.all([
        invalidateTimetableCaches(),
        invalidateAttendanceMutationCaches({ studentIds: [], teacherId: null }),
      ]);

      // Queue batched timetable change or announcement push notifications asynchronously via QStash outbox
      const pObj = payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
      if (target === 'timetable_entries' && pObj?.division_id) {
        const divId = String(pObj.division_id);
        const { data: stRows } = await db
          .from('students')
          .select('profile_id')
          .eq('division_id', divId)
          .eq('is_active', true)
          .eq('verification_status', 'verified')
          .limit(300);
        const userIds = (stRows ?? []).map((r) => r.profile_id).filter(Boolean) as string[];
        if (userIds.length > 0) {
          await enqueueBackgroundJob({
            jobType: 'timetable_change_batch',
            idempotencyKey: `tt_change:${divId}:${Math.floor(Date.now() / 10_000)}`,
            channel: 'push',
            payload: {
              userIds,
              insertInApp: true,
              title: 'Timetable Schedule Updated',
              body: 'Your class timetable was updated. Open Attendify to view the latest schedule.',
              category: 'timetable',
              link: '/student/timetable',
              preferenceKey: 'timetable_changes',
            },
          });
        }
      } else if (target === 'announcements' && method === 'POST' && pObj) {
        let q = db.from('profiles').select('id').eq('status', 'active').limit(450);
        if (pObj.target_scope === 'students') q = q.eq('role', 'student');
        const { data: profRows } = await q;
        const userIds = (profRows ?? []).map((r) => String(r.id)).filter(Boolean);
        if (userIds.length > 0) {
          await enqueueBackgroundJob({
            jobType: 'announcement_broadcast_batch',
            idempotencyKey: `ann_push:${Date.now()}`,
            channel: 'push',
            payload: {
              userIds,
              insertInApp: true,
              title: String(pObj.title ?? 'New Institutional Announcement').slice(0, 80),
              body: 'A new notice was published in Attendify. Tap to read details.',
              category: 'announcement',
              link: '/',
              preferenceKey: 'announcements',
            },
          });
        }
      }
      return;
    }

    if (
      [
        'submit_attendance_atomic',
        'update_session_attendance_within_window',
        'review_attendance_correction',
        'submit_teacher_correction',
        'review_leave_application',
        'student_qr_checkin',
        'attendance_records',
        'attendance_sessions',
        'attendance_corrections',
        'leave_applications',
        'attendance_drafts',
      ].includes(target)
    ) {
      const studentIds = new Set<string>();
      if (ctx.studentId) studentIds.add(ctx.studentId);

      const pObj = payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
      if (pObj) {
        if (typeof pObj.p_student_id === 'string') studentIds.add(pObj.p_student_id);
        if (typeof pObj.student_id === 'string') studentIds.add(pObj.student_id);
        if (Array.isArray(pObj.p_records)) {
          for (const rec of pObj.p_records) {
            if (rec && typeof rec === 'object' && typeof (rec as Record<string, unknown>).student_id === 'string') {
              studentIds.add((rec as Record<string, unknown>).student_id as string);
            }
          }
        }
        const sessionId = (pObj.p_session_id || pObj.session_id) as string | undefined;
        if (sessionId && studentIds.size === 0) {
          const { data: recs } = await db.from('attendance_records').select('student_id').eq('session_id', sessionId).limit(300);
          (recs ?? []).forEach((r) => studentIds.add(r.student_id));
        }
      }

      let teacherId: string | null = null;
      if (ctx.userId) {
        const { data: tRow } = await db.from('teachers').select('id').eq('profile_id', ctx.userId).maybeSingle();
        teacherId = tRow?.id ?? null;
      }

      await invalidateAttendanceMutationCaches({
        studentIds: [...studentIds],
        teacherId,
      });
    }
  } catch {
    // Non-fatal: cache TTL bounds eventual consistency if Redis is temporarily unavailable
  }
}

async function forwardRest(
  supabaseUrl: string,
  secretKey: string,
  method: string,
  pathAndQuery: string,
  payload: unknown,
  preferHeader: string | undefined,
  res: ServerResponse,
  mutationCtx?: { targetName?: string; userId?: string; studentId?: string }
): Promise<boolean> {
  const headers: Record<string, string> = {
    apikey: secretKey,
    Accept: 'application/json',
  };
  if (preferHeader) headers.Prefer = preferHeader;
  if (payload !== undefined && method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);

  let upstream: Response;
  try {
    upstream = await requestDatabase(`${supabaseUrl}${pathAndQuery}`, {
      method,
      headers,
      body: payload !== undefined && method !== 'GET' && method !== 'HEAD' ? JSON.stringify(payload) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return sendJson(
      res,
      isTimeout ? 504 : 503,
      {
        error: isTimeout
          ? 'Database gateway request timed out.'
          : 'Unable to connect to upstream database service.',
      }
    ), true;
  }
  clearTimeout(timer);

  if (upstream.ok && method !== 'GET' && method !== 'HEAD' && mutationCtx) {
    await runPostCommitInvalidation(mutationCtx, method, payload);
  }

  const text = await upstream.text();
  const contentType = upstream.headers.get('content-type') || 'application/json';
  if (upstream.status >= 500 && !contentType.includes('application/json')) {
    const mappedStatus = upstream.status === 502 || upstream.status === 503 || upstream.status === 504 ? upstream.status : 502;
    return sendJson(res, mappedStatus, {
      error: `Upstream database error (HTTP ${upstream.status}). Please retry.`,
    }), true;
  }

  res.statusCode = upstream.status;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  const contentRange = upstream.headers.get('content-range');
  if (contentRange) res.setHeader('Content-Range', contentRange);
  res.end(text);
  return true;
}
