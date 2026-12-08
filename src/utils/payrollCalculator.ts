import {
  Language,
  PayrollSettings,
  PayrollWorkingDaysBasis,
  TeacherPayrollAdjustment,
} from '../types';

export interface PayrollAttendanceBreakdown {
  presentDays: number;
  lateDays: number;
  leaveDays: number;
  absentDays: number;
  halfDays: number;
  holidayDays: number;
  recordedDays: number;
  unpunchedWorkingDays: number;
  calendarDays: number;
  workingDaysExcludingFriday: number;
  basisDays: number;
  latePenaltyDays: number;
}

export interface PayrollLedgerTransaction {
  id: string;
  amount: number;
  description: string;
  transaction_date: string;
  category?: string;
}

export interface TeacherPayrollRow {
  teacherId: string;
  teacherName: string;
  designation: string;
  phone: string;
  photoUrl?: string;
  joinDate?: string;
  leaveDate?: string;
  teacherCode?: string;
  month: string;
  basicSalary: number;
  perDayRate: number;
  attendance: PayrollAttendanceBreakdown;
  autoAttendanceDeduction: number;
  attendanceDeduction: number;
  hasAttendanceDeductionOverride: boolean;
  advanceDeduction: number;
  bonusAmount: number;
  otherDeduction: number;
  notes: string;
  netPayable: number;
  alreadyPaid: number;
  remainingDue: number;
  status: 'paid' | 'partial' | 'unpaid';
  transactions: PayrollLedgerTransaction[];
}

export interface PayrollTotalsSummary {
  teacherCount: number;
  totalBasicSalary: number;
  totalAttendanceDeduction: number;
  totalAdvanceDeduction: number;
  totalOtherDeduction: number;
  totalDeductions: number;
  totalBonus: number;
  totalNetPayable: number;
  totalPaid: number;
  totalDue: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
}

export const DEFAULT_PAYROLL_SETTINGS: PayrollSettings = {
  working_days_basis: 'fixed_30',
  deduct_for_absent: false,
  late_grace_count: 0,
  late_cutoff_time: '08:30',
};

export function parseConfigJson(rawConfig: any): Record<string, any> {
  if (!rawConfig) return {};
  if (typeof rawConfig === 'string') {
    try {
      const parsed = JSON.parse(rawConfig);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof rawConfig === 'object' ? rawConfig : {};
}

export function getEffectivePayrollSettings(rawConfig: any): PayrollSettings {
  const cfg = parseConfigJson(rawConfig);
  const saved = cfg.payroll_settings || {};
  const validBases: PayrollWorkingDaysBasis[] = [
    'calendar_days',
    'working_days_excluding_friday',
    'fixed_30',
  ];
  const basis: PayrollWorkingDaysBasis = validBases.includes(saved.working_days_basis)
    ? saved.working_days_basis
    : 'fixed_30';

  const deductForAbsent =
    typeof saved.deduct_for_absent === 'boolean'
      ? saved.deduct_for_absent
      : Boolean(cfg.features?.teacher_attendance_deduction);

  const rawGrace = Number(saved.late_grace_count ?? 0);
  const lateGraceCount = Number.isFinite(rawGrace) && rawGrace > 0 ? Math.floor(rawGrace) : 0;

  const lateCutoffTime =
    typeof saved.late_cutoff_time === 'string' && /^\d{2}:\d{2}$/.test(saved.late_cutoff_time)
      ? saved.late_cutoff_time
      : cfg.attendance_settings?.teacher_start_time || '08:30';

  return {
    working_days_basis: basis,
    deduct_for_absent: deductForAbsent,
    late_grace_count: lateGraceCount,
    late_cutoff_time: lateCutoffTime,
  };
}

export function normalizeTeacherAttendanceStatus(
  rawValue: any
): 'present' | 'late' | 'absent' | 'leave' | 'half_day' | 'holiday' | null {
  if (!rawValue) return null;
  const rawStatus =
    typeof rawValue === 'string'
      ? rawValue
      : typeof rawValue === 'object'
        ? rawValue.status
        : null;
  if (!rawStatus || typeof rawStatus !== 'string') return null;

  const s = rawStatus.trim().toLowerCase();
  if (s === 'present' || s === 'p') return 'present';
  if (s === 'late' || s === 'l') return 'late';
  if (s === 'absent' || s === 'a') return 'absent';
  if (s === 'leave' || s === 'lv') return 'leave';
  if (s === 'half_day' || s === 'halfday' || s === 'half') return 'half_day';
  if (s === 'holiday' || s === 'h') return 'holiday';
  return null;
}

export function getMonthCalendarMetrics(monthStr: string): {
  year: number;
  month: number;
  calendarDays: number;
  workingDaysExcludingFriday: number;
} {
  const parts = String(monthStr || '').split('-').map(Number);
  const now = new Date();
  const year = parts[0] && parts[0] > 1900 ? parts[0] : now.getFullYear();
  const month = parts[1] && parts[1] >= 1 && parts[1] <= 12 ? parts[1] : now.getMonth() + 1;

  const calendarDays = new Date(year, month, 0).getDate();
  let workingDaysExcludingFriday = 0;
  for (let d = 1; d <= calendarDays; d++) {
    const dayOfWeek = new Date(year, month - 1, d).getDay();
    if (dayOfWeek !== 5) {
      workingDaysExcludingFriday++;
    }
  }
  return { year, month, calendarDays, workingDaysExcludingFriday };
}

export function getBasisDays(monthStr: string, basis: PayrollWorkingDaysBasis): number {
  if (basis === 'fixed_30') return 30;
  const metrics = getMonthCalendarMetrics(monthStr);
  if (basis === 'working_days_excluding_friday') {
    return Math.max(1, metrics.workingDaysExcludingFriday);
  }
  return Math.max(1, metrics.calendarDays);
}

export function extractTeacherIdFromLedgerDescription(description: string): string | null {
  if (!description) return null;
  const idMatch = description.match(/\[ID:([^\]]+)\]/);
  if (idMatch && idMatch[1]) return idMatch[1].trim();
  const parenMatch = description.match(/\(([^)]+)\)$/);
  if (parenMatch && parenMatch[1]) return parenMatch[1].trim();
  return null;
}

