import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  Settings,
  Download,
  FileText,
  CreditCard,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Search,
  SlidersHorizontal,
  X,
  Save,
  RefreshCw,
  User,
  History,
  Check,
  Wallet,
  TrendingDown,
  Gift,
  Users,
  Clock,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { supabase, getAuthHeaders } from '../../supabase';
import {
  Institution,
  Language,
  PayrollSettings,
  PayrollWorkingDaysBasis,
  TeacherPayrollAdjustment,
  UserRole,
} from '../../types';
import { requestManager } from '../../services/RequestManager';
import { getTodayDateString, getTodayMonthString } from '../../utils/calendarUtils';
import {
  DEFAULT_PAYROLL_SETTINGS,
  PayrollLedgerTransaction,
  TeacherPayrollRow,
  buildSalaryLedgerDescription,
  calculateTeacherMonthlyPayroll,
  extractTeacherIdFromLedgerDescription,
  formatMoney,
  formatPayrollMonth,
  getEffectivePayrollSettings,
  getWorkingDaysBasisLabel,
  isTeacherEligibleForMonth,
  parseConfigJson,
  summarizePayrollRows,
  toLocaleDigits,
} from '../../utils/payrollCalculator';
import {
  generateMonthlyPayrollSheetPDF,
  generateTeacherPayslipPDF,
} from '../../utils/pdfGenerator';
import { isCoachingInstitution } from '../../utils/coachingHelper';
import { TeacherLectureLogPanel } from '../coaching/TeacherLectureLogPanel';

interface TeacherPayrollManagerProps {
  madrasah: Institution | null;
  lang: Language;
  role?: UserRole | string;
  triggerRefresh?: () => void;
  refreshKey?: number;
  readOnly?: boolean;
}

const normalizeNumericInput = (val: string): string => {
  const bnMap: Record<string, string> = {
    '০': '0',
    '১': '1',
    '২': '2',
    '৩': '3',
    '৪': '4',
    '৫': '5',
    '৬': '6',
    '৭': '7',
    '৮': '8',
    '৯': '9',
  };
  return val
    .replace(/[০-৯]/g, (d) => bnMap[d] ?? d)
    .replace(/[^0-9]/g, '');
};

