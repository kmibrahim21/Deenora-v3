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
 * Hard timeout wrapper so slow upstream SDK retries never hang Vercel functions
 */
function withTimeout<T>(promise: Promise<T>, ms: number, label = 'Operation'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Recursively convert Gemini uppercase tool schemas to standard lowercase OpenAI/Groq JSON Schema
 */
function toOpenAiJsonSchema(schema: any): any {
  if (Array.isArray(schema)) {
    return schema.map((item) => toOpenAiJsonSchema(item));
  }
  if (!schema || typeof schema !== 'object') {
    return schema;
  }

  const GEMINI_ONLY_KEYS = new Set(['nullable', 'propertyOrdering', 'example']);
  const out: Record<string, any> = {};

  for (const [k, v] of Object.entries(schema)) {
    if (GEMINI_ONLY_KEYS.has(k) || v === undefined) continue;

    if (k === 'type' && typeof v === 'string') {
      out.type = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const props: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, any>)) {
        props[pk] = toOpenAiJsonSchema(pv);
      }
      out.properties = props;
    } else if (k === 'items') {
      out.items = toOpenAiJsonSchema(v);
    } else if (v && typeof v === 'object') {
      out[k] = toOpenAiJsonSchema(v);
    } else {
      out[k] = v;
    }
  }

  if (!out.type && out.properties) {
    out.type = 'object';
  }
  return out;
}

/**
 * Recursively sanitize Gemini FunctionDeclaration parameter schemas:
 * strips unsupported keys (`additionalProperties`, `$schema`, `default`) and ensures
 * every OBJECT schema has non-empty `properties` so Gemini v1beta never rejects with 400.
 */
function sanitizeGeminiSchema(schema: any): any {
  if (Array.isArray(schema)) {
    return schema.map((item) => sanitizeGeminiSchema(item));
  }
  if (!schema || typeof schema !== 'object') {
    return schema;
  }

  const DISALLOWED_KEYS = new Set(['additionalProperties', '$schema', 'default']);
  const out: Record<string, any> = {};

  for (const [k, v] of Object.entries(schema)) {
    if (DISALLOWED_KEYS.has(k) || v === undefined) continue;

    if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const props: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, any>)) {
        props[pk] = sanitizeGeminiSchema(pv);
      }
      out.properties = props;
    } else if (k === 'items') {
      out.items = sanitizeGeminiSchema(v);
    } else if (v && typeof v === 'object') {
      out[k] = sanitizeGeminiSchema(v);
    } else {
      out[k] = v;
    }
  }

  const isObjectType = typeof out.type === 'string' && out.type.toUpperCase() === 'OBJECT';
  if (isObjectType) {
    if (!out.properties || typeof out.properties !== 'object' || Object.keys(out.properties).length === 0) {
      out.properties = {
        _unused: { type: 'STRING', description: 'Optional parameter' }
      };
    }
  }

  return out;
}

function sanitizeGeminiTools(decls: any[]): any[] {
  return decls.map((decl) => {
    const cleanDecl: Record<string, any> = {
      name: decl.name,
      description: decl.description
    };
    if (decl.parameters) {
      cleanDecl.parameters = sanitizeGeminiSchema(decl.parameters);
    }
    return cleanDecl;
  });
}

/**
 * Ensure Gemini `contents` always starts with role 'user' and strictly alternates user/model turns
 * by dropping leading model turns and merging consecutive same-role entries with '\n'.
 */
