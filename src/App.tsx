import React, { useState, useEffect, useRef, Suspense, lazy, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { OfflineService } from "services/OfflineService";
import { useSyncEngine } from "hooks/useOffline";
import { useAndroidBackHandler } from "hooks/useAndroidBackHandler";
import { useBackHandler } from "utils/backHandler";
import { useAuth } from "hooks/useAuth";
import { hardReload } from "utils/reloadUtils";
import { hasAdmissionFormAccess } from "utils/packageUtils";
import Layout from "components/Layout";
import { View, Class, Student, Language, AdmissionInquiry } from "types";
import { t } from "translations";
import {
  BookOpen,
  ShieldAlert,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Globe,
  RefreshCw,
  WifiOff
} from "lucide-react";
import { useGlobalUpdate } from "hooks/useGlobalUpdate";
import { useGlobalNotifications } from "hooks/useGlobalNotifications";
import { requestManager } from "services/RequestManager";
import { supabase } from "lib/supabase";
import { getAuthHeaders } from "supabase";
import { useVoiceCall } from "context/CallContext";
import { registerNativePushToken } from "./lib/notifyParents";
import { NotificationPermissionBanner } from "components/NotificationPermissionBanner";
import {
  getDhakaDayOfMonth,
  getDhakaMonthKey,
  isInstitutionPaidForMonth,
  isUnexpiredTrialInstitution
} from "utils/subscriptionUtils";

const OfflineIndicator = React.lazy(() =>
  import("components/OfflineIndicator").then((m) => ({ default: m.OfflineIndicator }))
);
const AcademicYearSetupRequired = React.lazy(() =>
  import("components/AcademicYearSetupRequired").then((m) => ({ default: m.AcademicYearSetupRequired }))
);
const GlobalUpdateMarkdown = React.lazy(() => import("components/GlobalUpdateMarkdown"));
const Auth = React.lazy(() => import("pages/Auth"));
const Home = React.lazy(() => import("pages/Home"));
const Classes = React.lazy(() => import("pages/Classes"));
const Students = React.lazy(() => import("pages/Students"));
const StudentDetails = React.lazy(() => import("pages/StudentDetails"));
const StudentForm = React.lazy(() => import("pages/StudentForm"));
const Account = React.lazy(() => import("pages/Account"));
const TeacherAccount = React.lazy(() => import("pages/TeacherAccount"));
const SuperAccount = React.lazy(() => import("pages/SuperAccount"));
const AdminPanel = React.lazy(() => import("pages/AdminPanel"));
const WalletSMS = React.lazy(() => import("pages/WalletSMS"));
const TeacherManagement = React.lazy(() => import("pages/TeacherManagement"));
const DataManagement = React.lazy(() => import("pages/DataManagement"));
const AcademicYearManager = React.lazy(() => import("components/AcademicYearManager").then(module => ({ default: module.AcademicYearManager })));
const Accounting = React.lazy(() => import("pages/Accounting"));
const Attendance = React.lazy(() => import("pages/Attendance"));
const Exams = React.lazy(() => import("pages/Exams"));
const FinalResults = React.lazy(() => import("pages/FinalResults"));
const VoiceBroadcast = React.lazy(() => import("pages/VoiceBroadcast"));
const SmsVoiceMenu = React.lazy(() => import("pages/SmsVoiceMenu"));
const MessagesPattern = React.lazy(() => import("pages/Messages"));
const LibraryPattern = React.lazy(() => import("pages/Library"));
const AcademicCalendarPage = React.lazy(
  () => import("pages/AcademicCalendarPage"),
);
const AcademicDocuments = React.lazy(() => import("pages/AcademicDocuments"));
const Tutorials = React.lazy(() => import("pages/Tutorials"));
const ClassRoutine = React.lazy(() => import("pages/ClassRoutine"));
const Certificates = React.lazy(() => import("pages/Certificates"));
const IdCards = React.lazy(() => import("pages/IdCards"));
const ProfileSettings = React.lazy(() => import("pages/ProfileSettings"));
const ChatApp = React.lazy(() => import("pages/ChatApp").then(m => ({ default: m.ChatApp })));
const VoiceServiceDashboard = React.lazy(() =>
  import("components/VoiceServiceDashboard").then((module) => ({
    default: module.VoiceServiceDashboard,
  })),
);
const TutorialsManager = React.lazy(() =>
  import("components/TutorialsManager").then((module) => ({
    default: module.TutorialsManager,
  })),
);
const AdmissionFormPage = React.lazy(() => import("components/admission_form/AdmissionFormPage"));
const ParentPortal = React.lazy(() => import("pages/ParentPortal"));
const AdminAiAgentFloatingButton = React.lazy(() => import("components/agent/AdminAiAgentFloatingButton"));
const VisualAutopilotOverlay = React.lazy(() => import("components/agent/VisualAutopilotOverlay"));
const QuestionBuilderStudio = React.lazy(() =>
  import("pages/QuestionBuilderStudio").then((m) => ({ default: m.QuestionBuilderStudio }))
);
const MarketerPortal = React.lazy(() =>
  import("pages/MarketerPortal").then((m) => ({ default: m.MarketerPortal }))
);
const HifzTracker = React.lazy(() => import("pages/HifzTracker"));
const HostelManagement = React.lazy(() => import("pages/HostelManagement"));
const PublicInstitutionSite = React.lazy(() => import("pages/PublicInstitutionSite"));
const PublicSiteManager = React.lazy(() =>
  import("components/PublicSiteManager").then((m) => ({ default: m.PublicSiteManager }))
);
const AdmissionInquiryManager = React.lazy(() =>
  import("components/coaching/AdmissionInquiryManager").then((m) => ({ default: m.AdmissionInquiryManager }))
);

function getPublicSiteCode(): string | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname || '';
  if (path.startsWith('/m/') || path.startsWith('/s/')) {
    const seg = path.slice(3).split('/')[0]?.trim();
    if (seg) {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    }
  }
  const searchParams = new URLSearchParams(window.location.search);
  const param = (searchParams.get('m') || searchParams.get('s'))?.trim();
  return param || null;
}

const VIEW_PARENT_MAP: Partial<Record<View, View>> = {
  // Academic Documents sub-views -> parent is academic-documents
  "admission-form": "academic-documents",
  "certificates": "academic-documents",
  "id-cards": "academic-documents",
  "class-routine": "academic-documents",

  // Account / Settings sub-views -> parent is account
  "academic-documents": "account",
  "question-builder": "account",
  "profile-settings": "account",
  "automation-permissions": "account",
  "academic-year": "account",
  "academic-calendar": "account",
  "data-management": "account",
  "donations": "account",
  "tutorials": "account",
  "admin-voice-service": "account",
  "admin-tutorials": "account",
  "messages": "account",
  "hifz-tracker": "account",
  "hostel-management": "account",
  "public-website": "account",

  // Students & Classes hierarchy
  "student-form": "students",
  "student-details": "students",
  "students": "classes",
  "class-form": "classes",
  "transactions": "accounting",
  "final-results": "exams",
};

