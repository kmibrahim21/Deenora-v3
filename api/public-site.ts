import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import {
  resolvePassMark,
  getHighSchoolComponentFailureDetails,
  hasHighSchoolComponentFailure,
  getCombinedComponentFailureDetails,
  getSubjectGradeAndPoint,
  getOptionalBonusMarks,
} from '../src/utils/resultCalculations.js';

const supabase = getSupabaseAdmin();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PHOTO_BYTES = 150 * 1024; // 150KB limit

function toEnDigits(str: string): string {
  const bn = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(str || '').replace(/[০-৯]/g, (d) => String(bn.indexOf(d)));
}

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

function sanitizeText(val: any, maxLen = 200): string {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen);
}

export interface PublicOnlinePaymentConfig {
  enabled: boolean;
  title?: string;
  instruction?: string;
  enable_trx_form?: boolean;
  bkash_number?: string;
  bkash_type?: 'personal' | 'merchant' | 'agent';
  nagad_number?: string;
  nagad_type?: 'personal' | 'merchant' | 'agent';
  rocket_number?: string;
  rocket_type?: 'personal' | 'merchant' | 'agent';
  bank_details?: string;
}

const ALLOWED_PAYMENT_ACCOUNT_TYPES = new Set(['personal', 'merchant', 'agent']);
const ALLOWED_PAYMENT_METHODS = new Set(['bKash', 'Nagad', 'Rocket', 'Bank']);

function sanitizePaymentAccountType(val: any): 'personal' | 'merchant' | 'agent' {
  const s = String(val || '').trim().toLowerCase();
  return ALLOWED_PAYMENT_ACCOUNT_TYPES.has(s) ? (s as 'personal' | 'merchant' | 'agent') : 'personal';
}

function sanitizeOnlinePaymentConfig(raw: any): PublicOnlinePaymentConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  return {
    enabled: Boolean(raw.enabled),
    title: sanitizeText(raw.title, 140),
    instruction: sanitizeText(raw.instruction, 400),
    enable_trx_form: Boolean(raw.enable_trx_form),
    bkash_number: sanitizeText(raw.bkash_number, 30),
    bkash_type: sanitizePaymentAccountType(raw.bkash_type),
    nagad_number: sanitizeText(raw.nagad_number, 30),
    nagad_type: sanitizePaymentAccountType(raw.nagad_type),
    rocket_number: sanitizeText(raw.rocket_number, 30),
    rocket_type: sanitizePaymentAccountType(raw.rocket_type),
    bank_details: sanitizeText(raw.bank_details, 600),
  };
}

// Lightweight per-IP sliding window rate limiter for public POST submissions
const publicSubmitRateLimitMap = new Map<string, number[]>();
const PUBLIC_SUBMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const PUBLIC_SUBMIT_MAX_PER_WINDOW = 8;

function getClientIp(req: any): string {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  const realIp = req?.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim().slice(0, 64);
  }
  return String(req?.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function isRateLimited(bucketKey: string, maxRequests = PUBLIC_SUBMIT_MAX_PER_WINDOW): boolean {
  const now = Date.now();
  if (publicSubmitRateLimitMap.size > 2000) {
    for (const [k, stamps] of publicSubmitRateLimitMap.entries()) {
      const recent = stamps.filter((t) => now - t < PUBLIC_SUBMIT_WINDOW_MS);
      if (recent.length === 0) publicSubmitRateLimitMap.delete(k);
      else publicSubmitRateLimitMap.set(k, recent);
    }
  }
  const existing = (publicSubmitRateLimitMap.get(bucketKey) || []).filter(
    (t) => now - t < PUBLIC_SUBMIT_WINDOW_MS
  );
  if (existing.length >= maxRequests) {
    publicSubmitRateLimitMap.set(bucketKey, existing);
    return true;
  }
  existing.push(now);
  publicSubmitRateLimitMap.set(bucketKey, existing);
  return false;
}

function isSafePhotoUrl(url: string): boolean {
  if (!url) return true;
  if (url.startsWith('data:image/')) {
    return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function estimateByteSize(str: string): number {
  if (!str) return 0;
  if (str.startsWith('data:image/')) {
    const commaIdx = str.indexOf(',');
    const b64 = commaIdx !== -1 ? str.slice(commaIdx + 1) : str;
    return Math.ceil((b64.length * 3) / 4);
  }
  return Buffer.byteLength(str, 'utf8');
}

function isPublicWebsiteEnabled(inst: any): boolean {
  if (!inst) return false;
  const cfg = parseConfigJson(inst.config_json);
  return cfg?.modules?.public_website === true;
}

function parseSafeStudentExtraFromNotes(notes?: string | null): {
  father_name: string;
  department: string;
} {
  if (!notes || typeof notes !== 'string') {
    return { father_name: '', department: '' };
  }
  const match = notes.match(/\[ADM_EXTRA:(\{[\s\S]*?\})\]/);
  if (!match) {
    return { father_name: '', department: '' };
  }
  try {
    const parsed = JSON.parse(match[1]);
    if (!parsed || typeof parsed !== 'object') {
      return { father_name: '', department: '' };
    }
    return {
      father_name: sanitizeText(parsed.father_name, 120),
      department: sanitizeText(parsed.department, 100),
    };
  } catch {
    return { father_name: '', department: '' };
  }
}

function getOverallGradeFromGpa(gpa: number, isPassed: boolean): string {
  if (!isPassed) return 'F';
  if (gpa >= 5.0) return 'A+';
  if (gpa >= 4.0) return 'A';
  if (gpa >= 3.5) return 'A-';
  if (gpa >= 3.0) return 'B';
  if (gpa >= 2.0) return 'C';
  if (gpa >= 1.0) return 'D';
  return 'F';
}

function getQawmiDivision(percentage: number, passed: boolean): string {
  if (!passed) return 'রাসিব';
  if (percentage >= 80) return 'মুমতায';
  if (percentage >= 65) return 'জাইয়্যেদ জিদ্দান';
  if (percentage >= 50) return 'জাইয়্যেদ';
  return 'মাকবুল';
}

function isMissingColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .* does not exist/i.test(msg) ||
    /could not find the .* column/i.test(msg)
  );
}

function roundTwo(val: number): number {
  return Math.round(val * 100) / 100;
}

function parseNullableNum(val: unknown): number | null {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? roundTwo(n) : null;
}

type PublicEvaluatableSubjectMark = {
  subject_id: string;
  marks_obtained: number;
  full_marks: number;
  pass_marks: number;
  cq_marks: number | null;
  mcq_marks: number | null;
  practical_marks: number | null;
  ct_marks: number | null;
  cq_full_marks: number | null;
  mcq_full_marks: number | null;
  practical_full_marks: number | null;
  ct_full_marks: number | null;
  cq_pass_marks?: number | null;
  mcq_pass_marks?: number | null;
  practical_pass_marks?: number | null;
  ct_pass_marks?: number | null;
  is_optional: boolean;
  pair_with_id: string | null;
};

function evaluatePublicStudentMarks(params: {
  entries: PublicEvaluatableSubjectMark[];
  matchedEngine: 'befaq' | 'school';
  resultSystem: string;
  optTotalMode: 'include' | 'exclude' | 'bonus_above_40';
  isOptionalForStudent: (subjectId: string, fallbackIsOptional?: boolean) => boolean;
}): {
  total_marks: number;
  max_total: number;
  percentage: number;
  is_passed: boolean;
  gpaNum: number;
  gpa: string;
  overall_grade: string;
  division: string;
} {
  const { entries, matchedEngine, resultSystem, optTotalMode, isOptionalForStudent } = params;
  const byId = new Map<string, PublicEvaluatableSubjectMark>();
  for (const entry of entries) {
    if (entry.subject_id && !byId.has(entry.subject_id)) {
      byId.set(entry.subject_id, entry);
    }
  }

  const processedIds = new Set<string>();
  let totalMarks = 0;
  let totalPossible = 0;
  let passStatus = true;
  let pointsSum = 0;
  let numMainSubjects = 0;
  const isHighSchool = matchedEngine === 'school' && resultSystem === 'high_school';

  for (const sub of entries) {
    if (processedIds.has(sub.subject_id)) continue;

    // Child subjects are evaluated together with their parent when parent exists
    if (matchedEngine === 'school' && sub.pair_with_id && byId.has(sub.pair_with_id)) {
      continue;
    }

    const children =
      matchedEngine === 'school'
        ? entries.filter((c) => c.pair_with_id && c.pair_with_id === sub.subject_id)
        : [];

    if (children.length > 0) {
      const isPairOptional =
        isOptionalForStudent(sub.subject_id, sub.is_optional) ||
        children.some((c) => isOptionalForStudent(c.subject_id, c.is_optional));
      const isOptionalEffectively =
        isPairOptional && (resultSystem === 'grading_optional' || resultSystem === 'high_school');

      let combinedObtained = sub.marks_obtained;
      let combinedFull = sub.full_marks;
      let combinedFailed = false;

      for (const child of children) {
        combinedObtained += child.marks_obtained;
        combinedFull += child.full_marks;
        processedIds.add(child.subject_id);
      }

      if (isHighSchool) {
        const combinedCompFail = getCombinedComponentFailureDetails(
          [sub, ...children],
          [
            { cq: sub.cq_marks, mcq: sub.mcq_marks, practical: sub.practical_marks, ct: sub.ct_marks },
            ...children.map((child) => ({
              cq: child.cq_marks,
              mcq: child.mcq_marks,
              practical: child.practical_marks,
              ct: child.ct_marks,
            })),
          ]
        );
        if (combinedCompFail.anyFailed) {
          combinedFailed = true;
        }
      }

      const pairedSubjects = [sub, ...children];
      const combinedPassMark = pairedSubjects.reduce(
        (sum, pSub) => sum + resolvePassMark(pSub.pass_marks, pSub.full_marks || 100),
        0
      );
      if (combinedObtained < combinedPassMark) {
        combinedFailed = true;
      }

      const pct = combinedFull > 0 ? (combinedObtained / combinedFull) * 100 : 0;
      const { gpa: gpStr } = getSubjectGradeAndPoint(pct, !combinedFailed);
      const gp = parseFloat(gpStr) || 0;

      if (!isOptionalEffectively && combinedFailed) {
        passStatus = false;
      }

      if (!isOptionalEffectively || optTotalMode === 'include') {
        totalMarks += combinedObtained;
        totalPossible += combinedFull;
      } else if (optTotalMode === 'bonus_above_40') {
        totalMarks += getOptionalBonusMarks(combinedObtained, combinedFull);
      }

      if (resultSystem === 'grading_optional' || resultSystem === 'high_school') {
        if (!isPairOptional) {
          pointsSum += gp;
          numMainSubjects += 1;
        } else if (gp > 2) {
          pointsSum += gp - 2;
        }
      } else {
        pointsSum += gp;
        numMainSubjects += 1;
      }

      processedIds.add(sub.subject_id);
    } else {
      const score = sub.marks_obtained;
      const full = sub.full_marks;
      const pass = sub.pass_marks;
      let failed = score < pass;

      if (
        isHighSchool &&
        hasHighSchoolComponentFailure(
          {
            cq_full_marks: sub.cq_full_marks,
            mcq_full_marks: sub.mcq_full_marks,
            practical_full_marks: sub.practical_full_marks,
            ct_full_marks: sub.ct_full_marks,
            cq_pass_marks: sub.cq_pass_marks,
            mcq_pass_marks: sub.mcq_pass_marks,
            practical_pass_marks: sub.practical_pass_marks,
            ct_pass_marks: sub.ct_pass_marks,
          },
          {
            cq: sub.cq_marks,
            mcq: sub.mcq_marks,
            practical: sub.practical_marks,
            ct: sub.ct_marks,
          }
        )
      ) {
        failed = true;
      }

      const isOptionalEffectively =
        isOptionalForStudent(sub.subject_id, sub.is_optional) &&
        (resultSystem === 'grading_optional' || resultSystem === 'high_school');

      if (!isOptionalEffectively && failed) {
        passStatus = false;
      }

      const pct = full > 0 ? (score / full) * 100 : 0;
      const { gpa: gpStr } = getSubjectGradeAndPoint(pct, !failed);
      const gp = parseFloat(gpStr) || 0;

      if (!isOptionalEffectively || optTotalMode === 'include') {
        totalMarks += score;
        totalPossible += full;
      } else if (optTotalMode === 'bonus_above_40') {
        totalMarks += getOptionalBonusMarks(score, full);
      }

      if (resultSystem === 'grading_optional' || resultSystem === 'high_school') {
        if (!isOptionalEffectively) {
          pointsSum += gp;
          numMainSubjects += 1;
        } else if (gp > 2) {
          pointsSum += gp - 2;
        }
      } else {
        pointsSum += gp;
        numMainSubjects += 1;
      }

      processedIds.add(sub.subject_id);
    }
  }

  const total_marks = roundTwo(totalMarks);
  const max_total = roundTwo(totalPossible);
  const percentage = max_total > 0 ? roundTwo((total_marks / max_total) * 100) : 0;
  const is_passed = entries.length > 0 && passStatus;
  let gpaNum = 0;
  if (is_passed && numMainSubjects > 0) {
    gpaNum = Math.min(5.0, roundTwo(pointsSum / numMainSubjects));
  }
  const gpa = is_passed ? gpaNum.toFixed(2) : '0.00';
  const overall_grade = getOverallGradeFromGpa(gpaNum, is_passed);
  const division = getQawmiDivision(percentage, is_passed);

  return {
    total_marks,
    max_total,
    percentage,
    is_passed,
    gpaNum,
    gpa,
    overall_grade,
    division,
  };
}

function filterEligibleAdmissionYears(years: any[]) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const activeYear = years.find((y) => y.status === 'active');
  const activeStart = activeYear?.start_date ? String(activeYear.start_date) : '';
  return years.filter((y) => {
    if (y.status === 'active') return true;
    // Include any upcoming/advance session whose end_date is today or in the future,
    // OR whose start_date is after the current active session's start_date
    const endStr = y.end_date ? String(y.end_date) : '';
    const startStr = y.start_date ? String(y.start_date) : '';
    if (endStr && endStr >= todayIso) return true;
    if (activeStart && startStr && startStr > activeStart) return true;
    if (startStr && startStr >= todayIso) return true;
    return false;
  });
}

