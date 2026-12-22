
import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { Search, Clock, User as UserIcon, PhoneCall, X, MessageCircle, Phone, Trash2, AlertTriangle, Loader2, Users, BookOpen, GraduationCap, Wallet, TrendingUp, DollarSign, CheckCircle2, Banknote, ClipboardList, ChevronRight, Trophy, Zap, Mic, Building2, BarChart3, Sparkles, UserCheck } from 'lucide-react';
import { supabase, offlineApi, getAuthHeaders } from 'supabase';
import { Student, Language, Institution } from 'types';
import { t } from 'translations';
import { isValidUUID } from 'utils/validation';
import { CacheService } from 'services/cacheService';
import { getTodayDateString, getTodayMonthString } from 'utils/calendarUtils';
import { requestManager, CACHE_TTLS } from 'services/RequestManager';
import { ConsolidatedBranchDashboardModal } from 'components/branch/ConsolidatedBranchDashboardModal';
import { toLocaleDigits } from 'components/pdf/ConsolidatedBranchPdfTemplate';
import SubscriptionExpiryBanner from 'components/SubscriptionExpiryBanner';
import { getTodayIsoDate, isCoachingInstitution, toBengaliDigits } from 'utils/coachingHelper';

const AttendanceAnalyticsDashboard = React.lazy(() => import('components/AttendanceAnalyticsDashboard'));
const SmartFeeAnalytics = React.lazy(() => import('components/SmartFeeAnalytics'));
const SmartResultAnalytics = React.lazy(() => import('components/SmartResultAnalytics'));

const AnalyticsCardFallback: React.FC = () => (
  <div className="w-full min-h-[220px] rounded-[2rem] border border-slate-200/70 dark:border-slate-700/70 bg-white/70 dark:bg-slate-800/60 flex items-center justify-center">
    <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
  </div>
);

interface HomeProps {
  onStudentClick: (student: Student) => void;
  lang: Language;
  dataVersion: number;
  triggerRefresh: () => void;
  institutionId?: string;
  madrasah: Institution | null;
  profile?: any;
  activeYear?: any;
  onNavigateToWallet?: () => void;
  onNavigateToAccounting?: () => void;
  onNavigateToAttendance?: () => void;
  onNavigateToExams?: () => void;
  onNavigateToClasses?: () => void;
  onNavigateToTeachers?: () => void;
  onNavigateToVoiceBroadcast?: () => void;
  onNavigateToMessages?: () => void;
  onNavigateToCertificates?: () => void;
  onNavigateToDonations?: () => void;
  onNavigateToQuickTest?: () => void;
  onNavigateToInquiries?: () => void;
  onSwitchBranch?: (branchId: string) => void;
  onProfileUpdate?: () => void;
}

