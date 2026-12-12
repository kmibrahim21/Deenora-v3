
import React, { useState, useEffect, useRef } from 'react';
import { supabase, smsApi, getAuthHeaders } from 'supabase';
import { Language, Class, SMSTemplate, Institution, UserRole, Profile, FeeReminderSchedule } from 'types';
import { t } from 'translations';
import { ShortcodeService } from 'services/ShortcodeService';
import { TrendingUp, DollarSign, BarChart3, AlertCircle, Send, Loader2, CheckCircle2, MessageSquare, Smartphone, PieChart, Users, Filter, Calendar, Wallet, BookOpen, ChevronDown, Info, PhoneCall, Download, X, Wifi, BellRing, Settings2 } from 'lucide-react';
import { isValidUUID } from 'utils/validation';
import {
  getInternetVoiceFeatureConfig,
  hasInternetVoicePermission,
  parseConfigJson,
  sendInternetVoiceBroadcast,
} from '../utils/internetVoiceCall';
import {
  AutoFeeReminderSettingsModal,
  extractFeeReminderSchedule,
} from './finance/AutoFeeReminderSettingsModal';
import { toLocaleDigits, formatConsolidatedMonth } from './pdf/ConsolidatedBranchPdfTemplate';

import { createPortal } from 'react-dom';

interface SmartFeeAnalyticsProps {
  institutionId: string;
  lang: Language;
  month: string;
  refreshKey?: number;
  classes?: Class[];
  madrasah: Institution | null;
  role?: UserRole;
  profile?: Profile | null;
  activeYear?: any;
}

import { getTodayDateString, getTodayMonthString } from 'utils/calendarUtils';

const localT = {
  allClasses: { en: 'All Classes', bn: 'সকল ক্লাস' },
  targetMonthly: { en: 'Target Monthly', bn: 'মাসিক লক্ষ্য' },
  goal100: { en: '100% Goal', bn: '১০০% লক্ষ্য' },
  progress: { en: 'Progress', bn: 'অগ্রগতি' },
  active: { en: 'Active', bn: 'সক্রিয়' },
  totalExpense: { en: 'Total Expense', bn: 'মোট ব্যয়' },
  totalIncome: { en: 'Total Income', bn: 'মোট আয়' },
  monthlyOutflow: { en: 'Monthly Outflow', bn: 'মাসিক ব্যয়' },
  netIncome: { en: 'Net Income', bn: 'নিট আয়' },
  remainingBalance: { en: 'Remaining Balance', bn: 'অবশিষ্ট ব্যালেন্স' },
  feeBreakdown: { en: 'Fee Breakdown', bn: 'ফি ব্রেকডাউন' },
  students: { en: 'Students', bn: 'শিক্ষার্থী' },
  paid: { en: 'Paid', bn: 'পরিশোধিত' },
  expectedCollected: { en: 'Expected / Collected', bn: 'প্রত্যাশিত / সংগৃহীত' },
  due: { en: 'Due', bn: 'বকেয়া' },
  noFeeStructures: { en: 'No fee structures found', bn: 'কোনো ফি স্ট্রাকচার পাওয়া যায়নি' },
  studentsPending: { en: 'Students Pending', bn: 'শিক্ষার্থীর বকেয়া রয়েছে' },
  availableShortcodes: { en: 'Available Shortcodes for Templates:', bn: 'টেমপ্লেটের জন্য উপলব্ধ শর্টকোড:' },
  useShortcodes: { en: '* Use these codes in your SMS templates in Wallet/SMS page.', bn: '* ওয়ালেট/এসএমএস পেজে আপনার এসএমএস টেমপ্লেটে এই কোডগুলো ব্যবহার করুন।' },
  default: { en: 'Default', bn: 'ডিফল্ট' },
  defaultReminder: { en: 'Default Reminder Message', bn: 'ডিফল্ট রিমাইন্ডার মেসেজ' },
  noClass: { en: 'No Class', bn: 'কোনো ক্লাস নেই' },
  allFeesCollected: { en: 'All fees collected!', bn: 'সব ফি সংগ্রহ করা হয়েছে!' },
  totalCollected: { en: 'Total Collected', bn: 'মোট সংগৃহীত' },
  monthly: { en: 'Monthly', bn: 'মাসিক' },
  yearly: { en: 'Yearly', bn: 'বার্ষিক' },
};

import { requestManager } from 'services/RequestManager';

interface LedgerHistoryEntry {
  id: string;
  transaction_date: string;
  amount: number;
  type: string;
  category: string;
  description: string;
}

interface BreakdownEntry {
  name: string;
  expected: number;
  collected: number;
  students: number;
  transactions: number;
}

const availableShortcodes = [
  { code: '{student_name}', label: 'Student Name' },
  { code: '{teacher_name}', label: 'Teacher Name' },
  { code: '{month}', label: 'Fee Month' },
  { code: '{due_amount}', label: 'Due Amount' },
  { code: '{roll}', label: 'Roll Number' },
  { code: '{class_name}', label: 'Class Name' },
];

const bnMonthMap: Record<string, string> = {
  'জানু': '01', 'জানুয়ারি': '01', 'jan': '01', 'january': '01',
  'ফেব': '02', 'ফেব্রুয়ারি': '02', 'feb': '02', 'february': '02',
  'মার্চ': '03', 'mar': '03', 'march': '03',
  'এপ্রিল': '04', 'apr': '04', 'april': '04',
  'মে': '05', 'may': '05',
  'জুন': '06', 'jun': '06', 'june': '06',
  'জুলাই': '07', 'jul': '07', 'july': '07',
  'আগস্ট': '08', 'aug': '08', 'august': '08',
  'সেপ্টে': '09', 'সেপ্টেম্বর': '09', 'sep': '09', 'sept': '09', 'september': '09',
  'অক্টো': '10', 'অক্টোবর': '10', 'oct': '10', 'october': '10',
  'নভে': '11', 'নভেম্বর': '11', 'nov': '11', 'november': '11',
  'ডিসে': '12', 'ডিসেম্বর': '12', 'dec': '12', 'december': '12'
};

const parseMonthsFromDesc = (desc: string, transactionDate: string, defaultYear: string): string[] => {
  if (!desc) {
    return transactionDate ? [transactionDate.slice(0, 7)] : [];
  }

  const monthMatch = desc.match(/(?:Month|Months|মাস|মাসসমূহ)\s*:\s*([^|)\n]+)/i);
  if (!monthMatch) {
    return transactionDate ? [transactionDate.slice(0, 7)] : [];
  }

  const rawMonthStr = monthMatch[1].trim();
  const tokens = rawMonthStr.split(',').map(t => t.trim()).filter(Boolean);
  const yearForToken = transactionDate ? transactionDate.slice(0, 4) : defaultYear;

  const parsedMonths: string[] = [];

  tokens.forEach(tok => {
    if (/^\d{4}-\d{2}$/.test(tok)) {
      parsedMonths.push(tok);
      return;
    }
    if (/^\d{2}$/.test(tok)) {
      parsedMonths.push(`${yearForToken}-${tok}`);
      return;
    }
    const cleanTok = tok.toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]/g, '');
    const mappedMM = bnMonthMap[cleanTok];
    if (mappedMM) {
      parsedMonths.push(`${yearForToken}-${mappedMM}`);
    }
  });

  if (parsedMonths.length > 0) {
    return parsedMonths;
  }

  return transactionDate ? [transactionDate.slice(0, 7)] : [];
};

