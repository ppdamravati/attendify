import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerConfig, getServerDb, invalidateInstitutionSettingsCache } from '../lib/env';
import { maskEmail } from '../lib/crypto';
import {
  consumeRateLimit,
  getIpHash,
  getUserAgentLabel,
  logSecurityEvent,
  readJsonBody,
  sendJson,
} from '../lib/http';
import { getInstitutionSettingsWithRedis, invalidateInstitutionSettingsRedisCache } from '../lib/redis';
import { computeHaversineMeters, validateCoordinates } from '../services/presenceGuard';
import {
  getLiveActivityCsvExport,
  getLiveActivityDashboardData,
  parseLiveActivityQuery,
} from '../services/liveActivity';
import { EMAIL_TEMPLATE_CATALOG, renderAttendifyEmail, type EmailTemplateKey } from '../services/emailTemplates';
import { getBrevoQuotaStats, sendTransactionalEmail } from '../services/brevo';
import { enqueueBackgroundJob, runDailyMaintenanceTask } from '../services/qstash';
import {
  getSessionFromRequest,
  isAdminMfaSatisfied,
  revokeUserSessions,
  verifyCsrfHeader,
  type ActiveSessionContext,
} from '../services/sessions';
import { revokeTrustedDevicesForUser } from '../services/trustedDevices';

async function requireVerifiedAdmin(
  req: IncomingMessage,
  res: ServerResponse,
  options?: { requireCsrf?: boolean; requireMfa?: boolean }
): Promise<ActiveSessionContext | null> {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== 'admin' || session.profileStatus !== 'active') {
    sendJson(res, 403, { error: 'Administrator privileges required.' });
    return null;
  }

  if (options?.requireCsrf && !verifyCsrfHeader(req, session)) {
    sendJson(res, 403, { error: 'Missing or invalid CSRF token.' });
    return null;
  }

  if (options?.requireMfa !== false && !(await isAdminMfaSatisfied(session))) {
    sendJson(res, 403, { error: 'Administrator TOTP MFA (AAL2) verification is required for this operation.' });
    return null;
  }

  return session;
}