const Home: React.FC<HomeProps> = ({ onStudentClick, lang, dataVersion, triggerRefresh, institutionId, madrasah, profile, activeYear, onNavigateToWallet, onNavigateToAccounting, onNavigateToAttendance, onNavigateToExams, onNavigateToClasses, onNavigateToTeachers, onNavigateToVoiceBroadcast, onNavigateToMessages, onNavigateToCertificates, onNavigateToDonations, onNavigateToQuickTest, onNavigateToInquiries, onSwitchBranch, onProfileUpdate }) => {
  const role = profile?.role || 'teacher';
  const isAdmin = role === 'madrasah_admin' || role === 'super_admin' || role === 'manager';
  const canSendSMS = isAdmin || !!profile?.permissions?.can_send_sms;
  const canUseVoice = isAdmin || !!profile?.permissions?.can_use_voice_call || !!profile?.permissions?.voice_dashboard;
  const canManageStudents = isAdmin || !!profile?.permissions?.can_manage_students;
  const canViewStudents = canManageStudents || !!profile?.permissions?.can_view_students_only;
  const canManageAttendance = isAdmin || !!profile?.permissions?.can_manage_attendance;
  const canManageAccounting = isAdmin || !!profile?.permissions?.can_manage_accounting;
  const canViewAccounting = isAdmin || role === 'accountant' || canManageAccounting || !!profile?.permissions?.can_view_accounting_only || !!profile?.permissions?.can_view_reports;
  const canManageExams = isAdmin || !!profile?.permissions?.can_manage_exams || !!profile?.permissions?.can_manage_results;
  const canViewExams = canManageExams || !!profile?.permissions?.can_view_results_only;
  const canViewReports = isAdmin || role === 'accountant' || !!profile?.permissions?.can_view_reports || !!profile?.permissions?.can_view_accounting_only;
  
  const [stats, setStats] = useState({
    totalStudents: 0,
    totalClasses: 0,
    totalTeachers: 0,
    smsBalance: 0,
    voiceBalance: 0,
    attendanceToday: 0,
    attendanceTodayStrict: 0,
    attendanceTodayLate: 0,
    attendanceTodayLeaves: 0,
    attendanceTodayAbsents: 0,
    pendingAttendanceClasses: 0,
    totalIncome: 0,
    totalExpense: 0
  });
  const [loadingStats, setLoadingStats] = useState(true);

  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [showConsolidatedModal, setShowConsolidatedModal] = useState(false);
  const [multiBranchOverview, setMultiBranchOverview] = useState<{
    childCount: number;
    totalBranches: number;
    totalStudentsAllBranches: number;
  } | null>(null);
  const isCoaching = isCoachingInstitution(madrasah);
  const [dueInquiryCount, setDueInquiryCount] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    if (!isCoaching || !institutionId) {
      setDueInquiryCount(0);
      return;
    }
    (async () => {
      try {
        const today = getTodayIsoDate();
        const { count, error } = await supabase
          .from('admission_inquiries')
          .select('id', { count: 'exact', head: true })
          .eq('institution_id', institutionId)
          .in('status', ['new', 'follow_up'])
          .lte('follow_up_date', today);
        if (!cancelled && !error && typeof count === 'number') {
          setDueInquiryCount(count);
        }
      } catch {
        // Non-blocking badge fetch
      }
    })();
    return () => { cancelled = true; };
  }, [isCoaching, institutionId, dataVersion]);

  const isMainCampusAccount = React.useMemo(() => {
    let cfg = madrasah?.config_json as any;
    if (typeof cfg === 'string') {
      try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
    }
    return isAdmin && Boolean(madrasah?.id) && !cfg?.parent_institution_id;
  }, [isAdmin, madrasah]);

  useEffect(() => {
    let cancelled = false;
    if (!isMainCampusAccount || !institutionId) {
      setMultiBranchOverview(null);
      return;
    }
    (async () => {
      try {
        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        const res = await fetch('/api/branches', {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: 'get-branches', institutionId }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        const list = Array.isArray(data?.branches) ? data.branches : [];
        const childCount = list.filter((b: any) => !b.isMain && b.status !== 'deleted').length;
        if (childCount > 0) {
          setMultiBranchOverview({
            childCount,
            totalBranches: childCount + 1,
            totalStudentsAllBranches: Number(data.totalStudentsAllBranches) || 0,
          });
        } else {
          setMultiBranchOverview(null);
        }
      } catch {
        // Non-blocking overview check
      }
    })();
    return () => { cancelled = true; };
  }, [isMainCampusAccount, institutionId, dataVersion]);

  // Dynamic module configuration
  const modules = React.useMemo(() => {
    let config = madrasah?.config_json as any;
    if (typeof config === 'string') {
      try {
        config = JSON.parse(config);
      } catch (e) {
        config = {};
      }
    }
    const configObj: any = (typeof config === 'object' && config !== null) ? config : {};
    
    return {
      modules: {
        attendance: configObj.modules?.attendance ?? true,
        results: configObj.modules?.results ?? true,
        admit_card: configObj.modules?.admit_card ?? true,
        seat_plan: configObj.modules?.seat_plan ?? true,
        accounting: configObj.modules?.accounting ?? true,
        academic_year_promotion: configObj.modules?.academic_year_promotion ?? false,
        voice_broadcast: configObj.modules?.voice_broadcast ?? true,
        sms: configObj.modules?.sms ?? true,
        messages: configObj.modules?.messages ?? true,
        class_routine: configObj.modules?.class_routine ?? false,
        qr_attendance: configObj.modules?.qr_attendance === true || role === 'super_admin',
      },
      result_engine: configObj.result_engine || 'school',
      result_system: configObj.result_system || 'grading',
      attendance_type: configObj.attendance_type || 'daily',
      fee_structure: configObj.fee_structure || 'monthly',
      ui_mode: configObj.ui_mode || 'madrasah'
    } as any;
  }, [madrasah]) as any;

  const activeYearId = React.useMemo(() => {
    if (activeYear?.id) return activeYear.id;
    let config = madrasah?.config_json as any;
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch (e) { config = {}; }
    }
    const yearId = config?.active_academic_year_id;
    // Basic UUID validation (8-4-4-4-12 hex chars)
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return uuidRegex.test(yearId) ? yearId : null;
  }, [activeYear, madrasah]);

  const [isRevalidating, setIsRevalidating] = useState(false);

  const fetchDashboardStats = async (isBackground = false) => {
    if (!isValidUUID(institutionId)) {
      setLoadingStats(false);
      return;
    }
    if (!isBackground) setLoadingStats(true);
    else setIsRevalidating(true);

    try {
      if (!navigator.onLine && !isBackground) {
        const cachedStats = await CacheService.getCachedData('stats', institutionId);
        if (cachedStats && cachedStats.length > 0) {
          const match = cachedStats.find((s: any) => s.academic_year_id === activeYearId) || (!activeYearId ? cachedStats[0] : null);
          if (match) {
            setStats(match);
            setLoadingStats(false);
            return;
          }
        }
      }

      const today = getTodayDateString();
      const currentMonth = getTodayMonthString();
      const allowedClasses = profile?.permissions?.allowed_classes;
      const isTeacher = role === 'teacher';

      const targetInstIds = [institutionId];

      // Auto backfill legacy students with NULL academic_year_id to active year once per session
      if (institutionId && activeYear?.id && activeYear?.status === 'active') {
        const backfillKey = `deenora_backfilled_yr_${institutionId}_${activeYear.id}`;
        const alreadyBackfilled = typeof sessionStorage !== 'undefined' && sessionStorage.getItem(backfillKey) === '1';
        if (!alreadyBackfilled) {
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(backfillKey, '1');
          }
          supabase
            .from('students')
            .update({ academic_year_id: activeYear.id })
            .eq('institution_id', institutionId)
            .is('academic_year_id', null)
            .then(() => {});
        }
      }

      // 1. Students Count (Strict per-year isolation for advance/historical years like 2027)
      const isAdvanceOrHistoricalYear = Boolean(activeYear && activeYear.status !== 'active');
      const isRestrictedTeacher = Boolean(isTeacher && allowedClasses?.length);
      const stdProm = requestManager.cachedFetch(
        'students',
        (q) => {
          let query = q.select('id, class_id', { count: 'exact' }).eq('institution_id', institutionId).eq('is_active', true).not('class_id', 'is', null).range(0, 9999);
          if (activeYearId) {
            if (isAdvanceOrHistoricalYear) {
              query = query.eq('academic_year_id', activeYearId);
            } else {
              query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
            }
          }
          if (isRestrictedTeacher) query = query.in('class_id', allowedClasses);
          return query;
        },
        `dashboard_students:${institutionId}:${activeYearId || 'all'}:${isAdvanceOrHistoricalYear ? 'strict' : 'active'}`,
        0 // Always fresh count on dashboard
      );

      // Parallel Sub-Class students query for teachers with restricted allowedClasses
      const subStdProm = (isRestrictedTeacher && (window as any)._hasSubClassId !== false)
        ? (() => {
            let subQuery = supabase
              .from('students')
              .select('id, class_id, sub_class_id')
              .eq('institution_id', institutionId)
              .eq('is_active', true)
              .not('class_id', 'is', null)
              .in('sub_class_id', allowedClasses)
              .range(0, 9999);
            if (activeYearId) {
              if (isAdvanceOrHistoricalYear) {
                subQuery = subQuery.eq('academic_year_id', activeYearId);
              } else {
                subQuery = subQuery.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
              }
            }
            return Promise.resolve(subQuery).then((res) => {
              if (res.error && (res.error.code === 'PGRST204' || res.error.message?.includes('sub_class_id'))) {
                (window as any)._hasSubClassId = false;
                return { data: null, error: null };
              }
              return res;
            }).catch(() => ({ data: null, error: null }));
          })()
        : Promise.resolve({ data: null, error: null });

      // 2. Classes Count (Cached)
      const clsProm = requestManager.cachedFetch(
        'classes',
        (q) => {
          let query = q.select('id, class_name', { count: 'exact' }).eq('institution_id', institutionId);
          if (isRestrictedTeacher) query = query.in('id', allowedClasses);
          return query;
        },
        `dashboard_classes:${institutionId}`,
        CACHE_TTLS.LONG
      );

      // 3. Teachers Count (Cached)
      const teacherProm = requestManager.cachedFetch(
        'teachers',
        (q) => q.select('id', { count: 'exact', head: true }).eq('institution_id', institutionId),
        `dashboard_teachers:${institutionId}`,
        CACHE_TTLS.LONG
      );

      // 4. Institution Balance (Always fetch fresh for UI responsiveness)
      const instProm = requestManager.cachedFetch(
        'institutions',
        (q) => q.select('sms_balance, balance').eq('id', institutionId),
        `dashboard_balance:${institutionId}`,
        0
      );

      // 5. Ledger (Current Month) - Optimized to only fetch required columns
      const ledgerProm = requestManager.cachedFetch(
        'ledger',
        (q) => {
          let query = q.select('type, amount').eq('institution_id', institutionId).gte('transaction_date', currentMonth + '-01');
          if (activeYearId) query = query.eq('academic_year_id', activeYearId);
          return query;
        },
        `dashboard_ledger:${institutionId}:${activeYearId || 'all'}`,
        CACHE_TTLS.MEDIUM
      );

      // 6. Attendance Today (Parallelized query)
      const attProm = modules.modules.attendance ? (() => {
        let attQuery = supabase
          .from('attendance')
          .select('status, student_id, class_id')
          .eq('institution_id', institutionId)
          .eq('date', today)
          .range(0, 9999);
        
        if (activeYearId) {
          if (isAdvanceOrHistoricalYear) {
            attQuery = attQuery.eq('academic_year_id', activeYearId);
          } else {
            attQuery = attQuery.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
          }
        }
        
        if (isRestrictedTeacher) {
          attQuery = attQuery.in('class_id', allowedClasses);
        }
        return attQuery;
      })() : Promise.resolve({ data: null, error: null });

      const [stdRes, subStdRes, clsRes, teacherRes, mRes, ledgerRes, attRes] = await Promise.all([
        stdProm, subStdProm, clsProm, teacherProm, instProm, ledgerProm, attProm
      ]);

      const allClasses = Array.isArray(clsRes.data) ? clsRes.data : [];
      const studentDedupMap = new Map<string, { id: string; class_id: string; sub_class_id?: string | null }>();
      (Array.isArray(stdRes.data) ? stdRes.data : []).forEach((s: any) => {
        if (s?.id && s?.class_id) studentDedupMap.set(s.id, s);
      });
      if (Array.isArray(subStdRes?.data)) {
        subStdRes.data.forEach((s: any) => {
          if (s?.id && s?.class_id && !studentDedupMap.has(s.id)) {
            studentDedupMap.set(s.id, s);
          }
        });
      }
      const allStudents = Array.from(studentDedupMap.values());
      let totalStudents = (!clsRes.error && allClasses.length === 0)
        ? 0
        : (isRestrictedTeacher ? allStudents.length : (stdRes.count ?? allStudents.length));

      let attendanceTodayCount = 0;
      let attendanceTodayStrictCount = 0;
      let attendanceTodayLateCount = 0;
      let attendanceTodayLeavesCount = 0;
      let attendanceTodayAbsentCount = 0;
      let pendingClassesCount = 0;

      const attData = attRes?.data;

      if (totalStudents > 0) {
        const studentAttMap = new Map<string, string[]>();
        const recordedClassIds = new Set<string>();
        const studentEffectiveClassMap = new Map<string, string>();

        allStudents.forEach((s) => {
          if (!s.id) return;
          if (isRestrictedTeacher && allowedClasses) {
            const eff = allowedClasses.includes(s.class_id)
              ? s.class_id
              : (s.sub_class_id && allowedClasses.includes(s.sub_class_id) ? s.sub_class_id : s.class_id);
            studentEffectiveClassMap.set(s.id, eff);
          } else {
            studentEffectiveClassMap.set(s.id, s.class_id);
          }
        });

        if (attData && attData.length > 0) {
          attData.forEach((a: any) => {
            if (a.class_id) recordedClassIds.add(a.class_id);
            const expectedClassId = studentEffectiveClassMap.get(a.student_id);
            if (a.class_id && expectedClassId && a.class_id !== expectedClassId) {
              return; // Keep sub-class attendance isolated from Main Class summary
            }
            if (!studentAttMap.has(a.student_id)) {
              studentAttMap.set(a.student_id, []);
            }
            studentAttMap.get(a.student_id)!.push(a.status);
          });
        }

        // Also add class IDs of students who have matched attendance entries
        allStudents.forEach((s) => {
          const effClassId = studentEffectiveClassMap.get(s.id) || s.class_id;
          if (s.id && studentAttMap.has(s.id) && effClassId) {
            recordedClassIds.add(effClassId);
          }
        });

        // Calculate attendance using the EXACT SAME finalStatus precedence logic as Attendance.tsx (Daily Report)
        allStudents.forEach((s) => {
          const effClassId = studentEffectiveClassMap.get(s.id) || s.class_id;
          const classHasTakenAttendance = effClassId ? recordedClassIds.has(effClassId) : false;
          if (!classHasTakenAttendance) return;

          const statuses = studentAttMap.get(s.id) || [];
          let finalStatus = 'not_started';
          if (!classHasTakenAttendance) {
            finalStatus = 'not_started';
          } else if (statuses.length === 0) {
            finalStatus = 'absent';
          } else if (statuses.includes('leave')) {
            finalStatus = 'leave';
          } else if (statuses.includes('late')) {
            finalStatus = 'late';
          } else if (statuses.includes('half_day')) {
            finalStatus = 'half_day';
          } else if (statuses.includes('present')) {
            finalStatus = 'present';
          } else {
            finalStatus = 'absent';
          }

          if (finalStatus === 'present') {
            attendanceTodayCount++;
            attendanceTodayStrictCount++;
          } else if (finalStatus === 'late') {
            attendanceTodayCount++;
            attendanceTodayLateCount++;
          } else if (finalStatus === 'half_day') {
            attendanceTodayCount++;
          } else if (finalStatus === 'leave') {
            attendanceTodayLeavesCount++;
          } else if (finalStatus === 'absent') {
            attendanceTodayAbsentCount++;
          }
        });

        if (allClasses.length > 0) {
          pendingClassesCount = allClasses.filter((c: any) => !recordedClassIds.has(c.id)).length;
        }
      } else if (allClasses.length > 0) {
        pendingClassesCount = allClasses.length;
      } else {
        attendanceTodayCount = 0;
        attendanceTodayLeavesCount = 0;
        attendanceTodayAbsentCount = 0;
        pendingClassesCount = 0;
      }

      const income = Array.isArray(ledgerRes.data) 
        ? ledgerRes.data.filter((e: any) => e.type === 'income').reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0) 
        : 0;
      const expense = Array.isArray(ledgerRes.data) 
        ? ledgerRes.data.filter((e: any) => e.type === 'expense').reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0) 
        : 0;

      const singleInst = Array.isArray(mRes.data) ? mRes.data[0] : mRes.data;

      let totalTeachers = teacherRes.count || 0;
      if (totalTeachers === 0) {
        if (typeof (madrasah as any)?.teacherCount === 'number' && (madrasah as any).teacherCount > 0) {
          totalTeachers = (madrasah as any).teacherCount;
        } else {
          try {
            const tRes = await fetch(`/api/teachers/list?institute_id=${institutionId}`);
            if (tRes.ok) {
              const tData = await tRes.json();
              if (tData.teachers && Array.isArray(tData.teachers)) {
                totalTeachers = tData.teachers.length;
              }
            }
          } catch (e) {}
        }
      }

      if (totalStudents === 0 && !activeYearId && typeof (madrasah as any)?.studentCount === 'number' && (madrasah as any).studentCount > 0) {
        totalStudents = (madrasah as any).studentCount;
      }

      const newStats = {
        totalStudents,
        totalClasses: clsRes.count || allClasses.length || 0,
        totalTeachers,
        smsBalance: singleInst?.sms_balance || 0,
        voiceBalance: singleInst?.balance || 0,
        attendanceToday: attendanceTodayCount,
        attendanceTodayStrict: attendanceTodayStrictCount,
        attendanceTodayLate: attendanceTodayLateCount,
        attendanceTodayLeaves: attendanceTodayLeavesCount,
        attendanceTodayAbsents: attendanceTodayAbsentCount,
        pendingAttendanceClasses: pendingClassesCount,
        academic_year_id: activeYearId,
        totalIncome: income,
        totalExpense: expense
      };

      setStats(newStats);
      await CacheService.cacheData('stats', institutionId, newStats);
    } catch (e: any) {
      console.error("Dashboard Stats Error:", e);
    } finally {
      setLoadingStats(false);
      setIsRevalidating(false);
    }
  };

  useEffect(() => { 
    if (institutionId && madrasah) {
      fetchDashboardStats();

      // Only subscribe to critical updates to prevent "Data Storms"
      // We limit re-validation frequency to at most once every 30 seconds for non-critical stats
      let lastRevalidate = 0;
      const THROTTLE = 30000;

      const throttledRefresh = () => {
        if (document.visibilityState !== 'visible') return;
        const now = Date.now();
        if (now - lastRevalidate > THROTTLE) {
          lastRevalidate = now;
          fetchDashboardStats(true);
        }
      };

      const keysToWatch = [
        { table: 'institutions', key: `dashboard_balance:${institutionId}` },
        { table: 'ledger', key: `dashboard_ledger:${institutionId}:${activeYearId || 'all'}` },
        { table: 'attendance', key: `dashboard_attendance:${institutionId}:${getTodayDateString()}` }
      ];

      const unsubscribers = keysToWatch.map(cfg => 
        requestManager.subscribe(`fetch:${cfg.table}:${cfg.key}`, throttledRefresh)
      );

      return () => unsubscribers.forEach(unsub => unsub());
    }
  }, [dataVersion, institutionId, madrasah?.id, activeYearId]);

  const canAccessAttendance = canManageAttendance || (!!profile?.permissions?.can_use_qr_attendance && modules.modules.qr_attendance);

  const topKpiCount =
    (canViewStudents ? 2 : 0) +
    1 +
    (canSendSMS ? 1 : 0) +
    (canUseVoice && modules.modules.voice_broadcast ? 1 : 0);

  return (
    <div className="space-y-6 lg:space-y-8 animate-in fade-in duration-500 pb-20 lg:pb-8">

      <SubscriptionExpiryBanner
        madrasah={madrasah}
        profileRole={role}
        lang={lang}
        studentCount={stats.totalStudents}
        variant="home"
        onPaymentSuccess={() => {
          triggerRefresh();
          if (onProfileUpdate) onProfileUpdate();
        }}
      />

      {isMainCampusAccount && multiBranchOverview && multiBranchOverview.childCount > 0 && (
        <div
          className={`mx-1 md:mx-0 p-4 sm:p-5 rounded-[1.75rem] border flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 transition-all ${
            madrasah?.theme === 'dark'
              ? 'bg-gradient-to-r from-indigo-950/70 via-slate-800/90 to-blue-950/60 border-indigo-500/30 text-white'
              : 'bg-gradient-to-r from-blue-50 via-indigo-50/70 to-white border-indigo-200/80 text-slate-900 shadow-sm'
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/25 shrink-0">
              <Building2 size={20} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black font-noto tracking-tight truncate">
                {lang === 'bn'
                  ? `সমন্বিত শাখা ড্যাশবোর্ড (${toLocaleDigits(multiBranchOverview.totalBranches, lang)} টি ক্যাম্পাস)`
                  : `Multi-Branch Overview (${multiBranchOverview.totalBranches} Campuses)`}
              </h3>
              <p className={`text-xs font-bold font-noto tabular-nums ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-600'}`}>
                {lang === 'bn'
                  ? `মূল ক্যাম্পাস + ${toLocaleDigits(multiBranchOverview.childCount, lang)} টি শাখা • সম্মিলিত মোট শিক্ষার্থী: ${toLocaleDigits(multiBranchOverview.totalStudentsAllBranches.toLocaleString('en-US'), lang)} জন`
                  : `Main + ${multiBranchOverview.childCount} Branches • Combined Students: ${multiBranchOverview.totalStudentsAllBranches.toLocaleString('en-US')}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowConsolidatedModal(true)}
            className="px-4 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-black font-noto flex items-center justify-center gap-2 shadow-md shadow-indigo-600/25 transition-all active:scale-95 shrink-0"
          >
            <BarChart3 size={16} />
            <span>{lang === 'bn' ? 'সকল শাখার রিপোর্ট' : 'Consolidated Report'}</span>
            <ChevronRight size={15} />
          </button>
        </div>
      )}

      <div className={`grid grid-cols-2 sm:grid-cols-3 ${topKpiCount === 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3 lg:gap-5 px-1 md:px-0`}>

        {canViewStudents && (
          <button onClick={onNavigateToClasses} className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-100 hover:bg-slate-50'} p-5 lg:p-6 rounded-[2rem] shadow-bubble flex flex-col items-center text-center animate-in zoom-in duration-300 active:scale-95 transition-all border`}>
             <div className="w-10 h-10 lg:w-12 lg:h-12 bg-purple-50 text-purple-500 rounded-2xl flex items-center justify-center mb-2 lg:mb-4 shadow-inner"><Users size={20} className="lg:w-6 lg:h-6" /></div>
             <h4 className={`text-xl lg:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{loadingStats ? '...' : stats.totalStudents}</h4>
             <p className="text-[10px] lg:text-[12px] font-black text-slate-400 uppercase tracking-widest mt-1 lg:mt-2">{lang === 'bn' ? 'শিক্ষার্থী' : 'Students'}</p>
          </button>
        )}
        {canViewStudents && (
          <button onClick={onNavigateToClasses} className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-100 hover:bg-slate-50'} p-5 lg:p-6 rounded-[2rem] shadow-bubble flex flex-col items-center text-center animate-in zoom-in duration-300 delay-75 active:scale-95 transition-all border`}>
             <div className="w-10 h-10 lg:w-12 lg:h-12 bg-blue-50 text-blue-500 rounded-2xl flex items-center justify-center mb-2 lg:mb-4 shadow-inner"><BookOpen size={20} className="lg:w-6 lg:h-6" /></div>
             <h4 className={`text-xl lg:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{loadingStats ? '...' : stats.totalClasses}</h4>
             <p className={`text-[10px] lg:text-[12px] font-black ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-400'} uppercase tracking-widest mt-1 lg:mt-2`}>{lang === 'bn' ? 'শ্রেনী' : 'Classes'}</p>
          </button>
        )}
        <button onClick={onNavigateToTeachers} className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-100 hover:bg-slate-50'} p-5 lg:p-6 rounded-[2rem] shadow-bubble flex flex-col items-center text-center animate-in zoom-in duration-300 delay-100 active:scale-95 transition-all border`}>
             <div className="w-10 h-10 lg:w-12 lg:h-12 bg-green-50 text-green-500 rounded-2xl flex items-center justify-center mb-2 lg:mb-4 shadow-inner"><UserIcon size={20} className="lg:w-6 lg:h-6" /></div>
             <h4 className={`text-xl lg:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{loadingStats ? '...' : stats.totalTeachers}</h4>
             <p className={`text-[10px] lg:text-[12px] font-black ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-400'} uppercase tracking-widest mt-1 lg:mt-2`}>{lang === 'bn' ? 'শিক্ষক' : 'Teachers'}</p>
        </button>
        {canSendSMS && (
          <button onClick={onNavigateToWallet} className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-100 hover:bg-slate-50'} p-5 lg:p-6 rounded-[2rem] shadow-bubble flex flex-col items-center text-center animate-in zoom-in duration-300 delay-150 active:scale-95 transition-all border`}>
             <div className="w-10 h-10 lg:w-12 lg:h-12 bg-amber-50 text-amber-500 rounded-2xl flex items-center justify-center mb-2 lg:mb-4 shadow-inner"><Zap size={20} className="lg:w-6 lg:h-6" /></div>
             <h4 className={`text-xl lg:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{loadingStats ? '...' : stats.smsBalance}</h4>
             <p className={`text-[10px] lg:text-[12px] font-black ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-400'} uppercase tracking-widest mt-1 lg:mt-2`}>{lang === 'bn' ? 'এসএমএস' : 'SMS'}</p>
          </button>
        )}
        {canUseVoice && modules.modules.voice_broadcast && (
          <button onClick={onNavigateToVoiceBroadcast} className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-100 hover:bg-slate-50'} p-5 lg:p-6 rounded-[2rem] shadow-bubble flex flex-col items-center text-center animate-in zoom-in duration-300 delay-175 active:scale-95 transition-all border`}>
             <div className="w-10 h-10 lg:w-12 lg:h-12 bg-purple-50 text-purple-500 rounded-2xl flex items-center justify-center mb-2 lg:mb-4 shadow-inner"><Mic size={20} className="lg:w-6 lg:h-6" /></div>
             <h4 className={`text-xl lg:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{loadingStats ? '...' : (stats.voiceBalance || 0).toFixed(2)}</h4>
             <p className={`text-[10px] lg:text-[12px] font-black ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-400'} uppercase tracking-widest mt-1 lg:mt-2`}>{lang === 'bn' ? 'ভয়েস' : 'Voice'}</p>
          </button>
        )}
        {canAccessAttendance && modules.modules.attendance && (
          <button 
            type="button"
            onClick={onNavigateToAttendance} 
            className={`col-span-1 sm:col-span-3 ${
              topKpiCount === 5 ? 'lg:col-span-3' : 'lg:col-span-2'
            } ${
              madrasah?.theme === 'dark' 
                ? 'bg-slate-800/90 border-slate-700 hover:bg-slate-800 hover:border-blue-500/40' 
                : 'bg-white border-slate-100 hover:border-blue-300 hover:shadow-md'
            } p-4 lg:p-6 rounded-[2rem] shadow-bubble flex flex-col justify-center animate-in zoom-in duration-300 delay-200 active:scale-[0.99] transition-all border w-full group cursor-pointer`}
          >
             {/* 4 Responsive Attendance Metrics */}
             <div className="w-full grid grid-cols-2 sm:grid-cols-4 gap-1.5 lg:gap-2.5">
                {/* 1. Present */}
                <div className="flex flex-col items-center justify-center py-1.5 lg:py-2.5 px-1 lg:px-2 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/50 group-hover:border-emerald-300 transition-colors">
                   <span className="text-[8px] lg:text-[11px] font-black text-emerald-800 dark:text-emerald-300 font-noto mb-0.5">
                     {lang === 'bn' ? 'উপস্থিত' : 'Present'}
                   </span>
                   <span className="text-sm lg:text-xl font-black text-emerald-700 dark:text-emerald-300 font-mono">
                     {loadingStats ? '...' : stats.attendanceToday}
                   </span>
                   {!loadingStats && stats.attendanceTodayLate && stats.attendanceTodayLate > 0 ? (
                     <span className="text-[8px] lg:text-[10px] font-bold text-amber-700 dark:text-amber-300 font-noto mt-0.5">
                       ({(stats.attendanceTodayStrict ?? (stats.attendanceToday - stats.attendanceTodayLate))} + {stats.attendanceTodayLate} {lang === 'bn' ? 'লেট' : 'Late'})
                     </span>
                   ) : null}
                </div>

                {/* 2. Absent */}
                <div className="flex flex-col items-center justify-center py-1.5 lg:py-2.5 px-1 lg:px-2 rounded-2xl bg-rose-50/80 dark:bg-rose-950/40 border border-rose-200/70 dark:border-rose-800/50 group-hover:border-rose-300 transition-colors">
                   <span className="text-[8px] lg:text-[11px] font-black text-rose-800 dark:text-rose-300 font-noto mb-0.5">
                     {lang === 'bn' ? 'অনুপস্থিত' : 'Absent'}
                   </span>
                   <span className="text-sm lg:text-xl font-black text-rose-700 dark:text-rose-300 font-mono">
                     {loadingStats ? '...' : stats.attendanceTodayAbsents}
                   </span>
                </div>

                {/* 3. Leave */}
                <div className="flex flex-col items-center justify-center py-1.5 lg:py-2.5 px-1 lg:px-2 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-800/50 group-hover:border-indigo-300 transition-colors">
                   <span className="text-[8px] lg:text-[11px] font-black text-indigo-800 dark:text-indigo-300 font-noto mb-0.5">
                     {lang === 'bn' ? 'ছুটি' : 'Leave'}
                   </span>
                   <span className="text-sm lg:text-xl font-black text-indigo-700 dark:text-indigo-300 font-mono">
                     {loadingStats ? '...' : stats.attendanceTodayLeaves}
                   </span>
                </div>

                {/* 4. Pending */}
                <div className="flex flex-col items-center justify-center py-1.5 lg:py-2.5 px-1 lg:px-2 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/50 group-hover:border-amber-300 transition-colors">
                   <span className="text-[8px] lg:text-[11px] font-black text-amber-800 dark:text-amber-300 font-noto mb-0.5">
                     {lang === 'bn' ? 'বাকি' : 'Pending'}
                   </span>
                   <span className="text-sm lg:text-xl font-black text-amber-700 dark:text-amber-300 font-mono">
                     {loadingStats ? '...' : `${stats.pendingAttendanceClasses}`}
                   </span>
                </div>
             </div>
          </button>
        )}
        {canViewAccounting && canViewReports && modules.modules.accounting && (
          <button onClick={onNavigateToAccounting} className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-100 hover:bg-slate-50'} p-5 lg:p-6 rounded-[2rem] shadow-bubble flex flex-col items-center text-center animate-in zoom-in duration-300 delay-225 active:scale-95 transition-all border`}>
             <div className="w-10 h-10 lg:w-12 lg:h-12 bg-emerald-50 text-emerald-500 rounded-2xl flex items-center justify-center mb-2 lg:mb-4 shadow-inner"><TrendingUp size={20} className="lg:w-6 lg:h-6" /></div>
             <h4 className={`text-xl lg:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-emerald-600'}`}>{loadingStats ? '...' : (Number(stats?.totalIncome) || 0).toLocaleString()}</h4>
             <p className={`text-[10px] lg:text-[12px] font-black ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-400'} uppercase tracking-widest mt-1 lg:mt-2`}>{lang === 'bn' ? 'চলতি মাসের আয়' : 'Current Month Income'}</p>
          </button>
        )}
        {canViewAccounting && canViewReports && modules.modules.accounting && (
          <button onClick={onNavigateToAccounting} className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-100 hover:bg-slate-50'} p-5 lg:p-6 rounded-[2rem] shadow-bubble flex flex-col items-center text-center animate-in zoom-in duration-300 delay-250 active:scale-95 transition-all border`}>
             <div className="w-10 h-10 lg:w-12 lg:h-12 bg-red-50 text-red-500 rounded-2xl flex items-center justify-center mb-2 lg:mb-4 shadow-inner"><TrendingUp size={20} className="lg:w-6 lg:h-6" style={{ transform: 'rotate(180deg)' }} /></div>
             <h4 className={`text-xl lg:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-red-600'}`}>{loadingStats ? '...' : (Number(stats?.totalExpense) || 0).toLocaleString()}</h4>
             <p className={`text-[10px] lg:text-[12px] font-black ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-400'} uppercase tracking-widest mt-1 lg:mt-2`}>{lang === 'bn' ? 'চলতি মাসের ব্যয়' : 'Current Month Expense'}</p>
          </button>
        )}
      </div>

      {isCoaching && (canViewExams || canViewStudents) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 lg:gap-4 px-1 md:px-0 font-noto">
          {canViewExams && (
            <button
              type="button"
              onClick={() => (onNavigateToQuickTest ? onNavigateToQuickTest() : onNavigateToExams?.())}
              className={`p-4 sm:p-5 rounded-[1.75rem] border flex items-center justify-between gap-3 text-left transition-all active:scale-[0.99] shadow-sm ${
                madrasah?.theme === 'dark'
                  ? 'bg-gradient-to-r from-indigo-950/70 to-slate-800 border-indigo-500/30 hover:border-indigo-400/60 text-white'
                  : 'bg-gradient-to-r from-indigo-50 via-blue-50/70 to-white border-indigo-200/80 hover:border-indigo-300 text-slate-900'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-md shrink-0">
                  <Sparkles size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black truncate">
                    {lang === 'bn' ? 'কুইক মডেল টেস্ট' : 'Quick Model Test'}
                  </h3>
                  <p className={`text-[11px] font-bold truncate ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-500'}`}>
                    {lang === 'bn' ? 'দ্রুত নম্বর এন্ট্রি, মেধা তালিকা ও SMS' : 'Fast marks, merit rank & SMS'}
                  </p>
                </div>
              </div>
              <ChevronRight size={18} className="text-indigo-500 shrink-0" />
            </button>
          )}

          {canViewStudents && (
            <button
              type="button"
              onClick={() => (onNavigateToInquiries ? onNavigateToInquiries() : onNavigateToClasses?.())}
              className={`p-4 sm:p-5 rounded-[1.75rem] border flex items-center justify-between gap-3 text-left transition-all active:scale-[0.99] shadow-sm ${
                madrasah?.theme === 'dark'
                  ? 'bg-gradient-to-r from-emerald-950/70 to-slate-800 border-emerald-500/30 hover:border-emerald-400/60 text-white'
                  : 'bg-gradient-to-r from-emerald-50 via-teal-50/70 to-white border-emerald-200/80 hover:border-emerald-300 text-slate-900'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-600 text-white flex items-center justify-center shadow-md shrink-0">
                  <UserCheck size={20} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm sm:text-base font-black truncate">
                      {lang === 'bn' ? 'ভর্তি আগ্রহী / ইনকোয়ারি' : 'Admission Inquiries'}
                    </h3>
                    {dueInquiryCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-black shrink-0">
                        {lang === 'bn'
                          ? `${toBengaliDigits(dueInquiryCount)} টি ফলো-আপ`
                          : `${dueInquiryCount} Due`}
                      </span>
                    )}
                  </div>
                  <p className={`text-[11px] font-bold truncate ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-500'}`}>
                    {lang === 'bn'
                      ? dueInquiryCount > 0
                        ? `আজকের ফলো-আপ বাকি আছে ${toBengaliDigits(dueInquiryCount)} জন`
                        : 'কল, WhatsApp, SMS ও ১-ক্লিকে ভর্তি'
                      : dueInquiryCount > 0
                        ? `${dueInquiryCount} follow-ups due today`
                        : 'Call, WhatsApp, SMS & 1-click admission'}
                  </p>
                </div>
              </div>
              <ChevronRight size={18} className="text-emerald-500 shrink-0" />
            </button>
          )}
        </div>
      )}

      {institutionId && (
        <div className="space-y-10 lg:space-y-12">
          {/* Accounting Section */}
          {canViewAccounting && canViewReports && modules.modules.accounting && (
            <div className="px-1 space-y-4">
               <div className="flex items-center gap-3 px-3">
                  <div className="w-1.5 h-6 bg-blue-600 rounded-full"></div>
                  <h2 className={`text-sm lg:text-base font-black uppercase tracking-[0.2em] ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>
                    {lang === 'bn' ? 'হিসাব রিপোর্ট' : 'Finance Report'}
                  </h2>
               </div>
               <Suspense fallback={<AnalyticsCardFallback />}>
                 <SmartFeeAnalytics 
                   institutionId={institutionId} 
                   lang={lang} 
                   month={getTodayMonthString()}
                   madrasah={madrasah}
                   role={role}
                   profile={profile}
                 />
               </Suspense>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-12 gap-6 lg:gap-8">
            {/* Attendance Section */}
            {canAccessAttendance && modules.modules.attendance && (
              <div className="space-y-6 lg:space-y-8 xl:col-span-7">
                <div className="px-1 space-y-8">
                  <div className="space-y-4">
                    <div className="flex items-center gap-3 px-3">
                       <div className="w-1.5 h-6 bg-blue-600 rounded-full"></div>
                       <h2 className={`text-sm lg:text-base font-black uppercase tracking-[0.2em] ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>
                         {lang === 'bn' ? 'হাজিরা অ্যানালিটিক্স' : 'Attendance Analytics'}
                       </h2>
                    </div>
                    <Suspense fallback={<AnalyticsCardFallback />}>
                      <AttendanceAnalyticsDashboard 
                        institutionId={institutionId} 
                        lang={lang} 
                        madrasah={madrasah}
                      />
                    </Suspense>
                  </div>
                </div>
              </div>
            )}
            
            {/* Result Section */}
            <div className="space-y-6 lg:space-y-8 xl:col-span-5">
              {canViewExams && modules.modules.results && (
                <div className="px-1 space-y-4">
                   <div className="flex items-center gap-3 px-3">
                      <div className="w-1.5 h-6 bg-purple-600 rounded-full"></div>
                      <h2 className={`text-sm lg:text-base font-black uppercase tracking-[0.2em] ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>
                        {lang === 'bn' ? 'রেজাল্ট রিপোর্ট' : 'Exam Report'}
                      </h2>
                   </div>
                   <Suspense fallback={<AnalyticsCardFallback />}>
                     <SmartResultAnalytics 
                       institutionId={institutionId} 
                       lang={lang} 
                       madrasah={madrasah}
                     />
                   </Suspense>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {isMainCampusAccount && (
        <ConsolidatedBranchDashboardModal
          isOpen={showConsolidatedModal}
          onClose={() => setShowConsolidatedModal(false)}
          madrasah={madrasah}
          lang={lang}
          activeBranchId={institutionId}
          onSwitchBranch={onSwitchBranch}
        />
      )}
    </div>
  );
};

export default Home;
