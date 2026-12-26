import { z } from 'zod';
import { getServerDb } from '../lib/env';
import { maskEmail } from '../lib/crypto';
import { getRedisRecentActiveUserIds, pingRedisHealth } from '../lib/redis';
import { inferSecurityOutcome, sanitizeAuditMetadata, type SecurityOutcome } from '../lib/http';

export type LiveActivityRoleFilter = 'all' | 'admin' | 'teacher' | 'student' | 'hod' | 'parent';
export type LiveActivityCategory =
  | 'all'
  | 'auth_success'
  | 'auth_logout'
  | 'auth_failure'
  | 'account_status'
  | 'password_change'
  | 'mfa_change'
  | 'attendance_submission'
  | 'attendance_correction'
  | 'leave_decision'
  | 'admin_action';
export type LiveActivityOutcomeFilter = 'all' | SecurityOutcome;
export type LiveActivityRange = '1h' | '24h' | '7d' | '30d' | 'custom';

export interface LiveActivityQueryInput {
  page: number;
  pageSize: number;
  search: string;
  role: LiveActivityRoleFilter;
  eventCategory: LiveActivityCategory;
  outcome: LiveActivityOutcomeFilter;
  range: LiveActivityRange;
  from?: string;
  to?: string;
}

export interface LiveActivityEventItem {
  id: string;
  timestamp: string;
  actorName: string;
  actorEmailMasked: string | null;
  role: string;
  eventType: string;
  eventCategory: Exclude<LiveActivityCategory, 'all'>;
  eventLabel: string;
  outcome: SecurityOutcome;
  summary: string;
  networkTag: string | null;
  source: 'security_audit' | 'activity_log';
}

export interface LiveOnlineUserItem {
  userId: string;
  name: string;
  emailMasked: string | null;
  role: string;
  channel: 'web' | 'android_native';
  aalLevel: 'aal1' | 'aal2';
  deviceLabel: string | null;
  lastActivityAt: string;
  window: 'now_2m' | 'recent_5m' | 'recent_30m';
}

export type LiveEventCategoryCounts = Record<Exclude<LiveActivityCategory, 'all'>, number>;

export interface LiveActivityResponse {
  generatedAt: string;
  onlinePresenceMode: 'estimated';
  onlinePresenceLabel: string;
  pollIntervalSeconds: number;
  accountCounts: {
    total: number;
    byRole: {
      admin: number;
      teacher: number;
      student: number;
      hod: number;
      parent: number;
    };
    byStatus: {
      active: number;
      inactive: number;
      suspended: number;
      disabled: number;
      pending: number;
      rejected: number;
    };
  };
  presenceCounts: {
    activeNowEstimated: number;
    onlineLast5mEstimated: number;
    onlineLast30mEstimated: number;
    activeSessionRowsLast30m: number;
    redisPresenceActiveLast30m: number;
  };
  onlineUsers: LiveOnlineUserItem[];
  eventCategoryCounts24h: LiveEventCategoryCounts;
  systemSnapshot: {
    redisConnected: boolean;
    trustedDevicesActive: number;
    pushDevicesActive: number;
    pendingRegistrations: number;
    pendingCorrections: number;
    pendingLeaves: number;
    totalEvents24h: number;
  };
  authMetrics: {
    last1h: {
      logins: number;
      logouts: number;
      failedSignIns: number;
    };
    last24h: {
      logins: number;
      logouts: number;
      failedSignIns: number;
    };
  };
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    truncatedWindow: boolean;
  };
  events: LiveActivityEventItem[];
}

const QuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(10).max(50).default(25),
  search: z.string().trim().max(120).default(''),
  role: z.enum(['all', 'admin', 'teacher', 'student', 'hod', 'parent']).default('all'),
  eventCategory: z
    .enum([
      'all',
      'auth_success',
      'auth_logout',
      'auth_failure',
      'account_status',
      'password_change',
      'mfa_change',
      'attendance_submission',
      'attendance_correction',
      'leave_decision',
      'admin_action',
    ])
    .default('all'),
  outcome: z.enum(['all', 'success', 'failure', 'blocked', 'warning', 'info']).default('all'),
  range: z.enum(['1h', '24h', '7d', '30d', 'custom']).default('24h'),
  from: z.string().trim().max(64).optional(),
  to: z.string().trim().max(64).optional(),
});

const PENDING_STATUSES = new Set([
  'pending',
  'pending_email_verification',
  'pending_password_setup',
  'pending_admin_approval',
]);

