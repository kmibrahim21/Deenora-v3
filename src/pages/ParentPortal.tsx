import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '../supabase';
import { downloadFromUrl } from '../utils/fileDownloader';
import { extractStudentExtraFields } from '../utils/studentExtraFields';
import { formatAmukhtaDisplay, formatSabaqSummary } from '../utils/hifzParaUtils';
import { 
  Paperclip,
  Eye,
  X,
  User, 
  Calendar, 
  CreditCard, 
  BarChart3, 
  FileText, 
  LogOut, 
  Phone, 
  PhoneCall,
  MapPin, 
  Hash, 
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Bell,
  GraduationCap,
  BookOpen,
  MessageSquare,
  RefreshCw,
  Trophy,
  Share2,
  Download,
  LayoutDashboard,
  ClipboardList,
  Banknote,
  History as HistoryIcon,
  Users,
  AlertCircle,
  AlertTriangle,
  Wallet,
  WalletCards,
  ReceiptText,
  PieChart,
  Info,
  BellRing,
  Heart,
  Shield,
  Smartphone,
  Moon,
  Sun,
  TrendingUp,
  TrendingDown,
  MessageSquareText,
  Mic,
  Sparkles,
  HeartHandshake,
  Award,
  Volume2,
  VolumeX,
  Copy,
  Check,
  BedDouble,
  Building2,
  DoorOpen,
  Send,
  Lock,
} from 'lucide-react';
import { ChatApp } from './ChatApp';
import { useBackHandler } from '../utils/backHandler';
import { useVoiceCall } from '../context/CallContext';
import { useGlobalNotifications } from '../hooks/useGlobalNotifications';
import { registerNativePushToken } from '../lib/notifyParents';
import { 
  requestPushNotificationPermission, 
  getNotificationPermissionState, 
  playNotificationSound, 
  sendPushNotification 
} from '../lib/pushNotifications';
import { getBengaliDate, getHijriDate } from '../utils/calendarUtils';
import { motion, AnimatePresence } from 'motion/react';
import { Attendance, Fee, HifzRecord, Language, Institution } from 'types';
import { hardReload } from 'utils/reloadUtils';
import { generateResultPDF } from 'utils/pdfGenerator';
import { NotificationService, AppNotification } from '../services/NotificationService';
import { DEPT_LABELS, GRADE_LABELS, SABQI_LABELS, TILAWAT_LABELS } from '../utils/hifzReportPdf';
import { computeHifzParaProgress } from '../utils/studentExtraFields';
import { InternetVoiceCallOverlay } from '../components/call/InternetVoiceCallOverlay';
import {
  StudentProgressCharts,
  buildLastSixMonthsAttendanceSeries,
  ExamProgressPoint,
} from '../components/common/StudentProgressCharts';

const parseAutoVoiceNotification = (rawMessage: any): {
  text: string;
  audio_url?: string;
  call_mode?: string;
  institution_name?: string;
  voice_template_id?: string;
  call_id?: string;
} => {
  if (!rawMessage) return { text: '' };
  if (typeof rawMessage === 'object') {
    return {
      text: String(rawMessage.text || rawMessage.body || ''),
      audio_url: rawMessage.audio_url ? String(rawMessage.audio_url) : undefined,
      call_mode: rawMessage.call_mode ? String(rawMessage.call_mode) : undefined,
      institution_name: rawMessage.institution_name ? String(rawMessage.institution_name) : undefined,
      voice_template_id: rawMessage.voice_template_id ? String(rawMessage.voice_template_id) : undefined,
      call_id: rawMessage.call_id ? String(rawMessage.call_id) : undefined,
    };
  }
  const str = String(rawMessage).trim();
  if (str.startsWith('{')) {
    try {
      const parsed = JSON.parse(str);
      if (parsed && typeof parsed === 'object') {
        return {
          text: String(parsed.text || parsed.body || ''),
          audio_url: parsed.audio_url ? String(parsed.audio_url) : undefined,
          call_mode: parsed.call_mode ? String(parsed.call_mode) : undefined,
          institution_name: parsed.institution_name ? String(parsed.institution_name) : undefined,
          voice_template_id: parsed.voice_template_id ? String(parsed.voice_template_id) : undefined,
          call_id: parsed.call_id ? String(parsed.call_id) : undefined,
        };
      }
    } catch {
      // fall through to plain text
    }
  }
  return { text: str };
};

const toBanglaNum = (num: any): string => {
  if (num === null || num === undefined) return '';
  return String(num).replace(/[0-9]/g, d => '০১২৩৪৫৬৭৮৯'[parseInt(d, 10)]);
};

const formatRelativeTimeBn = (isoDate: string): string => {
  if (!isoDate) return '';
  try {
    const d = new Date(isoDate);
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - d.getTime()) / 1000);
    if (diffSec < 60) return 'এইমাত্র';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${toBanglaNum(diffMin)} মিনিট আগে`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${toBanglaNum(diffHour)} ঘণ্টা আগে`;
    const diffDays = Math.floor(diffHour / 24);
    if (diffDays === 1) return 'গতকাল';
    if (diffDays < 7) return `${toBanglaNum(diffDays)} দিন আগে`;
    return new Intl.DateTimeFormat('bn-BD', { day: 'numeric', month: 'short' }).format(d);
  } catch {
    return '';
  }
};

const ExpandableText: React.FC<{ text: string; maxChars?: number }> = ({ text, maxChars = 100 }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const shouldTruncate = text.length > maxChars;

  if (!shouldTruncate) {
    return <span className="whitespace-pre-wrap leading-relaxed block font-noto">{text}</span>;
  }

  return (
    <div className="font-noto text-left">
      <div className={`transition-all duration-300 relative ${isExpanded ? '' : 'max-h-[3.6em] overflow-hidden'}`}>
        <span className="whitespace-pre-wrap leading-relaxed block text-slate-600">
          {text}
        </span>
        {!isExpanded && (
          <div className="absolute bottom-0 left-0 right-0 h-4 bg-gradient-to-t from-white via-white/90 to-transparent pointer-events-none" />
        )}
      </div>
      <button
        type="button"
        onClick={() => setIsExpanded(!isExpanded)}
        className="text-[10px] md:text-xs font-black text-blue-600 hover:text-blue-800 transition-colors mt-1 focus:outline-none inline-flex items-center gap-1 cursor-pointer select-none"
      >
        {isExpanded ? (
          <>
            <span>সংক্ষিপ্ত করুন</span>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 15l7-7 7 7" /></svg>
          </>
        ) : (
          <>
            <span>বিস্তারিত দেখুন...</span>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" /></svg>
          </>
        )}
      </button>
    </div>
  );
};

