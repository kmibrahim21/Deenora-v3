export type SmsTemplateCategory = 'attendance' | 'fee' | 'result' | 'notice';
export type SmsTemplateLang = 'bn' | 'en';
export type SmsTemplateLengthMode = 'short' | 'long';

export interface SmsTemplateVariants {
  bn_short: string;
  bn_long: string;
  en_short: string;
  en_long: string;
}

export interface GlobalSmsTemplateItem {
  id: string;
  key: string;
  category: SmsTemplateCategory;
  title_bn: string;
  title_en: string;
  variants: SmsTemplateVariants;
  is_global: true;
  /** True when backed by a DB record in sms_templates (either override of a default or a newly added global template) */
  is_db_record?: boolean;
  /** True when this template matches one of the built-in default keys */
  is_builtin_key?: boolean;
  db_id?: string;
  created_at?: string;
}

export const GLOBAL_SMS_VARIANT_PREFIX = '__DEENORA_GLOBAL_SMS_V1__::';

export const SMS_TEMPLATE_CATEGORIES: Array<{
  id: SmsTemplateCategory;
  label_bn: string;
  label_en: string;
}> = [
  { id: 'attendance', label_bn: 'হাজিরা', label_en: 'Attendance' },
  { id: 'fee', label_bn: 'ফি ও বকেয়া', label_en: 'Fees & Dues' },
  { id: 'result', label_bn: 'ফলাফল', label_en: 'Results' },
  { id: 'notice', label_bn: 'নোটিশ', label_en: 'Notice' },
];

export const SUPPORTED_SMS_SHORTCODES: Array<{
  code: string;
  label_bn: string;
  label_en: string;
}> = [
  { code: '{institution_name}', label_bn: 'প্রতিষ্ঠানের নাম', label_en: 'Institution Name' },
  { code: '{student_name}', label_bn: 'শিক্ষার্থীর নাম', label_en: 'Student Name' },
  { code: '{class}', label_bn: 'শ্রেণি', label_en: 'Class' },
  { code: '{roll}', label_bn: 'রোল', label_en: 'Roll' },
  { code: '{month}', label_bn: 'মাস', label_en: 'Month' },
  { code: '{due_amount}', label_bn: 'বকেয়া টাকা', label_en: 'Due Amount' },
  { code: '{paid_amount}', label_bn: 'জমা টাকা', label_en: 'Paid Amount' },
  { code: '{exam_name}', label_bn: 'পরীক্ষার নাম', label_en: 'Exam Name' },
  { code: '{obtained_marks}', label_bn: 'প্রাপ্ত নম্বর', label_en: 'Obtained Marks' },
  { code: '{total_marks}', label_bn: 'মোট নম্বর', label_en: 'Total Marks' },
  { code: '{result_grade}', label_bn: 'গ্রেড/বিভাগ', label_en: 'Result Grade' },
  { code: '{merit_position}', label_bn: 'মেধাক্রম', label_en: 'Merit Position' },
];