function normalizeGeminiContents(history: any, currentMessage: string): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  const normalized: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  if (Array.isArray(history)) {
    for (const h of history.slice(-10)) {
      const rawRole = String(h?.role || '').toLowerCase();
      const role: 'user' | 'model' =
        rawRole === 'ai' || rawRole === 'assistant' || rawRole === 'model' ? 'model' : 'user';
      const text = String(h?.text || h?.content || h?.message || h?.summary || '').trim();
      if (!text) continue;

      if (normalized.length === 0 && role === 'model') {
        continue;
      }

      const last = normalized[normalized.length - 1];
      if (last && last.role === role) {
        last.parts[0].text = `${last.parts[0].text}\n${text}`;
      } else {
        normalized.push({ role, parts: [{ text }] });
      }
    }
  }

  const userText = String(currentMessage || '').trim();
  if (userText) {
    const last = normalized[normalized.length - 1];
    if (last && last.role === 'user') {
      last.parts[0].text = `${last.parts[0].text}\n${userText}`;
    } else {
      normalized.push({ role: 'user', parts: [{ text: userText }] });
    }
  }

  return normalized;
}

function buildConfirmationPrompt(toolName: string, toolArgs: Record<string, any>): string {
  if (toolName === 'record_fee_payment') {
    return `ফি জমা দেওয়ার নিশ্চিতকরণ:\nটাকার পরিমাণ: ${toolArgs.amount} টাকা\nফি টাইপ: ${toolArgs.fee_head || 'মাসিক বেতন'}\nপেমেন্ট মেথড: ${toolArgs.payment_method || 'নগদ'}\n\nটাকা জমা করবো?`;
  }
  if (toolName === 'delete_student') {
    return `⚠️ সতর্কবার্তা: আপনি কি এই শিক্ষার্থীকে স্থায়ীভাবে ডিলিট করতে চান?\n\nডিলিট করবো?`;
  }
  if (toolName === 'delete_notice') {
    return `⚠️ সতর্কবার্তা: নোটিশটি মুছে ফেলতে চান? ডিলিট করবো?`;
  }
  if (toolName === 'publish_result') {
    return `পরীক্ষার ফলাফল অভিভাবক ও শিক্ষার্থীদের জন্য উন্মুক্ত (Publish) করতে চান? করবো?`;
  }
  return `এই কাজটি সম্পাদন করতে নিশ্চিত করুন। করবো?`;
}

/**
 * Single Groq chat/completions request with 12s AbortController timeout & 429 retry on llama-3.1-8b-instant
 */
