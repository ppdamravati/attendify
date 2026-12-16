import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerDb } from '../lib/env';
import { hasForbiddenSelectEmbedding, readJsonBody, sendJson } from '../lib/http';
import { getSessionFromRequest, verifyCsrfHeader } from '../services/sessions';

/**
 * Trusted Backend Database Gateway (/api/db/query)
 * Enforces server-verified opaque session cookies + active account status + RBAC before
 * delegating queries via the private server-side database client.
 */
const PUBLIC_READ_TABLES = new Set([
  'departments',
  'courses',
  'academic_years',
  'semesters',
  'divisions',
  'institution_settings',
]);

const ACTIVE_READ_TABLES = new Set([
  'subjects',
  'time_slots',
  'academic_calendar',
  'batches',
  'teachers',
  'timetable_entries',
  'announcements',
]);

export async function handleDataRoute(
  subPath: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  if (subPath !== '/query' || req.method !== 'POST') {
    return false;
  }

  const body = await readJsonBody(req, 256_000);
  const table = String(body.table ?? '');
  const operation = String(body.operation ?? 'select');
  const selectCols = String(body.select ?? '*');
  const filters = Array.isArray(body.filters) ? (body.filters as Array<{ op: string; col: string; val: unknown }>) : [];
  const orders = Array.isArray(body.orders) ? (body.orders as Array<{ col: string; ascending?: boolean }>) : [];
  const limitNum = typeof body.limit === 'number' ? Math.min(1000, Math.max(1, body.limit)) : null;
  const payload = body.payload as Record<string, unknown> | Record<string, unknown>[] | undefined;

  const db = getServerDb();

  // Public catalog dropdown reads (no student PII or nested joins exposed)
  if (operation === 'select' && PUBLIC_READ_TABLES.has(table)) {
    if (hasForbiddenSelectEmbedding(selectCols, 'public')) {
      return sendJson(res, 403, { error: 'Nested resource joins are prohibited on public queries.' }), true;
    }
    let q = db.from(table).select(selectCols);
    for (const f of filters) {
      if (f.op === 'eq') q = q.eq(f.col, f.val);
    }
    for (const o of orders) {
      q = q.order(o.col, { ascending: o.ascending !== false });
    }
    if (limitNum) q = q.limit(limitNum);
    const { data, error } = await q;
    return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
  }

  // Every other table strictly requires an active authenticated session
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== 'active') {
    return sendJson(res, 403, { error: 'Active authenticated account required.' }), true;
  }

  if (operation !== 'select' && !verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: 'Invalid or missing CSRF header.' }), true;
  }

  if (hasForbiddenSelectEmbedding(selectCols, session.role === 'admin' ? 'admin' : 'non_admin')) {
    return sendJson(res, 403, { error: 'Requested resource embedding is prohibited.' }), true;
  }

  // Read-only active institutional tables
  if (operation === 'select' && ACTIVE_READ_TABLES.has(table)) {
    let q = db.from(table).select(selectCols);
    for (const f of filters) {
      if (f.op === 'eq') q = q.eq(f.col, f.val);
      if (f.op === 'in' && Array.isArray(f.val)) q = q.in(f.col, f.val);
    }
    for (const o of orders) {
      q = q.order(o.col, { ascending: o.ascending !== false });
    }
    if (limitNum) q = q.limit(limitNum);
    const { data, error } = await q;
    return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
  }

  // Own profile / login_history / trusted_devices / notifications scoped strictly to session.userId
  if (table === 'profiles' && operation === 'update' && payload && !Array.isArray(payload)) {
    const allowedPatch: Record<string, unknown> = {};
    for (const key of ['full_name', 'phone', 'avatar_url', 'notification_preferences', 'login_email_verification_enabled']) {
      if (key in payload) allowedPatch[key] = payload[key];
    }
    const { data, error } = await db.from('profiles').update(allowedPatch).eq('id', session.userId).select('*').single();
    return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
  }

  if (table === 'notifications') {
    if (operation === 'select') {
      const { data, error } = await db.from('notifications').select('*').eq('user_id', session.userId).order('created_at', { ascending: false }).limit(50);
      return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
    }
    if (operation === 'update' && payload && !Array.isArray(payload)) {
      const { data, error } = await db.from('notifications').update({ is_read: Boolean(payload.is_read ?? true) }).eq('user_id', session.userId).select('*');
      return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
    }
  }

  // Strict student isolation
  if (session.role === 'student') {
    const { data: st } = await db.from('students').select('id').eq('profile_id', session.userId).eq('verification_status', 'verified').eq('is_active', true).maybeSingle();
    if (!st) return sendJson(res, 403, { error: 'Verified student profile required.' }), true;

    if (table === 'rpc:get_student_subject_stats') {
      const { data, error } = await db.rpc('get_student_subject_stats', { p_student_id: st.id });
      return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
    }
    if (operation === 'select' && ['attendance_records', 'leave_applications', 'attendance_corrections', 'student_enrollments', 'fine_assessments'].includes(table)) {
      const { data, error } = await db.from(table).select(selectCols).eq('student_id', st.id).limit(limitNum ?? 200);
      return sendJson(res, error ? 400 : 200, { data, error: error?.message ?? null }), true;
    }
    return sendJson(res, 403, { error: 'Unauthorized operation for student role.' }), true;
  }

  return sendJson(res, 403, { error: 'Operation requires specialized authorized endpoint.' }), true;
}
