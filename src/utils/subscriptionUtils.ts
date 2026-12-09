import type { Institution, SubscriptionReminderConfig } from '../types';

export interface DhakaExpiryInfo {
  isRootAdminAccount: boolean;
  expiryDateStr: string | null; // YYYY-MM-DD in Asia/Dhaka
  expiryDateIso: string | null;
  todayDateStr: string; // YYYY-MM-DD in Asia/Dhaka
  daysRemaining: number | null; // 0 = today, 1 = tomorrow, negative = already expired
  isExpiringSoon: boolean; // 0 <= daysRemaining <= 3
  isExpired: boolean; // daysRemaining < 0
  formattedExpiryBn: string;
  formattedExpiryEn: string;
  packageName: string;
  packageRate: number;
  subscriptionType: 'monthly' | 'quarterly' | 'yearly';
  paidMonths: string[];
  nextMonths: string[];
}

export interface DhakaMonthlyBannerInfo {
  shouldShow: boolean;
  isRootAdminAccount: boolean;
  isPaidForCurrentMonth: boolean;
  isInActiveTrial: boolean;
  isUrgent: boolean; // true on 14–15 (and >= 16 if still active & unpaid)
  isOverdue: boolean; // true on >= 16
  todayDateStr: string;
  currentYYYYMM: string;
  dhakaDay: number;
  daysUntil15th: number;
  deadlineDateStr: string;
  deadlineBn: string;
  deadlineEn: string;
  monthLabelBn: string;
  monthLabelEn: string;
  titleBn: string;
  headingBn: string;
  headingEn: string;
  messageBn: string;
  messageEn: string;
  packageName: string;
  packageRate: number;
  subscriptionType: 'monthly' | 'quarterly' | 'yearly';
  paidMonths: string[];
  manualActivationMonth: string | null;
  suggestedMonths: string[];
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const BN_MONTHS = [
  'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
  'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
];
const EN_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function parseInstitutionConfig(cfg: any): Record<string, any> {
  if (!cfg) return {};
  if (typeof cfg === 'string') {
    try {
      const parsed = JSON.parse(cfg);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof cfg === 'object' ? cfg : {};
}

export function toBanglaDigits(val: string | number): string {
  return String(val ?? '').replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export function getDhakaTodayDateStr(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function getDhakaMonthKey(now: Date = new Date()): string {
  return getDhakaTodayDateStr(now).slice(0, 7);
}

export function getDhakaDayOfMonth(now: Date = new Date()): number {
  const day = parseInt(getDhakaTodayDateStr(now).slice(8, 10), 10);
  return Number.isFinite(day) ? day : 1;
}

export function formatToDhakaDateStr(input: string | Date): string | null {
  if (!input) return null;
  const raw = typeof input === 'string' ? input.trim() : input;
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function formatDateStrReadable(dateStr: string | null, lang: 'bn' | 'en'): string {
  if (!dateStr) return lang === 'bn' ? 'অনির্দিষ্ট' : 'N/A';
  const [yStr, mStr, dStr] = dateStr.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const day = parseInt(dStr, 10);
  if (!y || m < 1 || m > 12 || !day) return dateStr;

  if (lang === 'bn') {
    return `${toBanglaDigits(day)} ${BN_MONTHS[m - 1]}, ${toBanglaDigits(y)}`;
  }
  return `${EN_MONTHS[m - 1]} ${day}, ${y}`;
}

export function formatMonthReadable(yyyyMm: string, lang: 'bn' | 'en'): string {
  const parts = String(yyyyMm || '').split('-');
  if (parts.length !== 2) return yyyyMm;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (!y || m < 1 || m > 12) return yyyyMm;
  return lang === 'bn'
    ? `${BN_MONTHS[m - 1]} ${toBanglaDigits(y)}`
    : `${EN_MONTHS[m - 1]} ${y}`;
}

export function diffDhakaCalendarDays(targetDateStr: string, todayDateStr: string): number | null {
  const [ty, tm, td] = targetDateStr.split('-').map(Number);
  const [cy, cm, cd] = todayDateStr.split('-').map(Number);
  if (!ty || !tm || !td || !cy || !cm || !cd) return null;
  const targetUtc = Date.UTC(ty, tm - 1, td);
  const todayUtc = Date.UTC(cy, cm - 1, cd);
  return Math.round((targetUtc - todayUtc) / 86400000);
}

export function isRootInstitutionAdmin(madrasah: Institution | null | undefined, profileRole?: string): boolean {
  if (!madrasah || madrasah.id === 'super_admin') return false;
  if (madrasah.is_super_admin) return false;
  if (madrasah.institution_type === 'system') return false;
  if (profileRole !== 'madrasah_admin') return false;
  const cfg = parseInstitutionConfig(madrasah.config_json);
  if (cfg.parent_institution_id) return false;
  return true;
}

export function extractPaidMonths(madrasah: Pick<Institution, 'config_json'> | null | undefined): string[] {
  const cfg = parseInstitutionConfig(madrasah?.config_json);
  const subCfg = parseInstitutionConfig(cfg.subscription);
  const raw = Array.isArray(cfg.paid_months)
    ? cfg.paid_months
    : Array.isArray(subCfg.paid_months)
      ? subCfg.paid_months
      : [];
  return Array.from(
    new Set(
      raw
        .map((m: any) => String(m || '').trim())
        .filter((m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m))
    )
  ).sort();
}

export function isUnexpiredTrialInstitution(
  madrasah: Pick<Institution, 'status' | 'subscription_end' | 'created_at'> | null | undefined,
  todayDateStr: string = getDhakaTodayDateStr()
): boolean {
  if (!madrasah) return false;
  if (String(madrasah.status || '').toLowerCase() !== 'trial') return false;
  let trialEndStr: string | null = null;
  if (madrasah.subscription_end) {
    trialEndStr = formatToDhakaDateStr(madrasah.subscription_end);
  } else if (madrasah.created_at) {
    const createdMs = new Date(madrasah.created_at).getTime();
    if (!Number.isNaN(createdMs)) {
      trialEndStr = formatToDhakaDateStr(new Date(createdMs + 3 * 86400000));
    }
  }
  return Boolean(trialEndStr && trialEndStr >= todayDateStr);
}

export function isInstitutionPaidForMonth(
  madrasah: Pick<Institution, 'config_json' | 'subscription_end' | 'status'> | null | undefined,
  targetYYYYMM: string
): boolean {
  if (!madrasah || !targetYYYYMM) return false;
  const cfg = parseInstitutionConfig(madrasah.config_json);
  const subCfg = parseInstitutionConfig(cfg.subscription);
  const paidMonths = extractPaidMonths(madrasah);
  if (paidMonths.includes(targetYYYYMM)) return true;
  const manualActivationMonth = String(cfg.manual_activation_month || subCfg.manual_activation_month || '').trim();
  if (manualActivationMonth === targetYYYYMM) return true;
  if (String(madrasah.status || '').toLowerCase() !== 'trial' && madrasah.subscription_end) {
    const subEndDateStr = formatToDhakaDateStr(madrasah.subscription_end);
    if (subEndDateStr && subEndDateStr >= `${targetYYYYMM}-16`) {
      return true;
    }
  }
  return false;
}

export function computeMonthlyBillingMonths(
  paidMonths: string[],
  monthCount: number,
  startYYYYMM: string = getDhakaMonthKey()
): string[] {
  const count = Math.max(1, Math.min(24, Math.floor(Number(monthCount) || 1)));
  const paidSet = new Set(
    (Array.isArray(paidMonths) ? paidMonths : []).filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m)))
  );
  const [sy, sm] = startYYYYMM.split('-').map(Number);
  let cursorYear = sy || new Date().getFullYear();
  let cursorMonth = sm || new Date().getMonth() + 1;

  const selected: string[] = [];
  let safety = 0;
  while (selected.length < count && safety < 48) {
    const key = `${cursorYear}-${String(cursorMonth).padStart(2, '0')}`;
    if (!paidSet.has(key)) {
      selected.push(key);
    }
    cursorMonth += 1;
    if (cursorMonth > 12) {
      cursorMonth = 1;
      cursorYear += 1;
    }
    safety += 1;
  }
  return selected;
}

export function computeNextUnpaidMonths(
  paidMonths: string[],
  subscriptionType: 'monthly' | 'quarterly' | 'yearly',
  todayDateStr: string
): string[] {
  const count = subscriptionType === 'yearly' ? 12 : subscriptionType === 'quarterly' ? 3 : 1;
  const paidSet = new Set(
    (Array.isArray(paidMonths) ? paidMonths : []).filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m)))
  );