export const TeacherPayrollManager: React.FC<TeacherPayrollManagerProps> = ({
  madrasah,
  lang,
  role,
  triggerRefresh,
  refreshKey = 0,
  readOnly = false,
}) => {
  const isBn = lang === 'bn';
  const isDark = madrasah?.theme === 'dark';
  const isCoaching = isCoachingInstitution(madrasah);

  const [payrollSubTab, setPayrollSubTab] = useState<'monthly' | 'lecture'>('monthly');

  const canConfigureRules =
    !readOnly && (role === 'madrasah_admin' || role === 'super_admin' || role === 'manager');

  const [selectedMonth, setSelectedMonth] = useState<string>(() => getTodayMonthString());
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'due' | 'paid'>('all');

  const [loading, setLoading] = useState(true);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [liveConfig, setLiveConfig] = useState<Record<string, any>>(() =>
    parseConfigJson(madrasah?.config_json)
  );
  const [ledgerMap, setLedgerMap] = useState<Record<string, PayrollLedgerTransaction[]>>({});
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Record<string, boolean>>({});

  // Toast feedback
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Rules Settings Modal
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [rulesDraft, setRulesDraft] = useState<PayrollSettings>(DEFAULT_PAYROLL_SETTINGS);
  const [savingRules, setSavingRules] = useState(false);

  // Per-Teacher Adjustment Modal
  const [adjustModalRow, setAdjustModalRow] = useState<TeacherPayrollRow | null>(null);
  const [adjustDraft, setAdjustDraft] = useState<{
    advance_deduction: string;
    bonus_amount: string;
    other_deduction: string;
    attendance_deduction_override: string;
    useAutoAttendanceDeduction: boolean;
    notes: string;
  }>({
    advance_deduction: '',
    bonus_amount: '',
    other_deduction: '',
    attendance_deduction_override: '',
    useAutoAttendanceDeduction: true,
    notes: '',
  });
  const [savingAdjust, setSavingAdjust] = useState(false);

  // Single Teacher Payment Modal
  const [payModalRow, setPayModalRow] = useState<TeacherPayrollRow | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(() => getTodayDateString());
  const [payNote, setPayNote] = useState('');
  const [payingTeacherId, setPayingTeacherId] = useState<string | null>(null);

  // Bulk Pay Modal
  const [showBulkPayModal, setShowBulkPayModal] = useState(false);
  const [bulkPayDate, setBulkPayDate] = useState(() => getTodayDateString());
  const [isBulkPaying, setIsBulkPaying] = useState(false);

  // PDF generation states
  const [generatingSheetPdf, setGeneratingSheetPdf] = useState(false);
  const [generatingPayslipId, setGeneratingPayslipId] = useState<string | null>(null);

  const showNotice = useCallback((type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  const fetchPayrollData = useCallback(async () => {
    if (!madrasah?.id) return;
    setLoading(true);
    try {
      const [instRes, teachersRes, ledgerRes] = await Promise.all([
        supabase
          .from('institutions')
          .select('config_json')
          .eq('id', madrasah.id)
          .maybeSingle(),
        supabase
          .from('teachers')
          .select('*')
          .eq('institution_id', madrasah.id)
          .order('teacher_name', { ascending: true }),
        supabase
          .from('ledger')
          .select('id, amount, description, transaction_date, category')
          .eq('institution_id', madrasah.id)
          .eq('type', 'expense')
          .ilike('description', `%Salary paid for ${selectedMonth}%`)
          .order('transaction_date', { ascending: false }),
      ]);

      let instConfigRaw: any = instRes.data?.config_json ?? null;
      if (instRes.error || !instRes.data) {
        try {
          const authHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });
          if (authHeaders.Authorization) {
            const cfgRes = await fetch('/api/branches', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({
                action: 'get-public-site-config',
                institutionId: madrasah.id,
              }),
            });
            if (cfgRes.ok) {
              const cfgJson = await cfgRes.json().catch(() => ({}));
              if (cfgJson?.config_json !== undefined) {
                instConfigRaw = cfgJson.config_json;
              }
            }
          }
        } catch (cfgFallbackErr) {
          console.warn('[Payroll] Branches config fetch fallback warning:', cfgFallbackErr);
        }
      }
      let rawTeachers: any[] = teachersRes.data || [];
      let teacherFallbackOk = false;
      if (teachersRes.error || rawTeachers.length === 0) {
        try {
          const tRes = await fetch(`/api/teachers/list?institute_id=${encodeURIComponent(madrasah.id)}&t=${Date.now()}`);
          if (tRes.ok) {
            const tJson = await tRes.json().catch(() => ({}));
            if (Array.isArray(tJson.teachers)) {
              rawTeachers = tJson.teachers;
              teacherFallbackOk = true;
            }
          }
        } catch (tErr) {
          console.warn('[Payroll] Teachers API fallback warning:', tErr);
        }
        if (teachersRes.error && !teacherFallbackOk) {
          throw teachersRes.error;
        }
      }
      if (ledgerRes.error) throw ledgerRes.error;

      const parsedCfg = parseConfigJson(instConfigRaw ?? madrasah.config_json);
      setLiveConfig(parsedCfg);

      const sortedTeachers = [...rawTeachers].sort((a: any, b: any) => {
        const aPerms = parseConfigJson(a.permissions);
        const bPerms = parseConfigJson(b.permissions);
        const aOrder = Number(aPerms.sort_order ?? 0) || 0;
        const bOrder = Number(bPerms.sort_order ?? 0) || 0;
        if (aOrder !== bOrder) return aOrder - bOrder;
        return String(a.teacher_name || a.name || '').localeCompare(String(b.teacher_name || b.name || ''));
      });
      setTeachers(sortedTeachers);

      const groupedLedger: Record<string, PayrollLedgerTransaction[]> = {};
      (ledgerRes.data || []).forEach((item: any) => {
        const tid = extractTeacherIdFromLedgerDescription(item.description || '');
        if (!tid) return;
        if (!groupedLedger[tid]) groupedLedger[tid] = [];
        groupedLedger[tid].push({
          id: item.id,
          amount: Number(item.amount) || 0,
          description: item.description || '',
          transaction_date: item.transaction_date || '',
          category: item.category || '',
        });
      });
      setLedgerMap(groupedLedger);
    } catch (err: any) {
      console.error('[Payroll] Fetch failed:', err);
      showNotice(
        'error',
        isBn
          ? `বেতনের তথ্য লোড করা যায়নি: ${err?.message || 'অজানা ত্রুটি'}`
          : `Failed to load payroll data: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setLoading(false);
    }
  }, [madrasah?.id, madrasah?.config_json, selectedMonth, isBn, showNotice]);

  useEffect(() => {
    fetchPayrollData();
  }, [fetchPayrollData, refreshKey]);

  const payrollSettings = useMemo(() => getEffectivePayrollSettings(liveConfig), [liveConfig]);

  const attendanceMap = useMemo(() => {
    const baseDaily =
      liveConfig?.teacher_attendance && typeof liveConfig.teacher_attendance === 'object'
        ? liveConfig.teacher_attendance
        : {};
    const bySession =
      liveConfig?.teacher_attendance_by_session && typeof liveConfig.teacher_attendance_by_session === 'object'
        ? liveConfig.teacher_attendance_by_session
        : null;

    if (!bySession) return baseDaily;

    const merged: Record<string, Record<string, any>> = { ...baseDaily };
    Object.keys(bySession).forEach((dateStr) => {
      const daySessions = bySession[dateStr];
      if (!daySessions || typeof daySessions !== 'object') return;
      const existingDay =
        merged[dateStr] && typeof merged[dateStr] === 'object' ? { ...merged[dateStr] } : {};

      const teacherIds = new Set<string>();
      Object.keys(daySessions).forEach((sKey) => {
        const sMap = daySessions[sKey];
        if (sMap && typeof sMap === 'object') {
          Object.keys(sMap).forEach((tid) => teacherIds.add(tid));
        }
      });

      teacherIds.forEach((tid) => {
        if (existingDay[tid] !== undefined) return;
        const statuses: Array<{ status: string; raw: any }> = [];
        Object.keys(daySessions).forEach((sKey) => {
          const raw = daySessions[sKey]?.[tid];
          const st = typeof raw === 'string' ? raw : typeof raw === 'object' ? raw?.status : null;
          if (typeof st === 'string' && st) statuses.push({ status: st.toLowerCase(), raw });
        });
        if (statuses.length === 0) return;

        if (statuses.some((e) => e.status === 'present')) existingDay[tid] = 'present';
        else if (statuses.some((e) => e.status === 'late')) {
          const lateObj = statuses.find((e) => e.status === 'late')?.raw;
          existingDay[tid] = typeof lateObj === 'object' && lateObj !== null ? lateObj : 'late';
        } else if (statuses.some((e) => e.status === 'half_day')) existingDay[tid] = 'half_day';
        else if (statuses.every((e) => e.status === 'holiday')) existingDay[tid] = 'holiday';
        else if (statuses.every((e) => e.status === 'leave')) existingDay[tid] = 'leave';
        else if (statuses.every((e) => e.status === 'absent')) existingDay[tid] = 'absent';
        else if (statuses.some((e) => e.status === 'leave') && !statuses.some((e) => e.status === 'absent')) {
          existingDay[tid] = 'leave';
        } else existingDay[tid] = 'absent';
      });

      merged[dateStr] = existingDay;
    });

    return merged;
  }, [liveConfig]);

  const monthAdjustments = useMemo<Record<string, TeacherPayrollAdjustment>>(() => {
    const allAdj = liveConfig?.payroll_adjustments;
    if (!allAdj || typeof allAdj !== 'object') return {};
    const mAdj = allAdj[selectedMonth];
    return mAdj && typeof mAdj === 'object' ? mAdj : {};
  }, [liveConfig, selectedMonth]);

  const payrollRows = useMemo<TeacherPayrollRow[]>(() => {
    return teachers
      .filter((teacher) => {
        const hasPayments = (ledgerMap[String(teacher.id)] || []).length > 0;
        return isTeacherEligibleForMonth(teacher, selectedMonth, hasPayments);
      })
      .map((teacher) =>
        calculateTeacherMonthlyPayroll({
          teacher,
          monthStr: selectedMonth,
          attendanceMap,
          settings: payrollSettings,
          adjustment: monthAdjustments[String(teacher.id)] || null,
          ledgerTransactions: ledgerMap[String(teacher.id)] || [],
        })
      );
  }, [teachers, ledgerMap, selectedMonth, attendanceMap, payrollSettings, monthAdjustments]);

  const summary = useMemo(() => summarizePayrollRows(payrollRows), [payrollRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return payrollRows.filter((row) => {
      if (statusFilter === 'due' && row.remainingDue <= 0) return false;
      if (statusFilter === 'paid' && row.status !== 'paid') return false;
      if (!q) return true;
      return (
        row.teacherName.toLowerCase().includes(q) ||
        row.designation.toLowerCase().includes(q) ||
        row.phone.toLowerCase().includes(q)
      );
    });
  }, [payrollRows, searchQuery, statusFilter]);

  const dueRows = useMemo(
    () => payrollRows.filter((r) => r.remainingDue > 0),
    [payrollRows]
  );

  const openRulesModal = () => {
    setRulesDraft({ ...payrollSettings });
    setShowRulesModal(true);
  };

  const readLatestConfigSafely = async (): Promise<Record<string, any>> => {
    if (!madrasah?.id) return liveConfig;
    const { data: latestInst, error: fetchErr } = await supabase
      .from('institutions')
      .select('config_json')
      .eq('id', madrasah.id)
      .maybeSingle();

    if (!fetchErr && latestInst?.config_json !== undefined) {
      return parseConfigJson(latestInst.config_json);
    }

    const authHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });
    if (authHeaders.Authorization) {
      const res = await fetch('/api/branches', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'get-public-site-config',
          institutionId: madrasah.id,
        }),
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        if (json?.config_json !== undefined) {
          return parseConfigJson(json.config_json);
        }
      }
    }

    if (fetchErr) throw fetchErr;
    return liveConfig;
  };

  const persistInstitutionConfigSafely = async (updatedConfig: Record<string, any>) => {
    if (!madrasah?.id) return;
    const { data: updatedRow, error: updateErr } = await supabase
      .from('institutions')
      .update({ config_json: updatedConfig })
      .eq('id', madrasah.id)
      .select('id')
      .maybeSingle();

    if (!updateErr && updatedRow?.id) {
      return;
    }

    const authHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/branches', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'update-settings',
        institutionId: madrasah.id,
        config_json: updatedConfig,
      }),
    });
    const resJson = await res.json().catch(() => ({}));
    if (!res.ok || !resJson?.success) {
      throw new Error(resJson?.error || updateErr?.message || 'Failed to save institution settings');
    }
  };

  const handleSaveRules = async () => {
    if (readOnly || !madrasah?.id || !canConfigureRules) return;
    setSavingRules(true);
    try {
      // Fetch latest config_json first so concurrent biometric punches are never overwritten
      const latestCfg = await readLatestConfigSafely();
      const cleanGrace = Math.max(0, Math.floor(Number(rulesDraft.late_grace_count) || 0));
      const cleanCutoff =
        rulesDraft.late_cutoff_time && /^\d{2}:\d{2}$/.test(rulesDraft.late_cutoff_time)
          ? rulesDraft.late_cutoff_time
          : '08:30';

      const nextPayrollSettings: PayrollSettings = {
        working_days_basis: rulesDraft.working_days_basis,
        deduct_for_absent: Boolean(rulesDraft.deduct_for_absent),
        late_grace_count: cleanGrace,
        late_cutoff_time: cleanCutoff,
      };

      const updatedConfig = {
        ...latestCfg,
        payroll_settings: nextPayrollSettings,
        features: {
          ...(latestCfg.features || {}),
          teacher_attendance_deduction: nextPayrollSettings.deduct_for_absent,
        },
        attendance_settings: {
          ...(latestCfg.attendance_settings || {}),
          teacher_start_time: cleanCutoff,
        },
      };

      await persistInstitutionConfigSafely(updatedConfig);

      setLiveConfig(updatedConfig);
      requestManager.invalidatePattern(`institution:${madrasah.id}`);
      requestManager.invalidatePattern('dashboard_');
      triggerRefresh?.();
      setShowRulesModal(false);
      showNotice(
        'success',
        isBn ? 'বেতন নিয়মাবলি সফলভাবে সংরক্ষণ হয়েছে।' : 'Payroll rules saved successfully.'
      );
    } catch (err: any) {
      console.error('[Payroll] Save rules error:', err);
      showNotice(
        'error',
        isBn
          ? `নিয়ম সংরক্ষণ ব্যর্থ হয়েছে: ${err?.message || 'অজানা ত্রুটি'}`
          : `Failed to save payroll rules: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setSavingRules(false);
    }
  };

  const openAdjustModal = (row: TeacherPayrollRow) => {
    setAdjustModalRow(row);
    setAdjustDraft({
      advance_deduction: row.advanceDeduction ? String(row.advanceDeduction) : '',
      bonus_amount: row.bonusAmount ? String(row.bonusAmount) : '',
      other_deduction: row.otherDeduction ? String(row.otherDeduction) : '',
      attendance_deduction_override: row.hasAttendanceDeductionOverride
        ? String(row.attendanceDeduction)
        : String(row.autoAttendanceDeduction),
      useAutoAttendanceDeduction: !row.hasAttendanceDeductionOverride,
      notes: row.notes || '',
    });
  };

  const handleSaveAdjustment = async () => {
    if (readOnly || !madrasah?.id || !adjustModalRow) return;
    setSavingAdjust(true);
    try {
      const latestCfg = await readLatestConfigSafely();
      const prevAllAdj =
        latestCfg.payroll_adjustments && typeof latestCfg.payroll_adjustments === 'object'
          ? { ...latestCfg.payroll_adjustments }
          : {};
      const prevMonthAdj =
        prevAllAdj[selectedMonth] && typeof prevAllAdj[selectedMonth] === 'object'
          ? { ...prevAllAdj[selectedMonth] }
          : {};

      const nextAdj: TeacherPayrollAdjustment = {
        advance_deduction: Math.max(0, Number(adjustDraft.advance_deduction || 0) || 0),
        bonus_amount: Math.max(0, Number(adjustDraft.bonus_amount || 0) || 0),
        other_deduction: Math.max(0, Number(adjustDraft.other_deduction || 0) || 0),
        attendance_deduction_override: adjustDraft.useAutoAttendanceDeduction
          ? null
          : Math.max(0, Number(adjustDraft.attendance_deduction_override || 0) || 0),
        notes: adjustDraft.notes.trim(),
        updated_at: new Date().toISOString(),
      };

      prevMonthAdj[adjustModalRow.teacherId] = nextAdj;
      prevAllAdj[selectedMonth] = prevMonthAdj;

      const updatedConfig = {
        ...latestCfg,
        payroll_adjustments: prevAllAdj,
      };

      await persistInstitutionConfigSafely(updatedConfig);

      setLiveConfig(updatedConfig);
      requestManager.invalidatePattern(`institution:${madrasah.id}`);
      triggerRefresh?.();
      setAdjustModalRow(null);
      showNotice(
        'success',
        isBn
          ? `${adjustModalRow.teacherName}-এর মাসিক সমন্বয় সংরক্ষণ হয়েছে।`
          : `Monthly adjustment saved for ${adjustModalRow.teacherName}.`
      );
    } catch (err: any) {
      console.error('[Payroll] Save adjustment error:', err);
      showNotice(
        'error',
        isBn
          ? `সমন্বয় সংরক্ষণ ব্যর্থ: ${err?.message || 'অজানা ত্রুটি'}`
          : `Failed to save adjustment: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setSavingAdjust(false);
    }
  };

  const sendOptionalSalarySms = async (
    entries: Array<{ teacherId: string; teacherName: string; phone: string; amount: number }>
  ) => {
    if (!madrasah?.id || !liveConfig?.features?.teacher_salary_sms) return;
    try {
      const { smsApi } = await import('../../supabase');
      const templates = liveConfig?.features?.sms_templates || {};
      const template =
        templates.teacher_salary ||
        (isBn
          ? '{institution_name}\nআস-সালামু আলাইকুম, আপনার {month} মাসের বেতন বাবদ {amount} টাকা প্রদান করা হয়েছে।'
          : '{institution_name}\nAs-salamu Alaikum, {amount} BDT has been paid as your salary for {month}.');

      const monthText = formatPayrollMonth(selectedMonth, lang);
      for (const item of entries) {
        if (!item.phone) continue;
        const smsText = template
          .replace(/\{month\}/g, monthText)
          .replace(/\{amount\}/g, String(item.amount))
          .replace(/\{paid_amount\}/g, String(item.amount))
          .replace(/\{institution_name\}/g, madrasah.name || '')
          .replace(/\{institute_name\}/g, madrasah.name || '')
          .replace(/\{teacher_name\}/g, item.teacherName || '');
        await smsApi.sendBulk(
          madrasah.id,
          [{ id: item.teacherId, guardian_phone: item.phone, student_name: item.teacherName } as any],
          smsText
        );
      }
    } catch (smsErr) {
      console.warn('[Payroll] Optional salary SMS warning:', smsErr);
    }
  };

  const openPayModal = (row: TeacherPayrollRow) => {
    setPayModalRow(row);
    setPayAmount(row.remainingDue > 0 ? String(row.remainingDue) : '');
    setPayDate(getTodayDateString());
    setPayNote('');
  };

  const handleConfirmSinglePay = async () => {
    if (readOnly || !madrasah?.id || !payModalRow) return;
    const numericAmount = Math.round(Number(payAmount));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      showNotice(
        'error',
        isBn ? 'অনুগ্রহ করে সঠিক টাকার পরিমাণ লিখুন।' : 'Please enter a valid payment amount.'
      );
      return;
    }

    setPayingTeacherId(payModalRow.teacherId);
    try {
      const description = buildSalaryLedgerDescription(
        selectedMonth,
        payModalRow.teacherName,
        payModalRow.teacherId,
        payNote
      );

      const payload: Record<string, any> = {
        institution_id: madrasah.id,
        category: isBn ? 'শিক্ষক বেতন' : 'Teacher Salary',
        amount: numericAmount,
        type: 'expense',
        description,
        transaction_date: payDate || getTodayDateString(),
      };

      if (liveConfig?.active_academic_year_id) {
        payload.academic_year_id = liveConfig.active_academic_year_id;
      }

      const { data, error } = await supabase.from('ledger').insert(payload).select().single();
      if (error) throw error;

      requestManager.invalidatePattern(`stats:${madrasah.id}`);
      requestManager.invalidatePattern('fetch:ledger:');
      requestManager.invalidatePattern('fetch_all:ledger:');
      requestManager.invalidatePattern('dashboard_');

      if (data) {
        setLedgerMap((prev) => ({
          ...prev,
          [payModalRow.teacherId]: [
            {
              id: data.id,
              amount: Number(data.amount) || numericAmount,
              description: data.description || description,
              transaction_date: data.transaction_date || payload.transaction_date,
              category: data.category || payload.category,
            },
            ...(prev[payModalRow.teacherId] || []),
          ],
        }));
      }

      sendOptionalSalarySms([
        {
          teacherId: payModalRow.teacherId,
          teacherName: payModalRow.teacherName,
          phone: payModalRow.phone,
          amount: numericAmount,
        },
      ]);

      triggerRefresh?.();
      setPayModalRow(null);
      showNotice(
        'success',
        isBn
          ? `${payModalRow.teacherName}-এর ৳${formatMoney(numericAmount, lang)} বেতন পরিশোধ হয়েছে।`
          : `Paid ৳${formatMoney(numericAmount, lang)} to ${payModalRow.teacherName}.`
      );
    } catch (err: any) {
      console.error('[Payroll] Single pay error:', err);
      showNotice(
        'error',
        isBn
          ? `বেতন পরিশোধ ব্যর্থ হয়েছে: ${err?.message || 'অজানা ত্রুটি'}`
          : `Payment failed: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setPayingTeacherId(null);
    }
  };

  const handleBulkPayAllDue = async () => {
    if (readOnly || !madrasah?.id || dueRows.length === 0) return;
    setIsBulkPaying(true);
    try {
      const txDate = bulkPayDate || getTodayDateString();
      const academicYearId = liveConfig?.active_academic_year_id || null;

      const payloads = dueRows.map((row) => {
        const entry: Record<string, any> = {
          institution_id: madrasah.id,
          category: isBn ? 'শিক্ষক বেতন' : 'Teacher Salary',
          amount: row.remainingDue,
          type: 'expense',
          description: buildSalaryLedgerDescription(selectedMonth, row.teacherName, row.teacherId),
          transaction_date: txDate,
        };
        if (academicYearId) entry.academic_year_id = academicYearId;
        return entry;
      });

      const { data, error } = await supabase.from('ledger').insert(payloads).select();
      if (error) throw error;

      requestManager.invalidatePattern(`stats:${madrasah.id}`);
      requestManager.invalidatePattern('fetch:ledger:');
      requestManager.invalidatePattern('fetch_all:ledger:');
      requestManager.invalidatePattern('dashboard_');

      if (Array.isArray(data)) {
        setLedgerMap((prev) => {
          const next = { ...prev };
          data.forEach((item: any) => {
            const tid = extractTeacherIdFromLedgerDescription(item.description || '');
            if (!tid) return;
            next[tid] = [
              {
                id: item.id,
                amount: Number(item.amount) || 0,
                description: item.description || '',
                transaction_date: item.transaction_date || txDate,
                category: item.category || '',
              },
              ...(next[tid] || []),
            ];
          });
          return next;
        });
      }

      sendOptionalSalarySms(
        dueRows.map((r) => ({
          teacherId: r.teacherId,
          teacherName: r.teacherName,
          phone: r.phone,
          amount: r.remainingDue,
        }))
      );

      triggerRefresh?.();
      setShowBulkPayModal(false);
      showNotice(
        'success',
        isBn
          ? `${toLocaleDigits(dueRows.length, lang)} জন শিক্ষকের মোট ৳${formatMoney(summary.totalDue, lang)} বকেয়া বেতন পরিশোধ হয়েছে।`
          : `Paid ৳${formatMoney(summary.totalDue, lang)} across ${dueRows.length} teachers.`
      );
    } catch (err: any) {
      console.error('[Payroll] Bulk pay error:', err);
      showNotice(
        'error',
        isBn
          ? `একসাথে পরিশোধ ব্যর্থ হয়েছে: ${err?.message || 'অজানা ত্রুটি'}`
          : `Bulk payment failed: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setIsBulkPaying(false);
    }
  };

  const handleDownloadMonthlySheet = async () => {
    if (payrollRows.length === 0) return;
    setGeneratingSheetPdf(true);
    try {
      await generateMonthlyPayrollSheetPDF(
        madrasah,
        selectedMonth,
        payrollRows,
        payrollSettings,
        lang
      );
    } catch (err: any) {
      console.error('[Payroll] Sheet PDF error:', err);
      showNotice(
        'error',
        isBn
          ? `বেতন শীট পিডিএফ তৈরি ব্যর্থ: ${err?.message || 'অজানা ত্রুটি'}`
          : `Failed to generate salary sheet PDF: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setGeneratingSheetPdf(false);
    }
  };

  const handleDownloadPayslip = async (row: TeacherPayrollRow) => {
    setGeneratingPayslipId(row.teacherId);
    try {
      await generateTeacherPayslipPDF(madrasah, selectedMonth, row, payrollSettings, lang);
    } catch (err: any) {
      console.error('[Payroll] Payslip PDF error:', err);
      showNotice(
        'error',
        isBn
          ? `পে-স্লিপ পিডিএফ তৈরি ব্যর্থ: ${err?.message || 'অজানা ত্রুটি'}`
          : `Failed to generate payslip PDF: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setGeneratingPayslipId(null);
    }
  };

  const basisSummaryLabel = getWorkingDaysBasisLabel(payrollSettings.working_days_basis, lang);

  return (
    <div className="space-y-4 font-noto animate-in fade-in duration-300">
      {/* Coaching-Only Sub-Tab Switcher */}
      {isCoaching && (
        <div
          className={`flex p-1 rounded-2xl border w-full sm:w-fit ${
            isDark ? 'bg-slate-900 border-slate-700/80' : 'bg-slate-100 border-slate-200'
          }`}
        >
          <button
            type="button"
            onClick={() => setPayrollSubTab('monthly')}
            className={`flex-1 sm:flex-none px-4 py-2 rounded-xl text-xs font-black transition-all ${
              payrollSubTab === 'monthly'
                ? isDark
                  ? 'bg-slate-800 text-blue-400 shadow-md'
                  : 'bg-white text-[#1E3A8A] shadow-sm'
                : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
            }`}
          >
            {isBn ? 'মাসিক বেতন (Monthly)' : 'Monthly Salary'}
          </button>
          <button
            type="button"
            onClick={() => setPayrollSubTab('lecture')}
            className={`flex-1 sm:flex-none px-4 py-2 rounded-xl text-xs font-black transition-all ${
              payrollSubTab === 'lecture'
                ? isDark
                  ? 'bg-indigo-600 text-white shadow-md'
                  : 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
            }`}
          >
            {isBn ? 'ক্লাস / লেকচার হিসাব' : 'Lecture Payroll'}
          </button>
        </div>
      )}

      {isCoaching && payrollSubTab === 'lecture' ? (
        <TeacherLectureLogPanel
          madrasah={madrasah}
          lang={lang}
          teachers={teachers}
          liveConfig={liveConfig}
          readOnly={readOnly}
          triggerRefresh={triggerRefresh}
        />
      ) : (
        <>
      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-2xl border flex items-center justify-between gap-3 text-xs font-bold shadow-sm ${
            feedback.type === 'success'
              ? isDark
                ? 'bg-emerald-950/60 border-emerald-700/50 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : isDark
                ? 'bg-rose-950/60 border-rose-700/50 text-rose-300'
                : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 size={16} className="shrink-0" />
            ) : (
              <AlertCircle size={16} className="shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
            <X size={15} />
          </button>
        </div>
      )}

      {/* Top Controls Card */}
      <div
        className={`p-4 rounded-[2rem] border shadow-sm space-y-3.5 ${
          isDark ? 'bg-slate-800/70 border-slate-700/80' : 'bg-white border-slate-200/70'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Month Picker + Active Rule Summary */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
            <div className="relative min-w-[200px]">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-blue-500 pointer-events-none">
                <Calendar size={16} />
              </div>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className={`w-full pl-10 pr-3.5 py-2.5 rounded-2xl border text-xs font-black outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500'
                    : 'bg-slate-50 border-slate-200 text-[#1E3A8A] focus:border-blue-500 focus:bg-white'
                }`}
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              <span
                className={`px-2.5 py-1 rounded-xl border ${
                  isDark
                    ? 'bg-slate-900/70 border-slate-700 text-slate-300'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                {basisSummaryLabel}
              </span>
              <span
                className={`px-2.5 py-1 rounded-xl border ${
                  payrollSettings.deduct_for_absent
                    ? isDark
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                    : isDark
                      ? 'bg-slate-900/70 border-slate-700 text-slate-400'
                      : 'bg-slate-50 border-slate-200 text-slate-500'
                }`}
              >
                {payrollSettings.deduct_for_absent
                  ? isBn
                    ? `হাজিরা কর্তন: চালু${
                        payrollSettings.late_grace_count > 0
                          ? ` (${toLocaleDigits(payrollSettings.late_grace_count, lang)} বিলম্ব = ১ দিন)`
                          : ''
                      }`
                    : `Att. Deduction: ON${
                        payrollSettings.late_grace_count > 0
                          ? ` (${payrollSettings.late_grace_count} lates = 1d)`
                          : ''
                      }`
                  : isBn
                    ? 'হাজিরা কর্তন: বন্ধ'
                    : 'Att. Deduction: OFF'}
              </span>
            </div>
          </div>

          {/* Primary Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={fetchPayrollData}
              disabled={loading}
              title={isBn ? 'রিফ্রেশ করুন' : 'Refresh'}
              className={`h-10 w-10 rounded-xl border flex items-center justify-center transition-all active:scale-95 ${
                isDark
                  ? 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-white'
              }`}
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>

            {canConfigureRules && (
              <button
                onClick={openRulesModal}
                className={`h-10 px-3.5 rounded-xl border text-xs font-black flex items-center gap-1.5 transition-all active:scale-95 ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-blue-400 hover:border-blue-500/50'
                    : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100/70'
                }`}
              >
                <Settings size={15} />
                <span>{isBn ? 'বেতন নিয়মাবলি' : 'Payroll Rules'}</span>
              </button>
            )}

            <button
              onClick={handleDownloadMonthlySheet}
              disabled={generatingSheetPdf || payrollRows.length === 0}
              className={`h-10 px-3.5 rounded-xl border text-xs font-black flex items-center gap-1.5 transition-all active:scale-95 disabled:opacity-50 ${
                isDark
                  ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300 hover:bg-indigo-500/25'
                  : 'bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100/70'
              }`}
            >
              {generatingSheetPdf ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Download size={15} />
              )}
              <span>{isBn ? 'বেতন শীট PDF' : 'Salary Sheet PDF'}</span>
            </button>

            {!readOnly && dueRows.length > 0 && (
              <button
                onClick={() => {
                  setBulkPayDate(getTodayDateString());
                  setShowBulkPayModal(true);
                }}
                className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm transition-all active:scale-95"
              >
                <Wallet size={15} />
                <span>
                  {isBn
                    ? `সব বকেয়া পরিশোধ (৳${formatMoney(summary.totalDue, lang)})`
                    : `Pay All Due (৳${formatMoney(summary.totalDue, lang)})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Search & Status Filter */}
        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <div className="relative flex-1">
            <Search
              size={15}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isBn
                  ? 'শিক্ষকের নাম, পদবি বা মোবাইল দিয়ে খুঁজুন...'
                  : 'Search teacher by name, designation, or phone...'
              }
              className={`w-full pl-9 pr-4 py-2 rounded-xl border text-xs font-bold outline-none ${
                isDark
                  ? 'bg-slate-900/70 border-slate-700 text-white placeholder-slate-500 focus:border-blue-500'
                  : 'bg-slate-50 border-slate-200 text-slate-800 placeholder-slate-400 focus:bg-white focus:border-blue-500'
              }`}
            />
          </div>

          <div
            className={`flex p-1 rounded-xl border shrink-0 ${
              isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-100 border-slate-200/80'
            }`}
          >
            {(
              [
                { id: 'all', bn: `সকল (${toLocaleDigits(payrollRows.length, lang)})`, en: `All (${payrollRows.length})` },
                { id: 'due', bn: `বকেয়া (${toLocaleDigits(dueRows.length, lang)})`, en: `Due (${dueRows.length})` },
                { id: 'paid', bn: `পরিশোধিত (${toLocaleDigits(summary.paidCount, lang)})`, en: `Paid (${summary.paidCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                  statusFilter === tab.id
                    ? isDark
                      ? 'bg-slate-700 text-white shadow-sm'
                      : 'bg-white text-blue-600 shadow-sm'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {isBn ? tab.bn : tab.en}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div
          className={`p-4 rounded-2xl border ${
            isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/70 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-400">
              {isBn ? 'মোট নিট বেতন' : 'Total Net Payable'}
            </span>
            <Users size={16} className="text-blue-500" />
          </div>
          <p className={`text-xl font-black mt-1 ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
            ৳{formatMoney(summary.totalNetPayable, lang)}
          </p>
          <p className="text-[10px] font-bold text-slate-400 mt-0.5">
            {isBn
              ? `মূল বেতন: ৳${formatMoney(summary.totalBasicSalary, lang)} (${toLocaleDigits(summary.teacherCount, lang)} জন)`
              : `Basic: ৳${formatMoney(summary.totalBasicSalary, lang)} (${summary.teacherCount} staff)`}
          </p>
        </div>

        <div
          className={`p-4 rounded-2xl border ${
            isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/70 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-400">
              {isBn ? 'মোট কর্তন ও বোনাস' : 'Deductions & Bonus'}
            </span>
            <TrendingDown size={16} className="text-rose-500" />
          </div>
          <div className="flex items-baseline gap-2 mt-1 flex-wrap">
            <span className="text-lg font-black text-rose-500">
              -৳{formatMoney(summary.totalDeductions, lang)}
            </span>
            {summary.totalBonus > 0 && (
              <span className="text-xs font-black text-blue-500 flex items-center gap-0.5">
                <Gift size={12} /> +৳{formatMoney(summary.totalBonus, lang)}
              </span>
            )}
          </div>
          <p className="text-[10px] font-bold text-slate-400 mt-0.5">
            {isBn
              ? `হাজিরা: ৳${formatMoney(summary.totalAttendanceDeduction, lang)} • অগ্রিম: ৳${formatMoney(summary.totalAdvanceDeduction, lang)}`
              : `Att: ৳${formatMoney(summary.totalAttendanceDeduction, lang)} • Adv: ৳${formatMoney(summary.totalAdvanceDeduction, lang)}`}
          </p>
        </div>

        <div
          className={`p-4 rounded-2xl border ${
            isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/70 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-400">
              {isBn ? 'মোট পরিশোধিত' : 'Already Paid'}
            </span>
            <CheckCircle2 size={16} className="text-emerald-500" />
          </div>
          <p className="text-xl font-black text-emerald-500 mt-1">
            ৳{formatMoney(summary.totalPaid, lang)}
          </p>
          <p className="text-[10px] font-bold text-slate-400 mt-0.5">
            {isBn
              ? `পূর্ণ পরিশোধ: ${toLocaleDigits(summary.paidCount, lang)} জন • আংশিক: ${toLocaleDigits(summary.partialCount, lang)} জন`
              : `Paid: ${summary.paidCount} • Partial: ${summary.partialCount}`}
          </p>
        </div>

        <div
          className={`p-4 rounded-2xl border ${
            isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/70 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-400">
              {isBn ? 'অবশিষ্ট বকেয়া' : 'Remaining Due'}
            </span>
            <AlertCircle
              size={16}
              className={summary.totalDue > 0 ? 'text-rose-500' : 'text-emerald-500'}
            />
          </div>
          <p
            className={`text-xl font-black mt-1 ${
              summary.totalDue > 0 ? 'text-rose-500' : 'text-emerald-500'
            }`}
          >
            ৳{formatMoney(summary.totalDue, lang)}
          </p>
          <p className="text-[10px] font-bold text-slate-400 mt-0.5">
            {isBn
              ? `${formatPayrollMonth(selectedMonth, lang)} • বাকি: ${toLocaleDigits(dueRows.length, lang)} জন`
              : `${formatPayrollMonth(selectedMonth, lang)} • Pending: ${dueRows.length}`}
          </p>
        </div>
      </div>

      {/* Teacher Payroll List */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3">
          <Loader2 size={30} className="animate-spin text-blue-500" />
          <p className="text-xs font-bold text-slate-400">
            {isBn ? 'বেতন হিসাব লোড হচ্ছে...' : 'Calculating monthly payroll...'}
          </p>
        </div>
      ) : filteredRows.length === 0 ? (
        <div
          className={`py-14 px-6 rounded-[2rem] border text-center ${
            isDark
              ? 'bg-slate-800/40 border-slate-700 text-slate-400'
              : 'bg-white border-slate-200 text-slate-500'
          }`}
        >
          <Wallet size={36} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm font-black">
            {isBn ? 'এই মাসের জন্য কোনো শিক্ষক পাওয়া যায়নি' : 'No teachers found for this month'}
          </p>
          <p className="text-xs mt-1 opacity-75">
            {isBn
              ? 'অন্য মাস নির্বাচন করুন অথবা ফিল্টার পরিবর্তন করে দেখুন।'
              : 'Try selecting a different month or clearing your filters.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredRows.map((row) => {
            const percentPaid =
              row.netPayable > 0
                ? Math.min(100, Math.round((row.alreadyPaid / row.netPayable) * 100))
                : row.alreadyPaid > 0
                  ? 100
                  : 0;
            const isHistoryOpen = Boolean(expandedHistoryIds[row.teacherId]);

            const badgeClass =
              row.status === 'paid'
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                : row.status === 'partial'
                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30';

            const badgeText =
              row.status === 'paid'
                ? isBn
                  ? 'পরিশোধিত'
                  : 'Paid'
                : row.status === 'partial'
                  ? isBn
                    ? 'আংশিক'
                    : 'Partial'
                  : isBn
                    ? 'বকেয়া'
                    : 'Unpaid';

            return (
              <div
                key={row.teacherId}
                className={`p-4 rounded-[1.75rem] border transition-all flex flex-col justify-between gap-3 ${
                  isDark
                    ? 'bg-slate-800/70 border-slate-700/80 hover:border-slate-600'
                    : 'bg-white border-slate-200/80 shadow-sm hover:border-blue-200'
                }`}
              >
                <div className="space-y-3">
                  {/* Top Row: Identity + Status + Net Payable */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-2xl border flex items-center justify-center overflow-hidden shrink-0 ${
                          isDark
                            ? 'bg-slate-900 border-slate-700 text-blue-400'
                            : 'bg-blue-50 border-blue-100 text-blue-600'
                        }`}
                      >
                        {row.photoUrl ? (
                          <img
                            src={row.photoUrl}
                            alt={row.teacherName}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <User size={18} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4
                            className={`text-sm font-black truncate ${
                              isDark ? 'text-white' : 'text-[#1E3A8A]'
                            }`}
                          >
                            {row.teacherName}
                          </h4>
                          <span
                            className={`px-2 py-0.5 rounded-lg border text-[10px] font-black shrink-0 ${badgeClass}`}
                          >
                            {badgeText}
                          </span>
                        </div>
                        <p className="text-[11px] font-bold text-slate-400 truncate mt-0.5">
                          {row.designation || (isBn ? 'শিক্ষক' : 'Teacher')}
                          {row.phone ? ` • ${toLocaleDigits(row.phone, lang)}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-[10px] font-bold text-slate-400">
                        {isBn ? 'নিট বেতন' : 'Net Payable'}
                      </div>
                      <div
                        className={`text-base font-black ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        ৳{formatMoney(row.netPayable, lang)}
                      </div>
                      <div className="text-[10px] font-bold text-slate-400">
                        {isBn ? 'মূল' : 'Basic'}: ৳{formatMoney(row.basicSalary, lang)}
                      </div>
                    </div>
                  </div>

                  {/* Attendance Breakdown Bar */}
                  <div
                    className={`grid grid-cols-4 gap-1.5 p-2 rounded-xl border text-center ${
                      isDark
                        ? 'bg-slate-900/50 border-slate-700/60'
                        : 'bg-slate-50/90 border-slate-100'
                    }`}
                  >
                    <div>
                      <div className="text-[9px] font-bold text-slate-400">
                        {isBn ? 'উপস্থিত' : 'Present'}
                      </div>
                      <div className="text-xs font-black text-emerald-500">
                        {toLocaleDigits(row.attendance.presentDays, lang)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] font-bold text-slate-400">
                        {isBn ? 'বিলম্ব' : 'Late'}
                      </div>
                      <div className="text-xs font-black text-amber-500">
                        {toLocaleDigits(row.attendance.lateDays, lang)}
                        {row.attendance.latePenaltyDays > 0 && (
                          <span className="text-[9px] text-rose-500 ml-0.5">
                            (-{toLocaleDigits(row.attendance.latePenaltyDays, lang)}d)
                          </span>
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] font-bold text-slate-400">
                        {isBn ? 'ছুটি' : 'Leave'}
                      </div>
                      <div className="text-xs font-black text-blue-500">
                        {toLocaleDigits(row.attendance.leaveDays, lang)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] font-bold text-slate-400">
                        {isBn ? 'অনুপস্থিত' : 'Absent'}
                      </div>
                      <div className="text-xs font-black text-rose-500">
                        {toLocaleDigits(row.attendance.absentDays, lang)}
                      </div>
                    </div>
                  </div>

                  {/* Deduction & Bonus Breakdown Chips */}
                  {(row.attendanceDeduction > 0 ||
                    row.advanceDeduction > 0 ||
                    row.otherDeduction > 0 ||
                    row.bonusAmount > 0 ||
                    row.notes) && (
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                      {row.attendanceDeduction > 0 && (
                        <span
                          className={`px-2 py-0.5 rounded-lg border ${
                            isDark
                              ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                              : 'bg-rose-50 border-rose-200 text-rose-700'
                          }`}
                        >
                          {isBn ? 'হাজিরা কর্তন' : 'Att. Ded.'}: -৳
                          {formatMoney(row.attendanceDeduction, lang)}
                          {row.hasAttendanceDeductionOverride
                            ? isBn
                              ? ' (ম্যানুয়াল)'
                              : ' (Manual)'
                            : ''}
                        </span>
                      )}
                      {row.advanceDeduction > 0 && (
                        <span
                          className={`px-2 py-0.5 rounded-lg border ${
                            isDark
                              ? 'bg-orange-500/10 border-orange-500/30 text-orange-300'
                              : 'bg-orange-50 border-orange-200 text-orange-700'
                          }`}
                        >
                          {isBn ? 'অগ্রিম' : 'Advance'}: -৳
                          {formatMoney(row.advanceDeduction, lang)}
                        </span>
                      )}
                      {row.otherDeduction > 0 && (
                        <span
                          className={`px-2 py-0.5 rounded-lg border ${
                            isDark
                              ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                              : 'bg-rose-50 border-rose-200 text-rose-700'
                          }`}
                        >
                          {isBn ? 'অন্যান্য কর্তন' : 'Other'}: -৳
                          {formatMoney(row.otherDeduction, lang)}
                        </span>
                      )}
                      {row.bonusAmount > 0 && (
                        <span
                          className={`px-2 py-0.5 rounded-lg border ${
                            isDark
                              ? 'bg-blue-500/10 border-blue-500/30 text-blue-300'
                              : 'bg-blue-50 border-blue-200 text-blue-700'
                          }`}
                        >
                          {isBn ? 'বোনাস' : 'Bonus'}: +৳{formatMoney(row.bonusAmount, lang)}
                        </span>
                      )}
                      {row.notes && (
                        <span
                          className={`px-2 py-0.5 rounded-lg border truncate max-w-full ${
                            isDark
                              ? 'bg-slate-900 border-slate-700 text-slate-300'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          {row.notes}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Paid vs Due Progress */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-black">
                      <span className="text-emerald-500">
                        {isBn ? 'পরিশোধিত' : 'Paid'}: ৳{formatMoney(row.alreadyPaid, lang)}
                      </span>
                      <span className={row.remainingDue > 0 ? 'text-rose-500' : 'text-slate-400'}>
                        {isBn ? 'বকেয়া' : 'Due'}: ৳{formatMoney(row.remainingDue, lang)}
                      </span>
                    </div>
                    <div
                      className={`w-full h-2 rounded-full overflow-hidden ${
                        isDark ? 'bg-slate-900' : 'bg-slate-100'
                      }`}
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          row.status === 'paid'
                            ? 'bg-emerald-500'
                            : row.status === 'partial'
                              ? 'bg-amber-500'
                              : 'bg-blue-500'
                        }`}
                        style={{ width: `${percentPaid}%` }}
                      />
                    </div>
                  </div>

                  {/* Collapsible Payment History */}
                  {row.transactions.length > 0 && (
                    <div>
                      <button
                        onClick={() =>
                          setExpandedHistoryIds((prev) => ({
                            ...prev,
                            [row.teacherId]: !prev[row.teacherId],
                          }))
                        }
                        className="flex items-center gap-1.5 text-[10px] font-black text-slate-400 hover:text-blue-500 transition-colors"
                      >
                        <History size={12} />
                        <span>
                          {isBn
                            ? `পেমেন্ট ইতিহাস (${toLocaleDigits(row.transactions.length, lang)})`
                            : `Payment History (${row.transactions.length})`}
                        </span>
                        {isHistoryOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      </button>

                      {isHistoryOpen && (
                        <div
                          className={`mt-2 p-2.5 rounded-xl border space-y-1.5 ${
                            isDark
                              ? 'bg-slate-900/50 border-slate-700/70'
                              : 'bg-slate-50 border-slate-200/70'
                          }`}
                        >
                          {row.transactions.map((tx) => (
                            <div
                              key={tx.id}
                              className="flex items-center justify-between gap-2 text-[11px] font-bold"
                            >
                              <span className="text-slate-500 truncate">
                                {toLocaleDigits(
                                  new Date(tx.transaction_date).toLocaleDateString(
                                    isBn ? 'bn-BD' : 'en-GB',
                                    { day: '2-digit', month: 'short', year: 'numeric' }
                                  ),
                                  lang
                                )}
                              </span>
                              <span className="text-emerald-600 dark:text-emerald-400 font-black shrink-0">
                                +৳{formatMoney(tx.amount, lang)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Action Row */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/60">
                  {!readOnly && (
                    <>
                      <button
                        onClick={() => openPayModal(row)}
                        disabled={payingTeacherId === row.teacherId}
                        className={`flex-1 min-w-[110px] py-2 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
                          row.remainingDue > 0
                            ? 'bg-[#2563EB] hover:bg-blue-700 text-white shadow-sm'
                            : isDark
                              ? 'bg-slate-900 border border-slate-700 text-slate-300 hover:text-white'
                              : 'bg-slate-100 border border-slate-200 text-slate-600 hover:bg-slate-200/70'
                        }`}
                      >
                        {payingTeacherId === row.teacherId ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <CreditCard size={14} />
                        )}
                        <span>
                          {row.remainingDue > 0
                            ? isBn
                              ? 'বেতন পরিশোধ'
                              : 'Pay Salary'
                            : isBn
                              ? 'অতিরিক্ত পরিশোধ'
                              : 'Add Payment'}
                        </span>
                      </button>

                      <button
                        onClick={() => openAdjustModal(row)}
                        className={`py-2 px-3 rounded-xl border text-xs font-black flex items-center gap-1.5 transition-all active:scale-95 ${
                          isDark
                            ? 'bg-slate-900 border-slate-700 text-amber-300 hover:border-amber-500/40'
                            : 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100/70'
                        }`}
                      >
                        <SlidersHorizontal size={13} />
                        <span>{isBn ? 'সমন্বয়' : 'Adjust'}</span>
                      </button>
                    </>
                  )}

                  <button
                    onClick={() => handleDownloadPayslip(row)}
                    disabled={generatingPayslipId === row.teacherId}
                    title={isBn ? 'পে-স্লিপ পিডিএফ' : 'Download Payslip PDF'}
                    className={`py-2 px-3 rounded-xl border text-xs font-black flex items-center gap-1.5 transition-all active:scale-95 disabled:opacity-50 ${
                      isDark
                        ? 'bg-slate-900 border-slate-700 text-emerald-400 hover:border-emerald-500/40'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100/70'
                    }`}
                  >
                    {generatingPayslipId === row.teacherId ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <FileText size={13} />
                    )}
                    <span>{isBn ? 'পে-স্লিপ' : 'Payslip'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Payroll Rules Settings Modal */}
      {showRulesModal &&
        createPortal(
          <div className="fixed inset-0 z-[9999] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div
              className={`w-full max-w-md rounded-[2rem] border shadow-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto font-noto ${
                isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                    <Settings size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-black">
                      {isBn ? 'শিক্ষক বেতন নিয়মাবলি' : 'Teacher Payroll Rules'}
                    </h3>
                    <p className="text-[11px] font-bold text-slate-400">
                      {isBn ? 'স্বয়ংক্রিয় বেতন ও হাজিরা কর্তন সেটিংস' : 'Automated salary & attendance rules'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowRulesModal(false)}
                  className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="space-y-4">
                {/* Working Days Basis */}
                <div className="space-y-2">
                  <label className="text-xs font-black text-slate-500 dark:text-slate-400 block">
                    {isBn ? 'দৈনিক বেতন হিসাবের ভিত্তি' : 'Daily Salary Calculation Basis'}
                  </label>
                  <div className="space-y-2">
                    {(
                      [
                        {
                          value: 'fixed_30',
                          bn: 'নির্দিষ্ট ৩০ দিন (স্ট্যান্ডার্ড)',
                          en: 'Fixed 30 Days (Standard)',
                        },
                        {
                          value: 'calendar_days',
                          bn: 'মাসের মোট দিন (২৮–৩১ দিন)',
                          en: 'Actual Calendar Days (28–31)',
                        },
                        {
                          value: 'working_days_excluding_friday',
                          bn: 'শুক্রবার বাদে কর্মদিবস',
                          en: 'Working Days (Excluding Friday)',
                        },
                      ] as Array<{ value: PayrollWorkingDaysBasis; bn: string; en: string }>
                    ).map((opt) => {
                      const active = rulesDraft.working_days_basis === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            setRulesDraft((prev) => ({ ...prev, working_days_basis: opt.value }))
                          }
                          className={`w-full p-3 rounded-xl border text-left text-xs font-bold flex items-center justify-between transition-all ${
                            active
                              ? isDark
                                ? 'bg-blue-500/15 border-blue-500 text-blue-300'
                                : 'bg-blue-50 border-blue-500 text-blue-800'
                              : isDark
                                ? 'bg-slate-800/60 border-slate-700 text-slate-300'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          <span>{isBn ? opt.bn : opt.en}</span>
                          {active && <Check size={16} />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Deduct for Absent Toggle */}
                <label
                  className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer ${
                    isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={rulesDraft.deduct_for_absent}
                    onChange={(e) =>
                      setRulesDraft((prev) => ({ ...prev, deduct_for_absent: e.target.checked }))
                    }
                    className="mt-1 w-4 h-4 accent-blue-600"
                  />
                  <div>
                    <div className="text-xs font-black">
                      {isBn ? 'অনুপস্থিতিতে স্বয়ংক্রিয় বেতন কর্তন' : 'Auto-Deduct Salary for Absence'}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {isBn
                        ? 'চালু থাকলে অনুপস্থিতি ও বিলম্বের জন্য স্বয়ংক্রিয়ভাবে দৈনিক হারে বেতন কর্তন হবে।'
                        : 'Automatically deducts daily salary rate for absent days and converted late penalties.'}
                    </p>
                  </div>
                </label>

                {/* Late Grace Count */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-slate-500 dark:text-slate-400 block">
                      {isBn ? 'কত বিলম্বে ১ দিন কর্তন?' : 'Lates = 1 Absent Day'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={31}
                      value={rulesDraft.late_grace_count}
                      onChange={(e) =>
                        setRulesDraft((prev) => ({
                          ...prev,
                          late_grace_count: Math.max(0, parseInt(e.target.value || '0', 10) || 0),
                        }))
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-black outline-none ${
                        isDark
                          ? 'bg-slate-800 border-slate-700 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-900'
                      }`}
                    />
                    <p className="text-[10px] text-slate-400">
                      {isBn ? '০ দিলে বিলম্ব কর্তন বন্ধ থাকবে' : 'Set 0 to disable late penalty'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Clock size={12} />
                      <span>{isBn ? 'বিলম্বের সময়সীমা' : 'Late Cutoff Time'}</span>
                    </label>
                    <input
                      type="time"
                      value={rulesDraft.late_cutoff_time || '08:30'}
                      onChange={(e) =>
                        setRulesDraft((prev) => ({ ...prev, late_cutoff_time: e.target.value }))
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-black outline-none ${
                        isDark
                          ? 'bg-slate-800 border-slate-700 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-900'
                      }`}
                    />
                    <p className="text-[10px] text-slate-400">
                      {isBn ? 'বায়োমেট্রিক পাঞ্চের সাথে সিঙ্ক' : 'Synced with biometric punch'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  onClick={() => setShowRulesModal(false)}
                  className={`flex-1 py-3 rounded-xl text-xs font-black ${
                    isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  onClick={handleSaveRules}
                  disabled={savingRules}
                  className="flex-[2] py-3 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {savingRules ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                  <span>{isBn ? 'নিয়ম সংরক্ষণ করুন' : 'Save Rules'}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Per-Teacher Monthly Adjustment Modal */}
      {adjustModalRow &&
        createPortal(
          <div className="fixed inset-0 z-[9999] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div
              className={`w-full max-w-md rounded-[2rem] border shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto font-noto ${
                isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-black">
                    {isBn ? 'মাসিক বেতন সমন্বয়' : 'Monthly Payroll Adjustment'}
                  </h3>
                  <p className="text-xs font-bold text-slate-400 mt-0.5">
                    {adjustModalRow.teacherName} • {formatPayrollMonth(selectedMonth, lang)}
                  </p>
                </div>
                <button
                  onClick={() => setAdjustModalRow(null)}
                  className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Attendance Deduction Auto vs Override */}
              <div
                className={`p-3.5 rounded-xl border space-y-2.5 ${
                  isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black">
                    {isBn ? 'হাজিরা কর্তন' : 'Attendance Deduction'}
                  </span>
                  <span className="text-[11px] font-bold text-slate-400">
                    {isBn ? 'স্বয়ংক্রিয়' : 'Auto'}: ৳
                    {formatMoney(adjustModalRow.autoAttendanceDeduction, lang)}
                  </span>
                </div>

                <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={adjustDraft.useAutoAttendanceDeduction}
                    onChange={(e) =>
                      setAdjustDraft((prev) => ({
                        ...prev,
                        useAutoAttendanceDeduction: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>
                    {isBn ? 'স্বয়ংক্রিয় হিসাব ব্যবহার করুন' : 'Use automatic attendance calculation'}
                  </span>
                </label>

                {!adjustDraft.useAutoAttendanceDeduction && (
                  <input
                    type="text"
                    inputMode="numeric"
                    value={adjustDraft.attendance_deduction_override}
                    onChange={(e) =>
                      setAdjustDraft((prev) => ({
                        ...prev,
                        attendance_deduction_override: normalizeNumericInput(e.target.value),
                      }))
                    }
                    placeholder="0"
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs font-black outline-none ${
                      isDark
                        ? 'bg-slate-900 border-slate-700 text-white'
                        : 'bg-white border-slate-200 text-slate-900'
                    }`}
                  />
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-black text-slate-500 block">
                    {isBn ? 'অগ্রিম কর্তন (৳)' : 'Advance (৳)'}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={adjustDraft.advance_deduction}
                    onChange={(e) =>
                      setAdjustDraft((prev) => ({
                        ...prev,
                        advance_deduction: normalizeNumericInput(e.target.value),
                      }))
                    }
                    placeholder="0"
                    className={`w-full px-3 py-2.5 rounded-xl border text-xs font-black outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-black text-slate-500 block">
                    {isBn ? 'বোনাস (+৳)' : 'Bonus (+৳)'}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={adjustDraft.bonus_amount}
                    onChange={(e) =>
                      setAdjustDraft((prev) => ({
                        ...prev,
                        bonus_amount: normalizeNumericInput(e.target.value),
                      }))
                    }
                    placeholder="0"
                    className={`w-full px-3 py-2.5 rounded-xl border text-xs font-black outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-black text-slate-500 block">
                    {isBn ? 'অন্যান্য কর্তন (৳)' : 'Other Ded. (৳)'}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={adjustDraft.other_deduction}
                    onChange={(e) =>
                      setAdjustDraft((prev) => ({
                        ...prev,
                        other_deduction: normalizeNumericInput(e.target.value),
                      }))
                    }
                    placeholder="0"
                    className={`w-full px-3 py-2.5 rounded-xl border text-xs font-black outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-black text-slate-500 block">
                  {isBn ? 'মন্তব্য (ঐচ্ছিক)' : 'Notes (Optional)'}
                </label>
                <textarea
                  rows={2}
                  value={adjustDraft.notes}
                  onChange={(e) => setAdjustDraft((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder={
                    isBn ? 'যেমন: ঈদ বোনাস / অগ্রিম সমন্বয়...' : 'e.g., Eid bonus / advance adjustment...'
                  }
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-bold outline-none resize-none ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}
                />
              </div>

              {/* Live Net Payable Preview */}
              {(() => {
                const effAtt = adjustDraft.useAutoAttendanceDeduction
                  ? adjustModalRow.autoAttendanceDeduction
                  : Number(adjustDraft.attendance_deduction_override || 0) || 0;
                const adv = Number(adjustDraft.advance_deduction || 0) || 0;
                const bon = Number(adjustDraft.bonus_amount || 0) || 0;
                const oth = Number(adjustDraft.other_deduction || 0) || 0;
                const previewNet = Math.max(0, adjustModalRow.basicSalary - effAtt - adv - oth + bon);
                return (
                  <div
                    className={`p-3 rounded-xl border flex items-center justify-between text-xs font-black ${
                      isDark
                        ? 'bg-blue-500/10 border-blue-500/30 text-blue-300'
                        : 'bg-blue-50 border-blue-200 text-blue-900'
                    }`}
                  >
                    <span>{isBn ? 'সমন্বয়ের পর নিট বেতন' : 'Updated Net Payable'}</span>
                    <span className="text-base">৳{formatMoney(previewNet, lang)}</span>
                  </div>
                );
              })()}

              <div className="flex gap-2.5 pt-1">
                <button
                  onClick={() => setAdjustModalRow(null)}
                  className={`flex-1 py-3 rounded-xl text-xs font-black ${
                    isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  onClick={handleSaveAdjustment}
                  disabled={savingAdjust}
                  className="flex-[2] py-3 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {savingAdjust ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                  <span>{isBn ? 'সংরক্ষণ করুন' : 'Save Adjustment'}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Single Teacher Payment Modal */}
      {payModalRow &&
        createPortal(
          <div className="fixed inset-0 z-[9999] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div
              className={`w-full max-w-md rounded-[2rem] border shadow-2xl p-6 space-y-4 font-noto ${
                isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-black">
                    {isBn ? 'বেতন পরিশোধ করুন' : 'Pay Teacher Salary'}
                  </h3>
                  <p className="text-xs font-bold text-slate-400 mt-0.5">
                    {payModalRow.teacherName} • {formatPayrollMonth(selectedMonth, lang)}
                  </p>
                </div>
                <button
                  onClick={() => setPayModalRow(null)}
                  className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
                >
                  <X size={18} />
                </button>
              </div>

              <div
                className={`grid grid-cols-3 gap-2 p-3 rounded-xl border text-center text-xs ${
                  isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div>
                  <div className="text-[10px] text-slate-400">{isBn ? 'নিট বেতন' : 'Net'}</div>
                  <div className="font-black mt-0.5">৳{formatMoney(payModalRow.netPayable, lang)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">{isBn ? 'পরিশোধিত' : 'Paid'}</div>
                  <div className="font-black text-emerald-500 mt-0.5">
                    ৳{formatMoney(payModalRow.alreadyPaid, lang)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">{isBn ? 'বকেয়া' : 'Due'}</div>
                  <div className="font-black text-rose-500 mt-0.5">
                    ৳{formatMoney(payModalRow.remainingDue, lang)}
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-black text-slate-500 block">
                    {isBn ? 'পরিশোধের পরিমাণ (৳)' : 'Payment Amount (৳)'}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={payAmount}
                    onChange={(e) => setPayAmount(normalizeNumericInput(e.target.value))}
                    placeholder="0"
                    className={`w-full px-4 py-3 rounded-xl border text-base font-black outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500'
                        : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-blue-500'
                    }`}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-black text-slate-500 block">
                    {isBn ? 'পরিশোধের তারিখ' : 'Payment Date'}
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className={`w-full px-4 py-2.5 rounded-xl border text-xs font-black outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-black text-slate-500 block">
                    {isBn ? 'নোট (ঐচ্ছিক)' : 'Note (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={payNote}
                    onChange={(e) => setPayNote(e.target.value)}
                    placeholder={isBn ? 'নগদ / বিকাশ / ব্যাংক...' : 'Cash / bKash / Bank...'}
                    className={`w-full px-4 py-2.5 rounded-xl border text-xs font-bold outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  onClick={() => setPayModalRow(null)}
                  className={`flex-1 py-3 rounded-xl text-xs font-black ${
                    isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  onClick={handleConfirmSinglePay}
                  disabled={payingTeacherId === payModalRow.teacherId}
                  className="flex-[2] py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {payingTeacherId === payModalRow.teacherId ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Check size={15} />
                  )}
                  <span>{isBn ? 'পরিশোধ নিশ্চিত করুন' : 'Confirm Payment'}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Bulk Pay All Due Confirmation Modal */}
      {showBulkPayModal &&
        createPortal(
          <div className="fixed inset-0 z-[9999] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div
              className={`w-full max-w-md rounded-[2rem] border shadow-2xl p-6 space-y-4 font-noto ${
                isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
                    <Wallet size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-black">
                      {isBn ? 'সব বকেয়া বেতন পরিশোধ' : 'Pay All Remaining Dues'}
                    </h3>
                    <p className="text-xs font-bold text-slate-400">
                      {formatPayrollMonth(selectedMonth, lang)}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowBulkPayModal(false)}
                  className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
                >
                  <X size={18} />
                </button>
              </div>

              <div
                className={`p-4 rounded-2xl border space-y-2 ${
                  isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-emerald-50/70 border-emerald-200'
                }`}
              >
                <div className="flex justify-between text-xs font-bold">
                  <span>{isBn ? 'বকেয়া শিক্ষক সংখ্যা:' : 'Teachers with due:'}</span>
                  <span className="font-black">
                    {toLocaleDigits(dueRows.length, lang)} {isBn ? 'জন' : ''}
                  </span>
                </div>
                <div className="flex justify-between text-sm font-black text-emerald-600 dark:text-emerald-400">
                  <span>{isBn ? 'সর্বমোট পরিশোধযোগ্য:' : 'Total Disbursement:'}</span>
                  <span>৳{formatMoney(summary.totalDue, lang)}</span>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-black text-slate-500 block">
                  {isBn ? 'পরিশোধের তারিখ' : 'Payment Date'}
                </label>
                <input
                  type="date"
                  value={bulkPayDate}
                  onChange={(e) => setBulkPayDate(e.target.value)}
                  className={`w-full px-4 py-2.5 rounded-xl border text-xs font-black outline-none ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}
                />
              </div>

              <div
                className={`max-h-40 overflow-y-auto rounded-xl border p-2.5 space-y-1.5 text-xs ${
                  isDark ? 'bg-slate-800/40 border-slate-700' : 'bg-slate-50 border-slate-200'
                }`}
              >
                {dueRows.map((r) => (
                  <div key={r.teacherId} className="flex items-center justify-between gap-2">
                    <span className="font-bold truncate">{r.teacherName}</span>
                    <span className="font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                      ৳{formatMoney(r.remainingDue, lang)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  onClick={() => setShowBulkPayModal(false)}
                  className={`flex-1 py-3 rounded-xl text-xs font-black ${
                    isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  onClick={handleBulkPayAllDue}
                  disabled={isBulkPaying}
                  className="flex-[2] py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {isBulkPaying ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <CheckCircle2 size={15} />
                  )}
                  <span>{isBn ? 'সব পরিশোধ করুন' : 'Confirm Bulk Pay'}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
        </>
      )}
    </div>
  );
};