async function callGroqApiOnce(
  groqKey: string,
  payload: {
    messages: any[];
    tools?: any[];
    tool_choice?: string;
    temperature?: number;
    max_tokens?: number;
  }
): Promise<any> {
  const groqModels = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];
  let lastErr: any = null;

  for (let idx = 0; idx < groqModels.length; idx++) {
    const model = groqModels[idx];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`
        },
        body: JSON.stringify({
          model,
          messages: payload.messages,
          temperature: payload.temperature ?? 0.2,
          max_tokens: payload.max_tokens ?? 700,
          ...(payload.tools && payload.tools.length > 0
            ? { tools: payload.tools, tool_choice: payload.tool_choice || 'auto' }
            : {})
        }),
        signal: controller.signal
      });

      clearTimeout(timer);

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        const httpErr = new Error(`Groq ${model} HTTP ${resp.status}: ${errText.slice(0, 200)}`);
        if (idx === 0) {
          console.warn(`[agent-chat] Groq ${model} returned HTTP ${resp.status}, retrying with ${groqModels[1]}...`);
          lastErr = httpErr;
          continue;
        }
        throw httpErr;
      }

      return await resp.json();
    } catch (err: any) {
      clearTimeout(timer);
      lastErr = err;
      const isAbort = err?.name === 'AbortError' || String(err?.message || '').includes('aborted');
      if (isAbort) {
        lastErr = new Error(`Groq ${model} timed out after 12000ms`);
      }
      if (idx === 0) {
        console.warn(`[agent-chat] Groq ${model} failed (${summarizeModelError(lastErr)}), retrying with ${groqModels[1]}...`);
        continue;
      }
      break;
    }
  }

  throw lastErr;
}

/**
 * Full Groq multi-round function-calling engine mirroring Gemini tool execution, confirmation, audit, and autopilot
 */
async function callGroqWithTools(params: {
  groqKey: string;
  systemPrompt: string;
  history: any[];
  message: string;
  toolDeclarations: any[];
  instituteId: string;
  userRole: string;
  adminId: string;
  keyMode: string;
  supabase: any;
}): Promise<{
  reply: string;
  executed_tools?: number;
  confirmation_required?: boolean;
  confirmation_call?: { name: string; args: Record<string, any>; id?: string };
  autopilot?: {
    target_view: string;
    action_label: string;
    prefill_hints?: Record<string, string | number>;
    steps: Array<{
      target_view: string;
      action_label: string;
      prefill_hints?: Record<string, string | number>;
    }>;
  };
}> {
  const {
    groqKey,
    systemPrompt,
    history,
    message,
    toolDeclarations,
    instituteId,
    userRole,
    adminId,
    keyMode,
    supabase
  } = params;

  const openAiMessages: any[] = [{ role: 'system', content: systemPrompt }];

  if (Array.isArray(history)) {
    history.slice(-10).forEach((h: any) => {
      const rawRole = String(h.role || '').toLowerCase();
      const role = rawRole === 'ai' || rawRole === 'assistant' || rawRole === 'model' ? 'assistant' : 'user';
      const text = String(h.text || h.content || h.message || h.summary || '').trim();
      if (text) {
        openAiMessages.push({ role, content: text });
      }
    });
  }

  openAiMessages.push({ role: 'user', content: String(message) });

  const openAiTools = (toolDeclarations || []).map((decl: any) => ({
    type: 'function',
    function: {
      name: decl.name,
      description: decl.description || '',
      parameters: toOpenAiJsonSchema(decl.parameters || { type: 'object', properties: {} })
    }
  }));

  let executedToolsCount = 0;
  const autopilotSteps: Array<{
    target_view: string;
    action_label: string;
    prefill_hints?: Record<string, string | number>;
  }> = [];

  let finalText = '';

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const json = await callGroqApiOnce(groqKey, {
      messages: openAiMessages,
      tools: round < MAX_TOOL_ROUNDS ? openAiTools : undefined,
      tool_choice: round < MAX_TOOL_ROUNDS ? 'auto' : undefined,
      temperature: 0.2,
      max_tokens: 700
    });

    const choiceMsg = json?.choices?.[0]?.message || {};
    const toolCalls = Array.isArray(choiceMsg.tool_calls) ? choiceMsg.tool_calls : [];

    if (toolCalls.length === 0 || round === MAX_TOOL_ROUNDS) {
      finalText = typeof choiceMsg.content === 'string' ? choiceMsg.content.trim() : '';
      break;
    }

    // Record assistant tool_calls message
    openAiMessages.push({
      role: 'assistant',
      content: choiceMsg.content || null,
      tool_calls: toolCalls
    });

    for (const tc of toolCalls) {
      const toolName = String(tc?.function?.name || '').trim();
      let parsedArgs: Record<string, any> = {};
      try {
        parsedArgs = tc?.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }

      if (!toolName) continue;

      if (userRole === 'madrasah_admin' && SUPER_ADMIN_ONLY_TOOLS.has(toolName)) {
        return {
          reply: 'দুঃখিত, এই প্ল্যাটফর্ম অপারেশনটি শুধুমাত্র সুপার অ্যাডমিনের জন্য সংরক্ষিত।'
        };
      }

      if (CONFIRM_REQUIRED_TOOLS.has(toolName)) {
        return {
          confirmation_required: true,
          confirmation_call: {
            name: toolName,
            args: parsedArgs,
            id: tc.id
          },
          reply: buildConfirmationPrompt(toolName, parsedArgs)
        };
      }

      const toolResult = await executeAgentTool(toolName, parsedArgs, instituteId, userRole);
      executedToolsCount++;

      if (toolResult?.ui_autopilot && toolResult.ui_autopilot.target_view) {
        autopilotSteps.push(toolResult.ui_autopilot);
      }

      await recordAuditAction(supabase, {
        institute_id: instituteId,
        admin_id: adminId,
        tool_name: toolName,
        params: parsedArgs,
        result_summary: JSON.stringify(toolResult).slice(0, 300),
        mode: `${keyMode}:groq`
      });

      openAiMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: toolName,
        content: JSON.stringify(toolResult)
      });
    }
  }

  const latestAutopilot =
    autopilotSteps.length > 0
      ? { ...autopilotSteps[autopilotSteps.length - 1], steps: autopilotSteps }
      : undefined;

  return {
    reply: finalText || (latestAutopilot ? 'আপনাকে সংশ্লিষ্ট পেজে নিয়ে যাচ্ছি।' : 'কাজটি সম্পন্ন হয়েছে ✅'),
    executed_tools: executedToolsCount,
    ...(latestAutopilot ? { autopilot: latestAutopilot } : {})
  };
}

/**
 * Last-resort zero-failure local autopilot detector — ONLY for explicit navigation/action requests
 * Never hijacks data/count questions (কত, কয়জন, মোট, হিসাব বলো, ?)
 */
function detectLocalAutopilotIntent(rawMessage: string): { target_view: string; action_label: string } | null {
  const text = String(rawMessage || '').trim().toLowerCase();
  if (!text) return null;

  // Never hijack data/summary questions into page navigation
  const dataQuestionRegex = /(\?|কত|কয়জন|কয়জন|মোট|হিসাব\s*বলো|তথ্য\s*দাও|রিপোর্ট\s*বলো|how\s+many|how\s+much|total\b)/i;
  if (dataQuestionRegex.test(text)) {
    return null;
  }

  // Require an explicit navigation or form-opening action verb
  const navActionVerbRegex =
    /(যাও|নিয়ে\s*যাও|নিয়ে\s*যাও|চলো|খোলো|খুলে\s*দাও|ওপেন|পেজে|ফর্ম|ভর্তি\s*করো|তৈরি\s*করো|সেটিং|\bgo\s*to\b|\bopen\b|\bnavigate\b)/i;
  if (!navActionVerbRegex.test(text)) {
    return null;
  }

  const rules: Array<{ target_view: string; action_label: string; patterns: RegExp[] }> = [
    {
      target_view: 'final-results',
      action_label: 'ফাইনাল রেজাল্ট পেজ খোলা হচ্ছে',
      patterns: [/ফাইনাল\s*রেজাল্ট/i, /বার্ষিক\s*ফলাফল/i, /final[\s-]*results?/i, /combined\s*result/i]
    },
    {
      target_view: 'student-form',
      action_label: 'নতুন শিক্ষার্থী ভর্তি ফর্ম খোলা হচ্ছে',
      patterns: [/নতুন\s*(ছাত্র|শিক্ষার্থী)/i, /ভর্তি/i, /add\s*student/i, /new\s*student/i, /admission/i]
    },
    {
      target_view: 'voice-broadcast',
      action_label: 'ভয়েস ব্রডকাস্ট পেজ খোলা হচ্ছে',
      patterns: [/ভয়েস\s*ব্রডকাস্ট/i, /voice[\s-]*broadcast/i]
    },
    {
      target_view: 'wallet-sms',
      action_label: 'এসএমএস ওয়ালেট পেজ খোলা হচ্ছে',
      patterns: [/এসএমএস/i, /\bsms\b/i, /ওয়ালেট/i]
    },
    {
      target_view: 'hifz-tracker',
      action_label: 'হিফজ ট্র্যাকার খোলা হচ্ছে',
      patterns: [/হিফজ/i, /\bhifz\b/i]
    },
    {
      target_view: 'accounting',
      action_label: 'হিসাব ও ফি পেজ খোলা হচ্ছে',
      patterns: [/হিসাব/i, /অ্যাকাউন্টিং/i, /ফি/i, /বেতন/i, /accounting/i, /\bfees?\b/i]
    },
    {
      target_view: 'attendance',
      action_label: 'হাজিরা পেজ খোলা হচ্ছে',
      patterns: [/হাজিরা/i, /উপস্থিতি/i, /attendance/i]
    },
    {
      target_view: 'exams',
      action_label: 'পরীক্ষা ও রেজাল্ট পেজ খোলা হচ্ছে',
      patterns: [/পরীক্ষা/i, /রেজাল্ট/i, /ফলাফল/i, /\bexams?\b/i, /\bresults?\b/i]
    },
    {
      target_view: 'notices',
      action_label: 'নোটিশ ও মেসেজ পেজ খোলা হচ্ছে',
      patterns: [/নোটিশ/i, /মেসেজ/i, /বার্তা/i, /\bnotices?\b/i, /\bmessages?\b/i]
    },
    {
      target_view: 'classes',
      action_label: 'শ্রেণি ও ক্লাস তালিকা খোলা হচ্ছে',
      patterns: [/শ্রেণি/i, /শ্রেণী/i, /ক্লাস/i, /জামাত/i, /\bclass(es)?\b/i]
    },
    {
      target_view: 'students',
      action_label: 'শিক্ষার্থী তালিকা খোলা হচ্ছে',
      patterns: [/ছাত্র/i, /শিক্ষার্থী/i, /স্টুডেন্ট/i, /\bstudents?\b/i]
    },
    {
      target_view: 'settings',
      action_label: 'সেটিংস পেজ খোলা হচ্ছে',
      patterns: [/সেটিংস/i, /প্রোফাইল/i, /\bsettings?\b/i]
    }
  ];

  for (const rule of rules) {
    if (rule.patterns.some((rx) => rx.test(text))) {
      return { target_view: rule.target_view, action_label: rule.action_label };
    }
  }
  return null;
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
  if (upper.includes('TIMED OUT') || upper.includes('TIMEOUT') || upper.includes('ABORT')) reason = 'TIMEOUT';
  else if (upper.includes('API_KEY_INVALID') || upper.includes('INVALID API KEY')) reason = 'API_KEY_INVALID';
  else if (upper.includes('PERMISSION_DENIED')) reason = 'PERMISSION_DENIED';
  else if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA')) reason = 'RESOURCE_EXHAUSTED';
  else if (upper.includes('UNAVAILABLE') || upper.includes('HIGH DEMAND') || upper.includes('OVERLOADED')) reason = 'UNAVAILABLE';
  else if (upper.includes('NOT_FOUND')) reason = 'NOT_FOUND';
  else if (upper.includes('INTERNAL')) reason = 'INTERNAL';

  const statusMatch =
    String(status).match(/\b(400|401|403|404|429|500|502|503|504)\b/) ||
    rawMsg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  const codeStr = statusMatch ? statusMatch[1] : '';

  if (codeStr && reason) return `${codeStr} ${reason}`;
  if (codeStr) return `${codeStr} ${rawMsg.slice(0, 60)}`;
  if (reason) return reason;
  return rawMsg.slice(0, 80);
}

const ACTIVE_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-flash-latest'
];

let discoveredFlashModel: string | null = null;

async function discoverAvailableFlashModel(
  ai: GoogleGenAI,
  alreadyTried: Set<string>
): Promise<string | null> {
  try {
    const pager = await withTimeout(ai.models.list(), 5000, 'models.list');
    const excludedTokens = ['tts', 'image', 'audio', 'embedding'];

    for await (const modelInfo of pager) {
      const rawName = String((modelInfo as any)?.name || '').trim();
      if (!rawName) continue;
      const cleanName = rawName.replace(/^models\//i, '');
      const lowerName = cleanName.toLowerCase();

      if (!lowerName.includes('flash')) continue;
      if (excludedTokens.some((tok) => lowerName.includes(tok))) continue;
      if (alreadyTried.has(cleanName)) continue;

      const supportedActions = (modelInfo as any)?.supportedActions;
      if (
        Array.isArray(supportedActions) &&
        supportedActions.length > 0 &&
        !supportedActions.some((a: any) => String(a).toLowerCase().includes('generatecontent'))
      ) {
        continue;
      }

      return cleanName;
    }
  } catch (listErr: any) {
    console.warn('[agent-chat] Dynamic model discovery failed:', summarizeModelError(listErr));
  }
  return null;
}

/**
 * Fast Gemini generation helper: 8s per-model Promise.race timeout across ACTIVE_GEMINI_MODELS
 * with self-healing dynamic model discovery on 404/NOT_FOUND
 */
async function generateContentSafe(ai: GoogleGenAI, requestOptions: any) {
  const candidateModels = discoveredFlashModel
    ? [discoveredFlashModel, ...ACTIVE_GEMINI_MODELS.filter((m) => m !== discoveredFlashModel)]
    : [...ACTIVE_GEMINI_MODELS];

  const triedModels = new Set<string>();
  const attempts: string[] = [];
  let lastError: any = null;
  let sawNotFound = false;

  for (const model of candidateModels) {
    triedModels.add(model);
    try {
      const res = await Promise.race([
        ai.models.generateContent({
          ...requestOptions,
          model
        }),
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error(`${model} timed out after 8000ms`)), 8000);
        })
      ]);
      return res;
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || err);
      const upperMsg = msg.toUpperCase();
      const shortReason = summarizeModelError(err);
      attempts.push(`${model}: ${shortReason}`);

      if (msg.includes('404') || upperMsg.includes('NOT_FOUND')) {
        sawNotFound = true;
        if (discoveredFlashModel === model) {
          discoveredFlashModel = null;
        }
      }

      const isFallbackError =
        msg.includes('404') ||
        upperMsg.includes('NOT_FOUND') ||
        msg.includes('429') ||
        upperMsg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('500') ||
        msg.includes('503') ||
        upperMsg.includes('UNAVAILABLE') ||
        upperMsg.includes('HIGH DEMAND') ||
        upperMsg.includes('OVERLOADED') ||
        upperMsg.includes('TIMED OUT') ||
        upperMsg.includes('TIMEOUT');

      if (isFallbackError) {
        console.warn(`[agent-chat] Gemini ${model} failed (${shortReason}), moving to next model...`);
        continue;
      }

      // Stop early on hard auth errors (401/403/API_KEY_INVALID)
      break;
    }
  }

  // Self-healing dynamic model discovery when all listed models failed with 404/NOT_FOUND
  if (sawNotFound) {
    const discovered = await discoverAvailableFlashModel(ai, triedModels);
    if (discovered) {
      console.warn(`[agent-chat] Discovered active flash model via models.list(): ${discovered}`);
      try {
        const res = await Promise.race([
          ai.models.generateContent({
            ...requestOptions,
            model: discovered
          }),
          new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error(`${discovered} timed out after 8000ms`)), 8000);
          })
        ]);
        discoveredFlashModel = discovered;
        return res;
      } catch (discErr: any) {
        lastError = discErr;
        attempts.push(`${discovered} (discovered): ${summarizeModelError(discErr)}`);
      }
    }
  }

  console.error('[agent-chat] All Gemini models failed:', attempts.join(' | '));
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

    // Verify key with Gemini test call using active Gemini 3 fallback chain (8s JS Promise.race timeout)
    try {
      const testAi = new GoogleGenAI({ apiKey: cleanedKey });
      await generateContentSafe(testAi, { contents: 'ping' });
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

    // Dual-mode Key resolution (allow Groq-only execution if GEMINI_API_KEY is missing while GROQ_API_KEY is set)
    const groqKey = (process.env.GROQ_API_KEY || '').trim();
    const keyResolution = await getKeyForInstitute(supabase, institute);
    if (keyResolution.error === 'QUOTA_EXCEEDED') {
      return res.status(200).json({
        error: 'QUOTA_EXCEEDED',
        reply: 'আজকের ফ্রি ব্যবহারের লিমিট (৫০ টি প্রশ্ন) শেষ হয়েছে। অনুগ্রহ করে আগামীকাল আবার চেষ্টা করুন।'
      });
    }

    const hasGeminiKey = Boolean(keyResolution.key && !keyResolution.error);
    if (!hasGeminiKey && !groqKey) {
      const localNav = detectLocalAutopilotIntent(String(message || ''));
      if (localNav) {
        return res.status(200).json({
          reply: 'আপনাকে সংশ্লিষ্ট পেজে নিয়ে যাচ্ছি।',
          autopilot: {
            target_view: localNav.target_view,
            action_label: localNav.action_label,
            prefill_hints: {}
          }
        });
      }
      return res.status(500).json({
        type: 'error',
        reply: 'AI সেবা সাময়িকভাবে অনুপলব্ধ। অনুগ্রহ করে কিছু সময় পর চেষ্টা করুন।',
        message: 'AI সেবা সাময়িকভাবে অনুপলব্ধ। অনুগ্রহ করে কিছু সময় পর চেষ্টা করুন।',
        errorCode: 'AI_KEY_NOT_CONFIGURED'
      });
    }

    const adminName = agentAuth.fullName || bodyAdminName || institute.name || 'Admin';
    const todayStr = getDhakaDate();

    // Filter tools strictly by role so madrasah_admin never sees or invokes Super Admin platform tools
    const roleScopedToolDeclarations =
      userRole === 'madrasah_admin'
        ? AGENT_TOOLS_DECLARATIONS.filter((decl) => !SUPER_ADMIN_ONLY_TOOLS.has(decl.name))
        : AGENT_TOOLS_DECLARATIONS;

    // Initialize Gemini AI only when a Gemini key is available (8s timeout enforced via JS Promise.race)
    const ai = hasGeminiKey
      ? new GoogleGenAI({ apiKey: keyResolution.key! })
      : null;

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

      const confirmInstruction = `Admin বলেছে 'হ্যাঁ' এবং কাজটি সম্পন্ন হয়েছে। Tool: ${confirmedCall.name}, Tool Result: ${JSON.stringify(toolResult)}। এডমিনকে বাংলায় সংক্ষেপে নিশ্চিত করো কাজ হয়ে গেছে এবং মূল তথ্য দাও।`;
      let replyText = '';

      if (ai) {
        try {
          const followupResponse = await generateContentSafe(ai, {
            contents: [{ role: 'user', parts: [{ text: confirmInstruction }] }],
            config: { systemInstruction: systemPrompt }
          });
          replyText = followupResponse.text || '';
        } catch (err) {
          console.warn('[agent-chat] Gemini confirmation summary failed, checking Groq fallback...');
        }
      }

      if (!replyText && groqKey) {
        try {
          const groqJson = await callGroqApiOnce(groqKey, {
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: confirmInstruction }
            ],
            temperature: 0.2,
            max_tokens: 400
          });
          replyText = String(groqJson?.choices?.[0]?.message?.content || '').trim();
        } catch {
          replyText = '';
        }
      }

      const confirmAutopilot = toolResult?.ui_autopilot
        ? { ...toolResult.ui_autopilot, steps: [toolResult.ui_autopilot] }
        : undefined;

      return res.status(200).json({
        reply: replyText || 'কাজটি সফলভাবে সম্পন্ন হয়েছে ✅',
        tool_executed: confirmedCall.name,
        result: toolResult,
        ...(confirmAutopilot ? { autopilot: confirmAutopilot } : {})
      });
    }

    // ------------------------------------------------------------------------
    // CASE 2: REGULAR CHAT MESSAGE — GEMINI (7s/model) -> GROQ TOOLS -> LOCAL AUTOPILOT
    // ------------------------------------------------------------------------
    let geminiError: any = null;

    if (ai) {
      try {
        const sanitizedGeminiTools = sanitizeGeminiTools(roleScopedToolDeclarations);
        const contents: any[] = normalizeGeminiContents(history, String(message));

        let currentResponse = await generateContentSafe(ai, {
          contents,
          config: {
            systemInstruction: systemPrompt,
            tools: [{
              functionDeclarations: sanitizedGeminiTools
            }]
          }
        });

        let executedToolsCount = 0;
        const autopilotSteps: Array<{
          target_view: string;
          action_label: string;
          prefill_hints?: Record<string, string | number>;
        }> = [];

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          const functionCalls = currentResponse.functionCalls;
          if (!functionCalls || functionCalls.length === 0) {
            break;
          }

          const call = functionCalls[0];
          const toolName = call.name;
          const toolArgs = call.args || {};

          if (userRole === 'madrasah_admin' && SUPER_ADMIN_ONLY_TOOLS.has(toolName)) {
            return res.status(200).json({
              reply: 'দুঃখিত, এই প্ল্যাটফর্ম অপারেশনটি শুধুমাত্র সুপার অ্যাডমিনের জন্য সংরক্ষিত।'
            });
          }

          if (CONFIRM_REQUIRED_TOOLS.has(toolName)) {
            return res.status(200).json({
              confirmation_required: true,
              confirmation_call: {
                name: toolName,
                args: toolArgs,
                id: call.id
              },
              reply: buildConfirmationPrompt(toolName, toolArgs)
            });
          }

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

          currentResponse = await generateContentSafe(ai, {
            contents,
            config: {
              systemInstruction: systemPrompt,
              tools: [{
                functionDeclarations: sanitizedGeminiTools
              }]
            }
          });
        }

        if (keyResolution.mode === 'shared' && executedToolsCount > 0) {
          await incrementSharedUsage(supabase, institute.id, institute);
        }

        const finalReply = currentResponse.text || 'কাজটি সম্পন্ন হয়েছে ✅';
        const latestAutopilot =
          autopilotSteps.length > 0
            ? { ...autopilotSteps[autopilotSteps.length - 1], steps: autopilotSteps }
            : undefined;

        return res.status(200).json({
          reply: finalReply,
          executed_tools: executedToolsCount,
          ...(latestAutopilot ? { autopilot: latestAutopilot } : {})
        });
      } catch (err: any) {
        geminiError = err;
        console.warn('[agent-chat] Gemini path failed, attempting Groq tool-calling fallback...');
      }
    }

    // Fallback 1: Full Groq function-calling engine (12s AbortController timeout, 429 retry on llama-3.1-8b-instant)
    if (groqKey) {
      try {
        const groqResult = await callGroqWithTools({
          groqKey,
          systemPrompt,
          history,
          message: String(message),
          toolDeclarations: roleScopedToolDeclarations,
          instituteId: institute.id,
          userRole,
          adminId,
          keyMode: keyResolution.mode,
          supabase
        });

        if (keyResolution.mode === 'shared' && (groqResult.executed_tools || 0) > 0) {
          await incrementSharedUsage(supabase, institute.id, institute);
        }

        return res.status(200).json(groqResult);
      } catch (groqErr: any) {
        const groqSummary = summarizeModelError(groqErr);
        console.error('[agent-chat] Groq tool-calling engine failed:', groqSummary);
        if (geminiError && typeof geminiError === 'object') {
          const prev = Array.isArray((geminiError as any).agentAttempts) ? (geminiError as any).agentAttempts : [];
          (geminiError as any).agentAttempts = [...prev, `groq: ${groqSummary}`];
        } else {
          geminiError = groqErr;
        }
      }
    }

    // Fallback 2 (Last Resort): Instant zero-failure local autopilot navigation
    const localNav = detectLocalAutopilotIntent(String(message || ''));
    if (localNav) {
      console.warn(`[agent-chat] Both LLMs unavailable; executing local autopilot fallback -> ${localNav.target_view}`);
      return res.status(200).json({
        reply: 'আপনাকে সংশ্লিষ্ট পেজে নিয়ে যাচ্ছি।',
        autopilot: {
          target_view: localNav.target_view,
          action_label: localNav.action_label,
          prefill_hints: {}
        }
      });
    }

    throw geminiError || new Error('All AI providers unavailable');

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