export const DEFAULT_GLOBAL_SMS_TEMPLATES: GlobalSmsTemplateItem[] = [
  {
    id: 'default-global-attendance-present',
    key: 'attendance_present',
    category: 'attendance',
    title_bn: 'উপস্থিতি বার্তা',
    title_en: 'Attendance Present',
    is_global: true,
    is_builtin_key: true,
    variants: {
      bn_short: '{institution_name}\n{student_name} (রোল:{roll}) আজ উপস্থিত।',
      bn_long:
        '{institution_name}\nআসসালামু আলাইকুম, আপনার সন্তান {student_name} (শ্রেণি: {class}, রোল: {roll}) আজ যথাসময়ে প্রতিষ্ঠানে উপস্থিত হয়েছে।',
      en_short: '{institution_name}\n{student_name} (Roll:{roll}) is PRESENT today.',
      en_long:
        '{institution_name}\nDear Guardian, your child {student_name} (Class: {class}, Roll: {roll}) is present at the institution on time today.',
    },
  },
  {
    id: 'default-global-attendance-absent',
    key: 'attendance_absent',
    category: 'attendance',
    title_bn: 'অনুপস্থিতি বার্তা',
    title_en: 'Attendance Absent',
    is_global: true,
    is_builtin_key: true,
    variants: {
      bn_short: '{institution_name}\n{student_name} (রোল:{roll}) আজ অনুপস্থিত।',
      bn_long:
        '{institution_name}\nআসসালামু আলাইকুম, আপনার সন্তান {student_name} (শ্রেণি: {class}, রোল: {roll}) আজ প্রতিষ্ঠানে অনুপস্থিত। অনুগ্রহ করে কারণ জানাবেন।',
      en_short: '{institution_name}\n{student_name} (Roll:{roll}) is ABSENT today.',
      en_long:
        '{institution_name}\nDear Guardian, your child {student_name} (Class: {class}, Roll: {roll}) is absent today. Please inform the office of the reason.',
    },
  },
  {
    id: 'default-global-attendance-late',
    key: 'attendance_late',
    category: 'attendance',
    title_bn: 'বিলম্বে উপস্থিতি',
    title_en: 'Late Arrival',
    is_global: true,
    is_builtin_key: true,
    variants: {
      bn_short: '{institution_name}\n{student_name} (রোল:{roll}) আজ দেরিতে এসেছে।',
      bn_long:
        '{institution_name}\nআসসালামু আলাইকুম, আপনার সন্তান {student_name} (শ্রেণি: {class}, রোল: {roll}) আজ দেরিতে প্রতিষ্ঠানে উপস্থিত হয়েছে। সময়মতো পাঠানোর অনুরোধ রইল।',
      en_short: '{institution_name}\n{student_name} (Roll:{roll}) arrived LATE today.',
      en_long:
        '{institution_name}\nDear Guardian, {student_name} (Class: {class}, Roll: {roll}) arrived late today. Please ensure timely attendance.',
    },
  },
  {
    id: 'default-global-fee-monthly',
    key: 'fee_monthly_reminder',
    category: 'fee',
    title_bn: 'মাসিক বেতন/ফি তাগাদা',
    title_en: 'Monthly Fee Reminder',
    is_global: true,
    is_builtin_key: true,
    variants: {
      bn_short: '{institution_name}\n{student_name}-এর {month} মাসের ফি পরিশোধ করুন।',
      bn_long:
        '{institution_name}\nআসসালামু আলাইকুম, {student_name} ({class}, রোল: {roll})-এর {month} মাসের নির্ধারিত ফি যথাসময়ে পরিশোধ করার অনুরোধ রইল।',
      en_short: '{institution_name}\nPlease pay {month} fee for {student_name} (Roll:{roll}).',
      en_long:
        '{institution_name}\nDear Guardian, kindly pay the {month} tuition/institution fee for {student_name} (Class: {class}, Roll: {roll}) on time.',
    },
  },
  {
    id: 'default-global-fee-due',
    key: 'fee_due_alert',
    category: 'fee',
    title_bn: 'বকেয়া ফি রিমাইন্ডার',
    title_en: 'Due Fee Alert',
    is_global: true,
    is_builtin_key: true,
    variants: {
      bn_short: '{institution_name}\n{student_name}-এর বকেয়া ৳{due_amount}। দ্রুত পরিশোধ করুন।',
      bn_long:
        '{institution_name}\nআসসালামু আলাইকুম, {student_name} ({class}, রোল: {roll})-এর মোট ৳{due_amount} টাকা বকেয়া রয়েছে। অনুগ্রহ করে দ্রুত পরিশোধ করুন।',
      en_short: '{institution_name}\nDue fee for {student_name} (Roll:{roll}): BDT {due_amount}. Please pay soon.',
      en_long:
        '{institution_name}\nDear Guardian, {student_name} (Class: {class}, Roll: {roll}) has a pending due of BDT {due_amount}. Kindly clear the dues at your earliest convenience.',
    },
  },
  {
    id: 'default-global-fee-paid',
    key: 'fee_payment_confirmation',
    category: 'fee',
    title_bn: 'ফি জমা নিশ্চিতকরণ',
    title_en: 'Fee Payment Confirmation',
    is_global: true,
    is_builtin_key: true,
    variants: {
      bn_short: '{institution_name}\n{student_name}-এর ফি ৳{paid_amount} জমা হয়েছে। ধন্যবাদ।',
      bn_long:
        '{institution_name}\nআসসালামু আলাইকুম, {student_name} ({class}, রোল: {roll})-এর বাবদ ৳{paid_amount} টাকা সফলভাবে জমা হয়েছে। ধন্যবাদ।',
      en_short: '{institution_name}\nReceived BDT {paid_amount} fee for {student_name} (Roll:{roll}). Thank you.',
      en_long:
        '{institution_name}\nDear Guardian, we have received BDT {paid_amount} towards fees for {student_name} (Class: {class}, Roll: {roll}). Thank you.',
    },
  },
  {
    id: 'default-global-exam-result',
    key: 'exam_result',
    category: 'result',
    title_bn: 'পরীক্ষার ফলাফল',
    title_en: 'Exam Result',
    is_global: true,
    is_builtin_key: true,
    variants: {
      bn_short: '{institution_name}\n{student_name}: {exam_name}-এ {obtained_marks}/{total_marks} ({result_grade})।',
      bn_long:
        '{institution_name}\nআসসালামু আলাইকুম, {exam_name}-এ {student_name} (রোল: {roll}) মোট {obtained_marks}/{total_marks} নম্বর পেয়েছে। গ্রেড: {result_grade}, মেধাক্রম: {merit_position}।',
      en_short: '{institution_name}\n{student_name} ({exam_name}): {obtained_marks}/{total_marks}, Grade {result_grade}.',
      en_long:
        '{institution_name}\nDear Guardian, {student_name} (Class: {class}, Roll: {roll}) scored {obtained_marks}/{total_marks} in {exam_name}. Grade: {result_grade}, Position: {merit_position}.',
    },
  },
  {
    id: 'default-global-urgent-notice',
    key: 'urgent_meeting_notice',
    category: 'notice',
    title_bn: 'জরুরি সভা ও নোটিশ',
    title_en: 'Urgent Meeting & Notice',
    is_global: true,
    is_builtin_key: true,
    variants: {
      bn_short: '{institution_name}\nজরুরি নোটিশ: আগামী [তারিখ] প্রতিষ্ঠানে সভা আছে।',
      bn_long:
        '{institution_name}\nজরুরি বিজ্ঞপ্তি: আগামী [তারিখ] সকাল [সময়] টায় প্রতিষ্ঠানে অভিভাবক সভা অনুষ্ঠিত হবে। আপনার উপস্থিতি একান্ত কাম্য।',
      en_short: '{institution_name}\nNotice: Urgent guardian meeting on [Date] at [Time].',
      en_long:
        '{institution_name}\nImportant Notice: An urgent guardian meeting will be held at the institution on [Date] at [Time]. Your presence is kindly requested.',
    },
  },
];

