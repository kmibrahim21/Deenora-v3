
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { supabase, smsApi, getAuthHeaders } from 'supabase';
import { Institution, Class, Student, Language, Attendance as AttendanceType, Profile } from 'types';
import { ClipboardList, Users, CheckCircle, XCircle, Clock, Loader2, ArrowLeft, ChevronDown, Save, Calendar, BarChart3, Send, AlertTriangle, FileText, CheckCircle2, AlertCircle, RefreshCw, Settings, TrendingDown, Info, Plus, Trash2, MessageSquare, Download, Phone, CalendarOff, Search, LayoutGrid, ListFilter, Trophy, Copy, Laptop, Cpu, Upload, HardDrive, Wifi, PhoneCall, QrCode } from 'lucide-react';
import { getBengaliDate, getHijriDate, getEventsForDate, getTodayDateString, getTodayMonthString } from '../utils/calendarUtils';
import { sortMadrasahClasses } from 'pages/Classes';
import { t } from 'translations';
import { useOfflineStatus } from 'hooks/useOffline';
import { CacheService } from 'services/cacheService';
import { requestManager, CACHE_TTLS } from 'services/RequestManager';
import { OfflineService } from '../services/OfflineService';
import { SupabaseWrapper } from 'services/supabaseWrapper';
import { SyncEngine } from 'services/syncEngine';
import { NotificationService } from 'services/NotificationService';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { generateAttendanceReportPDF } from '../utils/pdfGenerator';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { SmartDatePicker } from '../components/common/SmartDatePicker';
import { CompactMonthPicker } from '../components/finance/CompactMonthPicker';
import {
  hasInternetVoicePermission,
  getInternetVoiceFeatureConfig,
  sendInternetVoiceBroadcast,
} from '../utils/internetVoiceCall';
import { SelectedSmsTemplatePayload } from '../components/sms/SmsReadyTemplatesPicker';
import SmsTemplatePickerModal from '../components/sms/SmsTemplatePickerModal';
import VoiceTemplatePickerModal from '../components/voice/VoiceTemplatePickerModal';
import { DEFAULT_GLOBAL_SMS_TEMPLATES } from '../constants/defaultSmsTemplates';
import { ShortcodeService } from 'services/ShortcodeService';
import { getSmsLengthInfo } from 'utils/smsUtils';
import { QrAttendanceScannerModal } from '../components/attendance/QrAttendanceScannerModal';
import { fetchBatchStudentIdsWithExtras, isCoachingInstitution } from '../utils/coachingHelper';
import { fetchStudentsForAcademicYear } from '../utils/historicalYearStudents';
import { invalidateExamAttendanceStatsCache } from '../utils/examAttendanceStats';

const DAILY_ATT_CACHE_TTL_MS = 30 * 1000; // 30 seconds short cache for routine class switches
const dailyAttendanceCache = new Map<string, { rows: any[]; expiresAt: number }>();

const hydrateMissingAttendanceStudents = async (
  institutionId: string,
  studentMap: Map<string, any>,
  attRows: any[],
  selectCols: string
) => {
  const missingIds = Array.from(
    new Set(
      (attRows || [])
        .map((r: any) => String(r?.student_id || ''))
        .filter((id) => id && !studentMap.has(id))
    )
  );
  if (missingIds.length === 0) return;
  for (let i = 0; i < missingIds.length; i += 200) {
    const chunk = missingIds.slice(i, i + 200);
    const { data: extraRows } = await supabase
      .from('students')
      .select(selectCols)
      .eq('institution_id', institutionId)
      .in('id', chunk);
    (extraRows || []).forEach((s: any) => {
      if (s?.id && !studentMap.has(s.id)) studentMap.set(s.id, s);
    });
  }
};