  const [ty, tm] = todayDateStr.split('-').map(Number);
  let cursorYear = ty || new Date().getFullYear();
  let cursorMonth = tm || new Date().getMonth() + 1;

  // If paid months already reach or pass current month, start right after the last paid month
  const sortedPaid = Array.from(paidSet).sort();
  if (sortedPaid.length > 0) {
    const currentMonthKey = `${cursorYear}-${String(cursorMonth).padStart(2, '0')}`;
    const lastPaid = sortedPaid[sortedPaid.length - 1];
    if (lastPaid >= currentMonthKey) {
      const [ly, lm] = lastPaid.split('-').map(Number);
      cursorYear = lm === 12 ? ly + 1 : ly;
      cursorMonth = lm === 12 ? 1 : lm + 1;
    }
  }

  const next: string[] = [];
  let safety = 0;
  while (next.length < count && safety < 36) {
    const key = `${cursorYear}-${String(cursorMonth).padStart(2, '0')}`;
    if (!paidSet.has(key)) {
      next.push(key);
    }
    cursorMonth += 1;
    if (cursorMonth > 12) {
      cursorMonth = 1;
      cursorYear += 1;
    }
    safety += 1;
  }

  return next.sort();
}

export function calculateRenewalFee(
  totalStudents: number,
  customSubscriptionFee: number | null | undefined,
  packageRate: number,
  monthCount: number
): number {
  const custom = Number(customSubscriptionFee || 0);
  const pkgRate = Number(packageRate || 0);
  const students = Math.max(0, Number(totalStudents || 0));

  const effectiveRate =
    custom > 0
      ? custom
      : students > 200
        ? students * 1
        : pkgRate > 0
          ? pkgRate
          : students > 0
            ? students * 1
            : 0;

  return Math.max(0, Math.round(effectiveRate * Math.max(1, monthCount)));
}

