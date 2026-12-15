import { getServerConfig, getServerDb } from '../lib/env';
import {
  renderAttendifyEmail,
  type EmailCategory,
  type EmailTemplateKey,
} from './emailTemplates';

export interface BrevoDispatchResult {
  status: 'accepted' | 'failed' | 'suppressed_rate_limit' | 'suppressed_dedup' | 'unconfigured';
  messageId?: string;
  httpStatus?: number;
  error?: string;
}

export async function getBrevoQuotaStats(): Promise<{
  budget: number;
  attemptedToday: number;
  acceptedToday: number;
  failedToday: number;
  remainingEstimated: number;
  byCategory: Record<EmailCategory, number>;
}> {
  const db = getServerDb();
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const [{ data: settings }, { data: rows }] = await Promise.all([
    db.from('institution_settings').select('daily_email_budget').limit(1).maybeSingle(),
    db
      .from('email_delivery_logs')
      .select('status, template_category')
      .gte('created_at', startOfDay.toISOString()),
  ]);

  const budget = Number(settings?.daily_email_budget ?? 300);
  const allRows = rows ?? [];
  const acceptedToday = allRows.filter((r) => r.status === 'accepted' || r.status === 'sent' || r.status === 'delivered').length;
  const failedToday = allRows.filter((r) => r.status === 'failed' || r.status === 'bounced').length;
  const attemptedToday = allRows.filter((r) => !String(r.status).startsWith('suppressed')).length;

  const byCategory: Record<EmailCategory, number> = {
    security: 0,
    registration: 0,
    recovery: 0,
    approval: 0,
    notification: 0,
  };
  for (const r of allRows) {
    const cat = r.template_category as EmailCategory;
    if (cat in byCategory) {
      byCategory[cat] += 1;
    }
  }

  return {
    budget,
    attemptedToday,
    acceptedToday,
    failedToday,
    remainingEstimated: Math.max(0, budget - acceptedToday),
    byCategory,
  };
}

