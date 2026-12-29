
import type { VercelRequest, VercelResponse } from '@vercel/node';
// native fetch used
import FormData from 'form-data';
import { Buffer } from 'node:buffer';
import https from 'node:https';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import { notifySuperAdminPendingVoice } from '../lib/super-admin-push.js';

const AWAJ_BASE_URL = 'https://api.awajdigital.com/api';
const MAX_STREAM_AUDIO_BYTES = 20 * 1024 * 1024; // 20 MB
const AWAJ_SUPER_ADMIN_EMAILS = new Set([
  'kmibrahim@gmail.com',
  'thedevomix@gmail.com',
  'ibrahimkhan269596@gmail.com',
  'admin@deenora.com'
]);
const supabase = getSupabaseAdmin();
const serverAwajTemplatesVoicesCache = { data: null as any[] | null, timestamp: 0 };
const SERVER_AWAJ_TEMPLATES_VOICES_TTL = 5 * 60 * 1000;

const BOUNDED_CACHE_MAX_ENTRIES = 500;
const SYSTEM_SETTINGS_CACHE_TTL_MS = 60 * 1000; // 60 seconds
const CALLER_AUTH_CACHE_TTL_MS = 45 * 1000; // 45 seconds

interface CachedCallerAuth {
  resolvedProfile: any;
  callerInst: any;
  callerTeacher: any;
  expiresAt: number;
}

const callerAuthCache = new Map<string, CachedCallerAuth>();
let systemSettingsCache: { data: any; expiresAt: number } | null = null;

function setBoundedCache<T>(cache: Map<string, T>, key: string, value: T, maxEntries = BOUNDED_CACHE_MAX_ENTRIES): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
}

function invalidateSystemSettingsCache(): void {
  systemSettingsCache = null;
}

async function getSystemSettingsCached(): Promise<any> {
  const now = Date.now();
  if (systemSettingsCache && systemSettingsCache.expiresAt > now) {
    return systemSettingsCache.data;
  }
  const { data: sysSettings } = await supabase
    .from('system_settings')
    .select('voice_rate')
    .eq('id', '00000000-0000-0000-0000-000000000001')
    .single();
  if (sysSettings) {
    systemSettingsCache = { data: sysSettings, expiresAt: now + SYSTEM_SETTINGS_CACHE_TTL_MS };
  }
  return sysSettings;
}

async function getCallerAuthRecordsCached(userId: string, userEmail: string): Promise<{ resolvedProfile: any; callerInst: any; callerTeacher: any }> {
  const now = Date.now();
  const cached = callerAuthCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return {
      resolvedProfile: cached.resolvedProfile,
      callerInst: cached.callerInst,
      callerTeacher: cached.callerTeacher
    };
  }

  const [{ data: profile }, { data: callerInst }, { data: callerTeacher }] = await Promise.all([
    supabase.from('profiles').select('id, institution_id, role').eq('id', userId).maybeSingle(),
    supabase.from('institutions').select('id, is_super_admin').eq('id', userId).maybeSingle(),
    supabase.from('teachers').select('id, institution_id').eq('id', userId).maybeSingle()
  ]);

  let resolvedProfile = profile;
  if (!resolvedProfile && userEmail) {
    const { data: byEmail } = await supabase.from('profiles').select('id, institution_id, role').eq('email', userEmail).maybeSingle();
    if (byEmail) resolvedProfile = byEmail;
  }

  setBoundedCache(callerAuthCache, userId, {
    resolvedProfile,
    callerInst,
    callerTeacher,
    expiresAt: now + CALLER_AUTH_CACHE_TTL_MS
  });

  return { resolvedProfile, callerInst, callerTeacher };
}

async function getInstitutionConfigCached(institutionId: string, reqCache: Map<string, any>): Promise<any> {
  if (reqCache.has(institutionId)) {
    return reqCache.get(institutionId);
  }
  const { data: instRow } = await supabase
    .from('institutions')
    .select('id, config_json')
    .eq('id', institutionId)
    .maybeSingle();
  const cfg = parseJsonObj(instRow?.config_json);
  reqCache.set(institutionId, cfg);
  return cfg;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '').toLowerCase();
  const family = net.isIP(clean);
  if (family === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (/^fe[89ab]/i.test(clean)) return true;
    if (clean.startsWith('ff')) return true;
    return false;
  }
  return true;
}

async function isSafeExternalHttpsUrl(rawUrl: string): Promise<URL | null> {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;

    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      return null;
    }

    if (net.isIP(hostname)) {
      return isPrivateOrReservedIp(hostname) ? null : parsed;
    }

    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) return null;
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function safeFetchExternalHttps(
  rawUrl: string,
  options: RequestInit = {},
  timeoutMs = 10000,
  maxRedirects = 3
): Promise<Response> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const safeUrl = await isSafeExternalHttpsUrl(currentUrl);
    if (!safeUrl) {
      throw new Error('Blocked unsafe or disallowed external URL');
    }
    const res = await fetchWithTimeout(safeUrl.toString(), { ...options, redirect: 'manual' }, timeoutMs);
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Redirect missing Location header');
      currentUrl = new URL(loc, safeUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects');
}

const fetchWithTimeout = async (url: string, options: RequestInit = {}, timeoutMs: number = 7500): Promise<Response> => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    clearTimeout(id);
    return response;
  } catch (error: any) {
    clearTimeout(id);
    if (error.name === 'AbortError' || error.message?.includes('aborted')) {
      throw new Error(`Awaj Gateway Timeout: Server did not respond within ${timeoutMs / 1000}s`);
    }
    throw error;
  }
};

async function fetchWavDuration(url: string): Promise<number> {
  const safeUrl = await isSafeExternalHttpsUrl(url);
  if (!safeUrl) return 0;

  return new Promise((resolve) => {
    try {
      const req = https.get(safeUrl.toString(), (res) => {
        if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
          res.resume();
          resolve(0);
          return;
        }
        const chunks: Buffer[] = [];
        let totalLength = 0;
        let resolved = false;
        
        res.on('data', (chunk) => {
          chunks.push(chunk);
          totalLength += chunk.length;
          // WAV headers (including optional LIST/JUNK metadata) fit within first 16KB
          if (totalLength >= 16384) {
            res.destroy();
          }
        });
        
        const finish = () => {
          if (resolved) return;
          resolved = true;
          try {
            const buffer = Buffer.concat(chunks);
            if (buffer.length < 44) {
              resolve(0);
              return;
            }
            
            // Strictly verify RIFF/WAVE magic header so MP3/M4A/HTML never produces garbage duration
            const riffId = buffer.toString('ascii', 0, 4);
            const waveId = buffer.toString('ascii', 8, 12);
            if (riffId !== 'RIFF' || waveId !== 'WAVE') {
              resolve(0);
              return;
            }

            let byteRate = 0;
            let dataSize = 0;
            let offset = 12;

            while (offset + 8 <= buffer.length) {
              const subchunkId = buffer.toString('ascii', offset, offset + 4);
              const subchunkSize = buffer.readUInt32LE(offset + 4);

              if (subchunkId === 'fmt ') {
                if (offset + 16 <= buffer.length) {
                  byteRate = buffer.readUInt32LE(offset + 8 + 8);
                }
              } else if (subchunkId === 'data') {
                dataSize = subchunkSize;
                break;
              }

              const paddedSize = subchunkSize + (subchunkSize % 2);
              if (paddedSize <= 0 && subchunkSize === 0) {
                offset += 8;
              } else {
                offset += 8 + paddedSize;
              }
            }

            if (byteRate > 0 && dataSize > 0) {
              const durationSec = dataSize / byteRate;
              if (Number.isFinite(durationSec) && durationSec > 0 && durationSec < 36000) {
                resolve(durationSec);
                return;
              }
            }

            resolve(0);
          } catch (e) {
            resolve(0);
          }
        };

        res.on('end', finish);
        res.on('close', finish);
        res.on('error', () => {
          if (!resolved) {
            resolved = true;
            resolve(0);
          }
        });
      });

      req.setTimeout(2000, () => {
        req.destroy();
        resolve(0);
      });

      req.on('error', () => resolve(0));
    } catch (err) {
      resolve(0);
    }
  });
}

async function parseRawMultipart(req: any): Promise<{ fields: Record<string, string>, files: { name: string, filename: string, mime: string, buffer: Buffer }[] }> {
  const contentType = req.headers['content-type'] || '';
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!match) return { fields: {}, files: [] };
  const boundary = match[1] || match[2];

  let rawBuffer: Buffer;
  if (Buffer.isBuffer(req.body)) {
    rawBuffer = req.body;
  } else if (typeof req.body === 'string') {
    rawBuffer = Buffer.from(req.body, 'utf-8');
  } else {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    rawBuffer = Buffer.concat(chunks);
  }

  if (!rawBuffer || rawBuffer.length === 0) return { fields: {}, files: [] };

  const fields: Record<string, string> = {};
  const files: { name: string, filename: string, mime: string, buffer: Buffer }[] = [];

  const boundaryBuffer = Buffer.from(`--${boundary}`);
  let start = 0;

  while (start < rawBuffer.length) {
    const boundaryIdx = rawBuffer.indexOf(boundaryBuffer, start);
    if (boundaryIdx === -1) break;

    const nextBoundaryIdx = rawBuffer.indexOf(boundaryBuffer, boundaryIdx + boundaryBuffer.length);
    if (nextBoundaryIdx === -1) break;

    const partBuffer = rawBuffer.subarray(boundaryIdx + boundaryBuffer.length, nextBoundaryIdx);
    start = nextBoundaryIdx;

    const headerEnd = partBuffer.indexOf('\r\n\r\n');
    if (headerEnd === -1) continue;

    const headerStr = partBuffer.subarray(0, headerEnd).toString('utf-8');
    let bodyBuffer = partBuffer.subarray(headerEnd + 4);
    if (bodyBuffer.length >= 2 && bodyBuffer[bodyBuffer.length - 2] === 13 && bodyBuffer[bodyBuffer.length - 1] === 10) {
      bodyBuffer = bodyBuffer.subarray(0, bodyBuffer.length - 2);
    }

    const dispositionMatch = headerStr.match(/Content-Disposition:[^\r\n]*/i);
    if (!dispositionMatch) continue;

    const disp = dispositionMatch[0];
    const nameMatch = disp.match(/name="([^"]+)"/i);
    const filenameMatch = disp.match(/filename="([^"]+)"/i);
    const contentTypeMatch = headerStr.match(/Content-Type:\s*([^\r\n]+)/i);

    const fieldName = nameMatch ? nameMatch[1] : '';
    const filename = filenameMatch ? filenameMatch[1] : '';
    const mime = contentTypeMatch ? contentTypeMatch[1].trim() : 'application/octet-stream';

    if (filename) {
      files.push({ name: fieldName, filename, mime, buffer: bodyBuffer });
    } else if (fieldName) {
      fields[fieldName] = bodyBuffer.toString('utf-8').trim();
    }
  }

  return { fields, files };
}

const getAwajHeaders = () => {
  const token = (process.env.AWAJ_API_TOKEN || '').trim();
  if (!token) {
    throw new Error('AWAJ_API_TOKEN is not set. Please add it to your environment variables in settings.');
  }
  return {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
    'Accept': 'application/json'
  };
};

const parseJsonObj = (val: any): Record<string, any> => {
  if (!val) return {};
  if (typeof val === 'string') {
    try { return JSON.parse(val) || {}; } catch { return {}; }
  }
  return typeof val === 'object' ? val : {};
};

const isUuidString = (val: any): boolean =>
  typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