export function getDhakaExpiryInfo(
  madrasah: Institution | null | undefined,
  profileRole?: string,
  now: Date = new Date()
): DhakaExpiryInfo {
  const todayDateStr = getDhakaTodayDateStr(now);
  const isRootAdminAccount = isRootInstitutionAdmin(madrasah, profileRole);
  const cfg = parseInstitutionConfig(madrasah?.config_json);
  const subCfg = parseInstitutionConfig(cfg.subscription);

  const packageName = String(cfg.package_name || subCfg.package_name || 'Standard').trim();
  const packageRate = Number(cfg.package_rate || subCfg.package_rate || 0);
  const rawSubType = String(cfg.subscription_type || subCfg.subscription_type || 'monthly').toLowerCase();
  const subscriptionType: 'monthly' | 'quarterly' | 'yearly' =
    rawSubType === 'yearly' ? 'yearly' : rawSubType === 'quarterly' ? 'quarterly' : 'monthly';
  const paidMonths = extractPaidMonths(madrasah);

  let expiryDateIso: string | null = null;
  if (madrasah) {
    if (madrasah.status === 'trial' && !madrasah.subscription_end && madrasah.created_at) {
      const createdTime = new Date(madrasah.created_at).getTime();
      if (!Number.isNaN(createdTime)) {
        expiryDateIso = new Date(createdTime + 3 * 86400000).toISOString();
      }
    } else if (madrasah.subscription_end) {
      expiryDateIso = madrasah.subscription_end;
    }
  }

  const expiryDateStr = expiryDateIso ? formatToDhakaDateStr(expiryDateIso) : null;
  const daysRemaining = expiryDateStr ? diffDhakaCalendarDays(expiryDateStr, todayDateStr) : null;
  const isExpired = daysRemaining !== null && daysRemaining < 0;
  const isExpiringSoon = daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 3;

  return {
    isRootAdminAccount,
    expiryDateStr,
    expiryDateIso,
    todayDateStr,
    daysRemaining,
    isExpiringSoon,
    isExpired,
    formattedExpiryBn: formatDateStrReadable(expiryDateStr, 'bn'),
    formattedExpiryEn: formatDateStrReadable(expiryDateStr, 'en'),
    packageName,
    packageRate,
    subscriptionType,
    paidMonths,
    nextMonths: computeNextUnpaidMonths(paidMonths, subscriptionType, todayDateStr),
  };
}

