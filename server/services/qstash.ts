import type { IncomingMessage, ServerResponse } from 'node:http';
import { Client as QStashClient, Receiver as QStashReceiver } from '@upstash/qstash';
import { getServerConfig, getServerDb } from '../lib/env';
import { readRawBody, sendJson } from '../lib/http';
import { redisAcquireCooldownLock, redisIncrementDailyCounter } from '../lib/redis';
import { captureServerException } from '../lib/sentry';
import { sendTransactionalEmail } from './brevo';
import type { EmailTemplateKey } from './emailTemplates';
import { sendFcmPushToUsers, type NotificationPreferenceKey } from './fcm';

export type BackgroundJobType =
  | 'attendance_submitted_batch'
  | 'attendance_correction_notify'
  | 'leave_decision_notify'
  | 'account_approval_notify'
  | 'timetable_change_batch'
  | 'announcement_broadcast_batch'
  | 'low_attendance_warnings'
  | 'daily_maintenance';

export interface QueuedJobPayload {
  userIds?: string[];
  title?: string;
  body?: string;
  category?: string;
  link?: string;
  preferenceKey?: NotificationPreferenceKey;
  emailRecipient?: {
    email: string;
    name: string;
    templateKey: EmailTemplateKey;
    variables: Record<string, unknown>;
  };
  [key: string]: unknown;
}

const QSTASH_DAILY_SOFT_LIMIT = 450; // Upstash free-tier 500 messages/day safety buffer

export function todayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Computes institutional calendar date in Asia/Kolkata (UTC+05:30).
 * Ensures daily maintenance scheduled at 18:30 UTC (= 00:00 IST) derives a unique key per IST day.
 */
export function todayKolkataKey(referenceDate: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(referenceDate);
}

function getQStashClient(): QStashClient | null {
  const cfg = getServerConfig();
  if (!cfg.qstashToken) return null;
  return new QStashClient({
    token: cfg.qstashToken,
    baseUrl: cfg.qstashUrl || undefined,
  });
}

function getQStashReceiver(): QStashReceiver | null {
  const cfg = getServerConfig();
  if (!cfg.qstashCurrentSigningKey) return null;
  return new QStashReceiver({
    currentSigningKey: cfg.qstashCurrentSigningKey,
    nextSigningKey: cfg.qstashNextSigningKey || cfg.qstashCurrentSigningKey,
  });
}

/**
 * Durable transactional outbox publisher:
 * 1) Persists pending job in PostgreSQL `notification_outbox` first (idempotent).
 * 2) Publishes compact callback reference to Upstash QStash when configured & within free-tier budget.
 * 3) If QStash is unreachable or skipped, leaves job pending for daily maintenance/outbox sweep recovery.
 * Never throws into critical synchronous attendance/auth transactions.
 */
