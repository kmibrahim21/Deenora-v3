import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import {
  getDhakaNowInfo,
  parseConfigJsonSafe,
  runFeeReminderForInstitution,
} from '../lib/fee-reminder-runner.js';
import {
  JATRABARI_19_BOOKS,
  generateChaptersForBook,
  generateQuestionsForBook,
} from '../src/services/questionTemplateGenerator.js';

const MAX_PROXY_AUDIO_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_PROXY_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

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
  headers: Record<string, string>,
  maxRedirects = 3
): Promise<globalThis.Response> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const safeUrl = await isSafeExternalHttpsUrl(currentUrl);
    if (!safeUrl) {
      throw new Error('Blocked unsafe or disallowed external URL');
    }

    const response = await fetch(safeUrl.toString(), {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000)
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Redirect missing Location header');
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    return response;
  }
  throw new Error('Too many redirects');
}

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function verifySeedAdminAccess(req: VercelRequest, supabase: any): Promise<{ ok: boolean; status?: number; error?: string }> {
  // Option 1: Server-side secret header (SEED_ADMIN_SECRET)
  const configuredSecret = process.env.SEED_ADMIN_SECRET || '';
  const providedSecret = typeof req.headers['x-admin-secret'] === 'string' ? req.headers['x-admin-secret'].trim() : '';
  if (configuredSecret && providedSecret && timingSafeCompare(providedSecret, configuredSecret)) {
    return { ok: true };
  }

  // Option 2: Verified Supabase super_admin Bearer JWT
  const authHeader = req.headers.authorization;
  const token =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';

  if (!token) {
    return { ok: false, status: 401, error: 'Unauthorized: Super Admin authentication or valid admin secret is required.' };
  }

  try {
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userData?.user?.id) {
      return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired authentication token.' };
    }

    const userId = userData.user.id;
    const [{ data: profile }, { data: inst }] = await Promise.all([
      supabase.from('profiles').select('role').eq('id', userId).maybeSingle(),
      supabase.from('institutions').select('is_super_admin').eq('id', userId).maybeSingle(),
    ]);

    const isSuperAdmin = profile?.role === 'super_admin' || inst?.is_super_admin === true;
    if (!isSuperAdmin) {
      return { ok: false, status: 403, error: 'Forbidden: Only super administrators can seed the question bank.' };
    }

    return { ok: true };
  } catch {
    return { ok: false, status: 401, error: 'Unauthorized: Failed to verify administrator credentials.' };
  }
}

const FEE_REMINDER_SUPER_ADMIN_EMAILS = new Set([
  'kmibrahim@gmail.com',
  'thedevomix@gmail.com',
  'ibrahimkhan269596@gmail.com',
  'admin@deenora.com',
]);

async function verifyInstitutionAdminForReminder(
  req: VercelRequest,
  supabase: any,
  targetInstitutionId: string
): Promise<{ ok: boolean; status: number; error?: string }> {
  const authHeader = String(req.headers.authorization || '').trim();
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || token === 'undefined' || token === 'null') {
    return { ok: false, status: 401, error: 'Unauthorized: Missing access token.' };
  }

  try {
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userData?.user?.id) {
      return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired token.' };
    }

    const user = userData.user;
    const userEmail = (user.email || '').trim().toLowerCase();

    const [{ data: profile }, { data: callerInst }, { data: callerTeacher }] = await Promise.all([
      supabase.from('profiles').select('id, role, institution_id').eq('id', user.id).maybeSingle(),
      supabase.from('institutions').select('id, is_super_admin').eq('id', user.id).maybeSingle(),
      supabase.from('teachers').select('id, institution_id').eq('id', user.id).maybeSingle(),
    ]);

    const role = String(profile?.role || user.app_metadata?.role || '').toLowerCase();
    const isSuperOrManager =
      FEE_REMINDER_SUPER_ADMIN_EMAILS.has(userEmail) ||
      Boolean(callerInst?.is_super_admin) ||
      role === 'super_admin' ||
      role === 'manager';

    if (isSuperOrManager) {
      return { ok: true, status: 200 };
    }

    // Teachers are not allowed to run bulk automated fee reminders
    if (role === 'teacher' && Boolean(callerTeacher?.id)) {
      return { ok: false, status: 403, error: 'Forbidden: Only institution administrators can run due reminders.' };
    }

    const { data: targetInst } = await supabase
      .from('institutions')
      .select('id, email, config_json')
      .eq('id', targetInstitutionId)
      .maybeSingle();

    if (!targetInst) {
      return { ok: false, status: 404, error: 'Institution not found.' };
    }

    const targetCfg = parseConfigJsonSafe(targetInst.config_json);
    const parentId = targetCfg?.parent_institution_id || null;
    const callerInstIds = new Set<string>([user.id, profile?.institution_id, callerInst?.id].filter(Boolean) as string[]);

    const isDirectOwner =
      callerInstIds.has(targetInst.id) ||
      (Boolean(targetInst.email) && String(targetInst.email).trim().toLowerCase() === userEmail);
    const isParentOwner = Boolean(parentId && callerInstIds.has(parentId));

    if (isDirectOwner || isParentOwner) {
      return { ok: true, status: 200 };
    }

    return { ok: false, status: 403, error: 'Forbidden: Cross-institution access denied.' };
  } catch {
    return { ok: false, status: 401, error: 'Unauthorized: Failed to verify session.' };
  }
}