export function extractSalaryMonthFromLedgerDescription(description: string): string | null {
  if (!description) return null;
  const match = description.match(/Salary paid for (\d{4}-\d{2})/i);
  return match && match[1] ? match[1] : null;
}

export function buildSalaryLedgerDescription(
  monthStr: string,
  teacherName: string,
  teacherId: string,
  note?: string
): string {
  const cleanNote = note ? ` — ${note.trim()}` : '';
  return `Salary paid for ${monthStr} to ${teacherName} [ID:${teacherId}]${cleanNote}`;
}

export function isTeacherEligibleForMonth(
  teacher: { join_date?: string | null; leave_date?: string | null; is_active?: boolean; permissions?: any },
  monthStr: string,
  hasExistingPayments = false
): boolean {
  if (hasExistingPayments) return true;

  const [selectedYear, selectedMonth] = String(monthStr || '').split('-').map(Number);
  if (!selectedYear || !selectedMonth) return true;

  let perms: any = teacher.permissions || {};
  if (typeof perms === 'string') {
    try {
      perms = JSON.parse(perms);
    } catch {
      perms = {};
    }
  }

  const joinDate = teacher.join_date || perms?.join_date || null;
  const leaveDate = teacher.leave_date || perms?.leave_date || null;

  if (joinDate) {
    const [joinYear, joinMonth] = String(joinDate).split('-').map(Number);
    if (joinYear && joinMonth) {
      const isJoined =
        selectedYear > joinYear || (selectedYear === joinYear && selectedMonth >= joinMonth);
      if (!isJoined) return false;
    }
  }

  if (leaveDate) {
    const [leaveYear, leaveMonth] = String(leaveDate).split('-').map(Number);
    if (leaveYear && leaveMonth) {
      const isLeft =
        selectedYear > leaveYear || (selectedYear === leaveYear && selectedMonth > leaveMonth);
      if (isLeft) return false;
    }
  }

  if (teacher.is_active === false && !leaveDate) {
    return false;
  }

  return true;
}