export async function enqueueBackgroundJob(params: {
  jobType: BackgroundJobType;
  idempotencyKey: string;
  channel?: 'push' | 'email' | 'in_app' | 'maintenance';
  payload: QueuedJobPayload;
  delaySeconds?: number;
}): Promise<{ queued: boolean; outboxId: string | null; qstashMessageId: string | null; fallbackPending: boolean }> {
  const db = getServerDb();
  const cfg = getServerConfig();

  let outboxId: string | null = null;
  try {
    const { data: inserted, error: insErr } = await db
      .from('notification_outbox')
      .insert({
        recipient_email: params.payload.emailRecipient?.email ?? null,
        recipient_user_id: params.payload.userIds?.[0] ?? null,
        template_key: params.jobType,
        channel: params.channel ?? 'push',
        job_type: params.jobType,
        variables: {},
        payload: params.payload,
        idempotency_key: params.idempotencyKey,
        status: 'pending',
      })
      .select('id')
      .maybeSingle();

    if (insErr?.code === '23505') {
      return { queued: true, outboxId: null, qstashMessageId: null, fallbackPending: false };
    }
    outboxId = inserted?.id ?? null;
  } catch (err) {
    captureServerException(err, { jobType: params.jobType });
    return { queued: false, outboxId: null, qstashMessageId: null, fallbackPending: true };
  }

  // Preview isolation: prevent bulk notification fan-out & route QStash callbacks strictly to the Preview URL
  const isPreviewEnv = process.env.VERCEL_ENV === 'preview';
  if (isPreviewEnv && (params.payload.userIds?.length ?? 0) > 5) {
    return { queued: false, outboxId, qstashMessageId: null, fallbackPending: true };
  }

  const qstash = getQStashClient();
  const previewOrigin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.replace(/^https?:\/\//i, '')}` : '';
  const callbackBase = isPreviewEnv && previewOrigin ? previewOrigin : cfg.appUrl;
  const canUsePublicCallback = Boolean(callbackBase && /^https?:\/\//i.test(callbackBase) && !callbackBase.includes('localhost'));

  if (!qstash || !canUsePublicCallback) {
    return { queued: false, outboxId, qstashMessageId: null, fallbackPending: true };
  }

  const dailyPublished = await redisIncrementDailyCounter('qstash_pub', todayUtcKey());
  if (dailyPublished !== null && dailyPublished > QSTASH_DAILY_SOFT_LIMIT) {
    if (outboxId) {
      await db
        .from('notification_outbox')
        .update({ last_error: 'Deferred to maintenance sweep (QStash daily free-tier soft cap).' })
        .eq('id', outboxId);
    }
    return { queued: false, outboxId, qstashMessageId: null, fallbackPending: true };
  }

  try {
    const published = await qstash.publishJSON({
      url: `${callbackBase}/api/jobs/qstash`,
      body: {
        outboxId,
        jobType: params.jobType,
        idempotencyKey: params.idempotencyKey,
      },
      retries: 2,
      deduplicationId: params.idempotencyKey,
      ...(params.delaySeconds && params.delaySeconds > 0 ? { delay: params.delaySeconds } : {}),
    });

    const msgId = (published as { messageId?: string }).messageId ?? null;
    if (outboxId && msgId) {
      await db.from('notification_outbox').update({ qstash_message_id: msgId }).eq('id', outboxId);
    }
    void maybeRecoverPendingOutboxBatch();
    return { queued: true, outboxId, qstashMessageId: msgId, fallbackPending: false };
  } catch (err) {
    captureServerException(err, { jobType: params.jobType });
    if (outboxId) {
      await db
        .from('notification_outbox')
        .update({
          last_error: err instanceof Error ? err.message.slice(0, 240) : 'QStash publish error',
          next_retry_at: new Date(Date.now() + 120_000).toISOString(),
        })
        .eq('id', outboxId);
    }
    void maybeRecoverPendingOutboxBatch();
    return { queued: false, outboxId, qstashMessageId: null, fallbackPending: true };
  }
}

/**
 * Throttled (1 sweep per 5 minutes via Redis NX lock) inline recovery for due pending outbox jobs.
 * Prevents prolonged delivery gaps if QStash temporarily failed earlier in the day.
 */
export async function maybeRecoverPendingOutboxBatch(): Promise<number> {
  try {
    const acquired = await redisAcquireCooldownLock('outbox_recovery_sweep', 300);
    if (!acquired) return 0;

    const db = getServerDb();
    const nowIso = new Date().toISOString();
    const { data: dueJobs } = await db
      .from('notification_outbox')
      .select('*')
      .eq('status', 'pending')
      .lte('next_retry_at', nowIso)
      .order('created_at', { ascending: true })
      .limit(5);

    let processed = 0;
    for (const item of dueJobs ?? []) {
      try {
        await processOutboxRecord(item as Record<string, unknown>);
        processed += 1;
      } catch (err) {
        captureServerException(err, { jobType: String(item.job_type ?? 'outbox_sweep') });
      }
    }
    return processed;
  } catch {
    return 0;
  }
}

async function pingBetterStackHeartbeat(url: string): Promise<{ sent: boolean; status: number | null }> {
  // Never emit production uptime heartbeats from Preview deployments
  if (process.env.VERCEL_ENV === 'preview' && process.env.ALLOW_PREVIEW_HEARTBEAT !== '1') {
    return { sent: false, status: null };
  }
  if (!url || !/^https:\/\//i.test(url)) {
    return { sent: false, status: null };
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
    });
    return { sent: res.ok, status: res.status };
  } catch {
    return { sent: false, status: null };
  }
}