const BUILTIN_KEYS = new Set(DEFAULT_GLOBAL_SMS_TEMPLATES.map((t) => t.key));

const normalizeCategory = (val: unknown): SmsTemplateCategory => {
  const s = String(val || '').toLowerCase().trim();
  if (s === 'attendance' || s === 'fee' || s === 'result' || s === 'notice') return s;
  return 'notice';
};

export const getVariantText = (
  tpl: GlobalSmsTemplateItem,
  lang: SmsTemplateLang,
  lengthMode: SmsTemplateLengthMode
): string => {
  const key = `${lang}_${lengthMode}` as keyof SmsTemplateVariants;
  return (
    tpl.variants[key] ||
    tpl.variants[`${lang}_short` as keyof SmsTemplateVariants] ||
    tpl.variants.bn_short ||
    tpl.variants.en_short ||
    ''
  );
};

export const serializeGlobalSmsTemplateBody = (payload: {
  key: string;
  category: SmsTemplateCategory;
  title_bn: string;
  title_en: string;
  variants: SmsTemplateVariants;
}): string => {
  const clean = {
    key: String(payload.key || '').trim() || `custom_${Date.now()}`,
    category: normalizeCategory(payload.category),
    title_bn: String(payload.title_bn || '').trim(),
    title_en: String(payload.title_en || payload.title_bn || '').trim(),
    variants: {
      bn_short: String(payload.variants.bn_short || '').replace(/\r\n/g, '\n').trim(),
      bn_long: String(payload.variants.bn_long || '').replace(/\r\n/g, '\n').trim(),
      en_short: String(payload.variants.en_short || '').replace(/\r\n/g, '\n').trim(),
      en_long: String(payload.variants.en_long || '').replace(/\r\n/g, '\n').trim(),
    },
  };
  return `${GLOBAL_SMS_VARIANT_PREFIX}${JSON.stringify(clean)}`;
};