export function getDhakaMonthlyBannerInfo(
  madrasah: Institution | null | undefined,
  profileRole?: string,
  inAppConfig?: Partial<SubscriptionReminderConfig['in_app']> | null,
  now: Date = new Date()
): DhakaMonthlyBannerInfo {
  const todayDateStr = getDhakaTodayDateStr(now);
  const currentYYYYMM = todayDateStr.slice(0, 7);
  const dhakaDay = parseInt(todayDateStr.slice(8, 10), 10) || 1;
  const daysUntil15th = 15 - dhakaDay;
  const deadlineDateStr = `${currentYYYYMM}-15`;
  const deadlineBn = formatDateStrReadable(deadlineDateStr, 'bn');
  const deadlineEn = formatDateStrReadable(deadlineDateStr, 'en');
  const monthLabelBn = formatMonthReadable(currentYYYYMM, 'bn');
  const monthLabelEn = formatMonthReadable(currentYYYYMM, 'en');

  const isRootAdminAccount = isRootInstitutionAdmin(madrasah, profileRole);
  const cfg = parseInstitutionConfig(madrasah?.config_json);
  const subCfg = parseInstitutionConfig(cfg.subscription);

  const packageName = String(cfg.package_name || subCfg.package_name || 'Standard').trim();
  const packageRate = Number(cfg.package_rate || subCfg.package_rate || 0);
  const rawSubType = String(cfg.subscription_type || subCfg.subscription_type || 'monthly').toLowerCase();
  const subscriptionType: 'monthly' | 'quarterly' | 'yearly' =
    rawSubType === 'yearly' ? 'yearly' : rawSubType === 'quarterly' ? 'quarterly' : 'monthly';

  const paidMonths = extractPaidMonths(madrasah);
  const manualActivationMonth = String(cfg.manual_activation_month || subCfg.manual_activation_month || '').trim() || null;
  const isPaidForCurrentMonth = isInstitutionPaidForMonth(madrasah, currentYYYYMM);
  const isInActiveTrial = isUnexpiredTrialInstitution(madrasah, todayDateStr);
  const isActiveAndNotSuspended = Boolean(madrasah && madrasah.is_active !== false && madrasah.status !== 'suspended');

  const bannerEnabled = inAppConfig?.enabled !== false;
  const show3d = inAppConfig?.show_3_days_before !== false;
  const show1d = inAppConfig?.show_1_day_before !== false;

  const is3DayWindow = dhakaDay === 12 || dhakaDay === 13;
  const is1DayWindow = dhakaDay === 14 || dhakaDay === 15;
  const isOverdue = dhakaDay >= 16;

  const matchesWindow =
    (is3DayWindow && show3d) ||
    ((is1DayWindow || isOverdue) && show1d);

  const shouldShow =
    isRootAdminAccount &&
    isActiveAndNotSuspended &&
    !isInActiveTrial &&
    !isPaidForCurrentMonth &&
    bannerEnabled &&
    matchesWindow;

  const isUrgent = is1DayWindow || isOverdue;

  const customTitleBn =
    typeof inAppConfig?.title_bn === 'string' && inAppConfig.title_bn.trim().length > 0
      ? inAppConfig.title_bn.trim()
      : 'মাসিক সাবস্ক্রিপশন নবায়ন সতর্কতা';

  const customMessageBn =
    typeof inAppConfig?.message_bn === 'string' && inAppConfig.message_bn.trim().length > 0
      ? inAppConfig.message_bn.trim()
      : 'পেমেন্টের শেষ তারিখ ১৫ তারিখ। ১৬ তারিখে অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে বন্ধ হয়ে যাবে।';

  let headingBn = '';
  let headingEn = '';
  if (dhakaDay === 12 || dhakaDay === 13) {
    const rem = 15 - dhakaDay;
    headingBn = `১৫ তারিখের মধ্যে চলতি মাসের পেমেন্ট করুন — আর মাত্র ${toBanglaDigits(rem)} দিন বাকি`;
    headingEn = `Pay ${monthLabelEn} subscription by the 15th — ${rem} days left`;
  } else if (dhakaDay === 14) {
    headingBn = 'জরুরি: পেমেন্টের শেষ সময় আগামীকাল ১৫ তারিখ! ১৬ তারিখে অ্যাকাউন্ট ডিঅ্যাক্টিভেট হয়ে যাবে।';
    headingEn = 'Urgent: Payment deadline is tomorrow (15th)! Unpaid accounts deactivate on the 16th.';
  } else if (dhakaDay === 15) {
    headingBn = 'জরুরি: পেমেন্টের শেষ সময় আজ ১৫ তারিখ! ১৬ তারিখে অ্যাকাউন্ট ডিঅ্যাক্টিভেট হয়ে যাবে।';
    headingEn = 'Urgent: Final day today (15th)! Unpaid accounts deactivate tomorrow on the 16th.';
  } else {
    headingBn = `জরুরি: ${monthLabelBn} মাসের পেমেন্ট (${deadlineBn}) বকেয়া রয়েছে!`;
    headingEn = `Urgent: ${monthLabelEn} payment (due ${deadlineEn}) is overdue!`;
  }

  return {
    shouldShow,
    isRootAdminAccount,
    isPaidForCurrentMonth,
    isInActiveTrial,
    isUrgent,
    isOverdue,
    todayDateStr,
    currentYYYYMM,
    dhakaDay,
    daysUntil15th,
    deadlineDateStr,
    deadlineBn,
    deadlineEn,
    monthLabelBn,
    monthLabelEn,
    titleBn: customTitleBn,
    headingBn,
    headingEn,
    messageBn: customMessageBn,
    messageEn: 'Monthly payment deadline is the 15th. Unpaid accounts will be automatically deactivated on the 16th.',
    packageName,
    packageRate,
    subscriptionType,
    paidMonths,
    manualActivationMonth,
    suggestedMonths: computeMonthlyBillingMonths(paidMonths, 1, currentYYYYMM),
  };
}
