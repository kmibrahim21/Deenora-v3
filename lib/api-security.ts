import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';

export const BRUTE_FORCE_BANGLA_MSG =
  'একাধিকবার ভুল পিন/পাসওয়ার্ড দেওয়া হয়েছে। নিরাপত্তার জন্য ৫ মিনিট পর আবার চেষ্টা করুন।';

export const PARENT_RATE_LIMIT_BANGLA_MSG =
  'নিরাপত্তার স্বার্থে কিছুক্ষণ পর আবার চেষ্টা করুন।';

export const PARENT_RELOGIN_BANGLA_MSG =
  'সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে আবার লগইন করুন।';

export const PARENT_COOKIE_NAME = 'deenora_parent_session';
export const PARENT_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

// In-memory random fallback secret (only used if env vars are absent)
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

const DEFAULT_ALLOWED_HEADERS =
  'Authorization, X-Parent-Token, X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version';

const MAX_MAP_SIZE = 5000;

const slidingWindowBuckets = new Map<string, number[]>();
const loginFailureBuckets = new Map<string, { timestamps: number[]; lockUntil: number }>();

const LOGIN_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const LOGIN_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const LOGIN_MAX_FAILURES_PER_ACCOUNT = 8;
const LOGIN_MAX_FAILURES_PER_IP = 20;

export function toEnDigits(str: string): string {
  const bn = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(str || '').replace(/[০-৯]/g, (d) => String(bn.indexOf(d)));
}

export function normalizePhoneDigits(phone: string): string {
  return toEnDigits(phone).replace(/\D/g, '');
}

export function phonesEquivalent(a?: string | null, b?: string | null): boolean {
  const da = normalizePhoneDigits(String(a || ''));
  const db = normalizePhoneDigits(String(b || ''));
  if (!da || !db) return false;
  if (da === db) return true;
  if (da.length >= 10 && db.length >= 10 && da.slice(-10) === db.slice(-10)) return true;
  return false;
}

export function getClientIp(req: Pick<VercelRequest, 'headers' | 'socket'>): string {
  const xff = req.headers?.['x-forwarded-for'];
  const realIp = req.headers?.['x-real-ip'];
  const raw = Array.isArray(xff)
    ? xff[0]
    : String(xff || (Array.isArray(realIp) ? realIp[0] : realIp) || req.socket?.remoteAddress || 'unknown');
  return raw.split(',')[0].trim().slice(0, 64) || 'unknown';
}

export function isTrustedDeenoraOrigin(origin: string, hostHeader?: string | string[]): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const hostname = parsed.hostname.toLowerCase();
    const protocol = parsed.protocol.toLowerCase();

    if (hostname === 'deenora.app' || hostname === 'www.deenora.app' || hostname.endsWith('.deenora.app')) {
      return protocol === 'https:';
    }
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return protocol === 'http:' || protocol === 'https:';
    }

    const rawHost = Array.isArray(hostHeader) ? hostHeader[0] : String(hostHeader || '');
    const reqHost = rawHost.split(',')[0].trim().split(':')[0].toLowerCase();
    if (reqHost && hostname === reqHost) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Applies hardened CORS headers:
 * - Requests with NO Origin header (Android native app, biometric /api/iclock devices, server-to-server)
 *   pass through cleanly without wildcard+credentials headers.
 * - Trusted browser origins (deenora.app, www.deenora.app, *.deenora.app, localhost, same host)
 *   receive reflected Access-Control-Allow-Origin + Access-Control-Allow-Credentials: true + Vary: Origin.
 * - Untrusted browser origins do NOT receive Access-Control-Allow-Origin or credentials headers.
 */