export async function sendTransactionalEmail(params: {
  recipientEmail: string;
  recipientName?: string;
  templateKey: EmailTemplateKey;
  variables: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<BrevoDispatchResult> {
  const cfg = getServerConfig();
  const db = getServerDb();
  const email = params.recipientEmail.trim().toLowerCase();
  const rendered = renderAttendifyEmail(params.templateKey, params.variables, cfg.appUrl);

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();

  // Execute deduplication check, global daily count, and per-user daily count in parallel!
  const [dupRes, quotaCountRes, userTodayRes, budgetSettingRes] = await Promise.all([
    params.idempotencyKey
      ? db.from('email_delivery_logs').select('id').eq('idempotency_key', params.idempotencyKey).maybeSingle()
      : Promise.resolve({ data: null }),
    db
      .from('email_delivery_logs')
      .select('id', { count: 'exact', head: true })
      .in('status', ['accepted', 'sent', 'delivered'])
      .gte('created_at', startOfDay.toISOString()),
    db
      .from('email_delivery_logs')
      .select('id', { count: 'exact', head: true })
      .eq('recipient_email', email)
      .in('status', ['accepted', 'sent', 'delivered'])
      .gte('created_at', dayAgo),
    db.from('institution_settings').select('daily_email_budget').limit(1).maybeSingle(),
  ]);

  if (dupRes.data) {
    return { status: 'suppressed_dedup' };
  }

  const budget = Number(budgetSettingRes.data?.daily_email_budget ?? 300);
  const remainingEstimated = Math.max(0, budget - Number(quotaCountRes.count ?? 0));

  if (remainingEstimated <= 0 || (remainingEstimated <= 25 && rendered.priority >= 3)) {
    await db.from('email_delivery_logs').insert({
      recipient_email: email,
      template_key: params.templateKey,
      template_category: rendered.category,
      subject: rendered.subject,
      preheader: rendered.preheader,
      status: 'suppressed_rate_limit',
      idempotency_key: params.idempotencyKey ?? null,
      error_message: 'Daily institutional Brevo budget threshold reached; reserved for critical security messages.',
    });
    return { status: 'suppressed_rate_limit', error: 'Daily email quota budget reached.' };
  }

  if (Number(userTodayRes.count ?? 0) >= 20) {
    await db.from('email_delivery_logs').insert({
      recipient_email: email,
      template_key: params.templateKey,
      template_category: rendered.category,
      subject: rendered.subject,
      preheader: rendered.preheader,
      status: 'suppressed_rate_limit',
      idempotency_key: params.idempotencyKey ?? null,
      error_message: 'Per-recipient daily transactional limit reached.',
    });
    return { status: 'suppressed_rate_limit', error: 'Daily recipient email limit reached.' };
  }

  if (!cfg.brevoApiKey || !cfg.brevoSenderEmail) {
    await db.from('email_delivery_logs').insert({
      recipient_email: email,
      template_key: params.templateKey,
      template_category: rendered.category,
      subject: rendered.subject,
      preheader: rendered.preheader,
      status: 'unconfigured',
      idempotency_key: params.idempotencyKey ?? null,
      error_message: 'Missing server BREVO_API_KEY or BREVO_SENDER_EMAIL.',
    });
    return { status: 'unconfigured', error: 'Brevo server email service is not configured.' };
  }

  let lastError = 'Email delivery failed';
  let lastHttp = 0;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6500);

      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'accept': 'application/json',
          'content-type': 'application/json',
          'api-key': cfg.brevoApiKey,
        },
        body: JSON.stringify({
          sender: { name: cfg.brevoSenderName || 'Attendify', email: cfg.brevoSenderEmail },
          to: [{ email, name: params.recipientName || String(params.variables.firstName ?? email) }],
          subject: rendered.subject,
          htmlContent: rendered.htmlContent,
          textContent: rendered.textContent,
          headers: {
            'X-Attendify-Category': rendered.category,
          },
        }),
        signal: controller.signal,
      });

      clearTimeout(timeout);
      lastHttp = response.status;

      if (response.ok) {
        const resBody = (await response.json()) as { messageId?: string };
        await db.from('email_delivery_logs').insert({
          recipient_email: email,
          template_key: params.templateKey,
          template_category: rendered.category,
          subject: rendered.subject,
          preheader: rendered.preheader,
          status: 'accepted',
          provider: 'brevo',
          provider_message_id: resBody.messageId ?? null,
          brevo_http_status: response.status,
          attempts: attempt,
          idempotency_key: params.idempotencyKey ?? null,
        });
        return { status: 'accepted', messageId: resBody.messageId, httpStatus: response.status };
      }

      let providerErr = `Brevo HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { message?: string };
        if (errJson?.message) providerErr = `${response.status}: ${errJson.message.slice(0, 140)}`;
      } catch {
        // Ignore
      }
      lastError = providerErr;
      if (response.status < 500 && response.status !== 429) break;
    } catch (err) {
      lastError = err instanceof Error ? err.message.slice(0, 140) : 'Network timeout contacting Brevo';
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 250));
  }

  await db.from('email_delivery_logs').insert({
    recipient_email: email,
    template_key: params.templateKey,
    template_category: rendered.category,
    subject: rendered.subject,
    preheader: rendered.preheader,
    status: 'failed',
    provider: 'brevo',
    brevo_http_status: lastHttp || null,
    attempts: 2,
    idempotency_key: params.idempotencyKey ?? null,
    error_message: lastError,
  });

  return { status: 'failed', httpStatus: lastHttp, error: lastError };
}

export async function enqueueNotificationOutbox(params: {
  recipientEmail: string;
  recipientUserId?: string | null;
  templateKey: EmailTemplateKey;
  variables: Record<string, unknown>;
  idempotencyKey: string;
}): Promise<void> {
  const db = getServerDb();
  await db
    .from('notification_outbox')
    .upsert(
      {
        recipient_email: params.recipientEmail.trim().toLowerCase(),
        recipient_user_id: params.recipientUserId ?? null,
        template_key: params.templateKey,
        variables: params.variables,
        idempotency_key: params.idempotencyKey,
        status: 'pending',
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true }
    );
}