async function verifyCallerAndInstitutionAccess(
  req: VercelRequest,
  targetInstitutionId?: string | null,
  options: { allowAnyAuthenticated?: boolean; requireSuperOrManager?: boolean } = {},
  reqInstConfigCache?: Map<string, any>
) {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return { ok: false as const, status: 401, error: 'Unauthorized: Missing token' };
  }
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token || token === 'undefined' || token === 'null') {
    return { ok: false as const, status: 401, error: 'Unauthorized: Missing token' };
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  if (userErr || !userData?.user) {
    return { ok: false as const, status: 401, error: 'Unauthorized: Invalid or expired token' };
  }

  const user = userData.user;
  const userEmail = (user.email || '').trim().toLowerCase();

  const { resolvedProfile, callerInst, callerTeacher } = await getCallerAuthRecordsCached(user.id, userEmail);

  const roleStr = String(resolvedProfile?.role || user.app_metadata?.role || '').toLowerCase();
  const isStrictSuperAdmin =
    AWAJ_SUPER_ADMIN_EMAILS.has(userEmail) ||
    Boolean(callerInst?.is_super_admin) ||
    roleStr === 'super_admin';
  const isManager = roleStr === 'manager';
  const isSuperAdmin = isStrictSuperAdmin || isManager;

  const callerInstIds = new Set<string>(
    [resolvedProfile?.institution_id, callerTeacher?.institution_id, callerInst?.id].filter(Boolean) as string[]
  );
  const primaryCallerInstId =
    resolvedProfile?.institution_id || callerTeacher?.institution_id || (callerInst?.id && !callerInst.is_super_admin ? callerInst.id : null) || null;

  if (options.requireSuperOrManager && !isSuperAdmin) {
    return { ok: false as const, status: 403, error: 'Forbidden: Super Admin or Manager access required' };
  }

  if (!targetInstitutionId) {
    if (isSuperAdmin || options.allowAnyAuthenticated) {
      return {
        ok: true as const,
        user,
        profile: resolvedProfile || { id: user.id, institution_id: primaryCallerInstId, role: roleStr },
        isSuperAdmin,
        isStrictSuperAdmin,
        isManager,
        callerInstIds,
        resolvedInstitutionId: primaryCallerInstId as string | null
      };
    }
    return { ok: false as const, status: 400, error: 'institution_id is required' };
  }

  if (isSuperAdmin) {
    if (!isUuidString(targetInstitutionId)) {
      const { data: sysInst } = await supabase
        .from('institutions')
        .select('id')
        .eq('name', 'SYSTEM_GLOBAL_INTERNAL')
        .limit(1);
      if (sysInst && sysInst.length > 0) {
        return {
          ok: true as const,
          user,
          profile: resolvedProfile || { id: user.id, institution_id: null, role: roleStr },
          isSuperAdmin,
          isStrictSuperAdmin,
          isManager,
          callerInstIds,
          resolvedInstitutionId: sysInst[0].id as string
        };
      }
    }
    return {
      ok: true as const,
      user,
      profile: resolvedProfile || { id: user.id, institution_id: null, role: roleStr },
      isSuperAdmin,
      isStrictSuperAdmin,
      isManager,
      callerInstIds,
      resolvedInstitutionId: targetInstitutionId
    };
  }

  if (!isUuidString(targetInstitutionId)) {
    return { ok: false as const, status: 400, error: 'Invalid institution_id' };
  }

  if (callerInstIds.has(targetInstitutionId)) {
    return {
      ok: true as const,
      user,
      profile: resolvedProfile || { id: user.id, institution_id: targetInstitutionId, role: roleStr },
      isSuperAdmin,
      isStrictSuperAdmin,
      isManager,
      callerInstIds,
      resolvedInstitutionId: targetInstitutionId
    };
  }

  // Allow parent institution admin to operate on its child branches
  const targetCfg = reqInstConfigCache
    ? await getInstitutionConfigCached(targetInstitutionId, reqInstConfigCache)
    : parseJsonObj((await supabase.from('institutions').select('id, config_json').eq('id', targetInstitutionId).maybeSingle()).data?.config_json);
  if (targetCfg.parent_institution_id && callerInstIds.has(targetCfg.parent_institution_id)) {
    return {
      ok: true as const,
      user,
      profile: resolvedProfile || { id: user.id, institution_id: primaryCallerInstId, role: roleStr },
      isSuperAdmin,
      isStrictSuperAdmin,
      isManager,
      callerInstIds,
      resolvedInstitutionId: targetInstitutionId
    };
  }

  return { ok: false as const, status: 403, error: 'Forbidden: Access denied for this institution' };
}

async function deductInstitutionBalance(institutionId: string, amount: number): Promise<number | null> {
  const cleanAmount = Number(Number(amount || 0).toFixed(2));
  if (!(cleanAmount > 0)) return null;

  const { error: rpcErr } = await supabase.rpc('deduct_balance', {
    p_institution_id: institutionId,
    p_amount: cleanAmount
  });

  if (rpcErr) {
    const { data: inst, error: fetchErr } = await supabase
      .from('institutions')
      .select('balance')
      .eq('id', institutionId)
      .single();
    if (fetchErr || !inst) throw rpcErr;

    const currentBalance = Number(inst.balance || 0);
    const newBalance = Math.max(0, Number((currentBalance - cleanAmount).toFixed(2)));
    const { error: updErr } = await supabase
      .from('institutions')
      .update({ balance: newBalance })
      .eq('id', institutionId);
    if (updErr) throw updErr;
    return newBalance;
  }

  const { data: updatedInst } = await supabase
    .from('institutions')
    .select('balance')
    .eq('id', institutionId)
    .maybeSingle();
  return updatedInst ? Number(updatedInst.balance || 0) : null;
}

function isGlobalVoiceTemplateRow(row: any): boolean {
  if (!row) return false;
  return row.institution_id === null || String(row.provider_voice_name || '').startsWith('[GLOBAL] ');
}

async function getSystemGlobalInstitutionId(): Promise<string | null> {
  const { data } = await supabase
    .from('institutions')
    .select('id')
    .eq('name', 'SYSTEM_GLOBAL_INTERNAL')
    .limit(1)
    .maybeSingle();
  return data?.id || null;
}