export function applyStrictCors(
  req: VercelRequest,
  res: VercelResponse,
  methods = 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  allowedHeaders = DEFAULT_ALLOWED_HEADERS
): void {
  const origin = typeof req.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  const host = req.headers?.['x-forwarded-host'] || req.headers?.host;

  if (origin && isTrustedDeenoraOrigin(origin, host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', allowedHeaders);
}

function pruneSlidingBuckets(now: number, windowMs: number): void {
  if (slidingWindowBuckets.size < MAX_MAP_SIZE) return;
  for (const [k, list] of slidingWindowBuckets.entries()) {
    const active = list.filter((ts) => now - ts < windowMs);
    if (active.length === 0) slidingWindowBuckets.delete(k);
    else slidingWindowBuckets.set(k, active);
  }
}

/**
 * Sliding-window rate limit check.
 * When `consume` is true (default), records this attempt if under the limit.
 */
export function checkSlidingRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  consume = true
): { allowed: boolean; count: number; retryAfterSec: number } {
  const now = Date.now();
  const list = (slidingWindowBuckets.get(key) || []).filter((ts) => now - ts < windowMs);

  if (list.length >= maxRequests) {
    slidingWindowBuckets.set(key, list);
    const oldest = list[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    return { allowed: false, count: list.length, retryAfterSec };
  }

  if (consume) {
    list.push(now);
    slidingWindowBuckets.set(key, list);
    pruneSlidingBuckets(now, windowMs);
  }

  return { allowed: true, count: list.length, retryAfterSec: 0 };
}

export function resetSlidingRateLimit(key: string): void {
  slidingWindowBuckets.delete(key);
}

function pruneLoginBuckets(now: number): void {
  if (loginFailureBuckets.size < MAX_MAP_SIZE) return;
  for (const [k, entry] of loginFailureBuckets.entries()) {
    const active = entry.timestamps.filter((ts) => now - ts < LOGIN_WINDOW_MS);
    if (active.length === 0 && entry.lockUntil <= now) {
      loginFailureBuckets.delete(k);
    } else {
      loginFailureBuckets.set(k, { timestamps: active, lockUntil: entry.lockUntil <= now ? 0 : entry.lockUntil });
    }
  }
}

function checkBucketLock(key: string, now: number): number {
  const entry = loginFailureBuckets.get(key);
  if (!entry) return 0;
  if (entry.lockUntil > now) {
    return Math.max(1, Math.ceil((entry.lockUntil - now) / 1000));
  }
  if (entry.lockUntil > 0 && entry.lockUntil <= now) {
    loginFailureBuckets.delete(key);
  }
  return 0;
}

function bumpBucketFailure(key: string, threshold: number, now: number): number {
  const prev = loginFailureBuckets.get(key);
  const timestamps = (prev ? prev.timestamps : []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  timestamps.push(now);
  const lockUntil = timestamps.length >= threshold ? now + LOGIN_COOLDOWN_MS : (prev && prev.lockUntil > now ? prev.lockUntil : 0);
  loginFailureBuckets.set(key, { timestamps, lockUntil });
  pruneLoginBuckets(now);
  return lockUntil > now ? Math.max(1, Math.ceil((lockUntil - now) / 1000)) : 0;
}

export function isLoginCoolingDown(
  ip: string,
  identifier: string,
  scope = 'login'
): { blocked: boolean; retryAfterSec: number } {
  const now = Date.now();
  const normId = String(identifier || '').trim().toLowerCase();
  const accountKey = `${scope}:acct:${ip}|${normId}`;
  const ipKey = `${scope}:ip:${ip}`;

  const acctWait = normId ? checkBucketLock(accountKey, now) : 0;
  const ipWait = checkBucketLock(ipKey, now);
  const wait = Math.max(acctWait, ipWait);
  return { blocked: wait > 0, retryAfterSec: wait };
}

export function recordLoginFailure(
  ip: string,
  identifier: string,
  scope = 'login'
): { blocked: boolean; retryAfterSec: number } {
  const now = Date.now();
  const normId = String(identifier || '').trim().toLowerCase();
  const accountKey = `${scope}:acct:${ip}|${normId}`;
  const ipKey = `${scope}:ip:${ip}`;

  const acctWait = normId ? bumpBucketFailure(accountKey, LOGIN_MAX_FAILURES_PER_ACCOUNT, now) : 0;
  const ipWait = bumpBucketFailure(ipKey, LOGIN_MAX_FAILURES_PER_IP, now);
  const wait = Math.max(acctWait, ipWait);
  return { blocked: wait > 0, retryAfterSec: wait };
}

export function clearLoginFailures(ip: string, identifier: string, scope = 'login'): void {
  const normId = String(identifier || '').trim().toLowerCase();
  if (normId) {
    loginFailureBuckets.delete(`${scope}:acct:${ip}|${normId}`);
  }
}

/* ============================================================================
 * Cryptographic Parent Session Token (HMAC-SHA256, 30-day expiry)
 * ============================================================================ */

export interface ParentTokenPayload {
  phone: string;
  institution_id: string;
  student_ids: string[];
  exp: number;
}

function getParentTokenSecret(): string {
  return (
    process.env.PARENT_TOKEN_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_SERVICE_ROLE_KEY ||
    EPHEMERAL_FALLBACK_SECRET
  );
}

export function signParentToken(input: {
  phone: string;
  institution_id: string;
  student_ids: string[];
  ttlSeconds?: number;
}): string {
  const uniqueIds = Array.from(new Set((input.student_ids || []).map((id) => String(id || '').trim()).filter(Boolean)));
  const exp = Math.floor(Date.now() / 1000) + (input.ttlSeconds || PARENT_TOKEN_TTL_SECONDS);
  const payload: ParentTokenPayload = {
    phone: normalizePhoneDigits(input.phone) || String(input.phone || '').trim(),
    institution_id: String(input.institution_id || '').trim(),
    student_ids: uniqueIds,
    exp,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getParentTokenSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifyParentToken(token?: string | null): ParentTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return null;
  if (trimmed.indexOf('.', dotIdx + 1) !== -1) return null;

  const encodedPayload = trimmed.slice(0, dotIdx);
  const providedSig = trimmed.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', getParentTokenSecret())
    .update(encodedPayload)
    .digest('base64url');

  const bufA = Buffer.from(providedSig, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length) return null;
  if (!crypto.timingSafeEqual(bufA, bufB)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    if (typeof parsed.phone !== 'string' || !parsed.phone) return null;
    if (!Array.isArray(parsed.student_ids)) return null;
    return {
      phone: parsed.phone,
      institution_id: String(parsed.institution_id || ''),
      student_ids: parsed.student_ids.map((s: any) => String(s || '').trim()).filter(Boolean),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader?: string | string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function extractParentTokenFromReq(req: any): string | null {
  const authHeader = req?.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer && bearer !== 'undefined' && bearer !== 'null') {
      return bearer;
    }
  }

  const headerToken = req?.headers?.['x-parent-token'];
  if (typeof headerToken === 'string' && headerToken.trim() && headerToken.trim() !== 'undefined' && headerToken.trim() !== 'null') {
    return headerToken.trim();
  }

  const cookies = parseCookies(req?.headers?.cookie);
  const cookieToken = cookies[PARENT_COOKIE_NAME];
  if (cookieToken && cookieToken !== 'undefined' && cookieToken !== 'null') {
    return cookieToken;
  }

  return null;
}

export function setParentSessionCookie(res: any, token: string): void {
  const cookieValue = `${PARENT_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${PARENT_TOKEN_TTL_SECONDS}`;
  res.setHeader('Set-Cookie', cookieValue);
}

export function clearParentSessionCookie(res: any): void {
  res.setHeader(
    'Set-Cookie',
    `${PARENT_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`
  );
}

/* ============================================================================
 * Supabase Auth + Institution Tenant Authorization Helper
 * ============================================================================ */

function parseJsonSafe(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const p = JSON.parse(raw);
      return p && typeof p === 'object' ? p : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? raw : {};
}

export async function verifySupabaseBearerUser(
  req: VercelRequest,
  supabase: any
): Promise<{ ok: boolean; status: number; user?: any; error?: string }> {
  const authHeader = req.headers?.authorization;
  if (typeof authHeader !== 'string' || !authHeader.toLowerCase().startsWith('bearer ')) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
  const token = authHeader.slice(7).trim();
  if (!token || token === 'undefined' || token === 'null') {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }

  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      return { ok: false, status: 401, error: 'Unauthorized' };
    }
    return { ok: true, status: 200, user: data.user };
  } catch {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
}

export async function authorizeUserForInstitution(
  supabase: any,
  user: any,
  targetInstitutionId: string
): Promise<{ ok: boolean; status: number; error?: string }> {
  if (!user?.id || !targetInstitutionId) {
    return { ok: false, status: 403, error: 'Forbidden' };
  }

  const [{ data: profile }, { data: teacher }, { data: callerInst }, { data: targetInst }] = await Promise.all([
    supabase.from('profiles').select('id, role, institution_id').eq('id', user.id).maybeSingle(),
    supabase.from('teachers').select('id, institution_id').eq('id', user.id).maybeSingle(),
    supabase.from('institutions').select('id, is_super_admin').eq('id', user.id).maybeSingle(),
    supabase.from('institutions').select('id, config_json').eq('id', targetInstitutionId).maybeSingle(),
  ]);

  const role = String(profile?.role || user.app_metadata?.role || user.user_metadata?.role || '').toLowerCase();
  const isSuperOrManager =
    role === 'super_admin' ||
    role === 'manager' ||
    Boolean(callerInst?.is_super_admin);

  if (isSuperOrManager) {
    return { ok: true, status: 200 };
  }

  const callerInstIds = new Set(
    [user.id, profile?.institution_id, teacher?.institution_id]
      .filter(Boolean)
      .map((id) => String(id))
  );

  if (callerInstIds.has(String(targetInstitutionId))) {
    return { ok: true, status: 200 };
  }

  const targetParentId = parseJsonSafe(targetInst?.config_json)?.parent_institution_id;
  if (targetParentId && callerInstIds.has(String(targetParentId))) {
    return { ok: true, status: 200 };
  }

  return { ok: false, status: 403, error: 'Forbidden' };
}