export function calculateTeacherMonthlyPayroll(params: {
  teacher: any;
  monthStr: string;
  attendanceMap: Record<string, Record<string, any>>;
  settings: PayrollSettings;
  adjustment?: TeacherPayrollAdjustment | null;
  ledgerTransactions?: PayrollLedgerTransaction[];
}): TeacherPayrollRow {
  const { teacher, monthStr, attendanceMap, settings, adjustment, ledgerTransactions = [] } = params;

  let perms: any = teacher.permissions || {};
  if (typeof perms === 'string') {
    try {
      perms = JSON.parse(perms);
    } catch {
      perms = {};
    }
  }

  const teacherId = String(teacher.id);
  const teacherName = teacher.teacher_name || teacher.name || 'Teacher';
  const designation = teacher.designation || '';
  const phone = teacher.mobile || teacher.phone || '';
  const photoUrl = teacher.photo_url || undefined;
  const joinDate = teacher.join_date || perms?.join_date || undefined;
  const leaveDate = teacher.leave_date || perms?.leave_date || undefined;
  const teacherCode = teacher.teacher_id_number || teacher.biometric_id || undefined;

  const rawBasic = Number(teacher.basic_salary ?? teacher.monthly_salary ?? 0);
  const basicSalary = Number.isFinite(rawBasic) && rawBasic > 0 ? Math.round(rawBasic) : 0;

  const metrics = getMonthCalendarMetrics(monthStr);
  const basisDays = getBasisDays(monthStr, settings.working_days_basis);
  const perDayRate = basisDays > 0 ? basicSalary / basisDays : 0;

  // Compute attendance breakdown for monthStr
  let presentDays = 0;
  let lateDays = 0;
  let leaveDays = 0;
  let absentDays = 0;
  let halfDays = 0;
  let holidayDays = 0;

  const prefix = `${monthStr}-`;
  const recordedDateSet = new Set<string>();

  if (attendanceMap && typeof attendanceMap === 'object') {
    Object.keys(attendanceMap).forEach((dateStr) => {
      if (!dateStr.startsWith(prefix)) return;
      const dayRecord = attendanceMap[dateStr];
      if (!dayRecord || typeof dayRecord !== 'object') return;
      const status = normalizeTeacherAttendanceStatus(dayRecord[teacherId]);
      if (!status) return;
      recordedDateSet.add(dateStr);
      if (status === 'present') presentDays++;
      else if (status === 'late') lateDays++;
      else if (status === 'leave') leaveDays++;
      else if (status === 'absent') absentDays++;
      else if (status === 'half_day') halfDays++;
      else if (status === 'holiday') holidayDays++;
    });
  }

  // Count elapsed non-Friday days in the month that have no attendance entry at all (informational)
  const today = new Date();
  const isCurrentMonth =
    today.getFullYear() === metrics.year && today.getMonth() + 1 === metrics.month;
  const isFutureMonth =
    metrics.year > today.getFullYear() ||
    (metrics.year === today.getFullYear() && metrics.month > today.getMonth() + 1);
  const maxDayToCheck = isFutureMonth
    ? 0
    : isCurrentMonth
      ? today.getDate()
      : metrics.calendarDays;

  let unpunchedWorkingDays = 0;
  for (let d = 1; d <= maxDayToCheck; d++) {
    const dayOfWeek = new Date(metrics.year, metrics.month - 1, d).getDay();
    if (dayOfWeek === 5) continue; // skip Friday
    const dateKey = `${monthStr}-${String(d).padStart(2, '0')}`;
    if (!recordedDateSet.has(dateKey)) {
      // Also check if the day itself was marked holiday for other teachers
      const dayObj = attendanceMap?.[dateKey];
      const isWholeDayHoliday =
        dayObj &&
        typeof dayObj === 'object' &&
        Object.values(dayObj).some((v) => normalizeTeacherAttendanceStatus(v) === 'holiday');
      if (!isWholeDayHoliday) {
        unpunchedWorkingDays++;
      }
    }
  }

  const latePenaltyDays =
    settings.deduct_for_absent && settings.late_grace_count > 0
      ? Math.floor(lateDays / settings.late_grace_count)
      : 0;

  const effectivePenaltyDays = settings.deduct_for_absent
    ? absentDays + latePenaltyDays + halfDays * 0.5
    : 0;

  const autoAttendanceDeduction =
    settings.deduct_for_absent && basicSalary > 0 && effectivePenaltyDays > 0
      ? Math.min(basicSalary, Math.round(perDayRate * effectivePenaltyDays))
      : 0;

  const rawOverride = adjustment?.attendance_deduction_override;
  const hasAttendanceDeductionOverride =
    rawOverride !== null &&
    rawOverride !== undefined &&
    rawOverride !== ('' as any) &&
    Number.isFinite(Number(rawOverride));

  const attendanceDeduction = hasAttendanceDeductionOverride
    ? Math.max(0, Math.round(Number(rawOverride)))
    : autoAttendanceDeduction;

  const advanceDeduction = Math.max(0, Math.round(Number(adjustment?.advance_deduction || 0) || 0));
  const bonusAmount = Math.max(0, Math.round(Number(adjustment?.bonus_amount || 0) || 0));
  const otherDeduction = Math.max(0, Math.round(Number(adjustment?.other_deduction || 0) || 0));
  const notes = typeof adjustment?.notes === 'string' ? adjustment.notes : '';

  const netPayable = Math.max(
    0,
    basicSalary - attendanceDeduction - advanceDeduction - otherDeduction + bonusAmount
  );

  const alreadyPaid = Math.round(
    ledgerTransactions.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0)
  );
  const remainingDue = Math.max(0, netPayable - alreadyPaid);

  let status: 'paid' | 'partial' | 'unpaid' = 'unpaid';
  if (netPayable > 0) {
    if (alreadyPaid >= netPayable) status = 'paid';
    else if (alreadyPaid > 0) status = 'partial';
  } else if (alreadyPaid > 0) {
    status = 'paid';
  }

  return {
    teacherId,
    teacherName,
    designation,
    phone,
    photoUrl,
    joinDate,
    leaveDate,
    teacherCode,
    month: monthStr,
    basicSalary,
    perDayRate,
    attendance: {
      presentDays,
      lateDays,
      leaveDays,
      absentDays,
      halfDays,
      holidayDays,
      recordedDays: recordedDateSet.size,
      unpunchedWorkingDays,
      calendarDays: metrics.calendarDays,
      workingDaysExcludingFriday: metrics.workingDaysExcludingFriday,
      basisDays,
      latePenaltyDays,
    },
    autoAttendanceDeduction,
    attendanceDeduction,
    hasAttendanceDeductionOverride,
    advanceDeduction,
    bonusAmount,
    otherDeduction,
    notes,
    netPayable,
    alreadyPaid,
    remainingDue,
    status,
    transactions: [...ledgerTransactions].sort((a, b) =>
      String(b.transaction_date || '').localeCompare(String(a.transaction_date || ''))
    ),
  };
}