async function insertVoiceTemplateSafely(payload: Record<string, any>, isGlobalUpload: boolean) {
  let attemptPayload: Record<string, any> = { ...payload };
  let { data, error } = await supabase
    .from('voice_templates')
    .insert(attemptPayload)
    .select()
    .single();

  if (error && (error.code === 'PGRST204' || String(error.message || '').includes("'status'")) && 'status' in attemptPayload) {
    const { status: _omitStatus, ...withoutStatus } = attemptPayload;
    attemptPayload = withoutStatus;
    ({ data, error } = await supabase.from('voice_templates').insert(attemptPayload).select().single());
  }

  if (error && error.code === '23502' && isGlobalUpload) {
    const sysInstId = await getSystemGlobalInstitutionId();
    if (sysInstId) {
      const baseName = attemptPayload.provider_voice_name || attemptPayload.title || 'Voice';
      const markerName = String(baseName).startsWith('[GLOBAL] ') ? baseName : `[GLOBAL] ${baseName}`;
      ({ data, error } = await supabase
        .from('voice_templates')
        .insert({
          ...attemptPayload,
          institution_id: sysInstId,
          provider_voice_name: markerName
        })
        .select()
        .single());
    }
  }

  if (error) throw error;
  return data;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
  const urlPath = url.pathname;
  const parts = urlPath.split('/').filter(Boolean);
  const reqInstConfigCache = new Map<string, any>();

  // Ensure body is parsed if it's a string before reading action
  if (req.body && typeof req.body === 'string' && req.body.trim().startsWith('{')) {
    try {
      req.body = JSON.parse(req.body);
    } catch (e) {
      console.warn('Failed to parse req.body as JSON in awaj API handler:', e);
    }
  }
  
  // Robust action detection
  let action = '';
  const isDirectRoute = parts.includes('direct');
  if (parts[1] === 'voices' || parts[1] === 'voice') {
    if (parts[2] === 'upload') action = 'upload';
    else if (parts[2] === 'stream' || parts[2] === 'play') action = 'stream';
    else action = 'voices';
  } else if (parts[1] === 'awaj') {
    action = (parts[2] || 'voices').toLowerCase().trim();
    if (parts[3] === 'upload') {
      action = 'upload';
    } else if (parts[3] === 'stream' || parts[2] === 'stream') {
      action = 'stream';
    }
  } else if (parts[1] === 'voice-refund') {
    action = 'voice-refund';
  } else {
    action = (parts[1] || 'voices').toLowerCase().trim();
  }

  // Override with query or body if explicitly provided
  const explicitAction = (req.query.action as string || req.body?.action as string || '').toLowerCase().trim();
  if (explicitAction) {
    action = explicitAction;
  }

  const subAction = parts[3] || parts[2] || (req.query.id as string);
  console.log(`Awaj API: url=${req.url}, parts=${JSON.stringify(parts)}, action="${action}", subAction="${subAction}"`);

  // AUDIO PROXY STREAM (Direct audio streaming without CORS)
  if (action === 'stream' || action === 'proxy-audio') {
    const rawUrl = (req.query.url as string) || (req.body?.url as string) || '';
    const voiceId = (req.query.id as string) || (req.body?.id as string) || '';
    let targetUrl = rawUrl;

    if (!targetUrl && voiceId) {
      try {
        const { data: v } = await supabase.from('voice_templates').select('file_url').eq('id', voiceId).maybeSingle();
        if (v?.file_url) targetUrl = v.file_url;
      } catch (err: any) {
        console.warn('Could not resolve voice_template URL by id:', err.message);
      }
    }

    if (!targetUrl) {
      return res.status(400).json({ error: 'Audio URL or Voice ID is required' });
    }

    if (targetUrl.startsWith('/') || targetUrl.startsWith('voices/') || targetUrl.startsWith('uploads/')) {
      const cleanPath = targetUrl.startsWith('/') ? targetUrl : `/${targetUrl}`;
      targetUrl = `https://api.awajdigital.com${cleanPath}`;
    }

    try {
      const audioFetchRes = await safeFetchExternalHttps(targetUrl, {}, 10000);
      if (!audioFetchRes.ok) {
        return res.status(audioFetchRes.status).json({ error: 'Failed to fetch audio stream' });
      }

      const contentLengthHeader = Number(audioFetchRes.headers.get('content-length') || 0);
      if (contentLengthHeader > MAX_STREAM_AUDIO_BYTES) {
        return res.status(413).json({ error: 'Audio stream exceeds maximum allowed size' });
      }

      const rawCt = (audioFetchRes.headers.get('content-type') || 'audio/wav').split(';')[0].trim().toLowerCase();
      if (rawCt.includes('html') || rawCt.includes('javascript') || rawCt.includes('svg')) {
        return res.status(415).json({ error: 'Unsupported audio media type' });
      }

      const arrayBuffer = await audioFetchRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length > MAX_STREAM_AUDIO_BYTES) {
        return res.status(413).json({ error: 'Audio stream exceeds maximum allowed size' });
      }

      res.setHeader('Content-Type', rawCt || 'audio/wav');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Content-Length', buffer.length.toString());

      return res.send(buffer);
    } catch (streamErr: any) {
      if (streamErr.message?.includes('Blocked unsafe')) {
        return res.status(400).json({ error: 'Invalid or disallowed audio URL' });
      }
      if (streamErr.message?.includes('Awaj Gateway Timeout') || streamErr.message?.includes('aborted') || streamErr.name === 'AbortError') {
        return res.status(504).json({
          success: false,
          error: 'ভয়েস গেটওয়ে সার্ভার সাড়া দিতে দেরি করছে (Timeout)। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন। কোনো ব্যালেন্স কাটা হয়নি।',
          details: streamErr.message
        });
      }
      console.error('Audio stream proxy error:', streamErr);
      return res.status(500).json({ error: streamErr.message });
    }
  }

  // AUTHENTICATED VOICE BROADCAST & TEMPLATE DB OPERATIONS (Supports main & branch accounts cleanly)
  if (action === 'record_broadcast') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const body = req.body || {};
      const auth = await verifyCallerAndInstitutionAccess(req, body.institution_id, {}, reqInstConfigCache);
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
      if (!auth.resolvedInstitutionId) return res.status(400).json({ error: 'institution_id is required' });

      const rawTemplateId = body.voice_template_id ? String(body.voice_template_id).trim() : null;
      if (rawTemplateId && isUuidString(rawTemplateId) && !auth.isSuperAdmin) {
        const { data: tplRow } = await supabase
          .from('voice_templates')
          .select('id, institution_id, status, admin_status, provider_status, provider_voice_name')
          .eq('id', rawTemplateId)
          .maybeSingle();
        if (tplRow) {
          const isGlobalTpl = isGlobalVoiceTemplateRow(tplRow);
          if (isGlobalTpl) {
            const tplStatus = tplRow.admin_status || tplRow.status || tplRow.provider_status || 'approved';
            if (tplStatus !== 'approved') {
              return res.status(403).json({ error: 'Forbidden: Global voice template is not approved' });
            }
          } else if (tplRow.institution_id && tplRow.institution_id !== auth.resolvedInstitutionId && !auth.callerInstIds.has(tplRow.institution_id)) {
            const tplCfg = await getInstitutionConfigCached(tplRow.institution_id, reqInstConfigCache);
            const tplParentId = tplCfg?.parent_institution_id;
            if (!tplParentId || !auth.callerInstIds.has(tplParentId)) {
              return res.status(403).json({ error: 'Forbidden: Voice template belongs to another institution' });
            }
          }
        }
      }

      const insertPayload: Record<string, any> = {
        institution_id: auth.resolvedInstitutionId,
        voice_template_id: rawTemplateId || null,
        total_numbers: Math.max(0, Math.floor(Number(body.total_numbers || 0))),
        provider_campaign_id: body.provider_campaign_id ? String(body.provider_campaign_id) : null,
        status: body.status || 'sending'
      };
      if (body.target_type !== undefined) insertPayload.target_type = body.target_type;
      if (body.target_class_name !== undefined) insertPayload.target_class_name = body.target_class_name;
      if (body.estimated_cost !== undefined && body.estimated_cost !== null) {
        insertPayload.estimated_cost = Math.max(0, Number(Number(body.estimated_cost).toFixed(2)));
      }

      const { data: broadcast, error: insertErr } = await supabase
        .from('voice_broadcasts')
        .insert(insertPayload)
        .select()
        .single();

      if (insertErr) throw insertErr;

      let updatedBalance: number | null = null;
      const deductAmount = body.deduct_amount !== undefined ? Number(body.deduct_amount) : Number(body.estimated_cost || 0);
      if (body.deduct_balance === true && deductAmount > 0) {
        updatedBalance = await deductInstitutionBalance(auth.resolvedInstitutionId, deductAmount);
      }

      return res.status(200).json({ success: true, broadcast, balance: updatedBalance });
    } catch (err: any) {
      console.error('record_broadcast error:', err);
      return res.status(500).json({ error: err.message || 'Failed to record voice broadcast' });
    }
  }

  if (action === 'update_broadcast') {
    if (req.method !== 'POST' && req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const body = req.body || {};
      const broadcastId = body.id || req.query.id;
      if (!broadcastId || !isUuidString(String(broadcastId))) {
        return res.status(400).json({ error: 'Valid broadcast id is required' });
      }

      const { data: existing, error: fetchErr } = await supabase
        .from('voice_broadcasts')
        .select('id, institution_id')
        .eq('id', broadcastId)
        .single();

      if (fetchErr || !existing) return res.status(404).json({ error: 'Broadcast not found' });

      const auth = await verifyCallerAndInstitutionAccess(req, existing.institution_id);
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

      const updates: Record<string, any> = {};
      if (body.status !== undefined) updates.status = body.status;
      if (body.estimated_cost !== undefined) updates.estimated_cost = Number(Number(body.estimated_cost).toFixed(2));
      if (body.retries !== undefined) updates.retries = body.retries;

      let updatedBroadcast = existing;
      if (Object.keys(updates).length > 0) {
        const { data: updData, error: updErr } = await supabase
          .from('voice_broadcasts')
          .update(updates)
          .eq('id', existing.id)
          .select()
          .single();
        if (updErr) throw updErr;
        updatedBroadcast = updData;
      }

      let updatedBalance: number | null = null;
      const deductAmount = Number(body.deduct_amount || 0);
      if (body.deduct_balance === true && deductAmount > 0) {
        updatedBalance = await deductInstitutionBalance(existing.institution_id, deductAmount);
      }

      return res.status(200).json({ success: true, broadcast: updatedBroadcast, balance: updatedBalance });
    } catch (err: any) {
      console.error('update_broadcast error:', err);
      return res.status(500).json({ error: err.message || 'Failed to update broadcast' });
    }
  }

  if (action === 'delete_broadcast') {
    if (req.method !== 'POST' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const broadcastId = req.body?.id || req.query.id;
      if (!broadcastId || !isUuidString(String(broadcastId))) {
        return res.status(400).json({ error: 'Valid broadcast id is required' });
      }

      const { data: existing, error: fetchErr } = await supabase
        .from('voice_broadcasts')
        .select('id, institution_id')
        .eq('id', broadcastId)
        .single();

      if (fetchErr || !existing) return res.status(404).json({ error: 'Broadcast not found' });

      const auth = await verifyCallerAndInstitutionAccess(req, existing.institution_id);
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

      const { error: delErr } = await supabase
        .from('voice_broadcasts')
        .delete()
        .eq('id', existing.id);

      if (delErr) throw delErr;
      return res.status(200).json({ success: true });
    } catch (err: any) {
      console.error('delete_broadcast error:', err);
      return res.status(500).json({ error: err.message || 'Failed to delete broadcast' });
    }
  }

  if (action === 'list_broadcasts') {
    try {
      const requestedInstId = (req.query.institution_id || req.body?.institution_id || null) as string | null;
      const auth = await verifyCallerAndInstitutionAccess(req, requestedInstId);
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

      const fifteenDaysAgo = new Date();
      fifteenDaysAgo.setDate(fifteenDaysAgo.getDate() - 15);

      let query = supabase
        .from('voice_broadcasts')
        .select('*, voice_templates(title)')
        .gte('created_at', fifteenDaysAgo.toISOString());

      const filterInstId = auth.isSuperAdmin
        ? (requestedInstId && isUuidString(requestedInstId) ? requestedInstId : null)
        : auth.resolvedInstitutionId;

      if (filterInstId) {
        query = query.eq('institution_id', filterInstId);
      }

      const { data: broadcasts, error: bErr } = await query
        .order('created_at', { ascending: false })
        .limit(200);

      if (bErr) throw bErr;

      let txQuery = supabase
        .from('transactions')
        .select('transaction_id, amount')
        .eq('module', 'voice')
        .eq('type', 'credit');
      if (filterInstId) {
        txQuery = txQuery.eq('institution_id', filterInstId);
      }
      const { data: refundTransactions } = await txQuery;

      let balance: number | null = null;
      if (filterInstId) {
        const { data: inst } = await supabase
          .from('institutions')
          .select('balance')
          .eq('id', filterInstId)
          .maybeSingle();
        if (inst) balance = Number(inst.balance || 0);
      }

      return res.status(200).json({
        success: true,
        broadcasts: broadcasts || [],
        refundTransactions: refundTransactions || [],
        balance
      });
    } catch (err: any) {
      console.error('list_broadcasts error:', err);
      return res.status(500).json({ error: err.message || 'Failed to list broadcasts' });
    }
  }

  if (action === 'wallet_balance') {
    try {
      const requestedInstId = (req.query.institution_id || req.body?.institution_id || null) as string | null;
      const auth = await verifyCallerAndInstitutionAccess(req, requestedInstId);
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
      if (!auth.resolvedInstitutionId) return res.status(200).json({ success: true, balance: 999999 });

      const { data: inst, error: instErr } = await supabase
        .from('institutions')
        .select('balance, voice_sender_id, voice_rate')
        .eq('id', auth.resolvedInstitutionId)
        .maybeSingle();
      if (instErr) throw instErr;

      return res.status(200).json({
        success: true,
        balance: inst ? Number(inst.balance || 0) : 0,
        voice_sender_id: inst?.voice_sender_id || null,
        voice_rate: inst?.voice_rate || null
      });
    } catch (err: any) {
      console.error('wallet_balance error:', err);
      return res.status(500).json({ error: err.message || 'Failed to fetch wallet balance' });
    }
  }

  if (action === 'update_template') {
    if (req.method !== 'POST' && req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const body = req.body || {};
      const templateId = body.id;
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (!templateId || !isUuidString(String(templateId)) || !title) {
        return res.status(400).json({ error: 'Valid template id and title are required' });
      }

      const { data: existing, error: fetchErr } = await supabase
        .from('voice_templates')
        .select('id, institution_id, provider_voice_name')
        .eq('id', templateId)
        .single();
      if (fetchErr || !existing) return res.status(404).json({ error: 'Template not found' });

      const isGlobalTpl = isGlobalVoiceTemplateRow(existing);
      const auth = await verifyCallerAndInstitutionAccess(req, existing.institution_id, {
        allowAnyAuthenticated: isGlobalTpl
      });
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
      if (isGlobalTpl && !auth.isSuperAdmin) {
        return res.status(403).json({ error: 'Forbidden: Only Super Admin or Manager can rename global voice templates' });
      }

      const { data: updated, error: updErr } = await supabase
        .from('voice_templates')
        .update({ title })
        .eq('id', existing.id)
        .select()
        .single();
      if (updErr) throw updErr;

      return res.status(200).json({
        success: true,
        template: { ...updated, is_global: isGlobalVoiceTemplateRow(updated) }
      });
    } catch (err: any) {
      console.error('update_template error:', err);
      return res.status(500).json({ error: err.message || 'Failed to update voice template' });
    }
  }

  if (action === 'delete_template') {
    if (req.method !== 'POST' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const templateId = req.body?.id || req.query.id;
      if (!templateId || !isUuidString(String(templateId))) {
        return res.status(400).json({ error: 'Valid template id is required' });
      }

      const { data: existing, error: fetchErr } = await supabase
        .from('voice_templates')
        .select('id, institution_id, file_url, provider_voice_id, provider_voice_name')
        .eq('id', templateId)
        .single();
      if (fetchErr || !existing) return res.status(404).json({ error: 'Template not found' });

      const isGlobalTpl = isGlobalVoiceTemplateRow(existing);
      const auth = await verifyCallerAndInstitutionAccess(req, existing.institution_id, {
        allowAnyAuthenticated: isGlobalTpl
      });
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
      if (isGlobalTpl && !auth.isSuperAdmin) {
        return res.status(403).json({ error: 'Forbidden: Only Super Admin or Manager can delete global voice templates' });
      }

      if (existing.file_url) {
        try {
          const cleanUrl = String(existing.file_url).split('?')[0].trim();
          if (cleanUrl.includes('supabase.co')) {
            const match = cleanUrl.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
            if (match && match[1] && match[2]) {
              await supabase.storage.from(decodeURIComponent(match[1])).remove([decodeURIComponent(match[2])]);
            } else {
              const fileName = cleanUrl.split('/').pop();
              if (fileName) {
                await supabase.storage.from('voice-templates').remove([`voices/${decodeURIComponent(fileName)}`]);
              }
            }
          }
        } catch (storageErr) {
          console.warn('Supabase storage remove warning:', storageErr);
        }
      }

      const { error: delErr } = await supabase
        .from('voice_templates')
        .delete()
        .eq('id', existing.id);
      if (delErr) throw delErr;

      return res.status(200).json({ success: true });
    } catch (err: any) {
      console.error('delete_template error:', err);
      return res.status(500).json({ error: err.message || 'Failed to delete voice template' });
    }
  }

  try {
    const headers = getAwajHeaders();
    const token = (process.env.AWAJ_API_TOKEN || '').trim();

    // VOICE UPLOAD & MANAGEMENT
    if (action === 'upload' || (action === 'voices' && req.method === 'POST')) {
      const body = req.body || {};

      // Extract uploaded audio file first (needed for fallback name if any)
      let fileBuffer: Buffer | null = null;
      let filename = 'voice.mp3';
      let contentType = 'audio/mpeg';

      // 1. From multer req.file or req.files
      const multerReq = req as any;
      const uploadedFile = multerReq.file || 
        (Array.isArray(multerReq.files) ? multerReq.files[0] : null) || 
        (multerReq.files?.['audio']?.[0] || multerReq.files?.['file']?.[0]);

      if (uploadedFile && uploadedFile.buffer) {
        fileBuffer = uploadedFile.buffer;
        filename = uploadedFile.originalname || 'voice.mp3';
        contentType = uploadedFile.mimetype || 'audio/mpeg';
      } 
      // 2. From base64 string in body
      else if (body.audio_base64 || body.audioBase64 || (typeof body.audio === 'string' && body.audio.startsWith('data:'))) {
        const base64Str = body.audio_base64 || body.audioBase64 || body.audio;
        const matches = base64Str.match(/^data:([A-Za-z-+\/0-9]+);base64,(.+)$/);
        if (matches && matches.length === 3) {
          contentType = matches[1];
          fileBuffer = Buffer.from(matches[2], 'base64');
        } else {
          fileBuffer = Buffer.from(base64Str.replace(/^data:audio\/[a-zA-Z0-9]+;base64,/, ''), 'base64');
        }
        filename = body.filename || body.audio_filename || `voice.${contentType.split('/')[1] || 'mp3'}`;
      }
      // 3. From downloadable file_url (DNS-aware HTTPS SSRF-safe validation)
      else if (body.file_url) {
        const safeFileUrl = await isSafeExternalHttpsUrl(String(body.file_url));
        if (!safeFileUrl) {
          return res.status(403).json({ message: 'Invalid or forbidden file_url' });
        }
        const fileRes = await safeFetchExternalHttps(safeFileUrl.toString(), {}, 10000);
        if (!fileRes.ok) throw new Error(`Failed to download file from url: ${fileRes.statusText}`);
        const arrayBuf = await fileRes.arrayBuffer();
        fileBuffer = Buffer.from(new Uint8Array(arrayBuf));
        contentType = fileRes.headers.get('content-type') || 'audio/mpeg';
        const ext = safeFileUrl.pathname.split('.').pop() || 'mp3';
        filename = `voice.${ext}`;
      }
      // 4. From raw multipart body parser (for Vercel Serverless environment without multer)
      else if (!fileBuffer && (req.headers['content-type'] || '').includes('multipart/form-data')) {
        try {
          const parsed = await parseRawMultipart(req);
          if (parsed.files && parsed.files.length > 0) {
            const firstFile = parsed.files[0];
            fileBuffer = firstFile.buffer;
            filename = firstFile.filename || 'voice.mp3';
            contentType = firstFile.mime || 'audio/mpeg';
          }
          if (parsed.fields) {
            for (const k in parsed.fields) {
              if (!body[k]) body[k] = parsed.fields[k];
            }
          }
        } catch (e) {
          console.warn('Failed to parse raw multipart body:', e);
        }
      }

      // Check header for x-voice-name if passed
      let headerName = '';
      if (req.headers['x-voice-name']) {
        try {
          headerName = decodeURIComponent(req.headers['x-voice-name'] as string);
        } catch (e) {
          headerName = req.headers['x-voice-name'] as string;
        }
      }

      const rawName = 
        body.name || 
        body.voice_name || 
        body.title || 
        body.voiceName || 
        req.query?.name || 
        req.query?.voice_name || 
        req.query?.title || 
        req.query?.voiceName || 
        headerName || 
        (uploadedFile?.originalname ? uploadedFile.originalname.replace(/\.[^/.]+$/, "") : '') ||
        '';

      const voiceName = String(rawName).trim();
      
      if (!voiceName) {
        return res.status(400).json({ message: 'Voice name is required (1-255 characters)' });
      }
      if (voiceName.length > 255) {
        return res.status(400).json({ message: 'Voice name exceeds 255 characters limit' });
      }

      if (!fileBuffer || fileBuffer.length === 0) {
        return res.status(400).json({ message: 'Audio file is required. Supported formats: mp3, wav, ogg, m4a, aac, webm, flac' });
      }

      // Check max size (10MB)
      const MAX_SIZE = 10 * 1024 * 1024;
      if (fileBuffer.length > MAX_SIZE) {
        return res.status(413).json({ message: 'File size too large. Maximum allowed size is 10MB' });
      }

      // Extract allowed audio extension and normalize it
      const allowedExts = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'webm', 'flac'];
      let rawExt = (filename.split('.').pop() || '').toLowerCase();
      
      // Normalize common aliases
      if (['mpeg', 'mpga', 'mp3'].includes(rawExt)) rawExt = 'mp3';
      else if (['mp4'].includes(rawExt)) rawExt = 'm4a';

      let normalizedExt = rawExt;
      if (!allowedExts.includes(normalizedExt)) {
        // Fallback: inspect MIME type
        const lowerType = (contentType || '').toLowerCase();
        if (lowerType.includes('mpeg') || lowerType.includes('mp3')) normalizedExt = 'mp3';
        else if (lowerType.includes('wav')) normalizedExt = 'wav';
        else if (lowerType.includes('ogg')) normalizedExt = 'ogg';
        else if (lowerType.includes('mp4') || lowerType.includes('m4a')) normalizedExt = 'm4a';
        else if (lowerType.includes('aac')) normalizedExt = 'aac';
        else if (lowerType.includes('webm')) normalizedExt = 'webm';
        else if (lowerType.includes('flac')) normalizedExt = 'flac';
        else normalizedExt = 'mp3'; // default to mp3 for audio
      }

      // Always pass a clean ASCII filename to avoid Unicode/Header parsing issues in PHP/Laravel backend
      const cleanFilename = `voice_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${normalizedExt}`;

      // Canonical MIME type map required by Awaj Digital / Laravel file validators
      const canonicalMimeMap: Record<string, string> = {
        mp3: 'audio/mpeg',
        wav: 'audio/wav',
        ogg: 'audio/ogg',
        m4a: 'audio/mp4',
        aac: 'audio/aac',
        webm: 'audio/webm',
        flac: 'audio/flac'
      };
      const finalContentType = canonicalMimeMap[normalizedExt] || 'audio/mpeg';

      const targetInstId = (body.institution_id || req.query.institution_id || null) as string | null;
      const isGlobalUpload = body.is_global === true || body.is_global === 'true' || req.query.is_global === 'true';
      const uploadMode = String(body.upload_mode || req.query.upload_mode || 'gsm').toLowerCase();
      const inputDuration = body.duration && !isNaN(Number(body.duration)) && Number(body.duration) > 0
        ? Math.ceil(Number(body.duration))
        : null;

      // Strictly require verified Bearer JWT on all voice uploads (never trust client-supplied role booleans)
      const uploadAuth = await verifyCallerAndInstitutionAccess(req, isGlobalUpload ? null : targetInstId, {
        allowAnyAuthenticated: isGlobalUpload || (!targetInstId && uploadMode !== 'internet_only')
      });
      if (!uploadAuth.ok) {
        return res.status(uploadAuth.status).json({ message: uploadAuth.error, error: uploadAuth.error });
      }
      if (isGlobalUpload && !uploadAuth.isSuperAdmin) {
        return res.status(403).json({
          message: 'Forbidden: Only Super Admin or Manager can upload global voice templates',
          error: 'Forbidden: Only Super Admin or Manager can upload global voice templates'
        });
      }

      const isVerifiedSuperAdmin = uploadAuth.isStrictSuperAdmin;
      const canAutoApprove = isGlobalUpload || isVerifiedSuperAdmin;
      const resolvedInstId = isGlobalUpload ? null : (uploadAuth.resolvedInstitutionId || targetInstId);
      const initStatus = canAutoApprove ? 'approved' : 'pending';

      // INTERNET-ONLY VOICE UPLOAD (Zero-Cost Internet Voice Call Broadcast -> Supabase Storage, skip Awaj)
      if (uploadMode === 'internet_only') {
        if (!isGlobalUpload && !resolvedInstId) {
          return res.status(400).json({ message: 'Valid institution_id is required for internet voice upload' });
        }
        const storagePath = isGlobalUpload ? `voices/global/${cleanFilename}` : `voices/${cleanFilename}`;
        let uploadResult = await supabase.storage
          .from('voice-templates')
          .upload(storagePath, fileBuffer, { contentType: finalContentType, upsert: true });

        if (uploadResult.error && String(uploadResult.error.message || '').toLowerCase().includes('not found')) {
          await supabase.storage.createBucket('voice-templates', { public: true }).catch(() => {});
          uploadResult = await supabase.storage
            .from('voice-templates')
            .upload(storagePath, fileBuffer, { contentType: finalContentType, upsert: true });
        }

        if (uploadResult.error) {
          throw new Error(uploadResult.error.message || 'Failed to upload voice audio to storage');
        }

        const { data: pubData } = supabase.storage.from('voice-templates').getPublicUrl(storagePath);
        const publicUrl = pubData?.publicUrl || '';

        const dbItem = await insertVoiceTemplateSafely({
          institution_id: isGlobalUpload ? null : resolvedInstId,
          title: voiceName,
          file_url: publicUrl,
          status: initStatus,
          admin_status: initStatus,
          provider_status: 'internet_only',
          provider_voice_name: voiceName,
          provider_voice_id: null,
          duration: inputDuration
        }, isGlobalUpload);

        if ((dbItem?.admin_status || initStatus) === 'pending') {
          try {
            let instName: string | null = null;
            if (resolvedInstId) {
              const { data: instRow } = await supabase
                .from('institutions')
                .select('name')
                .eq('id', resolvedInstId)
                .maybeSingle();
              instName = instRow?.name || null;
            }
            await Promise.race([
              notifySuperAdminPendingVoice({
                institutionId: resolvedInstId,
                institutionName: instName,
                voiceId: dbItem?.id,
                voiceTitle: dbItem?.title || voiceName,
              }),
              new Promise((resolve) => setTimeout(resolve, 3500)),
            ]);
          } catch (notifyErr) {
            console.warn('[Awaj API] Non-fatal pending internet voice push error:', notifyErr);
          }
        }

        return res.status(201).json({
          success: true,
          file_url: publicUrl,
          preview_url: publicUrl,
          previewUrl: publicUrl,
          voice_template: { ...dbItem, is_global: isGlobalVoiceTemplateRow(dbItem) },
          message: isGlobalUpload ? 'Global internet voice uploaded successfully' : 'Internet voice uploaded successfully'
        });
      }

      // Create multipart FormData for Awaj Digital
      const formData = new FormData();
      formData.append('name', voiceName);
      formData.append('audio', fileBuffer, {
        filename: cleanFilename,
        contentType: finalContentType,
        knownLength: fileBuffer.length
      });

      const formHeaders = formData.getHeaders();
      const formBuffer = formData.getBuffer();

      console.log(`Uploading voice to Awaj Digital: name="${voiceName}", filename="${filename}", global=${isGlobalUpload}, size=${fileBuffer.length} bytes, formLength=${formBuffer.length}`);

      const response = await fetchWithTimeout(`${AWAJ_BASE_URL}/voices/upload`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
          'Content-Length': formBuffer.length.toString(),
          ...formHeaders
        },
        body: formBuffer as any
      }, 30000);

      const responseData = await response.json().catch(() => ({}));
      console.log(`Awaj Digital Upload Response Status: ${response.status}`, responseData);

      if (!response.ok) {
        return res.status(response.status).json(responseData);
      }

      // Voice uploaded successfully
      let rawFileUrl = responseData.previewUrl || responseData.file_url || responseData.preview_url || responseData.url || (responseData.data && (responseData.data.previewUrl || responseData.data.file_url || responseData.data.url)) || '';
      const providerVoiceId = responseData.id || responseData.voice_id || responseData.data?.id || responseData.result?.id || '';
      const providerVoiceName = responseData.name || responseData.title || voiceName;

      // Fallback: If previewUrl was missing from upload response, query Awaj voice list to find it immediately
      let providerReportedDuration = Number(
        responseData.duration ?? responseData.duration_seconds ?? responseData.data?.duration ?? 0
      ) || 0;

      if (!rawFileUrl && (providerVoiceId || voiceName)) {
        try {
          const awajListRes = await fetchWithTimeout(`${AWAJ_BASE_URL}/voices`, { headers: headers as any }, 8000);
          if (awajListRes.ok) {
            const listData = await awajListRes.json();
            const voiceList = Array.isArray(listData) ? listData : (listData.voices || listData.data || []);
            const matched = voiceList.find((v: any) => 
              (providerVoiceId && String(v.id) === String(providerVoiceId)) ||
              (v.name && v.name.toLowerCase() === voiceName.toLowerCase())
            );
            if (matched) {
              rawFileUrl = matched.previewUrl || matched.file_url || matched.preview_url || matched.url || '';
              if (!providerReportedDuration) {
                providerReportedDuration = Number(matched.duration ?? matched.duration_seconds ?? matched.length ?? 0) || 0;
              }
            }
          }
        } catch (enrichErr) {
          console.warn('Could not auto-fetch uploaded voice previewUrl from Awaj:', enrichErr);
        }
      }

      if (rawFileUrl && !rawFileUrl.startsWith('http') && !rawFileUrl.startsWith('data:')) {
        const cleanPath = rawFileUrl.startsWith('/') ? rawFileUrl : `/${rawFileUrl}`;
        rawFileUrl = `https://api.awajdigital.com${cleanPath}`;
      }

      // Awaj Digital audio URL directly
      const fileUrl = rawFileUrl || '';

      // Measure actual converted WAV duration from Awaj URL when available (authoritative over client estimate)
      let finalDuration: number | null = inputDuration;
      if (fileUrl && fileUrl.startsWith('https://')) {
        try {
          const actualWavSec = await fetchWavDuration(fileUrl);
          if (actualWavSec > 0) {
            finalDuration = Math.round(actualWavSec);
          } else if (providerReportedDuration > 0) {
            finalDuration = Math.round(providerReportedDuration);
          }
        } catch {
          // Non-fatal: keep client/provider duration
        }
      } else if (providerReportedDuration > 0) {
        finalDuration = Math.round(providerReportedDuration);
      }

      let savedTemplate: any = null;
      if (isGlobalUpload || resolvedInstId) {
        try {
          const dbItem = await insertVoiceTemplateSafely({
            institution_id: isGlobalUpload ? null : resolvedInstId,
            title: voiceName,
            file_url: fileUrl,
            status: initStatus,
            admin_status: initStatus,
            provider_status: initStatus,
            provider_voice_name: providerVoiceName,
            provider_voice_id: providerVoiceId ? String(providerVoiceId) : null,
            duration: finalDuration
          }, isGlobalUpload);
          savedTemplate = { ...dbItem, is_global: isGlobalVoiceTemplateRow(dbItem) };
          console.log('Successfully saved voice_template:', dbItem.id, 'global:', isGlobalUpload, 'status:', initStatus, 'duration:', finalDuration, 'url:', fileUrl);

          if ((dbItem?.admin_status || initStatus) === 'pending') {
            try {
              let instName: string | null = null;
              if (resolvedInstId) {
                const { data: instRow } = await supabase
                  .from('institutions')
                  .select('name')
                  .eq('id', resolvedInstId)
                  .maybeSingle();
                instName = instRow?.name || null;
              }
              await Promise.race([
                notifySuperAdminPendingVoice({
                  institutionId: resolvedInstId,
                  institutionName: instName,
                  voiceId: dbItem?.id,
                  voiceTitle: dbItem?.title || voiceName,
                }),
                new Promise((resolve) => setTimeout(resolve, 3500)),
              ]);
            } catch (notifyErr) {
              console.warn('[Awaj API] Non-fatal pending voice push error:', notifyErr);
            }
          }
        } catch (dbEx) {
          console.error('Exception inserting voice_template in api/awaj:', dbEx);
          if (isGlobalUpload) {
            throw dbEx;
          }
        }
      }

      return res.status(201).json({
        ...responseData,
        file_url: fileUrl,
        preview_url: fileUrl,
        previewUrl: fileUrl,
        voice_template: savedTemplate,
        message: isGlobalUpload ? 'Global voice uploaded successfully' : 'Voice uploaded successfully'
      });
    }

    // LIST DATABASE VOICE TEMPLATES
    if (action === 'templates' || action === 'list_templates') {
      const requestedInstId = String(req.query.institution_id || req.body?.institution_id || '').trim() || null;
      const onlyGlobal = req.query.only_global === 'true' || req.body?.only_global === true;
      const tplAuth = await verifyCallerAndInstitutionAccess(req, requestedInstId, { allowAnyAuthenticated: true });
      if (!tplAuth.ok) {
        return res.status(tplAuth.status).json({ error: tplAuth.error });
      }

      if (onlyGlobal && !tplAuth.isSuperAdmin) {
        return res.status(403).json({ error: 'Forbidden: Only Super Admin or Manager can list all global voice templates' });
      }
      if (!onlyGlobal && !tplAuth.isSuperAdmin && !tplAuth.resolvedInstitutionId) {
        return res.status(403).json({ error: 'Forbidden: Institution context required' });
      }

      const sysGlobalInstId = onlyGlobal ? await getSystemGlobalInstitutionId() : null;
      const buildTemplatesQuery = (includeStatusColumn: boolean) => {
        let q = supabase.from('voice_templates').select('*');
        if (onlyGlobal) {
          if (sysGlobalInstId) {
            q = q.or(`institution_id.is.null,institution_id.eq.${sysGlobalInstId}`);
          } else {
            q = q.is('institution_id', null);
          }
        } else if (!tplAuth.isSuperAdmin) {
          const orExpr = includeStatusColumn
            ? `institution_id.eq.${tplAuth.resolvedInstitutionId},and(institution_id.is.null,admin_status.eq.approved),and(institution_id.is.null,status.eq.approved)`
            : `institution_id.eq.${tplAuth.resolvedInstitutionId},and(institution_id.is.null,admin_status.eq.approved)`;
          q = q.or(orExpr);
        } else if (requestedInstId && isUuidString(requestedInstId)) {
          // Super admin/manager viewing a specific institution still gets all or filtered as before; preserve super admin global listing when no specific institution filter is forced
        }
        return q.order('created_at', { ascending: false });
      };

      let { data, error } = await buildTemplatesQuery(true);
      if (error && (error.code === '42703' || String(error.message || '').toLowerCase().includes('status'))) {
        ({ data, error } = await buildTemplatesQuery(false));
      }
      if (error) throw error;

      const rawTemplates = data || [];
      const missingFileUrl = rawTemplates.some(v => v.provider_status !== 'internet_only' && (!v.file_url || !v.file_url.startsWith('http')));

      if (missingFileUrl) {
        try {
          const nowVoices = Date.now();
          let voiceList: any[] | null =
            serverAwajTemplatesVoicesCache.data && (nowVoices - serverAwajTemplatesVoicesCache.timestamp < SERVER_AWAJ_TEMPLATES_VOICES_TTL)
              ? serverAwajTemplatesVoicesCache.data
              : null;

          if (!voiceList) {
            const awajListRes = await fetchWithTimeout(`${AWAJ_BASE_URL}/voices`, { headers: headers as any }, 3000);
            if (awajListRes.ok) {
              const listData = await awajListRes.json();
              voiceList = Array.isArray(listData) ? listData : (listData.voices || listData.data || []);
              serverAwajTemplatesVoicesCache.data = voiceList;
              serverAwajTemplatesVoicesCache.timestamp = Date.now();
            }
          }

          if (voiceList && voiceList.length > 0) {
            for (const v of rawTemplates) {
              if (v.provider_status !== 'internet_only' && (!v.file_url || !v.file_url.startsWith('http'))) {
                const match = voiceList.find((av: any) => 
                  (v.provider_voice_id && String(av.id) === String(v.provider_voice_id)) ||
                  (v.provider_voice_name && av.name && av.name.toLowerCase() === v.provider_voice_name.toLowerCase()) ||
                  (v.title && av.name && (av.name.toLowerCase().includes(v.title.toLowerCase()) || v.title.toLowerCase().includes(av.name.toLowerCase())))
                );
                if (match) {
                  let foundUrl = match.previewUrl || match.file_url || match.preview_url || match.url || '';
                  if (foundUrl && !foundUrl.startsWith('http') && !foundUrl.startsWith('data:')) {
                    const cleanPath = foundUrl.startsWith('/') ? foundUrl : `/${foundUrl}`;
                    foundUrl = `https://api.awajdigital.com${cleanPath}`;
                  }
                  if (foundUrl) {
                    v.file_url = foundUrl;
                    supabase.from('voice_templates').update({ file_url: foundUrl }).eq('id', v.id).then();
                  }
                }
              }
            }
          }
        } catch (enrichErr) {
          console.warn('Could not enrich templates with missing file_url:', enrichErr);
        }
      }

      const templates = rawTemplates.map((row: any) => ({
        ...row,
        is_global: isGlobalVoiceTemplateRow(row)
      }));

      return res.status(200).json({ success: true, templates });
    }

    // VOICES LIST & DELETE
    if (action === 'voices') {
      const voicesAuth = await verifyCallerAndInstitutionAccess(req, null, { allowAnyAuthenticated: true });
      if (!voicesAuth.ok) {
        return res.status(voicesAuth.status).json({ error: voicesAuth.error });
      }

      if (req.method === 'GET') {
        const response = await fetchWithTimeout(`${AWAJ_BASE_URL}/voices`, { headers: headers as any });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Awaj API Error (${response.status}): ${response.statusText || errorText}`);
        }
        const data = await response.json();
        return res.status(200).json(data);
      }
      if (req.method === 'DELETE') {
        const voiceIdToDelete = subAction || (req.query.id as string) || parts[parts.length - 1];
        if (!voiceIdToDelete || voiceIdToDelete === 'voices') {
          return res.status(400).json({ error: 'Voice ID is required for deletion' });
        }

        if (!voicesAuth.isSuperAdmin) {
          const { data: matchedTemplates } = await supabase
            .from('voice_templates')
            .select('id, institution_id, provider_voice_name')
            .eq('provider_voice_id', String(voiceIdToDelete));
          const hasGlobalMatch = (matchedTemplates || []).some((row: any) => isGlobalVoiceTemplateRow(row));
          if (hasGlobalMatch) {
            return res.status(403).json({ error: 'Forbidden: Only Super Admin or Manager can delete global voice templates' });
          }
          const owned = await (async () => {
            for (const row of matchedTemplates || []) {
              if (row.institution_id && voicesAuth.callerInstIds.has(row.institution_id)) return true;
              if (row.institution_id) {
                const instCfg = await getInstitutionConfigCached(row.institution_id, reqInstConfigCache);
                const parentId = instCfg?.parent_institution_id;
                if (parentId && voicesAuth.callerInstIds.has(parentId)) return true;
              }
            }
            return false;
          })();
          if (!owned) {
            return res.status(403).json({ error: 'Forbidden: Not authorized to delete this voice' });
          }
        }

        try {
          const response = await fetchWithTimeout(`${AWAJ_BASE_URL}/voices/${voiceIdToDelete}`, { 
            method: 'DELETE', 
            headers: headers as any 
          });
          if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            console.warn(`Awaj API DELETE returned status ${response.status}: ${errorText}`);
            return res.status(200).json({ 
              success: true, 
              warning: `Awaj API returned status ${response.status}`, 
              details: errorText 
            });
          }
          let data = {};
          try { data = await response.json(); } catch (e) {}
          return res.status(200).json({ success: true, ...data });
        } catch (err: any) {
          console.warn('Awaj API DELETE exception:', err.message);
          return res.status(200).json({ success: true, warning: err.message });
        }
      }
    }

    // BROADCAST & DIRECT BROADCAST
    if (action === 'broadcast' || action === 'broadcasts' || action === 'direct' || isDirectRoute) {
      const broadcastAuth = await verifyCallerAndInstitutionAccess(
        req,
        (req.body?.institution_id || req.query.institution_id || null) as string | null,
        { allowAnyAuthenticated: true },
        reqInstConfigCache
      );
      if (!broadcastAuth.ok) {
        return res.status(broadcastAuth.status).json({ error: broadcastAuth.error });
      }

      if (req.method === 'POST') {
        const body = req.body || {};

        // 1. Extract audio URLs if passed in voices array, file_url, audio_url, etc.
        let voicesList: string[] = [];
        if (Array.isArray(body.voices) && body.voices.length > 0) {
          voicesList = body.voices.filter((v: any) => typeof v === 'string' && (v.startsWith('http://') || v.startsWith('https://')));
        } else if (body.file_url && typeof body.file_url === 'string' && (body.file_url.startsWith('http://') || body.file_url.startsWith('https://'))) {
          voicesList = [body.file_url];
        } else if (body.voice_url && typeof body.voice_url === 'string' && (body.voice_url.startsWith('http://') || body.voice_url.startsWith('https://'))) {
          voicesList = [body.voice_url];
        } else if (typeof body.voice === 'string' && (body.voice.startsWith('http://') || body.voice.startsWith('https://'))) {
          voicesList = [body.voice];
        }

        // Auto-lookup details from Supabase voice_templates if needed
        let dbResolvedVoiceId = body.provider_voice_id || null;
        let dbResolvedVoiceName = body.provider_voice_name || null;
        let dbResolvedTitle = body.title || null;
        let dbResolvedFileUrl: string | null = null;

        const vKey = body.voice_id || body.voice_template_id || body.voice || body.provider_voice_id || body.voice_name || body.title;
        if (vKey) {
          const vKeyStr = String(vKey).trim();
          const isUuidKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vKeyStr);
          const safeKey = vKeyStr.replace(/[,()]/g, ' ').trim();
          try {
            const orFilter = [
              ...(isUuidKey ? [`id.eq.${vKeyStr}`] : []),
              `provider_voice_id.eq.${safeKey}`,
              `title.eq.${safeKey}`,
              `provider_voice_name.eq.${safeKey}`,
              `title.ilike.%${safeKey}%`,
              `provider_voice_name.ilike.%${safeKey}%`
            ].join(',');
            const { data: dbVoices } = safeKey
              ? await supabase
                  .from('voice_templates')
                  .select('id, institution_id, file_url, title, provider_voice_name, provider_voice_id, status, admin_status, provider_status')
                  .or(orFilter)
                  .limit(5)
              : { data: null };
            const explicitTemplateId = body.voice_template_id ? String(body.voice_template_id).trim() : null;
            const matched = (dbVoices || []).find((row: any) =>
              (explicitTemplateId && row.id === explicitTemplateId) ||
              isGlobalVoiceTemplateRow(row) ||
              (row.institution_id && broadcastAuth.callerInstIds.has(row.institution_id))
            ) || (dbVoices && dbVoices[0]);

            if (matched) {
              if (!broadcastAuth.isSuperAdmin && explicitTemplateId && matched.id === explicitTemplateId) {
                const isGlobalTpl = isGlobalVoiceTemplateRow(matched);
                if (isGlobalTpl) {
                  const tplStatus = matched.admin_status || matched.status || matched.provider_status || 'approved';
                  if (tplStatus !== 'approved') {
                    return res.status(403).json({ error: 'Forbidden: Global voice template is not approved' });
                  }
                } else if (matched.institution_id && !broadcastAuth.callerInstIds.has(matched.institution_id)) {
                  const instCfg = await getInstitutionConfigCached(matched.institution_id, reqInstConfigCache);
                  const parentId = instCfg?.parent_institution_id;
                  if (!parentId || !broadcastAuth.callerInstIds.has(parentId)) {
                    return res.status(403).json({ error: 'Forbidden: Voice template belongs to another institution' });
                  }
                }
              }

              if (matched.provider_status === 'internet_only') {
                return res.status(400).json({
                  error: 'এই ভয়েস টেমপ্লেটটি শুধুমাত্র ফ্রি ইন্টারনেট ভয়েস কলের জন্য। ডিরেক্ট মোবাইল (GSM) কলে পাঠাতে হলে জিএসএম মোডে ভয়েস আপলোড করুন।'
                });
              }
              if (!matched.provider_voice_id) {
                return res.status(400).json({
                  error: 'এই ভয়েস টেমপ্লেটটি Awaj সার্ভারে রেজিস্টার্ড নয়। অনুগ্রহ করে জিএসএম ডিরেক্ট কল মোডে ভয়েস আপলোড করুন।'
                });
              }

              if (matched.file_url && matched.file_url.trim().startsWith('http')) {
                dbResolvedFileUrl = matched.file_url.trim();
                if (voicesList.length === 0) {
                  voicesList = [matched.file_url.trim()];
                }
                console.log('Auto-resolved voice audio URL from database:', matched.file_url);
              }
              if (matched.provider_voice_id) {
                dbResolvedVoiceId = matched.provider_voice_id;
              }
              if (matched.provider_voice_name) {
                dbResolvedVoiceName = String(matched.provider_voice_name).replace(/^\[GLOBAL\]\s*/, '');
              }
              if (matched.title) {
                dbResolvedTitle = matched.title;
              }
            }
          } catch (err: any) {
            console.warn('Error resolving voice details from database:', err.message);
          }
        }

        // Live resolution from Awaj Digital /voices list:
        const isUuidString = (val: string) =>
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

        const numericIdCandidates = [
          dbResolvedVoiceId,
          body.provider_voice_id,
          body.voice_id,
          vKey
        ]
          .filter(Boolean)
          .map(x => String(x).trim())
          .filter(x => x && !isUuidString(x));

        const voiceCandidates = [
          body.provider_voice_name,
          dbResolvedVoiceName,
          body.voice_name,
          body.title,
          dbResolvedTitle,
          body.voice,
          dbResolvedVoiceId,
          body.provider_voice_id,
          body.voice_id,
          vKey
        ]
          .filter(Boolean)
          .map(x => String(x).trim())
          .filter(x => x && !isUuidString(x));

        let awajMatchedVoiceName: string | null = null;
        let awajMatchedVoiceId: string | null = null;
        let awajVoiceList: any[] = [];

        try {
          const token = (process.env.AWAJ_API_TOKEN || '').trim();
          if (token) {
            const awajRes = await fetchWithTimeout(`${AWAJ_BASE_URL}/voices`, {
              headers: {
                'Authorization': `Bearer ${token}`,
                'Accept': 'application/json'
              }
            });
            if (awajRes.ok) {
              const awajData = await awajRes.json();
              awajVoiceList = Array.isArray(awajData) ? awajData : (awajData.voices || awajData.data || []);
              
              // 1. Try match strictly by numeric ID first (prioritizing dbResolvedVoiceId & body.provider_voice_id)
              const idMatchList = Array.from(new Set([...numericIdCandidates, ...voiceCandidates]));
              for (const c of idMatchList) {
                const foundById = awajVoiceList.find((v: any) => v.id?.toString() === c);
                if (foundById && foundById.name) {
                  awajMatchedVoiceName = foundById.name;
                  awajMatchedVoiceId = foundById.id?.toString();
                  if (foundById.previewUrl && voicesList.length === 0) {
                    voicesList = [foundById.previewUrl];
                  }
                  break;
                }
              }

              // 2. Try match by exact name or name without extension (NEVER override a known dbResolvedVoiceId, skip pure digits)
              if (!awajMatchedVoiceName && !dbResolvedVoiceId) {
                for (const c of voiceCandidates) {
                  if (/^\d+$/.test(c)) continue;
                  const cleanC = c.replace(/\.(mp3|wav|ogg|m4a|aac)$/i, '').toLowerCase();
                  const foundByName = awajVoiceList.find((v: any) => {
                    const cleanVName = (v.name || '').replace(/\.(mp3|wav|ogg|m4a|aac)$/i, '').toLowerCase();
                    return cleanVName === cleanC || (v.name && v.name.toLowerCase() === c.toLowerCase());
                  });
                  if (foundByName && foundByName.name) {
                    awajMatchedVoiceName = foundByName.name;
                    awajMatchedVoiceId = foundByName.id?.toString();
                    if (foundByName.previewUrl && voicesList.length === 0) {
                      voicesList = [foundByName.previewUrl];
                    }
                    break;
                  }
                }
              }
            }
          }
        } catch (e: any) {
          console.warn('Live voice URL resolution failed in awaj broadcast handler:', e.message);
        }

        // Determine effective voice name:
        let effectiveVoiceKey = awajMatchedVoiceName;
        if (!effectiveVoiceKey) {
          const nonNumeric = voiceCandidates.find(c => !/^\d+$/.test(c) && !c.startsWith('http'));
          effectiveVoiceKey = nonNumeric || dbResolvedVoiceName || body.provider_voice_name || body.voice_name || body.title || (vKey ? String(vKey) : '');
        }

        console.log(`Resolved Awaj Voice for broadcast: effectiveVoiceKey="${effectiveVoiceKey}", awajMatchedVoiceName="${awajMatchedVoiceName}", awajMatchedVoiceId="${awajMatchedVoiceId}", audioCount=${voicesList.length}`);

        // 2. Generate unique request_id (16-64 chars required by Awaj API)
        let requestId = (body.request_id || body.requestId || '').toString().trim();
        if (!requestId || requestId.length < 16) {
          const randomSuffix = Math.random().toString(36).substring(2, 10) + Math.random().toString(36).substring(2, 10);
          requestId = `direct_${Date.now()}_${randomSuffix}`.substring(0, 64);
        }

        // 3. Format sender number (must be active Awaj sender callingNumber, e.g., 09610993084)
        let senderNum = (body.sender || body.sender_id || body.caller_id || '').toString().trim();
        if (senderNum.startsWith('88096')) {
          senderNum = senderNum.replace(/^88/, '');
        }
        if (senderNum === '83' || senderNum === '8809610993084') {
          senderNum = '09610993084';
        } else if (senderNum === '1' || senderNum === '8809606990198') {
          senderNum = '09606990198';
        } else if (!senderNum.startsWith('096')) {
          senderNum = '09610993084';
        }

        const phoneNumbers = body.phone_numbers || [];

        // 4. Try Direct Broadcast API if direct route requested or audio file URL is available
        const audioUrl = voicesList.length > 0 ? voicesList[0] : dbResolvedFileUrl;

        // Try standard broadcast first if we have a resolved voice name
        if (effectiveVoiceKey && !isDirectRoute && !body.direct) {
          const stdPayload = {
            request_id: requestId,
            sender: senderNum,
            phone_numbers: phoneNumbers,
            voice: effectiveVoiceKey
          };

          console.log(`Attempting Awaj Standard Broadcast: request_id="${requestId}", sender="${senderNum}", voice="${effectiveVoiceKey}", phones=${phoneNumbers.length}`);

          const stdResponse = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts`, {
            method: 'POST',
            headers: headers as any,
            body: JSON.stringify(stdPayload)
          });

          const stdData = await stdResponse.json().catch(() => ({}));
          console.log(`Awaj Standard Broadcast Status: ${stdResponse.status}`, stdData);

          if (stdResponse.ok) {
            return res.status(200).json(stdData);
          }

          // If standard broadcast failed with 'Voice not found or not approved', attempt auto-recovery:
          console.warn(`Standard broadcast failed (${stdResponse.status}): ${stdData.message || stdData.error}`);

          // A) Try Direct Broadcast with audio URL (Approved Direct API)
          if (audioUrl && audioUrl.startsWith('http')) {
            console.log('Attempting Approved Direct Broadcast fallback with audio URL:', audioUrl);
            try {
              const directPayload = {
                request_id: requestId,
                sender: senderNum,
                phone_numbers: phoneNumbers,
                voices: [audioUrl],
                metadata: { voice_key: effectiveVoiceKey, timestamp: Date.now() }
              };
              const directRes = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts/direct`, {
                method: 'POST',
                headers: headers as any,
                body: JSON.stringify(directPayload)
              });
              const directData = await directRes.json().catch(() => ({}));
              console.log(`Awaj Direct Broadcast Fallback Status: ${directRes.status}`, directData);
              if (directRes.ok) {
                return res.status(200).json(directData);
              }
            } catch (dErr: any) {
              console.warn('Direct broadcast fallback notice:', dErr.message);
              if (dErr.message?.includes('Awaj Gateway Timeout')) throw dErr;
            }

            // B) Auto-upload and sync voice audio directly to Awaj Digital
            try {
              console.log(`Auto-uploading audio to Awaj server with name "${effectiveVoiceKey}"...`);
              const downloadRes = await safeFetchExternalHttps(audioUrl, {}, 10000);
              if (downloadRes.ok) {
                const audioBuffer = Buffer.from(await downloadRes.arrayBuffer());
                const formData = new FormData();
                formData.append('name', effectiveVoiceKey);
                formData.append('audio', audioBuffer, {
                  filename: `${effectiveVoiceKey}.mp3`,
                  contentType: 'audio/mpeg',
                  knownLength: audioBuffer.length
                });
                const formHeaders = formData.getHeaders();
                const formBuffer = formData.getBuffer();
                const upRes = await fetchWithTimeout(`${AWAJ_BASE_URL}/voices/upload`, {
                  method: 'POST',
                  headers: {
                    'Authorization': `Bearer ${(process.env.AWAJ_API_TOKEN || '').trim()}`,
                    'Accept': 'application/json',
                    'Content-Length': formBuffer.length.toString(),
                    ...formHeaders
                  },
                  body: formBuffer as any
                }, 25000);
                const upData = await upRes.json().catch(() => ({}));
                console.log(`Auto-upload to Awaj response (${upRes.status}):`, upData);
                
                // Retry standard broadcast now that voice is uploaded
                const retryStdRes = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts`, {
                  method: 'POST',
                  headers: headers as any,
                  body: JSON.stringify({
                    request_id: `retry_${requestId}`.substring(0, 64),
                    sender: senderNum,
                    phone_numbers: phoneNumbers,
                    voice: effectiveVoiceKey
                  })
                });
                const retryData = await retryStdRes.json().catch(() => ({}));
                if (retryStdRes.ok) {
                  return res.status(200).json(retryData);
                }
              }
            } catch (autoUpErr: any) {
              console.warn('Auto-upload fallback notice:', autoUpErr.message);
              if (autoUpErr.message?.includes('Awaj Gateway Timeout')) throw autoUpErr;
            }
          }

          // C) Try alternative candidate names from list (only when no DB/Awaj voice ID is resolved, never UUIDs)
          if (!dbResolvedVoiceId && !awajMatchedVoiceId) {
            for (const cand of voiceCandidates) {
              if (cand && cand !== effectiveVoiceKey && !/^\d+$/.test(cand) && !cand.startsWith('http') && !isUuidString(cand)) {
                try {
                  console.log(`Trying alternative candidate voice key "${cand}"...`);
                  const altRes = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts`, {
                    method: 'POST',
                    headers: headers as any,
                    body: JSON.stringify({
                      request_id: `alt_${requestId}`.substring(0, 64),
                      sender: senderNum,
                      phone_numbers: phoneNumbers,
                      voice: cand
                    })
                  });
                  const altData = await altRes.json().catch(() => ({}));
                  if (altRes.ok) {
                    return res.status(200).json(altData);
                  }
                } catch (altErr: any) {
                  if (altErr.message?.includes('Awaj Gateway Timeout')) throw altErr;
                }
              }
            }
          }

          let errorMsg = stdData.message || stdData.error || 'Failed to send broadcast via Awaj API';
          if (stdData.message === 'Voice not found or not approved') {
            errorMsg = `ভয়েস "${effectiveVoiceKey}" Awaj Digital সার্ভারে পাওয়া যায়নি বা এখনো অনুমোদিত হয়নি। দয়া করে Voice ব্রডকাস্ট পেইজ থেকে ভয়েসটি নির্বাচন বা রি-আপলোড করুন।`;
          }
          return res.status(stdResponse.status).json({
            ...stdData,
            error: errorMsg
          });
        }

        // 5. Try Direct Broadcast API if direct route explicitly requested or custom audio URLs
        if (voicesList.length > 0 || isDirectRoute || action === 'direct' || body.direct) {
          const directPayload: any = {
            request_id: requestId,
            sender: senderNum,
            phone_numbers: phoneNumbers,
            voices: voicesList.length > 0 ? voicesList : (body.voices || [audioUrl]),
            metadata: body.metadata || { campaign_id: `direct_broadcast_${Date.now()}` }
          };

          console.log(`Sending Awaj Direct Broadcast API: request_id="${requestId}", sender="${senderNum}", phones=${phoneNumbers.length}, voices=${JSON.stringify(directPayload.voices)}`);

          const directResponse = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts/direct`, {
            method: 'POST',
            headers: headers as any,
            body: JSON.stringify(directPayload)
          });

          const directData = await directResponse.json().catch(() => ({}));
          console.log(`Awaj Direct Broadcast API Status: ${directResponse.status}`, directData);

          if (directResponse.ok) {
            return res.status(200).json(directData);
          }

          // Fallback to standard broadcast endpoint
          if (effectiveVoiceKey) {
            console.log('Falling back to standard Awaj Broadcast endpoint with voice key:', effectiveVoiceKey);
            const stdPayload = {
              request_id: requestId,
              sender: senderNum,
              phone_numbers: phoneNumbers,
              voice: effectiveVoiceKey
            };

            const stdResponse = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts`, {
              method: 'POST',
              headers: headers as any,
              body: JSON.stringify(stdPayload)
            });
            const stdData = await stdResponse.json().catch(() => ({}));
            if (!stdResponse.ok) return res.status(stdResponse.status).json(stdData);
            return res.status(200).json(stdData);
          }

          return res.status(directResponse.status).json(directData);
        }

        // Standard Broadcast final fallback
        const stdPayload = {
          request_id: requestId,
          sender: senderNum,
          phone_numbers: body.phone_numbers || [],
          voice: effectiveVoiceKey
        };

        const response = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts`, { 
          method: 'POST', 
          headers: headers as any, 
          body: JSON.stringify(stdPayload) 
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return res.status(response.status).json(data);
        return res.status(200).json(data);
      }
      if (req.method === 'GET') {
        if (subAction) {
          let response = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts/${subAction}/result`, { headers: headers });
          if (response.status === 404) response = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts/${subAction}`, { headers: headers });
          if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Awaj API Error (${response.status}): ${response.statusText || errorText}`);
          }
          const data = await response.json();
          return res.status(200).json(data);
        } else {
          const response = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts`, { headers: headers });
          if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Awaj API Error (${response.status}): ${response.statusText || errorText}`);
          }
          const data = await response.json();
          return res.status(200).json(data);
        }
      }
    }

    // BROADCAST-RESULT (legacy or direct)
    if (action === 'broadcast-result') {
      const resultAuth = await verifyCallerAndInstitutionAccess(req, null, { allowAnyAuthenticated: true });
      if (!resultAuth.ok) return res.status(resultAuth.status).json({ error: resultAuth.error });

      const id = req.query.id || subAction;
      if (!id) return res.status(400).json({ error: 'ID is required' });
      let response = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts/${id}/result`, { headers: headers });
      if (response.status === 404) response = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts/${id}`, { headers: headers });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Awaj API Error (${response.status}): ${response.statusText || errorText}`);
      }
      const data = await response.json();
      return res.status(200).json(data);
    }

    // BALANCE (Master provider balance — restricted to Super Admin / Manager)
    if (action === 'balance') {
      const balAuth = await verifyCallerAndInstitutionAccess(req, null, { requireSuperOrManager: true });
      if (!balAuth.ok) return res.status(balAuth.status).json({ error: balAuth.error });

      try {
        const response = await fetchWithTimeout(`${AWAJ_BASE_URL}/balance`, { headers: headers as any });
        if (!response.ok) {
          const errorText = await response.text().catch(() => '');
          console.warn(`Awaj Balance API returned status ${response.status}: ${errorText}`);
          return res.status(200).json({ success: false, balance: 0, error: `Awaj API (${response.status}): ${errorText}` });
        }
        const data = await response.json();
        return res.status(200).json(data);
      } catch (err: any) {
        console.warn('Awaj Balance API exception:', err.message);
        return res.status(200).json({ success: false, balance: 0, error: err.message });
      }
    }

    // SENDERS
    if (action === 'senders') {
      const sendersAuth = await verifyCallerAndInstitutionAccess(req, null, { allowAnyAuthenticated: true });
      if (!sendersAuth.ok) return res.status(sendersAuth.status).json({ error: sendersAuth.error });

      const response = await fetchWithTimeout(`${AWAJ_BASE_URL}/senders`, { headers: headers });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Awaj API Error (${response.status}): ${response.statusText || errorText}`);
      }
      
      const rawData = await response.json();
      let sendersList = Array.isArray(rawData) ? rawData : (rawData.senders || rawData.data || []);
      
      // Keep only valid senders, hiding 98 and keeping 84
      sendersList = sendersList.filter((s: any) => {
        const num = String(s.callingNumber || s.caller_id || s.id || '');
        if (num.endsWith('98')) return false;
        return num.endsWith('84') || num.length > 5;
      });
      
      // Ensure the correct structure is returned
      const finalData = Array.isArray(rawData) ? sendersList : { ...rawData, data: sendersList, senders: sendersList };

      return res.status(200).json(finalData);
    }

    // SURVEYS
    if (action === 'surveys') {
      const surveysAuth = await verifyCallerAndInstitutionAccess(req, null, { allowAnyAuthenticated: true });
      if (!surveysAuth.ok) return res.status(surveysAuth.status).json({ error: surveysAuth.error });

      if (req.method === 'POST') {
        const response = await fetchWithTimeout(`${AWAJ_BASE_URL}/surveys`, { 
          method: 'POST', 
          headers: headers, 
          body: JSON.stringify(req.body) 
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Awaj API Error (${response.status}): ${response.statusText || errorText}`);
        }
        const data = await response.json();
        return res.status(200).json(data);
      }
    }

    // VOICE-REFUND (Consolidated from /api/voice-refund.ts)
    if (action === 'voice-refund' || action === 'refund') {
      if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
      }

      try {
        const authHeader = req.headers.authorization;
        if (!authHeader) return res.status(401).json({ error: 'Unauthorized: Missing token' });
        
        const token = authHeader.replace(/^Bearer\s+/i, '').trim();
        if (!token || token === 'undefined' || token === 'null') {
          return res.status(401).json({ error: 'Unauthorized: Missing token' });
        }

        const { data: userData, error: userErr } = await supabase.auth.getUser(token);
        const user = userData?.user;
        if (userErr || !user) {
          return res.status(401).json({ error: 'Unauthorized: Invalid token' });
        }

        const broadcastId = req.body.broadcast_id || req.body.broadcastId;
        const campaignId = req.body.campaign_id || req.body.campaignId;

        if (!broadcastId) {
          return res.status(400).json({ error: 'Broadcast ID is required' });
        }

        const { resolvedProfile: profile } = await getCallerAuthRecordsCached(user.id, (user.email || '').trim().toLowerCase());

        // 1. Fetch broadcast details directly by broadcastId
        const { data: broadcast, error: broadcastErr } = await supabase
          .from('voice_broadcasts')
          .select('*')
          .eq('id', broadcastId)
          .single();

        if (broadcastErr || !broadcast) {
          console.error('Broadcast fetch error:', broadcastErr);
          return res.status(404).json({ error: 'Broadcast not found' });
        }

        const deterministicId = crypto.randomUUID();

        // Safe lookup of voice template duration (fetching WAV format dynamically if null)
        let templateDuration = 0;
        if (broadcast.voice_template_id) {
          const { data: vTemp } = await supabase
            .from('voice_templates')
            .select('duration, file_url')
            .eq('id', broadcast.voice_template_id)
            .maybeSingle();
          if (vTemp?.duration) {
            templateDuration = Number(vTemp.duration) || 0;
          } else if (vTemp?.file_url) {
            try {
              const fetchedDuration = await fetchWavDuration(vTemp.file_url);
              if (fetchedDuration > 0) {
                templateDuration = Math.ceil(fetchedDuration);
                await supabase
                  .from('voice_templates')
                  .update({ duration: templateDuration })
                  .eq('id', broadcast.voice_template_id);
              }
            } catch (err) {
              console.error('Error fetching wav duration on-the-fly:', err);
            }
          }
        }

        const isSuperAdmin = profile?.role === 'super_admin' || profile?.role === 'manager';
        const userInstId = profile?.institution_id;

        let hasBroadcastAccess = Boolean(userInstId && userInstId === broadcast.institution_id);
        if (!hasBroadcastAccess && !isSuperAdmin && userInstId && broadcast.institution_id) {
          const broadcastInstCfg = await getInstitutionConfigCached(broadcast.institution_id, reqInstConfigCache);
          if (broadcastInstCfg.parent_institution_id === userInstId) {
            hasBroadcastAccess = true;
          }
        }

        if (!isSuperAdmin && !hasBroadcastAccess) {
          return res.status(403).json({ error: 'Forbidden: Access denied to this broadcast' });
        }

        const institutionId = broadcast.institution_id;

        const { data: institution, error: instErr } = await supabase
          .from('institutions')
          .select('balance, voice_rate')
          .eq('id', institutionId)
          .single();
        
        if (instErr || !institution) {
          console.error('Institution fetch error:', instErr);
          return res.status(404).json({ error: 'Institution not found' });
        }

        const targetCampaignId = campaignId || broadcast.provider_campaign_id;

        // Resolve all campaign runs for this broadcast (main run + all retries)
        const allCampaignIds = [broadcast.provider_campaign_id, ...(broadcast.retries || [])].filter(id => !!id);
        if (allCampaignIds.length === 0) {
          return res.status(400).json({ error: 'No provider campaign IDs found to process' });
        }

        const sysSettings = await getSystemSettingsCached();

        const voiceRate = Number(institution.voice_rate || sysSettings?.voice_rate || 0.45);
        const totalSentOriginal = Math.max(1, Number(broadcast.total_numbers || 1));
        const estimatedCostOriginal = Number(broadcast.estimated_cost || (totalSentOriginal * voiceRate));
        const prevRefund = Number(broadcast.refunded_amount || 0);

        // Maximum pulses a single call can ever consume based on the audio template length
        const maxPulsesForThisAudio = (templateDuration > 0 && templateDuration > 30) ? Math.min(2, Math.ceil(templateDuration / 30)) : 1;
        // In the database/UI, each call is charged strictly based on getPulsesForVoice:
        const chargedPulsesPerCall = maxPulsesForThisAudio;
        const costPerPulse = voiceRate;

        const successStatuses = ['answered', 'completed', 'delivered', 'accepted', 'success', 'picked', 'pickedup', 'picked_up', 'connected', 'complete', 'finished', 'finished_success', 'picked up'];
        const failureStatuses = [
          'failed', 'no answer', 'busy', 'cancelled', 'error', 'undelivered', 'rejected', 'declined', 
          'unanswered', 'timeout', 'no-answer', 'abandoned', 'not_answered', 'notanswered', 
          'notpicked', 'not_picked', 'missed', 'blocked', 'unavailable', 'not answered', 'not picked',
          'no-picked', 'no_picked', 'noanswer', 'not-picked', 'reject', 'declined', 'failed-retry', 'failed_retry',
          'no picked', 'no answered', 'no answer', 'not pick', 'not-pickedup', 'not_pickedup'
        ];

        const extractLogs = (details: any) => {
          if (!details) return [];
          if (Array.isArray(details)) return details;
          if (details.calls && Array.isArray(details.calls)) return details.calls;
          if (details.logs && Array.isArray(details.logs)) return details.logs;
          if (details.recipients && Array.isArray(details.recipients)) return details.recipients;
          if (details.data && Array.isArray(details.data)) return details.data;
          if (details.results && Array.isArray(details.results)) return details.results;
          if (details.details && Array.isArray(details.details)) return details.details;
          if (details.broadcast?.calls && Array.isArray(details.broadcast.calls)) return details.broadcast.calls;
          if (details.broadcast?.logs && Array.isArray(details.broadcast.logs)) return details.broadcast.logs;
          
          for (const key in details) {
            if (Array.isArray(details[key]) && details[key].length > 0 && typeof details[key][0] === 'object') {
              const firstItem = details[key][0];
              if (firstItem.phone || firstItem.number || firstItem.to || firstItem.msisdn || firstItem.recipient || firstItem.mobile || firstItem.destination) {
                return details[key];
              }
            }
          }
          return [];
        };

        let totalOverallRefundPulses = 0;
        let anyLogsFound = false;
        let anyCampaignFetchFailed = false;

        for (const campId of allCampaignIds) {
          try {
            let response = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts/${campId}/result`, { headers: headers as any });
            if (response.status === 404) {
              response = await fetchWithTimeout(`${AWAJ_BASE_URL}/broadcasts/${campId}`, { headers: headers as any });
            }

            if (!response.ok) {
              anyCampaignFetchFailed = true;
              console.warn(`Campaign ${campId} logs fetch failed: ${response.statusText}`);
              continue;
            }

            const resultData = await response.json() as any;
            const campaignLogs = extractLogs(resultData);

            if (!campaignLogs || campaignLogs.length === 0) {
              continue;
            }

            anyLogsFound = true;
            let campaignRefundPulses = 0;

            campaignLogs.forEach((log: any) => {
              const status = (log.status || log.state || log.call_status || '').toLowerCase().trim();
              const rawDuration = log.duration ?? log.billsec ?? log.duration_sec ?? log.talking_time ?? log.seconds ?? log.duration_seconds ?? log.call_duration ?? log.answer_duration ?? 0;
              const duration = Number(rawDuration) || 0;

              const isFailedStatus = failureStatuses.includes(status) || status.includes('not picked') || status.includes('not answered') || status.includes('no answer');
              const isSuccessStatus = successStatuses.includes(status);

              if (isSuccessStatus || duration > 0) {
                let pulsesUsed = 1;
                if (duration > 0 && templateDuration > 30) {
                  pulsesUsed = Math.min(2, Math.ceil(duration / 30));
                }
                if (pulsesUsed > maxPulsesForThisAudio) pulsesUsed = maxPulsesForThisAudio;
                if (pulsesUsed > chargedPulsesPerCall) pulsesUsed = chargedPulsesPerCall;

                const refundPulsesForThisCall = Math.max(0, chargedPulsesPerCall - pulsesUsed);
                campaignRefundPulses += refundPulsesForThisCall;
              } else if (isFailedStatus) {
                campaignRefundPulses += chargedPulsesPerCall;
              } else if (!['pending', 'sending', 'processing', 'queued', 'calling', 'ringing', 'dialing', 'in_progress', 'in-progress'].includes(status)) {
                campaignRefundPulses += chargedPulsesPerCall;
              }
            });

            const isOriginal = String(campId) === String(broadcast.provider_campaign_id);
            const apiTotal = Number(resultData.total || resultData.broadcast?.total || resultData.broadcast?.total_numbers || resultData.broadcast?.recipient_count || resultData.data?.total || resultData.stats?.total || 0);

            let campaignTotalSent = 0;
            if (apiTotal > campaignLogs.length) {
              campaignTotalSent = apiTotal;
            } else if (isOriginal) {
              campaignTotalSent = Math.max(campaignLogs.length, totalSentOriginal);
            } else {
              campaignTotalSent = campaignLogs.length;
            }

            if (isOriginal && campaignTotalSent > totalSentOriginal) {
              campaignTotalSent = totalSentOriginal;
            }

            const isFinished = ['completed', 'done', 'success', 'complete', 'finished', 'failed', 'error', 'cancelled'].includes(String(broadcast.status || '').toLowerCase());
            if (isFinished) {
              const droppedCalls = Math.max(0, campaignTotalSent - campaignLogs.length);
              campaignRefundPulses += (droppedCalls * chargedPulsesPerCall);
            }

            const maxPossibleRefundPulses = campaignTotalSent * chargedPulsesPerCall;
            if (campaignRefundPulses > maxPossibleRefundPulses) {
              campaignRefundPulses = maxPossibleRefundPulses;
            }

            console.log(`Campaign ${campId}: Total sent: ${campaignTotalSent}, Logs: ${campaignLogs.length}, Refund pulses: ${campaignRefundPulses}`);
            totalOverallRefundPulses += campaignRefundPulses;

          } catch (campErr: any) {
            anyCampaignFetchFailed = true;
            if (campErr.message?.includes('Awaj Gateway Timeout')) {
              throw campErr;
            }
            console.error(`Error calculating refund for campaign ${campId}:`, campErr);
          }
        }

        if (!anyLogsFound) {
          return res.status(200).json({ 
            success: true, 
            message: 'No call logs found yet. Please wait until broadcast is fully completed.',
            refund_amount: 0
          });
        }

        const calculatedRefund = Number((totalOverallRefundPulses * costPerPulse).toFixed(2));

        // IF prevRefund is higher than calculatedRefund, perform auto-correction (deduct excess)
        // ONLY run when ALL campaign fetches succeeded; a failed campaign fetch makes calculatedRefund artificially low
        if (anyCampaignFetchFailed && prevRefund > (calculatedRefund + 0.01)) {
          console.warn(`Skipping CORRECT_VOICE auto-correction for broadcast ${broadcast.id} because at least one campaign fetch failed.`);
          return res.status(200).json({
            success: true,
            partial_fetch: true,
            refund_amount: prevRefund,
            actual_cost: Number((estimatedCostOriginal - prevRefund).toFixed(2)),
            message: 'Skipped refund auto-correction due to incomplete campaign log fetch.'
          });
        }

        if (!anyCampaignFetchFailed && prevRefund > (calculatedRefund + 0.01)) {
          const excessRefund = Number((prevRefund - calculatedRefund).toFixed(2));
          if (excessRefund > 0) {
            const { data: inst } = await supabase
              .from('institutions')
              .select('balance')
              .eq('id', institutionId)
              .single();

            if (inst) {
              const currentBal = Number(inst.balance || 0);
              const newBal = Math.max(0, Number((currentBal - excessRefund).toFixed(2)));
              await supabase.from('institutions').update({ balance: newBal }).eq('id', institutionId);

              await supabase.from('transactions').insert({
                institution_id: institutionId,
                amount: excessRefund,
                transaction_id: `CORRECT_VOICE_${broadcast.id.slice(0, 8)}_${Date.now()}`,
                sender_phone: 'SYSTEM',
                description: `Voice refund auto-correction: Deducted ${excessRefund} ৳ excess refund`,
                type: 'debit',
                status: 'approved',
                module: 'voice'
              });
            }

            await supabase.from('voice_broadcasts').update({
              refunded_amount: calculatedRefund,
              is_refunded: calculatedRefund >= (estimatedCostOriginal - 0.01)
            }).eq('id', broadcast.id);

            return res.status(200).json({
              success: true,
              corrected: true,
              refund_amount: calculatedRefund,
              actual_cost: Number((estimatedCostOriginal - calculatedRefund).toFixed(2)),
              message: `Corrected excess refund from ${prevRefund} ৳ to ${calculatedRefund} ৳`
            });
          }
        }

        // IF prevRefund is equal to calculatedRefund (or within 0.01 range), treat as already fully refunded
        if (!anyCampaignFetchFailed && Math.abs(prevRefund - calculatedRefund) <= 0.01) {
          await supabase.from('voice_broadcasts').update({
            is_refunded: true
          }).eq('id', broadcast.id);

          return res.status(200).json({
            success: true,
            already_refunded: true,
            refund_amount: prevRefund,
            actual_cost: Number((estimatedCostOriginal - prevRefund).toFixed(2)),
            message: `Sufficiently refunded (${prevRefund} ৳ credited previously)`
          });
        }

        // IF calculatedRefund is GREATER than prevRefund, process additional refund
        if (calculatedRefund > (prevRefund + 0.01)) {
          const additionalRefund = Number((calculatedRefund - prevRefund).toFixed(2));
          
          try {
            const { error: rpcErr } = await supabase.rpc('add_balance', {
              p_institution_id: institutionId,
              p_amount: additionalRefund
            });
            if (rpcErr) throw rpcErr;
          } catch (err) {
            const { data: inst } = await supabase.from('institutions').select('balance').eq('id', institutionId).single();
            if (inst) {
              const newBal = Number((Number(inst.balance || 0) + additionalRefund).toFixed(2));
              await supabase.from('institutions').update({ balance: newBal }).eq('id', institutionId);
            }
          }

          await supabase.from('transactions').insert({
            institution_id: institutionId,
            amount: additionalRefund,
            transaction_id: `ADD_REFUND_${targetCampaignId}_${Date.now()}`,
            sender_phone: 'SYSTEM',
            description: `Voice refund adjustment: Credited ${additionalRefund} ৳ additional refund`,
            type: 'credit',
            status: 'approved',
            module: 'voice'
          });

          await supabase.from('voice_broadcasts').update({
            refunded_amount: calculatedRefund,
            is_refunded: calculatedRefund >= (estimatedCostOriginal - 0.01)
          }).eq('id', broadcast.id);

          return res.status(200).json({
            success: true,
            updated: true,
            refund_amount: calculatedRefund,
            actual_cost: Number((estimatedCostOriginal - calculatedRefund).toFixed(2)),
            message: `Updated refund to ${calculatedRefund} ৳`
          });
        }

        // Check if transaction already exists for this campaign
        const refundTxId = `REFUND_CAMP_${targetCampaignId}`;
        const { data: existingRefund } = await supabase
          .from('transactions')
          .select('id')
          .eq('transaction_id', refundTxId)
          .maybeSingle();

        if (existingRefund) {
          return res.status(200).json({ 
            success: true, 
            already_refunded: true, 
            message: 'Refund already processed for this campaign', 
            refund_amount: prevRefund,
            actual_cost: Number((estimatedCostOriginal - prevRefund).toFixed(2))
          });
        }

        // Maximum refund can NEVER exceed the remaining charged amount for this broadcast
        const maxRefundAllowed = Math.max(0, Number((estimatedCostOriginal - prevRefund).toFixed(2)));

        if (maxRefundAllowed <= 0 || broadcast.is_refunded) {
          return res.status(200).json({ 
            success: true, 
            already_refunded: true, 
            message: 'Refund already processed for this campaign', 
            refund_amount: 0 
          });
        }

        const refundAmount = Number(Math.min(calculatedRefund, maxRefundAllowed).toFixed(2));

        if (refundAmount <= 0) {
          return res.status(200).json({ 
            success: true, 
            message: 'No unreceived calls or pulse refunds detected.', 
            refund_amount: 0
          });
        }

        const txData: any = {
          id: deterministicId,
          institution_id: institutionId,
          amount: refundAmount,
          transaction_id: refundTxId,
          sender_phone: 'SYSTEM',
          description: `Refund for ${totalOverallRefundPulses} unreceived calls / unused pulses (Voice Broadcast)`,
          type: 'credit',
          status: 'approved',
          module: 'voice',
          sms_count: 0
        };

        const { error: txError } = await supabase.from('transactions').insert(txData);

        if (txError) {
          if (txError.message?.toLowerCase().includes('duplicate') || txError.code === '23505') {
            return res.status(200).json({ success: true, already_refunded: true, message: 'Refund already processed for this campaign' });
          }
          throw txError;
        }

        const { error: addBalanceErr } = await supabase.rpc('add_balance', {
          p_institution_id: institutionId,
          p_amount: refundAmount
        });

        if (addBalanceErr) {
           const currentBalance = Number(institution.balance || 0);
           const newBalance = Number((currentBalance + refundAmount).toFixed(2));
           await supabase.from('institutions').update({ balance: newBalance }).eq('id', institutionId);
        }

        const newRefundTotal = Number((prevRefund + refundAmount).toFixed(2));
        const isFullyRefunded = newRefundTotal >= (estimatedCostOriginal - 0.01);
        await supabase.from('voice_broadcasts').update({
          refunded_amount: newRefundTotal,
          is_refunded: isFullyRefunded
        }).eq('id', broadcast.id);

        return res.status(200).json({ 
          success: true, 
          refunded_calls: totalOverallRefundPulses,
          refunded_pulses: totalOverallRefundPulses,
          refund_amount: refundAmount,
          message: `Successfully refunded ${refundAmount} ৳` 
        });
      } catch (error: any) {
        if (error.message?.includes('Awaj Gateway Timeout') || error.message?.includes('aborted') || error.name === 'AbortError') {
          return res.status(504).json({
            success: false,
            error: 'ভয়েস গেটওয়ে সার্ভার সাড়া দিতে দেরি করছে (Timeout)। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন। কোনো ব্যালেন্স কাটা হয়নি।',
            details: error.message
          });
        }
        console.error('Voice Refund Error:', error);
        return res.status(500).json({ error: error.message });
      }
    }

    // WEBHOOK
    if (action === 'webhook') {
      if (req.method === 'POST') {
        console.log('Received webhook:', req.body);
        return res.status(200).json({ received: true });
      }
    }

    console.log(`Awaj API: Action not found or not matched: "${action}" (Path: ${req.url})`);
    return res.status(404).json({ error: `Action not found: ${action}` });
  } catch (error: any) {
    if (error.message?.includes('Awaj Gateway Timeout') || error.message?.includes('aborted') || error.name === 'AbortError') {
      return res.status(504).json({
        success: false,
        error: 'ভয়েস গেটওয়ে সার্ভার সাড়া দিতে দেরি করছে (Timeout)। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন। কোনো ব্যালেন্স কাটা হয়নি।',
        details: error.message
      });
    }
    console.error(`Awaj API error (${action}):`, error);
    res.status(500).json({ error: error.message });
  }
}
