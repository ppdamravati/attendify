import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isNativeAndroid, isNativeApp, resolveApiUrl } from './native';
import { getCsrfToken, getNativeAccessToken } from '../utils/apiClient';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('your-project-id') &&
    !supabaseAnonKey.includes('your-supabase-anon-key')
);

const fallbackUrl = 'https://placeholder.supabase.co';
const fallbackKey = 'placeholder-anon-key';
const resolvedUrl = supabaseUrl && supabaseUrl.trim() ? supabaseUrl.trim() : fallbackUrl;

/**
 * Custom fetch bridge: when Attendify 5.0 independent HttpOnly session is active (CSRF token in memory),
 * automatically routes PostgREST /rest/v1/* calls through trusted server gateway `/api/db/rest`
 * so zero auth tokens ever live in localStorage while preserving existing dashboards seamlessly.
 */
const attendifySupabaseFetch: typeof fetch = async (input, init) => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const csrf = getCsrfToken();

  if (urlStr.startsWith(resolvedUrl) && urlStr.includes('/rest/v1/')) {
    const parsed = new URL(urlStr);
    const headersObj = new Headers(init?.headers);
    let parsedPayload: unknown = undefined;
    if (typeof init?.body === 'string' && init.body.length > 0) {
      try {
        parsedPayload = JSON.parse(init.body);
      } catch {
        parsedPayload = init.body;
      }
    }

    const reqHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (csrf) {
      reqHeaders['X-Attendify-CSRF'] = csrf;
    }
    const bearer = isNativeApp() ? getNativeAccessToken() : null;
    if (bearer) {
      reqHeaders['Authorization'] = `Bearer ${bearer}`;
    }
    if (isNativeAndroid()) {
      reqHeaders['X-Attendify-Client'] = 'android-capacitor';
    }

    return fetch(resolveApiUrl('/api/db/rest'), {
      method: 'POST',
      credentials: 'include',
      headers: reqHeaders,
      body: JSON.stringify({
        method: init?.method || 'GET',
        pathAndQuery: `${parsed.pathname}${parsed.search}`,
        prefer: headersObj.get('Prefer') ?? headersObj.get('prefer') ?? undefined,
        payload: parsedPayload,
      }),
    });
  }

  return fetch(input, init);
};

export const supabase: SupabaseClient = createClient(
  resolvedUrl,
  supabaseAnonKey && supabaseAnonKey.trim() ? supabaseAnonKey.trim() : fallbackKey,
  {
    global: {
      fetch: attendifySupabaseFetch,
    },
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'attendify-auth-session',
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  }
);