export function summarizePayrollRows(rows: TeacherPayrollRow[]): PayrollTotalsSummary {
  return rows.reduce<PayrollTotalsSummary>(
    (acc, row) => {
      acc.teacherCount += 1;
      acc.totalBasicSalary += row.basicSalary;
      acc.totalAttendanceDeduction += row.attendanceDeduction;
      acc.totalAdvanceDeduction += row.advanceDeduction;
      acc.totalOtherDeduction += row.otherDeduction;
      acc.totalDeductions +=
        row.attendanceDeduction + row.advanceDeduction + row.otherDeduction;
      acc.totalBonus += row.bonusAmount;
      acc.totalNetPayable += row.netPayable;
      acc.totalPaid += row.alreadyPaid;
      acc.totalDue += row.remainingDue;
      if (row.status === 'paid') acc.paidCount += 1;
      else if (row.status === 'partial') acc.partialCount += 1;
      else acc.unpaidCount += 1;
      return acc;
    },
    {
      teacherCount: 0,
      totalBasicSalary: 0,
      totalAttendanceDeduction: 0,
      totalAdvanceDeduction: 0,
      totalOtherDeduction: 0,
      totalDeductions: 0,
      totalBonus: 0,
      totalNetPayable: 0,
      totalPaid: 0,
      totalDue: 0,
      paidCount: 0,
      partialCount: 0,
      unpaidCount: 0,
    }
  );
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function toLocaleDigits(value: string | number, lang: Language): string {
  const str = String(value ?? '');
  if (lang !== 'bn') return str;
  return str.replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export function formatMoney(amount: number, lang: Language): string {
  const rounded = Math.round(Number(amount) || 0);
  const formatted = rounded.toLocaleString('en-IN');
  return toLocaleDigits(formatted, lang);
}

const BN_MONTHS = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];

const EN_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatPayrollMonth(monthStr: string, lang: Language): string {
  if (!monthStr) return '';
  const parts = monthStr.split('-');
  if (parts.length < 2) return toLocaleDigits(monthStr, lang);
  const year = parts[0];
  const mIdx = parseInt(parts[1], 10) - 1;
  const monthName =
    mIdx >= 0 && mIdx < 12 ? (lang === 'bn' ? BN_MONTHS[mIdx] : EN_MONTHS[mIdx]) : parts[1];
  return `${monthName} ${toLocaleDigits(year, lang)}`;
}

export function getWorkingDaysBasisLabel(
  basis: PayrollWorkingDaysBasis,
  lang: Language
): string {
  if (basis === 'calendar_days') {
    return lang === 'bn' ? 'মাসের মোট দিন (২৮–৩১ দিন)' : 'Calendar Days (28–31)';
  }
  if (basis === 'working_days_excluding_friday') {
    return lang === 'bn' ? 'শুক্রবার বাদে কর্মদিবস' : 'Working Days (Excl. Friday)';
  }
  return lang === 'bn' ? 'নির্দিষ্ট ৩০ দিন' : 'Fixed 30 Days';
}
