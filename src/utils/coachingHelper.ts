import { Institution, Language, Student } from 'types';
import { supabase } from 'supabase';

export const COACHING_WEEK_DAYS_BN = ['শনি', 'রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র'] as const;

export const COACHING_DURATION_PRESETS = [1, 2, 3, 6, 12] as const;

export const isCoachingInstitution = (madrasah?: Pick<Institution, 'institution_type'> | null): boolean =>
  madrasah?.institution_type === 'choching';

const BN_DIGIT_MAP: Record<string, string> = {
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
  '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
};

const EN_TO_BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export const toEnglishDigits = (val: string | number | null | undefined): string => {
  if (val === null || val === undefined) return '';
  return String(val).replace(/[০-৯]/g, (m) => BN_DIGIT_MAP[m] ?? m);
};

export const toBengaliDigits = (val: string | number | null | undefined): string => {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\d/g, (d) => EN_TO_BN_DIGITS[Number(d)] ?? d);
};

export const formatMoney = (amount: number, lang: Language): string => {
  const safe = Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
  const formatted = safe.toLocaleString('en-US');
  return lang === 'bn' ? `৳${toBengaliDigits(formatted)}` : `৳${formatted}`;
};

export const parseNumericInput = (val: string | number | null | undefined): number | null => {
  const cleaned = toEnglishDigits(val).replace(/[^\d.]/g, '').trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

export const parseIntInput = (val: string | number | null | undefined): number | null => {
  const cleaned = toEnglishDigits(val).replace(/[^\d]/g, '').trim();
  if (!cleaned) return null;
  const parsed = parseInt(cleaned, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

export const getTodayIsoDate = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const addMonthsToIsoDate = (dateStr: string, months: number): string => {
  const baseMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  const base = baseMatch
    ? new Date(Number(baseMatch[1]), Number(baseMatch[2]) - 1, Number(baseMatch[3]))
    : new Date();
  if (Number.isNaN(base.getTime())) return getTodayIsoDate();

  const targetDay = base.getDate();
  const result = new Date(base.getFullYear(), base.getMonth() + months, 1);
  const lastDayOfTargetMonth = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(targetDay, lastDayOfTargetMonth));

  const y = result.getFullYear();
  const m = String(result.getMonth() + 1).padStart(2, '0');
  const d = String(result.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const formatShortCoachingDate = (dateStr: string | null | undefined, lang: Language): string => {
  if (!dateStr) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr).trim());
  if (!match) return String(dateStr);
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  const monthsBn = ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'];
  const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = dt.getDate();
  const monthIdx = dt.getMonth();
  return lang === 'bn'
    ? `${toBengaliDigits(day)} ${monthsBn[monthIdx]}`
    : `${String(day).padStart(2, '0')} ${monthsEn[monthIdx]}`;
};

export const formatFullCoachingDate = (dateStr: string | null | undefined, lang: Language): string => {
  if (!dateStr) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr).trim());
  if (!match) return String(dateStr);
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  const monthsBn = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = dt.getDate();
  const monthIdx = dt.getMonth();
  const year = dt.getFullYear();
  return lang === 'bn'
    ? `${toBengaliDigits(day)} ${monthsBn[monthIdx]} ${toBengaliDigits(year)}`
    : `${String(day).padStart(2, '0')} ${monthsEn[monthIdx]} ${year}`;
};

export const daysFromToday = (dateStr: string | null | undefined): number | null => {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr).trim());
  if (!match) return null;
  const target = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
};

export const getCoursePackageAmounts = (student: Pick<Student, 'billing_mode' | 'course_fee_total' | 'course_fee_paid'>) => {
  const total = Math.max(0, Number(student.course_fee_total || 0));
  const paid = Math.max(0, Number(student.course_fee_paid || 0));
  const due = Math.max(0, Math.round((total - paid) * 100) / 100);
  return { total, paid, due };
};

export const getCoachingAlertState = (
  student: Pick<Student, 'billing_mode' | 'course_end_date' | 'next_due_date' | 'course_fee_total' | 'course_fee_paid'>,
  todayStr: string = getTodayIsoDate()
) => {
  const { total, paid, due } = getCoursePackageAmounts(student);
  const isCoursePackage = student.billing_mode === 'course_package';
  const hasPackageDue = isCoursePackage && total > 0 && paid < total;
  const isExpired = Boolean(student.course_end_date && student.course_end_date <= todayStr);
  const isDueDatePassed = Boolean(
    student.next_due_date &&
    student.next_due_date <= todayStr &&
    (isCoursePackage ? due > 0 : true)
  );
  const isOverdue = isExpired || isDueDatePassed;

  const endDays = daysFromToday(student.course_end_date);
  const dueDays = daysFromToday(student.next_due_date);
  const isUpcomingExpiry = endDays !== null && endDays > 0 && endDays <= 7;
  const isUpcomingDue = dueDays !== null && dueDays > 0 && dueDays <= 7 && (isCoursePackage ? due > 0 : true);
  const isUpcoming7Days = !isOverdue && (isUpcomingExpiry || isUpcomingDue);

  return {
    total,
    paid,
    due,
    isCoursePackage,
    hasPackageDue,
    isExpired,
    isDueDatePassed,
    isOverdue,
    isUpcoming7Days,
    endDays,
    dueDays,
  };
};