const AuthenticatedApp: React.FC = () => {
  useSyncEngine();
  const {
    session,
    profile,
    madrasah,
    activeYear,
    selectedYear,
    setSelectedYear,
    isHistoricalMode,
    isArchivedEditUnlocked,
    isArchivedReadOnly,
    unlockArchivedYearEdit,
    lockArchivedYearEdit,
    resetToActiveYear,
    isViewingArchivedYear,
    viewedAcademicYear,
    realActiveAcademicYear,
    returnToActiveYear,
    loading,
    authError,
    handleLogout,
    refreshMadrasah,
    activeBranchId,
    switchBranch
  } = useAuth();
  const [view, setView] = useState<View>(() => {
    try {
      if (typeof window !== 'undefined' && window.location.hash.includes('access_token=')) {
        return "data-management";
      }
      const returnView = sessionStorage.getItem('deenora_gdrive_return_view');
      if (returnView) {
        sessionStorage.removeItem('deenora_gdrive_return_view');
        return returnView as View;
      }
    } catch (e) {}
    return "home";
  });
  const [isMobileChatActive, setIsMobileChatActive] = useState(false);
  const [walletTab, setWalletTab] = useState<
    "templates" | "bulk-sms" | "history" | "recharge"
  >("bulk-sms");
  const [selectedClass, setSelectedClass] = useState<Class | null>(null);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [preSelectedStudentIds, setPreSelectedStudentIds] = useState<string[]>([]);
  const [preSelectedInstitutionIds, setPreSelectedInstitutionIds] = useState<string[]>([]);
  const [preSelectedMessage, setPreSelectedMessage] = useState<string>('');
  const [isEditing, setIsEditing] = useState(false);
  const [examsInitialTab, setExamsInitialTab] = useState<"exams" | "quick_tests">("exams");
  const [pendingInquiryToConvert, setPendingInquiryToConvert] = useState<AdmissionInquiry | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [lang, setLang] = useState<Language>(
    () => (localStorage.getItem("app_lang") as Language) || "bn",
  );
  const [statusModal, setStatusModal] = useState<{
    show: boolean;
    type: "success" | "error" | "info";
    title: string;
    message: string;
  }>({
    show: false,
    type: "success",
    title: "",
    message: "",
  });

  const viewHistoryRef = useRef<View[]>([]);
  const prevViewRef = useRef<View>(view);
  const isSteppingBackRef = useRef<boolean>(false);

  // Track forward view navigation history
  useEffect(() => {
    const prev = prevViewRef.current;
    if (prev !== view) {
      if (!isSteppingBackRef.current) {
        if (view === "home" || view === "admin-dashboard") {
          viewHistoryRef.current = [];
        } else {
          const stack = viewHistoryRef.current;
          if (stack[stack.length - 1] !== prev) {
            stack.push(prev);
          }
          if (stack.length > 25) {
            stack.shift();
          }
        }
      }
      isSteppingBackRef.current = false;
      prevViewRef.current = view;
    }
  }, [view]);

  const resolveAccountViewForRole = useCallback(
    (targetView: View): View => {
      if (targetView === "account") {
        const r = profile?.role;
        if (r === "super_admin" || r === "manager") return "super-account";
        if (r === "teacher") return "teacheraccount";
      }
      return targetView;
    },
    [profile?.role]
  );

  const handleBack = useCallback(
    (fallback?: View) => {
      const r = profile?.role;
      const rootView: View =
        r === "super_admin" || r === "manager" ? "admin-dashboard" : "home";

      // Clean up trailing duplicates of current view from history stack
      while (
        viewHistoryRef.current.length > 0 &&
        viewHistoryRef.current[viewHistoryRef.current.length - 1] === view
      ) {
        viewHistoryRef.current.pop();
      }

      let nextView: View | undefined;

      // Priority 1: Explicit non-root fallback provided by UI Back button
      if (fallback && fallback !== view) {
        if (fallback === "home" && viewHistoryRef.current.length > 0) {
          nextView = viewHistoryRef.current.pop();
        } else {
          const idx = viewHistoryRef.current.lastIndexOf(fallback);
          if (idx !== -1) {
            viewHistoryRef.current.splice(idx);
          } else if (viewHistoryRef.current.length > 0) {
            viewHistoryRef.current.pop();
          }
          nextView = resolveAccountViewForRole(fallback);
        }
      }

      // Priority 2: Pop from viewHistoryRef stack
      if (!nextView && viewHistoryRef.current.length > 0) {
        const popped = viewHistoryRef.current.pop()!;
        if (popped === "students" && !selectedClass) {
          nextView = viewHistoryRef.current.pop() || "classes";
        } else {
          nextView = popped;
        }
      }

      // Priority 3: Declarative VIEW_PARENT_MAP hierarchy
      if (!nextView) {
        const mappedParent = VIEW_PARENT_MAP[view];
        if (mappedParent && mappedParent !== view) {
          if (mappedParent === "students" && !selectedClass) {
            nextView = "classes";
          } else {
            nextView = resolveAccountViewForRole(mappedParent);
          }
        }
      }

      // Priority 4: Role root dashboard
      if (!nextView) {
        nextView = rootView;
      }

      // Maintain student/class state cleanly across step-back transitions
      if (view === "student-details" && nextView !== "student-form") {
        setSelectedStudent(null);
      }
      if (view === "students" && nextView === "classes") {
        setSelectedClass(null);
      }

      isSteppingBackRef.current = true;
      setView(nextView);
    },
    [view, profile?.role, selectedClass, resolveAccountViewForRole]
  );

  useAndroidBackHandler(view, setView, profile?.role, lang, () => handleBack());

  // Global Back Handlers in App.tsx (for overlays/modals only)
  useBackHandler('app-status-modal', () => {
    if (statusModal.show) {
      setStatusModal(prev => ({ ...prev, show: false }));
      return true;
    }
    return false;
  }, statusModal.show, 10);

  const { config: globalUpdate, showPopup: showUpdatePopup, dismissPopup: dismissUpdatePopup } = useGlobalUpdate();

  // Move useMemo to top level to avoid hook ordering issues
  const parsedConfig = React.useMemo(() => {
    let config = madrasah?.config_json as any;
    if (typeof config === 'string') {
      try {
        config = JSON.parse(config);
      } catch (e) {
        config = {};
      }
    }
    return config || {};
  }, [madrasah?.config_json]);

  const canUseAiAgent = React.useMemo(() => {
    const role = profile?.role;
    if (role === "super_admin" || role === "manager") return true;
    return role === "madrasah_admin" && parsedConfig?.modules?.ai_voice_autopilot === true;
  }, [profile?.role, parsedConfig]);

  useEffect(() => {
    if (!canUseAiAgent) return;

    const handleAutopilotNavigate = (event: Event) => {
      const customEvent = event as CustomEvent<{ target_view?: string }>;
      const rawTarget = String(customEvent.detail?.target_view || "").trim().toLowerCase();
      if (!rawTarget) return;

      const viewMap: Record<string, View> = {
        home: "home",
        students: selectedClass ? "students" : "classes",
        "student-form": "student-form",
        classes: "classes",
        attendance: "attendance",
        accounting: "accounting",
        fees: "accounting",
        exams: "exams",
        results: "exams",
        "final-results": "final-results",
        notices: "messages",
        "wallet-sms": "wallet-sms",
        "voice-broadcast": "voice-broadcast",
        "hifz-tracker": "hifz-tracker",
        settings: resolveAccountViewForRole("account")
      };

      const mapped = viewMap[rawTarget];
      if (mapped) {
        setView(mapped);
      }
    };

    const handleAgentDataMutated = async () => {
      try {
        const patterns = [
          'stats:',
          'fetch:',
          'fetch_all:',
          'structures:',
          'structures_full:',
          'dashboard_',
          'students',
          'classes',
          'exams',
          'notices',
          'ledger',
          'transactions'
        ];
        const targetInstId = madrasah?.id || profile?.institution_id;
        if (targetInstId) {
          patterns.push(`institution:${targetInstId}`);
        }
        await Promise.allSettled(patterns.map((p) => requestManager.invalidatePattern(p)));
      } catch (err) {
        console.warn('[App] AI agent cache invalidation notice:', err);
      } finally {
        setDataVersion((prev) => prev + 1);
        refreshMadrasah();
      }
    };

    window.addEventListener("deenora:navigate-view", handleAutopilotNavigate);
    window.addEventListener("deenora:data-mutated", handleAgentDataMutated);
    return () => {
      window.removeEventListener("deenora:navigate-view", handleAutopilotNavigate);
      window.removeEventListener("deenora:data-mutated", handleAgentDataMutated);
    };
  }, [canUseAiAgent, selectedClass, resolveAccountViewForRole, madrasah?.id, profile?.institution_id, refreshMadrasah]);

  // Self-heal missing config_json.active_academic_year_id when an active row exists in academic_years
  const healedAcademicYearRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!madrasah?.id || !activeYear?.id) return;
    if (parsedConfig?.active_academic_year_id) return;
    if (healedAcademicYearRef.current.has(madrasah.id)) return;
    if (
      profile?.role === "super_admin" ||
      profile?.role === "manager" ||
      profile?.role === "parent" ||
      profile?.role === "marketer"
    ) {
      return;
    }

    healedAcademicYearRef.current.add(madrasah.id);
    const targetInstId = madrasah.id;
    const targetYearId = activeYear.id;
    const targetStartDate = activeYear.start_date;

    (async () => {
      try {
        const { data: latestInst, error: fetchErr } = await supabase
          .from("institutions")
          .select("config_json")
          .eq("id", targetInstId)
          .maybeSingle();

        if (fetchErr) return;

        let latestCfg: Record<string, any> = {};
        if (typeof latestInst?.config_json === "string") {
          try {
            latestCfg = JSON.parse(latestInst.config_json) || {};
          } catch {
            latestCfg = {};
          }
        } else if (latestInst?.config_json && typeof latestInst.config_json === "object") {
          latestCfg = { ...latestInst.config_json };
        } else {
          latestCfg = { ...parsedConfig };
        }

        if (latestCfg.active_academic_year_id) return;

        const healedConfig = {
          ...latestCfg,
          active_academic_year_id: targetYearId,
          academic_year_start: latestCfg.academic_year_start || targetStartDate,
        };

        const { error: updateErr } = await supabase
          .from("institutions")
          .update({ config_json: healedConfig })
          .eq("id", targetInstId);

        if (!updateErr) {
          requestManager.invalidatePattern(`institution:${targetInstId}`);
          await refreshMadrasah();
        }
      } catch (err) {
        console.warn("[App] Self-heal active_academic_year_id skipped:", err);
      }
    })();
  }, [madrasah?.id, activeYear?.id, activeYear?.start_date, parsedConfig, profile?.role, refreshMadrasah]);

  const isTrialExpired = React.useMemo(() => {
    if (madrasah && !madrasah.is_super_admin && madrasah.status === 'trial' && madrasah.created_at) {
      const createdDate = new Date(madrasah.created_at);
      const expiryDate = new Date(createdDate.getTime() + 3 * 24 * 60 * 60 * 1000);
      return new Date() > expiryDate;
    }
    return false;
  }, [madrasah]);

  const [serverBillingLocked, setServerBillingLocked] = useState(false);

  useEffect(() => {
    if (
      !madrasah?.id ||
      madrasah.is_super_admin ||
      !madrasah.is_active ||
      madrasah.institution_type === 'system' ||
      profile?.role === 'super_admin' ||
      profile?.role === 'manager'
    ) {
      setServerBillingLocked(false);
      return;
    }

    // Only verify with server on Dhaka day >= 16 when local state looks unpaid and not an active trial
    const currentMonth = getDhakaMonthKey();
    if (
      getDhakaDayOfMonth() < 16 ||
      isUnexpiredTrialInstitution(madrasah) ||
      isInstitutionPaidForMonth(madrasah, currentMonth)
    ) {
      setServerBillingLocked(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        if (!headers.Authorization) return;
        const res = await fetch('/api/system?action=check-billing-lock', {
          method: 'POST',
          headers,
        });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (!cancelled && json?.success && json?.locked === true) {
          setServerBillingLocked(true);
          requestManager.invalidatePattern(`institution:${madrasah.id}`);
          refreshMadrasah();
        }
      } catch {
        // Ignore transient network errors; never lock without server confirmation
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [madrasah?.id, madrasah?.is_active, madrasah?.is_super_admin, madrasah?.status, madrasah?.subscription_end, madrasah?.config_json, profile?.role, refreshMadrasah]);

  const isLiveChatEnabled = useMemo(() => {
    if (madrasah?.is_super_admin || profile?.role === 'super_admin') return true;
    let config = madrasah?.config_json as any;
    if (typeof config === 'string') {
      try {
        config = JSON.parse(config);
      } catch (e) {
        config = {};
      }
    }
    const configModules = config?.modules || {};
    return configModules.live_chat === true || (madrasah as any)?.live_chat === true || (config as any)?.live_chat === true;
  }, [madrasah, profile?.role]);

  // Mount global real-time notifications for institution staff/admins
  useGlobalNotifications({
    institutionId: madrasah?.id,
    userId: profile?.id,
    userRole: profile?.role
  });

  const { initSignaling: initVoiceSignaling } = useVoiceCall();
  const userPhone = (profile as any)?.phone || (profile as any)?.guardian_phone;

  // Initialize Voice Call signaling and native push token for admin/teacher
  useEffect(() => {
    if (madrasah?.id && profile?.id) {
      initVoiceSignaling(madrasah.id, profile.id, userPhone);
      registerNativePushToken(undefined, userPhone, madrasah.id, profile.id);
    }
  }, [madrasah?.id, profile?.id, userPhone, initVoiceSignaling]);

  const triggerRefresh = () => {
    // Instead of total invalidation, we increment dataVersion to trigger targeted effect hooks
    // requestManager.invalidate() is too aggressive and causes "loading storms"
    setDataVersion((prev) => prev + 1);
    refreshMadrasah();
  };

  const epsReturnHandledRef = useRef<string | null>(null);
  const epsRecoveryCheckedRef = useRef<string | null>(null);

  const invalidateEpsCaches = useCallback(async () => {
    try {
      const idsToClear = new Set<string>();
      if (madrasah?.id) idsToClear.add(madrasah.id);
      if (profile?.institution_id) idsToClear.add(profile.institution_id);
      for (const id of idsToClear) {
        await requestManager.invalidatePattern(`institution:${id}`);
        await requestManager.invalidatePattern(`dashboard_balance:${id}`);
      }
      await requestManager.invalidatePattern('transactions');
    } catch (err) {
      console.warn('[App] EPS cache invalidation notice:', err);
    }
  }, [madrasah?.id, profile?.institution_id]);

  useEffect(() => {
    if (!session?.access_token || !madrasah?.id) return;
    if (typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    const epsResult = params.get('eps_result');
    const trxId = params.get('trx_id');
    const epsModule = params.get('module');

    if (!epsResult) return;

    const handleKey = `${epsResult}:${trxId || ''}:${epsModule || ''}`;
    if (epsReturnHandledRef.current === handleKey) return;
    epsReturnHandledRef.current = handleKey;

    // Clean EPS query parameters from browser URL immediately
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {}

    // Route user to the corresponding module view
    if (epsModule === 'sms') {
      setWalletTab(epsResult === 'pending' ? 'recharge' : 'history');
      setView('wallet-sms');
    } else if (epsModule === 'voice') {
      setView('voice-broadcast');
    } else if (epsModule === 'subscription') {
      setView('account');
    }

    const verifyOnce = async (id: string): Promise<string | null> => {
      try {
        const res = await fetch('/api/eps', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'verify', trx_id: id })
        });
        const data = await res.json();
        if (res.ok && data?.success && data?.status) {
          return String(data.status).toLowerCase();
        }
      } catch (err) {
        console.warn('[App] EPS verify reconciliation notice:', err);
      }
      return null;
    };

    const reconcileEpsReturn = async () => {
      let resolvedStatus = epsResult;
      if (trxId) {
        let verifiedStatus = await verifyOnce(trxId);
        if (verifiedStatus === 'pending' || (!verifiedStatus && epsResult === 'pending')) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          const retriedStatus = await verifyOnce(trxId);
          if (retriedStatus) verifiedStatus = retriedStatus;
        }

        if (verifiedStatus === 'approved') resolvedStatus = 'success';
        else if (verifiedStatus === 'cancelled') resolvedStatus = 'cancelled';
        else if (verifiedStatus === 'rejected') resolvedStatus = 'failed';
        else if (verifiedStatus === 'pending') resolvedStatus = 'pending';
      }

      if (resolvedStatus === 'success') {
        try {
          localStorage.removeItem('deenora_eps_return');
        } catch {}
        await invalidateEpsCaches();
        await refreshMadrasah();
        triggerRefresh();
        setStatusModal({
          show: true,
          type: 'success',
          title: 'পেমেন্ট সফল হয়েছে!',
          message: 'আপনার পেমেন্ট সফলভাবে সম্পন্ন হয়েছে এবং অ্যাকাউন্টে যুক্ত করা হয়েছে।'
        });
      } else if (resolvedStatus === 'cancelled') {
        try {
          localStorage.removeItem('deenora_eps_return');
        } catch {}
        await refreshMadrasah();
        triggerRefresh();
        setStatusModal({
          show: true,
          type: 'error',
          title: 'পেমেন্ট বাতিল',
          message: 'আপনি পেমেন্টটি বাতিল করেছেন।'
        });
      } else if (resolvedStatus === 'pending') {
        try {
          if (trxId) {
            localStorage.setItem('deenora_eps_return', JSON.stringify({
              trxId,
              module: epsModule || 'sms',
              timestamp: Date.now()
            }));
          }
        } catch {}
        if (epsModule === 'sms') {
          setWalletTab('recharge');
        }
        await refreshMadrasah();
        triggerRefresh();
        setStatusModal({
          show: true,
          type: 'info',
          title: 'পেমেন্ট যাচাই অপেক্ষমাণ',
          message: 'আপনার পেমেন্টটি এখনও প্রক্রিয়াধীন রয়েছে। টাকা কেটে থাকলে রিচার্জ হিস্ট্রি থেকে "যাচাই করুন" বাটনে ক্লিক করে ব্যালেন্স যুক্ত করুন।'
        });
      } else {
        try {
          localStorage.removeItem('deenora_eps_return');
        } catch {}
        await refreshMadrasah();
        triggerRefresh();
        setStatusModal({
          show: true,
          type: 'error',
          title: 'পেমেন্ট ব্যর্থ হয়েছে',
          message: 'পেমেন্ট সম্পন্ন হয়নি। টাকা কেটে থাকলে রিচার্জ হিস্ট্রি থেকে "যাচাই করুন" বাটনে ক্লিক করে পুনরায় যাচাই করুন।'
        });
      }
    };

    reconcileEpsReturn();
  }, [session?.access_token, madrasah?.id, invalidateEpsCaches]);

  // Automatic recovery for interrupted EPS browser redirects (when URL has no eps_result param)
  useEffect(() => {
    if (!session?.access_token || !madrasah?.id) return;
    if (typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    if (params.get('eps_result')) return;

    const rawStored = localStorage.getItem('deenora_eps_return');
    if (!rawStored) return;

    let parsed: { trxId?: string; module?: string; timestamp?: number } | null = null;
    try {
      parsed = JSON.parse(rawStored);
    } catch {
      try { localStorage.removeItem('deenora_eps_return'); } catch {}
      return;
    }

    const trxId = typeof parsed?.trxId === 'string' ? parsed.trxId.trim() : '';
    const timestamp = typeof parsed?.timestamp === 'number' ? parsed.timestamp : 0;
    const maxAgeMs = 24 * 60 * 60 * 1000;

    if (!trxId || !timestamp || Date.now() - timestamp > maxAgeMs) {
      try { localStorage.removeItem('deenora_eps_return'); } catch {}
      return;
    }

    if (epsRecoveryCheckedRef.current === trxId) return;
    epsRecoveryCheckedRef.current = trxId;

    const recoverPendingEps = async () => {
      try {
        const res = await fetch('/api/eps', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'verify', trx_id: trxId })
        });

        if (res.status === 403 || res.status === 404) {
          try { localStorage.removeItem('deenora_eps_return'); } catch {}
          return;
        }

        const data = await res.json();
        if (!res.ok || !data?.success) return;

        const status = String(data.status || '').toLowerCase();
        if (status === 'approved') {
          try { localStorage.removeItem('deenora_eps_return'); } catch {}
          await invalidateEpsCaches();
          await refreshMadrasah();
          triggerRefresh();
          setStatusModal({
            show: true,
            type: 'success',
            title: 'পেমেন্ট সফল হয়েছে!',
            message: 'আপনার পূর্ববর্তী অনলাইন পেমেন্টটি সফলভাবে যাচাই হয়েছে এবং অ্যাকাউন্টে ব্যালেন্স যুক্ত করা হয়েছে।'
          });
        } else if (status === 'cancelled' || status === 'rejected') {
          try { localStorage.removeItem('deenora_eps_return'); } catch {}
        }
        // Keep in localStorage if still pending (auto-expires after 24h)
      } catch (err) {
        console.warn('[App] EPS auto-recovery check skipped:', err);
      }
    };

    recoverPendingEps();
  }, [session?.access_token, madrasah?.id, invalidateEpsCaches]);

  useEffect(() => {
    if ((profile?.role === "super_admin" || profile?.role === "manager") && view === "home") {
      setView("admin-dashboard");
    }
  }, [profile?.role, view]);

  useEffect(() => {
    try {
      window.scrollTo(0, 0);
      const scrollable = document.querySelector('main');
      if (scrollable) {
        scrollable.scrollTop = 0;
      }
    } catch (e) {}
  }, [view]);

  useEffect(() => {
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    const isAuth = !session && !madrasah && profile?.role !== 'parent';
    const isDark = madrasah?.theme === 'dark';
    const isSplash = loading || (session && !madrasah);
    const isParent = profile?.role === 'parent';
    const bgColor = (isSplash || isAuth || isDark || isParent) ? "#0F172A" : "#EBF5FF"; // Match Layout.tsx bg-[#EBF5FF]
    
    if (themeColorMeta) {
      themeColorMeta.setAttribute("content", bgColor);
    }
    document.body.style.backgroundColor = bgColor;

    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [loading, madrasah?.theme, session, madrasah, profile?.role]);

  useEffect(() => {
    const handleStatusChange = () => {
      if (navigator.onLine) {
        OfflineService.processQueue();
        triggerRefresh();
      }
    };
    window.addEventListener("online", handleStatusChange);
    window.addEventListener("offline", handleStatusChange);
    return () => {
      window.removeEventListener("online", handleStatusChange);
      window.removeEventListener("offline", handleStatusChange);
    };
  }, []);

  if (loading || (session && !madrasah))
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#0F172A] relative overflow-hidden">
        {/* Decorative Background */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-20 -right-20 w-96 h-96 bg-blue-500/10 rounded-full blur-3xl animate-pulse"></div>
          <div className="absolute -bottom-20 -left-20 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl animate-pulse" style={{ animationDelay: '1s' }}></div>
        </div>

        <div className="flex flex-col items-center justify-center animate-in fade-in zoom-in duration-1000 z-10">
          <div className="relative flex items-center justify-center mb-8">
            {/* Outer glowing rings */}
            <div className="absolute w-24 h-24 border border-blue-500/30 rounded-full animate-[spin_3s_linear_infinite]"></div>
            <div className="absolute w-32 h-32 border border-indigo-500/20 rounded-full animate-[spin_4s_linear_infinite_reverse]"></div>
            <div className="absolute w-16 h-16 bg-blue-500/20 rounded-full blur-xl animate-pulse"></div>
            
            {/* Center Icon */}
            <div className="relative w-16 h-16 bg-white/5 backdrop-blur-md rounded-2xl border border-white/10 flex items-center justify-center shadow-2xl overflow-hidden group">
              <div className="absolute inset-0 bg-gradient-to-br from-blue-500/20 to-indigo-500/20 opacity-0 group-hover:opacity-100 transition-opacity"></div>
              <BookOpen size={28} className="text-blue-400 animate-pulse" strokeWidth={1.5} />
            </div>
          </div>
          
          <div className="space-y-3 text-center">
            <h1 className="text-white font-black tracking-[0.5em] text-sm uppercase opacity-90">
              DEENORA
            </h1>
            <div className="flex items-center justify-center gap-1.5 opacity-60">
              <div className="w-1.5 h-1.5 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></div>
              <div className="w-1.5 h-1.5 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></div>
              <div className="w-1.5 h-1.5 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></div>
            </div>
          </div>
        </div>
      </div>
    );

  if (authError) {
    const authErrorLower = authError.toLowerCase();
    const isNetworkAuthError =
      authErrorLower.includes('timeout') ||
      authErrorLower.includes('সংযোগ') ||
      authErrorLower.includes('ইন্টারনেট') ||
      authErrorLower.includes('network') ||
      authErrorLower.includes('connection');

    if (isNetworkAuthError) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-[#0F172A] p-6 sm:p-10 text-center text-white font-noto">
          <div className="w-full max-w-md bg-slate-900/90 border border-amber-500/30 rounded-3xl p-8 shadow-2xl flex flex-col items-center">
            <div className="w-20 h-20 rounded-full bg-amber-500/15 border border-amber-400/30 flex items-center justify-center mb-6">
              <WifiOff size={40} className="text-amber-400" />
            </div>
            <h1 className="text-2xl sm:text-3xl font-black mb-3 text-white">
              নেটওয়ার্ক সংযোগে সমস্যা
            </h1>
            <p className="text-base text-slate-300 leading-relaxed mb-8">
              ইন্টারনেট ধীরগতির হওয়ায় সার্ভার থেকে তথ্য আসতে দেরি হচ্ছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।
            </p>
            <div className="flex flex-col gap-3 w-full max-w-xs">
              <button
                onClick={hardReload}
                className="min-h-[48px] px-8 py-3.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-full font-black shadow-lg active:scale-95 transition-all w-full flex items-center justify-center gap-2"
              >
                <RefreshCw size={18} />
                পুনরায় চেষ্টা করুন
              </button>
              <button
                onClick={handleLogout}
                className="min-h-[48px] px-8 py-3.5 bg-slate-800 hover:bg-slate-700 text-white rounded-full font-black shadow-md active:scale-95 transition-all w-full border border-slate-700"
              >
                লগ আউট করুন
              </button>
              <button
                onClick={() => {
                  localStorage.clear();
                  hardReload();
                }}
                className="min-h-[48px] px-8 py-3.5 bg-transparent hover:bg-slate-800/60 text-slate-400 hover:text-slate-200 rounded-full font-bold active:scale-95 transition-all w-full border border-slate-700/60"
              >
                ক্যাশ ক্লিয়ার করুন
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-red-500 p-10 text-center text-white font-noto">
        <ShieldAlert size={80} className="mb-6 animate-bounce" />
        <h1 className="text-3xl font-black mb-4">নিরাপত্তা সতর্কতা!</h1>
        <p className="text-lg opacity-80 mb-8">{authError}</p>
        <div className="flex flex-col gap-4 w-full max-w-xs">
          <button
            onClick={hardReload}
            className="px-10 py-4 bg-white text-red-600 rounded-full font-black shadow-2xl active:scale-95 transition-all w-full"
          >
            পুনরায় চেষ্টা করুন
          </button>
          <button
            onClick={handleLogout}
            className="px-10 py-4 bg-red-700 text-white rounded-full font-black shadow-lg active:scale-95 transition-all w-full border border-white/20"
          >
            লগ আউট করুন
          </button>
          <button
            onClick={() => {
              localStorage.clear();
              hardReload();
            }}
            className="px-10 py-4 bg-slate-800 text-white rounded-full font-black shadow-lg active:scale-95 transition-all w-full border border-white/10"
          >
            ক্যাশ ক্লিয়ার করুন
          </button>
        </div>
      </div>
    );
  }

  if (!session && !madrasah && profile?.role !== 'parent') return (
    <Suspense
      fallback={
        <div className="min-h-screen flex flex-col items-center justify-center bg-[#0F172A] p-4 text-center">
          <div className="w-12 h-12 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mb-4" />
          <h3 className="text-white font-black tracking-widest text-xs uppercase opacity-80">DEENORA</h3>
        </div>
      }
    >
      <Auth lang={lang} />
    </Suspense>
  );

  if (madrasah && !madrasah.is_super_admin && (!madrasah.is_active || isTrialExpired || serverBillingLocked)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#0F172A] p-4 text-center">
        <div className="w-20 h-20 bg-red-500/10 rounded-full flex items-center justify-center mb-6">
          <ShieldAlert className="text-red-500" size={32} />
        </div>
        <h2 className="text-2xl font-black text-white mb-2">
          {isTrialExpired ? 'Trial Period Expired' : 'Access Restricted'}
        </h2>
        <p className="text-slate-400 mb-8 max-w-sm">
          {isTrialExpired
            ? 'আপনার ট্রায়াল পিরিয়ড শেষ হয়ে গিয়েছে। সার্ভিসটি নিয়মিত ব্যবহার করতে দয়া করে সাবস্ক্রিপশন সম্পন্ন করুন।'
            : serverBillingLocked
              ? 'আপনার চলতি মাসের সাবস্ক্রিপশন ফি ১৫ তারিখের মধ্যে পরিশোধ না হওয়ায় অ্যাকাউন্টটি সাময়িকভাবে বন্ধ করা হয়েছে। পুনরায় চালু করতে অ্যাডমিনের সাথে যোগাযোগ করুন।'
              : 'আপনার প্রতিষ্ঠানটির অ্যাক্সেস বন্ধ করা হয়েছে। দয়া করে অ্যাডমিনের সাথে যোগাযোগ করুন।'}
        </p>
        
        <div className="flex flex-col gap-4 w-full max-w-xs mb-8">
          <a
            href={`tel:${profile?.role === 'parent' ? (madrasah?.phone || '+8801629780297') : '+8801629780297'}`}
            className="flex items-center justify-center gap-3 px-8 py-3 bg-slate-800 text-white rounded-full font-bold border border-slate-700 hover:bg-slate-700 transition-all"
          >
            <Globe size={18} className="text-blue-400" />
            {profile?.role === 'parent' ? (madrasah?.phone || '+8801629780297') : '+8801629780297'}
          </a>
          <a
            href={`https://wa.me/${(profile?.role === 'parent' ? (madrasah?.phone || '8801629780297') : '8801629780297').replace(/[^0-9]/g, '')}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-3 px-8 py-3 bg-[#25D366] text-white rounded-full font-bold hover:opacity-90 transition-all"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
            </svg>
            WhatsApp Support
          </a>
        </div>

        <button
          onClick={handleLogout}
          className="px-8 py-3 bg-red-500 text-white rounded-full font-black shadow-lg shadow-red-500/20 active:scale-95 transition-all"
        >
          লগআউট করুন
        </button>
      </div>
    );
  }

  if (profile && profile.role !== 'super_admin' && profile.is_active === false) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#0F172A] p-4 text-center">
        <div className="w-20 h-20 bg-red-500/10 rounded-full flex items-center justify-center mb-6">
          <ShieldAlert className="text-red-500" size={32} />
        </div>
        <h2 className="text-2xl font-black text-white mb-2">Account Blocked</h2>
        <p className="text-slate-400 mb-8 max-w-sm">
          আপনার অ্যাকাউন্টটি ব্লক করা হয়েছে। দয়া করে আপনার প্রতিষ্ঠানের অ্যাডমিনের সাথে যোগাযোগ করুন।
        </p>

        <div className="flex flex-col gap-4 w-full max-w-xs mb-8">
          <a
            href={`tel:${profile?.role === 'parent' ? (madrasah?.phone || '+8801629780297') : '+8801629780297'}`}
            className="flex items-center justify-center gap-3 px-8 py-3 bg-slate-800 text-white rounded-full font-bold border border-slate-700 hover:bg-slate-700 transition-all"
          >
            <Globe size={18} className="text-blue-400" />
            {profile?.role === 'parent' ? (madrasah?.phone || '+8801629780297') : '+8801629780297'}
          </a>
          <a
            href={`https://wa.me/${(profile?.role === 'parent' ? (madrasah?.phone || '8801629780297') : '8801629780297').replace(/[^0-9]/g, '')}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-3 px-8 py-3 bg-[#25D366] text-white rounded-full font-bold hover:opacity-90 transition-all"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
            </svg>
            WhatsApp Support
          </a>
        </div>
        
        <button
          onClick={handleLogout}
          className="px-8 py-3 bg-red-500 text-white rounded-full font-black shadow-lg shadow-red-500/20 active:scale-95 transition-all"
        >
          লগআউট করুন
        </button>
      </div>
    );
  }

  if (profile?.role === "marketer") {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex flex-col items-center justify-center bg-[#F8FAFC] p-4 text-center">
            <div className="w-12 h-12 border-4 border-blue-500/30 border-t-blue-600 rounded-full animate-spin mb-4" />
            <h3 className="text-[#1E3A8A] font-black tracking-widest text-xs uppercase opacity-80">DEENORA MARKETER PORTAL</h3>
          </div>
        }
      >
        <MarketerPortal
          profile={profile}
          onLogout={handleLogout}
          lang={lang}
          setLang={(newLang) => {
            setLang(newLang);
            localStorage.setItem("app_lang", newLang);
          }}
        />
      </Suspense>
    );
  }

  // Dedicated distraction-free Live Kitchen Dashboard for Cook staff (is_hostel_kitchen without full hostel admin)
  const isKitchenOnlyStaff =
    profile?.role === "teacher" &&
    profile?.permissions?.is_hostel_kitchen === true &&
    !profile?.permissions?.can_manage_hostel &&
    parsedConfig?.modules?.hostel_management === true;

  if (isKitchenOnlyStaff) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex flex-col items-center justify-center bg-[#0F172A] p-4 text-center">
            <div className="w-12 h-12 border-4 border-amber-500/30 border-t-amber-500 rounded-full animate-spin mb-4" />
            <h3 className="text-white font-black tracking-widest text-xs uppercase opacity-80">
              {lang === "bn" ? "কিচেন ড্যাশবোর্ড লোড হচ্ছে..." : "LOADING KITCHEN DASHBOARD..."}
            </h3>
          </div>
        }
      >
        <div className={`min-h-screen w-full ${madrasah?.theme === "dark" ? "bg-[#0F172A]" : "bg-[#F8FAFC]"} px-4 py-4 sm:p-6`}>
          <HostelManagement
            madrasah={madrasah}
            onBack={handleLogout}
            onLogout={handleLogout}
            lang={lang}
            activeYear={selectedYear || activeYear}
            profile={profile}
            kitchenOnlyMode={true}
          />
        </div>
      </Suspense>
    );
  }

  const renderView = () => {
    const role = profile?.role || "accountant";
    
    // parsedConfig is now at top level; fall back to activeYear?.id so institutions with an active academic_years row are never locked out
    const activeYearId = parsedConfig?.active_academic_year_id || activeYear?.id;
    
    const isAdmin = role === "madrasah_admin" || role === "super_admin" || role === "manager";

    if (role === "parent") {
      const parentSession = JSON.parse(localStorage.getItem('parent_session') || '{}');
      return (
        <ParentPortal
          lang={lang}
          studentId={parentSession.student_id}
          madrasah={madrasah}
        />
      );
    }

    // Views that are allowed even without an academic year
    const allowedViews = [
      "account",
      "super-account",
      "admin-dashboard",
      "admin-panel",
      "tutorials",
      "academic-documents",
      "admin-tutorials",
      "admin-voice-service",
      "messages",
      "academic-year",
      "profile-settings",
      "automation-permissions",
      "hostel-management",
      "public-website"
    ];

    if (
      !activeYearId &&
      !allowedViews.includes(view) &&
      role !== "super_admin" &&
      role !== "manager" &&
      madrasah
    ) {
      return (
        <AcademicYearSetupRequired
          madrasah={madrasah}
          lang={lang}
          onUpdate={triggerRefresh}
          isAdmin={isAdmin}
          userRole={role}
        />
      );
    }

    switch (view) {
      case "home":
        return (
          <Home
            onStudentClick={(s) => {
              setSelectedStudent(s);
              setView("student-details");
            }}
            lang={lang}
            dataVersion={dataVersion}
            triggerRefresh={triggerRefresh}
            institutionId={madrasah?.id}
            madrasah={madrasah}
            profile={profile}
            activeYear={selectedYear || activeYear}
            onNavigateToWallet={() => {
              const modules = {
                voice_broadcast: true,
                sms: true,
                ...(madrasah?.config_json?.modules || {}),
              };
              if (modules.sms !== false || modules.voice_broadcast) {
                setWalletTab("bulk-sms");
                setView("wallet-sms");
              }
            }}
            onNavigateToAccounting={() => setView("accounting")}
            onNavigateToAttendance={() => setView("attendance")}
            onNavigateToExams={() => {
              setExamsInitialTab("exams");
              setView("exams");
            }}
            onNavigateToQuickTest={() => {
              setExamsInitialTab("quick_tests");
              setView("exams");
            }}
            onNavigateToInquiries={() => setView("coaching-inquiries")}
            onNavigateToClasses={() => setView("classes")}
            onNavigateToTeachers={() => setView("teachers")}
            onSwitchBranch={switchBranch}
            onNavigateToVoiceBroadcast={() => {
              setView("voice-broadcast");
            }}
            onNavigateToMessages={() => setView("messages")}
            onNavigateToCertificates={() => setView("certificates")}
            onNavigateToDonations={() => {
              localStorage.setItem("open_donations_tab", "true");
              setView("accounting");
            }}
            onProfileUpdate={refreshMadrasah}
          />
        );
      case "classes":
        return (
          <Classes
            onClassClick={(cls) => {
              setSelectedClass(cls);
              setView("students");
            }}
            onStudentClick={(student) => {
              setSelectedClass(null);
              setSelectedStudent(student);
              setView("student-details");
            }}
            lang={lang}
            madrasah={madrasah}
            dataVersion={dataVersion}
            triggerRefresh={triggerRefresh}
            readOnly={
              isArchivedReadOnly || (
                role !== "madrasah_admin" &&
                role !== "super_admin" &&
                !profile?.permissions?.can_manage_classes
              )
            }
            profile={profile}
            activeYear={selectedYear || activeYear}
            selectedYear={selectedYear}
          />
        );
      case "students":
        if (!selectedClass) {
          setView("classes");
          return null;
        }
        return (
          <Students
            selectedClass={selectedClass}
            madrasah={madrasah}
            profile={profile}
            onStudentClick={(s) => {
              setSelectedStudent(s);
              setView("student-details");
            }}
            onAddClick={() => {
              setIsEditing(false);
              setSelectedStudent(null);
              setView("student-form");
            }}
            onBack={() => handleBack("classes")}
            lang={lang}
            dataVersion={dataVersion}
            triggerRefresh={triggerRefresh}
            selectedYear={selectedYear}
            activeYear={activeYear}
            readOnly={isArchivedReadOnly}
            canAdd={
              !isArchivedReadOnly && (
                role === "madrasah_admin" ||
                role === "super_admin" ||
                !!profile?.permissions?.can_manage_students
              )
            }
            canSendSMS={
              role === "madrasah_admin" ||
              role === "super_admin" ||
              !!profile?.permissions?.can_send_sms
            }
            canUseVoice={
              role === "madrasah_admin" ||
              role === "super_admin" ||
              !!profile?.permissions?.can_use_voice_call
            }
            institutionId={madrasah?.id}
            onNavigateToVoiceBroadcast={(ids) => {
              setPreSelectedStudentIds(ids);
              setView("voice-broadcast");
            }}
            onConvertInquiry={(inquiry) => {
              setPendingInquiryToConvert(inquiry);
              setIsEditing(false);
              setSelectedStudent({
                student_name: inquiry.student_name,
                guardian_phone: inquiry.phone,
                guardian_name: inquiry.guardian_name || "",
                class_id: inquiry.interested_class_id || selectedClass?.id || "",
              } as Student);
              setView("student-form");
            }}
          />
        );
      case "teachers":
        return (
          <TeacherManagement
            madrasah={madrasah}
            lang={lang}
            onBack={() => handleBack("home")}
            role={role}
            profile={profile}
          />
        );
      case "student-details":
        if (!selectedStudent) {
          setView(selectedClass ? "students" : "home");
          return null;
        }
        return (
          <StudentDetails
            student={selectedStudent}
            madrasah={madrasah}
            onEdit={() => {
              setIsEditing(true);
              setView("student-form");
            }}
            onBack={() => handleBack(selectedClass ? "students" : "classes")}
            lang={lang}
            readOnly={
              isArchivedReadOnly || (
                role !== "madrasah_admin" &&
                role !== "super_admin" &&
                !profile?.permissions?.can_manage_students
              )
            }
            institutionId={madrasah?.id}
            triggerRefresh={triggerRefresh}
            role={role}
            profile={profile}
            onStudentUpdate={(updated) => setSelectedStudent(updated)}
          />
        );
      case "student-form":
        return (
          <StudentForm
            student={selectedStudent}
            madrasah={madrasah}
            defaultClassId={selectedClass?.id}
            isEditing={isEditing}
            activeYear={selectedYear || activeYear}
            isViewingArchivedYear={isViewingArchivedYear}
            viewedAcademicYear={viewedAcademicYear}
            realActiveAcademicYear={realActiveAcademicYear}
            onReturnToActiveYear={() => {
              returnToActiveYear();
              triggerRefresh();
            }}
            onSuccess={async (updatedStudent) => {
              const wasConverting = Boolean(pendingInquiryToConvert);
              if (pendingInquiryToConvert && updatedStudent?.id && madrasah?.id) {
                try {
                  await supabase
                    .from("admission_inquiries")
                    .update({
                      status: "admitted",
                      admitted_student_id: updatedStudent.id,
                      updated_at: new Date().toISOString(),
                    })
                    .eq("id", pendingInquiryToConvert.id)
                    .eq("institution_id", madrasah.id);
                } catch (e) {
                  console.error("Failed to mark inquiry as admitted:", e);
                }
                setPendingInquiryToConvert(null);
              } else if (wasConverting) {
                setPendingInquiryToConvert(null);
              }
              if (updatedStudent) {
                setSelectedStudent(updatedStudent);
              }
              triggerRefresh();
              isSteppingBackRef.current = true;
              if (isEditing && selectedStudent) {
                setView("student-details");
              } else if (wasConverting && !selectedClass) {
                setView(updatedStudent ? "student-details" : "coaching-inquiries");
              } else {
                setView(selectedClass ? "students" : (updatedStudent ? "student-details" : "classes"));
              }
            }}
            onCancel={() => {
              const wasConverting = Boolean(pendingInquiryToConvert);
              setPendingInquiryToConvert(null);
              if (wasConverting && !selectedClass) {
                handleBack("coaching-inquiries");
              } else {
                handleBack(isEditing && selectedStudent ? "student-details" : "students");
              }
            }}
            lang={lang}
          />
        );
      case "account":
        return (
          <Account
            lang={lang}
            setLang={(l) => {
              setLang(l);
              localStorage.setItem("app_lang", l);
            }}
            initialMadrasah={madrasah}
            setView={setView}
            onLogout={handleLogout}
            onProfileUpdate={refreshMadrasah}
            profile={profile}
            dataVersion={dataVersion}
            activeBranchId={activeBranchId}
            onSwitchBranch={switchBranch}
          />
        );
      case "teacheraccount":
        return (
          <TeacherAccount
            lang={lang}
            setLang={(l) => {
              setLang(l);
              localStorage.setItem("app_lang", l);
            }}
            madrasah={madrasah}
            setView={setView}
            onLogout={handleLogout}
            profile={profile}
            dataVersion={dataVersion}
          />
        );
      case "academic-year":
        return (
          <AcademicYearManager
            institution={madrasah}
            onClose={() => handleBack('account')}
            onUpdate={refreshMadrasah}
            lang={lang}
            userRole={profile?.role}
            selectedViewingYear={selectedYear}
            onSelectViewingYear={(yr) => {
              setSelectedYear(yr);
              triggerRefresh();
            }}
            onResetViewingYear={() => {
              returnToActiveYear();
              triggerRefresh();
            }}
          />
        );
      case "public-website":
        if (role === "teacher" && !profile?.permissions?.can_manage_website) {
          return (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[420px]">
              <div className="w-16 h-16 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
                <ShieldAlert size={32} />
              </div>
              <h2 className="text-xl font-black text-slate-800 dark:text-white mb-2">
                {lang === 'bn' ? 'পাবলিক ওয়েবসাইট অনুমতি প্রয়োজন' : 'Public Website Access Required'}
              </h2>
              <p className="text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
                {lang === 'bn'
                  ? 'পাবলিক ওয়েবসাইট ও অনলাইন ভর্তি পরিচালনা করার অনুমতি আপনার অ্যাকাউন্টে দেওয়া হয়নি।'
                  : 'You do not have permission to manage the public website.'}
              </p>
              <button
                onClick={() => handleBack('teacheraccount')}
                className="px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-md hover:bg-blue-700 transition-all"
              >
                {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
              </button>
            </div>
          );
        }
        return (
          <PublicSiteManager
            madrasah={madrasah}
            lang={lang}
            activeYear={selectedYear || activeYear}
            onApproved={() => triggerRefresh()}
            onUpdated={() => refreshMadrasah()}
            onBack={() => setView(role === 'teacher' ? 'teacheraccount' : 'account')}
            isPageMode={true}
          />
        );
      case "super-account":
        if (role !== "super_admin" && role !== "manager") {
          setView("home");
          return null;
        }
        return (
          <SuperAccount
            lang={lang}
            setLang={(l) => {
              setLang(l);
              localStorage.setItem("app_lang", l);
            }}
            initialMadrasah={madrasah}
            setView={setView}
            onLogout={handleLogout}
            onProfileUpdate={triggerRefresh}
            setStatusModal={setStatusModal}
            dataVersion={dataVersion}
            triggerRefresh={triggerRefresh}
            profile={profile}
          />
        );
      case "admin-panel":
      case "admin-institutions":
      case "admin-approvals":
      case "admin-dashboard":
        if (role !== "super_admin" && role !== "manager") {
          setView("home");
          return null;
        }

        const permissions = profile?.permissions;
        if (view === "admin-dashboard" && permissions?.dashboard === false) {
          setView("home");
          return null;
        }
        if ((view === "admin-panel" || view === "admin-institutions") && permissions?.institutions === false) {
          setView("home");
          return null;
        }
        if (view === "admin-approvals" && permissions?.approvals === false) {
          setView("home");
          return null;
        }

        return (
          <AdminPanel
            lang={lang}
            currentView={
              view === "admin-approvals"
                ? "approvals"
                : view === "admin-dashboard"
                  ? "dashboard"
                  : "list"
            }
            dataVersion={dataVersion}
            triggerRefresh={triggerRefresh}
            onProfileUpdate={refreshMadrasah}
            madrasah={madrasah}
            profile={profile}
            setStatusModal={setStatusModal}
            onNavigateToVoiceBroadcast={(ids) => {
              setPreSelectedInstitutionIds(ids);
              setView("voice-broadcast");
            }}
            onNavigateToSMSBroadcast={(ids, msg) => {
              setPreSelectedInstitutionIds(ids);
              if (msg) setPreSelectedMessage(msg);
              setView("wallet-sms");
            }}
          />
        );
      case "admin-voice-service":
        if (role !== "super_admin" && role !== "manager") {
          setView("home");
          return null;
        }
        return (
          <VoiceServiceDashboard
            onBack={() => handleBack("account")}
            madrasah={madrasah}
            setStatusModal={setStatusModal}
          />
        );
      case "admin-tutorials":
        if (role !== "super_admin" && role !== "manager") {
          setView("home");
          return null;
        }
        return (
          <TutorialsManager
            onBack={() => handleBack("account")}
            madrasah={madrasah}
            setStatusModal={setStatusModal}
          />
        );
      case "wallet-sms":
        return (
          <WalletSMS
            lang={lang}
            madrasah={madrasah}
            triggerRefresh={triggerRefresh}
            dataVersion={dataVersion}
            initialTab={walletTab}
            role={role}
            profile={profile}
            onBack={() => {
              setPreSelectedInstitutionIds([]);
              setPreSelectedMessage('');
              handleBack("home");
            }}
            preSelectedInstitutionIds={preSelectedInstitutionIds}
            initialMessage={preSelectedMessage}
            activeYear={selectedYear || activeYear}
          />
        );
      case "voice-broadcast":
        return (
          <VoiceBroadcast
            lang={lang}
            madrasah={madrasah}
            triggerRefresh={triggerRefresh}
            dataVersion={dataVersion}
            role={role}
            profile={profile}
            onBack={() => {
              setPreSelectedStudentIds([]);
              setPreSelectedInstitutionIds([]);
              handleBack("home");
            }}
            preSelectedStudentIds={preSelectedStudentIds}
            preSelectedInstitutionIds={preSelectedInstitutionIds}
            activeYear={selectedYear || activeYear}
          />
        );
      case "sms-voice-menu":
        return (
          <SmsVoiceMenu
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack("home")}
            onNavigateToSms={() => setView("wallet-sms")}
            onNavigateToVoice={() => setView("voice-broadcast")}
            role={role}
            profile={profile}
          />
        );
      case "academic-calendar":
        return (
          <AcademicCalendarPage
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack(role === 'super_admin' || role === 'manager' ? 'super-account' : (role === 'teacher' ? 'teacheraccount' : 'account'))}
            role={role}
          />
        );
      case "tutorials":
        return (
          <Tutorials
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack(role === 'teacher' ? 'teacheraccount' : 'account')}
          />
        );
      case "academic-documents":
        return (
          <AcademicDocuments
            lang={lang}
            madrasah={madrasah}
            role={role}
            profile={profile}
            onBack={() => handleBack(role === 'super_admin' || role === 'manager' ? 'super-account' : (role === 'teacher' ? 'teacheraccount' : 'account'))}
            onNavigate={(newView) => setView(newView)}
            onUpgradeClick={() => {
              setView(role === 'teacher' ? 'teacheraccount' : 'account');
            }}
          />
        );
      case "hifz-tracker": {
        const isSuperAdminOrManager = role === 'super_admin' || role === 'manager';
        let configObj: any = madrasah?.config_json;
        if (typeof configObj === 'string') {
          try { configObj = JSON.parse(configObj); } catch (e) { configObj = {}; }
        }
        const isModuleEnabledHifz = isSuperAdminOrManager || configObj?.modules?.hifz_tracker === true;
        const isPermittedTeacherHifz = role !== 'teacher' || profile?.permissions?.can_manage_hifz === true;
        const hasHifzTrackerAccess = isModuleEnabledHifz && isPermittedTeacherHifz;
        if (!hasHifzTrackerAccess) {
          return (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[420px]">
              <div className="w-16 h-16 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
                <ShieldAlert size={32} />
              </div>
              <h2 className="text-xl font-black text-slate-800 dark:text-white mb-2">
                {lang === 'bn' ? 'হিফজ ও সবক ট্র্যাকার পারমিশন প্রয়োজন' : 'Hifz & Sabaq Tracker Access Required'}
              </h2>
              <p className="text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
                {!isModuleEnabledHifz
                  ? (lang === 'bn'
                      ? 'আপনার প্রতিষ্ঠানে হিফজ ও সবক ট্র্যাকার মডিউলটি এখনো সক্রিয় করা হয়নি। এটি সক্রিয় করতে সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।'
                      : 'Hifz & Sabaq Tracker is not enabled for your institution. Please contact the super admin.')
                  : (lang === 'bn'
                      ? 'হিফজ ও সবক ট্র্যাকার ব্যবহারের জন্য আপনার শিক্ষক অ্যাকাউন্টে অনুমতি দেওয়া হয়নি। অ্যাডমিনের সাথে যোগাযোগ করুন।'
                      : 'You do not have Hifz Tracker permission on your teacher account. Please contact your admin.')}
              </p>
              <button
                onClick={() => handleBack(role === 'teacher' ? 'teacheraccount' : 'account')}
                className="px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-md hover:bg-blue-700 transition-all"
              >
                {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
              </button>
            </div>
          );
        }
        return (
          <HifzTracker
            madrasah={madrasah}
            onBack={() => handleBack("account")}
            lang={lang}
            activeYear={selectedYear || activeYear}
            teacherInfo={profile?.role === "teacher" ? profile : null}
          />
        );
      }
      case "hostel-management": {
        const isSuperAdminOrManager = role === 'super_admin' || role === 'manager';
        let configObj: any = madrasah?.config_json;
        if (typeof configObj === 'string') {
          try { configObj = JSON.parse(configObj); } catch (e) { configObj = {}; }
        }
        const isModuleEnabled = isSuperAdminOrManager || configObj?.modules?.hostel_management === true;
        const isPermittedTeacher =
          role !== 'teacher' ||
          profile?.permissions?.can_manage_hostel === true ||
          profile?.permissions?.is_hostel_kitchen === true;
        const hasHostelAccess = isModuleEnabled && isPermittedTeacher;
        if (!hasHostelAccess) {
          return (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[420px]">
              <div className="w-16 h-16 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
                <ShieldAlert size={32} />
              </div>
              <h2 className="text-xl font-black text-slate-800 dark:text-white mb-2">
                {lang === 'bn' ? 'হোস্টেল ও আবাসিক পারমিশন প্রয়োজন' : 'Hostel & Residential Access Required'}
              </h2>
              <p className="text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
                {!isModuleEnabled
                  ? (lang === 'bn'
                      ? 'আপনার প্রতিষ্ঠানে হোস্টেল ও আবাসিক ব্যবস্থাপনা মডিউলটি এখনো সক্রিয় করা হয়নি। এটি সক্রিয় করতে সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।'
                      : 'Hostel & Residential Management is not enabled for your institution. Please contact the super admin.')
                  : (lang === 'bn'
                      ? 'হোস্টেল ও মিল হাজিরা ব্যবহারের জন্য আপনার অ্যাকাউন্টে অনুমতি প্রয়োজন। মাদ্রাসা অ্যাডমিনের সাথে যোগাযোগ করুন।'
                      : 'You do not have hostel permission on your staff account. Please contact your admin.')}
              </p>
              <button
                onClick={() => handleBack(role === 'teacher' ? 'teacheraccount' : 'account')}
                className="px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-md hover:bg-blue-700 transition-all"
              >
                {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
              </button>
            </div>
          );
        }
        const cookOnly =
          role === 'teacher' &&
          profile?.permissions?.is_hostel_kitchen === true &&
          !profile?.permissions?.can_manage_hostel;
        return (
          <HostelManagement
            madrasah={madrasah}
            onBack={() => handleBack(role === 'teacher' ? 'teacheraccount' : 'account')}
            onLogout={handleLogout}
            lang={lang}
            activeYear={selectedYear || activeYear}
            profile={profile}
            kitchenOnlyMode={cookOnly}
          />
        );
      }
      case "question-builder": {
        const isSuperAdminOrManager = role === 'super_admin' || role === 'manager';
        let configObj: any = madrasah?.config_json;
        if (typeof configObj === 'string') {
          try { configObj = JSON.parse(configObj); } catch (e) { configObj = {}; }
        }
        const hasQuestionBankAccess = isSuperAdminOrManager || configObj?.modules?.question_bank === true;
        if (!hasQuestionBankAccess) {
          return (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[420px]">
              <div className="w-16 h-16 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
                <ShieldAlert size={32} />
              </div>
              <h2 className="text-xl font-black text-slate-800 dark:text-white mb-2">
                {lang === 'bn' ? 'প্রশ্ন ব্যাংক পারমিশন প্রয়োজন' : 'Question Bank Access Required'}
              </h2>
              <p className="text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
                {lang === 'bn' 
                  ? 'আপনার প্রতিষ্ঠানে প্রশ্ন ব্যাংক ও প্রশ্নপত্র মেকার মডিউলটি এখনো সক্রিয় করা হয়নি। এটি সক্রিয় করতে সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।' 
                  : 'Question Bank & Paper Studio is not enabled for your institution. Please contact the super admin.'}
              </p>
              <button 
                onClick={() => setView('home')}
                className="px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-md hover:bg-blue-700 transition-all"
              >
                {lang === 'bn' ? 'ড্যাশবোর্ডে ফিরে যান' : 'Go to Dashboard'}
              </button>
            </div>
          );
        }
        return (
          <QuestionBuilderStudio
            lang={lang}
            madrasah={madrasah}
            role={role}
            profile={profile}
            onBack={() => handleBack(role === 'super_admin' || role === 'manager' ? 'super-account' : (role === 'teacher' ? 'teacheraccount' : 'account'))}
            onUpgradeClick={() => {
              setView(role === 'teacher' ? 'teacheraccount' : 'account');
            }}
          />
        );
      }
      case "data-management":
        return (
          <DataManagement
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack("account")}
            triggerRefresh={triggerRefresh}
            activeYear={selectedYear || activeYear}
          />
        );
      case "accounting":
        return (
          <Accounting
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack("home")}
            role={role}
            profile={profile}
            activeYear={selectedYear || activeYear}
            archivedReadOnly={isArchivedReadOnly}
            isViewingArchivedYear={isViewingArchivedYear}
            triggerRefresh={triggerRefresh}
          />
        );
      case "donations":
        if (role !== "super_admin" && (madrasah?.config_json as any)?.modules?.accounting === false) {
          setView("home");
          return null;
        }
        return (
          <Accounting
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack("home")}
            role={role}
            profile={profile}
            activeYear={selectedYear || activeYear}
            archivedReadOnly={isArchivedReadOnly}
            isViewingArchivedYear={isViewingArchivedYear}
            triggerRefresh={triggerRefresh}
            initialTab="donations"
          />
        );
      case "attendance":
        return (
          <Attendance
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack("home")}
            userId={session?.user?.id}
            profile={profile}
            activeYear={selectedYear || activeYear}
            isViewingArchivedYear={isViewingArchivedYear}
            archivedReadOnly={isArchivedReadOnly}
            viewedAcademicYear={viewedAcademicYear}
            realActiveAcademicYear={realActiveAcademicYear}
            onReturnToActiveYear={() => {
              returnToActiveYear();
              triggerRefresh();
            }}
            triggerRefresh={triggerRefresh}
          />
        );
      case "exams":
        return (
          <Exams
            lang={lang}
            madrasah={madrasah}
            onBack={() => {
              setExamsInitialTab("exams");
              handleBack("home");
            }}
            role={role}
            onNavigateToFinalResults={() => setView("final-results")}
            profile={profile}
            activeYear={selectedYear || activeYear}
            archivedReadOnly={isArchivedReadOnly}
            isViewingArchivedYear={isViewingArchivedYear}
            initialTab={examsInitialTab}
          />
        );
      case "coaching-inquiries":
        return (
          <AdmissionInquiryManager
            lang={lang}
            madrasah={madrasah}
            readOnly={
              isArchivedReadOnly || (
                role !== "madrasah_admin" &&
                role !== "super_admin" &&
                !profile?.permissions?.can_manage_students
              )
            }
            profile={profile}
            role={role}
            dataVersion={dataVersion}
            onBack={() => handleBack("home")}
            onConvertToStudent={(inquiry) => {
              setPendingInquiryToConvert(inquiry);
              setIsEditing(false);
              setSelectedStudent({
                student_name: inquiry.student_name,
                guardian_phone: inquiry.phone,
                guardian_name: inquiry.guardian_name || "",
                class_id: inquiry.interested_class_id || "",
              } as Student);
              setView("student-form");
            }}
          />
        );
      case "final-results":
        return (
          <FinalResults
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack("home")}
            role={role}
            profile={profile}
          />
        );
      case "library":
        if (role === "teacher" && !profile?.permissions?.can_manage_library) {
          return (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[420px]">
              <div className="w-16 h-16 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
                <ShieldAlert size={32} />
              </div>
              <h2 className="text-xl font-black text-slate-800 dark:text-white mb-2">
                {lang === 'bn' ? 'লাইব্রেরি অনুমতি প্রয়োজন' : 'Library Access Required'}
              </h2>
              <p className="text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
                {lang === 'bn'
                  ? 'লাইব্রেরি ব্যবস্থাপনা ব্যবহারের অনুমতি আপনার অ্যাকাউন্টে দেওয়া হয়নি।'
                  : 'You do not have permission to access Library Management.'}
              </p>
              <button
                onClick={() => handleBack('teacheraccount')}
                className="px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-md hover:bg-blue-700 transition-all"
              >
                {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
              </button>
            </div>
          );
        }
        return <LibraryPattern lang={lang} madrasah={madrasah} profile={profile} />;
      case "messages":
        if (
          role === "teacher" &&
          !profile?.permissions?.can_send_messages &&
          !profile?.permissions?.can_manage_homework
        ) {
          return (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[420px]">
              <div className="w-16 h-16 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
                <ShieldAlert size={32} />
              </div>
              <h2 className="text-xl font-black text-slate-800 dark:text-white mb-2">
                {lang === 'bn' ? 'বার্তা ও হোমওয়ার্ক অনুমতি প্রয়োজন' : 'Messages & Homework Access Required'}
              </h2>
              <p className="text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
                {lang === 'bn'
                  ? 'বার্তা বা হোমওয়ার্ক চেক করার অনুমতি আপনার অ্যাকাউন্টে দেওয়া হয়নি।'
                  : 'You do not have permission to access messages or homework check.'}
              </p>
              <button
                onClick={() => handleBack('teacheraccount')}
                className="px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-md hover:bg-blue-700 transition-all"
              >
                {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
              </button>
            </div>
          );
        }
        return (
          <MessagesPattern
            lang={lang}
            madrasah={madrasah}
            profile={profile}
            onBack={() => handleBack(role === 'teacher' ? 'teacheraccount' : 'account')}
          />
        );
      case "class-routine":
        if (role === "teacher" && !profile?.permissions?.can_manage_routine) {
          return (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[420px]">
              <div className="w-16 h-16 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
                <ShieldAlert size={32} />
              </div>
              <h2 className="text-xl font-black text-slate-800 dark:text-white mb-2">
                {lang === 'bn' ? 'ক্লাস রুটিন অনুমতি প্রয়োজন' : 'Class Routine Access Required'}
              </h2>
              <p className="text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
                {lang === 'bn'
                  ? 'ক্লাস রুটিন পরিচালনা করার অনুমতি আপনার অ্যাকাউন্টে দেওয়া হয়নি।'
                  : 'You do not have permission to manage class routines.'}
              </p>
              <button
                onClick={() => handleBack('teacheraccount')}
                className="px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-md hover:bg-blue-700 transition-all"
              >
                {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
              </button>
            </div>
          );
        }
        return (
          <ClassRoutine
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack(role === 'teacher' ? 'teacheraccount' : 'academic-documents')}
            profile={profile}
          />
        );
      case "profile-settings":
        return (
          <ProfileSettings
            mode="profile"
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack(role === 'super_admin' || role === 'manager' ? 'super-account' : (role === 'teacher' ? 'teacheraccount' : 'account'))}
            onProfileUpdate={refreshMadrasah}
            setStatusModal={setStatusModal}
          />
        );
      case "automation-permissions":
        return (
          <ProfileSettings
            mode="automation"
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack(role === 'super_admin' || role === 'manager' ? 'super-account' : (role === 'teacher' ? 'teacheraccount' : 'account'))}
            onProfileUpdate={refreshMadrasah}
            setStatusModal={setStatusModal}
          />
        );
      case "certificates":
        return (
          <Certificates
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack('academic-documents')}
            profile={profile}
            activeYear={selectedYear || activeYear}
          />
        );
      case "id-cards":
        if (role === "teacher" && !profile?.permissions?.can_manage_id_cards) {
          return (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[420px]">
              <div className="w-16 h-16 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
                <ShieldAlert size={32} />
              </div>
              <h2 className="text-xl font-black text-slate-800 dark:text-white mb-2">
                {lang === 'bn' ? 'আইডি কার্ড অনুমতি প্রয়োজন' : 'ID Card Access Required'}
              </h2>
              <p className="text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
                {lang === 'bn'
                  ? 'আইডি কার্ড তৈরি ও ডাউনলোড করার অনুমতি আপনার অ্যাকাউন্টে দেওয়া হয়নি।'
                  : 'You do not have permission to generate or download ID cards.'}
              </p>
              <button
                onClick={() => handleBack('teacheraccount')}
                className="px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-md hover:bg-blue-700 transition-all"
              >
                {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
              </button>
            </div>
          );
        }
        return (
          <IdCards
            lang={lang}
            madrasah={madrasah}
            onBack={() => handleBack(role === 'teacher' ? 'teacheraccount' : 'academic-documents')}
            profile={profile}
            activeYear={selectedYear || activeYear}
          />
        );
      case "admission-form":
        if (!hasAdmissionFormAccess(madrasah, role === 'super_admin')) {
          return (
            <div className="p-8 text-center max-w-md mx-auto my-12 bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-xl space-y-4">
              <div className="w-16 h-16 bg-amber-500/10 text-amber-500 rounded-2xl flex items-center justify-center mx-auto">
                <ShieldAlert size={32} />
              </div>
              <h3 className="text-lg font-black font-noto text-slate-800 dark:text-white">
                {lang === 'bn' ? 'ভর্তি ফরম ফিচারটি আপনার প্যাকেজে অন্তর্ভুক্ত নয়' : 'Admission Form Feature Not Included'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'এই ফিচারটি ব্যবহার করতে আপনার অ্যাকাউন্ট সক্রিয় থাকতে হবে এবং স্ট্যান্ডার্ড থেকে আল্টিমেট প্যাকেজে আপগ্রেড করতে হবে।'
                  : 'To use this feature, your account must be Active and upgraded to Standard or Ultimate Package.'}
              </p>
              <button
                onClick={() => setView('academic-documents')}
                className="w-full py-3 bg-blue-600 text-white font-black rounded-xl hover:bg-blue-700 transition-all cursor-pointer text-sm"
              >
                {lang === 'bn' ? 'একাডেমিক ডকুমেন্টস পেজে ফিরে যান' : 'Back to Academic Documents'}
              </button>
            </div>
          );
        }
        return (
          <AdmissionFormPage
            madrasah={madrasah}
            onBack={() => handleBack("academic-documents")}
            lang={lang}
            activeYear={selectedYear || activeYear}
          />
        );
      case "chat":
        if (!isLiveChatEnabled) {
          return (
            <div className="flex flex-col items-center justify-center p-12 text-center space-y-4">
              <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center">
                <ShieldAlert size={32} />
              </div>
              <h2 className="text-xl font-black text-slate-800">
                {lang === 'bn' ? 'অনুমতি নেই' : 'Permission Required'}
              </h2>
              <p className="text-slate-500 max-w-md text-sm">
                {lang === 'bn' 
                  ? 'আপনার প্রতিষ্ঠানের জন্য লাইভ চ্যাট ও ভয়েস কল ফিচারটি সক্রিয় নয়। সুপার এডমিনের সাথে যোগাযোগ করুন।' 
                  : 'Live Chat & Voice Call is not enabled for your institution. Please contact Super Admin.'}
              </p>
              <button 
                onClick={() => setView('home')} 
                className="px-5 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm hover:bg-blue-700 transition-all"
              >
                {lang === 'bn' ? 'ড্যাশবোর্ডে ফিরে যান' : 'Back to Dashboard'}
              </button>
            </div>
          );
        }
        return (
          <ChatApp
            institution={madrasah}
            profile={profile}
            lang={lang}
            isDark={madrasah?.theme === "dark"}
            onMobileChatStateChange={setIsMobileChatActive}
          />
        );
      default:
        return (
          <Home
            onStudentClick={(s) => {
              setSelectedStudent(s);
              setView("student-details");
            }}
            lang={lang}
            dataVersion={dataVersion}
            triggerRefresh={triggerRefresh}
            institutionId={madrasah?.id}
            madrasah={madrasah}
            profile={profile}
            activeYear={selectedYear || activeYear}
            onNavigateToWallet={() => {
              const modules = {
                voice_broadcast: true,
                sms: true,
                ...(madrasah?.config_json?.modules || {}),
              };
              if (modules.sms !== false || modules.voice_broadcast) {
                setWalletTab("bulk-sms");
                setView("wallet-sms");
              }
            }}
            onNavigateToAccounting={() => setView("accounting")}
            onNavigateToAttendance={() => setView("attendance")}
            onNavigateToExams={() => {
              setExamsInitialTab("exams");
              setView("exams");
            }}
            onNavigateToQuickTest={() => {
              setExamsInitialTab("quick_tests");
              setView("exams");
            }}
            onNavigateToInquiries={() => setView("coaching-inquiries")}
            onNavigateToClasses={() => setView("classes")}
            onNavigateToTeachers={() => setView("teachers")}
            onSwitchBranch={switchBranch}
            onNavigateToVoiceBroadcast={() => {
              setView("voice-broadcast");
            }}
            onNavigateToMessages={() => setView("messages")}
            onNavigateToCertificates={() => setView("certificates")}
            onNavigateToDonations={() => {
              localStorage.setItem("open_donations_tab", "true");
              setView("accounting");
            }}
          />
        );
    }
  };

  return (
    <Layout
      currentView={view}
      setView={(nextView: View) => {
        if (nextView === "donations") {
          localStorage.setItem("open_donations_tab", "true");
          setView("accounting");
          return;
        }
        setView(nextView);
      }}
      lang={lang}
      madrasah={madrasah}
      profile={profile}
      isMobileChatActive={isMobileChatActive}
      selectedYear={selectedYear}
      activeYear={realActiveAcademicYear}
      isHistoricalMode={isViewingArchivedYear}
      isArchivedEditUnlocked={isArchivedEditUnlocked}
      onUnlockArchivedEdit={unlockArchivedYearEdit}
      onLockArchivedEdit={lockArchivedYearEdit}
      onReturnToCurrentYear={() => {
        returnToActiveYear();
        triggerRefresh();
      }}
      activeBranchId={activeBranchId}
      onSwitchBranch={switchBranch}
    >
      <Suspense fallback={null}>
        <OfflineIndicator />
      </Suspense>
      <NotificationPermissionBanner />
      <Suspense
        fallback={
          <div className="flex-1 flex flex-col items-center justify-center min-h-[400px]">
            <div className="relative flex items-center justify-center mb-6">
              <div className="absolute w-16 h-16 border-2 border-blue-500/20 rounded-full animate-spin"></div>
              <Loader2 className="w-8 h-8 animate-spin text-blue-500" strokeWidth={3} />
            </div>
            <p className="text-[10px] text-blue-400 font-black uppercase tracking-[0.2em] animate-pulse">লোড হচ্ছে...</p>
          </div>
        }
      >
        {renderView()}
      </Suspense>

      {/* Global Update Popup */}
      {showUpdatePopup && globalUpdate && profile?.role && (profile.role === 'madrasah_admin' || profile.role === 'super_admin') && createPortal(
        <div className="modal-overlay bg-slate-900/60 backdrop-blur-xl animate-in fade-in duration-500 z-[110]">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-50'} w-full max-w-sm rounded-[3rem] p-8 text-center shadow-2xl border animate-in zoom-in-95 duration-500 relative overflow-hidden`}>
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-orange-500 via-orange-400 to-orange-600"></div>
            
            <div className="w-20 h-20 bg-orange-50 text-orange-500 rounded-full flex items-center justify-center mx-auto mb-6 border-4 border-orange-100 shadow-inner relative">
              <Globe size={40} strokeWidth={2.5} className="animate-pulse" />
              <div className="absolute -top-1 -right-1 w-6 h-6 bg-red-500 text-white rounded-full flex items-center justify-center text-[10px] font-black border-2 border-white">!</div>
            </div>

            <h3 className={`text-[22px] font-black font-noto leading-tight tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
              {lang === 'bn' ? 'নতুন আপডেট উপলব্ধ!' : 'Update Available!'}
            </h3>
            
            <div className={`mt-4 p-5 rounded-3xl text-[14px] font-black font-noto leading-relaxed break-words whitespace-normal border text-left max-h-[350px] overflow-y-auto custom-scrollbar transition-all ${
              madrasah?.theme === 'dark' 
                ? 'bg-slate-900 border-slate-700/60 text-slate-100 shadow-inner' 
                : 'bg-slate-50 border-slate-200/80 text-slate-900 shadow-inner'
            }`}>
              <article className="font-noto font-black">
                <Suspense fallback={null}>
                  <GlobalUpdateMarkdown
                    isDark={madrasah?.theme === "dark"}
                    message={
                      globalUpdate.global_update_message ||
                      (lang === "bn"
                        ? "সিস্টেমে নতুন কিছু পরিবর্তন করা হয়েছে। আরও ভালো অভিজ্ঞতার জন্য এখনই আপডেট করুন।"
                        : "Some changes have been made to the system. Update now for a better experience.")
                    }
                  />
                </Suspense>
              </article>
            </div>

            <div className="flex flex-col gap-3 mt-8">
              <button
                onClick={() => {
                  dismissUpdatePopup();
                  window.location.reload();
                }}
                className="w-full py-4 bg-orange-600 text-white font-black rounded-full text-sm uppercase tracking-[0.2em] transition-all shadow-premium active:scale-95 flex items-center justify-center gap-2"
              >
                <RefreshCw size={18} className="animate-spin" style={{ animationDuration: '3s' }} />
                {lang === 'bn' ? 'এখনই আপডেট করুন' : 'Update Now'}
              </button>
              
              <button
                onClick={dismissUpdatePopup}
                className={`w-full py-3 font-bold text-[11px] uppercase tracking-[0.1em] transition-all opacity-40 hover:opacity-100 ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-500'}`}
              >
                {lang === 'bn' ? 'পরে করবো' : 'Maybe Later'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Status Modal - PORTALED */}
      {statusModal.show &&
        createPortal(
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-2xl animate-in fade-in duration-300 z-[10050] flex items-center justify-center p-4">
            <div
              className={`${madrasah?.theme === "dark" ? "bg-slate-900/95 border-slate-800 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.5)]" : "bg-white/95 border-white shadow-[0_20px_60px_-15px_rgba(37,99,235,0.15)]"} w-full max-w-sm rounded-[2.5rem] p-8 text-center border backdrop-blur-3xl animate-in zoom-in-95 slide-in-from-bottom-4 duration-500 relative overflow-hidden`}
            >
              {/* Top ambient highlight */}
              <div className={`absolute top-0 left-1/2 -translate-x-1/2 w-32 h-1 ${statusModal.type === "success" ? "bg-emerald-500 shadow-emerald-500/50" : statusModal.type === "info" ? "bg-amber-500 shadow-amber-500/50" : "bg-red-500 shadow-red-500/50"} rounded-b-xl shadow-[0_0_20px_rgba(0,0,0,0.5)]`}></div>

              <div
                className={`w-20 h-20 rounded-[2rem] flex items-center justify-center mx-auto mb-6 transition-transform duration-700 ${statusModal.type === "success" ? "bg-gradient-to-br from-emerald-400 to-emerald-600 text-white shadow-emerald-500/30" : statusModal.type === "info" ? "bg-gradient-to-br from-amber-400 to-amber-600 text-white shadow-amber-500/30" : "bg-gradient-to-br from-red-400 to-red-600 text-white shadow-red-500/30"} shadow-xl relative rotate-3`}
              >
                <div className="absolute inset-0 bg-white/20 rounded-[2rem] blur animate-pulse"></div>
                {statusModal.type === "success" ? (
                  <CheckCircle2 size={36} strokeWidth={2.5} className="relative z-10" />
                ) : statusModal.type === "info" ? (
                  <RefreshCw size={34} strokeWidth={2.5} className="relative z-10" />
                ) : (
                  <AlertCircle size={36} strokeWidth={2.5} className="relative z-10" />
                )}
              </div>
              <h3
                className={`text-2xl font-black font-noto leading-tight tracking-tight mt-2 ${madrasah?.theme === "dark" ? "text-white" : "text-slate-800"}`}
              >
                {statusModal.title}
              </h3>
              <p className={`text-sm font-medium mt-3 font-noto leading-relaxed px-2 ${madrasah?.theme === "dark" ? "text-slate-400" : "text-slate-500"}`}>
                {statusModal.message}
              </p>
              <button
                onClick={() => setStatusModal({ ...statusModal, show: false })}
                className={`w-full mt-8 py-4 font-black rounded-2xl text-xs uppercase tracking-widest transition-all active:scale-[0.98] ${statusModal.type === "success" ? "bg-emerald-500 hover:bg-emerald-600 text-white shadow-[0_8px_20px_-6px_rgba(16,185,129,0.4)]" : statusModal.type === "info" ? "bg-amber-500 hover:bg-amber-600 text-white shadow-[0_8px_20px_-6px_rgba(245,158,11,0.4)]" : "bg-red-500 hover:bg-red-600 text-white shadow-[0_8px_20px_-6px_rgba(239,68,68,0.4)]"}`}
              >
                {lang === "bn" ? "ঠিক আছে" : "Continue"}
              </button>
            </div>
          </div>,
          document.body,
        )}
      {/* Admin AI Agent Floating Button, Drawer & Visual Autopilot Overlay */}
      {canUseAiAgent && (
        <Suspense fallback={null}>
          <AdminAiAgentFloatingButton
            madrasah={madrasah}
            profile={profile}
            lang={lang}
          />
          <VisualAutopilotOverlay />
        </Suspense>
      )}
    </Layout>
  );
};

const App: React.FC = () => {
  const publicCode = useMemo(() => getPublicSiteCode(), []);

  if (publicCode) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex flex-col items-center justify-center bg-[#F8FAFC] p-6 font-noto">
            <div className="w-12 h-12 border-4 border-blue-500/20 border-t-[#2563EB] rounded-full animate-spin mb-4" />
            <p className="text-sm font-bold text-[#1E3A8A]">পোর্টাল লোড হচ্ছে...</p>
          </div>
        }
      >
        <PublicInstitutionSite code={publicCode} />
      </Suspense>
    );
  }

  return <AuthenticatedApp />;
};

export default App;