const LOGIN_SUCCESS_EVENTS = new Set([
  'LOGIN_SUCCESS',
  'LOGIN_SUCCESS_TRUSTED_DEVICE',
  'LOGIN_EMAIL_VERIFIED',
  'MFA_VERIFIED_AAL2',
  'NATIVE_TOKEN_ISSUED',
]);

const LOGOUT_EVENTS = new Set(['USER_LOGOUT', 'NATIVE_LOGOUT']);

const LOGIN_FAILURE_EVENTS = new Set([
  'LOGIN_FAILED_UNKNOWN',
  'LOGIN_FAILED',
  'LOGIN_BLOCKED_ACCOUNT_STATUS',
  'MFA_VERIFICATION_FAILED',
  'REGISTRATION_OTP_FAILED',
  'NATIVE_AUTH_CODE_REPLAY_DETECTED',
  'NATIVE_PKCE_VERIFICATION_FAILED',
  'NATIVE_REFRESH_REUSE_REVOKED',
]);

const FORBIDDEN_SUMMARY_KEYS = new Set([
  'password',
  'password_hash',
  'newpassword',
  'otp',
  'otp_hash',
  'code',
  'token',
  'refresh_token',
  'access_token',
  'csrf_token',
  'secret',
  'totp_secret',
  'mfa_secret',
  'recovery_code',
  'session_id',
  'session_token',
  'familyid',
  'family_id',
  'cookie',
  'private_key',
  'document_content',
  'attachment_body',
]);

function isSyntheticTestEmail(email?: string | null): boolean {
  if (!email) return false;
  return /@(?:attendify\.test|loadtest\.invalid|preview-verify\.invalid)$/i.test(email.trim());
}

const IPV4_REGEX = /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g;
const IPV6_REGEX = /\b(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{1,4}\b/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SECRET_PATTERN_REGEX =
  /\b(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]{6,})?|(?:password|otp|token|secret|session_id|totp_secret|recovery_code)\s*[:=]\s*\S+)\b/gi;

export function redactSensitiveText(raw: string): string {
  return raw
    .replace(SECRET_PATTERN_REGEX, '[REDACTED]')
    .replace(IPV4_REGEX, '[REDACTED_IP]')
    .replace(IPV6_REGEX, '[REDACTED_IP]')
    .replace(EMAIL_REGEX, (email) => maskEmail(email))
    .slice(0, 260);
}

export function classifyEventCategory(rawType: string): Exclude<LiveActivityCategory, 'all'> {
  const upper = rawType.toUpperCase();
  if (LOGOUT_EVENTS.has(upper)) return 'auth_logout';
  if (LOGIN_FAILURE_EVENTS.has(upper) || upper === 'OTA_SIGNATURE_REJECTED') return 'auth_failure';
  if (LOGIN_SUCCESS_EVENTS.has(upper) || upper === 'NATIVE_AUTH_CODE_ISSUED') return 'auth_success';
  if (
    upper === 'PASSWORD_CHANGED' ||
    upper === 'PASSWORD_RESET_COMPLETED' ||
    upper === 'LEGACY_CREDENTIAL_MIGRATED_ARGON2ID'
  ) {
    return 'password_change';
  }
  if (
    upper === 'TOTP_MFA_ENABLED' ||
    upper === 'TOTP_MFA_DISABLED' ||
    upper === 'TRUSTED_DEVICE_REVOKED' ||
    upper === 'ALL_TRUSTED_DEVICES_REVOKED' ||
    upper === 'ADMIN_REVOKED_SESSIONS' ||
    upper.startsWith('MFA_')
  ) {
    return 'mfa_change';
  }
  if (
    upper === 'ACCOUNT_SUSPENDED' ||
    upper === 'ACCOUNT_REACTIVATED' ||
    upper.startsWith('ADMIN_REGISTRATION_') ||
    upper === 'STUDENT_REGISTRATION_SUBMITTED' ||
    upper === 'ATTENDANCE_DEVICE_REQUEST_REVIEWED'
  ) {
    return 'account_status';
  }
  if (
    upper === 'ATTENDANCE_SUBMITTED' ||
    upper === 'PRESENCE_SESSION_STARTED' ||
    upper === 'ATTENDANCE_DEVICE_REGISTERED' ||
    upper === 'ANDROID_KEYSTORE_DEVICE_REGISTERED'
  ) {
    return 'attendance_submission';
  }
  if (
    upper === 'ATTENDANCE_EDITED_IN_WINDOW' ||
    upper.startsWith('CORRECTION_') ||
    upper === 'PRESENCE_EXCEPTION_RESOLVED'
  ) {
    return 'attendance_correction';
  }
  if (upper.startsWith('LEAVE_')) return 'leave_decision';
  return 'admin_action';
}