async function findActiveInstitution(codeOrId: string) {
  const clean = sanitizeText(codeOrId, 80);
  if (!clean) return null;
  const cleanLower = clean.toLowerCase();

  const safeCols =
    'id, name, address, phone, contact_email, logo_url, institution_type, is_active, status, config_json';

  // Reject SQL/PostgREST wildcard characters in slug/code lookups
  const hasWildcard = /[%_*\\]/.test(clean);

  // 1. Lookup by Super Admin custom slug inside config_json->public_site->>slug (case-insensitive exact match)
  if (!hasWildcard) {
    const { data: bySlug, error: slugErr } = await supabase
      .from('institutions')
      .select(`${safeCols}, institute_code`)
      .filter('config_json->public_site->>slug', 'ilike', cleanLower)
      .limit(1);

    if (!slugErr && bySlug && bySlug.length > 0) {
      const inst = bySlug[0];
      const storedSlug = String(parseConfigJson(inst.config_json)?.public_site?.slug || '').trim().toLowerCase();
      if (storedSlug === cleanLower) {
        return inst.is_active === false ? null : inst;
      }
    } else if (
      slugErr &&
      (slugErr.code === '42703' || slugErr.code === 'PGRST204' || /institute_code/i.test(slugErr.message || ''))
    ) {
      const { data: bySlugFallback } = await supabase
        .from('institutions')
        .select(safeCols)
        .filter('config_json->public_site->>slug', 'ilike', cleanLower)
        .limit(1);

      if (bySlugFallback && bySlugFallback.length > 0) {
        const inst = bySlugFallback[0];
        const storedSlug = String(parseConfigJson(inst.config_json)?.public_site?.slug || '').trim().toLowerCase();
        if (storedSlug === cleanLower) {
          return inst.is_active === false ? null : inst;
        }
      }
    }

    // 2. Lookup by top-level institute_code (case-insensitive exact match)
    const { data: byTopCode, error: topErr } = await supabase
      .from('institutions')
      .select(`${safeCols}, institute_code`)
      .ilike('institute_code', clean)
      .limit(1);

    if (!topErr && byTopCode && byTopCode.length > 0) {
      const inst = byTopCode[0];
      if (String(inst.institute_code || '').trim().toLowerCase() === cleanLower) {
        return inst.is_active === false ? null : inst;
      }
    }

    // 3. Lookup inside config_json->>institute_code (case-insensitive exact match)
    const { data: byJsonCode, error: jsonErr } = await supabase
      .from('institutions')
      .select(safeCols)
      .ilike('config_json->>institute_code', clean)
      .limit(1);

    if (!jsonErr && byJsonCode && byJsonCode.length > 0) {
      const inst = byJsonCode[0];
      const jsonCode = String(parseConfigJson(inst.config_json)?.institute_code || '').trim().toLowerCase();
      if (jsonCode === cleanLower) {
        return inst.is_active === false ? null : inst;
      }
    }
  }

  // 4. Direct fallback lookup by UUID
  if (UUID_REGEX.test(clean)) {
    const { data, error } = await supabase
      .from('institutions')
      .select(`${safeCols}, institute_code`)
      .eq('id', clean)
      .maybeSingle();

    if (!error && data) {
      return data.is_active === false ? null : data;
    }
    // Retry without top-level institute_code column if not present in schema
    if (error && (error.code === '42703' || error.code === 'PGRST204' || /institute_code/i.test(error.message || ''))) {
      const { data: fallback } = await supabase
        .from('institutions')
        .select(safeCols)
        .eq('id', clean)
        .maybeSingle();
      return fallback && fallback.is_active !== false ? fallback : null;
    }
    return null;
  }

  return null;
}

function resolvePublicSitePrivacy(rawPublicSite: any): {
  show_student_count: boolean;
  show_teachers: boolean;
  result_search_mode: 'roll' | 'reg_no' | 'reg_or_phone';
} {
  const ps = rawPublicSite && typeof rawPublicSite === 'object' ? rawPublicSite : {};
  const mode =
    ps.result_search_mode === 'reg_no' || ps.result_search_mode === 'reg_or_phone'
      ? ps.result_search_mode
      : 'roll';
  return {
    show_student_count: ps.show_student_count !== false,
    show_teachers: ps.show_teachers !== false,
    result_search_mode: mode,
  };
}

function buildPublicInstitution(inst: any) {
  const cfg = parseConfigJson(inst.config_json);
  const rawPublicSite = cfg?.public_site && typeof cfg.public_site === 'object' ? cfg.public_site : {};
  const privacy = resolvePublicSitePrivacy(rawPublicSite);
  // Strip any accidental sensitive keys from public_site
  const safePublicSite: Record<string, any> = {
    show_student_count: privacy.show_student_count,
    show_teachers: privacy.show_teachers,
    result_search_mode: privacy.result_search_mode,
  };
  const allowedPublicKeys = [
    'slug',
    'theme_preset',
    'english_name',
    'tagline',
    'about',
    'ticker_text',
    'banner_text',
    'established_year',
    'office_hours',
    'admission_open',
    'admission_note',
    'principal_name',
    'principal_title',
    'principal_message',
    'principal_photo_url',
    'hero_image_url',
    'gallery_urls',
    'facebook_url',
    'youtube_url',
    'website_url',
    'map_url',
    'online_payment',
  ];
  const urlKeys = new Set(['facebook_url', 'youtube_url', 'website_url', 'map_url']);
  const photoKeys = new Set(['principal_photo_url', 'hero_image_url']);

  for (const key of allowedPublicKeys) {
    if (rawPublicSite[key] !== undefined) {
      if (key === 'online_payment') {
        const sanitizedPayment = sanitizeOnlinePaymentConfig(rawPublicSite.online_payment);
        if (sanitizedPayment) {
          safePublicSite.online_payment = sanitizedPayment;
        }
      } else if (key === 'english_name') {
        const cleanedEn = sanitizeText(rawPublicSite[key], 140);
        if (cleanedEn) {
          safePublicSite[key] = cleanedEn;
        }
      } else if (urlKeys.has(key)) {
        const rawUrl = typeof rawPublicSite[key] === 'string' ? rawPublicSite[key].trim() : '';
        if (rawUrl) {
          try {
            const parsed = new URL(rawUrl);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
              safePublicSite[key] = parsed.toString();
            }
          } catch {
            // Skip invalid URL
          }
        }
      } else if (photoKeys.has(key)) {
        const rawPhoto = typeof rawPublicSite[key] === 'string' ? rawPublicSite[key].trim() : '';
        if (rawPhoto && isSafePhotoUrl(rawPhoto)) {
          safePublicSite[key] = rawPhoto;
        }
      } else if (key === 'gallery_urls') {
        if (Array.isArray(rawPublicSite.gallery_urls)) {
          safePublicSite.gallery_urls = rawPublicSite.gallery_urls
            .filter((item: any) => typeof item === 'string' && item.trim() && isSafePhotoUrl(item.trim()))
            .map((item: string) => item.trim())
            .slice(0, 12);
        }
      } else {
        safePublicSite[key] = rawPublicSite[key];
      }
    }
  }

  return {
    id: inst.id,
    name: inst.name || '',
    address: inst.address || '',
    phone: inst.phone || '',
    contact_email: inst.contact_email || '',
    logo_url: inst.logo_url || '',
    institute_code: inst.institute_code || cfg?.institute_code || '',
    institution_type: inst.institution_type || 'madrasah',
    public_site: safePublicSite,
  };
}

function parseNoticeMessage(rawMessage: any): string {
  if (!rawMessage) return '';
  const str = String(rawMessage);
  if (str.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(str);
      if (parsed && typeof parsed === 'object') {
        return String(parsed.body || parsed.message || parsed.text || parsed.content || str);
      }
    } catch {
      // Plain text notice
    }
  }
  return str;
}

// --- PROGRAMMATIC SEO HELPERS (robots, sitemap, directory, seo_html) ---
const SEO_SITE_ORIGIN = 'https://deenora.app';
const SEO_DEFAULT_IMAGE = 'https://deenora.app/Deenora512.png';
const SEO_EXCLUDED_INSTITUTION_NAMES = new Set([
  'system_global_internal',
  'deenora system',
  'demoaccount',
  'kmibrahim institution',
]);

let cachedIndexHtml: { html: string; fetchedAt: number } | null = null;
const INDEX_HTML_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function getPublicHttpImageUrl(rawUrl?: string | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return SEO_DEFAULT_IMAGE;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('data:')) return SEO_DEFAULT_IMAGE;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Fall back to default brand image
  }
  return SEO_DEFAULT_IMAGE;
}

function truncateSeoText(text: string, maxLen = 165): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trim()}…`;
}

function extractSafeHttpUrls(rawList: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawList) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const normalized = parsed.toString();
        if (!seen.has(normalized)) {
          seen.add(normalized);
          out.push(normalized);
        }
      }
    } catch {
      // Ignore invalid URL
    }
  }
  return out;
}

function resolveCanonicalInstitutionMeta(inst: any) {
  const cfg = parseConfigJson(inst.config_json);
  const ps = cfg?.public_site && typeof cfg.public_site === 'object' ? cfg.public_site : {};
  const canonicalSlug = String(
    ps.slug || inst.institute_code || cfg?.institute_code || inst.id || ''
  ).trim();
  const prefix: 'm' | 's' = inst.institution_type === 'school' ? 's' : 'm';
  const bnName = sanitizeText(inst.name, 160) || 'শিক্ষা প্রতিষ্ঠান';
  const enName = sanitizeText(ps.english_name || cfg?.name_english, 140);
  const address = sanitizeText(inst.address, 200);
  const tagline = sanitizeText(ps.tagline, 200);
  const aboutText = sanitizeText(ps.about || ps.about_text || ps.tagline, 300);
  const sameAs = extractSafeHttpUrls([
    ps.facebook_url,
    ps.youtube_url,
    ps.map_url,
    ps.website_url,
  ]);
  const phone = sanitizeText(inst.phone, 40);
  const contactEmail = sanitizeText(inst.contact_email, 120);
  const logoHttpUrl = getPublicHttpImageUrl(inst.logo_url);
  const hasCustomHttpLogo = logoHttpUrl !== SEO_DEFAULT_IMAGE;
  const canonicalUrl = `${SEO_SITE_ORIGIN}/${prefix}/${encodeURIComponent(canonicalSlug)}`;

  return {
    id: inst.id,
    canonicalSlug,
    prefix,
    institutionType: inst.institution_type === 'school' ? 'school' : 'madrasah',
    bnName,
    enName,
    address,
    tagline,
    aboutText,
    sameAs,
    phone,
    contactEmail,
    logoHttpUrl,
    hasCustomHttpLogo,
    canonicalUrl,
  };
}

async function listPublicInstitutionsForSeo() {
  const colsWithCode =
    'id, name, address, phone, contact_email, logo_url, institution_type, is_active, config_json, institute_code, created_at';
  const colsWithoutCode =
    'id, name, address, phone, contact_email, logo_url, institution_type, is_active, config_json, created_at';
  const colsMinimal =
    'id, name, address, phone, contact_email, logo_url, institution_type, is_active, config_json';

  let rows: any[] = [];
  const { data, error } = await supabase.from('institutions').select(colsWithCode);
  if (!error && Array.isArray(data)) {
    rows = data;
  } else if (error && isMissingColumnError(error)) {
    const { data: fallbackData, error: fallbackErr } = await supabase
      .from('institutions')
      .select(colsWithoutCode);
    if (!fallbackErr && Array.isArray(fallbackData)) {
      rows = fallbackData;
    } else {
      const { data: minData } = await supabase.from('institutions').select(colsMinimal);
      rows = Array.isArray(minData) ? minData : [];
    }
  }

  const seenUrls = new Set<string>();
  const publicList: Array<ReturnType<typeof resolveCanonicalInstitutionMeta> & { lastmod?: string }> = [];

  for (const inst of rows) {
    if (!inst || inst.is_active === false) continue;
    if (!isPublicWebsiteEnabled(inst)) continue;

    const normName = String(inst.name || '').trim().toLowerCase();
    if (!normName || SEO_EXCLUDED_INSTITUTION_NAMES.has(normName)) continue;

    const meta = resolveCanonicalInstitutionMeta(inst);
    if (!meta.canonicalSlug || meta.canonicalSlug.toLowerCase() === 'demo') continue;
    if (seenUrls.has(meta.canonicalUrl)) continue;
    seenUrls.add(meta.canonicalUrl);

    const rawDate = inst.updated_at || inst.created_at;
    const lastmod =
      typeof rawDate === 'string' && !Number.isNaN(Date.parse(rawDate))
        ? new Date(rawDate).toISOString().slice(0, 10)
        : undefined;

    publicList.push({ ...meta, lastmod });
  }

  publicList.sort((a, b) => a.bnName.localeCompare(b.bnName, 'bn'));
  return publicList;
}

function resolveTrustedOriginForStaticHtml(req: any): string {
  const rawHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const hostNoPort = rawHost.split(':')[0];
  const isAllowedHost =
    hostNoPort === 'deenora.app' ||
    hostNoPort === 'www.deenora.app' ||
    hostNoPort.endsWith('.vercel.app') ||
    hostNoPort.endsWith('.run.app') ||
    (process.env.NODE_ENV !== 'production' &&
      (hostNoPort === 'localhost' || hostNoPort === '127.0.0.1'));

  if (isAllowedHost && rawHost) {
    const rawProto = String(req.headers?.['x-forwarded-proto'] || 'https')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const proto = rawProto === 'http' && (hostNoPort === 'localhost' || hostNoPort === '127.0.0.1')
      ? 'http'
      : 'https';
    return `${proto}://${rawHost}`;
  }

  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }

  return SEO_SITE_ORIGIN;
}

async function loadCompiledIndexHtml(req: any): Promise<string | null> {
  if (cachedIndexHtml && Date.now() - cachedIndexHtml.fetchedAt < INDEX_HTML_CACHE_TTL_MS) {
    return cachedIndexHtml.html;
  }

  // 1. Try reading compiled Vite dist/index.html from filesystem if available
  const candidatePaths = [
    path.join(process.cwd(), 'dist', 'index.html'),
    path.join(process.cwd(), 'public', 'index.html'),
  ];
  for (const filePath of candidatePaths) {
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8');
        if (content && content.includes('/assets/')) {
          cachedIndexHtml = { html: content, fetchedAt: Date.now() };
          return content;
        }
      }
    } catch {
      // Ignore filesystem read error and fall back to static CDN fetch
    }
  }

  // 2. Fetch static /index.html directly from trusted origin CDN (does not recurse through seo_html rewrite)
  const origin = resolveTrustedOriginForStaticHtml(req);
  try {
    const response = await fetch(`${origin}/index.html`, {
      headers: { Accept: 'text/html' },
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      const html = await response.text();
      if (html && html.includes('id="root"')) {
        cachedIndexHtml = { html, fetchedAt: Date.now() };
        return html;
      }
    }
  } catch (err) {
    console.warn('[public-site seo_html] Failed to fetch static /index.html:', err);
  }

  return cachedIndexHtml?.html || null;
}