async function upsertInChunks(supabase: any, table: string, rows: any[], chunkSize = 200) {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase.from(table).upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(`Upsert failed for ${table} (batch ${Math.floor(i / chunkSize) + 1}): ${error.message}`);
    }
  }
}

function sanitizeBookRow(raw: any) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const board = typeof raw.board === 'string' ? raw.board.trim() : '';
  const class_name = typeof raw.class_name === 'string' ? raw.class_name.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!id || !board || !class_name || !title) return null;

  const allowedSourceTypes = new Set(['easyqbd', 'nctb', 'qawmi']);
  const source_type = allowedSourceTypes.has(raw.source_type) ? raw.source_type : 'qawmi';

  return {
    id,
    board,
    class_name,
    title,
    subject_code: typeof raw.subject_code === 'string' ? raw.subject_code.trim() : null,
    cover_url: typeof raw.cover_url === 'string' ? raw.cover_url.trim() : null,
    pdf_url: typeof raw.pdf_url === 'string' ? raw.pdf_url.trim() : null,
    source_type,
    total_chapters: Number.isFinite(Number(raw.total_chapters)) ? Math.max(0, Math.floor(Number(raw.total_chapters))) : 0,
    total_questions: Number.isFinite(Number(raw.total_questions)) ? Math.max(0, Math.floor(Number(raw.total_questions))) : 0,
  };
}

function sanitizeChapterRow(raw: any) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const book_id = typeof raw.book_id === 'string' ? raw.book_id.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!id || !book_id || !title) return null;

  return {
    id,
    book_id,
    chapter_no: Number.isFinite(Number(raw.chapter_no)) ? Math.max(1, Math.floor(Number(raw.chapter_no))) : 1,
    title,
  };
}

function sanitizeQuestionRow(raw: any) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const book_id = typeof raw.book_id === 'string' ? raw.book_id.trim() : '';
  const chapter_id = typeof raw.chapter_id === 'string' ? raw.chapter_id.trim() : '';
  const category_type = typeof raw.category_type === 'string' ? raw.category_type.trim() : '';
  const question_text = typeof raw.question_text === 'string' ? raw.question_text.trim() : '';
  if (!id || !book_id || !chapter_id || !category_type || !question_text) return null;

  return {
    id,
    book_id,
    chapter_id,
    category_type,
    question_text,
    options: Array.isArray(raw.options) ? raw.options.filter((x: any) => typeof x === 'string') : null,
    answer_text: typeof raw.answer_text === 'string' ? raw.answer_text : null,
    default_marks: Number.isFinite(Number(raw.default_marks)) ? Math.max(0, Number(raw.default_marks)) : 1,
    left_items: Array.isArray(raw.left_items) ? raw.left_items.filter((x: any) => typeof x === 'string') : null,
    right_items: Array.isArray(raw.right_items) ? raw.right_items.filter((x: any) => typeof x === 'string') : null,
  };
}

