import crypto from 'node:crypto';
import { getServerConfig, getServerDb } from '../lib/env';
import { captureServerException } from '../lib/sentry';

export type NotificationPreferenceKey =
  | 'attendance_updates'
  | 'shortage_alerts'
  | 'corrections'
  | 'timetable_changes'
  | 'announcements';

interface FcmAccessTokenCache {
  token: string;
  expiresAtMs: number;
}

let accessTokenCache: FcmAccessTokenCache | null = null;

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function getFirebaseAccessToken(): Promise<string | null> {
  const cfg = getServerConfig();
  if (!cfg.statusReport.fcmConfigured) {
    return null;
  }

  const nowMs = Date.now();
  if (accessTokenCache && accessTokenCache.expiresAtMs - 60_000 > nowMs) {
    return accessTokenCache.token;
  }

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + 3600;

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: cfg.firebaseClientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp,
    })
  );
  const unsignedJwt = `${header}.${claim}`;

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  let signingKey = cfg.firebasePrivateKey;
  if (cfg.usesAmplify && process.env.FCM_WRAP_KEY) {
    const { data } = await getServerDb().from('app_runtime_config').select('sealed').eq('id', 'fcm').single();
    if (!data?.sealed) return null;
    const box = Buffer.from(data.sealed, 'base64');
    const cipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.FCM_WRAP_KEY, 'base64'), box.subarray(0, 12));
    cipher.setAuthTag(box.subarray(-16));
    signingKey = Buffer.concat([cipher.update(box.subarray(12, -16)), cipher.final()]).toString('utf8');
  }
  const signature = base64UrlEncode(signer.sign(signingKey));
  const assertion = `${unsignedJwt}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    throw new Error(`Google OAuth token exchange failed (${res.status})`);
  }

  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('Missing access_token in Google OAuth response');
  }

  accessTokenCache = {
    token: json.access_token,
    expiresAtMs: nowMs + Number(json.expires_in ?? 3600) * 1000,
  };
  return accessTokenCache.token;
}

export function clearFcmTokenCacheForTest(): void {
  accessTokenCache = null;
}

/**
 * Dispatches generic privacy-safe FCM push notifications to active devices owned by target users.
 * Honors `profiles.notification_preferences` and automatically deactivates unregistered tokens.
 * Never includes student PII, attendance percentages, or OTP codes inside push payloads.
 */
export async function sendFcmPushToUsers(params: {
  userIds: string[];
  title: string;
  body: string;
  link?: string;
  preferenceKey?: NotificationPreferenceKey;
}): Promise<{ attempted: number; delivered: number; deactivatedTokens: number; skippedReason?: string }> {
  const uniqueUserIds = [...new Set(params.userIds.filter(Boolean))];
  if (uniqueUserIds.length === 0) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: 'no_recipients' };
  }

  const pushFlag = (process.env.DISABLE_FCM_PUSH || '').trim().toLowerCase();
  if (pushFlag === '1' || pushFlag === 'true') {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: 'push_safely_disabled' };
  }

  const cfg = getServerConfig();
  if (!cfg.statusReport.fcmConfigured) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: 'fcm_not_configured' };
  }

  const db = getServerDb();

  // Filter out users who explicitly turned off this notification category or push alerts
  let allowedUserIds = uniqueUserIds;
  const userPrefsById = new Map<string, Record<string, unknown>>();
  if (params.preferenceKey) {
    const { data: profPrefs, error: profError } = await db
      .from('profiles')
      .select('id, notification_preferences')
      .in('id', uniqueUserIds);

    if (profError) {
      return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: 'db_error' };
    }

    for (const p of profPrefs ?? []) {
      userPrefsById.set(String(p.id), (p.notification_preferences as Record<string, unknown> | null) ?? {});
    }

    allowedUserIds = (profPrefs ?? [])
      .filter((p) => {
        const prefs = (p.notification_preferences as Record<string, unknown> | null) ?? {};
        if (prefs.push === false) return false;
        if (params.preferenceKey === 'shortage_alerts' && prefs.email_shortage === false && prefs.browser_push === false && prefs.native_push === false) {
          return false;
        }
        return prefs[params.preferenceKey!] !== false;
      })
      .map((p) => String(p.id));
  }

  if (allowedUserIds.length === 0) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: 'opted_out' };
  }

  const { data: tokens } = await db
    .from('push_device_tokens')
    .select('id, token, user_id, platform')
    .in('user_id', allowedUserIds)
    .eq('is_active', true)
    .limit(500);

  const tokenRows = ((tokens as Array<{ id: string; token: string; user_id: string; platform?: string }> | null) ?? []).filter((row) => {
    const prefs = userPrefsById.get(row.user_id);
    if (!prefs) return true;
    if (row.platform === 'android_native') {
      return prefs.native_push !== false;
    }
    return prefs.browser_push !== false;
  });
  if (tokenRows.length === 0) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: 'no_active_tokens' };
  }

  let accessToken: string | null = null;
  try {
    accessToken = await getFirebaseAccessToken();
  } catch (err) {
    captureServerException(err, { jobType: 'fcm_oauth' });
    return { attempted: tokenRows.length, delivered: 0, deactivatedTokens: 0, skippedReason: 'oauth_error' };
  }

  if (!accessToken) {
    return { attempted: 0, delivered: 0, deactivatedTokens: 0, skippedReason: 'oauth_unavailable' };
  }

  const safeTitle = params.title.slice(0, 100);
  const safeBody = params.body.slice(0, 200);
  const safeLink = params.link && params.link.startsWith('/') ? params.link : '/';
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(cfg.firebaseProjectId)}/messages:send`;

  const androidChannelId =
    params.preferenceKey === 'shortage_alerts'
      ? 'attendify_alerts'
      : params.preferenceKey === 'announcements'
        ? 'attendify_announcements'
        : 'attendify_attendance';

  let delivered = 0;
  const expiredTokenIds: string[] = [];

  // Process in bounded batches of 20 concurrent HTTP v1 calls
  for (let i = 0; i < tokenRows.length; i += 20) {
    const chunk = tokenRows.slice(i, i + 20);
    await Promise.all(
      chunk.map(async (row) => {
        try {
          const r = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token: row.token,
                notification: {
                  title: safeTitle,
                  body: safeBody,
                },
                android: {
                  priority: 'high',
                  notification: {
                    channel_id: androidChannelId,
                  },
                },
                webpush: {
                  fcm_options: {
                    link: safeLink,
                  },
                },
                data: {
                  link: safeLink,
                },
              },
            }),
            signal: AbortSignal.timeout(5000),
          });

          if (r.ok) {
            delivered += 1;
            return;
          }

          const errBody = await r.text();
          if (
            r.status === 404 ||
            r.status === 410 ||
            /UNREGISTERED|REGISTRATION_TOKEN_NOT_VALID|INVALID_ARGUMENT/i.test(errBody)
          ) {
            expiredTokenIds.push(row.id);
          }
        } catch {
          // Bounded per-device delivery failure does not abort remaining tokens
        }
      })
    );
  }

  if (expiredTokenIds.length > 0) {
    await db.from('push_device_tokens').update({ is_active: false }).in('id', expiredTokenIds);
  }

  return {
    attempted: tokenRows.length,
    delivered,
    deactivatedTokens: expiredTokenIds.length,
  };
}
