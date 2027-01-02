
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { motion, AnimatePresence } from 'motion/react';
import { createClient } from '@supabase/supabase-js';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { toPng, toJpeg } from 'html-to-image';
// Fix: Import icons from lucide-react instead of ../supabase
import { Loader2, Search, ChevronRight, User as UserIcon, ShieldCheck, Database, Globe, CheckCircle, XCircle, CreditCard, Save, X, Settings, Smartphone, MessageSquare, Key, Shield, ArrowLeft, ArrowRight, ArrowUpDown, Copy, Check, Calendar, Users, Layers, MonitorSmartphone, Server, BarChart3, TrendingUp, RefreshCcw, Clock, Hash, History, Download, Zap, Activity, PieChart, Users2, CheckCircle2, AlertCircle, AlertTriangle, RefreshCw, Trash2, Edit2, Sliders, ToggleLeft, ToggleRight, GraduationCap, Banknote, PhoneCall, Mic, Plus, Play, Pause, Building2, Camera, MessageCircle, Send, BookOpen, Megaphone, Eye, EyeOff, GitFork, ExternalLink, Wifi, FileSpreadsheet, Wrench } from 'lucide-react';
import { supabase, smsApi, getAuthHeaders } from 'supabase';
import { requestManager } from '../services/RequestManager';
import { Institution, Language, Transaction, AdminSMSStock, SystemSettings, Profile } from 'types';
import { SMSService } from '../services/SMSService';
import { generateSystemPaymentReportPDF, generateSubscriptionMatrixPDF } from '../utils/pdfGenerator';
import { saveJsPdf, downloadBlob } from '../utils/fileDownloader';
import { SOLAIMAN_LIPI_FONT_STYLE, downloadServerPdf, wrapHtmlForPdf } from '../utils/serverPdfHelper';
import { elementToImageDataUrl } from '../utils/admissionFormPdf';
import { globalAudioPlayer } from '../utils/audioPlayer';
import GlobalSmsTemplatesManager from '../components/sms/GlobalSmsTemplatesManager';
import AdminInstitutionSupportTools from '../components/admin/AdminInstitutionSupportTools';
import GatewayBalancesCard from '../components/GatewayBalancesCard';
import { extractPlainSmsBody } from '../constants/defaultSmsTemplates';
import { getDhakaDayOfMonth, getDhakaMonthKey, getDhakaTodayDateStr } from '../utils/subscriptionUtils';
import {
  PAID_ADDON_DEFINITIONS,
  PAID_ADDON_MODULE_KEYS,
  PaidAddonKey,
  applyPaidAddonToggleToModules,
  buildSubscriptionBillingConfigPayload,
  calculateSubscriptionBilling,
  getNextUnpaidMonths,
  isPaidAddonEnabled,
  resolveSubscriptionBillingState,
} from '../utils/subscriptionBilling';
import {
  getSupportedBoards,
  normalizeBoardId,
  QuestionBankService,
} from '../services/questionBankService';

interface InstitutionWithStats extends Institution {
  student_count?: number;
  class_count?: number;
  teacher_count?: number;
  direct_student_count?: number;
  direct_teacher_count?: number;
  direct_sms_balance?: number;
  direct_voice_balance?: number;
}

interface AdminPanelProps {
  lang: Language;
  currentView?: 'list' | 'dashboard' | 'approvals' | 'institutions';
  dataVersion?: number;
  onProfileUpdate?: () => void;
  triggerRefresh?: () => void;
  madrasah?: Institution | null;
  profile?: any;
  setStatusModal: (modal: {show: boolean, type: 'success' | 'error', title: string, message: string}) => void;
  onNavigateToVoiceBroadcast?: (ids: string[]) => void;
  onNavigateToSMSBroadcast?: (ids: string[], initialMessage?: string) => void;
}

// Global caching structure for Super Admin panel to prevent redundant loading when switching tabs or exiting institution details.
const ADMIN_CLIENT_CACHE_TTL = 2 * 60 * 1000;
const isAdminCacheFresh = (ts: number) => ts > 0 && Date.now() - ts < ADMIN_CLIENT_CACHE_TTL;

const adminPanelCache = {
  madrasahs: null as any[] | null,
  madrasahsAt: 0,
  globalStats: null as any | null,
  globalStatsAt: 0,
  recentInstitutions: null as any[] | null,
  recentInstitutionsAt: 0,
  transactionHistory: null as any[] | null,
  transactionHistoryAt: 0,
  transactionHistoryModulesKey: '' as string,
  hasMoreHistory: false,
  pendingTrans: null as any[] | null,
  pendingTransAt: 0,
  pendingVoiceTemplates: null as any[] | null,
  pendingVoiceTemplatesAt: 0,
  adminInternetHistory: null as any[] | null,
  adminInternetHistoryAt: 0,
  awajVoices: null as any[] | null,
  awajVoicesAt: 0,
  globalSettings: null as SystemSettings | null,
  globalSettingsAt: 0,
  autoDeactivationMode: null as boolean | null,
  autoDeactivationModeAt: 0,
  detailedReport: {} as Record<string, any>,
  inactiveReport: null as { summary: any; institutions: any[] } | null,
  inactiveReportAt: 0,
  lastFetched: 0,
};

// Helper function to clear cache when a mutation occurs.
const clearAdminPanelCache = () => {
  adminPanelCache.madrasahs = null;
  adminPanelCache.madrasahsAt = 0;
  adminPanelCache.globalStats = null;
  adminPanelCache.globalStatsAt = 0;
  adminPanelCache.recentInstitutions = null;
  adminPanelCache.recentInstitutionsAt = 0;
  adminPanelCache.transactionHistory = null;
  adminPanelCache.transactionHistoryAt = 0;
  adminPanelCache.transactionHistoryModulesKey = '';
  adminPanelCache.hasMoreHistory = false;
  adminPanelCache.pendingTrans = null;
  adminPanelCache.pendingTransAt = 0;
  adminPanelCache.pendingVoiceTemplates = null;
  adminPanelCache.pendingVoiceTemplatesAt = 0;
  adminPanelCache.adminInternetHistory = null;
  adminPanelCache.adminInternetHistoryAt = 0;
  adminPanelCache.awajVoices = null;
  adminPanelCache.awajVoicesAt = 0;
  adminPanelCache.globalSettings = null;
  adminPanelCache.globalSettingsAt = 0;
  adminPanelCache.autoDeactivationMode = null;
  adminPanelCache.autoDeactivationModeAt = 0;
  adminPanelCache.detailedReport = {};
  adminPanelCache.inactiveReport = null;
  adminPanelCache.inactiveReportAt = 0;
  adminPanelCache.lastFetched = 0;
};

type InactiveRangeFilter = '7d' | '7_14d' | '15_29d' | '30d' | '60d' | '90d' | 'never';

const toBnDigits = (val: string | number): string =>
  String(val).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);

const getInactiveActivityLabel = (activityType?: string | null): string => {
  switch (String(activityType || '').trim()) {
    case 'admin_login':
      return 'অ্যাডমিন লগইন';
    case 'user_login':
      return 'লগইন';
    case 'attendance':
      return 'হাজিরা';
    case 'fees':
      return 'ফি আদায়';
    case 'ledger':
      return 'আয়-ব্যয় হিসাব';
    case 'sms':
      return 'এসএমএস';
    case 'voice':
      return 'ভয়েস কল';
    case 'students':
      return 'শিক্ষার্থী ভর্তি';
    case 'exams':
      return 'পরীক্ষা';
    case 'teacher_login':
      return 'শিক্ষক লগইন';
    case 'never':
      return 'কোনো কার্যক্রম নেই';
    default:
      return activityType ? String(activityType) : 'কোনো কার্যক্রম নেই';
  }
};

const formatInactiveDate = (isoDate?: string | null): string => {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleDateString('bn-BD', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return d.toLocaleDateString();
  }
};

const formatInactiveDuration = (
  daysRaw: number,
  neverUsed: boolean,
  createdDaysAgoRaw: number,
  lang: Language
): { label: string; sub?: string; severity: 'amber' | 'orange' | 'rose' | 'deep_red' } => {
  const days = Math.max(0, Math.floor(Number(daysRaw) || 0));
  const createdDaysAgo = Math.max(0, Math.floor(Number(createdDaysAgoRaw) || days));
  const isBn = lang !== 'en';

  if (neverUsed) {
    return {
      label: isBn ? 'কখনো ব্যবহার করেনি' : 'Never Used',
      sub: isBn
        ? `অ্যাকাউন্ট তৈরি: ${toBnDigits(createdDaysAgo)} দিন আগে`
        : `Created ${createdDaysAgo}d ago`,
      severity: 'deep_red',
    };
  }

  let severity: 'amber' | 'orange' | 'rose' | 'deep_red' = 'amber';
  if (days >= 90) severity = 'deep_red';
  else if (days >= 60) severity = 'rose';
  else if (days >= 15) severity = 'orange';

  if (days < 30) {
    return {
      label: isBn ? `${toBnDigits(days)} দিন ধরে ইনঅ্যাক্টিভ` : `Inactive for ${days} days`,
      severity,
    };
  }

  if (days < 365) {
    const months = Math.floor(days / 30);
    const remDays = days % 30;
    const label = isBn
      ? remDays > 0
        ? `${toBnDigits(months)} মাস ${toBnDigits(remDays)} দিন (${toBnDigits(days)} দিন)`
        : `${toBnDigits(months)} মাস (${toBnDigits(days)} দিন)`
      : remDays > 0
      ? `${months}m ${remDays}d (${days}d)`
      : `${months}m (${days}d)`;
    return { label, severity };
  }

  const years = Math.floor(days / 365);
  const remMonths = Math.floor((days % 365) / 30);
  const label = isBn
    ? remMonths > 0
      ? `${toBnDigits(years)} বছর ${toBnDigits(remMonths)} মাস (${toBnDigits(days)} দিন)`
      : `${toBnDigits(years)} বছর (${toBnDigits(days)} দিন)`
    : remMonths > 0
    ? `${years}y ${remMonths}m (${days}d)`
    : `${years}y (${days}d)`;
  return { label, severity };
};

const normalizeBdWhatsAppPhone = (rawPhone?: string | null): string => {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('880')) return digits;
  if (digits.startsWith('0')) return `88${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `880${digits}`;
  return `88${digits}`;
};

const buildInactiveWhatsAppUrl = (
  phone?: string | null,
  instName?: string | null
): string | null => {
  const clean = normalizeBdWhatsAppPhone(phone);
  if (!clean) return null;
  const greetingName = instName ? `${instName}-এর` : 'আপনার প্রতিষ্ঠানের';
  const msg = `আসসালামু আলাইকুম। Deenora (দ্বীনোরা) সফটওয়্যার ব্যবহারে ${greetingName} কোনো সমস্যা হচ্ছে কি না বা কোনো সহায়তার প্রয়োজন আছে কি না জানতে যোগাযোগ করলাম। প্রয়োজনে আমাদের সাথে যোগাযোগ করতে পারেন।`;
  return `https://wa.me/${clean}?text=${encodeURIComponent(msg)}`;
};

const filterTransactionByTab = (tr: Transaction, tab: 'sms' | 'voice' | 'subscription') => {
  const desc = (tr.description || '').toLowerCase();
  const mod = (tr.module || '').toLowerCase();
  const isRefund = desc.includes('refund');
  if (isRefund) return false;

  // Strict check based on module first
  if (mod === 'subscription') return tab === 'subscription';
  if (mod === 'voice') return tab === 'voice';
  if (mod === 'sms') return tab === 'sms';

  // Fallback to description if module is missing
  const isSubscription = desc.includes('subscription') || desc.includes('মাসিক ফি') || desc.includes('সাবস্ক্রিপশন');
  const isVoice = desc.includes('voice') || desc.includes('ভয়েস');
  
  if (tab === 'subscription') return isSubscription;
  if (tab === 'voice') return isVoice && !isSubscription;
  if (tab === 'sms') return !isSubscription && !isVoice;
  
  return false;
};

const isWithinLast30Days = (dateStr?: string) => {
  if (!dateStr) return true;
  const trDate = new Date(dateStr).getTime();
  const thirtyDaysAgoTime = Date.now() - (30 * 24 * 60 * 60 * 1000);
  return trDate >= thirtyDaysAgoTime;
};

const AdminPanel: React.FC<AdminPanelProps> = ({ lang, currentView = 'list', dataVersion = 0, onProfileUpdate, triggerRefresh, madrasah, profile, setStatusModal, onNavigateToVoiceBroadcast, onNavigateToSMSBroadcast }) => {
  const [madrasahs, setMadrasahs] = useState<InstitutionWithStats[]>([]);
  const [pendingTrans, setPendingTrans] = useState<Transaction[]>([]);
  const [transactionHistory, setTransactionHistory] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'madrasah' | 'school' | 'kindergarten' | 'choching' | '200plus'>('all');
  const [visibleCount, setVisibleCount] = useState(30);

  const [view, setView] = useState<'list' | 'approvals' | 'details' | 'dashboard' | 'institutions'>(
    currentView === 'approvals' ? 'approvals' : currentView === 'dashboard' ? 'dashboard' : currentView === 'institutions' ? 'institutions' : 'list'
  );
  const [paymentTab, setPaymentTab] = useState<'sms' | 'voice' | 'subscription'>('sms');
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  const [isLoadingUserDetails, setIsLoadingUserDetails] = useState(false);
  const [isUpdatingUser, setIsUpdatingUser] = useState(false);
  const isSuperAdmin = profile?.role === 'super_admin';
  const isManager = profile?.role === 'manager';

  const [managerPermissions, setManagerPermissions] = useState<Profile['permissions']>({});
  const isReadOnly = !isSuperAdmin && (
    profile?.permissions?.read_only === true || 
    managerPermissions?.read_only === true
  );

  const canWrite = (moduleKey: string) => {
    if (isSuperAdmin) return true;
    if (isReadOnly) return false;
    if (isManager) {
      return !!managerPermissions[moduleKey] || !!profile?.permissions?.[moduleKey];
    }
    return false;
  };

  const canSaveCurrentTab = () => {
    if (isSuperAdmin) return true;
    if (isReadOnly) return false;
    if (detailsTab === 'institution') return canWrite('institution_info');
    if (detailsTab === 'api') return canWrite('api_security');
    if (detailsTab === 'permissions') return canWrite('permissions');
    if (detailsTab === 'subscription') return canWrite('subscription');
    if (detailsTab === 'history') return canWrite('history');
    if (detailsTab === 'support') return canWrite('institution_info') || canWrite('institutions');
    return false;
  };

  const initialUserPinRef = useRef<string>('');
  const activeDetailsRequestIdRef = useRef<string | null>(null);

  const buildSyncedModules = useCallback((mods: { [key: string]: boolean }) => {
    const synced: { [key: string]: boolean } = { ...mods };
    delete synced.sensitive;
    delete synced.donations;
    if (synced.exam !== undefined) {
      synced.results = synced.exam;
      synced.admit_card = synced.exam;
      synced.seat_plan = synced.exam;
      synced.exam_routine = synced.exam;
    }
    return synced;
  }, []);






  const [isFetchingAwajVoices, setIsFetchingAwajVoices] = useState(false);
  const [awajVoices, setAwajVoices] = useState<any[]>([]);

  const handleFetchAwajVoices = useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && adminPanelCache.awajVoices && isAdminCacheFresh(adminPanelCache.awajVoicesAt)) {
      setAwajVoices(adminPanelCache.awajVoices);
      return;
    }
    setIsFetchingAwajVoices(true);
    try {
      // 1. Get the system institution ID - ensure we find it correctly
      const { data: sysInst } = await supabase.from('institutions').select('id').eq('name', 'SYSTEM_GLOBAL_INTERNAL').limit(1);
      
      let sysId = null;
      if (sysInst && sysInst.length > 0) {
        sysId = sysInst[0].id;
      }

      // 2. Fetch voices - either assigned to system ID or null (legacy)
      let query = supabase.from('voice_templates').select('*');
      
      if (sysId) {
         query = query.or(`institution_id.is.null,institution_id.eq.${sysId}`);
      } else {
         query = query.is('institution_id', null);
      }

      const { data, error } = await query.order('created_at', { ascending: false });

      if (error) throw error;
      const list = data || [];
      adminPanelCache.awajVoices = list;
      adminPanelCache.awajVoicesAt = Date.now();
      setAwajVoices(list);
      
      if (!data || data.length === 0) {
         console.warn("No system voices found even after fallback check");
      }
    } catch (err: any) {
      console.error('Error fetching system voices:', err);
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: 'সিস্টেম ভয়েস লোড করা সম্ভব হয়নি।' });
    } finally {
      setIsFetchingAwajVoices(false);
    }
  }, []);

  const [smsToCredit, setSmsToCredit] = useState<{ [key: string]: string }>({});
  const [correctionAmounts, setCorrectionAmounts] = useState<{ [key: string]: string }>({});
  const [approvingIds, setApprovingIds] = useState<Set<string>>(new Set());
  
  const [smsEnabledMap, setSmsEnabledMap] = useState<{ [key: string]: boolean }>({});
  const [smsRatesTypeMap, setSmsRatesTypeMap] = useState<{ [key: string]: 'masking' | 'non_masking' }>({});
  const [systemGlobalSettings, setSystemGlobalSettings] = useState<SystemSettings | null>(null);

  // User-uploaded Pending Voice Templates State & Handlers
  const [pendingVoiceTemplates, setPendingVoiceTemplates] = useState<any[]>([]);
  const [isFetchingPendingVoices, setIsFetchingPendingVoices] = useState(false);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [confirmDeleteVoiceId, setConfirmDeleteVoiceId] = useState<string | null>(null);
  const [deletingVoiceId, setDeletingVoiceId] = useState<string | null>(null);
  const [adminInternetHistory, setAdminInternetHistory] = useState<Array<{
    call_id: string;
    institution_id: string;
    title: string;
    institution_name: string;
    created_at: string;
    total_sent: number;
    received_count: number;
    pending_count: number;
  }>>([]);
  const [isFetchingAdminInternetHistory, setIsFetchingAdminInternetHistory] = useState(false);
  const [isCleaningInternetHistory, setIsCleaningInternetHistory] = useState(false);
  const [confirmCleanupMode, setConfirmCleanupMode] = useState<
    { type: 'days'; days: number } | { type: 'call'; callId: string; title: string } | null
  >(null);
  const voiceAudioPlayerRef = useRef<HTMLAudioElement | null>(null);

  const fetchPendingVoiceTemplates = useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && adminPanelCache.pendingVoiceTemplates && isAdminCacheFresh(adminPanelCache.pendingVoiceTemplatesAt)) {
      setPendingVoiceTemplates(adminPanelCache.pendingVoiceTemplates);
      return;
    }
    setIsFetchingPendingVoices(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'get_pending_voices' })
        });
        if (res.ok) {
          const resData = await res.json();
          if (Array.isArray(resData.voices)) {
            adminPanelCache.pendingVoiceTemplates = resData.voices;
            adminPanelCache.pendingVoiceTemplatesAt = Date.now();
            setPendingVoiceTemplates(resData.voices);
            setIsFetchingPendingVoices(false);
            return;
          }
        }
      }

      const { data, error } = await supabase
        .from('voice_templates')
        .select('*, institutions(id, name, phone)')
        .or('admin_status.eq.pending,provider_status.eq.pending')
        .order('created_at', { ascending: false });

      if (error) throw error;
      const list = data || [];
      adminPanelCache.pendingVoiceTemplates = list;
      adminPanelCache.pendingVoiceTemplatesAt = Date.now();
      setPendingVoiceTemplates(list);
    } catch (err: any) {
      console.error('Error fetching pending voice templates:', err);
    } finally {
      setIsFetchingPendingVoices(false);
    }
  }, []);

  const togglePlayAdminVoice = (voiceId: string, url: string) => {
    if (!url) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'অডিও পাওয়া যায়নি' : 'Audio Not Found',
        message: lang === 'bn' ? 'এই ভয়েসের কোনো অডিও লিংক পাওয়া যায়নি।' : 'No audio link found for this voice.'
      });
      return;
    }

    globalAudioPlayer.toggle(
      voiceId,
      url,
      (isPlaying) => setPlayingVoiceId(isPlaying ? voiceId : null),
      (err) => {
        console.error('Admin audio playback error:', err);
        setPlayingVoiceId(null);
        setStatusModal({
          show: true,
          type: 'error',
          title: lang === 'bn' ? 'প্লেব্যাক এরর' : 'Playback Error',
          message: lang === 'bn' ? 'অডিও প্লে করতে সমস্যা হচ্ছে। ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।' : 'Failed to play audio.'
        });
      }
    );
  };

  const handleApproveVoiceTemplate = async (voiceId: string) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('সেশন পাওয়া যায়নি। অনুগ্রহ করে আবার লগইন করুন।');
      }

      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ action: 'approve_voice', id: voiceId, voice_id: voiceId })
      });

      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resData.error || 'অনুমোদন করতে ব্যর্থ হয়েছে');
      }

      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: 'ভয়েস বার্তাটি সফলভাবে অনুমোদন করা হয়েছে।'
      });
      adminPanelCache.pendingVoiceTemplatesAt = 0;
      fetchPendingVoiceTemplates(true);
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'অনুমোদন করতে সমস্যা হয়েছে'
      });
    }
  };

  const handleRejectVoiceTemplate = async (voiceId: string) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('সেশন পাওয়া যায়নি। অনুগ্রহ করে আবার লগইন করুন।');
      }

      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ action: 'reject_voice', id: voiceId, voice_id: voiceId })
      });

      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resData.error || 'বাতিল করতে ব্যর্থ হয়েছে');
      }

      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: 'ভয়েস বার্তাটি বাতিল করা হয়েছে।'
      });
      adminPanelCache.pendingVoiceTemplatesAt = 0;
      fetchPendingVoiceTemplates(true);
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'বাতিল করতে সমস্যা হয়েছে'
      });
    }
  };

  const fetchAdminInternetHistory = useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && adminPanelCache.adminInternetHistory && isAdminCacheFresh(adminPanelCache.adminInternetHistoryAt)) {
      setAdminInternetHistory(adminPanelCache.adminInternetHistory);
      return;
    }
    setIsFetchingAdminInternetHistory(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const res = await fetch('/api/call?action=get_internet_voice_history', {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.history)) {
          adminPanelCache.adminInternetHistory = json.history;
          adminPanelCache.adminInternetHistoryAt = Date.now();
          setAdminInternetHistory(json.history);
        }
      }
    } catch (err) {
      console.error('Error fetching admin internet voice history:', err);
    } finally {
      setIsFetchingAdminInternetHistory(false);
    }
  }, []);

  const handleDeleteVoiceTemplate = async (pv: any) => {
    setDeletingVoiceId(pv.id);
    try {
      const fileUrl = pv.file_url || pv.preview_url || pv.previewUrl || pv.url || pv.audio_url || '';
      if (fileUrl && String(fileUrl).includes('supabase.co')) {
        const cleanUrl = String(fileUrl).split('?')[0].trim();
        const match = cleanUrl.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
        if (match && match[1] && match[2]) {
          await supabase.storage.from(decodeURIComponent(match[1])).remove([decodeURIComponent(match[2])]);
        } else {
          const fileName = cleanUrl.split('/').pop();
          if (fileName) {
            await supabase.storage.from('voice-templates').remove([`voices/${decodeURIComponent(fileName)}`]);
          }
        }
      }

      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      if (!headers.Authorization) {
        throw new Error('সেশন পাওয়া যায়নি। অনুগ্রহ করে আবার লগইন করুন।');
      }

      const res = await fetch('/api/awaj', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'delete_template', id: pv.id }),
      });
      const resJson = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resJson.error || 'ভয়েস ডিলিট করতে ব্যর্থ হয়েছে');
      }

      setConfirmDeleteVoiceId(null);
      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: 'ভয়েস টেমপ্লেট ও অডিও ফাইল সম্পূর্ণভাবে ডিলিট করা হয়েছে।',
      });
      adminPanelCache.pendingVoiceTemplatesAt = 0;
      fetchPendingVoiceTemplates(true);
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'ডিলিট করতে সমস্যা হয়েছে',
      });
    } finally {
      setDeletingVoiceId(null);
    }
  };

  const handleCleanupOldInternetCalls = async () => {
    if (!confirmCleanupMode) return;
    setIsCleaningInternetHistory(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('সেশন পাওয়া যায়নি। অনুগ্রহ করে আবার লগইন করুন।');
      }

      const bodyPayload =
        confirmCleanupMode.type === 'days'
          ? { days_old: confirmCleanupMode.days }
          : { call_id: confirmCleanupMode.callId };

      const res = await fetch('/api/call?action=cleanup_old_internet_calls', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(bodyPayload),
      });
      const resJson = await res.json().catch(() => ({}));
      if (!res.ok || !resJson.success) {
        throw new Error(resJson.error || 'হিস্ট্রি মুছতে ব্যর্থ হয়েছে');
      }

      setConfirmCleanupMode(null);
      setStatusModal({
        show: true,
        type: 'success',
        title: 'ক্লিনআপ সম্পন্ন',
        message: `মোট ${resJson.deleted_count || 0} টি ইন্টারনেট কল রেকর্ড স্থায়ীভাবে মুছে ফেলা হয়েছে।`,
      });
      adminPanelCache.adminInternetHistoryAt = 0;
      fetchAdminInternetHistory(true);
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'হিস্ট্রি মুছতে সমস্যা হয়েছে',
      });
    } finally {
      setIsCleaningInternetHistory(false);
    }
  };

  const [rejectConfirm, setRejectConfirm] = useState<Transaction | null>(null);
  const [bulkDeleteTab, setBulkDeleteTab] = useState<string | null>(null);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);

  const [globalStats, setGlobalStats] = useState({ 
    totalStudents: 0, 
    totalClasses: 0, 
    totalTeachers: 0,
    totalDistributedSMS: 0,
    totalSentSMS: 0,
    currentInUserWallets: 0,
    smsRevenue: 0,
    voiceRevenue: 0,
    subscriptionRevenue: 0,
    monthlySubscriptionRevenue: {} as Record<string, number>,
    totalRevenue: 0,
    pendingApprovals: 0,
    totalInstitutions: 0,
    activeInstitutions: 0,
    totalVoiceBalance: 0,
    adminSMSStock: 0,
    typeBreakdown: { madrasah: 0, school: 0, kindergarten: 0, choching: 0, system: 0 }
  });
  const getDhakaIsoDate = () => new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().split('T')[0];
  const [detailedFilterMode, setDetailedFilterMode] = useState<'monthly' | 'yearly' | 'custom'>('monthly');
  const [detailedMonth, setDetailedMonth] = useState(() => getDhakaIsoDate().slice(0, 7));
  const [detailedYear, setDetailedYear] = useState(() => getDhakaIsoDate().slice(0, 4));
  const [detailedStartDate, setDetailedStartDate] = useState(() => getDhakaIsoDate());
  const [detailedEndDate, setDetailedEndDate] = useState(() => getDhakaIsoDate());
  const [detailedReport, setDetailedReport] = useState({
    smsRechargeTotal: 0,
    voiceRechargeTotal: 0,
    subRechargeTotal: 0,
    smsSentNum: 0,
    voiceCallsNum: 0,
    transactions: [] as any[],
    loading: false
  });
  const detailedReportReqIdRef = useRef(0);
  const lastDataVersionRef = useRef(dataVersion);
  const [recentInstitutions, setRecentInstitutions] = useState<Institution[]>([]);
  const [selectedUser, setSelectedUser] = useState<InstitutionWithStats | null>(null);
  const [selectedRevMonth, setSelectedRevMonth] = useState<string>('all');
  const [userStats, setUserStats] = useState({ students: 0, classes: 0 });
  
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editVoiceSenderId, setEditVoiceSenderId] = useState('');
  const [editModules, setEditModules] = useState<{ [key: string]: boolean }>({
    attendance: true,
    exam: true,
    accounting: true,
    library: false,
    academic_year_promotion: true,
    voice_broadcast: false,
    sms: true,
    messages: false,
    class_routine: true,
    certificates: false,
    student_photo: false,
    id_cards: false,
    parent_portal: false,
    backup_restore: false,
    biometric_device_sync: false,
    qr_attendance: false,
    live_chat: false,
    internet_voice_call: false,
    question_bank: false,
    hifz_tracker: false,
    hostel_management: false,
    public_website: false,
    ai_voice_autopilot: false
  });
  const [editSubscriptionEnd, setEditSubscriptionEnd] = useState('');
  const [editSubscriptionType, setEditSubscriptionType] = useState<'monthly' | 'quarterly' | 'yearly' | 'lifetime'>('monthly');
  const [editStatus, setEditStatus] = useState<'active' | 'suspended' | 'trial'>('active');
  const [editResultEngine, setEditResultEngine] = useState<'school' | 'befaq' | 'qawmi_custom'>('school');
  const [editResultSystem, setEditResultSystem] = useState<'grading' | 'marks' | 'grading_optional' | 'high_school'>('grading');
  const [editFeeStructure, setEditFeeStructure] = useState<'monthly' | 'session'>('monthly');
  const [editInstitutionType, setEditInstitutionType] = useState<'madrasah' | 'school' | 'kindergarten' | 'choching' | 'system'>('madrasah');
  const [editFeeEngine, setEditFeeEngine] = useState<'school' | 'qawmi' | 'kindergarten' | 'simple'>('school');
  const [editAccountingMode, setEditAccountingMode] = useState<'qawmi_flexible' | 'school_system'>('school_system');
  const [editSmsBalance, setEditSmsBalance] = useState<number>(0);
  const [editBalance, setEditBalance] = useState<number>(0);
  const [editReveApiKey, setEditReveApiKey] = useState('');
  const [editReveSecretKey, setEditReveSecretKey] = useState('');
  const [editReveClientId, setEditReveClientId] = useState('');
  const [editInstituteCode, setEditInstituteCode] = useState('');
  const [editPublicSlug, setEditPublicSlug] = useState('');
  const [copiedPublicSlug, setCopiedPublicSlug] = useState(false);
  const [editSmsRate, setEditSmsRate] = useState<number>(0.50);
  const [editVoiceRate, setEditVoiceRate] = useState<number>(0.45);
  const [editPaidMonths, setEditPaidMonths] = useState<string[]>([]);
  const [editPackageRate, setEditPackageRate] = useState<number>(0);
  const [editPackageName, setEditPackageName] = useState<string>('');
  const [editSubscriptionNote, setEditSubscriptionNote] = useState<string>('');
  const [editDueAmount, setEditDueAmount] = useState<number>(0);
  const [editRateMode, setEditRateMode] = useState<'auto' | 'fixed'>('auto');
  const [editFixedBaseRate, setEditFixedBaseRate] = useState<number | ''>('');
  const [editRecurringDiscount, setEditRecurringDiscount] = useState<number>(0);
  const [editAddonPrices, setEditAddonPrices] = useState<Partial<Record<PaidAddonKey, number>>>({});
  const [editStudentLimit, setEditStudentLimit] = useState<number>(0);
  const [editAllowedQbBoards, setEditAllowedQbBoards] = useState<string[]>([]);
  const [qbBoardOptions, setQbBoardOptions] = useState<Array<{ id: string; name: string }>>(() =>
    getSupportedBoards('bn').filter((b) => b.id !== 'all')
  );

  // Inactive Institutions & Churn Warning State
  const [inactiveReport, setInactiveReport] = useState<{
    loading: boolean;
    summary: any;
    institutions: any[];
    error?: string;
  }>({
    loading: false,
    summary: null,
    institutions: [],
    error: undefined,
  });
  const [showInactiveModal, setShowInactiveModal] = useState<boolean>(false);
  const [inactiveRangeFilter, setInactiveRangeFilter] = useState<InactiveRangeFilter>('7d');
  const [inactiveOnlyActiveAccounts, setInactiveOnlyActiveAccounts] = useState<boolean>(true);
  const [inactiveSearch, setInactiveSearch] = useState<string>('');
  const [inactiveSort, setInactiveSort] = useState<'desc' | 'asc'>('desc');

  useEffect(() => {
    let alive = true;
    QuestionBankService.getDistinctBoards()
      .then((dbBoards) => {
        if (!alive || !Array.isArray(dbBoards) || dbBoards.length === 0) return;
        const base = getSupportedBoards('bn').filter((b) => b.id !== 'all');
        const existingNorms = new Set(base.map((b) => normalizeBoardId(b.id)));
        const merged = [...base];
        dbBoards.forEach((boardName) => {
          const clean = String(boardName || '').trim();
          if (!clean) return;
          const isExplicitNctb =
            clean.includes('NCTB প্রাথমিক') || clean.includes('NCTB মাধ্যমিক');
          const norm = normalizeBoardId(clean);
          if (isExplicitNctb) {
            if (!merged.some((m) => m.id === clean || m.name === clean)) {
              merged.push({ id: clean, name: clean });
            }
          } else if (!existingNorms.has(norm) && !merged.some((m) => m.name === clean)) {
            merged.push({ id: clean, name: clean });
            existingNorms.add(norm);
          }
        });
        setQbBoardOptions(merged);
      })
      .catch(() => {
        // fallback already initialized from getSupportedBoards
      });
    return () => {
      alive = false;
    };
  }, []);
  const [editBranchLimit, setEditBranchLimit] = useState<number>(0);
  const [editSharedBranchStudentLimit, setEditSharedBranchStudentLimit] = useState<boolean>(true);
  const [editAllowSelfPromotion, setEditAllowSelfPromotion] = useState<boolean>(true);
  const [editMarketerId, setEditMarketerId] = useState<string>('');
  const [editMarketerCommissionRate, setEditMarketerCommissionRate] = useState<number | ''>('');
  const [marketersList, setMarketersList] = useState<any[]>([]);

  const formatMonthsRange = (months: string[]) => {
    if (!months || months.length === 0) return '';
    
    const monthNames = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];

    // Sort months chronologically: '2024-05' matches string sorting
    const sortedMonths = [...months].sort();
    
    let range = '';
    if (sortedMonths.length === 1) {
      const [_, month] = sortedMonths[0].split('-');
      range = monthNames[parseInt(month) - 1];
    } else {
      const start = sortedMonths[0];
      const end = sortedMonths[sortedMonths.length - 1];
      
      const startMonth = monthNames[parseInt(start.split('-')[1]) - 1];
      const endMonth = monthNames[parseInt(end.split('-')[1]) - 1];
      
      range = `${startMonth} to ${endMonth}`;
    }

    return `'${range}'`;
  };

  const getEnglishPkgName = (name: string) => {
    const mapping: { [key: string]: string } = {
      'স্টার্টার': 'STARTER',
      'বেসিক': 'BASIC',
      'স্মার্ট': 'SMART',
      'একাডেমিক': 'ACADEMIC',
      'স্ট্যান্ডার্ড': 'STANDARD',
      'ফিনান্স': 'FINANCE',
      'প্রফেশনাল': 'PROFESSIONAL',
      'এন্টারপ্রাইজ': 'ENTERPRISE'
    };
    const mapped = mapping[name] || name;
    return mapped.toUpperCase();
  };

  const [selectedInstIds, setSelectedInstIds] = useState<string[]>([]);
  const [commsModal, setCommsModal] = useState<{
    show: boolean,
    institutions: Institution[],
    type: 'sms' | 'voice'
  }>({ show: false, institutions: [], type: 'sms' });
  const [commMessage, setCommMessage] = useState('');
  const [selectedCommVoiceId, setSelectedCommVoiceId] = useState('');
  const [isSendingComm, setIsSendingComm] = useState(false);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMonthsForPayment, setSelectedMonthsForPayment] = useState<string[]>([]);
  const [instSmsTemplates, setInstSmsTemplates] = useState<any[]>([]);
  const [instVoiceTemplates, setInstVoiceTemplates] = useState<any[]>([]);
  const [fetchingTemplates, setFetchingTemplates] = useState(false);
  const [packages, setPackages] = useState<any[]>([]);
  const [globalDeactivationMode, setGlobalDeactivationMode] = useState(false);
  const [isProcessingDeactivationToggle, setIsProcessingDeactivationToggle] = useState(false);

  const getModulesForPackage = useCallback((pkgName: string, features?: string[]): { [key: string]: boolean } | null => {
    const normName = (pkgName || '').trim().toLowerCase();
    
    // If Custom package is selected, keep existing permissions so admin can customize manually
    if (normName === 'custom' || normName === 'কাস্টম') {
      return null;
    }

    // Baseline clean template (all modules false)
    const baseModules: { [key: string]: boolean } = {
      attendance: false,
      exam: false,
      accounting: false,
      library: false,
      academic_year_promotion: true,
      voice_broadcast: false,
      sms: false,
      messages: false,
      class_routine: false,
      certificates: false,
      id_cards: false,
      student_photo: false,
      parent_portal: false,
      backup_restore: false,
      biometric_device_sync: false,
      qr_attendance: false,
      live_chat: false,
      internet_voice_call: false,
      question_bank: false,
      hifz_tracker: false,
      hostel_management: false,
      public_website: false,
      ai_voice_autopilot: false,
    };

    // 10. Ultimate package: Attendance, exam, Accounting, sms, voice, certificate, students photo, ID card, class routine, parent portal, messages, internet voice call
    if (normName.includes('ultimate') || normName.includes('আলটিমেট')) {
      return {
        ...baseModules,
        attendance: true,
        exam: true,
        accounting: true,
        sms: true,
        voice_broadcast: true,
        certificates: true,
        student_photo: true,
        id_cards: true,
        class_routine: true,
        parent_portal: true,
        messages: true,
        internet_voice_call: true,
      };
    }

    // 9. Enterprise Plus: Attendance, exam, Accounting, sms, voice, certificate, class routine, students photo, ID card
    if (
      normName.includes('enterprise plus') || 
      normName.includes('enterprise+') || 
      normName.includes('এন্টারপ্রাইজ প্লাস') || 
      normName.includes('এন্টারপ্রাইজ+')
    ) {
      return {
        ...baseModules,
        attendance: true,
        exam: true,
        accounting: true,
        sms: true,
        voice_broadcast: true,
        certificates: true,
        class_routine: true,
        student_photo: true,
        id_cards: true,
      };
    }

    // 8. Enterprise: Attendance, exam, Accounting, sms, voice, certificate, class routine
    if (normName.includes('enterprise') || normName.includes('এন্টারপ্রাইজ')) {
      return {
        ...baseModules,
        attendance: true,
        exam: true,
        accounting: true,
        sms: true,
        voice_broadcast: true,
        certificates: true,
        class_routine: true,
      };
    }

    // 7. Professional: Attendance, Accounting, sms, voice, certificate, class routine
    if (normName.includes('professional') || normName.includes('প্রফেশনাল')) {
      return {
        ...baseModules,
        attendance: true,
        accounting: true,
        sms: true,
        voice_broadcast: true,
        certificates: true,
        class_routine: true,
      };
    }

    // 6. Finance: Accounting, sms, voice, certificate, class routine
    if (normName.includes('finance') || normName.includes('ফিনান্স') || normName.includes('ফিন্যান্স')) {
      return {
        ...baseModules,
        accounting: true,
        sms: true,
        voice_broadcast: true,
        certificates: true,
        class_routine: true,
      };
    }

    // 5. Standards / Standard: attendance, exam, sms, voice, certificate, class routine
    if (normName.includes('standard') || normName.includes('স্ট্যান্ডার্ড')) {
      return {
        ...baseModules,
        attendance: true,
        exam: true,
        sms: true,
        voice_broadcast: true,
        certificates: true,
        class_routine: true,
      };
    }

    // 4. Academic: exam, sms, voice
    if (normName.includes('academic') || normName.includes('একাডেমিক')) {
      return {
        ...baseModules,
        exam: true,
        sms: true,
        voice_broadcast: true,
      };
    }

    // 3. Smart: attendance, sms, voice
    if (normName.includes('smart') || normName.includes('স্মার্ট')) {
      return {
        ...baseModules,
        attendance: true,
        sms: true,
        voice_broadcast: true,
      };
    }

    // 2. Basic: sms, voice
    if (normName.includes('basic') || normName.includes('বেসিক')) {
      return {
        ...baseModules,
        sms: true,
        voice_broadcast: true,
      };
    }

    // 1. Starter: sms
    if (normName.includes('starter') || normName.includes('স্টার্টার')) {
      return {
        ...baseModules,
        sms: true,
      };
    }

    // Dynamic feature matching if custom features array provided from DB
    if (Array.isArray(features) && features.length > 0) {
      const dynamicModules = { ...baseModules };
      const fStr = features.join(' ').toLowerCase();
      if (fStr.includes('হাজিরা') || fStr.includes('attendance')) dynamicModules.attendance = true;
      if (fStr.includes('পরীক্ষা') || fStr.includes('exam') || fStr.includes('ফলাফল') || fStr.includes('result')) dynamicModules.exam = true;
      if (fStr.includes('হিসাব') || fStr.includes('ফি') || fStr.includes('accounting') || fStr.includes('finance')) dynamicModules.accounting = true;
      if (fStr.includes('এসএমএস') || fStr.includes('sms')) dynamicModules.sms = true;
      if (fStr.includes('ভয়েস') || fStr.includes('voice')) dynamicModules.voice_broadcast = true;
      if (fStr.includes('লাইব্রেরি') || fStr.includes('library')) dynamicModules.library = true;
      if (fStr.includes('ক্যালেন্ডার') || fStr.includes('প্রমোশন') || fStr.includes('academic')) dynamicModules.academic_year_promotion = true;
      if (fStr.includes('প্রত্যয়নপত্র') || fStr.includes('সার্টিফিকেট') || fStr.includes('certificate')) dynamicModules.certificates = true;
      if (fStr.includes('আইডি') || fStr.includes('id_card') || fStr.includes('id card') || fStr.includes('id_cards')) dynamicModules.id_cards = true;
      if (fStr.includes('ছবি') || fStr.includes('photo')) dynamicModules.student_photo = true;
      if (fStr.includes('অভিভাবক') || fStr.includes('parent')) dynamicModules.parent_portal = true;
      if (fStr.includes('রুটিন') || fStr.includes('routine')) dynamicModules.class_routine = true;
      if (fStr.includes('বার্তা') || fStr.includes('মেসেজ') || fStr.includes('message')) dynamicModules.messages = true;
      if (fStr.includes('বায়োমেট্রিক') || fStr.includes('biometric')) dynamicModules.biometric_device_sync = true;
      if (fStr.includes('ব্যাকআপ') || fStr.includes('backup')) dynamicModules.backup_restore = true;
      if (fStr.includes('হিফজ') || fStr.includes('সবক') || fStr.includes('hifz')) dynamicModules.hifz_tracker = true;
      if (fStr.includes('হোস্টেল') || fStr.includes('আবাসিক') || fStr.includes('hostel') || fStr.includes('boarding')) dynamicModules.hostel_management = true;
      return dynamicModules;
    }

    return baseModules;
  }, []);

  const fetchPackages = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('subscription_packages')
        .select('id, name, rate, features, sort_order')
        .order('sort_order', { ascending: true });
      
      if (error) throw error;
      if (data && data.length > 0) {
        setPackages([...data, { name: 'Custom', rate: 0, features: [] }]);
      } else {
        const defaults = [
          { name: 'STARTER', rate: 0.50, features: ['এসএমএস'], sort_order: 1 },
          { name: 'BASIC', rate: 0.75, features: ['এসএমএস', 'ভয়েস কল'], sort_order: 2 },
          { name: 'SMART', rate: 1.00, features: ['হাজিরা', 'এসএমএস', 'ভয়েস কল'], sort_order: 3 },
          { name: 'ACADEMIC', rate: 1.00, features: ['পরীক্ষা', 'এসএমএস', 'ভয়েস কল'], sort_order: 4 },
          { name: 'STANDARDS', rate: 1.50, features: ['হাজিরা', 'পরীক্ষা', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 5 },
          { name: 'FINANCE', rate: 1.50, features: ['হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 6 },
          { name: 'PROFESSIONAL', rate: 1.75, features: ['হাজিরা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 7 },
          { name: 'ENTERPRISE', rate: 2.00, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 8 },
          { name: 'ENTERPRISE PLUS', rate: 2.50, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন', 'শিক্ষার্থীর ছবি', 'আইডি কার্ড'], sort_order: 9 },
          { name: 'ULTIMATE', rate: 3.00, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'শিক্ষার্থীর ছবি', 'আইডি কার্ড', 'ক্লাস রুটিন', 'অভিভাবক পোর্টাল', 'মেসেজ'], sort_order: 10 },
          { name: 'Custom', rate: 0, features: [], sort_order: 99 }
        ];
        setPackages(defaults);
      }
    } catch (err) {
      const defaults = [
        { name: 'স্টার্টার', rate: 0.50, features: ['এসএমএস'], sort_order: 1 },
        { name: 'বেসিক', rate: 0.75, features: ['এসএমএস', 'ভয়েস কল'], sort_order: 2 },
        { name: 'স্মার্ট', rate: 1.00, features: ['হাজিরা', 'এসএমএস', 'ভয়েস কল'], sort_order: 3 },
        { name: 'একাডেমিক', rate: 1.00, features: ['পরীক্ষা', 'এসএমএস', 'ভয়েস কল'], sort_order: 4 },
        { name: 'স্ট্যান্ডার্ড', rate: 1.50, features: ['হাজিরা', 'পরীক্ষা', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 5 },
        { name: 'ফিনান্স', rate: 1.50, features: ['হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 6 },
        { name: 'প্রফেশনাল', rate: 1.75, features: ['হাজিরা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 7 },
        { name: 'এন্টারপ্রাইজ', rate: 2.00, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 8 },
        { name: 'এন্টারপ্রাইজ প্লাস', rate: 2.50, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন', 'শিক্ষার্থীর ছবি', 'আইডি কার্ড'], sort_order: 9 },
        { name: 'আলটিমেট', rate: 3.00, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'শিক্ষার্থীর ছবি', 'আইডি কার্ড', 'ক্লাস রুটিন', 'অভিভাবক পোর্টাল', 'মেসেজ'], sort_order: 10 },
        { name: 'Custom', rate: 0, features: [], sort_order: 99 }
      ];
      setPackages(defaults);
    }
  }, []);

  useEffect(() => {
    fetchPackages();
  }, [fetchPackages, dataVersion]);

  useEffect(() => {
    if (commsModal.show && commsModal.institutions.length > 0) {
      // Reset selection when modal opens
      setSelectedCommVoiceId('');
      
      const fetchTemplates = async () => {
        setFetchingTemplates(true);
        try {
          const instIds = commsModal.institutions.map(i => i.id);
          
          if (commsModal.type === 'sms') {
             // 1. Get system institution ID
             const { data: sysInst } = await supabase.from('institutions').select('id').eq('name', 'SYSTEM_GLOBAL_INTERNAL').limit(1);
             const sysId = sysInst?.[0]?.id;
             
             // 2. Build template query
             let query = supabase.from('sms_templates').select('*');
             
             // Logic to fetch:
             // - Institution specific templates (if instIds is not empty)
             // - System global templates (institution_id is null)
             // - Internal global templates (institution_id is sysId)
             
             const orConditions = ['institution_id.is.null'];
             if (sysId) orConditions.push(`institution_id.eq.${sysId}`);
             if (instIds.length > 0) orConditions.push(`institution_id.in.(${instIds.join(',')})`);
             
             query = query.or(orConditions.join(','));
             
             const { data, error } = await query.order('created_at', { ascending: false });
             
             if (error) throw error;
             setInstSmsTemplates(data || []);
          } else {
             // 1. Fetch institution-specific voices
             const { data } = await supabase.from('voice_templates').select('*').in('institution_id', instIds).order('created_at', { ascending: false });
             setInstVoiceTemplates(data || []);
             
             // 2. Fetch global system voices
             handleFetchAwajVoices();
          }
        } catch (e) {
          console.error("Error fetching templates:", e);
        } finally {
          setFetchingTemplates(false);
        }
      };
      fetchTemplates();
    }
  }, [commsModal.show, commsModal.institutions, commsModal.type, handleFetchAwajVoices]);

  const fetchPaymentHistory = async (institutionId: string, filterModule: string = 'all') => {
    setIsLoadingHistory(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'get_payment_history',
          institution_id: institutionId,
          module: filterModule
        })
      });
      const result = await res.json();
      if (result.error) throw new Error(result.error);
      setPaymentHistory(result.history || []);
    } catch (err) {
      console.error("Error fetching history:", err);
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const handleDeleteHistory = async (transaction: any, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setShowConfirm({
      show: true,
      title: 'ইতিহাস মুছে ফেলুন',
      message: `${transaction.amount} ৳ এর এই পেমেন্ট রেকর্ডটি কি মুছে ফেলতে চান? এটি প্রতিষ্ঠানের ব্যালেন্সে কোনো প্রভাব ফেলবে না।`,
      onConfirm: async () => {
        setIsLoadingHistory(true);
        try {
          const { error } = await supabase
            .from('transactions')
            .delete()
            .eq('id', transaction.id);
          
          if (error) throw error;
          
          if (selectedUser) fetchPaymentHistory(selectedUser.id);
          setStatusModal({ show: true, type: 'success', title: 'সফল', message: 'ইতিহাস মুছে ফেলা হয়েছে।' });
        } catch (err: any) {
          setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message });
        } finally {
          setIsLoadingHistory(false);
        }
      }
    });
  };

  const handleDownloadReceipt = async (transaction: any, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    try {
      const fileName = `Receipt_${(selectedUser?.name || 'User').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}_${(transaction.transaction_id || (transaction.id && transaction.id.slice(0, 8)))}.pdf`;

      const metadata = transaction.metadata || {};
      const months = metadata.months || [];
      const isCustomPayment = !metadata.package_name && !transaction.description?.includes('Package');
      
      const receiptHtml = `
      <div class="font-solaiman" style="width: 794px; min-height: 1123px; padding: 50px; color: #1e293b; background-color: #fff; position: relative; box-sizing: border-box;">
        <style>${SOLAIMAN_LIPI_FONT_STYLE}</style>
        <!-- Header -->
        <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #f1f5f9; padding-bottom: 30px; margin-bottom: 40px;">
          <div>
            <div style="font-size: 36px; font-weight: 900; color: #2563eb; letter-spacing: -0.5px;">Deenora</div>
            <div style="font-size: 14px; color: #64748b; margin-top: 4px; font-weight: 500;">Management System</div>
          </div>
          <div style="text-align: right;">
            <div style="font-size: 24px; font-weight: 800; color: #0f172a; text-transform: uppercase; letter-spacing: 1px;">Receipt</div>
            <div style="font-size: 14px; color: #64748b; margin-top: 4px; font-weight: 600;">#${transaction.transaction_id || (transaction.id && transaction.id.slice(0, 8))}</div>
            <div style="font-size: 14px; color: #64748b; margin-top: 2px;">${new Date(transaction.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</div>
          </div>
        </div>

        <!-- Institution Info -->
        <div style="margin-bottom: 40px; padding: 25px; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px;">
          <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 1.5px; color: #64748b; font-weight: 700; margin-bottom: 15px;">Billed To</div>
          <div style="font-size: 20px; font-weight: 800; color: #0f172a; margin-bottom: 8px;">${selectedUser?.name || 'Institution Name'}</div>
          <div style="font-size: 15px; color: #475569; display: flex; align-items: center; gap: 10px;">
             <span>Phone: ${selectedUser?.phone || 'N/A'}</span>
          </div>
        </div>

        <!-- Subscription Details Table -->
        <div style="margin-bottom: 40px;">
          <div style="display: grid; grid-template-columns: 2fr 1fr 1fr; border-bottom: 2px solid #cbd5e1; padding-bottom: 12px; margin-bottom: 16px; font-weight: 700; color: #475569; font-size: 13px; text-transform: uppercase; letter-spacing: 1px;">
            <div>Description</div>
            <div style="text-align: center;">Details</div>
            <div style="text-align: right;">Amount</div>
          </div>

          <div style="display: grid; grid-template-columns: 2fr 1fr 1fr; border-bottom: 1px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 16px; align-items: start;">
            <div>
              <div style="font-size: 16px; font-weight: 700; color: #0f172a; margin-bottom: 4px;">
                Subscription Payment
              </div>
              ${!isCustomPayment && metadata.package_name ? `
                <div style="font-size: 14px; color: #64748b; font-weight: 500;">
                  Package: <span style="color: #0f172a; font-weight: 600;">${metadata.package_name}</span>
                </div>
              ` : ''}
              ${!isCustomPayment && metadata.subscription_type ? `
                <div style="font-size: 14px; color: #64748b; font-weight: 500; margin-top: 2px;">
                  Type: <span style="color: #0f172a; font-weight: 600; text-transform: capitalize;">${metadata.subscription_type}</span>
                </div>
              ` : ''}
              ${Array.isArray(metadata.addons) && metadata.addons.length > 0 ? `
                <div style="font-size: 13px; color: #475569; font-weight: 500; margin-top: 4px;">
                  Add-ons: <span style="color: #0f172a; font-weight: 600;">${metadata.addons.map((a: any) => `${a.name || a.label_bn || a.key} (${Number(a.price || 0) > 0 ? `+${Number(a.price)}৳` : 'Free'})`).join(', ')}</span>
                </div>
              ` : ''}
              ${metadata.net_monthly_rate !== undefined && metadata.net_monthly_rate !== null ? `
                <div style="font-size: 12px; color: #64748b; font-weight: 500; margin-top: 3px;">
                  Rate: ${Number(metadata.base_rate ?? metadata.net_monthly_rate)}৳${Number(metadata.addons_total || 0) > 0 ? ` + ${Number(metadata.addons_total)}৳ add-ons` : ''}${Number(metadata.recurring_discount || 0) > 0 ? ` - ${Number(metadata.recurring_discount)}৳ discount` : ''} = <strong style="color: #0f172a;">${Number(metadata.net_monthly_rate)}৳/mo</strong>
                </div>
              ` : ''}
              ${isCustomPayment && transaction.description ? `
                 <div style="font-size: 14px; color: #64748b; font-weight: 500;">
                   ${transaction.description}
                 </div>
              ` : ''}
            </div>
            <div style="text-align: center; font-size: 15px; font-weight: 600; color: #475569;">
               ${!isCustomPayment && months.length > 0 ? `${months.length} Month${months.length > 1 ? 's' : ''}` : '-'}
            </div>
            <div style="text-align: right; font-size: 16px; font-weight: 700; color: #0f172a;">
               ${metadata.base_amount ? `${Number(metadata.base_amount).toLocaleString('bn-BD')} ৳` : `${Number(transaction.amount || 0).toLocaleString('bn-BD')} ৳`}
            </div>
          </div>

          ${months.length > 0 && !isCustomPayment ? `
            <div style="background-color: #f1f5f9; padding: 16px; border-radius: 12px; margin-top: 10px;">
              <div style="font-size: 12px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px;">Covered Months</div>
              <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                ${months.map((m: string) => {
                  const [year, month] = m.split('-');
                  const date = new Date(parseInt(year), parseInt(month) - 1);
                  return `
                    <span style="background-color: #fff; border: 1px solid #cbd5e1; padding: 4px 10px; border-radius: 6px; font-size: 13px; font-weight: 600; color: #334155;">
                      ${date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
                    </span>
                  `;
                }).join('')}
              </div>
            </div>
          ` : ''}
        </div>

        <!-- Totals -->
        <div style="width: 350px; margin-left: auto;">
          ${metadata.discount > 0 ? `
            <div style="display: flex; justify-content: space-between; padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 15px;">
              <span>Subtotal</span>
              <span style="font-weight: 600;">${Number(metadata.base_amount || 0).toLocaleString('bn-BD')} ৳</span>
            </div>
            <div style="display: flex; justify-content: space-between; padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid #e2e8f0; color: #ef4444; font-size: 15px;">
              <span>Discount</span>
              <span style="font-weight: 600;">-${Number(metadata.discount || 0).toLocaleString('bn-BD')} ৳</span>
            </div>
          ` : ''}
          <div style="display: flex; justify-content: space-between; align-items: center; background-color: #eff6ff; padding: 20px; border-radius: 12px; margin-top: 10px;">
            <span style="font-size: 18px; font-weight: 800; color: #1e3a8a;">Total Paid</span>
            <span style="font-size: 24px; font-weight: 900; color: #2563eb;">${Number(transaction.amount || 0).toLocaleString('bn-BD')} ৳</span>
          </div>

          ${metadata.due_amount > 0 ? `
            <div style="display: flex; justify-content: space-between; padding: 12px 20px; margin-top: 10px; color: #dc2626; font-size: 15px; border: 1px dashed #fca5a5; border-radius: 10px;">
              <span style="font-weight: 700;">Due Amount (বকেয়া)</span>
              <span style="font-weight: 800;">${Number(metadata.due_amount).toLocaleString('bn-BD')} ৳</span>
            </div>
          ` : ''}
          
          <div style="display: flex; justify-content: space-between; margin-top: 20px; font-size: 14px; color: #64748b;">
            <span style="font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px;">Payment Status</span>
            <span style="font-weight: 800; color: #10b981; text-transform: uppercase; letter-spacing: 1px;">${transaction.status || 'paid'}</span>
          </div>
        </div>

        <!-- Footer -->
        <div style="position: absolute; bottom: 50px; left: 50px; right: 50px; text-align: center; border-top: 2px solid #f1f5f9; padding-top: 30px;">
          <div style="font-size: 18px; font-weight: 800; color: #0f172a; margin-bottom: 8px;">Thank you for your business!</div>
          <div style="font-size: 14px; color: #94a3b8;">This is a computer-generated receipt and requires no physical signature.</div>
        </div>
      </div>
      `;

      // Method 1: Try server-side generation via /api/pdf first
      try {
        const serverSuccess = await downloadServerPdf({
          html: wrapHtmlForPdf(receiptHtml, 'Receipt'),
          entity_type: 'subscription_receipt',
          entity_id: transaction.id || transaction.transaction_id || 'receipt',
          filename: fileName,
          format: 'a4',
          orientation: 'portrait'
        });

        if (serverSuccess) {
          return;
        }
      } catch (serverErr) {
        console.warn('Server PDF generation failed, falling back to client-side:', serverErr);
      }

      // Method 2: Client-side rendering fallback
      const container = document.createElement('div');
      container.style.position = 'fixed';
      container.style.left = '0';
      container.style.top = '0';
      container.style.width = '794px';
      container.style.minHeight = '1123px';
      container.style.zIndex = '-9999';
      container.style.opacity = '0';
      container.style.pointerEvents = 'none';
      document.body.appendChild(container);
      
      const root = createRoot(container);

      try {
        root.render(<div dangerouslySetInnerHTML={{ __html: receiptHtml }} />);
        
        if (document.fonts) {
          await document.fonts.ready.catch(() => {});
        }
        await new Promise(resolve => setTimeout(resolve, 500));

        const element = container.firstElementChild as HTMLElement;
        if (!element) throw new Error("Rendering failed: element not found");

        const imgData = await elementToImageDataUrl(element);
        
        const doc = new jsPDF('p', 'mm', 'a4');
        doc.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
        await saveJsPdf(doc, fileName);
      } finally {
        try {
          root.unmount();
          if (container.parentNode) {
            document.body.removeChild(container);
          }
        } catch (cleanupErr) {
          console.warn('Cleanup error:', cleanupErr);
        }
      }
    } catch(err: any) {
      console.error('handleDownloadReceipt error:', err);
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message || 'Failed to download receipt' });
    }
  };

  const [editCustomSubscriptionFee, setEditCustomSubscriptionFee] = useState<number | ''>('');
  const [editPassword, setEditPassword] = useState('');
  const [isUpdatingPasswordInline, setIsUpdatingPasswordInline] = useState(false);
  const [editDiscount, setEditDiscount] = useState(0);
  const [overrideTotal, setOverrideTotal] = useState<number | ''>('');
  const [isDeletingUser, setIsDeletingUser] = useState(false);
  const [paymentHistory, setPaymentHistory] = useState<any[]>([]);
  const [historyFilterModule, setHistoryFilterModule] = useState<'all' | 'subscription' | 'sms' | 'voice'>('all');
  const [auditDate, setAuditDate] = useState<string>('');
  const [auditResult, setAuditResult] = useState<any>(null);
  const [isCheckingAudit, setIsCheckingAudit] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const handleCheckHistoricalBalance = async () => {
    if (!selectedUser?.id || !auditDate) return;
    setIsCheckingAudit(true);
    setAuditResult(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'get_historical_balance',
          institution_id: selectedUser.id,
          target_date: auditDate
        })
      });
      const result = await res.json();
      if (result.error) throw new Error(result.error);
      setAuditResult(result);
    } catch (err: any) {
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: err.message });
    } finally {
      setIsCheckingAudit(false);
    }
  };
  const [showConfirm, setShowConfirm] = useState<{
    show: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({
    show: false,
    title: "",
    message: "",
    onConfirm: () => {},
  });
  const [isRefreshingStats, setIsRefreshingStats] = useState(false);
  const [detailsTab, setDetailsTab] = useState<'institution' | 'api' | 'permissions' | 'subscription' | 'history' | 'support'>('institution');

  useEffect(() => {
    if (selectedUser?.id && (detailsTab === 'history' || view === 'details')) {
      fetchPaymentHistory(selectedUser.id);
    }
  }, [selectedUser?.id, detailsTab, view]);
  const [showRefreshPopup, setShowRefreshPopup] = useState(false);
  const [showRechargeModal, setShowRechargeModal] = useState<{show: boolean, institution: any}>({show: false, institution: null});
  const [rechargeAmount, setRechargeAmount] = useState<string>('');
  const [rechargeSmsCount, setRechargeSmsCount] = useState<string>('');
  const [isProcessingRecharge, setIsProcessingRecharge] = useState(false);
  
  const handleQuickRecharge = async (type: 'sms' | 'voice') => {
    if (!showRechargeModal.institution) return;
    setIsProcessingRecharge(true);
    try {
      const amount = type === 'voice' ? (Number(rechargeAmount) || 0) : (Number(rechargeSmsCount) || 0);
      if (amount <= 0) throw new Error('পরিমাণ সঠিক নয়');

      const { data: { session } } = await supabase.auth.getSession();
      
        const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'quick_recharge',
          id: showRechargeModal.institution.id,
          type,
          amount
        })
      });

      const result = await res.json();
      if (result.error) throw new Error(result.error);

      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল হয়েছে',
        message: `${type === 'voice' ? amount + ' ৳' : amount + ' SMS'} সফলভাবে যোগ করা হয়েছে।`
      });
      
      setShowRechargeModal({ show: false, institution: null });
      setRechargeAmount('');
      setRechargeSmsCount('');
      handleRefresh();
    } catch (err: any) {
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: err.message });
    } finally {
      setIsProcessingRecharge(false);
    }
  };
  const [isRefreshing, setIsRefreshing] = useState(false);
  
  // Create Institution State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newInstName, setNewInstName] = useState('');
  const [newInstPhone, setNewInstPhone] = useState('');
  const [newInstEmail, setNewInstEmail] = useState('');
  const [newInstPassword, setNewInstPassword] = useState('');
  const [showNewInstPassword, setShowNewInstPassword] = useState(false);
  const [newInstType, setNewInstType] = useState<'madrasah' | 'school' | 'kindergarten' | 'choching'>('madrasah');
  const [newInstMarketerId, setNewInstMarketerId] = useState<string>('');
  const [newInstMarketerCommissionRate, setNewInstMarketerCommissionRate] = useState<number | ''>('');
  const [isCreatingInst, setIsCreatingInst] = useState(false);
  const [createInstError, setCreateInstError] = useState<string | null>(null);

  const fetchMarketersList = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'get_marketers' })
        });
        if (res.ok) {
          const result = await res.json();
          if (Array.isArray(result.marketers)) {
            setMarketersList(result.marketers.filter((m: any) => m.is_active !== false));
            return;
          }
        }
      }
      const { data } = await supabase
        .from('profiles')
        .select('id, full_name, email, permissions, is_active')
        .eq('role', 'marketer')
        .eq('is_active', true)
        .order('created_at', { ascending: false });
      if (data) {
        setMarketersList(data.map((m: any) => ({
          ...m,
          mobile: m.permissions?.mobile || '',
          commission_rate: Number(m.permissions?.commission_rate ?? 30),
          base_deduction: Number(m.permissions?.base_deduction ?? 100)
        })));
      }
    } catch (err) {
      console.error('Error fetching marketers list in AdminPanel:', err);
    }
  };

  useEffect(() => {
    fetchMarketersList();
  }, []);

  useEffect(() => {
    if (showCreateModal) {
      setCreateInstError(null);
      fetchMarketersList();
    } else {
      setCreateInstError(null);
    }
  }, [showCreateModal]);

  const fetchDetailedReport = async (force = false) => {
    const cacheKey = `${detailedFilterMode}_${detailedMonth}_${detailedYear}_${detailedStartDate}_${detailedEndDate}`;
    const cachedEntry = adminPanelCache.detailedReport[cacheKey];
    const hasFreshCache = !force && cachedEntry && cachedEntry._cachedAt && (Date.now() - cachedEntry._cachedAt < 15000);
    if (hasFreshCache) {
      setDetailedReport(cachedEntry);
      return;
    }

    const reqId = ++detailedReportReqIdRef.current;
    if (!force && cachedEntry) {
      // Show cached data immediately while silently fetching fresh data
      setDetailedReport({ ...cachedEntry, loading: true });
    } else {
      setDetailedReport(prev => ({ ...prev, loading: true }));
    }
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Missing session token');

      const response = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          action: 'get_detailed_report',
          filterMode: detailedFilterMode,
          month: detailedMonth,
          year: detailedYear,
          startDate: detailedStartDate,
          endDate: detailedEndDate,
          force
        })
      });

      if (!response.ok) throw new Error('Failed to fetch detailed report from API');
      const reportData = await response.json();
      if (reqId !== detailedReportReqIdRef.current) return;

      const fullReport = { ...reportData, loading: false, _cachedAt: Date.now() };
      adminPanelCache.detailedReport[cacheKey] = fullReport;
      setDetailedReport(fullReport);
    } catch (err) {
      console.error('Error in fetchDetailedReport API call:', err);
      // Fallback to client-side (might be limited by RLS - do NOT cache fallback result)
      let startISO: string;
      let endISO: string;

      if (detailedFilterMode === 'monthly') {
        const [yStr, mStr] = detailedMonth.split('-');
        const lastDay = new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
        startISO = new Date(`${yStr}-${mStr}-01T00:00:00.000+06:00`).toISOString();
        endISO = new Date(`${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}T23:59:59.999+06:00`).toISOString();
      } else if (detailedFilterMode === 'custom' && detailedStartDate && detailedEndDate) {
        const start = detailedStartDate <= detailedEndDate ? detailedStartDate : detailedEndDate;
        const end = detailedStartDate <= detailedEndDate ? detailedEndDate : detailedStartDate;
        startISO = new Date(`${start}T00:00:00.000+06:00`).toISOString();
        endISO = new Date(`${end}T23:59:59.999+06:00`).toISOString();
      } else {
        startISO = new Date(`${detailedYear}-01-01T00:00:00.000+06:00`).toISOString();
        endISO = new Date(`${detailedYear}-12-31T23:59:59.999+06:00`).toISOString();
      }

      const [txRes, smsLogsRes, voiceBroadcastsRes] = await Promise.all([
        supabase.from('transactions').select('id, amount, type, description, module, metadata, created_at, transaction_id, status, institution_id, institutions(name)').eq('status', 'approved').gte('created_at', startISO).lte('created_at', endISO).limit(1000),
        supabase.from('sms_logs').select('*', { count: 'exact', head: true }).gte('created_at', startISO).lte('created_at', endISO),
        supabase.from('voice_broadcasts').select('total_numbers').gte('created_at', startISO).lte('created_at', endISO).limit(1000)
      ]);

      if (reqId !== detailedReportReqIdRef.current) return;

      const transactions = (txRes.data || []).filter((t: any) => {
        const type = (t?.type || '').toLowerCase();
        const desc = (t?.description || '').toLowerCase();
        return type !== 'debit' && !desc.includes('refund');
      });
      const subRechargeTotal = transactions.filter((t: any) => t.module === 'subscription').reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0) || 0;
      const smsRechargeTotal = transactions.filter((t: any) => t.module === 'sms').reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0) || 0;
      const voiceRechargeTotal = transactions.filter((t: any) => t.module === 'voice').reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0) || 0;
      const smsSentNum = smsLogsRes.count || 0;
      const voiceCallsNum = (voiceBroadcastsRes.data || []).reduce((sum: number, t: any) => sum + (Number(t.total_numbers) || 0), 0) || 0;

      const reportData = {
        smsRechargeTotal,
        voiceRechargeTotal,
        subRechargeTotal,
        smsSentNum,
        voiceCallsNum,
        transactions,
        loading: false
      };

      setDetailedReport(reportData);
    }
  };

  const fetchInactiveInstitutions = useCallback(async (forceRefresh = false) => {
    if (
      !forceRefresh &&
      adminPanelCache.inactiveReport &&
      isAdminCacheFresh(adminPanelCache.inactiveReportAt)
    ) {
      setInactiveReport({
        loading: false,
        summary: adminPanelCache.inactiveReport.summary,
        institutions: adminPanelCache.inactiveReport.institutions,
        error: undefined,
      });
      return;
    }

    setInactiveReport((prev) => ({ ...prev, loading: true, error: undefined }));
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        setInactiveReport((prev) => ({
          ...prev,
          loading: false,
          error: 'সেশন পাওয়া যায়নি। অনুগ্রহ করে আবার লগইন করুন।',
        }));
        return;
      }

      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: 'get_inactive_institutions',
          force_refresh: forceRefresh,
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'ইনঅ্যাক্টিভ প্রতিষ্ঠানের রিপোর্ট লোড করা যায়নি।');
      }

      const summary = json.summary || {
        active_total: 0,
        inactive_7d: 0,
        inactive_15d: 0,
        inactive_30d: 0,
        inactive_60d: 0,
        inactive_90d: 0,
        never_used_count: 0,
      };
      const institutions = Array.isArray(json.institutions) ? json.institutions : [];

      adminPanelCache.inactiveReport = { summary, institutions };
      adminPanelCache.inactiveReportAt = Date.now();

      setInactiveReport({
        loading: false,
        summary,
        institutions,
        error: undefined,
      });
    } catch (err: any) {
      setInactiveReport((prev) => ({
        ...prev,
        loading: false,
        error: err?.message || 'ইনঅ্যাক্টিভ প্রতিষ্ঠানের রিপোর্ট লোড করতে সমস্যা হয়েছে।',
      }));
    }
  }, []);

  useEffect(() => {
    if (view === 'dashboard') {
      fetchDetailedReport();
      fetchInactiveInstitutions(false);
    }
  }, [detailedFilterMode, detailedMonth, detailedYear, detailedStartDate, detailedEndDate, view, fetchInactiveInstitutions]);

  const handleDownloadDetailedPDF = async () => {
    let period = '';
    if (detailedFilterMode === 'monthly') {
      try {
        const [year, month] = detailedMonth.split('-');
        const date = new Date(Number(year), Number(month) - 1, 1);
        period = date.toLocaleDateString('bn-BD', { year: 'numeric', month: 'long' });
      } catch (e) {
        period = detailedMonth;
      }
    } else if (detailedFilterMode === 'yearly') {
      period = `${detailedYear} সাল`;
    } else if (detailedFilterMode === 'custom') {
      try {
        const startFormatted = new Date(detailedStartDate).toLocaleDateString('bn-BD', { year: 'numeric', month: 'long', day: 'numeric' });
        const endFormatted = new Date(detailedEndDate).toLocaleDateString('bn-BD', { year: 'numeric', month: 'long', day: 'numeric' });
        period = `${startFormatted} থেকে ${endFormatted}`;
      } catch (e) {
        period = `${detailedStartDate} - ${detailedEndDate}`;
      }
    }

    try {
      setStatusModal({ show: true, type: 'success', title: 'অপেক্ষা করুন', message: 'পিডিএফ রিপোর্ট তৈরি করা হচ্ছে...' });
      await generateSystemPaymentReportPDF(
        period,
        {
          smsRechargeTotal: detailedReport.smsRechargeTotal || 0,
          voiceRechargeTotal: detailedReport.voiceRechargeTotal || 0,
          subRechargeTotal: detailedReport.subRechargeTotal || 0,
          smsSentNum: detailedReport.smsSentNum || 0,
          voiceCallsNum: detailedReport.voiceCallsNum || 0,
          transactions: detailedReport.transactions || []
        },
        lang === 'bn' ? 'bn' : 'en'
      );
      setStatusModal({ show: true, type: 'success', title: 'সফল', message: 'রিপোর্ট সফলভাবে ডাউনলোড করা হয়েছে।' });
    } catch (err) {
      console.error("Failed to generate detailed report PDF:", err);
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: 'রিপোর্ট তৈরি করতে সমস্যা হয়েছে।' });
    }
  };

  const handleDownloadSubscriptionMatrixPDF = async (e?: React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    const [matrixYear] = (selectedMonthForReminder || '').split('-');
    const yearStr = matrixYear || new Date().getFullYear().toString();
    try {
      setStatusModal({ 
        show: true, 
        type: 'success', 
        title: lang === 'bn' ? 'অপেক্ষা করুন' : 'Please Wait', 
        message: lang === 'bn' ? 'সাবস্ক্রিপশন ম্যাট্রিক্স পিডিএফ তৈরি করা হচ্ছে...' : 'Generating Subscription Matrix PDF...' 
      });
      await generateSubscriptionMatrixPDF(
        yearStr,
        madrasahs,
        lang === 'bn' ? 'bn' : 'en',
        (progress) => {
          setStatusModal({
            show: true,
            type: 'success',
            title: lang === 'bn' ? 'অপেক্ষা করুন' : 'Please Wait',
            message: lang === 'bn' 
              ? `সাবস্ক্রিপশন ম্যাট্রিক্স পিডিএফ তৈরি করা হচ্ছে... (${progress}%)` 
              : `Generating Subscription Matrix PDF... (${progress}%)`
          });
        }
      );
      setStatusModal({ 
        show: true, 
        type: 'success', 
        title: lang === 'bn' ? 'সফল' : 'Success', 
        message: lang === 'bn' ? 'ম্যাট্রিক্স রিপোর্ট সফলভাবে ডাউনলোড করা হয়েছে।' : 'Matrix report downloaded successfully.' 
      });
    } catch (err: any) {
      console.error("Failed to generate subscription matrix PDF:", err);
      setStatusModal({ 
        show: true, 
        type: 'error', 
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed', 
        message: lang === 'bn' 
          ? `ম্যাট্রিক্স রিপোর্ট তৈরি করতে সমস্যা হয়েছে: ${err?.message || err || 'Unknown Error'}` 
          : `Failed to generate matrix report: ${err?.message || err || 'Unknown Error'}`
      });
    }
  };

  const fetchGlobalCounts = async (forceRefresh = false) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({ action: 'get_global_stats', force: forceRefresh })
      });

      if (!response.ok) throw new Error('Failed to fetch global stats from API');
      const data = await response.json();
      
      // Also fetch pending approvals via client-side head query (usually allowed for admin/manager)
      const { count: pendingCount } = await supabase.from('transactions').select('*', { count: 'exact', head: true }).eq('status', 'pending').not('transaction_id', 'like', 'PENDING_%');
      
      return {
        ...data,
        pendingApprovals: pendingCount || 0
      };
    } catch (err) {
      console.error('Error in fetchGlobalCounts API call:', err);
      // Fallback to client-side (might return 0 due to RLS)
      const [studentsRes, classesRes, teachersRes, smsAllocRes, currentBalRes, pendingRes, instsRes, stockRes] = await Promise.all([
        supabase.from('students').select('*', { count: 'exact', head: true }),
        supabase.from('classes').select('*', { count: 'exact', head: true }),
        supabase.from('teachers').select('*', { count: 'exact', head: true }),
        supabase.from('transactions').select('sms_count, amount, module, description, created_at').eq('status', 'approved').order('created_at', { ascending: false }).limit(2000),
        supabase.from('institutions').select('sms_balance, balance, is_active, institution_type').eq('is_super_admin', false),
        supabase.from('transactions').select('*', { count: 'exact', head: true }).eq('status', 'pending').not('transaction_id', 'like', 'PENDING_%'),
        supabase.from('institutions').select('*', { count: 'exact', head: true }).eq('is_super_admin', false),
        supabase.from('admin_sms_stock').select('remaining_sms').single()
      ]);

      const totalAllocated = smsAllocRes.data?.reduce((sum, t) => sum + (Number(t.sms_count) || 0), 0) || 0;
      const totalInWallets = currentBalRes.data?.reduce((sum, m) => sum + (Number(m.sms_balance) || 0), 0) || 0;
      const sentCount = Math.max(0, totalAllocated - totalInWallets);
      const activeInsts = currentBalRes.data?.filter(m => m.is_active).length || 0;

      return {
        totalStudents: studentsRes.count || 0,
        totalClasses: classesRes.count || 0,
        totalTeachers: teachersRes.count || 0,
        totalDistributedSMS: totalAllocated,
        totalSentSMS: sentCount,
        currentInUserWallets: totalInWallets,
        smsRevenue: Math.round(sentCount * 0.10),
        voiceRevenue: 0,
        subscriptionRevenue: 0,
        monthlySubscriptionRevenue: {},
        totalRevenue: 0,
        pendingApprovals: pendingRes.count || 0,
        totalInstitutions: instsRes.count || 0,
        activeInstitutions: activeInsts,
        totalVoiceBalance: 0,
        adminSMSStock: stockRes.data?.remaining_sms || 0,
        typeBreakdown: { madrasah: 0, school: 0, kindergarten: 0, choching: 0, system: 0 }
      };
    }
  };

  const fetchAllMadrasahs = async (forceRefresh = false) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        const response = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session?.access_token}`
          },
          body: JSON.stringify({ action: 'get_all_institutions', force: forceRefresh })
        });

        if (response.ok) {
          const data = await response.json();
          const mList = data.institutions || [];
          return mList.map((m: any) => ({
            ...m,
            student_count: typeof m.student_count === 'number' ? m.student_count : (m.student_count?.[0]?.count || 0),
            class_count: typeof m.class_count === 'number' ? m.class_count : (m.class_count?.[0]?.count || 0)
          }));
        }
      }
    } catch (err) {
      console.warn('Note: API endpoint /api/admin not reachable, falling back to Supabase client directly:', err);
    }

    // Direct Supabase Fallback
    try {
      const { data, error } = await supabase.from('institutions')
        .select('*, student_count:students(count), class_count:classes(count)')
        .eq('is_super_admin', false)
        .neq('name', 'SYSTEM_GLOBAL_INTERNAL')
        .order('created_at', { ascending: false });
      
      if (error) {
        console.error('Supabase fallback error in fetchAllMadrasahs:', error);
        return [];
      }
      
      return (data || []).map(m => ({
        ...m,
        student_count: typeof (m as any).student_count === 'number' ? (m as any).student_count : ((m as any).student_count?.[0]?.count || 0),
        class_count: typeof (m as any).class_count === 'number' ? (m as any).class_count : ((m as any).class_count?.[0]?.count || 0)
      }));
    } catch (fallbackErr) {
      console.error('Fatal error in fetchAllMadrasahs:', fallbackErr);
      return [];
    }
  };

  const fetchRecentInstitutions = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({ action: 'get_recent_institutions', limit: 5 })
      });
      if (response.ok) {
        const data = await response.json();
        if (data.institutions) return data.institutions;
      }
    } catch (e) {
      console.warn('API get_recent_institutions error:', e);
    }
    const { data } = await supabase.from('institutions').select('*, student_count:students(count)').eq('is_super_admin', false).neq('name', 'SYSTEM_GLOBAL_INTERNAL').order('created_at', { ascending: false }).limit(5);
    return (data || []).map(m => ({
      ...m,
      student_count: typeof (m as any).student_count === 'number' ? (m as any).student_count : ((m as any).student_count?.[0]?.count || 0)
    }));
  };

  const enrichTransactionsWithCode = (rows: any[]) => {
    const instSource = adminPanelCache.madrasahs || madrasahs || [];
    const codeMap = new Map<string, string>();
    for (const m of instSource) {
      const code = (m?.config_json as any)?.institute_code || (m as any)?.institute_code;
      if (m?.id && code) codeMap.set(m.id, String(code));
    }
    return (rows || []).map((tr: any) => {
      if (!tr?.institutions) return tr;
      const existingCode = tr.institutions.config_json?.institute_code || tr.institutions.institute_code;
      const resolvedCode = existingCode || codeMap.get(tr.institution_id) || '';
      if (!resolvedCode || tr.institutions.config_json?.institute_code === resolvedCode) return tr;
      return {
        ...tr,
        institutions: {
          ...tr.institutions,
          config_json: { ...(tr.institutions.config_json || {}), institute_code: resolvedCode }
        }
      };
    });
  };

  const fetchPendingTransactions = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({ action: 'get_pending_transactions' })
      });
      if (response.ok) {
        const data = await response.json();
        if (data.transactions) return enrichTransactionsWithCode(data.transactions);
      }
    } catch (e) {
      console.warn('API get_pending_transactions error:', e);
    }
    const { data } = await supabase
      .from('transactions')
      .select('id, institution_id, amount, sms_count, type, module, status, description, transaction_id, sender_phone, metadata, created_at, institutions(id, name, phone, sms_rate, balance, sms_balance, reve_client_id, custom_subscription_fee, reve_api_key, institute_code)')
      .eq('status', 'pending')
      .order('created_at', { ascending: false });
    return enrichTransactionsWithCode(data || []);
  };

  const fetchTransactionHistory = async (
    modules?: string[],
    options?: { limit?: number; offset?: number }
  ): Promise<{ transactions: any[]; hasMore: boolean }> => {
    const limit = options?.limit ?? 300;
    const offset = options?.offset ?? 0;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({ action: 'get_transaction_history', modules, days: 30, limit, offset })
      });
      if (response.ok) {
        const data = await response.json();
        if (data.transactions) {
          return {
            transactions: enrichTransactionsWithCode(data.transactions),
            hasMore: Boolean(data.hasMore)
          };
        }
      }
    } catch (e) {
      console.warn('API get_transaction_history error:', e);
    }
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    thirtyDaysAgo.setHours(0, 0, 0, 0);

    let query = supabase.from('transactions')
      .select('id, institution_id, amount, sms_count, type, module, status, description, transaction_id, sender_phone, metadata, created_at, institutions(id, name, phone, sms_rate, balance, sms_balance, reve_client_id, custom_subscription_fee, reve_api_key, institute_code)')
      .neq('status', 'pending')
      .gte('created_at', thirtyDaysAgo.toISOString())
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (modules && modules.length > 0) {
      query = query.in('module', modules);
    }

    const { data } = await query;
    const rows = data || [];
    return {
      transactions: enrichTransactionsWithCode(rows),
      hasMore: rows.length === limit
    };
  };

  const handleLoadMoreHistory = async () => {
    if (loadingMoreHistory || !hasMoreHistory) return;
    setLoadingMoreHistory(true);
    try {
      const { transactions: nextBatch, hasMore } = await fetchTransactionHistory(undefined, {
        limit: 300,
        offset: transactionHistory.length
      });
      setTransactionHistory((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        const merged = [...prev, ...nextBatch.filter((t: any) => !seen.has(t.id))];
        adminPanelCache.transactionHistory = merged;
        adminPanelCache.transactionHistoryAt = Date.now();
        adminPanelCache.transactionHistoryModulesKey = 'all';
        return merged;
      });
      adminPanelCache.hasMoreHistory = hasMore;
      setHasMoreHistory(hasMore);
    } catch (err) {
      console.error('Error loading more transaction history:', err);
    } finally {
      setLoadingMoreHistory(false);
    }
  };

  const enforceAutoDeactivation = async (force: boolean = false): Promise<{ deactivated: number; child_deactivated: number; message?: string }> => {
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=enforce-auto-deactivation', {
        method: 'POST',
        headers,
        body: JSON.stringify({ force, manual: force }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        return { deactivated: 0, child_deactivated: 0 };
      }
      return {
        deactivated: Number(json?.result?.deactivated || 0),
        child_deactivated: Number(json?.result?.child_deactivated || 0),
        message: json?.result?.message,
      };
    } catch (err) {
      console.error('Error enforcing server auto-deactivation:', err);
      return { deactivated: 0, child_deactivated: 0 };
    }
  };

  const toggleDeactivationMode = async () => {
    const oldVal = globalDeactivationMode;
    const newVal = !oldVal;

    // Optimistic UI update
    setGlobalDeactivationMode(newVal);
    setIsProcessingDeactivationToggle(true);

    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=toggle-auto-deactivation-mode', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          enabled: newVal,
          forceDeactivateNow: false,
          reactivateOnDisable: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'অটো-ডিঅ্যাক্টিভেশন মোড আপডেট করা যায়নি।');
      }

      adminPanelCache.autoDeactivationMode = newVal;
      adminPanelCache.autoDeactivationModeAt = Date.now();
      clearAdminPanelCache();
      adminPanelCache.autoDeactivationMode = newVal;
      adminPanelCache.autoDeactivationModeAt = Date.now();

      await handleRefresh();

      if (json?.message) {
        setStatusModal({
          show: true,
          type: 'success',
          title: newVal ? 'অটো-ডিঅ্যাক্টিভেশন চালু' : 'অটো-ডিঅ্যাক্টিভেশন বন্ধ',
          message: json.message,
        });
      }
    } catch (err: any) {
      setGlobalDeactivationMode(oldVal);
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ত্রুটি',
        message: err?.message || 'Error updating deactivation mode',
      });
    } finally {
      setIsProcessingDeactivationToggle(false);
    }
  };

  const initData = useCallback(async (silent = false, forceRefresh = false) => {
    if (forceRefresh) {
      clearAdminPanelCache();
    }

    let isMounted = true;

    const hasFreshMadrasahs = !forceRefresh && Boolean(adminPanelCache.madrasahs && isAdminCacheFresh(adminPanelCache.madrasahsAt));
    const hasFreshStats = !forceRefresh && Boolean(adminPanelCache.globalStats && isAdminCacheFresh(adminPanelCache.globalStatsAt));
    const hasFreshSubOrAllHistory = !forceRefresh && Boolean(
      adminPanelCache.transactionHistory &&
      isAdminCacheFresh(adminPanelCache.transactionHistoryAt) &&
      (adminPanelCache.transactionHistoryModulesKey === 'subscription' || adminPanelCache.transactionHistoryModulesKey === 'all')
    );
    const hasFreshAllHistory = !forceRefresh && Boolean(
      adminPanelCache.transactionHistory &&
      isAdminCacheFresh(adminPanelCache.transactionHistoryAt) &&
      adminPanelCache.transactionHistoryModulesKey === 'all'
    );
    const hasFreshPendingTrans = !forceRefresh && Boolean(adminPanelCache.pendingTrans && isAdminCacheFresh(adminPanelCache.pendingTransAt));
    const hasFreshGlobalSettings = !forceRefresh && Boolean(adminPanelCache.globalSettings && isAdminCacheFresh(adminPanelCache.globalSettingsAt));
    const hasFreshAutoDeact = !forceRefresh && adminPanelCache.autoDeactivationMode !== null && isAdminCacheFresh(adminPanelCache.autoDeactivationModeAt);

    if (hasFreshAutoDeact && adminPanelCache.autoDeactivationMode !== null) {
      setGlobalDeactivationMode(adminPanelCache.autoDeactivationMode);
    }

    // Serve immediately and skip network calls when section cache is fresh (< 2 min)
    if (view === 'list' || view === 'institutions') {
      if (hasFreshMadrasahs) {
        setMadrasahs(adminPanelCache.madrasahs!);
        setLoading(false);
        return () => { isMounted = false; };
      }
    } else if (view === 'dashboard') {
      if (hasFreshMadrasahs && hasFreshStats && hasFreshSubOrAllHistory) {
        setMadrasahs(adminPanelCache.madrasahs!);
        setGlobalStats(adminPanelCache.globalStats);
        setRecentInstitutions(adminPanelCache.recentInstitutions || adminPanelCache.madrasahs!.slice(0, 5));
        setTransactionHistory(adminPanelCache.transactionHistory!);
        setHasMoreHistory(adminPanelCache.hasMoreHistory);
        setLoading(false);
        return () => { isMounted = false; };
      }
    } else if (view === 'approvals') {
      if (hasFreshPendingTrans && hasFreshAllHistory && hasFreshGlobalSettings) {
        setPendingTrans(adminPanelCache.pendingTrans!);
        setTransactionHistory(adminPanelCache.transactionHistory!);
        setHasMoreHistory(adminPanelCache.hasMoreHistory);
        setSystemGlobalSettings(adminPanelCache.globalSettings!);
        setLoading(false);
        return () => { isMounted = false; };
      }
    }

    if (!silent) setLoading(true);
    try {
      // Load packages and manager permissions when needed
      fetchPackages();

      if (isManager && isMounted) {
        try {
          if (hasFreshGlobalSettings && adminPanelCache.globalSettings?.manager_permissions) {
            setManagerPermissions(adminPanelCache.globalSettings.manager_permissions);
          } else {
            const settings = await smsApi.getGlobalSettings();
            if (settings && settings.manager_permissions) {
              setManagerPermissions(settings.manager_permissions);
            }
          }
        } catch (err) {
          console.error("Error loading manager permissions in initData:", err);
        }
      }

      let resolvedAutoDeact = adminPanelCache.autoDeactivationMode === true;
      if (!hasFreshAutoDeact) {
        let isAutoDeact = false;
        try {
          const bannerRes = await fetch('/api/system?action=get-subscription-reminder-banner');
          const bannerJson = bannerRes.ok ? await bannerRes.json() : null;
          if (bannerJson?.success && typeof bannerJson.auto_deactivate_on_16th === 'boolean') {
            isAutoDeact = bannerJson.auto_deactivate_on_16th;
          } else {
            const { data: sysInst } = await supabase.from('institutions').select('config_json').eq('name', 'SYSTEM_GLOBAL_INTERNAL').limit(1);
            if (sysInst && sysInst[0]) {
              const conf = typeof sysInst[0].config_json === 'string' ? JSON.parse(sysInst[0].config_json) : (sysInst[0].config_json || {});
              isAutoDeact = !!conf.auto_deactivation_enabled;
            }
          }
        } catch {
          const { data: sysInst } = await supabase.from('institutions').select('config_json').eq('name', 'SYSTEM_GLOBAL_INTERNAL').limit(1);
          if (sysInst && sysInst[0]) {
            const conf = typeof sysInst[0].config_json === 'string' ? JSON.parse(sysInst[0].config_json) : (sysInst[0].config_json || {});
            isAutoDeact = !!conf.auto_deactivation_enabled;
          }
        }
        resolvedAutoDeact = isAutoDeact;
        adminPanelCache.autoDeactivationMode = isAutoDeact;
        adminPanelCache.autoDeactivationModeAt = Date.now();
        if (isMounted) setGlobalDeactivationMode(isAutoDeact);
      }

      // Automatically enforce 16th+ unpaid deactivation once per Dhaka day when Super Admin opens panel
      if (isSuperAdmin && resolvedAutoDeact && getDhakaDayOfMonth() >= 16) {
        const enforceSessionKey = `deenora_auto_deact_enforced_${getDhakaTodayDateStr()}`;
        const alreadyChecked = typeof sessionStorage !== 'undefined' && sessionStorage.getItem(enforceSessionKey) === '1';
        if (!alreadyChecked) {
          if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(enforceSessionKey, '1');
          const enforceRes = await enforceAutoDeactivation(false);
          if ((enforceRes.deactivated > 0 || enforceRes.child_deactivated > 0) && isMounted) {
            clearAdminPanelCache();
            adminPanelCache.autoDeactivationMode = true;
            adminPanelCache.autoDeactivationModeAt = Date.now();
            forceRefresh = true;
          }
        }
      }

      if (view === 'list' || view === 'institutions') {
        const mList = await fetchAllMadrasahs(forceRefresh);
        if (isMounted) {
          const nowTs = Date.now();
          adminPanelCache.madrasahs = mList;
          adminPanelCache.madrasahsAt = nowTs;
          adminPanelCache.lastFetched = nowTs;
          setMadrasahs(mList);
        }
      } else if (view === 'dashboard') {
        const [mList, gStats, histResult] = await Promise.all([
          hasFreshMadrasahs ? Promise.resolve(adminPanelCache.madrasahs!) : fetchAllMadrasahs(forceRefresh),
          hasFreshStats ? Promise.resolve(adminPanelCache.globalStats) : fetchGlobalCounts(forceRefresh),
          hasFreshSubOrAllHistory
            ? Promise.resolve({ transactions: adminPanelCache.transactionHistory!, hasMore: adminPanelCache.hasMoreHistory })
            : fetchTransactionHistory(['subscription'], { limit: 300, offset: 0 }),
          forceRefresh ? fetchDetailedReport(true) : Promise.resolve()
        ]);
        if (isMounted) {
          const nowTs = Date.now();
          const mappedRecent = (mList || []).slice(0, 5);

          adminPanelCache.madrasahs = mList;
          adminPanelCache.madrasahsAt = nowTs;
          adminPanelCache.globalStats = gStats;
          adminPanelCache.globalStatsAt = nowTs;
          adminPanelCache.recentInstitutions = mappedRecent;
          adminPanelCache.recentInstitutionsAt = nowTs;
          if (!hasFreshSubOrAllHistory) {
            adminPanelCache.transactionHistory = histResult.transactions;
            adminPanelCache.transactionHistoryAt = nowTs;
            adminPanelCache.transactionHistoryModulesKey = 'subscription';
            adminPanelCache.hasMoreHistory = histResult.hasMore;
          }
          adminPanelCache.lastFetched = nowTs;

          setMadrasahs(mList);
          setGlobalStats(gStats);
          setRecentInstitutions(mappedRecent);
          setTransactionHistory(histResult.transactions);
          setHasMoreHistory(histResult.hasMore);
        }
      } else if (view === 'approvals') {
        const [pTrans, histResult, gSettings] = await Promise.all([
          hasFreshPendingTrans ? Promise.resolve(adminPanelCache.pendingTrans!) : fetchPendingTransactions(),
          hasFreshAllHistory
            ? Promise.resolve({ transactions: adminPanelCache.transactionHistory!, hasMore: adminPanelCache.hasMoreHistory })
            : fetchTransactionHistory(undefined, { limit: 300, offset: 0 }),
          hasFreshGlobalSettings ? Promise.resolve(adminPanelCache.globalSettings!) : SMSService.getGlobalSettings()
        ]);
        if (isMounted) {
          const nowTs = Date.now();
          adminPanelCache.pendingTrans = pTrans;
          adminPanelCache.pendingTransAt = nowTs;
          adminPanelCache.transactionHistory = histResult.transactions;
          adminPanelCache.transactionHistoryAt = nowTs;
          adminPanelCache.transactionHistoryModulesKey = 'all';
          adminPanelCache.hasMoreHistory = histResult.hasMore;
          adminPanelCache.globalSettings = gSettings;
          adminPanelCache.globalSettingsAt = nowTs;
          adminPanelCache.lastFetched = nowTs;

          setPendingTrans(pTrans);
          setTransactionHistory(histResult.transactions);
          setHasMoreHistory(histResult.hasMore);
          setSystemGlobalSettings(gSettings);

          const newSmsMap = { ...smsEnabledMap };
          const newSmsTypeMap = { ...smsRatesTypeMap };
          const newSmsToCredit = { ...smsToCredit };

          pTrans.forEach(tr => {
            if (newSmsMap[tr.id] === undefined) newSmsMap[tr.id] = true;

            // Detect masking based on reve_client_id presence, metadata, or institution setting
            const isMasking = !!tr.institutions?.reve_client_id || (tr.institutions as any)?.sms_type === 'masking' || tr.metadata?.sms_type === 'masking';
            if (newSmsTypeMap[tr.id] === undefined) newSmsTypeMap[tr.id] = isMasking ? 'masking' : 'non_masking';

            if (!newSmsToCredit[tr.id] && tr.module === 'sms') {
              const currentType = newSmsTypeMap[tr.id];
              let rate = Number(tr.institutions?.sms_rate);

              if (!rate || rate <= 0) {
                if (currentType === 'masking' && gSettings.sms_provider_config?.masking_rate) {
                  rate = Number(gSettings.sms_provider_config.masking_rate);
                } else if (currentType === 'non_masking' && gSettings.sms_provider_config?.non_masking_rate) {
                  rate = Number(gSettings.sms_provider_config.non_masking_rate);
                } else {
                  rate = 0.35;
                }
              }

              newSmsToCredit[tr.id] = String(Math.ceil(tr.amount / rate));
            }
          });
          setSmsEnabledMap(newSmsMap);
          setSmsRatesTypeMap(newSmsTypeMap);
          setSmsToCredit(newSmsToCredit);
        }
      } else if (view === 'details' && selectedUser) {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          const res = await fetch('/api/admin', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${session?.access_token}`
            },
            body: JSON.stringify({ action: 'get_user_stats', id: selectedUser.id })
          });
          const result = await res.json();
          if (isMounted && result.students !== undefined) {
            setUserStats({
              students: result.students,
              classes: result.classes
            });
          }
        } catch (e) {
          console.error("Error fetching user stats in initData:", e);
        }
      }
    } catch (err) {
      console.error("AdminPanel Init Error:", err);
    } finally {
      if (isMounted && !silent) setLoading(false);
    }
    return () => { isMounted = false; };
  }, [view]);

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await initData(true, true); // silent refresh, bypass/clear cache
      if (view === 'dashboard') {
        await fetchInactiveInstitutions(true);
      }
      if (view === 'approvals' && paymentTab === 'voice') {
        await Promise.all([
          fetchPendingVoiceTemplates(true),
          fetchAdminInternetHistory(true)
        ]);
      }
      setShowRefreshPopup(true);
      setTimeout(() => setShowRefreshPopup(false), 3000);
    } catch (err) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: lang === 'bn' ? 'ডাটা রিফ্রেশ করতে সমস্যা হয়েছে।' : 'Failed to refresh system data.'
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    const isDataVersionBump = lastDataVersionRef.current !== dataVersion;
    lastDataVersionRef.current = dataVersion;
    const cleanup = initData(isDataVersionBump, isDataVersionBump);
    return () => { cleanup.then(cb => cb && cb()); };
  }, [dataVersion, view]);

  useEffect(() => {
    if (view === 'approvals' && paymentTab === 'voice') {
      fetchPendingVoiceTemplates();
      fetchAdminInternetHistory();
    }
  }, [view, paymentTab, fetchPendingVoiceTemplates, fetchAdminInternetHistory]);

  useEffect(() => {
    if (currentView === 'approvals') setView('approvals');
    else if (currentView === 'dashboard') setView('dashboard');
    else if (currentView === 'institutions') setView('institutions');
    else if (currentView === 'list') setView('list');
  }, [currentView]);

  const [expandedInstituteId, setExpandedInstituteId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [instFilterMonth, setInstFilterMonth] = useState(() => getDhakaMonthKey());
  const [instPaymentFilter, setInstPaymentFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [accountAgeFilter, setAccountAgeFilter] = useState<'all' | 'today' | 'last_3' | 'last_7' | 'last_15' | 'last_30' | 'zero_students' | 'last_3_zero' | 'custom_date'>('all');
  const [createdDateFilter, setCreatedDateFilter] = useState<string>('');

  useEffect(() => {
    setVisibleCount(30);
  }, [searchQuery, filterType, instFilterMonth, instPaymentFilter, accountAgeFilter, createdDateFilter]);

  // Bulk Communication State
  const [bulkMessage, setBulkMessage] = useState('');
  const [isSendingBulk, setIsSendingBulk] = useState(false);
  const [bulkType, setBulkType] = useState<'sms' | 'voice'>('sms');
  const [selectedMonthForReminder, setSelectedMonthForReminder] = useState(() => getDhakaMonthKey()); // YYYY-MM
  const [smsTarget, setSmsTarget] = useState<'admin' | 'students'>('admin');
  const [isSendingReminder, setIsSendingReminder] = useState(false);

  const unpaidInstitutions = useMemo(() => {
    return madrasahs.filter(m => {
      let config: any = m.config_json;
      if (typeof config === 'string') {
        try { config = JSON.parse(config); } catch (e) { config = {}; }
      }
      const paidMonths = config?.paid_months || [];
      return !paidMonths.includes(selectedMonthForReminder);
    });
  }, [madrasahs, selectedMonthForReminder]);

  const handleSendBulk = async () => {
    if (!bulkMessage.trim()) {
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: 'বার্তা লিখুন' });
      return;
    }

    const targets = madrasahs.filter(m => m.phone).map(m => m.phone as string);
    if (targets.length === 0) {
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: 'কোনো বৈধ ফোন নম্বর পাওয়া যায়নি' });
      return;
    }

    setIsSendingBulk(true);
    try {
      if (bulkType === 'sms') {
        const sendPromises = targets.map(phone => smsApi.sendDirect(phone, bulkMessage, madrasah?.id));
        await Promise.all(sendPromises);
        setStatusModal({ show: true, type: 'success', title: 'সফল', message: `${targets.length} টি প্রতিষ্ঠানে এসএমএস পাঠানো হয়েছে` });
      } else {
        setStatusModal({ show: true, type: 'success', title: 'সফল', message: 'ভয়েস কল রিকোয়েস্ট পাঠানো হয়েছে (সিস্টেম প্রসেস করবে)' });
      }
      setBulkMessage('');
    } catch (err: any) {
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message });
    } finally {
      setIsSendingBulk(false);
    }
  };

  const handleSendSpecificComm = async () => {
    if (commsModal.institutions.length === 0) return;
    
    if (commsModal.type === 'sms' && !commMessage.trim()) {
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: 'বার্তা লিখুন' });
      return;
    }
    
    if (commsModal.type === 'voice' && !selectedCommVoiceId) {
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: 'ভয়েস টেমপ্লেট নির্বাচন করুন' });
      return;
    }

    setIsSendingComm(true);
    try {
      const targets = commsModal.institutions.filter(inst => !!inst.phone);
      if (targets.length === 0) throw new Error('কোনো বৈধ ফোন নম্বর পাওয়া যায়নি');

      if (commsModal.type === 'sms') {
        let allStudents: any[] = [];
        if (smsTarget === 'students') {
          // Fetch all students for targeted institutions
          const instIds = targets.map(t => t.id);
          const { data, error: studentsError } = await supabase
            .from('students')
            .select('guardian_phone, student_name, guardian_name, class_id')
            .in('institution_id', instIds);
          
          if (studentsError) throw studentsError;
          allStudents = (data || [])
            .filter((s: any) => Boolean(s?.guardian_phone))
            .map((s: any) => ({
              phone: s.guardian_phone,
              full_name: s.student_name || '',
              father_name: s.guardian_name || '',
              class_id: s.class_id,
            }));
          
          if (allStudents.length === 0) {
            throw new Error('নির্বাচিত প্রতিষ্ঠানে কোনো শিক্ষার্থী পাওয়া যায়নি');
          }
        }

        const sendPromises = [];
        const CHUNK_SIZE = 25; // Send in chunks to avoid browser/API rate limits
        
        if (smsTarget === 'admin') {
          // Process in chunks
          for (let i = 0; i < targets.length; i += CHUNK_SIZE) {
            const chunk = targets.slice(i, i + CHUNK_SIZE);
            const chunkPromises = chunk.map(inst => {
              const personalizedMsg = commMessage.replace(/{{name}}/g, inst.name || '');
              return smsApi.sendDirect(inst.phone!, personalizedMsg, madrasah?.id);
            });
            await Promise.all(chunkPromises);
          }
        } else {
          // Chunked send to students
          for (let i = 0; i < allStudents.length; i += CHUNK_SIZE) {
            const chunk = allStudents.slice(i, i + CHUNK_SIZE);
            const chunkPromises = chunk.map(student => {
              if (student.phone) {
                const personalizedMsg = commMessage
                  .replace(/{{name}}/g, student.full_name || '')
                  .replace(/{{father}}/g, student.father_name || '');
                return smsApi.sendDirect(student.phone, personalizedMsg, madrasah?.id);
              }
              return Promise.resolve();
            });
            await Promise.all(chunkPromises);
          }
        }

        setStatusModal({ 
          show: true, 
          type: 'success', 
          title: 'সফল', 
          message: smsTarget === 'admin' 
            ? `${targets.length} টি প্রতিষ্ঠানে এসএমএস পাঠানো হয়েছে` 
            : `${allStudents.length} জন শিক্ষার্থীর কাছে এসএমএস পাঠানো হয়েছে`
        });
      } else {
        // Voice Broadcast for multiple institutions
        let voiceName = '';
        let voiceObj: any = null;
        if (selectedCommVoiceId.startsWith('inst_')) {
          const instVoiceId = selectedCommVoiceId.replace('inst_', '');
          voiceObj = instVoiceTemplates.find(v => v.id === instVoiceId);
          if (!voiceObj) throw new Error('Selected institution voice not found.');
          voiceName = voiceObj.provider_voice_name || voiceObj.title;
        } else {
          voiceObj = awajVoices.find(v => v.id.toString() === selectedCommVoiceId);
          if (!voiceObj) throw new Error('Selected system voice not found.');
          voiceName = voiceObj.provider_voice_name || voiceObj.title;
        }

        const targetPhones = [...new Set(targets.map(inst => {
          const digits = inst.phone!.replace(/[^0-9]/g, '');
          if (digits.length === 11 && digits.startsWith('01')) return digits;
          if (digits.length === 13 && digits.startsWith('880')) return digits.substring(2);
          if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
          return digits;
        }).filter(p => p.length === 11))];

        const audioUrl = voiceObj?.file_url || voiceObj?.preview_url || voiceObj?.previewUrl;

        const payload = {
          request_id: crypto.randomUUID(),
          voice: voiceName,
          voice_id: voiceObj?.id,
          voice_template_id: voiceObj?.id,
          file_url: audioUrl,
          voices: audioUrl ? [audioUrl] : undefined,
          sender: '8804445629106', // Default sender for admin
          phone_numbers: targetPhones
        };

        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        const response = await fetch('/api/awaj/broadcast', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        });

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          let errMessage = errData.error || errData.message || 'Failed to initiate voice call';
          if (errData.details) {
              errMessage += ' - ' + (typeof errData.details === 'string' ? errData.details : JSON.stringify(errData.details));
          }
          throw new Error(errMessage);
        }

        setStatusModal({ 
          show: true, 
          type: 'success', 
          title: 'সফল', 
          message: `${targets.length} টি প্রতিষ্ঠানে ভয়েস কল পাঠানো হয়েছে` 
        });
      }
      setCommsModal({ ...commsModal, show: false });
      setCommMessage('');
      setSelectedCommVoiceId('');
      setSelectedInstIds([]);
    } catch (err: any) {
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message });
    } finally {
      setIsSendingComm(false);
    }
  };

  // Sorting for Institutes Tab
  const sortedInstitutions = useMemo(() => {
    return [...madrasahs].filter(m => {
      const search = searchTerm.toLowerCase();
      const code = (m.config_json as any)?.institute_code || '';
      
      const matchesSearch = (m.name?.toLowerCase().includes(search) || 
                             m.phone?.includes(search) || 
                             code.includes(search));
                             
      if (!matchesSearch) return false;

      // Payment Filter logic
      if (instPaymentFilter !== 'all') {
        let config: any = m.config_json;
        if (typeof config === 'string') {
          try { config = JSON.parse(config); } catch (e) { config = {}; }
        }
        const paidMonths = config?.paid_months || [];
        const isPaid = paidMonths.includes(instFilterMonth);
        
        if (instPaymentFilter === 'paid' && !isPaid) return false;
        if (instPaymentFilter === 'unpaid' && isPaid) return false;
      }
      
      return true;
    }).sort((a, b) => {
      const codeA = (a.config_json as any)?.institute_code || '';
      const codeB = (b.config_json as any)?.institute_code || '';
      return codeA.localeCompare(codeB, 'en', { numeric: true });
    });
  }, [madrasahs, searchTerm, instFilterMonth, instPaymentFilter]);

  const selectedUserChildBranches = useMemo(() => {
    if (!selectedUser) return [];
    return madrasahs.filter(m => (m.config_json as any)?.parent_institution_id === selectedUser.id);
  }, [madrasahs, selectedUser]);

  // Derived Inactive Institutions Modal Lists & Live Counts
  const inactiveBasePool = useMemo(() => {
    const all = Array.isArray(inactiveReport.institutions) ? inactiveReport.institutions : [];
    return inactiveOnlyActiveAccounts ? all.filter((r) => r.is_active === true) : all;
  }, [inactiveReport.institutions, inactiveOnlyActiveAccounts]);

  const inactiveFilterCounts = useMemo(() => {
    return {
      '7d': inactiveBasePool.filter((r) => Number(r.inactive_days) >= 7).length,
      '7_14d': inactiveBasePool.filter((r) => Number(r.inactive_days) >= 7 && Number(r.inactive_days) < 15).length,
      '15_29d': inactiveBasePool.filter((r) => Number(r.inactive_days) >= 15 && Number(r.inactive_days) < 30).length,
      '30d': inactiveBasePool.filter((r) => Number(r.inactive_days) >= 30).length,
      '60d': inactiveBasePool.filter((r) => Number(r.inactive_days) >= 60).length,
      '90d': inactiveBasePool.filter((r) => Number(r.inactive_days) >= 90).length,
      never: inactiveBasePool.filter((r) => r.never_used === true).length,
    };
  }, [inactiveBasePool]);

  const filteredInactiveInstitutions = useMemo(() => {
    let list = inactiveBasePool.filter((r) => {
      const days = Number(r.inactive_days) || 0;
      switch (inactiveRangeFilter) {
        case '7d':
          return days >= 7;
        case '7_14d':
          return days >= 7 && days < 15;
        case '15_29d':
          return days >= 15 && days < 30;
        case '30d':
          return days >= 30;
        case '60d':
          return days >= 60;
        case '90d':
          return days >= 90;
        case 'never':
          return r.never_used === true;
        default:
          return days >= 7;
      }
    });

    const q = inactiveSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          String(r.name || '').toLowerCase().includes(q) ||
          String(r.institute_code || '').toLowerCase().includes(q) ||
          String(r.phone || '').toLowerCase().includes(q)
      );
    }

    return [...list].sort((a, b) => {
      const da = Number(a.inactive_days) || 0;
      const db = Number(b.inactive_days) || 0;
      return inactiveSort === 'desc' ? db - da : da - db;
    });
  }, [inactiveBasePool, inactiveRangeFilter, inactiveSearch, inactiveSort]);

  const openInactiveAlertModal = useCallback((range: InactiveRangeFilter = '7d') => {
    setInactiveRangeFilter(range);
    setShowInactiveModal(true);
    if (!adminPanelCache.inactiveReport || !isAdminCacheFresh(adminPanelCache.inactiveReportAt)) {
      fetchInactiveInstitutions(false);
    }
  }, [fetchInactiveInstitutions]);

  const applyInstitutionToDetails = useCallback(
    (
      inst: InstitutionWithStats,
      options: { resetTransientPayment?: boolean } = {}
    ) => {
      setSelectedUser(inst);
      setEditName(inst.name || '');
      setEditPhone(inst.phone || '');
      setEditEmail(inst.email || '');
      setEditAddress(inst.address || '');
      setEditSmsBalance(inst.sms_balance || 0);
      setEditBalance(inst.balance || 0);
      setEditActive(inst.is_active);
      setEditVoiceSenderId(inst.voice_sender_id || '');

      let userConfig: any = inst.config_json;
      if (typeof userConfig === 'string') {
        try {
          userConfig = JSON.parse(userConfig);
        } catch {
          userConfig = {};
        }
      }
      userConfig = typeof userConfig === 'object' && userConfig !== null ? userConfig : {};

      setEditStudentLimit(userConfig?.student_limit !== undefined ? Number(userConfig.student_limit) : 200);
      setEditBranchLimit(userConfig?.branch_limit !== undefined ? Number(userConfig.branch_limit) : 0);
      setEditSharedBranchStudentLimit(userConfig?.shared_branch_student_limit !== false);
      setEditAllowSelfPromotion(userConfig?.allow_self_promotion !== false);
      const pinValue = typeof userConfig?.user_pin === 'string' ? userConfig.user_pin : '';
      initialUserPinRef.current = pinValue.trim();
      setEditPassword(pinValue);

      const userModules = { ...(userConfig?.modules || {}) };
      delete userModules.fees;
      delete userModules.results;
      delete userModules.admit_card;
      delete userModules.seat_plan;
      delete userModules.exam_routine;
      delete userModules.sensitive;

      const isExamActive =
        userConfig?.modules?.exam ??
        userConfig?.modules?.results ??
        userConfig?.modules?.admit_card ??
        userConfig?.modules?.seat_plan ??
        userConfig?.modules?.exam_routine ??
        true;

      const hasExistingModules =
        userConfig?.modules &&
        typeof userConfig.modules === 'object' &&
        Object.keys(userConfig.modules).length > 0;

      if (hasExistingModules) {
        const { donations: _ignoredDonations, ...cleanUserModules } = userModules;
        setEditModules({
          attendance: cleanUserModules.attendance ?? false,
          exam: cleanUserModules.exam ?? isExamActive,
          accounting: cleanUserModules.accounting ?? false,
          library: cleanUserModules.library ?? false,
          voice_broadcast: cleanUserModules.voice_broadcast ?? false,
          sms: cleanUserModules.sms ?? false,
          messages: cleanUserModules.messages ?? false,
          class_routine: cleanUserModules.class_routine ?? false,
          certificates: cleanUserModules.certificates ?? false,
          id_cards: cleanUserModules.id_cards ?? false,
          student_photo: cleanUserModules.student_photo ?? false,
          parent_portal: cleanUserModules.parent_portal ?? false,
          backup_restore: cleanUserModules.backup_restore ?? false,
          biometric_device_sync: cleanUserModules.biometric_device_sync ?? false,
          qr_attendance: cleanUserModules.qr_attendance ?? false,
          live_chat: cleanUserModules.live_chat ?? false,
          internet_voice_call: cleanUserModules.internet_voice_call ?? false,
          question_bank: cleanUserModules.question_bank ?? false,
          hifz_tracker: cleanUserModules.hifz_tracker ?? false,
          hostel_management: cleanUserModules.hostel_management ?? false,
          public_website: cleanUserModules.public_website ?? false,
          ai_voice_autopilot: cleanUserModules.ai_voice_autopilot ?? false,
          ...cleanUserModules,
          academic_year_promotion: cleanUserModules.academic_year_promotion ?? true,
        });
      } else {
        setEditModules({
          attendance: true,
          exam: isExamActive,
          accounting: true,
          library: false,
          academic_year_promotion: true,
          voice_broadcast: true,
          sms: true,
          messages: false,
          class_routine: false,
          certificates: true,
          id_cards: false,
          student_photo: false,
          parent_portal: false,
          backup_restore: false,
          biometric_device_sync: false,
          qr_attendance: false,
          live_chat: false,
          internet_voice_call: false,
          question_bank: false,
          hifz_tracker: false,
          hostel_management: false,
          public_website: false,
          ai_voice_autopilot: false,
        });
      }

      const createdAtDate = new Date(inst.created_at);
      const oneYearLater = new Date(createdAtDate);
      oneYearLater.setFullYear(oneYearLater.getFullYear() + 1);
      const defaultEndDate = !isNaN(oneYearLater.getTime())
        ? oneYearLater.toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0];

      const rawSubEnd = inst.subscription_end ? String(inst.subscription_end).split('T')[0] : '';
      setEditSubscriptionEnd(rawSubEnd || defaultEndDate);
      setEditSubscriptionType(userConfig?.subscription_type || 'monthly');
      setEditStatus(inst.status || 'active');
      setEditResultEngine(userConfig?.result_engine || 'school');
      setEditResultSystem(userConfig?.result_system || 'grading');
      setEditFeeStructure(userConfig?.fee_structure || 'monthly');
      setEditInstitutionType(inst.institution_type || 'madrasah');
      setEditAllowedQbBoards(
        Array.isArray(userConfig?.allowed_qb_boards) ? userConfig.allowed_qb_boards : []
      );
      setEditFeeEngine(userConfig?.fee_engine || 'school');
      setEditAccountingMode(userConfig?.accounting_mode || 'school_system');
      setEditReveApiKey(inst.reve_api_key || '');
      setEditReveSecretKey(inst.reve_secret_key || '');
      setEditReveClientId(inst.reve_client_id || '');
      setEditInstituteCode(userConfig?.institute_code || '');
      setEditPublicSlug(userConfig?.public_site?.slug || '');
      setEditSmsRate(inst.sms_rate || 0.50);
      setEditVoiceRate(inst.voice_rate !== undefined && inst.voice_rate !== null ? inst.voice_rate : 0.45);
      setEditPaidMonths(Array.isArray(userConfig?.paid_months) ? userConfig.paid_months : []);
      setEditPackageRate(userConfig?.package_rate || 0);
      setEditPackageName(userConfig?.package_name || '');
      setEditSubscriptionNote(userConfig?.subscription_note || '');
      setEditCustomSubscriptionFee(inst.custom_subscription_fee || '');
      setEditDueAmount(userConfig?.due_amount || 0);
      const resolvedBilling = resolveSubscriptionBillingState({
        configJson: userConfig,
        customSubscriptionFee: inst.custom_subscription_fee,
      });
      setEditRateMode(resolvedBilling.rateMode);
      setEditFixedBaseRate(resolvedBilling.fixedBaseRate !== null ? resolvedBilling.fixedBaseRate : '');
      setEditRecurringDiscount(resolvedBilling.recurringDiscount);
      setEditAddonPrices(resolvedBilling.addonPrices);
      setEditMarketerId(userConfig?.marketer_id || '');
      setEditMarketerCommissionRate(
        userConfig?.marketer_commission_rate !== undefined && userConfig?.marketer_commission_rate !== null
          ? Number(userConfig.marketer_commission_rate)
          : ''
      );

      setUserStats({
        students: (inst as any).student_count || 0,
        classes: (inst as any).class_count || 0
      });

      if (options.resetTransientPayment) {
        setCopiedPublicSlug(false);
        setEditDiscount(0);
        setOverrideTotal('');
        setSelectedMonthsForPayment([]);
      }
    },
    []
  );

  // Manage details view with instant optimistic fill + fresh server fetch
  const handleUserClick = async (
    user: InstitutionWithStats,
    initialTab: 'institution' | 'api' | 'permissions' | 'subscription' | 'history' | 'support' = 'institution'
  ) => {
    const requestTargetId = user.id;
    activeDetailsRequestIdRef.current = requestTargetId;
    setIsLoadingUserDetails(true);

    setDetailsTab(initialTab);
    applyInstitutionToDetails(user, { resetTransientPayment: true });

    // Refresh packages and marketers to ensure they match Super Admin settings
    fetchPackages();
    fetchMarketersList();

    setView('details');
    fetchPaymentHistory(user.id);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;

      const detailsRes = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ action: 'get_institution_details', id: user.id })
      });

      if (detailsRes.ok) {
        const detailsJson = await detailsRes.json();
        if (detailsJson?.institution && activeDetailsRequestIdRef.current === requestTargetId) {
          const freshInst = detailsJson.institution as InstitutionWithStats;
          applyInstitutionToDetails(freshInst, { resetTransientPayment: false });
          setMadrasahs((prev) =>
            prev.map((m) => (m.id === freshInst.id ? { ...m, ...freshInst } : m))
          );
          return;
        }
      }

      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ action: 'get_user_stats', id: user.id })
      });
      if (res.ok && activeDetailsRequestIdRef.current === requestTargetId) {
        const result = await res.json();
        if (result.students !== undefined) {
          setUserStats({
            students: result.students,
            classes: result.classes
          });
        }
      }
    } catch (e) {
      console.error("Error fetching institution details:", e);
    } finally {
      if (activeDetailsRequestIdRef.current === requestTargetId) {
        setIsLoadingUserDetails(false);
      }
    }
  };

  // Save changes to institution profile cleanly via /api/admin
  const handleUserUpdate = async () => {
    if (!selectedUser || isLoadingUserDetails || !canSaveCurrentTab()) return;
    setIsUpdatingUser(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const authHeaders = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session?.access_token}`
      };

      // Fetch latest config_json via verified /api/admin endpoint (never direct browser table select)
      let latestConfig: any = {};
      try {
        latestConfig = typeof selectedUser.config_json === 'string'
          ? JSON.parse(selectedUser.config_json)
          : (selectedUser.config_json || {});
      } catch {
        latestConfig = {};
      }
      latestConfig = typeof latestConfig === 'object' && latestConfig !== null ? { ...latestConfig } : {};

      try {
        const freshRes = await fetch('/api/admin', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ action: 'get_institution_details', id: selectedUser.id })
        });
        if (freshRes.ok) {
          const freshJson = await freshRes.json();
          if (freshJson?.institution?.config_json) {
            const parsedFresh = typeof freshJson.institution.config_json === 'string'
              ? JSON.parse(freshJson.institution.config_json)
              : freshJson.institution.config_json;
            if (parsedFresh && typeof parsedFresh === 'object') {
              latestConfig = { ...parsedFresh };
            }
          }
        }
      } catch {
        // Fallback to selectedUser config_json; server update_institution also merges safely
      }

      if (!selectedUser.is_active && editActive) {
        latestConfig.manual_activation_month = getDhakaMonthKey();
      }

      const syncedModules = buildSyncedModules(editModules);

      // Sanitize & validate Custom Public URL Slug uniqueness before saving
      const cleanPublicSlug = editPublicSlug
        .trim()
        .toLowerCase()
        .replace(/[\s._/]+/g, '-')
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '');

      if (cleanPublicSlug) {
        const parseSafeCfg = (raw: any) => {
          if (!raw) return {};
          if (typeof raw === 'string') {
            try { return JSON.parse(raw) || {}; } catch { return {}; }
          }
          return typeof raw === 'object' ? raw : {};
        };

        const selectedParentId = String(latestConfig?.parent_institution_id || '').trim();
        const selectedFamilyRootId = selectedParentId || String(selectedUser.id);

        const hasSlugConflict = madrasahs.some((inst: any) => {
          if (inst.id === selectedUser.id) return false;
          const cfg = parseSafeCfg(inst.config_json);
          const otherParentId = String(cfg?.parent_institution_id || '').trim();
          const otherFamilyRootId = otherParentId || String(inst.id);
          if (otherFamilyRootId === selectedFamilyRootId) return false;
          const otherSlug = String(cfg?.public_site?.slug || '').trim().toLowerCase();
          const otherCode = String(inst.institute_code || cfg?.institute_code || '').trim().toLowerCase();
          return otherSlug === cleanPublicSlug || otherCode === cleanPublicSlug;
        });

        if (hasSlugConflict) {
          setStatusModal({
            show: true,
            type: 'error',
            title: 'ডুপ্লিকেট লিংক',
            message: 'এই নামটি ইতিমধ্যেই অন্য প্রতিষ্ঠানের জন্য ব্যবহৃত হয়েছে',
          });
          setIsUpdatingUser(false);
          return;
        }
      }

      const nextPublicSite: Record<string, any> = {
        ...(latestConfig?.public_site && typeof latestConfig.public_site === 'object'
          ? latestConfig.public_site
          : {}),
        slug: cleanPublicSlug || '',
      };

      const selectedMarketerObj = marketersList.find(m => m.id === editMarketerId);
      const trimmedPassword = editPassword.trim();
      const passwordWasModified =
        Boolean(trimmedPassword) && trimmedPassword !== initialUserPinRef.current;

      if (passwordWasModified && trimmedPassword.length < 4) {
        setStatusModal({
          show: true,
          type: 'error',
          title: 'অবৈধ পিন / পাসওয়ার্ড',
          message: 'ইউজার পিন কমপক্ষে ৪ অক্ষরের হতে হবে।',
        });
        setIsUpdatingUser(false);
        return;
      }

      const nextBillingConfig = buildSubscriptionBillingConfigPayload({
        rateMode: editRateMode,
        fixedBaseRate: editFixedBaseRate,
        recurringDiscount: editRecurringDiscount,
        addonPrices: editAddonPrices,
      });
      const billingSummaryForSave = calculateSubscriptionBilling({
        studentCount: userStats.students,
        packageRate: editPackageRate,
        customSubscriptionFee: editCustomSubscriptionFee,
        configJson: latestConfig,
        modulesOverride: syncedModules,
        billingConfigOverride: nextBillingConfig,
      });

      const nextConfigPayload: Record<string, any> = {
        ...latestConfig,
        modules: syncedModules,
        subscription_billing: nextBillingConfig,
        public_site: nextPublicSite,
        result_engine: editResultEngine,
        result_system: editResultSystem,
        fee_structure: editFeeStructure,
        subscription_type: editSubscriptionType,
        fee_engine: editFeeEngine,
        accounting_mode: editAccountingMode,
        paid_months: editPaidMonths,
        package_rate: editPackageRate,
        package_name: editPackageName,
        subscription_note: editSubscriptionNote,
        due_amount: editDueAmount,
        student_limit: editStudentLimit,
        branch_limit: editBranchLimit,
        shared_branch_student_limit: editSharedBranchStudentLimit,
        allow_self_promotion: editAllowSelfPromotion,
        allowed_qb_boards: editAllowedQbBoards,
        institute_code: editInstituteCode.trim(),
        marketer_id: editMarketerId || null,
        marketer_name: editMarketerId ? (selectedMarketerObj?.full_name || latestConfig?.marketer_name || '') : null,
        marketer_commission_rate: editMarketerId && editMarketerCommissionRate !== '' ? Number(editMarketerCommissionRate) : null
      };

      if (trimmedPassword) {
        nextConfigPayload.user_pin = trimmedPassword;
      } else if (latestConfig?.user_pin) {
        nextConfigPayload.user_pin = latestConfig.user_pin;
      } else {
        delete nextConfigPayload.user_pin;
      }

      setEditCustomSubscriptionFee(billingSummaryForSave.syncedCustomFeeValue ?? '');

      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'update_institution',
          id: selectedUser.id,
          name: editName.trim(),
          phone: editPhone.trim(),
          email: editEmail.trim() || null,
          address: editAddress.trim() || null,
          is_active: editActive,
          sms_balance: Math.floor(Number(editSmsBalance) || 0),
          balance: Number(editBalance) || 0,
          voice_sender_id: editVoiceSenderId.trim() || null,
          institution_type: editInstitutionType,
          subscription_end: editSubscriptionEnd || null,
          status: editStatus,
          reve_api_key: editReveApiKey.trim() || null,
          reve_secret_key: editReveSecretKey.trim() || null,
          reve_client_id: editReveClientId.trim() || null,
          sms_rate: Number(editSmsRate) || 0.50,
          voice_rate: Number(editVoiceRate) !== undefined && !isNaN(Number(editVoiceRate)) ? Number(editVoiceRate) : 0.45,
          custom_subscription_fee: billingSummaryForSave.syncedCustomFeeValue,
          institute_code: editInstituteCode.trim(),
          config_json: nextConfigPayload
        })
      });

      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || 'Update failed');

      const data = result.data ? [result.data] : [];
      if (!data || data.length === 0) throw new Error('Update failed: No rows updated. Check permissions or if the institution exists.');

      // Update auth password via verified /api/admin endpoint whenever entered/changed (>= 4 chars with allow_short_pin)
      let syncedPinValue: string | null = null;
      if (passwordWasModified && trimmedPassword.length >= 4) {
        const pwRes = await fetch('/api/admin', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            action: 'reset_institution_password',
            institution_id: selectedUser.id,
            new_password: trimmedPassword,
            allow_short_pin: true,
          })
        });
        const pwJson = await pwRes.json().catch(() => ({}));
        if (!pwRes.ok || pwJson?.error) {
          throw new Error(pwJson?.error || 'প্রোফাইল সংরক্ষিত হয়েছে, তবে পাসওয়ার্ড রিসেট করা যায়নি।');
        }
        syncedPinValue = typeof pwJson?.user_pin === 'string' && pwJson.user_pin.trim()
          ? pwJson.user_pin.trim()
          : trimmedPassword;
        handleSyncPasswordAcrossTabs(syncedPinValue);
      }

      clearAdminPanelCache();
      if (result.data) {
        const updatedInst = result.data as InstitutionWithStats;
        setSelectedUser((prev) =>
          prev
            ? {
                ...prev,
                ...updatedInst,
                student_count: prev.student_count,
                class_count: prev.class_count,
                teacher_count: prev.teacher_count,
                sms_balance: prev.sms_balance,
                balance: prev.balance,
              }
            : prev
        );
        setMadrasahs((prev) =>
          prev.map((m) =>
            m.id === updatedInst.id
              ? {
                  ...m,
                  ...updatedInst,
                  student_count: m.student_count,
                  class_count: m.class_count,
                  teacher_count: m.teacher_count,
                }
              : m
          )
        );
      }

      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: passwordWasModified
          ? 'মাদরাসা প্রোফাইল ও লগইন পাসওয়ার্ড সফলভাবে আপডেট হয়েছে।'
          : 'মাদরাসা প্রোফাইল আপডেট হয়েছে।'
      });

      // Invalidate cache for this institution
      if (selectedUser?.id) {
        requestManager.invalidate(`institution:${selectedUser.id}`);
      }

      setEditPassword('');
      await initData(true, true);
      if (onProfileUpdate) onProfileUpdate();
      setView('list');
    } catch (err: any) {
      let message = err.message;
      if (message.includes("Could not find the 'email' column")) {
        message = "Database schema mismatch: 'email' column is missing in 'institutions' table. Please run the SQL migration script in Supabase SQL Editor: \n\nALTER TABLE public.institutions ADD COLUMN IF NOT EXISTS email TEXT;\nNOTIFY pgrst, 'reload config';";
      } else if (message.includes("Could not find the 'reve_client_id' column")) {
        message = "Database schema mismatch: 'reve_client_id' column is missing in 'institutions' table. Please run the SQL migration script in Supabase SQL Editor: \n\nALTER TABLE public.institutions ADD COLUMN IF NOT EXISTS reve_client_id TEXT;\nNOTIFY pgrst, 'reload config';";
      }
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: message });
    } finally {
      setIsUpdatingUser(false);
    }
  };

  const handleSyncPasswordAcrossTabs = (newPin: string) => {
    const cleanPin = String(newPin || '').trim();
    initialUserPinRef.current = cleanPin;
    setEditPassword(cleanPin);
    const applyPinToConfig = (rawCfg: any) => {
      let parsed: Record<string, any> = {};
      if (rawCfg && typeof rawCfg === 'object' && !Array.isArray(rawCfg)) {
        parsed = { ...rawCfg };
      } else if (typeof rawCfg === 'string') {
        try {
          const tmp = JSON.parse(rawCfg);
          if (tmp && typeof tmp === 'object' && !Array.isArray(tmp)) parsed = { ...tmp };
        } catch {
          parsed = {};
        }
      }
      return { ...parsed, user_pin: cleanPin };
    };
    setSelectedUser((prev) =>
      prev ? { ...prev, config_json: applyPinToConfig(prev.config_json) as any } : prev
    );
    if (selectedUser?.id) {
      const targetId = selectedUser.id;
      setMadrasahs((prev) =>
        prev.map((m) =>
          m.id === targetId ? { ...m, config_json: applyPinToConfig(m.config_json) as any } : m
        )
      );
    }
  };

  const handleInlinePasswordUpdate = async () => {
    if (!selectedUser?.id) return;
    if (!(canWrite('institution_info') || canWrite('api_security'))) return;
    const trimmed = editPassword.trim();
    if (trimmed.length < 4) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'অবৈধ পিন / পাসওয়ার্ড',
        message: 'ইউজার পিন কমপক্ষে ৪ অক্ষরের হতে হবে।',
      });
      return;
    }
    setIsUpdatingPasswordInline(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('লগইন সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় লগইন করুন।');
      }

      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: 'reset_institution_password',
          institution_id: selectedUser.id,
          new_password: trimmed,
          allow_short_pin: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.error) {
        throw new Error(json?.error || 'পাসওয়ার্ড আপডেট করা যায়নি।');
      }
      const updatedPin = typeof json?.user_pin === 'string' && json.user_pin.trim()
        ? json.user_pin.trim()
        : trimmed;
      handleSyncPasswordAcrossTabs(updatedPin);
      clearAdminPanelCache();
      requestManager.invalidate(`institution:${selectedUser.id}`);
      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: `পাসওয়ার্ড/পিন সফলভাবে আপডেট হয়েছে${json?.email ? ` (${json.email})` : ''}।`,
      });
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err?.message || 'পিন / পাসওয়ার্ড আপডেট করা যায়নি।',
      });
    } finally {
      setIsUpdatingPasswordInline(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!selectedUser) return;
    
    setShowConfirm({
      show: true,
      title: "প্রতিষ্ঠান ডিলিট নিশ্চিত করুন",
      message: `আপনি কি নিশ্চিত যে "${selectedUser.name}" প্রতিষ্ঠানটি চিরতরে ডিলিট করতে চান? এটি আর ফিরিয়ে আনা যাবে না এবং এর সকল ডাটা মুছে যাবে।`,
      onConfirm: async () => {
        setIsDeletingUser(true);
        try {
          const { data: success, error } = await supabase.rpc(
            "delete_user_by_admin",
            {
              p_user_id: selectedUser.id,
            },
          );

          if (error) throw error;
          if (!success) throw new Error("User deletion failed via RPC");

          setStatusModal({
            show: true,
            type: "success",
            title: "সফল",
            message: "প্রতিষ্ঠানটি সফলভাবে ডিলিট হয়েছে",
          });
          clearAdminPanelCache();
          setView('list');
          setSelectedUser(null);
          initData(false, true);
        } catch (err: any) {
          console.error("Error removing institution:", err);
          setStatusModal({
            show: true,
            type: "error",
            title: "ত্রুটি",
            message: "প্রতিষ্ঠান ডিলিট করতে সমস্যা হয়েছে",
          });
        } finally {
          setIsDeletingUser(false);
        }
      },
    });
  };

  const approveTransaction = async (tr: Transaction) => {
    const isVoice = (tr.description || '').toLowerCase().includes('voice') || tr.module === 'voice';
    const isSubscription = tr.module === 'subscription';
    const sms = Math.ceil(Number(smsToCredit[tr.id]) || 0);
    
    // Check for corrected amount
    const finalAmount = correctionAmounts[tr.id] ? Number(correctionAmounts[tr.id]) : Number(tr.amount);

    if (!isVoice && !isSubscription && (!sms || sms <= 0)) {
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: 'সঠিক SMS সংখ্যা লিখুন' });
      return;
    }
    
    setApprovingIds(prev => new Set(prev).add(tr.id));
    try {
      const { data: { session } } = await supabase.auth.getSession();
      
        const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'approve_transaction',
          id: tr.id,
          status: 'approved',
          amount: isSubscription || isVoice ? finalAmount : Number(tr.amount),
          sms_count: isSubscription || isVoice ? 0 : sms,
          institution_id: tr.institution_id,
          module: isSubscription ? 'subscription' : (isVoice ? 'voice' : 'sms'),
          metadata: tr.metadata
        })
      });

      const result = await res.json();
      if (result.error) throw new Error(result.error);

      // SMS Notification
      // ৩. লোকাল স্টেট আপডেট করা (সফল হলে সাথে সাথে লিস্ট থেকে সরিয়ে দেয়া)
      setPendingTrans(prev => prev.filter(p => p.id !== tr.id));
      clearAdminPanelCache();
      setStatusModal({ show: true, type: 'success', title: 'সফল', message: 'পেমেন্ট রিকোয়েস্ট অনুমোদন করা হয়েছে' });
      initData(true, true);
    } catch (err: any) {
      console.error('Error approving transaction:', err);
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message });
    } finally {
      setApprovingIds(prev => {
        const next = new Set(prev);
        next.delete(tr.id);
        return next;
      });
    }
  };

  const rejectTransaction = async () => {
    if (!rejectConfirm) return;
    setIsRejecting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      
        const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'approve_transaction',
          id: rejectConfirm.id,
          status: 'rejected'
        })
      });

      const result = await res.json();
      if (result.error) throw new Error(result.error);
      
      const userPhone = rejectConfirm.institutions?.phone || rejectConfirm.sender_phone;
      if (userPhone) {
        const msg = `Assalamu Alaikum, Sorry, your payment request of (${rejectConfirm.amount}tk) has been rejected. Please contact for details. Thank you.`;
        smsApi.sendDirect(userPhone, msg, madrasah?.id).catch(err => console.error("SMS Send Error:", err));
      }

      setPendingTrans(prev => prev.filter(p => p.id !== rejectConfirm.id));
      setRejectConfirm(null);
      clearAdminPanelCache();
      setStatusModal({ show: true, type: 'success', title: 'বাতিল', message: 'পেমেন্ট রিকোয়েস্ট বাতিল করা হয়েছে' });
      initData(true, true);
    } catch (err: any) {
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message });
    } finally {
      setIsRejecting(false);
    }
  };

  

  
  const handleApplyVoiceRateToAllUsers = async () => {
    try {
      const { error: sysErr } = await supabase
        .from('system_settings')
        .update({ voice_rate: 0.45 })
        .eq('id', '00000000-0000-0000-0000-000000000001');
      if (sysErr) console.error('Sys error:', sysErr);

      const { error: instErr } = await supabase
        .from('institutions')
        .update({ voice_rate: 0.45 })
        .neq('id', '00000000-0000-0000-0000-000000000000');
      if (instErr) throw instErr;

      setEditVoiceRate(0.45);
      clearAdminPanelCache();
      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: 'সকল ইউজার এবং গ্লোবাল সিস্টেমে ভয়েস কল রেট ০.৪৫ টাকা সেট করা হয়েছে।'
      });
      initData(true, true);
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ত্রুটি',
        message: err.message || 'ভয়েস রেট আপডেট করতে সমস্যা হয়েছে।'
      });
    }
  };

  const bulkDeleteTransactions = async () => {
    if (!bulkDeleteTab) return;
    setIsBulkDeleting(true);
    try {
      const idsToDelete = pendingTrans.filter(tr => filterTransactionByTab(tr, bulkDeleteTab as 'sms' | 'voice' | 'subscription')).map(tr => tr.id);
      if (idsToDelete.length === 0) {
         setBulkDeleteTab(null);
         return;
      }
      const { error } = await supabase.from('transactions').delete().in('id', idsToDelete);
      if (error) throw error;
      
      setPendingTrans(prev => prev.filter(p => !idsToDelete.includes(p.id)));
      setBulkDeleteTab(null);
      clearAdminPanelCache();
      setStatusModal({ show: true, type: 'success', title: 'সফল', message: 'সকল পেন্ডিং পেমেন্ট মুছে ফেলা হয়েছে (কোনো SMS পাঠানো হয়নি)।' });
      initData(true, true);
    } catch (err: any) {
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message });
    } finally {
      setIsBulkDeleting(false);
    }
  };



  const toggleSmsForRequest = (id: string) => {
    setSmsEnabledMap(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const [isSyncingSheet, setIsSyncingSheet] = useState(false);

  const handleSyncToSheet = async () => {
    setIsSyncingSheet(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      
      const response = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'sync_all_to_sheet'
        })
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Failed to sync with Google Sheet');
      }
      
      setStatusModal({ show: true, type: 'success', title: 'সফল', message: `মোট ${result.count || 0} টি প্রতিষ্ঠানের ডাটা গুগল শিটে পাঠানো হয়েছে।` });
    } catch (err: any) {
      console.error("Sync Error:", err);
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message });
    } finally {
      setIsSyncingSheet(false);
    }
  };

  const activateRoutineForAll = async () => {
    if (!confirm('Are you sure you want to activate Class Routine for ALL institutions?')) return;
    setIsRefreshing(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'activate_module_for_all',
          module_name: 'class_routine'
        })
      });
  
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to activate module');
      
      setStatusModal({ 
        show: true, 
        type: 'success', 
        title: 'সফল', 
        message: `সবার জন্য ক্লাস রুটিন মডিউল অ্যাক্টিভ করা হয়েছে। (আপডেট করা হয়েছে: ${result.updated} টি প্রতিষ্ঠান)` 
      });
      initData(true, true);
    } catch (err: any) {
       setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message });
    } finally {
       setIsRefreshing(false);
    }
  };

  const handleCreateInstitution = async () => {
    setCreateInstError(null);
    if (!newInstName.trim() || !newInstPhone.trim() || !newInstEmail.trim() || !newInstPassword.trim()) {
      const msg = 'নাম, ফোন, ইমেইল এবং পাসওয়ার্ড আবশ্যক';
      setCreateInstError(msg);
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: msg });
      return;
    }
    
    setIsCreatingInst(true);
    try {
      // Use the Admin API for reliable user creation without affecting current session
      const { data: { session } } = await supabase.auth.getSession();
      const selectedMarketer = marketersList.find(m => m.id === newInstMarketerId);
      
      const response = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'create_institution',
          name: newInstName.trim(),
          phone: newInstPhone.trim(),
          email: newInstEmail.trim(),
          password: newInstPassword.trim(),
          institution_type: newInstType,
          marketer_id: newInstMarketerId || undefined,
          marketer_name: selectedMarketer?.full_name || undefined,
          marketer_commission_rate: newInstMarketerId && newInstMarketerCommissionRate !== '' ? Number(newInstMarketerCommissionRate) : undefined
        })
      });

      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        const errMsg =
          result?.error ||
          (response.status === 409
            ? 'এই ইমেইল বা ফোন নম্বর দিয়ে ইতিমধ্যেই একটি প্রতিষ্ঠান রয়েছে। নতুন অ্যাকাউন্ট তৈরি করা যাবে না।'
            : 'প্রতিষ্ঠান তৈরি করা যায়নি।');
        throw new Error(errMsg);
      }
      
      setCreateInstError(null);
      setStatusModal({ show: true, type: 'success', title: 'সফল', message: 'নতুন প্রতিষ্ঠান এবং ইউজার তৈরি করা হয়েছে।' });
      setShowCreateModal(false);
      setNewInstName('');
      setNewInstPhone('');
      setNewInstEmail('');
      setNewInstPassword('');
      setNewInstMarketerId('');
      setNewInstMarketerCommissionRate('');
      initData(true, true);
    } catch (err: any) {
      console.error("Create Error:", err);
      const errMsg = err?.message || 'প্রতিষ্ঠান তৈরি করা যায়নি।';
      setCreateInstError(errMsg);
      setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: errMsg });
    } finally {
      setIsCreatingInst(false);
    }
  };

  const getAccountAgeDays = (createdAt?: string): number | null => {
    if (!createdAt) return null;
    const createdTime = new Date(createdAt).getTime();
    if (isNaN(createdTime)) return null;
    const diffMs = Date.now() - createdTime;
    return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
  };

  const filtered = useMemo(() => madrasahs.filter(m => {
    const query = (searchQuery || '').toLowerCase();
    const config = m.config_json as any || {};
    const matchesSearch = 
      (m.name || '').toLowerCase().includes(query) || 
      (m.phone || '').toLowerCase().includes(query) || 
      (config?.institute_code || '').toLowerCase().includes(query);
    const matchesType = filterType === 'all' || 
                        (filterType === '200plus' ? (m.student_count || 0) >= 200 : (m.institution_type || 'madrasah') === filterType);
    
    let matchesPayment = true;
    if (instPaymentFilter !== 'all') {
      const paidMonths = config.paid_months || [];
      const isPaid = paidMonths.includes(instFilterMonth);
      if (instPaymentFilter === 'paid' && !isPaid) matchesPayment = false;
      if (instPaymentFilter === 'unpaid' && isPaid) matchesPayment = false;
    }

    let matchesAgeOrDate = true;
    const diffDays = getAccountAgeDays(m.created_at);
    const stCount = Number(m.student_count || 0);

    if (accountAgeFilter !== 'all') {
      if (accountAgeFilter === 'today') {
        matchesAgeOrDate = diffDays !== null && diffDays === 0;
      } else if (accountAgeFilter === 'last_3') {
        matchesAgeOrDate = diffDays !== null && diffDays <= 3;
      } else if (accountAgeFilter === 'last_7') {
        matchesAgeOrDate = diffDays !== null && diffDays <= 7;
      } else if (accountAgeFilter === 'last_15') {
        matchesAgeOrDate = diffDays !== null && diffDays <= 15;
      } else if (accountAgeFilter === 'last_30') {
        matchesAgeOrDate = diffDays !== null && diffDays <= 30;
      } else if (accountAgeFilter === 'zero_students') {
        matchesAgeOrDate = stCount === 0;
      } else if (accountAgeFilter === 'last_3_zero') {
        matchesAgeOrDate = diffDays !== null && diffDays <= 3 && stCount === 0;
      } else if (accountAgeFilter === 'custom_date' && createdDateFilter) {
        if (!m.created_at) {
          matchesAgeOrDate = false;
        } else {
          const createdDateStr = new Date(m.created_at).toISOString().slice(0, 10);
          matchesAgeOrDate = createdDateStr >= createdDateFilter;
        }
      }
    }

    if (createdDateFilter && accountAgeFilter !== 'custom_date') {
      if (!m.created_at) {
        matchesAgeOrDate = false;
      } else {
        const createdDateStr = new Date(m.created_at).toISOString().slice(0, 10);
        matchesAgeOrDate = matchesAgeOrDate && createdDateStr >= createdDateFilter;
      }
    }

    return matchesSearch && matchesType && matchesPayment && matchesAgeOrDate;
  }), [madrasahs, searchQuery, filterType, instFilterMonth, instPaymentFilter, accountAgeFilter, createdDateFilter]);

  return (
    <div className={`min-h-screen pb-24 animate-in fade-in relative overflow-x-hidden ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
      {loading ? (
        <div className="flex flex-col items-center justify-center min-h-[60vh] text-slate-400">
          <Loader2 className="animate-spin mb-4 text-blue-500" size={40} />
          <p className="text-[10px] font-black uppercase tracking-[0.2em] opacity-60">System Initializing...</p>
        </div>
      ) : (
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-3 sm:pt-4">
          {view === 'dashboard' && (
            <div className="space-y-4 sm:space-y-6 md:space-y-8 animate-in slide-in-from-bottom-5 duration-500 pb-10">
              <div className="flex items-center justify-between gap-3">
                 <div className="min-w-0">
                    <h1 className={`text-xl sm:text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto tracking-tight truncate`}>সিস্টেম ড্যাশবোর্ড</h1>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5 sm:mt-1 truncate">Real-time System Overview</p>
                 </div>
                 <button onClick={handleRefresh} disabled={isRefreshing} className={`w-10 h-10 md:w-12 md:h-12 shrink-0 flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-white text-blue-600 border-slate-200'} rounded-xl md:rounded-2xl active:scale-95 transition-all border shadow-sm disabled:opacity-50`}>
                    <RefreshCw size={18} className={isRefreshing ? 'animate-spin' : ''} />
                 </button>
              </div>

              {/* Core System-wide Entity Metrics (All At Top) */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3.5 md:gap-4">
                {/* Portals count */}
                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-sm'} p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border flex items-center gap-2.5 sm:gap-3.5 md:gap-4 min-w-0 group hover:border-blue-500/30 transition-all duration-300`}>
                   <div className={`w-9 h-9 sm:w-11 sm:h-11 md:w-12 md:h-12 ${madrasah?.theme === 'dark' ? 'bg-blue-900/30 text-blue-400' : 'bg-blue-50 text-blue-500'} rounded-xl md:rounded-2xl flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform`}>
                     <Building2 size={18} />
                   </div>
                   <div className="min-w-0 flex-1">
                     <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest mb-0.5 truncate">Portals</p>
                     <h4 className={`text-xl sm:text-2xl md:text-2xl font-black truncate tabular-nums ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{globalStats.totalInstitutions.toLocaleString('bn-BD')}</h4>
                   </div>
                </div>

                {/* Active count */}
                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-sm'} p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border flex items-center gap-2.5 sm:gap-3.5 md:gap-4 min-w-0 group hover:border-emerald-500/30 transition-all duration-300`}>
                   <div className={`w-9 h-9 sm:w-11 sm:h-11 md:w-12 md:h-12 ${madrasah?.theme === 'dark' ? 'bg-emerald-900/30 text-emerald-400' : 'bg-emerald-50 text-emerald-500'} rounded-xl md:rounded-2xl flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform`}>
                     <Activity size={18} />
                   </div>
                   <div className="min-w-0 flex-1">
                     <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest mb-0.5 truncate">Active</p>
                     <h4 className={`text-xl sm:text-2xl md:text-2xl font-black truncate tabular-nums ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{globalStats.activeInstitutions.toLocaleString('bn-BD')}</h4>
                   </div>
                </div>

                {/* Total System Students */}
                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-sm'} p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border flex items-center gap-2.5 sm:gap-3.5 md:gap-4 min-w-0 group hover:border-blue-500/30 transition-all duration-300`}>
                   <div className={`w-9 h-9 sm:w-11 sm:h-11 md:w-12 md:h-12 ${madrasah?.theme === 'dark' ? 'bg-purple-900/30 text-purple-400' : 'bg-purple-50 text-purple-500'} rounded-xl md:rounded-2xl flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform`}>
                     <GraduationCap size={18} />
                   </div>
                   <div className="min-w-0 flex-1">
                     <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest mb-0.5 truncate">Students</p>
                     <h4 className={`text-xl sm:text-2xl md:text-2xl font-black truncate tabular-nums ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{globalStats.totalStudents.toLocaleString('bn-BD')}</h4>
                   </div>
                </div>

                {/* Total Classrooms */}
                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-sm'} p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border flex items-center gap-2.5 sm:gap-3.5 md:gap-4 min-w-0 group hover:border-orange-500/30 transition-all duration-300`}>
                   <div className={`w-9 h-9 sm:w-11 sm:h-11 md:w-12 md:h-12 ${madrasah?.theme === 'dark' ? 'bg-orange-900/30 text-orange-400' : 'bg-orange-50 text-orange-500'} rounded-xl md:rounded-2xl flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform`}>
                     <Layers size={18} />
                   </div>
                   <div className="min-w-0 flex-1">
                     <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest mb-0.5 truncate">Classrooms</p>
                     <h4 className={`text-xl sm:text-2xl md:text-2xl font-black truncate tabular-nums ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{globalStats.totalClasses.toLocaleString('bn-BD')}</h4>
                   </div>
                </div>

                {/* Registered Teachers */}
                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-sm'} p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border flex items-center gap-2.5 sm:gap-3.5 md:gap-4 min-w-0 col-span-2 md:col-span-1 group hover:border-emerald-500/30 transition-all duration-300`}>
                   <div className={`w-9 h-9 sm:w-11 sm:h-11 md:w-12 md:h-12 ${madrasah?.theme === 'dark' ? 'bg-emerald-900/30 text-emerald-400' : 'bg-emerald-50 text-emerald-500'} rounded-xl md:rounded-2xl flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform`}>
                     <BookOpen size={18} />
                   </div>
                   <div className="min-w-0 flex-1">
                     <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest mb-0.5 truncate">Teachers</p>
                     <h4 className={`text-xl sm:text-2xl md:text-2xl font-black truncate tabular-nums ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{globalStats.totalTeachers.toLocaleString('bn-BD')}</h4>
                   </div>
                </div>
              </div>

              {/* Live Master Gateway Balances (REVE SMS, Automas, Awaj Digital) */}
              {(isSuperAdmin || isManager) && (
                <GatewayBalancesCard theme={madrasah?.theme} lang={lang} />
              )}

              {/* Bento Grid layout for Revenue and Approvals */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4">
                {/* Revenue Overview - Span 8 */}
                {isSuperAdmin && (
                  <div className={`lg:col-span-8 ${madrasah?.theme === 'dark' ? 'bg-gradient-to-br from-slate-900 to-slate-800 border-slate-800' : 'bg-gradient-to-br from-blue-900 to-[#1E3A8A] border-blue-800 shadow-xl'} p-4 sm:p-6 md:p-8 lg:p-10 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border flex flex-col justify-between overflow-hidden relative group`}>
                    {/* Decorative circle */}
                    <div className="absolute top-0 right-0 -mr-16 -mt-16 w-64 h-64 rounded-full bg-white opacity-5 group-hover:scale-110 transition-transform duration-700 pointer-events-none"></div>
                    
                    <div className="mb-5 sm:mb-8 relative z-10 min-w-0">
                      <p className={`text-[10px] md:text-xs font-black uppercase tracking-wider sm:tracking-widest ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-blue-200'}`}>Total System Revenue (Net)</p>
                      <h2 className={`text-2xl sm:text-4xl md:text-5xl font-black mt-1.5 sm:mt-2 text-white tabular-nums break-words`}>৳ {globalStats.totalRevenue?.toLocaleString('bn-BD') || 0}</h2>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-4 md:gap-6 relative z-10 w-full">
                       <div className={`p-3.5 sm:p-4 md:p-5 rounded-xl sm:rounded-2xl md:rounded-3xl min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-900/50' : 'bg-white/10 backdrop-blur-md'} border ${madrasah?.theme === 'dark' ? 'border-slate-700' : 'border-white/10'}`}>
                          <div className="flex items-center gap-2 mb-1.5 sm:mb-2">
                            <MessageSquare size={14} className={madrasah?.theme === 'dark' ? 'text-purple-400' : 'text-purple-300'} />
                            <p className="text-[9px] md:text-[10px] font-black uppercase tracking-wider text-slate-300 truncate">SMS Profit</p>
                          </div>
                          <h4 className="text-lg sm:text-xl md:text-2xl font-bold text-white tabular-nums truncate">৳ {globalStats.smsRevenue?.toLocaleString('bn-BD') || 0}</h4>
                       </div>
                       <div className={`p-3.5 sm:p-4 md:p-5 rounded-xl sm:rounded-2xl md:rounded-3xl min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-900/50' : 'bg-white/10 backdrop-blur-md'} border ${madrasah?.theme === 'dark' ? 'border-slate-700' : 'border-white/10'}`}>
                          <div className="flex items-center gap-2 mb-1.5 sm:mb-2">
                            <Mic size={14} className={madrasah?.theme === 'dark' ? 'text-emerald-400' : 'text-emerald-300'} />
                            <p className="text-[9px] md:text-[10px] font-black uppercase tracking-wider text-slate-300 truncate">Voice Profit</p>
                          </div>
                          <h4 className="text-lg sm:text-xl md:text-2xl font-bold text-white tabular-nums truncate">৳ {globalStats.voiceRevenue?.toLocaleString('bn-BD') || 0}</h4>
                       </div>
                       <div className={`p-3.5 sm:p-4 md:p-5 rounded-xl sm:rounded-2xl md:rounded-3xl min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-900/50' : 'bg-white/10 backdrop-blur-md'} border ${madrasah?.theme === 'dark' ? 'border-slate-700' : 'border-white/10'}`}>
                          <div className="flex items-center gap-2 mb-1.5 sm:mb-2">
                            <Banknote size={14} className={madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-blue-300'} />
                            <p className="text-[9px] md:text-[10px] font-black uppercase tracking-wider text-slate-300 truncate">Sub. Revenue</p>
                          </div>
                          <h4 className="text-lg sm:text-xl md:text-2xl font-bold text-white tabular-nums truncate">৳ {globalStats.subscriptionRevenue?.toLocaleString('bn-BD') || 0}</h4>
                       </div>
                    </div>
                  </div>
                )}

                {/* Approvals - Span 4 */}
                <div className={`${isSuperAdmin ? 'lg:col-span-4' : 'lg:col-span-12'} flex flex-col justify-stretch`}>
                  <div onClick={() => setView('approvals')} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 shadow-none hover:border-yellow-900' : 'bg-white border-slate-100 shadow-premium hover:border-yellow-200 hover:shadow-xl'} p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border flex flex-col justify-between cursor-pointer transition-all active:scale-95 group h-full`}>
                      <div className="flex items-start justify-between gap-3 w-full">
                        <div className="min-w-0">
                          <p className="text-[9px] md:text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest mb-1">Pending Requests</p>
                          <h4 className={`text-2xl sm:text-4xl md:text-5xl font-black ${globalStats.pendingApprovals > 0 ? 'text-yellow-500' : (madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900')}`}>{globalStats.pendingApprovals}</h4>
                        </div>
                        <div className={`w-11 h-11 sm:w-14 sm:h-14 md:w-16 md:h-16 shrink-0 ${madrasah?.theme === 'dark' ? 'bg-yellow-900/30 text-yellow-400' : 'bg-yellow-50 text-yellow-500'} rounded-xl sm:rounded-2xl flex items-center justify-center shadow-inner group-hover:scale-110 group-hover:rotate-6 transition-all`}>
                          <CreditCard size={22} className="md:size-7" />
                        </div>
                      </div>
                      
                      <div className="mt-4 sm:mt-6 pt-3 sm:pt-4 border-t border-dashed border-slate-200/50 w-full flex items-center justify-between text-slate-400 group-hover:text-amber-500 transition-colors">
                        <span className="text-[10px] font-bold tracking-normal sm:tracking-wider font-noto">পেন্ডিং পেমেন্ট অ্যাপ্রুভ করুন</span>
                        <ChevronRight size={16} className="shrink-0 transform group-hover:translate-x-1 transition-transform" />
                      </div>
                  </div>
                </div>
              </div>

              {/* Inactive Institutions & Churn Warning Alert Card */}
              {(isSuperAdmin || isManager) && (
                <div
                  onClick={() => openInactiveAlertModal('7d')}
                  className={`${
                    madrasah?.theme === 'dark'
                      ? 'bg-slate-900 border-slate-800 hover:border-rose-800/70 shadow-none'
                      : 'bg-white border-rose-100 hover:border-rose-300 shadow-premium hover:shadow-xl'
                  } p-4 sm:p-6 md:p-7 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border cursor-pointer transition-all group`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-start sm:items-center gap-3.5 sm:gap-4 min-w-0">
                      <div
                        className={`w-12 h-12 sm:w-14 sm:h-14 shrink-0 rounded-2xl flex items-center justify-center ${
                          madrasah?.theme === 'dark'
                            ? 'bg-rose-950/60 text-rose-400 border border-rose-900/50'
                            : 'bg-rose-50 text-rose-600 border border-rose-100'
                        } group-hover:scale-105 transition-transform`}
                      >
                        <AlertTriangle size={24} />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className={`text-sm sm:text-base md:text-lg font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                            ইনঅ্যাক্টিভ প্রতিষ্ঠান অ্যালার্ট
                          </h3>
                          <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full ${
                            madrasah?.theme === 'dark'
                              ? 'bg-rose-950/70 text-rose-300'
                              : 'bg-rose-100 text-rose-700'
                          }`}>
                            Churn Warning
                          </span>
                          {inactiveReport.loading && (
                            <RefreshCw size={13} className="animate-spin text-rose-500" />
                          )}
                        </div>
                        <p className={`text-xs font-bold font-noto ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                          {inactiveReport.error ? (
                            <span className="text-rose-500">{inactiveReport.error}</span>
                          ) : (
                            <>
                              মোট{' '}
                              <span className="font-black text-rose-600 dark:text-rose-400">
                                {toBnDigits(inactiveReport.summary?.inactive_7d || 0)}টি
                              </span>{' '}
                              অ্যাক্টিভ প্রতিষ্ঠান ৭ দিন বা তার বেশি সময় ধরে অ্যাপ ব্যবহার করেনি
                              {typeof inactiveReport.summary?.active_total === 'number' &&
                                inactiveReport.summary.active_total > 0 && (
                                  <span className="opacity-80">
                                    {' '}(সক্রিয় মোট {toBnDigits(inactiveReport.summary.active_total)}টি)
                                  </span>
                                )}
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      {[
                        {
                          id: '7d' as InactiveRangeFilter,
                          label: '৭+ দিন',
                          count: inactiveReport.summary?.inactive_7d || 0,
                          cls:
                            madrasah?.theme === 'dark'
                              ? 'bg-amber-950/60 text-amber-300 border-amber-800/70 hover:bg-amber-900/60'
                              : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100',
                        },
                        {
                          id: '15_29d' as InactiveRangeFilter,
                          label: '১৫+ দিন',
                          count: inactiveReport.summary?.inactive_15d || 0,
                          cls:
                            madrasah?.theme === 'dark'
                              ? 'bg-orange-950/60 text-orange-300 border-orange-800/70 hover:bg-orange-900/60'
                              : 'bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100',
                        },
                        {
                          id: '30d' as InactiveRangeFilter,
                          label: '১ মাস+',
                          count: inactiveReport.summary?.inactive_30d || 0,
                          cls:
                            madrasah?.theme === 'dark'
                              ? 'bg-rose-950/60 text-rose-300 border-rose-800/70 hover:bg-rose-900/60'
                              : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100',
                        },
                        {
                          id: '60d' as InactiveRangeFilter,
                          label: '২ মাস+',
                          count: inactiveReport.summary?.inactive_60d || 0,
                          cls:
                            madrasah?.theme === 'dark'
                              ? 'bg-red-950/70 text-red-300 border-red-800/70 hover:bg-red-900/70'
                              : 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100',
                        },
                        {
                          id: '90d' as InactiveRangeFilter,
                          label: '৩ মাস+',
                          count: inactiveReport.summary?.inactive_90d || 0,
                          cls:
                            madrasah?.theme === 'dark'
                              ? 'bg-red-950 text-red-200 border-red-700 hover:bg-red-900'
                              : 'bg-red-100 text-red-900 border-red-300 hover:bg-red-200',
                        },
                      ].map((pill) => (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openInactiveAlertModal(pill.id);
                          }}
                          className={`px-2.5 sm:px-3 py-1.5 rounded-xl border text-[11px] font-black font-noto flex items-center gap-1.5 transition-colors active:scale-95 ${pill.cls}`}
                        >
                          <span>{pill.label}</span>
                          <span className="px-1.5 py-0.5 rounded-md bg-black/10 dark:bg-white/10 tabular-nums text-[10px]">
                            {toBnDigits(pill.count)}
                          </span>
                        </button>
                      ))}
                      <div className="ml-auto sm:ml-1 flex items-center gap-1 text-rose-500 font-black text-xs font-noto">
                        <span className="hidden sm:inline">তালিকা দেখুন</span>
                        <ChevronRight size={16} className="transform group-hover:translate-x-1 transition-transform" />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Detailed Filter Section */}
              {!isManager && (
                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 shadow-none' : 'bg-white border-slate-100 shadow-premium'} p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border space-y-4 sm:space-y-6`}>
                  <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 sm:gap-6">
                    <div className="space-y-1 w-full md:w-auto text-left">
                      <h3 className={`text-base sm:text-lg md:text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>সিস্টেম আয় রিপোর্ট</h3>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider sm:tracking-widest flex items-center justify-start gap-1">
                        {detailedReport.loading && <RefreshCw size={12} className="animate-spin text-blue-500" />}
                        <span>System Revenue & Usage Report</span>
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full md:w-auto">
                      <select
                        value={detailedFilterMode}
                        onChange={(e) => setDetailedFilterMode(e.target.value as 'monthly' | 'yearly' | 'custom')}
                        className={`w-full sm:w-auto min-h-[40px] text-[11px] font-black py-2.5 px-3 rounded-xl border cursor-pointer outline-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700 focus:border-blue-500'}`}
                      >
                        <option value="monthly">মাসিক (Monthly)</option>
                        <option value="yearly">বাৎসরিক (Yearly)</option>
                        <option value="custom">কাস্টম (Custom)</option>
                      </select>
                      {detailedFilterMode === 'monthly' && (
                        <input
                          type="month"
                          value={detailedMonth}
                          onChange={(e) => setDetailedMonth(e.target.value)}
                          className={`w-full sm:w-auto min-h-[40px] text-[11px] font-black py-2.5 px-3 rounded-xl border cursor-pointer outline-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700 focus:border-blue-500'}`}
                        />
                      )}
                      {detailedFilterMode === 'yearly' && (
                        <select
                          value={detailedYear}
                          onChange={(e) => setDetailedYear(e.target.value)}
                          className={`w-full sm:w-auto min-h-[40px] text-[11px] font-black py-2.5 px-3 rounded-xl border cursor-pointer outline-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700 focus:border-blue-500'}`}
                        >
                          {Array.from({ length: 5 }).map((_, i) => {
                            const year = new Date().getFullYear() - i;
                            return <option key={year} value={year}>{year}</option>;
                          })}
                        </select>
                      )}
                      {detailedFilterMode === 'custom' && (
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 w-full sm:w-auto">
                          <input
                            type="date"
                            value={detailedStartDate}
                            onChange={(e) => setDetailedStartDate(e.target.value)}
                            className={`w-full sm:w-auto min-h-[40px] text-[11px] font-black py-2 px-2.5 rounded-xl border cursor-pointer outline-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700 focus:border-blue-500'}`}
                          />
                          <span className={`text-[10px] font-bold text-center ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>থেকে</span>
                          <input
                            type="date"
                            value={detailedEndDate}
                            onChange={(e) => setDetailedEndDate(e.target.value)}
                            className={`w-full sm:w-auto min-h-[40px] text-[11px] font-black py-2 px-2.5 rounded-xl border cursor-pointer outline-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700 focus:border-blue-500'}`}
                          />
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={handleDownloadDetailedPDF}
                        disabled={detailedReport.loading}
                        className="w-full sm:w-auto min-h-[40px] flex items-center justify-center gap-2 text-[11px] font-black py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-md active:scale-95 transition-all disabled:opacity-50 shrink-0 cursor-pointer"
                      >
                        <Download size={14} />
                        <span>PDF ডাউনলোড</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3.5 md:gap-4">
                    <div className={`p-3.5 sm:p-4 md:p-5 rounded-2xl md:rounded-3xl border flex flex-col gap-1.5 sm:gap-2 min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <CreditCard size={14} className="text-amber-500 shrink-0" />
                        <span className="text-[10px] font-bold text-slate-400 truncate font-noto">সাবস্ক্রিপশন ফি</span>
                      </div>
                      <p className={`text-lg sm:text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'} tabular-nums truncate`}>৳ {(detailedReport.subRechargeTotal || 0).toLocaleString('bn-BD')}</p>
                    </div>
                    <div className={`p-3.5 sm:p-4 md:p-5 rounded-2xl md:rounded-3xl border flex flex-col gap-1.5 sm:gap-2 min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <MessageSquare size={14} className="text-blue-500 shrink-0" />
                        <span className="text-[10px] font-bold text-slate-400 truncate font-noto">SMS রিচার্জ</span>
                      </div>
                      <p className={`text-lg sm:text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'} tabular-nums truncate`}>৳ {detailedReport.smsRechargeTotal.toLocaleString('bn-BD')}</p>
                    </div>
                    <div className={`p-3.5 sm:p-4 md:p-5 rounded-2xl md:rounded-3xl border flex flex-col gap-1.5 sm:gap-2 min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <Mic size={14} className="text-emerald-500 shrink-0" />
                        <span className="text-[10px] font-bold text-slate-400 truncate font-noto">VOICE রিচার্জ</span>
                      </div>
                      <p className={`text-lg sm:text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'} tabular-nums truncate`}>৳ {detailedReport.voiceRechargeTotal.toLocaleString('bn-BD')}</p>
                    </div>
                    <div className={`p-3.5 sm:p-4 md:p-5 rounded-2xl md:rounded-3xl border flex flex-col gap-1.5 sm:gap-2 min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <Activity size={14} className="text-purple-500 shrink-0" />
                        <span className="text-[10px] font-bold text-slate-400 truncate font-noto">মোট SMS</span>
                      </div>
                      <p className={`text-lg sm:text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'} tabular-nums truncate`}>{detailedReport.smsSentNum.toLocaleString('bn-BD')}</p>
                    </div>
                    <div className={`p-3.5 sm:p-4 md:p-5 rounded-2xl md:rounded-3xl border flex flex-col gap-1.5 sm:gap-2 min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'} col-span-2 md:col-span-1`}>
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <Megaphone size={14} className="text-orange-500 shrink-0" />
                        <span className="text-[10px] font-bold text-slate-400 truncate font-noto">ভয়েস কল</span>
                      </div>
                      <p className={`text-lg sm:text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'} tabular-nums truncate`}>{detailedReport.voiceCallsNum.toLocaleString('bn-BD')}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Subscription tracking and SMS Inventory Row */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 shadow-none' : 'bg-white border-slate-100 shadow-bubble'} p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border space-y-4 sm:space-y-6`}>
                   <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <h3 className={`text-base sm:text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>সাবস্ক্রিপশন রিমাইন্ডার</h3>
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider sm:tracking-widest">Subscription Tracking</p>
                      </div>
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <input 
                          type="month" 
                          value={selectedMonthForReminder}
                          onChange={(e) => setSelectedMonthForReminder(e.target.value)}
                          className={`w-full sm:w-auto min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-slate-900'} outline-none border focus:border-blue-500/50 transition-all`}
                        />
                      </div>
                   </div>

                   <div className="grid grid-cols-2 gap-2.5 sm:gap-4">
                      <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-emerald-50 border-emerald-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border text-center`}>
                        <p className="text-[10px] font-black text-slate-400 font-noto mb-1">পেইড হয়েছে</p>
                        <h5 className={`text-xl sm:text-2xl font-black ${madrasah?.theme === 'dark' ? 'text-emerald-400' : 'text-emerald-600'}`}>{globalStats.totalInstitutions - unpaidInstitutions.length}</h5>
                      </div>
                      <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-red-50 border-red-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border text-center shadow-inner`}>
                        <p className="text-[10px] font-black text-slate-400 font-noto mb-1">বাকি আছে</p>
                        <h5 className={`text-xl sm:text-2xl font-black ${madrasah?.theme === 'dark' ? 'text-red-400' : 'text-red-600'}`}>{unpaidInstitutions.length}</h5>
                      </div>
                   </div>

                    <button 
                      type="button"
                      onClick={(e) => handleDownloadSubscriptionMatrixPDF(e)}
                      className="w-full min-h-[44px] py-3 px-3 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl sm:rounded-2xl text-[11px] font-noto shadow-md hover:shadow-indigo-600/20 active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer mb-2"
                    >
                      <Download size={14} className="shrink-0" />
                      <span>পেমেন্ট ও বকেয়া ম্যাট্রিক্স (PDF)</span>
                    </button>

                   {unpaidInstitutions.length > 0 && (
                     <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 relative z-[100]">
                       <button 
                         type="button"
                         onClick={(e) => {
                           e.preventDefault();
                           e.stopPropagation();
                           if (!unpaidInstitutions || unpaidInstitutions.length === 0) return;
                           
                           let monthLabel = '';
                           try {
                              const [rYear, rMonth] = selectedMonthForReminder.split('-');
                              const date = new Date(parseInt(rYear), parseInt(rMonth) - 1);
                              monthLabel = date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
                           } catch (e) {
                              monthLabel = selectedMonthForReminder;
                           }
                           
                           const msg = `Assalamu Alaikum, {{name}}. Your institution's subscription fee for ${monthLabel} has not been paid yet. Please pay as soon as possible. Thank you.`;
                           
                           if (onNavigateToSMSBroadcast) {
                             onNavigateToSMSBroadcast(unpaidInstitutions.map(inst => inst.id), msg);
                           } else {
                             setCommMessage(msg);
                             setCommsModal({ show: true, institutions: [...unpaidInstitutions], type: 'sms' });
                           }
                         }}
                         className="flex-1 min-h-[46px] sm:min-h-[52px] py-3 sm:py-3.5 px-3 bg-blue-600 text-white font-black rounded-xl sm:rounded-2xl text-[11px] font-noto shadow-lg shadow-blue-600/30 active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer relative z-[110]"
                       >
                         <MessageSquare size={16} className="shrink-0" /> SMS রিমাইন্ডার
                       </button>
                       <button 
                         type="button"
                         onClick={(e) => {
                           e.preventDefault();
                           e.stopPropagation();
                           if (!unpaidInstitutions || unpaidInstitutions.length === 0) return;
                           
                           if (onNavigateToVoiceBroadcast) {
                             onNavigateToVoiceBroadcast(unpaidInstitutions.map(inst => inst.id));
                           } else {
                             if (awajVoices.length === 0) handleFetchAwajVoices();
                             setCommsModal({ show: true, institutions: [...unpaidInstitutions], type: 'voice' });
                           }
                         }}
                         className="flex-1 min-h-[46px] sm:min-h-[52px] py-3 sm:py-3.5 px-3 bg-orange-500 text-white font-black rounded-xl sm:rounded-2xl text-[11px] font-noto shadow-lg shadow-orange-500/30 active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer relative z-[110]"
                       >
                         <Mic size={16} className="shrink-0" /> ভয়েস রিমাইন্ডার
                       </button>
                     </div>
                   )}
                </div>

                {/* SMS Inventory */}
                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 shadow-none' : 'bg-white border-slate-100 shadow-bubble'} p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border space-y-4 sm:space-y-6`}>
                   <div className="flex items-center justify-between gap-2">
                     <h3 className={`text-base sm:text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>SMS Inventory</h3>
                     <Zap size={22} className={madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'} fill="currentColor" />
                   </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-4">
                    <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border min-w-0`}>
                      <p className="text-[10px] font-black text-slate-400 font-noto mb-1 truncate">বিতরণকৃত SMS</p>
                      <h5 className={`text-lg sm:text-xl font-black tabular-nums truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{globalStats.totalDistributedSMS.toLocaleString('bn-BD')}</h5>
                    </div>
                    <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border min-w-0`}>
                      <p className="text-[10px] font-black text-slate-400 font-noto mb-1 truncate">ব্যবহৃত SMS</p>
                      <h5 className={`text-lg sm:text-xl font-black tabular-nums truncate ${madrasah?.theme === 'dark' ? 'text-red-400' : 'text-red-500'}`}>{globalStats.totalSentSMS.toLocaleString('bn-BD')}</h5>
                    </div>
                    <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border min-w-0`}>
                      <p className="text-[10px] font-black text-slate-400 font-noto mb-1 truncate">ইউজার ওয়ালেট</p>
                      <h5 className={`text-lg sm:text-xl font-black tabular-nums truncate ${madrasah?.theme === 'dark' ? 'text-purple-400' : 'text-[#8D30F4]'}`}>{globalStats.currentInUserWallets.toLocaleString('bn-BD')}</h5>
                    </div>
                    <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border min-w-0`}>
                      <p className="text-[10px] font-black text-slate-400 font-noto mb-1 truncate">সিস্টেম স্টক</p>
                      <h5 className={`text-lg sm:text-xl font-black tabular-nums truncate ${madrasah?.theme === 'dark' ? 'text-emerald-400' : 'text-emerald-500'}`}>{globalStats.adminSMSStock.toLocaleString('bn-BD')}</h5>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentTab('sms');
                      setView('approvals');
                    }}
                    className={`w-full min-h-[44px] py-3 px-3 sm:px-4 rounded-xl sm:rounded-2xl border text-xs font-black font-noto flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.98] ${
                      madrasah?.theme === 'dark'
                        ? 'bg-blue-950/40 border-blue-800/60 text-blue-300 hover:bg-blue-900/40'
                        : 'bg-blue-50 border-blue-200/80 text-blue-700 hover:bg-blue-100'
                    }`}
                  >
                    <Globe size={15} className="shrink-0" />
                    <span className="truncate">সবার জন্য গ্লোবাল SMS টেমপ্লেট ম্যানেজ করুন</span>
                  </button>
                </div>
              </div>

              {/* Side-by-side Layout of System Breakdown and Monthly Income histories (With Recent Portals and Transactions cleanly removed) */}
              <div className={`grid grid-cols-1 ${isSuperAdmin ? 'md:grid-cols-2' : ''} gap-3.5 sm:gap-4`}>
                {/* System Breakdown */}
                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 shadow-none' : 'bg-white border-slate-100 shadow-bubble'} p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border space-y-4 sm:space-y-6`}>
                  <div className="flex items-center justify-between">
                    <h3 className={`text-base sm:text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>System Breakdown</h3>
                    <PieChart size={22} className="text-slate-300" />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                    {Object.entries(globalStats.typeBreakdown).map(([type, count]) => (
                      <div key={type} className={`p-3 sm:p-4 rounded-xl sm:rounded-2xl min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'} border flex items-center justify-between gap-2`}>
                        <span className="text-[10px] font-black uppercase tracking-wider sm:tracking-widest text-slate-400 truncate">{type}</span>
                        <span className={`text-sm font-black shrink-0 ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'}`}>{count}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Monthly Subscription Income */}
                {isSuperAdmin && (
                  <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 shadow-none' : 'bg-white border-slate-100 shadow-bubble'} p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border space-y-4 sm:space-y-6`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <h3 className={`text-base sm:text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>মাসিক সাবস্ক্রিপশন আয়</h3>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-tighter">সাবস্ক্রিপশন পেমেন্ট হিস্ট্রি</p>
                    </div>
                    <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                      <select 
                        value={selectedRevMonth}
                        onChange={(e) => setSelectedRevMonth(e.target.value)}
                        className={`text-[11px] font-black py-2 px-3 rounded-xl border appearance-none cursor-pointer transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}
                      >
                        <option value="all">{lang === 'bn' ? 'সকল মাস' : 'All Months'}</option>
                        {Object.keys(globalStats.monthlySubscriptionRevenue)
                          .sort((a, b) => b.localeCompare(a))
                          .map(monthKey => {
                            const [year, month] = monthKey.split('-');
                            const date = new Date(parseInt(year), parseInt(month) - 1);
                            const monthName = date.toLocaleDateString('bn-BD', { month: 'long', year: 'numeric' });
                            return <option key={monthKey} value={monthKey}>{monthName}</option>;
                          })
                        }
                      </select>
                      <TrendingUp size={20} className="text-emerald-500 shrink-0" />
                    </div>
                  </div>
                  <div className="space-y-2.5 sm:space-y-3">
                    {Object.entries(globalStats.monthlySubscriptionRevenue)
                      .sort((a, b) => b[0].localeCompare(a[0]))
                      .filter(([monthKey]) => selectedRevMonth === 'all' || monthKey === selectedRevMonth)
                      .map(([monthKey, amount]) => {
                        const [year, month] = monthKey.split('-');
                        const date = new Date(parseInt(year), parseInt(month) - 1);
                        const monthName = date.toLocaleDateString('bn-BD', { month: 'long', year: 'numeric' });
                        return (
                          <div key={monthKey} className={`flex items-center justify-between gap-2 p-3 sm:p-4 rounded-xl sm:rounded-2xl ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'} border`}>
                            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                              <div className={`w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-xl flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-emerald-900/30 text-emerald-400' : 'bg-emerald-50 text-emerald-500'}`}>
                                <Calendar size={16} />
                              </div>
                              <p className={`text-xs font-black truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'}`}>{monthName}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className={`text-sm font-black tabular-nums ${madrasah?.theme === 'dark' ? 'text-emerald-400' : 'text-emerald-600'}`}>৳ {amount.toLocaleString('bn-BD')}</p>
                            </div>
                          </div>
                        );
                      })}
                    {Object.keys(globalStats.monthlySubscriptionRevenue).length === 0 && (
                      <p className="text-center py-8 text-slate-400 text-xs font-bold italic">কোন লেনদেন পাওয়া যায়নি</p>
                    )}
                    {selectedRevMonth !== 'all' && !globalStats.monthlySubscriptionRevenue[selectedRevMonth] && (
                      <p className="text-center py-8 text-slate-400 text-xs font-bold italic">এই মাসের জন্য কোন ডাটা নেই</p>
                    )}
                  </div>
                </div>
              )}
              </div>

            </div>
          )}

          {view === 'list' && (
            <div className="space-y-6 animate-in slide-in-from-bottom-5 duration-500">
              {/* Refined Header - Mobile Optimized */}
              <div className="flex flex-col gap-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h1 className={`text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto tracking-tight`}>মাদরাসা লিস্ট</h1>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Manage {madrasahs.length} Institutions</p>
                  </div>
                  <div className="hidden sm:flex items-center gap-3">
                    {isSuperAdmin && (
                      <button 
                        onClick={toggleDeactivationMode} 
                        disabled={isProcessingDeactivationToggle}
                        title="Turn ON to auto deactivate unpaid institutions after 15th"
                        className={`h-12 px-4 font-black rounded-2xl shadow-sm active:scale-95 transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-widest border ${globalDeactivationMode ? 'bg-red-50 text-red-600 border-red-200' : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-white text-slate-500 border-slate-200')} disabled:opacity-50`}
                      >
                        {isProcessingDeactivationToggle ? <Loader2 size={16} className="animate-spin" /> : (globalDeactivationMode ? <ToggleRight size={16} className="text-red-600" /> : <ToggleLeft size={16} />)}
                        Deactivated Mode
                      </button>
                    )}
                    <button onClick={handleRefresh} disabled={isRefreshing} className={`w-12 h-12 flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-white text-blue-600 border-slate-200'} rounded-2xl active:scale-95 transition-all border shadow-sm disabled:opacity-50`}>
                      <RefreshCw size={20} className={isRefreshing ? 'animate-spin' : ''} />
                    </button>
                    <button 
                      onClick={() => {
                        if (canWrite('institutions')) {
                          setShowCreateModal(true);
                        } else {
                          setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার নতুন পোর্টাল তৈরি করার অনুমতি নেই।' });
                        }
                      }} 
                      className={`h-12 px-6 bg-blue-600 text-white font-black rounded-2xl shadow-lg shadow-blue-600/20 active:scale-95 transition-all flex items-center justify-center gap-2 text-sm uppercase tracking-widest ${!canWrite('institutions') ? 'opacity-50' : ''}`}
                    >
                      <Plus size={20} /> New Portal
                    </button>
                  </div>
                </div>

                {/* Mobile & Tablet Tools Row */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                   {/* Institutions Counts */}
                   <div className={`flex flex-1 items-center gap-3 p-3 rounded-[2rem] ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-premium'} border`}>
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${madrasah?.theme === 'dark' ? 'bg-blue-900/20 text-blue-400' : 'bg-blue-50 text-blue-500'}`}>
                        <Users2 size={20} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest leading-none mb-1">মোট প্রতিষ্ঠান</p>
                        <p className={`text-base font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{madrasahs.length} টি</p>
                      </div>
                   </div>

                   {/* Quick Action Icons */}
                   <div className="flex flex-wrap items-center gap-2">
                     {isSuperAdmin && (
                       <>
                         <button 
                             onClick={toggleDeactivationMode} 
                             disabled={isProcessingDeactivationToggle}
                             className={`sm:hidden flex-1 h-12 px-4 flex items-center justify-center gap-2 font-black rounded-[1.5rem] active:scale-95 transition-all text-[10px] uppercase tracking-widest border ${globalDeactivationMode ? 'bg-red-50 text-red-600 border-red-200' : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-white text-slate-500 border-slate-200')} disabled:opacity-50`}
                         >
                            {isProcessingDeactivationToggle ? <Loader2 size={16} className="animate-spin" /> : (globalDeactivationMode ? <ToggleRight size={18} /> : <ToggleLeft size={18} />)}
                            Mode
                         </button>
                         <button onClick={handleSyncToSheet} disabled={isSyncingSheet} className={`w-12 h-12 flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-emerald-900/30 text-emerald-400 border-emerald-800/50' : 'bg-emerald-50 text-emerald-600 border-emerald-200'} rounded-[1.5rem] active:scale-95 transition-all border shadow-sm disabled:opacity-50`} title="Sync All to Google Sheet">
                            {isSyncingSheet ? <Loader2 size={24} className="animate-spin" /> : <Database size={24} />}
                         </button>
                       </>
                     )}
                     <button onClick={handleRefresh} className="sm:hidden w-12 h-12 flex items-center justify-center bg-white border border-slate-100 text-blue-500 rounded-[1.5rem] active:scale-95 transition-all">
                        <RefreshCw size={20} className={isRefreshing ? 'animate-spin' : ''} />
                     </button>
                     <button 
                       onClick={() => {
                         if (canWrite('institutions')) {
                           setShowCreateModal(true);
                         } else {
                           setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার নতুন পোর্টাল তৈরি করার অনুমতি নেই।' });
                         }
                       }} 
                       className={`sm:hidden flex-1 h-12 bg-blue-600 text-white font-black rounded-[1.5rem] flex items-center justify-center gap-2 text-xs uppercase tracking-widest shadow-lg shadow-blue-600/20 ${!canWrite('institutions') ? 'opacity-50' : ''}`}
                     >
                        <Plus size={18} /> New
                     </button>
                   </div>
                </div>
              </div>

              <div className="flex flex-col gap-3 sm:gap-4">
                <div className="flex flex-col md:flex-row gap-3 md:gap-4 items-stretch md:items-center">
                  <div className="relative group flex-1 w-full shadow-premium rounded-2xl sm:rounded-3xl overflow-hidden">
                    <div className="absolute left-3.5 sm:left-5 md:left-6 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-500 transition-colors">
                      <Search size={18} />
                    </div>
                    <input 
                      type="text" 
                      placeholder="মাদরাসার নাম, ফোন বা কোড দিয়ে খুঁজুন..." 
                      className={`w-full h-12 sm:h-14 md:h-16 pl-10 sm:pl-13 md:pl-14 pr-4 sm:pr-6 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-white focus:bg-slate-800' : 'bg-white border-slate-100/50 text-slate-800 focus:bg-slate-50'} border-0 outline-none font-bold transition-all text-sm sm:text-base`} 
                      value={searchQuery} 
                      onChange={(e) => setSearchQuery(e.target.value)} 
                    />
                  </div>
                  
                  <div className="flex flex-wrap md:flex-nowrap items-center gap-2 sm:gap-3 w-full md:w-auto">
                    {/* Single Account Age / Date Filter */}
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto">
                      <select
                        value={accountAgeFilter}
                        onChange={(e) => {
                          const val = e.target.value as any;
                          setAccountAgeFilter(val);
                          if (val !== 'custom_date') setCreatedDateFilter('');
                        }}
                        className={`w-full sm:w-auto h-11 sm:h-12 md:h-14 px-3 sm:px-4 rounded-xl sm:rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-100 text-slate-700'} font-bold font-noto text-xs outline-none shadow-premium focus:border-blue-500/50 transition-all`}
                      >
                        <option value="all">অ্যাকাউন্ট বয়স / সব তারিখ</option>
                        <option value="today">আজকে (Today)</option>
                        <option value="last_3">গত ৩ দিন (Last 3 Days)</option>
                        <option value="last_7">গত ৭ দিন (Last 7 Days)</option>
                        <option value="last_15">গত ১৫ দিন (Last 15 Days)</option>
                        <option value="last_30">গত ৩০ দিন (Last 30 Days)</option>
                        <option value="zero_students">০ স্টুডেন্ট (0 Students)</option>
                        <option value="last_3_zero">গত ৩ দিন + ০ স্টুডেন্ট</option>
                        <option value="custom_date">নির্দিষ্ট তারিখ থেকে...</option>
                      </select>

                      {accountAgeFilter === 'custom_date' && (
                        <input
                          type="date"
                          value={createdDateFilter}
                          onChange={(e) => setCreatedDateFilter(e.target.value)}
                          className={`w-full sm:w-auto h-11 sm:h-12 md:h-14 px-3 sm:px-4 rounded-xl sm:rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-100 text-slate-700'} font-bold text-xs outline-none shadow-premium focus:border-blue-500/50 transition-all`}
                        />
                      )}
                    </div>

                    <div className="relative w-full sm:w-auto shrink-0">
                      <Calendar className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={15} />
                      <input 
                        type="month" 
                        className={`w-full sm:w-auto h-11 sm:h-12 md:h-14 pl-10 pr-3 sm:pr-4 rounded-xl sm:rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-100 text-slate-700'} font-bold text-xs outline-none shadow-premium focus:border-blue-500/50 transition-all`}
                        value={instFilterMonth}
                        onChange={(e) => setInstFilterMonth(e.target.value)}
                      />
                    </div>

                    <div className={`w-full sm:w-auto p-1 sm:p-1.5 rounded-xl sm:rounded-2xl ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-premium'} border flex gap-1 items-center shrink-0`}>
                      {[
                        { id: 'all', label: 'All', icon: <Layers size={13} /> },
                        { id: 'paid', label: 'Paid', icon: <CheckCircle2 size={13} /> },
                        { id: 'unpaid', label: 'Unpaid', icon: <AlertCircle size={13} /> }
                      ].map(btn => (
                        <button
                          key={btn.id}
                          onClick={() => setInstPaymentFilter(btn.id as any)}
                          className={`flex-1 sm:flex-none px-3 sm:px-4 h-10 sm:h-11 rounded-lg sm:rounded-xl text-[10px] font-black uppercase tracking-wider sm:tracking-widest flex items-center justify-center gap-1.5 transition-all ${instPaymentFilter === btn.id ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20' : 'text-slate-400 hover:bg-slate-50'}`}
                        >
                          {btn.icon}
                          {btn.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-1 md:pb-0 no-scrollbar items-center">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'madrasah', label: 'Madrasah' },
                    { id: 'school', label: 'School' },
                    { id: 'kindergarten', label: 'KG' },
                    { id: 'choching', label: 'Choching' },
                    { id: '200plus', label: '২০০+ শিক্ষার্থী' }
                  ].map(type => (
                    <button 
                      key={type.id}
                      onClick={() => setFilterType(type.id as any)}
                      className={`h-10 sm:h-12 md:h-14 px-3.5 sm:px-5 md:px-6 rounded-xl sm:rounded-2xl whitespace-nowrap text-[10px] font-black uppercase tracking-wider sm:tracking-widest transition-all flex items-center justify-center border-2 shrink-0 ${filterType === type.id ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-lg shadow-blue-500/20' : (madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-slate-400' : 'bg-white border-slate-100 text-slate-500 shadow-sm')}`}
                    >
                      {type.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                {filtered.length > 0 ? filtered.slice(0, visibleCount).map(m => (
                  <div key={m.id} onClick={() => handleUserClick(m)} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 hover:border-blue-500/50' : 'bg-white border-slate-100 shadow-premium hover:border-blue-500/30'} p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border active:scale-[0.98] transition-all cursor-pointer group relative overflow-hidden min-w-0`}>
                    <div className="flex items-start justify-between gap-2.5 mb-3 sm:mb-4">
                      <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                        <div className={`w-12 h-12 sm:w-14 sm:h-14 md:w-16 md:h-16 relative ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'} rounded-xl sm:rounded-2xl flex items-center justify-center text-slate-300 border shadow-inner shrink-0 overflow-hidden group-hover:scale-105 transition-transform`}>
                          {m.logo_url ? <img src={m.logo_url} className="w-full h-full object-contain" /> : <UserIcon size={24} />}
                          <button 
                            onClick={(e) => {
                              e.stopPropagation();
                              const isSelected = selectedInstIds.includes(m.id);
                              if (isSelected) {
                                setSelectedInstIds(prev => prev.filter(id => id !== m.id));
                              } else {
                                setSelectedInstIds(prev => [...prev, m.id]);
                              }
                            }}
                            className={`absolute top-0 left-0 w-6 h-6 rounded-tl-xl sm:rounded-tl-2xl rounded-br-xl z-10 flex items-center justify-center transition-all shadow-sm ${selectedInstIds.includes(m.id) ? 'bg-blue-500 text-white' : 'bg-white/80 text-slate-300 backdrop-blur-sm opacity-0 group-hover:opacity-100'}`}
                          >
                            <Check size={12} strokeWidth={4} />
                          </button>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
                            <p className="text-[10px] font-black text-blue-500 uppercase tracking-wider leading-none truncate">Code: {(m.config_json as any)?.institute_code || 'N/A'}</p>
                            {m.created_at && (
                              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider leading-none">
                                {new Date(m.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                              </p>
                            )}
                          </div>
                          <h3 className={`font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} truncate font-noto text-base sm:text-lg leading-tight`}>{m.name}</h3>
                          <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mt-0.5 sm:mt-1 truncate">{m.phone || 'No Phone'}</p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {Boolean((m.config_json as any)?.parent_institution_id || (m.config_json as any)?.is_branch) && (
                          <span className="px-2 py-0.5 rounded-full text-[8px] font-black uppercase tracking-wider bg-purple-500/15 text-purple-600 dark:text-purple-300 border border-purple-300/80 dark:border-purple-800/60 flex items-center gap-1">
                            <GitFork size={10} />
                            <span>শাখা</span>
                          </span>
                        )}
                        <div className={`px-2.5 py-0.5 sm:py-1 rounded-full text-[8px] font-black uppercase tracking-wider ${m.is_active ? 'bg-emerald-500/10 text-emerald-500' : 'bg-red-500/10 text-red-500'}`}>
                          {m.is_active ? 'Active' : 'Blocked'}
                        </div>
                      </div>
                    </div>
                    
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <span className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[9px] font-black uppercase tracking-wider ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'}`}>
                          {m.institution_type === 'choching' ? 'Choching' : (m.institution_type || 'madrasah')}
                        </span>
                        <span className="px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[9px] font-black uppercase tracking-wider bg-blue-500/10 text-blue-600">
                          Students: {m.student_count || 0}
                        </span>
                        {(m.teacher_count || 0) > 0 && (
                          <span className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[9px] font-black uppercase tracking-wider ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-teal-400' : 'bg-teal-50 text-teal-600'}`}>
                            {m.teacher_count} Teachers
                          </span>
                        )}
                        <span className="px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[9px] font-black uppercase tracking-wider bg-blue-500/10 text-blue-600">
                          SMS: {m.sms_balance || 0}
                        </span>
                        <span className="px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[9px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-600 font-mono">
                          Voice: ৳{Number(m.balance || 0).toFixed(2)}
                        </span>
                        {(() => {
                          const cardBilling = calculateSubscriptionBilling({
                            studentCount: m.student_count || 0,
                            packageRate: (m.config_json as any)?.package_rate || 0,
                            customSubscriptionFee: m.custom_subscription_fee,
                            configJson: m.config_json,
                          });
                          return (
                            <>
                              {cardBilling.netMonthlyRate > 0 && (
                                <span
                                  title={cardBilling.rateMode === 'fixed' ? 'Fixed Monthly Rate' : 'Auto Monthly Rate'}
                                  className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[9px] font-black font-noto tracking-wide ${
                                    cardBilling.rateMode === 'fixed'
                                      ? (madrasah?.theme === 'dark' ? 'bg-amber-500/15 text-amber-300 border border-amber-500/25' : 'bg-amber-50 text-amber-700 border border-amber-200/80')
                                      : (madrasah?.theme === 'dark' ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/25' : 'bg-indigo-50 text-indigo-700 border border-indigo-200/80')
                                  }`}
                                >
                                  {cardBilling.netMonthlyRate}৳/মাস
                                </span>
                              )}
                              {cardBilling.activeAddons.map((addon) => (
                                <span
                                  key={addon.key}
                                  title={`${addon.labelEn} (${addon.isFree ? 'Free' : `+${addon.price}৳/mo`})`}
                                  className={`px-2 py-0.5 sm:py-1 rounded-lg text-[9px] font-black uppercase tracking-wider ${
                                    addon.key === 'public_website'
                                      ? (madrasah?.theme === 'dark' ? 'bg-sky-500/15 text-sky-300' : 'bg-sky-50 text-sky-700 border border-sky-200/70')
                                      : addon.key === 'hostel_library'
                                        ? (madrasah?.theme === 'dark' ? 'bg-violet-500/15 text-violet-300' : 'bg-violet-50 text-violet-700 border border-violet-200/70')
                                        : (madrasah?.theme === 'dark' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-50 text-emerald-700 border border-emerald-200/70')
                                  }`}
                                >
                                  {addon.shortBadge}
                                </span>
                              ))}
                            </>
                          );
                        })()}
                      </div>

                      <div className="flex items-center gap-2 relative z-10 shrink-0 pt-1 sm:pt-0 border-t border-slate-100/80 dark:border-slate-800/80 sm:border-0 justify-end">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleUserClick(m, 'support');
                          }}
                          title="সেটআপ / এক্সেল"
                          aria-label="সেটআপ / এক্সেল"
                          className="w-10 h-10 sm:w-8 sm:h-8 rounded-xl sm:rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center hover:bg-indigo-100 transition-colors cursor-pointer"
                        >
                          <FileSpreadsheet size={15} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onNavigateToVoiceBroadcast) onNavigateToVoiceBroadcast([m.id]);
                          }} 
                          className="w-10 h-10 sm:w-8 sm:h-8 rounded-xl sm:rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center hover:bg-orange-100 transition-colors"
                        >
                          <Mic size={15} />
                        </button>
                        <a href={`tel:${m.phone}`} onClick={e => e.stopPropagation()} className="w-10 h-10 sm:w-8 sm:h-8 rounded-xl sm:rounded-lg bg-green-50 text-green-600 flex items-center justify-center hover:bg-green-100 transition-colors">
                          <PhoneCall size={15} />
                        </a>
                        <a href={`https://wa.me/${m.phone?.replace('+', '')}`} onClick={e => e.stopPropagation()} target="_blank" rel="noopener noreferrer" className="w-10 h-10 sm:w-8 sm:h-8 rounded-xl sm:rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center hover:bg-emerald-100 transition-colors">
                          <MessageCircle size={15} />
                        </a>
                      </div>
                    </div>

                    <div className="absolute bottom-0 right-0 p-4 opacity-0 group-hover:opacity-100 transition-opacity hidden sm:block">
                      <ChevronRight size={20} className="text-blue-500" />
                    </div>
                  </div>
                )) : (
                  <div className={`col-span-full text-center py-14 sm:py-24 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-200'} rounded-2xl sm:rounded-[2.5rem] border-2 border-dashed`}>
                    <div className="w-20 h-20 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-4">
                      <Search size={32} className="text-slate-300" />
                    </div>
                    <h4 className="text-lg font-black text-slate-900">No Madrasahs Found</h4>
                    <p className="text-slate-400 text-xs font-bold uppercase tracking-widest mt-1">Try adjusting your search or filter</p>
                  </div>
                )}
              </div>
              
              {filtered.length > visibleCount && (
                <div className="flex justify-center mt-8">
                  <button
                    onClick={() => setVisibleCount(prev => prev + 30)}
                    className={`px-8 py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all shadow-premium active:scale-95 flex items-center justify-center gap-2 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 hover:bg-slate-700' : 'bg-white text-blue-600 hover:bg-slate-50'}`}
                  >
                    <RefreshCw size={16} /> Load More ({filtered.length - visibleCount} left)
                  </button>
                </div>
              )}

              {/* Floating Multi-select Action Bar */}
              <AnimatePresence>
                {selectedInstIds.length > 0 && (
                  <motion.div 
                    initial={{ y: 100, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 100, opacity: 0 }}
                    className="fixed bottom-24 sm:bottom-10 left-1/2 -translate-x-1/2 z-[500] w-[94%] max-w-2xl"
                  >
                    <div className="bg-[#1E3A8A] text-white p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-[2.5rem] shadow-2xl flex flex-col sm:flex-row items-center justify-between gap-3 sm:gap-4 border border-blue-400/20 backdrop-blur-md">
                      <div className="flex items-center gap-3 sm:gap-4 w-full sm:w-auto min-w-0">
                        <div className="w-10 h-10 sm:w-12 sm:h-12 shrink-0 bg-blue-500 rounded-xl sm:rounded-2xl flex items-center justify-center font-black text-base sm:text-lg">
                          {selectedInstIds.length}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-black uppercase tracking-wider sm:tracking-[0.2em] text-blue-300 truncate">নির্বাচিত প্রতিষ্ঠান</p>
                          <h4 className="font-bold text-sm sm:text-base leading-tight truncate">গ্রুপ কমিউনিকেশন</h4>
                        </div>
                      </div>
                      
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <button 
                          onClick={() => {
                            const selected = madrasahs.filter(m => selectedInstIds.includes(m.id));
                            setCommsModal({ show: true, institutions: selected, type: 'sms' });
                          }}
                          className="flex-1 sm:flex-none h-11 sm:h-12 px-3 sm:px-6 bg-blue-500 hover:bg-blue-400 text-white rounded-xl font-black text-[10px] uppercase tracking-wider sm:tracking-widest flex items-center justify-center gap-1.5 sm:gap-2 transition-all active:scale-95 whitespace-nowrap"
                        >
                          <MessageSquare size={15} /> SMS পাঠান
                        </button>
                        <button 
                          onClick={() => {
                            if (onNavigateToVoiceBroadcast) {
                              onNavigateToVoiceBroadcast(selectedInstIds);
                            } else {
                              if (awajVoices.length === 0) handleFetchAwajVoices();
                              const selected = madrasahs.filter(m => selectedInstIds.includes(m.id));
                              setCommsModal({ show: true, institutions: selected, type: 'voice' });
                            }
                          }}
                          className="flex-1 sm:flex-none h-11 sm:h-12 px-3 sm:px-6 bg-orange-500 hover:bg-orange-400 text-white rounded-xl font-black text-[10px] uppercase tracking-wider sm:tracking-widest flex items-center justify-center gap-1.5 sm:gap-2 transition-all active:scale-95 whitespace-nowrap"
                        >
                          <Mic size={15} /> ভয়েস কল
                        </button>
                        <button 
                          onClick={() => setSelectedInstIds([])}
                          className="w-11 h-11 sm:w-12 sm:h-12 shrink-0 bg-white/10 hover:bg-white/20 text-white rounded-xl flex items-center justify-center transition-all active:scale-95 text-xs font-black"
                        >
                          X
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {false && view === 'institutions' && (
            <div className="space-y-8 animate-in slide-in-from-bottom-5 duration-500">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className={`text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto tracking-tight`}>প্রতিষ্ঠানের তালিকা</h1>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Institute Management & Communication</p>
                </div>
                <button onClick={handleRefresh} disabled={isRefreshing} className={`w-12 h-12 flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-white text-blue-600 border-slate-200'} rounded-2xl active:scale-95 transition-all border shadow-sm disabled:opacity-50`}>
                  <RefreshCw size={20} className={isRefreshing ? 'animate-spin' : ''} />
                </button>
              </div>

              <div className="flex flex-col md:flex-row gap-4 items-center">
                <div className="relative group flex-1 w-full">
                  <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-500 transition-colors" size={20} />
                  <input 
                    type="text" 
                    placeholder="Search by Institute Code, Name or Phone..." 
                    className={`w-full h-14 pl-14 pr-6 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-white focus:bg-slate-800' : 'bg-white border-slate-100 text-slate-800 focus:bg-slate-50'} border rounded-2xl outline-none font-bold shadow-premium transition-all focus:border-blue-500/50`} 
                    value={searchTerm} 
                    onChange={(e) => setSearchTerm(e.target.value)} 
                  />
                </div>

                <div className="flex items-center gap-3 w-full md:w-auto overflow-x-auto no-scrollbar pb-2 md:pb-0">
                  <div className="relative shrink-0">
                    <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                    <input 
                      type="month" 
                      className={`h-14 pl-12 pr-4 rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-100 text-slate-700'} font-bold text-xs outline-none shadow-premium focus:border-blue-500/50 transition-all`}
                      value={instFilterMonth}
                      onChange={(e) => setInstFilterMonth(e.target.value)}
                    />
                  </div>

                  <div className={`p-1.5 rounded-2xl ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-premium'} border flex gap-1 items-center shrink-0`}>
                    {[
                      { id: 'all', label: 'All', icon: <Layers size={14} /> },
                      { id: 'paid', label: 'Paid', icon: <CheckCircle2 size={14} /> },
                      { id: 'unpaid', label: 'Unpaid', icon: <AlertCircle size={14} /> }
                    ].map(btn => (
                      <button
                        key={btn.id}
                        onClick={() => setInstPaymentFilter(btn.id as any)}
                        className={`px-4 h-11 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-2 transition-all ${instPaymentFilter === btn.id ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20' : 'text-slate-400 hover:bg-slate-50'}`}
                      >
                        {btn.icon}
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Institute List */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {sortedInstitutions.map(inst => {
                  const config = (inst.config_json || {}) as any;
                  const isExpanded = expandedInstituteId === inst.id;
                  const instCode = config.institute_code || 'N/A';
                  
                  return (
                    <motion.div 
                      key={inst.id}
                      layout
                      className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-premium'} rounded-[2.5rem] border overflow-hidden transition-all`}
                    >
                      <div className="p-6">
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-4">
                            <div className={`w-14 h-14 rounded-2xl flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-blue-50 text-blue-500'} relative`}>
                              {inst.logo_url ? <img src={inst.logo_url} className="w-full h-full object-contain rounded-2xl" referrerPolicy="no-referrer" /> : <Building2 size={24} />}
                              
                              {/* Multi-select Checkbox Overlay */}
                              <button 
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const isSelected = selectedInstIds.includes(inst.id);
                                  if (isSelected) {
                                    setSelectedInstIds(prev => prev.filter(id => id !== inst.id));
                                  } else {
                                    setSelectedInstIds(prev => [...prev, inst.id]);
                                  }
                                }}
                                className={`absolute -top-2 -left-2 w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-all bg-white shadow-sm ${selectedInstIds.includes(inst.id) ? 'bg-blue-500 border-blue-500 text-white' : 'border-slate-200 text-transparent'}`}
                              >
                                <Check size={14} strokeWidth={4} />
                              </button>
                            </div>
                            <div>
                              <p className="text-[10px] font-black text-blue-500 uppercase tracking-widest leading-none mb-1">Code: {instCode}</p>
                              <h3 className={`font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto text-base leading-tight`}>{inst.name}</h3>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                             <button
                               onClick={(e) => {
                                 e.stopPropagation();
                                 if (onNavigateToVoiceBroadcast) {
                                   onNavigateToVoiceBroadcast([inst.id]);
                                 }
                               }} 
                               className="w-10 h-10 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center hover:bg-orange-100 transition-colors"
                             >
                               <Mic size={18} />
                             </button>
                             <a href={`tel:${inst.phone}`} onClick={e => e.stopPropagation()} className="w-10 h-10 rounded-xl bg-green-50 text-green-600 flex items-center justify-center hover:bg-green-100 transition-colors">
                               <PhoneCall size={18} />
                             </a>
                             <a href={`https://wa.me/${inst.phone?.replace('+', '')}`} onClick={e => e.stopPropagation()} target="_blank" rel="noopener noreferrer" className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center hover:bg-emerald-100 transition-colors">
                               <MessageCircle size={18} />
                             </a>
                          </div>
                        </div>

                        <div className="mt-6 flex items-center justify-between">
                          <div>
                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{inst.phone || 'No Phone'}</p>
                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">{inst.institution_type === 'choching' ? 'Choching' : inst.institution_type}</p>
                          </div>
                          <button 
                            onClick={() => setExpandedInstituteId(isExpanded ? null : inst.id)}
                            className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${isExpanded ? 'bg-slate-100 text-slate-600' : 'bg-blue-50 text-blue-600 hover:bg-blue-100'}`}
                          >
                            {isExpanded ? 'Hide Details' : 'Subscription'}
                          </button>
                        </div>

                        {isExpanded && (
                          <motion.div 
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            className="mt-6 pt-6 border-t border-slate-100 space-y-4"
                          >
                            <div className="grid grid-cols-2 gap-3">
                              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                                <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest mb-1">Package</p>
                                <p className="text-xs font-black text-slate-700">{(config as any).subscription_type || 'N/A'}</p>
                              </div>
                              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                                <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest mb-1">Status</p>
                                <p className={`text-xs font-black ${inst.is_active ? 'text-emerald-500' : 'text-red-500'}`}>{inst.is_active ? 'Active' : 'Expired/Blocked'}</p>
                              </div>
                            </div>
                            
                            <div className="p-4 rounded-2xl bg-blue-50/50 border border-blue-100/50">
                              <div className="flex items-center justify-between mb-3">
                                <span className="text-[10px] font-black text-slate-500 uppercase tracking-tighter">Subscription & Balance</span>
                                <CreditCard size={14} className="text-blue-400" />
                              </div>
                              <div className="space-y-3">
                                <div className="grid grid-cols-2 gap-3">
                                  <div className="space-y-1">
                                    <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">Balance</p>
                                    <div className="flex items-center justify-between bg-white p-2 rounded-xl border border-slate-100">
                                      <span className="text-sm font-black text-emerald-600">৳ {inst.balance || 0}</span>
                                      <button 
                                        onClick={() => setShowRechargeModal({ show: true, institution: inst })}
                                        className="w-6 h-6 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center hover:bg-emerald-500 hover:text-white transition-all"
                                      >
                                        <Plus size={14} />
                                      </button>
                                    </div>
                                  </div>
                                  <div className="space-y-1">
                                    <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">SMS Balance</p>
                                    <div className="flex items-center justify-between bg-white p-2 rounded-xl border border-slate-100">
                                      <span className="text-sm font-black text-blue-600">{inst.sms_balance || 0}</span>
                                      <button 
                                        onClick={() => setShowRechargeModal({ show: true, institution: inst })}
                                        className="w-6 h-6 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center hover:bg-blue-500 hover:text-white transition-all"
                                      >
                                        <Plus size={14} />
                                      </button>
                                    </div>
                                  </div>
                                </div>
                                <div className="flex justify-between text-[10px] font-bold text-slate-500 bg-slate-100/50 p-2 rounded-xl">
                                  <span>Expires On:</span>
                                  <span className="text-blue-600">{inst.subscription_end ? new Date(inst.subscription_end).toLocaleDateString('bn-BD') : 'N/A'}</span>
                                </div>
                              </div>
                            </div>

                            <button 
                              onClick={() => handleUserClick(inst as any)}
                              className="w-full py-3 bg-slate-100 text-slate-600 font-bold rounded-xl text-[10px] uppercase tracking-widest hover:bg-slate-200 transition-colors"
                            >
                              Manage Full Details
                            </button>
                          </motion.div>
                        )}
                      </div>
                    </motion.div>
                  );
                })}
              </div>

              {/* Floating Multi-select Action Bar */}
              <AnimatePresence>
                {selectedInstIds.length > 0 && (
                  <motion.div 
                    initial={{ y: 100, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 100, opacity: 0 }}
                    className="fixed bottom-28 sm:bottom-10 left-1/2 -translate-x-1/2 z-[500] w-[92%] max-w-2xl"
                  >
                    <div className="bg-[#1E3A8A] text-white p-4 sm:p-6 rounded-[2.5rem] shadow-2xl flex flex-col sm:flex-row items-center justify-between gap-4 border border-blue-400/20 backdrop-blur-md">
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-blue-500 rounded-2xl flex items-center justify-center font-black text-lg">
                          {selectedInstIds.length}
                        </div>
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-300">নির্বাচিত প্রতিষ্ঠান</p>
                          <h4 className="font-bold text-base leading-tight">গ্রুপ কমিউনিকেশন</h4>
                        </div>
                      </div>
                      
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <button 
                          onClick={() => {
                            const selected = madrasahs.filter(m => selectedInstIds.includes(m.id));
                            setCommsModal({ show: true, institutions: selected, type: 'sms' });
                          }}
                          className="flex-1 sm:flex-none h-12 px-6 bg-blue-500 hover:bg-blue-400 text-white rounded-xl font-black text-[10px] uppercase tracking-widest flex items-center justify-center gap-2 transition-all active:scale-95"
                        >
                          <MessageSquare size={16} /> SMS পাঠান
                        </button>
                        <button 
                          onClick={() => {
                            if (onNavigateToVoiceBroadcast) {
                              onNavigateToVoiceBroadcast(selectedInstIds);
                            } else {
                              if (awajVoices.length === 0) handleFetchAwajVoices();
                              const selected = madrasahs.filter(m => selectedInstIds.includes(m.id));
                              setCommsModal({ show: true, institutions: selected, type: 'voice' });
                            }
                          }}
                          className="flex-1 sm:flex-none h-12 px-6 bg-orange-500 hover:bg-orange-400 text-white rounded-xl font-black text-[10px] uppercase tracking-widest flex items-center justify-center gap-2 transition-all active:scale-95"
                        >
                          <Mic size={16} /> ভয়েস কল
                        </button>
                        <button 
                          onClick={() => setSelectedInstIds([])}
                          className="w-12 h-12 bg-white/10 hover:bg-white/20 text-white rounded-xl flex items-center justify-center transition-all active:scale-95 text-xs font-black"
                        >
                          X
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {view === 'approvals' && (
            <div className="space-y-5 sm:space-y-8 animate-in slide-in-from-bottom-5 duration-500">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h1 className={`text-xl sm:text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto tracking-tight truncate`}>পেমেন্ট ম্যানেজমেন্ট</h1>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider sm:tracking-widest mt-0.5 sm:mt-1 truncate">Approve and Manage Transactions</p>
                </div>
                <button onClick={handleRefresh} disabled={isRefreshing} className={`w-10 h-10 sm:w-12 sm:h-12 shrink-0 flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-white text-blue-600 border-slate-200'} rounded-xl sm:rounded-2xl active:scale-95 transition-all border shadow-sm disabled:opacity-50`}>
                   <RefreshCw size={18} className={isRefreshing ? 'animate-spin' : ''} />
                </button>
              </div>

              <div className={`p-3.5 sm:p-5 rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-blue-900/20 border-blue-800/50 text-blue-200' : 'bg-blue-50 border-blue-100 text-blue-800'}`}>
                <div className="flex items-start gap-2.5 sm:gap-3">
                  <AlertCircle size={20} className="text-blue-500 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <h4 className="text-xs sm:text-sm font-black mb-1">অটোমেটিক পেমেন্ট সিস্টেম</h4>
                    <p className="text-[11px] sm:text-xs font-bold opacity-80 leading-relaxed font-noto">
                      ইউজাররা যখন পেমেন্ট পেজে গিয়ে পরিমাণ লেখে, তখন একটি "অটো-পেমেন্টের অপেক্ষায়" রিকোয়েস্ট তৈরি হয়। তারা পেমেন্ট সম্পন্ন করলে Android Gateway অ্যাপের মাধ্যমে সেটি স্বয়ংক্রিয়ভাবে Approve হয়ে যাবে। 
                      <strong> আপনার ম্যানুয়ালি Approve করার দরকার নেই।</strong> শুধুমাত্র যদি কোনো কারণে Gateway কাজ না করে এবং ইউজার আপনাকে জানায়, তবেই TrxID মিলিয়ে ম্যানুয়ালি Approve করুন।
                    </p>
                  </div>
                </div>
              </div>

              <div className={`flex ${madrasah?.theme === 'dark' ? 'bg-slate-800' : 'bg-slate-100'} p-1 sm:p-1.5 rounded-xl sm:rounded-2xl gap-1`}>
                <button 
                  onClick={() => setPaymentTab('sms')}
                  className={`flex-1 min-h-[40px] py-2.5 sm:py-3.5 px-1.5 sm:px-3 rounded-lg sm:rounded-xl text-[10px] font-black uppercase tracking-normal sm:tracking-widest transition-all truncate ${paymentTab === 'sms' ? (madrasah?.theme === 'dark' ? 'bg-slate-700 text-blue-400 shadow-sm' : 'bg-white text-blue-600 shadow-sm') : 'text-slate-400'}`}
                >
                  SMS Recharge
                </button>
                <button 
                  onClick={() => {
                    setPaymentTab('voice');
                  }}
                  className={`flex-1 min-h-[40px] py-2.5 sm:py-3.5 px-1.5 sm:px-3 rounded-lg sm:rounded-xl text-[10px] font-black uppercase tracking-normal sm:tracking-widest transition-all truncate ${paymentTab === 'voice' ? (madrasah?.theme === 'dark' ? 'bg-slate-700 text-blue-400 shadow-sm' : 'bg-white text-blue-600 shadow-sm') : 'text-slate-400'}`}
                >
                  Voice Recharge
                </button>
                <button 
                  onClick={() => setPaymentTab('subscription')}
                  className={`flex-1 min-h-[40px] py-2.5 sm:py-3.5 px-1.5 sm:px-3 rounded-lg sm:rounded-xl text-[10px] font-black uppercase tracking-normal sm:tracking-widest transition-all truncate ${paymentTab === 'subscription' ? (madrasah?.theme === 'dark' ? 'bg-slate-700 text-blue-400 shadow-sm' : 'bg-white text-blue-600 shadow-sm') : 'text-slate-400'}`}
                >
                  Subscription
                </button>
              </div>
              
              {paymentTab === 'sms' && (
                <GlobalSmsTemplatesManager isDark={madrasah?.theme === 'dark'} />
              )}

              {paymentTab === 'voice' && (
                <div className="space-y-4">
                  <div className={`p-4 rounded-2xl border flex flex-col sm:flex-row items-center justify-between gap-3 ${madrasah?.theme === 'dark' ? 'bg-amber-900/20 border-amber-800/40 text-amber-200' : 'bg-amber-50 border-amber-200/80 text-amber-900'}`}>
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                        <Mic size={20} />
                      </div>
                      <div>
                        <h4 className="text-xs font-black font-noto">ইউজারদের রেকর্ডকৃত ভয়েস অডিও ফাইলস</h4>
                        <p className="text-[11px] font-bold opacity-80 font-noto">ইউজারদের রেকর্ড করা ভয়েস বার্তা প্লে করে শুনে অনুমোদন বা বাতিল করতে পারেন। ({pendingVoiceTemplates.length} টি পেন্ডিং)</p>
                      </div>
                    </div>
                    <button
                      onClick={() => fetchPendingVoiceTemplates(true)}
                      disabled={isFetchingPendingVoices}
                      className="w-full sm:w-auto px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-xl shadow-sm transition-all shrink-0 active:scale-95 cursor-pointer flex items-center justify-center gap-2 font-noto"
                    >
                      <RefreshCw size={14} className={isFetchingPendingVoices ? 'animate-spin' : ''} />
                      <span>রিফ্রেশ করুন</span>
                    </button>
                  </div>

                  {pendingVoiceTemplates.length > 0 && (
                    <div className="p-4 rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/20 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-black font-noto text-amber-900 dark:text-amber-200 flex items-center gap-2">
                          <AlertCircle size={15} className="text-amber-600" />
                          <span>অনুমোদনের অপেক্ষায় থাকা ভয়েস বার্তাসমূহ ({pendingVoiceTemplates.length})</span>
                        </h3>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {pendingVoiceTemplates.map((pv: any) => {
                          const pUrl = pv.file_url || pv.preview_url || pv.previewUrl || pv.url || pv.audio_url || '';
                          const isPPlaying = playingVoiceId === pv.id;
                          const pInstName = pv.institutions?.name || 'অজানা প্রতিষ্ঠান';
                          const isInternetOnly = pv.provider_status === 'internet_only';

                          return (
                            <div key={pv.id} className={`p-4 rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200 shadow-sm'} space-y-2.5`}>
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <h4 className="text-xs font-black font-noto truncate text-slate-800 dark:text-slate-100">{pv.title || 'শিরোনামহীন ভয়েস'}</h4>
                                  <p className="text-[10px] font-bold text-slate-400 font-noto truncate">{pInstName}</p>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <span className={`px-2 py-0.5 rounded text-[9px] font-black font-noto ${
                                    isInternetOnly
                                      ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300'
                                      : 'bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300'
                                  }`}>
                                    {isInternetOnly ? 'ইন্টারনেট ভয়েস (ফ্রি)' : 'জিএসএম ভয়েস'}
                                  </span>
                                  <span className="px-2 py-0.5 rounded text-[9px] font-black bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-noto">পেন্ডিং</span>
                                </div>
                              </div>

                              {pUrl ? (
                                <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 p-2 rounded-lg">
                                  <button
                                    type="button"
                                    onClick={() => togglePlayAdminVoice(pv.id, pUrl)}
                                    className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all shrink-0 cursor-pointer ${
                                      isPPlaying ? 'bg-amber-500 text-white animate-pulse' : 'bg-blue-600 text-white hover:bg-blue-700'
                                    }`}
                                    title={isPPlaying ? 'পজ' : 'প্লে'}
                                  >
                                    {isPPlaying ? <Pause size={16} /> : <Play size={16} className="ml-0.5" fill="currentColor" />}
                                  </button>
                                  <div className="flex-1 min-w-0">
                                    <span className="text-[11px] font-black font-noto block text-slate-700 dark:text-slate-200">
                                      {isPPlaying ? 'প্লে হচ্ছে...' : 'ভয়েস শুনুন'}
                                    </span>
                                    <span className="text-[9px] text-slate-400 font-mono">দৈর্ঘ্য: {pv.duration || 0} সে.</span>
                                  </div>
                                  <a href={pUrl} target="_blank" rel="noopener noreferrer" className="p-1.5 text-slate-400 hover:text-blue-600" title="নতুন ট্যাবে খুলুন">
                                    <ExternalLink size={13} />
                                  </a>
                                </div>
                              ) : (
                                <p className="text-[10px] text-amber-600 font-noto">⚠️ অডিও লিংক পাওয়া যায়নি</p>
                              )}

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => handleApproveVoiceTemplate(pv.id)}
                                  className="flex-1 py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black rounded-lg transition-all flex items-center justify-center gap-1 font-noto cursor-pointer"
                                >
                                  <CheckCircle2 size={13} />
                                  <span>অনুমোদন</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRejectVoiceTemplate(pv.id)}
                                  className="py-1.5 px-3 bg-rose-50 dark:bg-rose-950/40 text-rose-600 hover:bg-rose-100 text-[11px] font-black rounded-lg transition-all flex items-center justify-center gap-1 font-noto cursor-pointer border border-rose-200 dark:border-rose-900"
                                >
                                  <XCircle size={13} />
                                  <span>বাতিল</span>
                                </button>
                                {confirmDeleteVoiceId === pv.id ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={deletingVoiceId === pv.id}
                                      onClick={() => handleDeleteVoiceTemplate(pv)}
                                      className="py-1.5 px-2.5 bg-red-600 hover:bg-red-700 text-white text-[10px] font-black rounded-lg transition-all font-noto cursor-pointer flex items-center gap-1"
                                    >
                                      {deletingVoiceId === pv.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                                      <span>নিশ্চিত ডিলিট</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteVoiceId(null)}
                                      className="py-1.5 px-2 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-black rounded-lg font-noto cursor-pointer"
                                    >
                                      না
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteVoiceId(pv.id)}
                                    className="p-1.5 bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all cursor-pointer border border-slate-200 dark:border-slate-700"
                                    title="ফাইল ও টেমপ্লেট সম্পূর্ণ মুছুন"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* SuperAdmin Internet Voice Call History & Old Storage Cleanup */}
                  <div className={`p-4 rounded-2xl border space-y-3 ${madrasah?.theme === 'dark' ? 'bg-slate-900/70 border-slate-700' : 'bg-white border-emerald-200/80 shadow-sm'}`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                          <Wifi size={18} />
                        </div>
                        <div>
                          <h4 className="text-xs font-black font-noto text-slate-900 dark:text-slate-100">
                            ইন্টারনেট ভয়েস কল হিস্ট্রি ও স্টোরেজ ক্লিনআপ ({adminInternetHistory.length})
                          </h4>
                          <p className="text-[11px] font-bold text-slate-500 font-noto">
                            ডাটাবেস হালকা রাখতে ৩০ বা ৬০ দিনের পুরনো ইন্টারনেট ভয়েস কল লগ মুছে ফেলুন।
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmCleanupMode({ type: 'days', days: 30 })}
                          disabled={isCleaningInternetHistory}
                          className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black font-noto flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                        >
                          <Trash2 size={13} />
                          <span>৩০ দিনের পুরনো ইন্টারনেট কল হিস্ট্রি মুছুন</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCleanupMode({ type: 'days', days: 60 })}
                          disabled={isCleaningInternetHistory}
                          className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black font-noto transition-all cursor-pointer active:scale-95"
                        >
                          ৬০ দিন+
                        </button>
                        <button
                          type="button"
                          onClick={() => fetchAdminInternetHistory(true)}
                          disabled={isFetchingAdminInternetHistory}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 text-[11px] font-black font-noto flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw size={13} className={isFetchingAdminInternetHistory ? 'animate-spin' : ''} />
                          <span>রিফ্রেশ</span>
                        </button>
                      </div>
                    </div>

                    {confirmCleanupMode && (
                      <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-rose-800 dark:text-rose-200 font-noto">
                          {confirmCleanupMode.type === 'days'
                            ? `আপনি কি ${confirmCleanupMode.days} দিনের চেয়ে পুরনো সকল ইন্টারনেট ভয়েস কল রেকর্ড স্থায়ীভাবে মুছতে চান?`
                            : `আপনি কি "${confirmCleanupMode.title}" কলের সকল হিস্ট্রি রেকর্ড মুছে ফেলতে চান?`}
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleCleanupOldInternetCalls}
                            disabled={isCleaningInternetHistory}
                            className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black font-noto flex items-center gap-1 cursor-pointer"
                          >
                            {isCleaningInternetHistory && <Loader2 size={12} className="animate-spin" />}
                            <span>হ্যাঁ, মুছুন</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCleanupMode(null)}
                            className="px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-black font-noto cursor-pointer"
                          >
                            বাতিল
                          </button>
                        </div>
                      </div>
                    )}

                    {adminInternetHistory.length > 0 && (
                      <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                        {adminInternetHistory.slice(0, 30).map((item) => (
                          <div key={item.call_id} className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="font-black text-slate-800 dark:text-slate-100 font-noto truncate">{item.title}</span>
                                <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/40 px-1.5 py-0.5 rounded font-noto shrink-0">
                                  {item.received_count}/{item.total_sent} রিসিভ
                                </span>
                              </div>
                              <p className="text-[10px] font-bold text-slate-400 font-noto truncate">
                                {item.institution_name} • {item.created_at ? new Date(item.created_at).toLocaleString('bn-BD') : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setConfirmCleanupMode({ type: 'call', callId: item.call_id, title: item.title })}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-all cursor-pointer shrink-0"
                              title="এই কলের হিস্ট্রি মুছুন"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-4 sm:space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <h2 className="text-[11px] font-black text-slate-400 uppercase tracking-wider sm:tracking-[0.2em] flex items-center gap-2">
                       <AlertCircle size={14} className="text-amber-400 shrink-0" /> Pending Requests ({paymentTab === 'sms' ? 'SMS' : paymentTab === 'voice' ? 'Voice' : 'Subscription'})
                    </h2>
                  {pendingTrans.filter(tr => filterTransactionByTab(tr, paymentTab)).length > 0 && (
                    <button
                      onClick={() => setBulkDeleteTab(paymentTab)}
                      className="text-[10px] font-black uppercase tracking-wider text-rose-500 hover:text-white bg-rose-500/10 hover:bg-rose-500 px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 shrink-0"
                    >
                      <Trash2 size={12} /> Delete All Pending
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
                  {pendingTrans.filter(tr => filterTransactionByTab(tr, paymentTab)).length > 0 ? pendingTrans.filter(tr => filterTransactionByTab(tr, paymentTab)).map(tr => (
                    <div key={tr.id} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-premium'} p-4 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] border space-y-4 sm:space-y-5 animate-in slide-in-from-left-4 min-w-0`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-col min-w-0">
                            <div className="bg-emerald-500/10 text-emerald-600 px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl sm:rounded-2xl text-base sm:text-lg font-black w-fit">
                                {correctionAmounts[tr.id] ? correctionAmounts[tr.id] : tr.amount} ৳
                            </div>
                            {tr.metadata?.expected_amount && Number(tr.metadata.expected_amount) !== (correctionAmounts[tr.id] ? Number(correctionAmounts[tr.id]) : Number(tr.amount)) && (
                              <div className="text-[9px] font-black text-rose-500 mt-1 px-1">
                                Expected Fee: {tr.metadata.expected_amount} ৳
                              </div>
                            )}
                            {tr.metadata?.requested_amount && Number(tr.metadata.requested_amount) !== (correctionAmounts[tr.id] ? Number(correctionAmounts[tr.id]) : Number(tr.amount)) && (
                              <div className="text-[9px] font-black text-slate-400 mt-0.5 px-1">
                                Requested: {tr.metadata.requested_amount} ৳
                              </div>
                            )}
                            {tr.module === 'subscription' && tr.institutions?.custom_subscription_fee && (
                              <div className="text-[9px] font-black text-blue-500 mt-0.5 px-1">
                                Fee: {tr.institutions.custom_subscription_fee} ৳ / month
                              </div>
                            )}
                          </div>
                          <div className="text-[10px] font-black text-slate-400 uppercase flex items-center gap-1.5 shrink-0">
                             <Clock size={12} /> {new Date(tr.created_at).toLocaleDateString('bn-BD')}
                          </div>
                        </div>
                      <div className="px-0.5 space-y-2 min-w-0">
                        <div className={`flex items-start justify-between gap-2`}>
                          <p className={`text-base sm:text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto leading-tight break-words min-w-0 flex-1`}>
                            {tr.institutions?.config_json?.institute_code ? `[${tr.institutions.config_json.institute_code}] ` : ''}{tr.institutions?.name}
                          </p>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {tr.institution_id && (
                              <button
                                type="button"
                                onClick={() => {
                                  const matched = madrasahs.find(m => m.id === tr.institution_id) || (tr.institutions ? { ...tr.institutions, id: tr.institution_id } : null);
                                  if (matched) handleUserClick(matched as any, 'support');
                                }}
                                title="সেটআপ / এক্সেল"
                                className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-600 hover:bg-indigo-100 text-[10px] font-black flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <FileSpreadsheet size={12} />
                                <span>সেটআপ</span>
                              </button>
                            )}
                            {tr.institutions?.reve_api_key && (
                              <span className={`px-2 py-1 text-[9px] font-black uppercase tracking-wider rounded-lg border ${madrasah?.theme === 'dark' ? 'bg-purple-500/10 text-purple-400 border-purple-500/20' : 'bg-purple-50 text-purple-600 border-purple-100'} whitespace-nowrap`}>
                                Masking
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-col gap-1 min-w-0">
                           {tr.description && (
                             <p className={`text-[10px] font-bold ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-blue-600'} uppercase tracking-tight mb-1 break-words`}>
                                {tr.description}
                             </p>
                           )}
                           {tr.module === 'subscription' && tr.metadata?.months && (
                             <div className="flex flex-wrap gap-1 mb-2">
                               {tr.metadata.months.map((m: string) => (
                                 <span key={m} className={`px-1.5 py-0.5 ${madrasah?.theme === 'dark' ? 'bg-blue-900/30 text-blue-300 border-blue-800' : 'bg-blue-50 text-blue-600 border-blue-100'} text-[8px] font-black rounded-md border uppercase`}>
                                   {m}
                                 </span>
                               ))}
                             </div>
                           )}
                           <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider break-all">TrxID: <span className="text-blue-500 font-mono">{tr.transaction_id}</span></p>
                           <p className={`text-xs font-black flex items-center gap-2 ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>
                               <Smartphone size={14} className="text-blue-500 shrink-0" /> 
                               বিকাশ নম্বর: <span className="font-mono break-all">{tr.sender_phone || 'N/A'}</span>
                           </p>
                        </div>
                      </div>
                      
                      <div className={`flex items-center justify-between gap-3 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'} p-3 sm:p-4 rounded-xl sm:rounded-2xl border`}>
                        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                           <div className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center ${smsEnabledMap[tr.id] ? 'bg-blue-500/20 text-blue-500' : 'bg-slate-200 text-slate-400'}`}>
                              <MessageSquare size={16} />
                           </div>
                           <span className="text-[10px] font-black text-slate-500 font-noto leading-snug">অ্যাপ্রুভ হলে SMS পাঠান</span>
                        </div>
                        <button onClick={() => toggleSmsForRequest(tr.id)} className="transition-all active:scale-90 shrink-0">
                           {smsEnabledMap[tr.id] ? (
                             <ToggleRight className="text-blue-500" size={32} />
                           ) : (
                             <ToggleLeft className="text-slate-300" size={32} />
                           )}
                        </button>
                      </div>

                      <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-2">
                           <div className="space-y-1">
                              <p className="text-[9px] font-black text-slate-400 font-noto px-1">টাকার পরিমাণ সংশোধন (প্রয়োজন হলে)</p>
                              <input 
                                type="number" 
                                disabled={approvingIds.has(tr.id)}
                                className={`w-full h-11 sm:h-12 px-4 sm:px-6 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-slate-900'} border rounded-xl sm:rounded-2xl font-black text-sm text-center outline-none focus:border-blue-500/30 disabled:opacity-50 transition-all`} 
                                value={correctionAmounts[tr.id] || ''} 
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCorrectionAmounts({...correctionAmounts, [tr.id]: val});
                                  if (paymentTab === 'sms' && tr.module === 'sms') {
                                    const currentType = smsRatesTypeMap[tr.id] || 'non_masking';
                                    let rate = Number(tr.institutions?.sms_rate);
                                    if (!rate || rate <= 0) {
                                      rate = currentType === 'masking' ? (systemGlobalSettings?.sms_provider_config?.masking_rate || 0.55) : (systemGlobalSettings?.sms_provider_config?.non_masking_rate || 0.35);
                                    }
                                    setSmsToCredit({...smsToCredit, [tr.id]: String(Math.ceil((Number(val) || tr.amount) / Number(rate)))});
                                  }
                                }} 
                                placeholder={`Amount Correction (Original: ${tr.amount})`} 
                              />
                           </div>
                           {paymentTab === 'sms' && !tr.description?.toLowerCase().includes('subscription') && tr.module !== 'subscription' && (
                             <div className="flex flex-col gap-2">
                               <div className="space-y-1">
                                  <p className="text-[9px] font-black text-slate-400 font-noto px-1">রেট ধরণ</p>
                                  <div className={`flex p-1 rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
                                     <button 
                                       onClick={() => {
                                         const newType = 'non_masking';
                                         let rate = Number(tr.institutions?.sms_rate);
                                         if (!rate || rate <= 0) {
                                           rate = systemGlobalSettings?.sms_provider_config?.non_masking_rate || 0.35;
                                         }
                                         setSmsRatesTypeMap({...smsRatesTypeMap, [tr.id]: newType});
                                         setSmsToCredit({...smsToCredit, [tr.id]: String(Math.ceil((Number(correctionAmounts[tr.id]) || tr.amount) / rate))});
                                       }}
                                       className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase transition-all ${smsRatesTypeMap[tr.id] === 'non_masking' ? (madrasah?.theme === 'dark' ? 'bg-blue-600 text-white' : 'bg-blue-600 text-white shadow-md') : 'text-slate-400'}`}
                                     >
                                       Non-Masking
                                     </button>
                                     <button 
                                       onClick={() => {
                                         const newType = 'masking';
                                         let rate = Number(tr.institutions?.sms_rate);
                                         if (!rate || rate <= 0) {
                                           rate = systemGlobalSettings?.sms_provider_config?.masking_rate || 0.55;
                                         }
                                         setSmsRatesTypeMap({...smsRatesTypeMap, [tr.id]: newType});
                                         setSmsToCredit({...smsToCredit, [tr.id]: String(Math.ceil((Number(correctionAmounts[tr.id]) || tr.amount) / rate))});
                                       }}
                                       className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase transition-all ${smsRatesTypeMap[tr.id] === 'masking' ? (madrasah?.theme === 'dark' ? 'bg-purple-600 text-white' : 'bg-purple-600 text-white shadow-md') : 'text-slate-400'}`}
                                     >
                                       Masking
                                     </button>
                                  </div>
                               </div>
                               <div className="space-y-1">
                                  <p className="text-[9px] font-black text-slate-400 font-noto px-1">SMS সংখ্যা</p>
                                  <input 
                                    type="number" 
                                    disabled={approvingIds.has(tr.id)}
                                    className={`w-full h-11 sm:h-12 px-4 sm:px-6 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-slate-900'} border rounded-xl sm:rounded-2xl font-black text-sm text-center outline-none focus:border-blue-500/30 disabled:opacity-50 transition-all`} 
                                    value={smsToCredit[tr.id] || ''} 
                                    onChange={(e) => setSmsToCredit({...smsToCredit, [tr.id]: e.target.value})} 
                                    placeholder="SMS Quantity" 
                                  />
                               </div>
                             </div>
                           )}
                        </div>
                        <button 
                          onClick={() => approveTransaction(tr)} 
                          disabled={approvingIds.has(tr.id) || (paymentTab === 'sms' && !tr.description?.toLowerCase().includes('subscription') && tr.module !== 'subscription' && !smsToCredit[tr.id])}
                          className={`w-full h-12 sm:h-14 font-black rounded-xl sm:rounded-2xl text-sm active:scale-95 transition-all flex items-center justify-center gap-2 ${tr.transaction_id?.startsWith('PENDING_') ? 'bg-amber-100 text-amber-700 hover:bg-amber-200 shadow-sm border border-amber-200' : 'bg-blue-600 text-white shadow-lg shadow-blue-600/20 disabled:bg-slate-300 disabled:shadow-none'}`}
                        >
                          {approvingIds.has(tr.id) ? <Loader2 className="animate-spin" size={20} /> : <><CheckCircle size={18} /> {tr.transaction_id?.startsWith('PENDING_') ? 'ম্যানুয়ালি অনুমোদন দিন' : 'অনুমোদন দিন'}</>}
                        </button>
                        {tr.transaction_id?.startsWith('PENDING_') && (
                          <p className="text-[9px] font-bold text-amber-600/80 text-center uppercase tracking-wider">অটো-পেমেন্টের অপেক্ষায়</p>
                        )}
                        <button 
                          onClick={() => setRejectConfirm(tr)} 
                          disabled={approvingIds.has(tr.id)}
                          className={`w-full h-11 sm:h-12 ${madrasah?.theme === 'dark' ? 'bg-red-500/10 text-red-400 border-red-500/20' : 'bg-red-50 text-red-500 border-red-100'} font-black rounded-xl sm:rounded-2xl text-xs active:scale-95 transition-all border disabled:opacity-50`}
                        >
                          রিকোয়েস্ট বাতিল করুন
                        </button>
                      </div>
                    </div>
                  )) : (
                    <div className={`col-span-full text-center py-14 sm:py-24 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-200'} rounded-2xl sm:rounded-[2.5rem] border-2 border-dashed`}>
                      <div className="w-14 h-14 sm:w-16 sm:h-16 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-3 sm:mb-4">
                        <AlertCircle size={26} className="text-slate-300" />
                      </div>
                      <p className="text-slate-400 text-[10px] font-black uppercase tracking-widest">No Pending Requests</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-4 sm:space-y-6 pt-6 sm:pt-8 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                   <h2 className="text-[11px] font-black text-slate-400 uppercase tracking-wider sm:tracking-[0.2em] flex items-center gap-2 font-noto">
                      <History size={14} className="text-blue-400 shrink-0" /> বিগত ৩০ দিনের ইতিহাস ({paymentTab === 'sms' ? 'SMS' : paymentTab === 'voice' ? 'Voice' : 'Subscription'})
                   </h2>
                   <span className="text-[10px] font-black text-slate-400 bg-slate-100 dark:bg-slate-800 px-3 py-1 rounded-full border dark:border-slate-700 font-noto shrink-0">
                      গত ৩০ দিন
                   </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                  {transactionHistory.filter(tr => filterTransactionByTab(tr, paymentTab) && isWithinLast30Days(tr.created_at)).length > 0 ? transactionHistory.filter(tr => filterTransactionByTab(tr, paymentTab) && isWithinLast30Days(tr.created_at)).map(tr => (
                    <div key={tr.id} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-premium'} p-3.5 sm:p-5 rounded-2xl sm:rounded-[2rem] border flex items-center justify-between gap-3 group hover:border-blue-500/30 transition-all min-w-0`}>
                       <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 mb-1">
                             <p className={`text-base sm:text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} leading-none`}>{tr.amount} ৳</p>
                             <span className={`text-[8px] font-black uppercase px-2 py-0.5 rounded-full ${tr.status === 'approved' ? 'bg-emerald-500/10 text-emerald-500' : 'bg-red-500/10 text-red-500'}`}>
                                {tr.status}
                             </span>
                          </div>
                          <p className={`text-xs font-black ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-700'} font-noto truncate`}>
                             {tr.institutions?.config_json?.institute_code ? `[${tr.institutions.config_json.institute_code}] ` : ''}{tr.institutions?.name}
                          </p>
                          <p className="text-[10px] font-bold text-slate-400 mt-1 flex items-center gap-1.5 flex-wrap">
                             <Smartphone size={10} className="shrink-0" /> {tr.sender_phone || 'N/A'}
                             {tr.sms_count && <span className="text-blue-500 font-black">({tr.sms_count} SMS)</span>}
                          </p>
                          <div className="flex items-center gap-2 mt-1.5 text-slate-400">
                             <Clock size={10} />
                             <p className="text-[9px] font-bold">{new Date(tr.created_at).toLocaleDateString('bn-BD')}</p>
                          </div>
                       </div>
                       <div className="text-right shrink-0 max-w-[110px] sm:max-w-[140px]">
                          <p className="text-[8px] font-black text-slate-300 uppercase tracking-tighter">TrxID</p>
                          <p className="text-[10px] font-black text-blue-500 font-mono uppercase leading-tight break-all">{tr.transaction_id}</p>
                       </div>
                    </div>
                  )) : (
                    <div className={`col-span-full text-center py-14 sm:py-20 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-200'} rounded-2xl sm:rounded-[2.5rem] border-2 border-dashed`}>
                       <p className="text-slate-400 text-[10px] font-black uppercase tracking-wider font-noto">বিগত ৩০ দিনে কোনো ইতিহাস পাওয়া যায়নি</p>
                    </div>
                  )}
                </div>
                {hasMoreHistory && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={handleLoadMoreHistory}
                      disabled={loadingMoreHistory}
                      className={`px-6 py-3 rounded-2xl text-xs font-black font-noto flex items-center gap-2 border transition-all active:scale-95 cursor-pointer disabled:opacity-60 ${
                        madrasah?.theme === 'dark'
                          ? 'bg-slate-800 border-slate-700 text-blue-400 hover:bg-slate-700'
                          : 'bg-white border-slate-200 text-blue-600 hover:bg-slate-50 shadow-sm'
                      }`}
                    >
                      {loadingMoreHistory ? <Loader2 size={14} className="animate-spin" /> : <History size={14} />}
                      <span>{loadingMoreHistory ? 'লোড হচ্ছে...' : 'আরও দেখুন (Load More)'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {view === 'details' && selectedUser && (
             <div className="animate-in slide-in-from-right-10 duration-500 pb-24 space-y-5 sm:space-y-8 pt-1 sm:pt-2 min-w-0">
                {/* Header */}
                <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                   <button onClick={() => { activeDetailsRequestIdRef.current = null; setIsLoadingUserDetails(false); setView('list'); }} className={`w-11 h-11 sm:w-12 sm:h-12 shrink-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 hover:bg-slate-700' : 'bg-white text-blue-600 border-slate-200 hover:bg-slate-50'} rounded-xl sm:rounded-2xl flex items-center justify-center active:scale-95 transition-all border shadow-sm`}>
                      <ArrowLeft size={20} strokeWidth={2.5} />
                   </button>
                   <div className="min-w-0 flex-1">
                      <h1 className={`text-lg sm:text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto truncate tracking-tight`}>Institution Details</h1>
                      <p className="text-[10px] md:text-xs font-bold text-slate-400 uppercase tracking-wider sm:tracking-widest mt-0.5 truncate">ID: {selectedUser.id}</p>
                   </div>
                </div>

                <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 shadow-none' : 'bg-white border-slate-200 shadow-premium'} rounded-2xl sm:rounded-3xl md:rounded-[2.5rem] p-3.5 sm:p-6 md:p-8 border space-y-5 sm:space-y-8 min-w-0`}>
                   {/* Profile Header */}
                   <div className="flex flex-col md:flex-row items-center gap-4 sm:gap-6 md:gap-8 text-center md:text-left min-w-0">
                      <div className={`w-20 h-20 sm:w-24 sm:h-24 md:w-28 md:h-28 shrink-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-white'} rounded-2xl sm:rounded-[2rem] flex items-center justify-center border-4 shadow-xl overflow-hidden relative group`}>
                         {selectedUser.logo_url ? <img src={selectedUser.logo_url} className="w-full h-full object-contain" /> : <UserIcon size={40} className="text-slate-300 sm:w-12 sm:h-12" />}
                         <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-sm cursor-pointer">
                            <Camera size={22} className="text-white" />
                         </div>
                      </div>
                      <div className="flex-1 min-w-0 space-y-2.5 sm:space-y-3.5 w-full">
                        <h2 className={`text-xl sm:text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto leading-tight tracking-tight break-words`}>{selectedUser.name}</h2>
                        <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 sm:gap-2.5">
                          {Boolean((selectedUser.config_json as any)?.parent_institution_id || (selectedUser.config_json as any)?.is_branch) && (
                            <div className="px-3 sm:px-4 py-1 sm:py-1.5 rounded-full text-[10px] sm:text-[11px] font-black uppercase tracking-normal sm:tracking-wider flex items-center gap-1.5 border bg-purple-500/15 text-purple-600 dark:text-purple-300 border-purple-300 dark:border-purple-800">
                               <GitFork size={13} className="text-purple-600 dark:text-purple-400 shrink-0" />
                               <span>শাখা অ্যাকাউন্ট (Branch)</span>
                            </div>
                          )}
                          <div className={`px-3 sm:px-4 py-1 sm:py-1.5 rounded-full text-[10px] sm:text-[11px] font-black uppercase tracking-normal sm:tracking-wider flex items-center gap-1.5 border ${editActive ? (madrasah?.theme === 'dark' ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20' : 'bg-emerald-50 text-emerald-600 border-emerald-200') : (madrasah?.theme === 'dark' ? 'bg-red-500/10 text-red-500 border-red-500/20' : 'bg-red-50 text-red-600 border-red-200')}`}>
                             <Activity size={13} className="shrink-0" /> {editActive ? 'Active Portal' : 'Access Restricted'}
                          </div>
                          <div className={`px-3 sm:px-4 py-1 sm:py-1.5 rounded-full text-[10px] sm:text-[11px] font-black uppercase tracking-normal sm:tracking-wider flex items-center gap-1.5 border ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                             {editInstitutionType || 'Institution'}
                          </div>
                        </div>
                      </div>
                   </div>

                   {/* Stats Grid */}
                   <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                      <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border flex flex-col justify-center min-w-0 group hover:border-blue-500/30 transition-all`}>
                         <p className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest mb-1 truncate">
                           {selectedUserChildBranches.length > 0 ? 'Total Students (সকল শাখা সহ)' : 'Students'}
                         </p>
                         <h5 className={`text-xl sm:text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} flex items-baseline gap-1 flex-wrap`}>
                           {selectedUserChildBranches.length > 0 ? ((selectedUser.student_count ?? userStats.students) || 0) : userStats.students}
                           {selectedUserChildBranches.length > 0 && Number((selectedUser.config_json as any)?.student_limit || 0) > 0 && (
                             <span className="text-xs sm:text-sm font-bold text-slate-400">
                               / {(selectedUser.config_json as any).student_limit}
                             </span>
                           )}
                         </h5>
                         {selectedUserChildBranches.length > 0 && (
                           <div className="space-y-0.5 mt-1">
                             <p className="text-[9px] font-bold text-slate-400 leading-snug">
                               মেইন ক্যাম্পাস: {selectedUser.direct_student_count ?? userStats.students} জন | শাখাগুলো: {Math.max(0, ((selectedUser.student_count ?? userStats.students) - (selectedUser.direct_student_count ?? userStats.students)))} জন
                             </p>
                             {Number((selectedUser.config_json as any)?.student_limit || 0) > 0 && (
                               <p className={`text-[9px] font-black ${((selectedUser.student_count ?? userStats.students) || 0) >= Number((selectedUser.config_json as any).student_limit) ? 'text-rose-500' : 'text-emerald-600'}`}>
                                 {((selectedUser.student_count ?? userStats.students) || 0) >= Number((selectedUser.config_json as any).student_limit)
                                   ? '⚠️ সমন্বিত কোটা পূর্ণ'
                                   : `কোটা বাকি: ${Math.max(0, Number((selectedUser.config_json as any).student_limit) - ((selectedUser.student_count ?? userStats.students) || 0))} জন`}
                               </p>
                             )}
                           </div>
                         )}
                      </div>
                      <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border flex flex-col justify-center min-w-0 group hover:border-blue-500/30 transition-all`}>
                         <p className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest mb-1 truncate">
                           {selectedUserChildBranches.length > 0 ? 'Total Teachers (সকল শাখা সহ)' : 'Classes'}
                         </p>
                         <h5 className={`text-xl sm:text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                           {selectedUserChildBranches.length > 0 ? (selectedUser.teacher_count ?? 'N/A') : userStats.classes}
                         </h5>
                         {selectedUserChildBranches.length > 0 && (
                           <p className="text-[9px] font-bold text-slate-400 mt-1 leading-snug">
                             মেইন ক্যাম্পাস: {selectedUser.direct_teacher_count ?? 'N/A'} জন | শ্রেণি: {userStats.classes}
                           </p>
                         )}
                      </div>
                      <div className={`${madrasah?.theme === 'dark' ? 'bg-blue-500/10 border-blue-500/20' : 'bg-blue-50 border-blue-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border flex flex-col justify-center min-w-0 group hover:border-blue-500/50 transition-all`}>
                         <p className="text-[9px] sm:text-[10px] font-black text-blue-500 uppercase tracking-wider sm:tracking-widest mb-1 truncate">SMS Balance</p>
                         <h5 className={`text-xl sm:text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-blue-600'} break-words`}>{selectedUser.sms_balance || 0}</h5>
                         {selectedUserChildBranches.length > 0 && (
                           <p className="text-[9px] font-bold text-blue-400 mt-1">
                             সকল শাখার জন্য শেয়ার্ড
                           </p>
                         )}
                      </div>
                      <div className={`${madrasah?.theme === 'dark' ? 'bg-emerald-500/10 border-emerald-500/20' : 'bg-emerald-50 border-emerald-100'} p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border flex flex-col justify-center min-w-0 group hover:border-emerald-500/50 transition-all`}>
                         <p className="text-[9px] sm:text-[10px] font-black text-emerald-500 uppercase tracking-wider sm:tracking-widest mb-1 truncate">Voice Balance</p>
                         <h5 className={`text-xl sm:text-2xl md:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-emerald-400' : 'text-emerald-600'} break-words`}>৳ {Number(selectedUser.balance || 0).toFixed(2)}</h5>
                         {selectedUserChildBranches.length > 0 && (
                           <p className="text-[9px] font-bold text-emerald-500 mt-1">
                             সকল শাখার জন্য শেয়ার্ড
                           </p>
                         )}
                      </div>
                   </div>

                   {/* Branch Accounts List Section for Main Account */}
                   {selectedUserChildBranches.length > 0 && (
                      <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900/90 border-slate-800' : 'bg-purple-50/40 border-purple-100 shadow-sm'} p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-6`}>
                         <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-start sm:items-center gap-3 min-w-0">
                               <div className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-xl sm:rounded-2xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                                  <GitFork size={18} />
                               </div>
                               <div className="min-w-0">
                                  <h3 className={`text-sm sm:text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto flex flex-wrap items-center gap-2`}>
                                     <span>শাখা অ্যাকাউন্টসমূহ (Child Branches)</span>
                                     <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-purple-500/15 text-purple-600 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                                        {selectedUserChildBranches.length} টি শাখা
                                     </span>
                                  </h3>
                                  <p className="text-[10px] font-bold text-slate-400 tracking-normal sm:tracking-wider mt-0.5">
                                     এই মেইন অ্যাকাউন্টের সকল শাখার ডাটা ও বিস্তারিত তালিকা
                                  </p>
                               </div>
                            </div>
                            <div className="flex items-center gap-2">
                               <span className="text-[11px] sm:text-xs font-black text-purple-600 dark:text-purple-400 bg-purple-100 dark:bg-purple-900/30 px-3 py-1.5 rounded-xl border border-purple-200 dark:border-purple-800">
                                  মোট শাখা শিক্ষার্থী: {selectedUserChildBranches.reduce((sum, b) => sum + (b.student_count || b.direct_student_count || 0), 0).toLocaleString('bn-BD')} জন
                               </span>
                            </div>
                         </div>

                         {/* Branch Cards Grid */}
                         <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                            {selectedUserChildBranches.map((branch) => {
                               const bCode = (branch.config_json as any)?.institute_code || branch.id.slice(0, 8);
                               const bStudents = branch.student_count ?? branch.direct_student_count ?? 0;
                               const bTeachers = branch.teacher_count ?? branch.direct_teacher_count ?? 0;

                               return (
                                  <div
                                     key={branch.id}
                                     className={`${
                                        madrasah?.theme === 'dark' ? 'bg-slate-800/80 border-slate-700/80 hover:border-purple-500/50' : 'bg-white border-purple-100 shadow-sm hover:border-purple-300'
                                     } p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border transition-all duration-300 flex flex-col justify-between space-y-3.5 sm:space-y-4 min-w-0`}
                                  >
                                     <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-2.5 sm:gap-3">
                                        <div className="flex items-center gap-3 min-w-0 flex-1">
                                           <div className={`w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl shrink-0 flex items-center justify-center border overflow-hidden ${
                                              madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-purple-50 border-purple-100'
                                           }`}>
                                              {branch.logo_url ? (
                                                 <img src={branch.logo_url} alt={branch.name} className="w-full h-full object-contain" />
                                              ) : (
                                                 <Building2 size={20} className="text-purple-500" />
                                              )}
                                           </div>
                                           <div className="min-w-0 flex-1">
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                 <span className="text-[10px] font-black text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-900/30 px-2 py-0.5 rounded-md font-mono border border-purple-200 dark:border-purple-800">
                                                    [{bCode}]
                                                 </span>
                                                 <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md ${
                                                    branch.is_active ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20' : 'bg-red-500/10 text-red-500 border border-red-500/20'
                                                 }`}>
                                                    {branch.is_active ? 'Active' : 'Restricted'}
                                                 </span>
                                              </div>
                                              <h4 className={`text-sm sm:text-base font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'} font-noto truncate mt-0.5`}>
                                                 {branch.name}
                                              </h4>
                                              <p className="text-[10px] font-bold text-slate-400 truncate">
                                                 {branch.phone || 'ফোন নম্বর নেই'}
                                              </p>
                                           </div>
                                        </div>

                                        <button
                                           onClick={() => handleUserClick(branch)}
                                           className="w-full sm:w-auto shrink-0 px-3.5 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-[10px] font-black uppercase tracking-wider shadow-sm active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                        >
                                           <Eye size={13} />
                                           <span>ভিউ প্রোফাইল</span>
                                        </button>
                                     </div>

                                     {/* Stats Row */}
                                     <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-3 border-t border-slate-100 dark:border-slate-700/50 text-center">
                                        <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800">
                                           <p className="text-[8px] font-black text-slate-400 uppercase">শিক্ষার্থী</p>
                                           <p className={`text-sm font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'}`}>
                                              {bStudents.toLocaleString('bn-BD')}
                                           </p>
                                        </div>
                                        <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800">
                                           <p className="text-[8px] font-black text-slate-400 uppercase">শিক্ষক</p>
                                           <p className={`text-sm font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'}`}>
                                              {bTeachers.toLocaleString('bn-BD')}
                                           </p>
                                        </div>
                                        <div className="p-2 rounded-xl bg-blue-50/50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800">
                                           <p className="text-[8px] font-black text-blue-500 uppercase">SMS</p>
                                           <p className="text-sm font-black text-blue-600 dark:text-blue-400">
                                              {branch.sms_balance || 0}
                                           </p>
                                        </div>
                                        <div className="p-2 rounded-xl bg-emerald-50/50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800">
                                           <p className="text-[8px] font-black text-emerald-500 uppercase">Voice</p>
                                           <p className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                                              ৳{Number(branch.balance || 0).toFixed(1)}
                                           </p>
                                        </div>
                                     </div>
                                  </div>
                               );
                            })}
                         </div>
                      </div>
                   )}

                   {/* Tab Navigation — 2-col grid on mobile, 3-col on sm, wrapping pill bar on lg */}
                   <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-center gap-2">
                      <button 
                        onClick={() => setDetailsTab('institution')}
                        className={`min-h-[42px] px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl font-black text-[11px] font-noto tracking-normal lg:tracking-wider transition-all flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 min-w-0 ${detailsTab === 'institution' ? (madrasah?.theme === 'dark' ? 'bg-blue-500 text-white shadow-lg shadow-blue-500/20' : 'bg-blue-600 text-white shadow-lg shadow-blue-600/20') : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-slate-200')}`}
                      >
                         <Building2 size={15} className="shrink-0" /> <span className="truncate">{lang === 'bn' ? 'প্রতিষ্ঠান তথ্য' : 'Institution Info'}</span>
                      </button>
                      <button 
                        onClick={() => setDetailsTab('api')}
                        className={`min-h-[42px] px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl font-black text-[11px] font-noto tracking-normal lg:tracking-wider transition-all flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 min-w-0 ${detailsTab === 'api' ? (madrasah?.theme === 'dark' ? 'bg-blue-500 text-white shadow-lg shadow-blue-500/20' : 'bg-blue-600 text-white shadow-lg shadow-blue-600/20') : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-slate-200')}`}
                      >
                         <Key size={15} className="shrink-0" /> <span className="truncate">{lang === 'bn' ? 'এপিআই সিকিউরিটি' : 'API Security'}</span>
                      </button>
                      <button 
                        onClick={() => setDetailsTab('permissions')}
                        className={`min-h-[42px] px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl font-black text-[11px] font-noto tracking-normal lg:tracking-wider transition-all flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 min-w-0 ${detailsTab === 'permissions' ? (madrasah?.theme === 'dark' ? 'bg-blue-500 text-white shadow-lg shadow-blue-500/20' : 'bg-blue-600 text-white shadow-lg shadow-blue-600/20') : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-slate-200')}`}
                      >
                         <Shield size={15} className="shrink-0" /> <span className="truncate">{lang === 'bn' ? 'পারমিশন' : 'Permissions'}</span>
                      </button>
                      <button 
                        onClick={() => setDetailsTab('subscription')}
                        className={`min-h-[42px] px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl font-black text-[11px] font-noto tracking-normal lg:tracking-wider transition-all flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 min-w-0 ${detailsTab === 'subscription' ? (madrasah?.theme === 'dark' ? 'bg-blue-500 text-white shadow-lg shadow-blue-500/20' : 'bg-blue-600 text-white shadow-lg shadow-blue-600/20') : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-slate-200')}`}
                      >
                         <CreditCard size={15} className="shrink-0" /> <span className="truncate">{lang === 'bn' ? 'সাবস্ক্রিপশন' : 'Subscription'}</span>
                      </button>
                      <button 
                        onClick={() => {
                          setDetailsTab('history');
                          if (selectedUser) fetchPaymentHistory(selectedUser.id);
                        }}
                        className={`min-h-[42px] px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl font-black text-[11px] font-noto tracking-normal lg:tracking-wider transition-all flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 min-w-0 ${detailsTab === 'history' ? (madrasah?.theme === 'dark' ? 'bg-blue-500 text-white shadow-lg shadow-blue-500/20' : 'bg-blue-600 text-white shadow-lg shadow-blue-600/20') : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-slate-200')}`}
                      >
                         <History size={15} className="shrink-0" /> <span className="truncate">{lang === 'bn' ? 'ইতিহাস' : 'History'}</span>
                      </button>
                      <button 
                        onClick={() => setDetailsTab('support')}
                        className={`min-h-[42px] px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl font-black text-[11px] font-noto tracking-normal lg:tracking-wider transition-all flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 min-w-0 ${detailsTab === 'support' ? (madrasah?.theme === 'dark' ? 'bg-indigo-500 text-white shadow-lg shadow-indigo-500/20' : 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20') : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-slate-200')}`}
                      >
                         <Wrench size={15} className="shrink-0" /> <span className="truncate">{lang === 'bn' ? 'সেটআপ ও সাপোর্ট' : 'Setup & Support'}</span>
                      </button>
                   </div>

                   <div className={`space-y-6 pt-4 border-t ${madrasah?.theme === 'dark' ? 'border-slate-800' : 'border-slate-100'}`}>
                      {!isSuperAdmin && isManager && !canSaveCurrentTab() && (
                        <div className={`p-4 rounded-2xl border flex items-center gap-3 ${
                          madrasah?.theme === 'dark' 
                            ? 'bg-amber-500/10 border-amber-500/20 text-amber-400' 
                            : 'bg-amber-50 border-amber-200 text-amber-700'
                        }`}>
                          <AlertTriangle size={20} className="shrink-0" />
                          <div className="text-xs font-bold font-noto">
                            {lang === 'bn' ? 'রিড-অনলি মোড: আপনার এই তথ্য পরিবর্তন করার অনুমতি নেই।' : 'Read-Only Mode: You do not have permission to modify this section.'}
                          </div>
                        </div>
                      )}
                      {detailsTab === 'institution' && (
                        <div className="space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
                           <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5 md:gap-6">
                              <div className="space-y-1.5 sm:space-y-2">
                                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Institution Name</label>
                                 <input type="text" readOnly={!canWrite('institution_info')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`} value={editName} onChange={(e) => setEditName(e.target.value)} />
                              </div>
                              <div className="space-y-1.5 sm:space-y-2">
                                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Gmail / Email</label>
                                 <input type="email" readOnly={!canWrite('institution_info')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`} value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
                              </div>
                              <div className="space-y-1.5 sm:space-y-2">
                                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Phone</label>
                                 <input type="tel" readOnly={!canWrite('institution_info')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`} value={editPhone} onChange={(e) => setEditPhone(e.target.value)} />
                              </div>
                              <div className="space-y-1.5 sm:space-y-2">
                                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">User PIN / Password</label>
                                 <div className="flex flex-col sm:flex-row gap-2">
                                    <div className="relative flex-1">
                                       <input
                                         type="text"
                                         readOnly={!(canWrite('institution_info') || canWrite('api_security'))}
                                         className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl pl-3.5 sm:pl-5 pr-11 font-black text-sm outline-none focus:border-blue-500 transition-all ${!(canWrite('institution_info') || canWrite('api_security')) ? 'cursor-not-allowed opacity-85' : ''}`}
                                         value={editPassword}
                                         onChange={(e) => setEditPassword(e.target.value)}
                                         placeholder="Enter PIN (4+) or Password (6+)"
                                       />
                                       <Shield className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={17} />
                                    </div>
                                    {(canWrite('institution_info') || canWrite('api_security')) && (
                                       <button
                                         type="button"
                                         onClick={handleInlinePasswordUpdate}
                                         disabled={isUpdatingPasswordInline || !editPassword.trim() || editPassword.trim() === initialUserPinRef.current}
                                         className={`h-11 sm:h-12 md:h-14 px-4 sm:px-5 rounded-xl sm:rounded-2xl font-black text-xs font-noto whitespace-nowrap flex items-center justify-center gap-2 transition-all shrink-0 ${
                                           isUpdatingPasswordInline || !editPassword.trim() || editPassword.trim() === initialUserPinRef.current
                                             ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed' : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed')
                                             : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg shadow-emerald-600/20 active:scale-95 cursor-pointer'
                                         }`}
                                       >
                                         {isUpdatingPasswordInline ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                                         <span>{lang === 'bn' ? 'পাসওয়ার্ড আপডেট' : 'Update Password'}</span>
                                       </button>
                                    )}
                                 </div>
                                 {editPassword.trim().length > 0 && editPassword.trim().length < 4 && editPassword.trim() !== initialUserPinRef.current && (
                                   <p className="text-[11px] font-bold text-red-500 px-1 sm:px-2 font-noto">
                                     {lang === 'bn' ? 'কমপক্ষে ৪ অক্ষরের পাসওয়ার্ড/পিন দিন' : 'PIN/Password must be at least 4 characters'}
                                   </p>
                                 )}
                                 {editPassword.trim().length >= 4 && editPassword.trim().length < 6 && editPassword.trim() !== initialUserPinRef.current && (
                                   <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 px-1 sm:px-2 font-noto">
                                     {lang === 'bn' ? '৪–৫ অক্ষরের পিন/পাসওয়ার্ড লগইন অ্যাকাউন্টেও আপডেট হবে' : '4–5 char PIN/Password will also update the login account'}
                                   </p>
                                 )}
                              </div>
                              <div className="space-y-1.5 sm:space-y-2">
                                 <label className="text-[10px] font-black text-blue-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">SMS Balance</label>
                                 <div className="relative">
                                    <input type="number" readOnly={!canWrite('institution_info')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl pl-3.5 sm:pl-5 pr-11 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`} value={editSmsBalance} onChange={(e) => setEditSmsBalance(Number(e.target.value))} />
                                    <MessageSquare className="absolute right-4 top-1/2 -translate-y-1/2 text-blue-400" size={18} />
                                 </div>
                              </div>
                              <div className="space-y-1.5 sm:space-y-2">
                                 <label className="text-[10px] font-black text-emerald-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Voice Balance (৳)</label>
                                 <div className="relative">
                                    <input type="number" step="0.01" readOnly={!canWrite('institution_info')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl pl-3.5 sm:pl-5 pr-11 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`} value={editBalance} onChange={(e) => setEditBalance(Number(e.target.value))} />
                                    <Mic className="absolute right-4 top-1/2 -translate-y-1/2 text-emerald-400" size={18} />
                                 </div>
                              </div>
                              <div className="space-y-1.5 sm:space-y-2">
                                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Institute Code</label>
                                 <input type="text" readOnly={!canWrite('institution_info')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`} value={editInstituteCode} onChange={(e) => setEditInstituteCode(e.target.value)} placeholder="Enter Institute Code" />
                              </div>
                              <div className="space-y-1.5 sm:space-y-2">
                                 <label className="text-[10px] font-black text-emerald-500 uppercase tracking-normal sm:tracking-wider px-1 sm:px-2">অ্যাসাইনকৃত মার্কেটার (Assign Marketer)</label>
                                 <select
                                   disabled={!canWrite('institution_info')}
                                   className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`}
                                   value={editMarketerId}
                                   onChange={(e) => {
                                     const val = e.target.value;
                                     setEditMarketerId(val);
                                     if (val) {
                                       const found = marketersList.find(m => m.id === val);
                                       const defRate = found?.commission_rate ?? found?.permissions?.commission_rate;
                                       if (defRate !== undefined && editMarketerCommissionRate === '') {
                                         setEditMarketerCommissionRate(Number(defRate));
                                       }
                                     } else {
                                       setEditMarketerCommissionRate('');
                                     }
                                   }}
                                 >
                                   <option value="">None / সরাসরি কোম্পানি (Direct)</option>
                                   {marketersList.map((m) => {
                                     const mRate = m.commission_rate ?? m.permissions?.commission_rate ?? 30;
                                     return (
                                       <option key={m.id} value={m.id}>
                                         {m.full_name} — কমিশন: {mRate}% {m.mobile ? `(${m.mobile})` : (m.email ? `(${m.email})` : '')}
                                       </option>
                                     );
                                   })}
                                 </select>
                              </div>
                              {editMarketerId && (
                                <div className="space-y-1.5 sm:space-y-2">
                                  <label className="text-[10px] font-black text-purple-500 uppercase tracking-normal sm:tracking-wider px-1 sm:px-2">
                                    মার্কেটার কমিশন পার্সেন্টেজ (%) — ১০০ টাকা সফটওয়্যার ফি বাদে
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    readOnly={!canWrite('institution_info')}
                                    className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`}
                                    value={editMarketerCommissionRate}
                                    onChange={(e) => setEditMarketerCommissionRate(e.target.value === '' ? '' : Number(e.target.value))}
                                    placeholder="খালি রাখলে মার্কেটারের ডিফল্ট কমিশন রেট প্রযোজ্য হবে"
                                  />
                                </div>
                              )}
                              <div className="md:col-span-2 space-y-1.5 sm:space-y-2">
                                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Institution Address</label>
                                 <textarea readOnly={!canWrite('institution_info')} className={`w-full h-24 sm:h-28 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 py-3 sm:py-4 font-black text-sm outline-none focus:border-blue-500 transition-all resize-none ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`} value={editAddress} onChange={(e) => setEditAddress(e.target.value)} placeholder="Enter full address..." />
                              </div>
                           </div>

                           <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700/50' : 'bg-slate-50/50 border-slate-100'} p-3.5 sm:p-5 md:p-7 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-6`}>
                              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 px-0.5 sm:px-1">
                                 <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-wider sm:tracking-[0.2em] flex items-center gap-2">
                                    <Sliders size={16} className={madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-blue-600'} /> Basic Config
                                 </h4>
                                 <button 
                                   onClick={() => {
                                     if (canWrite('institution_info')) {
                                       setEditActive(!editActive);
                                     } else {
                                       setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার পরিবর্তন করার অনুমতি নেই।' });
                                     }
                                   }} 
                                   className={`flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-xl transition-all w-full md:w-auto ${editActive ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/20' : 'bg-red-500 text-white shadow-lg shadow-red-500/20'} ${!canWrite('institution_info') ? 'opacity-80 cursor-not-allowed' : ''}`}
                                 >
                                    {editActive ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}
                                    <span className="text-[10px] font-black uppercase tracking-widest">{editActive ? 'Active' : 'Inactive'}</span>
                                 </button>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5 md:gap-6">
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Institution Type</label>
                                    <select 
                                      disabled={!canWrite('institution_info')}
                                      className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`}
                                      value={editInstitutionType}
                                      onChange={(e) => setEditInstitutionType(e.target.value as any)}
                                    >
                                      <option value="madrasah">Madrasah</option>
                                      <option value="school">School</option>
                                      <option value="kindergarten">Kindergarten</option>
                                      <option value="choching">Choching</option>
                                    </select>
                                 </div>
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2 flex items-center justify-between">
                                      <span>Student Limit (0 for unlimited)</span>
                                    </label>
                                    <input 
                                      type="number" 
                                      readOnly={!canWrite('institution_info')}
                                      className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`}
                                      value={editStudentLimit}
                                      onChange={(e) => setEditStudentLimit(Math.max(0, Number(e.target.value)))}
                                      placeholder="0 for unlimited"
                                    />
                                 </div>
                                  <div className="space-y-1.5 sm:space-y-2">
                                     <label className="text-[10px] font-black text-slate-400 uppercase tracking-normal sm:tracking-wider px-1 sm:px-2 flex items-center justify-between gap-2">
                                       <span className="truncate">শাখার সর্বোচ্চ সীমা / Branch Limit (0 = বন্ধ)</span>
                                       <span className="text-blue-500 font-mono font-bold shrink-0">{editBranchLimit} টি</span>
                                     </label>
                                     <input 
                                       type="number" 
                                       readOnly={!canWrite('institution_info')}
                                       className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`}
                                       value={editBranchLimit}
                                       onChange={(e) => setEditBranchLimit(Math.max(0, Number(e.target.value)))}
                                       placeholder="0 = কোনো শাখা খুলতে পারবে না"
                                     />
                                  </div>
                                  <div className="col-span-full space-y-2 pt-1">
                                     <div className={`p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border transition-all ${editSharedBranchStudentLimit ? (madrasah?.theme === 'dark' ? 'bg-blue-900/20 border-blue-800' : 'bg-blue-50/70 border-blue-200') : (madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-200')}`}>
                                        <label className="flex items-start gap-3 cursor-pointer select-none">
                                           <input 
                                             type="checkbox"
                                             disabled={!canWrite('institution_info')}
                                             checked={editSharedBranchStudentLimit}
                                             onChange={(e) => setEditSharedBranchStudentLimit(e.target.checked)}
                                             className="mt-1 w-5 h-5 rounded text-[#2563EB] focus:ring-blue-500 accent-[#2563EB] cursor-pointer shrink-0"
                                           />
                                           <div className="space-y-1 min-w-0">
                                              <span className="text-xs font-black text-[#1E3A8A] dark:text-blue-300 font-noto flex flex-wrap items-center gap-1.5 sm:gap-2">
                                                 <span>শাখা সমন্বিত শিক্ষার্থী লিমিট (Shared Branch Student Limit)</span>
                                                 <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${editSharedBranchStudentLimit ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                                                    {editSharedBranchStudentLimit ? 'সক্রিয় (Active)' : 'নিষ্ক্রিয় (Off)'}
                                                 </span>
                                              </span>
                                              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto leading-relaxed">
                                                 সক্রিয় থাকলে মূল শাখার শিক্ষার্থী লিমিটটি (যেমন: {editStudentLimit || 0} জন) মূল অ্যাকাউন্ট এবং এর সকল শাখা অ্যাকাউন্ট মিলিয়ে সমন্বিত সর্বোচ্চ কোটা হিসেবে কাজ করবে।
                                              </p>
                                           </div>
                                        </label>
                                     </div>
                                  </div>

                                  <div className="col-span-full space-y-2.5 pt-1">
                                     <div className={`p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border space-y-3 transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-slate-50/80 border-slate-200'}`}>
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                           <div className="space-y-0.5 min-w-0">
                                              <span className="text-xs font-black text-[#1E3A8A] dark:text-blue-300 font-noto flex flex-wrap items-center gap-1.5 sm:gap-2">
                                                 <span>প্রশ্ন ব্যাংকের অনুমোদিত বোর্ড (Question Bank Boards)</span>
                                                 <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${editAllowedQbBoards.length > 0 ? 'bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                                                    {editAllowedQbBoards.length > 0 ? `${editAllowedQbBoards.length}টি সীমিত` : 'সব বোর্ড অনুমোদিত'}
                                                 </span>
                                              </span>
                                              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto leading-relaxed">
                                                 কোনো বোর্ড নির্বাচন না করলে প্রতিষ্ঠানটি সব বোর্ডের প্রশ্নব্যাংক দেখতে পাবে। নির্দিষ্ট বোর্ড নির্বাচন করলে কেবল সেগুলোই দেখা যাবে।
                                              </p>
                                           </div>
                                        </div>

                                        <div className="flex flex-wrap gap-1.5">
                                           {[
                                              {
                                                 label: 'শুধু স্কুল (NCTB)',
                                                 onClick: () => {
                                                    const nctbIds = qbBoardOptions
                                                       .filter((b) => normalizeBoardId(b.id) === 'nctb' || normalizeBoardId(b.name) === 'nctb' || b.name.includes('NCTB'))
                                                       .map((b) => b.id);
                                                    const fallback = ['NCTB প্রাথমিক শিক্ষা বোর্ড (সরকারি)', 'NCTB মাধ্যমিক / হাই স্কুল (সরকারি)'];
                                                    setEditAllowedQbBoards(Array.from(new Set(nctbIds.length > 0 ? nctbIds : fallback)));
                                                 },
                                              },
                                              {
                                                 label: 'নূরানী',
                                                 onClick: () => {
                                                    const targets = new Set(['noorani_ctg', 'noorani_jatrabari', 'jamjam', 'salsabil_jamjam']);
                                                    const ids = qbBoardOptions
                                                       .filter((b) => targets.has(normalizeBoardId(b.id)) || targets.has(normalizeBoardId(b.name)))
                                                       .map((b) => b.id);
                                                    setEditAllowedQbBoards(ids.length > 0 ? ids : Array.from(targets));
                                                 },
                                              },
                                              {
                                                 label: 'বেফাক / কওমি',
                                                 onClick: () => {
                                                    const targets = new Set(['befaq', 'kawmi', 'hayatul_ulya']);
                                                    const ids = qbBoardOptions
                                                       .filter((b) => targets.has(normalizeBoardId(b.id)) || targets.has(normalizeBoardId(b.name)))
                                                       .map((b) => b.id);
                                                    setEditAllowedQbBoards(ids.length > 0 ? ids : Array.from(targets));
                                                 },
                                              },
                                              {
                                                 label: 'আলিয়া (ইবতেদায়ী + দাখিল)',
                                                 onClick: () => {
                                                    const ids = qbBoardOptions
                                                       .filter((b) => normalizeBoardId(b.id) === 'alia' || normalizeBoardId(b.name) === 'alia')
                                                       .map((b) => b.id);
                                                    setEditAllowedQbBoards(ids.length > 0 ? ids : ['alia']);
                                                 },
                                              },
                                              {
                                                 label: 'সব বোর্ড',
                                                 onClick: () => setEditAllowedQbBoards([]),
                                              },
                                           ].map((preset) => (
                                              <button
                                                 key={preset.label}
                                                 type="button"
                                                 disabled={!canWrite('institution_info')}
                                                 onClick={preset.onClick}
                                                 className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold font-noto border transition-colors ${
                                                    preset.label === 'সব বোর্ড' && editAllowedQbBoards.length === 0
                                                       ? 'bg-teal-600 text-white border-teal-600'
                                                       : madrasah?.theme === 'dark'
                                                       ? 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700'
                                                       : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                                                 } ${!canWrite('institution_info') ? 'opacity-60 cursor-not-allowed' : ''}`}
                                              >
                                                 {preset.label}
                                              </button>
                                           ))}
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                                           {qbBoardOptions.map((board) => {
                                              const checked = editAllowedQbBoards.includes(board.id);
                                              return (
                                                 <label
                                                    key={board.id}
                                                    className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-[11px] font-bold font-noto cursor-pointer select-none transition-colors ${
                                                       checked
                                                          ? madrasah?.theme === 'dark'
                                                             ? 'bg-teal-950/50 border-teal-600 text-teal-200'
                                                             : 'bg-teal-50 border-teal-500 text-teal-900'
                                                          : madrasah?.theme === 'dark'
                                                          ? 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
                                                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                                    } ${!canWrite('institution_info') ? 'opacity-70 cursor-not-allowed' : ''}`}
                                                 >
                                                    <input
                                                       type="checkbox"
                                                       disabled={!canWrite('institution_info')}
                                                       checked={checked}
                                                       onChange={(e) => {
                                                          const isChecked = e.target.checked;
                                                          setEditAllowedQbBoards((prev) =>
                                                             isChecked
                                                                ? Array.from(new Set([...prev, board.id]))
                                                                : prev.filter((id) => id !== board.id)
                                                          );
                                                       }}
                                                       className="w-4 h-4 rounded accent-teal-600 shrink-0"
                                                    />
                                                    <span className="truncate">{board.name}</span>
                                                 </label>
                                              );
                                           })}
                                        </div>
                                     </div>
                                  </div>
                              </div>
                           </div>

                           <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700/50' : 'bg-slate-50/50 border-slate-100'} p-3.5 sm:p-5 md:p-7 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-6`}>
                              <div className="flex items-center justify-between px-0.5 sm:px-1">
                                 <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-wider sm:tracking-[0.2em] flex items-center gap-2">
                                    <Settings size={16} className={madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-blue-600'} /> System Settings
                                 </h4>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5 md:gap-6">
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Result Engine</label>
                                    <select 
                                      disabled={!canWrite('institution_info')}
                                      className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`}
                                      value={editResultEngine}
                                      onChange={(e) => setEditResultEngine(e.target.value as any)}
                                    >
                                      <option value="school">School (GPA)</option>
                                      <option value="befaq">Befaq (Division)</option>
                                      <option value="qawmi_custom">Qawmi Custom</option>
                                    </select>
                                 </div>
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Result System</label>
                                    <select 
                                      disabled={!canWrite('institution_info')}
                                      className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`}
                                      value={editResultSystem}
                                      onChange={(e) => setEditResultSystem(e.target.value as any)}
                                    >
                                      <option value="grading">Grading (GPA)</option>
                                      <option value="grading_optional">Grading (+ 4th Sub)</option>
                                      <option value="high_school">High School (CQ/MCQ)</option>
                                      <option value="marks">Marks Only</option>
                                    </select>
                                 </div>
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Accounting Mode</label>
                                    <select 
                                      disabled={!canWrite('institution_info')}
                                      className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('institution_info') ? 'cursor-not-allowed opacity-85' : ''}`}
                                      value={editAccountingMode}
                                      onChange={(e) => setEditAccountingMode(e.target.value as any)}
                                    >
                                      <option value="qawmi_flexible">Qawmi Flexible</option>
                                      <option value="school_system">School System</option>
                                    </select>
                                 </div>
                              </div>
                           </div>
                        </div>
                      )}

                      {detailsTab === 'api' && (
                        <div className="space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
                           <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700/50' : 'bg-slate-50/50 border-slate-100'} p-3.5 sm:p-5 md:p-7 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-6`}>
                              <div className="flex items-center justify-between px-0.5 sm:px-1">
                                 <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-wider sm:tracking-[0.2em] flex items-center gap-2">
                                    <Key size={16} className={madrasah?.theme === 'dark' ? 'text-amber-400' : 'text-amber-500'} /> API & Security
                                 </h4>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5 md:gap-6">
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Voice Sender ID</label>
                                    <input type="text" readOnly={!canWrite('api_security')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:bg-slate-800' : 'bg-white border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('api_security') ? 'cursor-not-allowed opacity-85' : ''}`} value={editVoiceSenderId} onChange={(e) => setEditVoiceSenderId(e.target.value)} placeholder="e.g. 8801..." />
                                 </div>
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">REVE API Key</label>
                                    <input type="text" readOnly={!canWrite('api_security')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:bg-slate-800' : 'bg-white border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('api_security') ? 'cursor-not-allowed opacity-85' : ''}`} value={editReveApiKey} onChange={(e) => setEditReveApiKey(e.target.value)} placeholder="API Key" />
                                 </div>
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Secret Key</label>
                                    <input type="text" readOnly={!canWrite('api_security')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:bg-slate-800' : 'bg-white border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('api_security') ? 'cursor-not-allowed opacity-85' : ''}`} value={editReveSecretKey} onChange={(e) => setEditReveSecretKey(e.target.value)} placeholder="Secret Key" />
                                 </div>
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Masking / Sender ID</label>
                                    <input type="text" readOnly={!canWrite('api_security')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:bg-slate-800' : 'bg-white border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('api_security') ? 'cursor-not-allowed opacity-85' : ''}`} value={editReveClientId} onChange={(e) => setEditReveClientId(e.target.value)} placeholder="e.g. DEENORA" />
                                  </div>
                                  <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">SMS Rate (BDT)</label>
                                    <input type="number" step="0.01" readOnly={!canWrite('api_security')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:bg-slate-800' : 'bg-white border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('api_security') ? 'cursor-not-allowed opacity-85' : ''}`} value={editSmsRate} onChange={(e) => setEditSmsRate(Number(e.target.value))} placeholder="0.55" />
                                  </div>
                                  <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Voice Rate (BDT)</label>
                                    <input type="number" step="0.01" readOnly={!canWrite('api_security')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:bg-slate-800' : 'bg-white border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('api_security') ? 'cursor-not-allowed opacity-85' : ''}`} value={editVoiceRate} onChange={(e) => setEditVoiceRate(Number(e.target.value))} placeholder="0.45" />

                                  </div>
                               </div>
                            </div>
                         </div>
                      )}
                      {detailsTab === 'permissions' && (
                        <div className="space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
                           <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700/50' : 'bg-slate-50/50 border-slate-100'} p-3.5 sm:p-5 md:p-7 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-6`}>
                              <div className="flex items-center justify-between px-0.5 sm:px-1">
                                 <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-wider sm:tracking-[0.2em] flex items-center gap-2">
                                    <ShieldCheck size={16} className={madrasah?.theme === 'dark' ? 'text-indigo-400' : 'text-indigo-500'} /> Module Permissions
                                 </h4>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3.5">
                                {Object.entries(editModules)
                                  .filter(([key]) => key !== 'sensitive' && key !== 'donations')
                                  .map(([key, value]) => {
                                    const labels: { [key: string]: string } = {
                                      attendance: 'Attendance',
                                      exam: 'Exam & Results',
                                      accounting: 'Accounting',
                                      library: 'Library',
                                      academic_year_promotion: 'Class Promotion (শিক্ষার্থী প্রমোশন উইজেট)',
                                      voice_broadcast: 'Voice Broadcast',
                                      sms: 'SMS',
                                      messages: 'Messages',
                                      live_chat: 'Live Chat',
                                      internet_voice_call: 'Internet Voice Call',
                                      class_routine: 'Class Routine',
                                      certificates: 'Certificates',
                                      id_cards: 'ID Cards',
                                      student_photo: 'Student Photo',
                                      parent_portal: 'Parent Portal',
                                      backup_restore: 'Backup & Restore',
                                      biometric_device_sync: 'Biometric Device',
                                      qr_attendance: 'QR Code Attendance',
                                      question_bank: 'Question Bank',
                                      hifz_tracker: 'Hifz & Sabaq Tracker',
                                      hostel_management: 'Hostel & Residential Management',
                                      public_website: 'Public Website',
                                      ai_voice_autopilot: 'AI Voice Autopilot',
                                    };

                                    return (
                                      <div key={key} className={`flex items-center justify-between gap-3 min-w-0 p-3 sm:p-4 rounded-xl sm:rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900/50 border-slate-800' : 'bg-white border-slate-100'}`}>
                                        <span className={`text-xs sm:text-[11px] font-black uppercase tracking-normal sm:tracking-wider leading-snug min-w-0 flex-1 break-words ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-600'}`}>{labels[key] || key.replace(/_/g, ' ')}</span>
                                        <button 
                                          onClick={() => {
                                            if (canWrite('permissions')) {
                                              setEditModules({...editModules, [key]: !value});
                                            } else {
                                              setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার মডিউল পারমিশন পরিবর্তন করার অনুমতি নেই।' });
                                            }
                                          }}
                                          className={`w-12 h-6 rounded-full transition-all relative shrink-0 ${value ? 'bg-emerald-500' : (madrasah?.theme === 'dark' ? 'bg-slate-700' : 'bg-slate-200')} ${!canWrite('permissions') ? 'cursor-not-allowed opacity-80' : ''}`}
                                        >
                                          <div className={`w-4 h-4 bg-white rounded-full absolute top-1 transition-all ${value ? 'left-7' : 'left-1'}`} />
                                        </button>
                                      </div>
                                    );
                                  })}
                              </div>

                              <div className={`mt-4 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border flex items-start sm:items-center justify-between gap-3 sm:gap-4 min-w-0 ${editAllowSelfPromotion ? (madrasah?.theme === 'dark' ? 'bg-emerald-950/20 border-emerald-800/50' : 'bg-emerald-50/60 border-emerald-200') : (madrasah?.theme === 'dark' ? 'bg-amber-950/25 border-amber-700/50' : 'bg-amber-50 border-amber-200')}`}>
                                <div className="space-y-1 min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                                    <span className={`text-xs font-black font-noto ${madrasah?.theme === 'dark' ? 'text-slate-100' : 'text-slate-800'}`}>
                                      প্রতিষ্ঠান নিজে প্রমোশন করতে পারবে
                                    </span>
                                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${editAllowSelfPromotion ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300' : 'bg-amber-200 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'}`}>
                                      {editAllowSelfPromotion ? 'অনুমোদিত (Unlocked)' : 'লক করা (Locked)'}
                                    </span>
                                  </div>
                                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto leading-relaxed">
                                    বন্ধ থাকলে প্রতিষ্ঠানের অ্যাডমিন নিজে প্রমোশন চালাতে পারবে না — শুধুমাত্র সুপার অ্যাডমিন / ম্যানেজার প্রমোশন সম্পন্ন করতে পারবেন।
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (canWrite('permissions')) {
                                      setEditAllowSelfPromotion((prev) => !prev);
                                    } else {
                                      setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার মডিউল পারমিশন পরিবর্তন করার অনুমতি নেই।' });
                                    }
                                  }}
                                  className={`w-12 h-6 rounded-full transition-all relative shrink-0 mt-0.5 sm:mt-0 ${editAllowSelfPromotion ? 'bg-emerald-500' : (madrasah?.theme === 'dark' ? 'bg-slate-700' : 'bg-slate-300')} ${!canWrite('permissions') ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'}`}
                                >
                                  <div className={`w-4 h-4 bg-white rounded-full absolute top-1 transition-all ${editAllowSelfPromotion ? 'left-7' : 'left-1'}`} />
                                </button>
                              </div>

                              {editModules.public_website && (
                                <div className={`mt-4 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border space-y-3.5 sm:space-y-4 min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-900/70 border-slate-700/80' : 'bg-white border-blue-100 shadow-sm'}`}>
                                  <div className="flex items-start sm:items-center justify-between gap-2 min-w-0">
                                    <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${madrasah?.theme === 'dark' ? 'bg-blue-500/15 text-blue-400' : 'bg-blue-50 text-blue-600'}`}>
                                        <Globe size={18} />
                                      </div>
                                      <div className="min-w-0">
                                        <h5 className={`text-xs font-black tracking-wide break-words ${madrasah?.theme === 'dark' ? 'text-slate-100' : 'text-slate-800'}`}>
                                          Custom Public URL Slug (সুপার অ্যাডমিন অনলি)
                                        </h5>
                                        <p className="text-[11px] font-medium text-slate-400 leading-snug mt-0.5">
                                          প্রতিষ্ঠানের কাস্টম পাবলিক ওয়েবসাইট লিংক নির্ধারণ করুন (শুধুমাত্র a-z, 0-9 এবং -)
                                        </p>
                                      </div>
                                    </div>
                                  </div>

                                  <div className={`flex flex-col sm:flex-row sm:items-center rounded-xl sm:rounded-2xl border overflow-hidden focus-within:border-blue-500 transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                                    <span className={`px-3 sm:px-3.5 py-2 sm:py-3 text-[11px] sm:text-xs font-black font-mono select-none border-b sm:border-b-0 sm:border-r shrink-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800/80 border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-200 text-slate-600'}`}>
                                      {editInstitutionType === 'madrasah' ? 'deenora.app/m/' : 'deenora.app/s/'}
                                    </span>
                                    <input
                                      type="text"
                                      disabled={!canWrite('permissions')}
                                      value={editPublicSlug}
                                      onChange={(e) =>
                                        setEditPublicSlug(
                                          e.target.value
                                            .toLowerCase()
                                            .replace(/[\s._/]+/g, '-')
                                            .replace(/[^a-z0-9-]/g, '')
                                            .replace(/-+/g, '-')
                                        )
                                      }
                                      onBlur={() =>
                                        setEditPublicSlug((prev) =>
                                          prev
                                            .trim()
                                            .toLowerCase()
                                            .replace(/[\s._/]+/g, '-')
                                            .replace(/[^a-z0-9-]/g, '')
                                            .replace(/-+/g, '-')
                                            .replace(/^-+|-+$/g, '')
                                        )
                                      }
                                      placeholder={editInstitutionType === 'madrasah' ? 'hamidia' : 'sunrise-school'}
                                      maxLength={60}
                                      className={`w-full px-3 sm:px-3.5 py-2.5 sm:py-3 bg-transparent font-mono text-sm font-bold outline-none min-w-0 ${madrasah?.theme === 'dark' ? 'text-white placeholder:text-slate-500' : 'text-slate-900 placeholder:text-slate-400'} ${!canWrite('permissions') ? 'cursor-not-allowed opacity-70' : ''}`}
                                    />
                                  </div>
                                  <p className={`text-[11px] font-semibold leading-relaxed break-words ${madrasah?.theme === 'dark' ? 'text-emerald-300/90' : 'text-emerald-700'}`}>
                                    SEO টিপস: প্রতিষ্ঠানের ইংরেজি নাম ও জেলার নাম দিন (যেমন: khademul-quran-madrasah-bogura)। স্পেস বা ডট দিলে অটো হাইফেন (-) বসে যাবে।
                                  </p>

                                  {(() => {
                                    const pathPrefix = editInstitutionType === 'madrasah' ? 'm' : 's';
                                    const previewSlug = editPublicSlug || editInstituteCode.trim() || selectedUser?.id || '';
                                    const previewUrl = `https://deenora.app/${pathPrefix}/${previewSlug}`;
                                    return (
                                      <div className={`px-3 sm:px-3.5 py-2.5 rounded-xl sm:rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-950/70 border-slate-800 text-blue-300' : 'bg-blue-50/60 border-blue-100 text-blue-700'}`}>
                                        <div className="min-w-0 flex-1">
                                          <span className="block text-[10px] font-black uppercase tracking-wider text-slate-400">
                                            Live Preview URL
                                          </span>
                                          <span className="block text-xs font-bold font-mono break-all sm:truncate">
                                            {previewUrl}
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            try {
                                              await navigator.clipboard.writeText(previewUrl);
                                              setCopiedPublicSlug(true);
                                              setTimeout(() => setCopiedPublicSlug(false), 2000);
                                            } catch {
                                              setStatusModal({
                                                show: true,
                                                type: 'error',
                                                title: 'ত্রুটি',
                                                message: 'লিংক কপি করা যায়নি।',
                                              });
                                            }
                                          }}
                                          className={`h-9 sm:h-8 px-3 rounded-xl text-[11px] font-black inline-flex items-center justify-center gap-1.5 shrink-0 transition-all cursor-pointer w-full sm:w-auto ${
                                            copiedPublicSlug
                                              ? 'bg-emerald-600 text-white'
                                              : 'bg-blue-600 hover:bg-blue-700 text-white'
                                          }`}
                                        >
                                          {copiedPublicSlug ? <Check size={13} /> : <Copy size={13} />}
                                          <span>{copiedPublicSlug ? 'কপি হয়েছে' : 'কপি'}</span>
                                        </button>
                                      </div>
                                    );
                                  })()}
                                </div>
                              )}
                           </div>
                        </div>
                      )}
                      {detailsTab === 'subscription' && (() => {
                        const liveBillingConfig = buildSubscriptionBillingConfigPayload({
                          rateMode: editRateMode,
                          fixedBaseRate: editFixedBaseRate,
                          recurringDiscount: editRecurringDiscount,
                          addonPrices: editAddonPrices,
                        });
                        const liveBilling = calculateSubscriptionBilling({
                          studentCount: userStats.students,
                          packageRate: editPackageRate,
                          customSubscriptionFee: editCustomSubscriptionFee,
                          configJson: selectedUser?.config_json,
                          modulesOverride: editModules,
                          billingConfigOverride: liveBillingConfig,
                        });
                        const baseAmount = liveBilling.netMonthlyRate * selectedMonthsForPayment.length;
                        const calculatedAmount = Math.floor(Math.max(0, baseAmount - Number(editDiscount || 0)));
                        const finalAmount =
                          overrideTotal !== '' && !Number.isNaN(Number(overrideTotal))
                            ? Number(overrideTotal)
                            : calculatedAmount;
                        const isReceivePaymentDisabled =
                          isUpdatingUser ||
                          isLoadingUserDetails ||
                          !canWrite('payment') ||
                          (selectedMonthsForPayment.length === 0 && overrideTotal === '') ||
                          Number.isNaN(finalAmount) ||
                          finalAmount < 0;

                        const handleSelectNextUnpaid = (count: number) => {
                          if (!canWrite('payment')) {
                            setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার পেমেন্ট করার অনুমতি নেই।' });
                            return;
                          }
                          const { months, startYear } = getNextUnpaidMonths(editPaidMonths, count);
                          setSelectedMonthsForPayment(months);
                          setSelectedYear(startYear);
                        };

                        return (
                        <div className="space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
                           <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700/50' : 'bg-slate-50/50 border-slate-100'} p-3.5 sm:p-5 md:p-7 rounded-2xl sm:rounded-3xl border space-y-5 sm:space-y-7`}>
                              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 sm:px-1">
                                 <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-wider sm:tracking-[0.2em] flex items-center gap-2">
                                    <CreditCard size={16} className={madrasah?.theme === 'dark' ? 'text-emerald-400' : 'text-emerald-500'} /> Subscription & Billing
                                 </h4>
                                 <span className={`px-3 py-1 rounded-full text-[11px] font-black font-noto ${madrasah?.theme === 'dark' ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30' : 'bg-blue-50 text-blue-700 border border-blue-200'}`}>
                                   নেট মাসিক রেট: {liveBilling.netMonthlyRate.toLocaleString('bn-BD')} ৳/মাস
                                 </span>
                              </div>

                              {/* Status & Cycle Row */}
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 sm:gap-5">
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">System Type</label>
                                    <select disabled={!canWrite('subscription')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:bg-slate-800' : 'bg-white border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('subscription') ? 'cursor-not-allowed opacity-85' : ''}`} value={editSubscriptionType} onChange={(e) => setEditSubscriptionType(e.target.value as any)}>
                                       <option value="monthly">Monthly Subscription</option>
                                       <option value="quarterly">Quarterly Subscription</option>
                                       <option value="yearly">Yearly Subscription</option>
                                       <option value="lifetime">Lifetime Access</option>
                                    </select>
                                 </div>
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Portal Status</label>
                                    <select disabled={!canWrite('subscription')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:bg-slate-800' : 'bg-white border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('subscription') ? 'cursor-not-allowed opacity-85' : ''}`} value={editStatus} onChange={(e) => setEditStatus(e.target.value as any)}>
                                       <option value="active">Active</option>
                                       <option value="suspended">Suspended</option>
                                       <option value="trial">Trial Period</option>
                                    </select>
                                    {editStatus === 'trial' && selectedUser?.created_at && (
                                      <p className="text-[9px] font-black text-amber-500 mt-1.5 px-1 sm:px-2 uppercase tracking-tighter">
                                        Trial expires 3 days after creation ({new Date(new Date(selectedUser.created_at).getTime() + 3 * 24 * 60 * 60 * 1000).toLocaleDateString()})
                                      </p>
                                    )}
                                 </div>
                                 <div className="space-y-1.5 sm:space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">Subscription End</label>
                                    <input type="date" readOnly={!canWrite('subscription')} className={`w-full h-11 sm:h-12 md:h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:bg-slate-800' : 'bg-white border-slate-200 text-slate-900 focus:bg-white'} border rounded-xl sm:rounded-2xl px-3.5 sm:px-5 font-black text-sm outline-none focus:border-blue-500 transition-all ${!canWrite('subscription') ? 'cursor-not-allowed opacity-85' : ''}`} value={editSubscriptionEnd} onChange={(e) => setEditSubscriptionEnd(e.target.value)} />
                                 </div>
                              </div>

                              {/* Rate Mode Selector & Permanent Monthly Discount */}
                              <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900/70 border-slate-700/80' : 'bg-white border-slate-200/80'} p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-5`}>
                                 <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                    <div className="min-w-0">
                                       <p className="text-[10px] font-black text-blue-500 uppercase tracking-wider sm:tracking-[0.2em]">Base Rate Mode</p>
                                       <p className="text-xs font-bold text-slate-400 font-noto mt-0.5 leading-snug">
                                          অটো (ছাত্র সংখ্যা / প্যাকেজ) অথবা স্থায়ী ফিক্সড রেট নির্বাচন করুন
                                       </p>
                                    </div>
                                    <div className={`flex sm:inline-flex w-full sm:w-auto p-1 rounded-xl sm:rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-100 border-slate-200'}`}>
                                       <button
                                         type="button"
                                         disabled={!canWrite('subscription')}
                                         onClick={() => setEditRateMode('auto')}
                                         className={`flex-1 sm:flex-none px-2.5 sm:px-4 py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-black transition-all ${
                                           editRateMode === 'auto'
                                             ? 'bg-blue-600 text-white shadow-sm'
                                             : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900')
                                         } ${!canWrite('subscription') ? 'opacity-60 cursor-not-allowed' : ''}`}
                                       >
                                         Auto (Student / Package)
                                       </button>
                                       <button
                                         type="button"
                                         disabled={!canWrite('subscription')}
                                         onClick={() => {
                                           setEditRateMode('fixed');
                                           if (editFixedBaseRate === '') {
                                             setEditFixedBaseRate(liveBilling.baseRate || editPackageRate || 0);
                                           }
                                         }}
                                         className={`flex-1 sm:flex-none px-2.5 sm:px-4 py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-black transition-all ${
                                           editRateMode === 'fixed'
                                             ? 'bg-blue-600 text-white shadow-sm'
                                             : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900')
                                         } ${!canWrite('subscription') ? 'opacity-60 cursor-not-allowed' : ''}`}
                                       >
                                         Fixed Custom Rate
                                       </button>
                                    </div>
                                 </div>

                                 <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                                    {editRateMode === 'auto' ? (
                                      <div className={`p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border flex items-center justify-between gap-3 min-w-0 ${madrasah?.theme === 'dark' ? 'bg-blue-500/10 border-blue-500/25' : 'bg-[#EAF4FF] border-blue-200/80'}`}>
                                         <div className="space-y-1 min-w-0">
                                            <span className="text-[10px] font-black text-blue-600 dark:text-blue-400 uppercase tracking-wider sm:tracking-widest">Auto Live Rate</span>
                                            <p className={`text-xs sm:text-sm font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                                               Auto: {userStats.students} জন → {liveBilling.autoBaseRate} ৳/মাস
                                            </p>
                                            <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto leading-snug">
                                               {userStats.students > 200
                                                 ? '২০০+ শিক্ষার্থী থাকায় প্রতি শিক্ষার্থী ১৳ হারে হিসাব হচ্ছে'
                                                 : `২০০ এর কম শিক্ষার্থী থাকায় প্যাকেজ রেট (${editPackageRate || 0}৳) প্রযোজ্য`}
                                            </p>
                                         </div>
                                         <div className="text-right shrink-0">
                                            <span className="text-xl sm:text-2xl font-black text-blue-600 dark:text-blue-400">{liveBilling.autoBaseRate}৳</span>
                                         </div>
                                      </div>
                                    ) : (
                                      <div className="space-y-1.5 sm:space-y-2">
                                         <div className="flex flex-wrap items-center justify-between gap-1 px-1">
                                            <label className="text-[10px] font-black text-blue-600 dark:text-blue-400 uppercase tracking-wider sm:tracking-widest">Fixed Base Rate (৳/মাস)</label>
                                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black font-noto ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300 border border-slate-700' : 'bg-slate-100 text-slate-600 border border-slate-200'}`}>
                                               বর্তমান ছাত্র: {userStats.students} জন
                                            </span>
                                         </div>
                                         <input
                                           type="number"
                                           min={0}
                                           readOnly={!canWrite('subscription')}
                                           placeholder="যেমন: 400"
                                           className={`w-full h-11 sm:h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border-2 rounded-xl px-3.5 sm:px-4 font-black text-sm sm:text-base outline-none focus:border-blue-500 transition-all ${!canWrite('subscription') ? 'cursor-not-allowed opacity-85' : ''}`}
                                           value={editFixedBaseRate}
                                           onChange={(e) => setEditFixedBaseRate(e.target.value === '' ? '' : Math.max(0, Number(e.target.value)))}
                                         />
                                         <p className="text-[10px] font-bold text-slate-400 px-1 font-noto">
                                            ছাত্র সংখ্যা ২০০+ হলেও এই ফিক্সড রেট অটো পরিবর্তন হবে না।
                                         </p>
                                      </div>
                                    )}

                                    <div className="space-y-1.5 sm:space-y-2">
                                       <div className="flex items-center justify-between px-1">
                                          <label className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-normal sm:tracking-wider font-noto">স্থায়ী ডিসকাউন্ট (৳/মাস)</label>
                                          <span className="text-[10px] font-bold text-slate-400">Recurring</span>
                                       </div>
                                       <input
                                         type="number"
                                         min={0}
                                         readOnly={!canWrite('subscription')}
                                         placeholder="0"
                                         className={`w-full h-11 sm:h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white'} border-2 rounded-xl px-3.5 sm:px-4 font-black text-sm sm:text-base outline-none focus:border-emerald-500 transition-all ${!canWrite('subscription') ? 'cursor-not-allowed opacity-85' : ''}`}
                                         value={editRecurringDiscount || ''}
                                         onChange={(e) => setEditRecurringDiscount(Math.max(0, Number(e.target.value) || 0))}
                                       />
                                       <p className="text-[10px] font-bold text-slate-400 px-1 font-noto">
                                          প্রতি মাসে স্থায়ীভাবে এই পরিমাণ টাকা বাদ যাবে।
                                       </p>
                                    </div>
                                 </div>
                              </div>

                              {/* 3 Paid Add-ons Cards */}
                              <div className="space-y-3">
                                 <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 sm:px-1">
                                    <div className="min-w-0">
                                       <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-[0.2em]">Paid Add-ons (অ্যাড-অন সার্ভিস)</label>
                                       <p className="text-[11px] font-bold text-slate-400 font-noto mt-0.5 leading-snug">
                                          অন করলে মডিউল চালু হবে এবং ডিফল্ট ৫০৳/মাস যোগ হবে (ফ্রি বা কাস্টম রেট দেয়া যাবে)
                                       </p>
                                    </div>
                                    {liveBilling.addonsTotal > 0 && (
                                      <span className="px-3 py-1 rounded-full text-[11px] font-black bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
                                        +{liveBilling.addonsTotal}৳/মাস
                                      </span>
                                    )}
                                 </div>
                                 <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
                                    {PAID_ADDON_DEFINITIONS.map((addon) => {
                                      const isOn = isPaidAddonEnabled(addon.key, editModules);
                                      const currentPrice =
                                        editAddonPrices[addon.key] !== undefined
                                          ? Math.max(0, Number(editAddonPrices[addon.key]))
                                          : 0;
                                      const isFree = currentPrice === 0;
                                      const AddonIcon =
                                        addon.key === 'public_website'
                                          ? Globe
                                          : addon.key === 'hostel_library'
                                            ? Building2
                                            : BookOpen;

                                      const handleToggleAddon = () => {
                                        if (!canWrite('subscription')) {
                                          setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার সাবস্ক্রিপশন পরিবর্তন করার অনুমতি নেই।' });
                                          return;
                                        }
                                        const nextEnabled = !isOn;
                                        setEditModules((prev) => applyPaidAddonToggleToModules(prev, addon.key, nextEnabled));
                                        if (nextEnabled) {
                                          setEditAddonPrices((prev) => ({
                                            ...prev,
                                            [addon.key]: prev[addon.key] !== undefined ? prev[addon.key] : addon.defaultPrice,
                                          }));
                                        }
                                      };

                                      return (
                                        <div
                                          key={addon.key}
                                          className={`p-4 rounded-2xl border-2 transition-all flex flex-col justify-between gap-3 ${
                                            isOn
                                              ? (madrasah?.theme === 'dark'
                                                  ? 'bg-blue-500/10 border-blue-500/50 shadow-sm'
                                                  : 'bg-[#EAF4FF]/70 border-blue-400 shadow-sm')
                                              : (madrasah?.theme === 'dark'
                                                  ? 'bg-slate-900 border-slate-800'
                                                  : 'bg-white border-slate-200')
                                          }`}
                                        >
                                          <div className="flex items-start justify-between gap-2">
                                            <div className="flex items-center gap-2.5 min-w-0">
                                              <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                                isOn
                                                  ? 'bg-blue-600 text-white'
                                                  : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500')
                                              }`}>
                                                <AddonIcon size={17} />
                                              </div>
                                              <div className="min-w-0">
                                                <p className={`text-xs font-black truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                                                  {addon.labelEn}
                                                </p>
                                                <p className="text-[11px] font-bold text-slate-400 font-noto truncate">
                                                  {addon.labelBn}
                                                </p>
                                              </div>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={handleToggleAddon}
                                              aria-label={`Toggle ${addon.labelEn}`}
                                              className={`shrink-0 transition-transform active:scale-95 ${!canWrite('subscription') ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                                            >
                                              {isOn ? (
                                                <ToggleRight size={30} className="text-blue-600 dark:text-blue-400" />
                                              ) : (
                                                <ToggleLeft size={30} className="text-slate-300 dark:text-slate-600" />
                                              )}
                                            </button>
                                          </div>

                                          {isOn ? (
                                            <div className={`pt-2.5 border-t flex items-center justify-between gap-2 ${madrasah?.theme === 'dark' ? 'border-blue-500/20' : 'border-blue-200/70'}`}>
                                              <button
                                                type="button"
                                                disabled={!canWrite('subscription')}
                                                onClick={() =>
                                                  setEditAddonPrices((prev) => ({
                                                    ...prev,
                                                    [addon.key]: isFree ? addon.defaultPrice : 0,
                                                  }))
                                                }
                                                className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black transition-all active:scale-95 ${
                                                  isFree
                                                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30'
                                                    : 'bg-blue-600 text-white shadow-sm'
                                                }`}
                                                title="Click to switch between 50৳ and Free (0৳)"
                                              >
                                                {isFree ? 'Free (0৳)' : `+${currentPrice}৳`}
                                              </button>
                                              <div className="flex items-center gap-1">
                                                <input
                                                  type="number"
                                                  min={0}
                                                  readOnly={!canWrite('subscription')}
                                                  value={currentPrice}
                                                  onChange={(e) =>
                                                    setEditAddonPrices((prev) => ({
                                                      ...prev,
                                                      [addon.key]: Math.max(0, Number(e.target.value) || 0),
                                                    }))
                                                  }
                                                  className={`w-16 h-8 rounded-lg px-2 text-right text-xs font-black outline-none border ${
                                                    madrasah?.theme === 'dark'
                                                      ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-400'
                                                      : 'bg-white border-slate-200 text-slate-900 focus:border-blue-500'
                                                  }`}
                                                />
                                                <span className="text-[11px] font-black text-slate-400">৳</span>
                                              </div>
                                            </div>
                                          ) : (
                                            <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 pt-1">
                                              <span>Off</span>
                                              <span>Default +{addon.defaultPrice}৳/মাস</span>
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                 </div>
                              </div>

                              {/* Base Package Selection */}
                              <div className="space-y-3">
                                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Base Package (প্যাকেজ নির্বাচন)</label>
                                 <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                    {packages.map(pkg => (
                                       <button 
                                         key={pkg.name}
                                         onClick={() => {
                                           if (canWrite('payment')) {
                                             setEditPackageName(pkg.name);
                                             setEditPackageRate(pkg.rate);
                                             const pkgModules = getModulesForPackage(pkg.name, pkg.features);
                                             if (pkgModules) {
                                               setEditModules((prev) => {
                                                 const preservedAddons: Record<string, boolean> = {};
                                                 for (const k of PAID_ADDON_MODULE_KEYS) {
                                                   preservedAddons[k] = Boolean(prev[k]);
                                                 }
                                                 return { ...pkgModules, ...preservedAddons };
                                               });
                                             }
                                           } else {
                                             setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার পেমেন্ট করার অনুমতি নেই।' });
                                           }
                                         }}
                                         className={`p-4 rounded-2xl border flex flex-col items-center justify-center gap-2 transition-all active:scale-95 ${editPackageName === pkg.name ? (madrasah?.theme === 'dark' ? 'bg-blue-500/20 border-blue-500/40 text-blue-400 shadow-lg shadow-blue-500/10' : 'bg-blue-50 border-blue-200 text-blue-700 shadow-lg shadow-blue-500/10') : (madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-slate-500 hover:bg-slate-800' : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50')} ${!canWrite('payment') ? 'opacity-80 cursor-not-allowed' : ''}`}
                                       >
                                          <span className="text-[11px] font-black uppercase tracking-widest">{pkg.name}</span>
                                          {pkg.name === 'Custom' ? (
                                            <input 
                                              type="number" 
                                              className={`w-full text-center bg-transparent font-black outline-none text-lg ${editPackageName === pkg.name ? 'text-blue-600' : 'text-slate-400'}`}
                                              value={editPackageRate}
                                              onChange={(e) => setEditPackageRate(Number(e.target.value))}
                                              placeholder="Rate"
                                              onClick={(e) => e.stopPropagation()}
                                            />
                                          ) : (
                                            <span className="text-lg font-black">{pkg.rate} ৳</span>
                                          )}
                                       </button>
                                    ))}
                                 </div>
                              </div>

                              {/* Month Selection */}
                              <div className="space-y-4">
                                 <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Select Months to Pay ({selectedYear})</label>
                                    <div className="flex items-center gap-3">
                                       <button 
                                         onClick={() => {
                                           if (canWrite('payment')) {
                                             setSelectedYear(selectedYear - 1);
                                           } else {
                                             setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার পেমেন্ট করার অনুমতি নেই।' });
                                           }
                                         }} 
                                         className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'} ${!canWrite('payment') ? 'opacity-50 cursor-not-allowed' : ''}`}
                                       >
                                         <ArrowLeft size={16} />
                                       </button>
                                       <span className="text-sm font-black text-blue-500">{selectedYear}</span>
                                       <button 
                                         onClick={() => {
                                           if (canWrite('payment')) {
                                             setSelectedYear(selectedYear + 1);
                                           } else {
                                             setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার পেমেন্ট করার অনুমতি নেই।' });
                                           }
                                         }} 
                                         className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'} ${!canWrite('payment') ? 'opacity-50 cursor-not-allowed' : ''}`}
                                       >
                                         <ArrowRight size={16} />
                                       </button>
                                    </div>
                                 </div>

                                 {/* 1-Click Quick Unpaid Month Selectors */}
                                 <div className="flex flex-wrap items-center gap-2 px-1">
                                    {[
                                      { label: '+1 Month', count: 1 },
                                      { label: '+3 Months', count: 3 },
                                      { label: '+6 Months', count: 6 },
                                      { label: '+1 Year', count: 12 },
                                    ].map((preset) => (
                                      <button
                                        key={preset.count}
                                        type="button"
                                        onClick={() => handleSelectNextUnpaid(preset.count)}
                                        className={`px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider border transition-all active:scale-95 ${
                                          selectedMonthsForPayment.length === preset.count
                                            ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20'
                                            : (madrasah?.theme === 'dark'
                                                ? 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50')
                                        } ${!canWrite('payment') ? 'opacity-50 cursor-not-allowed' : ''}`}
                                      >
                                        {preset.label}
                                      </button>
                                    ))}
                                    <button 
                                      type="button"
                                      onClick={() => {
                                        if (canWrite('payment')) {
                                          setSelectedMonthsForPayment([]);
                                        } else {
                                          setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার পেমেন্ট করার অনুমতি নেই।' });
                                        }
                                      }}
                                      className={`px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider border transition-all active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700' : 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200'} ${!canWrite('payment') ? 'opacity-50 cursor-not-allowed' : ''}`}
                                    >
                                      Clear
                                    </button>
                                 </div>

                                 <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2 sm:gap-3">
                                    {[
                                      { label: 'জানুয়ারি', value: '01' },
                                      { label: 'ফেব্রুয়ারি', value: '02' },
                                      { label: 'মার্চ', value: '03' },
                                      { label: 'এপ্রিল', value: '04' },
                                      { label: 'মে', value: '05' },
                                      { label: 'জুন', value: '06' },
                                      { label: 'জুলাই', value: '07' },
                                      { label: 'আগস্ট', value: '08' },
                                      { label: 'সেপ্টেম্বর', value: '09' },
                                      { label: 'অক্টোবর', value: '10' },
                                      { label: 'নভেম্বর', value: '11' },
                                      { label: 'ডিসেম্বর', value: '12' }
                                    ].map(month => {
                                      const yearMonth = `${selectedYear}-${month.value}`;
                                      const isPaidHistory = editPaidMonths.includes(yearMonth);
                                      const isSelectedNow = selectedMonthsForPayment.includes(yearMonth);
                                      
                                      return (
                                        <button 
                                          key={month.value}
                                          onClick={() => {
                                            if (isSelectedNow) {
                                              setSelectedMonthsForPayment(selectedMonthsForPayment.filter(m => m !== yearMonth));
                                            } else if (isPaidHistory) {
                                              if (canWrite('payment')) {
                                                setShowConfirm({
                                                  show: true,
                                                  title: 'পরিশোধিত মাস অপসারণ',
                                                  message: `আপনি কি নিশ্চিত যে "${month.label} ${selectedYear}" (${yearMonth}) মাসটি পরিশোধিত তালিকা থেকে সরাতে চান? স্থায়ীভাবে মুছতে চাইলে এরপর Save Profile Changes বাটনে ক্লিক করুন।`,
                                                  onConfirm: () => {
                                                    setEditPaidMonths((prev) => prev.filter((m) => m !== yearMonth));
                                                  }
                                                });
                                              } else {
                                                setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার পেমেন্ট করার অনুমতি নেই।' });
                                              }
                                            } else if (canWrite('payment')) {
                                              setSelectedMonthsForPayment([...selectedMonthsForPayment, yearMonth]);
                                            } else {
                                              setStatusModal({ show: true, type: 'error', title: 'অনুমতি নেই', message: 'আপনার পেমেন্ট করার অনুমতি নেই।' });
                                            }
                                          }}
                                          className={`py-2.5 px-1.5 sm:p-3.5 rounded-xl sm:rounded-2xl border text-[11px] sm:text-xs font-black font-noto transition-all relative active:scale-95 ${isSelectedNow ? (madrasah?.theme === 'dark' ? 'bg-blue-500/20 border-blue-500/40 text-blue-400 shadow-lg shadow-blue-500/10' : 'bg-blue-50 border-blue-200 text-blue-700 shadow-lg shadow-blue-500/10') : (madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-slate-400 hover:bg-slate-800' : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50')} ${!canWrite('payment') ? 'opacity-75 cursor-not-allowed' : ''}`}
                                        >
                                          {month.label}
                                          {isPaidHistory && (
                                            <div className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-emerald-500 rounded-full border-[3px] border-white dark:border-slate-900 flex items-center justify-center shadow-sm">
                                              <Check size={10} className="text-white" strokeWidth={3} />
                                            </div>
                                          )}
                                        </button>
                                      );
                                    })}
                                 </div>
                              </div>

                              {/* Clean Live Invoice Breakdown Card */}
                              <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900/80 border-blue-500/25' : 'bg-[#EAF4FF]/70 border-blue-200'} p-3.5 sm:p-5 md:p-7 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-5`}>
                                 <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-[11px] font-black text-blue-600 dark:text-blue-400 uppercase tracking-wider sm:tracking-[0.2em]">Live Invoice Breakdown</p>
                                    <span className={`px-2.5 sm:px-3 py-1 rounded-full text-[10px] sm:text-[11px] font-black font-noto ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300' : 'bg-white text-slate-700 border border-blue-100'}`}>
                                       ছাত্র: {userStats.students} জন • নির্বাচিত মাস: {selectedMonthsForPayment.length}টি
                                    </span>
                                 </div>

                                 <div className={`space-y-2.5 p-3 sm:p-4 rounded-xl sm:rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-950/60 border-slate-800' : 'bg-white border-blue-100/90'}`}>
                                    <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                       <span className="font-bold text-slate-500 dark:text-slate-400 font-noto min-w-0">
                                          Base Rate ({liveBilling.rateMode === 'fixed' ? 'Fixed Custom' : `Auto • ${userStats.students > 200 ? `${userStats.students} জন` : (editPackageName || 'Package')}`})
                                       </span>
                                       <span className={`font-black shrink-0 ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                                          {liveBilling.baseRate.toLocaleString('bn-BD')} ৳
                                       </span>
                                    </div>

                                    <div className="flex items-start justify-between gap-2 sm:gap-3 text-xs sm:text-sm">
                                       <div className="min-w-0">
                                          <span className="font-bold text-slate-500 dark:text-slate-400">Active Add-ons</span>
                                          {liveBilling.activeAddons.length > 0 ? (
                                            <p className="text-[11px] font-bold text-blue-600 dark:text-blue-400 mt-0.5 break-words">
                                              {liveBilling.activeAddons
                                                .map((a) => `${a.labelEn}${a.isFree ? ' (Free)' : ` (+${a.price}৳)`}`)
                                                .join(' + ')}
                                            </p>
                                          ) : (
                                            <p className="text-[11px] font-semibold text-slate-400 mt-0.5">None</p>
                                          )}
                                       </div>
                                       <span className={`font-black shrink-0 ${liveBilling.addonsTotal > 0 ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'}`}>
                                          +{liveBilling.addonsTotal.toLocaleString('bn-BD')} ৳
                                       </span>
                                    </div>

                                    {liveBilling.recurringDiscount > 0 && (
                                      <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                         <span className="font-bold text-emerald-600 dark:text-emerald-400 font-noto min-w-0">
                                            Recurring Discount (স্থায়ী ডিসকাউন্ট)
                                         </span>
                                         <span className="font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                                            -{liveBilling.recurringDiscount.toLocaleString('bn-BD')} ৳
                                         </span>
                                      </div>
                                    )}

                                    <div className={`pt-2.5 border-t flex items-center justify-between gap-2 ${madrasah?.theme === 'dark' ? 'border-slate-800' : 'border-slate-100'}`}>
                                       <span className={`text-xs sm:text-sm font-black font-noto min-w-0 ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                                          Net Monthly Rate (নেট মাসিক রেট)
                                       </span>
                                       <span className="text-base sm:text-lg font-black text-blue-600 dark:text-blue-400 font-noto shrink-0">
                                          {liveBilling.netMonthlyRate.toLocaleString('bn-BD')} ৳ / মাস
                                       </span>
                                    </div>

                                    <div className={`pt-2.5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${madrasah?.theme === 'dark' ? 'border-slate-800' : 'border-slate-100'}`}>
                                       <div className="space-y-0.5 min-w-0">
                                          <p className="text-xs font-bold text-slate-500 dark:text-slate-400 font-noto">
                                             {liveBilling.netMonthlyRate.toLocaleString('bn-BD')} ৳ × {selectedMonthsForPayment.length} মাস = Subtotal {baseAmount.toLocaleString('bn-BD')} ৳
                                          </p>
                                          {editDiscount > 0 && (
                                            <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                                              One-Time Extra Discount: -{editDiscount.toLocaleString('bn-BD')} ৳
                                            </p>
                                          )}
                                          {overrideTotal !== '' && (
                                            <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                                              Custom Total Override Applied
                                            </p>
                                          )}
                                       </div>
                                       <div className="flex sm:block items-baseline justify-between sm:text-right shrink-0">
                                          <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Payable Total</p>
                                          <p className={`text-2xl sm:text-3xl font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-blue-600'}`}>
                                             {finalAmount.toLocaleString('bn-BD')} ৳
                                          </p>
                                       </div>
                                    </div>
                                 </div>

                                 {/* Compact One-Time Discount / Due / Custom Override Row */}
                                 <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-3.5">
                                    <div>
                                       <p className={`text-[10px] font-black uppercase tracking-wider sm:tracking-widest mb-1.5 ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>One-Time Extra Discount (৳)</p>
                                       <input 
                                         type="number" 
                                         min={0}
                                         readOnly={!canWrite('payment')}
                                         value={editDiscount || ''} 
                                         onChange={(e) => {
                                           setEditDiscount(Math.max(0, Number(e.target.value) || 0));
                                           setOverrideTotal('');
                                         }}
                                         placeholder="0"
                                         className={`w-full h-11 rounded-xl px-3.5 sm:px-4 font-black text-sm outline-none border-2 transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-slate-900 focus:border-blue-500'} ${!canWrite('payment') ? 'cursor-not-allowed opacity-85' : ''}`}
                                       />
                                    </div>
                                    <div>
                                       <p className={`text-[10px] font-black uppercase tracking-wider sm:tracking-widest mb-1.5 ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>বকেয়া (Due ৳)</p>
                                       <input 
                                         type="number" 
                                         min={0}
                                         readOnly={!canWrite('payment')}
                                         value={editDueAmount || ''} 
                                         onChange={(e) => setEditDueAmount(Math.max(0, Number(e.target.value) || 0))}
                                         placeholder="0"
                                         className={`w-full h-11 rounded-xl px-3.5 sm:px-4 font-black text-sm outline-none border-2 transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-slate-900 focus:border-blue-500'} ${!canWrite('payment') ? 'cursor-not-allowed opacity-85' : ''}`}
                                       />
                                    </div>
                                    <div>
                                       <p className={`text-[10px] font-black uppercase tracking-wider sm:tracking-widest mb-1.5 ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>Custom Total Override (৳)</p>
                                       <input 
                                         type="number" 
                                         min={0}
                                         readOnly={!canWrite('payment')}
                                         value={overrideTotal} 
                                         onChange={(e) => setOverrideTotal(e.target.value === '' ? '' : Number(e.target.value))}
                                         placeholder="Auto"
                                         className={`w-full h-11 rounded-xl px-3.5 sm:px-4 font-black text-sm outline-none border-2 transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-slate-900 focus:border-blue-500'} ${!canWrite('payment') ? 'cursor-not-allowed opacity-85' : ''}`}
                                       />
                                    </div>
                                 </div>
                              </div>

                              {/* Payment Button */}
                              <button 
                                onClick={async () => {
                                  if (finalAmount < 0 || Number.isNaN(finalAmount)) {
                                    setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: 'পেমেন্ট অ্যামাউন্ট ০ এর কম হতে পারে না।' });
                                    return;
                                  }
                                  const monthsForReceipt = [...selectedMonthsForPayment];
                                  const syncedModules = buildSyncedModules(editModules);
                                  const billingPayloadForPayment = buildSubscriptionBillingConfigPayload({
                                    rateMode: editRateMode,
                                    fixedBaseRate: editFixedBaseRate,
                                    recurringDiscount: editRecurringDiscount,
                                    addonPrices: editAddonPrices,
                                  });

                                  setIsUpdatingUser(true);
                                  try {
                                    const { data: { session } } = await supabase.auth.getSession();

                                    let currentConfig: any = {};
                                    try {
                                      currentConfig = typeof selectedUser.config_json === 'string'
                                        ? JSON.parse(selectedUser.config_json)
                                        : (selectedUser.config_json || {});
                                    } catch {
                                      currentConfig = {};
                                    }
                                    const latestConfig = typeof currentConfig === 'object' && currentConfig !== null ? currentConfig : {};

                                    const res = await fetch('/api/admin', {
                                      method: 'POST',
                                      headers: {
                                        'Content-Type': 'application/json',
                                        'Authorization': `Bearer ${session?.access_token}`
                                      },
                                      body: JSON.stringify({
                                        action: 'payment_update',
                                        id: selectedUser.id,
                                        amount: Number(finalAmount),
                                        custom_subscription_fee: liveBilling.syncedCustomFeeValue,
                                        description: `Subscription Payment (${editPackageName || (liveBilling.rateMode === 'fixed' ? 'Fixed Plan' : 'Auto Plan')})`,
                                        metadata: {
                                          months: monthsForReceipt,
                                          package_name: editPackageName,
                                          package_rate: editPackageRate,
                                          subscription_type: editSubscriptionType,
                                          rate_mode: liveBilling.rateMode,
                                          base_rate: liveBilling.baseRate,
                                          addons: liveBilling.activeAddons.map((a) => ({
                                            key: a.key,
                                            name: a.labelEn,
                                            label_bn: a.labelBn,
                                            price: a.price,
                                          })),
                                          addons_total: liveBilling.addonsTotal,
                                          recurring_discount: liveBilling.recurringDiscount,
                                          net_monthly_rate: liveBilling.netMonthlyRate,
                                          discount: editDiscount,
                                          base_amount: baseAmount,
                                          due_amount: editDueAmount,
                                          payment_method: 'Admin Direct'
                                        },
                                        updated_config: {
                                          ...latestConfig,
                                          modules: syncedModules,
                                          subscription_billing: billingPayloadForPayment,
                                          paid_months: Array.from(new Set([...editPaidMonths, ...monthsForReceipt])),
                                          package_rate: editPackageRate,
                                          package_name: editPackageName,
                                          subscription_note: editSubscriptionNote,
                                          due_amount: editDueAmount,
                                          subscription_type: editSubscriptionType
                                        }
                                      })
                                    });

                                    const result = await res.json();
                                    if (!res.ok || result.error) throw new Error(result.error || 'Payment update failed');

                                    const serverInst = result.institution;
                                    let serverCfg: any = null;
                                    if (serverInst?.config_json) {
                                      serverCfg = typeof serverInst.config_json === 'string'
                                        ? (() => { try { return JSON.parse(serverInst.config_json); } catch { return null; } })()
                                        : serverInst.config_json;
                                    }

                                    const mergedPaidMonths = Array.isArray(serverCfg?.paid_months)
                                      ? serverCfg.paid_months
                                      : Array.from(new Set([...editPaidMonths, ...monthsForReceipt])).sort();

                                    const effectiveConfig = serverCfg || {
                                      ...latestConfig,
                                      modules: syncedModules,
                                      subscription_billing: billingPayloadForPayment,
                                      paid_months: mergedPaidMonths,
                                      package_rate: editPackageRate,
                                      package_name: editPackageName,
                                      subscription_note: editSubscriptionNote,
                                      due_amount: editDueAmount,
                                      subscription_type: editSubscriptionType
                                    };

                                    setEditPaidMonths(mergedPaidMonths);
                                    setEditCustomSubscriptionFee(liveBilling.syncedCustomFeeValue ?? '');
                                    setEditActive(true);
                                    setEditStatus('active');
                                    const finalEnd = result.subscription_end || serverInst?.subscription_end;
                                    if (finalEnd) {
                                      setEditSubscriptionEnd(String(finalEnd).split('T')[0]);
                                    }

                                    setSelectedUser(prev => prev ? {
                                      ...prev,
                                      ...(serverInst || {}),
                                      custom_subscription_fee: liveBilling.syncedCustomFeeValue as any,
                                      is_active: true,
                                      status: 'active',
                                      student_count: prev.student_count,
                                      class_count: prev.class_count,
                                      teacher_count: prev.teacher_count,
                                      sms_balance: prev.sms_balance,
                                      balance: prev.balance,
                                      ...(finalEnd ? { subscription_end: finalEnd } : {}),
                                      config_json: effectiveConfig
                                    } : prev);

                                    setMadrasahs(prev => prev.map(m =>
                                      m.id === selectedUser.id
                                        ? {
                                            ...m,
                                            ...(serverInst || {}),
                                            custom_subscription_fee: liveBilling.syncedCustomFeeValue as any,
                                            is_active: true,
                                            status: 'active',
                                            student_count: m.student_count,
                                            class_count: m.class_count,
                                            teacher_count: m.teacher_count,
                                            sms_balance: m.sms_balance,
                                            balance: m.balance,
                                            ...(finalEnd ? { subscription_end: finalEnd } : {}),
                                            config_json: effectiveConfig
                                          }
                                        : m
                                    ));

                                    // Send Notification SMS
                                    if (selectedUser.phone) {
                                      const pkgName = getEnglishPkgName(editPackageName);
                                      const monthRange = formatMonthsRange(monthsForReceipt);
                                      const msg = `Assalamu Alaikum, Your payment for '${pkgName}' subscription ${monthRange ? '(' + monthRange + ') ' : ''}(${finalAmount}tk) has been received and approved. ${editDueAmount > 0 ? `Due Amount: ${editDueAmount}tk. ` : ''}Thank you.`;
                                      smsApi.sendDirect(selectedUser.phone, msg, madrasah?.id).catch(err => console.error("SMS Send Error:", err));
                                    }

                                    setSelectedMonthsForPayment([]);
                                    setEditDiscount(0);
                                    setOverrideTotal('');
                                    clearAdminPanelCache();
                                    requestManager.invalidate(`institution:${selectedUser.id}`);
                                    setStatusModal({ show: true, type: 'success', title: 'সফল', message: 'পেমেন্ট রিসিভ করা হয়েছে এবং প্রোফাইল আপডেট হয়েছে।' });

                                    // Unconditionally refresh list, cache, and payment history
                                    fetchPaymentHistory(selectedUser.id, historyFilterModule);
                                    await initData(true, true);
                                  } catch (err: any) {
                                    setStatusModal({ show: true, type: 'error', title: 'ব্যর্থ', message: err.message });
                                  } finally {
                                    setIsUpdatingUser(false);
                                  }
                                }}
                                disabled={isReceivePaymentDisabled}
                                className={`w-full h-12 sm:h-14 md:h-16 rounded-xl sm:rounded-2xl font-black text-xs sm:text-sm uppercase tracking-wider sm:tracking-widest transition-all flex items-center justify-center gap-2.5 sm:gap-3 ${isReceivePaymentDisabled ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 cursor-not-allowed' : 'bg-slate-100 text-slate-400 cursor-not-allowed') : 'bg-emerald-500 text-white shadow-xl shadow-emerald-500/20 active:scale-95'}`}
                              >
                                <Banknote size={20} className="sm:w-6 sm:h-6" /> Receive Payment
                              </button>

                              <div className="mt-5 sm:mt-8">
                                <label className={`block text-[10px] font-black uppercase tracking-wider sm:tracking-[0.2em] mb-2 sm:mb-3 ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>সাবস্ক্রিপশন নোট (Subscription Note)</label>
                                <textarea 
                                  readOnly={!canWrite('subscription')}
                                  value={editSubscriptionNote}
                                  onChange={(e) => setEditSubscriptionNote(e.target.value)}
                                  placeholder="এখানে কিছু লিখে রাখুন..."
                                  className={`w-full h-24 sm:h-32 rounded-xl sm:rounded-2xl border p-3.5 sm:p-5 font-bold text-sm outline-none transition-all resize-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-blue-500'} ${!canWrite('subscription') ? 'cursor-not-allowed opacity-85' : ''}`}
                                />
                              </div>
                           </div>
                        </div>
                        );
                      })()}

                      {detailsTab === 'history' && (
                        <div className="space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
                           <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700/50' : 'bg-slate-50/50 border-slate-100'} p-3.5 sm:p-5 md:p-7 rounded-2xl sm:rounded-3xl border space-y-5 sm:space-y-7`}>
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 px-0.5 sm:px-1">
                                 <div className="min-w-0">
                                   <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-wider sm:tracking-[0.2em] flex items-center gap-2">
                                      <History size={16} className={`shrink-0 ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-blue-500'}`} /> <span className="break-words">লেনদেন ও রিচার্জ ইতিহাস (Transaction & Recharge History)</span>
                                   </h4>
                                 </div>
                                 <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 bg-slate-200/60 dark:bg-slate-900/60 p-1 rounded-xl w-full sm:w-auto">
                                    {(['all', 'sms', 'voice', 'subscription'] as const).map(mod => (
                                      <button
                                        key={mod}
                                        type="button"
                                        onClick={() => {
                                          setHistoryFilterModule(mod);
                                          if (selectedUser?.id) fetchPaymentHistory(selectedUser.id, mod);
                                        }}
                                        className={`flex-1 sm:flex-none px-2.5 sm:px-3 py-1.5 sm:py-1 rounded-lg text-[10px] font-black uppercase tracking-normal sm:tracking-wider transition-all whitespace-nowrap ${
                                          historyFilterModule === mod 
                                            ? 'bg-blue-600 text-white shadow-md' 
                                            : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                                        }`}
                                      >
                                        {mod === 'all' ? 'সকল' : mod === 'sms' ? 'SMS' : mod === 'voice' ? 'ভয়েস' : 'সাবস্ক্রিপশন'}
                                      </button>
                                    ))}
                                 </div>
                              </div>

                              {/* Historical Point-in-time Balance Resolver */}
                              <div className={`p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900/80 border-slate-700' : 'bg-white border-blue-100 shadow-sm'} space-y-3`}>
                                 <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                    <div className="min-w-0">
                                       <p className="text-[11px] font-black text-blue-600 uppercase tracking-normal sm:tracking-wider flex items-start sm:items-center gap-1.5 leading-snug">
                                          <Clock size={13} className="shrink-0 mt-0.5 sm:mt-0" /> <span>নির্দিষ্ট তারিখ ও সময়ে ব্যালেন্স কত ছিল? (Historical Balance Check)</span>
                                       </p>
                                       <p className="text-[10px] font-bold text-slate-400 mt-0.5 leading-snug">যেকোনো তারিখ ও সময় সিলেক্ট করে ওই মুহূর্তে প্রতিষ্ঠানটির ব্যালেন্স কত ছিল তা যাচাই করুন</p>
                                    </div>
                                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                                       <input
                                         type="datetime-local"
                                         value={auditDate}
                                         onChange={(e) => setAuditDate(e.target.value)}
                                         className={`w-full sm:w-auto h-10 sm:h-auto px-3 py-1.5 rounded-xl border text-xs font-bold outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'}`}
                                       />
                                       <button
                                         type="button"
                                         onClick={handleCheckHistoricalBalance}
                                         disabled={isCheckingAudit || !auditDate}
                                         className="w-full sm:w-auto h-10 sm:h-auto px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black uppercase tracking-wider disabled:opacity-50 transition-all flex items-center justify-center gap-1.5 shadow-md shadow-blue-500/20 active:scale-95 shrink-0"
                                       >
                                         {isCheckingAudit ? <Loader2 size={13} className="animate-spin" /> : 'চেক করুন'}
                                       </button>
                                    </div>
                                 </div>

                                 {auditResult && (
                                   <div className="pt-3 border-t border-slate-200/50 dark:border-slate-800 space-y-3 animate-in fade-in duration-300">
                                      <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                                         <span>যাচাইকৃত সময়:</span>
                                         <span className="font-black text-blue-600 dark:text-blue-400">
                                            {new Date(auditResult.target_date).toLocaleString('bn-BD', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}
                                         </span>
                                         <span className="text-[10px] font-bold text-slate-400">({new Date(auditResult.target_date).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })})</span>
                                         {auditResult.transactions_since_target > 0 && (
                                           <span className="text-[10px] font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 px-2 py-0.5 rounded-md border border-amber-200/50">
                                              ঐ সময়ের পর {auditResult.transactions_since_target} টি লেনদেন হয়েছে
                                           </span>
                                         )}
                                      </div>
                                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                         <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 min-w-0">
                                            <p className="text-[9px] font-bold text-slate-400">উক্ত তারিখ ও সময়ের ভয়েস ব্যালেন্স</p>
                                            <p className="text-sm font-black text-emerald-600 mt-0.5 break-words">{auditResult.historical_voice_balance} ৳</p>
                                         </div>
                                         <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 min-w-0">
                                            <p className="text-[9px] font-bold text-slate-400">উক্ত তারিখ ও সময়ের SMS ব্যালেন্স</p>
                                            <p className="text-sm font-black text-blue-600 mt-0.5 break-words">{auditResult.historical_sms_balance} SMS</p>
                                         </div>
                                         <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 min-w-0">
                                            <p className="text-[9px] font-bold text-slate-400">বর্তমান ভয়েস ব্যালেন্স</p>
                                            <p className="text-sm font-black text-slate-700 dark:text-slate-200 mt-0.5 break-words">{auditResult.current_voice_balance} ৳</p>
                                         </div>
                                         <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 min-w-0">
                                            <p className="text-[9px] font-bold text-slate-400">বর্তমান SMS ব্যালেন্স</p>
                                            <p className="text-sm font-black text-slate-700 dark:text-slate-200 mt-0.5 break-words">{auditResult.current_sms_balance} SMS</p>
                                         </div>
                                      </div>
                                   </div>
                                 )}
                              </div>

                              <div className="overflow-y-auto custom-scrollbar max-h-[500px] pr-1 sm:pr-2">
                                 {isLoadingHistory ? (
                                   <div className="flex flex-col items-center justify-center py-10 sm:py-12">
                                      <Loader2 className="animate-spin text-blue-500 mb-4" size={32} />
                                      <p className={`text-sm font-bold ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>Loading history...</p>
                                   </div>
                                 ) : paymentHistory.length === 0 ? (
                                   <div className="flex flex-col items-center justify-center py-10 sm:py-12 text-center">
                                      <div className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center mb-3 sm:mb-4 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500' : 'bg-slate-100 text-slate-400'}`}>
                                         <History size={28} />
                                      </div>
                                      <h4 className={`text-base sm:text-lg font-black mb-1 ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>No Payments Found</h4>
                                      <p className={`text-xs sm:text-sm font-bold ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>এই প্রতিষ্ঠানের কোনো লেনদেনের ইতিহাস পাওয়া যায়নি।</p>
                                   </div>
                                 ) : (
                                   <div className="space-y-3 sm:space-y-4">
                                      {paymentHistory.map((tr) => (
                                        <div key={tr.id} className={`p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 min-w-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700/50' : 'bg-slate-50 border-slate-100'}`}>
                                           <div className="space-y-1.5 sm:space-y-2 min-w-0 flex-1">
                                              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                                                 <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 sm:py-1 rounded-md ${tr.status === 'approved' ? 'bg-emerald-100 text-emerald-600' : tr.status === 'rejected' ? 'bg-red-100 text-red-600' : 'bg-amber-100 text-amber-600'}`}>
                                                    {tr.status}
                                                 </span>
                                                 {tr.module && (
                                                   <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 sm:py-1 rounded-md bg-blue-100 text-blue-700">
                                                      {tr.module}
                                                   </span>
                                                 )}
                                                 {tr.sms_count ? (
                                                   <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 sm:py-1 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100">
                                                      {tr.sms_count} SMS
                                                   </span>
                                                 ) : null}
                                                 {tr.metadata?.balance_after !== undefined && (
                                                   <span className="text-[10px] font-black px-2 py-0.5 sm:py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-100">
                                                      ব্যালেন্স: {tr.metadata.balance_after} ৳
                                                   </span>
                                                 )}
                                                 {tr.metadata?.sms_balance_after !== undefined && (
                                                   <span className="text-[10px] font-black px-2 py-0.5 sm:py-1 rounded-md bg-blue-50 text-blue-700 border border-blue-100">
                                                      SMS ব্যালেন্স: {tr.metadata.sms_balance_after}
                                                   </span>
                                                 )}
                                                 <span className={`text-[10px] font-bold ${madrasah?.theme === "dark" ? "text-slate-400" : "text-slate-500"}`}>
                                                    {new Date(tr.created_at).toLocaleDateString("bn-BD", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                                                 </span>
                                              </div>
                                              <p className={`text-xs sm:text-sm font-bold break-words ${madrasah?.theme === "dark" ? "text-slate-300" : "text-slate-700"}`}>{tr.description}</p>
                                              <p className={`text-[10px] font-mono break-all ${madrasah?.theme === "dark" ? "text-slate-500" : "text-slate-400"}`}>ID: {tr.transaction_id} {tr.sender_phone && tr.sender_phone !== "Admin" && tr.sender_phone !== "SYSTEM" ? `| প্রেরক: ${tr.sender_phone}` : ""}</p>
                                           </div>
                                           <div className="flex items-center justify-between sm:flex-col sm:items-end gap-2 sm:gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-200/60 dark:border-slate-700/50">
                                              <p className={`text-lg sm:text-xl font-black ${madrasah?.theme === 'dark' ? 'text-emerald-400' : 'text-emerald-600'}`}>
                                                 +{(Number(tr.amount || 0)).toLocaleString('bn-BD')} ৳
                                              </p>
                                              <div className="flex items-center gap-2">
                                                <button 
                                                  onClick={(e) => handleDownloadReceipt(tr, e)}
                                                  className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-blue-500 hover:text-blue-600 bg-blue-50 hover:bg-blue-100 px-3 py-2 sm:py-1.5 rounded-lg transition-colors"
                                                >
                                                  <Download size={14} /> Receipt
                                                </button>
                                                {canWrite('history') && (
                                                  <button 
                                                    onClick={(e) => handleDeleteHistory(tr, e)}
                                                    className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-red-500 hover:text-red-700 bg-red-50 hover:bg-red-100 px-3 py-2 sm:py-1.5 rounded-lg transition-colors"
                                                    title="Delete history"
                                                  >
                                                    <Trash2 size={14} />
                                                  </button>
                                                )}
                                              </div>
                                           </div>
                                        </div>
                                      ))}
                                   </div>
                                 )}
                              </div>
                           </div>
                        </div>
                      )}

                      {detailsTab === 'support' && selectedUser && (
                        <AdminInstitutionSupportTools
                          institution={selectedUser}
                          isDark={madrasah?.theme === 'dark'}
                          lang={lang}
                          canEditSupport={canWrite('institution_info') || canWrite('institutions')}
                          canResetPassword={canWrite('institution_info') || canWrite('api_security')}
                          onPasswordReset={(newPin) => {
                            handleSyncPasswordAcrossTabs(newPin);
                            clearAdminPanelCache();
                            if (selectedUser?.id) {
                              requestManager.invalidate(`institution:${selectedUser.id}`);
                            }
                          }}
                          onDataChanged={async () => {
                            try {
                              const { data: { session } } = await supabase.auth.getSession();
                              if (session?.access_token && selectedUser?.id) {
                                const res = await fetch('/api/admin', {
                                  method: 'POST',
                                  headers: {
                                    'Content-Type': 'application/json',
                                    'Authorization': `Bearer ${session.access_token}`
                                  },
                                  body: JSON.stringify({ action: 'get_user_stats', id: selectedUser.id })
                                });
                                const result = await res.json();
                                if (result.students !== undefined) {
                                  setUserStats({
                                    students: result.students,
                                    classes: result.classes
                                  });
                                }
                              }
                            } catch (e) {
                              console.error('Error refreshing user stats after support action:', e);
                            }
                            initData(true, true);
                          }}
                        />
                      )}

                      {detailsTab !== 'support' && (
                        <button
                          onClick={handleUserUpdate}
                          disabled={isUpdatingUser || isLoadingUserDetails || !canSaveCurrentTab()}
                          className={`w-full h-12 sm:h-14 md:h-16 ${
                            isUpdatingUser || isLoadingUserDetails || !canSaveCurrentTab()
                              ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 cursor-not-allowed' : 'bg-slate-200 text-slate-400 cursor-not-allowed')
                              : (madrasah?.theme === 'dark' ? 'bg-blue-500 hover:bg-blue-600 text-white shadow-xl shadow-blue-500/20 active:scale-95' : 'bg-blue-600 hover:bg-blue-700 text-white shadow-xl shadow-blue-500/20 active:scale-95')
                          } font-black rounded-2xl sm:rounded-[2rem] transition-all flex items-center justify-center gap-2.5 sm:gap-3 text-sm sm:text-base md:text-lg mt-5 sm:mt-8`}
                        >
                          {isUpdatingUser || isLoadingUserDetails ? (
                            <>
                              <Loader2 className="animate-spin" size={20} />
                              <span>{isLoadingUserDetails ? 'তথ্য লোড হচ্ছে...' : 'সংরক্ষণ হচ্ছে...'}</span>
                            </>
                          ) : (
                            <><Save size={20} className="sm:w-6 sm:h-6" /> Save Profile Changes</>
                          )}
                        </button>
                      )}
                   </div>
                </div>
             </div>
          )}
        </div>
      )}

      {/* Create Institution Modal - PORTALED */}
      {showCreateModal && createPortal(
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xl z-[9999] flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-sm max-h-[90vh] overflow-y-auto rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-7 shadow-2xl border border-slate-100 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between mb-4 sm:mb-6">
              <h3 className="text-lg sm:text-xl font-black text-[#1E3A8A] font-noto">নতুন প্রতিষ্ঠান</h3>
              <button onClick={() => setShowCreateModal(false)} className="w-9 h-9 sm:w-10 sm:h-10 bg-slate-50 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 transition-colors">
                <X size={18} />
              </button>
            </div>

            {createInstError && (
              <div className="mb-4 p-3 sm:p-3.5 rounded-2xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-red-700">
                <AlertCircle size={18} className="shrink-0 mt-0.5 text-red-500" />
                <p className="text-xs font-bold font-noto leading-relaxed">{createInstError}</p>
              </div>
            )}
            
            <div className="space-y-3.5 sm:space-y-4">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">প্রতিষ্ঠানের নাম</label>
                <input 
                  type="text" 
                  className="w-full h-11 sm:h-13 md:h-14 bg-slate-50 border border-slate-100 rounded-xl sm:rounded-2xl px-4 sm:px-5 font-black text-sm text-[#1E3A8A] outline-none focus:border-[#2563EB]/20" 
                  value={newInstName} 
                  onChange={(e) => { setNewInstName(e.target.value); if (createInstError) setCreateInstError(null); }} 
                  placeholder="Example Madrasah"
                />
              </div>
              
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">মোবাইল নম্বর</label>
                <input 
                  type="tel" 
                  className="w-full h-11 sm:h-13 md:h-14 bg-slate-50 border border-slate-100 rounded-xl sm:rounded-2xl px-4 sm:px-5 font-black text-sm text-[#1E3A8A] outline-none focus:border-[#2563EB]/20" 
                  value={newInstPhone} 
                  onChange={(e) => { setNewInstPhone(e.target.value); if (createInstError) setCreateInstError(null); }} 
                  placeholder="017..."
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">ইমেইল</label>
                <input 
                  type="email" 
                  className="w-full h-11 sm:h-13 md:h-14 bg-slate-50 border border-slate-100 rounded-xl sm:rounded-2xl px-4 sm:px-5 font-black text-sm text-[#1E3A8A] outline-none focus:border-[#2563EB]/20" 
                  value={newInstEmail} 
                  onChange={(e) => { setNewInstEmail(e.target.value); if (createInstError) setCreateInstError(null); }} 
                  placeholder="admin@madrasah.com"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">পাসওয়ার্ড</label>
                <div className="relative">
                  <input 
                    type={showNewInstPassword ? "text" : "password"} 
                    className="w-full h-11 sm:h-13 md:h-14 bg-slate-50 border border-slate-100 rounded-xl sm:rounded-2xl pl-4 sm:pl-5 pr-12 font-black text-sm text-[#1E3A8A] outline-none focus:border-[#2563EB]/20" 
                    value={newInstPassword} 
                    onChange={(e) => { setNewInstPassword(e.target.value); if (createInstError) setCreateInstError(null); }} 
                    placeholder="******"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewInstPassword(!showNewInstPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors p-2"
                    tabIndex={-1}
                  >
                    {showNewInstPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2">ধরণ</label>
                <select 
                  className="w-full h-11 sm:h-13 md:h-14 bg-slate-50 border border-slate-100 rounded-xl sm:rounded-2xl px-4 sm:px-5 font-black text-sm text-[#1E3A8A] outline-none focus:border-[#2563EB]/20"
                  value={newInstType}
                  onChange={(e) => setNewInstType(e.target.value as any)}
                >
                  <option value="madrasah">Madrasah</option>
                  <option value="school">School</option>
                  <option value="kindergarten">Kindergarten</option>
                  <option value="choching">Choching</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-emerald-600 uppercase tracking-normal sm:tracking-wider px-1 sm:px-2">অ্যাসাইনকৃত মার্কেটার (Assign Marketer)</label>
                <select 
                  className="w-full h-11 sm:h-13 md:h-14 bg-slate-50 border border-slate-100 rounded-xl sm:rounded-2xl px-4 sm:px-5 font-black text-sm text-[#1E3A8A] outline-none focus:border-[#2563EB]/20"
                  value={newInstMarketerId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewInstMarketerId(val);
                    if (val) {
                      const found = marketersList.find(m => m.id === val);
                      const defRate = found?.commission_rate ?? found?.permissions?.commission_rate ?? 30;
                      setNewInstMarketerCommissionRate(Number(defRate));
                    } else {
                      setNewInstMarketerCommissionRate('');
                    }
                  }}
                >
                  <option value="">None / সরাসরি কোম্পানি (Direct)</option>
                  {marketersList.map((m) => {
                    const mRate = m.commission_rate ?? m.permissions?.commission_rate ?? 30;
                    return (
                      <option key={m.id} value={m.id}>
                        {m.full_name} — কমিশন: {mRate}% {m.mobile ? `(${m.mobile})` : (m.email ? `(${m.email})` : '')}
                      </option>
                    );
                  })}
                </select>
              </div>

              {newInstMarketerId && (
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-purple-600 uppercase tracking-normal sm:tracking-wider px-1 sm:px-2">
                    মার্কেটার কমিশন পার্সেন্টেজ (%) — ১০০ টাকা সফটওয়্যার ফি বাদে
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    className="w-full h-11 sm:h-13 md:h-14 bg-slate-50 border border-slate-100 rounded-xl sm:rounded-2xl px-4 sm:px-5 font-black text-sm text-[#1E3A8A] outline-none focus:border-[#2563EB]/20"
                    value={newInstMarketerCommissionRate}
                    onChange={(e) => setNewInstMarketerCommissionRate(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder="যেমন: 30"
                  />
                </div>
              )}

              <button 
                onClick={handleCreateInstitution} 
                disabled={isCreatingInst}
                className="w-full h-12 sm:h-14 bg-[#2563EB] text-white font-black rounded-2xl mt-3 sm:mt-4 shadow-premium active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-70"
              >
                {isCreatingInst ? <Loader2 className="animate-spin" /> : 'তৈরি করুন'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Bulk Delete Modal - PORTALED */}
      {bulkDeleteTab && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300 p-3 sm:p-4">
           <div className="bg-white w-full max-w-sm rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-7 shadow-2xl text-center animate-in zoom-in-95 duration-500 border border-red-50">
              <div className="w-14 h-14 sm:w-16 sm:h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4 sm:mb-5 shadow-inner border border-red-100">
                 <Trash2 size={28} />
              </div>
              <h3 className="text-lg sm:text-xl font-black text-[#1E3A8A] font-noto tracking-tight">আপনি কি নিশ্চিত?</h3>
              <p className="text-[12px] font-bold text-slate-400 mt-2 font-noto leading-relaxed">
                 আপনি {bulkDeleteTab === 'sms' ? 'SMS' : bulkDeleteTab === 'voice' ? 'Voice' : 'Subscription'} এর <strong>সকল পেন্ডিং রিকোয়েস্ট</strong> একসাথে মুছে ফেলতে চাচ্ছেন। <br/> (এতে কোনো Cancel SMS পাঠানো হবে না)
              </p>
              <div className="flex flex-col gap-2 mt-6 sm:mt-8">
                 <button onClick={bulkDeleteTransactions} disabled={isBulkDeleting} className="w-full py-3.5 sm:py-4 bg-red-500 text-white font-black rounded-full shadow-lg shadow-red-100 active:scale-95 transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-widest">
                    {isBulkDeleting ? <Loader2 className="animate-spin" size={18} /> : 'হ্যাঁ, মুছে ফেলুন'}
                 </button>
                 <button onClick={() => setBulkDeleteTab(null)} disabled={isBulkDeleting} className="w-full py-3 bg-slate-50 text-slate-400 font-black rounded-full active:scale-95 transition-all text-[10px] uppercase tracking-widest">পিছনে যান</button>
              </div>
           </div>
        </div>,
        document.body
      )}
      
      {/* Reject Confirmation Modal - PORTALED */}
      {rejectConfirm && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300 p-3 sm:p-4">
           <div className="bg-white w-full max-w-sm rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-7 shadow-2xl text-center animate-in zoom-in-95 duration-500 border border-red-50">
              <div className="w-14 h-14 sm:w-16 sm:h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4 sm:mb-5 shadow-inner border border-red-100">
                 <AlertTriangle size={28} />
              </div>
              <h3 className="text-lg sm:text-xl font-black text-[#1E3A8A] font-noto tracking-tight">আপনি কি নিশ্চিত?</h3>
              <p className="text-[12px] font-bold text-slate-400 mt-2 font-noto leading-relaxed">
                 <span className="text-red-500">{rejectConfirm.institutions?.name}</span> এর <span className="text-slate-800">{rejectConfirm.amount} ৳</span> রিচার্জ রিকোয়েস্ট বাতিল করতে চাচ্ছেন।
              </p>
              <div className="flex flex-col gap-2 mt-6 sm:mt-8">
                 <button onClick={rejectTransaction} disabled={isRejecting} className="w-full py-3.5 sm:py-4 bg-red-500 text-white font-black rounded-full shadow-lg shadow-red-100 active:scale-95 transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-widest">
                    {isRejecting ? <Loader2 className="animate-spin" size={18} /> : 'হ্যাঁ, বাতিল করুন'}
                 </button>
                 <button onClick={() => setRejectConfirm(null)} disabled={isRejecting} className="w-full py-3 bg-slate-50 text-slate-400 font-black rounded-full active:scale-95 transition-all text-[10px] uppercase tracking-widest">পিছনে যান</button>
              </div>
           </div>
        </div>,
        document.body
      )}


      {showConfirm.show && (
          <div key="confirm-modal" className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xl animate-in fade-in duration-300">
             <div className="bg-white w-full max-w-sm rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-7 shadow-2xl text-center animate-in zoom-in-95 duration-500 border border-amber-50 relative z-[10000]">
                <div className="w-14 h-14 sm:w-16 sm:h-16 bg-amber-50 text-amber-500 rounded-full flex items-center justify-center mx-auto mb-4 sm:mb-5 shadow-inner border border-amber-100">
                   <AlertCircle size={28} />
                </div>
                <h3 className="text-lg sm:text-xl font-black text-[#1E3A8A] font-noto tracking-tight">{showConfirm.title}</h3>
                <p className="text-[12px] font-bold text-slate-400 mt-2 font-noto leading-relaxed px-2 sm:px-4">
                   {showConfirm.message}
                </p>
                <div className="flex gap-2.5 sm:gap-3 mt-6 sm:mt-8">
                   <button onClick={() => setShowConfirm({ ...showConfirm, show: false })} className="flex-1 py-3.5 sm:py-4 bg-slate-50 text-slate-400 font-black rounded-full active:scale-95 transition-all text-[10px] uppercase tracking-widest">বাতিল</button>
                   <button 
                     onClick={() => {
                       setShowConfirm({ ...showConfirm, show: false });
                       showConfirm.onConfirm();
                     }} 
                     className="flex-1 py-3.5 sm:py-4 bg-red-500 text-white font-black rounded-full shadow-lg shadow-red-100 active:scale-95 transition-all text-[10px] uppercase tracking-widest"
                   >
                      নিশ্চিত করুন
                   </button>
                </div>
             </div>
          </div>
      )}

      <AnimatePresence>
        {commsModal.show && createPortal(
          <div key="comms-modal" className="fixed inset-0 z-[5000] flex items-center justify-center p-3 sm:p-6 pb-20 sm:pb-4 pointer-events-auto">
             <motion.div 
               initial={{ opacity: 0 }} 
               animate={{ opacity: 1 }} 
               exit={{ opacity: 0 }}
               className="absolute inset-0 bg-slate-900/60 backdrop-blur-md"
               onClick={() => setCommsModal({ ...commsModal, show: false })}
             />
             <motion.div 
               initial={{ opacity: 0, scale: 0.9, y: 20 }}
               animate={{ opacity: 1, scale: 1, y: 0 }}
               exit={{ opacity: 0, scale: 0.9, y: 20 }}
               className="relative bg-white w-full max-w-md max-h-[85vh] sm:max-h-[90vh] flex flex-col rounded-3xl sm:rounded-[2.5rem] shadow-2xl overflow-hidden z-[5010]"
             >
                <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-blue-500 to-indigo-600" />
                
                <div className="flex items-center justify-between p-4 sm:p-6 md:p-7 pb-3 sm:pb-5 shrink-0">
                  <div className="pr-3 min-w-0">
                    <h3 className="text-base sm:text-xl font-black text-[#1E3A8A] font-noto tracking-tight truncate">
                      {commsModal.type === 'sms' ? 'এসএমএস পাঠান (SMS)' : 'ভয়েস কল (Voice)'}
                    </h3>
                    <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider sm:tracking-widest mt-1 truncate">
                      {commsModal.institutions.length === 1 ? `প্রাপক: ${commsModal.institutions[0].name}` : `${commsModal.institutions.length}টি প্রতিষ্ঠান নির্বাচিত`}
                    </p>
                  </div>
                  <button onClick={() => setCommsModal({ ...commsModal, show: false })} className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 bg-slate-50 text-slate-400 rounded-full flex items-center justify-center hover:bg-slate-100 transition-colors">
                    <X size={18} />
                  </button>
                </div>

                <div className="overflow-y-auto px-4 sm:px-6 md:px-7 pb-5 sm:pb-6 flex-grow custom-scrollbar">
                  {commsModal.type === 'sms' ? (
                    <div className="space-y-4">
                      {/* Target Selection for SMS */}
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">কাকে পাঠাবেন?</label>
                        <div className="flex gap-2 p-1 bg-slate-100 rounded-xl">
                          <button 
                            onClick={() => setSmsTarget('admin')}
                            className={`flex-1 py-2.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${smsTarget === 'admin' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400 hover:bg-white'}`}
                          >
                            অ্যাডমিনদের (Admins)
                          </button>
                          <button 
                            onClick={() => setSmsTarget('students')}
                            className={`flex-1 py-2.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${smsTarget === 'students' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400 hover:bg-white'}`}
                          >
                            শিক্ষার্থীদের (Students)
                          </button>
                        </div>
                        {smsTarget === 'students' && (
                          <div className="flex items-center gap-2 px-3 py-2 bg-yellow-50 rounded-lg border border-yellow-100 animate-in fade-in zoom-in-95">
                            <AlertCircle size={14} className="text-yellow-600 shrink-0" />
                            <p className="text-[10px] font-black text-yellow-700 leading-tight">
                              সতর্কতা: এটি নির্বাচিত সকল প্রতিষ্ঠানের সকল শিক্ষার্থীর কাছে এসএমএস পাঠাবে। এটি অনেক এসএমএস খরচ করবে।
                            </p>
                          </div>
                        )}
                      </div>

                      {fetchingTemplates ? (
                        <div className="flex items-center justify-center p-4"><Loader2 className="animate-spin text-blue-500" /></div>
                      ) : instSmsTemplates.length > 0 ? (
                        <div className="space-y-2">
                           <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">টেমপ্লেট নির্বাচন করুন (SMS)</label>
                           <select 
                             className="w-full h-12 bg-slate-50 border border-slate-100 rounded-xl px-4 font-bold text-[#1E3A8A] outline-none focus:border-blue-200 transition-all text-sm"
                             onChange={(e) => {
                               const tmpl = instSmsTemplates.find(t => t.id === e.target.value);
                               if (tmpl) setCommMessage(extractPlainSmsBody(tmpl.body));
                             }}
                           >
                             <option value="">-- টেমপ্লেট নির্বাচন করুন --</option>
                             {instSmsTemplates.map(t => (
                               <option key={t.id} value={t.id}>{t.title}</option>
                             ))}
                           </select>
                        </div>
                      ) : (
                        <div className="space-y-2 pb-2">
                           <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">টেমপ্লেট</label>
                           <div className="px-3 py-2 bg-slate-50 border border-slate-100 rounded-xl text-center">
                              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">এই প্রতিষ্ঠানের কোনো সেভ করা টেমপ্লেট নেই</p>
                           </div>
                        </div>
                      )}
                      <div className="space-y-2">
                         <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">মেসেজ লিখুন</label>
                         <textarea 
                           className="w-full min-h-[120px] sm:min-h-[140px] bg-slate-50 border border-slate-100 rounded-[1.5rem] sm:rounded-[2rem] p-5 sm:p-6 font-bold text-slate-700 outline-none focus:border-blue-200 transition-all resize-none text-sm sm:text-base"
                           placeholder="এখানে আপনার মেসেজ লিখুন..."
                           value={commMessage}
                           onChange={(e) => setCommMessage(e.target.value)}
                         />
                         <div className="flex justify-end px-2">
                           <span className="text-[10px] font-black text-blue-500">{commMessage.length} Characters</span>
                         </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {fetchingTemplates ? (
                        <div className="flex items-center justify-center p-4"><Loader2 className="animate-spin text-blue-500" /></div>
                      ) : (
                        <div className="space-y-4">
                          {instVoiceTemplates.length > 0 && (
                            <div>
                              <label className="text-[10px] font-black text-emerald-500 uppercase tracking-widest px-2 mb-2 block">প্রতিষ্ঠানের ভয়েস টেমপ্লেট</label>
                              <div className="grid grid-cols-1 gap-2 p-1 max-h-32 sm:max-h-40 overflow-y-auto custom-scrollbar">
                                {instVoiceTemplates.map(v => (
                                  <button 
                                    key={v.id} 
                                    onClick={() => setSelectedCommVoiceId('inst_' + v.id)}
                                    className={`w-full p-3 rounded-2xl border-2 text-left transition-all ${selectedCommVoiceId === 'inst_' + v.id ? 'border-emerald-500 bg-emerald-50' : 'border-slate-50 bg-slate-50 hover:border-slate-100'}`}
                                  >
                                    <div className="flex items-center justify-between">
                                      <span className="font-bold text-[#1E3A8A] text-xs sm:text-sm">{v.title}</span>
                                      {selectedCommVoiceId === 'inst_' + v.id && <CheckCircle2 size={18} className="text-emerald-500 shrink-0 ml-2" />}
                                    </div>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                          
                          <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2 mb-2 block">সিস্টেম ভয়েস টেমপ্লেট</label>
                            <div className="grid grid-cols-1 gap-2 max-h-40 sm:max-h-60 overflow-y-auto p-1 custom-scrollbar">
                              {awajVoices.length > 0 ? awajVoices.map(v => (
                                <button 
                                  key={v.id} 
                                  onClick={() => setSelectedCommVoiceId(v.id.toString())}
                                  className={`w-full p-3 sm:p-4 rounded-2xl border-2 text-left transition-all ${selectedCommVoiceId === v.id.toString() ? 'border-[#2563EB] bg-blue-50' : 'border-slate-50 bg-slate-50 hover:border-slate-100'}`}
                                >
                                  <div className="flex items-center justify-between">
                                    <span className="font-bold text-[#1E3A8A] text-xs sm:text-sm">{v.title || v.provider_voice_name}</span>
                                    {selectedCommVoiceId === v.id.toString() && <CheckCircle2 size={18} className="text-[#2563EB] shrink-0 ml-2" />}
                                  </div>
                                </button>
                              )) : (
                                <div className="text-center p-6 bg-slate-50 rounded-2xl">
                                   <Mic className="w-8 h-8 sm:w-10 sm:h-10 text-slate-200 mx-auto mb-3" />
                                   <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-relaxed">কোনো টেমপ্লেট পাওয়া যায়নি।<br/>অনুগ্রহ করে সিঙ্ক করুন।</p>
                                   <button onClick={() => handleFetchAwajVoices(true)} className="mt-4 text-blue-500 text-[10px] font-black uppercase tracking-widest flex items-center gap-1 mx-auto hover:underline">
                                     <RefreshCw size={12} className={isFetchingAwajVoices ? 'animate-spin' : ''} /> Sync Now
                                   </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="p-4 sm:p-6 md:p-7 pt-3 sm:pt-5 bg-slate-50/50 border-t border-slate-100 flex gap-2.5 sm:gap-3 shrink-0">
                  <button 
                    onClick={() => setCommsModal({ ...commsModal, show: false })}
                    className="flex-1 h-11 sm:h-13 md:h-14 bg-white border border-slate-200 text-slate-500 font-black rounded-full text-[10px] sm:text-xs uppercase tracking-wider sm:tracking-widest hover:bg-slate-50 transition-colors"
                  >
                    বাতিল
                  </button>
                  <button 
                    onClick={handleSendSpecificComm}
                    disabled={isSendingComm || (commsModal.type === 'sms' ? !commMessage.trim() : !selectedCommVoiceId)}
                    className="flex-[2] h-11 sm:h-13 md:h-14 bg-[#2563EB] text-white font-black rounded-full shadow-lg shadow-blue-100 disabled:opacity-50 active:scale-95 transition-all text-[10px] sm:text-xs uppercase tracking-wider sm:tracking-widest flex items-center justify-center gap-2"
                  >
                    {isSendingComm ? <Loader2 className="animate-spin" size={18} /> : <><Send size={15} /> পাঠাতে ক্লিক করুন</>}
                  </button>
                </div>
             </motion.div>
          </div>,
          document.body
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait">
        {showRefreshPopup && createPortal(
          <div key="refresh-popup" className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 pointer-events-none">
            <motion.div 
              initial={{ opacity: 0, scale: 0.8, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8, y: -20 }}
              className={`pointer-events-auto ${madrasah?.theme === 'dark' ? 'bg-slate-900/90 border-slate-700' : 'bg-white/90 border-blue-100'} backdrop-blur-xl border-2 p-6 sm:p-8 rounded-3xl sm:rounded-[2.5rem] shadow-2xl flex flex-col items-center text-center max-w-xs w-full relative overflow-hidden`}
            >
              <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-500 via-purple-500 to-emerald-500" />
              
              <motion.div 
                initial={{ rotate: -90, scale: 0 }}
                animate={{ rotate: 0, scale: 1 }}
                transition={{ type: 'spring', damping: 12, stiffness: 200, delay: 0.1 }}
                className={`w-16 h-16 sm:w-20 sm:h-20 rounded-full flex items-center justify-center mb-4 sm:mb-6 ${madrasah?.theme === 'dark' ? 'bg-blue-900/30 text-blue-400' : 'bg-blue-50 text-[#2563EB]'} shadow-inner`}
              >
                <CheckCircle2 size={34} className="sm:w-10 sm:h-10" />
              </motion.div>
              
              <h3 className={`text-xl sm:text-2xl font-black mb-2 ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>সফল হয়েছে!</h3>
              <p className="text-slate-400 text-[10px] font-black uppercase tracking-wider sm:tracking-widest leading-relaxed">
                সিস্টেম ডাটা সফলভাবে রিফ্রেশ করা হয়েছে।
              </p>
              
              <motion.div 
                initial={{ width: 0 }}
                animate={{ width: '100%' }}
                transition={{ duration: 3 }}
                className="absolute bottom-0 left-0 h-1 bg-blue-500/20"
              />
            </motion.div>
          </div>,
          document.body
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait">
        {showRechargeModal.show && createPortal(
          <div key="recharge-modal" className="fixed inset-0 z-[2000] flex items-center justify-center p-3 sm:p-4">
             <motion.div 
               initial={{ opacity: 0 }} 
               animate={{ opacity: 1 }} 
               className="absolute inset-0 bg-slate-900/60 backdrop-blur-md"
               onClick={() => !isProcessingRecharge && setShowRechargeModal({ show: false, institution: null })}
             />
             <motion.div 
               initial={{ opacity: 0, scale: 0.9, y: 20 }}
               animate={{ opacity: 1, scale: 1, y: 0 }}
               className="relative bg-white w-full max-w-sm rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-7 shadow-2xl overflow-hidden"
             >
                <div className="text-center mb-5 sm:mb-6">
                   <div className="w-14 h-14 sm:w-16 sm:h-16 bg-blue-50 text-blue-500 rounded-full flex items-center justify-center mx-auto mb-3 sm:mb-4">
                      <Zap size={28} />
                   </div>
                   <h3 className="text-lg sm:text-xl font-black text-[#1E3A8A] font-noto">Quick Assign Balance</h3>
                   <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider sm:tracking-widest mt-1 truncate">{showRechargeModal.institution?.name}</p>
                </div>

                <div className="space-y-4 sm:space-y-5">
                   <div>
                      <label className="text-[10px] font-black text-emerald-500 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2 mb-1.5 sm:mb-2 block">ভয়েস রিচার্জ (৳)</label>
                      <div className="relative">
                         <input 
                           type="number" 
                           placeholder="0.00"
                           className="w-full h-12 sm:h-14 bg-slate-50 border border-slate-100 rounded-xl sm:rounded-2xl pl-4 sm:pl-5 pr-24 font-black text-sm text-slate-700 outline-none focus:border-emerald-200 transition-all"
                           value={rechargeAmount}
                           onChange={(e) => setRechargeAmount(e.target.value)}
                         />
                         <button 
                           onClick={() => handleQuickRecharge('voice')}
                           disabled={isProcessingRecharge || !rechargeAmount}
                           className="absolute right-1.5 sm:right-2 top-1.5 sm:top-2 h-9 sm:h-10 px-3.5 sm:px-4 bg-emerald-500 text-white font-black rounded-lg sm:rounded-xl text-[10px] uppercase active:scale-95 transition-all disabled:opacity-50"
                         >
                           Add ৳
                         </button>
                      </div>
                   </div>

                   <div className="relative flex items-center py-1 sm:py-2">
                      <div className="flex-grow border-t border-slate-100"></div>
                      <span className="flex-shrink mx-4 text-[10px] font-black text-slate-300">OR</span>
                      <div className="flex-grow border-t border-slate-100"></div>
                   </div>

                   <div>
                      <label className="text-[10px] font-black text-blue-500 uppercase tracking-wider sm:tracking-widest px-1 sm:px-2 mb-1.5 sm:mb-2 block">SMS রিচার্জ (Count)</label>
                      <div className="relative">
                         <input 
                           type="number" 
                           placeholder="0"
                           className="w-full h-12 sm:h-14 bg-slate-50 border border-slate-100 rounded-xl sm:rounded-2xl pl-4 sm:pl-5 pr-28 font-black text-sm text-slate-700 outline-none focus:border-blue-200 transition-all"
                           value={rechargeSmsCount}
                           onChange={(e) => setRechargeSmsCount(e.target.value)}
                         />
                         <button 
                           onClick={() => handleQuickRecharge('sms')}
                           disabled={isProcessingRecharge || !rechargeSmsCount}
                           className="absolute right-1.5 sm:right-2 top-1.5 sm:top-2 h-9 sm:h-10 px-3.5 sm:px-4 bg-blue-500 text-white font-black rounded-lg sm:rounded-xl text-[10px] uppercase active:scale-95 transition-all disabled:opacity-50"
                         >
                           Add SMS
                         </button>
                      </div>
                   </div>

                   <button 
                     onClick={() => setShowRechargeModal({ show: false, institution: null })}
                     disabled={isProcessingRecharge}
                     className="w-full py-3.5 sm:py-4 text-slate-400 font-bold text-[10px] uppercase tracking-widest hover:text-slate-600 transition-colors"
                   >
                     Cancel
                   </button>
                </div>
             </motion.div>
          </div>,
          document.body
        )}
      </AnimatePresence>

      {/* Inactive Institutions & Churn Warning Modal */}
      {showInactiveModal && createPortal(
        <div
          className="fixed inset-0 z-[1000] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
          onClick={() => setShowInactiveModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-5xl max-h-[92vh] rounded-2xl sm:rounded-3xl border shadow-2xl flex flex-col overflow-hidden ${
              madrasah?.theme === 'dark'
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {/* Modal Header */}
            <div className={`px-4 sm:px-6 py-3.5 sm:py-4 border-b flex items-center justify-between gap-3 shrink-0 ${
              madrasah?.theme === 'dark' ? 'border-slate-800 bg-slate-900' : 'border-slate-100 bg-slate-50/70'
            }`}>
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  madrasah?.theme === 'dark' ? 'bg-rose-950/70 text-rose-400' : 'bg-rose-100 text-rose-600'
                }`}>
                  <AlertTriangle size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className={`text-base sm:text-lg font-black font-noto truncate ${
                    madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'
                  }`}>
                    ইনঅ্যাক্টিভ প্রতিষ্ঠান তালিকা
                  </h3>
                  <p className={`text-[11px] font-bold font-noto ${
                    madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'
                  }`}>
                    {inactiveOnlyActiveAccounts ? 'শুধু অ্যাক্টিভ প্রতিষ্ঠান' : 'সকল প্রতিষ্ঠান (অ্যাক্টিভ ও ডিঅ্যাক্টিভ)'} • মোট পাওয়া গেছে {toBnDigits(filteredInactiveInstitutions.length)}টি
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => fetchInactiveInstitutions(true)}
                  disabled={inactiveReport.loading}
                  className={`h-9 px-3 rounded-xl border text-xs font-black font-noto flex items-center gap-1.5 transition-colors disabled:opacity-60 ${
                    madrasah?.theme === 'dark'
                      ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <RefreshCw size={14} className={inactiveReport.loading ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline">রিফ্রেশ</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowInactiveModal(false)}
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors ${
                    madrasah?.theme === 'dark'
                      ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Filters Bar */}
            <div className={`px-4 sm:px-6 py-3 border-b space-y-3 shrink-0 ${
              madrasah?.theme === 'dark' ? 'border-slate-800 bg-slate-900/60' : 'border-slate-100 bg-white'
            }`}>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: '7d' as InactiveRangeFilter, label: 'সব (৭+ দিন)' },
                  { id: '7_14d' as InactiveRangeFilter, label: '৭–১৪ দিন' },
                  { id: '15_29d' as InactiveRangeFilter, label: '১৫–২৯ দিন' },
                  { id: '30d' as InactiveRangeFilter, label: '১ মাস+ (৩০+ দিন)' },
                  { id: '60d' as InactiveRangeFilter, label: '২ মাস+ (৬০+ দিন)' },
                  { id: '90d' as InactiveRangeFilter, label: '৩ মাস+ (৯০+ দিন)' },
                  { id: 'never' as InactiveRangeFilter, label: 'কখনো ব্যবহার করেনি' },
                ].map((tab) => {
                  const active = inactiveRangeFilter === tab.id;
                  const count = inactiveFilterCounts[tab.id];
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setInactiveRangeFilter(tab.id)}
                      className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] font-black font-noto border flex items-center gap-1.5 transition-colors ${
                        active
                          ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                          : madrasah?.theme === 'dark'
                          ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] tabular-nums ${
                          active
                            ? 'bg-white/20 text-white'
                            : madrasah?.theme === 'dark'
                            ? 'bg-slate-900 text-slate-300'
                            : 'bg-white text-slate-600 border border-slate-200'
                        }`}
                      >
                        {toBnDigits(count)}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="relative flex-1 min-w-0">
                  <Search size={15} className={`absolute left-3 top-1/2 -translate-y-1/2 ${
                    madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-400'
                  }`} />
                  <input
                    type="text"
                    value={inactiveSearch}
                    onChange={(e) => setInactiveSearch(e.target.value)}
                    placeholder="প্রতিষ্ঠানের নাম, কোড (DNRA...) বা ফোন নম্বর দিয়ে খুঁজুন..."
                    className={`w-full h-10 pl-9 pr-3 rounded-xl border text-xs font-bold font-noto outline-none focus:border-rose-500 transition-colors ${
                      madrasah?.theme === 'dark'
                        ? 'bg-slate-800 border-slate-700 text-white placeholder:text-slate-400'
                        : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400'
                    }`}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className={`h-10 px-3 rounded-xl border flex items-center gap-2 text-xs font-black font-noto cursor-pointer select-none ${
                    madrasah?.theme === 'dark'
                      ? 'bg-slate-800 border-slate-700 text-slate-200'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}>
                    <input
                      type="checkbox"
                      checked={inactiveOnlyActiveAccounts}
                      onChange={(e) => setInactiveOnlyActiveAccounts(e.target.checked)}
                      className="w-4 h-4 rounded accent-rose-600"
                    />
                    <span>শুধু অ্যাক্টিভ প্রতিষ্ঠান</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => setInactiveSort((s) => (s === 'desc' ? 'asc' : 'desc'))}
                    className={`h-10 px-3 rounded-xl border text-xs font-black font-noto flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      madrasah?.theme === 'dark'
                        ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <ArrowUpDown size={14} />
                    <span>{inactiveSort === 'desc' ? 'সবচেয়ে বেশি দিন আগে' : 'কম দিন আগে'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* List Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 space-y-2.5">
              {inactiveReport.loading && inactiveReport.institutions.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
                  <Loader2 size={28} className="animate-spin text-rose-500" />
                  <p className="text-xs font-bold font-noto">ইনঅ্যাক্টিভ প্রতিষ্ঠানের তালিকা লোড হচ্ছে...</p>
                </div>
              ) : inactiveReport.error && inactiveReport.institutions.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-center px-4">
                  <AlertCircle size={32} className="text-rose-500" />
                  <p className="text-sm font-bold font-noto text-rose-500">{inactiveReport.error}</p>
                  <button
                    type="button"
                    onClick={() => fetchInactiveInstitutions(true)}
                    className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-black font-noto hover:bg-rose-700 transition-colors"
                  >
                    আবার চেষ্টা করুন
                  </button>
                </div>
              ) : filteredInactiveInstitutions.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center gap-2 text-center px-4">
                  <CheckCircle2 size={34} className="text-emerald-500" />
                  <p className={`text-sm font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'}`}>
                    এই ফিল্টারে কোনো ইনঅ্যাক্টিভ প্রতিষ্ঠান পাওয়া যায়নি
                  </p>
                  <p className={`text-xs font-bold font-noto ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                    অন্য রেঞ্জ নির্বাচন করুন অথবা সার্চ পরিবর্তন করে দেখুন।
                  </p>
                </div>
              ) : (
                filteredInactiveInstitutions.map((row) => {
                  const duration = formatInactiveDuration(
                    row.inactive_days,
                    row.never_used === true,
                    row.created_days_ago,
                    lang
                  );
                  const severityBadgeCls =
                    duration.severity === 'deep_red'
                      ? madrasah?.theme === 'dark'
                        ? 'bg-red-950 text-red-200 border-red-700'
                        : 'bg-red-100 text-red-900 border-red-300'
                      : duration.severity === 'rose'
                      ? madrasah?.theme === 'dark'
                        ? 'bg-rose-950/70 text-rose-300 border-rose-700/80'
                        : 'bg-rose-100 text-rose-800 border-rose-300'
                      : duration.severity === 'orange'
                      ? madrasah?.theme === 'dark'
                        ? 'bg-orange-950/70 text-orange-300 border-orange-700/80'
                        : 'bg-orange-100 text-orange-800 border-orange-300'
                      : madrasah?.theme === 'dark'
                      ? 'bg-amber-950/70 text-amber-300 border-amber-700/80'
                      : 'bg-amber-100 text-amber-800 border-amber-300';

                  const waUrl = buildInactiveWhatsAppUrl(row.phone, row.name);
                  const expiryDate = row.subscription_expires_at || row.expires_at || null;
                  const lastActLabel = getInactiveActivityLabel(row.last_activity_type);
                  const lastActDate = formatInactiveDate(row.last_activity_at);

                  return (
                    <div
                      key={row.id}
                      className={`p-3.5 sm:p-4 rounded-2xl border flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition-colors ${
                        madrasah?.theme === 'dark'
                          ? 'bg-slate-800/60 border-slate-700/80 hover:border-slate-600'
                          : 'bg-white border-slate-200 hover:border-slate-300 shadow-sm'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className={`text-sm sm:text-[15px] font-black font-noto break-words ${
                            madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'
                          }`}>
                            {row.name || 'Unnamed Institution'}
                          </h4>
                          {row.institute_code && (
                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wide ${
                              madrasah?.theme === 'dark'
                                ? 'bg-slate-700 text-slate-200'
                                : 'bg-slate-100 text-slate-700'
                            }`}>
                              {row.institute_code}
                            </span>
                          )}
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black font-noto ${
                            row.is_active
                              ? madrasah?.theme === 'dark'
                                ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : madrasah?.theme === 'dark'
                              ? 'bg-slate-700/80 text-slate-300 border border-slate-600'
                              : 'bg-slate-100 text-slate-600 border border-slate-300'
                          }`}>
                            {row.is_active ? 'অ্যাক্টিভ' : 'ডিঅ্যাক্টিভ'}
                          </span>
                          {row.package_name && (
                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold font-noto ${
                              madrasah?.theme === 'dark'
                                ? 'bg-blue-950/60 text-blue-300'
                                : 'bg-blue-50 text-blue-700'
                            }`}>
                              {row.package_name}
                            </span>
                          )}
                          {expiryDate && (
                            <span className={`text-[10px] font-bold font-noto flex items-center gap-1 ${
                              madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'
                            }`}>
                              <Calendar size={11} />
                              <span>মেয়াদ: {formatInactiveDate(expiryDate)}</span>
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-black font-noto inline-flex items-center gap-1.5 ${severityBadgeCls}`}>
                            <Clock size={12} />
                            <span>{duration.label}</span>
                          </span>
                          {duration.sub && (
                            <span className={`text-[11px] font-bold font-noto ${
                              madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'
                            }`}>
                              {duration.sub}
                            </span>
                          )}
                          <span className={`text-[11px] font-bold font-noto ${
                            madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-600'
                          }`}>
                            শেষ কাজ: <span className="font-black">{lastActLabel}</span>
                            {lastActDate ? ` · ${lastActDate}` : ''}
                          </span>
                          {row.phone && (
                            <span className={`text-[11px] font-bold tabular-nums ${
                              madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'
                            }`}>
                              • {row.phone}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {row.phone && (
                          <a
                            href={`tel:${String(row.phone).replace(/[^\d+]/g, '')}`}
                            className={`h-9 px-3 rounded-xl border text-xs font-black font-noto inline-flex items-center gap-1.5 transition-colors ${
                              madrasah?.theme === 'dark'
                                ? 'bg-blue-950/60 border-blue-800/70 text-blue-300 hover:bg-blue-900/60'
                                : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
                            }`}
                          >
                            <PhoneCall size={14} />
                            <span>কল</span>
                          </a>
                        )}
                        {waUrl && (
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`h-9 px-3 rounded-xl border text-xs font-black font-noto inline-flex items-center gap-1.5 transition-colors ${
                              madrasah?.theme === 'dark'
                                ? 'bg-emerald-950/60 border-emerald-800/70 text-emerald-300 hover:bg-emerald-900/60'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            <MessageCircle size={14} />
                            <span>WhatsApp সাপোর্ট</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const matched = madrasahs.find((m) => m.id === row.id);
                            setShowInactiveModal(false);
                            handleUserClick(
                              matched ||
                                ({
                                  id: row.id,
                                  name: row.name,
                                  phone: row.phone,
                                  email: row.email,
                                  is_active: row.is_active,
                                  config_json: { institute_code: row.institute_code },
                                } as any)
                            );
                          }}
                          className={`h-9 px-3 rounded-xl border text-xs font-black font-noto inline-flex items-center gap-1.5 transition-colors ${
                            madrasah?.theme === 'dark'
                              ? 'bg-slate-900 border-slate-600 text-slate-100 hover:bg-slate-700'
                              : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
                          }`}
                        >
                          <span>বিস্তারিত</span>
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default AdminPanel;