const SyllabusAccordion: React.FC<{ subjects: { subject: string; details: string }[] }> = ({ subjects }) => {
  const [openIndexes, setOpenIndexes] = useState<Record<number, boolean>>({});

  const toggleIndex = (index: number) => {
    setOpenIndexes(prev => ({
      ...prev,
      [index]: !prev[index]
    }));
  };

  return (
    <div className="space-y-2.5 font-noto w-full">
      {subjects.map((s, idx) => {
        const isOpen = !!openIndexes[idx];
        return (
          <div 
            key={idx} 
            className="border border-purple-100/60 bg-white rounded-2xl overflow-hidden transition-all duration-300 shadow-sm hover:shadow-md hover:border-purple-200"
          >
            <button
              type="button"
              onClick={() => toggleIndex(idx)}
              className="w-full flex items-center justify-between p-4 text-left font-noto font-black text-purple-950 text-xs md:text-sm hover:bg-purple-50/30 transition-colors cursor-pointer select-none focus:outline-none"
            >
              <span className="flex-1 pr-4 font-noto font-bold">{s.subject}</span>
              <span className={`transform transition-transform duration-300 text-purple-500 flex-shrink-0 ${isOpen ? 'rotate-180' : ''}`}>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
                </svg>
              </span>
            </button>
            <div 
              className={`transition-all duration-300 ease-in-out overflow-hidden ${isOpen ? 'max-h-[1000px] border-t border-purple-50' : 'max-h-0'}`}
            >
              <div className="p-4 bg-purple-50/15 text-slate-700 text-xs md:text-sm leading-relaxed font-noto whitespace-pre-wrap select-text border-t border-purple-50/50">
                {s.details}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

interface ParentPortalProps {
  lang: Language;
  studentId: string;
  madrasah: Institution | null;
}

const ParentPortal: React.FC<ParentPortalProps> = ({ lang, studentId, madrasah }) => {
  const [activeTab, setActiveTab] = useState<'home' | 'attendance' | 'results' | 'fees' | 'notices' | 'feedback' | 'chat' | 'profile'>('home');
  const [isMobileChatActive, setIsMobileChatActive] = useState(false);
  const [activeNoticeTab, setActiveNoticeTab] = useState<'notice' | 'diary' | 'hifz' | 'syllabus' | 'suggestion' | 'routine'>('notice');

  // Pre-load cached data synchronously to eliminate the double loading screen on launch
  const initialCache = useMemo(() => {
    try {
      let activeId = studentId;
      if (!activeId) {
        const session = JSON.parse(localStorage.getItem('parent_session') || '{}');
        activeId = session.student_id;
      }
      if (activeId) {
        const cached = localStorage.getItem(`parent_data_v2_${activeId}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed && parsed.data) {
            return parsed.data;
          }
        }
      }
    } catch (e) {}
    return null;
  }, [studentId]);

  const [readDiaryIds, setReadDiaryIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('parent_read_diaries') || '[]');
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('parent_read_diaries', JSON.stringify(readDiaryIds));
    } catch {}
  }, [readDiaryIds]);

  const [zoomedImage, setZoomedImage] = useState<string | null>(null);
  const [galleryImages, setGalleryImages] = useState<Array<{ url: string; name?: string }>>([]);
  const [activeGalleryIndex, setActiveGalleryIndex] = useState<number>(0);
  const [selectedDiarySubject, setSelectedDiarySubject] = useState<{
    item: any;
    allSubjectsInDate: any[];
    activeIndex: number;
    dateKey: string;
    formattedDate: string;
    className: string;
  } | null>(null);

  // Hardware/Gesture Back-Button Handlers for Parent Portal
  // 1. Zoomed Image Modal (Priority 10)
  useBackHandler('parent-zoomed-image', () => {
    if (zoomedImage !== null) {
      setZoomedImage(null);
      return true;
    }
    return false;
  }, Boolean(zoomedImage), 10);

  // 2. Selected Diary Subject Modal (Priority 9)
  useBackHandler('parent-diary-subject-modal', () => {
    if (selectedDiarySubject !== null) {
      setSelectedDiarySubject(null);
      return true;
    }
    return false;
  }, Boolean(selectedDiarySubject), 9);

  // 3. Gallery Images Modal (Priority 9)
  useBackHandler('parent-gallery-images', () => {
    if (galleryImages.length > 0) {
      setGalleryImages([]);
      return true;
    }
    return false;
  }, galleryImages.length > 0, 9);

  // 4. Notice Sub-Tabs Navigation (Priority 6)
  useBackHandler('parent-notice-subtab', () => {
    if (activeTab === 'notices' && activeNoticeTab !== 'notice') {
      setActiveNoticeTab('notice');
      return true;
    }
    return false;
  }, activeTab === 'notices' && activeNoticeTab !== 'notice', 6);

  // 5. Main Parent Portal Sub-Tabs Navigation (Priority 5)
  useBackHandler('parent-portal-tab', () => {
    if (activeTab !== 'home') {
      setActiveTab('home');
      return true;
    }
    return false;
  }, activeTab !== 'home', 5);
  const [student, setStudent] = useState<any>(() => initialCache?.student || null);
  const [children, setChildren] = useState<any[]>(() => initialCache?.children || []);
  const [switchingChildId, setSwitchingChildId] = useState<string | null>(null);
  const [activeStudentId, setActiveStudentId] = useState<string>(() => {
    let activeId = studentId;
    if (!activeId) {
      try {
        const session = JSON.parse(localStorage.getItem('parent_session') || '{}');
        activeId = session.student_id;
      } catch {}
    }
    return activeId || '';
  });
  const [currentInstitution, setCurrentInstitution] = useState<Institution | null>(() => initialCache?.institution || madrasah || null);

  const modules = useMemo(() => {
    let config: any = currentInstitution?.config_json || student?.institutions?.config_json || madrasah?.config_json;
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch (e) { config = {}; }
    }
    return (config?.modules || {}) as any;
  }, [currentInstitution, student?.institutions?.config_json, madrasah]);

  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null);
  const canShowStudentPhoto = Boolean(
    modules?.student_photo === true &&
    student?.photo_url &&
    failedPhotoUrl !== student.photo_url
  );

  // Live chat is enabled in parent portal
  const isLiveChatEnabled = true;

  const [attendance, setAttendance] = useState<Attendance[]>(() => initialCache?.attendance || []);
  const [fees, setFees] = useState<Fee[]>(() => initialCache?.fees || []);
  const [feeStructures, setFeeStructures] = useState<any[]>(() => initialCache?.feeStructures || []);
  const [studentFeeSettings, setStudentFeeSettings] = useState<any[]>(() => initialCache?.studentFeeSettings || []);
  const [results, setResults] = useState<any[]>(() => initialCache?.examResults || []);
  const [notices, setNotices] = useState<any[]>(() => initialCache?.notices || []);
  const [parentFeedbacks, setParentFeedbacks] = useState<any[]>(() => initialCache?.parentFeedbacks || []);
  const [feedbackCategory, setFeedbackCategory] = useState<'complaint' | 'suggestion' | 'other'>('complaint');
  const [feedbackSubject, setFeedbackSubject] = useState('');
  const [feedbackDetails, setFeedbackDetails] = useState('');
  const [feedbackAnonymous, setFeedbackAnonymous] = useState(false);
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [events, setEvents] = useState<any[]>(() => initialCache?.events || []);
  const [hifzRecords, setHifzRecords] = useState<HifzRecord[]>(() => initialCache?.hifz_records || []);
  const [hostelAllocation, setHostelAllocation] = useState<any>(() => initialCache?.hostel_allocation || null);
  const [hostelLeaves, setHostelLeaves] = useState<any[]>(() => initialCache?.hostel_leaves || []);
  const [showHostelModal, setShowHostelModal] = useState<boolean>(false);
  const [hifzDeptFilter, setHifzDeptFilter] = useState<'all' | 'hifz' | 'nazera' | 'qaida'>('all');
  const [classTotal, setClassTotal] = useState<number>(() => initialCache?.classTotal || 0);
  const [academicYears, setAcademicYears] = useState<any[]>(() => Array.isArray(initialCache?.academicYears) ? initialCache.academicYears : []);
  const [activeAcademicYearId, setActiveAcademicYearId] = useState<string | null>(() => initialCache?.activeAcademicYearId || null);
  const [selectedAcademicYear, setSelectedAcademicYear] = useState<any | null>(() => initialCache?.selectedAcademicYear || null);
  const [selectedAcademicYearId, setSelectedAcademicYearId] = useState<string | null>(() => initialCache?.selectedAcademicYear?.id || null);
  const [loading, setLoading] = useState<boolean>(() => !initialCache?.student);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedExamId, setSelectedExamId] = useState<string | null>(null);
  const [showExamDropdown, setShowExamDropdown] = useState(false);
  const [attendanceFilter, setAttendanceFilter] = useState<'all' | 'present' | 'absent' | 'late'>('all');
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [downloadingReport, setDownloadingReport] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [viewMonth, setViewMonth] = useState(new Date().getMonth());
  const [viewYear, setViewYear] = useState(new Date().getFullYear());
  const [profileSubTab, setProfileSubTab] = useState<'basic' | 'family' | 'address' | 'siblings'>('basic');
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>('default');
  const [showNotifBanner, setShowNotifBanner] = useState<boolean>(false);
  const [notifToast, setNotifToast] = useState<string | null>(null);
  const [appNotifications, setAppNotifications] = useState<AppNotification[]>([]);
  const [showNotificationCenter, setShowNotificationCenter] = useState<boolean>(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'auto_voice_alert' | 'attendance' | 'fee' | 'hifz' | 'hostel' | 'unread'>('all');
  const [markingAllRead, setMarkingAllRead] = useState<boolean>(false);
  const [activeVoiceAlert, setActiveVoiceAlert] = useState<{
    id?: string;
    call_id?: string;
    audio_url: string;
    title: string;
    body: string;
    institution_name: string;
    autoPlay?: boolean;
  } | null>(null);

  useBackHandler(
    'parent-hostel-modal',
    () => {
      setShowHostelModal(false);
      return true;
    },
    showHostelModal,
    50
  );

  const unreadNotifCount = useMemo(() => {
    return appNotifications.filter(n => !n.is_read).length;
  }, [appNotifications]);

  const [speakingRemark, setSpeakingRemark] = useState<boolean>(false);
  const [copiedRemark, setCopiedRemark] = useState<boolean>(false);

  const handleSpeakRemark = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speakingRemark) {
      window.speechSynthesis.cancel();
      setSpeakingRemark(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'bn-BD';
    utterance.rate = 0.9;
    utterance.onend = () => setSpeakingRemark(false);
    utterance.onerror = () => setSpeakingRemark(false);
    setSpeakingRemark(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleCopyRemarkText = (text: string) => {
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedRemark(true);
      setTimeout(() => setCopiedRemark(false), 2000);
    }
  };

  const handleShareRemark = (studentName: string, examName: string, text: string) => {
    const shareText = `🌟 ${studentName} - এর ${examName} পরীক্ষার ফলাফল ও শিক্ষকের মূল্যায়ন:\n\n"${text}"\n\n- Deenora Guardian Portal`;
    if (navigator?.share) {
      navigator.share({
        title: `${studentName} - ফলাফল মূল্যায়ন`,
        text: shareText
      }).catch(() => {});
    } else if (navigator?.clipboard) {
      navigator.clipboard.writeText(shareText);
      setNotifToast('মূল্যায়ন টেক্সট কপি হয়েছে! প্রিয়জনদের কাছে পেস্ট করে শেয়ার করুন।');
      setTimeout(() => setNotifToast(null), 3000);
    }
  };
  
  const { initSignaling, startCall } = useVoiceCall();

  // Initialize Voice Call Signaling listener for Guardian app so parent can receive incoming calls
  useEffect(() => {
    let parentSession: any = {};
    try {
      parentSession = JSON.parse(localStorage.getItem('parent_session') || '{}');
    } catch {}

    const activeInstId = currentInstitution?.id || madrasah?.id || student?.institution_id || parentSession.institution_id || '';
    const activeStudentId = studentId || student?.id || parentSession.student_id || '';
    const activePhone = student?.guardian_phone || parentSession.guardian_phone || '';

    if (activeInstId || activeStudentId || activePhone) {
      initSignaling(activeInstId, activeStudentId, activePhone);
      // Android WebView app: register native FCM token (linked to this parent)
      // so notice/result/diary/chat pushes reach the phone even when closed
      registerNativePushToken(activeStudentId, activePhone, activeInstId);
    }
  }, [currentInstitution?.id, madrasah?.id, student?.institution_id, studentId, student?.id, student?.guardian_phone, initSignaling]);

  // Ensure ParentPortal renders in pure light theme without inherited dark: mode overrides
  useEffect(() => {
    const root = document.documentElement;
    const wasDark = root.classList.contains('dark');
    if (wasDark) {
      root.classList.remove('dark');
    }
    return () => {
      if (wasDark) {
        root.classList.add('dark');
      }
    };
  }, []);

  useEffect(() => {
    const perm = getNotificationPermissionState();
    setNotifPermission(perm);
    if (perm === 'default') {
      setShowNotifBanner(true);
    }
  }, []);

  const handleEnableNotifications = async () => {
    const res = await requestPushNotificationPermission();
    setNotifPermission(res);
    setShowNotifBanner(false);
    if (res === 'granted') {
      setNotifToast('নোটিফিকেশন সফলভাবে চালু করা হয়েছে! 🔔');
      playNotificationSound();
      sendPushNotification(
        'Deenora Parent Portal',
        'নোটিফিকেশন সফলভাবে চালু হয়েছে। এখন থেকে সকল নোটিশ ও মেসেজের নোটিফিকেশন পাবেন।',
        '/Deenora192.png'
      );
    } else if (res === 'denied') {
      setNotifToast('ব্রাউজার সেটিংসে গিয়ে নোটিফিকেশন অনুমতি প্রদান করুন।');
    }
    setTimeout(() => setNotifToast(null), 4000);
  };

  // PWA Installation & Standalone mode state
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const [isInstalledPWA, setIsInstalledPWA] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone === true;
  });
  const [showInstallBanner, setShowInstallBanner] = useState(true);

  useEffect(() => {
    const handler = (e: any) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallPWA = async () => {
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const { outcome } = await deferredInstallPrompt.userChoice;
        if (outcome === 'accepted') {
          setIsInstalledPWA(true);
          setShowInstallBanner(false);
          setNotifToast('Deenora অভিভাবক অ্যাপ হোমস্ক্রিনে যুক্ত হয়েছে! 📲');
        }
      } catch (err) {
        console.error('Install prompt error:', err);
      }
      setDeferredInstallPrompt(null);
    } else {
      setNotifToast('হোমস্ক্রিনে যুক্ত করতে ব্রাউজারের শেয়ার (Share) বাটনে ট্যাপ করে "Add to Home Screen" বেছে নিন। 📲');
      setTimeout(() => setNotifToast(null), 5000);
    }
  };

  const handleTestPushNotification = () => {
    playNotificationSound();
    sendPushNotification(
      'Deenora অভিভাবক টেস্ট নোটিফিকেশন 🔔',
      `${student?.student_name || 'শিক্ষার্থী'}-এর উপস্থিতির নোটিশ ও পরীক্ষার ফলাফল সরাসরি আপনার মোবাইলে পাবেন।`,
      '/Deenora192.png',
      'test-pwa-push'
    );
    setNotifToast('টেস্ট নোটিফিকেশন পাঠানো হয়েছে! মোবাইল নোটিফিকেশন বার চেক করুন। 📲');
    setTimeout(() => setNotifToast(null), 4000);
  };

  // Auto prompt permission on first user interaction when app opens
  useEffect(() => {
    if (notifPermission !== 'default') return;

    const handleFirstInteraction = async () => {
      window.removeEventListener('click', handleFirstInteraction);
      const res = await requestPushNotificationPermission();
      setNotifPermission(res);
      if (res === 'granted') {
        setShowNotifBanner(false);
      }
    };

    window.addEventListener('click', handleFirstInteraction, { once: true });

    return () => {
      window.removeEventListener('click', handleFirstInteraction);
    };
  }, [notifPermission]);

  const CACHE_KEY = `parent_data_v2_${activeStudentId || studentId}`;

  useEffect(() => {
    // Try to load from cache first
    const currentActiveId = activeStudentId || studentId;
    const cachedData = localStorage.getItem(`parent_data_v2_${currentActiveId}`);
    if (cachedData) {
      try {
        const parsed = JSON.parse(cachedData);
        if (Date.now() - parsed.timestamp < 5 * 60 * 1000) {
          applyData(parsed.data);
          setLoading(false);
        }
      } catch (e) {}
    }
    fetchData(currentActiveId);
  }, [studentId, activeStudentId]);

  const applyData = useCallback((data: any) => {
    setStudent(data.student);
    if (data.children && Array.isArray(data.children) && data.children.length > 0) {
      setChildren(data.children);
    }
    if (data.institution) {
      setCurrentInstitution(data.institution);
    }
    setAttendance(data.attendance || []);
    setFees(data.fees || []);
    setFeeStructures(data.feeStructures || []);
    setStudentFeeSettings(data.studentFeeSettings || []);
    setResults(data.examResults || []);
    setNotices(data.notices || []);
    setParentFeedbacks(Array.isArray(data.parentFeedbacks) ? data.parentFeedbacks : []);
    setEvents(data.events || []);
    setHifzRecords(Array.isArray(data.hifz_records) ? data.hifz_records : []);
    setHostelAllocation(data.hostel_allocation || null);
    setHostelLeaves(Array.isArray(data.hostel_leaves) ? data.hostel_leaves : []);
    setClassTotal(data.classTotal || 0);
    if (Array.isArray(data.academicYears)) {
      setAcademicYears(data.academicYears);
    }
    if (data.activeAcademicYearId !== undefined) {
      setActiveAcademicYearId(data.activeAcademicYearId || null);
    }
    if (data.selectedAcademicYear !== undefined) {
      setSelectedAcademicYear(data.selectedAcademicYear || null);
      setSelectedAcademicYearId(data.selectedAcademicYear?.id || null);
    }
    if (data.notifications && Array.isArray(data.notifications)) {
      setAppNotifications(data.notifications);
    }
  }, []);

  const getParentPhone = useCallback(() => {
    try {
      const parentSession = JSON.parse(localStorage.getItem('parent_session') || '{}');
      return student?.guardian_phone || parentSession.guardian_phone || '';
    } catch {
      return student?.guardian_phone || '';
    }
  }, [student?.guardian_phone]);

  const isVoiceAlertDismissed = useCallback((alertKey?: string): boolean => {
    if (!alertKey) return false;
    try {
      const raw = localStorage.getItem('deenora_dismissed_voice_alerts');
      if (!raw) return false;
      const arr = JSON.parse(raw);
      return Array.isArray(arr) && arr.includes(alertKey);
    } catch {
      return false;
    }
  }, []);

  const markVoiceAlertDismissed = useCallback((alertKey?: string) => {
    if (!alertKey) return;
    try {
      const raw = localStorage.getItem('deenora_dismissed_voice_alerts');
      const arr: string[] = raw ? JSON.parse(raw) : [];
      const next = Array.from(new Set([...(Array.isArray(arr) ? arr : []), alertKey])).slice(-100);
      localStorage.setItem('deenora_dismissed_voice_alerts', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }, []);

  const triggerIncomingVoiceAlert = useCallback((alertData: {
    id?: string;
    call_id?: string;
    audio_url?: string;
    title?: string;
    body?: string;
    institution_name?: string;
    autoPlay?: boolean;
  }) => {
    const audioUrl = String(alertData.audio_url || '').trim();
    if (!audioUrl) return;
    const dedupKey = alertData.call_id || alertData.id;
    if (!alertData.autoPlay && isVoiceAlertDismissed(dedupKey)) return;

    if (
      typeof window !== 'undefined' &&
      typeof (window as any).AndroidCallBridge?.triggerNativeAutoVoiceAlert === 'function' &&
      !alertData.autoPlay
    ) {
      (window as any).AndroidCallBridge.triggerNativeAutoVoiceAlert(
        alertData.call_id || alertData.id || '',
        alertData.institution_name || alertData.title || currentInstitution?.name || madrasah?.name || 'প্রতিষ্ঠান',
        audioUrl
      );
      return;
    }

    setActiveVoiceAlert({
      id: alertData.id,
      call_id: alertData.call_id,
      audio_url: audioUrl,
      title: alertData.title || 'জরুরি ভয়েস বার্তা',
      body: alertData.body || '',
      institution_name: alertData.institution_name || currentInstitution?.name || madrasah?.name || 'প্রতিষ্ঠান',
      autoPlay: Boolean(alertData.autoPlay),
    });
  }, [isVoiceAlertDismissed, currentInstitution?.name, madrasah?.name]);

  const fetchAppNotifications = useCallback(async () => {
    const activePhone = getParentPhone();
    const activeStudentId = student?.id || studentId;
    if (!activePhone && !activeStudentId) return;
    try {
      const items = await NotificationService.getInAppNotifications({
        guardianPhone: activePhone,
        studentId: activeStudentId,
        institutionId: currentInstitution?.id || madrasah?.id || student?.institution_id,
        limit: 50,
      });
      if (items && Array.isArray(items)) {
        setAppNotifications(items);

        // Check for recent unread auto_voice_alert (< 45s old) on load/resume
        const nowMs = Date.now();
        const recentVoice = items.find(n => {
          if (n.type !== 'auto_voice_alert' || n.is_read) return false;
          const ageMs = nowMs - new Date(n.created_at).getTime();
          if (ageMs < 0 || ageMs > 45 * 1000) return false;
          const parsed = parseAutoVoiceNotification(n.message);
          return Boolean(parsed.audio_url) && !isVoiceAlertDismissed(parsed.call_id || n.id);
        });
        if (recentVoice) {
          const parsed = parseAutoVoiceNotification(recentVoice.message);
          triggerIncomingVoiceAlert({
            id: recentVoice.id,
            call_id: parsed.call_id,
            audio_url: parsed.audio_url,
            title: recentVoice.title,
            body: parsed.text,
            institution_name: parsed.institution_name,
          });
        }
      }
    } catch (err) {
      console.warn('Error fetching app notifications:', err);
    }
  }, [student?.id, studentId, getParentPhone, currentInstitution?.id, madrasah?.id, student?.institution_id, isVoiceAlertDismissed, triggerIncomingVoiceAlert]);

  useEffect(() => {
    fetchAppNotifications();

    const activePhone = getParentPhone();
    const activeStudentId = student?.id || studentId;
    if (!activePhone && !activeStudentId) return;

    const channel = supabase
      .channel(`parent-notifications-stream-${activeStudentId || activePhone}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'app_notifications',
        },
        (payload) => {
          const newNotif = payload.new as AppNotification;
          const cleanActivePhone = String(activePhone || '').replace(/\D/g, '').slice(-10);
          const cleanNotifPhone = String(newNotif.guardian_phone || '').replace(/\D/g, '').slice(-10);
          const isForStudent = activeStudentId && newNotif.student_id === activeStudentId;
          const isForPhone = cleanActivePhone && cleanNotifPhone && (cleanActivePhone === cleanNotifPhone);

          if (isForStudent || isForPhone) {
            setAppNotifications(prev => [newNotif, ...prev.filter(n => n.id !== newNotif.id)]);
            if (newNotif.type === 'auto_voice_alert') {
              const parsed = parseAutoVoiceNotification(newNotif.message);
              if (parsed.audio_url) {
                triggerIncomingVoiceAlert({
                  id: newNotif.id,
                  call_id: parsed.call_id,
                  audio_url: parsed.audio_url,
                  title: newNotif.title,
                  body: parsed.text,
                  institution_name: parsed.institution_name,
                });
              }
            } else {
              playNotificationSound();
            }
            setNotifToast(newNotif.title || 'নতুন নোটিফিকেশন এসেছে 🔔');
            setTimeout(() => setNotifToast(null), 4000);
            if (newNotif.type === 'hifz') {
              fetchData();
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [student?.id, studentId, getParentPhone, fetchAppNotifications, triggerIncomingVoiceAlert]);

  // Handle URL ?action=auto_voice_alert&call_id=..., window.onAutoVoiceAlert, custom event, and SW messages
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlAction = params.get('action');
      const urlType = params.get('type');
      const callIdParam = params.get('call_id');
      if (
        (urlAction === 'auto_voice_alert' || urlType === 'auto_voice_alert' || String(callIdParam || '').startsWith('ivc_')) &&
        callIdParam
      ) {
        fetch(`/api/call?action=get_call_payload&call_id=${encodeURIComponent(callIdParam)}`)
          .then(r => r.ok ? r.json() : null)
          .then(fetched => {
            if (!fetched) return;
            const pObj = fetched?.payload || fetched || {};
            if (pObj.audio_url && pObj.type !== 'incoming_call') {
              triggerIncomingVoiceAlert({
                call_id: pObj.call_id || callIdParam,
                audio_url: pObj.audio_url,
                title: pObj.title,
                body: pObj.body,
                institution_name: pObj.institution_name,
              });
            }
          })
          .catch(() => {});
      }
    } catch {
      // ignore URL parse errors
    }

    const handleVoiceEventPayload = (data: any) => {
      if (!data) return;
      const pObj = data?.payload || data;
      if (pObj?.type === 'incoming_call' || pObj?.type === 'ACCEPT_CALL_FROM_NOTIFICATION' || pObj?.type === 'REJECT_CALL_FROM_NOTIFICATION') {
        return;
      }
      if (
        pObj?.type === 'auto_voice_alert' ||
        pObj?.type === 'AUTO_VOICE_ALERT' ||
        pObj?.call_mode === 'internet_voice_broadcast' ||
        (pObj?.audio_url && pObj?.type !== 'incoming_call')
      ) {
        triggerIncomingVoiceAlert({
          call_id: pObj.call_id || pObj.callId,
          audio_url: pObj.audio_url,
          title: pObj.title,
          body: pObj.body,
          institution_name: pObj.institution_name,
        });
      }
    };

    (window as any).onAutoVoiceAlert = handleVoiceEventPayload;
    const onCustomVoiceEvent = (e: any) => handleVoiceEventPayload(e?.detail);
    const onSwMessage = (e: MessageEvent) => handleVoiceEventPayload(e?.data);

    window.addEventListener('deenora:auto-voice-alert', onCustomVoiceEvent);
    if ('serviceWorker' in navigator && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      if ((window as any).onAutoVoiceAlert === handleVoiceEventPayload) {
        delete (window as any).onAutoVoiceAlert;
      }
      window.removeEventListener('deenora:auto-voice-alert', onCustomVoiceEvent);
      if ('serviceWorker' in navigator && navigator.serviceWorker) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [triggerIncomingVoiceAlert]);

  const getParentAuthHeaders = (extraHeaders: Record<string, string> = {}): Record<string, string> => {
    const headers: Record<string, string> = { ...extraHeaders };
    try {
      const parentSession = JSON.parse(localStorage.getItem('parent_session') || '{}');
      const token = typeof parentSession?.parent_token === 'string' ? parentSession.parent_token.trim() : '';
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
        headers['x-parent-token'] = token;
      }
    } catch {}
    return headers;
  };

  const handleMarkAsRead = async (notifId: string) => {
    setAppNotifications(prev => prev.map(n => n.id === notifId ? { ...n, is_read: true } : n));
    try {
      await NotificationService.markAsRead([notifId]);
      fetch('/api/parents/mark_read', {
        method: 'POST',
        headers: getParentAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ notification_ids: [notifId] })
      }).catch(() => {});
    } catch (e) {
      console.warn('markAsRead error:', e);
    }
  };

  const handleMarkAllAsRead = async () => {
    setMarkingAllRead(true);
    setAppNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    try {
      const activePhone = getParentPhone();
      const activeStudentId = student?.id || studentId;
      await NotificationService.markAllAsRead({
        guardianPhone: activePhone,
        studentId: activeStudentId,
      });
      fetch('/api/parents/mark_read', {
        method: 'POST',
        headers: getParentAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          guardian_phone: activePhone,
          student_id: activeStudentId,
        })
      }).catch(() => {});
    } catch (e) {
      console.warn('markAllAsRead error:', e);
    } finally {
      setMarkingAllRead(false);
    }
  };

  // Hook into global push notifications & live message sync
  useGlobalNotifications({
    institutionId: currentInstitution?.id || madrasah?.id || student?.institution_id,
    userId: student?.id || student?.guardian_phone,
    userRole: 'parent',
    studentClassId: student?.class_id || student?.classes?.id,
    studentClassName: student?.classes?.class_name || student?.class_name,
    onNewNotification: useCallback(() => {
      fetchData();
    }, [studentId, activeStudentId])
  });

  // Filter published routines that belong to student's class
  const publishedClassRoutines = useMemo(() => {
    const currentInst = currentInstitution || madrasah;
    const config = currentInst?.config_json as any;
    let allSavedRoutines: any[] = [];
    if (config?.saved_exam_routines && Array.isArray(config.saved_exam_routines)) {
      allSavedRoutines = config.saved_exam_routines;
    }
    
    // Filter only published routines (is_published !== false)
    const published = allSavedRoutines.filter(r => r.is_published !== false);
    
    const studentClassId = student?.class_id || student?.classes?.id;
    const studentClassName = (student?.classes?.class_name || '').toLowerCase().trim();

    const matchedRoutines: any[] = [];

    published.forEach(r => {
      const isSingleClassMode = r.routineSelectionMode === 'class';
      if (isSingleClassMode && r.selectedRoutineClassId && studentClassId && r.selectedRoutineClassId !== studentClassId) {
        return;
      }
      if (!isSingleClassMode && Array.isArray(r.selectedMasterClassIds) && r.selectedMasterClassIds.length > 0 && studentClassId && !r.selectedMasterClassIds.includes(studentClassId)) {
        return;
      }

      const classDays: any[] = [];
      let hasAnyAfternoonInRoutine = false;
      let hasAnyEveningInRoutine = false;

      (r.routineData || []).forEach((dayObj: any) => {
        const morningSlots = dayObj?.morning?.subjects || (Array.isArray(dayObj?.subjects) ? dayObj.subjects : []);
        const afternoonSlots = dayObj?.afternoon?.subjects || [];
        const eveningSlots = dayObj?.evening?.subjects || [];
        
        let morningMatch = null;
        let afternoonMatch = null;
        let eveningMatch = null;

        if (isSingleClassMode) {
          morningMatch = morningSlots.find((s: any) => 
            (studentClassId && s.classId === studentClassId) || 
            (studentClassName && s.className && s.className.toLowerCase().trim() === studentClassName)
          ) || morningSlots[0];

          afternoonMatch = afternoonSlots.find((s: any) => 
            (studentClassId && s.classId === studentClassId) || 
            (studentClassName && s.className && s.className.toLowerCase().trim() === studentClassName)
          ) || afternoonSlots[0];

          eveningMatch = eveningSlots.find((s: any) => 
            (studentClassId && s.classId === studentClassId) || 
            (studentClassName && s.className && s.className.toLowerCase().trim() === studentClassName)
          ) || eveningSlots[0];
        } else {
          morningMatch = morningSlots.find((s: any) => 
            (studentClassId && s.classId === studentClassId) || 
            (studentClassName && s.className && s.className.toLowerCase().trim() === studentClassName)
          );
          afternoonMatch = afternoonSlots.find((s: any) => 
            (studentClassId && s.classId === studentClassId) || 
            (studentClassName && s.className && s.className.toLowerCase().trim() === studentClassName)
          );
          eveningMatch = eveningSlots.find((s: any) => 
            (studentClassId && s.classId === studentClassId) || 
            (studentClassName && s.className && s.className.toLowerCase().trim() === studentClassName)
          );
        }

        const morningSubject = morningMatch?.subject?.trim() || (typeof dayObj?.morningSubject === 'string' ? dayObj.morningSubject.trim() : '');
        const afternoonSubject = afternoonMatch?.subject?.trim() || (typeof dayObj?.afternoonSubject === 'string' ? dayObj.afternoonSubject.trim() : '');
        const eveningSubject = eveningMatch?.subject?.trim() || (typeof dayObj?.eveningSubject === 'string' ? dayObj.eveningSubject.trim() : '');

        const hasMorning = Boolean(morningSubject && morningSubject !== '*****' && morningSubject !== '---');
        const hasAfternoon = Boolean(afternoonSubject && afternoonSubject !== '*****' && afternoonSubject !== '---');
        const hasEvening = Boolean(eveningSubject && eveningSubject !== '*****' && eveningSubject !== '---');

        if (hasAfternoon) hasAnyAfternoonInRoutine = true;
        if (hasEvening) hasAnyEveningInRoutine = true;

        if (hasMorning || hasAfternoon || hasEvening) {
          classDays.push({
            id: dayObj.id || Math.random().toString(),
            date: (() => {
              const dVal = dayObj.date || dayObj.isoDate;
              if (!dVal) return '';
              const dObj = new Date(dVal);
              if (isNaN(dObj.getTime())) return dVal;
              return dObj.toLocaleDateString('en-GB'); // DD/MM/YYYY
            })(),
            day: dayObj.day || '',
            morningSubject: hasMorning ? morningSubject : '—',
            morningTime: dayObj.morning?.time || r.routineMorningTime || (r.routineMorningStart ? `${r.routineMorningStart} - ${r.routineMorningEnd}` : ''),
            morningRoom: morningMatch?.room || dayObj.morningRoom || '',
            afternoonSubject: hasAfternoon ? afternoonSubject : '—',
            afternoonTime: dayObj.afternoon?.time || r.routineAfternoonTime || (r.routineAfternoonStart ? `${r.routineAfternoonStart} - ${r.routineAfternoonEnd}` : ''),
            afternoonRoom: afternoonMatch?.room || dayObj.afternoonRoom || '',
            eveningSubject: hasEvening ? eveningSubject : '—',
            eveningTime: dayObj.evening?.time || r.routineEveningTime || (r.routineEveningStart ? `${r.routineEveningStart} - ${r.routineEveningEnd}` : ''),
            eveningRoom: eveningMatch?.room || dayObj.eveningRoom || ''
          });
        }
      });

      if (classDays.length > 0) {
        matchedRoutines.push({
          ...r,
          hasAfternoon: hasAnyAfternoonInRoutine || Boolean(r.showRoutineAfternoon),
          hasEvening: hasAnyEveningInRoutine || Boolean(r.showRoutineEvening),
          eveningLabel: (r.routineEveningLabel || '').trim() || 'সন্ধ্যা',
          days: classDays
        });
      }
    });

    return matchedRoutines;
  }, [currentInstitution, madrasah, student]);

  const fetchData = async (targetStudentId?: string, targetRegNo?: string, targetAcademicYearId?: string) => {
    const sId = typeof targetStudentId === 'string' ? targetStudentId : (activeStudentId || studentId);
    const regNo = typeof targetRegNo === 'string' ? targetRegNo : undefined;
    const yearIdToFetch = targetAcademicYearId !== undefined ? targetAcademicYearId : (selectedAcademicYearId || '');
    if (typeof targetStudentId === 'string' && targetStudentId !== student?.id) {
      setSwitchingChildId(targetStudentId);
    }
    if (!loading) setRefreshing(true);
    try {
      const parentSession = JSON.parse(localStorage.getItem('parent_session') || '{}');
      const phone = parentSession.guardian_phone || student?.guardian_phone;
      const actualRegNo = regNo !== undefined ? regNo : parentSession.registration_number;

      if (!phone || (!actualRegNo && !sId)) {
        handleLogout();
        return;
      }

      let url = `/api/parents/data?phone=${encodeURIComponent(phone)}`;
      if (sId) url += `&student_id=${encodeURIComponent(sId)}`;
      if (actualRegNo) url += `&reg_no=${encodeURIComponent(actualRegNo)}`;
      if (yearIdToFetch) url += `&academic_year_id=${encodeURIComponent(yearIdToFetch)}`;

      const response = await fetch(url, {
        headers: getParentAuthHeaders()
      });
      const data = await response.json();

      if (!response.ok) {
        setError(data.error);
        throw new Error(data.error);
      }

      setError(null);
      const currentSId = data.student?.id || sId;
      const isDefaultActiveResp = !yearIdToFetch || yearIdToFetch === data.activeAcademicYearId;
      const cacheKeyToWrite = isDefaultActiveResp
        ? `parent_data_v2_${currentSId}`
        : `parent_data_v2_${currentSId}_${data.selectedAcademicYear?.id || yearIdToFetch}`;
      localStorage.setItem(cacheKeyToWrite, JSON.stringify({
        data,
        timestamp: Date.now()
      }));

      if (data.student) {
        setActiveStudentId(data.student.id);
        localStorage.setItem('parent_session', JSON.stringify({
          student_id: data.student.id,
          guardian_phone: data.student.guardian_phone || phone,
          registration_number: data.student.registration_number,
          institution_id: data.student.institution_id,
          parent_token: data.parent_token || parentSession.parent_token || '',
          institution: data.institution || parentSession.institution || null,
          role: 'parent'
        }));
        registerNativePushToken(data.student.id, data.student.guardian_phone || phone, data.student.institution_id);
      }

      applyData(data);
    } catch (error) {
      console.error('Error fetching parent data:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setSwitchingChildId(null);
    }
  };

  const handleSwitchChild = (child: any) => {
    if (!child || child.id === student?.id || Boolean(switchingChildId)) return;
    setSelectedAcademicYearId(null);
    setSelectedAcademicYear(null);
    setSelectedExamId(null);
    fetchData(child.id, child.registration_number, '');
  };

  const handleChangeAcademicYear = (newYearId: string) => {
    if (!newYearId || newYearId === selectedAcademicYearId) return;
    setSelectedAcademicYearId(newYearId);
    setSelectedExamId(null);
    fetchData(activeStudentId || studentId, undefined, newYearId);
  };

  const handleLogout = () => {
    fetch('/api/parents/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem('parent_session');
    hardReload();
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    setFeedbackSuccess(null);

    const cleanSubject = feedbackSubject.trim();
    const cleanDetails = feedbackDetails.trim();
    if (cleanSubject.length < 2) {
      setFeedbackError('অনুগ্রহ করে সংক্ষিপ্ত বিষয় লিখুন।');
      return;
    }
    if (cleanDetails.length < 3) {
      setFeedbackError('অনুগ্রহ করে বিস্তারিত বার্তা লিখুন।');
      return;
    }

    let parentSession: any = {};
    try {
      parentSession = JSON.parse(localStorage.getItem('parent_session') || '{}');
    } catch {}

    const targetStudentId = student?.id || activeStudentId || studentId || parentSession.student_id || '';
    const targetInstId = student?.institution_id || currentInstitution?.id || madrasah?.id || parentSession.institution_id || '';
    const targetPhone = student?.guardian_phone || parentSession.guardian_phone || '';

    if (!targetStudentId || !targetInstId || !targetPhone) {
      setFeedbackError('শিক্ষার্থীর সেশন তথ্য পাওয়া যায়নি। দয়া করে পেজ রিফ্রেশ করে আবার চেষ্টা করুন।');
      return;
    }

    setFeedbackSubmitting(true);
    try {
      const response = await fetch('/api/parents?action=submit_feedback', {
        method: 'POST',
        headers: getParentAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          student_id: targetStudentId,
          institution_id: targetInstId,
          guardian_phone: targetPhone,
          category: feedbackCategory,
          subject: cleanSubject,
          details: cleanDetails,
          is_anonymous: feedbackAnonymous
        })
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.feedback) {
        throw new Error(result?.error || 'বার্তা পাঠাতে সমস্যা হয়েছে।');
      }

      const nextList = [result.feedback, ...parentFeedbacks];
      setParentFeedbacks(nextList);

      // Update local cache so immediate reload keeps the newly submitted feedback
      try {
        const cacheRaw = localStorage.getItem(`parent_data_v2_${targetStudentId}`);
        if (cacheRaw) {
          const parsedCache = JSON.parse(cacheRaw);
          if (parsedCache?.data) {
            parsedCache.data.parentFeedbacks = nextList;
            localStorage.setItem(`parent_data_v2_${targetStudentId}`, JSON.stringify(parsedCache));
          }
        }
      } catch {}

      setFeedbackSubject('');
      setFeedbackDetails('');
      setFeedbackAnonymous(false);
      setFeedbackSuccess('আপনার বার্তা গোপনীয়ভাবে প্রিন্সিপাল / অ্যাডমিনের কাছে পাঠানো হয়েছে।');
      setNotifToast('অভিযোগ/পরামর্শ সফলভাবে পাঠানো হয়েছে!');
      setTimeout(() => setNotifToast(null), 4000);
    } catch (err: any) {
      setFeedbackError(err?.message || 'বার্তা পাঠাতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  const isTabActive = (tab: string) => activeTab === tab;
  const academicYearStart =
    selectedAcademicYear?.start_date ||
    currentInstitution?.config_json?.academic_year_start ||
    madrasah?.config_json?.academic_year_start;
  const isArchivedAcademicYear = Boolean(
    selectedAcademicYear?.id &&
    activeAcademicYearId &&
    selectedAcademicYear.id !== activeAcademicYearId
  );
  const selectedYearNum = useMemo(() => {
    const sd = selectedAcademicYear?.start_date;
    if (sd && /^\d{4}/.test(String(sd))) {
      const yr = Number(String(sd).slice(0, 4));
      if (Number.isFinite(yr) && yr >= 2000 && yr <= 2100) return yr;
    }
    return new Date().getFullYear();
  }, [selectedAcademicYear?.start_date]);
  const selectedYearDisplayLabel = useMemo(() => {
    const raw = selectedAcademicYear?.year_name || String(selectedYearNum);
    return toBanglaNum(raw);
  }, [selectedAcademicYear?.year_name, selectedYearNum]);
  const displayClassName =
    student?.display_class_name || student?.classes?.class_name || 'N/A';

  useEffect(() => {
    const sd = selectedAcademicYear?.start_date;
    if (sd && /^\d{4}/.test(String(sd))) {
      const yr = Number(String(sd).slice(0, 4));
      if (Number.isFinite(yr) && yr >= 2000 && yr <= 2100) {
        setViewYear(yr);
        const now = new Date();
        if (yr !== now.getFullYear()) {
          const endDateStr = selectedAcademicYear?.end_date ? String(selectedAcademicYear.end_date) : '';
          if (yr < now.getFullYear() && /^\d{4}-\d{2}/.test(endDateStr)) {
            const em = Number(endDateStr.slice(5, 7)) - 1;
            setViewMonth(em >= 0 && em <= 11 ? em : 11);
          } else {
            const sm = Number(String(sd).slice(5, 7)) - 1;
            setViewMonth(sm >= 0 && sm <= 11 ? sm : 0);
          }
        } else {
          setViewMonth(now.getMonth());
        }
      }
    }
  }, [selectedAcademicYear?.id, selectedAcademicYear?.start_date]);

  // Attendance Stats for the month
  const today = useMemo(() => new Date(), []);
  
  const monthAttendance = useMemo(() => {
    return attendance.filter(a => {
      const d = new Date(a.date);
      return d.getMonth() === viewMonth && d.getFullYear() === viewYear;
    });
  }, [attendance, viewMonth, viewYear]);

  const filteredAttendance = useMemo(() => {
    return attendanceFilter === 'all' 
      ? monthAttendance 
      : monthAttendance.filter(a => a.status === attendanceFilter);
  }, [attendanceFilter, monthAttendance]);

  const cleanStudentNotes = (notes: string) => {
    if (!notes) return "";
    return notes.replace(/\[[A-Z0-9_]+:.*?\]/g, "").trim();
  };

  const accStartDate = useMemo(() => {
    if (student?.notes) {
      const match = student.notes.match(/\[ACC_START:(.*?)\]/);
      return match ? match[1] : '';
    }
    return '';
  }, [student]);

  const getFeeDetailsForMonth = useCallback((monthStr: string) => {
    const monthFees = fees.filter(f => f.month === monthStr);
    const actualPaid = monthFees.reduce((sum, f) => sum + (Number(f.amount_paid) || 0), 0);
    const discountAmt = monthFees.reduce((sum, f) => sum + (Number(f.discount) || 0), 0);
    
    const monthPayable = feeStructures.reduce((sum, s) => {
      const setting = studentFeeSettings.find(set => set.fee_structure_id === s.id);
      const isEnabled = setting ? setting.is_enabled : true;
      const isMonthExpired = s.due_date && monthStr > s.due_date.slice(0, 7);
      const isMonthNotStarted = s.start_date && monthStr < s.start_date.slice(0, 7);
      
      const yearStart =
        selectedAcademicYear?.start_date ||
        currentInstitution?.config_json?.academic_year_start ||
        madrasah?.config_json?.academic_year_start;
      const isBeforeYearStart = yearStart && monthStr < yearStart.slice(0, 7);
      
      // Respect individual student accounting start date
      const isBeforeAccStart = accStartDate && monthStr < accStartDate.slice(0, 7);
      
      const amountToCharge = setting?.custom_amount !== undefined && setting?.custom_amount !== null ? Number(setting.custom_amount) : Number(s.amount);
      return (isEnabled && !isMonthExpired && !isMonthNotStarted && !isBeforeYearStart && !isBeforeAccStart) ? sum + amountToCharge : sum;
    }, 0);
    
    const paidAmtTotal = actualPaid + discountAmt;
    let status = 'unpaid';
    if (monthPayable > 0) {
      if (paidAmtTotal >= monthPayable) status = 'paid';
      else if (paidAmtTotal > 0) status = 'partial';
      else status = 'unpaid';
    } else if (paidAmtTotal > 0) {
      status = 'paid';
    } else {
      status = 'no_fee';
    }

    return { 
      payable: monthPayable, 
      paid: actualPaid,
      discount: discountAmt,
      due: Math.max(0, monthPayable - actualPaid - discountAmt),
      status
    };
  }, [fees, feeStructures, studentFeeSettings, selectedAcademicYear?.start_date, currentInstitution, madrasah, accStartDate]);

  const totalPaid = useMemo(() => {
    return fees.reduce((sum, f) => sum + (Number(f.amount_paid) || 0), 0);
  }, [fees]);

  const totalDiscount = useMemo(() => {
    return fees.reduce((sum, f) => sum + (Number(f.discount) || 0), 0);
  }, [fees]);
  
  const feeStats = useMemo(() => {
    const currentYearForFees = String(selectedYearNum);
    const acStart = academicYearStart ? new Date(academicYearStart) : null;
    const startMonthIdx = acStart && acStart.getFullYear() === selectedYearNum ? acStart.getMonth() + 1 : 1;

    const currentCalYear = today.getFullYear();
    let endMonthIdx = today.getMonth() + 1;
    if (isArchivedAcademicYear || selectedYearNum < currentCalYear) {
      const endDateStr = selectedAcademicYear?.end_date ? String(selectedAcademicYear.end_date) : '';
      if (/^\d{4}-\d{2}/.test(endDateStr) && Number(endDateStr.slice(0, 4)) === selectedYearNum) {
        endMonthIdx = Number(endDateStr.slice(5, 7));
      } else {
        endMonthIdx = 12;
      }
    } else if (selectedYearNum > currentCalYear) {
      endMonthIdx = 0;
    }

    let totalPayableTotal = 0;

    for (let m = startMonthIdx; m <= endMonthIdx; m++) {
        const monthStr = `${currentYearForFees}-${String(m).padStart(2, '0')}`;
        const details = getFeeDetailsForMonth(monthStr);
        totalPayableTotal += details.payable;
    }

    const tPaid = fees.reduce((sum, f) => sum + (Number(f.amount_paid) || 0), 0);
    const tDiscount = fees.reduce((sum, f) => sum + (Number(f.discount) || 0), 0);
    const totalDue = Math.max(0, totalPayableTotal - tPaid - tDiscount);

    return {
      pendingFees: totalDue,
      totalPayable: totalPayableTotal,
      totalPaid: tPaid,
      totalDiscount: tDiscount
    };
  }, [fees, getFeeDetailsForMonth, academicYearStart, selectedYearNum, isArchivedAcademicYear, selectedAcademicYear?.end_date, today]);

  const stats = useMemo(() => {
    return {
      present: monthAttendance.filter(a => a.status === 'present').length,
      absent: monthAttendance.filter(a => a.status === 'absent').length,
      late: monthAttendance.filter(a => a.status === 'late').length,
      total: monthAttendance.length,
      pendingFees: feeStats.pendingFees,
      totalPayable: feeStats.totalPayable,
      lastGpa: results.length > 0
        ? (
            (results[0].result_mode === 'befaq' || results[0].result_mode === 'division')
              ? (results[0].division || results[0].gpa_grade || '--')
              : (results[0].gpa !== undefined && results[0].gpa !== null && results[0].gpa !== '' ? results[0].gpa : (results[0].gpa_grade || '--'))
          )
        : '--'
    };
  }, [monthAttendance, feeStats, results]);

  const attendanceRate = useMemo(() => {
    return stats.total > 0 ? Math.round((stats.present / stats.total) * 100) : 0;
  }, [stats]);
  
  // Calculate average performance across all exams
  const performanceRate = useMemo(() => {
    let totalObtained = 0;
    let totalFull = 0;
    results.forEach(exam => {
      if (typeof exam?.total_marks === 'number' && typeof exam?.total_full === 'number' && exam.total_full > 0) {
        totalObtained += exam.total_marks;
        totalFull += exam.total_full;
      } else if (Array.isArray(exam?.marks)) {
        exam.marks.forEach((m: any) => {
          totalObtained += Number(m.obtained) || 0;
          totalFull += Number(m.full) || 100;
        });
      }
    });
    return totalFull > 0 ? Math.round((totalObtained / totalFull) * 100) : 0;
  }, [results]);

  const chartLang: 'bn' | 'en' = lang === 'en' ? 'en' : 'bn';

  const progressExamSeries = useMemo<ExamProgressPoint[]>(() => {
    if (!Array.isArray(results) || results.length === 0) return [];
    return [...results]
      .sort((a, b) => {
        const tA = new Date(a?.date || 0).getTime() || 0;
        const tB = new Date(b?.date || 0).getTime() || 0;
        return tA - tB;
      })
      .map((exam) => {
        const marksArr = Array.isArray(exam?.marks) ? exam.marks : [];
        const obtained =
          typeof exam?.total_marks === 'number'
            ? exam.total_marks
            : marksArr.reduce((sum: number, m: any) => sum + (Number(m?.obtained) || 0), 0);
        const fullMarks =
          typeof exam?.total_full === 'number' && exam.total_full > 0
            ? exam.total_full
            : marksArr.reduce((sum: number, m: any) => sum + (Number(m?.full) || 100), 0);
        const pct = fullMarks > 0 ? Math.min(100, Math.max(0, Math.round((obtained / fullMarks) * 100))) : 0;
        return {
          examName: exam?.name || (chartLang === 'bn' ? 'পরীক্ষা' : 'Exam'),
          percentage: pct,
          obtained: Math.round(obtained * 10) / 10,
          fullMarks,
          grade: exam?.gpa_grade || undefined,
          date: exam?.date || undefined,
        };
      });
  }, [results, chartLang]);

  const progressAttendanceSeries = useMemo(
    () => buildLastSixMonthsAttendanceSeries(attendance || [], chartLang),
    [attendance, chartLang]
  );

  const showHifzDiary = useMemo(() => {
    return Boolean(modules.hifz_tracker === true || hifzRecords.length > 0);
  }, [modules.hifz_tracker, hifzRecords.length]);

  const showHostelCard = useMemo(() => {
    return Boolean(hostelAllocation || modules.hostel_management === true || hostelLeaves.length > 0);
  }, [hostelAllocation, modules.hostel_management, hostelLeaves.length]);

  const activeHostelLeave = useMemo(() => {
    return hostelLeaves.find((l: any) => l.status === 'active' || l.status === 'approved') || null;
  }, [hostelLeaves]);

  const latestHostelLeave = hostelLeaves[0] || null;

  const hifzParaProgress = useMemo(() => {
    const base = computeHifzParaProgress(hifzRecords, student);
    return {
      ...base,
      latestRecord: hifzRecords[0] || null,
    };
  }, [hifzRecords, student]);

  const recentActivities = useMemo(() => {
    const latestHifz = hifzRecords[0];
    return [
      ...(showHifzDiary && latestHifz ? [{
        icon: BookOpen,
        id: 'hifz',
        title: `${DEPT_LABELS[latestHifz.department]?.bn || 'হিফজ'} সবক ডায়েরি`,
        sub: [
          latestHifz.para_no != null ? `পারা ${toBanglaNum(latestHifz.para_no)}` : '',
          latestHifz.page_from != null
            ? `পৃঃ ${toBanglaNum(latestHifz.page_from)}${latestHifz.page_to != null && latestHifz.page_to !== latestHifz.page_from ? `–${toBanglaNum(latestHifz.page_to)}` : ''}`
            : '',
          latestHifz.record_date ? toBanglaNum(latestHifz.record_date) : '',
        ].filter(Boolean).join(' · '),
        trail: latestHifz.grade ? (GRADE_LABELS[latestHifz.grade]?.bn || 'সংরক্ষিত') : 'সংরক্ষিত',
        color: 'emerald',
        timestamp: new Date(latestHifz.updated_at || latestHifz.created_at || latestHifz.record_date).getTime() || Date.now()
      }] : []),
      ...(modules.attendance !== false && attendance.length > 0 ? [{
        icon: CheckCircle2,
        id: 'att',
        title: 'উপস্থিতি রেকর্ড',
        sub: new Date(attendance[0].date).toLocaleDateString('bn-BD'),
        trail: attendance[0].status === 'present' ? 'উপস্থিত' : 'অনুপস্থিত',
        color: attendance[0].status === 'present' ? 'emerald' : 'red',
        timestamp: new Date(attendance[0].date).getTime()
      }] : []),
      ...(modules.accounting !== false && fees.length > 0 ? [{
        icon: CreditCard,
        id: 'fee',
        title: 'ফি এর তথ্য',
        sub: fees[0].month,
        trail: fees[0].status === 'paid' ? 'পরিশোধিত' : 'বকেয়া',
        color: fees[0].status === 'paid' ? 'blue' : 'orange',
        timestamp: new Date(fees[0].created_at || '').getTime() || Date.now()
      }] : []),
      ...((modules.results !== false || modules.exam !== false) && results.length > 0 ? [{
        icon: GraduationCap,
        id: 'res',
        title: 'পরীক্ষার ফলাফল',
        sub: results[0].name,
        trail: results[0].gpa || 'প্রকাশিত',
        color: 'purple',
        timestamp: new Date(results[0].date).getTime()
      }] : []),
      ...(notices.length > 0 ? [{
        icon: Bell,
        id: 'not',
        title: 'নতুন নোটিশ',
        sub: notices[0].title,
        trail: 'দেখুন',
        color: 'orange',
        timestamp: new Date(notices[0].created_at).getTime()
      }] : [])
    ].sort((a, b) => b.timestamp - a.timestamp).slice(0, 4);
  }, [attendance, fees, results, notices, modules, showHifzDiary, hifzRecords]);

  const currentExam = useMemo(() => {
    return results.find(e => e.id === selectedExamId) || results[0] || null;
  }, [results, selectedExamId]);

  return (
    <>
    <AnimatePresence mode="wait">
      {downloadingReport && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[1000] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 max-w-sm w-full shadow-2xl text-center animate-in zoom-in duration-300">
            <div className="relative w-24 h-24 mx-auto mb-6">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                <circle 
                  className="text-slate-100 dark:text-slate-800" 
                  strokeWidth="8" 
                  stroke="currentColor" 
                  fill="transparent" 
                  r="42" 
                  cx="50" 
                  cy="50" 
                />
                <circle 
                  className="text-blue-600 transition-all duration-300 ease-out" 
                  strokeWidth="8" 
                  strokeDasharray={263.89} 
                  strokeDashoffset={263.89 * (1 - downloadProgress / 100)} 
                  strokeLinecap="round" 
                  stroke="currentColor" 
                  fill="transparent" 
                  r="42" 
                  cx="50" 
                  cy="50" 
                />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center font-black text-xl dark:text-white">
                {downloadProgress}%
              </div>
            </div>
            <h3 className="text-xl font-black mb-2 dark:text-white">
              {'ফাইল তৈরি হচ্ছে...'}
            </h3>
            <p className="text-slate-500 text-sm">
              {'দয়া করে কিছুক্ষণ অপেক্ষা করুন।'}
            </p>
          </div>
        </div>
      )}
      {error ? (
        <motion.div
          key="error-screen"
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center"
        >
          <div className="w-24 h-24 bg-red-50 text-red-500 rounded-full flex items-center justify-center mb-6 shadow-sm border border-red-100">
             <XCircle size={48} />
          </div>
          <h1 className="text-2xl font-black text-slate-800 mb-2 font-noto">
             {error.includes('ইন-অ্যাক্টিভ') ? 'শিক্ষার্থী ইন-অ্যাক্টিভ' : 'ত্রুটি হয়েছে'}
          </h1>
          <p className="text-slate-500 mb-8 max-w-sm font-noto">
             {error}
          </p>
          <div className="flex flex-col gap-3 w-full max-w-xs mx-auto">
            <button 
              onClick={() => fetchData()} 
              className="flex items-center justify-center gap-2 px-8 py-4 bg-slate-800 text-white rounded-2xl font-black shadow-lg shadow-slate-200 active:scale-95 transition-all"
            >
              <RefreshCw size={20} className={refreshing ? 'animate-spin' : ''} />
              আবার চেষ্টা করুন
            </button>
            <button 
              onClick={handleLogout} 
              className="px-8 py-4 bg-white text-slate-600 border border-slate-200 rounded-2xl font-black active:scale-95 transition-all"
            >
              লগ আউট
            </button>
          </div>
        </motion.div>
      ) : (
        <motion.div
          key="main-portal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="flex h-full w-full bg-[#0F172A] overflow-hidden relative"
        >
          <div className="flex flex-1 h-full w-full bg-slate-50 overflow-hidden relative">

      {/* Desktop Sidebar */}
      <div className="hidden md:flex md:w-64 lg:w-72 flex-col border-r h-full fixed top-0 left-0 z-50 bg-white border-blue-100 shadow-sm">
        <div className="p-6 border-b border-blue-100/60 flex flex-col justify-center">
          <div className="flex items-center gap-4">
             <div className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm overflow-hidden shrink-0 bg-slate-50 border border-slate-100 relative">
               {madrasah?.logo_url && (
                 <img
                   src={madrasah.logo_url}
                   className="w-full h-full object-contain"
                   alt="Logo"
                   onError={(e) => {
                     e.currentTarget.style.display = 'none';
                     const fb = e.currentTarget.parentElement?.querySelector('.fallback-logo-parent');
                     if (fb) (fb as HTMLElement).style.display = 'flex';
                   }}
                 />
               )}
               <BookOpen size={24} className={`text-blue-600 fallback-logo-parent ${madrasah?.logo_url ? 'hidden' : 'flex'}`} />
             </div>
             <div className="min-w-0">
               <h1 className="text-lg font-black leading-tight tracking-tight font-noto line-clamp-3 text-[#1E293B]">
                 {madrasah?.name || 'Deenora'}
               </h1>
               <p className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mt-1 font-noto">
                 Parent Portal
               </p>
             </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar">
           {[
             { id: 'home', icon: LayoutDashboard, label: 'ড্যাশবোর্ড', visible: true },
             { id: 'chat', icon: MessageSquareText, label: 'লাইভ চ্যাট', visible: isLiveChatEnabled },
             { id: 'attendance', icon: ClipboardList, label: 'উপস্থিতি', visible: modules.attendance !== false },
             { id: 'results', icon: GraduationCap, label: 'ফলাফল', visible: (modules.results !== false || modules.exam !== false) },
             { id: 'fees', icon: Banknote, label: 'ফি ও বকেয়া', visible: modules.accounting !== false },
             { id: 'notices', icon: Bell, label: 'নোটিশ', visible: true },
             { id: 'feedback', icon: MessageSquare, label: 'অভিযোগ ও পরামর্শ', visible: true },
             { id: 'profile', icon: User, label: 'প্রোফাইল', visible: true }
           ].filter(t => t.visible).map(tab => (
             <button
               key={tab.id}
               onClick={() => setActiveTab(tab.id as any)}
               className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full group cursor-pointer ${
                 isTabActive(tab.id) 
                   ? 'bg-blue-50 text-blue-700 font-bold shadow-sm' 
                   : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium'
               }`}
             >
               <tab.icon 
                 size={22} 
                 strokeWidth={isTabActive(tab.id) ? 2.5 : 2} 
                 className={`${isTabActive(tab.id) ? 'text-blue-700' : 'text-slate-400 group-hover:text-blue-600 transition-colors'}`}
               />
               <span className="text-sm font-bold font-noto">{tab.label}</span>
             </button>
           ))}
        </nav>
        <div className="p-4 border-t border-slate-100">
           <button onClick={handleLogout} className="flex items-center gap-3 px-4 py-3 rounded-2xl transition-all w-full text-red-500 hover:bg-red-50 cursor-pointer font-medium">
             <LogOut size={20} />
             <span className="text-sm font-bold font-noto">লগ আউট</span>
           </button>
        </div>
      </div>

      <div className="flex-1 min-w-0 md:ml-64 lg:ml-72 flex flex-col h-full overflow-hidden bg-blue-50/50 relative">
        {/* Top Header - Hidden when inside chat to give full native app screen space */}
        {activeTab !== 'chat' && (
          <header 
            className="px-3.5 sm:px-6 lg:px-8 pb-3 md:py-3.5 flex items-center justify-between gap-2.5 bg-white/95 backdrop-blur-xl border-b border-slate-200/70 z-40 sticky top-0 shrink-0"
            style={{ paddingTop: 'calc(0.65rem + env(safe-area-inset-top, 0px))' }}
          >
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
              <div className="md:hidden w-9 h-9 bg-slate-50 border border-slate-200/80 rounded-xl flex items-center justify-center overflow-hidden shrink-0 shadow-xs">
                {madrasah?.logo_url ? (
                  <img
                    src={madrasah.logo_url}
                    alt={madrasah?.name || 'Logo'}
                    className="w-full h-full object-contain p-0.5"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                      const fb = e.currentTarget.nextElementSibling as HTMLElement | null;
                      if (fb) fb.style.display = 'flex';
                    }}
                  />
                ) : null}
                <div className={`w-full h-full bg-blue-600 text-white items-center justify-center ${madrasah?.logo_url ? 'hidden' : 'flex'}`}>
                  <BookOpen size={17} />
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-[15px] sm:text-base md:text-lg font-black text-slate-900 font-noto tracking-tight truncate">
                  {madrasah?.name || 'অভিভাবক পোর্টাল'}
                </h1>
                <p className="hidden md:block text-[11px] text-slate-500 font-medium font-noto truncate">
                  আপনার সন্তানের সকল আপডেট এক নজরে
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {academicYears.length > 0 && (
                <div
                  className={`relative flex items-center rounded-full border min-h-[40px] sm:min-h-[42px] px-2.5 sm:px-3 text-xs font-bold font-noto transition-colors ${
                    isArchivedAcademicYear
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-blue-50/90 border-blue-200/90 text-blue-800'
                  }`}
                  title="শিক্ষাবর্ষ পরিবর্তন করুন"
                >
                  <Calendar size={13} className={`shrink-0 mr-1 ${isArchivedAcademicYear ? 'text-amber-600' : 'text-blue-600'}`} />
                  {academicYears.length > 1 ? (
                    <select
                      aria-label="শিক্ষাবর্ষ নির্বাচন করুন"
                      value={selectedAcademicYearId || activeAcademicYearId || ''}
                      onChange={(e) => handleChangeAcademicYear(e.target.value)}
                      disabled={refreshing}
                      className="bg-transparent text-[11px] sm:text-xs font-bold font-noto focus:outline-none cursor-pointer pr-0.5 max-w-[78px] sm:max-w-[132px] tabular-nums"
                    >
                      {academicYears.map((yr) => {
                        const isArch = yr.id !== activeAcademicYearId;
                        return (
                          <option key={yr.id} value={yr.id} className="text-slate-900 bg-white">
                            {toBanglaNum(yr.year_name || (yr.start_date ? String(yr.start_date).slice(0, 4) : ''))}
                            {isArch ? ' (আর্কাইভ)' : ''}
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <span className="text-[11px] sm:text-xs font-bold font-noto tabular-nums whitespace-nowrap">
                      {selectedYearDisplayLabel}
                    </span>
                  )}
                </div>
              )}
              {notifPermission === 'granted' && (
                <button
                  onClick={handleTestPushNotification}
                  className="hidden lg:inline-flex min-h-[42px] px-3 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-xl border border-emerald-200 text-xs font-bold items-center gap-1.5 transition-colors cursor-pointer"
                  title="টেস্ট নোটিফিকেশন পাঠান"
                >
                  <Smartphone size={14} />
                  <span>টেস্ট নোটিফিকেশন</span>
                </button>
              )}
              {/* Notification Center Trigger Button */}
              <button 
                onClick={() => setShowNotificationCenter(true)} 
                className={`min-w-[42px] min-h-[42px] px-2.5 sm:px-3.5 rounded-full sm:rounded-xl transition-colors active:scale-95 border flex items-center justify-center gap-2 font-bold text-xs font-noto cursor-pointer relative ${
                  unreadNotifCount > 0
                    ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                    : 'bg-slate-50 text-slate-700 border-slate-200/80 hover:bg-slate-100'
                }`}
                title="নোটিফিকেশন সেন্টার দেখুন"
                aria-label="নোটিফিকেশন সেন্টার দেখুন"
              >
                <div className="relative flex items-center justify-center">
                  <Bell size={18} className={unreadNotifCount > 0 ? 'text-amber-600' : 'text-slate-600'} />
                  {unreadNotifCount > 0 && (
                    <span className="absolute -top-2 -right-2 bg-rose-600 text-white text-[10px] font-black min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center border-2 border-white shadow-xs tabular-nums">
                      {unreadNotifCount > 9 ? '৯+' : toBanglaNum(unreadNotifCount)}
                    </span>
                  )}
                </div>
                <span className="hidden md:inline">নোটিফিকেশন</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('feedback')}
                className={`hidden sm:flex min-w-[42px] min-h-[42px] px-2.5 md:px-3.5 rounded-xl transition-colors active:scale-95 border items-center justify-center gap-1.5 font-bold text-xs font-noto cursor-pointer relative ${
                  activeTab === 'feedback'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-indigo-50/70 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                }`}
                title="অভিযোগ ও পরামর্শ বাক্স"
                aria-label="অভিযোগ ও পরামর্শ বাক্স"
              >
                <MessageSquare size={17} />
                <span className="hidden lg:inline">অভিযোগ ও পরামর্শ</span>
              </button>
              <button
                onClick={() => fetchData()}
                className="hidden sm:flex min-w-[42px] min-h-[42px] items-center justify-center bg-slate-50 rounded-xl text-slate-500 hover:text-blue-600 hover:bg-blue-50/60 transition-colors active:scale-95 border border-slate-200/80 hover:border-blue-200 group cursor-pointer"
                aria-label="রিফ্রেশ করুন"
                title="রিফ্রেশ করুন"
              >
                <RefreshCw size={17} className={`${refreshing ? 'animate-spin' : ''} group-active:rotate-180 transition-transform`} />
              </button>
            </div>
          </header>
        )}

        {/* Notification Center Modal / Slide-over Drawer */}
        <AnimatePresence>
          {showNotificationCenter && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-md animate-in fade-in duration-200">
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 15 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 15 }}
                className="w-full max-w-lg bg-white rounded-[2.5rem] border border-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[88vh] text-left relative"
              >
                {/* Top Colorful Gradient */}
                <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-emerald-500 via-teal-500 to-blue-500" />

                {/* Modal Header */}
                <div className="p-5 md:p-6 pb-4 border-b border-slate-100 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-white flex items-center justify-center shadow-lg shadow-emerald-500/20">
                      <BellRing size={22} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-black text-slate-900 font-noto tracking-tight">
                          নোটিফিকেশন সেন্টার
                        </h2>
                        {unreadNotifCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-50 text-rose-600 border border-rose-200">
                            {toBanglaNum(unreadNotifCount)} অপঠিত
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-bold text-slate-400 font-noto mt-0.5">
                        হাজিরা, ফি ও প্রতিষ্ঠানের যাবতীয় নোটিফিকেশন হিস্টোরি
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={() => setShowNotificationCenter(false)}
                    className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>

                {/* Push Notification Permission Quick-Action Banner */}
                {notifPermission !== 'granted' && (
                  <div className="mx-5 mt-4 p-3.5 rounded-2xl bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                        <Smartphone size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-black text-blue-950 font-noto truncate">
                          স্মার্টফোন পুশ অ্যালার্ট চালু করুন
                        </p>
                        <p className="text-[10px] text-blue-700/80 font-noto">
                          অ্যাপ বন্ধ থাকলেও মোবাইলের নোটিফিকেশন বারে মেসেজ পাবেন
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={handleEnableNotifications}
                      className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-[11px] font-noto shrink-0 cursor-pointer shadow-sm transition-all active:scale-95"
                    >
                      চালু করুন
                    </button>
                  </div>
                )}

                {/* Filter Chips & Mark All Read */}
                <div className="px-5 pt-3 pb-2 flex items-center justify-between gap-2 border-b border-slate-50">
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
                    {[
                      { id: 'all', label: 'সবগুলো', count: appNotifications.length },
                      ...(appNotifications.some(n => n.type === 'auto_voice_alert')
                        ? [{ id: 'auto_voice_alert', label: 'ভয়েস কল', count: appNotifications.filter(n => n.type === 'auto_voice_alert').length }]
                        : []),
                      ...(showHifzDiary || appNotifications.some(n => n.type === 'hifz')
                        ? [{ id: 'hifz', label: 'হিফজ ও সবক', count: appNotifications.filter(n => n.type === 'hifz').length }]
                        : []),
                      ...(showHostelCard || appNotifications.some(n => n.type === 'hostel')
                        ? [{ id: 'hostel', label: 'হোস্টেল ও গেট পাস', count: appNotifications.filter(n => n.type === 'hostel').length }]
                        : []),
                      { id: 'attendance', label: 'হাজিরা', count: appNotifications.filter(n => n.type === 'attendance').length },
                      { id: 'fee', label: 'ফি আদায়', count: appNotifications.filter(n => n.type === 'fee').length },
                      { id: 'unread', label: 'অপঠিত', count: unreadNotifCount },
                    ].map(f => (
                      <button
                        key={f.id}
                        onClick={() => setNotifFilter(f.id as any)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold font-noto transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
                          notifFilter === f.id
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        <span>{f.label}</span>
                        {f.count > 0 && (
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                            notifFilter === f.id ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                          }`}>
                            {toBanglaNum(f.count)}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>

                  {unreadNotifCount > 0 && (
                    <button
                      onClick={handleMarkAllAsRead}
                      disabled={markingAllRead}
                      className="text-[11px] font-black text-emerald-600 hover:text-emerald-700 font-noto shrink-0 hover:underline cursor-pointer flex items-center gap-1 px-1"
                    >
                      {markingAllRead ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={13} />}
                      <span>সবগুলো পঠিত করুন</span>
                    </button>
                  )}
                </div>

                {/* Notifications List */}
                <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-3">
                  {(() => {
                    const filtered = appNotifications.filter(n => {
                      if (notifFilter === 'unread') return !n.is_read;
                      if (notifFilter === 'auto_voice_alert') return n.type === 'auto_voice_alert';
                      if (notifFilter === 'attendance') return n.type === 'attendance';
                      if (notifFilter === 'fee') return n.type === 'fee';
                      if (notifFilter === 'hifz') return n.type === 'hifz';
                      if (notifFilter === 'hostel') return n.type === 'hostel';
                      return true;
                    });

                    if (filtered.length === 0) {
                      return (
                        <div className="py-14 text-center flex flex-col items-center justify-center space-y-3">
                          <div className="w-16 h-16 rounded-full bg-slate-50 border border-slate-100 flex items-center justify-center text-slate-300">
                            <Bell size={28} className="opacity-40" />
                          </div>
                          <div>
                            <p className="text-sm font-black text-slate-700 font-noto">
                              {notifFilter === 'unread' ? 'কোনো অপঠিত নোটিফিকেশন নেই' : 'কোনো নোটিফিকেশন পাওয়া যায়নি'}
                            </p>
                            <p className="text-xs text-slate-400 font-noto mt-0.5">
                              ভয়েস কল, হাজিরা অনুপস্থিতি, ফি আদায়, গেট পাস বা সবকের সকল বার্তা এখানে সংরক্ষিত থাকবে।
                            </p>
                          </div>
                        </div>
                      );
                    }

                    return filtered.map(notif => {
                      const isUnread = !notif.is_read;
                      const isVoiceAlert = notif.type === 'auto_voice_alert';
                      const isAttendance = notif.type === 'attendance';
                      const isFee = notif.type === 'fee';
                      const isHifz = notif.type === 'hifz';
                      const isHostel = notif.type === 'hostel';
                      const parsedVoice = isVoiceAlert ? parseAutoVoiceNotification(notif.message) : null;
                      const displayMessage = parsedVoice ? parsedVoice.text : notif.message;

                      return (
                        <div
                          key={notif.id}
                          onClick={() => {
                            if (isUnread) handleMarkAsRead(notif.id);
                            if (isVoiceAlert && parsedVoice?.audio_url) {
                              setShowNotificationCenter(false);
                              triggerIncomingVoiceAlert({
                                id: notif.id,
                                call_id: parsedVoice.call_id,
                                audio_url: parsedVoice.audio_url,
                                title: notif.title,
                                body: parsedVoice.text,
                                institution_name: parsedVoice.institution_name,
                                autoPlay: true,
                              });
                            } else if (isHifz) {
                              setShowNotificationCenter(false);
                              setActiveTab('notices');
                              setActiveNoticeTab('hifz');
                            } else if (isHostel) {
                              setShowNotificationCenter(false);
                              setShowHostelModal(true);
                            }
                          }}
                          className={`p-4 rounded-2xl border transition-all cursor-pointer relative ${
                            isUnread
                              ? 'bg-emerald-50/30 border-emerald-200/90 shadow-sm hover:bg-emerald-50/50'
                              : 'bg-white border-slate-100 hover:border-slate-200 hover:bg-slate-50/50'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            {/* Icon badge */}
                            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                              isVoiceAlert
                                ? 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                                : isHostel
                                ? 'bg-indigo-100 text-indigo-700 border border-indigo-200'
                                : isHifz
                                ? 'bg-teal-100 text-teal-700 border border-teal-200'
                                : isAttendance
                                ? 'bg-amber-100 text-amber-700 border border-amber-200'
                                : isFee
                                ? 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                                : 'bg-blue-100 text-blue-700 border border-blue-200'
                            }`}>
                              {isVoiceAlert ? (
                                <PhoneCall size={18} />
                              ) : isHostel ? (
                                <BedDouble size={18} />
                              ) : isHifz ? (
                                <BookOpen size={18} />
                              ) : isAttendance ? (
                                <AlertTriangle size={18} />
                              ) : isFee ? (
                                <ReceiptText size={18} />
                              ) : (
                                <Bell size={18} />
                              )}
                            </div>

                            {/* Content */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <h4 className={`text-xs font-black font-noto leading-tight ${isUnread ? 'text-slate-900' : 'text-slate-700'}`}>
                                    {notif.title}
                                  </h4>
                                  <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded-md ${
                                    isVoiceAlert
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : isHostel
                                      ? 'bg-indigo-100 text-indigo-800'
                                      : isHifz
                                      ? 'bg-teal-100 text-teal-800'
                                      : isAttendance 
                                      ? 'bg-amber-100 text-amber-800' 
                                      : isFee 
                                      ? 'bg-emerald-100 text-emerald-800' 
                                      : 'bg-blue-100 text-blue-800'
                                  }`}>
                                    {isVoiceAlert ? 'ইন্টারনেট ভয়েস কল' : isHostel ? 'হোস্টেল ও গেট পাস' : isHifz ? 'হিফজ ও সবক' : isAttendance ? 'হাজিরা' : isFee ? 'ফি আদায়' : 'সাধারণ'}
                                  </span>
                                </div>
                                <span className="text-[10px] font-bold text-slate-400 font-noto shrink-0">
                                  {formatRelativeTimeBn(notif.created_at)}
                                </span>
                              </div>

                              {displayMessage && (
                                <p className="text-xs text-slate-600 font-noto mt-1.5 leading-relaxed whitespace-pre-wrap">
                                  {displayMessage}
                                </p>
                              )}

                              {isVoiceAlert && parsedVoice?.audio_url && (
                                <div className="mt-2.5">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (isUnread) handleMarkAsRead(notif.id);
                                      setShowNotificationCenter(false);
                                      triggerIncomingVoiceAlert({
                                        id: notif.id,
                                        call_id: parsedVoice.call_id,
                                        audio_url: parsedVoice.audio_url,
                                        title: notif.title,
                                        body: parsedVoice.text,
                                        institution_name: parsedVoice.institution_name,
                                        autoPlay: true,
                                      });
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black font-noto shadow-xs transition-all active:scale-95 cursor-pointer"
                                  >
                                    <Volume2 size={13} />
                                    <span>ভয়েস শুনুন</span>
                                  </button>
                                </div>
                              )}

                              {isUnread && (
                                <div className="mt-2 flex items-center gap-1.5">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                                  <span className="text-[9px] font-black text-emerald-600 uppercase tracking-wider font-noto">
                                    {isVoiceAlert ? 'অপঠিত (ট্যাপ করে ভয়েস শুনুন)' : isHostel ? 'অপঠিত (ট্যাপ করে হোস্টেল তথ্য দেখুন)' : isHifz ? 'অপঠিত (ট্যাপ করে সবক ডায়েরি দেখুন)' : 'অপঠিত (ক্লিক করে পঠিত করুন)'}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>

                {/* Modal Footer */}
                <div className="p-4 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400 font-noto px-6">
                  <span>সর্বমোট নোটিফিকেশন: {toBanglaNum(appNotifications.length)} টি</span>
                  <button
                    onClick={() => setShowNotificationCenter(false)}
                    className="font-black text-slate-700 hover:text-blue-600 cursor-pointer"
                  >
                    বন্ধ করুন
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Hostel & Gate Pass Detail Modal */}
        <AnimatePresence>
          {showHostelModal && (
            <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-sm">
              <motion.div
                initial={{ opacity: 0, y: 40, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 40, scale: 0.98 }}
                className="w-full max-w-lg bg-white rounded-t-[2.2rem] sm:rounded-[2.2rem] shadow-2xl border border-slate-100 max-h-[88vh] flex flex-col overflow-hidden"
              >
                <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-indigo-50/80 via-white to-white">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center">
                      <BedDouble size={20} />
                    </div>
                    <div>
                      <h3 className="text-base font-black text-slate-900 font-noto leading-tight">হোস্টেল ও গেট পাস তথ্য</h3>
                      <p className="text-[11px] font-bold text-slate-400 font-noto">{student?.student_name || ''}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowHostelModal(false)}
                    className="w-9 h-9 rounded-xl bg-slate-100 text-slate-500 hover:bg-slate-200 flex items-center justify-center cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-5">
                  {hostelAllocation ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`px-3 py-1 rounded-xl border text-xs font-black font-noto ${
                          hostelAllocation.residential_type === 'residential'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : hostelAllocation.residential_type === 'day_care'
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}>
                          {hostelAllocation.residential_type === 'residential'
                            ? 'আবাসিক (Residential)'
                            : hostelAllocation.residential_type === 'day_care'
                            ? 'ডে-কেয়ার (Day-Care)'
                            : 'অনাবাসিক'}
                        </span>
                        <span className={`px-3 py-1 rounded-xl border text-xs font-black font-noto ${
                          hostelAllocation.fee_category === 'lillah_free'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : hostelAllocation.fee_category === 'half_free'
                            ? 'bg-purple-50 text-purple-700 border-purple-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}>
                          {hostelAllocation.fee_category === 'lillah_free'
                            ? 'লিল্লাহ ফ্রি'
                            : hostelAllocation.fee_category === 'half_free'
                            ? 'অর্ধ-ফ্রি'
                            : 'পূর্ণ ফি'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
                          <p className="text-[10px] font-bold text-slate-400 font-noto">ভবন ও তলা</p>
                          <p className="text-xs font-black text-slate-900 font-noto mt-1">
                            {hostelAllocation.hostel_rooms?.building_name || 'মূল ভবন'}
                            {hostelAllocation.hostel_rooms?.floor_name ? ` · ${hostelAllocation.hostel_rooms.floor_name}` : ''}
                          </p>
                        </div>
                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
                          <p className="text-[10px] font-bold text-slate-400 font-noto">রুম ও সিট নম্বর</p>
                          <p className="text-xs font-black text-indigo-700 font-noto mt-1">
                            {hostelAllocation.hostel_rooms?.room_number
                              ? `রুম ${toBanglaNum(hostelAllocation.hostel_rooms.room_number)}`
                              : 'নির্ধারিত নয়'}
                            {hostelAllocation.seat_number ? ` · সিট ${toBanglaNum(hostelAllocation.seat_number)}` : ''}
                          </p>
                        </div>
                      </div>

                      {(hostelAllocation.hostel_rooms?.warden_name || hostelAllocation.hostel_rooms?.warden_phone) && (
                        <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-100 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold text-indigo-600/80 font-noto">নেগরান শিক্ষক (Warden)</p>
                            <p className="text-sm font-black text-indigo-950 font-noto truncate mt-0.5">
                              {hostelAllocation.hostel_rooms?.warden_name || 'নেগরান'}
                            </p>
                            {hostelAllocation.hostel_rooms?.warden_phone && (
                              <p className="text-xs font-bold text-indigo-700 font-mono mt-0.5">
                                {hostelAllocation.hostel_rooms.warden_phone}
                              </p>
                            )}
                          </div>
                          {hostelAllocation.hostel_rooms?.warden_phone && (
                            <a
                              href={`tel:${hostelAllocation.hostel_rooms.warden_phone}`}
                              className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-black font-noto flex items-center gap-1.5 shadow-sm hover:bg-indigo-700 active:scale-95 transition-all shrink-0"
                            >
                              <PhoneCall size={14} />
                              <span>কল করুন</span>
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-5 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs font-bold text-slate-500 font-noto">
                      এখনও কোনো আবাসিক রুম বা সিট বরাদ্দ করা হয়নি।
                    </div>
                  )}

                  {/* Gate Pass & Leave History */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider font-noto flex items-center gap-1.5">
                        <DoorOpen size={14} className="text-indigo-600" /> গেট পাস ও ছুটির ইতিহাস
                      </h4>
                      <span className="text-[10px] font-bold text-slate-400 font-noto">
                        সর্বমোট {toBanglaNum(hostelLeaves.length)} টি
                      </span>
                    </div>

                    {hostelLeaves.length > 0 ? (
                      <div className="space-y-2.5">
                        {hostelLeaves.map((lv: any) => {
                          const isOut = lv.status === 'active' || lv.status === 'approved';
                          const isReturned = lv.status === 'returned';
                          const leaveFrom = lv.leave_from || lv.start_date || '';
                          const expectedRet = lv.expected_return || lv.end_date || '';
                          return (
                            <div key={lv.id} className="p-4 rounded-2xl border border-slate-100 bg-white shadow-sm space-y-2">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className={`px-2.5 py-0.5 rounded-lg text-[10px] font-black font-noto border ${
                                  isOut
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : isReturned
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}>
                                  {isOut ? 'বাইরে আছেন (ছুটিতে)' : isReturned ? 'হোস্টেলে ফিরে এসেছেন' : lv.status}
                                </span>
                                {leaveFrom && (
                                  <span className="text-[10px] font-bold text-slate-400 font-noto">
                                    যাওয়া: {toBanglaNum(leaveFrom)}
                                    {expectedRet ? ` → ফেরা: ${toBanglaNum(expectedRet)}` : ''}
                                  </span>
                                )}
                              </div>
                              {(lv.guardian_name || lv.guardian_phone) && (
                                <p className="text-xs font-bold text-slate-700 font-noto">
                                  অভিভাবক: {lv.guardian_name || '—'}
                                  {lv.guardian_relation ? ` (${lv.guardian_relation})` : ''}
                                  {lv.guardian_phone ? ` · ${lv.guardian_phone}` : ''}
                                </p>
                              )}
                              {lv.reason && (
                                <p className="text-[11px] font-medium text-slate-500 font-noto">
                                  কারণ: {lv.reason}
                                </p>
                              )}
                              {isReturned && lv.actual_return && (
                                <p className="text-[10px] font-black text-emerald-700 font-noto">
                                  প্রকৃত প্রত্যাবর্তন: {new Date(lv.actual_return).toLocaleString('bn-BD')}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="p-5 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs font-bold text-slate-400 font-noto">
                        এখনও কোনো গেট পাস ইস্যু করা হয়নি।
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-4 bg-slate-50/80 border-t border-slate-100 flex justify-end px-6">
                  <button
                    type="button"
                    onClick={() => setShowHostelModal(false)}
                    className="px-5 py-2 rounded-xl bg-slate-900 text-white text-xs font-black font-noto cursor-pointer"
                  >
                    বন্ধ করুন
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Notification Alert Toast */}
        <AnimatePresence>
          {notifToast && (
            <motion.div
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="fixed top-16 left-1/2 -translate-x-1/2 z-[100] bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-2 text-xs font-bold font-noto"
            >
              <BellRing size={16} className="text-emerald-400" />
              <span>{notifToast}</span>
            </motion.div>
          )}
        </AnimatePresence>



        <main className={`flex-1 w-full ${activeTab === 'chat' ? 'h-full overflow-hidden p-0 m-0' : 'overflow-y-auto overflow-x-hidden custom-scrollbar px-3.5 sm:px-6 lg:px-8 pt-4 pb-32 md:pb-10'}`}>
        <div className={activeTab === 'chat' ? 'h-full w-full' : 'max-w-5xl mx-auto w-full'}>
        {/* Date Display */}
        {activeTab === 'home' && (
          <div className="mb-3.5 animate-in fade-in duration-500">
            <div className="flex flex-nowrap items-center gap-2.5 md:gap-3.5 overflow-x-auto no-scrollbar py-1 text-[11px] md:text-xs font-semibold text-slate-600 font-noto tabular-nums">
              <span className="inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <Moon size={13} className="text-amber-500" />
                {getHijriDate(new Date()).fullBn.split(',')[0]}
              </span>
              <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <Calendar size={13} className="text-blue-500" />
                {new Intl.DateTimeFormat('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())}
              </span>
              <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <Sun size={13} className="text-emerald-500" />
                {getBengaliDate(new Date()).fullBn.split(',')[0]}
              </span>
            </div>
          </div>
        )}

        {/* Premium Student Hero Card - Only on Home */}
        {activeTab === 'home' && (
          <div className="bg-white border border-slate-200/80 rounded-3xl overflow-hidden shadow-soft animate-in fade-in slide-in-from-top-4 duration-500">
            {/* Calm Gradient Header Strip */}
            <div className="bg-gradient-to-r from-blue-600 via-blue-700 to-indigo-700 px-4 sm:px-6 py-3 sm:py-3.5 flex items-center justify-between gap-2.5">
              <span className="text-[11px] sm:text-xs font-bold text-blue-50 font-noto truncate min-w-0">
                {madrasah?.name || 'প্রতিষ্ঠানের নাম'}
              </span>
              {selectedAcademicYear && (
                <span className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] sm:text-[11px] font-bold font-noto tabular-nums whitespace-nowrap ${
                  isArchivedAcademicYear
                    ? 'bg-amber-400 text-amber-950'
                    : 'bg-white/20 text-white border border-white/25'
                }`}>
                  <Calendar size={11} />
                  {isArchivedAcademicYear ? `আর্কাইভ: ${selectedYearDisplayLabel}` : `শিক্ষাবর্ষ ${selectedYearDisplayLabel}`}
                </span>
              )}
            </div>

            <div className="px-4 sm:px-6 py-4 sm:py-5 bg-white">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
                <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
                  <div className="w-14 h-14 sm:w-16 sm:h-16 bg-gradient-to-br from-blue-50 to-indigo-100 rounded-2xl flex items-center justify-center ring-2 ring-blue-100 shadow-xs overflow-hidden shrink-0">
                    {canShowStudentPhoto ? (
                      <img
                        src={student.photo_url}
                        alt={student?.student_name || ''}
                        className="w-full h-full object-cover"
                        onError={() => setFailedPhotoUrl(student.photo_url)}
                      />
                    ) : (
                      <span className="text-xl sm:text-2xl font-black text-blue-700 font-noto select-none">
                        {(student?.student_name || 'শ').trim().charAt(0)}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 text-left">
                    <h2 className="font-black text-slate-900 text-base sm:text-xl font-noto leading-snug truncate">
                      {student?.student_name}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[11px] sm:text-xs font-semibold text-slate-600 font-noto tabular-nums">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-bold">
                        {displayClassName}{student?.section ? ` · ${student.section}` : ''}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span>রোল: <strong className="text-slate-900">{student?.roll || '—'}</strong></span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="truncate max-w-[160px]">আইডি: <strong className="text-slate-900">{student?.registration_number || 'N/A'}</strong></span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                  {children && children.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('profile');
                        setProfileSubTab('siblings');
                      }}
                      className="flex-1 sm:flex-none min-h-[44px] px-3.5 bg-blue-50 hover:bg-blue-100 active:scale-95 text-blue-700 border border-blue-200/80 rounded-xl text-xs font-bold font-noto transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Users size={15} />
                      <span>সন্তান বদল</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('profile')}
                    className="flex-1 sm:flex-none min-h-[44px] px-4 bg-slate-900 hover:bg-slate-800 active:scale-95 text-white rounded-xl text-xs font-bold font-noto transition-all inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <span>প্রোফাইল</span>
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Stats Grid - Only on Home */}
        {activeTab === 'home' && (
          <div className="space-y-4 mt-5">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 animate-in fade-in slide-in-from-top-6 duration-500 delay-75">
              {[
                { id: 'attendance', icon: CheckCircle2, color: 'emerald', label: 'উপস্থিতি', value: `${stats.present}/${stats.total}`, sub: 'এই মাস', visible: modules.attendance !== false },
                { id: 'results', icon: GraduationCap, color: 'blue', label: 'ফলাফল', value: stats.lastGpa, sub: 'সর্বশেষ', visible: (modules.results !== false || modules.exam !== false) },
                { id: 'fees', icon: CreditCard, color: 'orange', label: 'বকেয়া ফি', value: `৳${stats.pendingFees}`, sub: 'বকেয়া হিসাব', visible: modules.accounting !== false },
                { id: 'notices', icon: Bell, color: 'red', label: 'নোটিশ', value: notices.length.toString(), sub: 'সব তথ্য', visible: true },
              ].filter(s => s.visible).map((stat, i) => (
                <motion.button 
                  type="button"
                  key={i} 
                  whileTap={{ scale: 0.97 }}
                  onClick={() => setActiveTab(stat.id as any)}
                  className="bg-white border border-slate-200/75 p-4 sm:p-5 rounded-2xl sm:rounded-3xl flex flex-col items-center text-center gap-2.5 cursor-pointer shadow-soft hover:border-blue-200 hover:shadow-md transition-colors duration-200 h-full min-h-[126px]"
                >
                  <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center border ${
                    stat.id === 'attendance'
                      ? 'bg-emerald-50 border-emerald-100 text-emerald-600'
                      : stat.id === 'results'
                      ? 'bg-blue-50 border-blue-100 text-blue-600'
                      : stat.id === 'fees'
                      ? 'bg-orange-50 border-orange-100 text-orange-600'
                      : 'bg-rose-50 border-rose-100 text-rose-600'
                  }`}>
                    <stat.icon size={20} />
                  </div>
                  <div className="space-y-0.5 font-noto">
                    <p className="text-[11px] font-bold text-slate-500 leading-tight">{stat.label}</p>
                    <p className="text-base sm:text-lg font-black text-slate-900 tabular-nums tracking-tight">{stat.value}</p>
                    <p className="text-[11px] font-medium text-slate-400">{stat.sub}</p>
                  </div>
                </motion.button>
              ))}
            </div>

            {/* Private Parent Feedback & Complaint Box Shortcut */}
            <button
              type="button"
              onClick={() => setActiveTab('feedback')}
              className="w-full min-h-[68px] bg-white border border-indigo-200/75 p-4 rounded-2xl sm:rounded-3xl flex items-center justify-between gap-3 shadow-soft hover:border-indigo-300 hover:bg-indigo-50/30 transition-colors cursor-pointer text-left group"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-indigo-600/20">
                  <Lock size={19} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-black text-slate-900 font-noto">অভিযোগ ও পরামর্শ বাক্স</h4>
                    <span className="text-[11px] font-bold text-indigo-700 font-noto">· গোপনীয়</span>
                    {parentFeedbacks.some((f: any) => Boolean(f.admin_reply)) && (
                      <span className="text-[11px] font-bold text-emerald-700 font-noto">
                        · উত্তর পাওয়া গেছে
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-medium text-slate-500 font-noto truncate mt-0.5">
                    সরাসরি প্রিন্সিপাল / অ্যাডমিনের কাছে গোপনীয় অভিযোগ বা পরামর্শ পাঠান
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0 min-h-[40px] px-3 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-bold font-noto group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                <span>লিখুন</span>
                <ChevronRight size={14} />
              </div>
            </button>
          </div>
        )}

        <AnimatePresence mode="wait">
          {activeTab === 'home' && (
            <motion.div key="home" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} className="space-y-8 mt-8 pb-4">
              {/* Latest Hifz & Sabaq Summary Card (Shown only when enabled or records exist) */}
              {showHifzDiary && (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-black text-slate-900 uppercase tracking-[0.2em] flex items-center gap-2 font-noto">
                      <BookOpen size={14} className="text-emerald-600" /> হিফজ ও সবক ডায়েরি
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('notices');
                        setActiveNoticeTab('hifz');
                      }}
                      className="text-[11px] font-black text-emerald-600 hover:text-emerald-700 font-noto flex items-center gap-1 cursor-pointer"
                    >
                      <span>সম্পূর্ণ ডায়েরি</span>
                      <ChevronRight size={14} />
                    </button>
                  </div>

                  {hifzParaProgress.latestRecord ? (() => {
                    const rec = hifzParaProgress.latestRecord!;
                    const gradeLabel = rec.grade ? (GRADE_LABELS[rec.grade]?.bn || rec.grade) : '';
                    const gradeBadgeClass =
                      rec.grade === 'mumtaz'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : rec.grade === 'jayyid_jiddan'
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : rec.grade === 'jayyid'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200';
                    return (
                      <div
                        onClick={() => {
                          setActiveTab('notices');
                          setActiveNoticeTab('hifz');
                        }}
                        className="bg-white border border-emerald-100 p-5 rounded-[2rem] shadow-soft hover:shadow-premium transition-all cursor-pointer space-y-3 text-left"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-100 text-[10px] font-black font-noto">
                              {DEPT_LABELS[rec.department]?.bn || 'হিফজ'}
                            </span>
                            <span className="text-[11px] font-bold text-slate-400 font-noto">
                              {toBanglaNum(rec.record_date)}
                            </span>
                          </div>
                          {gradeLabel && (
                            <span className={`px-2.5 py-1 rounded-xl border text-[10px] font-black font-noto ${gradeBadgeClass}`}>
                              {gradeLabel}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          {(() => {
                            const sabaqDisplay = formatSabaqSummary(rec, true, { includeLines: true });
                            const amukhtaDisplay = formatAmukhtaDisplay(rec.amukhta_para, rec.amukhta_amount, true);
                            return (
                              <>
                                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                                  <p className="text-[10px] font-bold text-slate-400 font-noto">সবক (নতুন)</p>
                                  <p className="text-xs font-black text-slate-900 font-noto mt-0.5">
                                    {sabaqDisplay.mainSummary || 'রেকর্ড সংরক্ষিত'}
                                  </p>
                                  {sabaqDisplay.cleanSurahName && (
                                    <p className="text-[10px] font-bold text-slate-500 font-noto mt-0.5 truncate">
                                      সূরা: {sabaqDisplay.cleanSurahName}
                                    </p>
                                  )}
                                </div>

                                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                                  <p className="text-[10px] font-bold text-slate-400 font-noto">সবকী ও আমুখতা</p>
                                  <p className="text-xs font-black text-slate-800 font-noto mt-0.5">
                                    সবকী: {rec.sabqi_status ? (SABQI_LABELS[rec.sabqi_status]?.bn || rec.sabqi_status) : '—'}
                                    {rec.sabqi_pages != null && rec.sabqi_pages > 0 ? ` (${toBanglaNum(rec.sabqi_pages)} পৃঃ)` : ''}
                                  </p>
                                  {amukhtaDisplay && (
                                    <p className="text-[10px] font-bold text-slate-500 font-noto mt-0.5 truncate">
                                      আমুখতা: {amukhtaDisplay}
                                    </p>
                                  )}
                                </div>
                              </>
                            );
                          })()}

                          <div className="p-3 rounded-2xl bg-emerald-50/60 border border-emerald-100 flex items-center justify-between">
                            <div>
                              <p className="text-[10px] font-bold text-emerald-700/80 font-noto">৩০ পারা অগ্রগতি</p>
                              <p className="text-xs font-black text-emerald-900 font-noto mt-0.5">
                                {hifzParaProgress.completedParasCount > 0 || hifzParaProgress.currentPara
                                  ? `${toBanglaNum(hifzParaProgress.completedParasCount)} / ৩০ পারা সম্পন্ন`
                                  : `মোট ${toBanglaNum(hifzRecords.length)} দিন`}
                              </p>
                              {hifzParaProgress.currentPara && (
                                <p className="text-[10px] font-bold text-emerald-600 font-noto mt-0.5">
                                  চলমান: পারা {toBanglaNum(hifzParaProgress.currentPara)}
                                </p>
                              )}
                            </div>
                            <ChevronRight size={16} className="text-emerald-500 shrink-0" />
                          </div>
                        </div>

                        {(rec.tilawat_status === 'done' || rec.tilawat_status === 'partial' || rec.sabina_completed === true) && (
                          <div className="flex items-center gap-2 flex-wrap">
                            {rec.tilawat_status === 'done' && (
                              <span className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black font-noto">
                                দৈনিক তেলাওয়াত: {rec.tilawat_amount || TILAWAT_LABELS.done.bn}
                              </span>
                            )}
                            {rec.tilawat_status === 'partial' && (
                              <span className="px-2.5 py-1 rounded-xl bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-black font-noto">
                                দৈনিক তেলাওয়াত: {rec.tilawat_amount || TILAWAT_LABELS.partial.bn}
                              </span>
                            )}
                            {rec.sabina_completed === true && (
                              <span className="px-2.5 py-1 rounded-xl bg-amber-50 text-amber-800 border border-amber-300 text-[10px] font-black font-noto">
                                🌟 সাপ্তাহিক সবিনা: {rec.sabina_paras || 'সম্পন্ন'}
                                {rec.sabina_grade && GRADE_LABELS[rec.sabina_grade]
                                  ? ` (${GRADE_LABELS[rec.sabina_grade].bn})`
                                  : ''}
                              </span>
                            )}
                          </div>
                        )}

                        {rec.remarks && (
                          <div className="px-3.5 py-2.5 rounded-xl bg-amber-50/70 border border-amber-100 text-[11px] font-bold text-amber-900 font-noto">
                            উস্তাদের মন্তব্য: {rec.remarks}
                          </div>
                        )}
                      </div>
                    );
                  })() : (
                    <div
                      onClick={() => {
                        setActiveTab('notices');
                        setActiveNoticeTab('hifz');
                      }}
                      className="bg-white/60 border border-dashed border-emerald-200 p-5 rounded-3xl text-center text-xs font-bold text-slate-500 font-noto cursor-pointer hover:bg-emerald-50/30 transition-colors"
                    >
                      এখনও কোনো সবক রেকর্ড যুক্ত হয়নি। উস্তাদ সবক যুক্ত করলে এখানে দেখা যাবে।
                    </div>
                  )}
                </div>
              )}

              {/* Hostel & Residential Info Card (Shown when allocated or module enabled) */}
              {showHostelCard && (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-black text-slate-900 uppercase tracking-[0.2em] flex items-center gap-2 font-noto">
                      <BedDouble size={14} className="text-indigo-600" /> হোস্টেল ও আবাসিক তথ্য
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowHostelModal(true)}
                      className="text-[11px] font-black text-indigo-600 hover:text-indigo-700 font-noto flex items-center gap-1 cursor-pointer"
                    >
                      <span>বিস্তারিত</span>
                      <ChevronRight size={14} />
                    </button>
                  </div>

                  {hostelAllocation ? (
                    <div
                      onClick={() => setShowHostelModal(true)}
                      className="bg-white border border-indigo-100 p-5 rounded-[2rem] shadow-soft hover:shadow-premium transition-all cursor-pointer space-y-3.5 text-left"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`px-2.5 py-1 rounded-xl border text-[10px] font-black font-noto ${
                            hostelAllocation.residential_type === 'residential'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : hostelAllocation.residential_type === 'day_care'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}>
                            {hostelAllocation.residential_type === 'residential'
                              ? 'আবাসিক'
                              : hostelAllocation.residential_type === 'day_care'
                              ? 'ডে-কেয়ার'
                              : 'অনাবাসিক'}
                          </span>
                          <span className={`px-2.5 py-1 rounded-xl border text-[10px] font-black font-noto ${
                            hostelAllocation.fee_category === 'lillah_free'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : hostelAllocation.fee_category === 'half_free'
                              ? 'bg-purple-50 text-purple-700 border-purple-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}>
                            {hostelAllocation.fee_category === 'lillah_free'
                              ? 'লিল্লাহ ফ্রি'
                              : hostelAllocation.fee_category === 'half_free'
                              ? 'অর্ধ-ফ্রি'
                              : 'পূর্ণ ফি'}
                          </span>
                        </div>
                        {activeHostelLeave ? (
                          <span className="px-2.5 py-1 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-black font-noto">
                            বাইরে আছেন (গেট পাস)
                          </span>
                        ) : latestHostelLeave?.status === 'returned' ? (
                          <span className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black font-noto">
                            ফিরে এসেছেন
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-100 text-[10px] font-black font-noto">
                            হোস্টেলে অবস্থানরত
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                          <p className="text-[10px] font-bold text-slate-400 font-noto flex items-center gap-1">
                            <Building2 size={11} className="text-indigo-500" /> রুম ও সিট
                          </p>
                          <p className="text-xs font-black text-slate-900 font-noto mt-0.5">
                            {hostelAllocation.hostel_rooms?.room_number
                              ? `রুম ${toBanglaNum(hostelAllocation.hostel_rooms.room_number)}`
                              : 'নির্ধারিত নয়'}
                            {hostelAllocation.seat_number ? ` · সিট ${toBanglaNum(hostelAllocation.seat_number)}` : ''}
                          </p>
                          {(hostelAllocation.hostel_rooms?.building_name || hostelAllocation.hostel_rooms?.floor_name) && (
                            <p className="text-[10px] font-bold text-slate-500 font-noto mt-0.5 truncate">
                              {[hostelAllocation.hostel_rooms?.building_name, hostelAllocation.hostel_rooms?.floor_name].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>

                        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold text-slate-400 font-noto">নেগরান (Warden)</p>
                            <p className="text-xs font-black text-slate-900 font-noto mt-0.5 truncate">
                              {hostelAllocation.hostel_rooms?.warden_name || 'নির্ধারিত নয়'}
                            </p>
                            {hostelAllocation.hostel_rooms?.warden_phone && (
                              <p className="text-[10px] font-bold text-slate-500 font-mono mt-0.5 truncate">
                                {hostelAllocation.hostel_rooms.warden_phone}
                              </p>
                            )}
                          </div>
                          {hostelAllocation.hostel_rooms?.warden_phone && (
                            <a
                              href={`tel:${hostelAllocation.hostel_rooms.warden_phone}`}
                              onClick={(e) => e.stopPropagation()}
                              className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm hover:bg-indigo-700 active:scale-95 transition-colors shrink-0"
                              title="নেগরানকে কল করুন"
                            >
                              <PhoneCall size={17} />
                            </a>
                          )}
                        </div>

                        <div className="p-3 rounded-2xl bg-indigo-50/60 border border-indigo-100 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold text-indigo-700/80 font-noto flex items-center gap-1">
                              <DoorOpen size={11} /> গেট পাস স্ট্যাটাস
                            </p>
                            <p className="text-xs font-black text-indigo-950 font-noto mt-0.5 truncate">
                              {activeHostelLeave
                                ? `ফেরা: ${toBanglaNum(activeHostelLeave.expected_return || activeHostelLeave.end_date || '—')}`
                                : latestHostelLeave
                                ? `${latestHostelLeave.status === 'returned' ? 'ফিরে এসেছেন' : latestHostelLeave.status}`
                                : 'কোনো ছুটি নেই'}
                            </p>
                            {latestHostelLeave && (
                              <p className="text-[10px] font-bold text-indigo-600 font-noto mt-0.5 truncate">
                                {toBanglaNum(latestHostelLeave.leave_from || latestHostelLeave.start_date || '')}
                                {hostelLeaves.length > 1 ? ` · মোট ${toBanglaNum(hostelLeaves.length)} টি` : ''}
                              </p>
                            )}
                          </div>
                          <ChevronRight size={16} className="text-indigo-500 shrink-0" />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div
                      onClick={() => setShowHostelModal(true)}
                      className="bg-white/60 border border-dashed border-indigo-200 p-5 rounded-3xl text-center text-xs font-bold text-slate-500 font-noto cursor-pointer hover:bg-indigo-50/30 transition-colors"
                    >
                      এখনও কোনো আবাসিক সিট বরাদ্দ করা হয়নি। হোস্টেল সিট বরাদ্দ হলে রুম, নেগরান ও গেট পাসের তথ্য এখানে দেখা যাবে।
                    </div>
                  )}
                </div>
              )}

              {/* Upcoming Events */}
              <div>
                <div className="flex items-center justify-between mb-3.5">
                  <h3 className="text-xs font-black text-slate-900 tracking-wide flex items-center gap-2 font-noto">
                    <Calendar size={15} className="text-blue-600" /> আসন্ন ইভেন্ট
                  </h3>
                  <button className="min-h-[36px] text-xs font-semibold text-slate-500 font-noto flex items-center">সব দেখুন</button>
                </div>
                <div className="space-y-2.5">
                  {events.length > 0 ? events.map((event: any, i: number) => {
                    const dateObj = new Date(event.event_date);
                    const day = new Intl.DateTimeFormat('bn-BD', { day: 'numeric' }).format(dateObj);
                    const month = new Intl.DateTimeFormat('bn-BD', { month: 'short' }).format(dateObj);
                    
                    return (
                      <div key={i} className="bg-white border border-slate-200/75 p-3.5 sm:p-4 rounded-2xl flex items-center gap-3.5 shadow-soft hover:border-slate-300 transition-colors">
                        <div className="w-12 h-12 bg-slate-50 rounded-xl flex flex-col items-center justify-center border border-slate-200 shrink-0 tabular-nums">
                          <span className="text-sm font-black text-slate-900 leading-none">{day}</span>
                          <span className="text-[10px] font-semibold text-slate-500 mt-0.5 font-noto">{month}</span>
                        </div>
                        <div className="flex-1 text-left min-w-0 font-noto">
                          <h4 className="text-sm font-bold text-slate-900 truncate">{event.title}</h4>
                          <p className="text-[11px] font-semibold text-slate-500 mt-0.5 flex items-center gap-1.5">
                            <span className={event.event_type === 'holiday' ? 'text-rose-600' : 'text-emerald-600'}>
                              {event.event_type === 'holiday' ? 'ছুটি' : 'ইভেন্ট'}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="inline-flex items-center gap-1 text-slate-400">
                              <Clock size={11} /> সারাদিন
                            </span>
                          </p>
                        </div>
                      </div>
                    );
                  }) : (
                    <div className="bg-white/60 border border-dashed border-slate-200 p-6 rounded-2xl text-center text-xs font-medium text-slate-400 font-noto">
                      নিকট ভবিষ্যতে কোনো ইভেন্ট নেই।
                    </div>
                  )}
                </div>
              </div>

              {/* Recent Activity */}
              <div>
                <div className="flex items-center justify-between mb-3.5">
                  <h3 className="text-xs font-black text-slate-900 tracking-wide flex items-center gap-2 font-noto">
                    <BarChart3 size={15} className="text-emerald-600" /> সাম্প্রতিক কার্যক্রম
                  </h3>
                  <button className="min-h-[36px] text-xs font-semibold text-slate-500 font-noto flex items-center">সব দেখুন</button>
                </div>
                <div className="space-y-2.5">
                   {recentActivities.length > 0 ? recentActivities.map((item, i) => (
                     <div key={i} className="bg-white border border-slate-200/75 p-3.5 sm:p-4 rounded-2xl flex items-center justify-between gap-3 shadow-soft">
                        <div className="flex items-center gap-3.5 text-left min-w-0">
                           <div className={`w-10 h-10 rounded-xl bg-slate-50 flex items-center justify-center border border-slate-200/70 shrink-0 ${item.color === 'emerald' ? 'text-emerald-600' : item.color === 'blue' ? 'text-blue-600' : item.color === 'orange' ? 'text-orange-600' : item.color === 'red' ? 'text-rose-600' : 'text-purple-600'}`}>
                              <item.icon size={18} />
                           </div>
                           <div className="min-w-0 font-noto">
                              <h4 className="text-xs sm:text-sm font-bold text-slate-900 truncate">{item.title}</h4>
                              <p className="text-[11px] font-medium text-slate-500 truncate mt-0.5">{item.sub}</p>
                           </div>
                        </div>
                        <span className={`text-[11px] font-semibold font-noto shrink-0 tabular-nums ${item.color === 'emerald' ? 'text-emerald-600' : 'text-slate-500'}`}>
                           {item.trail}
                        </span>
                     </div>
                   )) : (
                    <div className="bg-white/60 border border-dashed border-slate-200 p-6 rounded-2xl text-center text-xs font-medium text-slate-400 font-noto">
                      কোনো সাম্প্রতিক কার্যক্রম নেই।
                    </div>
                   )}
                </div>
              </div>

              {/* Performance Section */}
              <div className="bg-white border border-slate-200/75 p-6 sm:p-8 rounded-3xl sm:rounded-[2rem] relative overflow-hidden text-center shadow-soft">
                <div className="relative z-10">
                   <div className="w-14 h-14 bg-blue-50 rounded-2xl flex items-center justify-center mx-auto mb-3.5 border border-blue-100">
                      <div className="relative">
                        <GraduationCap size={28} className="text-blue-600" />
                        <div className="absolute -bottom-1.5 -right-1.5 w-6 h-6 bg-orange-500 rounded-full flex items-center justify-center border-2 border-white shadow-sm">
                           <Trophy size={11} className="text-white" />
                        </div>
                      </div>
                   </div>
                   <h3 className="text-lg font-black text-slate-900 mb-1 font-noto">দারুন চলছে!</h3>
                   <p className="text-xs font-medium text-slate-500 leading-relaxed max-w-xs mx-auto mb-6 font-noto">{student?.student_name} অনেক ভালো করছে। তাকে আরও উৎসাহিত করুন।</p>
                   
                    <div className="flex flex-col sm:flex-row items-center justify-center sm:justify-around gap-6 sm:gap-4">
                       <div className="relative w-24 h-24 shrink-0">
                          <svg className="w-full h-full transform -rotate-90">
                             <circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="8" fill="transparent" className="text-slate-100" />
                             <circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="8" fill="transparent" strokeDasharray={251} strokeDashoffset={251 - (251 * performanceRate) / 100} className="text-emerald-500 transition-all duration-500" strokeLinecap="round" />
                          </svg>
                          <div className="absolute inset-0 flex flex-col items-center justify-center">
                             <span className="text-xl font-black text-slate-900 tracking-tight tabular-nums">{performanceRate}%</span>
                             <span className="text-[10px] font-semibold text-slate-500 font-noto">পারফরম্যান্স</span>
                          </div>
                       </div>
                       <div className="flex sm:flex-col items-center sm:items-start gap-6 sm:gap-4 text-center sm:text-left font-noto">
                          <div className="space-y-0.5">
                             <p className="text-[11px] font-semibold text-slate-500">শ্রেণীতে অবস্থান</p>
                             <p className="text-lg font-black text-slate-900 tabular-nums"><span className="text-emerald-600">{student?.roll || '--'}</span> <span className="text-slate-300 font-medium">/</span> {classTotal || '--'}</p>
                          </div>
                          <div className="space-y-0.5">
                             <p className="text-[11px] font-semibold text-slate-500">উপস্থিতির হার</p>
                             <p className="text-lg font-black text-slate-900 tabular-nums">{attendanceRate}%</p>
                          </div>
                       </div>
                    </div>
                </div>
              </div>

              {/* Student 360° Academic & Attendance Progress */}
              <div className="bg-white border border-slate-100 p-5 sm:p-6 rounded-[2rem] shadow-premium">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                    <TrendingUp size={20} />
                  </div>
                  <div className="text-left font-noto min-w-0">
                    <h3 className="text-sm sm:text-base font-black text-slate-900 truncate">
                      {chartLang === 'en' ? '360° Academic & Attendance Progress' : 'শিক্ষার্থীর ৩৬০° প্রগ্রেস গ্রাফ'}
                    </h3>
                    <p className="text-[11px] font-medium text-slate-400 truncate">
                      {chartLang === 'en'
                        ? 'Exam progression & last 6 months attendance'
                        : 'পরীক্ষার ফলাফলের ধারা ও গত ৬ মাসের উপস্থিতির হার'}
                    </p>
                  </div>
                </div>
                <StudentProgressCharts
                  examSeries={progressExamSeries}
                  attendanceSeries={progressAttendanceSeries}
                  lang={chartLang}
                  isDark={false}
                />
              </div>
            </motion.div>
          )}

          {activeTab === 'attendance' && (
            <motion.div key="attendance" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="space-y-5 sm:space-y-6">
               <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-xl sm:text-2xl font-black text-slate-900 font-noto">উপস্থিতি</h2>
                  <div className="bg-white px-2 py-1 rounded-xl flex items-center gap-1 sm:gap-2 border border-slate-200 shadow-xs">
                     <button 
                       onClick={() => {
                         if (viewMonth === 0) {
                           setViewMonth(11);
                           setViewYear(viewYear - 1);
                         } else {
                           setViewMonth(viewMonth - 1);
                         }
                       }}
                       className="min-w-[40px] min-h-[40px] flex items-center justify-center hover:bg-slate-50 active:scale-95 rounded-lg text-slate-500 hover:text-blue-600 transition-colors cursor-pointer"
                       aria-label="আগের মাস"
                     >
                       <ChevronLeft size={18} />
                     </button>
                     <div className="flex items-center gap-1.5 px-1">
                        <Calendar size={14} className="text-blue-600 shrink-0" />
                        <span className="text-xs font-black text-slate-900 min-w-[92px] text-center font-noto tabular-nums whitespace-nowrap">
                          {new Intl.DateTimeFormat('bn-BD', { month: 'long', year: 'numeric' }).format(new Date(viewYear, viewMonth))}
                        </span>
                     </div>
                     <button 
                       onClick={() => {
                         if (viewMonth === 11) {
                           setViewMonth(0);
                           setViewYear(viewYear + 1);
                         } else {
                           setViewMonth(viewMonth + 1);
                         }
                       }}
                       className="min-w-[40px] min-h-[40px] flex items-center justify-center hover:bg-slate-50 active:scale-95 rounded-lg text-slate-500 hover:text-blue-600 transition-colors cursor-pointer"
                       aria-label="পরের মাস"
                     >
                       <ChevronRight size={18} />
                     </button>
                  </div>
               </div>

               {/* Summary Cards */}
               <div className="bg-white p-4 sm:p-6 rounded-3xl border border-slate-200/75 space-y-6 sm:space-y-8 shadow-soft">
                  <div className="grid grid-cols-3 gap-2 sm:gap-4">
                     <div className="text-center min-w-0">
                        <div className="w-12 h-12 sm:w-14 sm:h-14 bg-emerald-50 text-emerald-600 rounded-2xl flex items-center justify-center mx-auto mb-2 border border-emerald-100">
                           <CheckCircle2 size={24} />
                        </div>
                        <p className="text-[11px] font-bold text-slate-500 mb-0.5 font-noto">উপস্থিত</p>
                        <p className="text-base sm:text-lg font-black text-slate-900 tabular-nums font-noto">{stats.present} <span className="text-[11px] text-slate-400 font-semibold">দিন</span></p>
                     </div>
                     <div className="text-center min-w-0">
                        <div className="w-12 h-12 sm:w-14 sm:h-14 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto mb-2 border border-rose-100">
                           <XCircle size={24} />
                        </div>
                        <p className="text-[11px] font-bold text-slate-500 mb-0.5 font-noto">অনুপস্থিত</p>
                        <p className="text-base sm:text-lg font-black text-slate-900 tabular-nums font-noto">{stats.absent} <span className="text-[11px] text-slate-400 font-semibold">দিন</span></p>
                     </div>
                     <div className="text-center min-w-0">
                        <div className="w-12 h-12 sm:w-14 sm:h-14 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center mx-auto mb-2 border border-amber-100">
                           <Clock size={24} />
                        </div>
                        <p className="text-[11px] font-bold text-slate-500 mb-0.5 font-noto">দেরি</p>
                        <p className="text-base sm:text-lg font-black text-slate-900 tabular-nums font-noto">{stats.late} <span className="text-[11px] text-slate-400 font-semibold">দিন</span></p>
                     </div>
                  </div>
                  
                  <div className="space-y-2">
                     <div className="flex justify-between items-end mb-1 px-0.5">
                        <p className="text-xs font-bold text-slate-500 font-noto">উপস্থিতির হার</p>
                        <p className="text-2xl font-black text-emerald-600 tabular-nums">
                          {attendanceRate}%
                        </p>
                     </div>
                     <div className="h-3 bg-slate-100 rounded-full overflow-hidden">
                        <div 
                          className="h-full bg-emerald-500 rounded-full relative transition-all duration-700" 
                          style={{ width: `${attendanceRate}%` }}
                        >
                           <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/20 to-transparent animate-shimmer" />
                        </div>
                     </div>
                     <button onClick={() => fetchData()} className="min-h-[36px] text-xs font-semibold text-slate-500 flex items-center gap-1.5 pt-1 hover:text-blue-600 transition-colors cursor-pointer font-noto">
                        <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} /> তথ্য রিফ্রেশ করুন
                     </button>
                  </div>
               </div>

               {/* Filters */}
               <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                  {[
                    { id: 'all', label: 'সব দেখুন' },
                    { id: 'present', label: 'উপস্থিত' },
                    { id: 'absent', label: 'অনুপস্থিত' },
                    { id: 'late', label: 'দেরি' }
                  ].map((f) => (
                    <button 
                      key={f.id} 
                      onClick={() => setAttendanceFilter(f.id as any)}
                      className={`whitespace-nowrap min-h-[44px] px-5 rounded-xl text-xs font-bold font-noto border transition-colors active:scale-95 cursor-pointer shrink-0 ${attendanceFilter === f.id ? 'bg-blue-600 border-blue-600 text-white shadow-sm' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                    >
                      {f.label}
                    </button>
                  ))}
               </div>

               {/* Calendar Grid */}
               <div className="bg-white p-4 sm:p-6 md:p-8 rounded-3xl border border-slate-200/75 shadow-soft overflow-x-auto">
                  <div className="min-w-[280px]">
                    <div className="grid grid-cols-7 gap-y-3 text-center mb-4 sm:mb-6">
                       {['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'].map((d, i) => (
                          <span key={i} className={`text-[11px] sm:text-xs font-bold font-noto ${i === 5 || i === 6 ? 'text-rose-500' : 'text-slate-500'}`}>{d}</span>
                       ))}
                    </div>
                    <div className="grid grid-cols-7 gap-y-2.5 sm:gap-y-4 text-center">
                       {(() => {
                         const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
                         const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
                         const days = [];
                         
                         // Pad previous month
                         for (let i = 0; i < firstDayOfMonth; i++) {
                           days.push(<div key={`pad-${i}`} className="text-slate-200 text-xs font-bold h-10 w-10 mx-auto flex items-center justify-center">--</div>);
                         }
                         
                         // Current month days
                         for (let day = 1; day <= daysInMonth; day++) {
                           const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                           const att = attendance.find(a => a.date.startsWith(dateStr));
                           const isSelected = selectedDate.getDate() === day && selectedDate.getMonth() === viewMonth && selectedDate.getFullYear() === viewYear;
                           const isToday = today.getDate() === day && today.getMonth() === viewMonth && today.getFullYear() === viewYear;
                           
                           days.push(
                             <button 
                               key={day} 
                               onClick={() => setSelectedDate(new Date(viewYear, viewMonth, day))}
                               className="group relative flex flex-col items-center justify-center h-10 w-10 sm:h-11 sm:w-11 mx-auto active:scale-95 transition-transform cursor-pointer"
                             >
                               <div className={`absolute inset-0 transition-colors rounded-full ${isSelected ? 'bg-blue-600 shadow-sm' : isToday ? 'border-2 border-blue-600' : 'group-hover:bg-slate-100'}`} />
                               <span className={`relative text-xs sm:text-sm font-bold tabular-nums transition-colors ${isSelected ? 'text-white' : isToday ? 'text-blue-600' : 'text-slate-800'}`}>
                                  {day.toLocaleString('bn-BD')}
                               </span>
                               {att && !isSelected && (attendanceFilter === 'all' || att.status === attendanceFilter) && (
                                 <div className={`absolute bottom-1 w-1.5 h-1.5 rounded-full ${att.status === 'present' ? 'bg-emerald-500' : att.status === 'absent' ? 'bg-rose-500' : 'bg-amber-500'}`} />
                               )}
                             </button>
                           );
                         }
                         return days;
                       })()}
                    </div>
                  </div>
               </div>

               {/* History List */}
               <div className="space-y-4">
                  <h3 className="text-xs font-black text-slate-900 uppercase tracking-[0.2em] flex items-center gap-2 font-noto">
                     <HistoryIcon size={16} className="text-blue-600" /> বিস্তারিত তালিকা ({filteredAttendance.length})
                  </h3>
                  {filteredAttendance.length > 0 ? (
                    <div className="space-y-3">
                       {filteredAttendance.slice(0, 10).map((att, i) => (
                          <motion.div 
                            key={att.id} 
                            initial={{ opacity: 0, y: 10 }} 
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: i * 0.05 }}
                            onClick={() => {
                              setSelectedDate(new Date(att.date));
                              setViewMonth(new Date(att.date).getMonth());
                              setViewYear(new Date(att.date).getFullYear());
                            }}
                            className="bg-white border border-slate-100 p-4 rounded-3xl flex items-center justify-between shadow-sm hover:border-blue-200 transition-colors cursor-pointer group"
                          >
                             <div className="flex items-center gap-4 text-left">
                                <div className={`w-10 h-10 rounded-2xl flex items-center justify-center border ${att.status === 'present' ? 'bg-emerald-50 text-emerald-500 border-emerald-100' : att.status === 'absent' ? 'bg-red-50 text-red-500 border-red-100' : 'bg-orange-50 text-orange-500 border-orange-100'}`}>
                                   {att.status === 'present' ? <CheckCircle2 size={18} /> : att.status === 'absent' ? <XCircle size={18} /> : <Clock size={18} />}
                                </div>
                                <div className="space-y-0.5">
                                   <p className="text-sm font-black text-slate-900 group-hover:text-blue-600 transition-colors">
                                     {new Intl.DateTimeFormat('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(att.date))}
                                   </p>
                                   <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                                     {new Intl.DateTimeFormat('bn-BD', { weekday: 'long' }).format(new Date(att.date))} {att.check_in ? `• ${new Date(`2000-01-01T${att.check_in}`).toLocaleTimeString('bn-BD', { hour: 'numeric', minute: '2-digit' })}` : ''}
                                   </p>
                                </div>
                             </div>
                             <div className="flex items-center gap-3">
                                <span className={`text-[9px] font-black uppercase tracking-widest px-3 py-1 rounded-full border ${att.status === 'present' ? 'bg-emerald-50 text-emerald-500 border-emerald-100' : att.status === 'absent' ? 'bg-red-50 text-red-500 border-red-100' : 'bg-orange-50 text-orange-500 border-orange-100'}`}>
                                   {att.status === 'present' ? 'উপস্থিত' : att.status === 'absent' ? 'অনুপস্থিত' : 'দেরি'}
                                </span>
                                <ChevronRight size={14} className="text-slate-300 group-hover:text-blue-400 transition-colors" />
                             </div>
                          </motion.div>
                       ))}
                       {filteredAttendance.length > 10 && (
                         <p className="text-[10px] font-bold text-slate-400 text-center uppercase tracking-widest pt-2">পেছনের আরও রেকর্ড ক্যালেন্ডারে দেখুন</p>
                       )}
                    </div>
                  ) : (
                    <div className="bg-white/50 border border-dashed border-slate-200 p-8 rounded-[2.5rem] text-center text-xs text-slate-400 font-noto">
                      এই ফিল্টারে কোনো রেকর্ড পাওয়া যায়নি।
                    </div>
                  )}
               </div>

               {/* Selected Day Details */}
               <div className="bg-white border border-slate-100 p-6 rounded-[2.5rem] space-y-6 shadow-premium">
                  {(() => {
                    const dateStr = `${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, '0')}-${String(selectedDate.getDate()).padStart(2, '0')}`;
                    const att = attendance.find(a => a.date.startsWith(dateStr));
                    
                    return (
                      <>
                        <div className="flex items-center justify-between">
                           <div className="flex items-center gap-4 text-left">
                              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center border ${att?.status === 'present' ? 'bg-emerald-50 text-emerald-500 border-emerald-100' : att?.status === 'absent' ? 'bg-red-50 text-red-500 border-red-100' : 'bg-blue-50 text-blue-600 border-blue-100'}`}>
                                 {att?.status === 'present' ? <CheckCircle2 size={28} /> : att?.status === 'absent' ? <XCircle size={28} /> : <Calendar size={28} />}
                              </div>
                              <div>
                                 <h4 className="text-lg font-black text-slate-900 font-noto">
                                   {new Intl.DateTimeFormat('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }).format(selectedDate)}
                                 </h4>
                                 <p className="text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em]">
                                   {new Intl.DateTimeFormat('bn-BD', { weekday: 'long' }).format(selectedDate)}
                                 </p>
                              </div>
                           </div>
                           <span className={`text-[11px] font-black uppercase tracking-widest ${att?.status === 'present' ? 'text-emerald-500' : att?.status === 'absent' ? 'text-red-500' : 'text-slate-300'}`}>
                             {att?.status === 'present' ? 'উপস্থিত' : att?.status === 'absent' ? 'অনুপস্থিত' : att?.status === 'late' ? 'দেরি' : 'N/A'}
                           </span>
                        </div>
                        <div className="grid grid-cols-2 gap-6 pt-6 border-t border-slate-100">
                           <div className="flex items-center gap-4 group">
                              <div className="w-10 h-10 bg-slate-50 rounded-xl flex items-center justify-center text-slate-400 group-hover:text-blue-600 transition-colors">
                                 <Clock size={20} />
                              </div>
                              <div className="text-left">
                                 <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">সময়</p>
                                 <p className="text-sm font-black text-slate-900">{att?.check_in ? new Date(`2000-01-01T${att.check_in}`).toLocaleTimeString('bn-BD', { hour: 'numeric', minute: '2-digit' }) : '—'}</p>
                              </div>
                           </div>
                           <div className="flex items-center gap-4 group">
                              <div className="w-10 h-10 bg-slate-50 rounded-xl flex items-center justify-center text-slate-400 group-hover:text-purple-600 transition-colors">
                                 <MessageSquare size={20} />
                              </div>
                              <div className="text-left">
                                 <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">নোট</p>
                                 <p className="text-sm font-black text-slate-900">{att?.note || 'নেই'}</p>
                              </div>
                           </div>
                        </div>
                      </>
                    );
                  })()}
               </div>
            </motion.div>
          )}

          {activeTab === 'results' && (
            <motion.div key="results" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} className="space-y-6">
              {results.length === 0 ? (
                <div className="bg-white p-12 rounded-[2.5rem] border border-slate-100 text-center space-y-5 shadow-bubble/50">
                   <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-[1.3rem] flex items-center justify-center mx-auto border border-blue-100">
                      <GraduationCap size={32} />
                   </div>
                   <div className="space-y-1">
                      <h3 className="text-xl font-black text-slate-900 font-noto">কোনো পরীক্ষার ফলাফল নেই</h3>
                      <p className="text-xs text-slate-500 font-bold max-w-xs mx-auto leading-relaxed font-noto">এই শিক্ষার্থীর জন্য এখনো কোনো পরীক্ষার ফলাফল প্রকাশ করা হয়নি। অনুগ্রহ করে {(madrasah?.institution_type === 'school' || madrasah?.institution_type === 'kindergarten' || madrasah?.institution_type === 'choching') ? 'প্রতিষ্ঠান' : 'মাদরাসা'} কর্তৃপক্ষের সাথে যোগাযোগ করুন।</p>
                   </div>
                   <button onClick={() => fetchData()} className="bg-blue-50 text-blue-600 px-6 py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-2 border border-blue-100 shadow-sm active:scale-95 transition-all outline-none">
                      <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} /> রিফ্রেশ করুন
                   </button>
                </div>
              ) : (() => {
                const isDivisionMode = currentExam?.result_mode === 'befaq' || currentExam?.result_mode === 'division';
                const examMarksList: any[] = Array.isArray(currentExam?.marks) ? currentExam.marks : [];
                const isSubPassed = (m: any) => (typeof m?.passed === 'boolean' ? m.passed : (Number(m?.obtained) || 0) >= (Number(m?.pass) || 0));
                const passedCount = examMarksList.filter(isSubPassed).length;
                const failedCount = examMarksList.length - passedCount;
                const examTotalMarks = typeof currentExam?.total_marks === 'number'
                  ? currentExam.total_marks
                  : examMarksList.reduce((s, m) => s + (Number(m.obtained) || 0), 0);
                const examTotalFull = typeof currentExam?.total_full === 'number' && currentExam.total_full > 0
                  ? currentExam.total_full
                  : examMarksList.reduce((s, m) => s + (Number(m.full) || 0), 0);
                const examPercentage = currentExam?.percentage !== undefined && currentExam?.percentage !== null && currentExam?.percentage !== ''
                  ? currentExam.percentage
                  : (examTotalFull > 0 ? Number(((examTotalMarks / examTotalFull) * 100).toFixed(2)).toString() : '0');
                const examIsPassed = typeof currentExam?.is_passed === 'boolean'
                  ? currentExam.is_passed
                  : (failedCount === 0 && currentExam?.gpa_grade !== 'F' && currentExam?.gpa_grade !== 'রাসিব');
                const masterBadgeText = isDivisionMode
                  ? (currentExam?.division || currentExam?.gpa_grade || '--')
                  : (currentExam?.gpa_grade || '--');
                const isLongBadge = String(masterBadgeText).length > 3;
                const ringCirc = 2 * Math.PI * 32;
                const passArc = examMarksList.length > 0 ? (passedCount / examMarksList.length) * ringCirc : 0;
                const failArc = examMarksList.length > 0 ? (failedCount / examMarksList.length) * ringCirc : 0;

                return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-left min-w-0">
                    <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight font-noto">ফলাফল</h2>
                    <p className={`text-xs font-bold flex items-center gap-1.5 mt-0.5 tabular-nums ${isDivisionMode ? 'font-noto' : ''} ${examIsPassed ? 'text-emerald-600' : 'text-rose-600'}`}>
                       <BarChart3 size={13} /> {isDivisionMode ? `বিভাগ: ${masterBadgeText}` : `GPA: ${currentExam?.gpa || '--'}`}
                    </p>
                  </div>
                  <div className="relative max-w-full">
                    <button 
                      onClick={() => {
                        if (results.length > 1) {
                          setShowExamDropdown(!showExamDropdown);
                        }
                      }}
                      className={`bg-white min-h-[44px] px-3.5 sm:px-4 rounded-xl flex items-center gap-2 border shadow-xs transition-colors max-w-full ${
                        showExamDropdown ? 'border-blue-500 ring-2 ring-blue-50/70' : 'border-slate-200 hover:border-slate-300'
                      } ${results.length > 1 ? 'cursor-pointer active:scale-[0.99]' : 'cursor-default'}`}
                    >
                       <Calendar size={14} className="text-blue-600 shrink-0" />
                       <span className="text-xs font-black text-slate-900 font-noto truncate max-w-[180px] sm:max-w-[240px]">{currentExam?.name || 'পরীক্ষা নির্বাচন করুন'}</span>
                       {results.length > 1 && (
                         <ChevronDown size={14} className={`text-slate-500 shrink-0 transition-transform duration-200 ${showExamDropdown ? 'rotate-180' : ''}`} />
                       )}
                    </button>

                    {showExamDropdown && results.length > 1 && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setShowExamDropdown(false)} />
                        <div className="absolute right-0 mt-2 w-[min(18rem,calc(100vw-2rem))] bg-white border border-slate-200 rounded-2xl shadow-xl py-2 z-50 animate-in fade-in-50 slide-in-from-top-1" onClick={(e) => e.stopPropagation()}>
                          <div className="px-4 py-2 border-b border-slate-100 mb-1">
                            <span className="text-[11px] font-bold text-slate-500 font-noto">পরীক্ষা নির্বাচন করুন</span>
                          </div>
                          <div className="max-h-60 overflow-y-auto">
                            {results.map((exam) => (
                              <button
                                key={exam.id}
                                onClick={() => {
                                  setSelectedExamId(exam.id);
                                  setShowExamDropdown(false);
                                }}
                                className={`w-full min-h-[44px] text-left px-4 py-2.5 text-xs font-bold font-noto flex items-center justify-between transition-colors cursor-pointer ${
                                  (selectedExamId === exam.id || (!selectedExamId && results[0]?.id === exam.id))
                                    ? 'bg-blue-50 text-blue-700' 
                                    : 'text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <span className="truncate pr-2">{exam.name}</span>
                                {(selectedExamId === exam.id || (!selectedExamId && results[0]?.id === exam.id)) && (
                                  <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
               </div>

               {/* Result Master Card */}
               <div className="bg-white p-4 sm:p-6 rounded-3xl border border-slate-200/75 grid grid-cols-3 divide-x divide-slate-100 items-center shadow-soft relative overflow-hidden">
                  <div className="text-center space-y-1 z-10 min-w-0 px-1.5 sm:px-3">
                     <p className="text-[11px] font-bold text-slate-500 font-noto">
                       {isDivisionMode ? 'বিভাগ' : 'গ্রেড'}
                     </p>
                     <div className="relative inline-block mt-0.5">
                        <span className={`${isLongBadge ? 'text-base sm:text-2xl font-noto leading-tight' : 'text-3xl sm:text-5xl leading-none tabular-nums'} font-black tracking-tight ${examIsPassed ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {masterBadgeText}
                        </span>
                     </div>
                     {!isDivisionMode && currentExam?.gpa && (
                       <p className={`text-[11px] font-bold tabular-nums mt-0.5 ${examIsPassed ? 'text-slate-500' : 'text-rose-500'}`}>
                         GPA {currentExam.gpa}
                       </p>
                     )}
                  </div>
                  
                  <div className="text-center space-y-3 px-1.5 sm:px-3 z-10 min-w-0">
                     <div className="space-y-0.5">
                        <p className="text-[11px] font-bold text-slate-500 font-noto">মোট নম্বর</p>
                        <p className="text-sm sm:text-base font-black text-slate-900 tabular-nums">
                          {examTotalMarks} 
                          <span className="text-[10px] sm:text-xs text-slate-400 font-semibold ml-0.5">
                            /{examTotalFull}
                          </span>
                        </p>
                     </div>
                     <div className="space-y-0.5">
                        <p className="text-[11px] font-bold text-slate-500 font-noto">শতকরা</p>
                        <p className={`text-sm sm:text-base font-black tabular-nums ${examIsPassed ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {examPercentage}%
                        </p>
                     </div>
                  </div>

                  <div className="text-center space-y-1.5 z-10 min-w-0 px-1.5 sm:px-3">
                     <p className="text-[11px] font-bold text-slate-500 font-noto">অবস্থান</p>
                     <div className="w-9 h-9 sm:w-10 sm:h-10 bg-amber-50 text-amber-600 rounded-full flex items-center justify-center mx-auto border border-amber-100">
                        <Trophy size={16} />
                     </div>
                     <div>
                        <p className="text-lg sm:text-xl font-black text-slate-900 tabular-nums leading-tight">{currentExam?.position || '--'}</p>
                        <p className="text-[10px] font-semibold text-slate-400 font-noto mt-0.5">
                          {currentExam?.position && currentExam.position !== '--' ? 'মেধাক্রম' : 'হিসাবকৃত নয়'}
                        </p>
                     </div>
                  </div>
               </div>

               {/* Subject Table */}
               <div className="bg-white rounded-3xl border border-slate-200/75 overflow-hidden shadow-soft">
                  <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60">
                     <h3 className="text-xs sm:text-sm font-black text-slate-900 flex items-center gap-2 font-noto">
                        <BookOpen size={16} className="text-blue-600" /> বিষয়ভিত্তিক ফলাফল
                     </h3>
                     <button onClick={() => fetchData()} className="min-h-[38px] bg-blue-50 text-blue-700 px-3 rounded-xl text-[11px] font-bold font-noto flex items-center gap-1.5 border border-blue-200/70 active:scale-95 transition-colors cursor-pointer">
                        <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} /> রিফ্রেশ
                     </button>
                  </div>
                  <div className="overflow-x-auto">
                  <div className="p-4 sm:p-5 space-y-5 min-w-[320px]">
                     <div className="flex justify-between text-[9px] font-black text-slate-300 uppercase tracking-[0.2em] mb-1 px-1">
                        <span>বিষয়</span>
                        <div className="flex gap-4 md:gap-7 pr-1">
                           <span>নম্বর</span>
                           {!isDivisionMode && <span>জিপিএ</span>}
                           <span>{isDivisionMode ? 'অবস্থা' : 'গ্রেড'}</span>
                        </div>
                     </div>
                     {examMarksList.map((sub, i) => {
                        const subPassed = isSubPassed(sub);
                        const subFull = Number(sub.full) || 100;
                        const subObtained = Number(sub.obtained) || 0;
                        const subBarPct = Math.min(100, Math.max(0, (subObtained / subFull) * 100));
                        const hasComponents =
                          (sub.cq_marks !== null && sub.cq_marks !== undefined) ||
                          (sub.mcq_marks !== null && sub.mcq_marks !== undefined) ||
                          (sub.practical_marks !== null && sub.practical_marks !== undefined) ||
                          (sub.ct_marks !== null && sub.ct_marks !== undefined);
                        const subGpaDisplay = subPassed
                          ? (typeof sub.gpa === 'number' ? sub.gpa.toFixed(2) : (Number.isFinite(Number(sub.gpa)) ? Number(sub.gpa).toFixed(2) : (sub.gpa || '0.00')))
                          : '0.00';

                        return (
                        <div key={sub.subject_id || i} className="group">
                           <div className="flex items-center justify-between gap-2 relative">
                              <div className="flex items-center gap-3 min-w-0">
                                 <div className="space-y-1 text-left min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <h4 className="text-xs font-black text-slate-900 tracking-wide font-noto">{sub.subject || 'অজানা বিষয়'}</h4>
                                      {sub.is_optional && (
                                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-noto">ঐচ্ছিক</span>
                                      )}
                                    </div>
                                    {hasComponents && (
                                      <div className="flex items-center gap-2 flex-wrap text-[10px] font-bold text-slate-400">
                                        {sub.cq_marks !== null && sub.cq_marks !== undefined && (
                                          <span className={sub.cq_failed ? 'text-red-500 font-black' : ''}>CQ: {sub.cq_marks}</span>
                                        )}
                                        {sub.mcq_marks !== null && sub.mcq_marks !== undefined && (
                                          <span className={sub.mcq_failed ? 'text-red-500 font-black' : ''}>MCQ: {sub.mcq_marks}</span>
                                        )}
                                        {sub.practical_marks !== null && sub.practical_marks !== undefined && (
                                          <span className={sub.practical_failed ? 'text-red-500 font-black' : ''}>Prac: {sub.practical_marks}</span>
                                        )}
                                        {sub.ct_marks !== null && sub.ct_marks !== undefined && (
                                          <span className={sub.ct_failed ? 'text-red-500 font-black' : ''}>CT: {sub.ct_marks}</span>
                                        )}
                                      </div>
                                    )}
                                    <div className="w-28 md:w-32 h-1.5 bg-slate-100 rounded-full overflow-hidden shadow-inner">
                                       <motion.div 
                                         initial={{ width: 0 }}
                                         animate={{ width: `${subBarPct}%` }}
                                         transition={{ duration: 1, delay: i * 0.1 }}
                                         className={`h-full rounded-full ${subPassed ? 'bg-blue-600' : 'bg-red-500'}`} 
                                       />
                                    </div>
                                 </div>
                              </div>
                              <div className="flex items-center gap-2 md:gap-5 shrink-0">
                                 <p className="text-[11px] font-black text-slate-900 tracking-tight w-14 text-right">
                                    <span className={subPassed ? 'text-blue-600' : 'text-red-500'}>{subObtained}</span> 
                                    <span className="text-[8px] text-slate-300 font-bold ml-0.5">/ {subFull}</span>
                                 </p>
                                 {!isDivisionMode && (
                                   <div className={`w-10 h-6 rounded-lg border flex items-center justify-center shadow-sm cursor-help ${subPassed ? 'bg-blue-50/50 border-blue-100' : 'bg-red-50 border-red-100'}`} title="জিপিএ">
                                      <span className={`text-[10px] font-black ${subPassed ? 'text-blue-700' : 'text-red-500'}`}>
                                        {subGpaDisplay}
                                      </span>
                                   </div>
                                 )}
                                 <div className={`${isDivisionMode ? 'min-w-[3.75rem] px-2' : 'w-8'} h-6 rounded-lg border flex items-center justify-center shadow-sm cursor-help ${subPassed ? 'bg-slate-50 border-slate-100' : 'bg-red-50 border-red-100'}`}>
                                    <span className={`text-[10px] font-black ${isDivisionMode ? 'font-noto' : ''} ${subPassed ? 'text-emerald-600' : 'text-red-500'}`}>
                                      {isDivisionMode ? (sub.grade || (subPassed ? 'পাস' : 'ফেল')) : (subPassed ? (sub.grade || '--') : 'F')}
                                    </span>
                                 </div>
                              </div>
                           </div>
                        </div>
                        );
                     })}
                  </div>
                  </div>
               </div>

               {/* Summary Widgets */}
               <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-white p-5 rounded-[2rem] border border-slate-100 flex flex-col items-center gap-4 shadow-premium">
                     <h4 className="text-[9px] font-black text-slate-400 uppercase tracking-[0.2em] w-full text-left">ফলাফলের সারসংক্ষেপ</h4>
                     <div className="flex items-center gap-5">
                        <div className="relative w-20 h-20">
                           <svg className="w-full h-full transform -rotate-90">
                              <circle cx="40" cy="40" r="32" stroke="currentColor" strokeWidth="10" fill="transparent" className="text-slate-100" />
                              {passArc > 0 && (
                                <circle cx="40" cy="40" r="32" stroke="currentColor" strokeWidth="10" fill="transparent" strokeDasharray={`${passArc} ${ringCirc}`} strokeDashoffset={0} className="text-emerald-500" strokeLinecap="round" />
                              )}
                              {failArc > 0 && (
                                <circle cx="40" cy="40" r="32" stroke="currentColor" strokeWidth="10" fill="transparent" strokeDasharray={`${failArc} ${ringCirc}`} strokeDashoffset={-passArc} className="text-red-500" strokeLinecap="round" />
                              )}
                           </svg>
                           <div className="absolute inset-0 flex flex-col items-center justify-center">
                              <span className="text-xl font-black text-slate-900">{examMarksList.length}</span>
                              <span className="text-[6px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">বিষয়সমূহ</span>
                           </div>
                        </div>
                        <div className="space-y-1.5 text-left">
                           <div className="flex items-center gap-2">
                              <div className="w-2 h-2 bg-emerald-500 rounded-full shadow-sm" /> 
                              <span className="text-[9px] font-black text-slate-400 tracking-widest uppercase">Passed: {passedCount}</span>
                           </div>
                           <div className="flex items-center gap-2">
                              <div className="w-2 h-2 bg-red-500 rounded-full shadow-sm" /> 
                              <span className="text-[9px] font-black text-slate-400 tracking-widest uppercase">Failed: {failedCount}</span>
                           </div>
                        </div>
                     </div>
                  </div>
                  
                  {/* Teacher Remarks (If manually entered in exam) */}
                  {currentExam?.remarks && currentExam.remarks.trim() !== '' && (
                    <div className="my-3 p-4 rounded-2xl bg-blue-50 dark:bg-slate-800 border border-blue-100 dark:border-slate-700 text-left font-noto">
                      <p className="text-xs font-black text-[#1E3A8A] dark:text-blue-400 mb-1">শিক্ষকের মন্তব্য:</p>
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{currentExam.remarks}</p>
                    </div>
                  )}
               </div>

               {/* Student 360° Academic & Attendance Progress */}
               <div className="bg-white border border-slate-100 p-5 sm:p-6 rounded-[2rem] shadow-premium">
                  <div className="flex items-center gap-3 mb-4">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                      <TrendingUp size={20} />
                    </div>
                    <div className="text-left font-noto min-w-0">
                      <h3 className="text-sm sm:text-base font-black text-slate-900 truncate">
                        {chartLang === 'en' ? '360° Academic & Attendance Progress' : 'শিক্ষার্থীর ৩৬০° প্রগ্রেস গ্রাফ'}
                      </h3>
                      <p className="text-[11px] font-medium text-slate-400 truncate">
                        {chartLang === 'en'
                          ? 'Chronological exam scores & 6-month attendance trend'
                          : 'ধারাবাহিক পরীক্ষার ফলাফল ও ৬ মাসের উপস্থিতির গ্রাফ'}
                      </p>
                    </div>
                  </div>
                  <StudentProgressCharts
                    examSeries={progressExamSeries}
                    attendanceSeries={progressAttendanceSeries}
                    lang={chartLang}
                    isDark={false}
                  />
               </div>
               
               {/* Action Buttons */}
               <div className="pt-4">
                  <button 
                    onClick={async () => {
                      if (!currentExam || !student || !madrasah) return;
                      try {
                        const marks = examMarksList.map((m: any) => ({
                          id: m.subject_id || m.id,
                          subject_id: m.subject_id || m.id,
                          subject_name: m.subject,
                          full_marks: m.full,
                          pass_marks: m.pass,
                          marks_obtained: m.obtained,
                          grade: m.grade,
                          grade_point: m.gpa,
                          is_optional: Boolean(m.is_optional),
                          pair_with_id: m.pair_with_id || null,
                          cq_marks: m.cq_marks ?? null,
                          mcq_marks: m.mcq_marks ?? null,
                          practical_marks: m.practical_marks ?? null,
                          ct_marks: m.ct_marks ?? null,
                          cq_full_marks: m.cq_full_marks ?? null,
                          mcq_full_marks: m.mcq_full_marks ?? null,
                          practical_full_marks: m.practical_full_marks ?? null,
                          ct_full_marks: m.ct_full_marks ?? null,
                          cq_pass_marks: m.cq_pass_marks ?? null,
                          mcq_pass_marks: m.mcq_pass_marks ?? null,
                          practical_pass_marks: m.practical_pass_marks ?? null,
                          ct_pass_marks: m.ct_pass_marks ?? null,
                          cq_failed: Boolean(m.cq_failed),
                          mcq_failed: Boolean(m.mcq_failed),
                          practical_failed: Boolean(m.practical_failed),
                          ct_failed: Boolean(m.ct_failed),
                          class_highest: m.class_highest ?? null
                        }));
                        const finalRemarks = currentExam.remarks && currentExam.remarks.trim() !== '' 
                          ? currentExam.remarks 
                          : '';

                        const examInfo = {
                          id: currentExam.id,
                          class_id: currentExam.class_id || student.class_id,
                          academic_year_id: currentExam.academic_year_id,
                          exam_name: currentExam.name,
                          exam_date: currentExam.date,
                          position: currentExam.position || '--',
                          gpa: currentExam.gpa,
                          gpa_grade: currentExam.gpa_grade,
                          division: currentExam.division,
                          result_mode: currentExam.result_mode,
                          total_marks: examTotalMarks,
                          total_full: examTotalFull,
                          percentage: examPercentage,
                          remarks: finalRemarks
                        };
                        const totalAttendanceRate = (() => {
                          const validRecords = attendance.filter(a => a.status === 'present' || a.status === 'absent' || a.status === 'late' || a.status === 'half_day');
                          if (validRecords.length === 0) return 'N/A';
                          let presentCount = 0;
                          validRecords.forEach(a => {
                            if (a.status === 'present' || a.status === 'late') presentCount += 1;
                            else if (a.status === 'half_day') presentCount += 0.5;
                          });
                          return Math.round((presentCount / validRecords.length) * 100).toString() + '%';
                        })();

                        setDownloadingReport(true);
                        setDownloadProgress(0);
                        try {
                          await generateResultPDF(
                              {
                                ...student,
                                attendance: totalAttendanceRate,
                                smart_remarks: finalRemarks,
                                teacher_remarks: finalRemarks,
                                merit_position: currentExam.position || '--',
                                gpa: currentExam.gpa,
                                grade: currentExam.gpa_grade,
                                division: currentExam.division,
                                explicit_total_obtained: examTotalMarks,
                                explicit_total_full: examTotalFull
                              }, 
                              examInfo, 
                              marks, 
                              madrasah, 
                              lang === 'bn' ? 'bn' : 'en',
                              (p) => setDownloadProgress(p)
                          );
                        } finally {
                          setDownloadingReport(false);
                          setDownloadProgress(0);
                        }
                      } catch (err) {
                        console.error('Error generating PDF:', err);
                      }
                    }}
                    className="w-full bg-emerald-50 border border-emerald-100 p-5 rounded-[2rem] flex items-center justify-center gap-4 group hover:bg-emerald-100 transition-all shadow-sm active:scale-95 cursor-pointer"
                  >
                     <div className="w-10 h-10 bg-emerald-500 text-white rounded-xl flex items-center justify-center group-hover:scale-110 transition-transform shadow-md">
                        <Download size={20} />
                     </div>
                     <div className="text-left font-noto">
                        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">ডাউনলোড</p>
                        <p className="text-xs font-black text-slate-900">রিপোর্ট কার্ড (মার্কশীট)</p>
                     </div>
                  </button>
               </div>
               </>
                );
              })()}
            </motion.div>
          )}

          {activeTab === 'profile' && (
            <motion.div key="profile" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} className="space-y-4 md:space-y-6 pb-20">
               {/* Hero Header Card - Redesigned to be horizontal, super clean, compact on mobile */}
               <div className="bg-white p-4 md:p-6 rounded-3xl border border-slate-100 relative shadow-premium overflow-hidden">
                  <div className="absolute inset-0 bg-gradient-to-tr from-blue-600/5 via-indigo-500/5 to-transparent pointer-events-none" />
                  <div className="absolute -top-16 -right-16 w-48 h-48 bg-blue-100/10 rounded-full blur-2xl" />
                  
                  <div className="relative flex flex-row items-center gap-4 text-left w-full">
                    {/* Avatar with smaller size */}
                    <div className="relative flex-shrink-0">
                      <div className="w-16 h-16 md:w-24 md:h-24 bg-white rounded-2xl p-1 shadow-md border border-slate-100">
                        {canShowStudentPhoto ? (
                           <img
                             src={student.photo_url}
                             alt={student?.student_name || ''}
                             className="w-full h-full object-cover rounded-xl"
                             onError={() => setFailedPhotoUrl(student.photo_url)}
                           />
                        ) : (
                           <div className="w-full h-full bg-slate-50 flex items-center justify-center rounded-xl">
                              <User size={32} className="text-slate-300" />
                           </div>
                        )}
                      </div>
                      <motion.div 
                        initial={{ scale: 0, rotate: -45 }} 
                        animate={{ scale: 1, rotate: 0 }} 
                        className="absolute -bottom-1 -right-1 bg-emerald-500 p-1 md:p-1.5 rounded-lg border-2 border-white shadow-md text-white"
                      >
                        <CheckCircle2 size={12} className="w-3 h-3 md:w-4 md:h-4" />
                      </motion.div>
                    </div>

                     {/* Compact Profile Details */}
                    <div className="flex-grow min-w-0 font-noto">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[9px] md:text-[10px] font-black border border-emerald-100/50 mb-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        অ্যাক্টিভ শিক্ষার্থী
                      </span>
                      <h3 className="text-base md:text-2xl font-black text-slate-900 tracking-tight truncate">
                        {student?.student_name}
                      </h3>
                      
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-lg text-[9px] md:text-xs font-bold border border-blue-100/30">
                          শ্রেণী: {displayClassName}
                        </span>
                        <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 rounded-lg text-[9px] md:text-xs font-bold border border-indigo-100/30">
                          আইডি: {student?.registration_number || '---'}
                        </span>
                        {student?.section && (
                          <span className="px-2 py-0.5 bg-purple-50 text-purple-700 rounded-lg text-[9px] md:text-xs font-bold border border-purple-100/30">
                             শাখা: {student.section}
                          </span>
                        )}
                        {selectedAcademicYear && (
                          <span className={`px-2 py-0.5 rounded-lg text-[9px] md:text-xs font-bold border ${
                            isArchivedAcademicYear
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
                          }`}>
                            {isArchivedAcademicYear ? `আর্কাইভ: ${selectedYearDisplayLabel}` : `শিক্ষাবর্ষ ${selectedYearDisplayLabel}`}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
               </div>

               {/* Quick Child Switcher on Account / Profile Page */}
               {children && children.length > 1 && (
                 <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-indigo-950 p-4 rounded-3xl border border-blue-500/20 shadow-xl text-white">
                   <div className="flex items-center justify-between gap-2 mb-3 px-1">
                     <div className="flex items-center gap-2">
                       <div className="w-7 h-7 rounded-xl bg-blue-500/20 flex items-center justify-center text-blue-400 border border-blue-400/20 shrink-0">
                         <Users size={16} />
                       </div>
                       <div>
                         <h4 className="text-xs sm:text-sm font-black font-noto">
                           সন্তান পরিবর্তন করুন ({children.length} জন)
                         </h4>
                         <p className="text-[9px] text-blue-200/80 font-noto">
                           যে সন্তানের তথ্য দেখতে চান নির্বাচন করুন
                         </p>
                       </div>
                     </div>
                     <span className="text-[9px] bg-blue-500/20 text-blue-300 font-bold px-2.5 py-1 rounded-full border border-blue-400/20 font-noto">
                       একাউন্ট সুইচ
                     </span>
                   </div>
                   <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                     {children.map((child) => {
                       const isSelected = student?.id === child.id;
                       const isSwitching = switchingChildId === child.id;
                       return (
                         <button
                           key={child.id}
                           type="button"
                           disabled={isSelected || Boolean(switchingChildId)}
                           onClick={() => handleSwitchChild(child)}
                           className={`flex items-center gap-3 p-3 rounded-2xl text-left transition-all duration-200 cursor-pointer ${
                             isSelected
                               ? 'bg-blue-600 text-white ring-2 ring-blue-400 shadow-lg scale-[1.01]'
                               : 'bg-white/5 hover:bg-white/15 text-slate-300 border border-white/5 hover:border-white/20 active:scale-95'
                           }`}
                         >
                           <div className="w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center overflow-hidden shrink-0 border border-white/10">
                             {child.photo_url ? (
                               <img src={child.photo_url} alt="" className="w-full h-full object-cover" />
                             ) : (
                               <User size={22} className={isSelected ? 'text-white' : 'text-blue-300'} />
                             )}
                           </div>
                           <div className="min-w-0 flex-1 font-noto">
                             <div className="flex items-center justify-between gap-1">
                               <p className="text-xs sm:text-sm font-black truncate leading-tight">
                                 {child.student_name}
                               </p>
                               {isSelected && (
                                 <span className="bg-emerald-500/30 text-emerald-300 text-[8px] font-black px-1.5 py-0.5 rounded border border-emerald-400/30 shrink-0">
                                   সক্রিয়
                                 </span>
                               )}
                               {isSwitching && (
                                 <Loader2 size={14} className="animate-spin text-white shrink-0" />
                               )}
                             </div>
                             <p className={`text-[10px] font-bold truncate mt-0.5 ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                               {child.class_name ? `শ্রেণি: ${child.class_name}` : ''} {child.roll ? `• রোল: ${child.roll}` : ''}
                             </p>
                             <p className={`text-[8px] truncate ${isSelected ? 'text-blue-200' : 'text-slate-500'}`}>
                               আইডি: {child.registration_number || '---'}
                             </p>
                           </div>
                         </button>
                       );
                     })}
                   </div>
                 </div>
               )}

               {/* Modern Profile Sub Tabs for scroll-free navigation on mobile */}
               <div className="flex bg-slate-100 p-1 rounded-2xl gap-1 w-full border border-slate-200/50 overflow-x-auto no-scrollbar">
                 {[
                   { id: 'basic', label: 'ব্যক্তিগত তথ্য', icon: User },
                   { id: 'family', label: 'অভিভাবক', icon: Shield },
                   { id: 'address', label: 'ঠিকানা ও নোট', icon: MapPin },
                   ...(children && children.length > 1 ? [{ id: 'siblings', label: `সকল সন্তান (${children.length})`, icon: Users }] : [])
                 ].map(tab => {
                   const isActive = profileSubTab === tab.id;
                   return (
                     <button
                       key={tab.id}
                       onClick={() => setProfileSubTab(tab.id as any)}
                       className={`flex-1 min-w-[90px] flex items-center justify-center gap-1.5 py-3 rounded-xl text-[10px] md:text-xs font-black uppercase tracking-wider transition-all duration-300 whitespace-nowrap ${
                         isActive 
                           ? 'bg-white text-blue-600 shadow-sm border border-blue-50/50 font-black' 
                           : 'text-slate-400 hover:text-slate-600 font-bold'
                       }`}
                     >
                       <tab.icon size={14} className={isActive ? 'text-blue-500' : 'text-slate-400'} />
                       {tab.label}
                     </button>
                   );
                 })}
               </div>

               {/* Information Sections with Tab Transition */}
               <div className="w-full">
                 <AnimatePresence mode="wait">
                   {profileSubTab === 'basic' && (
                     <motion.div
                       key="basic-tab"
                       initial={{ opacity: 0, y: 10 }}
                       animate={{ opacity: 1, y: 0 }}
                       exit={{ opacity: 0, y: -10 }}
                       transition={{ duration: 0.2 }}
                       className="bg-white p-4 md:p-6 rounded-3xl border border-slate-100 shadow-premium space-y-4"
                     >
                       <div className="flex items-center gap-3 border-b border-slate-50 pb-3">
                         <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center text-blue-600 shrink-0">
                           <User size={16} />
                         </div>
                         <h4 className="text-sm font-black text-slate-800 font-noto">ব্যক্তিগত তথ্যাবলী</h4>
                       </div>
                       
                       <div className="grid grid-cols-2 gap-3">
                         {[
                           { label: 'রোল নম্বর', value: student?.roll || '---', icon: Hash, color: 'text-orange-500', bg: 'bg-orange-50/30' },
                           { label: 'রেজিস্ট্রেশন নং', value: student?.registration_number || '---', icon: CreditCard, color: 'text-indigo-500', bg: 'bg-indigo-50/30' },
                           { label: 'জন্ম তারিখ', value: student?.date_of_birth ? new Date(student.date_of_birth).toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }) : '---', icon: Calendar, color: 'text-emerald-500', bg: 'bg-emerald-50/30' },
                           { label: 'রক্তের গ্রুপ', value: student?.blood_group || '---', icon: Heart, color: 'text-red-500', bg: 'bg-red-50/30' },
                           { label: 'ছাত্রের ধরণ', value: student?.student_type === 'boarding' ? 'আবাসিক' : student?.student_type === 'day_scholar' ? 'অনাবাসিক' : student?.student_type || '---', icon: Info, color: 'text-blue-500', bg: 'bg-blue-50/30' },
                           { label: 'বিভাগ/শাখা', value: student?.section || '---', icon: BookOpen, color: 'text-indigo-600', bg: 'bg-indigo-50/30' },
                           { label: 'শ্রেণী', value: student?.classes?.class_name || 'N/A', icon: GraduationCap, color: 'text-purple-500', bg: 'bg-purple-50/30' },
                           { label: 'বিভাগ', value: student?.department || 'সাধারণ', icon: BookOpen, color: 'text-slate-600', bg: 'bg-slate-50/30' },
                         ].map((item, i) => (
                           <div key={i} className="flex items-center gap-2.5 p-2 bg-slate-50/35 border border-slate-100/60 rounded-xl hover:bg-white hover:shadow-sm hover:border-slate-200/45 transition-all">
                             <div className={`w-8 h-8 rounded-lg ${item.bg} flex items-center justify-center ${item.color} shrink-0`}>
                               <item.icon size={16} />
                             </div>
                             <div className="text-left font-noto min-w-0">
                               <p className="text-[8px] md:text-[9px] font-bold text-slate-400 uppercase tracking-wide truncate">{item.label}</p>
                               <p className="text-[11px] md:text-sm font-black text-slate-800 truncate">{item.value}</p>
                             </div>
                           </div>
                         ))}
                       </div>
                     </motion.div>
                   )}

                   {profileSubTab === 'family' && (
                     <motion.div
                       key="family-tab"
                       initial={{ opacity: 0, y: 10 }}
                       animate={{ opacity: 1, y: 0 }}
                       exit={{ opacity: 0, y: -10 }}
                       transition={{ duration: 0.2 }}
                       className="bg-white p-4 md:p-6 rounded-3xl border border-slate-100 shadow-premium space-y-4"
                     >
                       <div className="flex items-center gap-3 border-b border-slate-50 pb-3">
                         <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center text-purple-600 shrink-0">
                           <Shield size={16} />
                         </div>
                         <h4 className="text-sm font-black text-slate-800 font-noto">পিতা-মাতা ও অভিভাবকের তথ্যাবলী</h4>
                       </div>
                       
                       <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                         {(() => {
                           const extra = extractStudentExtraFields(student);
                           const fatherName = (extra.father_name || (student as any)?.father_name || '').trim();
                           return [
                             { label: 'পিতার নাম', value: fatherName || '---', icon: User, color: 'text-blue-600', bg: 'bg-blue-50/30' },
                             { label: 'মাতার নাম', value: student?.mother_name || '---', icon: User, color: 'text-pink-500', bg: 'bg-pink-50/30' },
                             { label: 'অভিভাবকের নাম', value: student?.guardian_name || '---', icon: Shield, color: 'text-purple-600', bg: 'bg-purple-50/30' },
                             { label: 'জরুরী ফোন', value: student?.guardian_phone || '---', icon: Phone, color: 'text-indigo-600', bg: 'bg-indigo-50/30' },
                             { label: 'বিকল্প ফোন', value: student?.guardian_phone_2 || '---', icon: Smartphone, color: 'text-emerald-600', bg: 'bg-emerald-50/30' },
                           ];
                         })().map((item, i) => (
                           <div key={i} className="flex items-center gap-3 p-2.5 bg-slate-50/35 border border-slate-100/60 rounded-xl hover:bg-white hover:shadow-sm hover:border-slate-200/45 transition-all">
                             <div className={`w-9 h-9 rounded-xl ${item.bg} flex items-center justify-center ${item.color} shrink-0`}>
                               <item.icon size={18} />
                             </div>
                             <div className="text-left font-noto min-w-0">
                               <p className="text-[8px] md:text-[9px] font-bold text-slate-400 uppercase tracking-wide truncate">{item.label}</p>
                               <p className="text-xs md:text-sm font-black text-slate-800 truncate">{item.value}</p>
                             </div>
                           </div>
                         ))}
                       </div>
                     </motion.div>
                   )}

                   {profileSubTab === 'address' && (
                     <motion.div
                       key="address-tab"
                       initial={{ opacity: 0, y: 10 }}
                       animate={{ opacity: 1, y: 0 }}
                       exit={{ opacity: 0, y: -10 }}
                       transition={{ duration: 0.2 }}
                       className="space-y-4"
                     >
                       {/* Address Info Container */}
                       <div className="bg-white p-4 md:p-6 rounded-3xl border border-slate-100 shadow-premium space-y-3">
                         <div className="flex items-center gap-3 border-b border-slate-50 pb-2">
                           <div className="w-8 h-8 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-600 shrink-0">
                             <MapPin size={16} />
                           </div>
                           <h4 className="text-sm font-black text-slate-800 font-noto">স্থায়ী ঠিকানা</h4>
                         </div>
                         
                         <div className="bg-slate-50/50 p-4 rounded-xl border border-slate-100/50 font-noto text-left">
                           <p className="text-xs md:text-sm font-medium text-slate-600 leading-relaxed">
                             {student?.address || 'ঠিকানা পাওয়া যায়নি। প্রতিষ্ঠানের অফিস থেকে এটি আপডেট করা যাবে।'}
                           </p>
                         </div>
                       </div>

                       {/* Academic Notes if any */}
                       {student?.notes && (
                          <div className="bg-amber-50/60 p-4 md:p-6 rounded-3xl border border-amber-100 shadow-soft space-y-3">
                            <div className="flex items-center gap-3 border-b border-amber-100/55 pb-2">
                              <div className="w-8 h-8 rounded-lg bg-amber-100 flex items-center justify-center text-amber-600 shrink-0">
                                <FileText size={16} />
                              </div>
                              <h4 className="text-sm font-black text-amber-900 font-noto">শিক্ষক নোট / মন্তব্য</h4>
                            </div>
                            <p className="text-xs md:text-sm font-medium text-amber-800 leading-relaxed bg-white/60 p-4 rounded-xl border border-amber-200/50 italic text-left font-noto">
                              "{cleanStudentNotes(student.notes)}"
                            </p>
                          </div>
                       )}
                     </motion.div>
                   )}
                                     {profileSubTab === 'siblings' && (
                      <motion.div
                        key="siblings-tab"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        transition={{ duration: 0.2 }}
                        className="space-y-4"
                      >
                        <div className="bg-white p-4 md:p-6 rounded-3xl border border-slate-100 shadow-premium space-y-4">
                          <div className="flex items-center justify-between border-b border-slate-50 pb-3">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center text-blue-600 shrink-0">
                                <Users size={16} />
                              </div>
                              <h4 className="text-sm font-black text-slate-800 font-noto">আমার সন্তানগণ ({children.length} জন)</h4>
                            </div>
                            <span className="text-[10px] font-bold text-slate-400 font-noto">
                              সুইচ করতে ক্লিক করুন
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {children.map((c) => {
                              const isCurrent = student?.id === c.id;
                              const isSwitching = switchingChildId === c.id;
                              return (
                                <div 
                                  key={c.id} 
                                  className={`p-4 rounded-2xl border transition-all duration-200 flex flex-col justify-between gap-3 ${
                                    isCurrent 
                                      ? 'bg-blue-50/40 border-blue-200 shadow-sm ring-1 ring-blue-400/30' 
                                      : 'bg-slate-50/40 border-slate-100 hover:bg-white hover:shadow-md hover:border-blue-100'
                                  }`}
                                >
                                  <div className="flex items-center gap-3 text-left">
                                    <div className="w-12 h-12 rounded-2xl bg-white flex items-center justify-center overflow-hidden shrink-0 border border-slate-200 shadow-sm">
                                      {c.photo_url ? (
                                        <img src={c.photo_url} alt="" className="w-full h-full object-cover rounded-xl" />
                                      ) : (
                                        <User size={22} className={isCurrent ? 'text-blue-600' : 'text-slate-400'} />
                                      )}
                                    </div>
                                    <div className="min-w-0 flex-1 font-noto">
                                      <div className="flex items-center gap-2">
                                        <h5 className="text-sm font-black text-slate-900 truncate">
                                          {c.student_name}
                                        </h5>
                                        {isCurrent && (
                                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[8px] font-black shrink-0 border border-emerald-200">
                                            বর্তমান
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] font-bold text-slate-500 mt-0.5">
                                        {c.class_name ? `শ্রেণি: ${c.class_name}` : ''} {c.section ? `(${c.section})` : ''} {c.roll ? `• রোল: ${c.roll}` : ''}
                                      </p>
                                      <p className="text-[9px] font-semibold text-slate-400">
                                        আইডি: {c.registration_number || c.admission_number || '---'}
                                      </p>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    disabled={isCurrent || Boolean(switchingChildId)}
                                    onClick={() => {
                                      handleSwitchChild(c);
                                      setActiveTab('home');
                                    }}
                                    className={`w-full py-2.5 px-3 rounded-xl text-xs font-black font-noto flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer ${
                                      isCurrent
                                        ? 'bg-emerald-600 text-white cursor-default'
                                        : 'bg-blue-600 hover:bg-blue-700 text-white active:scale-95'
                                    }`}
                                  >
                                    {isSwitching ? (
                                      <>
                                        <Loader2 size={14} className="animate-spin text-white" />
                                        <span>লোড হচ্ছে...</span>
                                      </>
                                    ) : isCurrent ? (
                                      <>
                                        <CheckCircle2 size={14} className="text-white" />
                                        <span>এই প্রোফাইলটি সক্রিয় রয়েছে</span>
                                      </>
                                    ) : (
                                      <>
                                        <span>এই সন্তানের তথ্য দেখুন</span>
                                        <ArrowRight size={14} />
                                      </>
                                    )}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
               </div>

               {/* Modern Minimalist Logout Row */}
               <motion.button 
                  whileTap={{ scale: 0.98 }}
                  onClick={handleLogout} 
                  className="w-full p-4 bg-red-50/45 border border-red-100/50 hover:bg-red-50 hover:border-red-200 rounded-3xl flex items-center justify-between text-red-600 transition-all shadow-sm group font-noto font-black"
               >
                  <div className="flex items-center gap-3.5 text-left">
                     <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center border border-red-100 text-red-500 group-hover:scale-105 transition-transform">
                        <LogOut size={18} />
                     </div>
                     <div className="text-left">
                        <span className="block font-black text-xs uppercase tracking-wider">অভিভাবক লগআউট</span>
                        <span className="block text-[8px] font-bold text-red-400 tracking-[0.1em] mt-0.5 uppercase">সেশন ডিলিট হয়ে যাবে</span>
                     </div>
                  </div>
                  <ChevronRight size={18} className="text-red-400 group-hover:translate-x-0.5 transition-transform" />
               </motion.button>
               
               {/* Footer brand block */}
               <footer className="flex flex-col items-center gap-1 pt-2 text-center">
                  <div className="flex items-center gap-1.5">
                    <span className="w-1 h-1 rounded-full bg-slate-300"></span>
                    <span className="text-[8px] font-black text-slate-400 uppercase tracking-[0.3em]">Deenora App</span>
                    <span className="w-1 h-1 rounded-full bg-slate-300"></span>
                  </div>
                  <a
                    href="https://tech.deenora.app/"
                    target="_blank"
                    rel="noopener"
                    className="text-[10px] font-medium text-slate-400 hover:text-slate-600 transition-colors font-noto"
                  >
                    Powered by Deenora (দিনোরা) — শিক্ষাপ্রতিষ্ঠান ম্যানেজমেন্ট সফটওয়্যার
                  </a>
                  <p className="text-[7px] font-bold text-slate-300 uppercase tracking-widest">Build v26.06.2023</p>
               </footer>
            </motion.div>
          )}

          {activeTab === 'fees' && (() => {
            const currentMonthStr = new Date().toISOString().substring(0, 7);
            const currentYearStr = String(selectedYearNum);

            const feePaid = feeStats.totalPaid;
            const feeTotal = feeStats.totalPayable;
            const feeDue = feeStats.pendingFees;
            const feeDiscount = feeStats.totalDiscount;

            const paidPercentage = feeTotal > 0 ? Math.round((feePaid / feeTotal) * 100) : 0;
            const duePercentage = feeTotal > 0 ? Math.round((feeDue / feeTotal) * 100) : 0;
            const discountPercentage = feeTotal > 0 ? Math.round((feeDiscount / feeTotal) * 100) : 0;

            const monthNamesBn = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
            
            const allInstallments = Array.from({ length: 12 }, (_, i) => {
              const m = String(i + 1).padStart(2, '0');
              const monthStr = `${currentYearStr}-${m}`;
              
              const details = getFeeDetailsForMonth(monthStr);

              return {
                index: i + 1,
                month: monthStr,
                nameBn: monthNamesBn[i],
                status: details.status,
                amount: details.payable,
                paidAmount: details.paid,
                discount: details.discount,
                due: details.due,
                dueDate: `১০ ${monthNamesBn[i]} ${currentYearStr.replace(/[0-9]/g, d => '০১২৩৪৫৬৭৮৯'[parseInt(d)])}`
              };
            });

            // Summary stats for installments
            const paidInstallments = allInstallments.filter(inst => inst.status === 'paid').length;
            const dueInstallments = allInstallments.filter(inst => inst.status === 'unpaid' || inst.status === 'partial').length;
            const totalInstallments = 12;

            const formatMonth = (monthStr: string) => {
              if (!monthStr || !monthStr.includes('-')) return monthStr;
              const [y, m] = monthStr.split('-');
              const mIndex = parseInt(m, 10) - 1;
              if (mIndex >= 0 && mIndex < 12) {
                 return `${monthNamesBn[mIndex]} ${y.replace(/[0-9]/g, d => '০১২৩৪৫৬৭৮৯'[parseInt(d)])}`;
              }
              return monthStr;
            };

            const formatDay = (monthStr: string) => {
              if (!monthStr || !monthStr.includes('-')) return monthStr;
              const [y, m] = monthStr.split('-');
              const mIndex = parseInt(m, 10) - 1;
              if (mIndex >= 0 && mIndex < 12) {
                 return `১০ ${monthNamesBn[mIndex]} ${y.replace(/[0-9]/g, d => '০১২৩৪৫৬৭৮৯'[parseInt(d)])}`;
              }
              return monthStr;
            };

            return (
            <motion.div key="fees" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} className="space-y-6">
              
              {/* Header with active Academic Year indicator */}
              <div className="flex flex-wrap justify-between items-center gap-3">
                <h2 className="text-xl sm:text-2xl font-black text-slate-900 font-noto tracking-tight">ফি ও বকেয়া</h2>
                <div className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold font-noto tabular-nums ${
                  isArchivedAcademicYear
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}>
                  <Calendar size={14} className={isArchivedAcademicYear ? 'text-amber-600' : 'text-blue-600'} />
                  <span>{isArchivedAcademicYear ? `আর্কাইভ: ${selectedYearDisplayLabel}` : `শিক্ষাবর্ষ ${selectedYearDisplayLabel}`}</span>
                </div>
              </div>

              {/* 5 Stats Cards */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
                {/* Total Fees */}
                <div className="bg-emerald-50/60 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-emerald-200/60 flex flex-col justify-center text-left min-w-0 shadow-soft">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0"><Wallet size={15} /></div>
                    <span className="text-[11px] font-bold text-slate-700 font-noto truncate">প্রদেয় ফি</span>
                  </div>
                  <h3 className="text-lg sm:text-2xl font-black text-emerald-700 mb-0.5 tabular-nums truncate">৳{feeTotal.toLocaleString('bn-BD')}</h3>
                  <p className="text-[11px] font-medium text-slate-500 font-noto">এই শিক্ষাবর্ষে</p>
                </div>

                {/* Paid Amount */}
                <div className="bg-blue-50/60 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-blue-200/60 flex flex-col justify-center text-left min-w-0 shadow-soft">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-xl bg-blue-100 flex items-center justify-center text-blue-700 shrink-0"><WalletCards size={15} /></div>
                    <span className="text-[11px] font-bold text-slate-700 font-noto truncate">পরিশোধিত</span>
                  </div>
                  <h3 className="text-lg sm:text-2xl font-black text-blue-700 mb-0.5 tabular-nums truncate">৳{feePaid.toLocaleString('bn-BD')}</h3>
                  <p className="text-[11px] font-medium text-slate-500 font-noto tabular-nums">{paidPercentage}% পরিশোধিত</p>
                </div>

                {/* Discount Amount */}
                <div className="bg-amber-50/60 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-amber-200/60 flex flex-col justify-center text-left min-w-0 shadow-soft">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-100 flex items-center justify-center text-amber-700 shrink-0"><TrendingDown size={15} /></div>
                    <span className="text-[11px] font-bold text-slate-700 font-noto truncate">ছাড়</span>
                  </div>
                  <h3 className="text-lg sm:text-2xl font-black text-amber-700 mb-0.5 tabular-nums truncate">৳{feeDiscount.toLocaleString('bn-BD')}</h3>
                  <p className="text-[11px] font-medium text-slate-500 font-noto tabular-nums">{discountPercentage}% মোট ছাড়</p>
                </div>

                {/* Due Amount */}
                <div className="bg-orange-50/60 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-orange-200/60 flex flex-col justify-center text-left min-w-0 shadow-soft">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-xl bg-orange-100 flex items-center justify-center text-orange-700 shrink-0"><WalletCards size={15} /></div>
                    <span className="text-[11px] font-bold text-slate-700 font-noto truncate">বকেয়া</span>
                  </div>
                  <h3 className="text-lg sm:text-2xl font-black text-orange-600 mb-0.5 tabular-nums truncate">৳{feeDue.toLocaleString('bn-BD')}</h3>
                  <p className="text-[11px] font-medium text-slate-500 font-noto tabular-nums">{duePercentage}% বকেয়া</p>
                </div>

                {/* Total Installments */}
                <div className="bg-purple-50/60 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-purple-200/60 flex flex-col justify-center text-left min-w-0 shadow-soft col-span-2 md:col-span-1">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-100 flex items-center justify-center text-purple-700 shrink-0"><ReceiptText size={15} /></div>
                    <span className="text-[11px] font-bold text-slate-700 font-noto truncate">মোট মাস</span>
                  </div>
                  <h3 className="text-lg sm:text-2xl font-black text-purple-700 mb-0.5 tabular-nums">{totalInstallments}</h3>
                  <p className="text-[11px] font-medium text-slate-500 font-noto tabular-nums">{paidInstallments} পরিশোধ · {dueInstallments} বকেয়া</p>
                </div>
              </div>

              {/* Installment Details Section */}
              <div className="bg-white rounded-3xl border border-slate-200/75 shadow-soft p-4 sm:p-6 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4 sm:mb-5">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 bg-purple-50 rounded-xl flex items-center justify-center text-purple-600 border border-purple-100 shrink-0"><ReceiptText size={17} /></div>
                    <h3 className="font-black text-slate-900 text-base sm:text-lg font-noto">মাসভিত্তিক ফি বিবরণ</h3>
                  </div>
                  <span className="text-xs font-semibold text-slate-500 font-noto tabular-nums">
                    {selectedYearDisplayLabel}
                  </span>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 mt-2">
                  {allInstallments.map((inst, i) => {
                    const isPaid = inst.status === 'paid';
                    const isPartial = inst.status === 'partial';
                    const isNoFee = inst.status === 'no_fee';

                    const cardBgClass = isPaid 
                      ? 'bg-emerald-50/30 border-emerald-100/50 hover:shadow-emerald-500/5' 
                      : isPartial 
                        ? 'bg-amber-50/50 border-amber-100/50 hover:shadow-amber-500/5' 
                        : isNoFee
                          ? 'bg-slate-50/30 border-slate-100/50 opacity-60'
                          : 'bg-slate-50/50 border-slate-100';

                    const textClass = isPaid 
                      ? 'text-emerald-700' 
                      : isPartial 
                        ? 'text-amber-700' 
                        : 'text-slate-700';

                    const dotBgClass = isPaid 
                      ? 'bg-emerald-400' 
                      : isPartial 
                        ? 'bg-amber-400' 
                        : isNoFee
                          ? 'bg-slate-300'
                          : 'bg-orange-400';

                    const statusLabel = isPaid 
                      ? 'পরিশোধিত' 
                      : isPartial 
                        ? 'আংশিক পরিশোধ' 
                        : isNoFee
                          ? 'কোনো ফি নেই'
                          : 'বকেয়া';

                    return (
                      <div key={i} className={`p-4 rounded-3xl border transition-all flex flex-col gap-2.5 shadow-sm hover:-translate-y-0.5 hover:shadow-md ${cardBgClass}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-col min-w-0">
                            <div className="flex items-center flex-wrap gap-1 mb-1">
                              <span className={`text-xs font-black tracking-tight ${textClass}`}>{inst.nameBn}</span>
                              {inst.discount > 0 && (
                                <span className="text-[7px] font-black bg-amber-100 text-amber-700 px-1 py-0.5 rounded border border-amber-200">
                                  ছাড় ৳{inst.discount}
                                </span>
                              )}
                            </div>
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1">
                              <span className={`w-1.5 h-1.5 flex-shrink-0 rounded-full ${dotBgClass}`} />
                              {statusLabel}
                            </span>
                          </div>
                          
                          {isPaid ? (
                            <div className="inline-flex flex-shrink-0 items-center justify-center w-6 h-6 rounded-full border border-emerald-200 text-emerald-500 bg-emerald-50 shadow-sm">
                              <CheckCircle2 size={14} />
                            </div>
                          ) : isPartial ? (
                            <div className="inline-flex flex-shrink-0 items-center justify-center w-6 h-6 rounded-full border border-amber-200 text-amber-500 bg-amber-50 shadow-sm">
                              <Clock size={14} className="text-amber-500" />
                            </div>
                          ) : null}
                        </div>
                        
                        <div className={`flex flex-col p-3 rounded-2xl mt-1 ${
                          isPaid ? 'bg-emerald-500/5 border border-emerald-500/10' : 
                          isPartial ? 'bg-amber-500/5 border border-amber-500/10' : 
                          'bg-white border border-slate-200'
                        } transition-all`}>
                            <div className="flex flex-wrap justify-between items-center gap-1 mb-1">
                                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest hidden sm:block">পরিমাণ (৳)</p>
                                {isPaid ? (
                                    <span className="text-[8px] font-black text-emerald-600 bg-emerald-100/50 px-2 py-0.5 rounded-full">পরিশোধিত</span>
                                ) : isPartial ? (
                                    <span className="text-[8px] font-black text-amber-600 bg-amber-100/50 px-2 py-0.5 rounded-full">আংশিক</span>
                                ) : isNoFee ? (
                                    <span className="text-[8px] font-black text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">প্রযোজ্য নয়</span>
                                ) : (
                                    <span className="text-[8px] font-black text-orange-600 bg-orange-100/50 px-2 py-0.5 rounded-full">বকেয়া</span>
                                )}
                            </div>
                            <div className="flex flex-wrap justify-between items-center gap-2 mt-1">
                                <h3 className={`font-black text-base flex-shrink-0 ${
                                  isPaid ? 'text-emerald-700' : 
                                  isPartial ? 'text-amber-700' : 
                                  'text-slate-800'
                                }`}>
                                  ৳{isPaid ? inst.amount.toLocaleString('bn-BD') : inst.due.toLocaleString('bn-BD')}
                                </h3>
                                {!isPaid && !isNoFee && (
                                    <button className="px-3 py-1.5 bg-[#4F46E5]/10 text-[#4F46E5] hover:bg-[#4F46E5]/20 transition-colors text-[10px] font-bold rounded-lg whitespace-nowrap active:scale-95">
                                        পে
                                    </button>
                                )}
                            </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

              </div>

              {/* Transactions and Summary Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                
                {/* Recent Transactions */}
                <div className="bg-white rounded-[2rem] border border-slate-100 shadow-sm p-6">
                  <div className="flex items-center justify-between mb-6">
                    <h3 className="font-bold text-slate-900 text-lg">সাম্প্রতিক লেনদেন</h3>
                    <button className="text-purple-600 text-sm font-medium hover:underline">সব দেখুন</button>
                  </div>
                  
                  <div className="space-y-4">
                    {fees.length > 0 ? fees.slice(0, 3).map((fee, idx) => {
                      const feeAmount = fee.status === 'paid' ? (fee.amount_paid || fee.amount_due || 0) : (fee.amount_due || 0);
                      return (
                      <div key={idx} className="flex items-center justify-between pb-4 border-b border-slate-50 last:border-0 last:pb-0">
                        <div className="flex items-center gap-3 text-left">
                          <div className={`w-10 h-10 rounded-full flex items-center justify-center ${fee.status === 'paid' ? 'bg-emerald-50 text-emerald-600' : 'bg-orange-50 text-orange-500'}`}>
                             {fee.status === 'paid' ? <CheckCircle2 size={16} /> : <FileText size={16} />}
                          </div>
                          <div>
                            <h4 className="text-sm font-bold text-slate-900">
                                {(() => {
                                    // Try to identify specific fee name if it's stored in the fee record description or category
                                    // Or match based on context. 
                                    const feeRec: any = fee;
                                    if (feeRec.fee_name) return feeRec.fee_name;
                                    if (feeRec.category && feeRec.category !== 'Fee' && feeRec.category !== 'ফি') return feeRec.category;

                                    const monthStr = fee.month;
                                    if (!monthStr) return fee.status === 'paid' ? 'পেমেন্ট গৃহীত' : 'বকেয়া যুক্ত';
                                    
                                    const activeStructures = feeStructures.filter(s => {
                                        const setting = studentFeeSettings.find(set => set.fee_structure_id === s.id);
                                        const isEnabled = setting ? setting.is_enabled : true;
                                        
                                        // Check if this month matches the start/end dates of the structure
                                        const isMonthExpired = s.due_date && monthStr > s.due_date.slice(0, 7);
                                        const isMonthNotStarted = s.start_date && monthStr < s.start_date.slice(0, 7);
                                        const isBeforeYearStart = academicYearStart && monthStr < academicYearStart.slice(0, 7);
                                        
                                        return isEnabled && !isMonthExpired && !isMonthNotStarted && !isBeforeYearStart;
                                    });
                                    
                                    if (activeStructures.length > 0) {
                                        // If we have specific payment data, try to match by amount
                                        const totalAmt = (Number(fee.amount_paid) || 0) + (Number(fee.discount) || 0);
                                        const matchingByAmount = activeStructures.filter(s => {
                                            const setting = studentFeeSettings.find(set => set.fee_structure_id === s.id);
                                            const amount = setting?.custom_amount !== undefined && setting?.custom_amount !== null ? Number(setting.custom_amount) : Number(s.amount);
                                            return amount === totalAmt;
                                        });

                                        if (matchingByAmount.length > 0) {
                                            return matchingByAmount.map(s => s.fee_name).join(', ');
                                        }

                                        return activeStructures.map(s => s.fee_name).join(', ');
                                    }
                                    
                                    return fee.status === 'paid' ? 'পেমেন্ট গৃহীত' : 'বকেয়া যুক্ত';
                                })()}
                            </h4>
                            <p className="text-xs text-slate-500 font-medium">
                              {formatMonth(fee.month)}
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className="text-xs text-slate-500 font-medium mb-1">{formatDay(fee.month)}</p>
                          <p className={`text-sm font-bold ${fee.status === 'paid' ? 'text-emerald-600' : 'text-orange-500'}`}>
                             {fee.status === 'paid' ? '+' : '-'}৳{feeAmount.toLocaleString('bn-BD')}
                          </p>
                        </div>
                      </div>
                    )}) : (
                      <div className="text-center italic text-slate-400 text-sm py-4">কোনো লেনদেন নেই</div>
                    )}
                  </div>
                </div>

                {/* Fee Summary */}
                <div className="bg-white rounded-[2rem] border border-slate-100 shadow-sm p-6 flex flex-col">
                  <h3 className="font-bold text-slate-900 text-lg mb-6 text-left">ফি সারাংশ</h3>
                  
                  <div className="flex-grow flex flex-col items-center justify-center relative -mt-4">
                    <div className="relative w-40 h-40">
                      <svg viewBox="0 0 100 100" className="w-full h-full transform -rotate-90">
                        <circle cx="50" cy="50" r="40" stroke="#f1f5f9" strokeWidth="12" fill="transparent" />
                        {feeTotal > 0 && (
                          <>
                            <circle cx="50" cy="50" r="40" stroke="#10b981" strokeWidth="12" fill="transparent" 
                                    strokeDasharray={`${(feePaid/feeTotal)*251} 251`} strokeLinecap="round" />
                            <circle cx="50" cy="50" r="40" stroke="#f97316" strokeWidth="12" fill="transparent" 
                                    strokeDasharray={`${(feeDue/feeTotal)*251} 251`} strokeDashoffset={-((feePaid/feeTotal)*251)} strokeLinecap="round" />
                          </>
                        )}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-lg font-black text-slate-900 border-b border-slate-200 pb-1 mb-1 shadow-sm px-2">৳{feePaid.toLocaleString('bn-BD')}</span>
                        <span className="text-[10px] font-bold text-slate-500">পরিশোধিত</span>
                      </div>
                    </div>

                    <div className="w-full space-y-3 mt-6">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                          <span className="text-sm text-slate-600 font-medium">পরিশোধিত</span>
                        </div>
                        <span className="text-sm font-medium text-slate-600 font-noto">৳{feePaid.toLocaleString('bn-BD')} ({paidPercentage}%)</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-orange-500"></div>
                          <span className="text-sm text-slate-600 font-medium">বকেয়া</span>
                        </div>
                        <span className="text-sm font-medium text-slate-600 font-noto">৳{feeDue.toLocaleString('bn-BD')} ({duePercentage}%)</span>
                      </div>
                    </div>
                  </div>
                </div>

              </div>

              {/* Support Banner */}
              <div className="bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-100 rounded-[2rem] p-6 flex flex-col md:flex-row items-center justify-between gap-6 shadow-sm">
                <div className="flex items-center gap-4 text-left">
                  <div className="w-14 h-14 bg-white rounded-2xl flex items-center justify-center text-purple-600 shadow-sm border border-purple-100">
                    <Wallet size={24} />
                  </div>
                  <div>
                    <h4 className="text-base font-bold text-slate-900 mb-1">পেমেন্ট নিয়ে সাহায্য প্রয়োজন?</h4>
                    <p className="text-sm text-slate-600">পেমেন্ট সংক্রান্ত যেকোনো তথ্যের জন্য সরাসরি অফিসে যোগাযোগ করুন।</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 w-full md:w-auto">
                  <a 
                    href={madrasah?.phone ? `tel:${madrasah.phone}` : '#'} 
                    className="flex-1 md:flex-none flex flex-col items-center justify-center bg-white text-purple-600 border border-purple-200 px-4 py-2 rounded-xl font-bold text-sm hover:bg-purple-50 transition-colors shadow-sm cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <PhoneCall size={16} /> অফিসে যোগাযোগ
                    </span>
                    {madrasah?.phone && (
                      <span className="text-[10px] text-slate-400 font-mono font-medium tracking-wide mt-0.5">{madrasah.phone}</span>
                    )}
                  </a>
                </div>
              </div>

            </motion.div>
            );
          })()}

          {activeTab === 'notices' && (
            <motion.div key="notices" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} className="space-y-6 pb-20">
              <div className="flex flex-col gap-6">
                <div className="text-center sm:text-left">
                  <h2 className="text-2xl font-black text-slate-900 font-noto tracking-tight">তথ্য ও যোগাযোগ</h2>
                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1 font-noto">{(madrasah?.institution_type === 'school' || madrasah?.institution_type === 'kindergarten' || madrasah?.institution_type === 'choching') ? 'প্রতিষ্ঠানের' : 'মাদরাসার'} সকল আপডেট এখানে পাবেন</p>
                </div>
                
                <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar bg-slate-100/80 p-1.5 rounded-2xl gap-1.5 border border-slate-200/70 w-full sm:w-auto sm:self-start">
                  {[
                    { id: 'notice', label: 'নোটিশ', icon: Bell },
                    { id: 'diary', label: 'ডায়েরি', icon: BookOpen },
                    ...(showHifzDiary ? [{ id: 'hifz', label: 'হিফজ ও সবক', icon: BookOpen }] : []),
                    { id: 'syllabus', label: 'সিলেবাস', icon: FileText },
                    { id: 'suggestion', label: 'সাজেশন', icon: BookOpen },
                    { id: 'routine', label: 'রুটিন', icon: Calendar }
                  ].map(tab => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveNoticeTab(tab.id as any)}
                      className={`shrink-0 flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-xl text-xs font-bold font-noto transition-colors active:scale-95 whitespace-nowrap cursor-pointer ${
                        activeNoticeTab === tab.id 
                          ? 'bg-white text-blue-700 shadow-xs border border-blue-100' 
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                      }`}
                    >
                      <tab.icon size={15} />
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {activeNoticeTab === 'hifz' ? (() => {
                const availableDepts = Array.from(new Set(hifzRecords.map((r) => r.department).filter(Boolean)));
                const filteredHifz =
                  hifzDeptFilter === 'all'
                    ? hifzRecords
                    : hifzRecords.filter((r) => r.department === hifzDeptFilter);
                const todayStr = new Date().toISOString().split('T')[0];
                const yObj = new Date();
                yObj.setDate(yObj.getDate() - 1);
                const yesterdayStr = yObj.toISOString().split('T')[0];

                const getGradeClass = (grade?: HifzRecord['grade']) => {
                  switch (grade) {
                    case 'mumtaz':
                      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    case 'jayyid_jiddan':
                      return 'bg-blue-50 text-blue-700 border-blue-200';
                    case 'jayyid':
                      return 'bg-amber-50 text-amber-700 border-amber-200';
                    case 'iada':
                      return 'bg-rose-50 text-rose-700 border-rose-200';
                    default:
                      return 'bg-slate-100 text-slate-600 border-slate-200';
                  }
                };

                return (
                  <div className="space-y-5 font-noto text-left">
                    {/* Summary KPI Cards */}
                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                      <div className="bg-white border border-slate-100 rounded-3xl p-3.5 sm:p-4 shadow-soft text-center">
                        <p className="text-[10px] font-bold text-slate-400">চলমান পারা</p>
                        <p className="text-base sm:text-xl font-black text-blue-600 mt-0.5 tabular-nums">
                          {hifzParaProgress.currentPara != null
                            ? `পারা ${toBanglaNum(hifzParaProgress.currentPara)}`
                            : '—'}
                        </p>
                        <p className="text-[10px] font-bold text-slate-400 mt-0.5">
                          {hifzParaProgress.currentParaPage > 0
                            ? `পৃষ্ঠা ${toBanglaNum(hifzParaProgress.currentParaPage)}`
                            : 'সর্বশেষ অবস্থা'}
                        </p>
                      </div>

                      <div className="bg-white border border-slate-100 rounded-3xl p-3.5 sm:p-4 shadow-soft text-center">
                        <p className="text-[10px] font-bold text-slate-400">সম্পন্ন পারা</p>
                        <p className="text-base sm:text-xl font-black text-emerald-600 mt-0.5 tabular-nums">
                          {toBanglaNum(hifzParaProgress.completedParasCount)} / ৩০
                        </p>
                        <p className="text-[10px] font-bold text-slate-400 mt-0.5">৩০ পারা লক্ষ্য</p>
                      </div>

                      <div className="bg-white border border-slate-100 rounded-3xl p-3.5 sm:p-4 shadow-soft text-center">
                        <p className="text-[10px] font-bold text-slate-400">মোট সবক</p>
                        <p className="text-base sm:text-xl font-black text-slate-900 mt-0.5 tabular-nums">
                          {toBanglaNum(hifzRecords.length)} দিন
                        </p>
                        <p className="text-[10px] font-bold text-emerald-600 mt-0.5 truncate">
                          {hifzParaProgress.latestRecord?.grade
                            ? GRADE_LABELS[hifzParaProgress.latestRecord.grade]?.bn || ''
                            : 'ডায়েরি লগ'}
                        </p>
                      </div>
                    </div>

                    {/* 30-Para Visual Progress Grid */}
                    {(hifzRecords.some((r) => r.para_no != null) || hifzParaProgress.completedParasCount > 0) && (
                      <div className="bg-white border border-slate-100 rounded-[2rem] p-4 sm:p-5 shadow-soft space-y-3">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                            <BookOpen size={16} className="text-emerald-600" />
                            ৩০ পারা হিফজ অগ্রগতি
                          </h3>
                          <div className="flex items-center gap-3 text-[10px] font-bold text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> সম্পন্ন
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <span className="w-2.5 h-2.5 rounded-full bg-blue-600" /> চলমান
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <span className="w-2.5 h-2.5 rounded-full bg-slate-200" /> বাকি
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-6 sm:grid-cols-10 gap-1.5 sm:gap-2">
                          {hifzParaProgress.paras.map((p) => (
                            <div
                              key={p.paraNo}
                              className={`h-10 rounded-xl border flex flex-col items-center justify-center text-xs font-black tabular-nums transition-all ${
                                p.status === 'completed'
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : p.status === 'current'
                                  ? 'bg-blue-600 border-blue-600 text-white shadow-sm shadow-blue-600/20'
                                  : 'bg-slate-50 border-slate-100 text-slate-400'
                              }`}
                            >
                              <span>{toBanglaNum(p.paraNo)}</span>
                              {p.status === 'completed' ? (
                                <Check size={10} className="text-emerald-600 leading-none" />
                              ) : p.status === 'current' && p.maxPage > 0 ? (
                                <span className="text-[8px] font-bold text-blue-100 leading-none">
                                  পৃঃ {toBanglaNum(p.maxPage)}
                                </span>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Optional Department Filter Pills */}
                    {availableDepts.length > 1 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                        {[
                          { id: 'all', label: 'সবগুলো' },
                          { id: 'hifz', label: 'হিফজ' },
                          { id: 'nazera', label: 'নাজেরা' },
                          { id: 'qaida', label: 'কায়দা' },
                        ]
                          .filter((d) => d.id === 'all' || availableDepts.includes(d.id as any))
                          .map((d) => (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => setHifzDeptFilter(d.id as any)}
                              className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer shrink-0 ${
                                hifzDeptFilter === d.id
                                  ? 'bg-emerald-600 text-white shadow-sm'
                                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              {d.label}
                            </button>
                          ))}
                      </div>
                    )}

                    {/* Daily Sabaq Timeline */}
                    {filteredHifz.length === 0 ? (
                      <div className="bg-white/60 border border-dashed border-slate-200 p-12 rounded-[2.5rem] text-center space-y-3">
                        <div className="w-16 h-16 bg-emerald-50 rounded-full flex items-center justify-center mx-auto border border-emerald-100">
                          <BookOpen size={30} className="text-emerald-400" />
                        </div>
                        <p className="text-sm font-black text-slate-700">এখনও কোনো সবক রেকর্ড পাওয়া যায়নি</p>
                        <p className="text-xs font-bold text-slate-400">
                          উস্তাদ দৈনিক সবক এন্ট্রি করলে সাথে সাথে এখানে ও নোটিফিকেশনে দেখা যাবে।
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {filteredHifz.map((rec) => {
                          const isToday = rec.record_date === todayStr;
                          const isYesterday = rec.record_date === yesterdayStr;
                          let formattedDate = toBanglaNum(rec.record_date);
                          try {
                            const dObj = new Date(rec.record_date + 'T00:00:00');
                            if (!isNaN(dObj.getTime())) {
                              formattedDate = dObj.toLocaleDateString('bn-BD', {
                                day: 'numeric',
                                month: 'long',
                                year: 'numeric',
                              });
                            }
                          } catch {}

                          const lokma = Number(rec.mistakes_lokma || 0);
                          const tajweed = Number(rec.mistakes_tajweed || 0);

                          return (
                            <div
                              key={rec.id}
                              className="bg-white border border-slate-100 rounded-3xl p-4 sm:p-5 shadow-soft space-y-3"
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs sm:text-sm font-black text-slate-900">
                                    {formattedDate}
                                  </span>
                                  {isToday && (
                                    <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white text-[9px] font-black">
                                      আজ
                                    </span>
                                  )}
                                  {isYesterday && (
                                    <span className="px-2 py-0.5 rounded-lg bg-slate-200 text-slate-700 text-[9px] font-black">
                                      গতকাল
                                    </span>
                                  )}
                                  <span className="px-2 py-0.5 rounded-lg bg-teal-50 text-teal-700 border border-teal-100 text-[10px] font-black">
                                    {DEPT_LABELS[rec.department]?.bn || 'হিফজ'}
                                  </span>
                                </div>
                                {rec.grade && (
                                  <span className={`px-2.5 py-1 rounded-xl border text-[10px] font-black ${getGradeClass(rec.grade)}`}>
                                    {GRADE_LABELS[rec.grade]?.bn || rec.grade}
                                  </span>
                                )}
                              </div>

                              {(() => {
                                const sabaqDisplay = formatSabaqSummary(rec, true, { includeLines: true });
                                const amukhtaDisplay = formatAmukhtaDisplay(rec.amukhta_para, rec.amukhta_amount, true);
                                return (
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                    <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                                      <p className="text-[10px] font-bold text-slate-400">সবক (নতুন)</p>
                                      <p className="text-xs font-black text-slate-900 mt-0.5">
                                        {sabaqDisplay.mainSummary || '—'}
                                      </p>
                                      {sabaqDisplay.cleanSurahName && (
                                        <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                                          সূরা: {sabaqDisplay.cleanSurahName}
                                        </p>
                                      )}
                                    </div>

                                    <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                                      <p className="text-[10px] font-bold text-slate-400">সবকী (সাত সবক)</p>
                                      <p className="text-xs font-black text-slate-800 mt-0.5">
                                        {rec.sabqi_status ? (SABQI_LABELS[rec.sabqi_status]?.bn || rec.sabqi_status) : '—'}
                                        {rec.sabqi_pages != null && rec.sabqi_pages > 0
                                          ? ` · ${toBanglaNum(rec.sabqi_pages)} পৃষ্ঠা`
                                          : ''}
                                      </p>
                                    </div>

                                    <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                                      <p className="text-[10px] font-bold text-slate-400">আমুখতা (দোহরানি)</p>
                                      <p className="text-xs font-black text-slate-800 mt-0.5">
                                        {amukhtaDisplay || '—'}
                                      </p>
                                    </div>
                                  </div>
                                );
                              })()}

                              {(rec.tilawat_status === 'done' || rec.tilawat_status === 'partial' || rec.sabina_completed === true || lokma > 0 || tajweed > 0) && (
                                <div className="flex items-center gap-2 flex-wrap">
                                  {rec.tilawat_status === 'done' && (
                                    <span className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black">
                                      দৈনিক তেলাওয়াত: {rec.tilawat_amount ? toBanglaNum(rec.tilawat_amount) : TILAWAT_LABELS.done.bn}
                                    </span>
                                  )}
                                  {rec.tilawat_status === 'partial' && (
                                    <span className="px-2.5 py-1 rounded-xl bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-black">
                                      দৈনিক তেলাওয়াত: {rec.tilawat_amount ? toBanglaNum(rec.tilawat_amount) : TILAWAT_LABELS.partial.bn}
                                    </span>
                                  )}
                                  {rec.sabina_completed === true && (
                                    <span className="px-2.5 py-1 rounded-xl bg-amber-50 text-amber-800 border border-amber-300 text-[10px] font-black">
                                      🌟 সাপ্তাহিক সবিনা: {rec.sabina_paras ? toBanglaNum(rec.sabina_paras) : 'সম্পন্ন'}
                                      {rec.sabina_grade && GRADE_LABELS[rec.sabina_grade]
                                        ? ` (${GRADE_LABELS[rec.sabina_grade].bn})`
                                        : ''}
                                    </span>
                                  )}
                                  {lokma > 0 && (
                                    <span className="px-2.5 py-1 rounded-xl bg-rose-50 text-rose-700 border border-rose-100 text-[10px] font-black">
                                      লোকমা: {toBanglaNum(lokma)} টি
                                    </span>
                                  )}
                                  {tajweed > 0 && (
                                    <span className="px-2.5 py-1 rounded-xl bg-amber-50 text-amber-700 border border-amber-100 text-[10px] font-black">
                                      তাজভীদ: {toBanglaNum(tajweed)} টি
                                    </span>
                                  )}
                                </div>
                              )}

                              {rec.remarks && (
                                <div className="px-3.5 py-2.5 rounded-2xl bg-amber-50/70 border border-amber-100 text-xs font-bold text-amber-900">
                                  উস্তাদের মন্তব্য: {rec.remarks}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })() : activeNoticeTab === 'routine' ? (() => {
                const studentClassName = (student?.classes?.class_name || student?.class_name || student?.class || '').trim().toLowerCase();
                const studentClassId = String(student?.class_id || student?.classes?.id || '').trim().toLowerCase();

                const isClassMatch = (targetClass: string | null | undefined): boolean => {
                  if (!targetClass) return true;
                  const norm = targetClass.trim().toLowerCase();
                  if (
                    norm === 'all' || 
                    norm === 'all classes' || 
                    norm === 'all_classes' || 
                    norm === 'সকল' || 
                    norm === 'সকল শ্রেণী' || 
                    norm === 'সকল শ্রেণি' || 
                    norm === 'সকলের জন্য' || 
                    norm === 'সব' || 
                    norm === 'সব শ্রেণি' || 
                    norm === 'সব শ্রেণী' ||
                    norm === 'all parents' ||
                    norm === 'all students'
                  ) {
                    return true;
                  }

                  if (!studentClassName && !studentClassId) return false;
                  if (studentClassName && norm === studentClassName) return true;
                  if (studentClassId && norm === studentClassId) return true;

                  const cleanNorm = norm.replace(/[\s_-]+/g, '');
                  const cleanSName = studentClassName.replace(/[\s_-]+/g, '');
                  if (cleanNorm && cleanSName && (cleanNorm === cleanSName || cleanNorm.includes(cleanSName) || cleanSName.includes(cleanNorm))) return true;

                  return false;
                };

                const classMessageRoutines = notices.filter(n => {
                  let parsed: any = {};
                  try {
                    parsed = typeof n.message === 'string' ? JSON.parse(n.message) : (n.message || {});
                  } catch { parsed = {}; }
                  if (parsed?.status === 'draft') return false;
                  const lowerMsgClass = (n.class_name || '').trim().toLowerCase();
                  const isRoutine = 
                    lowerMsgClass.startsWith('app_routine_') || 
                    lowerMsgClass === 'app_routine' || 
                    Array.isArray(parsed?.rows) || 
                    (n.title && (n.title.toLowerCase().includes('routine') || n.title.includes('রুটিন')));
                  if (!isRoutine) return false;
                  const target = lowerMsgClass.replace(/^app_routine_/i, '').trim() || parsed?.classGroup || n.class_name;
                  return isClassMatch(target);
                });

                const totalRoutinesCount = publishedClassRoutines.length + classMessageRoutines.length;

                if (totalRoutinesCount === 0) {
                  return (
                    <div className="bg-white/50 border border-dashed border-slate-200 p-12 rounded-[3rem] text-center space-y-4">
                      <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto border border-slate-100">
                        <Calendar size={40} className="text-slate-300" />
                      </div>
                      <div>
                        <p className="text-base font-black text-slate-700 font-noto">কোনো রুটিন প্রকাশিত হয়নি</p>
                        <p className="text-xs text-slate-400 font-medium font-noto mt-1">আপনার শ্রেণির জন্য ক্লাস বা পরীক্ষার রুটিন পাবলিশ করা হলে এখানে দেখতে পাবেন।</p>
                      </div>
                    </div>
                  );
                }

                return (
                  <div className="space-y-6">
                    {/* 1. Exam Routines from Result Engine */}
                    {publishedClassRoutines.map((routine, rIdx) => (
                      <motion.div
                        key={routine.id || `exam-rt-${rIdx}`}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: rIdx * 0.08 }}
                        className="bg-white border border-slate-100 rounded-[2.5rem] p-5 sm:p-7 shadow-premium relative overflow-hidden group hover:border-blue-200 transition-all duration-300"
                      >
                        {/* Header */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-100">
                          <div>
                            <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                              <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                                {student?.classes?.class_name || 'নিজ শ্রেণি'} • পরীক্ষার রুটিন
                              </span>
                              {routine.createdAt && (
                                <span className="text-[10px] text-slate-400 font-bold font-noto">
                                  প্রকাশ: {new Date(routine.createdAt).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short', year: 'numeric' })}
                                </span>
                              )}
                            </div>
                            <h3 className="text-lg sm:text-xl font-black text-slate-900 font-noto tracking-tight">
                              {routine.name}
                            </h3>
                          </div>
                          
                          {/* Shifts time */}
                          <div className="flex flex-wrap items-center gap-2">
                            {(routine.routineMorningTime || routine.routineMorningStart) && (
                              <div className="flex items-center gap-1.5 bg-blue-50/70 border border-blue-100 px-3 py-1.5 rounded-xl text-blue-700">
                                <Clock size={12} className="text-blue-500" />
                                <span className="text-[10px] font-black font-noto">
                                  সকাল: {routine.routineMorningTime || `${routine.routineMorningStart} - ${routine.routineMorningEnd}`}
                                </span>
                              </div>
                            )}
                            {routine.hasAfternoon && (routine.routineAfternoonTime || routine.routineAfternoonStart) && (
                              <div className="flex items-center gap-1.5 bg-purple-50/70 border border-purple-100 px-3 py-1.5 rounded-xl text-purple-700">
                                <Clock size={12} className="text-purple-500" />
                                <span className="text-[10px] font-black font-noto">
                                  বিকাল: {routine.routineAfternoonTime || `${routine.routineAfternoonStart} - ${routine.routineAfternoonEnd}`}
                                </span>
                              </div>
                            )}
                            {routine.hasEvening && (routine.routineEveningTime || routine.routineEveningStart) && (
                              <div className="flex items-center gap-1.5 bg-amber-50/70 border border-amber-100 px-3 py-1.5 rounded-xl text-amber-700">
                                <Clock size={12} className="text-amber-500" />
                                <span className="text-[10px] font-black font-noto">
                                  {routine.eveningLabel || 'সন্ধ্যা'}: {routine.routineEveningTime || `${routine.routineEveningStart} - ${routine.routineEveningEnd}`}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Routine Table */}
                        <div className="mt-5 overflow-hidden rounded-2xl border border-slate-100">
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse min-w-[480px]">
                              <thead>
                                <tr className="bg-slate-50/80 border-b border-slate-100 text-slate-500 text-[10px] font-black uppercase tracking-wider font-noto">
                                  <th className="py-3 px-4 w-[160px]">তারিখ ও বার</th>
                                  <th className="py-3 px-4">সকালের পরীক্ষা</th>
                                  {routine.hasAfternoon && (
                                    <th className="py-3 px-4">বিকালের পরীক্ষা</th>
                                  )}
                                  {routine.hasEvening && (
                                    <th className="py-3 px-4">{routine.eveningLabel ? `${routine.eveningLabel} শিফট` : '৩য় শিফটের পরীক্ষা'}</th>
                                  )}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-50 font-noto">
                                {routine.days.map((d: any, dIdx: number) => (
                                  <tr key={d.id || dIdx} className="hover:bg-slate-50/50 transition-colors">
                                    <td className="py-3.5 px-4 align-top">
                                      <p className="text-xs font-black text-slate-800">{d.date}</p>
                                      <p className="text-[10px] font-bold text-slate-400 mt-0.5">{d.day}</p>
                                    </td>
                                    <td className="py-3.5 px-4 align-top">
                                      {d.morningSubject && d.morningSubject !== '—' ? (
                                        <div className="space-y-1">
                                          <span className="inline-block text-xs font-black text-blue-900 bg-blue-50/80 px-2.5 py-1 rounded-lg border border-blue-100">
                                            {d.morningSubject}
                                          </span>
                                          {(d.morningTime || d.morningRoom) && (
                                            <div className="flex items-center gap-2 text-[10px] text-slate-400 font-bold">
                                              {d.morningTime && <span>সময়: {d.morningTime}</span>}
                                              {d.morningRoom && <span>• কক্ষ: {d.morningRoom}</span>}
                                            </div>
                                          )}
                                        </div>
                                      ) : (
                                        <span className="text-xs text-slate-300 font-bold">—</span>
                                      )}
                                    </td>
                                    {routine.hasAfternoon && (
                                      <td className="py-3.5 px-4 align-top">
                                        {d.afternoonSubject && d.afternoonSubject !== '—' ? (
                                          <div className="space-y-1">
                                            <span className="inline-block text-xs font-black text-purple-900 bg-purple-50/80 px-2.5 py-1 rounded-lg border border-purple-100">
                                              {d.afternoonSubject}
                                            </span>
                                            {(d.afternoonTime || d.afternoonRoom) && (
                                              <div className="flex items-center gap-2 text-[10px] text-slate-400 font-bold">
                                                {d.afternoonTime && <span>সময়: {d.afternoonTime}</span>}
                                                {d.afternoonRoom && <span>• কক্ষ: {d.afternoonRoom}</span>}
                                              </div>
                                            )}
                                          </div>
                                        ) : (
                                          <span className="text-xs text-slate-300 font-bold">—</span>
                                        )}
                                      </td>
                                    )}
                                    {routine.hasEvening && (
                                      <td className="py-3.5 px-4 align-top">
                                        {d.eveningSubject && d.eveningSubject !== '—' ? (
                                          <div className="space-y-1">
                                            <span className="inline-block text-xs font-black text-amber-900 bg-amber-50/80 px-2.5 py-1 rounded-lg border border-amber-100">
                                              {d.eveningSubject}
                                            </span>
                                            {(d.eveningTime || d.eveningRoom) && (
                                              <div className="flex items-center gap-2 text-[10px] text-slate-400 font-bold">
                                                {d.eveningTime && <span>সময়: {d.eveningTime}</span>}
                                                {d.eveningRoom && <span>• কক্ষ: {d.eveningRoom}</span>}
                                              </div>
                                            )}
                                          </div>
                                        ) : (
                                          <span className="text-xs text-slate-300 font-bold">—</span>
                                        )}
                                      </td>
                                    )}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        {/* Instructions */}
                        {routine.routineInstructions && routine.routineInstructions.length > 0 && (
                          <div className="mt-5 p-4 rounded-2xl bg-amber-50/50 border border-amber-100/60 font-noto">
                            <div className="flex items-center gap-2 mb-2 text-amber-800 text-xs font-black">
                              <Info size={14} className="text-amber-600" />
                              <span>পরীক্ষার্থীদের জন্য বিশেষ নির্দেশনাবলী:</span>
                            </div>
                            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-amber-900/80 font-bold">
                              {routine.routineInstructions.map((inst: string, iIdx: number) => (
                                <li key={iIdx} className="flex items-start gap-1.5">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
                                  <span>{inst}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Principal info */}
                        {routine.routinePrincipalName && (
                          <div className="mt-4 flex justify-end">
                            <div className="text-right">
                              <p className="text-xs font-black text-slate-700 font-noto">{routine.routinePrincipalName}</p>
                              <p className="text-[10px] font-bold text-slate-400 font-noto">কর্তৃপক্ষ / প্রতিষ্ঠান প্রধান</p>
                            </div>
                          </div>
                        )}
                      </motion.div>
                    ))}

                    {/* 2. Class Routines from Messages / Admin Communication Panel */}
                    {classMessageRoutines.map((msg, mIdx) => {
                      let parsed: any = {};
                      try {
                        parsed = typeof msg.message === 'string' ? JSON.parse(msg.message) : (msg.message || {});
                      } catch { parsed = {}; }

                      const rows: any[] = Array.isArray(parsed.rows) ? parsed.rows : [];
                      const targetClassDisplay = msg.class_name?.replace(/^APP_ROUTINE_/i, '').trim() || student?.classes?.class_name || 'ক্লাস রুটিন';

                      return (
                        <motion.div
                          key={msg.id || `msg-rt-${mIdx}`}
                          initial={{ opacity: 0, y: 20 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: mIdx * 0.08 }}
                          className="bg-white border border-slate-100 rounded-[2.5rem] p-5 sm:p-7 shadow-premium relative overflow-hidden group hover:border-emerald-200 transition-all duration-300"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-100">
                            <div>
                              <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                                <span className="bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                                  {targetClassDisplay} • নিয়মিত ক্লাস রুটিন
                                </span>
                                {parsed.effectiveDate && (
                                  <span className="text-[10px] text-slate-500 font-bold font-noto bg-slate-100 px-2.5 py-0.5 rounded-full">
                                    কার্যকরী তারিখ: {parsed.effectiveDate}
                                  </span>
                                )}
                              </div>
                              <h3 className="text-lg sm:text-xl font-black text-slate-900 font-noto tracking-tight">
                                {msg.title || `${targetClassDisplay} এর ক্লাস রুটিন`}
                              </h3>
                            </div>
                          </div>

                          {/* Routine Table */}
                          {rows.length > 0 && (
                            <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200/80">
                              <div className="overflow-x-auto">
                                <table className="w-full text-center border-collapse min-w-[540px] text-xs font-noto">
                                  <thead>
                                    <tr className="bg-slate-100/80 text-slate-700 text-[11px] font-black uppercase tracking-wider border-b border-slate-200">
                                      <th className="py-3 px-3 w-[120px] border-r border-slate-200">সময় / ঘণ্টা</th>
                                      <th className="py-3 px-2 border-r border-slate-200">রবিবার</th>
                                      <th className="py-3 px-2 border-r border-slate-200">সোমবার</th>
                                      <th className="py-3 px-2 border-r border-slate-200">মঙ্গলবার</th>
                                      <th className="py-3 px-2 border-r border-slate-200">বুধবার</th>
                                      <th className="py-3 px-2">বৃহস্পতিবার</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-200 text-slate-800 font-medium">
                                    {rows.map((row, rk) => (
                                      row.isBreak ? (
                                        <tr key={row.id || rk} className="bg-amber-50/60 font-bold text-amber-800">
                                          <td colSpan={6} className="py-2.5 px-3 text-center">
                                            {row.label || 'বিরতি / Break'} {row.time ? `(${row.time})` : ''}
                                          </td>
                                        </tr>
                                      ) : (
                                        <tr key={row.id || rk} className="hover:bg-slate-50/70 transition-colors">
                                          <td className="py-2.5 px-3 font-bold text-slate-900 bg-slate-50/50 border-r border-slate-200">
                                            {row.time || '-'}
                                          </td>
                                          <td className="py-2.5 px-2 border-r border-slate-200">{row.Sunday || '-'}</td>
                                          <td className="py-2.5 px-2 border-r border-slate-200">{row.Monday || '-'}</td>
                                          <td className="py-2.5 px-2 border-r border-slate-200">{row.Tuesday || '-'}</td>
                                          <td className="py-2.5 px-2 border-r border-slate-200">{row.Wednesday || '-'}</td>
                                          <td className="py-2.5 px-2">{row.Thursday || '-'}</td>
                                        </tr>
                                      )
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}

                          {parsed.note && (
                            <div className="mt-4 p-3.5 bg-amber-50/60 rounded-2xl border border-amber-100 text-amber-900 text-xs font-noto">
                              <span className="font-bold">নোট: </span>{parsed.note}
                            </div>
                          )}
                        </motion.div>
                      );
                    })}
                  </div>
                );
              })() : (() => {
                const studentClassName = (student?.classes?.class_name || student?.class_name || student?.class || '').trim().toLowerCase();
                const studentClassId = String(student?.class_id || student?.classes?.id || '').trim().toLowerCase();

                const isClassMatch = (targetClass: string | null | undefined): boolean => {
                  if (!targetClass) return true;
                  const norm = targetClass.trim().toLowerCase();
                  if (
                    norm === 'all' || 
                    norm === 'all classes' || 
                    norm === 'all_classes' || 
                    norm === 'সকল' || 
                    norm === 'সকল শ্রেণী' || 
                    norm === 'সকল শ্রেণি' || 
                    norm === 'সকলের জন্য' || 
                    norm === 'সব' || 
                    norm === 'সব শ্রেণি' || 
                    norm === 'সব শ্রেণী' ||
                    norm === 'all parents' ||
                    norm === 'all students'
                  ) {
                    return true;
                  }

                  if (!studentClassName && !studentClassId) return false;
                  if (studentClassName && norm === studentClassName) return true;
                  if (studentClassId && norm === studentClassId) return true;

                  const cleanNorm = norm.replace(/[\s_-]+/g, '');
                  const cleanSName = studentClassName.replace(/[\s_-]+/g, '');
                  if (cleanNorm && cleanSName && (cleanNorm === cleanSName || cleanNorm.includes(cleanSName) || cleanSName.includes(cleanNorm))) return true;

                  return false;
                };

                const filtered = notices.filter(n => {
                  const rawCls = String(n.class_name || '').trim();
                  const rawTargetCls = String((n as any).target_class || '').trim();
                  if (
                    rawCls === '__PARENT_FEEDBACK__' ||
                    rawTargetCls === '__PARENT_FEEDBACK__' ||
                    rawCls === '__PUBLIC_PAYMENT__' ||
                    rawTargetCls === '__PUBLIC_PAYMENT__'
                  ) {
                    return false;
                  }
                  let parsed: any = {};
                  try {
                    if (typeof n.message === 'string') {
                      parsed = JSON.parse(n.message);
                    } else {
                      parsed = n.message || {};
                    }
                  } catch (e) {
                    parsed = { desc: n.message };
                  }

                  if (parsed?.type === 'parent_feedback' || parsed?.type === 'public_payment_notice') return false;
                  if (parsed?.status === 'draft') return false;

                  const msgClass = (n.class_name || '').trim();
                  const lowerMsgClass = msgClass.toLowerCase();
                  const targetClassGroup = (parsed?.classGroup || parsed?.target_class || parsed?.class || '').trim();

                  // Robust category isolation
                  const isRoutineItem = 
                    lowerMsgClass.startsWith('app_routine_') || 
                    lowerMsgClass === 'app_routine' || 
                    Array.isArray(parsed?.rows) ||
                    (n.title && (n.title.toLowerCase().includes('routine') || n.title.includes('রুটিন')));

                  const isSyllabusItem = 
                    !isRoutineItem && (
                      lowerMsgClass.startsWith('app_syllabus_') || 
                      lowerMsgClass === 'app_syllabus' ||
                      Boolean(parsed?.syllabus) ||
                      (n.title && (n.title.toLowerCase().includes('syllabus') || n.title.includes('সিলেবাস')))
                    );

                  const isSuggestionItem = 
                    !isRoutineItem && !isSyllabusItem && (
                      lowerMsgClass.startsWith('app_suggestion_') || 
                      lowerMsgClass === 'app_suggestion' ||
                      Boolean(parsed?.suggestion) ||
                      (n.title && (n.title.toLowerCase().includes('suggestion') || n.title.includes('সাজেশন')))
                    );

                  const isDiaryItem = 
                    !isRoutineItem && !isSyllabusItem && !isSuggestionItem && (
                      lowerMsgClass === 'app_diary' ||
                      parsed?.version === 'v2' ||
                      Boolean(parsed?.lesson) ||
                      Boolean(parsed?.homework) ||
                      Boolean(parsed?.activities) ||
                      Boolean(parsed?.period) ||
                      Boolean(parsed?.subject && (parsed?.details || parsed?.homework || parsed?.lesson)) ||
                      (Array.isArray(parsed?.subjects) && parsed.subjects.length > 0) ||
                      (n.title && (n.title.includes('ডায়েরি') || n.title.includes('ডায়রি') || n.title.toLowerCase().includes('diary')))
                    );

                  const isNoticeItem = !isRoutineItem && !isSyllabusItem && !isSuggestionItem && !isDiaryItem;

                  // 1. Notice Tab (Only General Notices, Holidays, PTMs, Events)
                  if (activeNoticeTab === 'notice') {
                    if (!isNoticeItem) return false;
                    const target = targetClassGroup || (lowerMsgClass === 'all' || lowerMsgClass === 'সকলের জন্য' ? 'all' : (lowerMsgClass.startsWith('app_') ? 'all' : msgClass));
                    return isClassMatch(target);
                  }

                  // 2. Diary Tab (Only Daily Diaries)
                  if (activeNoticeTab === 'diary') {
                    if (!isDiaryItem) return false;
                    const target = lowerMsgClass === 'app_diary' ? (targetClassGroup || 'all') : (targetClassGroup || msgClass);
                    return isClassMatch(target);
                  }

                  // 3. Syllabus Tab (Only Syllabus)
                  if (activeNoticeTab === 'syllabus') {
                    if (!isSyllabusItem) return false;
                    const target = msgClass.replace(/^APP_SYLLABUS_/i, '').trim() || targetClassGroup;
                    return isClassMatch(target);
                  }

                  // 4. Suggestion Tab (Only Suggestions)
                  if (activeNoticeTab === 'suggestion') {
                    if (!isSuggestionItem) return false;
                    const target = msgClass.replace(/^APP_SUGGESTION_/i, '').trim() || targetClassGroup;
                    return isClassMatch(target);
                  }

                  return false;
                });

                if (filtered.length === 0) {
                  return (
                    <div className="bg-white/50 border border-dashed border-slate-200 p-12 rounded-[3rem] text-center space-y-4">
                      <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto border border-slate-100">
                        <Bell size={40} className="text-slate-300" />
                      </div>
                      <p className="text-sm font-bold text-slate-400 font-noto">এই ক্যাটাগরিতে কোনো তথ্য পাওয়া যায়নি।</p>
                    </div>
                  );
                }

                // Dedicated Date-Grouped Class Diary View for Guardians
                if (activeNoticeTab === 'diary') {
                  const diariesByDate: Record<string, {
                    dateKey: string;
                    formattedDate: string;
                    isToday: boolean;
                    isYesterday: boolean;
                    className: string;
                    subjects: Array<{
                      id: string;
                      noticeId: string;
                      subject: string;
                      period?: string;
                      lesson?: string;
                      details?: string;
                      homework?: string;
                      note?: string;
                      attachments?: any[];
                      sender_name?: string;
                      created_at: string;
                      dateKey: string;
                      className: string;
                    }>;
                  }> = {};

                  const todayStr = new Date().toISOString().split('T')[0];
                  const yesterdayObj = new Date();
                  yesterdayObj.setDate(yesterdayObj.getDate() - 1);
                  const yesterdayStr = yesterdayObj.toISOString().split('T')[0];

                  filtered.forEach(notice => {
                    let parsed: any = {};
                    try {
                      parsed = typeof notice.message === 'string' ? JSON.parse(notice.message) : (notice.message || {});
                    } catch {
                      parsed = { details: notice.message };
                    }

                    const rawDate = parsed.date || (notice.created_at ? notice.created_at.split('T')[0] : todayStr);
                    const dateKey = String(rawDate).trim();
                    const rawClass = notice.class_name?.startsWith('APP_')
                      ? (student?.classes?.class_name || student?.class_name || 'শ্রেণি ডায়েরি')
                      : (notice.class_name || student?.classes?.class_name || student?.class_name || 'শ্রেণি ডায়েরি');

                    if (!diariesByDate[dateKey]) {
                      let formattedDate = dateKey;
                      try {
                        const dObj = new Date(dateKey + 'T00:00:00');
                        formattedDate = dObj.toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' });
                      } catch {}

                      diariesByDate[dateKey] = {
                        dateKey,
                        formattedDate,
                        isToday: dateKey === todayStr,
                        isYesterday: dateKey === yesterdayStr,
                        className: rawClass,
                        subjects: []
                      };
                    }

                    if (Array.isArray(parsed.subjects) && parsed.subjects.length > 0) {
                      parsed.subjects.forEach((sub: any, subIdx: number) => {
                        diariesByDate[dateKey].subjects.push({
                          id: `${notice.id}-${subIdx}`,
                          noticeId: notice.id,
                          subject: sub.subject || `বিষয় ${subIdx + 1}`,
                          period: sub.period,
                          lesson: sub.lesson,
                          details: sub.details || sub.desc || sub.content,
                          homework: sub.homework,
                          note: sub.note,
                          attachments: sub.attachments || [],
                          sender_name: notice.sender_name,
                          created_at: notice.created_at,
                          dateKey,
                          className: rawClass
                        });
                      });
                    } else {
                      const subjectName = parsed.subject || notice.title?.replace(/^[^-]+-\s*/, '').replace(/\s*\([^)]*\)$/, '').trim() || 'সাধারণ ডায়েরি';
                      diariesByDate[dateKey].subjects.push({
                        id: notice.id,
                        noticeId: notice.id,
                        subject: subjectName,
                        period: parsed.period,
                        lesson: parsed.lesson,
                        details: parsed.details || parsed.desc || parsed.content || (typeof notice.message === 'string' && !notice.message.startsWith('{') ? notice.message : ''),
                        homework: parsed.homework,
                        note: parsed.note,
                        attachments: parsed.attachments || [],
                        sender_name: notice.sender_name,
                        created_at: notice.created_at,
                        dateKey,
                        className: rawClass
                      });
                    }
                  });

                  const sortedDateGroups = Object.values(diariesByDate).sort((a, b) => b.dateKey.localeCompare(a.dateKey));

                  return (
                    <div className="space-y-6">
                      {sortedDateGroups.map((dateGroup, groupIdx) => {
                        const totalSubs = dateGroup.subjects.length;
                        const readCount = dateGroup.subjects.filter(s => readDiaryIds.includes(s.noticeId)).length;
                        const allRead = totalSubs > 0 && readCount === totalSubs;

                        return (
                          <motion.div
                            key={dateGroup.dateKey}
                            initial={{ opacity: 0, y: 15 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: groupIdx * 0.05 }}
                            className="bg-white border border-slate-100 rounded-3xl p-5 md:p-7 shadow-premium relative overflow-hidden group hover:border-blue-200 transition-all duration-300"
                          >
                            {/* Date Group Card Header */}
                            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                              <div className="flex items-center gap-3">
                                <div className={`w-11 h-11 md:w-12 md:h-12 rounded-2xl flex items-center justify-center border shadow-xs ${
                                  dateGroup.isToday 
                                    ? 'bg-blue-600 border-blue-600 text-white shadow-blue-200' 
                                    : 'bg-blue-50 border-blue-100 text-blue-600'
                                }`}>
                                  <Calendar size={22} />
                                </div>
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-50 border border-blue-100 text-blue-700 font-noto">
                                      {dateGroup.className}
                                    </span>
                                    {dateGroup.isToday && (
                                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500 text-white shadow-xs font-noto">
                                        আজকের ডায়েরি
                                      </span>
                                    )}
                                    {dateGroup.isYesterday && (
                                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-slate-100 text-slate-600 font-noto">
                                        গতকালের ডায়েরি
                                      </span>
                                    )}
                                  </div>
                                  <h3 className="text-base md:text-lg font-black text-slate-900 font-noto tracking-tight mt-0.5">
                                    {dateGroup.formattedDate}
                                  </h3>
                                </div>
                              </div>

                              {/* Badges / Subject Count & Read Status */}
                              <div className="flex items-center gap-2">
                                <span className="px-3 py-1 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold font-noto border border-slate-200/60">
                                  {totalSubs}টি বিষয়
                                </span>
                                {allRead ? (
                                  <span className="px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold font-noto flex items-center gap-1.5 shadow-2xs">
                                    <CheckCircle2 size={13} className="text-emerald-600" />
                                    <span>সব দেখা হয়েছে</span>
                                  </span>
                                ) : (
                                  <span className="px-3 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-xl text-xs font-bold font-noto flex items-center gap-1.5">
                                    <Clock size={13} className="text-amber-500" />
                                    <span>{totalSubs - readCount}টি পড়া বাকি</span>
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Subject Pills / Cards Grid */}
                            <div className="pt-4">
                              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-widest font-noto mb-3">
                                আজকের পাঠ্য বিষয়সমূহ (বিস্তারিত দেখতে বিষয়ে ট্যাপ করুন):
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                {dateGroup.subjects.map((sub, sIdx) => {
                                  const isSubRead = readDiaryIds.includes(sub.noticeId);
                                  const hasHomework = Boolean(sub.homework && sub.homework.trim());
                                  const hasAttachments = Array.isArray(sub.attachments) && sub.attachments.length > 0;

                                  return (
                                    <div
                                      key={sub.id}
                                      onClick={() => {
                                        setSelectedDiarySubject({
                                          item: sub,
                                          allSubjectsInDate: dateGroup.subjects,
                                          activeIndex: sIdx,
                                          dateKey: dateGroup.dateKey,
                                          formattedDate: dateGroup.formattedDate,
                                          className: dateGroup.className
                                        });
                                      }}
                                      className={`p-3.5 rounded-2xl border transition-all cursor-pointer relative overflow-hidden group/sub ${
                                        isSubRead 
                                          ? 'bg-slate-50/60 hover:bg-blue-50/40 border-slate-200/80 hover:border-blue-300' 
                                          : 'bg-white hover:bg-blue-50/50 border-blue-100 hover:border-blue-300 shadow-xs hover:shadow-md'
                                      } active:scale-[0.98]`}
                                    >
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border transition-transform group-hover/sub:scale-110 ${
                                            isSubRead 
                                              ? 'bg-emerald-50 border-emerald-100 text-emerald-600' 
                                              : 'bg-blue-50 border-blue-100 text-blue-600'
                                          }`}>
                                            <BookOpen size={17} />
                                          </div>
                                          <div className="min-w-0">
                                            <h4 className="text-sm font-black text-slate-900 font-noto truncate group-hover/sub:text-blue-600 transition-colors">
                                              {sub.subject}
                                            </h4>
                                            {sub.period ? (
                                              <p className="text-[10px] font-bold text-slate-400 font-noto flex items-center gap-1">
                                                <Clock size={10} /> {sub.period}
                                              </p>
                                            ) : sub.lesson ? (
                                              <p className="text-[10px] font-bold text-slate-400 font-noto truncate">
                                                {sub.lesson}
                                              </p>
                                            ) : (
                                              <p className="text-[10px] font-bold text-slate-400 font-noto">
                                                ক্লাসের পড়া ও কাজ
                                              </p>
                                            )}
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-1 shrink-0">
                                          {isSubRead ? (
                                            <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center" title="পড়া দেখা হয়েছে">
                                              <CheckCircle2 size={13} />
                                            </span>
                                          ) : (
                                            <span className="w-2.5 h-2.5 rounded-full bg-blue-500 animate-pulse" title="নতুন ডায়েরি" />
                                          )}
                                          <ChevronRight size={16} className="text-slate-300 group-hover/sub:text-blue-500 group-hover/sub:translate-x-0.5 transition-all" />
                                        </div>
                                      </div>

                                      {/* Tags under subject */}
                                      <div className="flex items-center gap-1.5 mt-2.5 flex-wrap">
                                        {hasHomework && (
                                          <span className="px-2 py-0.5 rounded-md text-[9px] font-black bg-blue-50 text-blue-700 border border-blue-100 font-noto">
                                            হোমওয়ার্ক
                                          </span>
                                        )}
                                        {hasAttachments && (
                                          <span className="px-2 py-0.5 rounded-md text-[9px] font-black bg-purple-50 text-purple-700 border border-purple-100 font-noto flex items-center gap-1">
                                            <Paperclip size={9} />
                                            <span>{sub.attachments!.length}টি ফাইল</span>
                                          </span>
                                        )}
                                        {sub.note && (
                                          <span className="px-2 py-0.5 rounded-md text-[9px] font-black bg-amber-50 text-amber-700 border border-amber-100 font-noto">
                                            নোট
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </motion.div>
                        );
                      })}
                    </div>
                  );
                }

                return (
                  <div className="grid gap-5">
                    {filtered.map((notice, i) => (
                      <motion.div 
                        key={notice.id}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: i * 0.05 }}
                        className="bg-white border border-slate-100 p-5 md:p-8 rounded-[3rem] shadow-premium relative overflow-hidden group hover:border-blue-200 hover:shadow-bubble transition-all duration-500"
                      >
                        <div className={`absolute top-0 right-0 w-48 h-48 rounded-full blur-[80px] -mr-20 -mt-20 opacity-10 transition-colors ${
                          notice.class_name === 'APP_HOLIDAY' ? 'bg-emerald-500' : 
                          notice.class_name === 'APP_PTM' ? 'bg-purple-500' : 
                          activeNoticeTab === 'suggestion' ? 'bg-emerald-500' : 'bg-blue-500'
                        }`} />
                        
                        <div className="flex flex-row items-center gap-3 md:gap-4 text-left relative z-10 w-full pb-3 border-b border-slate-50">
                          <div className={`w-10 h-10 md:w-14 md:h-14 rounded-xl md:rounded-2xl flex items-center justify-center border shadow-sm shrink-0 transition-transform group-hover:scale-105 ${
                            notice.class_name === 'APP_HOLIDAY' ? 'bg-emerald-50 border-emerald-100 text-emerald-500' : 
                            notice.class_name === 'APP_PTM' ? 'bg-purple-50 border-purple-100 text-purple-500' : 
                            activeNoticeTab === 'suggestion' ? 'bg-emerald-50 border-emerald-100 text-emerald-600' : 'bg-blue-50 border-blue-100 text-blue-600'
                          }`}>
                            {notice.class_name === 'APP_HOLIDAY' ? <Calendar size={20} /> : 
                             notice.class_name === 'APP_PTM' ? <Users size={20} /> : 
                             activeNoticeTab === 'suggestion' ? <BookOpen size={20} /> : <MessageSquare size={20} />}
                          </div>
                          
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                              <span className={`text-[7px] md:text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border whitespace-nowrap ${
                                notice.class_name === 'APP_HOLIDAY' ? 'bg-emerald-50 border-emerald-100 text-emerald-600' : 
                                notice.class_name === 'APP_PTM' ? 'bg-purple-50 border-purple-100 text-purple-600' : 
                                activeNoticeTab === 'suggestion' ? 'bg-emerald-100/50 border-emerald-200 text-emerald-700' : 'bg-blue-100/50 border-blue-200 text-blue-700'
                              }`}>
                                  {notice.class_name === 'APP_HOLIDAY' ? 'ছুটি' : 
                                   notice.class_name === 'APP_PTM' ? 'মিটিং' : 
                                   notice.class_name === 'all' ? 'সকলের জন্য' : 'সাধারণ'}
                                </span>
                              <h3 className="text-sm md:text-xl font-black text-slate-900 leading-tight font-noto tracking-tight flex-1 truncate">{notice.title}</h3>
                              <span className="text-[9px] font-bold text-slate-400 font-noto whitespace-nowrap ml-auto">
                                {new Date(notice.created_at).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short' })}
                              </span>
                            </div>
                          </div>
                        </div>
                        
                        {/* Message content */}
                        <div className="w-full pt-3">
                        {(() => {
                          try {
                            const parsed = typeof notice.message === 'string' ? JSON.parse(notice.message) : (notice.message || {});
                            const mainText = parsed.details || parsed.desc || parsed.content || parsed.text || '';
                            const imageAttachments = Array.isArray(parsed.attachments) 
                              ? parsed.attachments.filter((a: any) => a.type !== 'pdf') 
                              : [];

                            return (
                              <div className="space-y-3">
                                {/* Badges for Subject, Lesson, Period, Date, Exam */}
                                {(parsed.subject || parsed.lesson || parsed.period || parsed.exam || parsed.session) && (
                                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                    {parsed.subject && (
                                      <span className="px-2.5 py-1 bg-blue-50 text-blue-700 rounded-lg text-xs font-bold border border-blue-100 flex items-center gap-1.5 shadow-2xs font-noto">
                                        <BookOpen size={12} className="text-blue-500" />
                                        <span>বিষয়: {parsed.subject}</span>
                                      </span>
                                    )}
                                    {parsed.lesson && (
                                      <span className="px-2.5 py-1 bg-indigo-50 text-indigo-700 rounded-lg text-xs font-bold border border-indigo-100 flex items-center gap-1.5 shadow-2xs font-noto">
                                        <span>অধ্যায়/পাঠ: {parsed.lesson}</span>
                                      </span>
                                    )}
                                    {parsed.period && (
                                      <span className="px-2.5 py-1 bg-purple-50 text-purple-700 rounded-lg text-xs font-bold border border-purple-100 flex items-center gap-1.5 shadow-2xs font-noto">
                                        <Clock size={12} className="text-purple-500" />
                                        <span>{parsed.period}</span>
                                      </span>
                                    )}
                                    {parsed.exam && (
                                      <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold border border-emerald-100 flex items-center gap-1.5 shadow-2xs font-noto">
                                        <GraduationCap size={12} className="text-emerald-500" />
                                        <span>{parsed.exam}</span>
                                      </span>
                                    )}
                                    {parsed.session && (
                                      <span className="px-2.5 py-1 bg-amber-50 text-amber-700 rounded-lg text-xs font-bold border border-amber-100 shadow-2xs font-noto">
                                        {parsed.session}
                                      </span>
                                    )}
                                  </div>
                                )}

                                {/* Main Text / Details / Lecture Discussion */}
                                {mainText && (
                                  <div className="bg-slate-50/70 p-3.5 md:p-4 rounded-2xl border border-slate-100 text-slate-700 text-xs md:text-sm font-noto leading-relaxed whitespace-pre-wrap">
                                    {parsed.details && (
                                      <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 font-noto">
                                        {(activeNoticeTab as any) === 'diary' ? 'আজকের ক্লাসের পড়া ও বিবরণ:' : 'বিবরণ:'}
                                      </p>
                                    )}
                                    <p>{mainText}</p>
                                  </div>
                                )}

                                {/* Class Activities & Homework Grid */}
                                {(parsed.activities || parsed.homework) && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {parsed.activities && (
                                      <div className="bg-slate-50/50 p-3 rounded-2xl border border-slate-100/50 group-hover:bg-white transition-colors">
                                        <div className="flex items-center gap-2 mb-1.5">
                                          <div className="w-5 h-5 rounded-full bg-slate-200 flex items-center justify-center text-slate-500">
                                            <BookOpen size={10} />
                                          </div>
                                          <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest font-noto">ক্লাসের কাজ</p>
                                        </div>
                                        <p className="text-[11px] md:text-xs text-slate-700 leading-snug whitespace-pre-wrap font-noto">{parsed.activities}</p>
                                      </div>
                                    )}
                                    {parsed.homework && (
                                      <div className="bg-blue-50/20 p-3 rounded-2xl border border-blue-100/20 group-hover:bg-white transition-colors">
                                        <div className="flex items-center gap-2 mb-1.5">
                                          <div className="w-5 h-5 rounded-full bg-blue-100 flex items-center justify-center text-blue-500">
                                            <Smartphone size={10} />
                                          </div>
                                          <p className="text-[8px] font-black text-blue-400 uppercase tracking-widest font-noto">বাড়ির কাজ / হোমওয়ার্ক</p>
                                        </div>
                                        <p className="text-[11px] md:text-xs text-blue-800/80 leading-snug whitespace-pre-wrap font-noto">{parsed.homework}</p>
                                      </div>
                                    )}
                                  </div>
                                )}

                                {/* Notes */}
                                {parsed.note && (
                                  <div className="bg-amber-50/60 p-3.5 rounded-2xl border border-amber-100 text-amber-900 text-xs leading-relaxed font-noto">
                                    <p className="text-[9px] font-black text-amber-600 uppercase tracking-widest mb-1 font-noto">বিশেষ দ্রষ্টব্য / নোট:</p>
                                    <p className="whitespace-pre-wrap">{parsed.note}</p>
                                  </div>
                                )}

                                {/* Text-based Syllabus or Suggestion bodies */}
                                {parsed.syllabus && typeof parsed.syllabus === 'string' && (
                                  <div className="bg-indigo-50/50 p-3.5 rounded-2xl border border-indigo-100 text-indigo-950 text-xs font-noto whitespace-pre-wrap">
                                    <p className="text-[9px] font-black text-indigo-600 uppercase tracking-widest mb-1 font-noto">সিলেবাস বিবরণ:</p>
                                    <p>{parsed.syllabus}</p>
                                  </div>
                                )}
                                {parsed.suggestion && typeof parsed.suggestion === 'string' && (
                                  <div className="bg-emerald-50/50 p-3.5 rounded-2xl border border-emerald-100 text-emerald-950 text-xs font-noto whitespace-pre-wrap">
                                    <p className="text-[9px] font-black text-emerald-600 uppercase tracking-widest mb-1 font-noto">সাজেশন বিবরণ:</p>
                                    <p>{parsed.suggestion}</p>
                                  </div>
                                )}

                                {/* Multi-subject accordion if present */}
                                {parsed.subjects && Array.isArray(parsed.subjects) && parsed.subjects.length > 0 && (
                                  <SyllabusAccordion subjects={parsed.subjects} />
                                )}

                                {/* Attachments: PDFs and Image Gallery Cards */}
                                {parsed.attachments && Array.isArray(parsed.attachments) && parsed.attachments.length > 0 && (
                                  <div className="space-y-2 pt-2.5 border-t border-slate-100">
                                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5 font-noto">
                                      <Paperclip size={12} className="text-blue-500" /> সংযুক্ত ফাইল / ছবি ({parsed.attachments.length}টি):
                                    </p>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      {parsed.attachments.map((att: any, attIdx: number) => (
                                        att.type === 'pdf' ? (
                                          <button
                                            key={attIdx}
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              downloadFromUrl(att.url, att.name || 'document.pdf', 'application/pdf');
                                            }}
                                            className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 border border-red-100 rounded-xl transition-all text-xs font-bold text-red-700 text-left w-full cursor-pointer active:scale-95 shadow-2xs"
                                          >
                                            <FileText size={18} className="text-red-500 shrink-0" />
                                            <span className="truncate flex-1 font-noto">{att.name || 'ডকুমেন্ট.pdf'}</span>
                                            <Download size={14} className="shrink-0 text-red-400" />
                                          </button>
                                        ) : (
                                          <div
                                            key={attIdx}
                                            onClick={() => {
                                              const imgIndex = imageAttachments.findIndex((img: any) => img.url === att.url);
                                              setGalleryImages(imageAttachments);
                                              setActiveGalleryIndex(imgIndex >= 0 ? imgIndex : 0);
                                              setZoomedImage(att.url);
                                            }}
                                            className="relative group rounded-xl overflow-hidden border border-slate-200 cursor-pointer aspect-video bg-slate-100 shadow-2xs"
                                          >
                                            <img src={att.url} alt={att.name || 'সংযুক্ত ছবি'} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-2.5 transition-opacity text-white text-xs font-bold font-noto">
                                              <span className="flex items-center gap-1 bg-white/20 px-2.5 py-1 rounded-full backdrop-blur-xs hover:bg-white/30 transition-colors">
                                                <Eye size={13} /> স্লাইডে দেখুন
                                              </span>
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  downloadFromUrl(att.url, att.name || 'Attachment.jpg', 'image/jpeg');
                                                }}
                                                className="p-1.5 bg-white/20 hover:bg-white/40 text-white rounded-full backdrop-blur-xs transition-transform active:scale-90"
                                                title="ডাউনলোড করুন"
                                              >
                                                <Download size={14} />
                                              </button>
                                            </div>
                                          </div>
                                        )
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {(activeNoticeTab as any) === 'diary' && (
                                  <div className="pt-2.5 flex justify-end">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReadDiaryIds(prev =>
                                          prev.includes(notice.id) ? prev.filter(id => id !== notice.id) : [...prev, notice.id]
                                        );
                                      }}
                                      className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition-all cursor-pointer font-noto ${
                                        readDiaryIds.includes(notice.id)
                                          ? 'bg-emerald-100 text-emerald-700 border border-emerald-200 shadow-xs'
                                          : 'bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-200/80'
                                      }`}
                                    >
                                      <CheckCircle2 size={15} className={readDiaryIds.includes(notice.id) ? 'text-emerald-600' : 'text-slate-400'} />
                                      <span>{readDiaryIds.includes(notice.id) ? 'দেখেছি (অভিভাবকের স্বাক্ষর)' : 'পড়া দেখেছি মার্ক করুন'}</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          } catch (e) {
                            return <p className="text-xs md:text-sm text-slate-600 leading-relaxed font-noto">{notice.message}</p>;
                          }
                        })()}
                        </div>

                        {notice.sender_name && (
                          <div className="pt-3 flex items-center gap-2 mt-2">
                            <span className="text-[8px] font-bold text-slate-300 uppercase tracking-widest font-noto">
                              প্রেরক: <span className="text-slate-400">{notice.sender_name}</span>
                            </span>
                          </div>
                        )}
                      </motion.div>
                    ))}
                  </div>
                );
              })()}
            </motion.div>
          )}
          {activeTab === 'feedback' && (
            <motion.div
              key="feedback"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="space-y-6 pb-24 max-w-3xl mx-auto text-left font-noto"
            >
              {/* Header Banner */}
              <div className="bg-gradient-to-r from-indigo-600 via-blue-600 to-indigo-700 p-5 sm:p-6 rounded-[2rem] text-white shadow-lg shadow-indigo-500/20">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                      <Lock size={22} />
                    </div>
                    <div>
                      <h2 className="text-xl sm:text-2xl font-black tracking-tight">অভিযোগ ও পরামর্শ বাক্স</h2>
                      <p className="text-xs text-blue-100 font-bold mt-0.5">
                        আপনার পাঠানো বার্তা সম্পূর্ণ গোপনীয় — শুধুমাত্র প্রিন্সিপাল / প্রতিষ্ঠান প্রধান দেখতে পাবেন।
                      </p>
                    </div>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-white/15 border border-white/20 text-[10px] font-black uppercase tracking-wider">
                    মোট পাঠানো: {toBanglaNum(parentFeedbacks.length)}
                  </span>
                </div>
              </div>

              {/* Submit Form Card */}
              <form
                onSubmit={handleSubmitFeedback}
                className="bg-white border border-slate-100 rounded-[2rem] p-5 sm:p-6 shadow-premium space-y-5"
              >
                <div>
                  <label className="block text-xs font-black text-slate-700 mb-2.5">
                    বার্তার ধরন নির্বাচন করুন
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'complaint', label: 'অভিযোগ', sub: 'Complaint', activeCls: 'bg-rose-50 text-rose-700 border-rose-300 shadow-xs' },
                      { id: 'suggestion', label: 'পরামর্শ', sub: 'Suggestion', activeCls: 'bg-blue-50 text-blue-700 border-blue-300 shadow-xs' },
                      { id: 'other', label: 'অন্যান্য', sub: 'Other', activeCls: 'bg-indigo-50 text-indigo-700 border-indigo-300 shadow-xs' }
                    ].map((cat) => {
                      const active = feedbackCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setFeedbackCategory(cat.id as any)}
                          className={`min-h-[48px] py-2.5 px-2 rounded-2xl border text-center transition-colors active:scale-95 cursor-pointer ${
                            active
                              ? cat.activeCls
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <span className="block text-xs sm:text-sm font-black">{cat.label}</span>
                          <span className="block text-[10px] font-semibold opacity-70">{cat.sub}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-black text-slate-700">
                      বিষয় (Subject) <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-[10px] font-bold text-slate-400">
                      {toBanglaNum(feedbackSubject.length)} / ১৪০
                    </span>
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={140}
                    value={feedbackSubject}
                    onChange={(e) => setFeedbackSubject(e.target.value)}
                    placeholder="যেমন: শ্রেণিকক্ষের পরিচ্ছন্নতা বা পরীক্ষার সময়সূচি বিষয়ে..."
                    className="w-full h-12 px-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold text-slate-800 outline-none focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition-all"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-black text-slate-700">
                      বিস্তারিত বার্তা <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-[10px] font-bold text-slate-400">
                      {toBanglaNum(feedbackDetails.length)} / ১৫০০
                    </span>
                  </div>
                  <textarea
                    required
                    rows={4}
                    maxLength={1500}
                    value={feedbackDetails}
                    onChange={(e) => setFeedbackDetails(e.target.value)}
                    placeholder="আপনার অভিযোগ, পরামর্শ বা অনুরোধটি বিস্তারিত লিখুন..."
                    className="w-full p-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-semibold text-slate-800 outline-none focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition-all resize-y min-h-[110px]"
                  />
                </div>

                <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={feedbackAnonymous}
                    onChange={(e) => setFeedbackAnonymous(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-amber-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                  />
                  <div className="min-w-0">
                    <span className="block text-xs font-black text-amber-950">
                      নাম গোপন রাখুন (Anonymous to staff, visible to Principal only)
                    </span>
                    <span className="block text-[10px] font-bold text-amber-800/80 mt-0.5">
                      এটি চালু করলে ইনবক্স তালিকায় আপনার ও শিক্ষার্থীর নাম গোপন হিসেবে প্রদর্শিত হবে।
                    </span>
                  </div>
                </label>

                {feedbackError && (
                  <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
                    <AlertCircle size={16} className="shrink-0" />
                    <span>{feedbackError}</span>
                  </div>
                )}

                {feedbackSuccess && (
                  <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold flex items-center gap-2">
                    <CheckCircle2 size={16} className="shrink-0" />
                    <span>{feedbackSuccess}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={feedbackSubmitting}
                  className="w-full h-12 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white rounded-2xl font-black text-sm shadow-lg shadow-indigo-500/20 flex items-center justify-center gap-2 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60"
                >
                  {feedbackSubmitting ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      <span>পাঠানো হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Send size={16} />
                      <span>প্রিন্সিপালের কাছে পাঠান</span>
                    </>
                  )}
                </button>
              </form>

              {/* My Submissions History */}
              <div className="space-y-3.5">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
                    <HistoryIcon size={16} className="text-indigo-600" />
                    <span>আপনার পাঠানো পূর্ববর্তী বার্তাসমূহ ({toBanglaNum(parentFeedbacks.length)})</span>
                  </h3>
                </div>

                {parentFeedbacks.length === 0 ? (
                  <div className="bg-white border border-dashed border-slate-200 rounded-[2rem] p-8 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-500 flex items-center justify-center mx-auto mb-3">
                      <MessageSquare size={22} />
                    </div>
                    <p className="text-sm font-black text-slate-700">এখনো কোনো অভিযোগ বা পরামর্শ পাঠানো হয়নি</p>
                    <p className="text-xs font-bold text-slate-400 mt-1">
                      উপরের ফরম থেকে আপনার বার্তা লিখলে এখানে তার অবস্থা ও উত্তর দেখতে পাবেন।
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {parentFeedbacks.map((fb: any) => {
                      const catLabel =
                        fb.category === 'complaint'
                          ? 'অভিযোগ'
                          : fb.category === 'suggestion'
                          ? 'পরামর্শ'
                          : fb.category === 'leave_note'
                          ? 'অনুরোধ'
                          : 'অন্যান্য';
                      const catCls =
                        fb.category === 'complaint'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : fb.category === 'suggestion'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200';
                      const statusMeta =
                        fb.status === 'resolved'
                          ? { label: 'সমাধান হয়েছে', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
                          : fb.status === 'in_review'
                          ? { label: 'পর্যালোচনাধীন', cls: 'bg-blue-50 text-blue-700 border-blue-200' }
                          : { label: 'অপেক্ষমাণ', cls: 'bg-amber-50 text-amber-700 border-amber-200' };

                      const dateDisplay = fb.created_at
                        ? new Date(fb.created_at).toLocaleDateString('bn-BD', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric'
                          })
                        : '';

                      return (
                        <div
                          key={fb.id}
                          className="bg-white border border-slate-100 rounded-[2rem] p-5 shadow-soft space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-black ${catCls}`}>
                                {catLabel}
                              </span>
                              {fb.is_anonymous && (
                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold flex items-center gap-1">
                                  <Lock size={10} /> গোপন
                                </span>
                              )}
                              {dateDisplay && (
                                <span className="text-[11px] font-bold text-slate-400">
                                  {dateDisplay}
                                </span>
                              )}
                            </div>
                            <span className={`px-2.5 py-1 rounded-full border text-[10px] font-black shrink-0 ${statusMeta.cls}`}>
                              {statusMeta.label}
                            </span>
                          </div>

                          <div>
                            <h4 className="text-sm sm:text-base font-black text-slate-900">{fb.subject}</h4>
                            <p className="text-xs sm:text-sm font-medium text-slate-600 mt-1.5 whitespace-pre-wrap leading-relaxed">
                              {fb.details}
                            </p>
                          </div>

                          {fb.admin_reply && (
                            <div className="p-3.5 sm:p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-1">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-[11px] font-black text-emerald-800 flex items-center gap-1.5">
                                  <CheckCircle2 size={14} className="text-emerald-600" />
                                  প্রিন্সিপাল / অ্যাডমিনের উত্তর
                                </span>
                                {fb.replied_at && (
                                  <span className="text-[10px] font-bold text-emerald-700/70">
                                    {new Date(fb.replied_at).toLocaleDateString('bn-BD', {
                                      day: 'numeric',
                                      month: 'short',
                                      year: 'numeric'
                                    })}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs sm:text-sm font-bold text-emerald-950 whitespace-pre-wrap leading-relaxed">
                                {fb.admin_reply}
                              </p>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          )}
          {isLiveChatEnabled && activeTab === 'chat' && (
            <div key="chat" className="h-full w-full flex flex-col overflow-hidden">
              <ChatApp
                institution={currentInstitution || madrasah}
                profile={{
                  id: student?.guardian_phone ? `parent-${student.guardian_phone}` : (student?.id ? `parent-${student.id}` : 'parent-user'),
                  institution_id: currentInstitution?.id || madrasah?.id || '',
                  full_name: `${student?.student_name ? student.student_name + ' (অভিভাবক)' : 'অভিভাবক'}`,
                  role: 'parent',
                  class_id: student?.class_id || student?.classes?.id,
                  class_name: student?.class_name || student?.classes?.class_name || student?.classes?.name || '',
                  is_active: true,
                  created_at: new Date().toISOString()
                }}
                classes={
                  student?.classes
                    ? [student.classes]
                    : (student?.class_id
                      ? [{ id: student.class_id, class_name: student.class_name || 'আমার ক্লাস' }]
                      : [])
                }
                lang={lang}
                isDark={false}
                onMobileChatStateChange={setIsMobileChatActive}
                onStartVoiceCall={undefined}
              />
            </div>
          )}
        </AnimatePresence>
      </div>
      </main>

      {/* Modern Bottom Navigation */}
      {!(activeTab === 'chat' && isMobileChatActive) && (
        <div 
          className="fixed md:hidden bottom-0 left-0 right-0 z-[200] bg-white/95 backdrop-blur-xl border-t border-slate-200/85 shadow-[0_-4px_24px_rgba(15,23,42,0.06)] pb-[env(safe-area-inset-bottom)]"
        >
        <nav className="max-w-lg mx-auto py-1.5 px-1.5 flex justify-around items-center gap-0.5">
          {[
            { id: 'home', icon: LayoutDashboard, label: 'ড্যাশবোর্ড', visible: true },
            { id: 'chat', icon: MessageSquareText, label: 'চ্যাট', visible: isLiveChatEnabled },
            { id: 'attendance', icon: Calendar, label: 'হাজিরা', visible: modules.attendance !== false },
            { id: 'results', icon: GraduationCap, label: 'পরীক্ষা', visible: (modules.results !== false || modules.exam !== false) },
            { id: 'fees', icon: CreditCard, label: 'ফি', visible: modules.accounting !== false },
            { id: 'notices', icon: Bell, label: 'নোটিশ', visible: true },
            { id: 'profile', icon: User, label: 'প্রোফাইল', visible: true }
          ].filter(t => t.visible).map((item) => {
            const active = isTabActive(item.id);
            const IconComponent = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className="relative flex flex-col items-center justify-center flex-1 min-w-0 min-h-[48px] cursor-pointer active:scale-95 transition-transform px-0.5 py-1"
              >
                <div className={`px-3 py-1 rounded-full flex items-center justify-center transition-colors ${
                  active ? 'bg-blue-50 text-blue-700' : 'text-slate-500'
                }`}>
                  <IconComponent size={19} strokeWidth={active ? 2.4 : 1.8} />
                </div>
                <span className={`text-[10px] leading-tight font-noto whitespace-nowrap mt-0.5 ${
                  active ? 'font-bold text-blue-700' : 'font-medium text-slate-500'
                }`}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>
      </div>
      )}
      {/* Selected Class Diary Subject Detail Modal */}
      {selectedDiarySubject && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9990] flex items-center justify-center p-3 sm:p-5 select-none overflow-y-auto"
          onClick={() => setSelectedDiarySubject(null)}
        >
          <div 
            className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-100 overflow-hidden my-auto max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-4 sm:p-5 bg-gradient-to-r from-blue-600 via-blue-700 to-indigo-700 text-white flex items-center justify-between gap-3 shrink-0 shadow-sm">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedDiarySubject(null)}
                  className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 text-white flex items-center justify-center transition-all cursor-pointer shrink-0 border border-white/20"
                  title="ফিরে যান"
                >
                  <ChevronLeft size={20} />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-2 py-0.5 bg-white/20 rounded-full text-[9px] font-black uppercase tracking-wider backdrop-blur-xs font-noto">
                      {selectedDiarySubject.className}
                    </span>
                    <span className="text-[10px] text-blue-100 font-noto">
                      • {selectedDiarySubject.formattedDate}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-xl font-black font-noto truncate text-white mt-0.5">
                    {selectedDiarySubject.item.subject}
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedDiarySubject(null)}
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-all cursor-pointer shrink-0 border border-white/20 active:scale-95"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1 font-noto">
              {/* Meta Badges */}
              <div className="flex flex-wrap items-center gap-2 pb-1">
                <span className="px-3 py-1 bg-blue-50 text-blue-700 border border-blue-100 rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-2xs">
                  <BookOpen size={14} className="text-blue-500" />
                  <span>বিষয়: {selectedDiarySubject.item.subject}</span>
                </span>
                {selectedDiarySubject.item.period && (
                  <span className="px-3 py-1 bg-purple-50 text-purple-700 border border-purple-100 rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-2xs">
                    <Clock size={14} className="text-purple-500" />
                    <span>{selectedDiarySubject.item.period}</span>
                  </span>
                )}
                {selectedDiarySubject.item.lesson && (
                  <span className="px-3 py-1 bg-indigo-50 text-indigo-700 border border-indigo-100 rounded-xl text-xs font-extrabold shadow-2xs">
                    <span>পাঠ/অধ্যায়: {selectedDiarySubject.item.lesson}</span>
                  </span>
                )}
                {selectedDiarySubject.item.sender_name && (
                  <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-xl text-xs font-bold ml-auto">
                    শিক্ষক: {selectedDiarySubject.item.sender_name}
                  </span>
                )}
              </div>

              {/* 1. আজকের ক্লাসের পড়া ও বিবরণ */}
              <div className="bg-slate-50/80 p-4 sm:p-5 rounded-2xl border border-slate-200/70 shadow-2xs space-y-2">
                <div className="flex items-center gap-2 text-slate-800">
                  <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center">
                    <BookOpen size={16} />
                  </div>
                  <h4 className="text-xs sm:text-sm font-black text-slate-900 uppercase tracking-wide">
                    আজকের ক্লাসের পড়া ও বিবরণ:
                  </h4>
                </div>
                <div className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-wrap pl-1">
                  {selectedDiarySubject.item.details || 'আজকে ক্লাসের কোনো বিশেষ বিবরণ দেওয়া হয়নি।'}
                </div>
              </div>

              {/* 2. বাড়ির কাজ / হোমওয়ার্ক */}
              {selectedDiarySubject.item.homework && (
                <div className="bg-blue-50/40 p-4 sm:p-5 rounded-2xl border border-blue-100 shadow-2xs space-y-2">
                  <div className="flex items-center gap-2 text-blue-900">
                    <div className="w-7 h-7 rounded-lg bg-blue-500 text-white flex items-center justify-center">
                      <Smartphone size={16} />
                    </div>
                    <h4 className="text-xs sm:text-sm font-black uppercase tracking-wide">
                      বাড়ির কাজ / হোমওয়ার্ক:
                    </h4>
                  </div>
                  <div className="text-xs sm:text-sm text-blue-950 font-medium leading-relaxed whitespace-pre-wrap pl-1">
                    {selectedDiarySubject.item.homework}
                  </div>
                </div>
              )}

              {/* 3. বিশেষ দ্রষ্টব্য / নোট */}
              {selectedDiarySubject.item.note && (
                <div className="bg-amber-50/60 p-4 sm:p-5 rounded-2xl border border-amber-200/80 shadow-2xs space-y-2">
                  <div className="flex items-center gap-2 text-amber-900">
                    <div className="w-7 h-7 rounded-lg bg-amber-500 text-white flex items-center justify-center">
                      <AlertCircle size={16} />
                    </div>
                    <h4 className="text-xs sm:text-sm font-black uppercase tracking-wide">
                      বিশেষ দ্রষ্টব্য / শিক্ষকের নোট:
                    </h4>
                  </div>
                  <div className="text-xs sm:text-sm text-amber-950 leading-relaxed whitespace-pre-wrap pl-1">
                    {selectedDiarySubject.item.note}
                  </div>
                </div>
              )}

              {/* 4. সংযুক্ত ফাইল ও ছবি */}
              {Array.isArray(selectedDiarySubject.item.attachments) && selectedDiarySubject.item.attachments.length > 0 && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center gap-2 text-slate-800">
                    <div className="w-7 h-7 rounded-lg bg-purple-100 text-purple-600 flex items-center justify-center">
                      <Paperclip size={16} />
                    </div>
                    <h4 className="text-xs sm:text-sm font-black text-slate-900 uppercase tracking-wide">
                      সংযুক্ত ফাইল / ছবি ({selectedDiarySubject.item.attachments.length}টি):
                    </h4>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {selectedDiarySubject.item.attachments.map((att: any, attIdx: number) => {
                      const imageAttachments = selectedDiarySubject.item.attachments.filter((a: any) => a.type !== 'pdf');

                      return att.type === 'pdf' ? (
                        <button
                          key={attIdx}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            downloadFromUrl(att.url, att.name || 'document.pdf', 'application/pdf');
                          }}
                          className="flex items-center gap-3 p-3 bg-red-50 hover:bg-red-100/80 border border-red-200 rounded-2xl transition-all text-xs font-bold text-red-700 text-left w-full cursor-pointer active:scale-95 shadow-2xs"
                        >
                          <div className="w-9 h-9 rounded-xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                            <FileText size={20} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="truncate font-noto text-xs font-black text-red-900">{att.name || 'ডকুমেন্ট.pdf'}</p>
                            <p className="text-[10px] text-red-500 font-normal">PDF ডাউনলোড করতে ট্যাপ করুন</p>
                          </div>
                          <Download size={16} className="shrink-0 text-red-600" />
                        </button>
                      ) : (
                        <div
                          key={attIdx}
                          onClick={() => {
                            const imgIndex = imageAttachments.findIndex((img: any) => img.url === att.url);
                            setGalleryImages(imageAttachments);
                            setActiveGalleryIndex(imgIndex >= 0 ? imgIndex : 0);
                            setZoomedImage(att.url);
                          }}
                          className="relative group rounded-2xl overflow-hidden border border-slate-200 cursor-pointer aspect-video bg-slate-100 shadow-2xs"
                        >
                          <img src={att.url} alt={att.name || 'সংযুক্ত ছবি'} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                          <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-2 transition-opacity text-white text-xs font-bold font-noto">
                            <span className="flex items-center gap-1 bg-white/20 px-3 py-1.5 rounded-full backdrop-blur-xs hover:bg-white/30 transition-colors">
                              <Eye size={14} /> স্লাইডে দেখুন
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                downloadFromUrl(att.url, att.name || 'Attachment.jpg', 'image/jpeg');
                              }}
                              className="p-2 bg-white/20 hover:bg-white/40 text-white rounded-full backdrop-blur-xs transition-transform active:scale-90"
                              title="ডাউনলোড করুন"
                            >
                              <Download size={15} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 5. পড়া দেখেছি (অভিভাবকের স্বাক্ষর) Card */}
              <div className="p-4 rounded-2xl border bg-slate-50 flex items-center justify-between gap-3 flex-wrap">
                <div className="text-xs">
                  <p className="font-black text-slate-800">পড়া দেখার প্রাপ্তিস্বীকার</p>
                  <p className="text-[11px] text-slate-500">শিক্ষক ও মাদরাসা দেখতে পারবে আপনি ডায়েরি দেখেছেন কিনা।</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nid = selectedDiarySubject.item.noticeId;
                    setReadDiaryIds(prev =>
                      prev.includes(nid) ? prev.filter(id => id !== nid) : [...prev, nid]
                    );
                  }}
                  className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 transition-all cursor-pointer font-noto ${
                    readDiaryIds.includes(selectedDiarySubject.item.noticeId)
                      ? 'bg-emerald-600 text-white shadow-md shadow-emerald-200'
                      : 'bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-600 border border-slate-200'
                  }`}
                >
                  <CheckCircle2 size={16} />
                  <span>
                    {readDiaryIds.includes(selectedDiarySubject.item.noticeId)
                      ? 'পড়া দেখেছি (স্বাক্ষরিত)'
                      : 'পড়া দেখেছি মার্ক করুন'}
                  </span>
                </button>
              </div>
            </div>

            {/* Modal Navigation Footer */}
            <div className="p-3 sm:p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                disabled={selectedDiarySubject.activeIndex === 0}
                onClick={() => {
                  const prevIdx = selectedDiarySubject.activeIndex - 1;
                  if (prevIdx >= 0) {
                    setSelectedDiarySubject({
                      ...selectedDiarySubject,
                      item: selectedDiarySubject.allSubjectsInDate[prevIdx],
                      activeIndex: prevIdx
                    });
                  }
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold font-noto flex items-center gap-1.5 transition-all ${
                  selectedDiarySubject.activeIndex === 0
                    ? 'opacity-40 cursor-not-allowed text-slate-400 bg-slate-100'
                    : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 cursor-pointer active:scale-95'
                }`}
              >
                <ChevronLeft size={16} />
                <span>পূর্ববর্তী বিষয়</span>
              </button>

              <span className="text-xs font-bold text-slate-500 font-noto">
                {selectedDiarySubject.activeIndex + 1} / {selectedDiarySubject.allSubjectsInDate.length}
              </span>

              <button
                type="button"
                disabled={selectedDiarySubject.activeIndex === selectedDiarySubject.allSubjectsInDate.length - 1}
                onClick={() => {
                  const nextIdx = selectedDiarySubject.activeIndex + 1;
                  if (nextIdx < selectedDiarySubject.allSubjectsInDate.length) {
                    setSelectedDiarySubject({
                      ...selectedDiarySubject,
                      item: selectedDiarySubject.allSubjectsInDate[nextIdx],
                      activeIndex: nextIdx
                    });
                  }
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold font-noto flex items-center gap-1.5 transition-all ${
                  selectedDiarySubject.activeIndex === selectedDiarySubject.allSubjectsInDate.length - 1
                    ? 'opacity-40 cursor-not-allowed text-slate-400 bg-slate-100'
                    : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 cursor-pointer active:scale-95'
                }`}
              >
                <span>পরবর্তী বিষয়</span>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
      {zoomedImage && (
        <div 
          className="fixed inset-0 bg-black/95 backdrop-blur-md z-[9999] flex flex-col items-center justify-center p-3 sm:p-6 select-none"
          onClick={() => {
            setZoomedImage(null);
            setGalleryImages([]);
          }}
        >
          {/* Top Bar with Download, Image Counter, and Close */}
          <div className="absolute top-4 left-4 right-4 flex items-center justify-between z-20 pointer-events-none">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const curImage = galleryImages[activeGalleryIndex] || { url: zoomedImage, name: 'Notice_Attachment.jpg' };
                downloadFromUrl(curImage.url, curImage.name || `Image_${activeGalleryIndex + 1}.jpg`, 'image/jpeg');
              }}
              className="pointer-events-auto px-4 py-2 bg-white/20 hover:bg-white/30 text-white rounded-full flex items-center gap-2 backdrop-blur-md transition-all font-bold text-xs shadow-lg cursor-pointer active:scale-95 border border-white/20 font-noto"
            >
              <Download size={16} />
              <span>ছবি ডাউনলোড</span>
            </button>

            {galleryImages.length > 1 && (
              <div className="pointer-events-auto px-3.5 py-1.5 bg-black/50 border border-white/20 text-white text-xs font-black rounded-full backdrop-blur-md">
                {activeGalleryIndex + 1} / {galleryImages.length}
              </div>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setZoomedImage(null);
                setGalleryImages([]);
              }}
              className="pointer-events-auto w-10 h-10 bg-white/20 hover:bg-white/30 text-white rounded-full flex items-center justify-center transition-colors border border-white/20 cursor-pointer active:scale-95"
            >
              <X size={20} />
            </button>
          </div>

          {/* Main Image with Navigation Buttons */}
          <div className="relative max-w-full max-h-[82vh] flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
            {galleryImages.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const prevIndex = activeGalleryIndex > 0 ? activeGalleryIndex - 1 : galleryImages.length - 1;
                  setActiveGalleryIndex(prevIndex);
                  setZoomedImage(galleryImages[prevIndex].url);
                }}
                className="absolute -left-2 sm:-left-12 top-1/2 -translate-y-1/2 w-10 h-10 sm:w-12 sm:h-12 bg-white/20 hover:bg-white/35 active:scale-95 text-white rounded-full flex items-center justify-center backdrop-blur-md border border-white/20 transition-all cursor-pointer z-10 shadow-xl"
                title="পূর্ববর্তী ছবি"
              >
                <ChevronLeft size={24} />
              </button>
            )}

            <img 
              src={zoomedImage} 
              alt="Attachment Preview" 
              className="max-w-full max-h-[80vh] object-contain rounded-2xl shadow-2xl transition-all duration-200" 
            />

            {galleryImages.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const nextIndex = activeGalleryIndex < galleryImages.length - 1 ? activeGalleryIndex + 1 : 0;
                  setActiveGalleryIndex(nextIndex);
                  setZoomedImage(galleryImages[nextIndex].url);
                }}
                className="absolute -right-2 sm:-right-12 top-1/2 -translate-y-1/2 w-10 h-10 sm:w-12 sm:h-12 bg-white/20 hover:bg-white/35 active:scale-95 text-white rounded-full flex items-center justify-center backdrop-blur-md border border-white/20 transition-all cursor-pointer z-10 shadow-xl"
                title="পরবর্তী ছবি"
              >
                <ChevronRight size={24} />
              </button>
            )}
          </div>

          {/* Dots Indicator */}
          {galleryImages.length > 1 && (
            <div className="absolute bottom-5 flex items-center gap-2 z-20 pointer-events-auto" onClick={(e) => e.stopPropagation()}>
              {galleryImages.map((img, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setActiveGalleryIndex(idx);
                    setZoomedImage(img.url);
                  }}
                  className={`transition-all rounded-full ${
                    idx === activeGalleryIndex ? 'w-6 h-2 bg-blue-500' : 'w-2 h-2 bg-white/40 hover:bg-white/70'
                  }`}
                />
              ))}
            </div>
          )}
        </div>
      )}
      </div>
      </div>
    </motion.div>
    )}
  </AnimatePresence>
  {activeVoiceAlert && (
    <InternetVoiceCallOverlay
      isOpen={true}
      audioUrl={activeVoiceAlert.audio_url}
      institutionName={activeVoiceAlert.institution_name}
      title={activeVoiceAlert.title}
      body={activeVoiceAlert.body}
      autoPlay={activeVoiceAlert.autoPlay}
      onAccept={() => {
        if (activeVoiceAlert.id) {
          handleMarkAsRead(activeVoiceAlert.id);
        }
        if (activeVoiceAlert.call_id) {
          fetch('/api/call?action=mark_internet_voice_received', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              call_id: activeVoiceAlert.call_id,
              guardian_phone: getParentPhone(),
              student_id: student?.id || activeStudentId || studentId || null,
            }),
          }).catch(() => {});
        }
      }}
      onClose={() => {
        if (activeVoiceAlert.id) {
          handleMarkAsRead(activeVoiceAlert.id);
        }
        markVoiceAlertDismissed(activeVoiceAlert.call_id || activeVoiceAlert.id);
        setActiveVoiceAlert(null);
      }}
    />
  )}
  </>
  );
};

export default ParentPortal;
