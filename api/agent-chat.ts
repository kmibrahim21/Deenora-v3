import type { VercelRequest, VercelResponse } from '@vercel/node';
import { GoogleGenAI } from '@google/genai';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import { encryptApiKey, decryptApiKey, maskApiKey } from '../lib/agent-crypto.js';
import {
  AGENT_TOOLS_DECLARATIONS,
  CONFIRM_REQUIRED_TOOLS,
  SUPER_ADMIN_ONLY_TOOLS,
  buildAgentSystemPrompt,
  executeAgentTool
} from './agent-tools.js';

const SHARED_DAILY_CAP = 50;
const MAX_TOOL_ROUNDS = 3;

function parseConfigJson(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? raw : {};
}

/**
 * Gets today's date string in Asia/Dhaka timezone: YYYY-MM-DD
 */
function getDhakaDate(): string {
  const d = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  return d;
}

/**
 * Convert Gemini-style tool schema types (OBJECT/STRING/NUMBER/ARRAY/BOOLEAN) to JSON Schema lowercase for Groq fallback
 */
function toOpenAiSchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  const out: any = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') {
      out.type = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object') {
      const props: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, any>)) {
        props[pk] = toOpenAiSchema(pv);
      }
      out.properties = props;
    } else if (k === 'items') {
      out.items = toOpenAiSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Optional Groq fallback via standard fetch when Gemini returns 429/503 and GROQ_API_KEY is configured
 */
async function generateWithGroqFallback(requestOptions: any) {
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  if (!groqKey) return null;

  const messages: any[] = [];
  if (requestOptions?.config?.systemInstruction) {
    messages.push({ role: 'system', content: String(requestOptions.config.systemInstruction) });
  }

  const rawContents = Array.isArray(requestOptions?.contents) ? requestOptions.contents : [];
  for (const item of rawContents) {
    const parts = Array.isArray(item?.parts) ? item.parts : [];
    const role = item?.role === 'model' ? 'assistant' : 'user';
    const textChunks: string[] = [];
    for (const p of parts) {
      if (p?.text) {
        textChunks.push(String(p.text));
      } else if (p?.functionCall) {
        textChunks.push(`[Tool Call: ${p.functionCall.name}(${JSON.stringify(p.functionCall.args || {})})]`);
      } else if (p?.functionResponse) {
        textChunks.push(`[Tool Result (${p.functionResponse.name}): ${JSON.stringify(p.functionResponse.response?.result ?? p.functionResponse.response ?? {})}]`);
      }
    }
    if (textChunks.length > 0) {
      messages.push({ role, content: textChunks.join('\n') });
    }
  }

  const declarations = requestOptions?.config?.tools?.[0]?.functionDeclarations;
  const groqBody: any = {
    model: 'llama-3.3-70b-versatile',
    messages,
    temperature: 0.25,
    max_tokens: 700
  };

  if (Array.isArray(declarations) && declarations.length > 0) {
    groqBody.tools = declarations.map((decl: any) => ({
      type: 'function',
      function: {
        name: decl.name,
        description: decl.description || '',
        parameters: toOpenAiSchema(decl.parameters || { type: 'object', properties: {} })
      }
    }));
    groqBody.tool_choice = 'auto';
  }

  const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${groqKey}`
    },
    body: JSON.stringify(groqBody)
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Groq fallback HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }

  const json: any = await resp.json();
  const choiceMsg = json?.choices?.[0]?.message || {};
  const rawToolCalls = Array.isArray(choiceMsg.tool_calls) ? choiceMsg.tool_calls : [];

  const functionCalls = rawToolCalls
    .map((tc: any) => {
      let parsedArgs: any = {};
      try {
        parsedArgs = tc?.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }
      return {
        id: tc.id,
        name: tc?.function?.name,
        args: parsedArgs
      };
    })
    .filter((fc: any) => Boolean(fc.name));

  return {
    text: typeof choiceMsg.content === 'string' ? choiceMsg.content : '',
    functionCalls: functionCalls.length > 0 ? functionCalls : undefined,
    candidates: []
  };
}

function sanitizeErrorSnippet(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/(api[_-]?key|key|token)\s*[:=]\s*[^\s&"',}]+/gi, '$1=[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();
}

function summarizeModelError(err: any): string {
  const status = err?.status || err?.code || '';
  const rawMsg = sanitizeErrorSnippet(String(err?.message || err || 'UNKNOWN_ERROR'));
  const upper = rawMsg.toUpperCase();

  let reason = '';
  if (upper.includes('API_KEY_INVALID') || upper.includes('INVALID API KEY')) reason = 'API_KEY_INVALID';
  else if (upper.includes('PERMISSION_DENIED')) reason = 'PERMISSION_DENIED';
  else if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA')) reason = 'RESOURCE_EXHAUSTED';
  else if (upper.includes('UNAVAILABLE') || upper.includes('HIGH DEMAND') || upper.includes('OVERLOADED')) reason = 'UNAVAILABLE';
  else if (upper.includes('NOT_FOUND')) reason = 'NOT_FOUND';
  else if (upper.includes('INTERNAL')) reason = 'INTERNAL';

  const statusMatch = String(status).match(/\b(400|401|403|404|429|500|502|503|504)\b/) || rawMsg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  const codeStr = statusMatch ? statusMatch[1] : '';

  if (codeStr && reason) return `${codeStr} ${reason}`;
  if (codeStr) return `${codeStr} ${rawMsg.slice(0, 60)}`;
  if (reason) return reason;
  return rawMsg.slice(0, 80);
}

/**
 * Safe generation helper: gemini-2.5-flash -> gemini-2.5-flash-lite -> gemini-2.0-flash -> gemini-flash-latest -> optional Groq fallback
 */
async function generateContentSafe(
  ai: GoogleGenAI,
  requestOptions: any,
  options: { allowGroqFallback?: boolean } = {}
) {
  const { allowGroqFallback = true } = options;
  const models = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-flash-latest'];
  const attempts: string[] = [];
  let lastError: any = null;

  for (const model of models) {
    let shouldStopChain = false;

    for (let tryIndex = 0; tryIndex < 2; tryIndex++) {
      try {
        const res = await ai.models.generateContent({
          ...requestOptions,
          model
        });
        return res;
      } catch (err: any) {
        lastError = err;
        const msg = String(err?.message || err);
        const lowerMsg = msg.toLowerCase();
        const is503OrUnavailable =
          msg.includes('503') ||
          lowerMsg.includes('unavailable');

        if (is503OrUnavailable && tryIndex === 0) {
          console.warn(`[agent-chat] Model ${model} returned 503/UNAVAILABLE, retrying once in 700ms...`);
          await new Promise((resolve) => setTimeout(resolve, 700));
          continue;
        }

        const shortReason = summarizeModelError(err);
        attempts.push(`${model}: ${shortReason}`);

        const isRetryable =
          msg.includes('503') ||
          msg.includes('500') ||
          lowerMsg.includes('high demand') ||
          lowerMsg.includes('unavailable') ||
          lowerMsg.includes('internal') ||
          msg.includes('429') ||
          lowerMsg.includes('resource_exhausted') ||
          msg.includes('404') ||
          lowerMsg.includes('not_found') ||
          lowerMsg.includes('overloaded');

        if (isRetryable) {
          console.warn(`[agent-chat] Model ${model} failed (${shortReason}), falling back to next model...`);
        } else {
          shouldStopChain = true;
        }
        break;
      }
    }

    if (shouldStopChain) break;
  }

  console.error('[agent-chat] All Gemini models failed:', attempts.join(' | '));

  if (allowGroqFallback && process.env.GROQ_API_KEY) {
    try {
      console.warn('[agent-chat] Attempting Groq fallback (llama-3.3-70b-versatile)...');
      const groqRes = await generateWithGroqFallback(requestOptions);
      if (groqRes) return groqRes;
    } catch (groqErr: any) {
      const groqReason = summarizeModelError(groqErr);
      attempts.push(`groq: ${groqReason}`);
      console.error('[agent-chat] Groq fallback also failed:', groqReason);
    }
  }

  if (lastError && typeof lastError === 'object') {
    (lastError as any).agentAttempts = attempts;
  }
  throw lastError;
}

/**
 * Key selector supporting dual-mode (BYOK or Shared with daily quota)
 */
async function getKeyForInstitute(
  supabase: any,
  institute: any
): Promise<{ key?: string; mode: 'byok' | 'shared'; error?: string; used?: number }> {
  const encryptedKey =
    institute.custom_gemini_key_encrypted ||
    (institute.config_json as any)?.custom_gemini_key_encrypted;

  if (encryptedKey) {
    const customKey = decryptApiKey(encryptedKey);
    if (customKey && customKey.trim().length > 10) {
      return { key: customKey.trim(), mode: 'byok' };
    }
  }

  // Shared mode: check daily quota
  const today = getDhakaDate();
  let used = 0;

  try {
    const { data: usageRow } = await supabase
      .from('agent_usage')
      .select('requests')
      .eq('institute_id', institute.id)
      .eq('usage_date', today)
      .maybeSingle();

    if (usageRow) {
      used = Number(usageRow.requests || 0);
    }
  } catch {
    // Fallback: check config_json
    const fallbackUsage = (institute.config_json as any)?.agent_usage?.[today] || 0;
    used = fallbackUsage;
  }

  if (used >= SHARED_DAILY_CAP) {
    return {
      error: 'QUOTA_EXCEEDED',
      mode: 'shared',
      used
    };
  }

  const sharedKey = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '';
  if (!sharedKey) {
    return {
      error: 'SERVER_KEY_NOT_CONFIGURED',
      mode: 'shared',
      used
    };
  }

  return { key: sharedKey, mode: 'shared', used };
}

/**
 * Increments shared-key usage counter for an institute
 */
async function incrementSharedUsage(supabase: any, instituteId: string, currentInst: any) {
  const today = getDhakaDate();
  try {
    const { data: existing } = await supabase
      .from('agent_usage')
      .select('requests')
      .eq('institute_id', instituteId)
      .eq('usage_date', today)
      .maybeSingle();

    if (existing) {
      await supabase
        .from('agent_usage')
        .update({ requests: (existing.requests || 0) + 1 })
        .eq('institute_id', instituteId)
        .eq('usage_date', today);
    } else {
      await supabase
        .from('agent_usage')
        .insert({ institute_id: instituteId, usage_date: today, requests: 1 });
    }
  } catch {
    // Fallback: update in config_json
    try {
      const cfg = (currentInst?.config_json && typeof currentInst.config_json === 'object') ? currentInst.config_json : {};
      const usageMap = cfg.agent_usage || {};
      usageMap[today] = (usageMap[today] || 0) + 1;
      cfg.agent_usage = usageMap;
      await supabase.from('institutions').update({ config_json: cfg }).eq('id', instituteId);
    } catch {}
  }
}

/**
 * Audit log recording helper
 */
async function recordAuditAction(
  supabase: any,
  entry: {
    institute_id: string;
    admin_id: string;
    tool_name: string;
    params: any;
    result_summary: string;
    mode: string;
  }
) {
  try {
    await supabase.from('agent_actions').insert({
      institute_id: entry.institute_id,
      admin_id: entry.admin_id,
      tool_name: entry.tool_name,
      params: entry.params || {},
      result_summary: entry.result_summary,
      mode: entry.mode,
      created_at: new Date().toISOString()
    });
  } catch (e) {
    // Graceful fallback if table is not migrated yet
    console.warn('Agent audit table insert fallback:', e);
  }
}

const AGENT_SUPER_ADMIN_EMAILS = new Set([
  'kmibrahim@gmail.com',
  'thedevomix@gmail.com',
  'ibrahimkhan269596@gmail.com',
  'admin@deenora.com'
]);

function isTrustedOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (host && parsed.host.toLowerCase() === host.toLowerCase()) return true;
    const h = parsed.hostname.toLowerCase();
    return (
      h === 'deenora.app' ||
      h.endsWith('.deenora.app') ||
      h === 'deenora.com' ||
      h.endsWith('.deenora.com') ||
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h.endsWith('.vercel.app') ||
      h.endsWith('.run.app')
    );
  } catch {
    return false;
  }
}

async function verifyAgentAdminAuth(
  req: VercelRequest,
  supabase: any
): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  userId?: string;
  role?: 'super_admin' | 'manager' | 'madrasah_admin';
  lockedInstitutionId?: string;
  fullName?: string;
}> {
  const authHeader = String(req.headers.authorization || '').trim();
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || token === 'undefined' || token === 'null') {
    return { ok: false, status: 401, error: 'Unauthorized: Missing access token' };
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  if (userErr || !userData?.user) {
    return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired token' };
  }

  const user = userData.user;
  const userEmail = (user.email || '').trim().toLowerCase();
  const [{ data: profile }, { data: ownInst }] = await Promise.all([
    supabase.from('profiles').select('full_name, role, institution_id').eq('id', user.id).maybeSingle(),
    supabase.from('institutions').select('id, is_super_admin, is_active, config_json').eq('id', user.id).maybeSingle()
  ]);

  let resolvedProfile = profile;
  if (!resolvedProfile && userEmail) {
    const { data: byEmail } = await supabase
      .from('profiles')
      .select('full_name, role, institution_id')
      .eq('email', userEmail)
      .maybeSingle();
    if (byEmail) resolvedProfile = byEmail;
  }

  const dbRole = String(resolvedProfile?.role || user.app_metadata?.role || '').toLowerCase();
  const isSuperAdmin =
    AGENT_SUPER_ADMIN_EMAILS.has(userEmail) ||
    Boolean(ownInst?.is_super_admin) ||
    dbRole === 'super_admin';
  const isManager = dbRole === 'manager';

  if (isSuperAdmin || isManager) {
    return {
      ok: true,
      status: 200,
      userId: user.id,
      role: isSuperAdmin ? 'super_admin' : 'manager',
      fullName: resolvedProfile?.full_name || user.email || 'Admin'
    };
  }

  // Per-institution gated access for madrasah_admin
  const isMadrasahAdmin = dbRole === 'madrasah_admin' || Boolean(ownInst);
  if (isMadrasahAdmin) {
    const instId = resolvedProfile?.institution_id || user.id;
    let targetInst = ownInst && ownInst.id === instId ? ownInst : null;
    if (!targetInst && instId) {
      const { data: fetchedInst } = await supabase
        .from('institutions')
        .select('id, is_active, config_json')
        .eq('id', instId)
        .maybeSingle();
      targetInst = fetchedInst;
    }

    const instConfig = parseConfigJson(targetInst?.config_json);
    const hasAiVoiceAutopilot =
      Boolean(targetInst) &&
      targetInst.is_active !== false &&
      instConfig?.modules?.ai_voice_autopilot === true;

    if (hasAiVoiceAutopilot) {
      return {
        ok: true,
        status: 200,
        userId: user.id,
        role: 'madrasah_admin',
        lockedInstitutionId: instId,
        fullName: resolvedProfile?.full_name || user.email || 'Admin'
      };
    }
  }

  return { ok: false, status: 403, error: 'FORBIDDEN' };
}

/**
 * Strictly locks madrasah_admin to their own institution (or verified child branch only)
 */
async function resolveAuthorizedInstituteId(
  supabase: any,
  agentAuth: { role?: string; lockedInstitutionId?: string },
  requestedId: string | undefined | null
): Promise<string | null> {
  const cleanRequested = typeof requestedId === 'string' ? requestedId.trim() : '';

  if (agentAuth.role !== 'madrasah_admin') {
    return cleanRequested || null;
  }

  const lockedId = agentAuth.lockedInstitutionId || '';
  if (!lockedId) return null;
  if (!cleanRequested || cleanRequested === lockedId) {
    return lockedId;
  }

  // Only permit requestedId if it is a verified active child branch of lockedId
  const { data: childInst } = await supabase
    .from('institutions')
    .select('id, is_active, config_json')
    .eq('id', cleanRequested)
    .maybeSingle();

  if (childInst && childInst.is_active !== false) {
    const childCfg = parseConfigJson(childInst.config_json);
    if (childCfg?.parent_institution_id === lockedId) {
      return childInst.id;
    }
  }

  return lockedId;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const routeParam = String(req.query?.route || url.searchParams.get('route') || '').toLowerCase();

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (origin && isTrustedOrigin(origin, req.headers.host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-deenora-agent-secret, x-institute-id');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const supabase = getSupabaseAdmin();

  const agentAuth = await verifyAgentAdminAuth(req, supabase);
  if (!agentAuth.ok) {
    return res.status(agentAuth.status).json({
      error: agentAuth.error,
      reply: agentAuth.status === 403
        ? 'AI ভয়েস অটোপাইলট বর্তমানে আপনার প্রতিষ্ঠানের জন্য সক্রিয় করা হয়নি। চালু করতে সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।'
        : 'সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় লগইন করুন।'
    });
  }

  // --------------------------------------------------------------------------
  // ROUTE A: SETTINGS - GET STATUS (Key status, quota info)
  // --------------------------------------------------------------------------
  if ((routeParam === 'settings_status' || pathname.includes('status')) && req.method === 'GET') {
    const rawRequestedId =
      (req.query?.instituteId as string) ||
      url.searchParams.get('instituteId') ||
      (req.headers['x-institute-id'] as string);
    const instituteId = await resolveAuthorizedInstituteId(supabase, agentAuth, rawRequestedId);
    if (!instituteId) {
      return res.status(400).json({ error: 'Institute ID is required' });
    }

    const { data: inst } = await supabase
      .from('institutions')
      .select('id, name, config_json')
      .eq('id', instituteId)
      .maybeSingle();

    if (!inst) {
      return res.status(404).json({ error: 'Institute not found' });
    }

    const encryptedKey = (inst.config_json as any)?.custom_gemini_key_encrypted || (inst as any).custom_gemini_key_encrypted;
    let hasCustomKey = false;
    let maskedKey = '';

    if (encryptedKey) {
      const decrypted = decryptApiKey(encryptedKey);
      if (decrypted) {
        hasCustomKey = true;
        maskedKey = maskApiKey(decrypted);
      }
    }

    const today = getDhakaDate();
    let usedToday = 0;
    try {
      const { data: u } = await supabase
        .from('agent_usage')
        .select('requests')
        .eq('institute_id', instituteId)
        .eq('usage_date', today)
        .maybeSingle();
      if (u) usedToday = u.requests || 0;
    } catch {
      usedToday = (inst.config_json as any)?.agent_usage?.[today] || 0;
    }

    return res.status(200).json({
      success: true,
      mode: hasCustomKey ? 'byok' : 'shared',
      has_custom_key: hasCustomKey,
      masked_key: agentAuth.role === 'madrasah_admin' ? '' : maskedKey,
      shared_usage: {
        today_used: usedToday,
        daily_cap: SHARED_DAILY_CAP,
        remaining: Math.max(0, SHARED_DAILY_CAP - usedToday)
      }
    });
  }

  // --------------------------------------------------------------------------
  // ROUTE B: SETTINGS - SAVE & VERIFY CUSTOM KEY (BYOK)
  // --------------------------------------------------------------------------
  if ((routeParam === 'settings_key' || pathname.includes('/key') || pathname.endsWith('key')) && req.method === 'POST') {
    if (agentAuth.role === 'madrasah_admin') {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'API Key কনফিগারেশন পরিবর্তন করার অনুমতি শুধুমাত্র সুপার অ্যাডমিনের রয়েছে।'
      });
    }

    const { apiKey, instituteId } = req.body || {};
    if (!apiKey || typeof apiKey !== 'string' || !instituteId) {
      return res.status(400).json({ error: 'API Key ও Institute ID আবশ্যক' });
    }

    const cleanedKey = apiKey.trim();
    if (cleanedKey.length < 15) {
      return res.status(400).json({ error: 'সঠিক Gemini API Key দিন' });
    }

    // Verify key with Gemini test call using stable fallback chain
    try {
      const testAi = new GoogleGenAI({ apiKey: cleanedKey });
      await generateContentSafe(testAi, { contents: 'ping' }, { allowGroqFallback: false });
    } catch (testErr: any) {
      console.error('Gemini Key verification failed:', testErr);
      return res.status(400).json({
        error: 'API Key সঠিক নয় অথবা মেয়াদ উত্তীর্ণ হয়েছে। অনুগ্রহ করে aistudio.google.com থেকে সঠিক Key সংগ্রহ করুন।'
      });
    }

    // Encrypt key
    const encrypted = encryptApiKey(cleanedKey);

    // Save to institutions
    const { data: inst } = await supabase
      .from('institutions')
      .select('id, config_json')
      .eq('id', instituteId)
      .maybeSingle();

    if (!inst) {
      return res.status(404).json({ error: 'Institute not found' });
    }

    const currentConfig = (inst.config_json && typeof inst.config_json === 'object') ? inst.config_json : {};
    currentConfig.custom_gemini_key_encrypted = encrypted;

    // Update config_json and custom_gemini_key_encrypted column if present
    const updatePayload: any = { config_json: currentConfig };
    try {
      updatePayload.custom_gemini_key_encrypted = encrypted;
      await supabase.from('institutions').update(updatePayload).eq('id', instituteId);
    } catch {
      delete updatePayload.custom_gemini_key_encrypted;
      await supabase.from('institutions').update(updatePayload).eq('id', instituteId);
    }

    return res.status(200).json({
      success: true,
      message: 'আপনার ব্যক্তিগত Gemini API Key সফলভাবে যাচাই ও সংরক্ষণ করা হয়েছে ✅',
      masked_key: maskApiKey(cleanedKey)
    });
  }

  // --------------------------------------------------------------------------
  // ROUTE C: SETTINGS - REMOVE CUSTOM KEY
  // --------------------------------------------------------------------------
  if ((routeParam === 'settings_key' || pathname.includes('/key') || pathname.endsWith('key')) && req.method === 'DELETE') {
    if (agentAuth.role === 'madrasah_admin') {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'API Key মুছে ফেলার অনুমতি শুধুমাত্র সুপার অ্যাডমিনের রয়েছে।'
      });
    }

    const instituteId = (req.query?.instituteId as string) || 
                        url.searchParams.get('instituteId') || 
                        (req.body && req.body.instituteId);
    if (!instituteId) {
      return res.status(400).json({ error: 'Institute ID is required' });
    }

    const { data: inst } = await supabase
      .from('institutions')
      .select('id, config_json')
      .eq('id', instituteId)
      .maybeSingle();

    if (inst) {
      const currentConfig = (inst.config_json && typeof inst.config_json === 'object') ? inst.config_json : {};
      delete currentConfig.custom_gemini_key_encrypted;

      const updatePayload: any = { config_json: currentConfig };
      try {
        updatePayload.custom_gemini_key_encrypted = null;
        await supabase.from('institutions').update(updatePayload).eq('id', instituteId);
      } catch {
        delete updatePayload.custom_gemini_key_encrypted;
        await supabase.from('institutions').update(updatePayload).eq('id', instituteId);
      }
    }

    return res.status(200).json({
      success: true,
      message: 'ব্যক্তিগত API Key মুছে ফেলা হয়েছে। প্রতিষ্ঠানটি এখন শেয়ার্ড লিমিট মোডে ফিরে গেছে।'
    });
  }

  // --------------------------------------------------------------------------
  // ROUTE D: MAIN AGENT CHAT - POST /api/agent/chat
  // --------------------------------------------------------------------------
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const {
      message,
      history = [],
      confirmedCall,
      instituteId: bodyInstituteId,
      adminName: bodyAdminName,
      voiceMode = false
    } = req.body || {};

    if (!message && !confirmedCall) {
      return res.status(400).json({ error: 'বার্তা বা কনফার্মেশন প্রদান করুন' });
    }

    // Identity and role are strictly derived from the verified Supabase JWT + DB
    const adminId = agentAuth.userId!;
    const userRole = agentAuth.role!;
    const rawRequestedInstId =
      (typeof bodyInstituteId === 'string' ? bodyInstituteId : '') ||
      (typeof req.headers['x-institute-id'] === 'string' ? req.headers['x-institute-id'] : '');
    let instituteId = await resolveAuthorizedInstituteId(supabase, agentAuth, rawRequestedInstId);

    // Resolve institution from database using final verified instituteId
    let institute: any = null;
    if (instituteId && instituteId !== 'system_super_admin') {
      const { data: inst } = await supabase
        .from('institutions')
        .select('id, name, address, phone, email, config_json, is_active, status')
        .eq('id', instituteId)
        .maybeSingle();
      institute = inst;
    }

    if (!institute) {
      if (userRole === 'madrasah_admin') {
        return res.status(403).json({
          error: 'FORBIDDEN',
          reply: 'আপনার প্রতিষ্ঠানের তথ্য যাচাই করা সম্ভব হয়নি।'
        });
      }
      instituteId = 'system_super_admin';
      institute = {
        id: 'system_super_admin',
        name: 'Deenora Super Admin System',
        address: 'Dhaka, Bangladesh',
        config_json: {},
        is_active: true,
        status: 'active'
      };
    }

    // Dual-mode Key resolution
    const keyResolution = await getKeyForInstitute(supabase, institute);
    if (keyResolution.error === 'QUOTA_EXCEEDED') {
      return res.status(200).json({
        error: 'QUOTA_EXCEEDED',
        reply: 'আজকের ফ্রি ব্যবহারের লিমিট (৫০ টি প্রশ্ন) শেষ হয়েছে। অনুগ্রহ করে আগামীকাল আবার চেষ্টা করুন।'
      });
    }

    if (keyResolution.error || !keyResolution.key) {
      return res.status(500).json({
        reply: 'AI সেবা সাময়িকভাবে অনুপলব্ধ। অনুগ্রহ করে কিছু সময় পর চেষ্টা করুন।'
      });
    }

    const adminName = agentAuth.fullName || bodyAdminName || institute.name || 'Admin';
    const todayStr = getDhakaDate();

    // Filter tools strictly by role so madrasah_admin never sees or invokes Super Admin platform tools
    const roleScopedToolDeclarations =
      userRole === 'madrasah_admin'
        ? AGENT_TOOLS_DECLARATIONS.filter((decl) => !SUPER_ADMIN_ONLY_TOOLS.has(decl.name))
        : AGENT_TOOLS_DECLARATIONS;

    // Initialize Gemini AI with active key
    const ai = new GoogleGenAI({ apiKey: keyResolution.key });
    const systemPrompt = buildAgentSystemPrompt({
      instituteName: institute.name || 'প্রতিষ্ঠানের নাম',
      adminName: adminName,
      currentDateStr: todayStr,
      voiceMode: Boolean(voiceMode)
    });

    // ------------------------------------------------------------------------
    // CASE 1: USER DIRECTLY CONFIRMED A PREVIOUS CONFIRMATION-REQUIRED TOOL CALL
    // ------------------------------------------------------------------------
    if (confirmedCall && confirmedCall.name && confirmedCall.args) {
      if (userRole === 'madrasah_admin' && SUPER_ADMIN_ONLY_TOOLS.has(confirmedCall.name)) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          reply: 'এই টুলটি ব্যবহার করার অনুমতি আপনার নেই।'
        });
      }

      const toolResult = await executeAgentTool(confirmedCall.name, confirmedCall.args, institute.id, userRole);

      await recordAuditAction(supabase, {
        institute_id: institute.id,
        admin_id: adminId,
        tool_name: confirmedCall.name,
        params: confirmedCall.args,
        result_summary: JSON.stringify(toolResult).slice(0, 300),
        mode: keyResolution.mode
      });

      if (keyResolution.mode === 'shared') {
        await incrementSharedUsage(supabase, institute.id, institute);
      }

      // Format clean feedback with Gemini
      const followupResponse = await generateContentSafe(ai, {
        contents: [
          {
            role: 'user',
            parts: [{ text: `Admin বলেছে 'হ্যাঁ' এবং কাজটি সম্পন্ন হয়েছে। Tool: ${confirmedCall.name}, Tool Result: ${JSON.stringify(toolResult)}। এডমিনকে বাংলায় সংক্ষেপে নিশ্চিত করো কাজ হয়ে গেছে এবং মূল তথ্য দাও।` }]
          }
        ],
        config: {
          systemInstruction: systemPrompt
        }
      });

      const confirmAutopilot = toolResult?.ui_autopilot
        ? { ...toolResult.ui_autopilot, steps: [toolResult.ui_autopilot] }
        : undefined;

      return res.status(200).json({
        reply: followupResponse.text || 'কাজটি সফলভাবে সম্পন্ন হয়েছে ✅',
        tool_executed: confirmedCall.name,
        result: toolResult,
        ...(confirmAutopilot ? { autopilot: confirmAutopilot } : {})
      });
    }

    // ------------------------------------------------------------------------
    // CASE 2: REGULAR CHAT MESSAGE WITH GEMINI FUNCTION CALLING LOOP
    // ------------------------------------------------------------------------
    // Prepare contents array
    const contents: any[] = [];

    // Append history
    if (Array.isArray(history)) {
      history.slice(-10).forEach((h: any) => {
        const rawRole = String(h.role || '').toLowerCase();
        const role = (rawRole === 'ai' || rawRole === 'assistant' || rawRole === 'model') ? 'model' : 'user';
        const text = String(h.text || h.content || h.message || h.summary || '').trim();
        if (text) {
          contents.push({
            role,
            parts: [{ text }]
          });
        }
      });
    }

    // Append current user message
    contents.push({
      role: 'user',
      parts: [{ text: String(message) }]
    });

    let currentResponse = await generateContentSafe(ai, {
      contents,
      config: {
        systemInstruction: systemPrompt,
        tools: [{
          functionDeclarations: roleScopedToolDeclarations as any
        }]
      }
    });

    let executedToolsCount = 0;
    const autopilotSteps: Array<{
      target_view: string;
      action_label: string;
      prefill_hints?: Record<string, string | number>;
    }> = [];

    // Tool execution loop (up to MAX_TOOL_ROUNDS)
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const functionCalls = currentResponse.functionCalls;
      if (!functionCalls || functionCalls.length === 0) {
        break;
      }

      const call = functionCalls[0]; // Process primary call
      const toolName = call.name;
      const toolArgs = call.args || {};

      if (userRole === 'madrasah_admin' && SUPER_ADMIN_ONLY_TOOLS.has(toolName)) {
        return res.status(200).json({
          reply: 'দুঃখিত, এই প্ল্যাটফর্ম অপারেশনটি শুধুমাত্র সুপার অ্যাডমিনের জন্য সংরক্ষিত।'
        });
      }

      // Check if confirmation is required
      if (CONFIRM_REQUIRED_TOOLS.has(toolName)) {
        // Build clear Bangla confirmation prompt
        let confirmText = '';
        if (toolName === 'record_fee_payment') {
          confirmText = `ফি জমা দেওয়ার নিশ্চিতকরণ:\nটাকার পরিমাণ: ${toolArgs.amount} টাকা\nফি টাইপ: ${toolArgs.fee_head || 'মাসিক বেতন'}\nপেমেন্ট মেথড: ${toolArgs.payment_method || 'নগদ'}\n\nটাকা জমা করবো?`;
        } else if (toolName === 'delete_student') {
          confirmText = `⚠️ সতর্কবার্তা: আপনি কি এই শিক্ষার্থীকে স্থায়ীভাবে ডিলিট করতে চান?\n\nডিলিট করবো?`;
        } else if (toolName === 'delete_notice') {
          confirmText = `⚠️ সতর্কবার্তা: নোটিশটি মুছে ফেলতে চান? ডিলিট করবো?`;
        } else if (toolName === 'publish_result') {
          confirmText = `পরীক্ষার ফলাফল অভিভাবক ও শিক্ষার্থীদের জন্য উন্মুক্ত (Publish) করতে চান? করবো?`;
        } else {
          confirmText = `এই কাজটি সম্পাদন করতে নিশ্চিত করুন। করবো?`;
        }

        return res.status(200).json({
          confirmation_required: true,
          confirmation_call: {
            name: toolName,
            args: toolArgs,
            id: call.id
          },
          reply: confirmText
        });
      }

      // Execute tool
      const toolResult = await executeAgentTool(toolName, toolArgs, institute.id, userRole);
      executedToolsCount++;

      if (toolResult?.ui_autopilot && toolResult.ui_autopilot.target_view) {
        autopilotSteps.push(toolResult.ui_autopilot);
      }

      await recordAuditAction(supabase, {
        institute_id: institute.id,
        admin_id: adminId,
        tool_name: toolName,
        params: toolArgs,
        result_summary: JSON.stringify(toolResult).slice(0, 300),
        mode: keyResolution.mode
      });

      // Append assistant's functionCall and tool's response to contents
      if (currentResponse.candidates?.[0]?.content) {
        contents.push(currentResponse.candidates[0].content);
      } else {
        contents.push({
          role: 'model',
          parts: [{ functionCall: call }]
        });
      }

      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: toolName,
              response: { result: toolResult }
            }
          }
        ]
      });

      // Call Gemini again with the tool result
      currentResponse = await generateContentSafe(ai, {
        contents,
        config: {
          systemInstruction: systemPrompt,
          tools: [{
            functionDeclarations: roleScopedToolDeclarations as any
          }]
        }
      });
    }

    if (keyResolution.mode === 'shared' && executedToolsCount > 0) {
      await incrementSharedUsage(supabase, institute.id, institute);
    }

    const finalReply = currentResponse.text || 'কাজটি সম্পন্ন হয়েছে ✅';
    const latestAutopilot = autopilotSteps.length > 0
      ? { ...autopilotSteps[autopilotSteps.length - 1], steps: autopilotSteps }
      : undefined;

    return res.status(200).json({
      reply: finalReply,
      executed_tools: executedToolsCount,
      ...(latestAutopilot ? { autopilot: latestAutopilot } : {})
    });

  } catch (error: any) {
    const rawErrText = sanitizeErrorSnippet(String(error?.message || error || ''));
    const attemptSummary = Array.isArray(error?.agentAttempts) ? error.agentAttempts.join(' | ') : '';
    const diagnosticText = `${rawErrText} ${attemptSummary}`.trim();
    const lowerErr = diagnosticText.toLowerCase();

    console.error('[agent-chat] API error:', sanitizeErrorSnippet(diagnosticText));

    // 1. Invalid / unauthorized API key
    if (
      diagnosticText.includes('403') ||
      diagnosticText.includes('401') ||
      lowerErr.includes('api_key_invalid') ||
      lowerErr.includes('invalid api key') ||
      lowerErr.includes('permission_denied')
    ) {
      const keyErrMsg = 'Gemini API Key সঠিক নয় বা অনুমতি নেই।';
      return res.status(502).json({
        type: 'error',
        reply: keyErrMsg,
        message: keyErrMsg,
        error: 'API_KEY_INVALID',
        errorCode: 'API_KEY_INVALID'
      });
    }

    // 2. Upstream quota / rate limit exhausted
    if (
      diagnosticText.includes('429') ||
      lowerErr.includes('resource_exhausted') ||
      lowerErr.includes('quota')
    ) {
      const quotaErrMsg = 'Gemini API-এর কোটা/লিমিট শেষ হয়ে গেছে। অনুগ্রহ করে কিছুক্ষণ পর চেষ্টা করুন অথবা নতুন API Key যুক্ত করুন।';
      return res.status(503).json({
        type: 'error',
        reply: quotaErrMsg,
        message: quotaErrMsg,
        error: 'GEMINI_QUOTA_EXCEEDED',
        errorCode: 'GEMINI_QUOTA_EXCEEDED'
      });
    }

    // 3. Temporary overload / 503 unavailable
    if (
      diagnosticText.includes('503') ||
      lowerErr.includes('unavailable') ||
      lowerErr.includes('high demand') ||
      lowerErr.includes('overloaded')
    ) {
      const busyMsg = 'AI সার্ভার এখন ব্যস্ত আছে, অনুগ্রহ করে ১০–১৫ সেকেন্ড পর আবার চেষ্টা করুন।';
      return res.status(503).json({
        type: 'error',
        reply: busyMsg,
        message: busyMsg,
        error: 'AI_SERVICE_UNAVAILABLE',
        errorCode: 'AI_SERVICE_UNAVAILABLE'
      });
    }

    // 4. Other unexpected error with safe, short errorCode
    const statusMatch = diagnosticText.match(/\b(400|404|408|500|502|504)\b/);
    const derivedCode = statusMatch
      ? `AI_HTTP_${statusMatch[1]}`
      : lowerErr.includes('not_found')
        ? 'AI_MODEL_NOT_FOUND'
        : lowerErr.includes('timeout') || lowerErr.includes('abort')
          ? 'AI_TIMEOUT'
          : lowerErr.includes('fetch') || lowerErr.includes('network')
            ? 'AI_NETWORK_ERROR'
            : 'AGENT_INTERNAL_ERROR';

    const fallbackMsg = 'দুঃখিত, নির্দেশটি কার্যকর করার সময় একটি সমস্যা দেখা দিয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।';
    return res.status(500).json({
      type: 'error',
      reply: fallbackMsg,
      message: fallbackMsg,
      error: derivedCode,
      errorCode: derivedCode
    });
  }
}