function upsample8kTo16k(wavBuffer: Buffer): Buffer {
  if (wavBuffer.length < 44) return wavBuffer;
  const isRIFF = wavBuffer.toString('ascii', 0, 4) === 'RIFF';
  const isWAVE = wavBuffer.toString('ascii', 8, 12) === 'WAVE';
  if (!isRIFF || !isWAVE) return wavBuffer;

  const audioFormat = wavBuffer.readUInt16LE(20);
  const numChannels = wavBuffer.readUInt16LE(22);
  const sampleRate = wavBuffer.readUInt32LE(24);
  const bitsPerSample = wavBuffer.readUInt16LE(34);

  // If already >= 16000 or not 16-bit PCM mono, return original
  if (sampleRate >= 16000 || audioFormat !== 1 || bitsPerSample !== 16 || numChannels !== 1) {
    return wavBuffer;
  }

  // Find data chunk offset
  let dataOffset = 12;
  while (dataOffset < wavBuffer.length - 8) {
    const chunkId = wavBuffer.toString('ascii', dataOffset, dataOffset + 4);
    const chunkSize = wavBuffer.readUInt32LE(dataOffset + 4);
    if (chunkId === 'data') {
      dataOffset += 8;
      break;
    }
    dataOffset += 8 + chunkSize;
  }

  if (dataOffset >= wavBuffer.length) return wavBuffer;

  const pcmBytes = wavBuffer.subarray(dataOffset);
  const numSamples = Math.floor(pcmBytes.length / 2);
  const upsampledPcm = Buffer.alloc(numSamples * 4); // 2x samples for 16kHz

  for (let i = 0; i < numSamples; i++) {
    const sample = pcmBytes.readInt16LE(i * 2);
    const nextSample = i < numSamples - 1 ? pcmBytes.readInt16LE((i + 1) * 2) : sample;
    const midSample = Math.round((sample + nextSample) / 2);

    upsampledPcm.writeInt16LE(sample, i * 4);
    upsampledPcm.writeInt16LE(midSample, i * 4 + 2);
  }

  // Build compliant 16kHz WAV header
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + upsampledPcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // Subchunk1Size (16 for PCM)
  header.writeUInt16LE(1, 20); // AudioFormat (1 = PCM)
  header.writeUInt16LE(1, 22); // NumChannels (1 = Mono)
  header.writeUInt32LE(16000, 24); // SampleRate (16000)
  header.writeUInt32LE(32000, 28); // ByteRate (16000 * 1 * 2)
  header.writeUInt16LE(2, 32); // BlockAlign (1 * 2)
  header.writeUInt16LE(16, 34); // BitsPerSample (16)
  header.write('data', 36);
  header.writeUInt32LE(upsampledPcm.length, 40);

  return Buffer.concat([header, upsampledPcm]);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const queryAction = String(req.query.action || url.searchParams.get('action') || (req.body as any)?.action || '').trim();

  // Automated Monthly Due-Fee Reminder Scheduler (Vercel Cron + Manual Admin "Run Now")
  if (queryAction === 'run-fee-reminders') {
    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }
    if (req.method !== 'GET' && req.method !== 'POST') {
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    try {
      const supabase = getSupabaseAdmin();
      const authHeader = String(req.headers.authorization || '').trim();
      const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
      const cronSecret = (process.env.CRON_SECRET || '').trim();
      const isCronAuthorized = Boolean(cronSecret && bearerToken && timingSafeCompare(bearerToken, cronSecret));

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const requestedInstId = String(body.institutionId || req.query.institutionId || '').trim();
      const dryRun = body.dryRun === true || req.query.dryRun === 'true';
      const rawMonthOverride = String(body.month || req.query.month || '').trim();
      if (rawMonthOverride && !/^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonthOverride)) {
        return res.status(400).json({ error: 'Invalid month format. Expected YYYY-MM.' });
      }

      // Fetch shared global system_settings once
      const { data: sysSettings } = await supabase
        .from('system_settings')
        .select('*')
        .eq('id', '00000000-0000-0000-0000-000000000001')
        .maybeSingle();

      // Mode A: Manual Run (Authenticated Institution Admin / Super Admin / Manager)
      if (!isCronAuthorized) {
        if (!requestedInstId || !/^[0-9a-fA-F-]{32,36}$/.test(requestedInstId)) {
          return res.status(401).json({
            error: 'Unauthorized: Valid CRON_SECRET or authenticated admin institutionId is required.',
          });
        }
        const adminAuth = await verifyInstitutionAdminForReminder(req, supabase, requestedInstId);
        if (!adminAuth.ok) {
          return res.status(adminAuth.status).json({ error: adminAuth.error });
        }

        const { data: inst, error: instErr } = await supabase
          .from('institutions')
          .select('*')
          .eq('id', requestedInstId)
          .single();

        if (instErr || !inst) {
          return res.status(404).json({ error: 'Institution not found.' });
        }

        if (inst.is_active === false || inst.status === 'suspended') {
          return res.status(403).json({ error: 'Institution account is inactive or suspended.' });
        }

        const result = await runFeeReminderForInstitution(supabase, inst, sysSettings || {}, {
          trigger: 'manual',
          force: true,
          dryRun,
          monthOverride: rawMonthOverride || undefined,
        });

        return res.status(200).json({
          success: true,
          mode: 'manual',
          dhaka: getDhakaNowInfo(),
          result,
        });
      }

      // Mode B: Scheduled Vercel Cron Run (CRON_SECRET verified)
      let instQuery = supabase
        .from('institutions')
        .select('*')
        .eq('is_active', true)
        .neq('status', 'suspended');

      if (requestedInstId && /^[0-9a-fA-F-]{32,36}$/.test(requestedInstId)) {
        instQuery = instQuery.eq('id', requestedInstId);
      }

      const { data: activeInstitutions, error: listErr } = await instQuery;
      if (listErr) throw listErr;

      const enabledInstitutions = (activeInstitutions || []).filter((inst: any) => {
        const cfg = parseConfigJsonSafe(inst.config_json);
        return cfg?.fee_reminder_schedule?.enabled === true;
      });

      const results: any[] = [];
      for (const inst of enabledInstitutions) {
        try {
          const r = await runFeeReminderForInstitution(supabase, inst, sysSettings || {}, {
            trigger: 'cron',
            force: false,
            dryRun,
            monthOverride: rawMonthOverride || undefined,
          });
          results.push(r);
        } catch (instRunErr: any) {
          console.error(`[CronFeeReminders] Failed for institution ${inst.id}:`, instRunErr);
          results.push({
            institutionId: inst.id,
            institutionName: inst.name,
            skipped: false,
            error: instRunErr?.message || 'Execution error',
          });
        }
      }

      return res.status(200).json({
        success: true,
        mode: 'cron',
        dhaka: getDhakaNowInfo(),
        checked: enabledInstitutions.length,
        processed: results.filter((r) => !r.skipped).length,
        skipped: results.filter((r) => r.skipped).length,
        results,
      });
    } catch (err: any) {
      console.error('[Run Fee Reminders Error]:', err);
      return res.status(500).json({ error: err?.message || 'Failed to execute due-fee reminders.' });
    }
  }
  
  // Basic routing within the system handler
  if (pathname.includes('/health')) {
    const action = (req.query.action as string) || url.searchParams.get('action') || '';

    if (action === 'seed_jatrabari') {
      try {
        const supabase = getSupabaseAdmin();
        const authCheck = await verifySeedAdminAccess(req, supabase);
        if (!authCheck.ok) {
          return res.status(authCheck.status || 401).json({ error: authCheck.error });
        }

        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const hasCustomPayload =
          Array.isArray(body.books) || Array.isArray(body.chapters) || Array.isArray(body.questions);

        let booksToUpsert: any[] = [];
        let chaptersToUpsert: any[] = [];
        let questionsToUpsert: any[] = [];

        if (hasCustomPayload) {
          const rawBooks = Array.isArray(body.books) ? body.books : [];
          const rawChapters = Array.isArray(body.chapters) ? body.chapters : [];
          const rawQuestions = Array.isArray(body.questions) ? body.questions : [];

          if (rawBooks.length > 500 || rawChapters.length > 3000 || rawQuestions.length > 10000) {
            return res.status(400).json({ error: 'Payload exceeds maximum allowed batch limits.' });
          }

          booksToUpsert = rawBooks.map(sanitizeBookRow).filter(Boolean);
          chaptersToUpsert = rawChapters.map(sanitizeChapterRow).filter(Boolean);
          questionsToUpsert = rawQuestions.map(sanitizeQuestionRow).filter(Boolean);
        } else {
          for (const book of JATRABARI_19_BOOKS) {
            const chs = generateChaptersForBook(book.id, book.title, book.total_chapters);
            const qs = generateQuestionsForBook(book, chs);

            const sanitizedBook = sanitizeBookRow({
              ...book,
              total_chapters: chs.length,
              total_questions: qs.length,
            });
            if (sanitizedBook) booksToUpsert.push(sanitizedBook);

            for (const ch of chs) {
              const sanitizedCh = sanitizeChapterRow(ch);
              if (sanitizedCh) chaptersToUpsert.push(sanitizedCh);
            }
            for (const q of qs) {
              const sanitizedQ = sanitizeQuestionRow(q);
              if (sanitizedQ) questionsToUpsert.push(sanitizedQ);
            }
          }
        }

        if (booksToUpsert.length > 0) {
          await upsertInChunks(supabase, 'qb_books', booksToUpsert, 100);
        }
        if (chaptersToUpsert.length > 0) {
          await upsertInChunks(supabase, 'qb_chapters', chaptersToUpsert, 200);
        }
        if (questionsToUpsert.length > 0) {
          await upsertInChunks(supabase, 'qb_questions', questionsToUpsert, 200);
        }

        return res.status(200).json({
          success: true,
          mode: hasCustomPayload ? 'custom_bundle' : 'jatrabari_default_19',
          seeded: {
            books: booksToUpsert.length,
            chapters: chaptersToUpsert.length,
            questions: questionsToUpsert.length,
          },
          book_ids: booksToUpsert.map((b) => b.id),
        });
      } catch (seedErr: any) {
        console.error('[Seed Jatrabari Error]:', seedErr);
        return res.status(500).json({ error: seedErr?.message || 'Failed to seed Jatrabari question bank.' });
      }
    }

    const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

    return res.status(200).json({ 
      status: 'ok', 
      timestamp: new Date().toISOString(),
      diagnostics: {
        has_supabase_url: !!SUPABASE_URL,
        has_supabase_key: !!SUPABASE_KEY,
        node_env: process.env.NODE_ENV,
        port: process.env.PORT
      }
    });
  }

  if (pathname.includes('/proxy-audio')) {
    const audioUrl = req.query.url as string;
    
    if (!audioUrl) {
      return res.status(400).json({ error: 'URL is required' });
    }

    try {
      let decodedAudioUrl = audioUrl;
      try {
        const candidate = decodeURIComponent(audioUrl);
        if (candidate.startsWith('https://')) decodedAudioUrl = candidate;
      } catch {}

      const response = await safeFetchExternalHttps(decodedAudioUrl, {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'audio/*,*/*;q=0.8'
      });
      
      if (!response.ok) {
        const status = response.status >= 400 && response.status < 500 ? response.status : 502;
        return res.status(status).json({ 
          error: `Upstream audio host returned status ${response.status}`,
          statusText: response.statusText 
        });
      }

      const contentLengthHeader = Number(response.headers.get('content-length') || 0);
      if (contentLengthHeader > MAX_PROXY_AUDIO_BYTES) {
        return res.status(413).json({ error: 'Audio file exceeds maximum size limit' });
      }

      const arrayBuffer = await response.arrayBuffer();
      const rawBuffer = Buffer.from(arrayBuffer);
      if (rawBuffer.length > MAX_PROXY_AUDIO_BYTES) {
        return res.status(413).json({ error: 'Audio file exceeds maximum size limit' });
      }

      let contentType = (response.headers.get('content-type') || 'audio/mpeg').split(';')[0].trim().toLowerCase();
      if (contentType.includes('html') || contentType.includes('javascript') || contentType.includes('svg')) {
        return res.status(415).json({ error: 'Unsupported audio media type' });
      }
      if (contentType.includes('octet-stream') || contentType.includes('text/')) {
        contentType = decodedAudioUrl.toLowerCase().includes('.wav') ? 'audio/wav' : 'audio/mpeg';
      }

      // Upsample 8kHz telephony WAV to 16kHz for universal mobile/desktop browser compatibility
      let finalBuffer: any = rawBuffer;
      if (contentType.includes('wav') || decodedAudioUrl.toLowerCase().includes('.wav') || rawBuffer.toString('ascii', 0, 4) === 'RIFF') {
        contentType = 'audio/wav';
        try {
          finalBuffer = upsample8kTo16k(rawBuffer);
        } catch (convErr) {
          console.warn('WAV upsample error (using raw buffer):', convErr);
        }
      }

      const totalSize = finalBuffer.length;
      res.setHeader('Content-Type', contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=86400');

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const parts = rangeHeader.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10) || 0;
        const end = parts[1] ? parseInt(parts[1], 10) : totalSize - 1;

        if (start >= totalSize || end >= totalSize) {
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          return res.status(416).end();
        }

        const chunk = finalBuffer.subarray(start, end + 1);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', chunk.length.toString());
        return res.status(206).send(chunk);
      } else {
        res.setHeader('Content-Length', totalSize.toString());
        return res.status(200).send(finalBuffer);
      }
    } catch (error: any) {
      const msg = error?.message || 'Audio proxy error';
      if (msg.includes('Blocked unsafe')) {
        return res.status(400).json({ error: 'Invalid or disallowed audio URL' });
      }
      console.error('Audio Proxy Error:', error);
      return res.status(502).json({ error: msg });
    }
  }

  if (pathname.includes('/proxy-image')) {
    const imageUrl = req.query.url as string;
    
    if (!imageUrl) {
      return res.status(400).json({ error: 'URL is required' });
    }

    try {
      let finalUrl = imageUrl;
      try {
        const decodedUrl = decodeURIComponent(imageUrl);
        if (decodedUrl.startsWith('https://')) {
          finalUrl = decodedUrl;
        }
      } catch {}

      const response = await safeFetchExternalHttps(finalUrl, {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'image/webp,image/png,image/jpeg,image/gif,image/avif,*/*;q=0.5'
      });
      
      if (!response.ok) {
        const status = response.status >= 400 && response.status < 500 ? response.status : 502;
        return res.status(status).json({ 
          error: `Upstream image host returned status ${response.status}`,
          statusText: response.statusText 
        });
      }

      const contentLengthHeader = Number(response.headers.get('content-length') || 0);
      if (contentLengthHeader > MAX_PROXY_IMAGE_BYTES) {
        return res.status(413).json({ error: 'Image exceeds maximum size limit' });
      }

      let contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (
        contentType.includes('svg') ||
        contentType.includes('html') ||
        contentType.includes('xml') ||
        contentType.includes('javascript')
      ) {
        return res.status(415).json({ error: 'Unsupported or unsafe image media type' });
      }

      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length > MAX_PROXY_IMAGE_BYTES) {
        return res.status(413).json({ error: 'Image exceeds maximum size limit' });
      }

      // Sniff payload prefix to block SVG/HTML/XML masquerading under generic content types
      const headSnippet = buffer.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
      if (headSnippet.startsWith('<svg') || headSnippet.startsWith('<?xml') || headSnippet.startsWith('<!doctype html') || headSnippet.startsWith('<html') || headSnippet.includes('<script')) {
        return res.status(415).json({ error: 'Unsupported or unsafe image payload' });
      }

      const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/x-icon', 'image/vnd.microsoft.icon']);
      if (!ALLOWED_IMAGE_MIMES.has(contentType)) {
        const urlLower = finalUrl.toLowerCase().split('?')[0];
        if (urlLower.endsWith('.png')) contentType = 'image/png';
        else if (urlLower.endsWith('.webp')) contentType = 'image/webp';
        else if (urlLower.endsWith('.gif')) contentType = 'image/gif';
        else if (urlLower.endsWith('.avif')) contentType = 'image/avif';
        else if (urlLower.endsWith('.jpg') || urlLower.endsWith('.jpeg')) contentType = 'image/jpeg';
        else return res.status(415).json({ error: 'Unsupported image content type' });
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', buffer.length.toString());
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=31536000');

      return res.status(200).send(buffer);
    } catch (error: any) {
      const msg = error?.message || 'Image proxy error';
      if (msg.includes('Blocked unsafe')) {
        return res.status(400).json({ error: 'Invalid or disallowed image URL' });
      }
      console.error('Image Proxy Error:', error);
      return res.status(502).json({ error: msg });
    }
  }

  return res.status(404).json({ error: 'System action not found' });
}
