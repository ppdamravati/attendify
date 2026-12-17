import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Capacitor } from '@capacitor/core';
import { resolveApiUrl } from '../src/lib/native';
import { buildSessionCookie, buildTrustedDeviceCookie } from '../server/lib/http';
import { dispatchApiRequest } from '../server/router';

function createMockRes() {
  const headers: Record<string, string | string[]> = {};
  let body = '';
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader(name: string, value: string | string[]) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
      res.headersSent = true;
    },
  };
  return { res: res as unknown as ServerResponse, headers, getBody: () => body };
}

describe('Capacitor Android API & WebView Compatibility', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps relative /api URLs on Web/PWA and resolves production HTTPS URL on native Android', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    expect(resolveApiUrl('/api/auth/session')).toBe('/api/auth/session');

    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    expect(resolveApiUrl('/api/auth/session')).toBe('https://attendify-olive-eta.vercel.app/api/auth/session');
    expect(resolveApiUrl('/auth/login')).toBe('https://attendify-olive-eta.vercel.app/api/auth/login');
  });

  it('allows CORS preflight only for Capacitor native origins and denies untrusted origins', async () => {
    const allowedMock = createMockRes();
    await dispatchApiRequest(
      '/api/auth/login',
      { method: 'OPTIONS', headers: { origin: 'https://localhost' } } as unknown as IncomingMessage,
      allowedMock.res
    );
    expect(allowedMock.res.statusCode).toBe(204);
    expect(allowedMock.headers['access-control-allow-origin']).toBe('https://localhost');
    expect(allowedMock.headers['access-control-allow-credentials']).toBe('true');

    const deniedMock = createMockRes();
    await dispatchApiRequest(
      '/api/auth/login',
      { method: 'OPTIONS', headers: { origin: 'https://evil-attacker.example' } } as unknown as IncomingMessage,
      deniedMock.res
    );
    expect(deniedMock.res.statusCode).toBe(403);
    expect(deniedMock.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('issues SameSite=None; Secure cookies for Capacitor native origin and preserves SameSite=Lax for web', () => {
    const nativeReq = { headers: { origin: 'https://localhost' } } as unknown as IncomingMessage;
    const webReq = { headers: { host: 'attendify-olive-eta.vercel.app' } } as unknown as IncomingMessage;

    const nativeSid = buildSessionCookie('tok123', 3600, nativeReq);
    const nativeTd = buildTrustedDeviceCookie('td123', 3600, nativeReq);
    const webSid = buildSessionCookie('tok123', 3600, webReq);

    expect(nativeSid).toContain('SameSite=None');
    expect(nativeSid).toContain('Secure');
    expect(nativeSid).toContain('HttpOnly');
    expect(nativeTd).toContain('SameSite=None');
    expect(webSid).toContain('SameSite=Lax');
  });
});