function formatEventLabel(rawType: string): string {
  const map: Record<string, string> = {
    LOGIN_SUCCESS: 'Sign-In Verified',
    LOGIN_SUCCESS_TRUSTED_DEVICE: 'Sign-In (Trusted Device)',
    LOGIN_EMAIL_VERIFIED: 'Sign-In (Email OTP)',
    MFA_VERIFIED_AAL2: 'Admin MFA Verified',
    NATIVE_TOKEN_ISSUED: 'Mobile Sign-In Completed',
    NATIVE_AUTH_CODE_ISSUED: 'Mobile Auth Code Issued',
    USER_LOGOUT: 'Signed Out',
    NATIVE_LOGOUT: 'Mobile App Signed Out',
    LOGIN_FAILED: 'Failed Sign-In',
    LOGIN_FAILED_UNKNOWN: 'Failed Sign-In (Unknown Account)',
    LOGIN_BLOCKED_ACCOUNT_STATUS: 'Blocked Sign-In (Inactive/Suspended)',
    MFA_VERIFICATION_FAILED: 'Failed MFA Verification',
    REGISTRATION_OTP_FAILED: 'Failed Registration OTP',
    ACCOUNT_SUSPENDED: 'Account Suspended',
    ACCOUNT_REACTIVATED: 'Account Reactivated',
    ADMIN_REGISTRATION_APPROVED: 'Registration Approved',
    ADMIN_REGISTRATION_REJECTED: 'Registration Rejected',
    STUDENT_REGISTRATION_SUBMITTED: 'Student Registration Submitted',
    PASSWORD_CHANGED: 'Password Changed',
    PASSWORD_RESET_COMPLETED: 'Password Reset Completed',
    TOTP_MFA_ENABLED: 'TOTP MFA Enabled',
    TRUSTED_DEVICE_REVOKED: 'Trusted Device Revoked',
    ALL_TRUSTED_DEVICES_REVOKED: 'All Trusted Devices Revoked',
    ADMIN_REVOKED_SESSIONS: 'Sessions Revoked by Admin',
    ATTENDANCE_SUBMITTED: 'Attendance Submitted',
    ATTENDANCE_EDITED_IN_WINDOW: 'Attendance Edited',
    PRESENCE_SESSION_STARTED: 'PresenceGuard Live Session Started',
    PRESENCE_EXCEPTION_RESOLVED: 'PresenceGuard Exception Resolved',
    CORRECTION_SUBMITTED: 'Correction Requested',
    CORRECTION_APPROVED: 'Correction Approved',
    CORRECTION_REJECTED: 'Correction Rejected',
    LEAVE_APPROVED: 'Leave Approved',
    LEAVE_REJECTED: 'Leave Rejected',
    LEAVE_FORWARDED_TO_HOD: 'Leave Forwarded to HOD',
    CAMPUS_SECURITY_UPDATED: 'Campus Geofence Policy Updated',
    CAMPUS_LOCATION_SAVED: 'Campus Location Saved',
    CAMPUS_LOCATION_DELETED: 'Campus Location Deleted',
    ADMIN_ACTION: 'Administrator Action',
    SUBJECT_DELETED_WITH_ANALYTICS: 'Subject & Analytics Deleted',
  };
  const upper = rawType.toUpperCase();
  if (map[upper]) return map[upper];
  return upper
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function buildSafeSummary(
  eventType: string,
  targetResource: string | null,
  rawMeta: unknown
): string {
  const safeMeta = sanitizeAuditMetadata(
    rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)
      ? Object.fromEntries(
          Object.entries(rawMeta as Record<string, unknown>).filter(
            ([k]) => !FORBIDDEN_SUMMARY_KEYS.has(k.toLowerCase())
          )
        )
      : undefined
  );

  const upper = eventType.toUpperCase();
  if (upper === 'NATIVE_TOKEN_ISSUED') {
    const bound = safeMeta?.hasKeystoreKey === true ? ' (Android Keystore bound)' : '';
    return `Mobile app session activated${bound}`;
  }
  if (upper === 'NATIVE_AUTH_CODE_ISSUED') {
    return 'Mobile sign-in PKCE authorization code issued';
  }
  if (upper === 'ATTENDANCE_SUBMITTED' && safeMeta) {
    const subj = safeMeta.subject_name ? String(safeMeta.subject_name) : 'Lecture session';
    const dt = safeMeta.session_date ? ` on ${String(safeMeta.session_date)}` : '';
    const count = typeof safeMeta.record_count === 'number' ? ` (${safeMeta.record_count} students)` : '';
    return redactSensitiveText(`${subj}${dt}${count}`);
  }
  if (upper === 'ATTENDANCE_EDITED_IN_WINDOW' && safeMeta) {
    const fromSt = safeMeta.old_status ?? safeMeta.original_status;
    const toSt = safeMeta.new_status ?? safeMeta.updated_status;
    if (fromSt && toSt) {
      return redactSensitiveText(`Changed status from ${String(fromSt)} to ${String(toSt)}`);
    }
  }
  if (upper.startsWith('CORRECTION_') && safeMeta) {
    const fromSt = safeMeta.original ?? safeMeta.original_status;
    const toSt = safeMeta.updated ?? safeMeta.new_status ?? safeMeta.updated_status;
    if (fromSt && toSt) {
      return redactSensitiveText(`Correction (${String(fromSt)} -> ${String(toSt)})`);
    }
  }
  if (upper.startsWith('LEAVE_') && safeMeta) {
    const count = typeof safeMeta.auto_updated_records === 'number'
      ? ` (${safeMeta.auto_updated_records} lecture record(s) synced)`
      : '';
    return redactSensitiveText(`Leave status updated${count}`);
  }
  if (upper === 'ADMIN_ACTION' && safeMeta) {
    const method = safeMeta.method ? String(safeMeta.method).toUpperCase() : '';
    const target = safeMeta.target ?? targetResource ?? 'resource';
    return redactSensitiveText(`${method ? `${method} on ` : ''}${String(target)}`);
  }

  const parts: string[] = [];
  if (targetResource && !targetResource.includes('@')) {
    parts.push(`Target: ${targetResource.split(':')[0]}`);
  }
  if (safeMeta) {
    for (const [k, v] of Object.entries(safeMeta)) {
      if (v === null || v === undefined) continue;
      if (FORBIDDEN_SUMMARY_KEYS.has(k.toLowerCase())) continue;
      if (typeof v === 'string' && v.length > 0 && v !== '[REDACTED]') {
        parts.push(`${k}: ${v}`);
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        parts.push(`${k}: ${String(v)}`);
      }
      if (parts.length >= 3) break;
    }
  }

  return redactSensitiveText(parts.length > 0 ? parts.join(' · ') : formatEventLabel(eventType));
}