function replaceSeoBlockInHtml(html: string, seoHeadMarkup: string, noscriptMarkup?: string): string {
  const markerRegex = /<!--\s*DEENORA_SEO_START\s*-->[\s\S]*?<!--\s*DEENORA_SEO_END\s*-->/;
  let updated = html;

  if (markerRegex.test(updated)) {
    updated = updated.replace(markerRegex, () => seoHeadMarkup);
  } else {
    updated = updated
      .replace(/<title>[\s\S]*?<\/title>/i, '')
      .replace(/<meta\s+[^>]*name=["']description["'][^>]*>/gi, '')
      .replace(/<link\s+[^>]*rel=["']canonical["'][^>]*>/gi, '')
      .replace(/<meta\s+[^>]*property=["']og:[^"']+["'][^>]*>/gi, '')
      .replace(/<meta\s+[^>]*name=["']twitter:[^"']+["'][^>]*>/gi, '')
      .replace(/<script\s+[^>]*id=["']deenora-seo-jsonld["'][^>]*>[\s\S]*?<\/script>/gi, '');

    updated = updated.replace(/<\/head>/i, () => `${seoHeadMarkup}\n  </head>`);
  }

  if (noscriptMarkup) {
    const rootDivRegex = /(<div\s+id=["']root["']\s*><\/div>)/i;
    if (rootDivRegex.test(updated)) {
      updated = updated.replace(rootDivRegex, (_match, rootDiv) => `${rootDiv}\n    ${noscriptMarkup}`);
    }
  }

  return updated;
}

function buildInstitutionSeoPayload(inst: any) {
  const meta = resolveCanonicalInstitutionMeta(inst);
  const canonicalUrl = meta.canonicalUrl;

  const titleParts = [
    `${meta.bnName}${meta.enName ? ` | ${meta.enName}` : ''}`,
    meta.address ? meta.address : '',
  ].filter(Boolean);
  const pageTitle = titleParts.join(' — ').trim();

  const rawDescription =
    meta.aboutText ||
    meta.tagline ||
    `${meta.bnName}${meta.address ? ` (${meta.address})` : ''} - অফিসিয়াল ওয়েবসাইট, ভর্তি তথ্য, নোটিশ ও পরীক্ষার ফলাফল।`;
  const description = truncateSeoText(rawDescription, 165);

  const schemaObj: Record<string, any> = {
    '@context': 'https://schema.org',
    '@type': meta.institutionType === 'school' ? 'School' : 'EducationalOrganization',
    name: meta.bnName,
    url: canonicalUrl,
    logo: meta.logoHttpUrl,
    image: meta.logoHttpUrl,
    description,
    ...(meta.enName ? { alternateName: meta.enName } : {}),
    ...(meta.sameAs.length > 0 ? { sameAs: meta.sameAs } : {}),
  };
  if (meta.address) {
    schemaObj.address = {
      '@type': 'PostalAddress',
      streetAddress: meta.address,
      addressCountry: 'BD',
    };
  }
  if (meta.phone) schemaObj.telephone = meta.phone;
  if (meta.contactEmail) schemaObj.email = meta.contactEmail;

  const escTitle = escapeHtml(pageTitle);
  const escDesc = escapeHtml(description);
  const escCanonical = escapeHtml(canonicalUrl);
  const escImg = escapeHtml(meta.logoHttpUrl);
  const escSiteName = escapeHtml(meta.bnName);

  const seoHeadMarkup = [
    '<!-- DEENORA_SEO_START -->',
    `    <title>${escTitle}</title>`,
    `    <meta name="description" content="${escDesc}" />`,
    `    <link rel="canonical" href="${escCanonical}" />`,
    `    <meta property="og:type" content="website" />`,
    `    <meta property="og:site_name" content="${escSiteName}" />`,
    `    <meta property="og:title" content="${escTitle}" />`,
    `    <meta property="og:description" content="${escDesc}" />`,
    `    <meta property="og:url" content="${escCanonical}" />`,
    `    <meta property="og:image" content="${escImg}" />`,
    `    <meta name="twitter:card" content="summary_large_image" />`,
    `    <meta name="twitter:title" content="${escTitle}" />`,
    `    <meta name="twitter:description" content="${escDesc}" />`,
    `    <meta name="twitter:image" content="${escImg}" />`,
    `    <script type="application/ld+json" id="deenora-seo-jsonld">${safeJsonLd(schemaObj)}</script>`,
    '    <!-- DEENORA_SEO_END -->',
  ].join('\n');

  const noscriptMarkup = [
    '<noscript>',
    '      <main style="max-width:760px;margin:24px auto;padding:24px;background:#ffffff;color:#0f172a;border-radius:16px;font-family:\'Hind Siliguri\',sans-serif;">',
    `        <h1 style="margin:0 0 8px;font-size:24px;">${escapeHtml(meta.bnName)}</h1>`,
    meta.enName ? `        <p style="margin:0 0 8px;font-size:15px;color:#334155;">${escapeHtml(meta.enName)}</p>` : '',
    meta.address ? `        <p style="margin:0 0 8px;font-size:14px;color:#475569;">ঠিকানা: ${escapeHtml(meta.address)}</p>` : '',
    meta.aboutText
      ? `        <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">${escapeHtml(meta.aboutText)}</p>`
      : `        <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">${escDesc}</p>`,
    meta.phone ? `        <p style="margin:0 0 12px;font-size:14px;">যোগাযোগ: ${escapeHtml(meta.phone)}</p>` : '',
    `        <p style="margin:12px 0 0;font-size:13px;"><a href="${SEO_SITE_ORIGIN}/institutions" style="color:#1d4ed8;">সকল নিবন্ধিত শিক্ষাপ্রতিষ্ঠান দেখুন — Deenora Directory</a></p>`,
    '      </main>',
    '    </noscript>',
  ]
    .filter(Boolean)
    .join('\n');

  return { seoHeadMarkup, noscriptMarkup };
}

function renderDirectoryHtml(
  institutions: Array<ReturnType<typeof resolveCanonicalInstitutionMeta> & { lastmod?: string }>
): string {
  const pageTitle = 'নিবন্ধিত মাদ্রাসা ও শিক্ষাপ্রতিষ্ঠান ডিরেক্টরি | Deenora Institutions';
  const description =
    'Deenora প্ল্যাটফর্মে নিবন্ধিত বাংলাদেশের মাদ্রাসা ও শিক্ষাপ্রতিষ্ঠানসমূহের অফিসিয়াল পাবলিক ওয়েবসাইট, অনলাইন ভর্তি, নোটিশ ও পরীক্ষার ফলাফলের তালিকা।';
  const canonicalUrl = `${SEO_SITE_ORIGIN}/institutions`;

  const itemListSchema = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: pageTitle,
    description,
    url: canonicalUrl,
    numberOfItems: institutions.length,
    itemListElement: institutions.map((inst, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: inst.bnName,
      url: inst.canonicalUrl,
    })),
  };

  const cardsHtml =
    institutions.length === 0
      ? `<div class="empty">বর্তমানে কোনো পাবলিক ওয়েবসাইট তালিকাভুক্ত নেই।</div>`
      : institutions
          .map((inst) => {
            const initial = escapeHtml(inst.bnName.slice(0, 1) || 'D');
            const logoHtml = inst.hasCustomHttpLogo
              ? `<img src="${escapeHtml(inst.logoHttpUrl)}" alt="${escapeHtml(inst.bnName)}" loading="lazy" width="56" height="56" />`
              : `<span class="fallback-logo">${initial}</span>`;
            const badgeText = inst.institutionType === 'school' ? 'স্কুল / কলেজ' : 'মাদ্রাসা';

            return `<article class="card">
        <div class="card-head">
          <div class="logo-box">${logoHtml}</div>
          <div class="card-meta">
            <span class="badge">${badgeText}</span>
            <h2><a href="${escapeHtml(inst.canonicalUrl)}">${escapeHtml(inst.bnName)}</a></h2>
            ${inst.enName ? `<p class="en-name">${escapeHtml(inst.enName)}</p>` : ''}
          </div>
        </div>
        ${inst.address ? `<p class="addr">${escapeHtml(inst.address)}</p>` : ''}
        <a class="visit-btn" href="${escapeHtml(inst.canonicalUrl)}">ওয়েবসাইট দেখুন &rarr;</a>
      </article>`;
          })
          .join('\n      ');

  return `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
  <link rel="icon" type="image/png" href="${SEO_SITE_ORIGIN}/Deenora192.png" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Deenora" />
  <meta property="og:title" content="${escapeHtml(pageTitle)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
  <meta property="og:image" content="${SEO_DEFAULT_IMAGE}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(pageTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${SEO_DEFAULT_IMAGE}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&display=swap" />
  <script type="application/ld+json">${safeJsonLd(itemListSchema)}</script>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: 'Hind Siliguri', system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; line-height: 1.5; }
    header { background: #0f172a; color: #ffffff; padding: 20px 16px; border-bottom: 1px solid #1e293b; }
    .container { max-width: 1120px; margin: 0 auto; padding: 0 16px; }
    .nav { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .brand { display: inline-flex; align-items: center; gap: 10px; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 20px; }
    .brand img { width: 34px; height: 34px; border-radius: 8px; }
    .home-link { color: #cbd5e1; text-decoration: none; font-size: 14px; font-weight: 600; padding: 8px 14px; border-radius: 10px; background: rgba(255,255,255,0.08); }
    .home-link:hover { background: rgba(255,255,255,0.16); color: #ffffff; }
    .hero { padding: 36px 0 24px; }
    .hero h1 { margin: 0 0 8px; font-size: clamp(24px, 4vw, 34px); color: #0f172a; line-height: 1.25; }
    .hero p { margin: 0; color: #475569; font-size: 15px; max-width: 720px; }
    .count { margin-top: 12px; display: inline-block; font-size: 13px; font-weight: 600; color: #1d4ed8; background: #eff6ff; border: 1px solid #bfdbfe; padding: 4px 12px; border-radius: 999px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 16px; padding-bottom: 48px; }
    .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 18px; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 1px 2px rgba(15,23,42,0.04); transition: transform 0.15s ease, box-shadow 0.15s ease; }
    .card:hover { transform: translateY(-2px); box-shadow: 0 10px 24px rgba(15,23,42,0.08); }
    .card-head { display: flex; align-items: flex-start; gap: 12px; }
    .logo-box { width: 56px; height: 56px; border-radius: 12px; background: #f1f5f9; border: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: center; overflow: hidden; flex-shrink: 0; }
    .logo-box img { width: 100%; height: 100%; object-fit: contain; }
    .fallback-logo { font-size: 22px; font-weight: 700; color: #1d4ed8; }
    .card-meta { min-width: 0; flex: 1; }
    .badge { display: inline-block; font-size: 11px; font-weight: 700; color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; padding: 2px 8px; border-radius: 999px; margin-bottom: 4px; }
    .card h2 { margin: 0; font-size: 17px; line-height: 1.35; }
    .card h2 a { color: #0f172a; text-decoration: none; }
    .card h2 a:hover { color: #1d4ed8; }
    .en-name { margin: 2px 0 0; font-size: 13px; color: #64748b; }
    .addr { margin: 0; font-size: 13.5px; color: #475569; }
    .visit-btn { margin-top: auto; display: inline-flex; align-items: center; justify-content: center; padding: 10px 14px; border-radius: 10px; background: #1d4ed8; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; }
    .visit-btn:hover { background: #1e40af; }
    .empty { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 36px; text-align: center; color: #64748b; }
    footer { border-top: 1px solid #e2e8f0; background: #ffffff; padding: 20px 0; text-align: center; font-size: 13px; color: #64748b; }
    footer a { color: #1d4ed8; text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <header>
    <div class="container nav">
      <a class="brand" href="${SEO_SITE_ORIGIN}/">
        <img src="${SEO_SITE_ORIGIN}/Deenora192.png" alt="Deenora" />
        <span>Deenora</span>
      </a>
      <a class="home-link" href="${SEO_SITE_ORIGIN}/">মূল ওয়েবসাইটে ফিরে যান</a>
    </div>
  </header>
  <main class="container">
    <section class="hero">
      <h1>নিবন্ধিত মাদ্রাসা ও শিক্ষাপ্রতিষ্ঠান ডিরেক্টরি</h1>
      <p>Deenora-তে যুক্ত বাংলাদেশের মাদ্রাসা ও শিক্ষাপ্রতিষ্ঠানসমূহের অফিসিয়াল ওয়েবসাইট, অনলাইন ভর্তি তথ্য, নোটিশ বোর্ড এবং পরীক্ষার ফলাফল সরাসরি ভিজিট করুন।</p>
      <span class="count">মোট নিবন্ধিত ওয়েবসাইট: ${institutions.length}টি</span>
    </section>
    <section class="grid">
      ${cardsHtml}
    </section>
  </main>
  <footer>
    <div class="container">
      Powered by <a href="${SEO_SITE_ORIGIN}/">Deenora</a> — আধুনিক মাদ্রাসা ও শিক্ষাপ্রতিষ্ঠান ম্যানেজমেন্ট সফটওয়্যার
    </div>
  </footer>
</body>
</html>`;
}

export default async function handler(req: any, res: any) {
  try {
    const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
    const queryAction = sanitizeText(url.searchParams.get('action') || req.query?.action, 40);

    // Handle POST: Online Admission Submission
    if (req.method === 'POST') {
      res.setHeader('Cache-Control', 'no-store');
      let body = req.body;
      if (typeof body === 'string' && body.trim().startsWith('{')) {
        try {
          body = JSON.parse(body);
        } catch {
          return res.status(400).json({ error: 'Invalid JSON body' });
        }
      }
      body = body || {};

      const action = sanitizeText(body.action || queryAction, 40);

      // Handle POST: Public Online Payment Confirmation Notice (TrxID submission)
      if (action === 'submit_payment_notice') {
        const clientIp = getClientIp(req);
        if (isRateLimited(`payment:${clientIp}`, 8)) {
          return res.status(429).json({
            error: 'অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
          });
        }

        const institution_id = sanitizeText(body.institution_id, 60);
        const payer_name = sanitizeText(body.payer_name, 120);
        const rawPayerPhone = sanitizeText(body.payer_phone, 30);
        const payer_phone = toEnDigits(rawPayerPhone).replace(/[^\d+]/g, '');
        const rawMethod = sanitizeText(body.method, 20);
        const method = ALLOWED_PAYMENT_METHODS.has(rawMethod) ? rawMethod : '';
        const rawAmount = Number(toEnDigits(String(body.amount ?? '')).replace(/[^\d.]/g, ''));
        const amount = Number.isFinite(rawAmount) ? Math.round(rawAmount * 100) / 100 : 0;
        const purpose = sanitizeText(body.purpose, 80) || 'অনলাইন পেমেন্ট';
        const trx_id = sanitizeText(body.trx_id, 80);
        const student_note = sanitizeText(body.student_note, 300);

        if (!UUID_REGEX.test(institution_id)) {
          return res.status(400).json({ error: 'সঠিক প্রতিষ্ঠান পাওয়া যায়নি।' });
        }
        if (!payer_name || payer_name.length < 2) {
          return res.status(400).json({ error: 'প্রেরকের নাম সঠিকভাবে লিখুন।' });
        }
        const digitsOnlyPhone = payer_phone.replace(/\D/g, '');
        if (digitsOnlyPhone.length < 10 || digitsOnlyPhone.length > 15) {
          return res.status(400).json({ error: 'সঠিক মোবাইল নম্বর দিন (১১ ডিজিট)।' });
        }
        if (!method) {
          return res.status(400).json({ error: 'সঠিক পেমেন্ট মাধ্যম নির্বাচন করুন।' });
        }
        if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) {
          return res.status(400).json({ error: 'সঠিক টাকার পরিমাণ লিখুন।' });
        }

        // Verify active institution + public_website enabled + online_payment enabled + enable_trx_form enabled
        const { data: instRow } = await supabase
          .from('institutions')
          .select('id, is_active, status, config_json')
          .eq('id', institution_id)
          .maybeSingle();

        const instRowCfg = parseConfigJson(instRow?.config_json);
        const isBranchManuallyDisabled =
          instRowCfg?.branch_manually_disabled === true ||
          String(instRowCfg?.branch_manually_disabled) === 'true';

        if (!instRow || instRow.status === 'suspended' || isBranchManuallyDisabled) {
          return res.status(404).json({ error: 'প্রতিষ্ঠানটি সক্রিয় নয়।' });
        }

        const parentId =
          typeof instRowCfg?.parent_institution_id === 'string'
            ? instRowCfg.parent_institution_id.trim()
            : '';
        let parentRow: any = null;
        if (parentId && UUID_REGEX.test(parentId)) {
          const { data } = await supabase
            .from('institutions')
            .select('id, is_active, status, config_json')
            .eq('id', parentId)
            .maybeSingle();
          parentRow = data;
        }

        const isParentActive = Boolean(
          parentRow && parentRow.is_active !== false && parentRow.status !== 'suspended'
        );
        const isTargetActive = instRow.is_active !== false || isParentActive;
        if (!isTargetActive) {
          return res.status(404).json({ error: 'প্রতিষ্ঠানটি সক্রিয় নয়।' });
        }

        const portalEnabled =
          isPublicWebsiteEnabled(instRow) ||
          (isParentActive && isPublicWebsiteEnabled(parentRow));
        if (!portalEnabled) {
          return res.status(403).json({ error: 'এই প্রতিষ্ঠানের পাবলিক ওয়েবসাইট বর্তমানে বন্ধ রয়েছে।' });
        }

        const paymentCfg = sanitizeOnlinePaymentConfig(instRowCfg?.public_site?.online_payment);
        if (!paymentCfg?.enabled || !paymentCfg?.enable_trx_form) {
          return res.status(403).json({
            error: 'এই প্রতিষ্ঠানের অনলাইন পেমেন্ট কনফার্মেশন ফর্ম বর্তমানে চালু নেই।',
          });
        }

        const structuredPayload = {
          type: 'public_payment_notice',
          payer_name,
          payer_phone,
          method,
          amount,
          purpose,
          trx_id,
          student_note,
          submitted_at: new Date().toISOString(),
        };

        const { error: insertErr } = await supabase.from('messages').insert({
          institution_id,
          class_name: '__PUBLIC_PAYMENT__',
          title: `অনলাইন পেমেন্ট (${method} - ${amount}৳)`,
          message: JSON.stringify(structuredPayload),
          sender_name: payer_name,
        });

        if (insertErr) {
          console.error('[public-site] submit_payment_notice insert error:', insertErr);
          return res.status(500).json({
            error: 'পেমেন্ট তথ্য জমা দিতে সমস্যা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
          });
        }

        return res.status(200).json({
          success: true,
          message: 'আপনার পেমেন্ট তথ্য সফলভাবে জমা হয়েছে।',
        });
      }

      if (action !== 'submit_admission') {
        return res.status(400).json({ error: 'Unsupported action' });
      }

      const admissionClientIp = getClientIp(req);
      if (isRateLimited(`admission:${admissionClientIp}`, 12)) {
        return res.status(429).json({
          error: 'অনেকবার আবেদন করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
        });
      }

      const institution_id = sanitizeText(body.institution_id, 60);
      const class_id = sanitizeText(body.class_id, 60);
      const academic_year_id = sanitizeText(body.academic_year_id, 60);
      const student_name = sanitizeText(body.student_name, 140);
      const student_name_en = sanitizeText(body.student_name_en, 140);
      const date_of_birth = sanitizeText(body.date_of_birth, 20);
      const rawGender = sanitizeText(body.gender, 20).toLowerCase();
      const gender = rawGender === 'male' || rawGender === 'female' ? rawGender : '';
      const father_name = sanitizeText(body.father_name, 140);
      const mother_name = sanitizeText(body.mother_name, 140);
      const rawPhone = sanitizeText(body.guardian_phone, 30);
      const guardian_phone = toEnDigits(rawPhone).replace(/[^\d+]/g, '');
      const address = sanitizeText(body.address, 300);
      const previous_institution = sanitizeText(body.previous_institution, 180);
      const photo_url = typeof body.photo_url === 'string' ? body.photo_url.trim() : '';

      // Validate Captcha
      const captchaA = Number(toEnDigits(String(body.captchaA ?? '')));
      const captchaB = Number(toEnDigits(String(body.captchaB ?? '')));
      const captchaAnswer = Number(toEnDigits(String(body.captchaAnswer ?? '')));
      if (
        !Number.isInteger(captchaA) ||
        !Number.isInteger(captchaB) ||
        captchaA < 1 ||
        captchaA > 50 ||
        captchaB < 1 ||
        captchaB > 50 ||
        !Number.isFinite(captchaAnswer) ||
        captchaA + captchaB !== captchaAnswer
      ) {
        return res.status(400).json({ error: 'নিরাপত্তা যাচাই (গণিত উত্তর) সঠিক নয়। আবার চেষ্টা করুন।' });
      }

      // Validate required fields
      if (!UUID_REGEX.test(institution_id)) {
        return res.status(400).json({ error: 'সঠিক প্রতিষ্ঠান পাওয়া যায়নি।' });
      }
      if (!student_name || student_name.length < 2) {
        return res.status(400).json({ error: 'শিক্ষার্থীর নাম সঠিকভাবে লিখুন।' });
      }
      if (!UUID_REGEX.test(class_id)) {
        return res.status(400).json({ error: 'ভর্তিচ্ছু শ্রেণি নির্বাচন করুন।' });
      }
      const digitsOnlyPhone = guardian_phone.replace(/\D/g, '');
      if (digitsOnlyPhone.length < 10 || digitsOnlyPhone.length > 15) {
        return res.status(400).json({ error: 'সঠিক অভিভাবকের মোবাইল নম্বর দিন (১১ ডিজিট)।' });
      }
      if (date_of_birth && !/^\d{4}-\d{2}-\d{2}$/.test(date_of_birth)) {
        return res.status(400).json({ error: 'জন্ম তারিখের ফরম্যাট সঠিক নয়।' });
      }

      // Validate photo size & safety
      if (photo_url) {
        if (!isSafePhotoUrl(photo_url)) {
          return res.status(400).json({ error: 'ছবির ফরম্যাট সঠিক নয়।' });
        }
        if (estimateByteSize(photo_url) > MAX_PHOTO_BYTES) {
          return res.status(400).json({ error: 'ছবির সাইজ ১৫০ KB-এর বেশি হতে পারবে না।' });
        }
      }

      // Verify institution is active (or active via parent branch inheritance), has public_website enabled, class belongs to this institution, and fetch academic years
      const [{ data: instRow }, { data: classRow }, { data: allAcademicYears }] = await Promise.all([
        supabase.from('institutions').select('id, is_active, status, config_json').eq('id', institution_id).maybeSingle(),
        supabase.from('classes').select('id, institution_id').eq('id', class_id).eq('institution_id', institution_id).maybeSingle(),
        supabase
          .from('academic_years')
          .select('id, year_name, status, start_date, end_date, institution_id')
          .eq('institution_id', institution_id)
          .order('start_date', { ascending: true }),
      ]);

      const instRowCfg = parseConfigJson(instRow?.config_json);
      const isBranchManuallyDisabled =
        instRowCfg?.branch_manually_disabled === true ||
        String(instRowCfg?.branch_manually_disabled) === 'true';

      if (!instRow || instRow.status === 'suspended' || isBranchManuallyDisabled) {
        return res.status(404).json({ error: 'প্রতিষ্ঠানটি সক্রিয় নয়।' });
      }

      const parentId =
        typeof instRowCfg?.parent_institution_id === 'string'
          ? instRowCfg.parent_institution_id.trim()
          : '';
      let parentRow: any = null;
      if (parentId && UUID_REGEX.test(parentId)) {
        const { data } = await supabase
          .from('institutions')
          .select('id, is_active, status, config_json')
          .eq('id', parentId)
          .maybeSingle();
        parentRow = data;
      }

      const isParentActive = Boolean(
        parentRow && parentRow.is_active !== false && parentRow.status !== 'suspended'
      );
      const isTargetActive = instRow.is_active !== false || isParentActive;
      if (!isTargetActive) {
        return res.status(404).json({ error: 'প্রতিষ্ঠানটি সক্রিয় নয়।' });
      }

      const portalEnabled =
        isPublicWebsiteEnabled(instRow) ||
        (isParentActive && isPublicWebsiteEnabled(parentRow));

      if (!portalEnabled) {
        return res.status(403).json({
          error: 'এই প্রতিষ্ঠানের অনলাইন ভর্তি পোর্টাল বর্তমানে বন্ধ রয়েছে।',
          code: 'SITE_DISABLED',
        });
      }
      if (instRowCfg?.public_site?.admission_open === false) {
        return res.status(403).json({
          error: 'বর্তমানে অনলাইন ভর্তি আবেদন বন্ধ রয়েছে।',
          code: 'ADMISSION_CLOSED',
        });
      }
      if (!classRow) {
        return res.status(400).json({ error: 'নির্বাচিত শ্রেণিটি এই প্রতিষ্ঠানের নয়।' });
      }

      // STRICT VALIDATION: When eligible (active or upcoming/advance) academic years exist for the selected branch, applicant MUST explicitly select a valid one
      const availableYears = filterEligibleAdmissionYears(allAcademicYears || []);
      let validatedAcademicYearId: string | null = null;
      if (availableYears.length > 0) {
        if (
          !UUID_REGEX.test(academic_year_id) ||
          !availableYears.some((y: any) => y.id === academic_year_id)
        ) {
          return res.status(400).json({
            error: 'অনুগ্রহ করে ভর্তিচ্ছু শিক্ষাবর্ষ (সেশন) নির্বাচন করুন।',
          });
        }
        validatedAcademicYearId = academic_year_id;
      }

      const insertPayload: Record<string, any> = {
        institution_id,
        class_id,
        academic_year_id: validatedAcademicYearId,
        student_name,
        name_en: student_name_en || null,
        date_of_birth: date_of_birth || null,
        gender: gender || null,
        father_name: father_name || null,
        mother_name: mother_name || null,
        guardian_name: father_name || mother_name || student_name,
        guardian_phone,
        address: address || null,
        previous_institution: previous_institution || null,
        photo_url: photo_url || null,
        status: 'pending',
      };

      const extractMissingColumn = (errMsg: string): string | null => {
        const patterns = [
          /Could not find the ['"]([a-zA-Z0-9_]+)['"] column/i,
          /column ['"]?(?:[a-zA-Z0-9_]+\.)?([a-zA-Z0-9_]+)['"]? of relation/i,
          /column ['"]?(?:[a-zA-Z0-9_]+\.)?([a-zA-Z0-9_]+)['"]? does not exist/i,
        ];
        for (const re of patterns) {
          const m = errMsg.match(re);
          if (m?.[1]) return m[1];
        }
        return null;
      };

      let attemptPayload = { ...insertPayload };
      let inserted: any = null;
      let insertErr: any = null;
      let returnIdSupported = true;

      for (let attempt = 0; attempt < 12; attempt++) {
        const resInsert = returnIdSupported
          ? await supabase
              .from('online_admissions')
              .insert(attemptPayload)
              .select('id')
              .single()
          : await supabase
              .from('online_admissions')
              .insert(attemptPayload);

        inserted = resInsert.data;
        insertErr = resInsert.error;
        if (!insertErr) break;

        const msg = String(insertErr.message || '');

        // If anon INSERT policy exists without SELECT policy, retry once without .select('id').single()
        if (returnIdSupported && insertErr.code === '42501') {
          returnIdSupported = false;
          continue;
        }

        if (
          insertErr.code === 'PGRST204' ||
          insertErr.code === '42703' ||
          /column .* does not exist|Could not find the .* column/i.test(msg)
        ) {
          const colMatch = extractMissingColumn(msg);
          if (colMatch && Object.prototype.hasOwnProperty.call(attemptPayload, colMatch)) {
            if (colMatch === 'academic_year_id' && validatedAcademicYearId) {
              const sessionMarker = `[SESSION_ID:${validatedAcademicYearId}]`;
              const existingNotes =
                typeof attemptPayload.notes === 'string' ? attemptPayload.notes.trim() : '';
              attemptPayload.notes = existingNotes
                ? `${existingNotes}\n${sessionMarker}`
                : sessionMarker;
            } else if (colMatch === 'mother_name' && mother_name) {
              const safeMother = mother_name.replace(/[\r\n\]]+/g, ' ').trim();
              if (safeMother) {
                const motherMarker = `[MOTHER_NAME:${safeMother}]`;
                const existingNotes =
                  typeof attemptPayload.notes === 'string' ? attemptPayload.notes.trim() : '';
                attemptPayload.notes = existingNotes
                  ? `${existingNotes}\n${motherMarker}`
                  : motherMarker;
              }
            }
            delete attemptPayload[colMatch];
            continue;
          }
        }
        break;
      }

      if (insertErr) {
        console.error('[public-site] submit_admission insert error:', insertErr);
        return res.status(500).json({
          error: 'আবেদন জমা দিতে সমস্যা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
        });
      }

      return res.status(200).json({
        success: true,
        applicationId: inserted?.id || '',
      });
    }

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    // --- PROGRAMMATIC SEO ENDPOINTS (GET) ---
    if (queryAction === 'robots') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
      return res.status(200).send(
        [
          'User-agent: *',
          'Allow: /',
          'Allow: /m/',
          'Allow: /s/',
          'Allow: /institutions',
          'Disallow: /api/',
          '',
          `Sitemap: ${SEO_SITE_ORIGIN}/sitemap.xml`,
          '',
        ].join('\n')
      );
    }

    if (queryAction === 'sitemap') {
      const publicInstitutions = await listPublicInstitutionsForSeo();
      const today = new Date().toISOString().slice(0, 10);
      const urlEntries: string[] = [
        `  <url>\n    <loc>${escapeXml(`${SEO_SITE_ORIGIN}/`)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>`,
        `  <url>\n    <loc>${escapeXml(`${SEO_SITE_ORIGIN}/institutions`)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.9</priority>\n  </url>`,
        ...publicInstitutions.map((inst) => {
          const lastmodTag = inst.lastmod ? `\n    <lastmod>${escapeXml(inst.lastmod)}</lastmod>` : '';
          return `  <url>\n    <loc>${escapeXml(inst.canonicalUrl)}</loc>${lastmodTag}\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`;
        }),
      ];

      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...urlEntries,
        '</urlset>',
      ].join('\n');

      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
      return res.status(200).send(xml);
    }

    if (queryAction === 'directory') {
      const publicInstitutions = await listPublicInstitutionsForSeo();
      const html = renderDirectoryHtml(publicInstitutions);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
      return res.status(200).send(html);
    }

    if (queryAction === 'seo_html') {
      const slug = sanitizeText(url.searchParams.get('slug') || req.query?.slug, 80);
      const [baseHtml, inst] = await Promise.all([
        loadCompiledIndexHtml(req),
        slug ? findActiveInstitution(slug) : Promise.resolve(null),
      ]);

      res.setHeader('Content-Type', 'text/html; charset=utf-8');

      if (!baseHtml) {
        res.setHeader('Cache-Control', 'no-store');
        const fallbackTitle = inst && isPublicWebsiteEnabled(inst)
          ? escapeHtml(resolveCanonicalInstitutionMeta(inst).bnName)
          : 'Deenora';
        return res
          .status(200)
          .send(`<!DOCTYPE html><html lang="bn"><head><meta charset="UTF-8"/><title>${fallbackTitle}</title><meta http-equiv="refresh" content="0;url=/index.html"/></head><body></body></html>`);
      }

      if (inst && isPublicWebsiteEnabled(inst)) {
        const { seoHeadMarkup, noscriptMarkup } = buildInstitutionSeoPayload(inst);
        const enrichedHtml = replaceSeoBlockInHtml(baseHtml, seoHeadMarkup, noscriptMarkup);
        res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
        return res.status(200).send(enrichedHtml);
      }

      const noindexHead = [
        '<!-- DEENORA_SEO_START -->',
        '    <title>ওয়েবসাইট পাওয়া যায়নি | Deenora</title>',
        '    <meta name="robots" content="noindex, nofollow" />',
        '    <!-- DEENORA_SEO_END -->',
      ].join('\n');
      const notFoundHtml = replaceSeoBlockInHtml(baseHtml, noindexHead);
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
      return res.status(200).send(notFoundHtml);
    }

    const code = sanitizeText(url.searchParams.get('code') || req.query?.code, 80);
    if (!code) {
      return res.status(400).json({ error: 'Institution code is required' });
    }

    // Handle GET ?action=result (On-demand single-student official transcript lookup)
    if (queryAction === 'result') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.setHeader('CDN-Cache-Control', 'no-store');
      res.setHeader('Vercel-CDN-Cache-Control', 'no-store');

      const examId = sanitizeText(url.searchParams.get('examId') || req.query?.examId, 60);
      const classId = sanitizeText(url.searchParams.get('classId') || req.query?.classId, 60);
      const rawRoll = sanitizeText(url.searchParams.get('roll') || req.query?.roll, 20);
      const rawRegNo = sanitizeText(url.searchParams.get('reg_no') || req.query?.reg_no, 60);
      const rawPhone = sanitizeText(url.searchParams.get('phone') || req.query?.phone, 30);
      const rawQuery = sanitizeText(url.searchParams.get('query') || req.query?.query, 60);

      if (!UUID_REGEX.test(examId) || !UUID_REGEX.test(classId)) {
        return res.status(400).json({ error: 'সঠিক পরীক্ষা ও শ্রেণি নির্বাচন করুন।' });
      }

      const inst = await findActiveInstitution(code);
      if (!inst) {
        return res.status(404).json({ error: 'প্রতিষ্ঠান পাওয়া যায়নি।' });
      }
      if (!isPublicWebsiteEnabled(inst)) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(403).json({
          error: 'এই প্রতিষ্ঠানের পাবলিক ওয়েবসাইট বর্তমানে বন্ধ রয়েছে।',
          code: 'SITE_DISABLED',
        });
      }

      const cfg = parseConfigJson(inst.config_json);
      const privacy = resolvePublicSitePrivacy(cfg?.public_site);
      const resultSearchMode = privacy.result_search_mode;

      let rollNum = NaN;
      let normalizedRegInput = '';
      let phoneLast10 = '';
      let phoneLast11 = '';

      if (resultSearchMode === 'roll') {
        rollNum = parseInt(toEnDigits(rawRoll).replace(/\D/g, ''), 10);
        if (!Number.isFinite(rollNum) || rollNum <= 0) {
          return res.status(400).json({ error: 'সঠিক পরীক্ষা, শ্রেণি এবং রোল নম্বর দিন।' });
        }
      } else if (resultSearchMode === 'reg_no') {
        const candidateReg = rawRegNo || rawQuery;
        normalizedRegInput = toEnDigits(candidateReg).trim().toLowerCase();
        if (!normalizedRegInput) {
          return res.status(400).json({
            error: 'এই প্রতিষ্ঠানে রেজাল্ট দেখতে সঠিক রেজিস্ট্রেশন নম্বর দিন।',
          });
        }
      } else {
        // reg_or_phone
        const candidateInput = rawQuery || rawRegNo || rawPhone;
        normalizedRegInput = toEnDigits(candidateInput).trim().toLowerCase();
        const phoneDigits = toEnDigits(rawPhone || candidateInput).replace(/\D/g, '');
        if (phoneDigits.length >= 10) {
          phoneLast10 = phoneDigits.slice(-10);
        }
        if (phoneDigits.length >= 11) {
          phoneLast11 = phoneDigits.slice(-11);
        }
        if (!normalizedRegInput && !phoneLast10) {
          return res.status(400).json({
            error: 'রেজাল্ট দেখতে সঠিক রেজিস্ট্রেশন নম্বর অথবা অভিভাবকের মোবাইল নম্বর দিন।',
          });
        }
      }

      const classEngine =
        typeof cfg?.class_result_engines?.[classId] === 'string'
          ? cfg.class_result_engines[classId].trim()
          : '';
      const isBefaq =
        classEngine === 'befaq' || (!classEngine && cfg.result_engine === 'befaq');

      // 1. Verify exam belongs strictly to inst.id and is published (is_published !== false)
      let matchedEngine: 'befaq' | 'school' | null = null;
      let examRecord: any = null;

      const normalizeBefaqExam = (row: any) =>
        row ? { ...row, class_id: row.class_id || row.marhala_id || null } : null;

      const fetchBefaqExam = async () => {
        const res1 = await supabase
          .from('befaq_exams')
          .select('id, exam_name, exam_year, is_published, created_at, academic_year_id, marhala_id')
          .eq('id', examId)
          .eq('institution_id', inst.id)
          .maybeSingle();
        if (!res1.error) return normalizeBefaqExam(res1.data);
        if (!isMissingColumnError(res1.error)) return null;
        const res2 = await supabase
          .from('befaq_exams')
          .select('id, exam_name, exam_year, is_published, created_at, marhala_id')
          .eq('id', examId)
          .eq('institution_id', inst.id)
          .maybeSingle();
        if (!res2.error) return normalizeBefaqExam(res2.data);
        if (!isMissingColumnError(res2.error)) return null;
        const res3 = await supabase
          .from('befaq_exams')
          .select('id, exam_name, created_at')
          .eq('id', examId)
          .eq('institution_id', inst.id)
          .maybeSingle();
        return normalizeBefaqExam(res3.data);
      };

      const fetchSchoolExam = async () => {
        const res1 = await supabase
          .from('exams')
          .select('id, exam_name, exam_date, is_published, created_at, academic_year_id, class_id')
          .eq('id', examId)
          .eq('institution_id', inst.id)
          .maybeSingle();
        if (!res1.error) return res1.data;
        if (!isMissingColumnError(res1.error)) return null;
        const res2 = await supabase
          .from('exams')
          .select('id, exam_name, exam_date, is_published, created_at, class_id')
          .eq('id', examId)
          .eq('institution_id', inst.id)
          .maybeSingle();
        if (!res2.error) return res2.data;
        if (!isMissingColumnError(res2.error)) return null;
        const res3 = await supabase
          .from('exams')
          .select('id, exam_name, created_at')
          .eq('id', examId)
          .eq('institution_id', inst.id)
          .maybeSingle();
        return res3.data || null;
      };

      const primaryFetch = isBefaq ? fetchBefaqExam : fetchSchoolExam;
      const secondaryFetch = isBefaq ? fetchSchoolExam : fetchBefaqExam;
      const primaryEngine: 'befaq' | 'school' = isBefaq ? 'befaq' : 'school';
      const secondaryEngine: 'befaq' | 'school' = isBefaq ? 'school' : 'befaq';

      const primaryRecord = await primaryFetch();
      if (primaryRecord && primaryRecord.is_published !== false) {
        examRecord = primaryRecord;
        matchedEngine = primaryEngine;
      } else {
        const secondaryRecord = await secondaryFetch();
        if (secondaryRecord && secondaryRecord.is_published !== false) {
          examRecord = secondaryRecord;
          matchedEngine = secondaryEngine;
        } else if (primaryRecord) {
          examRecord = primaryRecord;
          matchedEngine = primaryEngine;
        } else if (secondaryRecord) {
          examRecord = secondaryRecord;
          matchedEngine = secondaryEngine;
        }
      }

      if (!examRecord || !matchedEngine) {
        return res.status(404).json({ error: 'নির্বাচিত পরীক্ষাটি পাওয়া যায়নি।' });
      }
      if (examRecord.is_published === false) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(403).json({ error: 'এই পরীক্ষার ফলাফল এখনো প্রকাশিত হয়নি।' });
      }

      // 2. Resolve exam participants first so promoted / graduated / switched-year students are ALWAYS found
      // NEVER expose guardian_phone, guardian_phone_2, guardian_name, address, or sensitive NIDs in response
      const [classRes, examMarksRosterRes] = await Promise.all([
        supabase
          .from('classes')
          .select('class_name')
          .eq('id', classId)
          .eq('institution_id', inst.id)
          .maybeSingle(),
        matchedEngine === 'befaq'
          ? supabase
              .from('befaq_results')
              .select('student_id')
              .eq('exam_id', examId)
              .limit(10000)
          : supabase
              .from('exam_marks')
              .select('student_id')
              .eq('exam_id', examId)
              .limit(10000),
      ]);

      const resolvedClassName = sanitizeText(classRes.data?.class_name, 120);
      const examParticipantIds: string[] = Array.from(
        new Set(
          (examMarksRosterRes.data || [])
            .map((r: any) => (r?.student_id ? String(r.student_id) : ''))
            .filter(Boolean)
        )
      );

      // Fetch student row by ID in 1 query (strict safe-field whitelist is enforced when building JSON response)
      const fetchSafeStudentById = async (targetStudentId: string) => {
        if (!targetStudentId || !UUID_REGEX.test(String(targetStudentId))) return null;
        const { data, error } = await supabase
          .from('students')
          .select('*')
          .eq('institution_id', inst.id)
          .eq('id', targetStudentId)
          .limit(1)
          .maybeSingle();
        if (error) return null;
        return data || null;
      };

      // Helper to chunked-fetch minimal matching metadata for exam participants (strictly scoped to inst.id)
      const fetchParticipantMatchCandidates = async (ids: string[]) => {
        const out: Array<{
          id: string;
          roll?: number | string | null;
          class_id?: string | null;
          registration_number?: string | null;
          guardian_phone?: string | null;
        }> = [];
        const CHUNK = 200;
        const primaryCols =
          resultSearchMode === 'reg_or_phone'
            ? 'id, roll, class_id, registration_number, guardian_phone'
            : resultSearchMode === 'reg_no'
              ? 'id, roll, class_id, registration_number'
              : 'id, roll, class_id';

        for (let i = 0; i < ids.length; i += CHUNK) {
          const chunk = ids.slice(i, i + CHUNK);
          let resChunk: any = await supabase
            .from('students')
            .select(primaryCols)
            .eq('institution_id', inst.id)
            .in('id', chunk);

          if (resChunk.error && isMissingColumnError(resChunk.error)) {
            const fallbackCols =
              resultSearchMode === 'reg_or_phone'
                ? 'id, roll, class_id, guardian_phone'
                : 'id, roll, class_id';
            resChunk = await supabase
              .from('students')
              .select(fallbackCols)
              .eq('institution_id', inst.id)
              .in('id', chunk);
          }

          if (Array.isArray(resChunk.data)) {
            out.push(...resChunk.data);
          }
        }
        return out;
      };

      // If this is a multi-class exam (examRecord.class_id is null), also gather promotion_logs for classId
      // so students from different classes sharing the same exam_id don't collide on roll number.
      const isSingleClassExam = Boolean(examRecord.class_id && String(examRecord.class_id) === String(classId));
      let promotedFromClassSet = new Set<string>();

      if (!isSingleClassExam && examParticipantIds.length > 0) {
        try {
          const normalizedCls = resolvedClassName.trim().toLowerCase().replace(/\s+/g, ' ');
          let promoQ = supabase
            .from('promotion_logs')
            .select('student_id, from_class, academic_year_from')
            .eq('institution_id', inst.id);
          if (examRecord.academic_year_id && UUID_REGEX.test(String(examRecord.academic_year_id))) {
            promoQ = promoQ.eq('academic_year_from', examRecord.academic_year_id);
          }
          const promoRes = await promoQ;
          if (!promoRes.error && Array.isArray(promoRes.data)) {
            for (const row of promoRes.data) {
              if (!row?.student_id) continue;
              const rowCls = String(row.from_class || '').trim().toLowerCase().replace(/\s+/g, ' ');
              if (!normalizedCls || rowCls === normalizedCls) {
                promotedFromClassSet.add(String(row.student_id));
              }
            }
          } else if (promoRes.error && isMissingColumnError(promoRes.error)) {
            let legacyPromoQ = supabase
              .from('promotion_logs')
              .select('student_id, from_class_id, academic_year_from_id')
              .eq('institution_id', inst.id)
              .eq('from_class_id', classId);
            if (examRecord.academic_year_id && UUID_REGEX.test(String(examRecord.academic_year_id))) {
              legacyPromoQ = legacyPromoQ.eq('academic_year_from_id', examRecord.academic_year_id);
            }
            const legacyPromoRes = await legacyPromoQ;
            if (!legacyPromoRes.error && Array.isArray(legacyPromoRes.data)) {
              for (const row of legacyPromoRes.data) {
                if (row?.student_id) promotedFromClassSet.add(String(row.student_id));
              }
            }
          }
        } catch {
          // Non-fatal fallback
        }
      }

      const allParticipantCandidates = await fetchParticipantMatchCandidates(examParticipantIds);
      const scopedCandidates = isSingleClassExam
        ? allParticipantCandidates
        : (() => {
            const classScoped = allParticipantCandidates.filter(
              (c) => String(c.class_id || '') === String(classId) || promotedFromClassSet.has(String(c.id))
            );
            return classScoped.length > 0 ? classScoped : allParticipantCandidates;
          })();

      const scopedParticipantIds = scopedCandidates.map((c) => String(c.id)).filter(Boolean);

      let matchedStudentId: string | null = null;

      if (resultSearchMode === 'roll') {
        const rollMatches = scopedCandidates.filter((c) => {
          const parsed = parseInt(toEnDigits(String(c.roll ?? '')).replace(/\D/g, ''), 10);
          return Number.isFinite(parsed) && parsed === rollNum;
        });
        if (rollMatches.length > 0) {
          const preferred =
            rollMatches.find((c) => String(c.class_id || '') === String(classId)) || rollMatches[0];
          matchedStudentId = String(preferred.id);
        }
      } else {
        if (normalizedRegInput) {
          const byReg = scopedCandidates.find((row) => {
            const storedReg = toEnDigits(String(row.registration_number || '')).trim().toLowerCase();
            return storedReg !== '' && storedReg === normalizedRegInput;
          });
          if (byReg?.id) matchedStudentId = String(byReg.id);
        }

        if (!matchedStudentId && resultSearchMode === 'reg_or_phone' && phoneLast10) {
          const byPhone = scopedCandidates.find((row) => {
            const storedDigits = toEnDigits(String(row.guardian_phone || '')).replace(/\D/g, '');
            if (storedDigits.length < 10) return false;
            if (phoneLast11 && storedDigits.length >= 11 && storedDigits.slice(-11) === phoneLast11) {
              return true;
            }
            return storedDigits.slice(-10) === phoneLast10;
          });
          if (byPhone?.id) matchedStudentId = String(byPhone.id);
        }
      }

      if (!matchedStudentId) {
        if (examParticipantIds.length === 0) {
          return res.status(404).json({
            error: 'নির্বাচিত পরীক্ষায় এখনো কোনো ফলাফল প্রকাশিত হয়নি।',
          });
        }
        return res.status(404).json({
          error:
            resultSearchMode === 'roll'
              ? 'নির্বাচিত পরীক্ষায় এই শ্রেণি ও রোল নম্বরে কোনো ফলাফল পাওয়া যায়নি।'
              : resultSearchMode === 'reg_no'
                ? 'নির্বাচিত পরীক্ষায় এই রেজিস্ট্রেশন নম্বরে কোনো ফলাফল পাওয়া যায়নি।'
                : 'নির্বাচিত পরীক্ষায় প্রদত্ত রেজিস্ট্রেশন বা মোবাইল নম্বরে কোনো ফলাফল পাওয়া যায়নি।',
        });
      }

      // Re-fetch strictly safe public student fields by matched ID (guardian_phone never enters studentRow)
      const studentRow: any = await fetchSafeStudentById(matchedStudentId);
      if (!studentRow) {
        return res.status(404).json({
          error: 'নির্বাচিত পরীক্ষায় এই শিক্ষার্থীর তথ্য পাওয়া যায়নি।',
        });
      }

      // Parse safe public extra fields from [ADM_EXTRA:...] server-side (NEVER return raw notes)
      const safeExtra = parseSafeStudentExtraFromNotes(studentRow.notes);
      const resolvedFatherName =
        safeExtra.father_name || sanitizeText(studentRow.father_name, 120) || '';
      const resolvedDepartment =
        safeExtra.department || sanitizeText(studentRow.department, 100) || '';
      const resolvedPhotoUrl =
        studentRow.photo_url && isSafePhotoUrl(String(studentRow.photo_url))
          ? String(studentRow.photo_url).trim()
          : '';

      const targetAcademicYearId =
        (typeof examRecord.academic_year_id === 'string' && UUID_REGEX.test(examRecord.academic_year_id)
          ? examRecord.academic_year_id
          : null) ||
        (typeof studentRow.academic_year_id === 'string' && UUID_REGEX.test(studentRow.academic_year_id)
          ? studentRow.academic_year_id
          : null);

      const academicYearRes = targetAcademicYearId
        ? await supabase
            .from('academic_years')
            .select('year_name, start_date, end_date')
            .eq('id', targetAcademicYearId)
            .eq('institution_id', inst.id)
            .maybeSingle()
        : { data: null, error: null };

      const classSystem =
        typeof cfg?.class_result_systems?.[classId] === 'string'
          ? cfg.class_result_systems[classId].trim()
          : '';
      const resultSystem =
        matchedEngine === 'befaq'
          ? 'division'
          : classSystem ||
            (classEngine === 'high_school'
              ? 'high_school'
              : classEngine === 'gpa'
                ? 'gpa'
                : '') ||
            (typeof cfg.result_system === 'string' && cfg.result_system.trim()
              ? cfg.result_system.trim()
              : '') ||
            (cfg.result_engine === 'high_school' ? 'high_school' : 'gpa');
      const isDivisionSystem = matchedEngine === 'befaq' || resultSystem === 'division';
      const isHighSchool = matchedEngine === 'school' && resultSystem === 'high_school';
      const optTotalMode: 'include' | 'exclude' | 'bonus_above_40' =
        cfg?.optional_subject_total_mode === 'exclude' ||
        cfg?.optional_subject_total_mode === 'bonus_above_40'
          ? cfg.optional_subject_total_mode
          : 'include';
      const meritRankingMode: 'gpa_first' | 'total_marks_first' | 'off' =
        cfg?.merit_ranking_mode === 'gpa_first' || cfg?.merit_ranking_mode === 'off'
          ? cfg.merit_ranking_mode
          : 'total_marks_first';

      const getIsOptionalForStudent = (
        targetStudentId: string,
        subjectId: string,
        fallbackIsOptional?: boolean
      ): boolean => {
        if (matchedEngine !== 'school') return false;
        if (resultSystem === 'high_school') {
          const studentOptSubId =
            cfg?.exam_student_optional_subjects?.[examId]?.[targetStudentId] ??
            cfg?.class_student_optional_subjects?.[classId]?.[targetStudentId];
          if (studentOptSubId !== undefined) {
            return String(studentOptSubId) === String(subjectId);
          }
          return Boolean(fallbackIsOptional);
        }
        return resultSystem === 'grading_optional' ? Boolean(fallbackIsOptional) : false;
      };

      // 3. Fetch subject-wise marks ordered by sort_order ascending
      type RawSubjectMark = PublicEvaluatableSubjectMark & {
        subject_name: string;
        sort_order: number;
      };

      let rawMarks: RawSubjectMark[] = [];

      if (matchedEngine === 'befaq') {
        let bMarksRes: any = await supabase
          .from('befaq_results')
          .select(
            'marks_obtained, subject_id, befaq_subjects(subject_name, total_marks, passing_marks, sort_order)'
          )
          .eq('exam_id', examId)
          .eq('student_id', studentRow.id);

        if (bMarksRes.error && isMissingColumnError(bMarksRes.error)) {
          bMarksRes = await supabase
            .from('befaq_results')
            .select(
              'marks_obtained, subject_id, befaq_subjects(subject_name, total_marks, passing_marks)'
            )
            .eq('exam_id', examId)
            .eq('student_id', studentRow.id);
        }

        if (bMarksRes.data && bMarksRes.data.length > 0) {
          rawMarks = bMarksRes.data.map((m: any, idx: number) => {
            const sub = Array.isArray(m.befaq_subjects) ? m.befaq_subjects[0] : m.befaq_subjects;
            const fullMarks = Number(sub?.total_marks) > 0 ? Number(sub.total_marks) : 100;
            const passMarks = resolvePassMark(sub?.passing_marks, fullMarks);
            const sortOrder =
              sub?.sort_order !== null && sub?.sort_order !== undefined && Number.isFinite(Number(sub.sort_order))
                ? Number(sub.sort_order)
                : 9000 + idx;
            return {
              subject_id: String(m.subject_id || idx),
              subject_name: sanitizeText(sub?.subject_name, 140) || 'বিষয়',
              marks_obtained: roundTwo(Number(m.marks_obtained || 0)),
              full_marks: roundTwo(fullMarks),
              pass_marks: roundTwo(passMarks),
              cq_marks: null,
              mcq_marks: null,
              practical_marks: null,
              ct_marks: null,
              cq_full_marks: null,
              mcq_full_marks: null,
              practical_full_marks: null,
              ct_full_marks: null,
              ct_pass_marks: null,
              is_optional: false,
              pair_with_id: null,
              sort_order: sortOrder,
            };
          });
        }
      } else {
        let sMarksRes: any = await supabase
          .from('exam_marks')
          .select(
            'marks_obtained, cq_marks, mcq_marks, practical_marks, ct_marks, subject_id, exam_subjects(subject_name, full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, ct_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, ct_pass_marks, is_optional, pair_with_id, sort_order)'
          )
          .eq('exam_id', examId)
          .eq('student_id', studentRow.id);

        if (sMarksRes.error && isMissingColumnError(sMarksRes.error)) {
          sMarksRes = await supabase
            .from('exam_marks')
            .select(
              'marks_obtained, cq_marks, mcq_marks, practical_marks, subject_id, exam_subjects(subject_name, full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, is_optional, pair_with_id, sort_order)'
            )
            .eq('exam_id', examId)
            .eq('student_id', studentRow.id);
        }

        if (sMarksRes.error && isMissingColumnError(sMarksRes.error)) {
          sMarksRes = await supabase
            .from('exam_marks')
            .select(
              'marks_obtained, cq_marks, mcq_marks, practical_marks, subject_id, exam_subjects(subject_name, full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, is_optional, pair_with_id, sort_order)'
            )
            .eq('exam_id', examId)
            .eq('student_id', studentRow.id);
        }

        if (sMarksRes.error && isMissingColumnError(sMarksRes.error)) {
          sMarksRes = await supabase
            .from('exam_marks')
            .select(
              'marks_obtained, subject_id, exam_subjects(subject_name, full_marks, pass_marks, sort_order)'
            )
            .eq('exam_id', examId)
            .eq('student_id', studentRow.id);
        }

        if (sMarksRes.error && isMissingColumnError(sMarksRes.error)) {
          sMarksRes = await supabase
            .from('exam_marks')
            .select('marks_obtained, subject_id, exam_subjects(subject_name, full_marks, pass_marks)')
            .eq('exam_id', examId)
            .eq('student_id', studentRow.id);
        }

        if (sMarksRes.data && sMarksRes.data.length > 0) {
          rawMarks = sMarksRes.data.map((m: any, idx: number) => {
            const sub = Array.isArray(m.exam_subjects) ? m.exam_subjects[0] : m.exam_subjects;
            const fullMarks = Number(sub?.full_marks) > 0 ? Number(sub.full_marks) : 100;
            const passMarks = resolvePassMark(sub?.pass_marks, fullMarks);
            const sortOrder =
              sub?.sort_order !== null && sub?.sort_order !== undefined && Number.isFinite(Number(sub.sort_order))
                ? Number(sub.sort_order)
                : 9000 + idx;
            return {
              subject_id: String(m.subject_id || idx),
              subject_name: sanitizeText(sub?.subject_name, 140) || 'বিষয়',
              marks_obtained: roundTwo(Number(m.marks_obtained || 0)),
              full_marks: roundTwo(fullMarks),
              pass_marks: roundTwo(passMarks),
              cq_marks: parseNullableNum(m.cq_marks),
              mcq_marks: parseNullableNum(m.mcq_marks),
              practical_marks: parseNullableNum(m.practical_marks),
              ct_marks: parseNullableNum(m.ct_marks),
              cq_full_marks: parseNullableNum(sub?.cq_full_marks),
              mcq_full_marks: parseNullableNum(sub?.mcq_full_marks),
              practical_full_marks: parseNullableNum(sub?.practical_full_marks),
              ct_full_marks: parseNullableNum(sub?.ct_full_marks),
              cq_pass_marks: parseNullableNum(sub?.cq_pass_marks),
              mcq_pass_marks: parseNullableNum(sub?.mcq_pass_marks),
              practical_pass_marks: parseNullableNum(sub?.practical_pass_marks),
              ct_pass_marks: parseNullableNum(sub?.ct_pass_marks),
              is_optional: Boolean(sub?.is_optional),
              pair_with_id: sub?.pair_with_id ? String(sub.pair_with_id) : null,
              sort_order: sortOrder,
            };
          });
        }
      }

      if (rawMarks.length === 0) {
        return res.status(404).json({
          error: 'নির্বাচিত পরীক্ষায় এই শিক্ষার্থীর কোনো ফলাফল এখনো প্রকাশিত হয়নি।',
        });
      }

      rawMarks.sort((a, b) => {
        if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
        return a.subject_name.localeCompare(b.subject_name, 'bn');
      });

      const marksList: Array<{
        id: string;
        subject_id: string;
        subject_name: string;
        marks_obtained: number;
        full_marks: number;
        pass_marks: number;
        class_highest?: number | null;
        passed: boolean;
        percentage: number;
        letter_grade: string;
        grade_point: number;
        division?: string;
        cq_marks: number | null;
        mcq_marks: number | null;
        practical_marks: number | null;
        ct_marks: number | null;
        cq_full_marks: number | null;
        mcq_full_marks: number | null;
        practical_full_marks: number | null;
        ct_full_marks: number | null;
        cq_pass_marks: number | null;
        mcq_pass_marks: number | null;
        practical_pass_marks: number | null;
        ct_pass_marks: number | null;
        cq_failed: boolean;
        mcq_failed: boolean;
        practical_failed: boolean;
        ct_failed: boolean;
        is_optional: boolean;
        pair_with_id: string | null;
      }> = rawMarks.map((m) => {
        let passed = m.marks_obtained >= m.pass_marks;
        let compFail = { cqFailed: false, mcqFailed: false, practicalFailed: false, ctFailed: false, anyFailed: false };
        if (isHighSchool) {
          compFail = getHighSchoolComponentFailureDetails(
            {
              cq_full_marks: m.cq_full_marks,
              mcq_full_marks: m.mcq_full_marks,
              practical_full_marks: m.practical_full_marks,
              ct_full_marks: m.ct_full_marks,
              cq_pass_marks: m.cq_pass_marks,
              mcq_pass_marks: m.mcq_pass_marks,
              practical_pass_marks: m.practical_pass_marks,
              ct_pass_marks: m.ct_pass_marks,
            },
            {
              cq: m.cq_marks,
              mcq: m.mcq_marks,
              practical: m.practical_marks,
              ct: m.ct_marks,
            }
          );
          if (compFail.anyFailed) {
            passed = false;
          }
        }
        const pct = m.full_marks > 0 ? roundTwo((m.marks_obtained / m.full_marks) * 100) : 0;
        const subGrade = getSubjectGradeAndPoint(pct, passed);
        const subDivision = getQawmiDivision(pct, passed);
        return {
          id: m.subject_id,
          subject_id: m.subject_id,
          subject_name: m.subject_name,
          marks_obtained: m.marks_obtained,
          full_marks: m.full_marks,
          pass_marks: m.pass_marks,
          class_highest: m.marks_obtained,
          passed,
          percentage: pct,
          letter_grade: subGrade.grade,
          grade_point: Number(subGrade.gpa) || 0,
          division: isDivisionSystem ? subDivision : undefined,
          cq_marks: m.cq_marks,
          mcq_marks: m.mcq_marks,
          practical_marks: m.practical_marks,
          ct_marks: m.ct_marks,
          cq_full_marks: m.cq_full_marks,
          mcq_full_marks: m.mcq_full_marks,
          practical_full_marks: m.practical_full_marks,
          ct_full_marks: m.ct_full_marks,
          cq_pass_marks: m.cq_pass_marks ?? null,
          mcq_pass_marks: m.mcq_pass_marks ?? null,
          practical_pass_marks: m.practical_pass_marks ?? null,
          ct_pass_marks: m.ct_pass_marks ?? null,
          cq_failed: compFail.cqFailed,
          mcq_failed: compFail.mcqFailed,
          practical_failed: compFail.practicalFailed,
          ct_failed: Boolean(compFail.ctFailed),
          is_optional: getIsOptionalForStudent(studentRow.id, m.subject_id, m.is_optional),
          pair_with_id: m.pair_with_id,
        };
      });

      const studentEval = evaluatePublicStudentMarks({
        entries: rawMarks,
        matchedEngine,
        resultSystem,
        optTotalMode,
        isOptionalForStudent: (subId, fallbackOpt) =>
          getIsOptionalForStudent(studentRow.id, subId, fallbackOpt),
      });

      const {
        total_marks,
        max_total,
        percentage,
        is_passed,
        gpa,
        overall_grade,
        division,
      } = studentEval;

      // 4. Lightweight class merit position & attendance resolution (works even after promotion)
      let merit_position: number | null = null;
      let total_class_students = 0;
      const attendanceByStudent = new Map<string, { display: string; pct: number }>();

      const parseManualAttendance = (raw: unknown): { display: string; pct: number } | null => {
        if (raw === null || raw === undefined) return null;
        const cleaned = String(raw).trim();
        if (!cleaned || cleaned.toUpperCase() === 'N/A' || cleaned === '-') return null;
        const numMatch = cleaned.replace(/[০-৯]/g, (d) => '0123456789'['০১২৩৪৫৬৭৮৯'.indexOf(d)]).match(/-?\d+(?:\.\d+)?/);
        if (!numMatch) return null;
        const parsed = Number(numMatch[0]);
        if (!Number.isFinite(parsed)) return null;
        const clamped = Math.max(0, Math.min(100, parsed));
        const pct = Math.round(clamped);
        return {
          display: `${pct}%`,
          pct,
        };
      };

      const manualAttMap =
        cfg?.exam_manual_attendance &&
        typeof cfg.exam_manual_attendance === 'object' &&
        cfg.exam_manual_attendance[examId] &&
        typeof cfg.exam_manual_attendance[examId] === 'object'
          ? (cfg.exam_manual_attendance[examId] as Record<string, unknown>)
          : null;

      try {
        const classStudentIds = scopedParticipantIds;
        const attLookupIds = Array.from(new Set([...classStudentIds, studentRow.id].filter(Boolean)));

        if (attLookupIds.length > 0) {
          const missingAttIds: string[] = [];
          for (const sid of attLookupIds) {
            const parsedManual = manualAttMap ? parseManualAttendance(manualAttMap[sid]) : null;
            if (parsedManual) {
              attendanceByStudent.set(sid, parsedManual);
            } else {
              missingAttIds.push(sid);
            }
          }

          if (missingAttIds.length > 0) {
            const yearStartDate =
              academicYearRes.data?.start_date ? String(academicYearRes.data.start_date).slice(0, 10) : null;
            const yearEndDate =
              academicYearRes.data?.end_date ? String(academicYearRes.data.end_date).slice(0, 10) : null;
            const attCounts = new Map<string, { presentOrLate: number; total: number }>();
            const ATT_CHUNK = 150;
            const ATT_PAGE = 1000;

            for (let i = 0; i < missingAttIds.length; i += ATT_CHUNK) {
              const chunk = missingAttIds.slice(i, i + ATT_CHUNK);
              let from = 0;
              while (true) {
                let attQuery = supabase
                  .from('attendance')
                  .select('student_id, status')
                  .eq('institution_id', inst.id)
                  .in('student_id', chunk)
                  .range(from, from + ATT_PAGE - 1);

                if (yearStartDate) attQuery = attQuery.gte('date', yearStartDate);
                if (yearEndDate) attQuery = attQuery.lte('date', yearEndDate);

                const { data: attRows, error: attErr } = await attQuery;
                if (attErr || !Array.isArray(attRows) || attRows.length === 0) break;

                for (const row of attRows) {
                  const sid = String(row.student_id || '');
                  if (!sid) continue;
                  const status = String(row.status || '').trim().toLowerCase();
                  const rec = attCounts.get(sid) || { presentOrLate: 0, total: 0 };
                  rec.total += 1;
                  if (status === 'present' || status === 'late' || status === 'p' || status === 'l') {
                    rec.presentOrLate += 1;
                  }
                  attCounts.set(sid, rec);
                }

                if (attRows.length < ATT_PAGE) break;
                from += ATT_PAGE;
              }
            }

            for (const [sid, rec] of attCounts.entries()) {
              if (rec.total > 0) {
                const pct = Math.round((rec.presentOrLate / rec.total) * 100);
                attendanceByStudent.set(sid, {
                  display: `${pct}%`,
                  pct,
                });
              }
            }
          }
        }

        if (classStudentIds.length > 0) {
          let allClassMarks: any[] = [];
          const MARK_CHUNK = 250;
          if (matchedEngine === 'befaq') {
            for (let i = 0; i < classStudentIds.length; i += MARK_CHUNK) {
              const chunk = classStudentIds.slice(i, i + MARK_CHUNK);
              const { data: bAll } = await supabase
                .from('befaq_results')
                .select('student_id, subject_id, marks_obtained, befaq_subjects(total_marks, passing_marks)')
                .eq('exam_id', examId)
                .in('student_id', chunk);
              if (Array.isArray(bAll)) allClassMarks.push(...bAll);
            }
          } else {
            for (let i = 0; i < classStudentIds.length; i += MARK_CHUNK) {
              const chunk = classStudentIds.slice(i, i + MARK_CHUNK);
              let sAllRes: any = await supabase
                .from('exam_marks')
                .select(
                  'student_id, subject_id, marks_obtained, cq_marks, mcq_marks, practical_marks, ct_marks, exam_subjects(full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, ct_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, ct_pass_marks, is_optional, pair_with_id)'
                )
                .eq('exam_id', examId)
                .in('student_id', chunk);
              if (sAllRes.error && isMissingColumnError(sAllRes.error)) {
                sAllRes = await supabase
                  .from('exam_marks')
                  .select(
                    'student_id, subject_id, marks_obtained, cq_marks, mcq_marks, practical_marks, exam_subjects(full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, is_optional, pair_with_id)'
                  )
                  .eq('exam_id', examId)
                  .in('student_id', chunk);
              }
              if (sAllRes.error && isMissingColumnError(sAllRes.error)) {
                sAllRes = await supabase
                  .from('exam_marks')
                  .select(
                    'student_id, subject_id, marks_obtained, cq_marks, mcq_marks, practical_marks, exam_subjects(full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, is_optional, pair_with_id)'
                  )
                  .eq('exam_id', examId)
                  .in('student_id', chunk);
              }
              if (sAllRes.error && isMissingColumnError(sAllRes.error)) {
                sAllRes = await supabase
                  .from('exam_marks')
                  .select('student_id, subject_id, marks_obtained, exam_subjects(full_marks, pass_marks)')
                  .eq('exam_id', examId)
                  .in('student_id', chunk);
              }
              if (Array.isArray(sAllRes.data)) allClassMarks.push(...sAllRes.data);
            }
          }

          const entriesByStudent = new Map<string, PublicEvaluatableSubjectMark[]>();
          const subjectHighestMap = new Map<string, number>();

          for (const row of allClassMarks) {
            const sid = String(row.student_id || '');
            if (!sid) continue;
            const subObj =
              matchedEngine === 'befaq'
                ? Array.isArray(row.befaq_subjects)
                  ? row.befaq_subjects[0]
                  : row.befaq_subjects
                : Array.isArray(row.exam_subjects)
                  ? row.exam_subjects[0]
                  : row.exam_subjects;

            const subId = String(row.subject_id || '');
            const fm =
              matchedEngine === 'befaq'
                ? Number(subObj?.total_marks) > 0
                  ? Number(subObj.total_marks)
                  : 100
                : Number(subObj?.full_marks) > 0
                  ? Number(subObj.full_marks)
                  : 100;
            const rp = matchedEngine === 'befaq' ? subObj?.passing_marks : subObj?.pass_marks;
            const passMark = resolvePassMark(rp, fm);
            const obtained = roundTwo(Number(row.marks_obtained || 0));

            if (subId) {
              const prevHigh = subjectHighestMap.get(subId);
              if (prevHigh === undefined || obtained > prevHigh) {
                subjectHighestMap.set(subId, obtained);
              }
            }

            const list = entriesByStudent.get(sid) || [];
            list.push({
              subject_id: subId,
              marks_obtained: obtained,
              full_marks: roundTwo(fm),
              pass_marks: roundTwo(passMark),
              cq_marks: matchedEngine === 'school' ? parseNullableNum(row.cq_marks) : null,
              mcq_marks: matchedEngine === 'school' ? parseNullableNum(row.mcq_marks) : null,
              practical_marks: matchedEngine === 'school' ? parseNullableNum(row.practical_marks) : null,
              ct_marks: matchedEngine === 'school' ? parseNullableNum(row.ct_marks) : null,
              cq_full_marks: matchedEngine === 'school' ? parseNullableNum(subObj?.cq_full_marks) : null,
              mcq_full_marks: matchedEngine === 'school' ? parseNullableNum(subObj?.mcq_full_marks) : null,
              practical_full_marks: matchedEngine === 'school' ? parseNullableNum(subObj?.practical_full_marks) : null,
              ct_full_marks: matchedEngine === 'school' ? parseNullableNum(subObj?.ct_full_marks) : null,
              cq_pass_marks: matchedEngine === 'school' ? parseNullableNum(subObj?.cq_pass_marks) : null,
              mcq_pass_marks: matchedEngine === 'school' ? parseNullableNum(subObj?.mcq_pass_marks) : null,
              practical_pass_marks: matchedEngine === 'school' ? parseNullableNum(subObj?.practical_pass_marks) : null,
              ct_pass_marks: matchedEngine === 'school' ? parseNullableNum(subObj?.ct_pass_marks) : null,
              is_optional: matchedEngine === 'school' ? Boolean(subObj?.is_optional) : false,
              pair_with_id: matchedEngine === 'school' && subObj?.pair_with_id ? String(subObj.pair_with_id) : null,
            });
            entriesByStudent.set(sid, list);
          }

          for (const item of marksList) {
            if (item.subject_id && subjectHighestMap.has(item.subject_id)) {
              item.class_highest = subjectHighestMap.get(item.subject_id) ?? item.marks_obtained;
            }
          }

          total_class_students = entriesByStudent.size;

          if (marksList.length > 0) {
            const rankedStudents = Array.from(entriesByStudent.entries())
              .map(([sid, entries]) => {
                const ev = evaluatePublicStudentMarks({
                  entries,
                  matchedEngine,
                  resultSystem,
                  optTotalMode,
                  isOptionalForStudent: (subId, fallbackOpt) =>
                    getIsOptionalForStudent(sid, subId, fallbackOpt),
                });
                return {
                  sid,
                  passed: ev.is_passed,
                  total: ev.total_marks,
                  gpaNum: ev.gpaNum,
                  attendancePct: attendanceByStudent.get(sid)?.pct ?? 0,
                  count: entries.length,
                };
              })
              .filter((v) => v.count > 0)
              .sort((a, b) => {
                if (a.passed && !b.passed) return -1;
                if (!a.passed && b.passed) return 1;
                if (meritRankingMode === 'gpa_first') {
                  const gpaDiff = b.gpaNum - a.gpaNum;
                  if (Math.abs(gpaDiff) > 0.001) return gpaDiff;
                }
                const marksDiff = b.total - a.total;
                if (Math.abs(marksDiff) > 0.001) return marksDiff;
                if (meritRankingMode === 'total_marks_first' || meritRankingMode === 'gpa_first') {
                  const gpaDiff = b.gpaNum - a.gpaNum;
                  if (Math.abs(gpaDiff) > 0.001) return gpaDiff;
                }
                const attDiff = b.attendancePct - a.attendancePct;
                if (Math.abs(attDiff) > 0.001) return attDiff;
                return 0;
              });

            let currentRank = 1;
            for (let i = 0; i < rankedStudents.length; i++) {
              const curr = rankedStudents[i];
              if (i > 0) {
                const prev = rankedStudents[i - 1];
                const isTie =
                  prev.passed === curr.passed &&
                  Math.abs(prev.total - curr.total) <= 0.001 &&
                  (meritRankingMode === 'off' || Math.abs(prev.gpaNum - curr.gpaNum) <= 0.001) &&
                  Math.abs(curr.attendancePct - prev.attendancePct) <= 0.001;
                if (!isTie) {
                  currentRank++;
                }
              }
              if (curr.sid === studentRow.id) {
                merit_position = currentRank;
                break;
              }
            }
          }
        }
      } catch {
        // Non-critical: keep merit_position null if aggregate fails
      }

      const rawExamYear =
        examRecord.exam_year ||
        (examRecord.exam_date ? String(examRecord.exam_date).slice(0, 4) : '') ||
        (examRecord.created_at ? String(examRecord.created_at).slice(0, 4) : '');

      const verificationHash = crypto
        .createHash('sha256')
        .update(`${inst.id}:${examId}:${studentRow.id}:${total_marks}:${max_total}`)
        .digest('hex')
        .slice(0, 8)
        .toUpperCase();
      const verification_code = `DN-${verificationHash.slice(0, 4)}-${verificationHash.slice(4, 8)}`;

      const safeLogoUrl =
        inst.logo_url && isSafePhotoUrl(String(inst.logo_url)) ? String(inst.logo_url).trim() : '';
      const rawSignatureUrl =
        typeof cfg.signature_url === 'string' && isSafePhotoUrl(cfg.signature_url.trim())
          ? cfg.signature_url.trim()
          : '';
      const psCfg = cfg?.public_site && typeof cfg.public_site === 'object' ? cfg.public_site : {};

      const targetAttendanceDisplay = attendanceByStudent.get(studentRow.id)?.display || 'N/A';

      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
      return res.status(200).json({
        student_name: sanitizeText(studentRow.student_name, 140),
        name_en: sanitizeText(studentRow.name_en, 140),
        father_name: resolvedFatherName,
        mother_name: sanitizeText(studentRow.mother_name, 120),
        roll: studentRow.roll,
        registration_number: sanitizeText(studentRow.registration_number, 60),
        date_of_birth: sanitizeText(studentRow.date_of_birth, 30),
        department: resolvedDepartment,
        photo_url: resolvedPhotoUrl,
        class_name: sanitizeText(classRes.data?.class_name, 120),
        academic_year: sanitizeText(academicYearRes.data?.year_name, 60),
        exam_name: sanitizeText(examRecord.exam_name, 160),
        exam_year: sanitizeText(rawExamYear, 20),
        exam_date: sanitizeText(examRecord.exam_date || examRecord.created_at, 40),
        result_engine: matchedEngine,
        result_system: isDivisionSystem ? 'division' : resultSystem,
        marks: marksList.map(({ subject_id: _sid, ...rest }) => rest),
        total_marks,
        max_total,
        percentage,
        is_passed,
        gpa,
        overall_grade,
        division,
        attendance: targetAttendanceDisplay,
        merit_position,
        total_class_students,
        verification_code,
        published_at: sanitizeText(examRecord.exam_date || examRecord.created_at, 40),
        institution: {
          name: sanitizeText(inst.name, 160),
          address: sanitizeText(inst.address, 220),
          logo_url: safeLogoUrl,
          institute_code: sanitizeText(inst.institute_code || cfg.institute_code, 60),
          institution_type: sanitizeText(inst.institution_type, 40) || 'madrasah',
          signature_url: rawSignatureUrl,
          signature_height: Number(cfg.signature_height) || 28,
          student_photo_enabled: cfg?.modules?.student_photo === true,
          result_system: isDivisionSystem ? 'division' : resultSystem,
          result_engine: matchedEngine,
          optional_subject_total_mode: optTotalMode,
          principal_name: sanitizeText(psCfg.principal_name, 120),
          principal_title: sanitizeText(psCfg.principal_title, 100),
        },
      });
    }

    // Default GET /api/public-site?code=<institute_code>
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');

    const inst = await findActiveInstitution(code);
    if (!inst) {
      return res.status(404).json({ error: 'প্রতিষ্ঠানটি পাওয়া যায়নি বা বর্তমানে নিষ্ক্রিয় রয়েছে।' });
    }
    if (!isPublicWebsiteEnabled(inst)) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(403).json({
        error: 'এই প্রতিষ্ঠানের পাবলিক ওয়েবসাইট বর্তমানে বন্ধ রয়েছে।',
        code: 'SITE_DISABLED',
      });
    }

    const cfg = parseConfigJson(inst.config_json);
    const isBefaq = cfg.result_engine === 'befaq';
    const rawParentId = typeof cfg?.parent_institution_id === 'string' ? cfg.parent_institution_id.trim() : '';
    const rootId = rawParentId && UUID_REGEX.test(rawParentId) ? rawParentId : inst.id;

    // Fetch campus group (Main institution + active non-suspended child branches)
    const branchCols = 'id, name, address, phone, institution_type, is_active, status, config_json';
    const [rootInstRes, childBranchesRes] = await Promise.all([
      rootId === inst.id
        ? Promise.resolve({ data: inst, error: null })
        : supabase.from('institutions').select(branchCols).eq('id', rootId).maybeSingle(),
      supabase
        .from('institutions')
        .select(branchCols)
        .filter('config_json->>parent_institution_id', 'eq', rootId),
    ]);

    const rootInst = rootInstRes.data;
    const isRootActive = Boolean(
      rootInst && rootInst.is_active !== false && rootInst.status !== 'suspended'
    );

    const groupInsts: any[] = [];
    const seenGroupIds = new Set<string>();
    const pushBranchIfActive = (b: any) => {
      if (!b || !b.id || seenGroupIds.has(b.id)) return;
      const bCfg = parseConfigJson(b.config_json);
      const isManuallyDisabled =
        bCfg?.branch_manually_disabled === true ||
        String(bCfg?.branch_manually_disabled) === 'true';
      if (b.status === 'suspended' || isManuallyDisabled) return;
      // Child branches inherit active status from an active Main Campus (matching api/branches.ts)
      const isChild = b.id !== rootId;
      if (b.is_active === false && !(isChild && isRootActive)) return;
      seenGroupIds.add(b.id);
      groupInsts.push(b);
    };

    if (rootInst) {
      pushBranchIfActive(rootInst);
    }
    for (const child of childBranchesRes.data || []) {
      pushBranchIfActive(child);
    }
    // Always guarantee the currently visited institution is included
    if (!seenGroupIds.has(inst.id)) {
      seenGroupIds.add(inst.id);
      groupInsts.push(inst);
    }

    const groupInstIds = groupInsts.map((b) => b.id);
    const privacy = resolvePublicSitePrivacy(cfg?.public_site);

    const [
      groupClassesRes,
      noticesRes,
      examsRes,
      befaqExamsRes,
      studentCountRes,
      teacherCountRes,
      teachersListRes,
      groupAcademicYearsRes,
    ] = await Promise.all([
      supabase
        .from('classes')
        .select('id, class_name, sort_order, institution_id')
        .in('institution_id', groupInstIds)
        .order('sort_order', { ascending: true }),
      supabase
        .from('messages')
        .select('id, title, message, created_at')
        .eq('institution_id', inst.id)
        .in('class_name', ['All', 'APP_NOTICE'])
        .order('created_at', { ascending: false })
        .limit(10),
      (async () => {
        const r1 = await supabase
          .from('exams')
          .select('id, exam_name, exam_date, created_at, is_published, class_id, academic_year_id')
          .eq('institution_id', inst.id)
          .order('created_at', { ascending: false })
          .limit(200);
        if (!r1.error) return r1;
        if (isMissingColumnError(r1.error)) {
          return supabase
            .from('exams')
            .select('id, exam_name, exam_date, created_at, is_published, class_id')
            .eq('institution_id', inst.id)
            .order('created_at', { ascending: false })
            .limit(200);
        }
        return r1;
      })(),
      (isBefaq || Object.values(cfg?.class_result_engines || {}).includes('befaq'))
        ? (async () => {
            const r1 = await supabase
              .from('befaq_exams')
              .select('id, exam_name, exam_year, created_at, is_published, marhala_id, academic_year_id')
              .eq('institution_id', inst.id)
              .order('created_at', { ascending: false })
              .limit(200);
            if (!r1.error) return r1;
            if (isMissingColumnError(r1.error)) {
              return supabase
                .from('befaq_exams')
                .select('id, exam_name, exam_year, created_at, is_published, marhala_id')
                .eq('institution_id', inst.id)
                .order('created_at', { ascending: false })
                .limit(200);
            }
            return r1;
          })()
        : Promise.resolve({ data: [], error: null }),
      privacy.show_student_count
        ? supabase
            .from('students')
            .select('id', { count: 'exact', head: true })
            .eq('institution_id', inst.id)
            .neq('is_active', false)
        : Promise.resolve({ count: null, error: null }),
      privacy.show_teachers
        ? supabase
            .from('teachers')
            .select('id', { count: 'exact', head: true })
            .eq('institution_id', inst.id)
        : Promise.resolve({ count: null, error: null }),
      privacy.show_teachers
        ? supabase
            .from('teachers')
            .select('id, teacher_name, designation, photo_url, permissions, is_active')
            .eq('institution_id', inst.id)
            .neq('is_active', false)
            .limit(24)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from('academic_years')
        .select('id, year_name, status, start_date, end_date, institution_id')
        .in('institution_id', groupInstIds)
        .order('start_date', { ascending: true }),
    ]);

    const classesByInst = new Map<string, Array<{ id: string; class_name: string }>>();
    for (const c of groupClassesRes.data || []) {
      const list = classesByInst.get(c.institution_id) || [];
      list.push({ id: c.id, class_name: c.class_name });
      classesByInst.set(c.institution_id, list);
    }

    const rawYearsByInst = new Map<string, any[]>();
    for (const y of groupAcademicYearsRes.data || []) {
      const list = rawYearsByInst.get(y.institution_id) || [];
      list.push(y);
      rawYearsByInst.set(y.institution_id, list);
    }

    const yearsByInst = new Map<
      string,
      Array<{
        id: string;
        year_name: string;
        status: string;
        start_date: string | null;
        end_date: string | null;
        is_advance: boolean;
      }>
    >();
    for (const [instId, rawList] of rawYearsByInst.entries()) {
      const eligible = filterEligibleAdmissionYears(rawList).map((y: any) => ({
        id: y.id,
        year_name: y.year_name || '',
        status: y.status || '',
        start_date: y.start_date || null,
        end_date: y.end_date || null,
        is_advance: y.status !== 'active',
      }));
      yearsByInst.set(instId, eligible);
    }

    const branches = groupInsts.map((b: any) => ({
      id: b.id,
      name: b.name || '',
      address: b.address || '',
      phone: b.phone || '',
      institution_type: b.institution_type || 'madrasah',
      is_main: b.id === rootId,
      admission_open: parseConfigJson(b.config_json)?.public_site?.admission_open !== false,
      classes: classesByInst.get(b.id) || [],
      academic_years: yearsByInst.get(b.id) || [],
    }));

    const classes = classesByInst.get(inst.id) || [];
    const academicYears = yearsByInst.get(inst.id) || [];

    const rawSiteNotices = Array.isArray(cfg?.public_site?.notices) ? cfg.public_site.notices : [];
    const siteNotices = rawSiteNotices
      .filter(
        (n: any) =>
          n &&
          typeof n === 'object' &&
          (String(n.title || '').trim() || String(n.message || '').trim())
      )
      .map((n: any, idx: number) => ({
        id: sanitizeText(n.id, 80) || `site_notice_${idx}`,
        title: sanitizeText(n.title, 160) || 'নোটিশ',
        message: sanitizeText(n.message, 2000),
        created_at:
          typeof n.created_at === 'string' && !Number.isNaN(Date.parse(n.created_at))
            ? n.created_at
            : new Date().toISOString(),
      }));

    const messageNotices = (noticesRes.data || []).map((n: any) => ({
      id: n.id,
      title: n.title || 'নোটিশ',
      message: parseNoticeMessage(n.message),
      created_at: n.created_at,
    }));

    const seenNoticeIds = new Set<string>();
    const notices = [...siteNotices, ...messageNotices]
      .filter((n) => {
        if (!n.id || seenNoticeIds.has(n.id)) return false;
        seenNoticeIds.add(n.id);
        return true;
      })
      .sort((a, b) => {
        const ta = Date.parse(a.created_at || '') || 0;
        const tb = Date.parse(b.created_at || '') || 0;
        return tb - ta;
      })
      .slice(0, 15);

    const classNameById = new Map<string, string>();
    for (const c of classes) {
      if (c.id && c.class_name) {
        classNameById.set(c.id, c.class_name);
      }
    }

    const teachersList = (teachersListRes.data || [])
      .map((t: any) => {
        const parsedPerms = parseConfigJson(t.permissions);
        const rawAllowed = Array.isArray(parsedPerms.allowed_classes)
          ? parsedPerms.allowed_classes
          : [];
        const assignedClasses = Array.from(
          new Set(
            rawAllowed
              .map((cid: any) => (typeof cid === 'string' ? classNameById.get(cid) : undefined))
              .filter((name: string | undefined): name is string => Boolean(name))
          )
        );
        return {
          id: t.id,
          teacher_name: t.teacher_name || '',
          designation: t.designation || '',
          qualification:
            typeof parsedPerms.qualification === 'string'
              ? parsedPerms.qualification.trim()
              : '',
          assigned_classes: assignedClasses,
          photo_url: t.photo_url && isSafePhotoUrl(String(t.photo_url)) ? String(t.photo_url) : '',
          sort_order: Number(parsedPerms.sort_order ?? 0) || 0,
        };
      })
      .sort((a: any, b: any) => a.sort_order - b.sort_order)
      .map(({ sort_order: _sortOrder, ...safeTeacher }: any) => safeTeacher);

    const instRawAcademicYears = rawYearsByInst.get(inst.id) || [];
    const yearNameById = new Map<string, string>();
    for (const y of instRawAcademicYears) {
      if (y?.id && y?.year_name) {
        yearNameById.set(String(y.id), String(y.year_name));
      }
    }

    const resultAcademicYears = [...instRawAcademicYears]
      .sort((a: any, b: any) => {
        const ta = a?.start_date ? Date.parse(String(a.start_date)) || 0 : 0;
        const tb = b?.start_date ? Date.parse(String(b.start_date)) || 0 : 0;
        if (tb !== ta) return tb - ta;
        return String(b?.year_name || '').localeCompare(String(a?.year_name || ''), 'bn');
      })
      .map((y: any) => ({
        id: y.id,
        year_name: y.year_name || '',
        status: y.status || '',
        start_date: y.start_date || null,
        end_date: y.end_date || null,
      }));

    const publishedBefaqExams = (befaqExamsRes.data || []).filter(
      (e: any) => e?.id && e.is_published !== false
    );
    const publishedSchoolExams = (examsRes.data || []).filter(
      (e: any) => e?.id && e.is_published !== false
    );
    const mergedPublishedRawExams = isBefaq
      ? [...publishedBefaqExams, ...publishedSchoolExams]
      : [...publishedSchoolExams, ...publishedBefaqExams];

    const seenExamIds = new Set<string>();
    const publishedExams = mergedPublishedRawExams
      .filter((e: any) => {
        const idKey = String(e.id);
        if (seenExamIds.has(idKey)) return false;
        seenExamIds.add(idKey);
        return true;
      })
      .map((e: any) => {
        const ayId = e.academic_year_id ? String(e.academic_year_id) : null;
        const ayName = ayId ? yearNameById.get(ayId) || null : null;
        return {
          id: e.id,
          exam_name: e.exam_name || '',
          exam_year:
            e.exam_year ||
            (e.exam_date ? String(e.exam_date).slice(0, 4) : e.created_at ? String(e.created_at).slice(0, 4) : ''),
          class_id: e.class_id || e.marhala_id || null,
          academic_year_id: ayId,
          academic_year_name: ayName,
        };
      });

    return res.status(200).json({
      institution: buildPublicInstitution(inst),
      privacy,
      classes,
      academic_years: academicYears,
      result_academic_years: resultAcademicYears,
      branches,
      notices,
      exams: publishedExams,
      teachers: privacy.show_teachers ? teachersList : [],
      stats: {
        student_count: privacy.show_student_count ? (studentCountRes.count || 0) : null,
        teacher_count: privacy.show_teachers ? (teacherCountRes.count || 0) : null,
      },
    });
  } catch (err: any) {
    console.error('[public-site] Unhandled error:', err);
    return res.status(500).json({ error: 'সার্ভারে সাময়িক সমস্যা হয়েছে। পরে আবার চেষ্টা করুন।' });
  }
}