const SmartFeeAnalytics: React.FC<SmartFeeAnalyticsProps> = ({ institutionId, lang, month: initialMonth, refreshKey, classes = [], madrasah, role, profile, activeYear }) => {
  const isTeacher = role === 'teacher';
  const canViewReports = !isTeacher || !!profile?.permissions?.can_view_reports;

  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<any>(null);
  const [breakdown, setBreakdown] = useState<BreakdownEntry[]>([]);
  const [reminders, setReminders] = useState<any[]>([]);
  const [ledgerHistory, setLedgerHistory] = useState<LedgerHistoryEntry[]>([]);
  const [templates, setTemplates] = useState<SMSTemplate[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<SMSTemplate | null>(null);
  const [viewMode, setViewMode] = useState<'daily' | 'monthly' | 'yearly' | 'custom'>('monthly');
  const [selectedMonth, setSelectedMonth] = useState(initialMonth || getTodayMonthString());
  const [selectedReminderMonth, setSelectedReminderMonth] = useState(getTodayMonthString());
  const [selectedReminderClassId, setSelectedReminderClassId] = useState('all');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear().toString());
  const [selectedDate, setSelectedDate] = useState(getTodayDateString());
  const [dateRange, setDateRange] = useState({ start: '', end: '' });
  const [selectedClassId, setSelectedClassId] = useState<string>('all');
  const [localClasses, setLocalClasses] = useState<Class[]>(classes);
  const [sending, setSending] = useState(false);
  const isSendingRef = useRef(false);
  const [showShortcodes, setShowShortcodes] = useState(false);
  const [showTemplateDropdown, setShowTemplateDropdown] = useState(false);
  
  const [showVoiceModal, setShowVoiceModal] = useState(false);
  const [statusModal, setStatusModal] = useState<{ show: boolean, type: 'success' | 'error' | 'warning' | 'info', title?: string, message: string }>({ show: false, type: 'success', message: '' });
  const [isFetchingVoices, setIsFetchingVoices] = useState(false);
  const [voices, setVoices] = useState<any[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>('');
  const [voiceRate, setVoiceRate] = useState(madrasah?.voice_rate || 0.45);

  const isSuperAdmin = role === 'super_admin' || Boolean((madrasah as any)?.is_super_admin);
  const canManageAutoReminder = !role || role === 'madrasah_admin' || role === 'super_admin' || role === 'manager' || isSuperAdmin;
  const [showAutoReminderModal, setShowAutoReminderModal] = useState(false);
  const [autoReminderSchedule, setAutoReminderSchedule] = useState<FeeReminderSchedule>(() =>
    extractFeeReminderSchedule(madrasah)
  );

  useEffect(() => {
    setAutoReminderSchedule(extractFeeReminderSchedule(madrasah));
  }, [madrasah?.id, madrasah?.config_json]);
  const canUseInternetVoiceCall = React.useMemo(() => {
    const cfg = parseConfigJson(madrasah?.config_json);
    return (
      isSuperAdmin ||
      hasInternetVoicePermission(madrasah, isSuperAdmin) ||
      Boolean(cfg?.features?.internet_voice_call)
    );
  }, [madrasah, isSuperAdmin]);
  const internetVoiceConfig = React.useMemo(
    () => getInternetVoiceFeatureConfig(madrasah),
    [madrasah]
  );
  const [approvedDueVoiceTemplate, setApprovedDueVoiceTemplate] = useState<any | null>(null);
  const [sendingDueVoice, setSendingDueVoice] = useState(false);

  useEffect(() => {
    if (
      !canUseInternetVoiceCall ||
      !internetVoiceConfig.dueFeeEnabled ||
      !internetVoiceConfig.dueFeeTemplateId ||
      !isValidUUID(institutionId)
    ) {
      setApprovedDueVoiceTemplate(null);
      return;
    }
    let mounted = true;
    const loadDueVoiceTemplate = async () => {
      const primaryRes = await supabase
        .from('voice_templates')
        .select('id, institution_id, title, admin_status, status, provider_status')
        .eq('id', internetVoiceConfig.dueFeeTemplateId)
        .or(`institution_id.eq.${institutionId},and(institution_id.is.null,admin_status.eq.approved),and(institution_id.is.null,status.eq.approved)`)
        .maybeSingle();

      let data: any = primaryRes.data;
      if (primaryRes.error && (primaryRes.error.code === '42703' || String(primaryRes.error.message || '').toLowerCase().includes('status'))) {
        const fallbackRes = await supabase
          .from('voice_templates')
          .select('id, institution_id, title, admin_status, provider_status')
          .eq('id', internetVoiceConfig.dueFeeTemplateId)
          .or(`institution_id.eq.${institutionId},and(institution_id.is.null,admin_status.eq.approved)`)
          .maybeSingle();
        data = fallbackRes.data;
      }

      if (!mounted) return;
      if (data && (data.admin_status || (data as any).status || data.provider_status || 'approved') === 'approved') {
        setApprovedDueVoiceTemplate(data);
      } else {
        setApprovedDueVoiceTemplate(null);
      }
    };
    loadDueVoiceTemplate();
    return () => {
      mounted = false;
    };
  }, [institutionId, canUseInternetVoiceCall, internetVoiceConfig.dueFeeEnabled, internetVoiceConfig.dueFeeTemplateId]);

  const passedClassesLength = classes?.length;
  const allowedClassesJson = JSON.stringify(profile?.permissions?.allowed_classes || []);

  useEffect(() => {
    if (classes && classes.length > 0) {
      setLocalClasses(classes);
    } else if (isValidUUID(institutionId)) {
      requestManager.cachedFetch(
        'classes',
        (q) => q.select('id, class_name').eq('institution_id', institutionId).order('class_name'),
        `classes:${institutionId}`
      ).then(({ data }) => {
        if (data) {
          let filteredClasses = data;
          if (role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0) {
            filteredClasses = data.filter(cls => profile.permissions?.allowed_classes?.includes(cls.id));
          }
          setLocalClasses(filteredClasses);
        }
      });
    }
  }, [institutionId, passedClassesLength, role, allowedClassesJson]);

  const [isRevalidating, setIsRevalidating] = useState(false);
  const prevRefreshKeyRef = useRef<number>(refreshKey ?? 0);
  const prevActiveYearIdRef = useRef<string | undefined>(activeYear?.id);
  const isFetchingAnalyticsRef = useRef(false);
  const lastAnalyticsCompletedAtRef = useRef(0);
  const examMonthsKey = JSON.stringify(parseConfigJson(madrasah?.config_json)?.fee_structure_exam_months || null);

  useEffect(() => {
    if (activeYear?.id && activeYear.id !== prevActiveYearIdRef.current) {
      prevActiveYearIdRef.current = activeYear.id;
      if (initialMonth) {
        setSelectedMonth(initialMonth);
      }
    }
  }, [activeYear?.id, initialMonth]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const currentRefreshKey = refreshKey ?? 0;
      if (currentRefreshKey > 0 && currentRefreshKey !== prevRefreshKeyRef.current) {
        prevRefreshKeyRef.current = currentRefreshKey;
        await Promise.all([
          requestManager.invalidate(`fetch_all:ledger:ledger_analytics:${institutionId}`),
          requestManager.invalidate(`fetch:fee_structures:fee_structs:${institutionId}`),
          requestManager.invalidate(`fetch_all:students:students:${institutionId}`),
          requestManager.invalidate(`fetch_all:student_fee_settings:fee_settings:${institutionId}`),
          requestManager.invalidate('rpc:get_fee_reminder_list'),
        ]);
        if (!cancelled) {
          fetchAnalytics(true);
          fetchTemplates();
        }
        return;
      }
      prevRefreshKeyRef.current = currentRefreshKey;
      fetchAnalytics();
      fetchTemplates();
    };
    run();

    const keys = [
      `fee_structs:${institutionId}`,
      `students:${institutionId}`,
      `fee_settings:${institutionId}`,
      `ledger:${institutionId}`
    ];
    const unsubs = keys.map(k =>
      requestManager.subscribe(k, () => {
        if (cancelled) return;
        if (isFetchingAnalyticsRef.current || Date.now() - lastAnalyticsCompletedAtRef.current < 2000) {
          return;
        }
        fetchAnalytics(true);
      })
    );
    return () => {
      cancelled = true;
      unsubs.forEach(u => u());
    };
  }, [institutionId, selectedMonth, selectedReminderMonth, selectedReminderClassId, selectedYear, selectedDate, dateRange, viewMode, selectedClassId, refreshKey, activeYear?.id, examMonthsKey, localClasses.length]);

  const fetchTemplates = async () => {
    if (!isValidUUID(institutionId)) return;
    const { data } = await requestManager.cachedFetch(
      'sms_templates',
      (q) => q.select('id, body, title, created_at').eq('institution_id', institutionId).order('created_at', { ascending: false }),
      `templates:${institutionId}`
    );
    if (data) setTemplates(data);
  };

  const fetchAnalytics = async (isBackground = false) => {
    if (!isValidUUID(institutionId)) return;
    if (isBackground && (isFetchingAnalyticsRef.current || Date.now() - lastAnalyticsCompletedAtRef.current < 2000)) {
      return;
    }
    isFetchingAnalyticsRef.current = true;
    if (!isBackground) {
      if (!stats) setLoading(true); 
    } else {
      setIsRevalidating(true);
    }
    
    try {
      const parsedConfig = parseConfigJson(madrasah?.config_json);
      const activeYearId = activeYear?.id || parsedConfig?.active_academic_year_id;
      const examMonthsMap: Record<string, string[]> = parsedConfig?.fee_structure_exam_months || {};

      const isStructureActiveInMonth = (structure: any, monthStr: string): boolean => {
        const isExpired = structure.due_date && structure.due_date.slice(0, 7) < monthStr;
        const isNotStarted = structure.start_date && structure.start_date.slice(0, 7) > monthStr;
        if (isExpired || isNotStarted) return false;
        const configuredExamMonths = examMonthsMap[structure.id];
        if (Array.isArray(configuredExamMonths) && configuredExamMonths.length > 0) {
          const monthPart = monthStr.slice(5, 7);
          const normalized = configuredExamMonths.map((em: any) => String(em).trim());
          if (!normalized.includes(monthPart) && !normalized.includes(monthStr)) {
            return false;
          }
        }
        return true;
      };

      let dateFilter = selectedMonth;
      if (viewMode === 'daily') dateFilter = selectedDate;
      else if (viewMode === 'yearly') dateFilter = selectedYear;
      else if (viewMode === 'custom') dateFilter = '';
      
      const isDateInRange = (dateStr: string) => {
        if (viewMode === 'custom') {
           if (!dateRange.start || !dateRange.end) return true;
           return dateStr >= dateRange.start && dateStr <= dateRange.end;
        }
        return dateStr.startsWith(dateFilter);
      };

      // Use requestManager for cached data fetches
      const [structuresRes, studentsRes, settingsRes, ledgerRes] = await Promise.all([
        requestManager.cachedFetch('fee_structures', (q) => q.select('id, fee_name, amount, class_id, start_date, due_date, academic_year_id').eq('institution_id', institutionId), `fee_structs:${institutionId}`),
        requestManager.cachedFetchAll('students', (q) => q.select('id, student_name, class_id, academic_year_id, guardian_phone, roll, notes, is_active').eq('institution_id', institutionId).order('id', { ascending: true }), `students:${institutionId}`),
        requestManager.cachedFetchAll('student_fee_settings', (q) => q.select('student_id, fee_structure_id, is_enabled, custom_amount').eq('institution_id', institutionId).order('id', { ascending: true }), `fee_settings:${institutionId}`),
        requestManager.cachedFetchAll('ledger', (q) => {
            let query = q.select('id, transaction_date, amount, type, category, description')
                         .eq('institution_id', institutionId);
            
            // For analytics, we should see entries that might be related to the selected period
            // We fetch a wider range to catch payments made for a month but on a different date
            const startOfFetch = activeYear?.start_date || `${selectedYear}-01-01`;
            const endOfFetch = activeYear?.end_date || `${selectedYear}-12-31`;

            if (viewMode === 'custom') {
                if (dateRange.start) query = query.gte('transaction_date', dateRange.start);
                if (dateRange.end) query = query.lte('transaction_date', dateRange.end);
            } else if (viewMode === 'daily') {
                query = query.eq('transaction_date', selectedDate);
            } else {
                // Fetch full year for monthly/yearly to catch cross-month payments
                query = query.gte('transaction_date', startOfFetch).lte('transaction_date', endOfFetch);
            }
            
            return query.order('transaction_date', { ascending: false }).order('id', { ascending: false });
        }, `ledger_analytics:${institutionId}:${activeYear?.id || selectedYear}:${viewMode === 'custom' ? dateRange.start + dateRange.end : (viewMode === 'daily' ? selectedDate : 'year')}`)
      ]);

      if (!structuresRes.data) return;
      const structures = structuresRes.data.filter(
        (fs: any) => !activeYearId || !fs.academic_year_id || fs.academic_year_id === activeYearId
      );

      let students = studentsRes.data?.filter((s: any) => s.is_active !== false);
      if (activeYearId) {
        students = students?.filter(s => s.academic_year_id === activeYearId || !s.academic_year_id);
      }
      if (selectedClassId !== 'all') {
        students = students?.filter(s => s.class_id === selectedClassId);
      }

      const allSettings = settingsRes.data;
      const ledger = ledgerRes.data;

      // Map ALL students to their classes for accurate filtering even when students list is filtered
      const fullStudentClassMap: Record<string, string> = {};
      studentsRes.data?.forEach(s => {
        fullStudentClassMap[s.student_name] = s.class_id;
      });

      const studentCounts: Record<string, number> = {};
      const studentClassMap: Record<string, string> = {};
      
      students?.forEach(s => {
        studentCounts[s.class_id] = (studentCounts[s.class_id] || 0) + 1;
        studentClassMap[s.student_name] = s.class_id;
      });

      let totalExpected = 0;
      let totalCollected = 0;
      let totalExpense = 0;
      let totalIncome = 0;

      const resolveClassIdFromLedger = (
        studentInfoStr: string,
        studentNameStr: string,
        fallbackMap: Record<string, string>
      ): string | undefined => {
        const match = studentInfoStr.match(/\((.*?)\s*\|/);
        const classNameFromDesc = match ? match[1].trim() : null;
        if (classNameFromDesc && localClasses.length > 0) {
          const matchedClass = localClasses.find(
            (c) => c.class_name.trim().toLowerCase() === classNameFromDesc.toLowerCase()
          );
          if (matchedClass?.id) return matchedClass.id;
        }
        return fallbackMap[studentNameStr];
      };

      if (ledger) {
        let filteredLedger = ledger.filter(l => isDateInRange(l.transaction_date));
        
        if (selectedClassId !== 'all') {
          filteredLedger = filteredLedger.filter(l => {
            // Expenses are general, exclude when class filter is active
            if (l.type === 'expense') return false;
            
            const isStudentFee = l.category === 'Student Fee' || 
                                 l.category === 'শিক্ষার্থী ফি' || 
                                 l.category?.includes('Fee') || 
                                 l.category?.includes('ফি') || 
                                 l.description?.includes('FEE_ID:');
            
            if (!isStudentFee) return false;

            const parts = l.description.split(' - ');
            if (parts.length < 2) return false;
            const studentInfo = parts.slice(1).join(' - ');
            const studentName = studentInfo.split(' (')[0].trim();
            
            return resolveClassIdFromLedger(studentInfo, studentName, fullStudentClassMap) === selectedClassId;
          });
        }
        
        setLedgerHistory(filteredLedger);

        // Calculate Expenses and Total Income from the filtered ledger
        filteredLedger.forEach(l => {
          if (l.type === 'expense') {
            totalExpense += l.amount;
          } else if (l.type === 'income') {
            totalIncome += l.amount;
          }
        });
      }

      // 4. Process Data
      const breakdownMap: Record<string, { expected: number, collected: number, students: number, transactions: number }> = {};

      structures.forEach(s => {
        // filter structures by selected class if needed
        if (selectedClassId !== 'all' && s.class_id !== null && s.class_id !== selectedClassId) return;

        // Calculate active months respecting start_date, due_date, and fee_structure_exam_months
        let activeMonthsCount = 0;
        const acStart = activeYear?.start_date ? new Date(activeYear.start_date) : new Date(new Date().getFullYear(), 0, 1);
        const startMonthIdx = acStart.getFullYear() === parseInt(selectedYear) ? acStart.getMonth() + 1 : 1;
        
        if (viewMode === 'yearly') {
            for (let m = startMonthIdx; m <= 12; m++) {
                const mStr = `${selectedYear}-${String(m).padStart(2, '0')}`;
                if (isStructureActiveInMonth(s, mStr)) activeMonthsCount++;
            }
        } else {
            const evalMonth = selectedMonth;
            if (isStructureActiveInMonth(s, evalMonth)) activeMonthsCount = 1;
        }
        if (activeMonthsCount === 0) return;

        let count = 0;
        let total = 0;
        const multiplier = activeMonthsCount;

        if (s.class_id === null) {
          students?.forEach(st => {
            const setting = allSettings?.find(as => as.student_id === st.id && as.fee_structure_id === s.id);
            if (setting ? setting.is_enabled : true) {
                count++;
                const amountToCharge = setting?.custom_amount !== undefined && setting?.custom_amount !== null ? Number(setting.custom_amount) : Number(s.amount);
                total += amountToCharge * multiplier;
            }
          });
        } else {
          students?.forEach(st => {
            if (st.class_id !== s.class_id) return;
            const setting = allSettings?.find(as => as.student_id === st.id && as.fee_structure_id === s.id);
            if (setting ? setting.is_enabled : true) {
                count++;
                const amountToCharge = setting?.custom_amount !== undefined && setting?.custom_amount !== null ? Number(setting.custom_amount) : Number(s.amount);
                total += amountToCharge * multiplier;
            }
          });
        }
            
        const feeName = s.fee_name.trim();
        if (!breakdownMap[feeName]) {
          breakdownMap[feeName] = { expected: 0, collected: 0, students: 0, transactions: 0 };
        }
        breakdownMap[feeName].expected += total;
        breakdownMap[feeName].students += count;
        totalExpected += total;
      });

      // Process Collections
      ledger?.forEach(l => {
        if (l.type !== 'income') return;
        
        const isStudentFee = l.category === 'Student Fee' || 
                             l.category === 'শিক্ষার্থী ফি' || 
                             l.category?.includes('Fee') || 
                             l.category?.includes('ফি') || 
                             l.description?.includes('FEE_ID:') || 
                             (l.description?.includes('(') && l.description?.includes('|'));
        if (!isStudentFee) return;

        const monthsInDesc = parseMonthsFromDesc(l.description || '', l.transaction_date, selectedYear);
        
        let includeInAnalytics = false;
        let amountToUse = l.amount;

        if (viewMode === 'monthly') {
            if (monthsInDesc.includes(selectedMonth)) {
                includeInAnalytics = true;
                amountToUse = l.amount / Math.max(1, monthsInDesc.length);
            }
        } else if (viewMode === 'yearly') {
            const yearMonths = monthsInDesc.filter(m => m.startsWith(selectedYear));
            if (yearMonths.length > 0) {
                includeInAnalytics = true;
                amountToUse = (l.amount / Math.max(1, monthsInDesc.length)) * yearMonths.length;
            }
        } else if (viewMode === 'daily') {
            if (l.transaction_date === selectedDate) {
                includeInAnalytics = true;
            }
        } else if (viewMode === 'custom') {
            if (isDateInRange(l.transaction_date)) {
                includeInAnalytics = true;
            }
        }

        if (!includeInAnalytics) return;

        const parts = l.description.split(' - ');
        if (parts.length < 2) return;
        const feePart = parts[0];
        const studentInfo = parts.slice(1).join(' - ');
        const studentName = studentInfo.split(' (')[0].trim();
        const classId = resolveClassIdFromLedger(studentInfo, studentName, studentClassMap) || fullStudentClassMap[studentName];
        if (selectedClassId !== 'all' && classId !== selectedClassId) return;
        const fees = feePart.split(',').map(f => f.trim()).filter(Boolean);
        let totalStructureAmount = 0;
        const matchedStructures: any[] = [];
        fees.forEach(f => {
            const normalizedF = (f || '').toLowerCase().trim();
            if (!normalizedF) return;
            const structure = structures.find(s => {
                const sName = (s.fee_name || '').toLowerCase().trim();
                return (sName === normalizedF || sName.includes(normalizedF) || normalizedF.includes(sName)) && 
                       (s.class_id === null || (classId && s.class_id === classId));
            }) || structures.find(s => {
                const sName = (s.fee_name || '').toLowerCase().trim();
                return sName === normalizedF || sName.includes(normalizedF) || normalizedF.includes(sName);
            });

            if (structure) {
                totalStructureAmount += Number(structure.amount) || 0;
                matchedStructures.push(structure);
            }
        });

        if (matchedStructures.length > 0) {
            matchedStructures.forEach(structure => {
                const feeName = structure.fee_name.trim();
                if (!breakdownMap[feeName]) {
                    breakdownMap[feeName] = { expected: 0, collected: 0, students: 0, transactions: 0 };
                }
                breakdownMap[feeName].transactions += 1;
                const ratio = totalStructureAmount > 0 ? ((Number(structure.amount) || 0) / totalStructureAmount) : (1 / matchedStructures.length);
                const allocatedAmount = amountToUse * ratio;
                breakdownMap[feeName].collected += allocatedAmount;
            });
            totalCollected += amountToUse;
        } else {
            const breakdownKeys = Object.keys(breakdownMap);
            const targetFeeNames: string[] = [];

            fees.forEach(rawFee => {
                const cleanedFee = rawFee.replace(/^\[.*?\]\s*/, '').trim();
                if (!cleanedFee) return;
                const normF = cleanedFee.toLowerCase();
                const matchedKey = breakdownKeys.find(k => {
                    const normK = k.toLowerCase().trim();
                    return normK === normF || normK.includes(normF) || normF.includes(normK);
                });
                targetFeeNames.push(matchedKey || cleanedFee);
            });

            if (targetFeeNames.length > 0) {
                const perFeeAmount = amountToUse / targetFeeNames.length;
                targetFeeNames.forEach(feeName => {
                    if (!breakdownMap[feeName]) {
                        breakdownMap[feeName] = { expected: 0, collected: 0, students: 0, transactions: 0 };
                    }
                    breakdownMap[feeName].transactions += 1;
                    breakdownMap[feeName].collected += perFeeAmount;
                });
            } else if (breakdownKeys.length > 0) {
                const fallbackKey = breakdownKeys[0];
                breakdownMap[fallbackKey].transactions += 1;
                breakdownMap[fallbackKey].collected += amountToUse;
            }
            totalCollected += amountToUse;
        }
      });

      const breakdownList = Object.entries(breakdownMap).map(([name, data]) => ({
        name,
        expected: Math.round(data.expected),
        collected: Math.round(data.collected),
        students: data.students,
        transactions: data.transactions
      }));
      setBreakdown(breakdownList);

      setStats({
        expected_income: Math.round(totalExpected),
        prediction: Math.round(totalCollected),
        total_expense: Math.round(totalExpense),
        total_income: Math.round(totalIncome),
        net_income: Math.round(totalIncome - totalExpense),
        collection_rate: totalExpected > 0 ? ((totalCollected / totalExpected) * 100).toFixed(1) : '0'
      });

      if (viewMode === 'monthly') {
        const { data: remindersData, error: remError } = await requestManager.cachedRpc('get_fee_reminder_list', { 
          p_institution_id: institutionId, 
          p_month: selectedReminderMonth,
          p_academic_year_id: null 
        });
        if (remindersData) {
            const getExpectedForStudentAndMonth = (studentId: string, classId: string, monthStr: string, accStartDate: string) => {
              let totalExpectedVal = 0;
              structures.forEach(s => {
                if (s.class_id !== null && s.class_id !== classId) return;

                const isBeforeAccStart = accStartDate && monthStr < accStartDate.slice(0, 7);
                if (!isStructureActiveInMonth(s, monthStr) || isBeforeAccStart) return;

                const setting = allSettings?.find(as => as.student_id === studentId && as.fee_structure_id === s.id);
                if (setting ? setting.is_enabled : true) {
                  const amountToCharge = setting?.custom_amount !== undefined && setting?.custom_amount !== null ? Number(setting.custom_amount) : Number(s.amount);
                  totalExpectedVal += amountToCharge;
                }
              });
              return totalExpectedVal;
            };

            const activeStudents = students || [];
            const filteredReminders = remindersData
              .map((r: any) => {
                const student = activeStudents.find(st => st.id === r.student_id);
                if (!student) return null;
                
                // Filter by Class if selected
                if (selectedReminderClassId !== 'all' && student.class_id !== selectedReminderClassId) return null;
                
                const accMatch = student.notes?.match(/\[ACC_START:(.*?)\]/);
                const accStartDate = accMatch ? accMatch[1] : '';

                const expected = getExpectedForStudentAndMonth(student.id, student.class_id, selectedReminderMonth, accStartDate);
                const paid = Number(r.total_paid) || 0;
                const balance_due = Math.max(0, expected - paid);
                
                return {
                  ...r,
                  total_payable: expected,
                  balance_due: balance_due,
                  reminder_type: expected > 0 ? (balance_due > (expected * 0.8) ? 'final' : (balance_due > (expected * 0.4) ? 'strong' : 'soft')) : 'soft'
                };
              })
              .filter((r: any) => r !== null && r.balance_due > 0);

            setReminders(filteredReminders || []);
        } else {
            setReminders([]);
        }
      } else {
        setReminders([]);
      }

    } catch (err) {
      console.error('Smart Fee Analytics Error:', err);
    } finally {
      isFetchingAnalyticsRef.current = false;
      lastAnalyticsCompletedAtRef.current = Date.now();
      setLoading(false);
      setIsRevalidating(false);
    }
  };

  const fetchVoices = async () => {
    setIsFetchingVoices(true);
    try {
      let vRate = madrasah?.voice_rate;
      if (!vRate) {
        const { data: sysSettings } = await supabase.from('system_settings').select('voice_rate').eq('id', '00000000-0000-0000-0000-000000000001').single();
        if (sysSettings?.voice_rate) vRate = sysSettings.voice_rate;
      }
      setVoiceRate(vRate || 0.45);

      let resolvedVoices: any[] = [];
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(`/api/awaj?action=templates&institution_id=${encodeURIComponent(institutionId)}`, { headers });
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json.templates)) {
            resolvedVoices = json.templates;
          }
        }
      } catch (apiErr) {
        console.warn('SmartFeeAnalytics voice templates backend fetch fallback:', apiErr);
      }

      if (resolvedVoices.length === 0) {
        const primaryRes = await supabase
          .from('voice_templates')
          .select('id, institution_id, provider_voice_name, title, admin_status, status, provider_status')
          .or(`institution_id.eq.${institutionId},and(institution_id.is.null,admin_status.eq.approved),and(institution_id.is.null,status.eq.approved)`)
          .order('created_at', { ascending: false });

        let localVoices: any[] | null = primaryRes.data;
        if (primaryRes.error && (primaryRes.error.code === '42703' || String(primaryRes.error.message || '').toLowerCase().includes('status'))) {
          const fallbackRes = await supabase
            .from('voice_templates')
            .select('id, institution_id, provider_voice_name, title, admin_status, provider_status')
            .or(`institution_id.eq.${institutionId},and(institution_id.is.null,admin_status.eq.approved)`)
            .order('created_at', { ascending: false });
          localVoices = fallbackRes.data;
        }

        if (localVoices && localVoices.length > 0) {
          resolvedVoices = localVoices.map((row: any) => ({
            ...row,
            is_global: row.institution_id === null || String(row.provider_voice_name || '').startsWith('[GLOBAL] ')
          }));
        }
      }

      resolvedVoices = resolvedVoices.filter(v => (v.admin_status || v.status || 'approved') === 'approved');

      setVoices(resolvedVoices);
      if (resolvedVoices.length > 0) {
        setSelectedVoiceId(resolvedVoices[0].id);
      }
      setShowVoiceModal(true);
    } catch (err) {
      console.error('Error fetching voices:', err);
      setStatusModal({ show: true, type: 'error', title: lang === 'bn' ? 'ব্যর্থ হয়েছে' : 'Failed', message: lang === 'bn' ? 'ভয়েস লোড করতে সমস্যা হয়েছে।' : 'Failed to load voices.' });
    } finally {
      setIsFetchingVoices(false);
    }
  };

  const sendVoiceBroadcast = async () => {
    if (!selectedVoiceId || reminders.length === 0) return;
    setSending(true);
    try {
      const voice = voices.find(v => v.id === selectedVoiceId);
      if (!voice) throw new Error('Selected voice not found.');

      const phoneNumbers = reminders.map(r => r.guardian_phone).filter(Boolean);
      if (phoneNumbers.length === 0) throw new Error('No valid phone numbers found.');

      const estimatedCost = phoneNumbers.length * voiceRate;
      const authHeaders = await getAuthHeaders();
      let { data: instData } = await supabase.from('institutions').select('balance, voice_sender_id').eq('id', institutionId).maybeSingle();
      if (!instData && authHeaders.Authorization) {
        const wRes = await fetch(`/api/awaj?action=wallet_balance&institution_id=${encodeURIComponent(institutionId)}`, {
          headers: authHeaders
        });
        if (wRes.ok) {
          const wJson = await wRes.json();
          instData = {
            balance: typeof wJson.balance === 'number' ? wJson.balance : (madrasah?.balance || 0),
            voice_sender_id: wJson.voice_sender_id || madrasah?.voice_sender_id || null
          };
        }
      }
      if (!instData && madrasah) {
        instData = { balance: madrasah.balance || 0, voice_sender_id: madrasah.voice_sender_id || null };
      }
      
      if (!instData || instData.balance < estimatedCost) {
        throw new Error(lang === 'bn' ? `পর্যাপ্ত ব্যালেন্স নেই। প্রয়োজন: ${estimatedCost} ৳, আছে: ${instData?.balance || 0} ৳` : `Insufficient balance. Required: ${estimatedCost} ৳, Available: ${instData?.balance || 0} ৳`);
      }

      let sNumber = instData.voice_sender_id;
      
      if (!sNumber) {
        try {
          // Fallback: try to fetch first available sender from API
          const sHeaders = await getAuthHeaders();
          const sRes = await fetch('/api/awaj/senders', { headers: sHeaders });
          if (sRes.ok) {
            const sData = await sRes.json();
            const sList = Array.isArray(sData) ? sData : (sData.senders || sData.data || []);
            if (sList.length > 0) {
              sNumber = (sList[0].callingNumber || sList[0].caller_id || sList[0].id || '').toString();
            }
          }
        } catch (sErr) {
          console.warn('Failed to fetch fallback sender ID:', sErr);
        }
      }

      if (!sNumber) throw new Error(lang === 'bn' ? 'কোনো সেন্ডার আইডি খুঁজে পাওয়া যায়নি। অনুগ্রহ করে সেটিংস থেকে সেট করুন।' : 'No Sender ID found. Please configure it in settings.');

      // Ensure sender is in 8801... format
      sNumber = sNumber.toString();
      const sDigits = sNumber.replace(/[^0-9]/g, '');
      if (sDigits.length === 11 && sDigits.startsWith('01')) {
        sNumber = '88' + sDigits;
      } else if (sDigits.length === 13 && sDigits.startsWith('8801')) {
        sNumber = sDigits;
      } else if (sDigits.length === 10 && sDigits.startsWith('1')) {
        sNumber = '880' + sDigits;
      }

      const voiceName = voice.provider_voice_name || voice.title;
      const requestId = crypto.randomUUID();

      // Normalize phone numbers: 11 digits (01...)
      const uniqueNormalizedPhoneNumbers = [...new Set(phoneNumbers
        .map(phone => {
          if (!phone) return '';
          const digits = phone.replace(/[^0-9]/g, '');
          if (digits.length === 11 && digits.startsWith('01')) return digits;
          if (digits.length === 13 && digits.startsWith('8801')) return digits.substring(2);
          if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
          return digits;
        })
        .filter(p => p && p.length === 11 && p.startsWith('01')))];

      if (uniqueNormalizedPhoneNumbers.length === 0) {
        throw new Error(lang === 'bn' ? 'কোনো সঠিক মোবাইল নম্বর (০১৭xxx...) পাওয়া যায়নি।' : 'No valid 11-digit phone numbers (01...) found.');
      }

      // Re-evaluate estimation by unique length
      const actualEstimatedCost = uniqueNormalizedPhoneNumbers.length * voiceRate;
      if (instData.balance < actualEstimatedCost) {
        throw new Error(lang === 'bn' ? `পর্যাপ্ত ব্যালেন্স নেই। প্রয়োজন: ${actualEstimatedCost} ৳, আছে: ${instData.balance || 0} ৳` : `Insufficient balance. Required: ${actualEstimatedCost} ৳, Available: ${instData.balance || 0} ৳`);
      }

      const payload = {
        request_id: requestId,
        voice: voiceName, 
        voice_id: voice.id,
        voice_template_id: voice.id,
        file_url: voice.file_url,
        voices: voice.file_url ? [voice.file_url] : undefined,
        sender: sNumber,
        phone_numbers: uniqueNormalizedPhoneNumbers,
        retry: 1,
        retry_count: 1,
        retries: 1
      };

      const broadcastHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const response = await fetch('/api/awaj/broadcast', {
        method: 'POST',
        headers: broadcastHeaders,
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        let errorMessage = errorData.error || errorData.message || `Failed to send broadcast (API Error ${response.status})`;
        if (errorData.details) {
          const details = typeof errorData.details === 'string' ? errorData.details : JSON.stringify(errorData.details);
          errorMessage += ` - ${details}`;
        }
        throw new Error(errorMessage);
      }

      const result = await response.json();
      const campaignId = result.broadcast?.id || result.campaign_id || result.id || result.data?.id || result.data?.campaign_id || result.request_id || requestId;

      // Save to Supabase & deduct balance via authenticated backend endpoint (immune to branch RLS)
      const recordHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });
      if (recordHeaders.Authorization) {
        const recordRes = await fetch('/api/awaj', {
          method: 'POST',
          headers: recordHeaders,
          body: JSON.stringify({
            action: 'record_broadcast',
            institution_id: institutionId,
            voice_template_id: selectedVoiceId,
            total_numbers: uniqueNormalizedPhoneNumbers.length,
            estimated_cost: actualEstimatedCost,
            status: 'pending',
            provider_campaign_id: campaignId.toString(),
            deduct_balance: true,
            deduct_amount: actualEstimatedCost
          })
        });
        const recordJson = await recordRes.json().catch(() => ({}));
        if (!recordRes.ok) {
          throw new Error(recordJson.error || 'Failed to record voice broadcast');
        }
      } else {
        const { error: deductError } = await supabase.rpc('deduct_balance', {
          p_institution_id: institutionId,
          p_amount: actualEstimatedCost
        });
        if (deductError) throw deductError;

        const { error: insertErr } = await supabase.from('voice_broadcasts').insert({
          institution_id: institutionId,
          voice_template_id: selectedVoiceId,
          total_numbers: uniqueNormalizedPhoneNumbers.length,
          estimated_cost: actualEstimatedCost,
          status: 'pending',
          provider_campaign_id: campaignId.toString()
        });
        if (insertErr) throw insertErr;
      }

      setStatusModal({ show: true, type: 'success', title: lang === 'bn' ? 'সফল হয়েছে' : 'Success', message: lang === 'bn' ? 'ভয়েস কল সফলভাবে পাঠানো হয়েছে' : 'Voice broadcast sent successfully' });
      setShowVoiceModal(false);
    } catch (err: any) {
      setStatusModal({ show: true, type: 'error', title: lang === 'bn' ? 'ব্যর্থ হয়েছে' : 'Error', message: err.message || 'Failed to send voice broadcast' });
    } finally {
      setSending(false);
    }
  };

  const sendDueInternetVoiceCall = async () => {
    if (sendingDueVoice) return;
    if (!approvedDueVoiceTemplate) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ভয়েস টেমপ্লেট প্রয়োজন' : 'Voice Template Required',
        message: lang === 'bn'
          ? 'অ্যাকাউন্ট -> অটোমেশন ও পারমিশন থেকে সুপার অ্যাডমিন অনুমোদিত একটি ভয়েস টেমপ্লেট নির্বাচন করুন।'
          : 'Please select a Super Admin approved voice template in Account -> Automation & Permissions.'
      });
      return;
    }

    if (reminders.length === 0) {
      setStatusModal({
        show: true,
        type: 'warning',
        title: lang === 'bn' ? 'কোনো বকেয়া শিক্ষার্থী নেই' : 'No Due Students',
        message: lang === 'bn'
          ? 'বর্তমান তালিকায় কোনো বকেয়া শিক্ষার্থী পাওয়া যায়নি।'
          : 'No students with due balance found.'
      });
      return;
    }

    const studentIds = Array.from(
      new Set(reminders.map(r => r.student_id).filter(Boolean))
    ) as string[];

    const targetPhones = Array.from(
      new Set(
        reminders
          .map(r => {
            if (!r.guardian_phone) return '';
            const digits = String(r.guardian_phone).replace(/[^0-9]/g, '');
            if (digits.length === 11 && digits.startsWith('01')) return digits;
            if (digits.length === 13 && digits.startsWith('8801')) return digits.substring(2);
            if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
            return digits;
          })
          .filter(p => p && p.length === 11 && p.startsWith('01'))
      )
    );

    if (studentIds.length === 0 && targetPhones.length === 0) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'সঠিক প্রাপক পাওয়া যায়নি' : 'No Valid Recipients',
        message: lang === 'bn'
          ? 'বকেয়া শিক্ষার্থীদের কোনো সঠিক অভিভাবক নম্বর পাওয়া যায়নি।'
          : 'No valid student IDs or guardian phone numbers found.'
      });
      return;
    }

    setSendingDueVoice(true);
    try {
      const resJson = await sendInternetVoiceBroadcast({
        institutionId,
        voiceTemplateId: approvedDueVoiceTemplate.id,
        studentIds,
        targetPhones,
        title: 'বকেয়া ফি রিমাইন্ডার ভয়েস কল',
        body: lang === 'bn'
          ? `${madrasah?.name || 'প্রতিষ্ঠান'} থেকে বকেয়া ফি পরিশোধের জন্য একটি জরুরি ভয়েস রিমাইন্ডার এসেছে।`
          : `Fee due reminder voice alert from ${madrasah?.name || 'Institution'}.`
      });

      setShowVoiceModal(false);
      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'ইন্টারনেট ভয়েস কল পাঠানো হয়েছে' : 'Internet Voice Call Sent',
        message: lang === 'bn'
          ? `মোট ${resJson.total_targets} জন বকেয়া শিক্ষার্থীর অভিভাবককে ফ্রি ইন্টারনেট ভয়েস কল পাঠানো হয়েছে (${resJson.pushed_devices_count}টি ডিভাইসে পুশ)। খরচ: ০ টাকা।`
          : `Sent free internet voice reminder to ${resJson.total_targets} recipients (${resJson.pushed_devices_count} devices pushed). Cost: 0 BDT.`
      });
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ হয়েছে' : 'Failed',
        message: err?.message || (lang === 'bn' ? 'ফ্রি ইন্টারনেট ভয়েস কল পাঠানো যায়নি।' : 'Failed to send free internet voice call.')
      });
    } finally {
      setSendingDueVoice(false);
    }
  };

  const sendBulkReminder = async (type: 'native' | 'system') => {
    if (reminders.length === 0) return;
    
    if (!selectedTemplate) {
        setStatusModal({ 
            show: true, 
            type: 'warning', 
            title: lang === 'bn' ? 'টেমপ্লেট নির্বাচন করুন' : 'Select Template', 
            message: lang === 'bn' ? 'দয়া করে একটি এসএমএস টেমপ্লেট নির্বাচন করুন' : 'Please select an SMS template' 
        });
        return;
    }

    const monthNamesBn = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
    const monthNamesEn = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const [yearStr, monthStr] = selectedReminderMonth.split('-');
    const monthIdx = parseInt(monthStr, 10) - 1;
    const formattedMonth = lang === 'bn' ? `${monthNamesBn[monthIdx]} ${yearStr}` : `${monthNamesEn[monthIdx]} ${yearStr}`;

    if (type === 'native') {
      const phones = reminders.map(r => r.guardian_phone).join(',');
      let body = selectedTemplate.body;
      
      // Simple variable replacement if using template
      body = body.replace(/\[month\]/g, '{month}')
                 .replace(/\[amount\]/g, '{due_amount}')
                 .replace(/\[name\]/g, '{student_name}');

      // For native SMS, we can only send one message to all, so we use the first student's data as a preview
      // But actually native SMS doesn't support shortcodes per recipient.
      // So we'll just use the first student's data for the native SMS body.
      const firstData = {
        student_name: reminders[0].student_name,
        month: formattedMonth,
        due_amount: Math.max(0, Number(reminders[0].balance_due)),
        institution_name: madrasah?.name || ''
      };
      const finalBody = ShortcodeService.replaceShortcodes(body, firstData);

      window.location.href = `sms:${phones}?body=${encodeURIComponent(finalBody)}`;
    } else {
      if (isSendingRef.current) return;
      isSendingRef.current = true;
      setSending(true);
      try {
        // Map reminders to Student-like objects for SMSService
        const pseudoStudents = reminders.map(r => ({
          id: r.student_id,
          student_name: r.student_name,
          guardian_phone: r.guardian_phone,
          institution_id: institutionId,
          month: formattedMonth,
          due_amount: Math.max(0, Number(r.balance_due))
        })) as any[];

        let body = selectedTemplate.body;
        
        // If using old style templates, convert them
        body = body.replace(/\[month\]/g, '{month}')
                   .replace(/\[amount\]/g, '{due_amount}')
                   .replace(/\[name\]/g, '{student_name}');

        await smsApi.sendBulk(institutionId, pseudoStudents, body);
        setStatusModal({ show: true, type: 'success', title: lang === 'bn' ? 'সফল হয়েছে' : 'Success', message: lang === 'bn' ? 'রিমাইন্ডার সফলভাবে পাঠানো হয়েছে' : 'Reminders sent successfully' });
      } catch (err: any) {
        setStatusModal({ show: true, type: 'error', title: lang === 'bn' ? 'ব্যর্থ হয়েছে' : 'Error', message: err.message || 'Failed to send SMS' });
      } finally {
        isSendingRef.current = false;
        setSending(false);
      }
    }
  };

  const handleDownloadPDF = async () => {
    if (!madrasah || !stats) return;
    let period = selectedMonth;
    if (viewMode === 'daily') period = selectedDate;
    else if (viewMode === 'yearly') period = selectedYear;
    else if (viewMode === 'custom') period = `${dateRange.start} - ${dateRange.end}`;
    try {
      const { generateAccountingReportPDF } = await import('utils/pdfGenerator');
      await generateAccountingReportPDF(
        madrasah,
        period,
        stats,
        breakdown,
        ledgerHistory,
        lang
      );
    } catch (err) {
      console.error("PDF Generation Error:", err);
      setStatusModal({ show: true, type: 'error', title: lang === 'bn' ? 'ব্যর্থ হয়েছে' : 'Error', message: lang === 'bn' ? 'পিডিএফ তৈরি করতে সমস্যা হয়েছে' : 'Failed to generate PDF' });
    }
  };

  if (!canViewReports) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center bg-white dark:bg-slate-800 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <AlertCircle size={44} className="text-amber-500 mb-3" />
        <h3 className="text-base font-bold text-slate-800 dark:text-white">
          {lang === 'bn' ? 'রিপোর্ট দেখার অনুমতি নেই' : 'No Permission to View Reports'}
        </h3>
        <p className="text-xs text-slate-500 mt-1 max-w-sm">
          {lang === 'bn' 
            ? 'আপনার অ্যাকাউন্টে হিসাব রিপোর্ট দেখার অনুমতি দেওয়া নেই। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।' 
            : 'You do not have permission to view accounting reports. Please contact the administrator.'}
        </p>
      </div>
    );
  }

  if (loading) return (
    <div className="flex justify-center py-10">
      <Loader2 className="animate-spin text-[#2563EB]" size={32} />
    </div>
  );

      let displayPeriod = selectedMonth;
      if (viewMode === 'daily') displayPeriod = selectedDate;
      else if (viewMode === 'yearly') displayPeriod = selectedYear;
      else if (viewMode === 'custom') displayPeriod = `${dateRange.start} - ${dateRange.end}`;

      return (
        <div className="space-y-6 animate-in fade-in duration-500">
      
      {/* Filters */}
      <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-4 rounded-2xl border shadow-sm flex flex-col md:flex-row gap-4 items-start md:items-center justify-between`}>
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900' : 'bg-slate-100'} p-1 rounded-xl flex overflow-x-auto no-scrollbar w-full md:w-auto shrink-0`}>
                <button 
                    onClick={() => setViewMode('daily')}
                    className={`px-3 md:px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${viewMode === 'daily' ? (madrasah?.theme === 'dark' ? 'bg-slate-800 shadow-sm text-blue-400' : 'bg-white shadow-sm text-blue-600') : 'text-slate-500 hover:text-slate-700'}`}
                >
                    {lang === 'bn' ? 'দৈনিক' : 'Daily'}
                </button>
                <button 
                    onClick={() => setViewMode('monthly')}
                    className={`px-3 md:px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${viewMode === 'monthly' ? (madrasah?.theme === 'dark' ? 'bg-slate-800 shadow-sm text-blue-400' : 'bg-white shadow-sm text-blue-600') : 'text-slate-500 hover:text-slate-700'}`}
                >
                    {localT.monthly[lang]}
                </button>
                <button 
                    onClick={() => setViewMode('yearly')}
                    className={`px-3 md:px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${viewMode === 'yearly' ? (madrasah?.theme === 'dark' ? 'bg-slate-800 shadow-sm text-blue-400' : 'bg-white shadow-sm text-blue-600') : 'text-slate-500 hover:text-slate-700'}`}
                >
                    {localT.yearly[lang]}
                </button>
                <button 
                    onClick={() => setViewMode('custom')}
                    className={`px-3 md:px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${viewMode === 'custom' ? (madrasah?.theme === 'dark' ? 'bg-slate-800 shadow-sm text-blue-400' : 'bg-white shadow-sm text-blue-600') : 'text-slate-500 hover:text-slate-700'}`}
                >
                    {lang === 'bn' ? 'কাস্টম' : 'Custom'}
                </button>
            </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-start md:justify-end">
            {viewMode === 'daily' && (
                <input 
                    type="date" 
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className={`px-4 py-2 border rounded-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/20 flex-1 sm:flex-none sm:w-auto ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
                />
            )}
            
            {viewMode === 'custom' && (
                <div className="flex items-center gap-1 flex-1 sm:flex-none sm:w-auto">
                    <input 
                        type="date" 
                        value={dateRange.start}
                        onChange={(e) => setDateRange(prev => ({...prev, start: e.target.value}))}
                        className={`flex-1 md:flex-none px-2 py-2 border rounded-l-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
                    />
                    <span className="text-slate-400">-</span>
                    <input 
                        type="date" 
                        value={dateRange.end}
                        onChange={(e) => setDateRange(prev => ({...prev, end: e.target.value}))}
                        className={`flex-1 md:flex-none px-2 py-2 border rounded-r-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
                    />
                </div>
            )}

            {viewMode === 'monthly' && (
                <input 
                    type="month" 
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    min={activeYear?.start_date ? activeYear.start_date.slice(0, 7) : undefined}
                    max={activeYear?.end_date ? activeYear.end_date.slice(0, 7) : undefined}
                    className={`px-4 py-2 border rounded-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/20 flex-1 sm:flex-none sm:w-auto ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
                />
            )}
            {viewMode === 'yearly' && (
                <select 
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(e.target.value)}
                    className={`px-4 py-2 border rounded-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/20 flex-1 sm:flex-none sm:w-auto ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
                >
                    {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                        <option key={y} value={y}>{y}</option>
                    ))}
                </select>
            )}

            <div className="flex items-center gap-2 flex-1 sm:flex-none justify-between sm:justify-end">
                <div className="flex items-center gap-2 flex-1 sm:flex-none">
                    <Filter size={16} className="text-slate-400 shrink-0" />
                    <select 
                        value={selectedClassId}
                        onChange={(e) => setSelectedClassId(e.target.value)}
                        className={`px-4 py-2 border rounded-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/20 flex-1 sm:flex-none sm:min-w-[150px] ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
                    >
                        <option value="all">{localT.allClasses[lang]}</option>
                        {localClasses.map(c => (
                            <option key={c.id} value={c.id}>{c.class_name}</option>
                        ))}
                    </select>
                </div>
                <button 
                onClick={handleDownloadPDF}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-sm shrink-0 ${madrasah?.theme === 'dark' ? 'bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30 border border-emerald-500/30' : 'bg-emerald-50 text-emerald-600 border border-emerald-100 hover:bg-emerald-100'}`}
                title={lang === 'bn' ? 'সারাংশ রিপোর্ট ডাউনলোড' : 'Download Summary Report'}
                >
                <Download size={16} />
                <span className="hidden lg:inline">{lang === 'bn' ? 'রিপোর্ট ডাউনলোড' : 'Download Report'}</span>
                </button>
            </div>
        </div>
      </div>

      {/* Stats Cards - Responsive Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {/* Expected Income */}
        <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-5 rounded-3xl border shadow-bubble hover:shadow-md transition-all group`}>
          <div className="flex items-center justify-between mb-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform ${madrasah?.theme === 'dark' ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-50 text-blue-500'}`}>
              <DollarSign size={24} />
            </div>
            <div className="text-right">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{t('expected_income', lang)}</p>
              <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#1E3A8A]'}`}>৳ {stats?.expected_income?.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}</h3>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] font-bold text-slate-400">
            <span>{localT.targetMonthly[lang]}</span>
            <span className="text-blue-500">{localT.goal100[lang]}</span>
          </div>
        </div>

        {/* Predicted Collection (Student Fees) */}
        <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-5 rounded-3xl border shadow-bubble hover:shadow-md transition-all group`}>
          <div className="flex items-center justify-between mb-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform ${madrasah?.theme === 'dark' ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-50 text-blue-500'}`}>
              <Download size={24} />
            </div>
            <div className="text-right">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'সংগৃহীত ফি' : 'Collected Fees'}</p>
              <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#1E3A8A]'}`}>৳ {stats?.prediction?.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}</h3>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between text-[9px] font-black uppercase text-slate-400">
              <span>{localT.progress[lang]}</span>
              <span>{Math.round((stats?.prediction / stats?.expected_income) * 100) || 0}%</span>
            </div>
            <div className={`h-2 w-full rounded-full overflow-hidden ${madrasah?.theme === 'dark' ? 'bg-slate-900' : 'bg-slate-100'}`}>
              <div 
                className="h-full bg-blue-500 transition-all duration-1000" 
                style={{ width: `${Math.min(100, (stats?.prediction / stats?.expected_income) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Total Income (All) */}
        <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-5 rounded-3xl border shadow-bubble hover:shadow-md transition-all group`}>
          <div className="flex items-center justify-between mb-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform ${madrasah?.theme === 'dark' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-emerald-50 text-emerald-500'}`}>
              <TrendingUp size={24} />
            </div>
            <div className="text-right">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{localT.totalIncome[lang]}</p>
              <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-emerald-400' : 'text-[#1E3A8A]'}`}>৳ {stats?.total_income?.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}</h3>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] font-bold text-slate-400">
            <span>{lang === 'bn' ? 'মোট আয়' : 'Total In'}</span>
            <span className="text-emerald-500 font-black">LIVE</span>
          </div>
        </div>

        {/* Collection Rate */}
        <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-5 rounded-3xl border shadow-bubble hover:shadow-md transition-all group`}>
          <div className="flex items-center justify-between mb-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform ${madrasah?.theme === 'dark' ? 'bg-indigo-500/20 text-indigo-400' : 'bg-indigo-50 text-indigo-500'}`}>
              <BarChart3 size={24} />
            </div>
            <div className="text-right">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{t('collection_rate_label', lang)}</p>
              <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-indigo-400' : 'text-[#1E3A8A]'}`}>{stats?.collection_rate}%</h3>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className={`flex-1 h-1.5 rounded-full overflow-hidden ${madrasah?.theme === 'dark' ? 'bg-slate-900' : 'bg-slate-100'}`}>
              <div className="h-full bg-indigo-500" style={{ width: `${stats?.collection_rate}%` }} />
            </div>
            <span className="text-[9px] font-black text-indigo-500 uppercase">{localT.active[lang]}</span>
          </div>
        </div>

        {/* Total Expense */}
        <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-5 rounded-3xl border shadow-bubble hover:shadow-md transition-all group`}>
          <div className="flex items-center justify-between mb-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform ${madrasah?.theme === 'dark' ? 'bg-red-500/20 text-red-400' : 'bg-red-50 text-red-500'}`}>
              <TrendingUp size={24} className="rotate-180" />
            </div>
            <div className="text-right">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{localT.totalExpense[lang]}</p>
              <h3 className="text-xl font-black text-red-500">৳ {stats?.total_expense?.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}</h3>
            </div>
          </div>
          <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">{localT.monthlyOutflow[lang]}</p>
        </div>

        {/* Net Income */}
        <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-5 rounded-3xl border shadow-bubble hover:shadow-md transition-all group`}>
          <div className="flex items-center justify-between mb-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform ${stats?.net_income >= 0 ? (madrasah?.theme === 'dark' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-emerald-50 text-emerald-500') : (madrasah?.theme === 'dark' ? 'bg-red-500/20 text-red-400' : 'bg-red-50 text-red-500')}`}>
              <Wallet size={24} />
            </div>
            <div className="text-right">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{localT.netIncome[lang]}</p>
              <h3 className={`text-xl font-black ${stats?.net_income >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                ৳ {stats?.net_income?.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}
              </h3>
            </div>
          </div>
          <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">{localT.remainingBalance[lang]}</p>
        </div>
      </div>

      {/* Fee Breakdown Section */}
      <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-6 rounded-[2rem] border shadow-bubble space-y-4`}>
        <div className="flex items-center gap-3 mb-2">
           <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-purple-500/20 text-purple-400' : 'bg-purple-50 text-purple-500'}`}>
              <PieChart size={20} />
           </div>
           <h3 className={`text-lg font-black font-noto ${madrasah?.theme === 'dark' ? 'text-slate-200' : 'text-[#1E3A8A]'}`}>{localT.feeBreakdown[lang]} ({displayPeriod})</h3>
        </div>
        
        <div className="space-y-3">
           {breakdown.length > 0 ? breakdown.map((item, idx) => (
              <div key={idx} className={`p-4 rounded-2xl border flex items-center justify-between ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-100'}`}>
                 <div>
                    <h4 className={`font-black text-sm ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-[#1E3A8A]'}`}>{item.name}</h4>
                    <div className="flex items-center gap-3 mt-1">
                       <span className="text-[10px] font-bold text-slate-400 flex items-center gap-1"><Users size={10}/> {item.students} {localT.students[lang]}</span>
                       <span className="text-[10px] font-bold text-emerald-500 flex items-center gap-1"><CheckCircle2 size={10}/> {item.transactions} {localT.paid[lang]}</span>
                    </div>
                 </div>
                 <div className="text-right">
                    <p className="text-[10px] font-black text-slate-400 uppercase">{localT.expectedCollected[lang]}</p>
                    <p className={`text-sm font-black ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-[#1E3A8A]'}`}>৳{(Number(item?.expected) || 0).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')} / <span className="text-emerald-500">৳{(Number(item?.collected) || 0).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}</span></p>
                    <p className="text-[10px] font-bold text-red-400 mt-1">{localT.due[lang]}: ৳{((Number(item?.expected) || 0) - (Number(item?.collected) || 0)).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}</p>
                 </div>
              </div>
           )) : (
              <div className="text-center py-8 text-slate-400 text-xs font-bold">{localT.noFeeStructures[lang]}</div>
           )}
        </div>
      </div>

      {/* Reminders Section */}
      <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-white border-slate-100 text-[#1E293B]'} p-6 sm:p-8 rounded-[2.5rem] shadow-bubble border space-y-6`}>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
                <h3 className="text-xl font-black font-noto">{t('reminders', lang)}</h3>
                <p className="text-[10px] font-black uppercase opacity-60 tracking-widest">{reminders.length} {localT.studentsPending[lang]}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
                <div className="flex flex-col gap-1 w-full sm:w-auto sm:min-w-[140px] flex-1">
                    <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest px-1">{lang === 'bn' ? 'শ্রেনি নির্বাচন' : 'Select Class'}</label>
                    <div className="relative group">
                        <select 
                            value={selectedReminderClassId}
                            onChange={(e) => setSelectedReminderClassId(e.target.value)}
                            className={`w-full h-11 rounded-xl px-4 pr-10 font-black text-xs outline-none transition-all appearance-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 text-white border-slate-800' : 'bg-slate-50 text-[#1E3A8A] border-slate-200'} border-2 focus:border-blue-500`}
                        >
                            <option value="all">{lang === 'bn' ? 'সকল শ্রেনি' : 'All Classes'}</option>
                            {localClasses.map(c => (
                                <option key={c.id} value={c.id}>{c.class_name}</option>
                            ))}
                        </select>
                        <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    </div>
                </div>

                <div className="flex flex-col gap-1 w-full sm:w-auto sm:min-w-[140px] flex-1">
                    <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest px-1">{lang === 'bn' ? 'মাস সিলেক্ট করুন' : 'Select Month'}</label>
                    <div className="relative group">
                        <input 
                            type="month" 
                            value={selectedReminderMonth}
                            onChange={(e) => setSelectedReminderMonth(e.target.value)}
                            className={`w-full h-11 rounded-xl px-4 font-black text-xs outline-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-900 text-white border-slate-800' : 'bg-slate-50 text-[#1E3A8A] border-slate-200'} border-2 focus:border-blue-500`}
                        />
                        <Calendar size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    </div>
                </div>
                <div className={`hidden lg:flex w-11 h-11 rounded-xl items-center justify-center border ${madrasah?.theme === 'dark' ? 'bg-blue-500/20 text-blue-400 border-blue-500/30' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                    <AlertCircle size={20} />
                </div>
            </div>
            </div>

            {/* Automated Monthly Due-Fee Reminder Scheduler Card (Admins Only) */}
            {canManageAutoReminder && (
              <div
                className={`p-4 sm:p-5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 transition-all ${
                  autoReminderSchedule.enabled
                    ? madrasah?.theme === 'dark'
                      ? 'bg-indigo-950/35 border-indigo-500/35'
                      : 'bg-gradient-to-r from-indigo-50/80 via-blue-50/50 to-white border-indigo-200/80'
                    : madrasah?.theme === 'dark'
                    ? 'bg-slate-900/70 border-slate-700'
                    : 'bg-slate-50 border-slate-200/80'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      autoReminderSchedule.enabled
                        ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/25'
                        : madrasah?.theme === 'dark'
                        ? 'bg-slate-800 text-slate-400'
                        : 'bg-slate-200/70 text-slate-500'
                    }`}
                  >
                    <BellRing size={18} />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="text-xs sm:text-sm font-black font-noto">
                        {lang === 'bn' ? 'অটো রিমাইন্ডার সেটিংস (Auto Due Reminder)' : 'Auto Monthly Due Reminder'}
                      </h4>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          autoReminderSchedule.enabled
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {autoReminderSchedule.enabled
                          ? lang === 'bn'
                            ? 'চালু'
                            : 'Active'
                          : lang === 'bn'
                          ? 'বন্ধ'
                          : 'Paused'}
                      </span>
                    </div>
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto tabular-nums leading-relaxed">
                      {autoReminderSchedule.enabled
                        ? lang === 'bn'
                          ? `প্রতি মাসের ${toLocaleDigits(autoReminderSchedule.day_of_month, lang)} তারিখ • চ্যানেল: ${
                              autoReminderSchedule.channel === 'both'
                                ? 'SMS + ভয়েস'
                                : autoReminderSchedule.channel === 'voice'
                                ? 'Awaj ভয়েস'
                                : 'SMS'
                            } • ন্যূনতম বকেয়া ৳${toLocaleDigits(autoReminderSchedule.min_due_amount, lang)}`
                          : `Day ${autoReminderSchedule.day_of_month} monthly • Channel: ${autoReminderSchedule.channel.toUpperCase()} • Min Due: ৳${autoReminderSchedule.min_due_amount}`
                        : lang === 'bn'
                        ? 'প্রতি মাসের নির্দিষ্ট তারিখে বকেয়া শিক্ষার্থীদের অভিভাবকদের অটো SMS বা Awaj ভয়েস কল পাঠাতে সেট করুন।'
                        : 'Configure automatic monthly SMS or Awaj voice call reminders for guardians with unpaid fees.'}
                    </p>
                    {autoReminderSchedule.last_run_summary && (
                      <p
                        className={`text-[11px] font-bold font-noto ${
                          autoReminderSchedule.last_run_status === 'insufficient_balance' ||
                          autoReminderSchedule.last_run_status === 'failed'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {lang === 'bn' ? 'সর্বশেষ রান' : 'Last run'}
                        {autoReminderSchedule.last_run_month
                          ? ` (${formatConsolidatedMonth(autoReminderSchedule.last_run_month, lang)})`
                          : ''}
                        : {autoReminderSchedule.last_run_summary.message}
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAutoReminderModal(true)}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black font-noto flex items-center justify-center gap-2 shadow-md shadow-indigo-600/20 transition-all active:scale-95 shrink-0"
                >
                  <Settings2 size={15} />
                  <span>{lang === 'bn' ? 'সেটিংস ও টেস্ট রান' : 'Configure / Run Now'}</span>
                </button>
              </div>
            )}

            {/* Template Selection */}
            <div className="relative">
              <div className="flex items-center justify-between px-1 mb-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                  {t('template_title', lang)}
                </label>
                <button 
                  onClick={() => setShowShortcodes(!showShortcodes)}
                  className="text-[10px] font-black text-[#8D30F4] uppercase tracking-widest flex items-center gap-1 hover:opacity-80 transition-all"
                >
                  <Info size={12} /> Shortcodes
                </button>
              </div>

              {showShortcodes && (
                <div className={`${madrasah?.theme === 'dark' ? 'bg-purple-500/10 border-purple-500/20' : 'bg-purple-50/50 border-purple-100/50'} p-3 rounded-2xl border mb-3 animate-in slide-in-from-top-2`}>
                  <p className="text-[9px] font-black text-purple-400 uppercase tracking-widest mb-2">{localT.availableShortcodes[lang]}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {availableShortcodes.map(sc => (
                      <div
                        key={sc.code}
                        className={`px-2 py-1 rounded-lg text-[9px] font-bold ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-purple-300' : 'bg-white border-purple-100 text-[#2E0B5E]'}`}
                      >
                        {sc.code} <span className="text-slate-400 font-normal">({sc.label})</span>
                      </div>
                    ))}
                  </div>
                  <p className="text-[8px] font-bold text-slate-400 mt-2 italic">
                    {localT.useShortcodes[lang]}
                  </p>
                </div>
              )}

              <button 
                onClick={() => setShowTemplateDropdown(!showTemplateDropdown)} 
                className={`w-full flex items-center justify-between px-5 py-3.5 border rounded-xl text-sm font-bold shadow-sm ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-slate-300' : 'bg-slate-50 border-slate-100 text-slate-600'}`}
              >
                <div className="flex items-center gap-2">
                  <BookOpen size={16} className="text-[#8D30F4]" />
                  <span className="truncate">{selectedTemplate ? selectedTemplate.title : t('template_title', lang)}</span>
                </div>
                <ChevronDown size={18} className={`text-slate-300 transition-all ${showTemplateDropdown ? 'rotate-180' : ''}`} />
              </button>
              
              {showTemplateDropdown && (
                <div className={`absolute top-full left-0 right-0 mt-2 rounded-2xl shadow-xl border z-[510] max-h-48 overflow-y-auto p-1 animate-in slide-in-from-top-2 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}>
                  <button 
                    onClick={() => { setSelectedTemplate(null); setShowTemplateDropdown(false); }}
                    className={`w-full text-left px-4 py-3 border-b last:border-0 rounded-lg ${madrasah?.theme === 'dark' ? 'border-slate-700 hover:bg-slate-900' : 'border-slate-50 hover:bg-slate-50'}`}
                  >
                    <p className="text-[8px] font-black text-slate-400 uppercase mb-0.5">{localT.default[lang]}</p>
                    <p className="text-xs font-bold text-slate-500 truncate">{localT.defaultReminder[lang]}</p>
                  </button>
                  {templates.map(tmp => (
                    <button 
                      key={tmp.id} 
                      onClick={() => { setSelectedTemplate(tmp); setShowTemplateDropdown(false); }} 
                      className={`w-full text-left px-4 py-3 border-b last:border-0 rounded-lg ${madrasah?.theme === 'dark' ? 'border-slate-700 hover:bg-slate-900' : 'border-slate-50 hover:bg-slate-50'}`}
                    >
                      <p className="text-[8px] font-black text-[#8D30F4] uppercase mb-0.5">{tmp.title}</p>
                      <p className="text-xs font-bold text-slate-500 truncate">{tmp.body}</p>
                    </button>
                  ))}
                  {templates.length === 0 && (
                    <div className="p-4 text-center text-[10px] font-bold text-slate-400 uppercase">
                      {t('no_templates', lang)}
                    </div>
                  )}
                </div>
              )}
            </div>

            {(() => {
              const hasVoicePermission = !role || role === 'madrasah_admin' || role === 'super_admin' || profile?.permissions?.can_use_voice_call;
              const showDueInternetVoice = hasVoicePermission && canUseInternetVoiceCall && internetVoiceConfig.dueFeeEnabled;
              return (
                <div className={`grid grid-cols-1 ${showDueInternetVoice ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'} gap-3`}>
                  <button 
                      onClick={() => sendBulkReminder('system')}
                      disabled={sending}
                      className="h-14 bg-[#2563EB] text-white rounded-2xl font-black text-[10px] uppercase shadow-premium flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
                  >
                      {sending ? <Loader2 className="animate-spin" size={16} /> : <MessageSquare size={16} fill="currentColor" />} {t('system_sms', lang)}
                  </button>
                  <button 
                      onClick={() => sendBulkReminder('native')}
                      disabled={sending}
                      className={`h-14 rounded-2xl font-black text-[10px] uppercase border flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
                  >
                      <Smartphone size={16} fill="currentColor" /> {t('native_sms', lang)}
                  </button>
                  {hasVoicePermission && (
                    <button 
                        onClick={fetchVoices}
                        disabled={sending || isFetchingVoices}
                        className={`h-14 rounded-2xl font-black text-[10px] uppercase border flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50 ${madrasah?.theme === 'dark' ? 'bg-emerald-900/30 border-emerald-900/50 text-emerald-400' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}
                    >
                        {isFetchingVoices ? <Loader2 className="animate-spin" size={16} /> : <PhoneCall size={16} fill="currentColor" />} {t('voice_call', lang)}
                    </button>
                  )}
                  {showDueInternetVoice && (
                    <button
                        type="button"
                        onClick={sendDueInternetVoiceCall}
                        disabled={sending || sendingDueVoice}
                        title={approvedDueVoiceTemplate ? approvedDueVoiceTemplate.title : (lang === 'bn' ? 'ভয়েস টেমপ্লেট নির্বাচন করুন' : 'Select approved voice template')}
                        className={`h-14 rounded-2xl font-black text-[10px] px-3 flex items-center justify-center gap-2 active:scale-95 transition-all shadow-lg disabled:opacity-50 ${
                          !approvedDueVoiceTemplate || reminders.length === 0
                            ? (madrasah?.theme === 'dark' ? 'bg-slate-700 text-slate-300 shadow-none' : 'bg-slate-200 text-slate-600 shadow-none')
                            : 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-indigo-500/20 hover:from-indigo-700 hover:to-blue-700'
                        }`}
                    >
                        {sendingDueVoice ? <Loader2 className="animate-spin" size={16} /> : <Wifi size={16} />}
                        <span className="truncate">
                          {lang === 'bn'
                            ? `ফ্রি ইন্টারনেট ভয়েস কল (০ টাকা)`
                            : `Free Internet Voice Call (0 BDT)`}
                        </span>
                    </button>
                  )}
                </div>
              );
            })()}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-2 custom-scrollbar">
            {reminders.map((r, idx) => (
                <div key={idx} className={`p-4 rounded-2xl border flex items-center justify-between group transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 hover:bg-slate-800' : 'bg-slate-50 border-slate-100 hover:bg-white hover:shadow-sm'}`}>
                <div className="min-w-0">
                    <h4 className={`font-black text-sm font-noto truncate ${madrasah?.theme === 'dark' ? 'text-slate-200' : 'text-[#1E3A8A]'}`}>{r.student_name}</h4>
                    <p className="text-[9px] font-bold opacity-60 uppercase">{r.class_name || localT.noClass[lang]} • {localT.due[lang]}: ৳{Math.max(0, Number(r.balance_due))}</p>
                </div>
                <span className={`px-2 py-1 rounded-lg text-[8px] font-black uppercase shrink-0 ${
                    r.reminder_type === 'final' ? 'bg-red-500 text-white' : r.reminder_type === 'strong' ? 'bg-orange-500 text-white' : 'bg-blue-500 text-white'
                }`}>
                    {r.reminder_type === 'final' ? t('final_warning', lang) : r.reminder_type === 'strong' ? t('strong_reminder', lang) : t('soft_reminder', lang)}
                </span>
                </div>
            ))}
            {reminders.length === 0 && (
                <div className="col-span-full text-center py-10 opacity-40">
                <CheckCircle2 size={32} className="mx-auto mb-2" />
                <p className="text-[10px] font-black uppercase tracking-widest">{localT.allFeesCollected[lang]}</p>
                </div>
            )}
            </div>
        </div>

      {/* Voice Selection Modal - PORTALED */}
      {showVoiceModal && createPortal(
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xl z-[9999] flex items-center justify-center p-4 animate-in fade-in duration-300">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-white'} w-full max-w-md rounded-[3rem] border-4 shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-300`}>
            <div className={`p-8 border-b ${madrasah?.theme === 'dark' ? 'border-slate-800 bg-slate-800/20' : 'border-slate-50 bg-slate-50/50'}`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-4">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-50 text-blue-500'}`}>
                    <PhoneCall size={24} />
                  </div>
                  <div>
                    <h3 className={`text-xl font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{t('voice_call', lang)}</h3>
                    <p className={`text-[10px] font-black uppercase tracking-widest mt-0.5 opacity-60`}>
                      {lang === 'bn' ? 'পেমেন্ট রিমাইন্ডার ভয়েস কল' : 'Payment Reminder Voice Call'}
                    </p>
                  </div>
                </div>
                <button onClick={() => setShowVoiceModal(false)} className={`w-10 h-10 rounded-xl flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500' : 'bg-slate-100 text-slate-400'} active:scale-95 transition-all`}>
                  <X size={20} />
                </button>
              </div>
            </div>
            
            <div className="p-8 space-y-6">
              {voices.length === 0 ? (
                <div className={`p-6 rounded-2xl text-center border-2 border-dashed ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-slate-400' : 'bg-slate-50 border-slate-100 text-slate-500'}`}>
                  <Info size={32} className="mx-auto mb-3 opacity-20" />
                  <p className="text-xs font-bold leading-relaxed">
                    {lang === 'bn' ? 'কোনো অনুমোদিত ভয়েস পাওয়া যায়নি। দয়া করে ভয়েস ব্রডকাস্ট মেনু থেকে ভয়েস আপলোড করুন।' : 'No approved voices found. Please upload a voice from Voice Broadcast menu.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 px-1">{t('select_voice', lang)}</label>
                  <div className="relative group">
                    <select
                      value={selectedVoiceId}
                      onChange={(e) => setSelectedVoiceId(e.target.value)}
                      className={`w-full h-14 rounded-2xl px-5 font-black text-sm outline-none appearance-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-white border-slate-700 hover:border-blue-500/50' : 'bg-slate-50 text-[#1E3A8A] border-slate-200 hover:border-blue-500/50'} border-2 focus:border-[#2563EB] shadow-inner`}
                    >
                      {voices.some(v => v.is_global || v.institution_id === null) && (
                        <optgroup label={lang === 'bn' ? 'রেডি ভয়েস টেমপ্লেট (সবার জন্য)' : 'Ready Global Voice Templates'}>
                          {voices
                            .filter(v => v.is_global || v.institution_id === null)
                            .map(v => (
                              <option key={v.id} value={v.id}>
                                ★ {v.title || v.provider_voice_name || 'Unknown Voice'} (সিস্টেম টেমপ্লেট)
                              </option>
                            ))}
                        </optgroup>
                      )}
                      {voices.some(v => !v.is_global && v.institution_id !== null) && (
                        <optgroup label={lang === 'bn' ? 'আপনার প্রতিষ্ঠানের ভয়েস' : 'Your Institution Voices'}>
                          {voices
                            .filter(v => !v.is_global && v.institution_id !== null)
                            .map(v => (
                              <option key={v.id} value={v.id}>
                                {v.title || v.provider_voice_name || 'Unknown Voice'}
                              </option>
                            ))}
                        </optgroup>
                      )}
                    </select>
                    <div className="absolute right-5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
                      <ChevronDown size={20} />
                    </div>
                  </div>
                </div>
              )}

              {voices.length > 0 && reminders.length > 0 && (
                <div className={`p-6 rounded-[2rem] border-2 shadow-inner group transition-all ${madrasah?.theme === 'dark' ? 'bg-blue-500/5 border-blue-500/20' : 'bg-blue-50/50 border-blue-100'}`}>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <p className="text-[9px] font-black uppercase tracking-widest text-blue-500/60 mb-1">{lang === 'bn' ? 'মোট প্রাপক' : 'Total Recipients'}</p>
                      <div className="flex items-center gap-2">
                        <Users size={16} className="text-blue-500" />
                        <h4 className={`text-2xl font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#1E3A8A]'}`}>{reminders.filter(r => r.guardian_phone).length.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}</h4>
                        <span className="text-xs font-bold text-slate-400">{lang === 'bn' ? 'জন' : 'Students'}</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-[9px] font-black uppercase tracking-widest text-blue-500/60 mb-1">{lang === 'bn' ? 'আনুমানিক খরচ' : 'Estimated Cost'}</p>
                      <h4 className={`text-2xl font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#1E3A8A]'}`}>৳{(reminders.filter(r => r.guardian_phone).length * voiceRate).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</h4>
                    </div>
                  </div>
                  <div className={`h-1.5 w-full rounded-full overflow-hidden ${madrasah?.theme === 'dark' ? 'bg-slate-800' : 'bg-slate-100'}`}>
                    <div className="h-full bg-blue-500 rounded-full w-full animate-pulse opacity-50" />
                  </div>
                </div>
              )}

              {canUseInternetVoiceCall && internetVoiceConfig.dueFeeEnabled && (
                <div className={`p-4 rounded-2xl border space-y-3 ${madrasah?.theme === 'dark' ? 'bg-indigo-500/10 border-indigo-500/30' : 'bg-indigo-50/80 border-indigo-200'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wifi size={16} className="text-indigo-600 dark:text-indigo-400" />
                      <span className={`text-xs font-black font-noto ${madrasah?.theme === 'dark' ? 'text-indigo-300' : 'text-indigo-900'}`}>
                        {lang === 'bn' ? 'ফ্রি ইন্টারনেট ভয়েস কল (০ টাকা)' : 'Free Internet Voice Call (0 BDT)'}
                      </span>
                    </div>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                      0 ৳
                    </span>
                  </div>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto">
                    {approvedDueVoiceTemplate
                      ? (lang === 'bn'
                          ? `নির্বাচিত টেমপ্লেট: "${approvedDueVoiceTemplate.title}" (${reminders.length} জন বকেয়া শিক্ষার্থী)`
                          : `Template: "${approvedDueVoiceTemplate.title}" (${reminders.length} due students)`)
                      : (lang === 'bn'
                          ? 'অ্যাকাউন্ট -> অটোমেশন ও পারমিশন থেকে অনুমোদিত ভয়েস টেমপ্লেট সেট করুন।'
                          : 'Select an approved template in Account -> Automation & Permissions.')}
                  </p>
                  <button
                    type="button"
                    onClick={sendDueInternetVoiceCall}
                    disabled={sending || sendingDueVoice}
                    className={`w-full h-12 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 ${
                      !approvedDueVoiceTemplate || reminders.length === 0
                        ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-600')
                        : 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md hover:from-indigo-700 hover:to-blue-700'
                    }`}
                  >
                    {sendingDueVoice ? <Loader2 className="animate-spin" size={16} /> : <Wifi size={16} />}
                    <span>{lang === 'bn' ? 'ফ্রি ইন্টারনেট ভয়েস কল (০ টাকা)' : 'Free Internet Voice Call (0 BDT)'}</span>
                  </button>
                </div>
              )}
            </div>

            <div className={`p-8 border-t flex gap-4 ${madrasah?.theme === 'dark' ? 'border-slate-800 bg-slate-800/10' : 'border-slate-50 bg-slate-50/30'}`}>
              <button
                onClick={() => setShowVoiceModal(false)}
                className={`flex-1 h-16 rounded-2xl font-black text-[10px] uppercase tracking-widest transition-all active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-white text-slate-500 hover:bg-slate-100 border-2 border-slate-100 shadow-sm'}`}
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                onClick={sendVoiceBroadcast}
                disabled={sending || voices.length === 0}
                className="flex-1 h-16 bg-[#2563EB] text-white rounded-2xl font-black text-[10px] uppercase tracking-widest shadow-premium flex items-center justify-center gap-3 active:scale-95 transition-all disabled:opacity-50 disabled:active:scale-100 group"
              >
                {sending ? <Loader2 className="animate-spin" size={20} /> : <PhoneCall size={20} className="group-hover:animate-bounce" />} 
                {lang === 'bn' ? 'কল করুন' : 'Call Now'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Status Modal - PORTALED */}
      {statusModal.show && createPortal(
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300">
          <div className={`${madrasah?.theme === "dark" ? "bg-slate-800 border-slate-700" : "bg-white border-slate-50" } w-full max-w-sm rounded-[3.5rem] p-10 text-center shadow-2xl border animate-in zoom-in-95 duration-500 relative overflow-hidden`} >
            <div className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6 transition-transform duration-700 ${ 
                statusModal.type === "success" ? "bg-emerald-50 text-emerald-500 border-emerald-100" : 
                statusModal.type === "warning" ? "bg-orange-50 text-orange-500 border-orange-100" :
                statusModal.type === "info" ? "bg-blue-50 text-blue-500 border-blue-100" :
                "bg-red-50 text-red-500 border-red-100" 
            } border-4 shadow-inner`} >
              {statusModal.type === "success" ? (
                <CheckCircle2 size={40} strokeWidth={2.5} className="animate-in zoom-in duration-500" />
              ) : statusModal.type === "warning" || statusModal.type === "error" ? (
                <AlertCircle size={40} strokeWidth={2.5} className="animate-in zoom-in duration-500" />
              ) : (
                <Info size={40} strokeWidth={2.5} className="animate-in zoom-in duration-500" />
              )}
            </div>
            <h3 className={`text-[22px] font-black font-noto leading-tight tracking-tight ${ madrasah?.theme === "dark" ? "text-white" : "text-[#1E3A8A]" }`} >
              {statusModal.title || (
                statusModal.type === 'success' ? (lang === 'bn' ? 'সফল হয়েছে' : 'Success') : 
                statusModal.type === 'warning' ? (lang === 'bn' ? 'সতর্কতা' : 'Warning') :
                statusModal.type === 'info' ? (lang === 'bn' ? 'তথ্য' : 'Info') :
                (lang === 'bn' ? 'ব্যর্থ হয়েছে' : 'Failed')
              )}
            </h3>
            <p className="text-[13px] font-bold text-slate-400 mt-3 font-noto px-4 leading-relaxed whitespace-pre-wrap">
              {statusModal.message}
            </p>
            <button
              onClick={() => setStatusModal({ ...statusModal, show: false })}
              className={`w-full mt-8 py-4 font-black rounded-full text-xs uppercase tracking-[0.2em] transition-all shadow-premium active:scale-95 ${ 
                statusModal.type === "success" ? "bg-emerald-500 text-white" : 
                statusModal.type === "warning" ? "bg-orange-500 text-white" :
                statusModal.type === "info" ? "bg-blue-500 text-white" :
                "bg-red-500 text-white" 
              }`}
            >
              {lang === "bn" ? "ঠিক আছে" : "Continue"}
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* Auto Monthly Due-Fee Reminder Settings Modal */}
      {canManageAutoReminder && (
        <AutoFeeReminderSettingsModal
          isOpen={showAutoReminderModal}
          onClose={() => setShowAutoReminderModal(false)}
          institutionId={institutionId}
          madrasah={madrasah}
          lang={lang}
          onSaved={(nextSched) => {
            setAutoReminderSchedule(nextSched);
          }}
        />
      )}
    </div>
  );
};

export default SmartFeeAnalytics;
