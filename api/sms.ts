import type { VercelRequest, VercelResponse } from '@vercel/node';
import https from 'https';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';

export interface SmsProviderResult {
  success: boolean;
  provider: 'reve' | 'automas';
  recipient: string;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
}

// Simple in-memory cache to prevent double sending due to network retries
const requestCache = new Map<string, number>();

async function httpsGet(url: string, agent: https.Agent, timeoutMs = 15000): Promise<{ ok: boolean; text: string }> {
  return new Promise((resolve) => {
    try {
      const req = https.get(url, { agent }, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          resolve({ ok: res.statusCode ? res.statusCode < 400 : false, text: data });
        });
      });

      req.on('error', (err) => {
        resolve({ ok: false, text: err.message });
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy();
        resolve({ ok: false, text: 'Gateway Timeout' });
      });
    } catch (err: any) {
      resolve({ ok: false, text: err.message });
    }
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const normalizeDigits = (val: unknown): string => {
  const bnMap: Record<string, string> = {
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9'
  };
  return String(val ?? '').replace(/[০-৯]/g, ch => bnMap[ch] || ch);
};

const ALLOWED_LEGACY_SMS_HOSTS = new Set([
  'smpp.revesms.com',
  'api.automas.com.bd'
]);

function isAllowedLegacySmsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_LEGACY_SMS_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

interface SmsAuthContext {
  ok: boolean;
  status: number;
  error?: string;
  userId?: string;
  isSuperOrManager?: boolean;
}

