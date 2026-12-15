import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerConfig, getServerDb, invalidateInstitutionSettingsCache } from '../lib/env';
import { readJsonBody, sendJson } from '../lib/http';
import {
  invalidateAttendanceMutationCaches,
  invalidateInstitutionSettingsRedisCache,
  invalidateNotificationUnreadCache,
  invalidateTimetableCaches,
} from '../lib/redis';
import { handleGatewayRpc } from '../services/rpcBridge';
import { getSessionFromRequest, verifyCsrfHeader } from '../services/sessions';

const HARD_BLOCKED_TABLES = new Set([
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
  const pathAndQuery = String(body.pathAndQuery ?? '');
  const preferHeader = typeof body.prefer === 'string' ? body.prefer : undefined;
  const payload = body.payload;

  if (!pathAndQuery.startsWith('/rest/v1/')) {
    return sendJson(res, 400, { error: 'Invalid REST path' }), true;
  }

  const parsedUrl = new URL(pathAndQuery, 'http://localhost');
  const relPath = parsedUrl.pathname.replace(/^\/rest\/v1\//, '');
  const isRpc = relPath.startsWith('rpc/');
  const targetName = isRpc ? relPath.slice(4) : relPath.split('/')[0];

  if (HARD_BLOCKED_TABLES.has(targetName)) {
    return sendJson(res, 403, { error: 'Direct access to protected security tables is prohibited.' }), true;
  }

  // Public catalog dropdown reads (GET only)
  if (!isRpc && method === 'GET' && PUBLIC_GET_TABLES.has(targetName)) {
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
  }

  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== 'active') {
    return sendJson(res, 401, { error: 'Active authenticated session required.' }), true;
  }

  if (method !== 'GET' && !verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: 'Invalid or missing CSRF header.' }), true;
  }

  const db = getServerDb();

  // Strictly block client writes to immutable audit / email / registration logs
  if (method !== 'GET' && ['security_audit_logs', 'email_delivery_logs', 'notification_outbox'].includes(targetName)) {
    return sendJson(res, 403, { error: 'Audit logs are immutable.' }), true;
  }

  if (session.role === 'admin' && session.hasVerifiedMfa && session.aalLevel !== 'aal2') {
    return sendJson(res, 403, { error: 'Administrator MFA (AAL2) step-up required.' }), true;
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
    if (targetName === 'institution_settings' && method !== 'GET') {
      invalidateInstitutionSettingsCache();
    }

    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res, {
      targetName,
      userId: session.userId,
    });
  }

  // Student least-privilege isolation
  if (session.role === 'student') {
    const { data: st } = await db
      .from('students')
      .select('id')
      .eq('profile_id', session.userId)
      .eq('verification_status', 'verified')
      .eq('is_active', true)
      .maybeSingle();

    if (!st) {
      return sendJson(res, 403, { error: 'Verified active student record required.' }), true;
    }

    if (isRpc) {
      if (targetName === 'get_student_subject_stats' && payload && typeof payload === 'object') {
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

    if (method === 'GET') {
      if (targetName === 'students') {
        parsedUrl.searchParams.set('id', `eq.${st.id}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (STUDENT_OWNED_TABLES.has(targetName)) {
        parsedUrl.searchParams.set('student_id', `eq.${st.id}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (targetName === 'notifications' || targetName === 'login_history' || targetName === 'trusted_devices') {
        parsedUrl.searchParams.set('user_id', `eq.${session.userId}`);
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res);
      }
      if (['subjects', 'time_slots', 'timetable_entries', 'academic_calendar', 'batches', 'teachers', 'announcements', 'attendance_sessions', 'fine_policies'].includes(targetName)) {
        return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res);
      }
      return sendJson(res, 403, { error: 'Access denied for student role.' }), true;
    }

    // Student allowed mutations: ONLY own leave_applications (insert/cancel), attendance_corrections (insert), profile safe fields, notifications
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
    if (targetName === 'leave_applications' && method === 'PATCH') {
      parsedUrl.searchParams.set('student_id', `eq.${st.id}`);
      const safePatch = { status: 'cancelled' };
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res, {
        targetName,
        userId: session.userId,
        studentId: st.id,
      });
    }
    if (targetName === 'notifications' && method === 'PATCH') {
      parsedUrl.searchParams.set('user_id', `eq.${session.userId}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, payload, preferHeader, res, {
        targetName,
        userId: session.userId,
      });
    }
    if (targetName === 'profiles' && method === 'PATCH' && payload && typeof payload === 'object') {
      const p = payload as Record<string, unknown>;
      const safePatch: Record<string, unknown> = {};
      for (const k of ['full_name', 'phone', 'avatar_url', 'notification_preferences', 'login_email_verification_enabled']) {
        if (k in p) safePatch[k] = p[k];
      }
      parsedUrl.searchParams.set('id', `eq.${session.userId}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res);
    }
    return sendJson(res, 403, { error: 'Unauthorized mutation for student role.' }), true;
  }

  // Teacher / HOD / Parent active roles
  if (['teacher', 'hod', 'parent'].includes(session.role)) {
    const blockedWrites = new Set(['institution_settings', 'departments', 'courses', 'academic_years', 'semesters', 'divisions', 'fine_policies', 'fine_assessments', 'fine_payments']);
    if (method !== 'GET' && blockedWrites.has(targetName)) {
      return sendJson(res, 403, { error: 'Administrator privileges required to modify institutional configuration.' }), true;
    }
    if (targetName === 'profiles' && method !== 'GET' && payload && typeof payload === 'object') {
      const p = payload as Record<string, unknown>;
      const safePatch: Record<string, unknown> = {};
      for (const k of ['full_name', 'phone', 'avatar_url', 'notification_preferences', 'login_email_verification_enabled']) {
        if (k in p) safePatch[k] = p[k];
      }
      parsedUrl.searchParams.set('id', `eq.${session.userId}`);
      return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, `${parsedUrl.pathname}${parsedUrl.search}`, safePatch, preferHeader, res);
    }
    return forwardRest(cfg.supabaseUrl, cfg.supabaseSecretKey, method, pathAndQuery, payload, preferHeader, res, {
      targetName,
      userId: session.userId,
    });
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

  const upstream = await fetch(`${supabaseUrl}${pathAndQuery}`, {
    method,
    headers,
    body: payload !== undefined && method !== 'GET' && method !== 'HEAD' ? JSON.stringify(payload) : undefined,
  });

  if (upstream.ok && method !== 'GET' && method !== 'HEAD' && mutationCtx) {
    await runPostCommitInvalidation(mutationCtx, method, payload);
  }

  const text = await upstream.text();
  res.statusCode = upstream.status;
  res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const contentRange = upstream.headers.get('content-range');
  if (contentRange) res.setHeader('Content-Range', contentRange);
  res.end(text);
  return true;
}
