import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerDb } from '../lib/env';
import { sha256Hex } from '../lib/crypto';
import { getUserAgentLabel, readJsonBody, sendJson } from '../lib/http';
import { getSessionFromRequest, verifyCsrfHeader } from '../services/sessions';

const ALLOWED_PLATFORMS = new Set(['web', 'android_pwa', 'ios_pwa', 'desktop_pwa', 'android_native']);

export async function handleNotificationRoute(
  subPath: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== 'active') {
    return sendJson(res, 401, { error: 'Active authenticated session required.' }), true;
  }

  if (!verifyCsrfHeader(req, session)) {
    return sendJson(res, 403, { error: 'Invalid or missing CSRF header.' }), true;
  }

  const db = getServerDb();

  if (subPath === '/devices/register' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const token = String(body.token ?? '').trim();
    const rawPlatform = String(body.platform ?? 'web').trim();
    const platform = ALLOWED_PLATFORMS.has(rawPlatform) ? rawPlatform : 'web';
    const ua = getUserAgentLabel(req);
    const deviceLabel = String(body.deviceLabel ?? ua).trim().slice(0, 120);

    if (token.length < 32 || token.length > 4096 || /\s/.test(token)) {
      return sendJson(res, 400, { error: 'Invalid Firebase Cloud Messaging token.' }), true;
    }

    const { error } = await db.from('push_device_tokens').upsert(
      {
        user_id: session.userId,
        token,
        platform,
        device_label: deviceLabel,
        user_agent_hash: sha256Hex(ua),
        is_active: true,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: 'token' }
    );

    if (error) {
      return sendJson(res, 400, { error: 'Unable to register device token.' }), true;
    }

    return sendJson(res, 200, { ok: true }), true;
  }

  if (subPath === '/devices/unregister' && (req.method === 'DELETE' || req.method === 'POST')) {
    const body = await readJsonBody(req);
    const token = String(body.token ?? '').trim();
    if (!token) {
      return sendJson(res, 400, { error: 'Device token is required.' }), true;
    }

    // Strict ownership guard: users may ONLY deactivate tokens registered to their own user_id
    await db
      .from('push_device_tokens')
      .update({ is_active: false })
      .eq('user_id', session.userId)
      .eq('token', token);

    return sendJson(res, 200, { ok: true }), true;
  }

  return false;
}