function resolveDateBounds(input: LiveActivityQueryInput, nowMs: number): { fromMs: number; toMs: number } {
  const maxLookbackMs = 30 * 24 * 60 * 60 * 1000;
  let toMs = nowMs;
  let fromMs = nowMs - 24 * 60 * 60 * 1000;

  if (input.range === '1h') fromMs = nowMs - 60 * 60 * 1000;
  else if (input.range === '24h') fromMs = nowMs - 24 * 60 * 60 * 1000;
  else if (input.range === '7d') fromMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  else if (input.range === '30d') fromMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  else if (input.range === 'custom') {
    const parsedFrom = input.from ? Date.parse(input.from) : NaN;
    const parsedTo = input.to ? Date.parse(input.to) : NaN;
    if (Number.isFinite(parsedTo)) toMs = Math.min(nowMs + 60_000, parsedTo);
    if (Number.isFinite(parsedFrom)) fromMs = parsedFrom;
    if (fromMs > toMs) fromMs = toMs - 24 * 60 * 60 * 1000;
    if (toMs - fromMs > maxLookbackMs) fromMs = toMs - maxLookbackMs;
  }

  if (fromMs < nowMs - maxLookbackMs) {
    fromMs = nowMs - maxLookbackMs;
  }

  return { fromMs, toMs };
}