export const toggleBatchDayToken = (current: string, day: string): string => {
  const parts = current
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const idx = parts.indexOf(day);
  if (idx >= 0) {
    parts.splice(idx, 1);
  } else {
    parts.push(day);
  }
  return parts.join(', ');
};

export const buildCoachingReminderMessage = (params: {
  institutionName?: string;
  studentName: string;
  batchName?: string;
  dueAmount: number;
  courseEndDate?: string | null;
  nextDueDate?: string | null;
  isExpired?: boolean;
  isCoursePackage?: boolean;
  lang?: Language;
}): string => {
  const { institutionName, studentName, batchName, dueAmount, courseEndDate, nextDueDate, isExpired, isCoursePackage, lang = 'bn' } = params;
  const inst = institutionName || (lang === 'bn' ? 'কোচিং সেন্টার' : 'Coaching Center');
  const dueLabel = formatMoney(dueAmount, lang);
  const expiryStr = courseEndDate ? formatFullCoachingDate(courseEndDate, lang) : '';
  const dueStr = nextDueDate ? formatFullCoachingDate(nextDueDate, lang) : '';

  if (lang === 'en') {
    const parts = [`Assalamu Alaikum. Reminder from ${inst} for ${studentName}${batchName ? ` (${batchName})` : ''}:`];
    if (isCoursePackage && dueAmount > 0) parts.push(`Remaining course fee due: ${dueLabel}.`);
    if (isExpired && expiryStr) parts.push(`Course expiry date (${expiryStr}) has passed.`);
    else if (dueStr) parts.push(`Next payment/installment date: ${dueStr}.`);
    else if (expiryStr) parts.push(`Course end date: ${expiryStr}.`);
    parts.push('Please clear the payment at your earliest convenience. Thank you.');
    return parts.join(' ');
  }

  const parts = [`আসসালামু আলাইকুম। ${inst} থেকে ${studentName}${batchName ? ` (${batchName})` : ''}-এর রিমাইন্ডার:`];
  if (isCoursePackage && dueAmount > 0) parts.push(`কোর্স ফি বকেয়া: ${dueLabel}।`);
  if (isExpired && expiryStr) parts.push(`কোর্সের মেয়াদ (${expiryStr}) শেষ হয়েছে।`);
  else if (dueStr) parts.push(`পরবর্তী কিস্তি/পেমেন্টের তারিখ: ${dueStr}।`);
  else if (expiryStr) parts.push(`কোর্সের মেয়াদ শেষের তারিখ: ${expiryStr}।`);
  parts.push('দ্রুত পরিশোধের অনুরোধ করা হলো। ধন্যবাদ।');
  return parts.join(' ');
};

/**
 * Fetches active student IDs enrolled in a coaching batch via `student_extra_batches`.
 */
export const fetchBatchStudentIdsWithExtras = async (
  institutionId: string,
  classId: string
): Promise<string[]> => {
  if (!institutionId || !classId) return [];
  try {
    const { data, error } = await supabase
      .from('student_extra_batches')
      .select('student_id')
      .eq('institution_id', institutionId)
      .eq('class_id', classId)
      .eq('is_active', true);
    if (error || !data) {
      if (error) console.warn('[Coaching] fetchBatchStudentIdsWithExtras warning:', error.message);
      return [];
    }
    return Array.from(new Set(data.map((r: any) => String(r.student_id)).filter(Boolean)));
  } catch (err) {
    console.warn('[Coaching] fetchBatchStudentIdsWithExtras failed:', err);
    return [];
  }
};

/**
 * Fetches active extra batch class IDs for a single student.
 */
export const fetchStudentExtraBatchIds = async (
  institutionId: string,
  studentId: string
): Promise<string[]> => {
  if (!institutionId || !studentId) return [];
  try {
    const { data, error } = await supabase
      .from('student_extra_batches')
      .select('class_id')
      .eq('institution_id', institutionId)
      .eq('student_id', studentId)
      .eq('is_active', true);
    if (error || !data) return [];
    return Array.from(new Set(data.map((r: any) => String(r.class_id)).filter(Boolean)));
  } catch {
    return [];
  }
};

/**
 * Fetches a map of student_id -> array of active extra batch class_ids for multiple students.
 */
export const fetchExtraBatchesByStudentIds = async (
  institutionId: string,
  studentIds: string[]
): Promise<Record<string, string[]>> => {
  const map: Record<string, string[]> = {};
  const uniqueIds = Array.from(new Set(studentIds.filter(Boolean)));
  if (!institutionId || uniqueIds.length === 0) return map;
  try {
    const { data, error } = await supabase
      .from('student_extra_batches')
      .select('student_id, class_id')
      .eq('institution_id', institutionId)
      .in('student_id', uniqueIds)
      .eq('is_active', true);
    if (error || !data) return map;
    data.forEach((row: any) => {
      const sid = String(row.student_id || '');
      const cid = String(row.class_id || '');
      if (!sid || !cid) return;
      if (!map[sid]) map[sid] = [];
      if (!map[sid].includes(cid)) map[sid].push(cid);
    });
    return map;
  } catch {
    return map;
  }
};