export async function runDailyMaintenanceTask(triggerSource: 'qstash_schedule' | 'admin_manual'): Promise<{
  ok: boolean;
  cleanedSessions: number;
  retriedJobs: number;
  removedPushTokens: number;
  lowAttendanceAlerts: number;
  heartbeatSent: boolean;
  heartbeatStatus: number | null;
}> {
  const db = getServerDb();
  const cfg = getServerConfig();
  const startedMs = Date.now();

  const { data: runRow } = await db
    .from('system_maintenance_runs')
    .insert({
      run_type: 'daily_maintenance',
      status: 'running',
      started_at: new Date().toISOString(),
    })
    .select('id')
    .single();

  let cleanedSessions = 0;
  let retriedJobs = 0;
  let removedPushTokens = 0;
  let lowAttendanceAlerts = 0;

  try {
    // 1. Prune expired auth_sessions & otp_challenges
    const cutoffIso = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const { data: delSess } = await db
      .from('auth_sessions')
      .delete()
      .lt('absolute_expires_at', cutoffIso)
      .select('id');
    cleanedSessions = (delSess ?? []).length;

    await db.from('otp_challenges').delete().lt('expires_at', cutoffIso);

    // 2. Remove stale inactive push tokens older than 30 days
    const staleTokenCutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const { data: delTokens } = await db
      .from('push_device_tokens')
      .delete()
      .eq('is_active', false)
      .lt('updated_at', staleTokenCutoff)
      .select('id');
    removedPushTokens = (delTokens ?? []).length;

    // 3. Sweep pending notification_outbox jobs missed during QStash outages or deferred by soft cap
    const nowIso = new Date().toISOString();
    const { data: pendingOutbox } = await db
      .from('notification_outbox')
      .select('*')
      .eq('status', 'pending')
      .lte('next_retry_at', nowIso)
      .order('created_at', { ascending: true })
      .limit(25);

    for (const item of pendingOutbox ?? []) {
      try {
        await processOutboxRecord(item as Record<string, unknown>);
        retriedJobs += 1;
      } catch (jobErr) {
        captureServerException(jobErr, { jobType: String(item.job_type ?? 'outbox_sweep') });
      }
    }

    // 4. Batched daily low-attendance check (once per student per day; avoids Brevo spam by using in-app + push)
    const { data: sett } = await db
      .from('institution_settings')
      .select('min_attendance_percentage')
      .limit(1)
      .maybeSingle();
    const minThreshold = Number(sett?.min_attendance_percentage ?? 75);

    const { data: lowStudents } = await db
      .from('students')
      .select('id, profile_id')
      .eq('verification_status', 'verified')
      .eq('is_active', true)
      .limit(450);

    // Evaluate attendance shortage efficiently via aggregated RPC or recent count without downloading all history
    const notifyLowIds: string[] = [];
    const todayTag = todayUtcKey();
    for (const s of (lowStudents ?? []).slice(0, 60)) {
      if (!s.profile_id) continue;
      const { data: stats } = await db.rpc('get_student_subject_stats', { p_student_id: s.id });
      const rows = (stats as Array<{ total_conducted?: number; effective_attended?: number }> | null) ?? [];
      const conducted = rows.reduce((a, r) => a + Number(r.total_conducted ?? 0), 0);
      const attended = rows.reduce((a, r) => a + Number(r.effective_attended ?? 0), 0);
      if (conducted >= 4 && (attended / conducted) * 100 < minThreshold) {
        notifyLowIds.push(s.profile_id);
      }
    }

    if (notifyLowIds.length > 0) {
      await db.from('notifications').insert(
        notifyLowIds.map((uid) => ({
          user_id: uid,
          title: 'Attendance Shortage Reminder',
          message: `Your overall attendance is currently below ${minThreshold}%. Open your Recovery Planner to stay eligible.`,
          category: 'shortage',
          link: '/student/recovery-planner',
        }))
      );
      await sendFcmPushToUsers({
        userIds: notifyLowIds,
        title: 'Attendance Reminder',
        body: 'Check your subject attendance status and recovery plan inside Attendify.',
        link: '/student/recovery-planner',
        preferenceKey: 'shortage_alerts',
      });
      lowAttendanceAlerts = notifyLowIds.length;
    }

    // Send Better Stack Heartbeat strictly AFTER all maintenance steps succeed
    const hb = await pingBetterStackHeartbeat(cfg.betterstackHeartbeatUrl);

    if (runRow?.id) {
      await db
        .from('system_maintenance_runs')
        .update({
          status: 'completed',
          heartbeat_sent: hb.sent,
          heartbeat_status: hb.status,
          cleaned_sessions: cleanedSessions,
          retried_jobs: retriedJobs,
          removed_push_tokens: removedPushTokens,
          low_attendance_alerts: lowAttendanceAlerts,
          duration_ms: Date.now() - startedMs,
          completed_at: new Date().toISOString(),
          error_summary: hb.sent ? null : `Trigger=${triggerSource}; today=${todayTag}; heartbeat_skipped_or_unreached`,
        })
        .eq('id', runRow.id);
    }

    return {
      ok: true,
      cleanedSessions,
      retriedJobs,
      removedPushTokens,
      lowAttendanceAlerts,
      heartbeatSent: hb.sent,
      heartbeatStatus: hb.status,
    };
  } catch (err) {
    captureServerException(err, { jobType: 'daily_maintenance' });
    if (runRow?.id) {
      await db
        .from('system_maintenance_runs')
        .update({
          status: 'failed',
          heartbeat_sent: false,
          duration_ms: Date.now() - startedMs,
          completed_at: new Date().toISOString(),
          error_summary: err instanceof Error ? err.message.slice(0, 240) : 'Maintenance failure',
        })
        .eq('id', runRow.id);
    }
    throw err;
  }
}