export const parseGlobalSmsTemplateRow = (row: any): GlobalSmsTemplateItem | null => {
  if (!row || typeof row !== 'object') return null;
  const rawBody = String(row.body || '').trim();
  const rawTitle = String(row.title || '').trim();
  const rowId = String(row.id || '');

  if (rawBody.startsWith(GLOBAL_SMS_VARIANT_PREFIX)) {
    try {
      const parsed = JSON.parse(rawBody.slice(GLOBAL_SMS_VARIANT_PREFIX.length));
      const key = String(parsed.key || rowId || `global_${Date.now()}`).trim();
      const v = parsed.variants || {};
      const fallbackText = v.bn_short || v.bn_long || v.en_short || v.en_long || '';
      return {
        id: rowId || `db-global-${key}`,
        db_id: rowId || undefined,
        key,
        category: normalizeCategory(parsed.category),
        title_bn: String(parsed.title_bn || rawTitle || 'টেমপ্লেট').trim(),
        title_en: String(parsed.title_en || parsed.title_bn || rawTitle || 'Template').trim(),
        variants: {
          bn_short: String(v.bn_short || fallbackText),
          bn_long: String(v.bn_long || v.bn_short || fallbackText),
          en_short: String(v.en_short || fallbackText),
          en_long: String(v.en_long || v.en_short || fallbackText),
        },
        is_global: true,
        is_db_record: true,
        is_builtin_key: BUILTIN_KEYS.has(key),
        created_at: row.created_at,
      };
    } catch {
      // Fallback to plain-text parsing below
    }
  }

  if (!rawBody) return null;
  const isBanglaText = /[^\x00-\x7F]/.test(rawBody);
  const key = `db_${rowId || Date.now()}`;
  return {
    id: rowId || key,
    db_id: rowId || undefined,
    key,
    category: 'notice',
    title_bn: rawTitle || (isBanglaText ? 'গ্লোবাল টেমপ্লেট' : 'Global Template'),
    title_en: rawTitle || 'Global Template',
    variants: {
      bn_short: rawBody,
      bn_long: rawBody,
      en_short: rawBody,
      en_long: rawBody,
    },
    is_global: true,
    is_db_record: true,
    is_builtin_key: false,
    created_at: row.created_at,
  };
};

/**
 * Safely converts any SMS template body (plain or structured global envelope)
 * into clean plain text so no internal metadata prefix ever leaks into an actual SMS.
 */
export const extractPlainSmsBody = (
  rawBody: string,
  lang: SmsTemplateLang = 'bn',
  lengthMode: SmsTemplateLengthMode = 'short'
): string => {
  const str = String(rawBody || '');
  if (!str.startsWith(GLOBAL_SMS_VARIANT_PREFIX)) return str;
  const parsed = parseGlobalSmsTemplateRow({ id: 'tmp', title: '', body: str });
  if (!parsed) return '';
  return getVariantText(parsed, lang, lengthMode);
};

/**
 * Merges the 8 built-in default global SMS templates with DB-stored global overrides / additions.
 * DB records matching a default `key` override that default cleanly for all institutions.
 */
export const mergeGlobalSmsTemplates = (dbGlobalRows: any[] = []): GlobalSmsTemplateItem[] => {
  const parsedDbItems = (Array.isArray(dbGlobalRows) ? dbGlobalRows : [])
    .map(parseGlobalSmsTemplateRow)
    .filter((item): item is GlobalSmsTemplateItem => Boolean(item));

  const overrideByKey = new Map<string, GlobalSmsTemplateItem>();
  const extraDbItems: GlobalSmsTemplateItem[] = [];

  for (const item of parsedDbItems) {
    if (BUILTIN_KEYS.has(item.key)) {
      if (!overrideByKey.has(item.key)) {
        overrideByKey.set(item.key, item);
      }
    } else {
      extraDbItems.push(item);
    }
  }

  const mergedDefaults = DEFAULT_GLOBAL_SMS_TEMPLATES.map((def) => {
    const override = overrideByKey.get(def.key);
    return override ? { ...override, is_builtin_key: true } : def;
  });

  return [...mergedDefaults, ...extraDbItems];
};