async function verifySmsBearerAccess(
  req: VercelRequest,
  supabase: any,
  targetInstId?: string | null,
  requireAdminOnly = false
): Promise<SmsAuthContext> {
  const authHeader = String(req.headers.authorization || '').trim();
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || token === 'undefined' || token === 'null') {
    return { ok: false, status: 401, error: 'Unauthorized: Missing access token' };
  }

  try {
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) {
      return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired token' };
    }

    const userEmail = (user.email || '').trim().toLowerCase();
    const superAdminEmails = [
      'kmibrahim@gmail.com',
      'thedevomix@gmail.com',
      'ibrahimkhan269596@gmail.com',
      'admin@deenora.com'
    ];

    const [{ data: profile }, { data: callerInst }, { data: callerTeacher }] = await Promise.all([
      supabase.from('profiles').select('role, institution_id').eq('id', user.id).maybeSingle(),
      supabase.from('institutions').select('id, is_super_admin').eq('id', user.id).maybeSingle(),
      supabase.from('teachers').select('id, institution_id').eq('id', user.id).maybeSingle()
    ]);

    const role = String(profile?.role || user.app_metadata?.role || '').toLowerCase();
    const isSuperOrManager =
      superAdminEmails.includes(userEmail) ||
      Boolean(callerInst?.is_super_admin) ||
      role === 'super_admin' ||
      role === 'manager';

    if (isSuperOrManager) {
      return { ok: true, status: 200, userId: user.id, isSuperOrManager: true };
    }

    if (requireAdminOnly) {
      return { ok: false, status: 403, error: 'Forbidden: Super Admin or Manager access required' };
    }

    if (!targetInstId || !UUID_RE.test(targetInstId)) {
      return { ok: false, status: 403, error: 'Forbidden: Valid institutionId is required' };
    }

    const callerInstIds = new Set<string>(
      [user.id, profile?.institution_id, callerTeacher?.institution_id].filter(Boolean) as string[]
    );
    if (callerInstIds.has(targetInstId)) {
      return { ok: true, status: 200, userId: user.id, isSuperOrManager: false };
    }

    // Allow parent institution admin to access child branches
    const { data: inst } = await supabase
      .from('institutions')
      .select('config_json')
      .eq('id', targetInstId)
      .maybeSingle();

    let cfg: any = inst?.config_json || {};
    if (typeof cfg === 'string') {
      try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
    }
    if (cfg?.parent_institution_id && callerInstIds.has(cfg.parent_institution_id)) {
      return { ok: true, status: 200, userId: user.id, isSuperOrManager: false };
    }

    return { ok: false, status: 403, error: 'Forbidden: Cross-institution access denied' };
  } catch {
    return { ok: false, status: 401, error: 'Unauthorized: Failed to verify token' };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { action, smsType = 'unknown', institutionId, messages, apiUrl, apiUrls } = req.body;

    // Use standard TLS verification with keep-alive pooling
    const agent = new https.Agent({
      keepAlive: true
    });

    // 0. Check for get_history request (Strictly isolated per institution/branch)
    if (action === 'get_history') {
      const targetInstId = String(institutionId || req.body.institutionId || req.query.institutionId || '').trim();
      if (!targetInstId || !UUID_RE.test(targetInstId)) {
        return res.status(400).json({ error: 'Valid institutionId is required' });
      }

      const supabase = getSupabaseAdmin();
      if (!supabase) {
        return res.status(500).json({ error: 'Supabase admin not available' });
      }

      const authCheck = await verifySmsBearerAccess(req, supabase, targetInstId);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const [{ data: smsLogs, error: logErr }, { data: students }, { data: classes }, { data: teachers }] = await Promise.all([
        supabase
          .from('sms_logs')
          .select('*')
          .eq('institution_id', targetInstId)
          .order('created_at', { ascending: false })
          .limit(400),
        supabase
          .from('students')
          .select('student_name, roll, guardian_phone, guardian_phone_2, class_id')
          .eq('institution_id', targetInstId),
        supabase
          .from('classes')
          .select('id, class_name')
          .eq('institution_id', targetInstId),
        supabase
          .from('teachers')
          .select('name:teacher_name, phone:mobile, teacher_name, mobile')
          .eq('institution_id', targetInstId)
      ]);

      if (logErr) {
        console.error('Error fetching sms_logs in API:', logErr);
        return res.status(500).json({ error: logErr.message });
      }

      return res.status(200).json({
        success: true,
        smsLogs: smsLogs || [],
        students: students || [],
        classes: classes || [],
        teachers: teachers || []
      });
    }

    // 0.00 Live Master Gateway Balances (REVE SMS + Automas) — Strictly Super Admin / Manager
    if (action === 'get_gateway_balances') {
      const supabase = getSupabaseAdmin();
      if (!supabase) {
        return res.status(500).json({ success: false, error: 'Supabase admin not available' });
      }

      const auth = await verifySmsBearerAccess(req, supabase, null, true);
      if (!auth.ok) {
        return res.status(auth.status).json({ success: false, error: auth.error });
      }

      const { data: sysData, error: sysErr } = await supabase
        .from('system_settings')
        .select('reve_client_id, automas_api_key')
        .eq('id', '00000000-0000-0000-0000-000000000001')
        .maybeSingle();

      if (sysErr) {
        console.warn('Error fetching system_settings for gateway balances:', sysErr.message);
      }

      const reveClientId = String(sysData?.reve_client_id || process.env.REVE_CLIENT_ID || '').trim();
      const automasApiKey = String(sysData?.automas_api_key || process.env.AUTOMAS_API_KEY || '').trim();

      const stripHtmlAndTrim = (raw: string): string =>
        String(raw || '')
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

      const parseNumericCandidate = (value: unknown): number | null => {
        if (typeof value === 'number') {
          return Number.isFinite(value) ? value : null;
        }
        if (typeof value !== 'string') return null;
        const cleaned = value.trim();
        if (!cleaned) return null;
        // Direct numeric string (optionally with currency prefix/suffix like BDT, TK, ৳)
        const directMatch = cleaned.match(/^(?:(?:BDT|TK|TAKA|৳)\s*)?(-?\d+(?:,\d+)*(?:\.\d+)?)(?:\s*(?:BDT|TK|TAKA|৳))?$/i);
        if (directMatch) {
          const parsed = parseFloat(directMatch[1].replace(/,/g, ''));
          return Number.isFinite(parsed) ? parsed : null;
        }
        // Explicit "Balance: 1234.50" or "Current Balance is 1234.50" pattern
        const labeledMatch = cleaned.match(/balance\s*(?:is\s*)?[:=\-]?\s*(?:(?:BDT|TK|TAKA|৳)\s*)?(-?\d+(?:,\d+)*(?:\.\d+)?)/i);
        if (labeledMatch) {
          const parsed = parseFloat(labeledMatch[1].replace(/,/g, ''));
          return Number.isFinite(parsed) ? parsed : null;
        }
        return null;
      };

      const parseBalanceFromBody = (rawText: string, provider: 'automas' | 'reve'): { balance: number | null; cleanRaw: string; errorHint?: string } => {
        const trimmed = String(rawText || '').trim();
        const cleanRaw = stripHtmlAndTrim(trimmed).slice(0, 120);
        if (!trimmed) {
          return { balance: null, cleanRaw, errorHint: 'Empty gateway response' };
        }

        try {
          const parsedJson = JSON.parse(trimmed);
          if (parsedJson && typeof parsedJson === 'object') {
            if (parsedJson.error && typeof parsedJson.error === 'string') {
              return { balance: null, cleanRaw, errorHint: parsedJson.error.slice(0, 100) };
            }
            const candidates = provider === 'automas'
              ? [parsedJson.response, parsedJson.balance, parsedJson.Balance, parsedJson.data?.balance, parsedJson.data, parsedJson.credit]
              : [parsedJson.Balance, parsedJson.balance, parsedJson.currentBalance, parsedJson.data?.balance, parsedJson.response, parsedJson.data];

            for (const cand of candidates) {
              const num = parseNumericCandidate(cand);
              if (num !== null) {
                return { balance: num, cleanRaw: String(cand).trim().slice(0, 120) };
              }
            }
            const fallbackMsg = parsedJson.message || parsedJson.Text || parsedJson.response || parsedJson.status;
            if (fallbackMsg) {
              return { balance: null, cleanRaw, errorHint: String(fallbackMsg).slice(0, 100) };
            }
          } else {
            const num = parseNumericCandidate(parsedJson);
            if (num !== null) {
              return { balance: num, cleanRaw: String(parsedJson).trim().slice(0, 120) };
            }
          }
        } catch {
          // Not JSON — fall through to plain text / HTML extraction
        }

        const directOrLabeled = parseNumericCandidate(cleanRaw);
        if (directOrLabeled !== null) {
          return { balance: directOrLabeled, cleanRaw };
        }

        // Reject common error pages before trying loose numeric extraction
        const lower = cleanRaw.toLowerCase();
        if (/(invalid|unauthoriz|forbidden|not found|error|exception|failed|bad gateway|service unavailable|denied)/i.test(lower)) {
          return { balance: null, cleanRaw, errorHint: cleanRaw.slice(0, 90) || 'Gateway returned an error' };
        }

        return { balance: null, cleanRaw, errorHint: 'Unable to parse balance response' };
      };

      const fetchAutomasBalance = async (): Promise<{ ok: boolean; balance: number | null; raw?: string; error: string | null }> => {
        if (!automasApiKey) {
          return { ok: false, balance: null, error: 'Automas API key not configured' };
        }
        try {
          const url = `https://api.automas.com.bd/getbalancev3?apikey=${encodeURIComponent(automasApiKey)}`;
          const response = await fetch(url, {
            method: 'GET',
            signal: AbortSignal.timeout(8000)
          });
          const bodyText = await response.text();
          if (!response.ok) {
            return { ok: false, balance: null, error: `Automas HTTP ${response.status}` };
          }
          const parsed = parseBalanceFromBody(bodyText, 'automas');
          if (parsed.balance === null) {
            return { ok: false, balance: null, raw: parsed.cleanRaw, error: parsed.errorHint || 'Invalid Automas balance response' };
          }
          return { ok: true, balance: parsed.balance, raw: parsed.cleanRaw, error: null };
        } catch (err: any) {
          const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
          return { ok: false, balance: null, error: isTimeout ? 'Automas request timed out' : 'Automas gateway unreachable' };
        }
      };

      const fetchReveBalance = async (): Promise<{ ok: boolean; balance: number | null; raw?: string; error: string | null }> => {
        if (!reveClientId) {
          return { ok: false, balance: null, error: 'REVE Client ID not configured' };
        }

        const encodedClient = encodeURIComponent(reveClientId);
        const endpoints = [
          `https://smpp.revesms.com/sms/smsConfiguration/smsClientBalance.jsp?client=${encodedClient}`,
          `http://smpp.revesms.com/sms/smsConfiguration/smsClientBalance.jsp?client=${encodedClient}`,
          `http://103.177.125.106/portal/sms/smsConfiguration/smsClientBalance.jsp?client=${encodedClient}`
        ];

        let lastError = 'REVE gateway unreachable';

        for (const endpoint of endpoints) {
          try {
            const response = await fetch(endpoint, {
              method: 'GET',
              signal: AbortSignal.timeout(8000)
            });
            const bodyText = await response.text();
            if (response.ok) {
              const parsed = parseBalanceFromBody(bodyText, 'reve');
              if (parsed.balance !== null) {
                return { ok: true, balance: parsed.balance, raw: parsed.cleanRaw, error: null };
              }
              lastError = parsed.errorHint || 'Invalid REVE balance response';
            } else {
              lastError = `REVE HTTP ${response.status}`;
            }
          } catch (err: any) {
            const errCode = String(err?.cause?.code || err?.code || '');
            const errMsg = String(err?.cause?.message || err?.message || '');
            const isTlsCertErr =
              endpoint.startsWith('https://') &&
              /(CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME|DEPTH_ZERO|ALPN)/i.test(`${errCode} ${errMsg}`);

            if (isTlsCertErr) {
              // Retry official HTTPS endpoint with relaxed TLS agent only when the provider's HTTPS certificate fails verification
              const tlsFallbackAgent = new https.Agent({ rejectUnauthorized: false });
              const fallbackRes = await httpsGet(endpoint, tlsFallbackAgent, 8000);
              if (fallbackRes.ok) {
                const parsed = parseBalanceFromBody(fallbackRes.text, 'reve');
                if (parsed.balance !== null) {
                  return { ok: true, balance: parsed.balance, raw: parsed.cleanRaw, error: null };
                }
                lastError = parsed.errorHint || 'Invalid REVE balance response';
              } else {
                lastError = fallbackRes.text === 'Gateway Timeout' ? 'REVE request timed out' : 'REVE HTTPS fallback failed';
              }
            } else {
              const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
              lastError = isTimeout ? 'REVE request timed out' : 'REVE gateway unreachable';
            }
          }
        }

        return { ok: false, balance: null, error: lastError };
      };

      const [reveResult, automasResult] = await Promise.all([
        fetchReveBalance(),
        fetchAutomasBalance()
      ]);

      return res.status(200).json({
        success: true,
        reve: reveResult,
        automas: automasResult,
        checked_at: new Date().toISOString()
      });
    }

    // 0.01 Persist SMS logs via service-role so Branch accounts & Teachers never fail client RLS
    if (action === 'save_sms_logs') {
      const targetInstId = String(institutionId || '').trim();
      const rawLogs = Array.isArray(req.body.logs) ? req.body.logs : [];
      if (!targetInstId || !UUID_RE.test(targetInstId)) {
        return res.status(400).json({ error: 'Valid institutionId is required' });
      }
      if (rawLogs.length === 0) {
        return res.status(200).json({ success: true, inserted: 0 });
      }
      if (rawLogs.length > 200) {
        return res.status(400).json({ error: 'Too many logs in single batch' });
      }

      const supabase = getSupabaseAdmin();
      if (!supabase) {
        return res.status(500).json({ error: 'Supabase admin not available' });
      }

      const authCheck = await verifySmsBearerAccess(req, supabase, targetInstId);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const { data: instExists } = await supabase
        .from('institutions')
        .select('id')
        .eq('id', targetInstId)
        .maybeSingle();

      if (!instExists) {
        return res.status(404).json({ error: 'Institution not found' });
      }

      const sanitizedLogs = rawLogs.map((l: any) => ({
        institution_id: targetInstId,
        recipient: String(l?.recipient || 'Unknown').slice(0, 50),
        message: String(l?.message || '').slice(0, 2000),
        parts: Math.max(1, Math.min(20, Number(l?.parts) || 1)),
        status: ['sent', 'delivered', 'failed', 'pending', 'rejected'].includes(String(l?.status))
          ? String(l.status)
          : 'sent',
        sms_type: String(l?.sms_type || 'non_masking').slice(0, 30),
        provider: String(l?.provider || 'reve').slice(0, 30),
        provider_message_id: l?.provider_message_id ? String(l.provider_message_id).slice(0, 120) : null,
        provider_error: l?.provider_error ? String(l.provider_error).slice(0, 500) : null,
      }));

      const { error: insertErr } = await supabase.from('sms_logs').insert(sanitizedLogs);
      if (insertErr) {
        console.error('Error inserting sms_logs in API:', insertErr);
        return res.status(500).json({ error: insertErr.message });
      }

      return res.status(200).json({ success: true, inserted: sanitizedLogs.length });
    }

    // 0.02 Refund SMS balance safely for Branch accounts when dispatch fails
    if (action === 'refund_sms_balance') {
      const targetInstId = String(institutionId || '').trim();
      const amount = Math.floor(Number(req.body.amount) || 0);
      if (!targetInstId || !UUID_RE.test(targetInstId) || amount <= 0 || amount > 500) {
        return res.status(400).json({ error: 'Invalid refund parameters' });
      }

      const supabase = getSupabaseAdmin();
      if (!supabase) {
        return res.status(500).json({ error: 'Supabase admin not available' });
      }

      const authCheck = await verifySmsBearerAccess(req, supabase, targetInstId);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const { data: instData, error: fetchErr } = await supabase
        .from('institutions')
        .select('sms_balance')
        .eq('id', targetInstId)
        .maybeSingle();

      if (fetchErr || !instData) {
        return res.status(404).json({ error: 'Institution not found' });
      }

      const newBalance = (Number(instData.sms_balance) || 0) + amount;
      const { error: updErr } = await supabase
        .from('institutions')
        .update({ sms_balance: newBalance })
        .eq('id', targetInstId);

      if (updErr) {
        return res.status(500).json({ error: updErr.message });
      }

      return res.status(200).json({ success: true, sms_balance: newBalance });
    }

    const resolveSystemGlobalInstId = async (supabaseClient: any): Promise<string | null> => {
      try {
        const { data } = await supabaseClient
          .from('institutions')
          .select('id')
          .eq('name', 'SYSTEM_GLOBAL_INTERNAL')
          .limit(1);
        return data?.[0]?.id || null;
      } catch {
        return null;
      }
    };

    const fetchGlobalSmsTemplatesSafe = async (supabaseClient: any, sysId: string | null): Promise<any[]> => {
      try {
        let query = supabaseClient.from('sms_templates').select('*');
        if (sysId) {
          query = query.or(`institution_id.is.null,institution_id.eq.${sysId}`);
        } else {
          query = query.is('institution_id', null);
        }
        const { data, error } = await query.order('created_at', { ascending: false });
        if (error) {
          console.warn('Optional global sms_templates fetch warning:', error.message);
          return [];
        }
        return (data || []).map((row: any) => ({ ...row, is_global: true }));
      } catch (err: any) {
        console.warn('Global sms_templates fetch skipped:', err?.message);
        return [];
      }
    };

    // 0.1 Check for get_templates request (Returns custom institution templates + global DB templates)
    if (action === 'get_templates') {
      const globalOnly = Boolean(req.body.globalOnly);
      const targetInstId = String(institutionId || req.body.institutionId || req.query.institutionId || '').trim();

      const supabase = getSupabaseAdmin();
      if (!supabase) return res.status(500).json({ error: 'Supabase admin not available' });

      if (globalOnly) {
        const authCheck = await verifySmsBearerAccess(req, supabase, null, true);
        if (!authCheck.ok) return res.status(authCheck.status).json({ error: authCheck.error });

        const sysId = await resolveSystemGlobalInstId(supabase);
        const globalTemplates = await fetchGlobalSmsTemplatesSafe(supabase, sysId);
        return res.status(200).json({ success: true, templates: [], globalTemplates });
      }

      if (!targetInstId || !UUID_RE.test(targetInstId)) {
        return res.status(400).json({ error: 'Valid institutionId is required' });
      }

      const authCheck = await verifySmsBearerAccess(req, supabase, targetInstId);
      if (!authCheck.ok) return res.status(authCheck.status).json({ error: authCheck.error });

      const sysId = await resolveSystemGlobalInstId(supabase);
      const [customRes, globalTemplates] = await Promise.all([
        supabase
          .from('sms_templates')
          .select('*')
          .eq('institution_id', targetInstId)
          .order('created_at', { ascending: false }),
        fetchGlobalSmsTemplatesSafe(supabase, sysId)
      ]);

      if (customRes.error) return res.status(500).json({ error: customRes.error.message });
      return res.status(200).json({
        success: true,
        templates: customRes.data || [],
        globalTemplates
      });
    }

    // 0.2 Check for save_template request (Supports institution custom templates + Super Admin/Manager global templates)
    if (action === 'save_template') {
      const { targetInstitutionId, id, title, body, systemEvent, is_global } = req.body;
      const isGlobalReq = Boolean(is_global) || targetInstitutionId === null || targetInstitutionId === 'global';
      const cleanTitle = String(title || '').trim().slice(0, 160);
      const cleanBody = String(body || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').slice(0, 8000);

      if (!cleanTitle || !cleanBody.trim()) {
        return res.status(400).json({ error: 'title and body are required' });
      }

      const supabase = getSupabaseAdmin();
      if (!supabase) return res.status(500).json({ error: 'Supabase admin not available' });

      const sysId = await resolveSystemGlobalInstId(supabase);

      if (isGlobalReq) {
        const authCheck = await verifySmsBearerAccess(req, supabase, null, true);
        if (!authCheck.ok) return res.status(authCheck.status).json({ error: authCheck.error });

        let resultData: any = null;
        if (id && UUID_RE.test(String(id))) {
          const { data: existingTpl } = await supabase
            .from('sms_templates')
            .select('id, institution_id')
            .eq('id', id)
            .maybeSingle();

          if (!existingTpl) return res.status(404).json({ error: 'Global template not found' });
          const isExistingGlobal = existingTpl.institution_id === null || (Boolean(sysId) && existingTpl.institution_id === sysId);
          if (!isExistingGlobal) {
            return res.status(403).json({ error: 'Forbidden: Target template is not a global template' });
          }

          const { data, error } = await supabase
            .from('sms_templates')
            .update({ title: cleanTitle, body: cleanBody })
            .eq('id', id)
            .select()
            .single();
          if (error) return res.status(500).json({ error: error.message });
          resultData = data;
        } else {
          // Try inserting with institution_id = null first; fallback to SYSTEM_GLOBAL_INTERNAL if schema enforces NOT NULL
          const { data, error } = await supabase
            .from('sms_templates')
            .insert({
              institution_id: null,
              title: cleanTitle,
              body: cleanBody
            })
            .select()
            .single();

          if (error) {
            const isNotNullErr =
              error.code === '23502' ||
              String(error.message || '').toLowerCase().includes('null value in column "institution_id"');
            if (isNotNullErr && sysId) {
              const fallbackRes = await supabase
                .from('sms_templates')
                .insert({
                  institution_id: sysId,
                  title: cleanTitle,
                  body: cleanBody
                })
                .select()
                .single();
              if (fallbackRes.error) return res.status(500).json({ error: fallbackRes.error.message });
              resultData = fallbackRes.data;
            } else {
              return res.status(500).json({ error: error.message });
            }
          } else {
            resultData = data;
          }
        }

        return res.status(200).json({
          success: true,
          message: 'গ্লোবাল টেমপ্লেট সফলভাবে সেভ হয়েছে!',
          template: { ...resultData, is_global: true }
        });
      }

      const cleanInstId = String(targetInstitutionId || '').trim();
      if (!cleanInstId || !UUID_RE.test(cleanInstId)) {
        return res.status(400).json({ error: 'Valid targetInstitutionId is required' });
      }

      const authCheck = await verifySmsBearerAccess(req, supabase, cleanInstId);
      if (!authCheck.ok) return res.status(authCheck.status).json({ error: authCheck.error });

      let resultData = null;
      if (id) {
        const { data: existingTpl } = await supabase
          .from('sms_templates')
          .select('id, institution_id')
          .eq('id', id)
          .maybeSingle();
        if (!existingTpl) return res.status(404).json({ error: 'Template not found' });

        const isExistingGlobal = existingTpl.institution_id === null || (Boolean(sysId) && existingTpl.institution_id === sysId);
        if (isExistingGlobal && !authCheck.isSuperOrManager) {
          return res.status(403).json({ error: 'Forbidden: Only Super Admin or Manager can modify global templates' });
        }
        if (existingTpl.institution_id !== cleanInstId && !authCheck.isSuperOrManager) {
          return res.status(403).json({ error: 'Forbidden: Template belongs to another institution' });
        }

        const { data, error } = await supabase
          .from('sms_templates')
          .update({ title: cleanTitle, body: cleanBody })
          .eq('id', id)
          .eq('institution_id', existingTpl.institution_id)
          .select()
          .single();
        if (error) return res.status(500).json({ error: error.message });
        resultData = data;
      } else {
        const { data, error } = await supabase
          .from('sms_templates')
          .insert({
            institution_id: cleanInstId,
            title: cleanTitle,
            body: cleanBody
          })
          .select()
          .single();
        if (error) return res.status(500).json({ error: error.message });
        resultData = data;
      }

      if (systemEvent) {
        const { data: instData } = await supabase
          .from('institutions')
          .select('config_json')
          .eq('id', cleanInstId)
          .maybeSingle();

        if (instData) {
          const updatedConfig = {
            ...(instData.config_json || {}),
            features: {
              ...((instData.config_json as any)?.features || {}),
              sms_templates: {
                ...((instData.config_json as any)?.features?.sms_templates || {}),
                [systemEvent]: cleanBody
              }
            }
          };
          await supabase.from('institutions').update({ config_json: updatedConfig }).eq('id', cleanInstId);
        }
      }

      return res.status(200).json({ success: true, message: 'টেমপ্লেট সফলভাবে সেভ হয়েছে!', template: resultData });
    }

    // 0.3 Check for delete_template request (Strictly blocks non-super-admins from deleting global templates)
    if (action === 'delete_template') {
      const { id } = req.body;
      if (!id) return res.status(400).json({ error: 'id is required' });

      const supabase = getSupabaseAdmin();
      if (!supabase) return res.status(500).json({ error: 'Supabase admin not available' });

      const { data: existingTpl } = await supabase
        .from('sms_templates')
        .select('id, institution_id')
        .eq('id', id)
        .maybeSingle();
      if (!existingTpl) return res.status(404).json({ error: 'Template not found' });

      const sysId = await resolveSystemGlobalInstId(supabase);
      const isGlobalRow = existingTpl.institution_id === null || (Boolean(sysId) && existingTpl.institution_id === sysId);

      const authCheck = isGlobalRow
        ? await verifySmsBearerAccess(req, supabase, null, true)
        : await verifySmsBearerAccess(req, supabase, existingTpl.institution_id);
      if (!authCheck.ok) return res.status(authCheck.status).json({ error: authCheck.error });

      const { error } = await supabase.from('sms_templates').delete().eq('id', id);
      if (error) return res.status(500).json({ error: error.message });

      return res.status(200).json({ success: true, message: 'টেমপ্লেট মোছা হয়েছে!' });
    }

    // 1. Check if this is a Routed Dispatch Request
    if (action === 'send_routed_sms' || (Array.isArray(messages) && messages.length > 0)) {
      const supabase = getSupabaseAdmin();
      if (!supabase) return res.status(500).json({ error: 'Supabase admin not available' });

      const cleanInstId = institutionId ? String(institutionId).trim() : null;
      const authCheck = await verifySmsBearerAccess(req, supabase, cleanInstId, !cleanInstId);
      if (!authCheck.ok) return res.status(authCheck.status).json({ error: authCheck.error });

      // Fetch global system settings & institution overrides from Supabase (no hardcoded credentials)
      const defaults = { 
        reve_api_key: process.env.REVE_API_KEY || '', 
        reve_secret_key: process.env.REVE_SECRET_KEY || '', 
        reve_caller_id: process.env.REVE_CALLER_ID || '1234',
        reve_client_id: process.env.REVE_CLIENT_ID || 'DEENORA',
        reve_non_masking_id: '',
        automas_api_key: process.env.AUTOMAS_API_KEY || '',
        automas_masking_sender_id: '',
        automas_non_masking_sender_id: process.env.AUTOMAS_NON_MASKING_SENDER_ID || '',
        sms_provider_config: {
          reve: { masking_enabled: true, non_masking_enabled: true },
          automas: { masking_enabled: false, non_masking_enabled: true },
          primary: { masking: 'reve', non_masking: 'automas' },
          masking_rate: 0.55,
          non_masking_rate: 0.35
        }
      };

      let sysSettings: any = { ...defaults };
      let instSettings: any = {};

      try {
        const supabase = getSupabaseAdmin();
        if (supabase) {
          const { data: sysData, error: sysErr } = await supabase
            .from('system_settings')
            .select('*')
            .eq('id', '00000000-0000-0000-0000-000000000001')
            .maybeSingle();
          if (sysErr) {
            console.warn('Error fetching system_settings in /api/sms:', sysErr.message);
          }
          if (sysData) {
            sysSettings = {
              ...sysSettings,
              ...sysData,
              reve_api_key: (sysData.reve_api_key || '').trim() || sysSettings.reve_api_key,
              reve_secret_key: (sysData.reve_secret_key || '').trim() || sysSettings.reve_secret_key,
              reve_caller_id: (sysData.reve_caller_id || '').trim() || sysSettings.reve_caller_id,
              reve_client_id: (sysData.reve_client_id ?? sysSettings.reve_client_id ?? '').trim(),
              reve_non_masking_id: (sysData.reve_non_masking_id || sysData.reve_caller_id || '').trim(),
              automas_api_key: (sysData.automas_api_key || '').trim() || sysSettings.automas_api_key,
              automas_masking_sender_id: (sysData.automas_masking_sender_id ?? sysSettings.automas_masking_sender_id ?? '').trim(),
              automas_non_masking_sender_id: (sysData.automas_non_masking_sender_id || sysSettings.automas_non_masking_sender_id || '').trim(),
              sms_provider_config: sysData.sms_provider_config || sysSettings.sms_provider_config
            };
          }

          if (institutionId) {
            const { data: instData, error: instErr } = await supabase
              .from('institutions')
              .select('*')
              .eq('id', institutionId)
              .maybeSingle();
            if (instErr) {
              console.warn('Error fetching institution in /api/sms:', instErr.message);
            }
            if (instData) {
              let resolvedInst: any = { ...instData };
              const instCfg = typeof instData.config_json === 'string'
                ? (() => { try { return JSON.parse(instData.config_json); } catch { return {}; } })()
                : (instData.config_json || {});
              const parentInstId = instCfg?.parent_institution_id;

              if (parentInstId) {
                const { data: parentData } = await supabase
                  .from('institutions')
                  .select('*')
                  .eq('id', parentInstId)
                  .maybeSingle();
                if (parentData) {
                  resolvedInst = {
                    ...resolvedInst,
                    reve_api_key: resolvedInst.reve_api_key || parentData.reve_api_key,
                    reve_secret_key: resolvedInst.reve_secret_key || parentData.reve_secret_key,
                    reve_client_id: resolvedInst.reve_client_id || parentData.reve_client_id,
                    reve_caller_id: resolvedInst.reve_caller_id || parentData.reve_caller_id,
                    reve_non_masking_id: resolvedInst.reve_non_masking_id || parentData.reve_non_masking_id,
                    sms_type: resolvedInst.sms_type || parentData.sms_type,
                    automas_api_key: resolvedInst.automas_api_key || parentData.automas_api_key,
                    automas_masking_sender_id: resolvedInst.automas_masking_sender_id || parentData.automas_masking_sender_id,
                    automas_non_masking_sender_id: resolvedInst.automas_non_masking_sender_id || parentData.automas_non_masking_sender_id,
                  };
                }
              }

              instSettings = {
                ...resolvedInst,
                config_json: instCfg,
                reve_non_masking_id: resolvedInst.reve_non_masking_id || resolvedInst.reve_caller_id || ''
              };
            }
          }
        }
      } catch (dbErr) {
        console.warn('Could not fetch SMS settings from database, fallback to defaults:', dbErr);
      }

      // Provider configuration logic
      const config = sysSettings.sms_provider_config || defaults.sms_provider_config;

      // Detect institution-level masking / non-masking configuration
      const instReveClientId = String(instSettings.reve_client_id || '').trim();
      const instSmsType = String(instSettings.sms_type || instSettings.config_json?.sms_type || '').trim().toLowerCase();
      const isInstitutionMasking = Boolean(instReveClientId) || instSmsType === 'masking';
      const isInstitutionNonMasking = !instReveClientId && instSmsType === 'non_masking';

      // Determine requested type ('masking' or 'non_masking')
      let finalType: 'masking' | 'non_masking' = 'non_masking';
      if (smsType === 'masking') {
        finalType = 'masking';
      } else if (smsType === 'non_masking') {
        finalType = 'non_masking';
      } else if (isInstitutionMasking) {
        finalType = 'masking';
      } else if (isInstitutionNonMasking) {
        finalType = 'non_masking';
      } else {
        // Fallback to Super Admin configured default_type only when institution has no explicit type/masking ID
        finalType = (config.default_type === 'masking' ? 'masking' : 'non_masking');
      }

      // Strict gateway mapping: Masking -> REVE, Non-Masking -> Automas
      const primaryProvider: 'reve' | 'automas' = finalType === 'masking' ? 'reve' : 'automas';

      // Setup REVE send function
      const instHasOwnReveCreds = Boolean(instSettings.reve_api_key?.trim() && instSettings.reve_secret_key?.trim());
      const reveApiKey = (instHasOwnReveCreds
        ? instSettings.reve_api_key
        : (instSettings.reve_api_key?.trim() || sysSettings.reve_api_key || defaults.reve_api_key)
      ).trim();
      const reveSecretKey = (instHasOwnReveCreds
        ? instSettings.reve_secret_key
        : (instSettings.reve_secret_key?.trim() || sysSettings.reve_secret_key || defaults.reve_secret_key)
      ).trim();
      const reveSenderId = (
        finalType === 'masking'
          ? (instReveClientId || sysSettings.reve_client_id || sysSettings.reve_caller_id || 'DEENORA')
          : (instSettings.reve_non_masking_id || sysSettings.reve_non_masking_id || sysSettings.reve_caller_id || instReveClientId || sysSettings.reve_client_id || 'DEENORA')
      ).trim() || 'DEENORA';

      const sendSingleReve = async (item: { phone?: string; recipient?: string; mobile?: string; text: string }): Promise<SmsProviderResult> => {
        const rawPhone = item.phone || item.recipient || item.mobile || '';
        let normPhone = normalizeDigits(rawPhone).replace(/\D/g, '');
        if (normPhone.startsWith('01') && normPhone.length === 11) {
          normPhone = `88${normPhone}`;
        } else if (normPhone.startsWith('1') && normPhone.length === 10) {
          normPhone = `880${normPhone}`;
        }

        if (!normPhone) {
          return {
            success: false,
            provider: 'reve',
            recipient: rawPhone,
            errorMessage: 'Invalid or missing phone number'
          };
        }

        const url = `https://smpp.revesms.com:7790/sendtext?apikey=${encodeURIComponent(reveApiKey)}&secretkey=${encodeURIComponent(reveSecretKey)}&callerID=${encodeURIComponent(reveSenderId)}&toUser=${encodeURIComponent(normPhone)}&messageContent=${encodeURIComponent(item.text)}&type=3`;

        try {
          const getResult = await httpsGet(url, agent, 12000);
          const resText = getResult.text.trim();

          let isSuccess = false;
          let msgId: string | undefined = undefined;

          try {
            const j = JSON.parse(resText);
            if (j.Status === "0" || j.Status === 0 || j.status === "0" || j.status === 0) {
              isSuccess = true;
              msgId = String(j.Message_ID || j.message_id || j.MessageId || Date.now());
            } else if (j.Message_ID && String(j.Message_ID).trim() !== '' && j.Status !== "109" && j.Status !== "101" && !j.Text?.includes('Invalid')) {
              isSuccess = true;
              msgId = String(j.Message_ID);
            }
          } catch (pE) {
            const isNumericId = /^\d+$/.test(resText);
            isSuccess = getResult.ok && (
              isNumericId || 
              resText.toLowerCase().includes('success') || 
              resText.startsWith('1001') ||
              resText.toUpperCase().includes('ACCEPTD') ||
              resText.toUpperCase().includes('ACCEPTED') ||
              resText.toLowerCase().includes('submitted')
            );
            if (isSuccess) msgId = resText;
          }

          return {
            success: isSuccess,
            provider: 'reve',
            recipient: rawPhone,
            providerMessageId: isSuccess ? msgId : undefined,
            errorCode: !isSuccess ? resText : undefined,
            errorMessage: !isSuccess ? `REVE error: ${resText}` : undefined
          };
        } catch (err: any) {
          return {
            success: false,
            provider: 'reve',
            recipient: rawPhone,
            errorMessage: err.message || 'Network request failed'
          };
        }
      };

      // Setup Automas send function
      const automasApiKey = (instSettings.automas_api_key || sysSettings.automas_api_key || '').trim();
      const rawAutomasSenderId = (
        finalType === 'non_masking'
          ? (instSettings.automas_non_masking_sender_id || sysSettings.automas_non_masking_sender_id || instSettings.automas_masking_sender_id || sysSettings.automas_masking_sender_id || '')
          : (instSettings.automas_masking_sender_id || sysSettings.automas_masking_sender_id || instSettings.automas_non_masking_sender_id || sysSettings.automas_non_masking_sender_id || '')
      ).trim();

      const AUTOMAS_ERROR_MAP: Record<number | string, string> = {
        0: 'Success',
        101: 'বার্তা অনেক লম্বা (Invalid Message Length)',
        102: 'Sender ID অনুমোদিত নয় (Invalid / Unapproved Sender ID)',
        103: 'Automas Authentication পয়েন্টে ত্রুটি',
        104: 'ব্যবহারকারী অকার্যকর (Invalid User)',
        105: 'মোবাইল নম্বরটি সঠিক নয় (Invalid MSISDN)',
        106: 'Automas API Key সঠিক নয় (Incorrect API Key)',
        107: 'Automas অ্যাকাউন্ট সাময়িকভাবে স্থগিত',
        110: 'গ্রাহকের সিমে DND সার্ভিস অন করা আছে (Do Not Disturb)',
        111: 'বার্তায় নিষিদ্ধ শব্দ (Spam Word) পাওয়া গেছে',
        1000: 'Automas গেটওয়েতে পর্যাপ্ত এসএমএস ব্যালেন্স নেই (Insufficient Balance)'
      };

      const parseAutomasResponse = (parsedJson: any, resText: string) => {
        let isSuccess = false;
        let msgId: string | undefined = undefined;
        let errorMsg: string | undefined = undefined;

        if (parsedJson) {
          if (Array.isArray(parsedJson.response) && parsedJson.response.length > 0) {
            const first = parsedJson.response[0];
            const st = first.status !== undefined ? Number(first.status) : undefined;
            if (st === 0) {
              isSuccess = true;
              msgId = String(first.id || first.sid || first.cid || Date.now());
            } else if (st !== undefined) {
              errorMsg = AUTOMAS_ERROR_MAP[st] || `Automas Error Code ${st}`;
            }
          } else if (parsedJson.response !== undefined && (typeof parsedJson.response === 'number' || typeof parsedJson.response === 'string')) {
            const respVal = parsedJson.response;
            const numCode = Number(respVal);
            if (!isNaN(numCode)) {
              if (numCode === 0) {
                isSuccess = true;
                msgId = String(Date.now());
              } else {
                errorMsg = AUTOMAS_ERROR_MAP[numCode] || `Automas Error Code ${numCode}`;
              }
            } else if (String(respVal).toLowerCase().includes('success') || String(respVal).toLowerCase().includes('submitted')) {
              isSuccess = true;
              msgId = String(Date.now());
            } else {
              errorMsg = String(respVal);
            }
          } else if (parsedJson.status !== undefined) {
            const st = Number(parsedJson.status);
            if (st === 0 || parsedJson.status === 'SUCCESS' || parsedJson.status === 'success') {
              isSuccess = true;
              msgId = String(parsedJson.id || parsedJson.sid || Date.now());
            } else if (!isNaN(st)) {
              errorMsg = AUTOMAS_ERROR_MAP[st] || `Automas Error Code ${st}`;
            }
          } else if (parsedJson.response_code !== undefined) {
            const rc = Number(parsedJson.response_code);
            if (rc === 202 || rc === 200 || rc === 0) {
              isSuccess = true;
              msgId = String(parsedJson.message_id || parsedJson.messageId || Date.now());
            } else {
              errorMsg = AUTOMAS_ERROR_MAP[rc] || parsedJson.error_message || `Automas Error Code ${rc}`;
            }
          }
        }

        if (!isSuccess && !errorMsg && resText) {
          const numCode = Number(resText.trim());
          if (!isNaN(numCode)) {
            if (numCode === 0) {
              isSuccess = true;
              msgId = String(Date.now());
            } else {
              errorMsg = AUTOMAS_ERROR_MAP[numCode] || `Automas Error Code ${numCode}`;
            }
          } else if (resText.toLowerCase().includes('success') || resText.toLowerCase().includes('submitted')) {
            isSuccess = true;
            msgId = String(Date.now());
          } else {
            errorMsg = resText;
          }
        }

        return { isSuccess, msgId, errorMsg };
      };

      const sendSingleAutomas = async (item: { phone?: string; recipient?: string; mobile?: string; text: string }): Promise<SmsProviderResult> => {
        const rawPhone = item.phone || item.recipient || item.mobile || '';
        if (!automasApiKey || !rawAutomasSenderId) {
          return {
            success: false,
            provider: 'automas',
            recipient: rawPhone,
            errorMessage: 'Automas credentials not configured'
          };
        }

        let normPhone = normalizeDigits(rawPhone).replace(/\D/g, '');
        if (normPhone.length === 10 && normPhone.startsWith('1')) normPhone = `0${normPhone}`;
        const msisdn = normPhone.startsWith('88') ? normPhone : `88${normPhone}`;

        let sender = rawAutomasSenderId.trim();
        if (sender.startsWith('0961')) sender = `88${sender}`;

        const isUnicode = /[^\x00-\x7F]/.test(item.text);

        try {
          const automasUrl = `https://api.automas.com.bd/smsapiv3?apikey=${encodeURIComponent(automasApiKey)}&sender=${encodeURIComponent(sender)}&msisdn=${encodeURIComponent(msisdn)}&smstext=${encodeURIComponent(item.text)}&type=${isUnicode ? 'unicode' : 'text'}${isUnicode ? '&smsformat=8' : ''}`;

          const response = await fetch(automasUrl, {
            method: 'GET',
            signal: AbortSignal.timeout(10000)
          });

          const resText = await response.text();
          let parsedJson: any = null;
          try { parsedJson = JSON.parse(resText); } catch (pE) {}

          const parsed = parseAutomasResponse(parsedJson, resText);
          return {
            success: parsed.isSuccess,
            provider: 'automas',
            recipient: rawPhone,
            providerMessageId: parsed.msgId,
            errorMessage: !parsed.isSuccess ? (parsed.errorMsg || 'Automas delivery failed') : undefined
          };
        } catch (err: any) {
          return {
            success: false,
            provider: 'automas',
            recipient: rawPhone,
            errorMessage: err.message || 'Automas request failed'
          };
        }
      };

      // Strict Provider Dispatcher without cross-provider fallback
      const sendSingleDirect = async (item: { phone?: string; recipient?: string; mobile?: string; text: string }): Promise<SmsProviderResult> => {
        if (finalType === 'non_masking') {
          // Strictly Automas for non-masking — NEVER fallback to REVE
          if (!automasApiKey || !rawAutomasSenderId) {
            return {
              success: false,
              provider: 'automas',
              recipient: item.phone || item.recipient || item.mobile || '',
              errorMessage: 'Automas API Key বা Sender ID সংযোগ বিচ্ছিন্ন বা কনফিগার করা নেই'
            };
          }
          const autoRes = await sendSingleAutomas(item);
          if (!autoRes.success && !autoRes.errorMessage) {
            autoRes.errorMessage = 'Automas সংযোগ বিচ্ছিন্ন বা ডেলিভারি ব্যর্থ হয়েছে';
          }
          return autoRes;
        } else {
          // Strictly REVE for masking — NEVER fallback to Automas
          if (!reveApiKey || !reveSecretKey) {
            return {
              success: false,
              provider: 'reve',
              recipient: item.phone || item.recipient || item.mobile || '',
              errorMessage: 'REVE API Key বা Secret Key সংযোগ বিচ্ছিন্ন বা কনফিগার করা নেই'
            };
          }
          const reveRes = await sendSingleReve(item);
          if (!reveRes.success && !reveRes.errorMessage) {
            reveRes.errorMessage = 'REVE সংযোগ বিচ্ছিন্ন বা ডেলিভারি ব্যর্থ হয়েছে';
          }
          return reveRes;
        }
      };

      const results: SmsProviderResult[] = [];
      const chunkSize = 25; // Chunk size for parallel dispatch
      for (let i = 0; i < messages.length; i += chunkSize) {
        const chunk = messages.slice(i, i + chunkSize);
        const chunkResults = await Promise.all(chunk.map(sendSingleDirect));
        results.push(...chunkResults);
      }

      return res.status(200).json({
        success: true,
        provider: primaryProvider,
        smsType: finalType,
        results
      });
    }

    // 2. Legacy requests support (apiUrls / apiUrl) — Restricted to Super Admin / Manager + strict SMS gateway allowlist
    const supabaseLegacy = getSupabaseAdmin();
    if (!supabaseLegacy) return res.status(500).json({ error: 'Supabase admin not available' });

    const legacyAuth = await verifySmsBearerAccess(req, supabaseLegacy, null, true);
    if (!legacyAuth.ok) {
      return res.status(legacyAuth.status).json({ error: legacyAuth.error });
    }

    if (apiUrls && Array.isArray(apiUrls)) {
      const invalidUrl = apiUrls.find((u: any) => !isAllowedLegacySmsUrl(String(u)));
      if (invalidUrl) {
        return res.status(400).json({ error: 'Disallowed SMS gateway URL' });
      }
      const results = await Promise.allSettled(apiUrls.map(async (url: string) => {
        const response = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8000) });
        const text = await response.text();
        return { success: response.ok, response: text, url };
      }));
      
      const formattedResults = results.map(r => r.status === 'fulfilled' ? r.value : { success: false, response: r.reason, url: '' });
      return res.status(200).json({ success: true, results: formattedResults });
    }

    if (!apiUrl || typeof apiUrl !== 'string') {
      return res.status(400).json({ error: 'apiUrl or messages required' });
    }

    if (!isAllowedLegacySmsUrl(apiUrl)) {
      return res.status(400).json({ error: 'Disallowed SMS gateway URL' });
    }

    const now = Date.now();
    const lastRequestTime = requestCache.get(apiUrl);
    
    if (lastRequestTime && (now - lastRequestTime) < 5000) {
      return res.status(200).json({ success: true, response: 'Duplicate request blocked by idempotency check' });
    }

    requestCache.set(apiUrl, now);
    
    for (const [key, timestamp] of requestCache.entries()) {
      if (now - timestamp > 10000) {
        requestCache.delete(key);
      }
    }

    const response = await fetch(apiUrl, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8000) });
    const text = await response.text();

    return res.status(200).json({ success: true, response: text });
  } catch (error: any) {
    console.error('SMS Proxy Error:', error);
    return res.status(500).json({ error: error.message || 'Internal Server Error' });
  }
}