async function processOutboxRecord(record: Record<string, unknown>): Promise<Record<string, unknown>> {
  const db = getServerDb();
  const jobType = String(record.job_type ?? record.template_key ?? '') as BackgroundJobType;
  const payload = ((record.payload as QueuedJobPayload | null) ?? {}) as QueuedJobPayload;
  const outboxId = String(record.id);
  const attempts = Number(record.attempts ?? 0) + 1;
  const maxAttempts = Number(record.max_attempts ?? 3);

  try {
    await db
      .from('notification_outbox')
      .update({ status: 'processing', attempts })
      .eq('id', outboxId);

    const summary: Record<string, unknown> = { jobType };

    if (payload.userIds && payload.userIds.length > 0 && payload.title && payload.body) {
      // Optionally create in-app rows if caller requested batched fan-out
      if (payload.insertInApp === true) {
        const rows = payload.userIds.map((uid) => ({
          user_id: uid,
          title: payload.title,
          message: payload.body,
          category: payload.category ?? 'attendance',
          link: payload.link ?? '/',
        }));
        await db.from('notifications').insert(rows);
        summary.inAppInserted = rows.length;
      }

      const pushRes = await sendFcmPushToUsers({
        userIds: payload.userIds,
        title: payload.title,
        body: payload.body,
        link: payload.link,
        preferenceKey: payload.preferenceKey,
      });
      summary.push = pushRes;
    }

    if (payload.emailRecipient?.email) {
      const mailRes = await sendTransactionalEmail({
        recipientEmail: payload.emailRecipient.email,
        recipientName: payload.emailRecipient.name,
        templateKey: payload.emailRecipient.templateKey,
        variables: payload.emailRecipient.variables,
        idempotencyKey: `outbox_mail:${String(record.idempotency_key ?? outboxId)}`,
      });
      summary.emailStatus = mailRes.status;
    }

    await db
      .from('notification_outbox')
      .update({
        status: 'sent',
        processed_at: new Date().toISOString(),
        last_error: null,
      })
      .eq('id', outboxId);

    return summary;
  } catch (err) {
    const nextStatus = attempts >= maxAttempts ? 'dead_letter' : 'pending';
    await db
      .from('notification_outbox')
      .update({
        status: nextStatus,
        last_error: err instanceof Error ? err.message.slice(0, 240) : 'Outbox execution failed',
        next_retry_at: new Date(Date.now() + attempts * 120_000).toISOString(),
      })
      .eq('id', outboxId);
    throw err;
  }
}

