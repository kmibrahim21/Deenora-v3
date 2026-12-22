import type { VercelRequest, VercelResponse } from '@vercel/node';
import { GoogleGenAI } from '@google/genai';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import { encryptApiKey, decryptApiKey, maskApiKey } from '../lib/agent-crypto.js';
import {
  AGENT_TOOLS_DECLARATIONS,
  CONFIRM_REQUIRED_TOOLS,
  SUPER_ADMIN_ONLY_TOOLS,
  InstitutionContextSnapshot,
  allocateAutoRegNumbers,
  buildAgentSystemPrompt,
  checkInstitutionStudentLimit,
  executeAgentTool,
  insertStudentsBatch,
  normalizeBdPhone,
  parseBanglaNumber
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

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

/**
 * Ensure Gemini `contents` always starts with role 'user' and strictly alternates user/model turns
 * by dropping leading model turns and merging consecutive same-role entries with '\n'.
 * Attaches optional multimodal image inlineData to the final user turn.
 */
function normalizeGeminiContents(
  history: any,
  currentMessage: string,
  imageAttachment?: { mimeType: string; data: string } | null
): Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> {
  const normalized: Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> = [];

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
      if (last && last.role === role && 'text' in last.parts[0]) {
        last.parts[0].text = `${last.parts[0].text}\n${text}`;
      } else {
        normalized.push({ role, parts: [{ text }] });
      }
    }
  }

  const userText = String(currentMessage || '').trim();
  const hasImage = Boolean(imageAttachment && imageAttachment.data);

  if (userText || hasImage) {
    const last = normalized[normalized.length - 1];
    if (last && last.role === 'user') {
      if (userText) {
        if ('text' in last.parts[0]) {
          last.parts[0].text = `${last.parts[0].text}\n${userText}`;
        } else {
          last.parts.push({ text: userText });
        }
      }
      if (hasImage && imageAttachment) {
        last.parts.push({
          inlineData: {
            mimeType: imageAttachment.mimeType || 'image/jpeg',
            data: imageAttachment.data
          }
        });
      }
    } else {
      const parts: GeminiPart[] = [];
      if (hasImage && imageAttachment) {
        parts.push({
          inlineData: {
            mimeType: imageAttachment.mimeType || 'image/jpeg',
            data: imageAttachment.data
          }
        });
      }
      if (userText) {
        parts.push({ text: userText });
      }
      normalized.push({ role: 'user', parts });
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
  data_changed?: boolean;
  ui_card?: any;
  confirmation_required?: boolean;
  confirmation_call?: { name: string; args: Record<string, any>; id?: string };
  autopilot?: {
    target_view: string;
    action_label: string;
    click_target?: string;
    prefill_hints?: Record<string, string | number>;
    steps: Array<{
      target_view: string;
      action_label: string;
      click_target?: string;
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
  let anyDataChanged = false;
  const autopilotSteps: Array<{
    target_view: string;
    action_label: string;
    click_target?: string;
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
      if (toolResult?.data_changed) anyDataChanged = true;

      if (toolResult?.ui_autopilot && toolResult.ui_autopilot.target_view) {
        autopilotSteps.push(toolResult.ui_autopilot);
      }

      // Non-blocking audit log
      void recordAuditAction(supabase, {
        institute_id: instituteId,
        admin_id: adminId,
        tool_name: toolName,
        params: parsedArgs,
        result_summary: JSON.stringify(toolResult).slice(0, 300),
        mode: `${keyMode}:groq`
      }).catch(() => {});

      // Single-round direct_reply short-circuit — skip slow 2nd LLM call
      if (typeof toolResult?.direct_reply === 'string' && toolResult.direct_reply.trim() && toolCalls.length === 1) {
        const directAutopilot =
          autopilotSteps.length > 0
            ? { ...autopilotSteps[autopilotSteps.length - 1], steps: autopilotSteps }
            : undefined;
        return {
          reply: toolResult.direct_reply.trim(),
          executed_tools: executedToolsCount,
          data_changed: anyDataChanged,
          ...(toolResult?.ui_card ? { ui_card: toolResult.ui_card } : {}),
          ...(directAutopilot ? { autopilot: directAutopilot } : {})
        };
      }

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
    data_changed: anyDataChanged,
    ...(latestAutopilot ? { autopilot: latestAutopilot } : {})
  };
}

/**
 * Clean text for Cloud Bengali TTS: strip emojis, markdown, and trim to <= 240 chars
 */
function cleanTextForTts(raw: string): string {
  const noEmojis = String(raw || '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
    .replace(/[✅⚠️❌✔️✨📌📍🔔💡🎉👍🙏]/g, '')
    .replace(/[*_`#~>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/৳\s*/g, 'টাকা ')
    .replace(/\s+/g, ' ')
    .trim();

  if (noEmojis.length <= 240) return noEmojis;
  const cut = noEmojis.slice(0, 240);
  const lastBreak = Math.max(cut.lastIndexOf('।'), cut.lastIndexOf('.'), cut.lastIndexOf(' '));
  return (lastBreak > 120 ? cut.slice(0, lastBreak + 1) : cut).trim();
}

function splitTtsChunks(text: string, maxLen = 170): string[] {
  const chunks: string[] = [];
  const sentences = text
    .split(/(?<=[।.?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let current = '';
  for (const sentence of sentences) {
    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const words = sentence.split(/\s+/);
      let part = '';
      for (const word of words) {
        if ((part ? `${part} ${word}` : word).length <= maxLen) {
          part = part ? `${part} ${word}` : word;
        } else {
          if (part) chunks.push(part);
          part = word.slice(0, maxLen);
        }
      }
      if (part) chunks.push(part);
      continue;
    }

    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= maxLen) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text.slice(0, maxLen)];
}

function wrapPcmAsWav(pcm: Buffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16): Buffer {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * 0.15s Fast-Path for pure navigation / in-page tab commands (skips LLM completely)
 */
function detectFastPathNavigation(
  rawMessage: string
): { reply: string; autopilot: { target_view: string; action_label: string; click_target?: string } } | null {
  const text = String(rawMessage || '')
    .replace(/\u09AF\u09BC/g, 'য়')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!text || text.length > 90) return null;

  // Never hijack numeric/amount commands, questions, or DB creation/mutation requests
  if (/[0-9০-৯]|টাকা|৳/.test(text)) return null;
  if (/(\?|কত|কয়জন|মোট|হিসাব\s*বলো|তথ্য\s*দাও|রিপোর্ট\s*বলো|তালিকা\s*বলো|কে\s*কে|how\s+many|how\s+much|\btotal\b)/i.test(text)) {
    return null;
  }
  if (/(ভর্তি\s*করো|তৈরি\s*করো|বানাও|সেট\s*করো|সেটিং\s*করো|জমা\s*করো|যোগ\s*করো|লিখে\s*রাখো|হিসাবভুক্ত|মুছে|ডিলিট|আপডেট|এডিট|প্রকাশ\s*করো|দাও\s*তো)/i.test(text)) {
    return null;
  }

  // Must express an explicit navigation / opening verb
  const hasNavVerb = /(যাও|নিয়ে\s*যাও|খোলো|খুলে\s*দাও|ওপেন|চলো|দেখাও|\bgo\s*to\b|\bopen\b|\bnavigate\b)/i.test(text);
  if (!hasNavVerb) return null;

  const fastRules: Array<{
    target_view: string;
    action_label: string;
    click_target?: string;
    reply: string;
    patterns: RegExp[];
  }> = [
    {
      target_view: 'accounting',
      action_label: 'ফি সেটিংস খুলছি',
      click_target: 'ফি সেটিংস',
      reply: 'ফি সেটিংস খুলে দিচ্ছি।',
      patterns: [/ফি\s*সেটিং/i, /fee\s*settings?/i]
    },
    {
      target_view: 'accounting',
      action_label: 'দান ও অনুদান খুলছি',
      click_target: 'দান ও অনুদান',
      reply: 'দান ও অনুদান অংশ খুলে দিচ্ছি।',
      patterns: [/দান/i, /অনুদান/i, /donation/i]
    },
    {
      target_view: 'accounting',
      action_label: 'শিক্ষক বেতন খুলছি',
      click_target: 'শিক্ষক বেতন',
      reply: 'শিক্ষক বেতন অংশ খুলে দিচ্ছি।',
      patterns: [/শিক্ষক\s*বেতন/i, /স্টাফ\s*বেতন/i, /payroll/i, /salary/i]
    },
    {
      target_view: 'accounting',
      action_label: 'লেনদেন খুলছি',
      click_target: 'লেনদেন',
      reply: 'লেনদেন অংশ খুলে দিচ্ছি।',
      patterns: [/লেনদেন/i, /transactions?/i]
    },
    {
      target_view: 'accounting',
      action_label: 'লেনদেনের ইতিহাস খুলছি',
      click_target: 'ইতিহাস',
      reply: 'ইতিহাস অংশ খুলে দিচ্ছি।',
      patterns: [/ইতিহাস/i, /history/i]
    },
    {
      target_view: 'accounting',
      action_label: 'হিসাব পেজ খুলছি',
      reply: 'হিসাব পেজে নিয়ে যাচ্ছি।',
      patterns: [/হিসাব/i, /অ্যাকাউন্টিং/i, /accounting/i, /\bfees?\b/i]
    },
    {
      target_view: 'final-results',
      action_label: 'ফাইনাল রেজাল্ট খুলছি',
      reply: 'ফাইনাল রেজাল্ট পেজে নিয়ে যাচ্ছি।',
      patterns: [/ফাইনাল\s*রেজাল্ট/i, /বার্ষিক\s*ফলাফল/i, /final[\s-]*results?/i]
    },
    {
      target_view: 'student-form',
      action_label: 'ভর্তি ফর্ম খুলছি',
      reply: 'নতুন শিক্ষার্থী ভর্তি ফর্ম খুলে দিচ্ছি।',
      patterns: [/ভর্তি/i, /নতুন\s*(শিক্ষার্থী|ছাত্র)/i, /admission/i]
    },
    {
      target_view: 'voice-broadcast',
      action_label: 'ভয়েস ব্রডকাস্ট খুলছি',
      reply: 'ভয়েস ব্রডকাস্ট পেজে নিয়ে যাচ্ছি।',
      patterns: [/ভয়েস\s*ব্রডকাস্ট/i, /voice[\s-]*broadcast/i]
    },
    {
      target_view: 'wallet-sms',
      action_label: 'এসএমএস ওয়ালেট খুলছি',
      reply: 'এসএমএস পেজে নিয়ে যাচ্ছি।',
      patterns: [/এসএমএস/i, /\bsms\b/i, /ওয়ালেট/i]
    },
    {
      target_view: 'hifz-tracker',
      action_label: 'হিফজ ট্র্যাকার খুলছি',
      reply: 'হিফজ ট্র্যাকার খুলে দিচ্ছি।',
      patterns: [/হিফজ/i, /হিফয/i, /\bhifz\b/i]
    },
    {
      target_view: 'home',
      action_label: 'ড্যাশবোর্ড খুলছি',
      reply: 'ড্যাশবোর্ডে নিয়ে যাচ্ছি।',
      patterns: [/ড্যাশবোর্ড/i, /হোম/i, /\bhome\b/i, /\bdashboard\b/i]
    },
    {
      target_view: 'attendance',
      action_label: 'হাজিরা পেজ খুলছি',
      reply: 'হাজিরা পেজে নিয়ে যাচ্ছি।',
      patterns: [/হাজিরা/i, /উপস্থিতি/i, /attendance/i]
    },
    {
      target_view: 'exams',
      action_label: 'পরীক্ষা পেজ খুলছি',
      reply: 'পরীক্ষা পেজে নিয়ে যাচ্ছি।',
      patterns: [/পরীক্ষা/i, /রেজাল্ট/i, /ফলাফল/i, /\bexams?\b/i, /\bresults?\b/i]
    },
    {
      target_view: 'notices',
      action_label: 'নোটিশ পেজ খুলছি',
      reply: 'নোটিশ পেজে নিয়ে যাচ্ছি।',
      patterns: [/নোটিশ/i, /মেসেজ/i, /\bnotices?\b/i]
    },
    {
      target_view: 'classes',
      action_label: 'ক্লাস তালিকা খুলছি',
      reply: 'ক্লাস তালিকায় নিয়ে যাচ্ছি।',
      patterns: [/ক্লাস/i, /শ্রেণি/i, /শ্রেণী/i, /জামাত/i, /\bclass(es)?\b/i]
    },
    {
      target_view: 'students',
      action_label: 'শিক্ষার্থী তালিকা খুলছি',
      reply: 'শিক্ষার্থী তালিকায় নিয়ে যাচ্ছি।',
      patterns: [/শিক্ষার্থী/i, /ছাত্র/i, /স্টুডেন্ট/i, /\bstudents?\b/i]
    },
    {
      target_view: 'settings',
      action_label: 'সেটিংস পেজ খুলছি',
      reply: 'সেটিংস পেজে নিয়ে যাচ্ছি।',
      patterns: [/সেটিংস/i, /প্রোফাইল/i, /\bsettings?\b/i]
    }
  ];

  for (const rule of fastRules) {
    if (rule.patterns.some((rx) => rx.test(text))) {
      return {
        reply: rule.reply,
        autopilot: {
          target_view: rule.target_view,
          action_label: rule.action_label,
          ...(rule.click_target ? { click_target: rule.click_target } : {})
        }
      };
    }
  }

  return null;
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
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest'
];

const VISION_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-3.5-flash-lite'
];

let lastWorkingModel: string | null = null;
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
 * Fast Gemini generation helper:
 * - Primary model: gemini-3.8-flash (caches lastWorkingModel across warm requests)
 * - Vision-capable subset when image attachment is present
 * - 8s per-model timeout for text/voice, 15s for multimodal image OCR
 * - Self-healing dynamic model discovery on 404/NOT_FOUND
 */
async function generateContentSafe(
  ai: GoogleGenAI,
  requestOptions: any,
  opts?: { hasImage?: boolean }
) {
  const hasImage = Boolean(opts?.hasImage);
  const baseList = hasImage ? VISION_GEMINI_MODELS : ACTIVE_GEMINI_MODELS;
  const preferred =
    lastWorkingModel && baseList.includes(lastWorkingModel)
      ? lastWorkingModel
      : !hasImage && discoveredFlashModel
        ? discoveredFlashModel
        : null;

  const candidateModels = preferred
    ? [preferred, ...baseList.filter((m) => m !== preferred)]
    : [...baseList];

  const perModelTimeoutMs = hasImage ? 15000 : 8000;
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
          setTimeout(() => reject(new Error(`${model} timed out after ${perModelTimeoutMs}ms`)), perModelTimeoutMs);
        })
      ]);
      lastWorkingModel = model;
      return res;
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || err);
      const upperMsg = msg.toUpperCase();
      const shortReason = summarizeModelError(err);
      attempts.push(`${model}: ${shortReason}`);

      if (msg.includes('404') || upperMsg.includes('NOT_FOUND')) {
        sawNotFound = true;
        if (discoveredFlashModel === model) discoveredFlashModel = null;
        if (lastWorkingModel === model) lastWorkingModel = null;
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
            setTimeout(() => reject(new Error(`${discovered} timed out after ${perModelTimeoutMs}ms`)), perModelTimeoutMs);
          })
        ]);
        discoveredFlashModel = discovered;
        lastWorkingModel = discovered;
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
  institute: any,
  prefetchedUsed?: number | null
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

  // Shared mode: check daily quota (reuse prefetched count when available)
  const today = getDhakaDate();
  let used = 0;

  if (typeof prefetchedUsed === 'number' && Number.isFinite(prefetchedUsed)) {
    used = prefetchedUsed;
  } else {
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
      const fallbackUsage = (institute.config_json as any)?.agent_usage?.[today] || 0;
      used = fallbackUsage;
    }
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
  // ROUTE 0: NATIVE BENGALI CLOUD TTS - POST /api/agent/tts
  // --------------------------------------------------------------------------
  if (routeParam === 'tts' || pathname.endsWith('/tts')) {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
    const cleaned = cleanTextForTts(rawText);
    if (!cleaned) {
      return res.status(400).json({ error: 'TTS text is required' });
    }

    // 1. Primary Ultra-Fast (~200ms) Native Bengali MP3 stream
    try {
      const chunks = splitTtsChunks(cleaned, 170);
      const mp3Buffers = await Promise.all(
        chunks.map(async (chunk) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          try {
            const ttsUrl = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=bn&q=${encodeURIComponent(chunk)}`;
            const upstream = await fetch(ttsUrl, {
              method: 'GET',
              headers: { 'User-Agent': 'Mozilla/5.0' },
              signal: controller.signal
            });
            clearTimeout(timer);
            if (!upstream.ok) {
              throw new Error(`Translate TTS HTTP ${upstream.status}`);
            }
            const arrBuf = await upstream.arrayBuffer();
            if (!arrBuf || arrBuf.byteLength === 0) {
              throw new Error('Empty MP3 chunk');
            }
            return Buffer.from(arrBuf);
          } catch (chunkErr) {
            clearTimeout(timer);
            throw chunkErr;
          }
        })
      );

      const finalMp3 = Buffer.concat(mp3Buffers);
      if (finalMp3.length > 0) {
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).send(finalMp3);
      }
    } catch (primaryTtsErr: any) {
      console.warn('[agent-tts] Primary Bengali MP3 failed, trying Gemini neural TTS backup:', summarizeModelError(primaryTtsErr));
    }

    // 2. Backup Studio Neural TTS (gemini-3.8-flash-lite-tts, 24kHz 16-bit mono PCM -> WAV)
    try {
      const geminiKey = (process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '').trim();
      if (geminiKey) {
        const ttsAi = new GoogleGenAI({ apiKey: geminiKey });
        const ttsRes: any = await withTimeout(
          ttsAi.models.generateContent({
            model: 'gemini-3.8-flash-lite-tts',
            contents: [{ role: 'user', parts: [{ text: cleaned }] }],
            config: {
              responseModalities: ['AUDIO']
            } as any
          }),
          6000,
          'gemini-3.8-flash-lite-tts'
        );

        const parts = ttsRes?.candidates?.[0]?.content?.parts || [];
        const audioPart = parts.find((p: any) => p?.inlineData?.data);
        if (audioPart?.inlineData?.data) {
          const pcmBuffer = Buffer.from(audioPart.inlineData.data, 'base64');
          const wavBuffer = wrapPcmAsWav(pcmBuffer, 24000, 1, 16);
          res.setHeader('Content-Type', 'audio/wav');
          res.setHeader('Cache-Control', 'no-store');
          return res.status(200).send(wavBuffer);
        }
      }
    } catch (backupTtsErr: any) {
      console.warn('[agent-tts] Backup Gemini TTS failed:', summarizeModelError(backupTtsErr));
    }

    return res.status(503).json({ error: 'TTS_UNAVAILABLE' });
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
      voiceMode = false,
      image: rawImage,
      directAction,
      payload: directPayload
    } = req.body || {};

    // Validate optional multimodal image attachment (< 4,000,000 base64 chars)
    let imageAttachment: { mimeType: string; data: string } | null = null;
    if (rawImage && typeof rawImage === 'object' && typeof rawImage.data === 'string') {
      const cleanedData = rawImage.data.replace(/^data:[^;]+;base64,/, '').trim();
      if (cleanedData.length >= 4_000_000) {
        return res.status(400).json({
          type: 'error',
          error: 'IMAGE_TOO_LARGE',
          reply: 'ছবিটি অনেক বড়। অনুগ্রহ করে ছোট বা পরিষ্কার ছবি আপলোড করুন।'
        });
      }
      if (cleanedData.length > 0) {
        const rawMime = String(rawImage.mimeType || 'image/jpeg').trim().toLowerCase();
        const safeMime = /^image\/(jpeg|jpg|png|webp|gif)$/.test(rawMime)
          ? (rawMime === 'image/jpg' ? 'image/jpeg' : rawMime)
          : 'image/jpeg';
        imageAttachment = { mimeType: safeMime, data: cleanedData };
      }
    }

    const effectiveMessage =
      typeof message === 'string' && message.trim().length > 0
        ? message.trim()
        : imageAttachment
          ? 'এই ছবির তথ্য (নম্বরশিট অথবা শিক্ষার্থীর ভর্তির তথ্য) রিড করে প্রিভিউ বা সম্পন্ন করো।'
          : '';

    if (!effectiveMessage && !confirmedCall && !directAction) {
      return res.status(400).json({ error: 'বার্তা, ছবি বা কনফার্মেশন প্রদান করুন' });
    }

    // 0.15s Fast-Path for Pure Navigation / In-Page Tab Commands (zero LLM latency, skip for images/direct actions!)
    if (!confirmedCall && !directAction && !imageAttachment && effectiveMessage) {
      const fastNav = detectFastPathNavigation(effectiveMessage);
      if (fastNav) {
        return res.status(200).json({
          reply: fastNav.reply,
          executed_tools: 1,
          data_changed: false,
          autopilot: fastNav.autopilot
        });
      }
    }

    // Identity and role are strictly derived from the verified Supabase JWT + DB
    const adminId = agentAuth.userId!;
    const userRole = agentAuth.role!;
    const rawRequestedInstId =
      (typeof bodyInstituteId === 'string' ? bodyInstituteId : '') ||
      (typeof req.headers['x-institute-id'] === 'string' ? req.headers['x-institute-id'] : '');
    let instituteId = await resolveAuthorizedInstituteId(supabase, agentAuth, rawRequestedInstId);

    // Parallel context load: institution + usage + live snapshot (academic year, classes, exams, fees)
    const todayStr = getDhakaDate();
    let institute: any = null;
    let prefetchedUsed: number | null = null;
    let contextSnapshot: InstitutionContextSnapshot = {};

    if (instituteId && instituteId !== 'system_super_admin') {
      const loadSnapshot = !directAction;
      const [instRes, usageRes, yearsRes, classesRes, examsRes, feesRes] = await Promise.allSettled([
        supabase
          .from('institutions')
          .select('id, name, address, phone, email, config_json, is_active, status')
          .eq('id', instituteId)
          .maybeSingle(),
        supabase
          .from('agent_usage')
          .select('requests')
          .eq('institute_id', instituteId)
          .eq('usage_date', todayStr)
          .maybeSingle(),
        loadSnapshot
          ? supabase
              .from('academic_years')
              .select('id, year_name, start_date, end_date, status')
              .eq('institution_id', instituteId)
              .order('start_date', { ascending: false })
              .limit(5)
          : Promise.resolve({ data: [] }),
        loadSnapshot
          ? supabase
              .from('classes')
              .select('id, class_name, sort_order')
              .eq('institution_id', instituteId)
              .order('sort_order', { ascending: true })
              .limit(25)
          : Promise.resolve({ data: [] }),
        loadSnapshot
          ? supabase
              .from('exams')
              .select('exam_name, class_id, exam_date')
              .eq('institution_id', instituteId)
              .order('created_at', { ascending: false })
              .limit(15)
          : Promise.resolve({ data: [] }),
        loadSnapshot
          ? supabase
              .from('fee_structures')
              .select('fee_name, amount')
              .eq('institution_id', instituteId)
              .order('created_at', { ascending: false })
              .limit(15)
          : Promise.resolve({ data: [] })
      ]);

      if (instRes.status === 'fulfilled') {
        institute = instRes.value.data;
      }
      if (usageRes.status === 'fulfilled' && usageRes.value.data) {
        prefetchedUsed = Number(usageRes.value.data.requests || 0);
      } else if (usageRes.status === 'fulfilled' && !usageRes.value.error) {
        prefetchedUsed = 0;
      }

      if (loadSnapshot) {
        const instCfg = parseConfigJson(institute?.config_json);
        const cfgYearId = instCfg?.active_academic_year_id || null;
        const yearsList = yearsRes.status === 'fulfilled' && Array.isArray(yearsRes.value.data) ? yearsRes.value.data : [];
        const matchedYear =
          (cfgYearId ? yearsList.find((y: any) => y.id === cfgYearId) : null) ||
          yearsList.find((y: any) => String(y.status || '').toLowerCase() === 'active') ||
          yearsList[0] ||
          null;

        contextSnapshot = {
          activeYear: matchedYear
            ? {
                id: matchedYear.id,
                year_name: matchedYear.year_name,
                start_date: matchedYear.start_date,
                end_date: matchedYear.end_date
              }
            : null,
          classes: classesRes.status === 'fulfilled' && Array.isArray(classesRes.value.data) ? classesRes.value.data : [],
          exams: examsRes.status === 'fulfilled' && Array.isArray(examsRes.value.data) ? examsRes.value.data : [],
          feeStructures: feesRes.status === 'fulfilled' && Array.isArray(feesRes.value.data) ? feesRes.value.data : []
        };
      }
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

    // ------------------------------------------------------------------------
    // CASE 0: DIRECT FAST ACTIONS (NO LLM ROUNDTRIP)
    // ------------------------------------------------------------------------
    if (directAction === 'save_marks_batch') {
      const p = directPayload || req.body || {};
      const examId = String(p.exam_id || '').trim();
      const subjectId = String(p.subject_id || '').trim();
      const rawRows = Array.isArray(p.rows) ? p.rows : [];

      if (!examId || !subjectId || rawRows.length === 0) {
        return res.status(400).json({
          type: 'error',
          error: 'INVALID_MARKS_PAYLOAD',
          reply: 'পরীক্ষার নম্বর সেভ করার জন্য সঠিক তথ্য পাওয়া যায়নি।'
        });
      }

      // Verify strict institution ownership of exam and subject
      const [{ data: examRow }, { data: subjectRow }] = await Promise.all([
        supabase
          .from('exams')
          .select('id, institution_id, exam_name')
          .eq('id', examId)
          .eq('institution_id', institute.id)
          .maybeSingle(),
        supabase
          .from('exam_subjects')
          .select('id, exam_id, subject_name')
          .eq('id', subjectId)
          .eq('exam_id', examId)
          .maybeSingle()
      ]);

      if (!examRow || !subjectRow) {
        return res.status(403).json({
          type: 'error',
          error: 'FORBIDDEN_EXAM',
          reply: 'পরীক্ষা বা বিষয়টি আপনার প্রতিষ্ঠানের নয় অথবা পাওয়া যায়নি।'
        });
      }

      // Verify all submitted student_ids belong to this institution
      const candidateStudentIds = Array.from(
        new Set(rawRows.map((r: any) => String(r?.student_id || '').trim()).filter(Boolean))
      );
      if (candidateStudentIds.length === 0) {
        return res.status(400).json({
          type: 'error',
          error: 'NO_MATCHED_STUDENTS',
          reply: 'সেভ করার জন্য কোনো মিলানো শিক্ষার্থী নির্বাচন করা হয়নি।'
        });
      }

      const { data: validStudents } = await supabase
        .from('students')
        .select('id')
        .eq('institution_id', institute.id)
        .in('id', candidateStudentIds);

      const allowedStudentSet = new Set((validStudents || []).map((s: any) => String(s.id)));
      const rowsToSave: Array<Record<string, any>> = [];
      const seenStudentIds = new Set<string>();

      for (const r of rawRows) {
        const sid = String(r?.student_id || '').trim();
        if (!sid || !allowedStudentSet.has(sid) || seenStudentIds.has(sid)) continue;
        const obtained = parseBanglaNumber(r?.marks_obtained);
        if (!Number.isFinite(obtained) || obtained < 0) continue;

        const rowObj: Record<string, any> = {
          exam_id: examId,
          student_id: sid,
          subject_id: subjectId,
          marks_obtained: obtained
        };
        if (r?.cq_marks !== undefined && r?.cq_marks !== null && r?.cq_marks !== '') {
          const cq = parseBanglaNumber(r.cq_marks);
          if (Number.isFinite(cq) && cq >= 0) rowObj.cq_marks = cq;
        }
        if (r?.mcq_marks !== undefined && r?.mcq_marks !== null && r?.mcq_marks !== '') {
          const mcq = parseBanglaNumber(r.mcq_marks);
          if (Number.isFinite(mcq) && mcq >= 0) rowObj.mcq_marks = mcq;
        }
        seenStudentIds.add(sid);
        rowsToSave.push(rowObj);
      }

      if (rowsToSave.length === 0) {
        return res.status(400).json({
          type: 'error',
          error: 'NO_VALID_MARKS',
          reply: 'সেভ করার মতো কোনো বৈধ নম্বর পাওয়া যায়নি।'
        });
      }

      let { error: upsertErr } = await supabase
        .from('exam_marks')
        .upsert(rowsToSave, { onConflict: 'exam_id,student_id,subject_id' });

      // Retry without optional cq_marks/mcq_marks columns if schema lacks them
      if (upsertErr && (upsertErr.message?.includes('cq_marks') || upsertErr.message?.includes('mcq_marks') || upsertErr.code === '42703' || upsertErr.code === 'PGRST204')) {
        const baseRows = rowsToSave.map(({ exam_id, student_id, subject_id, marks_obtained }) => ({
          exam_id,
          student_id,
          subject_id,
          marks_obtained
        }));
        const retryBase = await supabase
          .from('exam_marks')
          .upsert(baseRows, { onConflict: 'exam_id,student_id,subject_id' });
        upsertErr = retryBase.error;
      }

      // Chunked row-by-row fallback
      if (upsertErr) {
        const baseRows = rowsToSave.map(({ exam_id, student_id, subject_id, marks_obtained }) => ({
          exam_id,
          student_id,
          subject_id,
          marks_obtained
        }));
        let anySaved = false;
        let lastChunkErr: any = upsertErr;
        const CHUNK_SIZE = 10;
        for (let i = 0; i < baseRows.length; i += CHUNK_SIZE) {
          const chunk = baseRows.slice(i, i + CHUNK_SIZE);
          const results = await Promise.all(
            chunk.map((row) =>
              supabase.from('exam_marks').upsert(row, { onConflict: 'exam_id,student_id,subject_id' })
            )
          );
          for (const resItem of results) {
            if (!resItem.error) anySaved = true;
            else lastChunkErr = resItem.error;
          }
        }
        if (!anySaved) {
          throw new Error(lastChunkErr?.message || 'নম্বর সংরক্ষণ করা যায়নি।');
        }
      }

      void recordAuditAction(supabase, {
        institute_id: institute.id,
        admin_id: adminId,
        tool_name: 'save_marks_batch',
        params: { exam_id: examId, subject_id: subjectId, count: rowsToSave.length },
        result_summary: `Saved ${rowsToSave.length} marks rows`,
        mode: 'direct_action'
      }).catch(() => {});

      return res.status(200).json({
        success: true,
        data_changed: true,
        saved_count: rowsToSave.length,
        reply: '✅ সফলভাবে সব শিক্ষার্থীর নম্বর রেজাল্ট শিটে সেভ করা হয়েছে।',
        autopilot: {
          target_view: 'exams',
          action_label: 'পরীক্ষার নম্বর সেভ হয়েছে'
        }
      });
    }

    if (directAction === 'confirm_bulk_admission') {
      const p = directPayload || req.body || {};
      const rawStudents = Array.isArray(p.students) ? p.students : [];
      if (rawStudents.length === 0) {
        return res.status(400).json({
          type: 'error',
          error: 'NO_STUDENTS',
          reply: 'ভর্তির জন্য কোনো শিক্ষার্থীর তথ্য পাওয়া যায়নি।'
        });
      }

      const [{ data: instClasses }, yearsRes] = await Promise.all([
        supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', institute.id)
          .order('sort_order', { ascending: true }),
        supabase
          .from('academic_years')
          .select('id, status')
          .eq('institution_id', institute.id)
          .order('start_date', { ascending: false })
          .limit(5)
      ]);

      const classList: Array<{ id: string; class_name: string; sort_order?: number | null }> =
        Array.isArray(instClasses) ? instClasses : [];
      const allowedClassIds = new Set(classList.map((c) => c.id));
      const instCfg = parseConfigJson(institute?.config_json);
      const yearsList = Array.isArray(yearsRes?.data) ? yearsRes.data : [];
      const activeYearRow =
        (instCfg?.active_academic_year_id
          ? yearsList.find((y: any) => y.id === instCfg.active_academic_year_id)
          : null) ||
        yearsList.find((y: any) => String(y.status || '').toLowerCase() === 'active') ||
        yearsList[0] ||
        null;
      const activeYearId: string | null = activeYearRow?.id || instCfg?.active_academic_year_id || null;

      const validRows = rawStudents
        .map((st: any) => {
          const name = String(st?.name || '').trim();
          const classId = String(st?.class_id || '').trim();
          const parsedRoll = st?.roll !== undefined && st?.roll !== null && String(st.roll).trim() !== ''
            ? parseBanglaNumber(st.roll)
            : NaN;
          return {
            name,
            name_en: String(st?.name_en || '').trim() || null,
            class_id: allowedClassIds.has(classId) ? classId : null,
            roll: Number.isFinite(parsedRoll) ? parsedRoll : null,
            guardian_name: String(st?.guardian_name || '').trim() || null,
            mother_name: String(st?.mother_name || '').trim() || null,
            guardian_phone: normalizeBdPhone(st?.guardian_phone) || String(st?.guardian_phone || '').trim() || null,
            address: String(st?.address || '').trim() || null,
            date_of_birth: String(st?.date_of_birth || '').trim() || null,
            blood_group: String(st?.blood_group || '').trim() || null,
            gender: String(st?.gender || '').trim() || null,
            admission_number: String(st?.admission_number || st?.registration_number || '').trim() || null
          };
        })
        .filter((r) => r.name.length > 0 && r.class_id !== null);

      if (validRows.length === 0) {
        return res.status(400).json({
          type: 'error',
          error: 'INVALID_ADMISSION_ROWS',
          reply: 'ভর্তির আগে প্রতিটি শিক্ষার্থীর সঠিক নাম ও শ্রেণি নির্বাচন করুন।'
        });
      }

      // Re-check student_limit strictly before inserting
      const limitCheck = await checkInstitutionStudentLimit(supabase, institute.id, validRows.length);
      if (limitCheck.limit > 0 && limitCheck.isExceeded) {
        const msg =
          limitCheck.remainingQuota === 0
            ? `দুঃখিত, আপনার প্যাকেজের শিক্ষার্থী সীমা (${limitCheck.limit} জন) পূর্ণ হয়ে গেছে।`
            : `দুঃখিত, আপনার প্যাকেজের বাকি কোটা মাত্র ${limitCheck.remainingQuota} জন (সীমা: ${limitCheck.limit} জন)।`;
        return res.status(400).json({
          type: 'error',
          error: 'STUDENT_LIMIT_EXCEEDED',
          reply: msg
        });
      }

      const allocatedRegs = await allocateAutoRegNumbers(
        supabase,
        institute.id,
        validRows.map((r) => ({ class_id: r.class_id, admission_number: r.admission_number })),
        instCfg,
        classList
      );

      const finalRows = validRows.map((r, idx) => ({
        ...r,
        admission_number: r.admission_number || allocatedRegs[idx] || null,
        registration_number: r.admission_number || allocatedRegs[idx] || null
      }));

      const inserted = await insertStudentsBatch(supabase, institute.id, finalRows, activeYearId);

      void recordAuditAction(supabase, {
        institute_id: institute.id,
        admin_id: adminId,
        tool_name: 'confirm_bulk_admission',
        params: { count: inserted.length },
        result_summary: `Admitted ${inserted.length} students`,
        mode: 'direct_action'
      }).catch(() => {});

      return res.status(200).json({
        success: true,
        data_changed: true,
        inserted_count: inserted.length,
        reply: `✅ সফলভাবে ${inserted.length} জন শিক্ষার্থীকে ভর্তি করা হয়েছে।`,
        autopilot: {
          target_view: 'students',
          action_label: 'নতুন শিক্ষার্থী ভর্তি হয়েছে'
        }
      });
    }

    // Dual-mode Key resolution (reuses prefetched daily usage count)
    const groqKey = (process.env.GROQ_API_KEY || '').trim();
    const keyResolution = await getKeyForInstitute(supabase, institute, prefetchedUsed);
    if (keyResolution.error === 'QUOTA_EXCEEDED') {
      return res.status(200).json({
        error: 'QUOTA_EXCEEDED',
        reply: 'আজকের ফ্রি ব্যবহারের লিমিট (৫০ টি প্রশ্ন) শেষ হয়েছে। অনুগ্রহ করে আগামীকাল আবার চেষ্টা করুন।'
      });
    }

    const hasGeminiKey = Boolean(keyResolution.key && !keyResolution.error);
    if (!hasGeminiKey && !groqKey) {
      const localNav = !imageAttachment ? detectLocalAutopilotIntent(effectiveMessage) : null;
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

    // Filter tools strictly by role so madrasah_admin never sees or invokes Super Admin platform tools
    const roleScopedToolDeclarations =
      userRole === 'madrasah_admin'
        ? AGENT_TOOLS_DECLARATIONS.filter((decl) => !SUPER_ADMIN_ONLY_TOOLS.has(decl.name))
        : AGENT_TOOLS_DECLARATIONS;

    // Initialize Gemini AI only when a Gemini key is available
    const ai = hasGeminiKey
      ? new GoogleGenAI({ apiKey: keyResolution.key! })
      : null;

    const systemPrompt = buildAgentSystemPrompt({
      instituteName: institute.name || 'প্রতিষ্ঠানের নাম',
      adminName: adminName,
      currentDateStr: todayStr,
      voiceMode: Boolean(voiceMode),
      contextSnapshot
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

      // Non-blocking audit & usage tracking
      void Promise.allSettled([
        recordAuditAction(supabase, {
          institute_id: institute.id,
          admin_id: adminId,
          tool_name: confirmedCall.name,
          params: confirmedCall.args,
          result_summary: JSON.stringify(toolResult).slice(0, 300),
          mode: keyResolution.mode
        }),
        ...(keyResolution.mode === 'shared'
          ? [incrementSharedUsage(supabase, institute.id, institute)]
          : [])
      ]);

      const confirmAutopilot = toolResult?.ui_autopilot
        ? { ...toolResult.ui_autopilot, steps: [toolResult.ui_autopilot] }
        : undefined;

      // Single-round direct_reply short-circuit for confirmed actions too
      if (typeof toolResult?.direct_reply === 'string' && toolResult.direct_reply.trim()) {
        return res.status(200).json({
          reply: toolResult.direct_reply.trim(),
          tool_executed: confirmedCall.name,
          executed_tools: 1,
          data_changed: Boolean(toolResult?.data_changed ?? true),
          result: toolResult,
          ...(confirmAutopilot ? { autopilot: confirmAutopilot } : {})
        });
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

      return res.status(200).json({
        reply: replyText || 'কাজটি সফলভাবে সম্পন্ন হয়েছে ✅',
        tool_executed: confirmedCall.name,
        executed_tools: 1,
        data_changed: Boolean(toolResult?.data_changed ?? true),
        result: toolResult,
        ...(confirmAutopilot ? { autopilot: confirmAutopilot } : {})
      });
    }

    // ------------------------------------------------------------------------
    // CASE 2: REGULAR CHAT MESSAGE — GEMINI (8s/model) -> GROQ TOOLS -> LOCAL AUTOPILOT
    // ------------------------------------------------------------------------
    let geminiError: any = null;

    if (ai) {
      try {
        const sanitizedGeminiTools = sanitizeGeminiTools(roleScopedToolDeclarations);
        const contents: any[] = normalizeGeminiContents(history, effectiveMessage, imageAttachment);
        const hasImage = Boolean(imageAttachment);

        let currentResponse = await generateContentSafe(
          ai,
          {
            contents,
            config: {
              systemInstruction: systemPrompt,
              tools: [{
                functionDeclarations: sanitizedGeminiTools
              }]
            }
          },
          { hasImage }
        );

        let executedToolsCount = 0;
        let anyDataChanged = false;
        let pendingUiCard: any = null;
        const autopilotSteps: Array<{
          target_view: string;
          action_label: string;
          click_target?: string;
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

          const toolResult = await executeAgentTool(toolName, toolArgs, institute.id, userRole, { hasImage });
          executedToolsCount++;
          if (toolResult?.data_changed) anyDataChanged = true;
          if (toolResult?.ui_card) pendingUiCard = toolResult.ui_card;

          if (toolResult?.ui_autopilot && toolResult.ui_autopilot.target_view) {
            autopilotSteps.push(toolResult.ui_autopilot);
          }

          // Non-blocking audit log
          void recordAuditAction(supabase, {
            institute_id: institute.id,
            admin_id: adminId,
            tool_name: toolName,
            params: toolArgs,
            result_summary: JSON.stringify(toolResult).slice(0, 300),
            mode: keyResolution.mode
          }).catch(() => {});

          // Single-round direct_reply short-circuit: skip slow 2nd LLM roundtrip!
          if (typeof toolResult?.direct_reply === 'string' && toolResult.direct_reply.trim()) {
            if (keyResolution.mode === 'shared' && executedToolsCount > 0) {
              void incrementSharedUsage(supabase, institute.id, institute).catch(() => {});
            }
            const directAutopilot =
              autopilotSteps.length > 0
                ? { ...autopilotSteps[autopilotSteps.length - 1], steps: autopilotSteps }
                : undefined;

            return res.status(200).json({
              reply: toolResult.direct_reply.trim(),
              executed_tools: executedToolsCount,
              data_changed: anyDataChanged || Boolean(toolResult.data_changed),
              ...(pendingUiCard ? { ui_card: pendingUiCard } : {}),
              ...(directAutopilot ? { autopilot: directAutopilot } : {})
            });
          }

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

          currentResponse = await generateContentSafe(
            ai,
            {
              contents,
              config: {
                systemInstruction: systemPrompt,
                tools: [{
                  functionDeclarations: sanitizedGeminiTools
                }]
              }
            },
            { hasImage }
          );
        }

        if (keyResolution.mode === 'shared' && executedToolsCount > 0) {
          void incrementSharedUsage(supabase, institute.id, institute).catch(() => {});
        }

        const finalReply = currentResponse.text || 'কাজটি সম্পন্ন হয়েছে ✅';
        const latestAutopilot =
          autopilotSteps.length > 0
            ? { ...autopilotSteps[autopilotSteps.length - 1], steps: autopilotSteps }
            : undefined;

        return res.status(200).json({
          reply: finalReply,
          executed_tools: executedToolsCount,
          data_changed: anyDataChanged,
          ...(pendingUiCard ? { ui_card: pendingUiCard } : {}),
          ...(latestAutopilot ? { autopilot: latestAutopilot } : {})
        });
      } catch (err: any) {
        geminiError = err;
        console.warn('[agent-chat] Gemini path failed, attempting Groq tool-calling fallback...');
      }
    }

    // Fallback 1: Full Groq function-calling engine (text-only; skip when image attachment requires Vision OCR)
    if (groqKey && !imageAttachment) {
      try {
        const groqResult = await callGroqWithTools({
          groqKey,
          systemPrompt,
          history,
          message: effectiveMessage,
          toolDeclarations: roleScopedToolDeclarations,
          instituteId: institute.id,
          userRole,
          adminId,
          keyMode: keyResolution.mode,
          supabase
        });

        if (keyResolution.mode === 'shared' && (groqResult.executed_tools || 0) > 0) {
          void incrementSharedUsage(supabase, institute.id, institute).catch(() => {});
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

    if (imageAttachment) {
      return res.status(503).json({
        type: 'error',
        error: 'VISION_UNAVAILABLE',
        reply: 'ছবিটি এই মুহূর্তে বিশ্লেষণ করা যায়নি। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন বা আরও পরিষ্কার ছবি দিন।'
      });
    }

    // Fallback 2 (Last Resort): Instant zero-failure local autopilot navigation
    const localNav = detectLocalAutopilotIntent(effectiveMessage);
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