export async function handleAdminRoute(
  subPath: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const db = getServerDb();
  const cfg = getServerConfig();
  const ipHash = getIpHash(req);
  const ua = getUserAgentLabel(req);

  // 0. GET /api/admin/live-activity & /live-activity/export (Read-only Admin Live User Activity dashboard)
  if ((subPath === '/live-activity' || subPath === '/live-activity/export') && req.method === 'GET') {
    const admin = await requireVerifiedAdmin(req, res, { requireMfa: true });
    if (!admin) return true;

    const rl = await consumeRateLimit(`live_activity:${admin.userId}:${ipHash}`, 120, 60, 60);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Live activity refresh rate exceeded. Wait a few seconds before retrying.' }), true;
    }

    const reqUrl = new URL(req.url ?? '/api/admin/live-activity', 'http://localhost');
    const parsedQuery = parseLiveActivityQuery(reqUrl);
    if (!parsedQuery.ok) {
      return sendJson(res, 400, { error: parsedQuery.error }), true;
    }

    if (subPath === '/live-activity/export') {
      const csv = await getLiveActivityCsvExport(parsedQuery.data);
      res.statusCode = 200;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="attendify-live-activity.csv"');
      res.end(csv);
      return true;
    }

    const payload = await getLiveActivityDashboardData(parsedQuery.data);
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, { ok: true, ...payload });
    return true;
  }

  // 1. GET /api/admin/security/overview
  if (subPath === '/security/overview' && req.method === 'GET') {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return true;

    const [
      secRes,
      mailRes,
      profRes,
      sessRes,
      mfaRes,
      regRes,
      invRes,
      corrRes,
      quota,
    ] = await Promise.all([
      db.from('security_audit_logs').select('*').order('created_at', { ascending: false }).limit(120),
      db.from('email_delivery_logs').select('*').order('created_at', { ascending: false }).limit(100),
      db.from('profiles').select('id, full_name, email, role, status, last_login_at, mfa_enrolled_at, created_at').order('created_at', { ascending: false }).limit(250),
      db.from('auth_sessions').select('id, user_id, device_label, aal_level, last_activity_at, created_at, revoked_at').is('revoked_at', null).order('last_activity_at', { ascending: false }).limit(100),
      db.from('mfa_totp_factors').select('user_id, verified_at').not('verified_at', 'is', null),
      db.from('student_registration_applications').select('id', { count: 'exact', head: true }).eq('status', 'pending_admin_approval'),
      db.from('teacher_invitations').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      db.from('attendance_corrections').select('*').order('created_at', { ascending: false }).limit(25),
      getBrevoQuotaStats(),
    ]);

    sendJson(res, 200, {
      ok: true,
      auditLogs: (secRes.data ?? []).map((l) => ({
        ...l,
        actor_email: l.actor_email ? maskEmail(l.actor_email) : null,
      })),
      emailLogs: (mailRes.data ?? []).map((e) => ({
        ...e,
        recipient_email: maskEmail(e.recipient_email),
      })),
      profiles: profRes.data ?? [],
      activeSessions: sessRes.data ?? [],
      mfaUserIds: (mfaRes.data ?? []).map((m) => m.user_id),
      pendingStudentsCount: regRes.count ?? 0,
      pendingInvitesCount: invRes.count ?? 0,
      recentCorrections: corrRes.data ?? [],
      quota,
      configStatus: cfg.statusReport,
    });
    return true;
  }

  // 2. GET /api/admin/registrations -> Pending & reviewed student registration applications
  if (subPath === '/registrations' && req.method === 'GET') {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return true;

    const { data, error } = await db
      .from('student_registration_applications')
      .select('*, course:courses(name, code), academic_year:academic_years(label), semester:semesters(name, semester_number), division:divisions(name)')
      .order('created_at', { ascending: false });

    if (error) {
      return sendJson(res, 500, { error: 'Failed to load student registrations.' }), true;
    }
    sendJson(res, 200, { ok: true, applications: data ?? [] });
    return true;
  }

  // 3. POST /api/admin/registrations/review -> Approve / Reject / Request Info + send Brevo email cleanly
  if (subPath === '/registrations/review' && req.method === 'POST') {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;

    const body = await readJsonBody(req);
    const applicationId = String(body.applicationId ?? '');
    const decision = String(body.decision ?? '');
    const reason = String(body.reason ?? '').trim();

    if (!applicationId || !['approved', 'rejected', 'request_info'].includes(decision)) {
      return sendJson(res, 400, { error: 'Invalid application review request.' }), true;
    }

    const { data: app } = await db
      .from('student_registration_applications')
      .select('*')
      .eq('id', applicationId)
      .maybeSingle();

    if (!app) {
      return sendJson(res, 404, { error: 'Registration application not found.' }), true;
    }

    let templateKey: EmailTemplateKey = 'account_approved';

    if (decision === 'approved') {
      if (!app.email_verified_at) {
        return sendJson(res, 400, { error: 'Email verification is required prior to approval.' }), true;
      }

      // Check duplicate verified PRN / Roll claims
      const { data: dupPrn } = await db
        .from('students')
        .select('id')
        .ilike('prn_number', app.prn_number)
        .eq('verification_status', 'verified')
        .neq('profile_id', app.user_id)
        .not('profile_id', 'is', null)
        .limit(1)
        .maybeSingle();

      if (dupPrn) {
        return sendJson(res, 409, { error: `Duplicate verified student exists with PRN ${app.prn_number}.` }), true;
      }

      let studentId = app.matched_student_id as string | null;
      if (studentId) {
        await db
          .from('students')
          .update({
            profile_id: app.user_id,
            full_name: app.full_name,
            email: app.institutional_email,
            course_id: app.course_id,
            academic_year_id: app.academic_year_id,
            semester_id: app.semester_id,
            division_id: app.division_id,
            verification_status: 'verified',
            is_active: true,
          })
          .eq('id', studentId);
      } else {
        const { data: insertedSt } = await db
          .from('students')
          .upsert(
            {
              profile_id: app.user_id,
              full_name: app.full_name,
              email: app.institutional_email,
              roll_number: app.roll_number,
              prn_number: app.prn_number,
              course_id: app.course_id,
              academic_year_id: app.academic_year_id,
              semester_id: app.semester_id,
              division_id: app.division_id,
              verification_status: 'verified',
              is_active: true,
            },
            { onConflict: 'prn_number' }
          )
          .select('id')
          .single();
        studentId = insertedSt?.id ?? null;
      }

      // Auto-enroll active subjects for semester if student created cleanly
      if (studentId) {
        const { data: semRow } = await db.from('semesters').select('semester_number').eq('id', app.semester_id).maybeSingle();
        if (semRow) {
          const { data: subs } = await db
            .from('subjects')
            .select('id')
            .eq('course_id', app.course_id)
            .eq('semester_number', semRow.semester_number);
          if (subs && subs.length > 0) {
            await db.from('student_enrollments').upsert(
              subs.map((s) => ({
                student_id: studentId,
                subject_id: s.id,
                academic_year_id: app.academic_year_id,
                semester_id: app.semester_id,
                division_id: app.division_id,
                status: 'active',
              })),
              { ignoreDuplicates: true }
            );
          }
        }
      }

      await db
        .from('profiles')
        .update({
          status: 'active',
          approved_at: new Date().toISOString(),
          approved_by: admin.userId,
          rejected_reason: null,
        })
        .eq('id', app.user_id);

      await db
        .from('student_registration_applications')
        .update({
          status: 'approved',
          matched_student_id: studentId,
          reviewed_at: new Date().toISOString(),
          reviewed_by: admin.userId,
          rejection_reason: null,
        })
        .eq('id', applicationId);

      templateKey = 'account_approved';
    } else if (decision === 'rejected') {
      if (!reason) {
        return sendJson(res, 400, { error: 'A clear rejection reason or institutional guidance is mandatory.' }), true;
      }
      await db.from('profiles').update({ status: 'rejected', rejected_reason: reason }).eq('id', app.user_id);
      await db.from('students').update({ verification_status: 'rejected', is_active: false }).eq('profile_id', app.user_id);
      await db
        .from('student_registration_applications')
        .update({
          status: 'rejected',
          reviewed_at: new Date().toISOString(),
          reviewed_by: admin.userId,
          rejection_reason: reason,
        })
        .eq('id', applicationId);
      templateKey = 'account_rejected';
    } else {
      if (!reason) {
        return sendJson(res, 400, { error: 'Enter the clarification note for the applicant.' }), true;
      }
      await db
        .from('student_registration_applications')
        .update({
          info_request_note: reason,
          reviewed_at: new Date().toISOString(),
          reviewed_by: admin.userId,
        })
        .eq('id', applicationId);
      templateKey = 'registration_info_requested';
    }

    const emailRes = await sendTransactionalEmail({
      recipientEmail: app.institutional_email,
      recipientName: app.full_name,
      templateKey,
      variables: {
        firstName: String(app.full_name).split(/\s+/)[0] || 'Student',
        guidance: reason,
        reason,
      },
      idempotencyKey: `${templateKey}:${applicationId}:${Date.now()}`,
    });

    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: 'admin',
      eventType: `ADMIN_REGISTRATION_${decision.toUpperCase()}`,
      severity: decision === 'rejected' ? 'warning' : 'info',
      targetUserId: app.user_id,
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: { applicationId, emailStatus: emailRes.status },
    });

    if (decision === 'approved' || decision === 'rejected') {
      void enqueueBackgroundJob({
        jobType: 'account_approval_notify',
        idempotencyKey: `acct_decision:${applicationId}:${decision}`,
        channel: 'push',
        payload: {
          userIds: [String(app.user_id)],
          insertInApp: true,
          title: decision === 'approved' ? 'Account Approved' : 'Registration Update',
          body:
            decision === 'approved'
              ? 'Your student registration has been approved. Open Attendify to access your portal.'
              : 'An administrator updated your registration status. Check your email for details.',
          category: 'approval',
          link: decision === 'approved' ? '/student/dashboard' : '/account/pending',
        },
      });
    }

    sendJson(res, 200, { ok: true, decision, emailStatus: emailRes.status, emailError: emailRes.error ?? null });
    return true;
  }

  // 4. POST /api/admin/accounts/status -> Suspend / Reactivate + revoke sessions + notify via Brevo
  if (subPath === '/accounts/status' && req.method === 'POST') {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;

    const body = await readJsonBody(req);
    const targetUserId = String(body.targetUserId ?? '');
    const newStatus = String(body.newStatus ?? '');
    const reason = String(body.reason ?? '').trim();

    if (!targetUserId || !['active', 'suspended', 'disabled'].includes(newStatus)) {
      return sendJson(res, 400, { error: 'Invalid target user or account status.' }), true;
    }
    if (targetUserId === admin.userId && newStatus !== 'active') {
      return sendJson(res, 400, { error: 'Administrators cannot suspend their own account.' }), true;
    }
    if (newStatus !== 'active' && !reason) {
      return sendJson(res, 400, { error: 'Suspension reason is mandatory.' }), true;
    }

    const { data: target } = await db.from('profiles').select('id, email, full_name').eq('id', targetUserId).maybeSingle();
    if (!target) {
      return sendJson(res, 404, { error: 'User profile not found.' }), true;
    }

    await db
      .from('profiles')
      .update({
        status: newStatus,
        suspended_reason: newStatus === 'active' ? null : reason,
        suspended_at: newStatus === 'active' ? null : new Date().toISOString(),
        suspended_by: newStatus === 'active' ? null : admin.userId,
      })
      .eq('id', targetUserId);
    await db.from('students').update({ is_active: newStatus === 'active' }).eq('profile_id', targetUserId);
    await db.from('teachers').update({ is_active: newStatus === 'active' }).eq('profile_id', targetUserId);

    if (newStatus !== 'active') {
      await Promise.all([
        revokeUserSessions(targetUserId, null, `Account ${newStatus}: ${reason}`),
        revokeTrustedDevicesForUser(targetUserId, `Account ${newStatus}: ${reason}`),
      ]);
    }

    const mailRes = await sendTransactionalEmail({
      recipientEmail: target.email,
      recipientName: target.full_name,
      templateKey: newStatus === 'active' ? 'account_reactivated' : 'account_suspended',
      variables: {
        firstName: target.full_name.split(/\s+/)[0] || 'User',
        reason,
      },
      idempotencyKey: `acct_status:${targetUserId}:${newStatus}:${Date.now()}`,
    });

    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: 'admin',
      eventType: newStatus === 'active' ? 'ACCOUNT_REACTIVATED' : 'ACCOUNT_SUSPENDED',
      severity: newStatus === 'active' ? 'info' : 'high',
      targetUserId,
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: { reason, emailStatus: mailRes.status },
    });

    sendJson(res, 200, { ok: true, emailStatus: mailRes.status });
    return true;
  }

  // 5. POST /api/admin/sessions/revoke
  if (subPath === '/sessions/revoke' && req.method === 'POST') {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;

    const body = await readJsonBody(req);
    const targetUserId = String(body.targetUserId ?? '');
    if (!targetUserId) {
      return sendJson(res, 400, { error: 'targetUserId is required.' }), true;
    }

    const [count, devicesRevoked] = await Promise.all([
      revokeUserSessions(targetUserId, null, 'Administrator security revocation'),
      revokeTrustedDevicesForUser(targetUserId, 'Administrator security revocation'),
    ]);
    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: 'admin',
      eventType: 'ADMIN_REVOKED_SESSIONS',
      severity: 'high',
      targetUserId,
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: { revokedCount: count, devicesRevoked },
    });

    sendJson(res, 200, { ok: true, revokedCount: count, devicesRevoked });
    return true;
  }

  // 6. GET /api/admin/emails/preview -> Admin Email Design Preview Center
  if (subPath === '/emails/preview' && req.method === 'GET') {
    const admin = await requireVerifiedAdmin(req, res);
    if (!admin) return true;

    const urlObj = new URL(req.url ?? '/', 'http://localhost');
    const selectedKey = (urlObj.searchParams.get('template') || 'verification_otp') as EmailTemplateKey;
    const def = EMAIL_TEMPLATE_CATALOG.find((t) => t.key === selectedKey) ?? EMAIL_TEMPLATE_CATALOG[0];

    // Replace real OTP variables strictly with safe synthetic preview digits
    const syntheticVars = { ...def.sampleVariables };
    if ('otp' in syntheticVars) {
      syntheticVars.otp = '123456';
    }

    const rendered = renderAttendifyEmail(def.key, syntheticVars, cfg.appUrl);
    sendJson(res, 200, {
      ok: true,
      catalog: EMAIL_TEMPLATE_CATALOG,
      selected: def,
      rendered,
      brevoConfigured: cfg.statusReport.brevoConfigured,
    });
    return true;
  }

  // 7. POST /api/admin/emails/test -> Rate-limited admin template test email (synthetic non-real-OTP variables only)
  if (subPath === '/emails/test' && req.method === 'POST') {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;

    const rate = await consumeRateLimit(`admin_mail_test:${admin.userId}`, 10, 3600, 600);
    if (!rate.allowed) {
      return sendJson(res, 429, { error: 'Admin email preview test rate limit reached (10/hour).' }), true;
    }

    const body = await readJsonBody(req);
    const templateKey = String(body.templateKey ?? 'account_approved') as EmailTemplateKey;
    const recipientEmail = String(body.recipientEmail ?? '').trim().toLowerCase();

    if (!recipientEmail || !recipientEmail.includes('@')) {
      return sendJson(res, 400, { error: 'Provide a valid authorized test recipient email address.' }), true;
    }

    const def = EMAIL_TEMPLATE_CATALOG.find((t) => t.key === templateKey);
    if (!def) {
      return sendJson(res, 400, { error: 'Unknown email template key.' }), true;
    }

    const vars = { ...def.sampleVariables };
    if ('otp' in vars) {
      vars.otp = '000000'; // Never emit valid OTP codes in template previews
    }

    const result = await sendTransactionalEmail({
      recipientEmail,
      recipientName: String(vars.firstName ?? 'Preview Recipient'),
      templateKey: def.key,
      variables: vars,
      idempotencyKey: `admin_test:${admin.userId}:${def.key}:${Date.now()}`,
    });

    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: 'admin',
      eventType: 'ADMIN_TEST_EMAIL_DISPATCHED',
      severity: 'info',
      aalLevel: admin.aalLevel,
      metadata: { templateKey: def.key, status: result.status },
    });

    if (result.status !== 'accepted') {
      return sendJson(res, 502, { error: result.error || 'Brevo test delivery failed.', result }), true;
    }

    sendJson(res, 200, { ok: true, result });
    return true;
  }

  // 8. POST /api/admin/jobs/maintenance -> Run maintenance sweep & send Better Stack heartbeat on success
  if ((subPath === '/jobs/maintenance' || subPath === '/jobs/recover-outbox') && req.method === 'POST') {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;

    const result = await runDailyMaintenanceTask('admin_manual');
    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: 'admin',
      eventType: 'ADMIN_MAINTENANCE_EXECUTED',
      severity: 'info',
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: result,
    });

    sendJson(res, 200, result);
    return true;
  }

  // 9. GET /api/admin/campus-security -> MFA-enforced read of Campus & Attendance Security + pending device requests
  if (subPath === '/campus-security' && req.method === 'GET') {
    const admin = await requireVerifiedAdmin(req, res, { requireMfa: true });
    if (!admin) return true;

    const [settings, devReqRes, locRes, deptRes] = await Promise.all([
      getInstitutionSettingsWithRedis(),
      db
        .from('attendance_device_requests')
        .select('*, student:students(id, full_name, roll_number, prn_number)')
        .order('created_at', { ascending: false })
        .limit(40),
      db
        .from('campus_locations')
        .select('*, department:departments(id, code, name)')
        .order('is_default', { ascending: false })
        .order('name', { ascending: true }),
      db.from('departments').select('id, code, name').order('name', { ascending: true }),
    ]);

    sendJson(res, 200, {
      ok: true,
      campusSecurity: {
        enable_presence_guard: settings?.enable_presence_guard !== false,
        campus_name: String(settings?.campus_name ?? 'Main Campus'),
        campus_latitude: typeof settings?.campus_latitude === 'number' ? settings.campus_latitude : null,
        campus_longitude: typeof settings?.campus_longitude === 'number' ? settings.campus_longitude : null,
        campus_radius_meters: Number(settings?.campus_radius_meters ?? 100),
        geofencing_enabled: Boolean(settings?.geofencing_enabled),
        max_location_accuracy_meters: Number(settings?.max_location_accuracy_meters ?? 100),
        approved_attendance_devices_limit: Number(settings?.approved_attendance_devices_limit ?? 1),
        live_attendance_session_minutes: Number(settings?.live_attendance_session_minutes ?? 2),
      },
      campusLocations: locRes.data ?? [],
      departments: deptRes.data ?? [],
      deviceRequests: devReqRes.data ?? [],
      disablePresenceGuardEnv: cfg.disablePresenceGuard,
    });
    return true;
  }

  // 10. POST /api/admin/campus-security -> Strict Admin MFA/AAL2 validated update + durable old/new audit log
  if (subPath === '/campus-security' && req.method === 'POST') {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;

    const body = await readJsonBody(req);
    const campusName = String(body.campus_name ?? 'Main Campus').trim().slice(0, 120);
    const geofencingEnabled = Boolean(body.geofencing_enabled);
    const enablePresenceGuard = body.enable_presence_guard !== false;
    const radiusMeters = Math.round(Number(body.campus_radius_meters ?? 100));
    const maxAccuracyMeters = Math.round(Number(body.max_location_accuracy_meters ?? 100));
    const approvedDevicesLimit = Math.round(Number(body.approved_attendance_devices_limit ?? 1));
    const sessionMinutes = Math.round(Number(body.live_attendance_session_minutes ?? 2));

    if (!campusName || campusName.length < 2) {
      return sendJson(res, 400, { error: 'Campus name must be at least 2 characters.' }), true;
    }
    if (!Number.isFinite(radiusMeters) || radiusMeters < 20 || radiusMeters > 5000) {
      return sendJson(res, 400, { error: 'Attendance radius must be between 20 and 5000 metres.' }), true;
    }
    if (!Number.isFinite(maxAccuracyMeters) || maxAccuracyMeters < 10 || maxAccuracyMeters > 1000) {
      return sendJson(res, 400, { error: 'Maximum acceptable location accuracy must be between 10 and 1000 metres.' }), true;
    }
    if (!Number.isFinite(approvedDevicesLimit) || approvedDevicesLimit < 1 || approvedDevicesLimit > 5) {
      return sendJson(res, 400, { error: 'Approved attendance devices per student must be between 1 and 5.' }), true;
    }
    if (!Number.isFinite(sessionMinutes) || sessionMinutes < 1 || sessionMinutes > 60) {
      return sendJson(res, 400, { error: 'Attendance session duration must be between 1 and 60 minutes.' }), true;
    }

    let campusLat: number | null = null;
    let campusLng: number | null = null;
    const hasCoords =
      body.campus_latitude !== null &&
      body.campus_latitude !== undefined &&
      body.campus_latitude !== '' &&
      body.campus_longitude !== null &&
      body.campus_longitude !== undefined &&
      body.campus_longitude !== '';

    if (hasCoords) {
      const coordCheck = validateCoordinates(body.campus_latitude, body.campus_longitude);
      if (!coordCheck.ok) {
        return sendJson(res, 400, { error: coordCheck.error }), true;
      }
      campusLat = coordCheck.lat;
      campusLng = coordCheck.lng;
    } else if (geofencingEnabled) {
      return sendJson(res, 400, { error: 'Valid campus latitude and longitude are required when geofencing is enabled.' }), true;
    }

    const { data: currentSettings } = await db.from('institution_settings').select('*').limit(1).maybeSingle();
    if (!currentSettings?.id) {
      return sendJson(res, 404, { error: 'Institution settings row not found.' }), true;
    }

    const beforeConfig = {
      enable_presence_guard: currentSettings.enable_presence_guard ?? true,
      campus_name: currentSettings.campus_name ?? 'Main Campus',
      campus_latitude: currentSettings.campus_latitude ?? null,
      campus_longitude: currentSettings.campus_longitude ?? null,
      campus_radius_meters: currentSettings.campus_radius_meters ?? 100,
      geofencing_enabled: currentSettings.geofencing_enabled ?? false,
      max_location_accuracy_meters: currentSettings.max_location_accuracy_meters ?? 100,
      approved_attendance_devices_limit: currentSettings.approved_attendance_devices_limit ?? 1,
      live_attendance_session_minutes: currentSettings.live_attendance_session_minutes ?? 2,
    };

    const afterConfig = {
      enable_presence_guard: enablePresenceGuard,
      campus_name: campusName,
      campus_latitude: campusLat,
      campus_longitude: campusLng,
      campus_radius_meters: radiusMeters,
      geofencing_enabled: geofencingEnabled,
      max_location_accuracy_meters: maxAccuracyMeters,
      approved_attendance_devices_limit: approvedDevicesLimit,
      live_attendance_session_minutes: sessionMinutes,
    };

    const { error: updErr } = await db
      .from('institution_settings')
      .update(afterConfig)
      .eq('id', currentSettings.id);

    if (updErr) {
      return sendJson(res, 500, { error: updErr.message || 'Failed to update campus security settings.' }), true;
    }

    // Keep the default campus_locations zone synchronized when coordinates are saved here
    if (campusLat !== null && campusLng !== null) {
      const { data: defLoc } = await db
        .from('campus_locations')
        .select('id')
        .eq('is_default', true)
        .limit(1)
        .maybeSingle();

      if (defLoc?.id) {
        await db
          .from('campus_locations')
          .update({
            name: campusName,
            latitude: campusLat,
            longitude: campusLng,
            radius_meters: radiusMeters,
            max_accuracy_meters: maxAccuracyMeters,
            is_active: true,
          })
          .eq('id', defLoc.id);
      } else {
        await db.from('campus_locations').insert({
          name: campusName,
          department_id: null,
          latitude: campusLat,
          longitude: campusLng,
          radius_meters: radiusMeters,
          max_accuracy_meters: maxAccuracyMeters,
          is_default: true,
          is_active: true,
          created_by: admin.userId,
        });
      }
    }

    invalidateInstitutionSettingsCache();
    await Promise.all([
      invalidateInstitutionSettingsRedisCache(),
      logSecurityEvent({
        actorId: admin.userId,
        actorEmail: admin.email,
        actorRole: 'admin',
        eventType: 'CAMPUS_SECURITY_UPDATED',
        severity: 'warning',
        targetResource: String(currentSettings.id),
        aalLevel: admin.aalLevel,
        ipHash,
        userAgent: ua,
        metadata: { before: beforeConfig, after: afterConfig, changedAt: new Date().toISOString() },
      }),
      db.from('activity_logs').insert({
        actor_id: admin.userId,
        actor_role: 'admin',
        action: 'CAMPUS_SECURITY_UPDATED',
        entity_type: 'institution_settings',
        entity_id: currentSettings.id,
        metadata: { before: beforeConfig, after: afterConfig },
      }),
    ]);

    sendJson(res, 200, { ok: true, campusSecurity: afterConfig });
    return true;
  }

  // 11. POST /api/admin/campus-locations -> Add or update department/campus geofence zone (MFA required)
  if (subPath === '/campus-locations' && req.method === 'POST') {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;

    const body = await readJsonBody(req);
    const id = body.id ? String(body.id).trim() : null;
    const name = String(body.name ?? '').trim().slice(0, 120);
    const rawDept = body.departmentId ?? body.department_id;
    const departmentId = rawDept ? String(rawDept).trim() : null;
    const radiusMeters = Math.round(Number(body.radiusMeters ?? body.radius_meters ?? 100));
    const maxAccuracyMeters = Math.round(Number(body.maxAccuracyMeters ?? body.max_accuracy_meters ?? 100));
    const isDefault = Boolean(body.isDefault ?? body.is_default);
    const isActive = (body.isActive ?? body.is_active) !== false;

    if (!name || name.length < 2) {
      return sendJson(res, 400, { error: 'Location name must be at least 2 characters.' }), true;
    }
    const coordCheck = validateCoordinates(body.latitude, body.longitude);
    if (!coordCheck.ok) {
      return sendJson(res, 400, { error: coordCheck.error }), true;
    }
    if (!Number.isFinite(radiusMeters) || radiusMeters < 20 || radiusMeters > 5000) {
      return sendJson(res, 400, { error: 'Radius must be between 20 and 5000 metres.' }), true;
    }
    if (!Number.isFinite(maxAccuracyMeters) || maxAccuracyMeters < 10 || maxAccuracyMeters > 1000) {
      return sendJson(res, 400, { error: 'Acceptable GPS accuracy must be between 10 and 1000 metres.' }), true;
    }

    let beforeRow: Record<string, unknown> | null = null;
    if (id) {
      const { data: ex } = await db.from('campus_locations').select('*').eq('id', id).maybeSingle();
      if (!ex) return sendJson(res, 404, { error: 'Campus location not found.' }), true;
      beforeRow = ex as Record<string, unknown>;
    }

    if (isDefault) {
      await db.from('campus_locations').update({ is_default: false }).neq('id', id ?? '00000000-0000-0000-0000-000000000000');
    }

    const rowData = {
      name,
      department_id: departmentId || null,
      latitude: coordCheck.lat,
      longitude: coordCheck.lng,
      radius_meters: radiusMeters,
      max_accuracy_meters: maxAccuracyMeters,
      is_default: isDefault,
      is_active: isActive,
      ...(id ? {} : { created_by: admin.userId }),
    };

    const { data: savedLoc, error: saveErr } = id
      ? await db.from('campus_locations').update(rowData).eq('id', id).select('*, department:departments(id, code, name)').single()
      : await db.from('campus_locations').insert(rowData).select('*, department:departments(id, code, name)').single();

    if (saveErr || !savedLoc) {
      return sendJson(res, 500, { error: saveErr?.message || 'Unable to save campus location.' }), true;
    }

    if (isDefault && isActive) {
      await db
        .from('institution_settings')
        .update({
          campus_name: name,
          campus_latitude: coordCheck.lat,
          campus_longitude: coordCheck.lng,
          campus_radius_meters: radiusMeters,
          max_location_accuracy_meters: maxAccuracyMeters,
        })
        .neq('id', '00000000-0000-0000-0000-000000000000');
      invalidateInstitutionSettingsCache();
      await invalidateInstitutionSettingsRedisCache();
    }

    await logSecurityEvent({
      actorId: admin.userId,
      actorEmail: admin.email,
      actorRole: 'admin',
      eventType: 'CAMPUS_LOCATION_SAVED',
      severity: 'warning',
      targetResource: String(savedLoc.id),
      aalLevel: admin.aalLevel,
      ipHash,
      userAgent: ua,
      metadata: { before: beforeRow, after: rowData },
    });

    sendJson(res, 200, { ok: true, location: savedLoc });
    return true;
  }

  // 12. DELETE /api/admin/campus-locations/:id -> Delete campus geofence zone (MFA required)
  if (subPath.startsWith('/campus-locations/') && req.method === 'DELETE') {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;

    const locId = subPath.slice('/campus-locations/'.length).trim();
    if (!/^[0-9a-f-]{36}$/i.test(locId)) {
      return sendJson(res, 400, { error: 'Valid campus location ID is required.' }), true;
    }

    const { data: existing } = await db.from('campus_locations').select('*').eq('id', locId).maybeSingle();
    if (!existing) {
      return sendJson(res, 404, { error: 'Campus location not found.' }), true;
    }

    await Promise.all([
      db.from('campus_locations').delete().eq('id', locId),
      logSecurityEvent({
        actorId: admin.userId,
        actorEmail: admin.email,
        actorRole: 'admin',
        eventType: 'CAMPUS_LOCATION_DELETED',
        severity: 'warning',
        targetResource: locId,
        aalLevel: admin.aalLevel,
        ipHash,
        userAgent: ua,
        metadata: { deleted: existing },
      }),
    ]);

    sendJson(res, 200, { ok: true });
    return true;
  }

  // 13. POST /api/admin/campus-security/test-location -> Verify current GPS coords against target campus boundary
  if (subPath === '/campus-security/test-location' && req.method === 'POST') {
    const admin = await requireVerifiedAdmin(req, res, { requireCsrf: true, requireMfa: true });
    if (!admin) return true;

    const body = await readJsonBody(req);
    const probeCoord = validateCoordinates(body.latitude, body.longitude);
    if (!probeCoord.ok) {
      return sendJson(res, 400, { error: probeCoord.error }), true;
    }

    let targetLat: number | null = null;
    let targetLng: number | null = null;
    let radiusMeters = 100;
    let maxAccuracyMeters = 100;
    let campusName = 'Main Campus';

    if (body.locationId) {
      const locRes = await db
        .from('campus_locations')
        .select('name, latitude, longitude, radius_meters, max_accuracy_meters')
        .eq('id', String(body.locationId).trim())
        .maybeSingle();
      if (!locRes.data) {
        return sendJson(res, 404, { error: 'Selected campus zone was not found.' }), true;
      }
      targetLat = Number(locRes.data.latitude);
      targetLng = Number(locRes.data.longitude);
      radiusMeters = Number(locRes.data.radius_meters ?? 100);
      maxAccuracyMeters = Number(locRes.data.max_accuracy_meters ?? 100);
      campusName = String(locRes.data.name ?? campusName);
    } else if (body.targetLatitude !== undefined && body.targetLongitude !== undefined && body.targetLatitude !== null && body.targetLongitude !== null) {
      const tgt = validateCoordinates(body.targetLatitude, body.targetLongitude);
      if (!tgt.ok) return sendJson(res, 400, { error: tgt.error }), true;
      targetLat = tgt.lat;
      targetLng = tgt.lng;
      radiusMeters = Math.min(5000, Math.max(20, Math.round(Number(body.radiusMeters ?? 100))));
      maxAccuracyMeters = Math.min(1000, Math.max(10, Math.round(Number(body.maxAccuracyMeters ?? 100))));
    } else {
      const settings = await getInstitutionSettingsWithRedis();
      if (typeof settings?.campus_latitude === 'number' && typeof settings?.campus_longitude === 'number') {
        targetLat = settings.campus_latitude;
        targetLng = settings.campus_longitude;
        radiusMeters = Number(settings.campus_radius_meters ?? 100);
        maxAccuracyMeters = Number(settings.max_location_accuracy_meters ?? 100);
        campusName = String(settings.campus_name ?? campusName);
      }
    }

    if (targetLat === null || targetLng === null) {
      return sendJson(res, 400, { error: 'Enter or save campus coordinates before testing boundary distance.' }), true;
    }

    const distanceMeters = computeHaversineMeters(probeCoord.lat, probeCoord.lng, targetLat, targetLng);
    const accuracy = body.accuracyMeters ? Math.round(Number(body.accuracyMeters)) : null;
    const withinBoundary = distanceMeters <= radiusMeters;
    const accuracyOk = accuracy === null || accuracy <= maxAccuracyMeters;

    sendJson(res, 200, {
      ok: true,
      campusName,
      distanceMeters,
      radiusMeters,
      inside: withinBoundary,
      withinBoundary,
      accuracyOk,
      maxAccuracyMeters,
      reportedAccuracyMeters: accuracy ?? 0,
    });
    return true;
  }

  return false;
}