export function parseLiveActivityQuery(url: URL): { ok: true; data: LiveActivityQueryInput } | { ok: false; error: string } {
  const parsed = QuerySchema.safeParse({
    page: url.searchParams.get('page') ?? undefined,
    pageSize: url.searchParams.get('pageSize') ?? undefined,
    search: url.searchParams.get('search') ?? undefined,
    role: url.searchParams.get('role') ?? undefined,
    eventCategory: url.searchParams.get('eventCategory') ?? undefined,
    outcome: url.searchParams.get('outcome') ?? undefined,
    range: url.searchParams.get('range') ?? undefined,
    from: url.searchParams.get('from') ?? undefined,
    to: url.searchParams.get('to') ?? undefined,
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid live activity filter parameters.' };
  }
  return { ok: true, data: parsed.data };
}

export async function getLiveActivityDashboardData(input: LiveActivityQueryInput): Promise<LiveActivityResponse> {
  return computeLiveActivityData(input, false) as Promise<LiveActivityResponse>;
}

export async function getLiveActivityCsvExport(input: LiveActivityQueryInput): Promise<string> {
  const result = await computeLiveActivityData(input, true);
  return buildLiveActivityCsv(result.events);
}

async function computeLiveActivityData(
  input: LiveActivityQueryInput,
  forCsvExport: boolean
): Promise<LiveActivityResponse> {
  const db = getServerDb();
  const nowMs = Date.now();
  const twoMinAgoMs = nowMs - 2 * 60 * 1000;
  const fiveMinAgoMs = nowMs - 5 * 60 * 1000;
  const thirtyMinAgoMs = nowMs - 30 * 60 * 1000;
  const oneHourAgoMs = nowMs - 60 * 60 * 1000;
  const twentyFourHoursAgoMs = nowMs - 24 * 60 * 60 * 1000;

  const { fromMs, toMs } = resolveDateBounds(input, nowMs);
  const fromIso = new Date(fromMs).toISOString();
  const toIso = new Date(toMs).toISOString();
  const thirtyMinAgoIso = new Date(thirtyMinAgoMs).toISOString();
  const twentyFourHoursAgoIso = new Date(twentyFourHoursAgoMs).toISOString();

  const [
    profilesRes,
    activeSessionsRes,
    redisActive2m,
    redisActive5m,
    redisActive30m,
    auth24hRes,
    secFeedRes,
    actFeedRes,
    trustedDevicesRes,
    pushDevicesRes,
    pendingRegRes,
    pendingCorrRes,
    pendingLeaveRes,
    redisHealth,
  ] = await Promise.all([
    db.from('profiles').select('id, full_name, email, role, status').limit(5000),
    db
      .from('auth_sessions')
      .select('user_id, auth_channel, aal_level, device_label, last_activity_at')
      .is('revoked_at', null)
      .gte('last_activity_at', thirtyMinAgoIso)
      .order('last_activity_at', { ascending: false })
      .limit(2000),
    getRedisRecentActiveUserIds(twoMinAgoMs),
    getRedisRecentActiveUserIds(fiveMinAgoMs),
    getRedisRecentActiveUserIds(thirtyMinAgoMs),
    db
      .from('security_audit_logs')
      .select('actor_id, actor_email, target_user_id, event_type, created_at')
      .gte('created_at', twentyFourHoursAgoIso)
      .order('created_at', { ascending: false })
      .limit(2000),
    db
      .from('security_audit_logs')
      .select('*')
      .gte('created_at', fromIso)
      .lte('created_at', toIso)
      .order('created_at', { ascending: false })
      .limit(500),
    db
      .from('activity_logs')
      .select('id, actor_id, actor_role, action, entity_type, entity_id, metadata, created_at')
      .gte('created_at', fromIso)
      .lte('created_at', toIso)
      .order('created_at', { ascending: false })
      .limit(500),
    db.from('trusted_devices').select('id', { count: 'exact', head: true }).is('revoked_at', null),
    db.from('push_device_tokens').select('id', { count: 'exact', head: true }).eq('is_active', true),
    db.from('student_registration_applications').select('id', { count: 'exact', head: true }).in('status', ['pending', 'pending_admin_approval']),
    db.from('attendance_corrections').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
    db.from('leave_applications').select('id', { count: 'exact', head: true }).in('status', ['pending', 'awaiting_hod']),
    pingRedisHealth().catch(() => ({ connected: false, latencyMs: null })),
  ]);

  const allProfiles = (profilesRes.data ?? []) as Array<{
    id: string;
    full_name: string | null;
    email: string | null;
    role: string;
    status: string;
  }>;

  const syntheticProfileIds = new Set<string>();
  const profiles: typeof allProfiles = [];
  for (const p of allProfiles) {
    if (isSyntheticTestEmail(p.email)) {
      syntheticProfileIds.add(p.id);
    } else {
      profiles.push(p);
    }
  }

  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const byRole = { admin: 0, teacher: 0, student: 0, hod: 0, parent: 0 };
  const byStatus = { active: 0, inactive: 0, suspended: 0, disabled: 0, pending: 0, rejected: 0 };

  for (const p of profiles) {
    if (p.role in byRole) {
      byRole[p.role as keyof typeof byRole] += 1;
    }
    const st = String(p.status ?? '').toLowerCase();
    if (st === 'active') byStatus.active += 1;
    else if (st === 'inactive') byStatus.inactive += 1;
    else if (st === 'suspended') byStatus.suspended += 1;
    else if (st === 'disabled') byStatus.disabled += 1;
    else if (st === 'rejected') byStatus.rejected += 1;
    else if (PENDING_STATUSES.has(st)) byStatus.pending += 1;
  }

  const users2m = new Set<string>();
  const users5m = new Set<string>();
  const users30m = new Set<string>();
  const onlineByUser = new Map<string, LiveOnlineUserItem>();

  const sessionRows = ((activeSessionsRes.data ?? []) as Array<{
    user_id: string;
    auth_channel?: string | null;
    aal_level?: string | null;
    device_label?: string | null;
    last_activity_at: string;
  }>).filter((row) => row.user_id && !syntheticProfileIds.has(row.user_id));

  for (const row of sessionRows) {
    const ts = Date.parse(row.last_activity_at);
    if (!Number.isFinite(ts) || !row.user_id) continue;
    if (ts >= thirtyMinAgoMs) users30m.add(row.user_id);
    if (ts >= fiveMinAgoMs) users5m.add(row.user_id);
    if (ts >= twoMinAgoMs) users2m.add(row.user_id);

    const existing = onlineByUser.get(row.user_id);
    if (!existing || Date.parse(existing.lastActivityAt) < ts) {
      const prof = profileMap.get(row.user_id);
      const win: LiveOnlineUserItem['window'] =
        ts >= twoMinAgoMs ? 'now_2m' : ts >= fiveMinAgoMs ? 'recent_5m' : 'recent_30m';
      onlineByUser.set(row.user_id, {
        userId: row.user_id,
        name: redactSensitiveText(prof?.full_name || (prof?.email ? maskEmail(prof.email) : `User ${row.user_id.slice(0, 8)}`)),
        emailMasked: prof?.email ? maskEmail(prof.email) : null,
        role: String(prof?.role ?? 'unknown').toLowerCase(),
        channel: row.auth_channel === 'native_bearer' ? 'android_native' : 'web',
        aalLevel: row.aal_level === 'aal2' ? 'aal2' : 'aal1',
        deviceLabel: row.device_label ? redactSensitiveText(String(row.device_label)).slice(0, 48) : null,
        lastActivityAt: row.last_activity_at,
        window: win,
      });
    }
  }
  const filteredRedis30m = redisActive30m.filter((uid) => uid && !syntheticProfileIds.has(uid));
  for (const uid of filteredRedis30m) {
    users30m.add(uid);
    if (!onlineByUser.has(uid)) {
      const prof = profileMap.get(uid);
      const is2m = redisActive2m.includes(uid);
      const is5m = redisActive5m.includes(uid);
      onlineByUser.set(uid, {
        userId: uid,
        name: redactSensitiveText(prof?.full_name || (prof?.email ? maskEmail(prof.email) : `User ${uid.slice(0, 8)}`)),
        emailMasked: prof?.email ? maskEmail(prof.email) : null,
        role: String(prof?.role ?? 'unknown').toLowerCase(),
        channel: 'web',
        aalLevel: 'aal1',
        deviceLabel: 'Recent API activity (Redis)',
        lastActivityAt: new Date(is2m ? nowMs - 60_000 : is5m ? nowMs - 3 * 60_000 : nowMs - 10 * 60_000).toISOString(),
        window: is2m ? 'now_2m' : is5m ? 'recent_5m' : 'recent_30m',
      });
    }
  }
  for (const uid of redisActive5m) {
    if (uid && !syntheticProfileIds.has(uid)) users5m.add(uid);
  }
  for (const uid of redisActive2m) {
    if (uid && !syntheticProfileIds.has(uid)) users2m.add(uid);
  }

  const onlineUsers = Array.from(onlineByUser.values())
    .sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt))
    .slice(0, 25);

  const authMetrics = {
    last1h: { logins: 0, logouts: 0, failedSignIns: 0 },
    last24h: { logins: 0, logouts: 0, failedSignIns: 0 },
  };
  const eventCategoryCounts24h: LiveEventCategoryCounts = {
    auth_success: 0,
    auth_logout: 0,
    auth_failure: 0,
    account_status: 0,
    password_change: 0,
    mfa_change: 0,
    attendance_submission: 0,
    attendance_correction: 0,
    leave_decision: 0,
    admin_action: 0,
  };
  let totalEvents24h = 0;

  for (const row of (auth24hRes.data ?? []) as Array<{
    actor_id?: string | null;
    actor_email?: string | null;
    target_user_id?: string | null;
    event_type: string;
    created_at: string;
  }>) {
    if (
      (row.actor_id && syntheticProfileIds.has(row.actor_id)) ||
      (row.target_user_id && syntheticProfileIds.has(row.target_user_id)) ||
      isSyntheticTestEmail(row.actor_email)
    ) {
      continue;
    }
    const ts = Date.parse(row.created_at);
    if (!Number.isFinite(ts)) continue;
    const upper = String(row.event_type ?? '').toUpperCase();
    const in1h = ts >= oneHourAgoMs;

    const cat = classifyEventCategory(upper);
    eventCategoryCounts24h[cat] += 1;
    totalEvents24h += 1;

    if (LOGIN_SUCCESS_EVENTS.has(upper)) {
      authMetrics.last24h.logins += 1;
      if (in1h) authMetrics.last1h.logins += 1;
    } else if (LOGOUT_EVENTS.has(upper)) {
      authMetrics.last24h.logouts += 1;
      if (in1h) authMetrics.last1h.logouts += 1;
    } else if (LOGIN_FAILURE_EVENTS.has(upper)) {
      authMetrics.last24h.failedSignIns += 1;
      if (in1h) authMetrics.last1h.failedSignIns += 1;
    }
  }

  const secRows = (secFeedRes.data ?? []) as Array<Record<string, unknown>>;
  const actRows = (actFeedRes.data ?? []) as Array<Record<string, unknown>>;

  const seenAuditTargetKeys = new Set<string>();
  const combined: LiveActivityEventItem[] = [];

  for (const row of secRows) {
    const actorId = row.actor_id ? String(row.actor_id) : null;
    const targetUserId = row.target_user_id ? String(row.target_user_id) : null;
    const rowEmail = row.actor_email ? String(row.actor_email) : null;
    if (
      (actorId && syntheticProfileIds.has(actorId)) ||
      (targetUserId && syntheticProfileIds.has(targetUserId)) ||
      isSyntheticTestEmail(rowEmail)
    ) {
      continue;
    }
    const eventType = String(row.event_type ?? 'ADMIN_ACTION');
    const prof = actorId ? profileMap.get(actorId) : undefined;
    const rawEmail = rowEmail ?? prof?.email ?? null;
    const actorEmailMasked = rawEmail ? maskEmail(rawEmail) : null;
    const actorName = redactSensitiveText(
      prof?.full_name || actorEmailMasked || (actorId ? `User ${actorId.slice(0, 8)}` : 'System / Guest')
    );
    const role = String(row.actor_role ?? prof?.role ?? 'unknown').toLowerCase();
    const outcomeRaw = typeof row.outcome === 'string' ? row.outcome : null;
    const outcome: SecurityOutcome =
      outcomeRaw === 'success' ||
      outcomeRaw === 'failure' ||
      outcomeRaw === 'blocked' ||
      outcomeRaw === 'warning' ||
      outcomeRaw === 'info'
        ? outcomeRaw
        : inferSecurityOutcome(eventType, String(row.severity ?? 'info'));

    const targetResource = row.target_resource ? String(row.target_resource) : null;
    if (targetResource) {
      seenAuditTargetKeys.add(`${targetResource}:${eventType.toUpperCase()}`);
    }

    const rawIpHash = row.ip_hash ? String(row.ip_hash) : '';
    const networkTag = rawIpHash.length >= 6 ? `iphash:${rawIpHash.slice(0, 8)}` : null;

    combined.push({
      id: `sec_${String(row.id ?? `${eventType}_${String(row.created_at ?? '')}`)}`,
      timestamp: String(row.created_at ?? ''),
      actorName,
      actorEmailMasked,
      role,
      eventType,
      eventCategory: classifyEventCategory(eventType),
      eventLabel: formatEventLabel(eventType),
      outcome,
      summary: buildSafeSummary(eventType, targetResource, row.metadata),
      networkTag,
      source: 'security_audit',
    });
  }

  for (const row of actRows) {
    const actorId = row.actor_id ? String(row.actor_id) : null;
    if (actorId && syntheticProfileIds.has(actorId)) {
      continue;
    }
    const action = String(row.action ?? 'ADMIN_ACTION');
    const entityType = row.entity_type ? String(row.entity_type) : '';
    const entityId = row.entity_id ? String(row.entity_id) : '';
    const targetResource = entityType && entityId ? `${entityType}:${entityId}` : entityType || null;
    const dedupeType = action.toUpperCase() === 'SUBJECT_DELETED_WITH_ANALYTICS' ? 'ADMIN_ACTION' : action.toUpperCase();
    if (targetResource && seenAuditTargetKeys.has(`${targetResource}:${dedupeType}`)) {
      continue;
    }

    const prof = actorId ? profileMap.get(actorId) : undefined;
    const actorEmailMasked = prof?.email ? maskEmail(prof.email) : null;
    const actorName = redactSensitiveText(
      prof?.full_name || actorEmailMasked || (actorId ? `User ${actorId.slice(0, 8)}` : 'System')
    );
    const role = String(row.actor_role ?? prof?.role ?? 'unknown').toLowerCase();

    combined.push({
      id: `act_${String(row.id ?? `${action}_${String(row.created_at ?? '')}`)}`,
      timestamp: String(row.created_at ?? ''),
      actorName,
      actorEmailMasked,
      role,
      eventType: action,
      eventCategory: classifyEventCategory(action),
      eventLabel: formatEventLabel(action),
      outcome: inferSecurityOutcome(action, 'info'),
      summary: buildSafeSummary(action, targetResource, row.metadata),
      networkTag: null,
      source: 'activity_log',
    });
  }

  combined.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  const searchLower = input.search.toLowerCase();
  const filtered = combined.filter((item) => {
    if (input.role !== 'all' && item.role !== input.role) return false;
    if (input.eventCategory !== 'all' && item.eventCategory !== input.eventCategory) return false;
    if (input.outcome !== 'all' && item.outcome !== input.outcome) return false;
    if (searchLower) {
      const hay = `${item.actorName} ${item.actorEmailMasked ?? ''} ${item.role} ${item.eventType} ${item.eventLabel} ${item.outcome} ${item.summary}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / input.pageSize));
  const safePage = Math.min(input.page, totalPages);
  const start = (safePage - 1) * input.pageSize;
  const pageEvents = forCsvExport ? filtered.slice(0, 500) : filtered.slice(start, start + input.pageSize);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    onlinePresenceMode: 'estimated',
    onlinePresenceLabel: 'Estimated from authenticated session activity & 10s polling (not persistent WebSockets)',
    pollIntervalSeconds: 10,
    accountCounts: {
      total: profiles.length,
      byRole,
      byStatus,
    },
    presenceCounts: {
      activeNowEstimated: users2m.size,
      onlineLast5mEstimated: users5m.size,
      onlineLast30mEstimated: users30m.size,
      activeSessionRowsLast30m: sessionRows.length,
      redisPresenceActiveLast30m: filteredRedis30m.length,
    },
    onlineUsers,
    eventCategoryCounts24h,
    systemSnapshot: {
      redisConnected: Boolean(redisHealth.connected),
      trustedDevicesActive: trustedDevicesRes.count ?? 0,
      pushDevicesActive: pushDevicesRes.count ?? 0,
      pendingRegistrations: pendingRegRes.count ?? 0,
      pendingCorrections: pendingCorrRes.count ?? 0,
      pendingLeaves: pendingLeaveRes.count ?? 0,
      totalEvents24h,
    },
    authMetrics,
    pagination: {
      page: safePage,
      pageSize: input.pageSize,
      totalItems,
      totalPages,
      truncatedWindow: secRows.length >= 500 || actRows.length >= 500,
    },
    events: pageEvents,
  };
}

function escapeCsvCell(value: string): string {
  const safeFormula = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safeFormula.replace(/"/g, '""')}"`;
}

export function buildLiveActivityCsv(events: LiveActivityEventItem[]): string {
  const headers = ['Timestamp', 'Actor', 'Email (Masked)', 'Role', 'Event', 'Category', 'Outcome', 'Summary', 'Network Reference'];
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const item of events.slice(0, 500)) {
    lines.push(
      [
        item.timestamp,
        item.actorName,
        item.actorEmailMasked ?? '',
        item.role,
        item.eventLabel,
        item.eventCategory,
        item.outcome,
        item.summary,
        item.networkTag ?? '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}