const formatPunchTimeLabel = (timeStr?: string | null): string => {
  if (!timeStr) return '';
  const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return String(timeStr);
  let hours = parseInt(match[1], 10);
  const mins = match[2];
  const suffix = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${String(hours).padStart(2, '0')}:${mins} ${suffix}`;
};

interface AttendanceProps {
  lang: Language;
  madrasah: Institution | null;
  onBack: () => void;
  userId: string;
  profile?: Profile | null;
  activeYear?: any;
  isViewingArchivedYear?: boolean;
  archivedReadOnly?: boolean;
  viewedAcademicYear?: any;
  realActiveAcademicYear?: any;
  onReturnToActiveYear?: () => void;
  triggerRefresh?: () => void;
}

const findMatchingAttendance = (records: any[], studentId: string, currentSession: string, sessionsList: any[]) => {
  if (!records || records.length === 0) return null;
  const studentRecords = records.filter(r => r.student_id === studentId);
  if (studentRecords.length === 0) return null;

  // 1. Exact match on session string
  let match = studentRecords.find(r => r.session === currentSession);
  if (match) return match;

  const isFirstSession = currentSession === 'morning' || (sessionsList && sessionsList.length > 0 && currentSession === sessionsList[0]?.id);
  const isSecondSession = currentSession === 'afternoon' || (sessionsList && sessionsList.length > 1 && currentSession === sessionsList[1]?.id);

  // 2. Session name / alias / null / daily fallback
  if (isFirstSession) {
    match = studentRecords.find(r => r.session === 'morning' || (sessionsList && sessionsList.length > 0 && r.session === sessionsList[0]?.id));
    if (match) return match;
    match = studentRecords.find(r => !r.session || r.session === 'daily' || r.session === 'all');
    if (match) return match;
  } else if (isSecondSession) {
    match = studentRecords.find(r => r.session === 'afternoon' || (sessionsList && sessionsList.length > 1 && r.session === sessionsList[1]?.id));
    if (match) return match;
  } else if (currentSession === 'daily' || currentSession === 'all') {
    match = studentRecords.find(r => !r.session || r.session === 'daily');
    if (match) return match;
    return studentRecords[0];
  }

  // 3. Fallback: ONLY run when class has <= 1 session OR currentSession is 'daily'/'all'
  const isMultiSessionClass = Boolean(sessionsList && sessionsList.length > 1);
  if (!isMultiSessionClass || currentSession === 'daily' || currentSession === 'all') {
    if (studentRecords.length === 1) {
      return studentRecords[0];
    }
  }

  return null;
};

const Attendance: React.FC<AttendanceProps> = ({
  lang,
  madrasah,
  onBack,
  userId,
  profile,
  activeYear,
  isViewingArchivedYear = false,
  archivedReadOnly,
  viewedAcademicYear,
  realActiveAcademicYear,
  onReturnToActiveYear,
  triggerRefresh
}) => {
  const effectiveArchivedReadOnly =
    archivedReadOnly !== undefined ? Boolean(archivedReadOnly) : Boolean(isViewingArchivedYear);
  const isTeacher = profile?.role === 'teacher';
  const canManageAttendance = !isTeacher || Boolean(profile?.permissions?.can_manage_attendance);
  const qrAttendanceEnabled = useMemo(() => {
    let cfg: any = madrasah?.config_json;
    if (typeof cfg === 'string') {
      try {
        cfg = JSON.parse(cfg);
      } catch {
        cfg = {};
      }
    }
    return cfg?.modules?.qr_attendance === true;
  }, [madrasah?.config_json]);
  const canUseQrOnly = isTeacher && !canManageAttendance && Boolean(profile?.permissions?.can_use_qr_attendance) && qrAttendanceEnabled;
  const canUseQrScanner = (canManageAttendance || canUseQrOnly) && qrAttendanceEnabled && !effectiveArchivedReadOnly;
  const isDark = madrasah?.theme === 'dark';

  if (!canManageAttendance && !canUseQrOnly) {
    return (
      <div className="flex flex-col items-center justify-center h-[60vh] text-center p-6">
        <AlertCircle size={60} className="text-red-500 mb-4" />
        <h2 className="text-xl font-black text-slate-800 mb-2">
          {lang === 'bn' ? 'আপনার অনুমতি নেই' : 'Access Denied'}
        </h2>
        <p className="text-slate-500 mb-6">
          {lang === 'bn' 
            ? 'আপনার এই মডিউলটি ব্যবহার করার অনুমতি নেই। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।' 
            : 'You do not have permission to access this module. Please contact your administrator.'}
        </p>
        <button onClick={onBack} className="px-8 py-3 bg-slate-800 text-white rounded-full font-black">
          {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
        </button>
      </div>
    );
  }

  const isOnline = useOfflineStatus();
  const [activeTab, setActiveTab] = useState<'daily' | 'report'>('daily');
  const [classes, setClasses] = useState<Class[]>([]);
  const [allClassesMap, setAllClassesMap] = useState<Record<string, string>>({});
  const [selectedClass, setSelectedClass] = useState<Class | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [extraBatchStudentIds, setExtraBatchStudentIds] = useState<Set<string>>(new Set());
  const [attendance, setAttendance] = useState<Record<string, 'present' | 'absent' | 'late' | 'half_day' | 'leave'>>({});
  const [arrivalTime, setArrivalTime] = useState<Record<string, string>>({});
  const [reportData, setReportData] = useState<any[]>([]);
  const [reportType, setReportType] = useState<'daily' | 'monthly' | 'yearly'>('daily');
  const [reportView, setReportView] = useState<'list' | 'analytics'>('list');
  const [reportSearchQuery, setReportSearchQuery] = useState('');
  const [reportDisplayMode, setReportDisplayMode] = useState<'table' | 'cards'>('table');

  const getRankBadgeLabel = (rank: number, l: Language) => {
    if (l !== 'bn') return `#${rank}`;
    const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
    const toBn = (n: number) => String(n).replace(/[0-9]/g, d => bnDigits[parseInt(d)]);
    if (rank === 1) return '১ম';
    if (rank === 2) return '২য়';
    if (rank === 3) return '৩য়';
    if (rank === 4) return '৪র্থ';
    if (rank === 5) return '৫ম';
    if (rank === 6) return '৬ষ্ঠ';
    if (rank === 7) return '৭ম';
    if (rank === 8) return '৮ম';
    if (rank === 9) return '৯ম';
    if (rank === 10) return '১০ম';
    return `${toBn(rank)}তম`;
  };

  const processedReportData = useMemo(() => {
    if (!reportData || reportData.length === 0) return [];

    const withPct = reportData.map(item => {
      const late = Number(item.late_days || item.late || 0);
      const present = Number(item.present_days || item.present || 0);
      const half = Number(item.half_days || item.half || 0);
      const leave = Number(item.leave_days || item.leave || 0);
      const absent = Number(item.absent_days || item.absent || 0);
      const total = Number(item.total_days || item.total || 0);

      const attended = present + late + (half * 0.5);
      const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((attended / total) * 100))) : 0;
      
      const cls = classes.find(c => c.id === item.class_id);
      return {
        ...item,
        late_days: late,
        present_days: present,
        half_days: half,
        leave_days: leave,
        absent_days: absent,
        total_days: total,
        pct,
        class_name: cls?.class_name || item.class_name || ''
      };
    });

    // Dense Ranking (1, 2, 2, 3) based on percentage descending
    const sortedByPct = [...withPct].sort((a, b) => b.pct - a.pct);
    let currentRank = 1;
    sortedByPct.forEach((item, index) => {
      if (index > 0) {
        if (item.pct !== sortedByPct[index - 1].pct) {
          currentRank++;
        }
      }
      item.rank = currentRank;
    });

    const rankMap = new Map<string, number>();
    sortedByPct.forEach(item => rankMap.set(item.student_id, item.rank));

    return withPct.map(item => ({
      ...item,
      rank: rankMap.get(item.student_id) || 1
    }));
  }, [reportData, classes]);

  const filteredReportData = useMemo(() => {
    if (!reportSearchQuery.trim()) return processedReportData;
    const q = reportSearchQuery.toLowerCase().trim();
    return processedReportData.filter(item => 
      item.student_name?.toLowerCase().includes(q) || 
      String(item.roll || '').includes(q) ||
      item.class_name?.toLowerCase().includes(q)
    );
  }, [processedReportData, reportSearchQuery]);
  const [selectedYear, setSelectedYear] = useState(activeYear?.start_date ? activeYear.start_date.slice(0, 4) : new Date().getFullYear().toString());
  const [reportDate, setReportDate] = useState(getTodayDateString());
  const [dailyAbsentees, setDailyAbsentees] = useState<any[]>([]);
  const [dailyAllStudents, setDailyAllStudents] = useState<any[]>([]);
  const [dailyFilter, setDailyFilter] = useState<'all' | 'present' | 'absent' | 'late' | 'leave' | 'half_day'>('absent');
  const [attendanceNotTaken, setAttendanceNotTaken] = useState(false);

  const onlyAbsents = dailyAbsentees.filter(a => a.final_status === 'absent' || a.final_status === 'half_day');
  const lateCount = dailyAbsentees.filter(a => a.final_status === 'late').length;
  const leaveCount = dailyAbsentees.filter(a => a.final_status === 'leave').length;
  const halfDayCount = dailyAbsentees.filter(a => a.final_status === 'half_day').length;

  const totalDailyStudents = dailyAllStudents.length;
  const dailyPresentCount = dailyAllStudents.filter(s => s.final_status === 'present').length;
  const dailyAbsentOnlyCount = dailyAllStudents.filter(s => s.final_status === 'absent').length;
  const dailyAttended = dailyPresentCount + lateCount + (halfDayCount * 0.5);
  const dailyPct = totalDailyStudents > 0 ? Math.round((dailyAttended / totalDailyStudents) * 100) : 0;

  const filteredDailyStudents = useMemo(() => {
    if (dailyFilter === 'all') return dailyAllStudents;
    if (dailyFilter === 'present') return dailyAllStudents.filter(s => s.final_status === 'present' || s.final_status === 'late');
    if (dailyFilter === 'absent') return dailyAllStudents.filter(s => s.final_status === 'absent');
    if (dailyFilter === 'late') return dailyAllStudents.filter(s => s.final_status === 'late');
    if (dailyFilter === 'leave') return dailyAllStudents.filter(s => s.final_status === 'leave');
    if (dailyFilter === 'half_day') return dailyAllStudents.filter(s => s.final_status === 'half_day');
    return dailyAllStudents;
  }, [dailyAllStudents, dailyFilter]);
  
  const [loading, setLoading] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (activeYear) {
      const yearStr = activeYear.start_date ? activeYear.start_date.slice(0, 4) : new Date().getFullYear().toString();
      setSelectedYear(yearStr);

      const todayStr = getTodayDateString();
      if (todayStr.startsWith(yearStr)) {
        setReportDate(todayStr);
        setDate(todayStr);
        setSelectedMonth(getTodayMonthString());
      } else {
        const yearStartDate = activeYear.start_date || `${yearStr}-01-01`;
        setReportDate(yearStartDate);
        setDate(yearStartDate);
        setSelectedMonth(`${yearStr}-01`);
      }
    }
  }, [activeYear?.id, activeYear?.start_date]);

  useEffect(() => {
    setIsMounted(true);
  }, []);
  const [sendingAlerts, setSendingAlerts] = useState(false);
  const isSendingAlertsRef = useRef(false);
  const [downloadingReport, setDownloadingReport] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [showClassDropdown, setShowClassDropdown] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [sessions, setSessions] = useState<{ id: string; name: string }[]>([]);
  const [settingsClassId, setSettingsClassId] = useState<string>('global');
  const [copiedId, setCopiedId] = useState(false);
  
  // Biometric Machine Modal States (Isolated per Brand)
  const [showBiometricModal, setShowBiometricModal] = useState(false);
  const [showQrScannerModal, setShowQrScannerModal] = useState(false);
  const [biometricBrandTab, setBiometricBrandTab] = useState<'zkteco' | 'vnotify' | 'hikvision'>('zkteco');
  const [zkSubTab, setZkSubTab] = useState<'adms' | 'non_adms'>('adms');
  const [agentDeviceIp, setAgentDeviceIp] = useState('192.168.0.201');

  // Isolated per-brand Serial Number inputs & results
  const [zkSn, setZkSn] = useState('');
  const [zkTestResult, setZkTestResult] = useState<any>(null);
  const [zkQueueResult, setZkQueueResult] = useState<any>(null);

  const [vnotifySn, setVnotifySn] = useState('');
  const [vnotifyTestResult, setVnotifyTestResult] = useState<any>(null);
  const [vnotifyQueueResult, setVnotifyQueueResult] = useState<any>(null);

  const [hikSn, setHikSn] = useState('');
  const [hikTestResult, setHikTestResult] = useState<any>(null);

  const [testingConn, setTestingConn] = useState(false);
  const [testingSnTarget, setTestingSnTarget] = useState<string | null>(null);
  const [savingDevice, setSavingDevice] = useState(false);
  const [deletingDeviceSn, setDeletingDeviceSn] = useState<string | null>(null);
  const [queueingUsers, setQueueingUsers] = useState(false);

  // Derived list of all registered biometric devices from madrasah config (defaulting brand to 'zkteco')
  const registeredDevices: Array<{ sn: string; name: string; brand: 'zkteco' | 'vnotify' | 'hikvision'; added_at?: string }> = useMemo(() => {
    const raw = (madrasah?.config_json as any)?.biometric_devices || [];
    const arr = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    return arr.map((item: any) => {
      if (typeof item === 'string') {
        return { sn: item.trim().toUpperCase(), name: 'ZKTeco ADMS Device', brand: 'zkteco' as const };
      }
      const brandVal: 'zkteco' | 'vnotify' | 'hikvision' =
        item?.brand === 'vnotify' ? 'vnotify' : item?.brand === 'hikvision' ? 'hikvision' : 'zkteco';
      return {
        sn: (item?.sn || item?.id || item?.device_sn || '').toString().trim().toUpperCase(),
        name: item?.name || (brandVal === 'vnotify' ? 'Vnotify.ai Device' : brandVal === 'hikvision' ? 'Hikvision Terminal' : 'ZKTeco ADMS Device'),
        brand: brandVal,
        added_at: item?.added_at
      };
    }).filter(d => Boolean(d.sn));
  }, [(madrasah?.config_json as any)?.biometric_devices]);

  const zkDevices = useMemo(
    () => registeredDevices.filter(d => d.brand === 'zkteco' || !d.brand),
    [registeredDevices]
  );
  const vnotifyDevices = useMemo(
    () => registeredDevices.filter(d => d.brand === 'vnotify'),
    [registeredDevices]
  );
  const hikvisionDevices = useMemo(
    () => registeredDevices.filter(d => d.brand === 'hikvision'),
    [registeredDevices]
  );

  const testBiometricConnection = async (
    snToTestParam?: string,
    brand: 'zkteco' | 'vnotify' | 'hikvision' = biometricBrandTab
  ) => {
    const fallbackSn = brand === 'vnotify' ? vnotifySn : brand === 'hikvision' ? hikSn : zkSn;
    const snTarget = (snToTestParam || fallbackSn || '').trim().toUpperCase();
    if (!snTarget) return;

    setTestingConn(true);
    setTestingSnTarget(snTarget);
    if (brand === 'vnotify') setVnotifyTestResult(null);
    else if (brand === 'hikvision') setHikTestResult(null);
    else setZkTestResult(null);

    try {
      const res = await fetch(`/api/iclock?sn=${encodeURIComponent(snTarget)}`);
      const data = await res.json();
      if (brand === 'vnotify') {
        setVnotifyTestResult(data);
        if (snToTestParam && snToTestParam !== vnotifySn) setVnotifySn(snToTestParam);
      } else if (brand === 'hikvision') {
        setHikTestResult(data);
        if (snToTestParam && snToTestParam !== hikSn) setHikSn(snToTestParam);
      } else {
        setZkTestResult(data);
        if (snToTestParam && snToTestParam !== zkSn) setZkSn(snToTestParam);
      }
    } catch (err: any) {
      const errPayload = { success: false, error: err.message || 'কানেকশন টেস্ট ব্যর্থ হয়েছে' };
      if (brand === 'vnotify') setVnotifyTestResult(errPayload);
      else if (brand === 'hikvision') setHikTestResult(errPayload);
      else setZkTestResult(errPayload);
    } finally {
      setTestingConn(false);
      setTestingSnTarget(null);
    }
  };

  const handleSaveDeviceSn = async (
    snToSave?: string,
    brand: 'zkteco' | 'vnotify' | 'hikvision' = biometricBrandTab
  ) => {
    const fallbackSn = brand === 'vnotify' ? vnotifySn : brand === 'hikvision' ? hikSn : zkSn;
    const cleanSn = (snToSave || fallbackSn || '').trim().toUpperCase();
    if (!cleanSn) {
      alert(lang === 'bn' ? 'অনুগ্রহ করে মেশিনের সিরিয়াল নম্বর (SN) লিখুন।' : 'Please enter machine Serial Number (SN).');
      return;
    }
    if (!madrasah?.id) return;
    setSavingDevice(true);
    try {
      const currentConfig = (madrasah.config_json as any) || {};
      const rawList = currentConfig.biometric_devices || [];
      const currentList = Array.isArray(rawList) ? rawList : (rawList ? [rawList] : []);

      const defaultName =
        brand === 'vnotify'
          ? 'Vnotify.ai Device'
          : brand === 'hikvision'
            ? 'Hikvision Terminal'
            : 'ZKTeco ADMS Device';

      const existingSns = new Set(
        currentList.map((d: any) => (typeof d === 'string' ? d : d?.sn || d?.id || '').toString().trim().toUpperCase())
      );

      let updatedList;
      if (existingSns.has(cleanSn)) {
        updatedList = currentList.map((d: any) => {
          const s = (typeof d === 'string' ? d : d?.sn || d?.id || '').toString().trim().toUpperCase();
          if (s === cleanSn) {
            return typeof d === 'string'
              ? { sn: cleanSn, name: defaultName, brand, added_at: new Date().toISOString() }
              : { ...d, sn: cleanSn, name: d?.name || defaultName, brand };
          }
          return d;
        });
      } else {
        updatedList = [
          ...currentList,
          { sn: cleanSn, name: defaultName, brand, added_at: new Date().toISOString() }
        ];
      }

      const updatedConfig = {
        ...currentConfig,
        biometric_devices: updatedList
      };

      const { error } = await supabase
        .from('institutions')
        .update({ config_json: updatedConfig })
        .eq('id', madrasah.id);

      if (error) throw error;

      const cachedProfile = OfflineService.getCache('profile');
      if (cachedProfile && cachedProfile.madrasah) {
        OfflineService.setCache('profile', {
          ...cachedProfile,
          madrasah: {
            ...cachedProfile.madrasah,
            config_json: updatedConfig
          }
        });
      }
      await requestManager.invalidatePattern('institution');
      await requestManager.invalidatePattern('institutions');

      if (triggerRefresh) triggerRefresh();

      // Automatically test connection after saving
      await testBiometricConnection(cleanSn, brand);

      setSuccessTitle(lang === 'bn' ? 'ডিভাইস রেজিস্টার সম্পন্ন!' : 'Device Registered!');
      setSuccessMessage(lang === 'bn' 
        ? `মেশিন SN "${cleanSn}" সফলভাবে ডাটাবেজে রেজিস্টার ও সেভ করা হয়েছে। এখন মেশিন থেকে সরাসরি ক্লাউডে হাজিরা জমা হবে।` 
        : `Machine SN "${cleanSn}" successfully registered.`);
      setShowSuccessModal(true);
    } catch (err: any) {
      setErrorTitle(lang === 'bn' ? 'ডিভাইস সেভ ব্যর্থ' : 'Failed to Save Device');
      setErrorDetails(err.message || 'Unknown error');
      setShowErrorModal(true);
    } finally {
      setSavingDevice(false);
    }
  };

  const handleDeleteDeviceSn = async (
    snToDelete: string,
    brand: 'zkteco' | 'vnotify' | 'hikvision' = biometricBrandTab
  ) => {
    if (!confirm(lang === 'bn' ? `আপনি কি নিশ্চিত যে "${snToDelete}" ডিভাইসটি মুছে ফেলতে চান?` : `Remove device "${snToDelete}"?`)) return;
    if (!madrasah?.id) return;
    setDeletingDeviceSn(snToDelete);
    try {
      const currentConfig = (madrasah.config_json as any) || {};
      const rawList = currentConfig.biometric_devices || [];
      const currentList = Array.isArray(rawList) ? rawList : (rawList ? [rawList] : []);

      const updatedList = currentList.filter((d: any) => {
        const s = (typeof d === 'string' ? d : d?.sn || d?.id || '').toString().trim().toUpperCase();
        return s !== snToDelete.toUpperCase();
      });

      const updatedConfig = {
        ...currentConfig,
        biometric_devices: updatedList
      };

      const { error } = await supabase
        .from('institutions')
        .update({ config_json: updatedConfig })
        .eq('id', madrasah.id);

      if (error) throw error;

      const cachedProfile = OfflineService.getCache('profile');
      if (cachedProfile && cachedProfile.madrasah) {
        OfflineService.setCache('profile', {
          ...cachedProfile,
          madrasah: {
            ...cachedProfile.madrasah,
            config_json: updatedConfig
          }
        });
      }
      await requestManager.invalidatePattern('institution');
      await requestManager.invalidatePattern('institutions');

      if (triggerRefresh) triggerRefresh();
      const upperDel = snToDelete.toUpperCase();
      if (brand === 'vnotify' && vnotifySn.trim().toUpperCase() === upperDel) {
        setVnotifyTestResult(null);
      } else if (brand === 'hikvision' && hikSn.trim().toUpperCase() === upperDel) {
        setHikTestResult(null);
      } else if (zkSn.trim().toUpperCase() === upperDel) {
        setZkTestResult(null);
      }
    } catch (err: any) {
      setErrorTitle(lang === 'bn' ? 'ডিভাইস মুছতে ব্যর্থ' : 'Failed to Delete Device');
      setErrorDetails(err.message || 'Unknown error');
      setShowErrorModal(true);
    } finally {
      setDeletingDeviceSn(null);
    }
  };

  const handlePushStudentsToAdms = async (snToPush?: string, brand: 'zkteco' | 'vnotify' = 'zkteco') => {
    const targetSn = (
      snToPush ||
      (brand === 'vnotify' ? (vnotifySn || vnotifyDevices[0]?.sn) : (zkSn || zkDevices[0]?.sn)) ||
      ''
    ).trim().toUpperCase();
    if (!targetSn) {
      alert(lang === 'bn' ? 'অনুগ্রহ করে প্রথমে মেশিনের সিরিয়াল নম্বর (SN) ইনপুট অথবা রেজিস্টার করুন।' : 'Please enter or select a machine Serial Number (SN).');
      return;
    }
    if (!madrasah?.id) return;
    setQueueingUsers(true);
    if (brand === 'vnotify') setVnotifyQueueResult(null);
    else setZkQueueResult(null);
    try {
      const res = await fetch(`/api/iclock?action=queue_users&institution_id=${encodeURIComponent(madrasah.id)}&sn=${encodeURIComponent(targetSn)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (brand === 'vnotify') setVnotifyQueueResult(data);
      else setZkQueueResult(data);
      if (data.success) {
        setSuccessTitle(lang === 'bn' ? 'ক্লাউড কিউতে ডাটা জমা হয়েছে!' : 'Users Queued Successfully!');
        setSuccessMessage(lang === 'bn' 
          ? (data.message || `সফলভাবে শিক্ষার্থীদের তথ্য ক্লাউড কিউতে যুক্ত করা হয়েছে! ZKTeco ADMS মেশিনটি অনলাইন থাকলে পরবর্তী ১ মিনিটের মধ্যে স্বয়ংক্রিয়ভাবে সকল তথ্য গ্রহণ করে নিবে।`)
          : 'User data successfully queued for ADMS push.');
        setShowSuccessModal(true);
      } else {
        throw new Error(data.error || data.message || 'Failed to queue users');
      }
    } catch (err: any) {
      setErrorTitle(lang === 'bn' ? 'ক্লাউড পুশ ব্যর্থ' : 'Cloud Push Failed');
      setErrorDetails(err.message || 'Unknown error');
      setShowErrorModal(true);
    } finally {
      setQueueingUsers(false);
    }
  };
  const [settingsSessions, setSettingsSessions] = useState<{ id: string; name: string }[]>([]);
  const [testingNonAdms, setTestingNonAdms] = useState(false);
  const [nonAdmsResult, setNonAdmsResult] = useState<any>(null);

  const checkNonAdmsStatus = async () => {
    if (!madrasah?.id) return;
    setTestingNonAdms(true);
    setNonAdmsResult(null);
    try {
      const res = await fetch(`/api/iclock?institution_id=${encodeURIComponent(madrasah.id)}&sn=PC_AGENT_${encodeURIComponent(madrasah.id)}`);
      const data = await res.json();
      setNonAdmsResult(data);
      // Invalidate attendance query cache so today's attendance table updates
      requestManager.invalidatePattern(/attendance/);
      if (selectedClass && madrasah) {
        if (activeTab === 'daily') {
          if (selectedClass.id !== 'all') {
            fetchStudents(selectedClass.id);
            fetchDayEvents();
          }
        } else {
          fetchReport(selectedClass.id);
        }
      }
    } catch (err: any) {
      setNonAdmsResult({ success: false, error: err.message || 'স্ট্যাটাস চেক ব্যর্থ হয়েছে' });
    } finally {
      setTestingNonAdms(false);
    }
  };
  const [newSessionName, setNewSessionName] = useState('');
  const [startTime, setStartTime] = useState(madrasah?.config_json?.attendance_settings?.start_time || '08:00');
  const [endTime, setEndTime] = useState(madrasah?.config_json?.attendance_settings?.end_time || '14:00');
  const [halfDayTime, setHalfDayTime] = useState(madrasah?.config_json?.attendance_settings?.half_day_time || '12:00');
  const [fullDayTime, setFullDayTime] = useState(madrasah?.config_json?.attendance_settings?.full_day_time || '14:00');
  const [lateGraceMinutes, setLateGraceMinutes] = useState<number>(
    Number((madrasah?.config_json as any)?.attendance_settings?.late_grace_minutes ?? 10)
  );
  const [checkoutEnabled, setCheckoutEnabled] = useState<boolean>(
    Boolean((madrasah?.config_json as any)?.attendance_settings?.checkout_enabled)
  );
  const [checkoutMinGapMinutes, setCheckoutMinGapMinutes] = useState<number>(
    Math.max(5, Number((madrasah?.config_json as any)?.attendance_settings?.checkout_min_gap_minutes ?? 60))
  );
  const [checkoutAfterTime, setCheckoutAfterTime] = useState<string>(
    String((madrasah?.config_json as any)?.attendance_settings?.checkout_after_time || '')
  );
  const [checkoutSmsEnabled, setCheckoutSmsEnabled] = useState<boolean>(
    Boolean((madrasah?.config_json as any)?.attendance_settings?.checkout_sms_enabled)
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [date, setDate] = useState(getTodayDateString());
  const [selectedSession, setSelectedSession] = useState<string>('all');
  const [selectedMonth, setSelectedMonth] = useState(getTodayMonthString()); 
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [dayEvents, setDayEvents] = useState<any[]>([]);
  const [existingAttRecords, setExistingAttRecords] = useState<any[]>([]);
  const [isHoliday, setIsHoliday] = useState(false);
  const [showShortcodes, setShowShortcodes] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successTitle, setSuccessTitle] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Enhanced Modal States
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [confirmData, setConfirmData] = useState<{
    title: string;
    message: string;
    icon: 'sms' | 'voice' | 'alert';
    action: () => void;
    color: string;
  } | null>(null);

  const [showErrorModal, setShowErrorModal] = useState(false);
  const [errorTitle, setErrorTitle] = useState('');
  const [errorDetails, setErrorDetails] = useState('');

  // New states for SMS and Voice Templates
  const [smsTemplates, setSmsTemplates] = useState<any[]>([]);
  const [globalSmsTemplates, setGlobalSmsTemplates] = useState<any[]>([]);
  const [selectedSmsTemplateId, setSelectedSmsTemplateId] = useState<string>(
    `default-global-attendance-absent:${lang === 'en' ? 'en_short' : 'bn_short'}`
  );
  const [selectedSmsTemplateTitle, setSelectedSmsTemplateTitle] = useState<string>(
    lang === 'en' ? 'Attendance Absent' : 'অনুপস্থিতি বার্তা'
  );
  const [attendanceSmsMessage, setAttendanceSmsMessage] = useState<string>(() => {
    const def = DEFAULT_GLOBAL_SMS_TEMPLATES.find((d) => d.key === 'attendance_absent');
    if (!def) return '';
    return lang === 'en' ? def.variants.en_short : def.variants.bn_short;
  });
  const [loadedAttendanceGlobalMeta, setLoadedAttendanceGlobalMeta] = useState<{ title: string; originalBody: string } | null>(() => {
    const def = DEFAULT_GLOBAL_SMS_TEMPLATES.find((d) => d.key === 'attendance_absent');
    if (!def) return null;
    return {
      title: lang === 'en' ? def.title_en : def.title_bn,
      originalBody: lang === 'en' ? def.variants.en_short : def.variants.bn_short,
    };
  });
  const [savingAttendanceCustomTpl, setSavingAttendanceCustomTpl] = useState(false);
  const [savedAttendanceCustomTplMsg, setSavedAttendanceCustomTplMsg] = useState(false);
  const [voiceTemplates, setVoiceTemplates] = useState<any[]>([]);
  const [voiceDurations, setVoiceDurations] = useState<{ [id: string]: number }>({});

  useEffect(() => {
    voiceTemplates.forEach((v) => {
      if (v.id && v.file_url && !voiceDurations[v.id]) {
        const audio = new Audio(v.file_url);
        audio.onloadedmetadata = () => {
          if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
            setVoiceDurations(prev => ({ ...prev, [v.id]: Math.ceil(audio.duration) }));
          }
        };
      }
    });
  }, [voiceTemplates]);

  const getPulsesForVoice = (voiceId: string) => {
    const duration = voiceDurations[voiceId] || 0;
    if (duration > 30) {
      return Math.min(2, Math.ceil(duration / 30));
    }
    return 1;
  };
  const [selectedVoiceTemplateId, setSelectedVoiceTemplateId] = useState<string>('');
  const [showSmsTemplateDropdown, setShowSmsTemplateDropdown] = useState(false);
  const [showVoiceTemplateDropdown, setShowVoiceTemplateDropdown] = useState(false);
  const [sendingVoiceAlerts, setSendingVoiceAlerts] = useState(false);
  const [sendingInternetVoiceAlerts, setSendingInternetVoiceAlerts] = useState(false);
  const [walletBalance, setWalletBalance] = useState(madrasah?.balance || 0);
  const [voiceRate, setVoiceRate] = useState(madrasah?.voice_rate || 0.45);

  const canUseInternetVoiceCall = useMemo(
    () => hasInternetVoicePermission(madrasah, Boolean((madrasah as any)?.is_super_admin)),
    [madrasah]
  );

  const internetVoiceConfig = useMemo(
    () => getInternetVoiceFeatureConfig(madrasah),
    [madrasah]
  );

  const approvedAttendanceInternetVoice = useMemo(() => {
    if (!internetVoiceConfig.attendanceTemplateId) return null;
    return (
      voiceTemplates.find(
        (v) =>
          v.id === internetVoiceConfig.attendanceTemplateId &&
          (v.admin_status || v.provider_status || 'approved') === 'approved'
      ) || null
    );
  }, [voiceTemplates, internetVoiceConfig.attendanceTemplateId]);

  const availableShortcodes = [
    { code: '{student_name}', label: lang === 'bn' ? 'শিক্ষার্থীর নাম' : 'Student Name' },
    { code: '{teacher_name}', label: lang === 'bn' ? 'শিক্ষকের নাম' : 'Teacher Name' },
    { code: '{institution_name}', label: lang === 'bn' ? 'প্রতিষ্ঠানের নাম' : 'Institution Name' },
  ];

  useEffect(() => {
    const initVoiceRate = async () => {
      let r = madrasah?.voice_rate;
      if (!r) {
        try {
          const { data } = await supabase.from('system_settings').select('voice_rate').eq('id', '00000000-0000-0000-0000-000000000001').single();
          r = data?.voice_rate || 0.45;
        } catch(e) {
          r = 0.45;
        }
      }
      setVoiceRate(r);
    };

    if (madrasah) {
      fetchClasses();
      fetchSmsTemplates();
      fetchVoiceTemplates();
      setWalletBalance(madrasah.balance || 0);
      initVoiceRate();
    }
  }, [madrasah?.id, madrasah?.voice_rate, madrasah?.balance]);

  const fetchSmsTemplates = async () => {
    if (!madrasah) return;
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/sms', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'get_templates', institutionId: madrasah.id }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setSmsTemplates(Array.isArray(json.templates) ? json.templates : []);
        setGlobalSmsTemplates(Array.isArray(json.globalTemplates) ? json.globalTemplates : []);
        return;
      }
    } catch (err) {
      console.warn('Attendance API get_templates fallback:', err);
    }
    const { data } = await requestManager.cachedFetch(
      'sms_templates',
      (q: any) => q.select('*').eq('institution_id', madrasah.id).order('created_at', { ascending: false }),
      `sms_templates:${madrasah.id}`
    );
    if (data) setSmsTemplates(data);
  };

  const handleSelectAttendanceSmsTemplate = (payload: SelectedSmsTemplatePayload) => {
    setSelectedSmsTemplateId(payload.id);
    setSelectedSmsTemplateTitle(payload.title);
    setAttendanceSmsMessage(payload.body);
    setLoadedAttendanceGlobalMeta(
      payload.isGlobal ? { title: payload.title, originalBody: payload.body } : null
    );
    setSavedAttendanceCustomTplMsg(false);
    setShowSmsTemplateDropdown(false);
  };

  const handleSaveAttendanceSmsAsMyTemplate = async () => {
    if (!madrasah || !attendanceSmsMessage.trim() || savingAttendanceCustomTpl) return;
    setSavingAttendanceCustomTpl(true);
    try {
      const titleToSave = (
        loadedAttendanceGlobalMeta?.title ||
        selectedSmsTemplateTitle ||
        (lang === 'bn' ? 'হাজিরা কাস্টম SMS' : 'Attendance Custom SMS')
      ).trim();
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/sms', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'save_template',
          targetInstitutionId: madrasah.id,
          title: titleToSave,
          body: attendanceSmsMessage.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save template');
      setLoadedAttendanceGlobalMeta(null);
      setSavedAttendanceCustomTplMsg(true);
      await fetchSmsTemplates();
      setTimeout(() => setSavedAttendanceCustomTplMsg(false), 3000);
    } catch (err: any) {
      setErrorTitle(lang === 'bn' ? 'টেমপ্লেট সেভ ব্যর্থ' : 'Save Failed');
      setErrorDetails(err.message || 'Could not save template');
      setShowErrorModal(true);
    } finally {
      setSavingAttendanceCustomTpl(false);
    }
  };

  const fetchVoiceTemplates = async () => {
    if (!madrasah) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/awaj?action=templates&institution_id=${encodeURIComponent(madrasah.id)}`, { headers });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.templates)) {
          setVoiceTemplates(json.templates);
          return;
        }
      }
    } catch (e) {
      console.warn('Backend voice templates fallback error:', e);
    }
    let { data, error } = await requestManager.cachedFetch(
      'voice_templates',
      (q: any) =>
        q
          .select('*')
          .or(`institution_id.eq.${madrasah.id},and(institution_id.is.null,admin_status.eq.approved),and(institution_id.is.null,status.eq.approved)`)
          .order('created_at', { ascending: false }),
      `voice_templates:${madrasah.id}:with_global`
    );
    if (error && (error.code === '42703' || String(error.message || '').toLowerCase().includes('status'))) {
      ({ data } = await supabase
        .from('voice_templates')
        .select('*')
        .or(`institution_id.eq.${madrasah.id},and(institution_id.is.null,admin_status.eq.approved)`)
        .order('created_at', { ascending: false }));
    }
    if (data) {
      setVoiceTemplates(
        data.map((row: any) => ({
          ...row,
          is_global: row.institution_id === null || String(row.provider_voice_name || '').startsWith('[GLOBAL] ')
        }))
      );
    }
  };

  useEffect(() => {
    if (selectedClass && madrasah) {
      if (activeTab === 'daily') {
        if (selectedClass.id !== 'all') {
          fetchStudents(selectedClass.id);
          fetchDayEvents();
        } else {
          setStudents([]);
        }
      }
      else fetchReport(selectedClass.id);
    }
  }, [selectedClass?.id, activeTab, date, selectedSession, selectedMonth, reportType, selectedYear, reportDate, madrasah?.id, activeYear?.id]);

  useEffect(() => {
    if (madrasah) {
      const settings = madrasah.config_json?.attendance_settings || {};
      if (selectedClass) {
        const classSessions = settings.class_sessions?.[selectedClass.id];
        if (classSessions && classSessions.length > 0) {
          setSessions(classSessions);
        } else if (settings.sessions && settings.sessions.length > 0) {
          setSessions(settings.sessions);
        } else {
          setSessions([]);
        }
      } else if (settings.sessions && settings.sessions.length > 0) {
        setSessions(settings.sessions);
      } else {
        setSessions([]);
      }
    }
  }, [madrasah?.id, selectedClass?.id, madrasah?.config_json]);

  useEffect(() => {
    if (madrasah) {
      const settings = madrasah.config_json?.attendance_settings || {};
      if (settingsClassId === 'global') {
        setSettingsSessions(settings.sessions || []);
        setStartTime(settings.start_time || '08:00');
        setEndTime(settings.end_time || '14:00');
        setHalfDayTime(settings.half_day_time || '12:00');
        setFullDayTime(settings.full_day_time || '14:00');
        setLateGraceMinutes(Number(settings.late_grace_minutes ?? 10));
      } else {
        const classSessions = settings.class_sessions?.[settingsClassId];
        setSettingsSessions(classSessions || []);

        // Load class specific times if available
        const classTimes = settings.class_times?.[settingsClassId];
        setStartTime(classTimes?.start_time || settings.start_time || '08:00');
        setEndTime(classTimes?.end_time || settings.end_time || '14:00');
        setHalfDayTime(classTimes?.half_day_time || settings.half_day_time || '12:00');
        setFullDayTime(classTimes?.full_day_time || settings.full_day_time || '14:00');
        setLateGraceMinutes(Number(classTimes?.late_grace_minutes ?? settings.late_grace_minutes ?? 10));
      }
      // Global Check-Out settings apply across the institution
      const sAny = settings as any;
      setCheckoutEnabled(Boolean(sAny.checkout_enabled));
      setCheckoutMinGapMinutes(Math.max(5, Number(sAny.checkout_min_gap_minutes ?? 60)));
      setCheckoutAfterTime(String(sAny.checkout_after_time || ''));
      setCheckoutSmsEnabled(Boolean(sAny.checkout_sms_enabled));
    }
  }, [settingsClassId, madrasah?.config_json]);

  const fetchDayEvents = async (targetDate: string = date) => {
    if (!madrasah) return;
    try {
      // Invalidate the cache right before fetching to ensure we get the latest events for attendance
      await requestManager.invalidatePattern(`calendar_events:${madrasah.id}:${targetDate}`);
      
      const [{ data: customEvents }, { data: instData }] = await Promise.all([
        requestManager.cachedFetch(
          'calendar_events',
          (q: any) => q.select('*').eq('institution_id', madrasah.id).or(`event_date.eq.${targetDate},and(event_date.lte.${targetDate},end_date.gte.${targetDate})`),
          `calendar_events:${madrasah.id}:${targetDate}`
        ),
        supabase
          .from('institutions')
          .select('config_json')
          .eq('id', madrasah.id)
          .maybeSingle()
      ]);

      // Parse targetDate (YYYY-MM-DD) in local time safely without UTC shift
      const [y, m, d] = targetDate.split('-').map(Number);
      const localDate = new Date(y, (m || 1) - 1, d || 1);
      const dayIndex = localDate.getDay();
      
      let events = getEventsForDate(localDate, customEvents || []);
      
      // Filter events by selected class
      if (selectedClass && selectedClass.id !== 'all') {
          events = events.filter(e => {
              // Islamic holidays and weekly holidays are global
              if (e.id === 'weekly-holiday' || e.type === 'islamic' || e.event_type === 'islamic') return true;
              
              // If it's a custom event, check class restrictions
              const classId = e.class_id;
              const classIds = e.class_ids;
              
              // Global events (no class restriction)
              if (!classId && (!classIds || classIds.length === 0)) return true;
              
              // Class specific events
              if (classId === selectedClass.id) return true;
              if (classIds && classIds.includes(selectedClass.id)) return true;
              
              return false;
          });
      }
      
      // Check for weekly holiday from latest config_json
      const latestConfig: any = instData?.config_json || madrasah.config_json || {};
      const weeklyHolidays: number[] = Array.isArray(latestConfig.weekly_holidays)
        ? latestConfig.weekly_holidays.map((day: any) => Number(day))
        : [5];
      const isWeeklyHoliday = weeklyHolidays.includes(dayIndex);
      
      if (isWeeklyHoliday) {
        const dayNamesBn = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
        const dayNamesEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        
        events.push({
          title: lang === 'bn' ? `সাপ্তাহিক ছুটি (${dayNamesBn[dayIndex]})` : `Weekly Holiday (${dayNamesEn[dayIndex]})`,
          type: 'holiday',
          id: 'weekly-holiday',
        });
      }
      
      setDayEvents(events);
      
      const holiday = events.some(e => {
        const type = e.event_type || e.type;
        return ['holiday', 'closed', 'islamic'].includes(type);
      });
      setIsHoliday(holiday);
    } catch (e) {
      console.error('Error fetching day events:', e);
    }
  };

  const fetchClasses = async () => {
    if (!madrasah?.id) return;
    const { data } = await requestManager.cachedFetch(
      'classes',
      (q) => q.select('*').eq('institution_id', madrasah.id).order('sort_order', { ascending: true }),
      `classes:${madrasah.id}`,
      CACHE_TTLS.LONG
    );
    if (data) {
      const clsMap: Record<string, string> = {};
      (data as any[]).forEach((c) => {
        if (c.id) clsMap[c.id] = c.class_name;
      });
      setAllClassesMap(clsMap);

      let filteredClasses = data;
      if (profile?.role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0) {
        filteredClasses = data.filter((cls: any) => profile.permissions?.allowed_classes?.includes(cls.id));
      }
      setClasses(sortMadrasahClasses(filteredClasses as Class[]));
    }
  };

  useEffect(() => {
    if (activeTab === 'daily') {
      if (sessions.length > 0) {
        const isValid = sessions.some(s => s.id === selectedSession);
        if (!isValid || selectedSession === 'all' || selectedSession === 'daily') {
          setSelectedSession(sessions[0].id);
        }
      }
    } else if (activeTab === 'report') {
      if (sessions.length > 0) {
        const isValid = selectedSession === 'all' || selectedSession === 'daily' || sessions.some(s => s.id === selectedSession);
        if (!isValid) {
          setSelectedSession('all');
        }
      }
    }
  }, [sessions, activeTab]);

  const fetchStudents = async (cid: string, forceRefresh = false) => {
    if (!madrasah?.id || !cid) return;
    setLoading(true);
    setFetchError(null);
    try {
      const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
      const targetYearId = activeYear?.id || madrasah.config_json?.active_academic_year_id;
      
      const studentsCacheKey = `students:${madrasah.id}:${cid}:${(targetYearId && isUuid(targetYearId)) ? targetYearId : 'all'}`;
      const subStudentsCacheKey = `sub_students:${madrasah.id}:${cid}:${(targetYearId && isUuid(targetYearId)) ? targetYearId : 'all'}`;
      const shouldFetchSub = (window as any)._hasSubClassId !== false;

      const buildStudentQuery = (q: any, filterCol: 'class_id' | 'sub_class_id') => {
        let query = q.select('*').eq('institution_id', madrasah.id).eq(filterCol, cid).order('roll', { ascending: true });
        if (targetYearId && isUuid(targetYearId)) {
          query = query.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
        }
        if ((window as any)._hasIsActive !== false) {
          query = query.eq('is_active', true);
        }
        return query;
      };

      const studentMap = new Map<string, any>();
      if (isViewingArchivedYear && (viewedAcademicYear?.id || targetYearId)) {
        const reconstructed = await fetchStudentsForAcademicYear({
          institutionId: madrasah.id,
          targetYear: viewedAcademicYear || activeYear || { id: targetYearId, status: 'archived' },
          isArchivedYear: true,
          classes,
          selectFields: '*',
          classId: cid && cid !== 'all' ? cid : null,
          includeInactive: true,
        });
        reconstructed.forEach((s: any) => {
          if (s?.id) studentMap.set(s.id, s);
        });
      } else {
        const [mainRes, subRes] = await Promise.all([
          requestManager.cachedFetch(
            'students',
            (q) => buildStudentQuery(q, 'class_id'),
            studentsCacheKey,
            CACHE_TTLS.LONG
          ),
          shouldFetchSub
            ? requestManager.cachedFetch(
                'students',
                (q) => buildStudentQuery(q, 'sub_class_id'),
                subStudentsCacheKey,
                CACHE_TTLS.LONG
              ).catch((e) => ({ data: null, error: e }))
            : Promise.resolve({ data: null, error: null })
        ]);

        const { data: stdData, error: stdError } = mainRes;
        
        if (stdError && isOnline) {
          if ((window as any)._hasIsActive === undefined && (stdError.code === 'PGRST204' || stdError.message?.includes('is_active'))) {
            (window as any)._hasIsActive = false;
            return fetchStudents(cid);
          }
          throw stdError;
        }

        if (subRes?.error && (subRes.error.code === 'PGRST204' || subRes.error.message?.includes('sub_class_id'))) {
          (window as any)._hasSubClassId = false;
        } else if (shouldFetchSub && (window as any)._hasSubClassId === undefined) {
          (window as any)._hasSubClassId = true;
        }
        
        if ((window as any)._hasIsActive === undefined) {
          (window as any)._hasIsActive = true;
        }
        
        (stdData || []).forEach((s: any) => {
          if (s?.id) studentMap.set(s.id, s);
        });
        if (!subRes?.error && Array.isArray(subRes?.data)) {
          subRes.data.forEach((s: any) => {
            if (s?.id && !studentMap.has(s.id)) studentMap.set(s.id, s);
          });
        }
      }

      // Coaching multi-batch enrollment support
      const extraSet = new Set<string>();
      if (isCoachingInstitution(madrasah) && isOnline && cid && cid !== 'all' && !isViewingArchivedYear) {
        try {
          const extraIds = await fetchBatchStudentIdsWithExtras(madrasah.id, cid);
          const missingExtraIds = extraIds.filter((id) => !studentMap.has(id));
          if (missingExtraIds.length > 0) {
            let extraQuery = supabase
              .from('students')
              .select('*')
              .eq('institution_id', madrasah.id)
              .in('id', missingExtraIds);
            if ((window as any)._hasIsActive !== false) {
              extraQuery = extraQuery.eq('is_active', true);
            }
            const { data: extraRows } = await extraQuery;
            (extraRows || []).forEach((s: any) => {
              if (s?.id && !studentMap.has(s.id)) {
                studentMap.set(s.id, s);
                if (s.class_id !== cid) extraSet.add(s.id);
              }
            });
          }
        } catch (extraErr) {
          console.warn('[Coaching] Attendance extra batch fetch skipped:', extraErr);
        }
      }
      setExtraBatchStudentIds(extraSet);

      const dailyAttCacheKey = `${madrasah.id}|${cid}|${date}`;
      const cachedDailyAtt = !forceRefresh ? dailyAttendanceCache.get(dailyAttCacheKey) : undefined;
      let recordsToUse: any[] = [];

      if (cachedDailyAtt && cachedDailyAtt.expiresAt > Date.now()) {
        recordsToUse = cachedDailyAtt.rows;
        setExistingAttRecords(recordsToUse);
      } else {
        // Only wipe shared RequestManager attendance caches when explicitly refreshing
        if (forceRefresh) {
          await requestManager.invalidatePattern('attendance');
        }

        let attQuery = supabase
          .from('attendance')
          .select('*')
          .eq('institution_id', madrasah.id)
          .eq('date', date);
        if (cid && cid !== 'all') {
          attQuery = attQuery.eq('class_id', cid);
        }

        const { data: attData, error: attError } = await attQuery.order('created_at', { ascending: false });

        if (attError && isOnline) {
          // Handle potential missing class_id column in attendance table
          if (attError.code === 'PGRST204' || attError.message?.includes('class_id')) {
            console.warn('Attendance table missing class_id column, falling back to global fetch');
            const { data: fallbackAttData } = await supabase
              .from('attendance')
              .select('*')
              .eq('institution_id', madrasah.id)
              .eq('date', date)
              .order('created_at', { ascending: false });
            recordsToUse = fallbackAttData || [];
            setExistingAttRecords(recordsToUse);
            dailyAttendanceCache.set(dailyAttCacheKey, { rows: recordsToUse, expiresAt: Date.now() + DAILY_ATT_CACHE_TTL_MS });
          } else {
            console.error('Attendance fetch error:', attError);
          }
        } else {
          recordsToUse = attData || [];
          setExistingAttRecords(recordsToUse);
          dailyAttendanceCache.set(dailyAttCacheKey, { rows: recordsToUse, expiresAt: Date.now() + DAILY_ATT_CACHE_TTL_MS });
        }
      }

      // On archived years, also include any student who actually has attendance rows on this class/date
      if (isViewingArchivedYear && isOnline && recordsToUse.length > 0 && cid && cid !== 'all') {
        await hydrateMissingAttendanceStudents(madrasah.id, studentMap, recordsToUse, '*');
      }

      // Ensure robust numeric sorting in case database sorting is lexicographical
      const finalStdData = Array.from(studentMap.values()).sort((a: any, b: any) => {
        const rollA = a.roll != null ? Number(a.roll) : 999999;
        const rollB = b.roll != null ? Number(b.roll) : 999999;
        return rollA - rollB;
      });

      if (finalStdData) {
        setStudents(finalStdData);
        const initial: Record<string, 'present' | 'absent' | 'late' | 'half_day' | 'leave'> = {};
        const initialArrival: Record<string, string> = {};
        
        finalStdData.forEach(s => {
          const existing = findMatchingAttendance(recordsToUse, s.id, selectedSession, sessions);
          if (existing) {
            initial[s.id] = existing.status as any;
            if (existing?.arrival_time) initialArrival[s.id] = existing.arrival_time;
          } else {
            // When attendance/biometric records exist for this session, non-punched students are 'absent'.
            // If no attendance exists yet at all for this session, default to 'present' for easy manual marking.
            initial[s.id] = (recordsToUse && recordsToUse.length > 0) ? 'absent' : 'present';
          }
        });
        setAttendance(initial);
        setArrivalTime(initialArrival);
      }
    } catch (e: any) { 
      console.error('Attendance fetch error:', e);
      setFetchError(e.message);
    } finally { setLoading(false); }
  };

  const markAllStudentsPresent = () => {
    const updated: Record<string, 'present' | 'absent' | 'late' | 'half_day' | 'leave'> = {};
    students.forEach(s => { updated[s.id] = 'present'; });
    setAttendance(prev => ({ ...prev, ...updated }));
  };

  const markAllStudentsAbsent = () => {
    const updated: Record<string, 'present' | 'absent' | 'late' | 'half_day' | 'leave'> = {};
    students.forEach(s => { updated[s.id] = 'absent'; });
    setAttendance(prev => ({ ...prev, ...updated }));
  };

  const fetchReport = async (cid: string) => {
    if (!madrasah?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setFetchError(null);
    try {
      if (!isOnline) {
        if (reportType === 'daily') {
           const cachedDaily = await CacheService.getCachedData('attendance_daily', madrasah?.id || '');
           setDailyAbsentees(cachedDaily || []);
        } else {
           const cachedReport = await CacheService.getCachedData('attendance', madrasah?.id || '');
           const filtered = (cid && cid !== 'all') ? (cachedReport || []).filter((r: any) => r.class_id === cid) : (cachedReport || []);
           setReportData(filtered);
        }
        setLoading(false);
        return;
      }

      if (reportType === 'daily') {
        // 1. Fetch students for selected class (both main class_id and sub_class_id) or all classes
        const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
        const targetYearId = activeYear?.id || madrasah?.config_json?.active_academic_year_id;

        const runDailyStudentQuery = async (filterCol: 'class_id' | 'sub_class_id' | null, includeSubCol: boolean) => {
          const cols = includeSubCol ? 'id, student_name, roll, guardian_phone, class_id, sub_class_id' : 'id, student_name, roll, guardian_phone, class_id';
          let stdQuery = supabase
            .from('students')
            .select(cols)
            .eq('institution_id', madrasah?.id);
          if (filterCol && cid && cid !== 'all') {
            stdQuery = stdQuery.eq(filterCol, cid);
          }
          if (targetYearId && isUuid(targetYearId)) {
            stdQuery = stdQuery.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
          }
          if ((window as any)._hasIsActive !== false) {
            stdQuery = stdQuery.eq('is_active', true);
          }
          return stdQuery.order('roll', { ascending: true });
        };

        const dailyStudentMap = new Map<string, any>();
        if (isViewingArchivedYear && madrasah?.id && (viewedAcademicYear?.id || targetYearId)) {
          const cols = (window as any)._hasSubClassId !== false
            ? 'id, student_name, roll, guardian_phone, class_id, sub_class_id'
            : 'id, student_name, roll, guardian_phone, class_id';
          const reconstructedDaily = await fetchStudentsForAcademicYear({
            institutionId: madrasah.id,
            targetYear: viewedAcademicYear || activeYear || { id: targetYearId, status: 'archived' },
            isArchivedYear: true,
            classes,
            selectFields: cols,
            classId: cid && cid !== 'all' ? cid : null,
            includeInactive: true,
          });
          reconstructedDaily.forEach((s: any) => {
            if (s?.id) dailyStudentMap.set(s.id, s);
          });
        } else {
          const useSubCol = (window as any)._hasSubClassId !== false;
          let mainDailyRes = await runDailyStudentQuery(cid && cid !== 'all' ? 'class_id' : null, useSubCol);
          if (mainDailyRes.error && useSubCol && (mainDailyRes.error.code === 'PGRST204' || mainDailyRes.error.message?.includes('sub_class_id'))) {
            (window as any)._hasSubClassId = false;
            mainDailyRes = await runDailyStudentQuery(cid && cid !== 'all' ? 'class_id' : null, false);
          }

          let subDailyData: any[] = [];
          if (cid && cid !== 'all' && (window as any)._hasSubClassId !== false) {
            try {
              const subDailyRes = await runDailyStudentQuery('sub_class_id', true);
              if (subDailyRes.error && (subDailyRes.error.code === 'PGRST204' || subDailyRes.error.message?.includes('sub_class_id'))) {
                (window as any)._hasSubClassId = false;
              } else if (subDailyRes.data) {
                subDailyData = subDailyRes.data;
              }
            } catch {
              // ignore optional sub_class_id error
            }
          }

          if (mainDailyRes.error && (!mainDailyRes.data || mainDailyRes.data.length === 0)) throw mainDailyRes.error;

          (mainDailyRes.data || []).forEach((s: any) => {
            if (s?.id) dailyStudentMap.set(s.id, s);
          });
          subDailyData.forEach((s: any) => {
            if (s?.id && !dailyStudentMap.has(s.id)) dailyStudentMap.set(s.id, s);
          });
        }
        if (isCoachingInstitution(madrasah) && madrasah?.id && cid && cid !== 'all' && !isViewingArchivedYear) {
          try {
            const extraIds = await fetchBatchStudentIdsWithExtras(madrasah.id, cid);
            const missingExtraIds = extraIds.filter((id) => !dailyStudentMap.has(id));
            if (missingExtraIds.length > 0) {
              let eq = supabase
                .from('students')
                .select('id, student_name, roll, guardian_phone, class_id')
                .eq('institution_id', madrasah.id)
                .in('id', missingExtraIds);
              if ((window as any)._hasIsActive !== false) eq = eq.eq('is_active', true);
              const { data: extraRows } = await eq;
              (extraRows || []).forEach((s: any) => {
                if (s?.id && !dailyStudentMap.has(s.id)) dailyStudentMap.set(s.id, s);
              });
            }
          } catch {}
        }
        let classStudents = Array.from(dailyStudentMap.values());

        if (classStudents.length === 0 && !isViewingArchivedYear) {
          setDailyAllStudents([]);
          setDailyAbsentees([]);
          setReportData([]);
          setAttendanceNotTaken(true);
          setLoading(false);
          return;
        }

        // 2. Fetch attendance records for this date in paginated batches of 1000 to prevent PostgREST truncation
        let attendanceRecords: any[] = [];
        let dailyPage = 0;
        const dailyPageSize = 1000;
        let hasMoreDaily = true;

        while (hasMoreDaily) {
          let attQuery = supabase
            .from('attendance')
            .select('student_id, status, arrival_time, departure_time, class_id, session')
            .eq('institution_id', madrasah?.id)
            .eq('date', reportDate)
            .order('id', { ascending: true })
            .range(dailyPage * dailyPageSize, (dailyPage + 1) * dailyPageSize - 1);

          if (cid && cid !== 'all') {
            attQuery = attQuery.eq('class_id', cid);
          }

          if (selectedSession && selectedSession !== 'all' && selectedSession !== 'daily') {
            const isMorning = selectedSession === 'morning' || (sessions.length > 0 && selectedSession === sessions[0].id);
            const isAfternoon = selectedSession === 'afternoon' || (sessions.length > 1 && selectedSession === sessions[1].id);
            if (isMorning) {
              attQuery = attQuery.or(`session.eq.${selectedSession},session.eq.morning,session.is.null`);
            } else if (isAfternoon) {
              attQuery = attQuery.or(`session.eq.${selectedSession},session.eq.afternoon`);
            } else {
              attQuery = attQuery.eq('session', selectedSession);
            }
          }

          const { data: attPageData, error: attError } = await attQuery;
          if (attError) throw attError;

          if (attPageData && attPageData.length > 0) {
            attendanceRecords = attendanceRecords.concat(attPageData);
            if (attPageData.length < dailyPageSize) {
              hasMoreDaily = false;
            } else {
              dailyPage++;
            }
          } else {
            hasMoreDaily = false;
          }
        }

        // If not a single attendance record exists for this date
        if (attendanceRecords.length === 0) {
          setAttendanceNotTaken(true);
          setDailyAllStudents([]);
          setDailyAbsentees([]);
          setReportData([]);
          setLoading(false);
          return;
        }

        if (isViewingArchivedYear && madrasah?.id && attendanceRecords.length > 0) {
          await hydrateMissingAttendanceStudents(
            madrasah.id,
            dailyStudentMap,
            attendanceRecords,
            'id, student_name, roll, guardian_phone, class_id'
          );
          classStudents = Array.from(dailyStudentMap.values());
        }

        if (classStudents.length === 0) {
          setAttendanceNotTaken(true);
          setDailyAllStudents([]);
          setDailyAbsentees([]);
          setReportData([]);
          setLoading(false);
          return;
        }

        setAttendanceNotTaken(false);

        // Identify which classes have actually recorded attendance / punches today
        const classesWithAttendance = new Set<string>();
        const studentDailyAtt: Record<string, { statuses: string[]; max_arrival: string | null; max_departure: string | null }> = {};
        const dailyStudentById = new Map<string, any>();
        classStudents.forEach((s: any) => {
          if (s?.id) dailyStudentById.set(s.id, s);
        });
        
        attendanceRecords.forEach((r: any) => {
          const std = dailyStudentById.get(r.student_id);
          if (r.class_id) {
            classesWithAttendance.add(r.class_id);
          } else if (std?.class_id) {
            classesWithAttendance.add(std.class_id);
          }

          if (cid && cid !== 'all') {
            if (r.class_id && r.class_id !== cid) return;
          } else if (std && r.class_id && r.class_id !== std.class_id) {
            return;
          }

          if (!studentDailyAtt[r.student_id]) {
            studentDailyAtt[r.student_id] = { statuses: [], max_arrival: null, max_departure: null };
          }
          studentDailyAtt[r.student_id].statuses.push(r.status);
          if (r.arrival_time && (!studentDailyAtt[r.student_id].max_arrival || r.arrival_time > studentDailyAtt[r.student_id].max_arrival)) {
            studentDailyAtt[r.student_id].max_arrival = r.arrival_time;
          }
          if (r.departure_time && (!studentDailyAtt[r.student_id].max_departure || r.departure_time > studentDailyAtt[r.student_id].max_departure)) {
            studentDailyAtt[r.student_id].max_departure = r.departure_time;
          }
        });

        const mappedDailyDetails = classStudents.map((s: any) => {
          const att = studentDailyAtt[s.id];
          const statuses = att?.statuses || [];
          const targetClassId = (cid && cid !== 'all') ? cid : s.class_id;
          const classHasTakenAttendance = classesWithAttendance.has(targetClassId);

          let finalStatus = 'not_started';
          if (!classHasTakenAttendance) {
            // Attendance has NOT taken place for this student's class today -> Do NOT mark as absent
            finalStatus = 'not_started';
          } else if (statuses.length === 0) {
            // Student's class took attendance today, but this student did not punch -> Absent
            finalStatus = 'absent';
          } else if (statuses.includes('absent') && (statuses.includes('present') || statuses.includes('late'))) {
            finalStatus = 'half_day';
          } else if (statuses.includes('half_day')) {
            finalStatus = 'half_day';
          } else if (statuses.includes('leave')) {
            finalStatus = 'leave';
          } else if (statuses.includes('late')) {
            finalStatus = 'late';
          } else if (statuses.includes('present')) {
            finalStatus = 'present';
          } else {
            finalStatus = 'absent';
          }

          const cls = classes.find(c => c.id === targetClassId);

          return {
            id: s.id,
            student_id: s.id,
            student_name: s.student_name,
            roll: s.roll,
            class_name: cls?.class_name || allClassesMap[targetClassId] || '',
            class_id: targetClassId,
            guardian_phone: s.guardian_phone,
            final_status: finalStatus,
            arrival_time: att?.max_arrival || null,
            departure_time: att?.max_departure || null,
            session: selectedSession === 'all' || selectedSession === 'daily' ? 'daily' : selectedSession,
            students: { student_name: s.student_name, roll: s.roll, guardian_phone: s.guardian_phone },
            classes: { class_name: cls?.class_name || allClassesMap[targetClassId] || '' }
          };
        });

        // Sort by class sort_order, then by numeric roll
        const sortedStudents = [...mappedDailyDetails].sort((a, b) => {
          const clsA = classes.find(c => c.id === a.class_id || c.class_name === a.class_name);
          const clsB = classes.find(c => c.id === b.class_id || c.class_name === b.class_name);
          const orderA = clsA?.sort_order ?? 999999;
          const orderB = clsB?.sort_order ?? 999999;
          if (orderA !== orderB) return orderA - orderB;

          const parseRoll = (r: any) => {
            if (typeof r === 'string') return parseInt(r) || parseInt(r.replace(/\D/g, '')) || 999999;
            return Number(r) || 999999;
          };
          return parseRoll(a.roll) - parseRoll(b.roll);
        });

        setDailyAllStudents(sortedStudents);

        const absents = sortedStudents.filter(r => 
          r.final_status === 'absent' || 
          r.final_status === 'late' || 
          r.final_status === 'leave' || 
          r.final_status === 'half_day'
        );
        setDailyAbsentees(absents);

        // Populate reportData so PDF download works for daily report as well!
        const dailyForReport = sortedStudents.map(s => ({
          student_id: s.id,
          student_name: s.student_name,
          roll: s.roll,
          present_days: s.final_status === 'present' ? 1 : 0,
          absent_days: s.final_status === 'absent' ? 1 : 0,
          late_days: s.final_status === 'late' ? 1 : 0,
          leave_days: s.final_status === 'leave' ? 1 : 0,
          half_days: s.final_status === 'half_day' ? 1 : 0,
          total_days: 1,
          class_id: s.class_id,
          class_name: s.class_name
        }));
        setReportData(dailyForReport);

        await CacheService.cacheData('attendance_daily', madrasah?.id || '', absents);
      } else {
        let startDate, endDate;

        if (reportType === 'monthly') {
            startDate = `${selectedMonth}-01`;
            const [yearStr, monthStr] = selectedMonth.split('-');
            const y = parseInt(yearStr, 10);
            const m = parseInt(monthStr, 10);
            const lastDay = new Date(y, m, 0).getDate();
            endDate = `${yearStr}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        } else {
            startDate = `${selectedYear}-01-01`;
            endDate = `${selectedYear}-12-31`;
        }

        // Fetch students with robust fallback for monthly/yearly reports (includes sub_class_id when a specific class is selected)
        const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
        const targetYearId = activeYear?.id || madrasah?.config_json?.active_academic_year_id;

        const runPeriodStudentQuery = async (filterCol: 'class_id' | 'sub_class_id' | null, includeSubCol: boolean) => {
          const cols = includeSubCol ? 'id, student_name, roll, class_id, sub_class_id' : 'id, student_name, roll, class_id';
          let stdQuery = supabase
            .from('students')
            .select(cols)
            .eq('institution_id', madrasah?.id);
          if (filterCol && cid && cid !== 'all') {
            stdQuery = stdQuery.eq(filterCol, cid);
          }
          if (targetYearId && isUuid(targetYearId)) {
            stdQuery = stdQuery.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
          }
          if ((window as any)._hasIsActive !== false) {
            stdQuery = stdQuery.eq('is_active', true);
          }
          return stdQuery;
        };

        const periodStudentMap = new Map<string, any>();
        if (isViewingArchivedYear && madrasah?.id && (viewedAcademicYear?.id || targetYearId)) {
          const cols = (window as any)._hasSubClassId !== false
            ? 'id, student_name, roll, class_id, sub_class_id'
            : 'id, student_name, roll, class_id';
          const reconstructedPeriod = await fetchStudentsForAcademicYear({
            institutionId: madrasah.id,
            targetYear: viewedAcademicYear || activeYear || { id: targetYearId, status: 'archived' },
            isArchivedYear: true,
            classes,
            selectFields: cols,
            classId: cid && cid !== 'all' ? cid : null,
            includeInactive: true,
          });
          reconstructedPeriod.forEach((s: any) => {
            if (s?.id) periodStudentMap.set(s.id, s);
          });
        } else {
          const useSubColPeriod = (window as any)._hasSubClassId !== false;
          let mainPeriodRes = await runPeriodStudentQuery(cid && cid !== 'all' ? 'class_id' : null, useSubColPeriod);
          if (mainPeriodRes.error && useSubColPeriod && (mainPeriodRes.error.code === 'PGRST204' || mainPeriodRes.error.message?.includes('sub_class_id'))) {
            (window as any)._hasSubClassId = false;
            mainPeriodRes = await runPeriodStudentQuery(cid && cid !== 'all' ? 'class_id' : null, false);
          }

          let subPeriodData: any[] = [];
          if (cid && cid !== 'all' && (window as any)._hasSubClassId !== false) {
            try {
              const subPeriodRes = await runPeriodStudentQuery('sub_class_id', true);
              if (subPeriodRes.error && (subPeriodRes.error.code === 'PGRST204' || subPeriodRes.error.message?.includes('sub_class_id'))) {
                (window as any)._hasSubClassId = false;
              } else if (subPeriodRes.data) {
                subPeriodData = subPeriodRes.data;
              }
            } catch {
              // ignore optional sub_class_id error
            }
          }

          if (mainPeriodRes.error && (!mainPeriodRes.data || mainPeriodRes.data.length === 0)) throw mainPeriodRes.error;

          (mainPeriodRes.data || []).forEach((s: any) => {
            if (s?.id) periodStudentMap.set(s.id, s);
          });
          subPeriodData.forEach((s: any) => {
            if (s?.id && !periodStudentMap.has(s.id)) periodStudentMap.set(s.id, s);
          });
        }
        if (isCoachingInstitution(madrasah) && madrasah?.id && cid && cid !== 'all' && !isViewingArchivedYear) {
          try {
            const extraIds = await fetchBatchStudentIdsWithExtras(madrasah.id, cid);
            const missingExtraIds = extraIds.filter((id) => !periodStudentMap.has(id));
            if (missingExtraIds.length > 0) {
              let eq = supabase
                .from('students')
                .select('id, student_name, roll, class_id')
                .eq('institution_id', madrasah.id)
                .in('id', missingExtraIds);
              if ((window as any)._hasIsActive !== false) eq = eq.eq('is_active', true);
              const { data: extraRows } = await eq;
              (extraRows || []).forEach((s: any) => {
                if (s?.id && !periodStudentMap.has(s.id)) periodStudentMap.set(s.id, s);
              });
            }
          } catch {}
        }
        let activeStudents = Array.from(periodStudentMap.values());

        let activeStudentIds = activeStudents?.map((s: any) => s.id) || [];
        if (activeStudentIds.length === 0 && !isViewingArchivedYear) {
          setReportData([]);
          setLoading(false);
          return;
        }

        // Fetch attendance records in paginated batches of 1000 to prevent PostgREST row truncation
        let allAttRecords: any[] = [];
        let page = 0;
        const pageSize = 1000;
        let hasMore = true;

        while (hasMore) {
          let attQuery = supabase
            .from('attendance')
            .select('student_id, status, date, session, class_id')
            .eq('institution_id', madrasah?.id)
            .gte('date', startDate)
            .lte('date', endDate)
            .order('id', { ascending: true })
            .range(page * pageSize, (page + 1) * pageSize - 1);

          if (cid && cid !== 'all') {
            attQuery = attQuery.eq('class_id', cid);
          }

          if (selectedSession && selectedSession !== 'all' && selectedSession !== 'daily') {
            const isMorning = selectedSession === 'morning' || (sessions.length > 0 && selectedSession === sessions[0].id);
            const isAfternoon = selectedSession === 'afternoon' || (sessions.length > 1 && selectedSession === sessions[1].id);
            if (isMorning) {
              attQuery = attQuery.or(`session.eq.${selectedSession},session.eq.morning,session.is.null`);
            } else if (isAfternoon) {
              attQuery = attQuery.or(`session.eq.${selectedSession},session.eq.afternoon`);
            } else {
              attQuery = attQuery.eq('session', selectedSession);
            }
          }

          const { data: pageData, error: attError } = await attQuery;
          if (attError) throw attError;

          if (pageData && pageData.length > 0) {
            allAttRecords = allAttRecords.concat(pageData);
            if (pageData.length < pageSize) {
              hasMore = false;
            } else {
              page++;
            }
          } else {
            hasMore = false;
          }
        }

        if (isViewingArchivedYear && madrasah?.id && allAttRecords.length > 0) {
          await hydrateMissingAttendanceStudents(
            madrasah.id,
            periodStudentMap,
            allAttRecords,
            'id, student_name, roll, class_id'
          );
          activeStudents = Array.from(periodStudentMap.values());
          activeStudentIds = activeStudents.map((s: any) => s.id);
        }

        if (activeStudentIds.length === 0) {
          setReportData([]);
          setLoading(false);
          return;
        }

        // Perform aggregation client-side so 'leave_days' and 'late_days' are 100% supported
        const attendanceMap: Record<string, { present: number; absent: number; late: number; leave: number; half_day: number; total: number }> = {};
        const studentClassMap: Record<string, string> = {};

        activeStudents?.forEach((s: any) => {
          attendanceMap[s.id] = { present: 0, absent: 0, late: 0, leave: 0, half_day: 0, total: 0 };
          if (s.id && s.class_id) {
            studentClassMap[s.id] = s.class_id;
          }
        });

        const studentDailyStatus: Record<string, Record<string, string[]>> = {};
        const classUniqueDates: Record<string, Set<string>> = {};
        const allUniqueDates = new Set<string>();

        allAttRecords.forEach((r: any) => {
          if (r.date) {
            allUniqueDates.add(r.date);
            const cId = (cid && cid !== 'all') ? (r.class_id || cid) : (r.class_id || studentClassMap[r.student_id] || 'default');
            if (!classUniqueDates[cId]) {
              classUniqueDates[cId] = new Set<string>();
            }
            classUniqueDates[cId].add(r.date);
          }

          if (cid && cid !== 'all') {
            if (r.class_id && r.class_id !== cid) return;
          } else if (r.class_id && studentClassMap[r.student_id] && r.class_id !== studentClassMap[r.student_id]) {
            return;
          }

          if (!studentDailyStatus[r.student_id]) {
            studentDailyStatus[r.student_id] = {};
          }
          if (!studentDailyStatus[r.student_id][r.date]) {
            studentDailyStatus[r.student_id][r.date] = [];
          }
          studentDailyStatus[r.student_id][r.date].push(r.status);
        });

        activeStudents?.forEach((s: any) => {
          const studentDates = studentDailyStatus[s.id] || {};
          const counts = attendanceMap[s.id];
          if (!counts) return;

          // Find relevant dates for target class (cid if selected, otherwise student's Main Class)
          const targetClassId = (cid && cid !== 'all') ? cid : s.class_id;
          const baseClassDates = (targetClassId && classUniqueDates[targetClassId] && classUniqueDates[targetClassId].size > 0)
            ? classUniqueDates[targetClassId]
            : allUniqueDates;

          const sClassDates = new Set<string>([
            ...Array.from(baseClassDates),
            ...Object.keys(studentDates)
          ]);
          const totalWorkingDays = sClassDates.size;

          if (totalWorkingDays > 0) {
            counts.total = totalWorkingDays;
            sClassDates.forEach((date) => {
              const statuses = studentDates[date];
              if (!statuses || statuses.length === 0) {
                counts.absent++;
              } else {
                let finalStatus = 'absent';
                if (statuses.every(st => st === 'present')) {
                  finalStatus = 'present';
                } else if (statuses.every(st => st === 'absent')) {
                  finalStatus = 'absent';
                } else if (statuses.includes('absent') && (statuses.includes('present') || statuses.includes('late'))) {
                  finalStatus = 'half_day';
                } else if (statuses.includes('half_day')) {
                  finalStatus = 'half_day';
                } else if (statuses.includes('leave')) {
                  finalStatus = 'leave';
                } else if (statuses.includes('late')) {
                  finalStatus = 'late';
                } else if (statuses.includes('present')) {
                  finalStatus = 'present';
                } else {
                  finalStatus = 'absent';
                }

                if (finalStatus === 'present') counts.present++;
                else if (finalStatus === 'late') counts.late++;
                else if (finalStatus === 'half_day') counts.half_day++;
                else if (finalStatus === 'leave') counts.leave++;
                else counts.absent++;
              }
            });
          } else {
            counts.total = 0;
          }
        });

        const finalData = activeStudents?.map((s: any) => {
          const counts = attendanceMap[s.id] || { present: 0, absent: 0, late: 0, leave: 0, half_day: 0, total: 0 };
          const targetClassId = (cid && cid !== 'all') ? cid : s.class_id;
          const cls = classes.find(c => c.id === targetClassId);
          
          return {
            student_id: s.id,
            student_name: s.student_name,
            roll: s.roll,
            present_days: counts.present,
            absent_days: counts.absent,
            late_days: counts.late,
            half_days: counts.half_day,
            leave_days: counts.leave,
            total_days: counts.total,
            class_id: targetClassId,
            class_name: cls?.class_name || allClassesMap[targetClassId] || '',
            class_sort_order: cls?.sort_order ?? 999999
          };
        }) || [];

        // Sort finalData by class serial and then by roll
        const sortedFinalData = [...finalData].sort((a, b) => {
          const orderA = a.class_sort_order ?? 999999;
          const orderB = b.class_sort_order ?? 999999;
          
          if (orderA !== orderB) return orderA - orderB;
          
          const parseRoll = (r: any) => {
            if (typeof r === 'string') return parseInt(r) || parseInt(r.replace(/\D/g, '')) || 999999;
            return Number(r) || 999999;
          };
          
          const rollA = parseRoll(a.roll);
          const rollB = parseRoll(b.roll);
          return rollA - rollB;
        });

        setReportData(sortedFinalData);
        await CacheService.cacheData('attendance', madrasah?.id || '', sortedFinalData);
      }
    } catch (e: any) { 
      console.error(e);
      setFetchError(e.message);
    } finally { setLoading(false); }
  };

  const computeLateMins = (arrTime: string | null | undefined) => {
    const classTimes = selectedClass && selectedClass.id !== 'all' 
                        ? madrasah?.config_json?.attendance_settings?.class_times?.[selectedClass.id] 
                        : null;
    const sTime = classTimes?.start_time || madrasah?.config_json?.attendance_settings?.start_time || '08:00';
    if (!arrTime || !sTime) return 0;
    const [sh, sm] = sTime.split(':').map(Number);
    const [lh, lm] = arrTime.split(':').map(Number);
    const mins = (lh * 60 + lm) - (sh * 60 + sm);
    return mins > 0 ? mins : 0;
  };

  const setStatus = (sid: string, status: 'present' | 'absent' | 'late' | 'half_day' | 'leave') => {
    setAttendance(prev => ({ ...prev, [sid]: status }));
    if (status === 'late' && !arrivalTime[sid]) {
      const now = new Date();
      const h = now.getHours().toString().padStart(2, '0');
      const m = now.getMinutes().toString().padStart(2, '0');
      setArrivalTime(prev => ({...prev, [sid]: `${h}:${m}`}));
    } else if (status !== 'late') {
      const newArrival = { ...arrivalTime };
      delete newArrival[sid];
      setArrivalTime(newArrival);
    }
  };

  const handleSave = async () => {
    if (!madrasah || !selectedClass || selectedClass.id === 'all') {
      if (selectedClass?.id === 'all') {
        setErrorTitle(lang === 'bn' ? 'ক্লাস নির্বাচন করুন' : 'Select Class');
        setErrorDetails(lang === 'bn' ? 'সব ক্লাসের হাজিরা একসাথে সেভ করা সম্ভব নয়। অনুগ্রহ করে একটি নির্দিষ্ট ক্লাস নির্বাচন করুন।' : 'Saving attendance for all classes at once is not supported. Please select a specific class.');
        setShowErrorModal(true);
      }
      return;
    }
    if (effectiveArchivedReadOnly) {
      const viewedName = viewedAcademicYear?.year_name || activeYear?.year_name || '';
      const activeName = realActiveAcademicYear?.year_name || (lang === 'bn' ? 'বর্তমান শিক্ষাবর্ষ' : 'active year');
      setErrorTitle(lang === 'bn' ? 'পুরনো শিক্ষাবর্ষ লক করা আছে' : 'Archived Year Locked');
      setErrorDetails(
        lang === 'bn'
          ? `আপনি পুরনো শিক্ষাবর্ষ (${viewedName}) শুধু দেখার মোডে (Read-Only) দেখছেন। হাজিরা পরিবর্তন করতে উপরের ব্যানার থেকে "এডিট আনলক করুন" বাটনে ক্লিক করুন অথবা ${activeName}-এ ফিরে যান।`
          : `You are viewing archived year (${viewedName}) in Read-Only mode. Click "Unlock Edit" in the top banner to modify historical attendance, or return to ${activeName}.`
      );
      setShowErrorModal(true);
      return;
    }
    setSaving(true);
    
    // Invalidate RequestManager pattern-based caches
    dailyAttendanceCache.clear();
    invalidateExamAttendanceStatsCache(madrasah.id);
    await requestManager.invalidatePattern(`attendance`);
    await requestManager.invalidatePattern(`fetch:attendance`);
    await requestManager.invalidatePattern(`stats:${madrasah.id}`);
    await requestManager.invalidatePattern(`dashboard_`);
    await requestManager.invalidatePattern('get_today_attendance_count');
    await requestManager.invalidatePattern('get_daily_attendance_details');
    await requestManager.invalidatePattern('get_attendance_report');
    await requestManager.invalidatePattern('attendance_check:');
    await CacheService.clearCache('stats', madrasah.id);

    try {
      const activeYearId = activeYear?.id || madrasah.config_json?.active_academic_year_id;
      const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
      const validatedYearId = (activeYearId && isUuid(activeYearId)) ? activeYearId : null;
      
      const inserts = [];
      const updates = [];
      const payload: any[] = [];
      const smsEligibleStudentIds = new Set<string>();
      
      for (const [sid, status] of Object.entries(attendance)) {
        const existing = findMatchingAttendance(existingAttRecords, sid, selectedSession, sessions);
        const arrTime = (status === 'late' || status === 'present') ? (arrivalTime[sid] || existing?.arrival_time || null) : null;
        const mins = status === 'late' ? computeLateMins(arrTime) : null;
        
        const record = {
          institution_id: madrasah.id,
          class_id: selectedClass.id,
          student_id: sid,
          status: status,
          date: date,
          session: (selectedSession === 'all' || selectedSession === 'daily') ? null : selectedSession,
          arrival_time: arrTime,
          late_minutes: mins,
          recorded_by: userId,
          academic_year_id: validatedYearId
        };
        
        payload.push(record);

        if (existing && existing.id && isUuid(String(existing.id))) {
          // Check if status or arrival time changed
          if (existing.status !== status || existing.arrival_time !== arrTime || existing.late_minutes !== mins) {
            updates.push({ ...record, id: existing.id });
          }
          if (existing.status !== status) {
            smsEligibleStudentIds.add(sid);
          }
        } else {
          inserts.push(record);
          smsEligibleStudentIds.add(sid);
        }
      }

      // Execute updates
      for (const chunk of Array.from({ length: Math.ceil(updates.length / 50) }, (_, i) => updates.slice(i * 50, i * 50 + 50))) {
        await SupabaseWrapper.safeUpsert('attendance', chunk);
      }

      // Execute inserts
      for (const chunk of Array.from({ length: Math.ceil(inserts.length / 50) }, (_, i) => inserts.slice(i * 50, i * 50 + 50))) {
        try {
          await SupabaseWrapper.safeInsert('attendance', chunk);
        } catch (error: any) {
          if (error.message && (error.message.includes('class_id') || error.message.includes('cache'))) {
            throw new Error('ডাটাবেস কলাম (class_id) খুঁজে পাওয়া যাচ্ছে না। দয়া করে SQL এডিটর থেকে নতুন মাইগ্রেশন কোডটি রান করুন।');
          }
          throw error;
        }
      }

      // Update existing records mapping in component state immediately
      setExistingAttRecords(prev => {
        const updated = [...prev];
        payload.forEach(i => {
          const existingIdx = updated.findIndex(r => r.student_id === i.student_id && (r.session === i.session || (!r.session && !i.session)));
          if (existingIdx >= 0) {
            updated[existingIdx] = { ...updated[existingIdx], ...i };
          } else {
            const tempId = i.id || `temp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
            updated.push({ ...i, id: tempId });
          }
        });
        return updated;
      });

      // Sync and reload to get persistent IDs / records from the server if online
      if (isOnline) {
        try {
          await SyncEngine.sync();
          await fetchStudents(selectedClass.id, true);
        } catch (syncErr) {
          console.error("Immediate sync error:", syncErr);
        }
      }

      // Update Local Cache for offline consistency
      const currentAttendanceData = payload.filter(p => p.status !== 'present').map(p => {
        const student = students.find(s => s.id === p.student_id);
        const cls = classes.find(c => c.id === p.class_id);
        return {
          ...p,
          students: { 
            student_name: student?.student_name, 
            roll: student?.roll, 
            guardian_phone: student?.guardian_phone 
          },
          classes: { class_name: cls?.class_name },
          class_sort_order: cls?.sort_order
        };
      });

      // Sort currentAttendanceData by class sort order and roll
      const sortedCurrentData = [...currentAttendanceData].sort((a, b) => {
        const orderA = a.class_sort_order ?? 999999;
        const orderB = b.class_sort_order ?? 999999;
        
        if (orderA !== orderB) return orderA - orderB;
        
        const parseRoll = (r: any) => {
          if (typeof r === 'string') return parseInt(r) || parseInt(r.replace(/\D/g, '')) || 999999;
          return Number(r) || 999999;
        };
        
        const rollA = parseRoll(a.students?.roll);
        const rollB = parseRoll(b.students?.roll);
        return rollA - rollB;
      });
      
      if (date === reportDate) {
        setDailyAbsentees(sortedCurrentData as any);
        await CacheService.cacheData('attendance_daily', madrasah.id, sortedCurrentData);
      }
      
      // Auto-send SMS if configured
      if (madrasah?.config_json?.features?.student_attendance_sms) {
        try {
          const smsPromises = [];
          
          const templates = (madrasah?.config_json as any)?.features?.sms_templates || {};
          let presentMsgEn = templates.attendance_present || (lang === 'bn'
            ? '{institution_name}\n{student_name} (রোল:{roll}) আজ উপস্থিত।'
            : '{institution_name}\n{student_name} (Roll:{roll}) is PRESENT today.');
          let absentMsgEn = templates.attendance_absent || (lang === 'bn'
            ? '{institution_name}\n{student_name} (রোল:{roll}) আজ অনুপস্থিত।'
            : '{institution_name}\n{student_name} (Roll:{roll}) is ABSENT today.');
          let lateMsgEn = templates.attendance_late || (lang === 'bn'
            ? '{institution_name}\n{student_name} (রোল:{roll}) আজ দেরিতে এসেছে।'
            : '{institution_name}\n{student_name} (Roll:{roll}) arrived LATE today.');
          let leaveMsgEn = templates.attendance_leave || '';

          const msgMap: Record<string, string> = {
            'present': presentMsgEn,
            'absent': absentMsgEn,
            'late': lateMsgEn,
            'leave': leaveMsgEn,
          };

          const sids = Array.from(smsEligibleStudentIds);
          const activeStudents = students.filter(s => sids.includes(s.id));
          
          // Group by status
          const grouped = activeStudents.reduce((acc, student) => {
            const st = attendance[student.id];
            if (st === 'present' || st === 'absent' || st === 'late' || st === 'leave') {
              if (!acc[st]) acc[st] = [];
              acc[st].push(student);
            }
            return acc;
          }, {} as Record<string, any[]>);

          for (const st of Object.keys(grouped)) {
            if (grouped[st].length > 0 && msgMap[st]) {
              smsPromises.push(smsApi.sendBulk(madrasah.id, grouped[st], msgMap[st]));
            }
          }
          
          if (smsPromises.length > 0) {
            Promise.all(smsPromises).catch(e => {
              console.error("Auto SMS failed", e);
              alert(lang === 'bn' ? `অটো এসএমএস পাঠানো সম্ভব হয়নি: ${e.message}` : `Auto SMS failed: ${e.message}`);
            });
          }
        } catch (autoSmsErr) {
          console.error("Auto SMS error: ", autoSmsErr);
        }
      }

      // Smartphone App Push & In-App Notification Trigger for Absent students
      let instConfig = madrasah?.config_json as any;
      if (typeof instConfig === 'string') {
        try { instConfig = JSON.parse(instConfig); } catch { instConfig = {}; }
      }
      const isParentPortalActive = instConfig?.modules?.parent_portal !== false;
      if (isParentPortalActive) {
        try {
          const absentees = students.filter(s => attendance[s.id] === 'absent');
          if (absentees.length > 0) {
            NotificationService.sendAbsentNotifications({
              institutionId: madrasah.id,
              institutionName: madrasah.name,
              institutionConfig: instConfig,
              date,
              className: selectedClass?.class_name || '',
              absentees: absentees.map(s => ({
                id: s.id,
                student_name: s.student_name,
                name_en: s.name_en,
                roll: s.roll,
                guardian_phone: s.guardian_phone,
                guardian_phone_2: s.guardian_phone_2,
                class_name: selectedClass?.class_name || '',
              })),
            }).catch(pushErr => console.warn('[Attendance] Push notification notice:', pushErr));
          }

          const presentStudents = students.filter(s => attendance[s.id] === 'present' || attendance[s.id] === 'late');
          if (presentStudents.length > 0) {
            NotificationService.sendPresentNotifications({
              institutionId: madrasah.id,
              institutionName: madrasah.name,
              institutionConfig: instConfig,
              date,
              className: selectedClass?.class_name || '',
              presents: presentStudents.map(s => ({
                id: s.id,
                student_name: s.student_name,
                name_en: s.name_en,
                roll: s.roll,
                guardian_phone: s.guardian_phone,
                guardian_phone_2: s.guardian_phone_2,
                class_name: selectedClass?.class_name || '',
                arrival_time: arrivalTime[s.id] || undefined,
              })),
            }).catch(pushErr => console.warn('[Attendance] Present push notification notice:', pushErr));
          }
        } catch (pushErr) {
          console.warn('[Attendance] Push trigger notice:', pushErr);
        }
      }

      // Auto-send Zero-Cost Internet Voice Call for Absent students if enabled + auto_send is ON
      if (
        isOnline &&
        canUseInternetVoiceCall &&
        internetVoiceConfig.attendanceEnabled &&
        internetVoiceConfig.attendanceAutoSend &&
        approvedAttendanceInternetVoice
      ) {
        const autoAbsentees = students.filter(s => attendance[s.id] === 'absent');
        if (autoAbsentees.length > 0) {
          sendAbsentInternetVoiceAlerts(autoAbsentees, true).catch((ivErr) =>
            console.warn('[Attendance] Auto internet voice alert notice:', ivErr)
          );
        }
      }

      setSuccessTitle(lang === 'bn' ? 'সফল হয়েছে!' : 'Success!');
      setSuccessMessage(lang === 'bn' ? 'হাজিরা সফলভাবে ডাটাবেসে সংরক্ষিত হয়েছে।' : 'Attendance has been successfully saved to the database.');
      setShowSuccessModal(true);
      
      if (triggerRefresh) triggerRefresh();
    } catch (err: any) { 
      setErrorTitle(lang === 'bn' ? 'হাজিরা সংরক্ষণ ব্যর্থ' : 'Save Failed');
      setErrorDetails(err.message);
      setShowErrorModal(true);
    } finally { 
      setSaving(false); 
    }
  };

  const sendAbsentAlerts = async (customAbsents?: any[], customClassName?: string) => {
    if (!madrasah) return;
    
    const absents = customAbsents || students.filter(s => attendance[s.id] === 'absent');
    if (absents.length === 0) {
      setErrorTitle(lang === 'bn' ? 'শিক্ষার্থী নির্বাচন করুন' : 'No Selection');
      setErrorDetails(lang === 'bn' ? 'কোনো অনুপস্থিত শিক্ষার্থী পাওয়া যায়নি!' : 'No absent students found to send alerts.');
      setShowErrorModal(true);
      return;
    }

    setConfirmData({
      title: lang === 'bn' ? 'এসএমএস এলার্ট পাঠান' : 'Send SMS Alert',
      message: lang === 'bn' 
        ? `${absents.length} জন অনুপস্থিত শিক্ষার্থীর অভিভাবককে এসএমএস পাঠাতে চান?` 
        : `Send SMS alerts to guardians of ${absents.length} absent students?`,
      icon: 'sms',
      color: 'blue',
      action: async () => {
        if (isSendingAlertsRef.current) return;
        isSendingAlertsRef.current = true;
        setSendingAlerts(true);
        setShowConfirmModal(false);
        try {
          let message = attendanceSmsMessage.trim();
          if (!message) {
            const template = smsTemplates.find(t => t.id === selectedSmsTemplateId);
            message = template?.body || '';
          }

          if (!message.trim()) {
            throw new Error(lang === 'bn' ? 'এসএমএস টেমপ্লেট নির্বাচন করুন বা বার্তা লিখুন' : 'Please select an SMS template or enter a message');
          }

          await smsApi.sendBulk(madrasah.id, absents, message);
          
          setSuccessTitle(lang === 'bn' ? 'সফল হয়েছে!' : 'Success!');
          setSuccessMessage(lang === 'bn' ? `${absents.length} জন অভিভাবককে এসএমএস পাঠানো হয়েছে।` : `SMS alerts sent to ${absents.length} guardians.`);
          setShowSuccessModal(true);
        } catch (err: any) { 
          setErrorTitle(lang === 'bn' ? 'এসএমএস পাঠানো ব্যর্থ' : 'SMS Failed');
          setErrorDetails(err.message);
          setShowErrorModal(true);
        } finally { 
          isSendingAlertsRef.current = false;
          setSendingAlerts(false); 
        }
      }
    });
    setShowConfirmModal(true);
  };

  const sendAbsentVoiceAlerts = async (customAbsents?: any[], customClassName?: string) => {
    if (!madrasah) return;
    
    if (!selectedVoiceTemplateId) {
      setErrorTitle(lang === 'bn' ? 'ভয়েস নির্বাচন করুন' : 'Select Voice');
      setErrorDetails(lang === 'bn' ? 'অনুগ্রহ করে একটি ভয়েস টেমপ্লেট নির্বাচন করুন' : 'Please select a voice template to continue.');
      setShowErrorModal(true);
      return;
    }

    const absents = customAbsents || students.filter(s => attendance[s.id] === 'absent');
    if (absents.length === 0) {
      setErrorTitle(lang === 'bn' ? 'শিক্ষার্থী নির্বাচন করুন' : 'No Selection');
      setErrorDetails(lang === 'bn' ? 'কোনো অনুপস্থিত শিক্ষার্থী পাওয়া যায়নি!' : 'No absent students found!');
      setShowErrorModal(true);
      return;
    }

    const uniquePhoneNumbers = [...new Set(absents
      .map(s => {
        let p = s.guardian_phone || '';
        const digits = p.replace(/[^0-9]/g, '');
        if (digits.length === 11 && digits.startsWith('01')) return digits;
        if (digits.length === 13 && digits.startsWith('8801')) return digits.substring(2);
        if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
        return '';
      })
      .filter(p => p.length === 11)
    )];

    if (uniquePhoneNumbers.length === 0) {
      setErrorTitle(lang === 'bn' ? 'অবৈধ ফোন নম্বর' : 'Invalid phone numbers');
      setErrorDetails(lang === 'bn' ? 'কোনো অভিভাবকের সঠিক ফোন নম্বর পাওয়া যায়নি। (11 ডিজিট)' : 'No valid 11-digit guardian phone numbers found.');
      setShowErrorModal(true);
      return;
    }

    const pulses = getPulsesForVoice(selectedVoiceTemplateId);
    const estimatedCost = uniquePhoneNumbers.length * voiceRate * pulses;
    if (walletBalance < estimatedCost) {
      setErrorTitle(lang === 'bn' ? 'অপর্যাপ্ত ব্যালেন্স' : 'Insufficient Balance');
      setErrorDetails(lang === 'bn' ? `আপনার ব্যালেন্স কম। প্রয়োজন: ${estimatedCost} ৳` : `Insufficient balance. Required: ${estimatedCost} ৳`);
      setShowErrorModal(true);
      return;
    }

    setConfirmData({
      title: lang === 'bn' ? 'ভয়েস কল এলার্ট' : 'Voice Call Alert',
      message: lang === 'bn' 
        ? `${uniquePhoneNumbers.length} জন অভিভাবক-কে অনুপস্থিতি ভয়েস কল দিতে চান? (খরচ: ${estimatedCost} ৳)` 
        : `Send voice alerts to ${uniquePhoneNumbers.length} guardians? (Approx cost: ${estimatedCost} ৳)`,
      icon: 'voice',
      color: 'emerald',
      action: async () => {
        setSendingVoiceAlerts(true);
        setShowConfirmModal(false);
        try {
          const voice = voiceTemplates.find(v => v.id === selectedVoiceTemplateId);
          if (!voice) throw new Error('Voice template not found');

          // phoneNumbers is already uniquePhoneNumbers from above
          const phoneNumbers = uniquePhoneNumbers;

          if (phoneNumbers.length === 0) throw new Error('No valid phone numbers found');

          // Get sender number from institution
          const { data: instData } = await requestManager.cachedFetch('institutions', (q: any) => 
            q.select('voice_sender_id').eq('id', madrasah.id).single(),
            `institution_voice_sender:${madrasah.id}`,
            CACHE_TTLS.LONG
          );
          let sNumber = instData?.voice_sender_id || madrasah.voice_sender_id || '';
          
          if (!sNumber) {
            // Fallback: try to fetch first available sender from API
            const sHeaders = await getAuthHeaders();
            const sRes = await fetch('/api/awaj/senders', { headers: sHeaders });
            if (sRes.ok) {
              const sData = await sRes.json();
              const sList = Array.isArray(sData) ? sData : (sData.senders || sData.data || []);
              if (sList.length > 0) {
                sNumber = (sList[0].callingNumber || sList[0].caller_id || sList[0].id).toString();
              }
            }
          }

          if (!sNumber) throw new Error(lang === 'bn' ? 'কোনো ভয়েস সেন্ডার আইডি খুঁজে পাওয়া যায়নি।' : 'No voice sender ID found.');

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

          const requestId = crypto.randomUUID();
          const voiceName = voice.provider_voice_name || voice.title || voice.name || voice.voice_name || voice.id;
          
          const payload = {
            request_id: requestId,
            voice: voiceName,
            voice_id: voice.id,
            voice_template_id: voice.id,
            file_url: voice.file_url,
            voices: voice.file_url ? [voice.file_url] : undefined,
            sender: sNumber,
            phone_numbers: phoneNumbers,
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
            let errMessage = errorData.error || errorData.message || 'Failed to initiate voice call';
            if (errorData.details) {
                errMessage += ' - ' + (typeof errorData.details === 'string' ? errorData.details : JSON.stringify(errorData.details));
            }
            throw new Error(errMessage);
          }

          const result = await response.json();
          const campaignId = result.broadcast?.id || result.id || requestId;

          // Log to database & deduct balance via authenticated backend endpoint (supports main & branch accounts)
          const recordHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });
          if (recordHeaders.Authorization) {
            const recordRes = await fetch('/api/awaj', {
              method: 'POST',
              headers: recordHeaders,
              body: JSON.stringify({
                action: 'record_broadcast',
                institution_id: madrasah.id,
                voice_template_id: voice.id,
                target_type: 'students',
                target_class_name: customClassName || selectedClass?.class_name || 'Attendance Class',
                total_numbers: phoneNumbers.length,
                estimated_cost: estimatedCost,
                status: 'sending',
                provider_campaign_id: campaignId,
                deduct_balance: true,
                deduct_amount: estimatedCost
              })
            });
            const recordJson = await recordRes.json().catch(() => ({}));
            if (!recordRes.ok) {
              throw new Error(recordJson.error || 'Failed to record voice broadcast');
            }
            if (typeof recordJson.balance === 'number') {
              setWalletBalance(recordJson.balance);
            } else {
              setWalletBalance(prev => Math.max(0, prev - estimatedCost));
            }
          } else {
            const { error: insertErr } = await supabase.from('voice_broadcasts').insert({
              institution_id: madrasah.id,
              voice_template_id: voice.id,
              target_type: 'students',
              target_class_name: customClassName || selectedClass?.class_name || 'Attendance Class',
              total_numbers: phoneNumbers.length,
              estimated_cost: estimatedCost,
              status: 'sending',
              provider_campaign_id: campaignId
            });
            if (insertErr) throw insertErr;

            const { error: deductError } = await supabase.rpc('deduct_balance', {
              p_institution_id: madrasah.id,
              p_amount: estimatedCost
            });

            if (deductError) console.error('Error deducting balance:', deductError);
            setWalletBalance(prev => prev - estimatedCost);
          }
          
          setSuccessTitle(lang === 'bn' ? 'সফল হয়েছে!' : 'Success!');
          setSuccessMessage(lang === 'bn' ? `${absents.length} জন অভিভাবককে ভয়েস কল রিকোয়েস্ট পাঠানো হয়েছে।` : `Voice call request sent to ${absents.length} guardians.`);
          setShowSuccessModal(true);
        } catch (err: any) {
          setErrorTitle(lang === 'bn' ? 'ভয়েস কল ব্যর্থ' : 'Voice Call Failed');
          setErrorDetails(err.message);
          setShowErrorModal(true);
        } finally {
          setSendingVoiceAlerts(false);
        }
      }
    });
    setShowConfirmModal(true);
  };

  const sendAbsentInternetVoiceAlerts = async (customAbsents?: any[], skipConfirm: boolean = false) => {
    if (!madrasah || !canUseInternetVoiceCall || !internetVoiceConfig.attendanceEnabled) return;

    if (!approvedAttendanceInternetVoice) {
      if (!skipConfirm) {
        setErrorTitle(lang === 'bn' ? 'অনুমোদিত ভয়েস প্রয়োজন' : 'Approved Voice Required');
        setErrorDetails(
          lang === 'bn'
            ? 'অ্যাকাউন্ট -> অটোমেশন ও পারমিশন থেকে সুপার অ্যাডমিন অনুমোদিত একটি ভয়েস টেমপ্লেট নির্বাচন করুন।'
            : 'Please select a Super Admin approved voice template in Account -> Automation & Permissions.'
        );
        setShowErrorModal(true);
      }
      return;
    }

    const absents = customAbsents || students.filter(s => attendance[s.id] === 'absent');
    if (absents.length === 0) {
      if (!skipConfirm) {
        setErrorTitle(lang === 'bn' ? 'শিক্ষার্থী নির্বাচন করুন' : 'No Selection');
        setErrorDetails(lang === 'bn' ? 'কোনো অনুপস্থিত শিক্ষার্থী পাওয়া যায়নি!' : 'No absent students found!');
        setShowErrorModal(true);
      }
      return;
    }

    const studentIds = Array.from(
      new Set(absents.map((s) => s.student_id || s.id).filter(Boolean))
    );
    const targetPhones = Array.from(
      new Set(
        absents
          .map((s) => {
            const digits = String(s.guardian_phone || '').replace(/[^0-9]/g, '');
            if (digits.length === 11 && digits.startsWith('01')) return digits;
            if (digits.length === 13 && digits.startsWith('8801')) return digits.substring(2);
            if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
            return '';
          })
          .filter((p) => p.length === 11)
      )
    );

    if (studentIds.length === 0 && targetPhones.length === 0) {
      if (!skipConfirm) {
        setErrorTitle(lang === 'bn' ? 'প্রাপক পাওয়া যায়নি' : 'No Targets');
        setErrorDetails(lang === 'bn' ? 'অনুপস্থিত শিক্ষার্থীদের কোনো অভিভাবক নম্বর পাওয়া যায়নি।' : 'No guardian contacts found for absent students.');
        setShowErrorModal(true);
      }
      return;
    }

    const executeSend = async () => {
      setSendingInternetVoiceAlerts(true);
      try {
        const resJson = await sendInternetVoiceBroadcast({
          institutionId: madrasah.id,
          voiceTemplateId: approvedAttendanceInternetVoice.id,
          studentIds,
          targetPhones,
          title: lang === 'bn' ? 'অনুপস্থিতি ফ্রি ইন্টারনেট ভয়েস কল' : 'Absence Internet Voice Call',
          body:
            lang === 'bn'
              ? `${madrasah.name} থেকে আজকের অনুপস্থিতি সংক্রান্ত ভয়েস বার্তা এসেছে। রিসিভ করে শুনুন।`
              : `Absence voice alert from ${madrasah.name}.`,
        });
        if (!skipConfirm) {
          setSuccessTitle(lang === 'bn' ? 'ফ্রি ইন্টারনেট ভয়েস কল সফল!' : 'Internet Voice Call Sent!');
          setSuccessMessage(
            lang === 'bn'
              ? `মোট ${resJson.total_targets} জন অনুপস্থিত শিক্ষার্থীর অভিভাবককে ফ্রি ইন্টারনেট ভয়েস কল পাঠানো হয়েছে (${resJson.pushed_devices_count}টি ডিভাইসে রিয়েল-টাইম পুশ)। খরচ: ০ টাকা।`
              : `Sent to ${resJson.total_targets} absent guardians (${resJson.pushed_devices_count} devices pushed, 0 BDT cost).`
          );
          setShowSuccessModal(true);
        }
      } catch (err: any) {
        if (!skipConfirm) {
          setErrorTitle(lang === 'bn' ? 'ইন্টারনেট ভয়েস কল ব্যর্থ' : 'Internet Voice Call Failed');
          setErrorDetails(err?.message || 'Unknown error');
          setShowErrorModal(true);
        }
      } finally {
        setSendingInternetVoiceAlerts(false);
      }
    };

    if (skipConfirm) {
      await executeSend();
      return;
    }

    setConfirmData({
      title: lang === 'bn' ? 'ফ্রি ইন্টারনেট ভয়েস কল (০ টাকা)' : 'Free Internet Voice Call (0 BDT)',
      message:
        lang === 'bn'
          ? `${absents.length} জন অনুপস্থিত শিক্ষার্থীর অভিভাবককে "${approvedAttendanceInternetVoice.title}" ভয়েস বার্তাটি ফ্রি ইন্টারনেট কলের মাধ্যমে পাঠাতে চান? (খরচ: ০ টাকা)`
          : `Send free internet voice alert "${approvedAttendanceInternetVoice.title}" to ${absents.length} absent students' guardians? (Cost: 0 BDT)`,
      icon: 'voice',
      color: 'emerald',
      action: async () => {
        setShowConfirmModal(false);
        await executeSend();
      },
    });
    setShowConfirmModal(true);
  };

  const saveSettings = async () => {
    if (!madrasah) return;
    setSavingSettings(true);
    try {
      const currentSettings = madrasah.config_json?.attendance_settings || {};
      const classSessions = { ...(currentSettings.class_sessions || {}) };
      const classTimes = { ...(currentSettings.class_times || {}) };
      
      let updatedSettings: any = { ...currentSettings };

      if (settingsClassId === 'global') {
        updatedSettings.sessions = settingsSessions;
        updatedSettings.start_time = startTime;
        updatedSettings.end_time = endTime;
        updatedSettings.half_day_time = halfDayTime;
        updatedSettings.full_day_time = fullDayTime;
        updatedSettings.late_grace_minutes = Number(lateGraceMinutes) >= 0 ? Number(lateGraceMinutes) : 10;
      } else {
        classSessions[settingsClassId] = settingsSessions;
        updatedSettings.class_sessions = classSessions;
        
        classTimes[settingsClassId] = {
          start_time: startTime,
          end_time: endTime,
          half_day_time: halfDayTime,
          full_day_time: fullDayTime,
          late_grace_minutes: Number(lateGraceMinutes) >= 0 ? Number(lateGraceMinutes) : 10,
        };
        updatedSettings.class_times = classTimes;
      }

      updatedSettings.checkout_enabled = Boolean(checkoutEnabled);
      updatedSettings.checkout_min_gap_minutes = Math.max(5, Number(checkoutMinGapMinutes) || 60);
      updatedSettings.checkout_after_time = checkoutAfterTime || '';
      updatedSettings.checkout_sms_enabled = Boolean(checkoutSmsEnabled);

      const updatedConfig = {
        ...madrasah.config_json,
        attendance_settings: updatedSettings
      };
      
      const { error } = await supabase
        .from('institutions')
        .update({ config_json: updatedConfig })
        .eq('id', madrasah.id);
        
      if (error) throw error;

      // Update local madrasah config_json reference immediately
      madrasah.config_json = updatedConfig;

      // Update cached profile in OfflineService so useAuth immediately reflects updated settings
      const cachedProfile = OfflineService.getCache('profile');
      if (cachedProfile) {
        if (cachedProfile.madrasah) {
          OfflineService.setCache('profile', {
            ...cachedProfile,
            madrasah: {
              ...cachedProfile.madrasah,
              config_json: updatedConfig
            }
          });
        } else {
          OfflineService.setCache('profile', {
            ...cachedProfile,
            config_json: updatedConfig
          });
        }
      }
      const cachedInst = OfflineService.getCache('institution');
      if (cachedInst) {
        OfflineService.setCache('institution', {
          ...cachedInst,
          config_json: updatedConfig
        });
      }

      // Immediately recalculate status ('present' vs 'late') and late_minutes for today's & selected date's biometric records
      try {
        const todayStr = getTodayDateString();
        const datesToRecalc = Array.from(new Set([todayStr, date, reportDate].filter(Boolean)));
        const { data: todayAtts } = await supabase
          .from('attendance')
          .select('*')
          .eq('institution_id', madrasah.id)
          .in('date', datesToRecalc)
          .in('status', ['present', 'late']);

        if (todayAtts && todayAtts.length > 0) {
          const recalcPromises: any[] = [];
          for (const rec of todayAtts) {
            let punchTimeStr: string | null = rec.arrival_time || null;
            if (!punchTimeStr && rec.updated_at && !rec.recorded_by) {
              try {
                const dt = new Date(rec.updated_at);
                const dhakaStr = dt.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: false });
                if (dhakaStr && dhakaStr.includes(':')) punchTimeStr = dhakaStr;
              } catch {}
            }

            if (!punchTimeStr) continue;

            const recClassTimes = rec.class_id ? updatedSettings.class_times?.[rec.class_id] : null;
            const recStartTime = recClassTimes?.start_time || updatedSettings.start_time || '08:00';
            const recGrace = Number(recClassTimes?.late_grace_minutes ?? updatedSettings.late_grace_minutes ?? 10);

            const timeParts = punchTimeStr.split(':');
            const startParts = recStartTime.split(':');
            if (timeParts.length >= 2 && startParts.length >= 2) {
              const punchTotal = parseInt(timeParts[0], 10) * 60 + parseInt(timeParts[1], 10);
              const startTotal = parseInt(startParts[0], 10) * 60 + parseInt(startParts[1], 10);
              const diff = punchTotal - startTotal;

              const newStatus: 'present' | 'late' = diff > recGrace ? 'late' : 'present';
              const newLateMins: number | null = newStatus === 'late' ? diff : null;

              if (rec.status !== newStatus || rec.late_minutes !== newLateMins) {
                recalcPromises.push(
                  supabase
                    .from('attendance')
                    .update({ status: newStatus, late_minutes: newLateMins })
                    .eq('id', rec.id)
                );
              }
            }
          }
          if (recalcPromises.length > 0) {
            await Promise.allSettled(recalcPromises);
          }
        }
      } catch (recalcErr) {
        console.warn('Error recalculating attendance after settings update:', recalcErr);
      }

      // Invalidate Pattern on settings change as it affects attendance logic
      dailyAttendanceCache.clear();
      invalidateExamAttendanceStatsCache(madrasah.id);
      await requestManager.invalidatePattern('institution');
      await requestManager.invalidatePattern('institutions');
      await requestManager.invalidatePattern('attendance');
      await requestManager.invalidatePattern(`attendance:${madrasah.id}`);
      await requestManager.invalidatePattern(`dashboard_`);

      if (selectedClass && selectedClass.id !== 'all') {
        await fetchStudents(selectedClass.id, true);
      }
      if (activeTab === 'report') {
        await fetchReport(selectedClass?.id || 'all');
      }
      
      if (triggerRefresh) triggerRefresh();
      
      setSuccessTitle(lang === 'bn' ? 'সেটিংস সংরক্ষিত!' : 'Settings Saved!');
      setSuccessMessage(lang === 'bn' ? 'আপনার হাজিরা সেটিংস সফলভাবে আপডেট করা হয়েছে এবং আজকের হাজিরা পুনঃগণনা করা হয়েছে।' : 'Your attendance settings have been successfully updated.');
      setShowSuccessModal(true);
      setShowSettingsModal(false);
    } catch (err: any) {
      setErrorTitle(lang === 'bn' ? 'সেটিংস সেভ ব্যর্থ' : 'Settings Failed');
      setErrorDetails(err.message);
      setShowErrorModal(true);
    } finally {
      setSavingSettings(false);
    }
  };

  const addSession = () => {
    if (!newSessionName.trim()) return;
    const newSession = {
      id: newSessionName.toLowerCase().replace(/\s+/g, '_') + '_' + Date.now(),
      name: newSessionName.trim()
    };
    setSettingsSessions(prev => [...(Array.isArray(prev) ? prev : []), newSession]);
    setNewSessionName('');
  };

  const removeSession = (id: string) => {
    setSettingsSessions(prev => prev.filter(s => s.id !== id));
  };

  const handleDownloadReportPDF = async () => {
    if (!reportData || reportData.length === 0 || !selectedClass) return;
    setDownloadingReport(true);
    setDownloadProgress(0);
    try {
        const titleLabel = reportType === 'monthly'
          ? new Date(parseInt(selectedMonth.split('-')[0]), parseInt(selectedMonth.split('-')[1]) - 1).toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', { month: 'long', year: 'numeric' })
          : reportType === 'yearly'
          ? (lang === 'bn' ? `বাৎসরিক রিপোর্ট (${selectedYear})` : `Yearly Report (${selectedYear})`)
          : (lang === 'bn' ? `দৈনিক রিপোর্ট (${reportDate})` : `Daily Report (${reportDate})`);
        await generateAttendanceReportPDF(reportData, madrasah, selectedClass.class_name, titleLabel, lang, (p) => setDownloadProgress(p));
    } catch (err: any) {
        console.error('Failed to generate PDF:', err);
    } finally {
        setDownloadingReport(false);
        setDownloadProgress(0);
    }
  };

  if (canUseQrOnly) {
    return (
      <div className={`space-y-6 animate-in fade-in duration-500 pb-20 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-3">
            <button onClick={onBack} className={`w-10 h-10 rounded-xl flex items-center justify-center border shadow-sm active:scale-95 transition-all ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
              <ArrowLeft size={20} />
            </button>
            <h1 className={`text-xl font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E293B]'}`}>
              {lang === 'bn' ? 'QR স্ক্যান হাজিরা' : 'QR Scan Attendance'}
            </h1>
          </div>
        </div>

        {showQrScannerModal && canUseQrScanner ? (
          <QrAttendanceScannerModal
            inlineMode
            isOpen={showQrScannerModal}
            onClose={() => setShowQrScannerModal(false)}
            madrasah={madrasah}
            selectedDate={date}
            activeSession={selectedSession}
            sessions={sessions}
            activeYearId={activeYear?.id || madrasah?.config_json?.active_academic_year_id || null}
            userId={userId}
            classes={classes}
            lang={lang}
            isDark={isDark}
            allowedClassIds={
              profile?.role === 'teacher' &&
              Array.isArray(profile?.permissions?.allowed_classes) &&
              profile.permissions.allowed_classes.length > 0
                ? profile.permissions.allowed_classes
                : undefined
            }
            onAttendanceUpdated={async () => {
              await requestManager.invalidatePattern('attendance');
              await requestManager.invalidatePattern('fetch:attendance');
              if (madrasah?.id) {
                await requestManager.invalidatePattern(`stats:${madrasah.id}`);
              }
              triggerRefresh?.();
            }}
          />
        ) : (
          <div className={`rounded-[2rem] border p-8 text-center max-w-lg mx-auto shadow-bubble space-y-5 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
            <div className={`w-20 h-20 rounded-3xl mx-auto flex items-center justify-center ${isDark ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-emerald-50 text-emerald-600 border border-emerald-100'}`}>
              <QrCode size={40} />
            </div>
            <div className="space-y-2">
              <h2 className={`text-xl font-black font-noto ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {lang === 'bn' ? 'QR কোড স্ক্যান করে হাজিরা নিন' : 'Take Attendance via QR Scan'}
              </h2>
              <p className={`text-sm font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {lang === 'bn'
                  ? 'আপনাকে শুধুমাত্র QR স্ক্যান হাজিরার অনুমতি দেওয়া হয়েছে। শিক্ষার্থীর আইডি কার্ডের QR কোড স্ক্যান করতে নিচের বাটনে ক্লিক করুন।'
                  : 'You have QR attendance access only. Click the button below to scan student ID card QR codes.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowQrScannerModal(true)}
              className="w-full py-4 px-6 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black font-noto text-base flex items-center justify-center gap-2.5 shadow-lg active:scale-95 transition-all"
            >
              <QrCode size={22} />
              {lang === 'bn' ? 'QR স্ক্যানার চালু করুন' : 'Open QR Scanner'}
            </button>
          </div>
        )}
      </div>
    );
  }

  if (canUseQrScanner && showQrScannerModal) {
    return (
      <div className={`space-y-4 animate-in fade-in duration-300 pb-4 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
        <QrAttendanceScannerModal
          inlineMode
          isOpen={showQrScannerModal}
          onClose={() => setShowQrScannerModal(false)}
          madrasah={madrasah}
          selectedDate={date}
          activeSession={selectedSession}
          sessions={sessions}
          activeYearId={activeYear?.id || madrasah?.config_json?.active_academic_year_id || null}
          userId={userId}
          classes={classes}
          lang={lang}
          isDark={isDark}
          allowedClassIds={
            profile?.role === 'teacher' &&
            Array.isArray(profile?.permissions?.allowed_classes) &&
            profile.permissions.allowed_classes.length > 0
              ? profile.permissions.allowed_classes
              : undefined
          }
          onAttendanceUpdated={async () => {
            dailyAttendanceCache.clear();
            if (madrasah?.id) {
              invalidateExamAttendanceStatsCache(madrasah.id);
            }
            await requestManager.invalidatePattern('attendance');
            await requestManager.invalidatePattern('fetch:attendance');
            if (madrasah?.id) {
              await requestManager.invalidatePattern(`stats:${madrasah.id}`);
            }
            if (selectedClass) {
              if (activeTab === 'daily') {
                await fetchStudents(selectedClass.id, true);
              } else {
                await fetchReport(selectedClass.id);
              }
            }
            triggerRefresh?.();
          }}
        />
      </div>
    );
  }

  return (
    <div className={`space-y-6 animate-in fade-in duration-500 pb-20 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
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
              {lang === 'bn' ? 'ফাইল তৈরি হচ্ছে...' : 'Generating File...'}
            </h3>
            <p className="text-slate-500 text-sm">
              {lang === 'bn' ? 'দয়া করে কিছুক্ষণ অপেক্ষা করুন।' : 'Please wait while we prepare your document.'}
            </p>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between px-2">
        <div className="flex items-center gap-3">
          <button onClick={onBack} className={`w-10 h-10 rounded-xl flex items-center justify-center border shadow-sm active:scale-95 transition-all ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}><ArrowLeft size={20}/></button>
          <h1 className={`text-xl font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E293B]'}`}>{t('attendance_daily', lang)}</h1>
        </div>
        <div className="flex items-center gap-2">
          {canUseQrScanner && (
            <button
              type="button"
              onClick={() => setShowQrScannerModal(true)}
              title={lang === 'bn' ? 'QR স্ক্যান হাজিরা' : 'QR Scan Attendance'}
              className={`px-3 h-10 rounded-xl flex items-center justify-center gap-1.5 active:scale-95 transition-all text-xs font-black font-noto border shadow-xs ${
                isDark
                  ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'
                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
              }`}
            >
              <QrCode size={16} className="shrink-0" />
              <span className="sm:hidden">{lang === 'bn' ? 'QR হাজিরা' : 'QR Scan'}</span>
              <span className="hidden sm:inline">{lang === 'bn' ? 'QR স্ক্যান হাজিরা' : 'QR Scan Attendance'}</span>
            </button>
          )}
          <button 
            onClick={() => setShowBiometricModal(true)} 
            title={lang === 'bn' ? 'বায়োমেট্রিক মেশিন সেটিং' : 'Biometric Machine Setup'}
            className={`w-10 h-10 rounded-xl flex items-center justify-center active:scale-95 transition-all relative ${
              isDark ? 'bg-slate-800 text-blue-400 border border-slate-700' : 'bg-blue-50 text-[#2563EB] border border-blue-100'
            }`}
          >
            <Cpu size={18} />
            <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white dark:border-slate-900 animate-pulse"></span>
          </button>
          <button onClick={() => setShowSettingsModal(true)} title={lang === 'bn' ? 'সেশন সেটিংস' : 'Session Settings'} className={`w-10 h-10 rounded-xl flex items-center justify-center active:scale-95 transition-all ${isDark ? 'bg-slate-800 text-slate-400 border border-slate-700' : 'bg-slate-50 text-slate-400'}`}><Settings size={18} /></button>
          <button onClick={() => selectedClass && (activeTab === 'daily' ? fetchStudents(selectedClass.id, true) : fetchReport(selectedClass.id))} className={`w-10 h-10 rounded-xl flex items-center justify-center active:scale-95 transition-all ${isDark ? 'bg-slate-800 text-slate-400 border border-slate-700' : 'bg-slate-50 text-slate-400'}`}><RefreshCw size={18} /></button>
        </div>
      </div>


      <div className={`flex p-1 rounded-[1.5rem] border shadow-sm transition-all ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
        {(['daily', 'report'] as const).map(tab => (
          <button key={tab} onClick={() => setActiveTab(tab)} className={`flex-1 py-3 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all duration-300 ${activeTab === tab ? 'bg-[#2563EB] text-white shadow-premium' : 'text-slate-400'}`}>
            {tab === 'daily' ? t('attendance_daily', lang) : t('attendance_report', lang)}
          </button>
        ))}
      </div>

      {isViewingArchivedYear && activeTab === 'daily' && (
        <div className={`p-4 sm:p-5 rounded-3xl border-2 space-y-2 ${
          effectiveArchivedReadOnly
            ? (isDark ? 'bg-amber-950/35 border-amber-500/40 text-amber-200' : 'bg-amber-50 border-amber-300 text-amber-950')
            : (isDark ? 'bg-orange-950/35 border-orange-500/50 text-orange-200' : 'bg-orange-50 border-orange-300 text-orange-950')
        }`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                effectiveArchivedReadOnly
                  ? (isDark ? 'bg-amber-500/20 text-amber-400' : 'bg-amber-100 text-amber-600')
                  : (isDark ? 'bg-orange-500/20 text-orange-400' : 'bg-orange-100 text-orange-600')
              }`}>
                <AlertTriangle size={20} />
              </div>
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-black font-noto leading-snug">
                  {effectiveArchivedReadOnly
                    ? (lang === 'bn'
                        ? `পুরনো শিক্ষাবর্ষ (${viewedAcademicYear?.year_name || activeYear?.year_name || ''}) — শুধু দেখার মোড (Read-Only)।`
                        : `Archived year (${viewedAcademicYear?.year_name || activeYear?.year_name || ''}) — Read-Only mode.`)
                    : (lang === 'bn'
                        ? `এডিট আনলক করা আছে (${viewedAcademicYear?.year_name || activeYear?.year_name || ''}) — পরিবর্তন সরাসরি এই পুরনো শিক্ষাবর্ষে সংরক্ষিত হবে।`
                        : `Editing unlocked for archived year (${viewedAcademicYear?.year_name || activeYear?.year_name || ''}) — changes save to this historical year.`)}
                </p>
                <p className={`text-[11px] font-bold font-noto ${isDark ? 'text-amber-300/80' : 'text-amber-800/80'}`}>
                  {effectiveArchivedReadOnly
                    ? (lang === 'bn'
                        ? 'হাজিরা সংশোধন করতে উপরের ব্যানার থেকে "এডিট আনলক করুন" ব্যবহার করুন।'
                        : 'Use "Unlock Edit" from the top banner if you need to correct historical attendance.')
                    : (lang === 'bn'
                        ? 'সংশোধন শেষে উপরের ব্যানার থেকে "আবার লক করুন" বাটনে ক্লিক করুন।'
                        : 'Click "Re-Lock" in the top banner once finished.')}
                </p>
              </div>
            </div>
            {onReturnToActiveYear && (
              <button
                type="button"
                onClick={onReturnToActiveYear}
                className="px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-2xl text-xs font-black font-noto shrink-0 shadow-sm active:scale-95 transition-all cursor-pointer"
              >
                {lang === 'bn'
                  ? `${realActiveAcademicYear?.year_name || 'বর্তমান শিক্ষাবর্ষ'}-এ ফিরে যান ↩️`
                  : `Return to ${realActiveAcademicYear?.year_name || 'Active Year'} ↩️`}
              </button>
            )}
          </div>
        </div>
      )}

      <div className={`p-6 rounded-[2.5rem] border shadow-bubble space-y-4 transition-all ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-slate-100'}`}>
        <div className={activeTab === 'daily' ? "grid grid-cols-1 sm:grid-cols-2 gap-3" : "space-y-4"}>
          <div className="relative">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2 mb-1.5 block">{t('class_select', lang)}</label>
            <button onClick={() => setShowClassDropdown(!showClassDropdown)} className={`w-full h-14 px-4 rounded-2xl border-2 flex items-center justify-between group active:scale-[0.99] transition-all ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}>
              <span className="font-black font-noto truncate text-[13px] sm:text-sm">{selectedClass ? (selectedClass.id === 'all' ? (lang === 'bn' ? 'সকল ক্লাস (সম্পূর্ণ প্রতিষ্ঠান)' : 'All Classes (Entire Institution)') : selectedClass.class_name) : t('class_choose', lang)}</span>
              <ChevronDown size={18} className="text-slate-300 transition-transform duration-300 group-focus:rotate-180" />
            </button>
            {showClassDropdown && (
              <div className={`absolute top-full left-0 right-0 mt-3 rounded-[2rem] shadow-bubble border z-[100] p-2 max-h-56 overflow-y-auto animate-in slide-in-from-top-2 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
                {activeTab === 'report' && (
                  <button onClick={() => { setSelectedClass({id: 'all', class_name: lang === 'bn' ? 'সকল ক্লাস (সম্পূর্ণ প্রতিষ্ঠান)' : 'All Classes (Entire Institution)'} as any); setShowClassDropdown(false); }} className={`w-full text-left px-5 py-4 rounded-xl mb-1 transition-all ${selectedClass?.id === 'all' ? 'bg-[#2563EB] text-white shadow-premium' : (isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-50 text-slate-700')}`}>
                    <span className="font-black font-noto text-[15px]">{lang === 'bn' ? 'সকল ক্লাস (সম্পূর্ণ প্রতিষ্ঠান)' : 'All Classes (Entire Institution)'}</span>
                  </button>
                )}
                {classes.map(cls => (
                  <button key={cls.id} onClick={() => { setSelectedClass(cls); setShowClassDropdown(false); }} className={`w-full text-left px-5 py-4 rounded-xl mb-1 transition-all ${selectedClass?.id === cls.id ? 'bg-[#2563EB] text-white shadow-premium' : (isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-50 text-slate-700')}`}>
                    <span className="font-black font-noto text-[15px]">{cls.class_name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeTab === 'daily' && (
            <div className="relative animate-in fade-in">
              <SmartDatePicker
                label={lang === 'bn' ? 'তারিখ' : 'Date'}
                value={date}
                onChange={setDate}
                lang={lang}
                isDark={isDark}
                minDate={activeYear?.start_date}
                maxDate={activeYear?.end_date}
              />
            </div>
          )}
        </div>

        {activeTab === 'daily' ? (
          sessions.length > 0 ? (
            <div className="relative mt-0 animate-in fade-in">
              <div className="relative">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2 mb-1.5 block">{lang === 'bn' ? 'বেলা/সেশন' : 'Session'}</label>
                <div className={`flex flex-wrap p-1.5 rounded-2xl border-2 shadow-inner gap-1 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                  {sessions.map(s => (
                    <button 
                      key={s.id}
                      onClick={() => setSelectedSession(s.id)} 
                      className={`flex-1 min-w-[80px] py-3 rounded-xl text-[11px] font-black uppercase tracking-widest transition-all ${selectedSession === s.id ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50') : 'text-slate-400 hover:text-slate-600'}`}
                    >
                      {lang === 'bn' ? (s.name === 'Morning' ? 'সকাল' : s.name === 'Afternoon' ? 'বিকাল' : s.name) : (s.name === 'সকাল' ? 'Morning' : s.name === 'বিকাল' ? 'Afternoon' : s.name)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null
        ) : (
            <div className="space-y-4 animate-in fade-in">
                <div className={`flex p-1 rounded-xl border transition-all ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                    <button onClick={() => setReportType('daily')} className={`flex-1 py-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${reportType === 'daily' ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>{lang === 'bn' ? 'দৈনিক' : 'Daily'}</button>
                    <button onClick={() => setReportType('monthly')} className={`flex-1 py-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${reportType === 'monthly' ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>{lang === 'bn' ? 'মাসিক' : 'Monthly'}</button>
                    <button onClick={() => setReportType('yearly')} className={`flex-1 py-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${reportType === 'yearly' ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>{lang === 'bn' ? 'বাৎসরিক' : 'Yearly'}</button>
                </div>
                
                {sessions.length > 0 && (
                  <div className="relative">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2 mb-1.5 block">
                          {lang === 'bn' ? 'সেশন নির্বাচন করুন' : 'Select Session'}
                      </label>
                      <div className={`flex flex-wrap p-1 rounded-xl border transition-all gap-1 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                          <button onClick={() => setSelectedSession('all')} className={`flex-1 min-w-[60px] py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${selectedSession === 'all' ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>{lang === 'bn' ? 'সব' : 'All'}</button>
                          {sessions.map(s => (
                            <button key={s.id} onClick={() => setSelectedSession(s.id)} className={`flex-1 min-w-[60px] py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${selectedSession === s.id ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>{lang === 'bn' ? (s.name === 'Morning' ? 'সকাল' : s.name === 'Afternoon' ? 'বিকাল' : s.name) : (s.name === 'সকাল' ? 'Morning' : s.name === 'বিকাল' ? 'Afternoon' : s.name)}</button>
                          ))}
                      </div>
                  </div>
                )}
                
                <div className="relative">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2 mb-1.5 block">
                        {reportType === 'daily' ? 'তারিখ নির্বাচন করুন' : reportType === 'monthly' ? 'মাস নির্বাচন করুন' : 'বছর নির্বাচন করুন'}
                    </label>
                    {reportType === 'daily' ? (
                        <SmartDatePicker
                          value={reportDate}
                          onChange={setReportDate}
                          lang={lang}
                          isDark={isDark}
                          minDate={activeYear?.start_date}
                          maxDate={activeYear?.end_date}
                        />
                    ) : reportType === 'monthly' ? (
                        <CompactMonthPicker
                          value={selectedMonth}
                          onChange={setSelectedMonth}
                          lang={lang}
                          isDark={isDark}
                        />
                    ) : (
                        <div className="relative">
                            <select className={`w-full h-14 pl-14 pr-6 border-2 rounded-2xl font-black outline-none focus:border-[#2563EB]/20 transition-all appearance-none ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`} value={selectedYear} onChange={(e) => setSelectedYear(e.target.value)}>
                                {(() => {
                                    const currentY = new Date().getFullYear();
                                    const yearsSet = new Set<number>();
                                    yearsSet.add(currentY);
                                    yearsSet.add(currentY - 1);
                                    yearsSet.add(currentY - 2);
                                    yearsSet.add(currentY - 3);
                                    yearsSet.add(currentY + 1);
                                    if (activeYear?.start_date && activeYear?.end_date) {
                                        const startY = parseInt(activeYear.start_date.slice(0, 4));
                                        const endY = parseInt(activeYear.end_date.slice(0, 4));
                                        for (let y = startY; y <= endY; y++) yearsSet.add(y);
                                    }
                                    return Array.from(yearsSet).sort((a, b) => b - a).map(y => (
                                        <option key={y} value={y}>{y}</option>
                                    ));
                                })()}
                            </select>
                            <Calendar className="absolute left-5 top-4 text-[#2563EB]" size={22}/>
                            <ChevronDown className="absolute right-5 top-4 text-slate-400 pointer-events-none" size={20}/>
                        </div>
                    )}
                </div>
            </div>
        )}
      </div>

      {fetchError && (
        <div className="p-5 bg-red-50 border border-red-100 rounded-[2rem] flex items-center gap-4 text-red-600 shadow-sm animate-in shake duration-500">
           <div className="w-12 h-12 bg-red-500 text-white rounded-2xl flex items-center justify-center shrink-0 shadow-lg"><AlertCircle size={24} /></div>
           <div className="min-w-0 flex-1">
              <p className="text-xs font-black uppercase tracking-wider">টেকনিক্যাল এরর!</p>
              <p className="text-[11px] font-bold opacity-80 leading-relaxed">{fetchError}</p>
           </div>
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <Loader2 className="animate-spin mb-4" size={40} />
          <p className="text-[10px] font-black uppercase tracking-[0.2em]">Syncing Data...</p>
        </div>
      ) : (
          <>
            {activeTab === 'daily' ? (
              isHoliday ? (
                <div className={`p-10 border-2 border-dashed rounded-[3rem] flex flex-col items-center text-center space-y-4 animate-in zoom-in duration-500 ${isDark ? 'bg-slate-900 border-slate-700 shadow-slate-950/50' : 'bg-amber-50 border-amber-200 shadow-amber-900/5'}`}>
                  <div className="relative inline-block">
                    <div className="absolute inset-0 bg-blue-500 blur-3xl opacity-20 animate-pulse" />
                    <div className={`relative w-20 h-20 rounded-full flex items-center justify-center mx-auto shadow-inner border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-amber-100 text-amber-600 border-amber-200'}`}>
                      <AlertTriangle size={40} />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <h3 className={`text-xl font-black font-noto ${isDark ? 'text-slate-100' : 'text-amber-900'}`}>আজ হাজিরা বন্ধ</h3>
                    <p className={`text-sm font-bold max-w-[250px] ${isDark ? 'text-slate-400' : 'text-amber-700/70'}`}>
                      {dayEvents.map(e => e.title).join(', ') || 'আজকের দিনে বিশেষ ইভেন্ট বা ছুটি রয়েছে।'}
                    </p>
                    <p className={`text-[10px] font-black uppercase tracking-widest pt-2 ${isDark ? 'text-blue-400' : 'text-amber-400'}`}>ক্যালেন্ডার অনুযায়ী আজ হাজিরা গ্রহণ করা সম্ভব নয়</p>
                  </div>
                </div>
              ) : students.length > 0 ? (
                <div className="space-y-3 animate-in slide-in-from-bottom-5">
                   <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6">
                      <div className="flex items-center gap-2">
                        <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">{lang === 'bn' ? 'শিক্ষার্থী তালিকা' : 'Student List'} ({students.length})</h4>
                        {existingAttRecords.length > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                            {lang === 'bn' ? 'সংরক্ষিত/বায়োমেট্রিক' : 'Recorded'}
                          </span>
                        )}
                      </div>
                      {/* Removed Mark All buttons per user request */}
                   </div>
                   <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                   {students.map(s => {
                     const isSubClassStudent = Boolean(selectedClass && selectedClass.id !== 'all' && s.class_id !== selectedClass.id && s.sub_class_id === selectedClass.id);
                     const isExtraBatchStudent = Boolean(isCoachingInstitution(madrasah) && selectedClass && selectedClass.id !== 'all' && s.class_id !== selectedClass.id && extraBatchStudentIds.has(s.id));
                     const mainClassName = allClassesMap[s.class_id] || classes.find(c => c.id === s.class_id)?.class_name || '';
                     const existingRec = findMatchingAttendance(existingAttRecords, s.id, selectedSession, sessions);
                     const shownArrivalTime = arrivalTime[s.id] || existingRec?.arrival_time || '';
                     const shownDepartureTime = existingRec?.departure_time || '';
                     return (
                     <div key={s.id} className={`p-3.5 sm:p-4 rounded-[1.8rem] border shadow-bubble flex flex-wrap items-center justify-between gap-3 group transition-all ${isDark ? 'bg-slate-800/50 border-slate-700 hover:bg-slate-800' : 'bg-white border-slate-100 hover:border-blue-100'}`}>
                        <div className="flex items-center gap-3 min-w-[140px] sm:min-w-[200px] flex-1">
                          <div className={`w-10 h-10 rounded-[1.1rem] flex flex-col items-center justify-center border shrink-0 shadow-inner ${isDark ? 'bg-slate-900 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                            <span className="text-[7px] sm:text-[8px] font-black opacity-40 leading-none">ROLL</span>
                            <span className="text-sm sm:text-base font-black leading-none mt-0.5">{s.roll || '-'}</span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h5 className={`font-black font-noto text-sm sm:text-[15px] leading-snug break-words ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`} title={s.student_name}>{s.student_name}</h5>
                              {isSubClassStudent && (
                                <span className={`text-[9px] font-black px-2 py-0.5 rounded-md border font-noto whitespace-nowrap ${
                                  isDark ? 'bg-indigo-900/40 text-indigo-300 border-indigo-700/50' : 'bg-indigo-50 text-indigo-600 border-indigo-200/70'
                                }`}>
                                  {lang === 'bn'
                                    ? `সাব-ক্লাস (${mainClassName || '...'})`
                                    : `Sub-Class (${mainClassName || '...'})`}
                                </span>
                              )}
                              {isExtraBatchStudent && !isSubClassStudent && (
                                <span className={`text-[9px] font-black px-2 py-0.5 rounded-md border font-noto whitespace-nowrap ${
                                  isDark ? 'bg-indigo-900/40 text-indigo-300 border-indigo-700/50' : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                }`}>
                                  {lang === 'bn'
                                    ? `অতিরিক্ত ব্যাচ${mainClassName ? ` (${mainClassName})` : ''}`
                                    : `Extra Batch${mainClassName ? ` (${mainClassName})` : ''}`}
                                </span>
                              )}
                            </div>
                            {s.registration_number && (
                              <p className="text-[10px] font-bold text-slate-400 mt-0.5 truncate">
                                {lang === 'bn' ? 'রেজিঃ' : 'Reg:'} {s.registration_number}
                              </p>
                            )}
                            {(shownArrivalTime || shownDepartureTime) && (
                              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                {shownArrivalTime && (
                                  <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black font-noto whitespace-nowrap ${
                                    isDark ? 'bg-emerald-900/40 text-emerald-300 border border-emerald-800/50' : 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                                  }`}>
                                    {lang === 'bn' ? `প্রবেশ: ${formatPunchTimeLabel(shownArrivalTime)}` : `In: ${formatPunchTimeLabel(shownArrivalTime)}`}
                                  </span>
                                )}
                                {shownDepartureTime && (
                                  <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black font-noto whitespace-nowrap ${
                                    isDark ? 'bg-rose-900/40 text-rose-300 border border-rose-800/50' : 'bg-rose-50 text-rose-700 border border-rose-200/70'
                                  }`}>
                                    {lang === 'bn' ? `ছুটি: ${formatPunchTimeLabel(shownDepartureTime)}` : `Out: ${formatPunchTimeLabel(shownDepartureTime)}`}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0 items-center ml-auto">
                           <button onClick={() => setStatus(s.id, 'present')} className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all ${attendance[s.id] === 'present' ? 'bg-emerald-500 text-white shadow-lg' : (isDark ? 'bg-slate-900 text-slate-600 border border-slate-700' : 'bg-slate-50 text-slate-300')}`} title={t('mark_present', lang, madrasah?.institution_type)}><CheckCircle size={18} /></button>
                           <button onClick={() => setStatus(s.id, 'absent')} className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all ${attendance[s.id] === 'absent' ? 'bg-red-500 text-white shadow-lg' : (isDark ? 'bg-slate-900 text-slate-600 border border-slate-700' : 'bg-slate-50 text-slate-300')}`} title={t('mark_absent', lang, madrasah?.institution_type)}><XCircle size={18} /></button>
                           <div className="flex flex-col items-center">
                             <button onClick={() => setStatus(s.id, 'late')} className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all ${attendance[s.id] === 'late' ? 'bg-amber-500 text-white shadow-lg' : (isDark ? 'bg-slate-900 text-slate-600 border border-slate-700' : 'bg-slate-50 text-slate-300')}`} title={t('mark_late', lang, madrasah?.institution_type)}>
                                {attendance[s.id] === 'late' ? (
                                 <span className="text-[13px] sm:text-sm font-black">{computeLateMins(arrivalTime[s.id])}</span>
                                ) : <Clock size={18} />}
                             </button>
                             {attendance[s.id] === 'late' && (
                               <span className="text-[7px] sm:text-[8px] font-black uppercase tracking-wider text-amber-500 mt-1 whitespace-nowrap animate-in fade-in slide-in-from-top-1">
                                 {lang === 'bn' ? 'মিনিট' : 'MIN'}
                               </span>
                             )}
                           </div>
                           <button onClick={() => setStatus(s.id, 'leave')} className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all ${attendance[s.id] === 'leave' ? 'bg-indigo-500 text-white shadow-lg' : (isDark ? 'bg-slate-900 text-slate-600 border border-slate-700' : 'bg-slate-50 text-slate-300')}`} title={t('mark_leave', lang, madrasah?.institution_type)}><CalendarOff size={18} /></button>
                        </div>
                     </div>
                     );
                   })}
                   </div>
                   <div className="flex flex-col gap-4 mt-8">
                        <button 
                          onClick={() => {
                            if (effectiveArchivedReadOnly) {
                              handleSave();
                              return;
                            }
                            if (!isOnline) {
                              setErrorTitle(lang === 'bn' ? 'অফলাইন' : 'Offline');
                              setErrorDetails(lang === 'bn' ? 'হাজিরা সেভ করতে ইন্টারনেট প্রয়োজন।' : 'Internet required to save attendance.');
                              setShowErrorModal(true);
                              return;
                            }
                            handleSave();
                          }} 
                          disabled={saving || !isOnline || effectiveArchivedReadOnly} 
                          className={`w-full h-16 font-black rounded-full flex items-center justify-center gap-3 text-lg active:scale-95 transition-all ${(!isOnline || effectiveArchivedReadOnly) ? 'bg-slate-400 text-white cursor-not-allowed' : 'bg-[#2563EB] text-white shadow-premium'}`}
                        >
                            {saving ? <Loader2 className="animate-spin" size={24} /> : effectiveArchivedReadOnly ? <>{lang === 'bn' ? '🔒 Read-Only (সংরক্ষণ বন্ধ)' : '🔒 Read-Only (Locked)'}</> : <><Save size={24} strokeWidth={3} /> {t('save', lang)}</>}
                        </button>
                        
                        <div className="flex flex-col gap-4">
                            {/* SMS Section */}
                            <div className="space-y-2">
                                <p className={`text-[10px] font-black uppercase tracking-widest px-2 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                                    {lang === 'bn' ? 'এসএমএস এলার্ট' : 'SMS Alert'}
                                </p>
                                
                                <div className="flex items-center gap-2">
                                    <button 
                                        onClick={() => {
                                            if (!isOnline) {
                                                setErrorTitle(lang === 'bn' ? 'অফলাইন' : 'Offline');
                                                setErrorDetails(lang === 'bn' ? 'এসএমএস পাঠাতে ইন্টারনেট প্রয়োজন।' : 'Internet required to send SMS.');
                                                setShowErrorModal(true);
                                                return;
                                            }
                                            sendAbsentAlerts();
                                        }} 
                                        disabled={sendingAlerts || !isOnline} 
                                        className={`flex-[2.5] h-14 font-black rounded-2xl flex items-center justify-center gap-3 text-[13px] active:scale-95 transition-all border uppercase tracking-widest shadow-sm ${!isOnline ? 'bg-slate-300 text-slate-500 border-slate-300 cursor-not-allowed' : isDark ? 'bg-slate-800 text-blue-400 border-slate-700 hover:bg-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100 hover:bg-blue-100'}`}
                                    >
                                        {sendingAlerts ? <Loader2 className="animate-spin" size={20} /> : <><Send size={20} /> {t('absent_alert', lang)}</>}
                                    </button>

                                    <div className="flex-1 relative">
                                        <button
                                            type="button"
                                            onClick={() => setShowSmsTemplateDropdown(true)}
                                            className={`w-full h-14 px-3 rounded-2xl border flex items-center justify-between active:scale-95 transition-all cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-100 text-[#2563EB]'}`}
                                        >
                                            <span className="text-[11px] font-black truncate font-noto">
                                                {selectedSmsTemplateTitle || smsTemplates.find(t => t.id === selectedSmsTemplateId)?.title || (lang === 'bn' ? 'টেমপ্লেট বাছাই' : 'Select Template')}
                                            </span>
                                            <ChevronDown size={14} className={`shrink-0 transition-transform duration-300 ${showSmsTemplateDropdown ? 'rotate-180' : ''}`} />
                                        </button>
                                    </div>

                                    <button 
                                        type="button"
                                        onClick={() => setShowShortcodes(!showShortcodes)}
                                        className={`w-14 h-14 rounded-2xl flex items-center justify-center border active:scale-95 transition-all shrink-0 cursor-pointer ${isDark ? 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700' : 'bg-slate-50 text-slate-400 border-slate-100 hover:bg-slate-100'}`}
                                    >
                                        <Info size={24} />
                                    </button>
                                </div>

                                {/* Editable SMS Box before sending */}
                                <div className={`p-3 rounded-2xl border space-y-2 ${isDark ? 'bg-slate-900/70 border-slate-700' : 'bg-slate-50/70 border-slate-200/80'}`}>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className={`text-[10px] font-black uppercase tracking-wider font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                                            {lang === 'bn' ? 'এসএমএস বার্তা (পাঠানোর আগে এডিট করুন)' : 'SMS Text (Edit before sending)'}
                                        </span>
                                        <div className="flex items-center gap-2">
                                            {attendanceSmsMessage.trim() && loadedAttendanceGlobalMeta && attendanceSmsMessage.trim() !== loadedAttendanceGlobalMeta.originalBody.trim() && (
                                                <button
                                                    type="button"
                                                    onClick={handleSaveAttendanceSmsAsMyTemplate}
                                                    disabled={savingAttendanceCustomTpl}
                                                    className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 font-noto"
                                                >
                                                    {savingAttendanceCustomTpl ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />}
                                                    <span>{lang === 'bn' ? 'নিজের টেমপ্লেট সেভ' : 'Save as Mine'}</span>
                                                </button>
                                            )}
                                            <span className="text-[10px] font-black text-[#2563EB] tabular-nums">
                                                {(() => {
                                                    const previewMsg = madrasah ? ShortcodeService.getPreviewMessage(attendanceSmsMessage, madrasah.name) : attendanceSmsMessage;
                                                    const info = getSmsLengthInfo(previewMsg);
                                                    return `${info.length}/${info.maxAllowed} (${info.parts} SMS)`;
                                                })()}
                                            </span>
                                        </div>
                                    </div>
                                    <textarea
                                        rows={2}
                                        value={attendanceSmsMessage}
                                        onChange={(e) => setAttendanceSmsMessage(e.target.value)}
                                        placeholder={lang === 'bn' ? 'এসএমএস বার্তা লিখুন...' : 'Enter SMS text...'}
                                        className={`w-full px-3 py-2 rounded-xl border text-xs font-bold font-noto outline-none resize-none leading-relaxed ${isDark ? 'bg-slate-800 border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-800'}`}
                                    />
                                    {savedAttendanceCustomTplMsg && (
                                        <p className="text-[10px] font-black text-emerald-600 font-noto">
                                            {lang === 'bn' ? '✓ আপনার প্রতিষ্ঠানের কাস্টম টেমপ্লেট হিসেবে সেভ হয়েছে!' : '✓ Saved as your custom institution template!'}
                                        </p>
                                    )}
                                </div>
                            </div>

                            {/* Voice Section */}
                            <div className="space-y-2 mt-2">
                                <p className={`text-[10px] font-black uppercase tracking-widest px-2 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                                    {lang === 'bn' ? 'ভয়েস এলার্ট' : 'Voice Alert'}
                                </p>
                                
                                <div className="flex items-center gap-2">
                                    <button 
                                        onClick={() => {
                                            if (!isOnline) {
                                                setErrorTitle(lang === 'bn' ? 'অফলাইন' : 'Offline');
                                                setErrorDetails(lang === 'bn' ? 'ভয়েস কল পাঠাতে ইন্টারনেট প্রয়োজন।' : 'Internet required to send Voice Calls.');
                                                setShowErrorModal(true);
                                                return;
                                            }
                                            sendAbsentVoiceAlerts();
                                        }} 
                                        disabled={sendingVoiceAlerts || !isOnline || voiceTemplates.length === 0} 
                                        className={`flex-[2.5] h-14 font-black rounded-2xl flex items-center justify-center gap-3 text-[13px] active:scale-95 transition-all border uppercase tracking-widest shadow-sm ${!isOnline || voiceTemplates.length === 0 ? 'bg-slate-300 text-slate-500 border-slate-300 cursor-not-allowed' : isDark ? 'bg-slate-800 text-emerald-400 border-slate-700 hover:bg-slate-700' : 'bg-emerald-50 text-emerald-600 border-emerald-100 hover:bg-emerald-100'}`}
                                    >
                                        {sendingVoiceAlerts ? <Loader2 className="animate-spin" size={20} /> : <><MessageSquare size={20} /> {lang === 'bn' ? 'ভয়েস কল এলার্ট' : 'Voice Call Alert'}</>}
                                    </button>

                                    <div className="flex-1 relative">
                                        <button
                                            type="button"
                                            onClick={() => setShowVoiceTemplateDropdown(true)}
                                            className={`w-full h-14 px-3 rounded-2xl border flex items-center justify-between active:scale-95 transition-all cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-100 text-[#2563EB]'}`}
                                        >
                                            <span className="text-[11px] font-black truncate font-noto">
                                                {selectedVoiceTemplateId ? (voiceTemplates.find(v => v.id === selectedVoiceTemplateId)?.title || (lang === 'bn' ? 'ভয়েস বাছাই' : 'Select Voice')) : (lang === 'bn' ? 'ভয়েস বাছাই' : 'Select Voice')}
                                            </span>
                                            <ChevronDown size={14} className={`shrink-0 transition-transform duration-300 ${showVoiceTemplateDropdown ? 'rotate-180' : ''}`} />
                                        </button>
                                    </div>
                                </div>

                                {/* Zero-Cost Internet Voice Call for Absentees */}
                                {canUseInternetVoiceCall && internetVoiceConfig.attendanceEnabled && (
                                    <div className="pt-2">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!isOnline) {
                                                    setErrorTitle(lang === 'bn' ? 'অফলাইন' : 'Offline');
                                                    setErrorDetails(lang === 'bn' ? 'ফ্রি ইন্টারনেট ভয়েস কল পাঠাতে ইন্টারনেট প্রয়োজন।' : 'Internet connection required.');
                                                    setShowErrorModal(true);
                                                    return;
                                                }
                                                sendAbsentInternetVoiceAlerts();
                                            }}
                                            disabled={sendingInternetVoiceAlerts || !isOnline || !approvedAttendanceInternetVoice}
                                            className={`w-full h-14 px-4 font-black rounded-2xl flex items-center justify-center gap-2.5 text-xs sm:text-[13px] active:scale-95 transition-all border shadow-sm ${
                                                !isOnline || !approvedAttendanceInternetVoice
                                                    ? 'bg-slate-200/70 dark:bg-slate-800/60 text-slate-500 border-slate-300 dark:border-slate-700 cursor-not-allowed'
                                                    : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white border-emerald-500 shadow-emerald-500/20'
                                            }`}
                                        >
                                            {sendingInternetVoiceAlerts ? (
                                                <Loader2 className="animate-spin" size={18} />
                                            ) : (
                                                <>
                                                    <Wifi size={18} />
                                                    <span>
                                                        {lang === 'bn'
                                                            ? 'অনুপস্থিতদের ফ্রি ইন্টারনেট ভয়েস কল (০ টাকা)'
                                                            : 'Absent Free Internet Voice Call (0 BDT)'}
                                                    </span>
                                                    {approvedAttendanceInternetVoice && (
                                                        <span className="hidden sm:inline-block px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-bold truncate max-w-[140px]">
                                                            {approvedAttendanceInternetVoice.title}
                                                        </span>
                                                    )}
                                                </>
                                            )}
                                        </button>
                                        {!approvedAttendanceInternetVoice && (
                                            <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-1 px-2">
                                                {lang === 'bn'
                                                    ? '* অ্যাকাউন্ট -> অটোমেশন ও পারমিশন থেকে অনুমোদিত ভয়েস নির্বাচন করুন'
                                                    : '* Configure an approved voice in Account -> Automation & Permissions'}
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>

                        {showShortcodes && (
                           <div className={`p-4 rounded-2xl border animate-in slide-in-from-top-2 ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-blue-50/50 border-blue-100/50'}`}>
                             <p className={`text-[10px] font-black uppercase tracking-widest mb-2 ${isDark ? 'text-blue-400' : 'text-[#2563EB]'}`}>Available Shortcodes:</p>
                             <div className="flex flex-wrap gap-2">
                               {availableShortcodes.map(sc => (
                                 <div key={sc.code} className={`px-3 py-1.5 border rounded-xl text-[11px] font-bold ${isDark ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-white border-blue-100 text-[#1E3A8A]'}`}>
                                   {sc.code} <span className="text-slate-400 font-normal">({sc.label})</span>
                                 </div>
                               ))}
                             </div>
                           </div>
                        )}
                   </div>
                </div>
              ) : <div className={`text-center py-20 rounded-[3rem] border-2 border-dashed mx-2 flex flex-col items-center ${isDark ? 'bg-slate-800/20 border-slate-700' : 'bg-white/10 border-white/20'}`}>
                    <Users size={40} className="text-slate-400/20 mb-4" />
                    <p className="text-slate-400/40 uppercase text-xs font-black tracking-[0.2em]">{selectedClass ? 'No Students Found' : 'Please select a class'}</p>
                  </div>
            ) : reportType === 'daily' ? (
              <div className="space-y-6 animate-in slide-in-from-bottom-5">
                {attendanceNotTaken ? (
                  <div className={`p-8 sm:p-10 rounded-[2.5rem] border-2 border-dashed flex flex-col items-center justify-center text-center ${isDark ? 'bg-slate-800/30 border-slate-700' : 'bg-slate-50/80 border-slate-200'}`}>
                    <div className="w-14 h-14 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/50 flex items-center justify-center text-amber-500 mb-4 shadow-2xs">
                      <Clock size={28} />
                    </div>
                    <h4 className="text-base font-black text-slate-800 dark:text-slate-100 font-noto mb-1.5">
                      {lang === 'bn' ? 'আজ এখনও এই ক্লাসের কোনো হাজিরা বা পাঞ্চ নেওয়া হয়নি' : 'No attendance recorded for this class today yet'}
                    </h4>
                    <p className="text-xs text-slate-400 dark:text-slate-400 font-bold max-w-md leading-relaxed">
                      {lang === 'bn' 
                        ? 'বায়োমেট্রিক মেশিনে পাঞ্চ অথবা অ্যাপসের "দৈনিক হাজিরা" ট্যাবে হাজিরা সেভ করার পর উপস্থিতি ও অনুপস্থিতির রিপোর্ট স্বয়ংক্রিয়ভাবে তৈরি হবে।' 
                        : 'Attendance & absentee reports will be generated automatically once biometric machine punches or manual attendance is saved.'}
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Summary 2x2 Stat Cards - Compact Size */}
                    <div className="grid grid-cols-2 gap-2 mb-2">
                      <button
                        type="button"
                        onClick={() => setDailyFilter(dailyFilter === 'absent' ? 'all' : 'absent')}
                        className={`py-2 px-3 rounded-2xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
                          dailyFilter === 'absent'
                            ? 'bg-rose-100/90 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 shadow-xs ring-1 ring-rose-400/50 scale-[1.01]'
                            : (isDark 
                                ? 'bg-rose-950/20 border-rose-900/40 hover:bg-rose-950/40' 
                                : 'bg-[#FFF2F2] border-rose-100/80 hover:border-rose-200 shadow-2xs')
                        }`}
                      >
                        <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400 font-noto leading-tight">
                          {lang === 'bn' ? 'অনুপস্থিত' : 'Absent'}
                        </p>
                        <p className="text-sm sm:text-base font-black text-rose-600 dark:text-rose-400 mt-0.5 leading-none">
                          {dailyAbsentOnlyCount}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDailyFilter(dailyFilter === 'present' ? 'all' : 'present')}
                        className={`py-2 px-3 rounded-2xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
                          dailyFilter === 'present'
                            ? 'bg-emerald-100/90 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 shadow-xs ring-1 ring-emerald-400/50 scale-[1.01]'
                            : (isDark 
                                ? 'bg-emerald-950/20 border-emerald-900/40 hover:bg-emerald-950/40' 
                                : 'bg-emerald-50/90 border-emerald-100/80 hover:border-emerald-200 shadow-2xs')
                        }`}
                      >
                        <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 font-noto leading-tight">
                          {lang === 'bn' ? 'উপস্থিত' : 'Present'}
                        </p>
                        <p className="text-sm sm:text-base font-black text-emerald-600 dark:text-emerald-400 mt-0.5 leading-none">
                          {dailyPresentCount + lateCount}
                        </p>
                        {lateCount > 0 && (
                          <span className="text-[9px] font-bold text-amber-600 dark:text-amber-400 mt-0.5 font-noto">
                            ({dailyPresentCount} + {lateCount} {lang === 'bn' ? 'লেট' : 'Late'})
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => setDailyFilter(dailyFilter === 'late' ? 'all' : 'late')}
                        className={`py-2 px-3 rounded-2xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
                          dailyFilter === 'late'
                            ? 'bg-amber-100/90 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 shadow-xs ring-1 ring-amber-400/50 scale-[1.01]'
                            : (isDark 
                                ? 'bg-amber-950/20 border-amber-900/40 hover:bg-amber-950/40' 
                                : 'bg-[#FFFBEB] border-amber-100/80 hover:border-amber-200 shadow-2xs')
                        }`}
                      >
                        <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400 font-noto leading-tight">
                          {lang === 'bn' ? 'বিলম্ব / দেরি' : 'Late'}
                        </p>
                        <p className="text-sm sm:text-base font-black text-amber-600 dark:text-amber-400 mt-0.5 leading-none">
                          {lateCount}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDailyFilter(dailyFilter === 'leave' ? 'all' : 'leave')}
                        className={`py-2 px-3 rounded-2xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
                          dailyFilter === 'leave'
                            ? 'bg-blue-100/90 dark:bg-blue-950/60 border-blue-300 dark:border-blue-800 shadow-xs ring-1 ring-blue-400/50 scale-[1.01]'
                            : (isDark 
                                ? 'bg-blue-950/20 border-blue-900/40 hover:bg-blue-950/40' 
                                : 'bg-[#EFF6FF] border-blue-100/80 hover:border-blue-200 shadow-2xs')
                        }`}
                      >
                        <p className="text-[11px] font-bold text-blue-600 dark:text-blue-400 font-noto leading-tight">
                          {lang === 'bn' ? 'ছুটি' : 'Leave'}
                        </p>
                        <p className="text-sm sm:text-base font-black text-blue-600 dark:text-blue-400 mt-0.5 leading-none">
                          {leaveCount}
                        </p>
                      </button>
                    </div>

                    {/* Section Header Title without extra filter buttons */}
                    <div className="pt-1 pb-2">
                      <h4 className="text-xs sm:text-sm font-bold text-slate-400 dark:text-slate-400 font-noto">
                        {dailyFilter === 'absent' ? (lang === 'bn' ? 'অনুপস্থিত শিক্ষার্থী তালিকা' : 'Absent Student List')
                          : dailyFilter === 'present' ? (lang === 'bn' ? 'উপস্থিত শিক্ষার্থী তালিকা' : 'Present Student List')
                          : dailyFilter === 'late' ? (lang === 'bn' ? 'বিলম্বিত শিক্ষার্থী তালিকা' : 'Late Student List')
                          : dailyFilter === 'leave' ? (lang === 'bn' ? 'ছুটিপ্রাপ্ত শিক্ষার্থী তালিকা' : 'On-Leave Student List')
                          : dailyFilter === 'half_day' ? (lang === 'bn' ? 'আংশিক শিক্ষার্থী তালিকা' : 'Half-Day Student List')
                          : (lang === 'bn' ? 'অনুপস্থিত শিক্ষার্থী তালিকা' : 'Absent Student List')} ({filteredDailyStudents.length})
                      </h4>
                    </div>

                    {/* Student Cards for Daily Report */}
                    {filteredDailyStudents.length > 0 ? (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                        {filteredDailyStudents.map(student => {
                          const isPresent = student.final_status === 'present';
                          const isLate = student.final_status === 'late';
                          const isLeave = student.final_status === 'leave';
                          const isHalfDay = student.final_status === 'half_day';
                          const isNotPunched = student.final_status === 'not_punched';
                          const isAbsent = student.final_status === 'absent';

                          return (
                            <div 
                              key={student.student_id || student.id} 
                              className={`p-3.5 sm:p-4 rounded-[1.8rem] border flex items-center justify-between gap-3 transition-all ${
                                isDark ? 'bg-slate-800/80 border-slate-700/80' : 'bg-white border-slate-100 shadow-xs'
                              }`}
                            >
                              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                                {/* Circular Avatar Icon */}
                                <div className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 border ${
                                  isPresent 
                                    ? (isDark ? 'bg-emerald-950/60 text-emerald-400 border-emerald-800/60' : 'bg-emerald-50 text-emerald-600 border-emerald-100')
                                    : isLate
                                    ? (isDark ? 'bg-amber-950/60 text-amber-400 border-amber-800/60' : 'bg-amber-50 text-amber-600 border-amber-100')
                                    : isLeave
                                    ? (isDark ? 'bg-blue-950/60 text-blue-400 border-blue-800/60' : 'bg-blue-50 text-blue-600 border-blue-100')
                                    : isHalfDay
                                    ? (isDark ? 'bg-purple-950/60 text-purple-400 border-purple-800/60' : 'bg-purple-50 text-purple-600 border-purple-100')
                                    : (isDark ? 'bg-rose-950/60 text-rose-400 border-rose-800/60' : 'bg-rose-50 text-rose-500 border-rose-100')
                                }`}>
                                  {isPresent ? <CheckCircle size={22} className="text-emerald-500" />
                                   : isLate ? <Clock size={22} className="text-amber-500" />
                                   : isLeave ? <CalendarOff size={22} className="text-blue-500" />
                                   : isHalfDay ? <Clock size={22} className="text-purple-500" />
                                   : <XCircle size={22} className="text-rose-500" />}
                                </div>

                                <div className="min-w-0 flex-1">
                                  <h5 className={`font-black font-noto text-sm leading-snug break-words ${isDark ? 'text-slate-100' : 'text-slate-800'}`} title={student.student_name}>
                                    {student.student_name}
                                  </h5>
                                  <div className="mt-1 flex items-center gap-1.5 flex-wrap text-xs text-slate-400 font-bold">
                                    <span>{student.class_name || selectedClass?.class_name}</span>
                                    <span>•</span>
                                    <span>ROLL: {student.roll || '-'}</span>
                                    <span>•</span>
                                    {isPresent && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                        {lang === 'bn' ? 'উপস্থিত' : 'Present'}
                                      </span>
                                    )}
                                    {(isNotPunched || isAbsent) && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                                        {lang === 'bn' ? 'অনুপস্থিত' : 'Absent'}
                                      </span>
                                    )}
                                    {isLate && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                        {lang === 'bn' ? 'বিলম্ব' : 'Late'}
                                      </span>
                                    )}
                                    {isLeave && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                                        {lang === 'bn' ? 'ছুটি' : 'Leave'}
                                      </span>
                                    )}
                                    {isHalfDay && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300">
                                        {lang === 'bn' ? 'হাফ ডে' : 'Half Day'}
                                      </span>
                                    )}
                                    {student.arrival_time && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/50 font-noto whitespace-nowrap">
                                        {lang === 'bn' ? `প্রবেশ: ${formatPunchTimeLabel(student.arrival_time)}` : `In: ${formatPunchTimeLabel(student.arrival_time)}`}
                                      </span>
                                    )}
                                    {student.departure_time && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-rose-50 text-rose-700 border border-rose-200/70 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/50 font-noto whitespace-nowrap">
                                        {lang === 'bn' ? `ছুটি: ${formatPunchTimeLabel(student.departure_time)}` : `Out: ${formatPunchTimeLabel(student.departure_time)}`}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {student.guardian_phone && (
                                <a 
                                  href={`tel:${student.guardian_phone}`} 
                                  title={lang === 'bn' ? `কল করুন: ${student.guardian_phone}` : `Call: ${student.guardian_phone}`}
                                  className={`shrink-0 w-11 h-11 rounded-2xl flex items-center justify-center border transition-all active:scale-95 ${
                                    isDark 
                                      ? 'bg-blue-950/40 text-blue-400 border-blue-900/50 hover:bg-blue-900/50' 
                                      : 'bg-blue-50 text-blue-600 border-blue-100 hover:bg-blue-100'
                                  }`}
                                >
                                  <Phone size={18} />
                                </a>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className={`p-8 rounded-2xl border text-center ${isDark ? 'bg-slate-800/30 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                        <p className="text-xs font-black text-slate-400 uppercase tracking-widest">
                          {dailyFilter === 'present' 
                            ? (lang === 'bn' ? 'কোনো শিক্ষার্থী এখনও উপস্থিত হয়নি' : 'No students present yet')
                            : dailyFilter === 'absent'
                            ? (lang === 'bn' ? 'সবাই উপস্থিত! কোনো অনুপস্থিত শিক্ষার্থী নেই' : 'Everyone is present! No absentees')
                            : (lang === 'bn' ? 'কোনো তথ্য পাওয়া যায়নি' : 'No records found')}
                        </p>
                      </div>
                    )}
                  </>
                )}
                 
                 {dailyAbsentees.length > 0 && (
                   <div className="flex flex-col gap-4 mt-8 border-t pt-8 border-slate-100 dark:border-slate-800">
                      {/* Shared SMS/Voice UI for Daily Reports */}
                      <div className="space-y-2">
                          <p className={`text-[10px] font-black uppercase tracking-widest px-2 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                              {lang === 'bn' ? 'এসএমএস এলার্ট (সকল ক্লাস বা নির্দিষ্ট)' : 'SMS Alert (All/Selected Classes)'}
                          </p>
                          <div className="flex items-center gap-2">
                              <button 
                                  onClick={() => {
                                      if (!isOnline) {
                                          setErrorTitle(lang === 'bn' ? 'অফলাইন' : 'Offline');
                                          setErrorDetails(lang === 'bn' ? 'এসএমএস পাঠাতে ইন্টারনেট প্রয়োজন।' : 'Internet required to send SMS.');
                                          setShowErrorModal(true);
                                          return;
                                      }
                                      const mappedAbsents = onlyAbsents.map(a => ({
                                          ...(a.students || {}),
                                          id: a.student_id || a.id || a.students?.id,
                                          student_name: a.student_name || a.students?.student_name || 'শিক্ষার্থী',
                                          guardian_phone: a.guardian_phone || a.students?.guardian_phone || '',
                                          roll: a.roll || a.students?.roll || ''
                                      })).filter(s => s.guardian_phone && s.guardian_phone.trim() !== '');
                                      sendAbsentAlerts(mappedAbsents, selectedClass?.id === 'all' ? 'All Classes' : undefined);
                                  }} 
                                  disabled={sendingAlerts || !isOnline} 
                                  className={`flex-[2.5] h-14 font-black rounded-2xl flex items-center justify-center gap-3 text-[13px] active:scale-95 transition-all border uppercase tracking-widest shadow-sm ${!isOnline ? 'bg-slate-300 text-slate-500 border-slate-300 cursor-not-allowed' : isDark ? 'bg-slate-800 text-blue-400 border-slate-700 hover:bg-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100 hover:bg-blue-100'}`}
                              >
                                  {sendingAlerts ? <Loader2 className="animate-spin" size={20} /> : <><Send size={20} /> {t('absent_alert', lang)}</>}
                              </button>
                              <div className="flex-1 relative">
                                  <button type="button" onClick={() => setShowSmsTemplateDropdown(true)} className={`w-full h-14 px-3 rounded-2xl border flex items-center justify-between active:scale-95 transition-all cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-100 text-[#2563EB]'}`}>
                                      <span className="text-[11px] font-black truncate font-noto">{selectedSmsTemplateTitle || smsTemplates.find(t => t.id === selectedSmsTemplateId)?.title || (lang === 'bn' ? 'টেমপ্লেট বাছাই' : 'Select Template')}</span>
                                      <ChevronDown size={14} className={`shrink-0 transition-transform duration-300 ${showSmsTemplateDropdown ? 'rotate-180' : ''}`} />
                                  </button>
                              </div>
                          </div>

                          <div className={`p-3 rounded-2xl border space-y-2 ${isDark ? 'bg-slate-900/70 border-slate-700' : 'bg-slate-50/70 border-slate-200/80'}`}>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className={`text-[10px] font-black uppercase tracking-wider font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                                      {lang === 'bn' ? 'এসএমএস বার্তা (এডিট করুন)' : 'SMS Text (Editable)'}
                                  </span>
                                  <div className="flex items-center gap-2">
                                      {attendanceSmsMessage.trim() && loadedAttendanceGlobalMeta && attendanceSmsMessage.trim() !== loadedAttendanceGlobalMeta.originalBody.trim() && (
                                          <button
                                              type="button"
                                              onClick={handleSaveAttendanceSmsAsMyTemplate}
                                              disabled={savingAttendanceCustomTpl}
                                              className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 font-noto"
                                          >
                                              {savingAttendanceCustomTpl ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />}
                                              <span>{lang === 'bn' ? 'নিজের টেমপ্লেট সেভ' : 'Save as Mine'}</span>
                                          </button>
                                      )}
                                      <span className="text-[10px] font-black text-[#2563EB] tabular-nums">
                                          {(() => {
                                              const previewMsg = madrasah ? ShortcodeService.getPreviewMessage(attendanceSmsMessage, madrasah.name) : attendanceSmsMessage;
                                              const info = getSmsLengthInfo(previewMsg);
                                              return `${info.length}/${info.maxAllowed} (${info.parts} SMS)`;
                                          })()}
                                      </span>
                                  </div>
                              </div>
                              <textarea
                                  rows={2}
                                  value={attendanceSmsMessage}
                                  onChange={(e) => setAttendanceSmsMessage(e.target.value)}
                                  placeholder={lang === 'bn' ? 'এসএমএস বার্তা লিখুন...' : 'Enter SMS text...'}
                                  className={`w-full px-3 py-2 rounded-xl border text-xs font-bold font-noto outline-none resize-none leading-relaxed ${isDark ? 'bg-slate-800 border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-800'}`}
                              />
                              {savedAttendanceCustomTplMsg && (
                                  <p className="text-[10px] font-black text-emerald-600 font-noto">
                                      {lang === 'bn' ? '✓ আপনার প্রতিষ্ঠানের কাস্টম টেমপ্লেট হিসেবে সেভ হয়েছে!' : '✓ Saved as your custom institution template!'}
                                  </p>
                              )}
                          </div>
                      </div>

                      <div className="space-y-2 mt-2">
                          <p className={`text-[10px] font-black uppercase tracking-widest px-2 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                              {lang === 'bn' ? 'ভয়েস এলার্ট (সকল ক্লাস বা নির্দিষ্ট)' : 'Voice Alert (All/Selected Classes)'}
                          </p>
                          <div className="flex items-center gap-2">
                              <button 
                                  onClick={() => {
                                      if (!isOnline) {
                                          setErrorTitle(lang === 'bn' ? 'অফলাইন' : 'Offline');
                                          setErrorDetails(lang === 'bn' ? 'ভয়েস কল পাঠাতে ইন্টারনেট প্রয়োজন।' : 'Internet required to send Voice Calls.');
                                          setShowErrorModal(true);
                                          return;
                                      }
                                      const mappedAbsents = onlyAbsents.map(a => ({
                                          ...(a.students || {}),
                                          id: a.student_id || a.id || a.students?.id,
                                          student_name: a.student_name || a.students?.student_name || 'শিক্ষার্থী',
                                          guardian_phone: a.guardian_phone || a.students?.guardian_phone || '',
                                          roll: a.roll || a.students?.roll || ''
                                      })).filter(s => s.guardian_phone && s.guardian_phone.trim() !== '');
                                      sendAbsentVoiceAlerts(mappedAbsents, selectedClass?.id === 'all' ? 'All Classes' : undefined);
                                  }} 
                                  disabled={sendingVoiceAlerts || !isOnline || voiceTemplates.length === 0} 
                                  className={`flex-[2.5] h-14 font-black rounded-2xl flex items-center justify-center gap-3 text-[13px] active:scale-95 transition-all border uppercase tracking-widest shadow-sm ${!isOnline || voiceTemplates.length === 0 ? 'bg-slate-300 text-slate-500 border-slate-300 cursor-not-allowed' : isDark ? 'bg-slate-800 text-emerald-400 border-slate-700 hover:bg-slate-700' : 'bg-emerald-50 text-emerald-600 border-emerald-100 hover:bg-emerald-100'}`}
                              >
                                  {sendingVoiceAlerts ? <Loader2 className="animate-spin" size={20} /> : <><MessageSquare size={20} /> {lang === 'bn' ? 'ভয়েস কল এলার্ট' : 'Voice Call Alert'}</>}
                              </button>
                              <div className="flex-1 relative">
                                  <button type="button" onClick={() => setShowVoiceTemplateDropdown(true)} className={`w-full h-14 px-3 rounded-2xl border flex items-center justify-between active:scale-95 transition-all cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-100 text-[#2563EB]'}`}>
                                      <span className="text-[11px] font-black truncate font-noto">{selectedVoiceTemplateId ? (voiceTemplates.find(v => v.id === selectedVoiceTemplateId)?.title || (lang === 'bn' ? 'ভয়েস বাছাই' : 'Select Voice')) : (lang === 'bn' ? 'ভয়েস বাছাই' : 'Select Voice')}</span>
                                      <ChevronDown size={14} className={`shrink-0 transition-transform duration-300 ${showVoiceTemplateDropdown ? 'rotate-180' : ''}`} />
                                  </button>
                              </div>
                          </div>

                          {/* Zero-Cost Internet Voice Call for Daily Absentees */}
                          {canUseInternetVoiceCall && internetVoiceConfig.attendanceEnabled && (
                              <div className="pt-2">
                                  <button
                                      type="button"
                                      onClick={() => {
                                          if (!isOnline) {
                                              setErrorTitle(lang === 'bn' ? 'অফলাইন' : 'Offline');
                                              setErrorDetails(lang === 'bn' ? 'ফ্রি ইন্টারনেট ভয়েস কল পাঠাতে ইন্টারনেট প্রয়োজন।' : 'Internet connection required.');
                                              setShowErrorModal(true);
                                              return;
                                          }
                                          const mappedAbsents = onlyAbsents
                                              .map(a => ({
                                                  ...(a.students || {}),
                                                  id: a.student_id || a.id || a.students?.id,
                                                  student_name: a.student_name || a.students?.student_name || 'শিক্ষার্থী',
                                                  guardian_phone: a.guardian_phone || a.students?.guardian_phone || '',
                                                  roll: a.roll || a.students?.roll || ''
                                              }))
                                              .filter(s => s.id || (s.guardian_phone && s.guardian_phone.trim() !== ''));
                                          sendAbsentInternetVoiceAlerts(mappedAbsents);
                                      }}
                                      disabled={sendingInternetVoiceAlerts || !isOnline || !approvedAttendanceInternetVoice}
                                      className={`w-full h-14 px-4 font-black rounded-2xl flex items-center justify-center gap-2.5 text-xs sm:text-[13px] active:scale-95 transition-all border shadow-sm ${
                                          !isOnline || !approvedAttendanceInternetVoice
                                              ? 'bg-slate-200/70 dark:bg-slate-800/60 text-slate-500 border-slate-300 dark:border-slate-700 cursor-not-allowed'
                                              : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white border-emerald-500 shadow-emerald-500/20'
                                      }`}
                                  >
                                      {sendingInternetVoiceAlerts ? (
                                          <Loader2 className="animate-spin" size={18} />
                                      ) : (
                                          <>
                                              <Wifi size={18} />
                                              <span>
                                                  {lang === 'bn'
                                                      ? 'অনুপস্থিতদের ফ্রি ইন্টারনেট ভয়েস কল (০ টাকা)'
                                                      : 'Absent Free Internet Voice Call (0 BDT)'}
                                              </span>
                                              {approvedAttendanceInternetVoice && (
                                                  <span className="hidden sm:inline-block px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-bold truncate max-w-[140px]">
                                                      {approvedAttendanceInternetVoice.title}
                                                  </span>
                                              )}
                                          </>
                                      )}
                                  </button>
                                  {!approvedAttendanceInternetVoice && (
                                      <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-1 px-2">
                                          {lang === 'bn'
                                              ? '* অ্যাকাউন্ট -> অটোমেশন ও পারমিশন থেকে অনুমোদিত ভয়েস নির্বাচন করুন'
                                              : '* Configure an approved voice in Account -> Automation & Permissions'}
                                      </p>
                                  )}
                              </div>
                          )}
                      </div>
                   </div>
                 )}
              </div>
            ) : (
              <div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
                  <div className="flex items-center gap-2 w-full sm:w-auto">
                      <button onClick={() => setReportView('list')} className={`flex-1 sm:flex-initial h-11 sm:h-12 px-4 rounded-xl font-black text-xs uppercase tracking-widest transition-all ${reportView === 'list' ? 'bg-[#2563EB] text-white shadow-md' : (isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-400')}`}>
                        {lang === 'bn' ? 'লিস্ট ভিউ' : 'List View'}
                      </button>
                      <button onClick={() => setReportView('analytics')} className={`flex-1 sm:flex-initial h-11 sm:h-12 px-4 rounded-xl font-black text-xs uppercase tracking-widest transition-all ${reportView === 'analytics' ? 'bg-[#2563EB] text-white shadow-md' : (isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-400')}`}>
                        {lang === 'bn' ? 'অ্যানালিটিক্স' : 'Analytics'}
                      </button>
                  </div>

                  {reportView === 'list' && reportData.length > 0 && (
                    <div className="flex items-center gap-2 w-full sm:w-auto flex-1 max-w-md">
                      <div className={`relative flex items-center flex-1 rounded-xl border px-3 py-1.5 h-11 sm:h-12 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
                        <Search size={16} className="text-slate-400 mr-2 shrink-0" />
                        <input
                          type="text"
                          placeholder={lang === 'bn' ? 'শিক্ষার্থী / রোল খুঁজুন...' : 'Search student or roll...'}
                          value={reportSearchQuery}
                          onChange={e => setReportSearchQuery(e.target.value)}
                          className="bg-transparent border-none outline-none text-xs font-bold w-full text-slate-700 dark:text-slate-200 placeholder:text-slate-400"
                        />
                      </div>

                      <div className={`flex rounded-xl p-1 border h-11 sm:h-12 shrink-0 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-100 border-slate-200'}`}>
                        <button
                          onClick={() => setReportDisplayMode('table')}
                          title={lang === 'bn' ? 'টেবিল ভিউ' : 'Table View'}
                          className={`px-2.5 sm:px-3 rounded-lg flex items-center justify-center transition-all ${reportDisplayMode === 'table' ? 'bg-white dark:bg-slate-800 text-blue-600 shadow-sm' : 'text-slate-400'}`}
                        >
                          <ListFilter size={18} />
                        </button>
                        <button
                          onClick={() => setReportDisplayMode('cards')}
                          title={lang === 'bn' ? 'কার্ড ভিউ' : 'Cards View'}
                          className={`px-2.5 sm:px-3 rounded-lg flex items-center justify-center transition-all ${reportDisplayMode === 'cards' ? 'bg-white dark:bg-slate-800 text-blue-600 shadow-sm' : 'text-slate-400'}`}
                        >
                          <LayoutGrid size={18} />
                        </button>
                      </div>
                    </div>
                  )}

                  {reportData.length > 0 && selectedClass && (
                    <button 
                      onClick={handleDownloadReportPDF} 
                      disabled={downloadingReport}
                      className={`w-full sm:w-auto h-11 sm:h-12 px-5 sm:px-6 rounded-xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 shrink-0 ${isDark ? 'bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 shadow-sm'}`}
                    >
                      {downloadingReport ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                      {lang === 'bn' ? 'ডাউনলোড PDF' : 'Download PDF'}
                    </button>
                  )}
                </div>

                {reportView === 'analytics' ? (
                <div className="space-y-6 animate-in fade-in">
                  {reportData.length > 0 ? (
                    <>
                      <div className={`p-6 rounded-[2rem] border shadow-sm ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                        <h3 className={`text-sm font-black uppercase tracking-widest mb-6 flex items-center gap-2 ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                          <BarChart3 className="text-[#2563EB]" size={18} />
                          {lang === 'bn' ? 'হাজিরা ওভারভিউ' : 'Attendance Overview'}
                        </h3>
                        <div className="h-64 w-full">
                          {isMounted ? (
                            <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={180}>
                              <BarChart data={reportData.map(d => ({ name: d.roll || d.student_name.substring(0, 5), [lang === 'bn' ? 'উপস্থিত' : 'Present']: d.present_days, [lang === 'bn' ? 'অনুপস্থিত' : 'Absent']: d.absent_days, [lang === 'bn' ? 'আংশিক' : 'Half Day']: d.half_days || 0, [lang === 'bn' ? 'বিলম্ব' : 'Late']: d.late_days || 0, [lang === 'bn' ? 'ছুটি' : 'Leave']: d.leave_days || 0 }))}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#334155' : '#f1f5f9'} />
                                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#94a3b8' }} />
                                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#94a3b8' }} />
                                <Tooltip cursor={{ fill: isDark ? '#1e293b' : '#f8fafc' }} contentStyle={{ borderRadius: '1rem', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)', backgroundColor: isDark ? '#1e293b' : '#fff', color: isDark ? '#f1f5f9' : '#1e293b' }} />
                                <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', fontWeight: 'bold' }} />
                                <Bar dataKey={lang === 'bn' ? 'উপস্থিত' : 'Present'} stackId="a" fill="#10b981" radius={[0, 0, 4, 4]} />
                                <Bar dataKey={lang === 'bn' ? 'ছুটি' : 'Leave'} stackId="a" fill="#6366f1" />
                                <Bar dataKey={lang === 'bn' ? 'আংশিক' : 'Half Day'} stackId="a" fill="#a855f7" />
                                <Bar dataKey={lang === 'bn' ? 'বিলম্ব' : 'Late'} stackId="a" fill="#f59e0b" />
                                <Bar dataKey={lang === 'bn' ? 'অনুপস্থিত' : 'Absent'} stackId="a" fill="#ef4444" radius={[4, 4, 0, 0]} />
                              </BarChart>
                            </ResponsiveContainer>
                          ) : (
                            <div className="h-full w-full flex items-center justify-center">
                              <Loader2 className="animate-spin text-[#2563EB]" size={20} />
                            </div>
                          )}
                        </div>
                      </div>

                      <div className={`p-6 rounded-[2rem] border shadow-sm ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                        <h3 className={`text-sm font-black uppercase tracking-widest mb-6 flex items-center gap-2 ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                          <TrendingDown className="text-red-500" size={18} />
                          {lang === 'bn' ? 'সর্বাধিক অনুপস্থিত শিক্ষার্থী' : 'Most Absent Students'}
                        </h3>
                        <div className="space-y-3">
                          {[...reportData].sort((a, b) => b.absent_days - a.absent_days).slice(0, 5).map((student, idx) => (
                            <div key={student.student_id} className={`flex items-center justify-between p-3 rounded-2xl border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                              <div className="flex items-center gap-3">
                                <div className="w-8 h-8 bg-red-100 text-red-600 rounded-full flex items-center justify-center font-black text-xs">
                                  #{idx + 1}
                                </div>
                                <div>
                                  <p className={`font-black text-sm ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{student.student_name}</p>
                                  <p className="text-[10px] font-bold text-slate-400 uppercase">Roll: {student.roll || '-'}</p>
                                </div>
                              </div>
                              <div className="text-right">
                                <p className="font-black text-red-500">{student.absent_days} {lang === 'bn' ? 'দিন' : 'Days'}</p>
                                <p className="text-[10px] font-bold text-slate-400 uppercase">{lang === 'bn' ? 'অনুপস্থিত' : 'Absent'}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className={`text-center py-20 rounded-[3rem] border-2 border-dashed mx-2 flex flex-col items-center ${isDark ? 'bg-slate-800/20 border-slate-700' : 'bg-white/10 border-white/20'}`}>
                      <BarChart3 size={40} className="text-slate-400/20 mb-4" />
                      <p className="text-slate-400/40 uppercase text-xs font-black tracking-[0.2em]">{lang === 'bn' ? 'অ্যানালিটিক্স এর জন্য কোনো তথ্য নেই' : 'No Data for Analytics'}</p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4 animate-in slide-in-from-bottom-5">
                    {filteredReportData.length > 0 ? (
                      reportDisplayMode === 'table' ? (
                        <div className={`rounded-2xl sm:rounded-3xl border overflow-hidden shadow-lg ${isDark ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200'}`}>
                          <div className="overflow-x-auto scrollbar-thin [touch-action:pan-x_pan-y] overscroll-y-auto">
                            <table className="w-full text-left border-collapse min-w-[680px]">
                              <thead>
                                <tr className={`border-b text-[10px] sm:text-[11px] font-black uppercase tracking-wider ${isDark ? 'bg-slate-800 text-slate-100 border-slate-700' : 'bg-slate-100 text-slate-800 border-slate-300'}`}>
                                  <th className="py-3 sm:py-4 px-2.5 sm:px-4 text-center whitespace-nowrap">{lang === 'bn' ? 'মেধাস্থান' : 'Rank'}</th>
                                  <th className="py-3 sm:py-4 px-2.5 sm:px-4 text-center whitespace-nowrap">{lang === 'bn' ? 'রোল' : 'Roll'}</th>
                                  <th className="py-3 sm:py-4 px-2.5 sm:px-4 whitespace-nowrap">{lang === 'bn' ? 'শিক্ষার্থীর নাম' : 'Student Name'}</th>
                                  {selectedClass?.id === 'all' && <th className="py-3 sm:py-4 px-2.5 sm:px-4 whitespace-nowrap">{lang === 'bn' ? 'শ্রেণি' : 'Class'}</th>}
                                  <th className="py-3 sm:py-4 px-2 sm:px-3 text-center whitespace-nowrap">{lang === 'bn' ? 'মোট দিন' : 'Total'}</th>
                                  <th className="py-3 sm:py-4 px-2 sm:px-3 text-center text-emerald-700 dark:text-emerald-400 whitespace-nowrap">{lang === 'bn' ? 'উপস্থিত' : 'Present'}</th>
                                  <th className="py-3 sm:py-4 px-2 sm:px-3 text-center text-red-700 dark:text-red-400 whitespace-nowrap">{lang === 'bn' ? 'অনুপস্থিত' : 'Absent'}</th>
                                  <th className="py-3 sm:py-4 px-2 sm:px-3 text-center text-amber-700 dark:text-amber-400 whitespace-nowrap">{lang === 'bn' ? 'বিলম্ব' : 'Late'}</th>
                                  <th className="py-3 sm:py-4 px-2 sm:px-3 text-center text-purple-700 dark:text-purple-400 whitespace-nowrap">{lang === 'bn' ? 'আংশিক' : 'Half Day'}</th>
                                  <th className="py-3 sm:py-4 px-2 sm:px-3 text-center text-indigo-700 dark:text-indigo-400 whitespace-nowrap">{lang === 'bn' ? 'ছুটি' : 'Leave'}</th>
                                  <th className="py-3 sm:py-4 px-2.5 sm:px-4 text-center whitespace-nowrap">{lang === 'bn' ? 'শতকরা' : 'Percentage'}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-[11px] sm:text-xs font-bold">
                                {filteredReportData.map((item, index) => {
                                  const rankLabel = getRankBadgeLabel(item.rank, lang);
                                  const isTop3 = item.rank <= 3;
                                  return (
                                    <tr 
                                      key={item.student_id} 
                                      className={`hover:bg-blue-50/60 dark:hover:bg-slate-800/60 transition-colors ${
                                        item.rank === 1 
                                          ? 'bg-amber-50/40 dark:bg-amber-950/20' 
                                          : index % 2 === 0 
                                            ? 'bg-slate-50/60 dark:bg-slate-900/30' 
                                            : 'bg-white dark:bg-slate-950/30'
                                      }`}
                                    >
                                      <td className="py-2.5 sm:py-3.5 px-2.5 sm:px-4 text-center whitespace-nowrap">
                                        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full font-black text-[10px] sm:text-xs ${
                                          item.rank === 1 ? 'bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-900/50 dark:text-amber-300' :
                                          item.rank === 2 ? 'bg-slate-200 text-slate-800 border border-slate-300 dark:bg-slate-800 dark:text-slate-200' :
                                          item.rank === 3 ? 'bg-orange-100 text-orange-800 border border-orange-300 dark:bg-orange-900/50 dark:text-orange-300' :
                                          'bg-slate-100 text-slate-800 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                                        }`}>
                                          {isTop3 && <Trophy size={11} className={item.rank === 1 ? 'text-amber-600' : item.rank === 2 ? 'text-slate-500' : 'text-orange-600'} />}
                                          {rankLabel}
                                        </span>
                                      </td>
                                      <td className="py-2.5 sm:py-3.5 px-2.5 sm:px-4 text-center font-black text-slate-900 dark:text-slate-100 whitespace-nowrap">#{item.roll || '-'}</td>
                                      <td className="py-2.5 sm:py-3.5 px-2.5 sm:px-4 font-black text-slate-900 dark:text-white whitespace-nowrap bg-slate-50/50 dark:bg-white/5">{item.student_name}</td>
                                      {selectedClass?.id === 'all' && (
                                        <td className="py-2.5 sm:py-3.5 px-2.5 sm:px-4 text-slate-900 dark:text-slate-100 text-[10px] sm:text-[11px] font-bold whitespace-nowrap">
                                          {item.class_name || '-'}
                                        </td>
                                      )}
                                      <td className="py-2.5 sm:py-3.5 px-2 sm:px-3 text-center text-slate-950 dark:text-slate-50 font-black bg-slate-200/40 dark:bg-slate-800/60">{item.total_days}</td>
                                      <td className="py-2.5 sm:py-3.5 px-2 sm:px-3 text-center">
                                        <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-full font-black text-xs min-w-[32px] bg-emerald-600 text-white dark:bg-emerald-950/50 dark:text-emerald-400 dark:border dark:border-emerald-800">
                                          {item.present_days}
                                        </span>
                                      </td>
                                      <td className="py-2.5 sm:py-3.5 px-2 sm:px-3 text-center">
                                        <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-full font-black text-xs min-w-[32px] bg-red-600 text-white dark:bg-red-950/50 dark:text-red-400 dark:border dark:border-red-800">
                                          {item.absent_days}
                                        </span>
                                      </td>
                                      <td className="py-2.5 sm:py-3.5 px-2 sm:px-3 text-center">
                                        <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-full font-black text-xs min-w-[32px] bg-amber-600 text-white dark:bg-amber-950/50 dark:text-amber-400 dark:border dark:border-amber-800">
                                          {item.late_days}
                                        </span>
                                      </td>
                                      <td className="py-2.5 sm:py-3.5 px-2 sm:px-3 text-center">
                                        <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-full font-black text-xs min-w-[32px] bg-purple-600 text-white dark:bg-purple-950/50 dark:text-purple-400 dark:border dark:border-purple-800">
                                          {item.half_days}
                                        </span>
                                      </td>
                                      <td className="py-2.5 sm:py-3.5 px-2 sm:px-3 text-center">
                                        <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-full font-black text-xs min-w-[32px] bg-indigo-600 text-white dark:bg-indigo-950/50 dark:text-indigo-400 dark:border dark:border-indigo-800">
                                          {item.leave_days}
                                        </span>
                                      </td>
                                      <td className="py-2.5 sm:py-3.5 px-2.5 sm:px-4 text-center whitespace-nowrap">
                                        <div className="flex items-center justify-center gap-1.5 sm:gap-2">
                                          <div className="w-12 sm:w-16 h-1.5 sm:h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden border border-slate-200 dark:border-slate-700 hidden sm:block">
                                            <div
                                              className={`h-full transition-all duration-500 ${item.pct >= 90 ? 'bg-emerald-500' : item.pct >= 75 ? 'bg-amber-500' : 'bg-red-500'}`}
                                              style={{ width: `${item.pct}%` }}
                                            />
                                          </div>
                                          <span className={`inline-flex items-center justify-center px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full font-black text-xs min-w-[44px] ${
                                            item.pct >= 90 
                                              ? 'bg-emerald-600 text-white dark:bg-emerald-950/50 dark:text-emerald-400 dark:border dark:border-emerald-800' 
                                              : item.pct >= 75 
                                                ? 'bg-amber-600 text-white dark:bg-amber-950/50 dark:text-amber-400 dark:border dark:border-amber-800' 
                                                : 'bg-red-600 text-white dark:bg-red-950/50 dark:text-red-400 dark:border dark:border-red-800'
                                          }`}>
                                            {item.pct}%
                                          </span>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                          {filteredReportData.map((item) => {
                            const rankLabel = getRankBadgeLabel(item.rank, lang);
                            const isTop3 = item.rank <= 3;
                            return (
                              <div key={item.student_id} className={`p-3.5 sm:p-5 rounded-2xl sm:rounded-[2rem] border shadow-bubble space-y-2.5 sm:space-y-3 relative group transition-all ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-slate-100'}`}>
                                  <div className="flex items-start justify-between gap-2">
                                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 pr-1">
                                          <div className={`w-9 h-9 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl flex items-center justify-center font-black border shadow-inner shrink-0 text-xs sm:text-base ${isDark ? 'bg-slate-900 text-[#A179FF] border-slate-700' : 'bg-slate-50 text-[#A179FF] border-slate-100'}`}>#{item.roll || '-'}</div>
                                          <div className="min-w-0 flex-1">
                                              <h5 className={`font-black font-noto text-xs sm:text-sm md:text-base leading-snug break-words mb-0.5 ${isDark ? 'text-slate-100' : 'text-[#2E0B5E]'}`} title={item.student_name}>{item.student_name}</h5>
                                              {selectedClass?.id === 'all' && (
                                                <p className="text-[9px] sm:text-[10px] font-black text-blue-600 dark:text-blue-400 uppercase tracking-wider truncate">{item.class_name}</p>
                                              )}
                                              <p className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'উপস্থিতির তথ্য' : 'Attendance Status'}</p>
                                          </div>
                                      </div>
                                      <div className="flex flex-col items-end shrink-0 gap-0.5 sm:gap-1">
                                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-black text-[10px] sm:text-[11px] shadow-sm ${
                                            item.rank === 1 ? 'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/60 dark:text-amber-200' :
                                            item.rank === 2 ? 'bg-slate-200 text-slate-800 border border-slate-300 dark:bg-slate-800 dark:text-slate-200' :
                                            item.rank === 3 ? 'bg-orange-100 text-orange-800 border border-orange-300 dark:bg-orange-900/60 dark:text-orange-200' :
                                            'bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-400'
                                          }`}>
                                            {isTop3 && <Trophy size={11} className={item.rank === 1 ? 'text-amber-600' : item.rank === 2 ? 'text-slate-500' : 'text-orange-600'} />}
                                            {rankLabel} {lang === 'bn' ? 'মেধা' : 'Rank'}
                                          </span>
                                          <div className={`text-lg sm:text-xl font-black ${item.pct >= 90 ? 'text-emerald-500' : item.pct >= 75 ? 'text-amber-500' : 'text-red-500'}`}>{item.pct}%</div>
                                      </div>
                                  </div>
                                  <div className={`w-full h-1.5 sm:h-2 rounded-full overflow-hidden border flex shadow-inner ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                                      <div className={`h-full transition-all duration-1000 ${item.pct >= 90 ? 'bg-gradient-to-r from-emerald-400 to-green-500' : item.pct >= 75 ? 'bg-gradient-to-r from-amber-400 to-amber-500' : 'bg-gradient-to-r from-red-400 to-red-500'}`} style={{ width: `${item.pct}%` }}></div>
                                  </div>
                                  <div className="grid grid-cols-6 gap-1 sm:gap-1.5">
                                     <div className={`p-1 sm:p-1.5 rounded-lg sm:rounded-xl text-center border ${isDark ? 'bg-slate-900/50 border-slate-700' : 'bg-slate-50/50 border-slate-100'}`}><p className="text-[7px] sm:text-[8px] font-black text-slate-400 uppercase mb-0.5 truncate">{lang === 'bn' ? 'মোট' : 'Total'}</p><p className={`font-black text-[10px] sm:text-xs ${isDark ? 'text-slate-100' : 'text-[#2E0B5E]'}`}>{item.total_days}</p></div>
                                     <div className={`p-1 sm:p-1.5 rounded-lg sm:rounded-xl text-center border ${isDark ? 'bg-emerald-900/10 border-emerald-900/20' : 'bg-emerald-50/50 border-emerald-50'}`}><p className="text-[7px] sm:text-[8px] font-black text-emerald-500 uppercase mb-0.5 truncate">{t('mark_present', lang, madrasah?.institution_type)}</p><p className="font-black text-emerald-600 dark:text-emerald-400 text-[10px] sm:text-xs">{item.present_days}</p></div>
                                     <div className={`p-1 sm:p-1.5 rounded-lg sm:rounded-xl text-center border ${isDark ? 'bg-red-900/10 border-red-900/20' : 'bg-red-50/50 border-red-50'}`}><p className="text-[7px] sm:text-[8px] font-black text-red-500 uppercase mb-0.5 truncate">{t('mark_absent', lang, madrasah?.institution_type)}</p><p className="font-black text-red-600 dark:text-red-400 text-[10px] sm:text-xs">{item.absent_days}</p></div>
                                     <div className={`p-1 sm:p-1.5 rounded-lg sm:rounded-xl text-center border ${isDark ? 'bg-amber-900/10 border-amber-900/20' : 'bg-amber-50/50 border-amber-50'}`}>
                                        <p className="text-[7px] sm:text-[8px] font-black text-amber-500 uppercase mb-0.5 truncate">{t('mark_late', lang, madrasah?.institution_type)}</p>
                                        <p className="font-black text-amber-600 dark:text-amber-400 text-[10px] sm:text-xs">{item.late_days}</p>
                                     </div>
                                     <div className={`p-1 sm:p-1.5 rounded-lg sm:rounded-xl text-center border ${isDark ? 'bg-purple-900/10 border-purple-900/20' : 'bg-purple-50/50 border-purple-50'}`}>
                                        <p className="text-[7px] sm:text-[8px] font-black text-purple-500 uppercase mb-0.5 truncate">{lang === 'bn' ? 'আংশিক' : 'Half'}</p>
                                        <p className="font-black text-purple-600 dark:text-purple-400 text-[10px] sm:text-xs">{item.half_days}</p>
                                     </div>
                                     <div className={`p-1 sm:p-1.5 rounded-lg sm:rounded-xl text-center border ${isDark ? 'bg-indigo-900/10 border-indigo-900/20' : 'bg-indigo-50/50 border-indigo-50'}`}>
                                        <p className="text-[7px] sm:text-[8px] font-black text-indigo-500 uppercase mb-0.5 truncate">{t('mark_leave', lang, madrasah?.institution_type)}</p>
                                        <p className="font-black text-indigo-600 dark:text-indigo-400 text-[10px] sm:text-xs">{item.leave_days}</p>
                                     </div>
                                  </div>
                              </div>
                            );
                          })}
                        </div>
                      )
                    ) : (
                      <div className={`text-center py-20 rounded-[3rem] border-2 border-dashed mx-2 flex flex-col items-center ${isDark ? 'bg-slate-800/20 border-slate-700' : 'bg-white/10 border-white/20'}`}>
                          <FileText size={40} className="text-slate-400/20 mb-4" />
                          <p className="text-slate-400/40 uppercase text-xs font-black tracking-[0.2em]">{lang === 'bn' ? 'কোনো তথ্য পাওয়া যায়নি' : 'No Records Found'}</p>
                       </div>
                    )}
                </div>
              )}
              </div>
            )}
          </>
      )}
      


      {/* Attendance Settings Modal (Pure Session Settings) */}
      {showSettingsModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md z-[100] flex items-start sm:items-center justify-center p-4 sm:p-6 pt-10 sm:pt-6 animate-in fade-in duration-300">
          <div className={`rounded-[2.5rem] shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col overflow-hidden border-4 animate-in zoom-in-95 duration-500 ${isDark ? 'bg-slate-900 border-slate-800 shadow-blue-500/10' : 'bg-white border-white shadow-slate-200/50'}`}>
            <div className={`p-5 sm:p-6 border-b flex justify-between items-center relative overflow-hidden shrink-0 ${isDark ? 'bg-slate-800/50 border-slate-800' : 'bg-slate-50/80 border-slate-100'}`}>
              <div className="absolute top-0 left-0 w-1 h-full bg-[#2563EB]"></div>
              <div className="flex items-center gap-3">
                <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shadow-inner ${isDark ? 'bg-slate-900 text-blue-400' : 'bg-white text-blue-600'}`}>
                  <Clock size={22} strokeWidth={2.5} />
                </div>
                <div>
                  <h2 className={`text-lg font-black tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    {lang === 'bn' ? 'সেশন সেটিংস' : 'Session Settings'}
                  </h2>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">Configure class times & sessions</p>
                </div>
              </div>
              <button 
                onClick={() => setShowSettingsModal(false)} 
                className={`w-9 h-9 rounded-2xl flex items-center justify-center transition-all active:scale-90 ${isDark ? 'bg-slate-900 text-slate-400 hover:text-red-400 hover:bg-red-900/20' : 'bg-white text-slate-400 hover:text-red-500 hover:bg-red-50 border border-slate-100'}`}
              >
                <XCircle size={20} />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1 no-scrollbar">
              <div className="space-y-4">
                <div className="space-y-2">
                  <label className="text-[11px] font-black text-slate-400 uppercase tracking-[0.2em]">Select Class for Sessions</label>
                  <div className="flex gap-2">
                    <select
                      value={settingsClassId}
                      onChange={(e) => setSettingsClassId(e.target.value)}
                      className={`flex-1 h-12 px-4 border-2 rounded-2xl font-black outline-none transition-all text-sm ${isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500/50' : 'bg-slate-50 border-slate-100 text-slate-900 focus:border-blue-500/30'}`}
                    >
                      <option value="global">Global (All Classes)</option>
                      {classes.map(c => (
                        <option key={c.id} value={c.id}>{c.class_name}</option>
                      ))}
                    </select>
                    {settingsClassId !== 'global' && (
                      <button 
                        onClick={() => {
                          const settings = madrasah?.config_json?.attendance_settings || {};
                          setSettingsSessions(settings.sessions || []);
                          setStartTime(settings.start_time || '08:00');
                          setEndTime(settings.end_time || '14:00');
                          setHalfDayTime(settings.half_day_time || '12:00');
                          setFullDayTime(settings.full_day_time || '14:00');
                          setLateGraceMinutes(Number(settings.late_grace_minutes ?? 10));
                        }}
                        title="Copy Global Settings"
                        className={`w-12 h-12 rounded-2xl flex items-center justify-center border transition-all active:scale-90 ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-blue-600 border-blue-100'}`}
                      >
                        <RefreshCw size={18} />
                      </button>
                    )}
                  </div>
                </div>
                
                <div className="grid grid-cols-2 gap-3 mt-4">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-black text-slate-400 uppercase tracking-[0.2em]">{lang === 'bn' ? 'হাজিরা শুরুর সময়' : 'Start Time'}</label>
                    <input 
                      type="time" 
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className={`w-full h-12 px-4 border-2 rounded-2xl font-black outline-none transition-all text-sm ${isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500/50' : 'bg-slate-50 border-slate-100 text-slate-900 focus:border-blue-500/30'}`}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-black text-slate-400 uppercase tracking-[0.2em]">{lang === 'bn' ? 'হাজিরা শেষের সময়' : 'End Time'}</label>
                    <input 
                      type="time" 
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className={`w-full h-12 px-4 border-2 rounded-2xl font-black outline-none transition-all text-sm ${isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500/50' : 'bg-slate-50 border-slate-100 text-slate-900 focus:border-blue-500/30'}`}
                    />
                  </div>
                </div>

                <div className="space-y-2 mt-4 p-4 rounded-2xl border border-dashed border-amber-500/30 bg-amber-500/5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-black text-amber-500 uppercase tracking-[0.2em]">
                      {lang === 'bn' ? 'কত মিনিট পর লেট কাউন্ট হবে (গ্রেস টাইম)' : 'Late Grace Minutes'}
                    </label>
                    <span className="text-xs font-bold text-amber-500">{lateGraceMinutes} মিনিট</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <input 
                      type="number" 
                      min="0"
                      max="180"
                      value={lateGraceMinutes}
                      onChange={(e) => setLateGraceMinutes(Math.max(0, parseInt(e.target.value) || 0))}
                      placeholder="১০"
                      className={`w-28 h-11 px-3 border-2 rounded-xl font-black outline-none transition-all text-sm ${isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-amber-500/50' : 'bg-white border-slate-200 text-slate-900 focus:border-amber-500/50'}`}
                    />
                    <span className="text-xs text-slate-400 font-medium font-noto">
                      {lang === 'bn' ? 'মিনিট পর থেকে লেট (উপস্থিত তবে দেরিতে)' : 'mins after start is counted as Late (Present)'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed font-noto">
                    {lang === 'bn' 
                      ? `হাজিরা শুরুর সময়ের কত মিনিট পর পাঞ্চ করলে শিক্ষার্থী "লেট" হিসেবে গণ্য হবে। যেমন: শুরুর সময় ০৮:০০ এবং গ্রেস টাইম ${lateGraceMinutes} মিনিট হলে, ০৮:${String(lateGraceMinutes).padStart(2, '0')}-এর পর আসলে "উপস্থিত (লেট)" দেখাবে কিন্তু মোট উপস্থিতির তালিকায় গণনা করা হবে।`
                      : `e.g. If start time is 08:00 and grace is ${lateGraceMinutes} mins, punches after 08:${String(lateGraceMinutes).padStart(2, '0')} are marked as Late (counted Present).`}
                  </p>
                </div>

                {/* Optional Check-Out / Departure Punch Settings */}
                <div className={`p-4 rounded-2xl border-2 space-y-3 ${isDark ? 'bg-rose-500/5 border-rose-500/20' : 'bg-rose-50/50 border-rose-200/80'}`}>
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div className="min-w-0">
                      <span className="block text-[11px] font-black text-rose-500 uppercase tracking-[0.15em] font-noto">
                        {lang === 'bn' ? 'প্রস্থান / ছুটি পাঞ্চ সেটিংস (Check-Out)' : 'Check-Out / Departure Settings'}
                      </span>
                      <span className="block text-xs font-bold text-slate-500 dark:text-slate-400 font-noto mt-0.5">
                        {lang === 'bn' ? 'প্রস্থান / ছুটি পাঞ্চ (Check-Out) চালু করুন' : 'Enable Check-Out / Departure punch'}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={checkoutEnabled}
                      onChange={(e) => setCheckoutEnabled(e.target.checked)}
                      className="w-5 h-5 accent-rose-500 rounded shrink-0 cursor-pointer"
                    />
                  </label>

                  {checkoutEnabled && (
                    <div className="pt-2 border-t border-rose-200/60 dark:border-rose-500/20 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-black text-slate-500 dark:text-slate-300 font-noto">
                            {lang === 'bn' ? 'ন্যূনতম বিরতি সময় (মিনিট)' : 'Minimum Gap (Minutes)'}
                          </label>
                          <input
                            type="number"
                            min="5"
                            max="720"
                            value={checkoutMinGapMinutes}
                            onChange={(e) => setCheckoutMinGapMinutes(Math.max(5, parseInt(e.target.value, 10) || 60))}
                            className={`w-full h-10 px-3 border-2 rounded-xl font-black outline-none transition-all text-sm ${
                              isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-rose-500/50' : 'bg-white border-slate-200 text-slate-900 focus:border-rose-500/50'
                            }`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-black text-slate-500 dark:text-slate-300 font-noto">
                            {lang === 'bn' ? 'ছুটির শুরুর সময় (ঐচ্ছিক)' : 'Check-Out After Time (Optional)'}
                          </label>
                          <input
                            type="time"
                            value={checkoutAfterTime}
                            onChange={(e) => setCheckoutAfterTime(e.target.value)}
                            className={`w-full h-10 px-3 border-2 rounded-xl font-black outline-none transition-all text-sm ${
                              isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-rose-500/50' : 'bg-white border-slate-200 text-slate-900 focus:border-rose-500/50'
                            }`}
                          />
                        </div>
                      </div>

                      <label className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border cursor-pointer ${
                        isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-rose-100'
                      }`}>
                        <span className="text-xs font-bold text-slate-600 dark:text-slate-300 font-noto">
                          {lang === 'bn' ? 'ছুটি হলে অভিভাবককে SMS পাঠান' : 'Send SMS to guardian on Check-Out'}
                        </span>
                        <input
                          type="checkbox"
                          checked={checkoutSmsEnabled}
                          onChange={(e) => setCheckoutSmsEnabled(e.target.checked)}
                          className="w-4 h-4 accent-rose-500 rounded shrink-0 cursor-pointer"
                        />
                      </label>

                      <p className="text-[10px] text-slate-400 leading-relaxed font-noto">
                        {lang === 'bn'
                          ? 'প্যারেন্ট পোর্টাল চালু থাকলে ছুটির পাঞ্চে স্বয়ংক্রিয়ভাবে পুশ নোটিফিকেশন যাবে। SMS অপশন আলাদাভাবে চালু করা যাবে।'
                          : 'Parent Portal push notification is sent automatically on Check-Out when enabled; SMS is controlled separately above.'}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between px-1 mt-4">
                  <label className="text-[11px] font-black text-slate-400 uppercase tracking-[0.2em]">
                    {settingsClassId === 'global' ? 'Global Sessions' : `${classes.find(c => c.id === settingsClassId)?.class_name} Sessions`}
                  </label>
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${isDark ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-50 text-blue-600'}`}>
                    {settingsSessions.length} Active
                  </span>
                </div>
                
                <div className="flex gap-2 group">
                  <div className="relative flex-1">
                    <input 
                      type="text" 
                      placeholder={lang === 'bn' ? 'সেশনের নাম (উদা: সকাল)' : 'Session Name (e.g. Morning)'}
                      value={newSessionName}
                      onChange={(e) => setNewSessionName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addSession();
                        }
                      }}
                      className={`w-full h-12 px-4 border-2 rounded-2xl font-black outline-none transition-all text-sm ${isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500/50 focus:bg-slate-800' : 'bg-slate-50 border-slate-100 text-slate-900 focus:border-blue-500/30 focus:bg-white'}`}
                    />
                  </div>
                  <button 
                    onClick={addSession}
                    className="w-12 h-12 bg-[#2563EB] text-white rounded-2xl flex items-center justify-center shadow-lg active:scale-90 hover:scale-105 transition-all shrink-0"
                  >
                    <Plus size={24} strokeWidth={3} />
                  </button>
                </div>

                <div className={`space-y-2 rounded-2xl p-2 ${isDark ? 'bg-slate-800/30' : 'bg-slate-50/50'}`}>
                  {settingsSessions.length > 0 ? settingsSessions.map((s, idx) => (
                    <div 
                      key={s.id} 
                      className="flex items-center justify-between p-3 rounded-xl border transition-all"
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-7 h-7 rounded-lg flex items-center justify-center text-[10px] font-black ${isDark ? 'bg-slate-900 text-slate-500' : 'bg-white text-slate-400 shadow-xs'}`}>
                          {idx + 1}
                        </div>
                        <span className={`font-black text-sm tracking-tight ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{s.name}</span>
                      </div>
                      <button 
                        onClick={() => removeSession(s.id)} 
                        className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all ${isDark ? 'bg-red-500/10 text-red-400' : 'bg-red-50 text-red-500'}`}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  )) : (
                    <div className="flex flex-col items-center justify-center py-8 text-center">
                      <Clock size={22} className="text-slate-300 mb-2" />
                      <p className="text-[11px] text-slate-400 font-black uppercase tracking-widest">No sessions added</p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className={`p-5 sm:p-6 border-t flex gap-3 shrink-0 ${isDark ? 'bg-slate-800/50 border-slate-800' : 'bg-slate-50/80 border-slate-100'}`}>
              <button 
                onClick={() => setShowSettingsModal(false)}
                className={`flex-1 h-12 font-black rounded-2xl border-2 active:scale-95 transition-all text-xs uppercase tracking-widest ${isDark ? 'bg-slate-900 text-slate-400 border-slate-800 hover:bg-slate-800' : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'}`}
              >
                {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
              </button>
              <button 
                onClick={saveSettings}
                disabled={savingSettings}
                className="flex-1 h-12 bg-[#2563EB] text-white font-black rounded-2xl shadow-lg shadow-blue-500/30 active:scale-95 hover:shadow-xl hover:shadow-blue-500/40 transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-widest disabled:opacity-50"
              >
                {savingSettings ? <Loader2 className="animate-spin" size={18} /> : <><Save size={18} strokeWidth={2.5} /> {lang === 'bn' ? 'সেভ করুন' : 'Save Changes'}</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Standalone Dedicated Biometric Machine Sync Center Modal */}
      {showBiometricModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md z-[110] flex items-start sm:items-center justify-center p-3 sm:p-6 pt-6 sm:pt-6 animate-in fade-in duration-300">
          <div className={`rounded-[2.5rem] shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden border-4 animate-in zoom-in-95 duration-500 ${isDark ? 'bg-slate-900 border-slate-800 shadow-blue-500/10' : 'bg-white border-white shadow-slate-200/50'}`}>
            
            {/* Modal Header */}
            <div className={`p-5 sm:p-6 border-b flex justify-between items-center relative overflow-hidden shrink-0 ${isDark ? 'bg-slate-800/50 border-slate-800' : 'bg-slate-50/80 border-slate-100'}`}>
              <div className="absolute top-0 left-0 w-1.5 h-full bg-[#2563EB]"></div>
              <div className="flex items-center gap-3.5">
                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-inner ${isDark ? 'bg-slate-900 text-blue-400' : 'bg-white text-[#2563EB] border border-slate-100'}`}>
                  <Cpu size={24} strokeWidth={2.5} />
                </div>
                <div>
                  <h2 className={`text-lg sm:text-xl font-black tracking-tight font-noto ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    {lang === 'bn' ? 'বায়োমেট্রিক ডিভাইস ম্যানেজার' : 'Biometric Device Manager'}
                  </h2>
                  <p className="text-[11px] font-bold text-slate-400 mt-0.5">
                    {lang === 'bn' ? 'ZKTeco, Vnotify.ai ও Hikvision মেশিন সেটআপ ও ক্লাউড সিঙ্ক' : 'ZKTeco, Vnotify.ai & Hikvision setup & cloud sync'}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setShowBiometricModal(false)} 
                className={`w-10 h-10 rounded-2xl flex items-center justify-center transition-all active:scale-90 ${isDark ? 'bg-slate-900 text-slate-400 hover:text-rose-400 hover:bg-rose-900/20' : 'bg-white text-slate-400 hover:text-rose-500 hover:bg-rose-50 border border-slate-100'}`}
              >
                <XCircle size={22} />
              </button>
            </div>

            {/* 3 Main Brand Tabs: ZKTeco | Vnotify.ai | Hikvision */}
            <div className={`p-3 border-b grid grid-cols-3 gap-2 shrink-0 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-100'}`}>
              <button
                type="button"
                onClick={() => setBiometricBrandTab('zkteco')}
                className={`py-2.5 px-3 rounded-2xl text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                  biometricBrandTab === 'zkteco'
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : (isDark ? 'bg-slate-800 text-slate-400 hover:bg-slate-700 border border-slate-700' : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200/80')
                }`}
              >
                <Cpu size={15} />
                <span>ZKTeco</span>
                {zkDevices.length > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[9px] font-mono ${biometricBrandTab === 'zkteco' ? 'bg-white/20 text-white' : (isDark ? 'bg-slate-700 text-blue-400' : 'bg-blue-50 text-[#2563EB]')}`}>
                    {zkDevices.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setBiometricBrandTab('vnotify')}
                className={`py-2.5 px-3 rounded-2xl text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                  biometricBrandTab === 'vnotify'
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : (isDark ? 'bg-slate-800 text-slate-400 hover:bg-slate-700 border border-slate-700' : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200/80')
                }`}
              >
                <Cpu size={15} />
                <span>Vnotify.ai</span>
                {vnotifyDevices.length > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[9px] font-mono ${biometricBrandTab === 'vnotify' ? 'bg-white/20 text-white' : (isDark ? 'bg-slate-700 text-blue-400' : 'bg-blue-50 text-[#2563EB]')}`}>
                    {vnotifyDevices.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setBiometricBrandTab('hikvision')}
                className={`py-2.5 px-3 rounded-2xl text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                  biometricBrandTab === 'hikvision'
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : (isDark ? 'bg-slate-800 text-slate-400 hover:bg-slate-700 border border-slate-700' : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200/80')
                }`}
              >
                <Cpu size={15} />
                <span>Hikvision</span>
                {hikvisionDevices.length > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[9px] font-mono ${biometricBrandTab === 'hikvision' ? 'bg-white/20 text-white' : (isDark ? 'bg-slate-700 text-blue-400' : 'bg-blue-50 text-[#2563EB]')}`}>
                    {hikvisionDevices.length}
                  </span>
                )}
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1 no-scrollbar">
              {/* =====================================================================
                  MAIN TAB 1: ZKTeco (with ADMS & Non-ADMS Sub-Tabs)
              ===================================================================== */}
              {biometricBrandTab === 'zkteco' && (
                <div className="space-y-5 animate-in fade-in duration-300">
                  {/* ZKTeco Sub-Tab Switcher: ADMS vs Non-ADMS */}
                  <div className={`p-1.5 rounded-2xl border flex gap-1.5 ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200/80'}`}>
                    <button
                      type="button"
                      onClick={() => setZkSubTab('adms')}
                      className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 ${
                        zkSubTab === 'adms'
                          ? 'bg-[#2563EB] text-white shadow-sm'
                          : (isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-600 hover:text-slate-900')
                      }`}
                    >
                      <Cpu size={15} />
                      <span>ADMS (ক্লাউড)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setZkSubTab('non_adms')}
                      className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 ${
                        zkSubTab === 'non_adms'
                          ? 'bg-[#2563EB] text-white shadow-sm'
                          : (isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-600 hover:text-slate-900')
                      }`}
                    >
                      <Laptop size={15} />
                      <span>নন-ADMS (পিসি সিঙ্ক)</span>
                    </button>
                  </div>

                  {zkSubTab === 'adms' ? (
                    /* SUB-TAB 1: ZKTECO ADMS CLOUD */
                    <div className="space-y-5 animate-in fade-in duration-200">
                      <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-200/80 text-slate-800'}`}>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                            <h3 className={`text-sm font-black font-noto ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                              ZKTeco ADMS ডায়রেক্ট ক্লাউড সিঙ্ক (পিসির প্রয়োজন নেই)
                            </h3>
                          </div>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                            সরাসরি ক্লাউড
                          </span>
                        </div>

                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed font-bold mb-4">
                          ZKTeco, Realtime বা সমমানের বায়োমেট্রিক মেশিনের কিপ্যাড চেপে মেনু থেকে নিচের এড্রেস সেটিং করুন:
                        </p>

                        <div className="space-y-2 text-xs font-mono font-bold">
                          <div className={`p-2.5 rounded-xl border flex justify-between items-center ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                            <span className="text-slate-400">1. Enable Domain Name:</span>
                            <span className="text-emerald-500 font-black">ON</span>
                          </div>
                          <div className={`p-2.5 rounded-xl border flex justify-between items-center ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                            <span className="text-slate-400">2. Server Address:</span>
                            <span className="text-[#2563EB] dark:text-blue-400 font-black select-all">deenora.app</span>
                          </div>
                          <div className={`p-2.5 rounded-xl border flex justify-between items-center ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                            <span className="text-slate-400">3. Server Port:</span>
                            <span className="text-[#2563EB] dark:text-blue-400 font-black">443 (or 80)</span>
                          </div>
                        </div>
                      </div>

                      {/* 1. Registered ZKTeco Devices List */}
                      <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200/80'}`}>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <Cpu size={18} className="text-emerald-500" />
                            <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto">
                              রেজিস্টার্ড ZKTeco ডিভাইসসমূহ
                            </h4>
                          </div>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                            {zkDevices.length}টি ডিভাইস
                          </span>
                        </div>

                        {zkDevices.length > 0 ? (
                          <div className="space-y-2.5">
                            {zkDevices.map((dev, idx) => (
                              <div 
                                key={idx}
                                className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                                  isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-xs'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <p className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto truncate">
                                        {dev.name || 'ZKTeco ADMS Device'}
                                      </p>
                                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                                        SN: {dev.sn}
                                      </span>
                                    </div>
                                    <p className="text-[10px] text-slate-400 font-bold mt-0.5">
                                      ক্লাউড ডায়রেক্ট কানেকশন সক্রিয়
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => testBiometricConnection(dev.sn, 'zkteco')}
                                    disabled={testingConn}
                                    title="কানেকশন চেক"
                                    className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 active:scale-95 transition-all border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700 hover:bg-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100 hover:bg-blue-100'}`}
                                  >
                                    <RefreshCw size={12} className={testingConn && testingSnTarget === dev.sn ? 'animate-spin' : ''} />
                                    <span>চেক</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handlePushStudentsToAdms(dev.sn, 'zkteco')}
                                    disabled={queueingUsers}
                                    title="ক্লাউড থেকে শিক্ষার্থী পাঠান"
                                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-black flex items-center gap-1.5 active:scale-95 transition-all"
                                  >
                                    <Upload size={12} />
                                    <span>ডাটা পুশ</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleDeleteDeviceSn(dev.sn, 'zkteco')}
                                    disabled={deletingDeviceSn === dev.sn}
                                    title="ডিভাইস মুছুন"
                                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 transition-all"
                                  >
                                    {deletingDeviceSn === dev.sn ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className={`p-3.5 rounded-xl border text-xs font-bold leading-relaxed ${
                            isDark ? 'bg-slate-900 border-slate-800 text-slate-400' : 'bg-white border-slate-100 text-slate-600'
                          }`}>
                            এখনও কোনো ZKTeco ADMS ডিভাইস রেজিস্টার করা নেই। নিচের বক্সে মেশিনের সিরিয়াল নম্বর (SN) লিখে <b>"➕ ডিভাইস রেজিস্টার ও সেভ করুন"</b> বাটনে চাপ দিন।
                          </div>
                        )}
                      </div>

                      {/* 2. ZKTeco Serial Number (SN) Registration & Ping Test */}
                      <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200/80'}`}>
                        <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto mb-1 flex items-center gap-2">
                          <Save size={15} className="text-[#2563EB] dark:text-blue-400" />
                          ZKTeco সিরিয়াল নম্বর (SN) রেজিস্টার ও কানেকশন চেক
                        </h4>
                        <p className="text-[11px] text-slate-400 font-bold mb-3">
                          মেশিনের পেছনের স্টিকার অথবা মেশিন মেনু (System Info) থেকে প্রাপ্ত Serial Number (যেমন: UEED262800196) নিচে লিখুন:
                        </p>

                        <div className="space-y-2.5">
                          <input
                            type="text"
                            placeholder="ZKTeco Serial Number (SN, যেমন: UEED262800196)"
                            value={zkSn}
                            onChange={(e) => setZkSn(e.target.value.toUpperCase())}
                            className={`w-full h-11 px-3.5 rounded-xl border text-xs font-mono font-black outline-none transition-all ${
                              isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-slate-900 focus:border-blue-500'
                            }`}
                          />

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => handleSaveDeviceSn(zkSn, 'zkteco')}
                              disabled={savingDevice || !zkSn.trim()}
                              className="flex-1 min-w-[160px] h-11 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 shadow-sm"
                            >
                              {savingDevice ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                              <span>➕ ডিভাইস রেজিস্টার ও সেভ করুন</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => testBiometricConnection(zkSn, 'zkteco')}
                              disabled={testingConn || !zkSn.trim()}
                              className={`px-4 h-11 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 border ${
                                isDark ? 'bg-slate-900 text-blue-400 border-slate-700 hover:bg-slate-800' : 'bg-blue-50 text-[#2563EB] border-blue-100 hover:bg-blue-100'
                              }`}
                            >
                              {testingConn && testingSnTarget === zkSn.trim().toUpperCase() ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                              <span>🔍 কানেকশন চেক</span>
                            </button>
                          </div>
                        </div>

                        {zkTestResult && (
                          <div className={`mt-3.5 p-3.5 rounded-xl border text-xs font-bold animate-in fade-in duration-300 ${
                            zkTestResult.success 
                              ? 'bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800' 
                              : 'bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                          }`}>
                            {zkTestResult.success ? (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <p className="font-black text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                                    <CheckCircle2 size={16} />
                                    ডিভাইস সক্রিয় ও রেজিস্টার্ড!
                                  </p>
                                  {zkTestResult.pending_commands_in_queue > 0 && (
                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                                      {zkTestResult.pending_commands_in_queue}টি কমান্ড কিউতে
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] opacity-90">প্রতিষ্ঠান: {zkTestResult.institution || 'রেজিস্টার্ড'}</p>
                                <div className="grid grid-cols-2 gap-2 text-[10px] font-mono pt-1">
                                  <div className="p-1.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-emerald-200/50">
                                    বায়োমেট্রিক শিক্ষার্থী: <b>{zkTestResult.biometric_students_count || 0} জন</b>
                                  </div>
                                  <div className="p-1.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-emerald-200/50">
                                    বায়োমেট্রিক শিক্ষক: <b>{zkTestResult.biometric_teachers_count || 0} জন</b>
                                  </div>
                                </div>
                                <p className="text-[10px] opacity-80 pt-0.5 font-noto">{zkTestResult.recommendation}</p>
                              </div>
                            ) : (
                              <div className="flex items-start gap-2">
                                <AlertCircle size={16} className="text-rose-500 shrink-0 mt-0.5" />
                                <p className="leading-relaxed">✕ {zkTestResult.error || 'ডিভাইসটি এখনও সার্ভারে পাঞ্চ করেনি বা খুঁজে পাওয়া যায়নি।'}</p>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* 3. Push Students to ZKTeco ADMS Machine via Cloud */}
                      <div className={`p-4 sm:p-5 rounded-2xl border ${
                        isDark ? 'bg-slate-800/50 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-200/80 text-slate-800'
                      }`}>
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <Upload size={18} className="text-[#2563EB] dark:text-blue-400" />
                            <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto">
                              ☁️ ১-ক্লিকে ক্লাউড থেকে ZKTeco ADMS মেশিনে শিক্ষার্থী পাঠান
                            </h4>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                            সরাসরি ক্লাউড সিঙ্ক
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-600 dark:text-slate-300 font-bold leading-relaxed mb-4 font-noto">
                          কোনো পিসি, ডাটা কেবল বা পেনড্রাইভ ছাড়াই Deenora ক্লাউড থেকে সরাসরি সকল শিক্ষার্থীর নাম ও বায়োমেট্রিক আইডি ZKTeco ADMS মেশিনে পুশ করুন। মেশিনটি পরবর্তী ১ মিনিটের মধ্যে স্বয়ংক্রিয়ভাবে ক্লাউড থেকে ডাটা গ্রহণ করে নেবে।
                        </p>

                        <button
                          type="button"
                          onClick={() => handlePushStudentsToAdms(undefined, 'zkteco')}
                          disabled={queueingUsers || (zkDevices.length === 0 && !zkSn.trim())}
                          className="w-full h-12 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50 shadow-sm uppercase tracking-wider"
                        >
                          {queueingUsers ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                          <span>{queueingUsers ? 'ক্লাউড কিউতে পাঠানো হচ্ছে...' : '☁️ ক্লাউড থেকে মেশিনে ডাটা পুশ করুন'}</span>
                        </button>

                        {zkQueueResult && (
                          <div className={`mt-3 p-3 rounded-xl border text-xs font-bold animate-in fade-in duration-300 ${
                            zkQueueResult.success 
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800' 
                              : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                          }`}>
                            {zkQueueResult.success ? (
                              <div className="space-y-1">
                                <p className="font-black text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                                  <CheckCircle2 size={14} />
                                  ডাটা সফলভাবে কিউতে যোগ হয়েছে!
                                </p>
                                <p className="text-[11px] leading-relaxed opacity-90">{zkQueueResult.message}</p>
                              </div>
                            ) : (
                              <p>✕ {zkQueueResult.error || 'ক্লাউড পুশ ব্যর্থ হয়েছে।'}</p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    /* SUB-TAB 2: ZKTECO NON-ADMS (1-CLICK WINDOWS PC AGENT) */
                    <div className="space-y-5 animate-in fade-in duration-200">
                      <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-200/80 text-slate-800'}`}>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <Laptop size={20} className="text-[#2563EB] dark:text-blue-400" />
                            <h3 className="text-sm font-black text-slate-800 dark:text-slate-100 font-noto">
                              ১-ক্লিক উইন্ডোজ পিসি এজেন্ট (নন-ADMS মেশিনের জন্য)
                            </h3>
                          </div>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                            ১-ক্লিক ইনস্টল
                          </span>
                        </div>

                        <p className="text-xs text-slate-600 dark:text-slate-300 font-bold leading-relaxed mb-3">
                          যেসব ZKTeco মেশিনে সরাসরি ADMS ক্লাউড ফিচার নেই (কেবল লোকাল পিসির সাথে রাউটার বা নেটওয়ার্ক ক্যাবলে যুক্ত), সেগুলোর জন্য আপনার মেশিনের লোকাল আইপি অ্যাড্রেস নিচে বসিয়ে ডাউনলোড করুন:
                        </p>

                        <div className="space-y-1.5 mb-4">
                          <label className="text-[11px] font-black text-slate-700 dark:text-slate-200 flex items-center justify-between">
                            <span>মেশিনের লোকাল আইপি অ্যাড্রেস (Machine Local IP):</span>
                            <span className="text-[10px] text-[#2563EB] dark:text-blue-400 font-bold font-noto">রাউটার Subnet (0 বা 1)</span>
                          </label>
                          <input
                            type="text"
                            value={agentDeviceIp}
                            onChange={(e) => setAgentDeviceIp(e.target.value)}
                            placeholder="যেমন: 192.168.0.201 বা 192.168.1.201"
                            className={`w-full h-11 px-3.5 rounded-xl border text-xs font-mono font-black outline-none ${
                              isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-slate-900 focus:border-blue-500'
                            }`}
                          />
                          <p className="text-[10px] text-slate-400 font-bold">
                            💡 আপনার রাউটার অনুযায়ী আইপি <code className="text-[#2563EB] dark:text-blue-400 font-mono">192.168.0.201</code> অথবা <code className="text-[#2563EB] dark:text-blue-400 font-mono">192.168.1.201</code> হতে পারে। যেকোনো একটি বেছে নিন, সিস্টেম উভয়েই অটো-স্ক্যান করবে।
                          </p>
                        </div>

                        {/* TWO CLEAN APP-THEMED BUTTONS: Button 1 (Attendance Sync) & Button 2 (Student Upload) */}
                        <div className="grid grid-cols-1 gap-3.5 pt-1">
                          {/* বাটন ১: হাজিরা ডাউনলোডার (Attendance Sync Downloader) */}
                          <a
                            href={`/api/pc-agent?institution_id=${madrasah?.id || ''}&device_ip=${encodeURIComponent(agentDeviceIp.trim() || '192.168.0.201')}&action=sync_attendance`}
                            download="Deenora_Attendance_Sync.bat"
                            className="group relative flex flex-col sm:flex-row sm:items-center justify-between p-4 sm:p-5 rounded-2xl bg-[#2563EB] hover:bg-blue-700 text-white shadow-sm active:scale-[0.99] transition-all cursor-pointer border border-blue-500 overflow-hidden"
                          >
                            <div className="flex items-center gap-3.5 mb-3 sm:mb-0">
                              <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                                <Download size={24} className="text-white" />
                              </div>
                              <div>
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500 text-white uppercase tracking-wide inline-block mb-1">
                                  স্বয়ংক্রিয় লাইভ পাঞ্চ
                                </span>
                                <h4 className="text-sm sm:text-base font-black font-noto leading-tight text-white">
                                  📥 ১. হাজিরা সিঙ্ক অ্যাপ ডাউনলোড (Deenora_Attendance_Sync.bat)
                                </h4>
                                <p className="text-[11px] text-blue-100 font-bold font-noto mt-1 leading-relaxed">
                                  মেশিনের হাজিরা ক্লাউডে স্বয়ংক্রিয়ভাবে জমা করার জন্য।
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-black shrink-0 self-start sm:self-auto">
                              <span>সিঙ্ক অ্যাপ ডাউনলোড</span>
                              <Download size={15} />
                            </div>
                          </a>

                          {/* বাটন ২: শিক্ষার্থী আপলোড ডাউনলোডার (Student Upload Downloader) */}
                          <a
                            href={`/api/pc-agent?institution_id=${madrasah?.id || ''}&action=upload_students`}
                            download="Deenora_Upload_Students.bat"
                            className="group relative flex flex-col sm:flex-row sm:items-center justify-between p-4 sm:p-5 rounded-2xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white shadow-sm active:scale-[0.99] transition-all cursor-pointer border border-slate-700 overflow-hidden"
                          >
                            <div className="flex items-center gap-3.5 mb-3 sm:mb-0">
                              <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                                <Upload size={24} className="text-blue-400" />
                              </div>
                              <div>
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-blue-500/20 text-blue-300 border border-blue-500/30 uppercase tracking-wide inline-block mb-1">
                                  পাইথন ছাড়া ১-ক্লিকে
                                </span>
                                <h4 className="text-sm sm:text-base font-black font-noto leading-tight text-white">
                                  📤 ২. শিক্ষার্থী আপলোড ডাউনলোডার (Deenora_Upload_Students.bat)
                                </h4>
                                <p className="text-[11px] text-slate-300 font-bold font-noto mt-1 leading-relaxed">
                                  Deenora-র সকল শিক্ষার্থীর নাম ও রোল সরাসরি হাজিরা মেশিনে ১-ক্লিকে আপলোড করুন।
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-black shrink-0 self-start sm:self-auto">
                              <span>আপলোডার ডাউনলোড</span>
                              <Download size={15} />
                            </div>
                          </a>
                        </div>

                        {/* Live Server Punch Sync Diagnostics & Status Monitor */}
                        <div className={`mt-4 pt-4 border-t ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 mb-2.5">
                            <div>
                              <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto flex items-center gap-1.5">
                                <RefreshCw size={14} className="text-[#2563EB] dark:text-blue-400" />
                                সার্ভার সংযোগ ও লাইভ পাঞ্চ মনিটর
                              </h4>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold">
                                পিসির সফটওয়্যার থেকে পাঞ্চ সার্ভারে পৌঁছাচ্ছে কিনা তাৎক্ষণিক যাচাই করুন
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={checkNonAdmsStatus}
                              disabled={testingNonAdms}
                              className="px-3.5 h-9 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black flex items-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 shrink-0 shadow-sm"
                            >
                              {testingNonAdms ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                              {testingNonAdms ? 'চেক করা হচ্ছে...' : 'পাঞ্চ টেস্ট ও স্ট্যাটাস চেক'}
                            </button>
                          </div>

                          {nonAdmsResult && (
                            <div className={`p-3.5 rounded-xl border text-xs font-bold animate-in fade-in duration-300 ${
                              nonAdmsResult.success 
                                ? 'bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800' 
                                : 'bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800'
                            }`}>
                              {nonAdmsResult.success ? (
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between">
                                    <span className="font-black text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                                      ✓ ক্লাউড সার্ভার সক্রিয় ও সংযুক্ত!
                                    </span>
                                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-200/60 dark:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200">
                                      {nonAdmsResult.institution || 'রেজিস্টার্ড প্রতিষ্ঠান'}
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                                    <div className="p-2 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-emerald-100 dark:border-emerald-900">
                                      <span className="text-slate-500 dark:text-slate-400 block text-[10px]">বায়োমেট্রিক শিক্ষার্থী:</span>
                                      <span className="font-mono font-black text-slate-800 dark:text-slate-100">{nonAdmsResult.biometric_students_count ?? 0} জন</span>
                                    </div>
                                    <div className="p-2 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-emerald-100 dark:border-emerald-900">
                                      <span className="text-slate-500 dark:text-slate-400 block text-[10px]">বায়োমেট্রিক শিক্ষক:</span>
                                      <span className="font-mono font-black text-slate-800 dark:text-slate-100">{nonAdmsResult.biometric_teachers_count ?? 0} জন</span>
                                    </div>
                                    <div className="p-2 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-emerald-100 dark:border-emerald-900 col-span-2 sm:col-span-1">
                                      <span className="text-slate-500 dark:text-slate-400 block text-[10px]">আজকের সাম্প্রতিক পাঞ্চ:</span>
                                      <span className="font-mono font-black text-slate-800 dark:text-slate-100">{nonAdmsResult.recent_punches_logged?.length || 0}টি লগ</span>
                                    </div>
                                  </div>
                                  {nonAdmsResult.recent_punches_logged && nonAdmsResult.recent_punches_logged.length > 0 && (
                                    <div className="mt-2 p-2 rounded-lg bg-white/70 dark:bg-slate-900/70 border border-emerald-100 dark:border-emerald-900">
                                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-black mb-1">সর্বশেষ সফল পাঞ্চগুলো:</p>
                                      <div className="flex flex-wrap gap-1.5">
                                        {nonAdmsResult.recent_punches_logged.slice(0, 5).map((log: any, idx: number) => (
                                          <span key={idx} className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 text-[10px] font-mono">
                                            {log.date} {log.arrival_time || ''}{log.departure_time ? ` → ছুটি: ${log.departure_time}` : ''} ({log.status === 'late' ? 'বিলম্ব' : 'উপস্থিত'})
                                          </span>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                  <p className="text-[10px] opacity-80 pt-0.5">{nonAdmsResult.recommendation}</p>
                                </div>
                              ) : (
                                <p>✕ {nonAdmsResult.error || 'সার্ভার স্ট্যাটাস পাওয়া যায়নি।'}</p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 3-Step Simple Setup Instructions */}
                      <div className={`p-4 sm:p-5 rounded-2xl border space-y-3.5 ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200/80'}`}>
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto uppercase tracking-wider flex items-center gap-2">
                            <CheckCircle2 size={16} className="text-[#2563EB] dark:text-blue-400" />
                            পিসি অ্যাপ ব্যবহারের ৩টি সহজ ধাপ:
                          </h4>
                          <span className="text-[10px] text-[#2563EB] dark:text-blue-400 font-black">
                            ১০০% অটোমেটিক (জিরো ক্লিক)
                          </span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-slate-600 dark:text-slate-300 font-bold">
                          <div className={`flex items-start gap-3 p-3.5 rounded-xl border shadow-xs ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                            <span className={`w-7 h-7 rounded-lg font-black text-xs flex items-center justify-center shrink-0 border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                              ১
                            </span>
                            <div>
                              <p className="font-black text-slate-900 dark:text-white mb-0.5">ডাউনলোড ও ওপেন</p>
                              <p className="text-[11px] leading-relaxed">
                                <code className="text-[#2563EB] dark:text-blue-400 font-mono">.bat</code> ফাইলটি ডাউনলোড করে ডাবল-ক্লিক করুন। কোনো পাইথন বা অতিরিক্ত সফটওয়্যার ইনস্টল করতে হবে না।
                              </p>
                            </div>
                          </div>

                          <div className={`flex items-start gap-3 p-3.5 rounded-xl border shadow-xs ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                            <span className={`w-7 h-7 rounded-lg font-black text-xs flex items-center justify-center shrink-0 border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                              ২
                            </span>
                            <div>
                              <p className="font-black text-slate-900 dark:text-white mb-0.5">জিরো-ক্লিক অটো স্ক্যান</p>
                              <p className="text-[11px] leading-relaxed">
                                সফটওয়্যারটি ওপেন হওয়ামাত্র স্বয়ংক্রিয়ভাবে <code className="text-[#2563EB] dark:text-blue-400 font-mono">192.168.0.x</code> ও <code className="text-[#2563EB] dark:text-blue-400 font-mono">192.168.1.x</code> স্ক্যান করে মেশিনের সাথে সংযুক্ত হবে।
                              </p>
                            </div>
                          </div>

                          <div className={`flex items-start gap-3 p-3.5 rounded-xl border shadow-xs ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                            <span className={`w-7 h-7 rounded-lg font-black text-xs flex items-center justify-center shrink-0 border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                              ৩
                            </span>
                            <div>
                              <p className="font-black text-slate-900 dark:text-white mb-0.5">২৪/৭ ব্যাকগ্রাউন্ড সিঙ্ক</p>
                              <p className="text-[11px] leading-relaxed">
                                একবার চালু করলেই ব্যাকগ্রাউন্ড সার্ভিস সক্রিয় হয়ে যায়। উইন্ডো বন্ধ করলেও শিক্ষার্থীরা ফিঙ্গারপ্রিন্ট দেওয়া মাত্রই ক্লাউডে উপস্থিতি জমা হবে।
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* =====================================================================
                  MAIN TAB 2: Vnotify.ai (VN-70 / Soft: SS900 V4.0)
              ===================================================================== */}
              {biometricBrandTab === 'vnotify' && (
                <div className="space-y-5 animate-in fade-in duration-300">
                  {/* Setup Guide Card */}
                  <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-200/80 text-slate-800'}`}>
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                        <h3 className={`text-sm font-black font-noto ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                          Vnotify.ai (VN-70 / Soft: SS900 V4.0) ক্লাউড সেটআপ
                        </h3>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                        সরাসরি ক্লাউড (পিসি প্রয়োজন নেই)
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed font-bold mb-4 font-noto">
                      Vnotify.ai মেশিনের কিপ্যাড থেকে <code className="text-[#2563EB] dark:text-blue-400 font-mono">Menu -&gt; Comm / Ethernet -&gt; Server</code> অপশনে গিয়ে নিচের তথ্যগুলো সেট করুন:
                    </p>

                    <div className="space-y-2 text-xs font-mono font-bold">
                      <div className={`p-2.5 rounded-xl border flex justify-between items-center ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                        <span className="text-slate-400">1. Server / Cloud Mode:</span>
                        <span className="text-emerald-500 font-black">Yes / Enable</span>
                      </div>
                      <div className={`p-2.5 rounded-xl border flex justify-between items-center ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                        <span className="text-slate-400">2. Server Domain / URL:</span>
                        <span className="text-[#2563EB] dark:text-blue-400 font-black select-all">deenora.app</span>
                      </div>
                      <div className={`p-2.5 rounded-xl border flex justify-between items-center ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                        <span className="text-slate-400">3. Server Port:</span>
                        <span className="text-[#2563EB] dark:text-blue-400 font-black">80</span>
                      </div>
                      <div className={`p-2.5 rounded-xl border flex justify-between items-center ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                        <span className="text-slate-400">4. Machine Local Port:</span>
                        <span className="text-slate-700 dark:text-slate-200 font-black">5005 (Default)</span>
                      </div>
                    </div>
                  </div>

                  {/* Registered Vnotify.ai Devices List */}
                  <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200/80'}`}>
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <Cpu size={18} className="text-emerald-500" />
                        <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto">
                          রেজিস্টার্ড Vnotify.ai ডিভাইসসমূহ
                        </h4>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                        {vnotifyDevices.length}টি ডিভাইস
                      </span>
                    </div>

                    {vnotifyDevices.length > 0 ? (
                      <div className="space-y-2.5">
                        {vnotifyDevices.map((dev, idx) => (
                          <div 
                            key={idx}
                            className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-xs'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <p className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto truncate">
                                    {dev.name || 'Vnotify.ai Device'}
                                  </p>
                                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                                    SN: {dev.sn}
                                  </span>
                                </div>
                                <p className="text-[10px] text-slate-400 font-bold mt-0.5">
                                  FKWeb / /hdata.aspx ক্লাউড সিঙ্ক সক্রিয়
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => testBiometricConnection(dev.sn, 'vnotify')}
                                disabled={testingConn}
                                title="কানেকশন চেক"
                                className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 active:scale-95 transition-all border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700 hover:bg-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100 hover:bg-blue-100'}`}
                              >
                                <RefreshCw size={12} className={testingConn && testingSnTarget === dev.sn ? 'animate-spin' : ''} />
                                <span>চেক</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDeleteDeviceSn(dev.sn, 'vnotify')}
                                disabled={deletingDeviceSn === dev.sn}
                                title="ডিভাইস মুছুন"
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 transition-all"
                              >
                                {deletingDeviceSn === dev.sn ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className={`p-3.5 rounded-xl border text-xs font-bold leading-relaxed ${
                        isDark ? 'bg-slate-900 border-slate-800 text-slate-400' : 'bg-white border-slate-100 text-slate-600'
                      }`}>
                        এখনও কোনো Vnotify.ai ডিভাইস রেজিস্টার করা নেই। নিচের বক্সে মেশিনের সিরিয়াল নম্বর (যেমন: ZYTH09089351) লিখে <b>"➕ ডিভাইস রেজিস্টার ও সেভ করুন"</b> বাটনে চাপ দিন।
                      </div>
                    )}
                  </div>

                  {/* Vnotify.ai SN Registration & Connection Check */}
                  <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200/80'}`}>
                    <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto mb-1 flex items-center gap-2">
                      <Save size={15} className="text-[#2563EB] dark:text-blue-400" />
                      Vnotify.ai সিরিয়াল নম্বর (SN) রেজিস্টার ও কানেকশন চেক
                    </h4>
                    <p className="text-[11px] text-slate-400 font-bold mb-3">
                      Vnotify.ai (VN-70 / SS900 V4.0) মেশিনের Device Info থেকে প্রাপ্ত Serial Number (যেমন: ZYTH09089351) নিচে লিখুন:
                    </p>

                    <div className="space-y-2.5">
                      <input
                        type="text"
                        placeholder="Vnotify.ai Serial Number (SN, যেমন: ZYTH09089351)"
                        value={vnotifySn}
                        onChange={(e) => setVnotifySn(e.target.value.toUpperCase())}
                        className={`w-full h-11 px-3.5 rounded-xl border text-xs font-mono font-black outline-none transition-all ${
                          isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-slate-900 focus:border-blue-500'
                        }`}
                      />

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveDeviceSn(vnotifySn, 'vnotify')}
                          disabled={savingDevice || !vnotifySn.trim()}
                          className="flex-1 min-w-[160px] h-11 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 shadow-sm"
                        >
                          {savingDevice ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                          <span>➕ ডিভাইস রেজিস্টার ও সেভ করুন</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => testBiometricConnection(vnotifySn, 'vnotify')}
                          disabled={testingConn || !vnotifySn.trim()}
                          className={`px-4 h-11 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 border ${
                            isDark ? 'bg-slate-900 text-blue-400 border-slate-700 hover:bg-slate-800' : 'bg-blue-50 text-[#2563EB] border-blue-100 hover:bg-blue-100'
                          }`}
                        >
                          {testingConn && testingSnTarget === vnotifySn.trim().toUpperCase() ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                          <span>🔍 কানেকশন চেক</span>
                        </button>
                      </div>
                    </div>

                    {vnotifyTestResult && (
                      <div className={`mt-3.5 p-3.5 rounded-xl border text-xs font-bold animate-in fade-in duration-300 ${
                        vnotifyTestResult.success 
                          ? 'bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800' 
                          : 'bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                      }`}>
                        {vnotifyTestResult.success ? (
                          <div className="space-y-1.5">
                            <p className="font-black text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                              <CheckCircle2 size={16} />
                              Vnotify.ai ডিভাইস সক্রিয় ও রেজিস্টার্ড!
                            </p>
                            <p className="text-[11px] opacity-90">প্রতিষ্ঠান: {vnotifyTestResult.institution || 'রেজিস্টার্ড'}</p>
                            <div className="grid grid-cols-2 gap-2 text-[10px] font-mono pt-1">
                              <div className="p-1.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-emerald-200/50">
                                বায়োমেট্রিক শিক্ষার্থী: <b>{vnotifyTestResult.biometric_students_count || 0} জন</b>
                              </div>
                              <div className="p-1.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-emerald-200/50">
                                বায়োমেট্রিক শিক্ষক: <b>{vnotifyTestResult.biometric_teachers_count || 0} জন</b>
                              </div>
                            </div>
                            <p className="text-[10px] opacity-80 pt-0.5 font-noto">{vnotifyTestResult.recommendation}</p>
                          </div>
                        ) : (
                          <div className="flex items-start gap-2">
                            <AlertCircle size={16} className="text-rose-500 shrink-0 mt-0.5" />
                            <p className="leading-relaxed">✕ {vnotifyTestResult.error || 'ডিভাইসটি এখনও সার্ভারে পাঞ্চ করেনি বা খুঁজে পাওয়া যায়নি।'}</p>
                          </div>
                        )}
                      </div>
                    )}

                    <div className={`mt-4 p-3 rounded-xl border text-[11px] font-bold leading-relaxed font-noto ${
                      isDark ? 'bg-slate-900 border-slate-800 text-slate-300' : 'bg-white border-slate-100 text-slate-600'
                    }`}>
                      💡 <b>নোট:</b> এখানে আপনার Vnotify মেশিনের সিরিয়াল নম্বর (<code className="text-[#2563EB] dark:text-blue-400 font-mono">ZYTH...</code>) রেজিস্টার করার পর মেশিনের Server সেটিংয়ে <code className="text-[#2563EB] dark:text-blue-400 font-mono">deenora.app</code> এবং Port <code className="text-[#2563EB] dark:text-blue-400 font-mono">80</code> বসালে কোনো পিসি ছাড়াই <code className="text-[#2563EB] dark:text-blue-400 font-mono">/hdata.aspx</code> প্রোটোকলের মাধ্যমে সরাসরি ক্লাউডে হাজিরা সিঙ্ক হবে।
                    </div>
                  </div>
                </div>
              )}

              {/* =====================================================================
                  MAIN TAB 3: Hikvision (MinMoe / Access Control Terminals)
              ===================================================================== */}
              {biometricBrandTab === 'hikvision' && (
                <div className="space-y-5 animate-in fade-in duration-300">
                  {/* Setup Guide Card */}
                  <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-200/80 text-slate-800'}`}>
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                        <h3 className={`text-sm font-black font-noto ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                          Hikvision MinMoe / Access Control টার্মিনাল সেটআপ
                        </h3>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                        ISAPI / HTTP Listening
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed font-bold mb-4 font-noto">
                      Hikvision ওয়েব কনফিগারেশন (<code className="text-[#2563EB] dark:text-blue-400 font-mono">Network -&gt; Advanced -&gt; HTTP Listening / Server</code>) থেকে নিচের তথ্যগুলো সেট করুন:
                    </p>

                    <div className="space-y-2 text-xs font-mono font-bold">
                      <div className={`p-2.5 rounded-xl border flex justify-between items-center ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                        <span className="text-slate-400">1. Server Address:</span>
                        <span className="text-[#2563EB] dark:text-blue-400 font-black select-all">deenora.app</span>
                      </div>
                      <div className={`p-2.5 rounded-xl border flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                        <span className="text-slate-400">2. URL:</span>
                        <span className="text-[#2563EB] dark:text-blue-400 font-black select-all text-[11px]">/ISAPI/Event/notification/httpHosts (or /iclock/cdata?SN=YOUR_SN)</span>
                      </div>
                      <div className={`p-2.5 rounded-xl border flex justify-between items-center ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                        <span className="text-slate-400">3. Port:</span>
                        <span className="text-[#2563EB] dark:text-blue-400 font-black">443 (HTTPS) or 80 (HTTP)</span>
                      </div>
                    </div>
                  </div>

                  {/* Registered Hikvision Devices List */}
                  <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200/80'}`}>
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <Cpu size={18} className="text-emerald-500" />
                        <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto">
                          রেজিস্টার্ড Hikvision ডিভাইসসমূহ
                        </h4>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                        {hikvisionDevices.length}টি ডিভাইস
                      </span>
                    </div>

                    {hikvisionDevices.length > 0 ? (
                      <div className="space-y-2.5">
                        {hikvisionDevices.map((dev, idx) => (
                          <div 
                            key={idx}
                            className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-xs'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <p className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto truncate">
                                    {dev.name || 'Hikvision Terminal'}
                                  </p>
                                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                                    SN: {dev.sn}
                                  </span>
                                </div>
                                <p className="text-[10px] text-slate-400 font-bold mt-0.5">
                                  ISAPI / HTTP Listening সংযোগ সক্রিয়
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => testBiometricConnection(dev.sn, 'hikvision')}
                                disabled={testingConn}
                                title="কানেকশন চেক"
                                className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 active:scale-95 transition-all border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700 hover:bg-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100 hover:bg-blue-100'}`}
                              >
                                <RefreshCw size={12} className={testingConn && testingSnTarget === dev.sn ? 'animate-spin' : ''} />
                                <span>চেক</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDeleteDeviceSn(dev.sn, 'hikvision')}
                                disabled={deletingDeviceSn === dev.sn}
                                title="ডিভাইস মুছুন"
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 transition-all"
                              >
                                {deletingDeviceSn === dev.sn ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className={`p-3.5 rounded-xl border text-xs font-bold leading-relaxed ${
                        isDark ? 'bg-slate-900 border-slate-800 text-slate-400' : 'bg-white border-slate-100 text-slate-600'
                      }`}>
                        এখনও কোনো Hikvision টার্মিনাল রেজিস্টার করা নেই। নিচের বক্সে টার্মিনালের Serial Number (SN) লিখে <b>"➕ ডিভাইস রেজিস্টার ও সেভ করুন"</b> বাটনে চাপ দিন।
                      </div>
                    )}
                  </div>

                  {/* Hikvision SN Registration & Connection Check */}
                  <div className={`p-4 sm:p-5 rounded-2xl border ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200/80'}`}>
                    <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 font-noto mb-1 flex items-center gap-2">
                      <Save size={15} className="text-[#2563EB] dark:text-blue-400" />
                      Hikvision সিরিয়াল নম্বর (SN) রেজিস্টার ও কানেকশন চেক
                    </h4>
                    <p className="text-[11px] text-slate-400 font-bold mb-3">
                      Hikvision টার্মিনালের সিরিয়াল নম্বর (Serial No / Device UUID) নিচে লিখুন:
                    </p>

                    <div className="space-y-2.5">
                      <input
                        type="text"
                        placeholder="Hikvision Serial Number (SN)"
                        value={hikSn}
                        onChange={(e) => setHikSn(e.target.value.toUpperCase())}
                        className={`w-full h-11 px-3.5 rounded-xl border text-xs font-mono font-black outline-none transition-all ${
                          isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-slate-900 focus:border-blue-500'
                        }`}
                      />

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveDeviceSn(hikSn, 'hikvision')}
                          disabled={savingDevice || !hikSn.trim()}
                          className="flex-1 min-w-[160px] h-11 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 shadow-sm"
                        >
                          {savingDevice ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                          <span>➕ ডিভাইস রেজিস্টার ও সেভ করুন</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => testBiometricConnection(hikSn, 'hikvision')}
                          disabled={testingConn || !hikSn.trim()}
                          className={`px-4 h-11 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 border ${
                            isDark ? 'bg-slate-900 text-blue-400 border-slate-700 hover:bg-slate-800' : 'bg-blue-50 text-[#2563EB] border-blue-100 hover:bg-blue-100'
                          }`}
                        >
                          {testingConn && testingSnTarget === hikSn.trim().toUpperCase() ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                          <span>🔍 কানেকশন চেক</span>
                        </button>
                      </div>
                    </div>

                    {hikTestResult && (
                      <div className={`mt-3.5 p-3.5 rounded-xl border text-xs font-bold animate-in fade-in duration-300 ${
                        hikTestResult.success 
                          ? 'bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800' 
                          : 'bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                      }`}>
                        {hikTestResult.success ? (
                          <div className="space-y-1.5">
                            <p className="font-black text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                              <CheckCircle2 size={16} />
                              Hikvision টার্মিনাল সক্রিয় ও রেজিস্টার্ড!
                            </p>
                            <p className="text-[11px] opacity-90">প্রতিষ্ঠান: {hikTestResult.institution || 'রেজিস্টার্ড'}</p>
                            <div className="grid grid-cols-2 gap-2 text-[10px] font-mono pt-1">
                              <div className="p-1.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-emerald-200/50">
                                বায়োমেট্রিক শিক্ষার্থী: <b>{hikTestResult.biometric_students_count || 0} জন</b>
                              </div>
                              <div className="p-1.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-emerald-200/50">
                                বায়োমেট্রিক শিক্ষক: <b>{hikTestResult.biometric_teachers_count || 0} জন</b>
                              </div>
                            </div>
                            <p className="text-[10px] opacity-80 pt-0.5 font-noto">{hikTestResult.recommendation}</p>
                          </div>
                        ) : (
                          <div className="flex items-start gap-2">
                            <AlertCircle size={16} className="text-rose-500 shrink-0 mt-0.5" />
                            <p className="leading-relaxed">✕ {hikTestResult.error || 'টার্মিনালটি এখনও সার্ভারে পাঞ্চ করেনি বা খুঁজে পাওয়া যায়নি।'}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className={`p-4 sm:p-5 border-t flex justify-end shrink-0 ${isDark ? 'bg-slate-800/50 border-slate-800' : 'bg-slate-50/80 border-slate-100'}`}>
              <button 
                onClick={() => setShowBiometricModal(false)}
                className={`w-full sm:w-auto px-6 h-11 font-black rounded-2xl border-2 active:scale-95 transition-all text-xs uppercase tracking-widest ${
                  isDark ? 'bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSuccessModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-md z-[120] flex items-center justify-center p-4 animate-in fade-in duration-300">
          <div className={`rounded-[3rem] shadow-2xl w-full max-w-sm overflow-hidden border-4 animate-in zoom-in-95 duration-500 p-10 text-center relative ${isDark ? 'bg-slate-900 border-slate-800 shadow-emerald-500/10' : 'bg-white border-white shadow-emerald-200/50'}`}>
            <div className="absolute top-0 left-0 w-full h-2 bg-emerald-500"></div>
            
            <div className="relative">
              <div className="w-24 h-24 bg-emerald-500/10 text-emerald-500 rounded-[2rem] flex items-center justify-center mx-auto mb-8 relative">
                <div className="absolute inset-0 bg-emerald-500/20 rounded-[2rem] animate-ping duration-1000"></div>
                <CheckCircle2 size={48} strokeWidth={3} className="relative z-10" />
              </div>
              
              <h2 className={`text-3xl font-black mb-3 tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {successTitle}
              </h2>
              
              <p className={`text-sm font-bold leading-relaxed px-4 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {successMessage}
              </p>
              
              <button 
                onClick={() => setShowSuccessModal(false)}
                className="mt-10 w-full h-16 bg-emerald-500 text-white font-black rounded-2xl shadow-lg shadow-emerald-500/30 active:scale-95 hover:scale-[1.02] transition-all text-sm uppercase tracking-[0.2em]"
              >
                {lang === 'bn' ? 'ঠিক আছে' : 'Awesome'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showConfirmModal && confirmData && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-md z-[120] flex items-center justify-center p-4 animate-in fade-in duration-300">
          <div className={`rounded-[3rem] shadow-2xl w-full max-w-sm overflow-hidden border-4 animate-in zoom-in-95 duration-500 p-10 text-center relative ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-white'}`}>
            <div className={`absolute top-0 left-0 w-full h-2 bg-${confirmData.color === 'emerald' ? 'emerald' : confirmData.color === 'amber' ? 'amber' : 'blue'}-500`}></div>
            
            <div className="relative">
              <div className={`w-24 h-24 rounded-[2rem] flex items-center justify-center mx-auto mb-8 relative ${
                confirmData.color === 'emerald' ? 'bg-emerald-500/10 text-emerald-600' : 
                confirmData.color === 'amber' ? 'bg-amber-500/10 text-amber-600' : 
                'bg-blue-500/10 text-blue-600'
              }`}>
                {confirmData.icon === 'sms' && <Send size={48} strokeWidth={3} />}
                {confirmData.icon === 'voice' && <MessageSquare size={48} strokeWidth={3} />}
                {confirmData.icon === 'alert' && <AlertTriangle size={48} strokeWidth={3} />}
              </div>
              
              <h2 className={`text-2xl font-black mb-3 tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {confirmData.title}
              </h2>
              
              <p className={`text-sm font-bold leading-relaxed px-2 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {confirmData.message}
              </p>
              
              <div className="mt-10 flex flex-col gap-3">
                <button 
                  onClick={confirmData.action}
                  className={`w-full h-16 text-white font-black rounded-2xl shadow-lg active:scale-95 hover:scale-[1.02] transition-all text-sm uppercase tracking-[0.2em] ${
                    confirmData.color === 'emerald' ? 'bg-emerald-500 shadow-emerald-500/30' : 
                    confirmData.color === 'amber' ? 'bg-amber-500 shadow-amber-500/30' : 
                    'bg-[#2563EB] shadow-blue-500/30'
                  }`}
                >
                  {lang === 'bn' ? 'হ্যাঁ, পাঠান' : 'Yes, Send'}
                </button>
                <button 
                  onClick={() => setShowConfirmModal(false)}
                  className={`w-full h-14 font-black rounded-2xl active:scale-95 transition-all text-sm uppercase tracking-widest ${isDark ? 'bg-slate-800 text-slate-400 border border-slate-700' : 'bg-slate-50 text-slate-400 border border-slate-100'}`}
                >
                  {lang === 'bn' ? 'না, বাতিল' : 'No, Cancel'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showErrorModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-md z-[120] flex items-center justify-center p-4 animate-in fade-in duration-300">
          <div className={`rounded-[3rem] shadow-2xl w-full max-w-sm overflow-hidden border-4 animate-in zoom-in-95 duration-500 p-10 text-center relative ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-white'}`}>
            <div className="absolute top-0 left-0 w-full h-2 bg-red-500"></div>
            
            <div className="relative">
              <div className="w-24 h-24 bg-red-500/10 text-red-500 rounded-[2rem] flex items-center justify-center mx-auto mb-8 relative">
                <AlertCircle size={48} strokeWidth={3} />
              </div>
              
              <h2 className={`text-2xl font-black mb-3 tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {errorTitle}
              </h2>
              
              <p className={`text-sm font-bold leading-relaxed px-4 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {errorDetails}
              </p>
              
              <button 
                onClick={() => setShowErrorModal(false)}
                className="mt-10 w-full h-16 bg-red-500 text-white font-black rounded-2xl shadow-lg shadow-red-500/30 active:scale-95 hover:scale-[1.02] transition-all text-sm uppercase tracking-[0.2em]"
              >
                {lang === 'bn' ? 'ঠিক আছে' : 'Understood'}
              </button>
            </div>
          </div>
        </div>
      )}
      <SmsTemplatePickerModal
        isOpen={showSmsTemplateDropdown}
        onClose={() => setShowSmsTemplateDropdown(false)}
        lang={lang}
        institutionName={madrasah?.name}
        customTemplates={smsTemplates}
        globalDbTemplates={globalSmsTemplates}
        selectedId={selectedSmsTemplateId}
        onSelect={handleSelectAttendanceSmsTemplate}
        defaultCategory="attendance"
        isDark={isDark}
      />

      <VoiceTemplatePickerModal
        isOpen={showVoiceTemplateDropdown}
        onClose={() => setShowVoiceTemplateDropdown(false)}
        voices={voiceTemplates}
        selectedVoiceId={selectedVoiceTemplateId}
        onSelect={(v) => {
          setSelectedVoiceTemplateId(v.id);
          setShowVoiceTemplateDropdown(false);
        }}
        lang={lang}
        isDark={isDark}
        onlyApproved
      />
    </div>
  );
};

export default Attendance;
