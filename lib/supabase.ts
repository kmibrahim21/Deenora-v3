import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://wafcgdcgqkmsngwqhded.supabase.co';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndhZmNnZGNncWttc25nd3FoZGVkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUwNjU4ODEsImV4cCI6MjA5MDY0MTg4MX0.KEBjfOmIF5KbEelK--l-r3paOTpBFqlxX8pr4FgtqhY';

if (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY) {
  console.warn('Supabase environment variables are missing! Using fallback credentials.');
}

const finalUrl = supabaseUrl || '';
const finalKey = supabaseAnonKey || '';

let refreshSessionPromise: Promise<string | null> | null = null;

async function refreshSessionSingleFlight(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  if (!refreshSessionPromise) {
    refreshSessionPromise = (async () => {
      try {
        const { data, error } = await supabase.auth.refreshSession();
        if (error || !data?.session?.access_token) {
          return null;
        }
        return data.session.access_token;
      } catch {
        return null;
      } finally {
        refreshSessionPromise = null;
      }
    })();
  }
  return refreshSessionPromise;
}

/**
 * Ensures the active Supabase Auth JWT is fresh before critical write operations
 * (such as saving exam marks after long idle/entry periods or mobile sleep).
 */
export async function ensureValidSupabaseSession(minValiditySeconds = 120): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return false;

    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = typeof session.expires_at === 'number' ? session.expires_at : 0;
    if (!expiresAt || expiresAt - nowSec <= minValiditySeconds) {
      const refreshedToken = await refreshSessionSingleFlight();
      return Boolean(refreshedToken);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns HTTP headers with a fresh Supabase Bearer access token when logged in.
 */
export async function getAuthHeaders(extraHeaders: Record<string, string> = {}): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (typeof window === 'undefined') return headers;
  try {
    await ensureValidSupabaseSession(60);
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      headers['Authorization'] = `Bearer ${session.access_token}`;
    }
  } catch {
    // caller handles unauthenticated state
  }
  return headers;
}

/**
 * Resilient fetch wrapper with:
 * 1. Automatic single-flight JWT refresh + retry on 401 "JWT expired" / PGRST301
 * 2. Exponential backoff for transient 503 / 502 / 504 and temporary network hiccups.
 */
const resilientClientFetch: typeof fetch = async (input, init = {}) => {
  const MAX_RETRIES = 3;
  let attempt = 0;
  let hasRefreshedAuth = false;
  let currentInit: RequestInit = init;

  const requestUrl =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  const isAuthEndpoint = requestUrl.includes('/auth/v1/');

  while (true) {
    try {
      const reqInput = input instanceof Request ? input.clone() : input;
      const response = await fetch(reqInput, currentInit);

      // Automatically recover from expired access tokens on REST/RPC/Storage/Edge calls
      if (response.status === 401 && !hasRefreshedAuth && !isAuthEndpoint && typeof window !== 'undefined') {
        const reqHeaders = new Headers(
          currentInit.headers || (input instanceof Request ? input.headers : undefined)
        );
        const authHeader = reqHeaders.get('Authorization') || reqHeaders.get('authorization') || '';
        const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';

        if (bearerToken && bearerToken !== finalKey) {
          const errText = await response.clone().text().catch(() => '');
          if (/jwt expired|pgrst301|invalid jwt|token.*expired/i.test(errText)) {
            hasRefreshedAuth = true;
            const freshToken = await refreshSessionSingleFlight();
            if (freshToken) {
              reqHeaders.set('Authorization', `Bearer ${freshToken}`);
              currentInit = { ...currentInit, headers: reqHeaders };
              continue;
            }
          }
        }
      }

      // Handle 503 (Too many clients / Service Unavailable) or 502/504 Bad Gateway/Gateway Timeout
      if (response.status === 503 || response.status === 502 || response.status === 504) {
        if (attempt < MAX_RETRIES) {
          attempt++;
          // Exponential backoff with jitter: 200ms, 500ms, 1100ms
          const backoffMs = Math.min(200 * Math.pow(2, attempt) + Math.random() * 150, 2500);
          console.warn(`[SupabaseClient] HTTP ${response.status} (Database under load), retrying in ${Math.round(backoffMs)}ms (Attempt ${attempt}/${MAX_RETRIES})...`);
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          continue;
        }
      }

      return response;
    } catch (err: any) {
      if (attempt < MAX_RETRIES && (err.name === 'TypeError' || err.message?.includes('fetch') || err.message?.includes('network') || err.message?.includes('Failed to fetch'))) {
        attempt++;
        const backoffMs = Math.min(200 * Math.pow(2, attempt) + Math.random() * 150, 2500);
        console.warn(`[SupabaseClient] Network error (${err.message}), retrying in ${Math.round(backoffMs)}ms (Attempt ${attempt}/${MAX_RETRIES})...`);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        continue;
      }
      throw err;
    }
  }
};

// Lightweight in-memory lock queue to serialize auth storage/refresh operations
// without risking navigator.locks deadlocks in Android WebView.
const authLocks = new Map<string, Promise<unknown>>();
const inMemoryAuthLock = async <R>(name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> => {
  const prev = authLocks.get(name) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.catch(() => undefined).then(() => gate);
  authLocks.set(name, chained);

  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (authLocks.get(name) === chained) {
      authLocks.delete(name);
    }
  }
};

/**
 * Global Supabase client instance.
 * Configured with resilient retry logic, connection pooling tolerance, and persistent session for PWA.
 */
export const supabase = createClient(finalUrl, finalKey, {
  auth: {
    persistSession: typeof window !== 'undefined',
    autoRefreshToken: typeof window !== 'undefined',
    detectSessionInUrl: typeof window !== 'undefined',
    storage: typeof window !== 'undefined' ? window.localStorage : undefined,
    storageKey: 'madrasah_auth_token',
    flowType: 'pkce',
    lock: inMemoryAuthLock
  },
  global: {
    fetch: resilientClientFetch
  }
});

// Proactively resume auto-refresh & renew expiring JWTs when returning from mobile sleep/background tabs
if (typeof window !== 'undefined') {
  let lastSessionWakeCheck = 0;
  const handleSessionWakeUp = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const now = Date.now();
    if (now - lastSessionWakeCheck < 30000) return;
    lastSessionWakeCheck = now;

    try {
      supabase.auth.startAutoRefresh();
    } catch {
      // ignore if unsupported
    }
    void ensureValidSupabaseSession(300);
  };

  window.addEventListener('visibilitychange', handleSessionWakeUp);
  window.addEventListener('focus', handleSessionWakeUp);
  window.addEventListener('online', handleSessionWakeUp);
}