export async function handleQstashCallback(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed.' }), true;
  }

  const receiver = getQStashReceiver();
  if (!receiver) {
    return sendJson(res, 503, { error: 'QStash signing keys not configured on server.' }), true;
  }

  const signature = req.headers['upstash-signature'];
  const messageIdHeader = req.headers['upstash-message-id'];
  const qstashMessageId = typeof messageIdHeader === 'string' ? messageIdHeader : null;

  if (typeof signature !== 'string' || !signature.trim()) {
    return sendJson(res, 401, { error: 'Missing Upstash-Signature header.' }), true;
  }

  const rawBody = await readRawBody(req, 256_000);
  const cfg = getServerConfig();
  const host = typeof req.headers.host === 'string' ? req.headers.host : '';
  const previewCallbackUrl =
    process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL.replace(/^https?:\/\//i, '')}/api/jobs/qstash`
      : '';
  const callbackUrl = previewCallbackUrl
    ? previewCallbackUrl
    : cfg.appUrl && !cfg.appUrl.includes('localhost')
      ? `${cfg.appUrl}/api/jobs/qstash`
      : host
        ? `https://${host}/api/jobs/qstash`
        : undefined;

  try {
    const valid = await receiver.verify({
      signature,
      body: rawBody,
      url: callbackUrl,
    });
    if (!valid) {
      return sendJson(res, 401, { error: 'Invalid QStash signature.' }), true;
    }
  } catch (err) {
    captureServerException(err, { route: '/jobs/qstash', method: 'POST', status: 401 });
    return sendJson(res, 401, { error: 'QStash signature verification failed.' }), true;
  }

  let parsed: { outboxId?: string; jobType?: BackgroundJobType; idempotencyKey?: string } = {};
  try {
    parsed = JSON.parse(rawBody || '{}');
  } catch {
    return sendJson(res, 400, { error: 'Invalid QStash JSON payload.' }), true;
  }

  const jobType = parsed.jobType ?? 'daily_maintenance';
  // Daily scheduled maintenance runs with a static {"jobType":"daily_maintenance"} body;
  // derive a deterministic key per Asia/Kolkata calendar date so retries are idempotent and next-day runs proceed.
  const idempotencyKey =
    jobType === 'daily_maintenance'
      ? `maint:kolkata:${todayKolkataKey()}`
      : parsed.idempotencyKey || (qstashMessageId ? `qmsg:${qstashMessageId}` : `${jobType}:${todayUtcKey()}`);
  const db = getServerDb();
  const startedMs = Date.now();

  const { data: existingExec } = await db
    .from('background_job_executions')
    .select('id, status, started_at')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  if (existingExec?.status === 'completed') {
    return sendJson(res, 200, { ok: true, idempotentSkip: true }), true;
  }

  // Concurrent duplicate delivery guard, with 5-minute stale-worker lock recovery
  if (existingExec?.status === 'processing' && existingExec.started_at) {
    const startedAgeMs = Date.now() - Date.parse(String(existingExec.started_at));
    if (Number.isFinite(startedAgeMs) && startedAgeMs < 300_000) {
      return sendJson(res, 200, { ok: true, idempotentSkip: true, inProgress: true }), true;
    }
  }

  await db.from('background_job_executions').upsert(
    {
      idempotency_key: idempotencyKey,
      job_type: jobType,
      qstash_message_id: qstashMessageId,
      status: 'processing',
      started_at: new Date().toISOString(),
    },
    { onConflict: 'idempotency_key' }
  );

  try {
    let summary: Record<string, unknown> = {};
    if (jobType === 'daily_maintenance') {
      summary = await runDailyMaintenanceTask('qstash_schedule');
    } else if (parsed.outboxId) {
      const { data: outboxRow } = await db
        .from('notification_outbox')
        .select('*')
        .eq('id', parsed.outboxId)
        .maybeSingle();

      if (outboxRow && outboxRow.status !== 'sent') {
        summary = await processOutboxRecord(outboxRow as Record<string, unknown>);
      } else {
        summary = { skipped: true, reason: 'already_sent_or_missing' };
      }
    }

    await db
      .from('background_job_executions')
      .update({
        status: 'completed',
        duration_ms: Date.now() - startedMs,
        summary,
        completed_at: new Date().toISOString(),
      })
      .eq('idempotency_key', idempotencyKey);

    return sendJson(res, 200, { ok: true, jobType, summary }), true;
  } catch (err) {
    captureServerException(err, { route: '/jobs/qstash', method: 'POST', status: 500, jobType });
    await db
      .from('background_job_executions')
      .update({
        status: 'failed',
        duration_ms: Date.now() - startedMs,
        error_message: err instanceof Error ? err.message.slice(0, 240) : 'Job failed',
        completed_at: new Date().toISOString(),
      })
      .eq('idempotency_key', idempotencyKey);

    return sendJson(res, 500, { error: 'Background job execution failed; eligible for retry.' }), true;
  }
}
