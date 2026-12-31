import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  Users,
  UserPlus,
  Search,
  Edit3,
  Trash2,
  Shield,
  ChevronLeft,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Smartphone,
  User,
  Briefcase,
  Lock,
  X,
  Save,
  Check,
  BookOpen,
  GraduationCap,
  Settings,
  MessageSquare,
  Calendar,
  ClipboardCheck,
  Layout,
  TrendingUp,
  UserCheck,
  Eye,
  EyeOff,
  ArrowLeft,
  CheckCircle,
  XCircle,
  Clock,
  Phone,
  History,
  DollarSign,
  Download,
  CalendarOff,
  AlertTriangle,
  Camera,
  ListOrdered,
  CreditCard,
  BedDouble,
  Utensils,
  QrCode,
  Globe,
  Library,
  Plus,
  Layers,
  Droplet,
  Mail,
  PhoneCall
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { SmartDatePicker } from '../components/common/SmartDatePicker';
import { CompactMonthPicker } from '../components/finance/CompactMonthPicker';
import {
  Teacher,
  TeacherPermissions,
  TeacherAttendanceSession,
  Language,
  Institution,
  Class,
} from "types";
import { t } from "translations";
import { supabase } from "supabase";
import { requestManager } from "services/RequestManager";
import { useOfflineStatus } from "hooks/useOffline";
import { CacheService } from "services/cacheService";
import { generateAttendanceReportPDF } from "../utils/pdfGenerator";
import { getEventsForDate, getTodayDateString, getTodayMonthString } from "../utils/calendarUtils";

import { sortMadrasahClasses } from "pages/Classes";

import { TeacherProfile } from '../components/TeacherProfile';
import { TeacherPayrollManager } from '../components/finance/TeacherPayrollManager';
import { isCoachingInstitution, formatMoney } from '../utils/coachingHelper';

interface TeacherManagementProps {
  lang: Language;
  madrasah: Institution | null;
  onBack: () => void;
  role?: string;
  profile?: any;
}

const initialPermissions: TeacherPermissions = {
  can_manage_students: false,
  can_manage_attendance: false,
  can_manage_exams: false,
  can_manage_accounting: false,
  can_send_sms: false,
  can_manage_classes: true,
  can_send_free_sms: false,
  can_use_voice_call: false,
  can_manage_settings: false,
  can_view_reports: false,
  can_manage_teachers: false,
  can_upload_student_photos: false,
  can_send_messages: false,
  can_manage_hostel: false,
  is_hostel_kitchen: false,
  can_manage_hifz: false,
  can_manage_library: false,
  can_manage_id_cards: false,
  can_manage_routine: false,
  can_use_qr_attendance: false,
  can_manage_homework: false,
  can_manage_website: false,
  can_view_accounting_only: false,
  can_view_students_only: false,
  can_view_results_only: false,
  allowed_classes: [],
  assigned_sessions: [],
};

const TEACHER_SESSION_PRESETS: TeacherAttendanceSession[] = [
  { id: 'morning', name: 'সকাল', start_time: '08:00' },
  { id: 'noon', name: 'দুপুর', start_time: '12:30' },
  { id: 'afternoon', name: 'বিকাল', start_time: '15:00' },
  { id: 'night', name: 'রাত', start_time: '19:30' },
];

const parseSafeConfig = (raw: any): Record<string, any> => {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? raw : {};
};

const normalizeTeacherSessionsList = (raw: any): TeacherAttendanceSession[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .filter((s: any) => s && typeof s.id === 'string' && typeof s.name === 'string' && s.id.trim() && s.name.trim())
    .map((s: any) => {
      const entry: TeacherAttendanceSession = { id: s.id.trim(), name: s.name.trim() };
      if (typeof s.start_time === 'string' && /^\d{2}:\d{2}$/.test(s.start_time.trim())) {
        entry.start_time = s.start_time.trim();
      }
      return entry;
    })
    .filter((s) => {
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
};

const normalizeTeacherAssignedMap = (raw: any): Record<string, string[]> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  const out: Record<string, string[]> = {};
  Object.keys(raw).forEach((tid) => {
    if (!tid || forbidden.has(tid)) return;
    if (Array.isArray(raw[tid])) {
      const clean = Array.from(
        new Set(raw[tid].filter((sid: any) => typeof sid === 'string' && sid.trim() && !forbidden.has(sid.trim())).map((sid: string) => sid.trim()))
      );
      if (clean.length > 0) out[tid] = clean;
    }
  });
  return out;
};

const TeacherManagement: React.FC<TeacherManagementProps> = ({
  lang,
  madrasah,
  onBack,
  role,
  profile,
}) => {
  const isTeacher = role === "teacher";
  const canManageTeachers =
    !isTeacher || profile?.permissions?.can_manage_teachers;

  if (!canManageTeachers) {
    return (
      <div className="flex flex-col items-center justify-center h-[60vh] text-center p-6">
        <AlertCircle size={60} className="text-red-500 mb-4" />
        <h2 className="text-xl font-black text-slate-800 mb-2">
          {lang === "bn" ? "আপনার অনুমতি নেই" : "Access Denied"}
        </h2>
        <p className="text-slate-500 mb-6">
          {lang === "bn"
            ? "আপনার এই মডিউলটি ব্যবহার করার অনুমতি নেই। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।"
            : "You do not have permission to access this module. Please contact your administrator."}
        </p>
        <button
          onClick={onBack}
          className="px-8 py-3 bg-slate-800 text-white rounded-full font-black"
        >
          {lang === "bn" ? "ফিরে যান" : "Go Back"}
        </button>
      </div>
    );
  }
  const isOnline = useOfflineStatus();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const sortedTeachers = React.useMemo(() => {
    return [...teachers].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  }, [teachers]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [deleteModal, setDeleteModal] = useState<{
    show: boolean;
    teacherId: string | null;
  }>({ show: false, teacherId: null });
  const [selectedTeacher, setSelectedTeacher] = useState<Teacher | null>(null);
  const [viewProfile, setViewProfile] = useState<Teacher | null>(null);
  const [showPassword, setShowPassword] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Form states
  const isCoaching = isCoachingInstitution(madrasah);
  const [formData, setFormData] = useState({
    teacher_id_number: "",
    biometric_id: "",
    name: "",
    phone: "",
    pin: "",
    designation: "",
    qualification: "",
    basic_salary: "",
    salary_type: "monthly" as "monthly" | "per_class",
    per_class_rate: "",
    address: "",
    join_date: getTodayDateString(),
    leave_date: "",
    sort_order: 0,
    father_name: "",
    mother_name: "",
    date_of_birth: "",
    blood_group: "",
    nid_number: "",
    gender: "",
    email: "",
    emergency_phone: "",
    is_active: true,
  });

  const [pendingPhotoBase64, setPendingPhotoBase64] = useState<string | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string>("");

  const [permissions, setPermissions] =
    useState<Partial<TeacherPermissions>>(initialPermissions);

  const compressTeacherPhotoToDataUrl = (file: File, maxSize = 450): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          if (width > height) {
            if (width > maxSize) {
              height = Math.round((height * maxSize) / width);
              width = maxSize;
            }
          } else if (height > maxSize) {
            width = Math.round((width * maxSize) / height);
            height = maxSize;
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return reject(new Error('Could not get 2D context'));
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/webp', 0.65));
        };
        img.onerror = (err) => reject(err);
      };
      reader.onerror = (err) => reject(err);
    });
  };

  const handleModalPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressTeacherPhotoToDataUrl(file);
      setPendingPhotoBase64(dataUrl);
      setPhotoPreviewUrl(dataUrl);
    } catch (err) {
      console.error('Failed to process teacher photo:', err);
      setError(lang === 'bn' ? 'ছবি প্রসেস করতে সমস্যা হয়েছে।' : 'Failed to process selected photo.');
    } finally {
      e.target.value = '';
    }
  };

  const uploadTeacherPhotoViaApi = async (teacherId: string, imageBase64: string) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Session expired');
    const res = await fetch('/api/teachers/update-photo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify({
        id: teacherId,
        imageBase64,
        contentType: 'image/webp'
      })
    });
    const resData = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(resData.error || 'Failed to upload teacher photo');
    }
    return resData.photo_url as string;
  };

  const formatSalaryMonth = (monthStr: string) => {
    if (!monthStr) return "";
    const [year, month] = monthStr.split('-');
    const monthIndex = parseInt(month) - 1;
    
    const bnMonths = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];
    const enMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    
    const monthName = lang === 'bn' ? bnMonths[monthIndex] : enMonths[monthIndex];
    return `${monthName} ${year}`;
  };
  const [activeTab, setActiveTab] = useState<'teachers' | 'salary' | 'attendance'>('teachers');
  const [attendanceSubTab, setAttendanceSubTab] = useState<'take' | 'report'>('take');
  const [salaryMonth, setSalaryMonth] = useState(() => getTodayMonthString());
  const [attendanceMonth, setAttendanceMonth] = useState(() => getTodayMonthString());
  const [reportType, setReportType] = useState<'daily' | 'monthly' | 'yearly'>('monthly');
  const [reportYear, setReportYear] = useState(() => new Date().getFullYear().toString());
  const [reportDate, setReportDate] = useState(() => getTodayDateString());
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [reportData, setReportData] = useState<Record<string, Record<string, string>>>({});
  const [attendanceDate, setAttendanceDate] = useState(() => getTodayDateString());
  const [isHoliday, setIsHoliday] = useState(false);
  const [dayEvents, setDayEvents] = useState<any[]>([]);
  const [teacherAttendance, setTeacherAttendance] = useState<Record<string, any>>({});
  const [teacherArrivalTime, setTeacherArrivalTime] = useState<Record<string, string>>({});
  const [savingAttendance, setSavingAttendance] = useState(false);

  // Dedicated Teacher Attendance Time & Late Grace Settings
  const initialAttSettings = madrasah?.config_json?.attendance_settings || {};
  const [teacherStartTime, setTeacherStartTime] = useState<string>(
    initialAttSettings.teacher_start_time || initialAttSettings.start_time || '08:00'
  );
  const [teacherEndTime, setTeacherEndTime] = useState<string>(
    initialAttSettings.teacher_end_time || initialAttSettings.end_time || '14:00'
  );
  const [teacherLateGraceMinutes, setTeacherLateGraceMinutes] = useState<number>(
    Number(initialAttSettings.teacher_late_grace_minutes ?? initialAttSettings.late_grace_minutes ?? 10)
  );
  const [showAttendanceSettingsModal, setShowAttendanceSettingsModal] = useState(false);
  const [draftTeacherStartTime, setDraftTeacherStartTime] = useState<string>(
    initialAttSettings.teacher_start_time || initialAttSettings.start_time || '08:00'
  );
  const [draftTeacherEndTime, setDraftTeacherEndTime] = useState<string>(
    initialAttSettings.teacher_end_time || initialAttSettings.end_time || '14:00'
  );
  const [draftTeacherLateGrace, setDraftTeacherLateGrace] = useState<string>(
    String(Number(initialAttSettings.teacher_late_grace_minutes ?? initialAttSettings.late_grace_minutes ?? 10))
  );
  const [savingAttendanceSettings, setSavingAttendanceSettings] = useState(false);
  const [attendanceSettingsError, setAttendanceSettingsError] = useState<string | null>(null);
  const [attendanceSettingsToast, setAttendanceSettingsToast] = useState<string | null>(null);

  // Multi-Session Teacher Attendance state (integrated inside Time & Late Settings modal)
  const initialParsedConfig = parseSafeConfig(madrasah?.config_json);
  const initialSessions = normalizeTeacherSessionsList(initialParsedConfig.teacher_attendance_sessions);
  const [teacherSessions, setTeacherSessions] = useState<TeacherAttendanceSession[]>(initialSessions);
  const [teacherMultiSessionEnabled, setTeacherMultiSessionEnabled] = useState<boolean>(
    Boolean(initialParsedConfig.teacher_multi_session_enabled && initialSessions.length > 0)
  );
  const [teacherAssignedSessions, setTeacherAssignedSessions] = useState<Record<string, string[]>>(
    () => normalizeTeacherAssignedMap(initialParsedConfig.teacher_assigned_sessions)
  );
  const [activeTeacherSession, setActiveTeacherSession] = useState<string>(initialSessions[0]?.id || '');
  const [allSessionsForDate, setAllSessionsForDate] = useState<Record<string, Record<string, any>>>({});
  const [sessionReportData, setSessionReportData] = useState<Record<string, Record<string, Record<string, any>>>>({});
  const [draftMultiSessionEnabled, setDraftMultiSessionEnabled] = useState(false);
  const [draftSessions, setDraftSessions] = useState<TeacherAttendanceSession[]>([]);
  const [draftAssignedSessions, setDraftAssignedSessions] = useState<Record<string, string[]>>({});
  const [newCustomSessionName, setNewCustomSessionName] = useState('');

  const [paidSalaries, setPaidSalaries] = useState<Record<string, number>>({});
  const [paymentHistory, setPaymentHistory] = useState<Record<string, any[]>>({});
  const [payingId, setPayingId] = useState<string | null>(null);
  const [paymentModal, setPaymentModal] = useState<{show: boolean, teacher: Teacher | null, amount: string}>({show: false, teacher: null, amount: ""});

  useEffect(() => {
    const settings = madrasah?.config_json?.attendance_settings || {};
    setTeacherStartTime(settings.teacher_start_time || settings.start_time || '08:00');
    setTeacherEndTime(settings.teacher_end_time || settings.end_time || '14:00');
    setTeacherLateGraceMinutes(Number(settings.teacher_late_grace_minutes ?? settings.late_grace_minutes ?? 10));
  }, [
    madrasah?.id,
    madrasah?.config_json?.attendance_settings?.teacher_start_time,
    madrasah?.config_json?.attendance_settings?.teacher_end_time,
    madrasah?.config_json?.attendance_settings?.teacher_late_grace_minutes,
    madrasah?.config_json?.attendance_settings?.start_time,
    madrasah?.config_json?.attendance_settings?.end_time,
    madrasah?.config_json?.attendance_settings?.late_grace_minutes,
  ]);

  useEffect(() => {
    if (!madrasah?.id) return;
    let active = true;
    (async () => {
      try {
        const { data } = await supabase
          .from('institutions')
          .select('config_json')
          .eq('id', madrasah.id)
          .single();
        if (!active || !data?.config_json) return;
        const cfg = parseSafeConfig(data.config_json);
        if (cfg.attendance_settings) {
          const s = cfg.attendance_settings;
          setTeacherStartTime(s.teacher_start_time || s.start_time || '08:00');
          setTeacherEndTime(s.teacher_end_time || s.end_time || '14:00');
          setTeacherLateGraceMinutes(Number(s.teacher_late_grace_minutes ?? s.late_grace_minutes ?? 10));
        }
        const loadedSessions = normalizeTeacherSessionsList(cfg.teacher_attendance_sessions);
        setTeacherSessions(loadedSessions);
        setTeacherMultiSessionEnabled(Boolean(cfg.teacher_multi_session_enabled && loadedSessions.length > 0));
        setTeacherAssignedSessions(normalizeTeacherAssignedMap(cfg.teacher_assigned_sessions));
        setActiveTeacherSession((prev) =>
          loadedSessions.some((s) => s.id === prev) ? prev : (loadedSessions[0]?.id || '')
        );
      } catch {
        // fallback to prop settings
      }
    })();
    return () => {
      active = false;
    };
  }, [madrasah?.id]);

  useEffect(() => {
    fetchTeachers();
    fetchClasses();
  }, [madrasah?.id]);

  const [salaryMonthAttendance, setSalaryMonthAttendance] = useState<Record<string, Record<string, string>>>({});

  useEffect(() => {
    if (activeTab === 'salary' && madrasah?.id) {
       fetchPaidSalaries();
       fetchSalaryMonthAttendance();
    }
    if (activeTab === 'attendance' && attendanceSubTab === 'take' && madrasah?.id) {
       fetchDayEvents();
    }
    if (activeTab === 'attendance' && attendanceSubTab === 'report' && madrasah?.id) {
       fetchAttendanceReport();
    }
  }, [salaryMonth, attendanceDate, attendanceMonth, activeTab, attendanceSubTab, reportType, reportYear, reportDate, madrasah?.id]);

  useEffect(() => {
    if (activeTab === 'attendance' && attendanceSubTab === 'take' && madrasah?.id) {
       fetchTeacherAttendance(isHoliday);
    }
  }, [isHoliday, attendanceDate, activeTab, attendanceSubTab, madrasah?.id, teacherMultiSessionEnabled, activeTeacherSession]);

  const fetchSalaryMonthAttendance = async () => {
    try {
      const res = await fetch(`/api/teachers/attendance-report?institute_id=${madrasah!.id}&month=${salaryMonth}`);
      const data = await res.json();
      if (data.report) setSalaryMonthAttendance(data.report);
      else setSalaryMonthAttendance({});
    } catch(err) {}
  };

  const fetchAttendanceReport = async () => {
    let filter = '';
    if (reportType === 'daily') {
      filter = reportDate;
    } else if (reportType === 'monthly') {
      filter = attendanceMonth;
    } else {
      filter = reportYear;
    }
    try {
      const res = await fetch(`/api/teachers/attendance-report?institute_id=${madrasah!.id}&month=${filter}`);
      const data = await res.json();
      if (data.report) {
        setReportData(data.report);
      } else {
        setReportData({});
      }
      if (data.session_report && typeof data.session_report === 'object') {
        setSessionReportData(data.session_report);
      } else {
        setSessionReportData({});
      }
      if (Array.isArray(data.configured_sessions) && data.configured_sessions.length > 0) {
        const cleanSessions = normalizeTeacherSessionsList(data.configured_sessions);
        if (cleanSessions.length > 0) setTeacherSessions(cleanSessions);
      }
      if (data.teacher_assigned_sessions && typeof data.teacher_assigned_sessions === 'object') {
        setTeacherAssignedSessions(normalizeTeacherAssignedMap(data.teacher_assigned_sessions));
      }
    } catch(err) {
      console.error("Error fetching attendance report:", err);
    }
  };

  const isTeacherActiveForReportPeriod = React.useCallback((teacher: Teacher) => {
    // 1. Check join date
    if (teacher.join_date) {
      const [joinYear, joinMonth] = teacher.join_date.split('-').map(Number);
      if (reportType === 'daily' && reportDate) {
        if (reportDate < teacher.join_date) return false;
      } else if (reportType === 'monthly' && attendanceMonth) {
        const [filterYear, filterMonth] = attendanceMonth.split('-').map(Number);
        const isJoined = (filterYear > joinYear) || (filterYear === joinYear && filterMonth >= joinMonth);
        if (!isJoined) return false;
      } else if (reportType === 'yearly' && reportYear) {
        const filterYear = parseInt(reportYear, 10);
        if (filterYear < joinYear) return false;
      }
    }

    // 2. Check leave date (বিদায় তারিখ)
    if (teacher.leave_date) {
      const [leaveYear, leaveMonth] = teacher.leave_date.split('-').map(Number);
      if (reportType === 'daily' && reportDate) {
        if (reportDate > teacher.leave_date) return false;
      } else if (reportType === 'monthly' && attendanceMonth) {
        const [filterYear, filterMonth] = attendanceMonth.split('-').map(Number);
        const isLeft = (filterYear > leaveYear) || (filterYear === leaveYear && filterMonth > leaveMonth);
        if (isLeft) return false;
      } else if (reportType === 'yearly' && reportYear) {
        const filterYear = parseInt(reportYear, 10);
        if (filterYear > leaveYear) return false;
      }
    }

    return true;
  }, [reportType, reportDate, attendanceMonth, reportYear]);

  const activeReportTeachers = React.useMemo(() => {
    return sortedTeachers.filter(isTeacherActiveForReportPeriod);
  }, [sortedTeachers, isTeacherActiveForReportPeriod]);

  const getTeacherAssignedList = React.useCallback(
    (teacher: Teacher): string[] => {
      if (Object.prototype.hasOwnProperty.call(teacherAssignedSessions, teacher.id)) {
        return teacherAssignedSessions[teacher.id] || [];
      }
      const permAssigned = (teacher.permissions as any)?.assigned_sessions;
      return Array.isArray(permAssigned) ? permAssigned : [];
    },
    [teacherAssignedSessions]
  );

  const isTeacherAssignedToSession = React.useCallback(
    (teacher: Teacher, sessionId: string) => {
      if (!sessionId) return true;
      const assigned = getTeacherAssignedList(teacher);
      if (assigned.length === 0) return true;
      return assigned.includes(sessionId);
    },
    [getTeacherAssignedList]
  );

  const getTeacherDutyBadgeText = React.useCallback(
    (teacher: Teacher): string | null => {
      if (!teacherMultiSessionEnabled || teacherSessions.length === 0) return null;
      const assigned = getTeacherAssignedList(teacher);
      if (assigned.length === 0) {
        return lang === 'bn' ? 'ফুল-টাইম' : 'Full-time';
      }
      const labels = assigned
        .map((sid) => teacherSessions.find((s) => s.id === sid)?.name)
        .filter(Boolean);
      if (labels.length === 0) {
        return lang === 'bn' ? 'ফুল-টাইম' : 'Full-time';
      }
      return labels.join(' • ');
    },
    [teacherMultiSessionEnabled, teacherSessions, getTeacherAssignedList, lang]
  );

  const togglePresetSession = (preset: TeacherAttendanceSession) => {
    setDraftSessions((prev) => {
      const exists = prev.some((s) => s.id === preset.id);
      if (exists) {
        setDraftAssignedSessions((assignedPrev) => {
          const nextMap: Record<string, string[]> = {};
          Object.entries(assignedPrev).forEach(([tid, list]) => {
            const filtered = list.filter((sid) => sid !== preset.id);
            if (filtered.length > 0) nextMap[tid] = filtered;
          });
          return nextMap;
        });
        return prev.filter((s) => s.id !== preset.id);
      }
      return [...prev, { ...preset }];
    });
  };

  const handleAddCustomSession = () => {
    const cleanName = newCustomSessionName.trim();
    if (!cleanName) return;
    if (draftSessions.some((s) => s.name === cleanName)) {
      setAttendanceSettingsError(lang === 'bn' ? 'এই নামের সেশন ইতিমধ্যে যোগ করা আছে।' : 'A session with this name already exists.');
      return;
    }
    const slugBase = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const id = slugBase && !draftSessions.some((s) => s.id === slugBase)
      ? slugBase
      : `session_${Date.now().toString(36)}`;
    setDraftSessions((prev) => [...prev, { id, name: cleanName, start_time: draftTeacherStartTime || '08:00' }]);
    setNewCustomSessionName('');
    setAttendanceSettingsError(null);
  };

  const handleRemoveSession = (sessionId: string) => {
    setDraftSessions((prev) => prev.filter((s) => s.id !== sessionId));
    setDraftAssignedSessions((prev) => {
      const nextMap: Record<string, string[]> = {};
      Object.entries(prev).forEach(([tid, list]) => {
        const filtered = list.filter((sid) => sid !== sessionId);
        if (filtered.length > 0) nextMap[tid] = filtered;
      });
      return nextMap;
    });
  };

  const handleDraftSessionStartTimeChange = (sessionId: string, timeVal: string) => {
    setDraftSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, start_time: timeVal } : s))
    );
  };

  const setDraftTeacherFullTime = (teacherId: string) => {
    setDraftAssignedSessions((prev) => {
      const next = { ...prev };
      delete next[teacherId];
      return next;
    });
  };

  const toggleDraftTeacherSession = (teacherId: string, sessionId: string) => {
    setDraftAssignedSessions((prev) => {
      const current = Array.isArray(prev[teacherId]) ? prev[teacherId] : [];
      const exists = current.includes(sessionId);
      const updated = exists ? current.filter((sid) => sid !== sessionId) : [...current, sessionId];
      const next = { ...prev };
      if (updated.length === 0) {
        delete next[teacherId];
      } else {
        next[teacherId] = updated;
      }
      return next;
    });
  };

  const fetchTeacherAttendance = async (forceHoliday?: boolean) => {
    try {
      const sessionParam =
        teacherMultiSessionEnabled && activeTeacherSession
          ? `&session=${encodeURIComponent(activeTeacherSession)}`
          : '';
      const res = await fetch(
        `/api/teachers/attendance?institute_id=${madrasah!.id}&date=${attendanceDate}${sessionParam}`
      );
      const data = await res.json();
      if (data.all_sessions_for_date && typeof data.all_sessions_for_date === 'object') {
        setAllSessionsForDate(data.all_sessions_for_date);
      } else {
        setAllSessionsForDate({});
      }
      if (data.teacher_assigned_sessions && typeof data.teacher_assigned_sessions === 'object') {
        setTeacherAssignedSessions(normalizeTeacherAssignedMap(data.teacher_assigned_sessions));
      }
      if (data.attendance && Object.keys(data.attendance).length > 0) {
        setTeacherAttendance(data.attendance);
        // Sync arrival times
        const initialArrival: Record<string, string> = {};
        Object.entries(data.attendance).forEach(([tid, val]) => {
           if (typeof val === 'object' && val !== null && (val as any).arrival_time) {
             initialArrival[tid] = (val as any).arrival_time;
           }
        });
        setTeacherArrivalTime(initialArrival);
      } else {
        const initial: Record<string, string> = {};
        sortedTeachers.forEach(t => {
          if (t.leave_date && attendanceDate > t.leave_date) return;
          if (teacherMultiSessionEnabled && activeTeacherSession && !isTeacherAssignedToSession(t, activeTeacherSession)) {
            return;
          }
          initial[t.id] = forceHoliday ? 'holiday' : 'present';
        });
        setTeacherAttendance(initial);
        setTeacherArrivalTime({});
      }
    } catch(err) {
      console.error("Error fetching teacher attendance:", err);
    }
  };

  const fetchDayEvents = async () => {
    if (!madrasah) return;
    try {
      const { data: customEvents, error } = await supabase
        .from('calendar_events')
        .select('*')
        .eq('institution_id', madrasah.id)
        .or(`event_date.eq.${attendanceDate},and(event_date.lte.${attendanceDate},end_date.gte.${attendanceDate})`);
      
      if (error) throw error;

      let events = getEventsForDate(new Date(attendanceDate), customEvents || []);
      
      const weeklyHolidays = madrasah.config_json?.weekly_holidays || [5];
      const dayIndex = new Date(attendanceDate).getDay();
      const isWeeklyHoliday = weeklyHolidays.includes(dayIndex);
      
      if (isWeeklyHoliday) {
        const dayNamesBn = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
        const dayNamesEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        
        events.push({
          title: lang === 'bn' ? `সাপ্তাহিক ছুটি (${dayNamesBn[dayIndex]})` : `Weekly Holiday (${dayNamesEn[dayIndex]})`,
          type: 'holiday',
          id: 'weekly-holiday',
        } as any);
      }
      
      setDayEvents(events);
      
      const hasHoliday = events.some(e => {
        const type = e.event_type || e.type;
        return ['holiday', 'closed', 'islamic'].includes(type);
      });
      setIsHoliday(hasHoliday);
    } catch (e) {
      console.error('Error fetching day events:', e);
    }
  };

  const activeSessionStartTime = React.useMemo(() => {
    if (teacherMultiSessionEnabled && activeTeacherSession) {
      const found = teacherSessions.find((s) => s.id === activeTeacherSession);
      if (found?.start_time && /^\d{2}:\d{2}$/.test(found.start_time)) {
        return found.start_time;
      }
    }
    return teacherStartTime || '08:00';
  }, [teacherMultiSessionEnabled, activeTeacherSession, teacherSessions, teacherStartTime]);

  const computeLateDiff = (arrTime: string | null | undefined, startTimeOverride?: string) => {
    const sTime = startTimeOverride || activeSessionStartTime || '08:00';
    if (!arrTime || !sTime) return 0;
    const [sh, sm] = sTime.split(':').map(Number);
    const [lh, lm] = arrTime.split(':').map(Number);
    if ([sh, sm, lh, lm].some((n) => Number.isNaN(n))) return 0;
    return (lh * 60 + lm) - (sh * 60 + sm);
  };

  const computeLateMins = (
    arrTime: string | null | undefined,
    startTimeOverride?: string,
    graceOverride?: number
  ) => {
    const diff = computeLateDiff(arrTime, startTimeOverride);
    const grace = graceOverride ?? teacherLateGraceMinutes;
    return diff > grace ? diff : 0;
  };

  const formatTeacherPunchTime = (timeStr?: string | null): string => {
    if (!timeStr) return '';
    const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
    if (!match) return String(timeStr);
    let hours = parseInt(match[1], 10);
    const mins = match[2];
    const suffix = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${String(hours).padStart(2, '0')}:${mins} ${suffix}`;
  };

  const formatTeacherDuration = (arrTime?: string | null, depTime?: string | null): string => {
    if (!arrTime || !depTime) return '';
    const a = String(arrTime).trim().match(/^(\d{1,2}):(\d{2})/);
    const d = String(depTime).trim().match(/^(\d{1,2}):(\d{2})/);
    if (!a || !d) return '';
    const diffMins = (parseInt(d[1], 10) * 60 + parseInt(d[2], 10)) - (parseInt(a[1], 10) * 60 + parseInt(a[2], 10));
    if (diffMins <= 0) return '';
    const hrs = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    if (lang === 'bn') {
      return hrs > 0 ? (mins > 0 ? `${hrs} ঘণ্টা ${mins} মি.` : `${hrs} ঘণ্টা`) : `${mins} মি.`;
    }
    return hrs > 0 ? (mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`) : `${mins}m`;
  };

  const handleTeacherArrivalTimeChange = (teacherId: string, newArrTime: string) => {
    setTeacherArrivalTime((prev) => ({ ...prev, [teacherId]: newArrTime }));
    if (!newArrTime) return;
    const diff = computeLateDiff(newArrTime);
    if (diff > teacherLateGraceMinutes) {
      setTeacherAttendance((prev) => {
        const existingDep = typeof prev[teacherId] === 'object' && prev[teacherId] !== null ? prev[teacherId].departure_time : undefined;
        return {
          ...prev,
          [teacherId]: {
            status: 'late',
            arrival_time: newArrTime,
            late_minutes: diff,
            ...(existingDep ? { departure_time: existingDep } : {}),
          },
        };
      });
    } else {
      setTeacherAttendance((prev) => {
        const existingDep = typeof prev[teacherId] === 'object' && prev[teacherId] !== null ? prev[teacherId].departure_time : undefined;
        return {
          ...prev,
          [teacherId]: {
            status: 'present',
            arrival_time: newArrTime,
            late_minutes: 0,
            ...(existingDep ? { departure_time: existingDep } : {}),
          },
        };
      });
    }
  };

  const openAttendanceSettingsModal = () => {
    setDraftTeacherStartTime(teacherStartTime);
    setDraftTeacherEndTime(teacherEndTime);
    setDraftTeacherLateGrace(String(teacherLateGraceMinutes));
    setDraftMultiSessionEnabled(teacherMultiSessionEnabled);
    setDraftSessions(
      teacherSessions.length > 0
        ? teacherSessions.map((s) => ({ ...s }))
        : [
            { id: 'morning', name: 'সকাল', start_time: '08:00' },
            { id: 'afternoon', name: 'বিকাল', start_time: '15:00' },
          ]
    );
    const seedAssigned: Record<string, string[]> = {};
    sortedTeachers.forEach((t) => {
      const list = getTeacherAssignedList(t);
      if (list.length > 0) seedAssigned[t.id] = [...list];
    });
    setDraftAssignedSessions(seedAssigned);
    setNewCustomSessionName('');
    setAttendanceSettingsError(null);
    setShowAttendanceSettingsModal(true);
  };

  const handleSaveTeacherAttendanceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!madrasah?.id) return;

    const cleanStartTime = (draftTeacherStartTime || '').trim();
    const cleanEndTime = (draftTeacherEndTime || '').trim();
    const parsedGrace = Number(draftTeacherLateGrace);

    if (!/^\d{2}:\d{2}$/.test(cleanStartTime)) {
      setAttendanceSettingsError(
        lang === 'bn' ? 'সঠিক শুরুর সময় নির্বাচন করুন।' : 'Please enter a valid start time.'
      );
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(cleanEndTime)) {
      setAttendanceSettingsError(
        lang === 'bn' ? 'সঠিক ছুটির সময় নির্বাচন করুন।' : 'Please enter a valid end time.'
      );
      return;
    }
    if (Number.isNaN(parsedGrace) || parsedGrace < 0 || parsedGrace > 180) {
      setAttendanceSettingsError(
        lang === 'bn'
          ? 'লেট গ্রেস সময় ০ থেকে ১৮০ মিনিটের মধ্যে হতে হবে।'
          : 'Late grace minutes must be between 0 and 180.'
      );
      return;
    }
    if (draftMultiSessionEnabled && draftSessions.length === 0) {
      setAttendanceSettingsError(
        lang === 'bn'
          ? 'একাধিক সেশন চালু করতে অন্তত ১টি সেশন যোগ করুন।'
          : 'Add at least 1 session to enable multi-session mode.'
      );
      return;
    }

    const cleanGraceMinutes = Math.floor(parsedGrace);
    const cleanSessions = normalizeTeacherSessionsList(draftSessions);
    const validSessionIds = new Set(cleanSessions.map((s) => s.id));
    const cleanAssignedMap: Record<string, string[]> = {};
    Object.entries(draftAssignedSessions).forEach(([tid, list]) => {
      const filtered = (Array.isArray(list) ? list : []).filter((sid) => validSessionIds.has(sid));
      if (filtered.length > 0) {
        cleanAssignedMap[tid] = Array.from(new Set(filtered));
      }
    });
    const nextMultiEnabled = Boolean(draftMultiSessionEnabled && cleanSessions.length > 0);

    setSavingAttendanceSettings(true);
    setAttendanceSettingsError(null);

    try {
      const { data: instRow, error: fetchErr } = await supabase
        .from('institutions')
        .select('config_json')
        .eq('id', madrasah.id)
        .single();

      if (fetchErr) throw fetchErr;

      const existingConfig = parseSafeConfig(instRow?.config_json || madrasah.config_json);
      const existingAttSettings =
        existingConfig.attendance_settings && typeof existingConfig.attendance_settings === 'object'
          ? existingConfig.attendance_settings
          : {};

      const updatedAttendanceSettings = {
        ...existingAttSettings,
        teacher_start_time: cleanStartTime,
        teacher_end_time: cleanEndTime,
        teacher_late_grace_minutes: cleanGraceMinutes,
      };

      const nextActiveSessionId = cleanSessions.some((s) => s.id === activeTeacherSession)
        ? activeTeacherSession
        : (cleanSessions[0]?.id || '');
      const nextActiveStartTime =
        (nextMultiEnabled && cleanSessions.find((s) => s.id === nextActiveSessionId)?.start_time) ||
        cleanStartTime;

      // Recalculate any teacher entries with arrival_time on attendanceDate
      const recalcEntry = (rawVal: any, fallbackArrTime?: string, startOverride?: string) => {
        const status = typeof rawVal === 'string' ? rawVal : rawVal?.status;
        const arrTime = fallbackArrTime || (typeof rawVal === 'object' && rawVal !== null ? rawVal.arrival_time : '');
        if (!arrTime || (status !== 'late' && status !== 'present')) {
          return rawVal;
        }
        const diff = computeLateDiff(arrTime, startOverride || cleanStartTime);
        if (diff > cleanGraceMinutes) {
          return {
            status: 'late',
            arrival_time: arrTime,
            late_minutes: diff,
          };
        }
        return {
          status: 'present',
          arrival_time: arrTime,
          late_minutes: 0,
        };
      };

      const existingTeacherAttAll =
        existingConfig.teacher_attendance && typeof existingConfig.teacher_attendance === 'object'
          ? { ...existingConfig.teacher_attendance }
          : null;

      if (existingTeacherAttAll && existingTeacherAttAll[attendanceDate]) {
        const dayRecord = { ...existingTeacherAttAll[attendanceDate] };
        let dayChanged = false;
        Object.keys(dayRecord).forEach((tid) => {
          const prevVal = dayRecord[tid];
          const nextVal = recalcEntry(prevVal, teacherArrivalTime[tid], cleanStartTime);
          if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
            dayRecord[tid] = nextVal;
            dayChanged = true;
          }
        });
        if (dayChanged) {
          existingTeacherAttAll[attendanceDate] = dayRecord;
        }
      }

      const updatedConfig: Record<string, any> = {
        ...existingConfig,
        attendance_settings: updatedAttendanceSettings,
        teacher_multi_session_enabled: nextMultiEnabled,
        teacher_attendance_sessions: cleanSessions,
        teacher_assigned_sessions: cleanAssignedMap,
        ...(existingTeacherAttAll ? { teacher_attendance: existingTeacherAttAll } : {}),
      };

      const { error: updateErr } = await supabase
        .from('institutions')
        .update({ config_json: updatedConfig })
        .eq('id', madrasah.id);

      if (updateErr) throw updateErr;

      // Update local state immediately
      setTeacherStartTime(cleanStartTime);
      setTeacherEndTime(cleanEndTime);
      setTeacherLateGraceMinutes(cleanGraceMinutes);
      setTeacherSessions(cleanSessions);
      setTeacherMultiSessionEnabled(nextMultiEnabled);
      setTeacherAssignedSessions(cleanAssignedMap);
      setActiveTeacherSession(nextActiveSessionId);

      setTeacherAttendance((prev) => {
        const next: Record<string, any> = { ...prev };
        Object.keys(next).forEach((tid) => {
          const arrTime = teacherArrivalTime[tid] || (typeof next[tid] === 'object' ? next[tid]?.arrival_time : '');
          if (arrTime) {
            next[tid] = recalcEntry(next[tid], arrTime, nextActiveStartTime);
          }
        });
        return next;
      });

      if (attendanceSubTab === 'report') {
        fetchAttendanceReport();
      }

      setShowAttendanceSettingsModal(false);
      setAttendanceSettingsToast(
        lang === 'bn'
          ? 'শিক্ষক হাজিরা সময়, সেশন ও ডিউটি সেটিংস সংরক্ষণ করা হয়েছে'
          : 'Teacher attendance, session & shift settings saved successfully'
      );
      window.setTimeout(() => setAttendanceSettingsToast(null), 3500);
    } catch (err: any) {
      console.error('Error saving teacher attendance settings:', err);
      setAttendanceSettingsError(
        lang === 'bn'
          ? 'সেটিংস সংরক্ষণ করতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'
          : 'Failed to save settings. Please try again.'
      );
    } finally {
      setSavingAttendanceSettings(false);
    }
  };

  const saveTeacherAttendance = async () => {
    if (!madrasah?.id) return;
    setSavingAttendance(true);

    const finalAttendance: Record<string, any> = {};
    const recalculatedLocal: Record<string, any> = { ...teacherAttendance };

    const isMultiMode = teacherMultiSessionEnabled && Boolean(activeTeacherSession);

    sortedTeachers.forEach(t => {
      // Exclude teachers who have already left on or before attendanceDate
      if (t.leave_date && attendanceDate > t.leave_date) {
        return;
      }
      // In multi-session mode, strictly save teachers assigned to this session (or full-time)
      if (isMultiMode && !isTeacherAssignedToSession(t, activeTeacherSession)) {
        return;
      }
      let val = teacherAttendance[t.id];
      if (!val) val = isHoliday ? 'holiday' : 'present';

      const status = typeof val === 'string' ? val : val.status;
      const arrTime = teacherArrivalTime[t.id] || (typeof val === 'object' && val !== null ? val.arrival_time : '');
      const depTime = typeof val === 'object' && val !== null ? val.departure_time : '';

      if (arrTime && (status === 'late' || status === 'present')) {
        const diff = computeLateDiff(arrTime);
        if (diff > teacherLateGraceMinutes) {
          finalAttendance[t.id] = {
            status: 'late',
            arrival_time: arrTime,
            late_minutes: diff,
            ...(depTime ? { departure_time: depTime } : {}),
          };
        } else {
          finalAttendance[t.id] = {
            status: 'present',
            arrival_time: arrTime,
            late_minutes: 0,
            ...(depTime ? { departure_time: depTime } : {}),
          };
        }
        recalculatedLocal[t.id] = finalAttendance[t.id];
      } else if (status === 'late') {
        finalAttendance[t.id] = {
          status: 'late',
          arrival_time: arrTime || undefined,
          late_minutes: computeLateMins(arrTime),
          ...(depTime ? { departure_time: depTime } : {}),
        };
      } else if (depTime && (status === 'present' || status === 'half_day')) {
        finalAttendance[t.id] = {
          status,
          ...(arrTime ? { arrival_time: arrTime } : {}),
          departure_time: depTime,
        };
      } else {
        finalAttendance[t.id] = status;
      }
    });

    try {
      const res = await fetch('/api/teachers/save-attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          institute_id: madrasah.id,
          date: attendanceDate,
          attendance: finalAttendance,
          ...(isMultiMode ? { session: activeTeacherSession } : {}),
        })
      });
      if (!res.ok) throw new Error("Failed to save attendance");
      const resData = await res.json().catch(() => ({}));
      setTeacherAttendance(recalculatedLocal);
      if (isMultiMode) {
        if (resData?.all_sessions_for_date && typeof resData.all_sessions_for_date === 'object') {
          setAllSessionsForDate(resData.all_sessions_for_date);
        } else {
          setAllSessionsForDate((prev) => ({ ...prev, [activeTeacherSession]: finalAttendance }));
        }
      }
      setAttendanceSettingsToast(
        lang === 'bn'
          ? (isMultiMode
              ? `${teacherSessions.find((s) => s.id === activeTeacherSession)?.name || ''} সেশনের হাজিরা সংরক্ষণ করা হয়েছে`
              : 'হাজিরা সফলভাবে সংরক্ষণ করা হয়েছে')
          : 'Attendance saved successfully'
      );
      window.setTimeout(() => setAttendanceSettingsToast(null), 3500);
    } catch(err) {
      console.error(err);
      setError("Failed to save attendance");
    } finally {
      setSavingAttendance(false);
    }
  };

  const handleDownloadPDF = async () => {
    setIsGeneratingPDF(true);
    let titleStr = '';
    if (reportType === 'daily') titleStr = reportDate;
    else if (reportType === 'monthly') titleStr = attendanceMonth;
    else titleStr = reportYear;

    const activeTeachers = sortedTeachers.filter(isTeacherActiveForReportPeriod);

    const mappedData = activeTeachers.map(teacher => {
      let presentCount = 0;
      let absentCount = 0;
      let lateCount = 0;
      let halfDayCount = 0;
      let leaveCount = 0;
      let totalDays = 0;
      
      if (reportData) {
        Object.keys(reportData).forEach(dateStr => {
          // If teacher joined after this date or left before this date, skip this date
          if (teacher.join_date && dateStr < teacher.join_date) return;
          if (teacher.leave_date && dateStr > teacher.leave_date) return;

          totalDays++;
          const dayData = reportData[dateStr] || {};
          const rawStatus = dayData[teacher.id];
          const status = typeof rawStatus === 'string' ? rawStatus : (rawStatus as any)?.status;
          
          if (status === 'present') presentCount++;
          else if (status === 'absent') absentCount++;
          else if (status === 'late') lateCount++;
          else if (status === 'half_day') halfDayCount++;
          else if (status === 'leave') leaveCount++;
        });
      }
      
      return {
        roll: '-',
        student_name: teacher.name,
        total_days: totalDays,
        present_days: presentCount,
        absent_days: absentCount,
        late_days: lateCount,
        half_day: halfDayCount,
        leave_days: leaveCount
      };
    });

    console.log("Generating PDF with mapped data:", mappedData);

    try {
      if (mappedData.length === 0) {
        alert(lang === 'bn' ? 'কোনো শিক্ষক পাওয়া যায়নি' : 'No teachers found to generate report');
        return;
      }
      setIsGeneratingPDF(true);
      setDownloadProgress(0);
      console.log("Calling generateAttendanceReportPDF...");
      await generateAttendanceReportPDF(mappedData, madrasah, lang === 'bn' ? 'শিক্ষক' : 'Teachers', titleStr, lang, (p) => setDownloadProgress(p));
      console.log("PDF generated successfully!");
    } catch (error: any) {
      console.error("PDF generation failed:", error);
      alert(lang === 'bn' ? `পিডিএফ তৈরি করতে ব্যর্থ হয়েছে। ত্রুটি: ${error?.message || 'Unknown'}` : `Failed to generate PDF. Error: ${error?.message || 'Unknown'}`);
    } finally {
      setIsGeneratingPDF(false);
      setDownloadProgress(0);
    }
  };

  const fetchPaidSalaries = async () => {
    if (!madrasah?.id) return;
    try {
       // Search ledger for records where description contains the salaryMonth
       const { data, error } = await supabase
         .from('ledger')
         .select('description, amount, transaction_date, id')
         .eq('institution_id', madrasah.id)
         .eq('type', 'expense')
         .ilike('description', `%Salary paid for ${salaryMonth}%`);
       
       if (error) throw error;

       const paidList: Record<string, number> = {};
       const historyList: Record<string, any[]> = {};

       if (data) {
         data.forEach(item => {
            const match = item.description.match(/\[ID:(.*?)\]/) || item.description.match(/\(([^)]+)\)$/);
            if (match && match[1]) {
               const tid = match[1];
               const key = `${tid}_${salaryMonth}`;
               paidList[key] = (paidList[key] || 0) + (item.amount || 0);
               
               if (!historyList[key]) historyList[key] = [];
               historyList[key].push(item);
            }
         });
       }
       setPaidSalaries(paidList);
       setPaymentHistory(historyList);
    } catch(err) {
       console.error("Error fetching paid salaries", err);
    }
  };

  const handlePaySalary = async () => {
    if (!madrasah?.id) {
       alert(lang === 'bn' ? 'মাদরাসা তথ্য পাওয়া যায়নি। অনুগ্রহ করে পেজটি রিফ্রেশ করুন।' : 'Institution information not found. Please refresh the page.');
       return;
    }
    if (!paymentModal.teacher || !paymentModal.amount) {
       alert(lang === 'bn' ? 'দয়া করে পরিমাণ লিখুন।' : 'Please enter an amount.');
       return;
    }
    const teacher = paymentModal.teacher;
    const amountToPay = parseFloat(paymentModal.amount);
    if(isNaN(amountToPay) || amountToPay <= 0) {
       alert(lang === 'bn' ? 'সঠিক পরিমাণ লিখুন।' : 'Please enter a valid amount.');
       return;
    }

    setPayingId(teacher.id);

    // Invalidate dashboard stats & ledger Pattern-based caches
    requestManager.invalidatePattern(`stats:${madrasah.id}`);
    requestManager.invalidatePattern('fetch:ledger:');
    requestManager.invalidatePattern('fetch_all:ledger:');
    requestManager.invalidatePattern(`dashboard_`);

    try {
      const description = `Salary paid for ${salaryMonth} to ${teacher.name} [ID:${teacher.id}]`;
      
      const payload: any = {
        institution_id: madrasah.id,
        category: lang === 'bn' ? 'শিক্ষক বেতন' : 'Teacher Salary',
        amount: amountToPay,
        type: 'expense',
        description: description,
        transaction_date: new Date().toISOString().split('T')[0]
      };

      if (madrasah.config_json?.active_academic_year_id) {
        payload.academic_year_id = madrasah.config_json.active_academic_year_id;
      }

      const { data, error } = await supabase.from('ledger').insert(payload).select();

      if (error) {
        console.error("Supabase insert error:", error);
        throw error;
      }

      const key = `${teacher.id}_${salaryMonth}`;
      setPaidSalaries(prev => ({
        ...prev,
        [key]: (prev[key] || 0) + amountToPay
      }));

      if (data && data[0]) {
        setPaymentHistory(prev => ({
          ...prev,
          [key]: [...(prev[key] || []), data[0]]
        }));
      }

      // Auto Send SMS
      if ((madrasah.config_json as any)?.features?.teacher_salary_sms) {
        try {
          const smsApiModule = await import('../supabase').then(res => res.smsApi);
          const templates = (madrasah.config_json as any)?.features?.sms_templates || {};
          let template = templates.teacher_salary || (lang === 'bn' 
            ? `{institution_name}\nআস-সালামু আলাইকুম, আপনার {month} মাসের বেতন বাবদ {amount} টাকা প্রদান করা হয়েছে।`
            : `{institution_name}\nAs-salamu Alaikum, {amount} BDT has been paid as your salary for {month}.`);
          
          let smsText = template
             .replace(/\{month\}/g, formatSalaryMonth(salaryMonth))
             .replace(/\{amount\}/g, amountToPay.toString())
             .replace(/\{paid_amount\}/g, amountToPay.toString())
             .replace(/\{institution_name\}/g, madrasah.name || '')
             .replace(/\{institute_name\}/g, madrasah.name || '')
             .replace(/\{teacher_name\}/g, teacher.name || '');
             
          await smsApiModule.sendBulk(madrasah.id, [{ id: teacher.id, guardian_phone: teacher.phone, student_name: teacher.name } as any], smsText);
        } catch (smsError) {
          console.error("Teacher salary SMS error:", smsError);
        }
      }

      setPaymentModal({show: false, teacher: null, amount: ""});
      alert(lang === 'bn' ? 'বেতন পরিশোধ সফল হয়েছে' : 'Salary paid successfully');
    } catch(err: any) {
      console.error("Error paying salary:", err);
      alert(lang === 'bn' ? `বেতন পরিশোধ ব্যর্থ: ${err.message || 'unknown error'}` : `Failed to pay salary: ${err.message || 'unknown error'}`);
    } finally {
      setPayingId(null);
    }
  };

  const fetchClasses = async () => {
    if (!madrasah?.id) return;
    try {
      const { data, error } = await supabase
        .from("classes")
        .select("*")
        .eq("institution_id", madrasah.id);
      if (error) throw error;
      setClasses(sortMadrasahClasses(data || []));
    } catch (err: any) {
      console.error("Fetch classes error:", err);
    }
  };

  const fetchTeachers = async (forceRefresh = false) => {
    if (!madrasah?.id) return;
    
    // Load from cache first for instant UI
    const cachedTeachers = forceRefresh ? null : await CacheService.getCachedData('teachers', madrasah.id);
    if (cachedTeachers && cachedTeachers.length > 0) {
      setTeachers(cachedTeachers);
      setLoading(false);
    } else {
      setLoading(true);
    }

    try {
      if (!isOnline) {
        if (!cachedTeachers || cachedTeachers.length === 0) {
          setTeachers([]);
          setLoading(false);
        }
        return;
      }

      const response = await fetch(
        `/api/teachers/list?institute_id=${madrasah.id}&t=${Date.now()}`,
      );
      if (!response.ok) throw new Error("Failed to fetch teachers");
      const data = await response.json();
      setTeachers(data.teachers || []);
      
      // Cache the fetched teachers
      if (data.teachers) {
        await CacheService.cacheData('teachers', madrasah.id, data.teachers);
      }
    } catch (err: any) {
      console.error("Fetch teachers error:", err);
      // Fallback to cache if network fails and we haven't already loaded it
      if (!teachers || teachers.length === 0) {
        const fallbackCache = await CacheService.getCachedData('teachers', madrasah.id);
        setTeachers(fallbackCache || []);
      }
      if (!err.message?.includes('fetch') && err.name !== 'TypeError' && navigator.onLine) {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAddTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!madrasah?.id) return;
    setSaving(true);
    setError(null);

    try {
      console.log("Adding teacher with data:", {
        ...formData,
        institute_id: madrasah.id,
        permissions,
      });

      // Optimistic Update
      const tempId = crypto.randomUUID();
      const optimisticTeacher: any = {
        id: tempId,
        institution_id: madrasah.id,
        ...formData,
        salary_type: isCoaching ? formData.salary_type : 'monthly',
        per_class_rate: isCoaching ? Number(formData.per_class_rate || 0) : 0,
        permissions,
        created_at: new Date().toISOString()
      };
      setTeachers(prev => [optimisticTeacher, ...prev]);

      const response = await fetch("/api/teachers/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...formData,
          salary_type: isCoaching ? formData.salary_type : 'monthly',
          per_class_rate: isCoaching ? Number(formData.per_class_rate || 0) : 0,
          institute_id: madrasah.id,
          permissions,
        }),
      });

      const data = await response.json();
      console.log("Create teacher response:", data);

      if (!response.ok) {
        throw new Error(data.error || data.message || "Failed to add teacher");
      }

      if (pendingPhotoBase64 && data?.teacher?.id) {
        try {
          await uploadTeacherPhotoViaApi(data.teacher.id, pendingPhotoBase64);
        } catch (photoErr: any) {
          console.error("Teacher created, but photo upload failed:", photoErr);
        }
      }

      // Invalidate caches
      requestManager.invalidatePattern(`teachers:${madrasah.id}`);
      requestManager.invalidatePattern(`stats:${madrasah.id}`);
      requestManager.invalidatePattern(`dashboard_`);
      await CacheService.clearCache('teachers', madrasah.id);

      // Keep local assigned session map synced immediately if sessions were picked on create
      if (data?.teacher?.id && Array.isArray(permissions.assigned_sessions)) {
        setTeacherAssignedSessions((prev) => {
          const next = { ...prev };
          if (permissions.assigned_sessions!.length > 0) {
            next[data.teacher.id] = [...permissions.assigned_sessions!];
          } else {
            delete next[data.teacher.id];
          }
          return next;
        });
      }

      await fetchTeachers(true);
      if (activeTab === 'attendance' && attendanceSubTab === 'take') {
        fetchTeacherAttendance(isHoliday);
      }
      setShowAddModal(false);
      resetForm();
    } catch (err: any) {
      console.error("Create teacher error details:", err);
      setError(err.message || "An unexpected error occurred");
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTeacher) return;
    setSaving(true);
    setError(null);

    try {
      console.log("Updating teacher with data:", {
        id: selectedTeacher.id,
        ...formData,
        permissions,
      });

      // Optimistic Update
      setTeachers(prev => prev.map(t => t.id === selectedTeacher.id ? { 
        ...t, 
        ...formData, 
        basic_salary: Number(formData.basic_salary),
        salary_type: isCoaching ? formData.salary_type : (t.salary_type || 'monthly'),
        per_class_rate: isCoaching ? Number(formData.per_class_rate || 0) : (t.per_class_rate || 0),
        permissions 
      } : t));

      const response = await fetch("/api/teachers/update", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: selectedTeacher.id,
          ...formData,
          salary_type: isCoaching ? formData.salary_type : undefined,
          per_class_rate: isCoaching ? Number(formData.per_class_rate || 0) : undefined,
          permissions,
        }),
      });

      const data = await response.json();
      console.log("Update teacher response:", data);

      if (!response.ok) {
        throw new Error(
          data.error || data.message || "Failed to update teacher",
        );
      }

      let uploadedPhotoUrl: string | undefined;
      if (pendingPhotoBase64) {
        uploadedPhotoUrl = await uploadTeacherPhotoViaApi(selectedTeacher.id, pendingPhotoBase64);
      }

      // Invalidate caches
      requestManager.invalidatePattern(`teachers:${madrasah?.id}`);
      requestManager.invalidatePattern(`profile:${selectedTeacher.id}`);
      requestManager.invalidatePattern(`dashboard_`);
      if (madrasah?.id) {
        await CacheService.clearCache('teachers', madrasah.id);
      }

      // Keep local assigned session map synced immediately when editing teacher
      if (Array.isArray(permissions.assigned_sessions)) {
        setTeacherAssignedSessions((prev) => {
          const next = { ...prev };
          if (permissions.assigned_sessions!.length > 0) {
            next[selectedTeacher.id] = [...permissions.assigned_sessions!];
          } else {
            delete next[selectedTeacher.id];
          }
          return next;
        });
      }

      await fetchTeachers(true);
      if (viewProfile && viewProfile.id === selectedTeacher.id) {
        setViewProfile(prev => prev ? { 
          ...prev, 
          ...formData, 
          basic_salary: Number(formData.basic_salary),
          salary_type: isCoaching ? formData.salary_type : (prev.salary_type || 'monthly'),
          per_class_rate: isCoaching ? Number(formData.per_class_rate || 0) : (prev.per_class_rate || 0),
          ...(uploadedPhotoUrl ? { photo_url: `${uploadedPhotoUrl}?t=${Date.now()}` } : {}),
          permissions 
        } : null);
      }
      setShowEditModal(false);
      setSelectedTeacher(null);
      resetForm();
    } catch (err: any) {
      console.error("Update teacher error details:", err);
      setError(err.message || "An unexpected error occurred");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTeacher = async (id: string) => {
    try {
      // Optimistic Update
      setTeachers(prev => prev.filter(t => t.id !== id));

      const response = await fetch(`/api/teachers/delete?id=${id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Failed to delete teacher");
      }

      // Invalidate caches
      requestManager.invalidatePattern(`teachers:${madrasah?.id}`);
      requestManager.invalidatePattern(`profile:${id}`);
      requestManager.invalidatePattern(`stats:${madrasah?.id}`);
      requestManager.invalidatePattern(`dashboard_`);
      if (madrasah?.id) {
        await CacheService.clearCache('teachers', madrasah.id);
      }

      await fetchTeachers(true);
      setDeleteModal({ show: false, teacherId: null });
    } catch (err: any) {
      alert(err.message);
      fetchTeachers(); // Revert on failure
    }
  };

  const resetForm = () => {
    setFormData({
      teacher_id_number: "",
      biometric_id: "",
      name: "",
      phone: "",
      pin: "",
      designation: "",
      qualification: "",
      basic_salary: "",
      salary_type: "monthly",
      per_class_rate: "",
      address: "",
      join_date: getTodayDateString(),
      leave_date: "",
      sort_order: 0,
      father_name: "",
      mother_name: "",
      date_of_birth: "",
      blood_group: "",
      nid_number: "",
      gender: "",
      email: "",
      emergency_phone: "",
      is_active: true,
    });
    setPendingPhotoBase64(null);
    setPhotoPreviewUrl("");
    setPermissions(initialPermissions);
    setShowPassword(true);
  };

  const openEditModal = (teacher: Teacher) => {
    setSelectedTeacher(teacher);
    const tp = (teacher.permissions || {}) as any;
    setFormData({
      teacher_id_number: teacher.teacher_id_number || tp?.teacher_id_number || "",
      biometric_id: teacher.biometric_id || tp?.biometric_id || "",
      name: teacher.name || "",
      phone: teacher.phone || "",
      pin: teacher.pin || "", 
      designation: teacher.designation || "",
      qualification: teacher.qualification || tp?.qualification || "",
      basic_salary: (teacher.basic_salary || teacher.monthly_salary) ? (teacher.basic_salary || teacher.monthly_salary)!.toString() : "",
      salary_type: teacher.salary_type === "per_class" ? "per_class" : "monthly",
      per_class_rate: teacher.per_class_rate ? String(teacher.per_class_rate) : "",
      address: teacher.address || "",
      join_date: teacher.join_date || getTodayDateString(),
      leave_date: teacher.leave_date || "",
      sort_order: teacher.sort_order || 0,
      father_name: teacher.father_name || tp?.father_name || "",
      mother_name: teacher.mother_name || tp?.mother_name || "",
      date_of_birth: teacher.date_of_birth || tp?.date_of_birth || "",
      blood_group: teacher.blood_group || tp?.blood_group || "",
      nid_number: teacher.nid_number || tp?.nid_number || "",
      gender: teacher.gender || tp?.gender || "",
      email: teacher.email || tp?.email || "",
      emergency_phone: teacher.emergency_phone || tp?.emergency_phone || "",
      is_active: teacher.is_active,
    });
    setPendingPhotoBase64(null);
    setPhotoPreviewUrl(teacher.photo_url || "");
    const currentAssigned = getTeacherAssignedList(teacher);
    setPermissions({ ...initialPermissions, ...(teacher.permissions || {}), assigned_sessions: currentAssigned });
    setShowPassword(true);
    setShowEditModal(true);
  };


  const filteredTeachers = React.useMemo(() => {
    return teachers.filter(
      (t) =>
        (t.name || "")
          .toLowerCase()
          .includes((searchQuery || "").toLowerCase()) ||
        (t.phone && t.phone.includes(searchQuery)) ||
        (t.teacher_id_number && t.teacher_id_number.toLowerCase().includes((searchQuery || "").toLowerCase())),
    ).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  }, [teachers, searchQuery]);

  const isDark = madrasah?.theme === "dark";

  return (
    <div
      className={`min-h-screen pb-20 ${isDark ? "bg-slate-950 text-white" : "text-slate-900"}`}
    >
      {isGeneratingPDF && (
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
      {/* Header */}
      <div
        className={`px-4 py-2.5 border-b ${isDark ? "bg-slate-900 border-slate-800" : "bg-transparent border-blue-100"}`}
      >
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className={`w-8 h-8 rounded-lg flex items-center justify-center border shadow-sm active:scale-95 transition-all ${isDark ? "bg-slate-800 text-blue-400 border-slate-700" : "bg-blue-50 text-[#2563EB] border-blue-100"}`}
            >
              <ArrowLeft size={16} />
            </button>
            <div>
              <h1
                className={`text-lg font-black font-noto ${isDark ? "text-white" : "text-slate-900"}`}
              >
                {t("teacher_management", lang)}
              </h1>
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                {madrasah?.name}
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              if (!isOnline) {
                setError("Internet required to add teachers.");
                return;
              }
              resetForm();
              setShowAddModal(true);
            }}
            className={`px-3 py-2 rounded-lg font-black text-[10px] uppercase tracking-widest flex items-center gap-2 shadow-lg active:scale-95 transition-all ${!isOnline ? "bg-slate-400 text-white cursor-not-allowed shadow-none" : "bg-blue-600 text-white shadow-blue-600/20"}`}
          >
            <UserPlus size={16} />
            <span className="hidden sm:inline">{t("add_teacher", lang)}</span>
          </button>
        </div>
      </div>

      <div className="max-w-5xl mx-auto p-4 space-y-6">
        {viewProfile ? (
          <TeacherProfile 
            teacher={viewProfile} 
            madrasah={madrasah!} 
            lang={lang} 
            onBack={() => setViewProfile(null)} 
            onTeacherUpdate={(updatedTeacher) => {
              setTeachers(prev => {
                const next = prev.map(t => t.id === updatedTeacher.id ? updatedTeacher : t);
                if (madrasah?.id) {
                  CacheService.cacheData('teachers', madrasah.id, next).catch(() => {});
                  requestManager.invalidatePattern(`teachers:${madrasah.id}`);
                }
                return next;
              });
              setViewProfile(updatedTeacher);
            }} 
            onEdit={(teacher) => {
              openEditModal(teacher);
            }}
            onDelete={(teacherId) => {
              setDeleteModal({ show: true, teacherId });
            }}
          />
        ) : (
          <>
            {/* Tabs */}
            <div className={`p-1 flex gap-1 rounded-xl w-fit mx-auto sm:mx-0 ${isDark ? "bg-slate-900 border border-slate-800" : "bg-slate-100 border border-slate-200/50"}`}>
          <button
            onClick={() => setActiveTab('teachers')}
            className={`px-4 py-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${activeTab === 'teachers' ? (isDark ? "bg-slate-800 text-blue-400 shadow-sm" : "bg-white text-blue-600 shadow-sm") : "text-slate-500 hover:text-slate-700"}`}
          >
            {lang === 'bn' ? 'শিক্ষক তালিকা' : 'Teachers List'}
          </button>
          {madrasah?.config_json?.modules?.attendance !== false && (
            <button
              onClick={() => setActiveTab('attendance')}
              className={`px-4 py-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${activeTab === 'attendance' ? (isDark ? "bg-slate-800 text-blue-400 shadow-sm" : "bg-white text-blue-600 shadow-sm") : "text-slate-500 hover:text-slate-700"}`}
            >
              {lang === 'bn' ? 'হাজিরা' : 'Attendance'}
            </button>
          )}
          {madrasah?.config_json?.modules?.accounting !== false && (
            <button
              onClick={() => setActiveTab('salary')}
              className={`px-4 py-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${activeTab === 'salary' ? (isDark ? "bg-slate-800 text-blue-400 shadow-sm" : "bg-white text-blue-600 shadow-sm") : "text-slate-500 hover:text-slate-700"}`}
            >
              {lang === 'bn' ? 'বেতন প্রদান' : 'Pay Salary'}
            </button>
          )}
        </div>

        {activeTab === 'teachers' ? (
          <>
            {/* Search Bar */}
            <div className="relative group">
              <Search
                className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-500 transition-colors"
                size={18}
              />
              <input
                type="text"
                placeholder={
                  lang === "bn"
                    ? "শিক্ষকের নাম বা মোবাইল দিয়ে খুঁজুন..."
                    : "Search by teacher name or mobile..."
                }
                className={`w-full pl-11 pr-4 py-3 border rounded-xl outline-none text-[13px] font-bold transition-all focus:border-blue-500/50 focus:ring-4 focus:ring-blue-500/5 ${isDark ? "bg-slate-900 border-slate-800 text-slate-200" : "bg-white border-slate-200 text-slate-700"}`}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            {/* Teachers List */}
            {loading ? (
              <div className="flex flex-col items-center justify-center py-10 gap-3">
                <Loader2 size={32} className="text-blue-500 animate-spin" />
                <p className="text-slate-400 font-bold text-xs uppercase tracking-widest animate-pulse">
                  Loading Teachers...
                </p>
              </div>
            ) : filteredTeachers.length > 0 ? (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
            {filteredTeachers.map((teacher) => (
              <motion.div
                key={teacher.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                onClick={() => setViewProfile(teacher)}
                className={`border rounded-2xl p-4 shadow-sm hover:shadow-md transition-all group flex items-center justify-between gap-3 cursor-pointer ${isDark ? "bg-slate-900 border-slate-800 hover:border-slate-700" : "bg-white border-slate-200 hover:border-blue-200"}`}
              >
                <div className="flex items-center gap-3.5 sm:gap-4 min-w-0 flex-1">
                  <div
                    className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center border overflow-hidden shrink-0 ${isDark ? "bg-blue-900/20 text-blue-400 border-blue-900/30" : "bg-blue-50 text-blue-600 border-blue-100"}`}
                  >
                    {teacher.photo_url ? (
                       <img src={teacher.photo_url} alt={teacher.name} className="w-full h-full object-cover" />
                    ) : (
                       <User size={24} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3
                        className={`text-[15px] sm:text-base font-black font-noto leading-snug break-words group-hover:text-blue-500 transition-colors ${isDark ? "text-white" : "text-slate-900"}`}
                      >
                        {teacher.name}
                      </h3>
                      {teacher.teacher_id_number && (
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-black font-mono tracking-wider shrink-0 ${isDark ? "bg-blue-900/40 text-blue-300 border border-blue-800/60" : "bg-blue-50 text-blue-700 border border-blue-100"}`}>
                          ID: {teacher.teacher_id_number}
                        </span>
                      )}
                      {(teacher.biometric_id || (teacher.permissions as any)?.biometric_id) && (
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-black font-mono tracking-wider shrink-0 ${isDark ? "bg-emerald-900/40 text-emerald-300 border border-emerald-800/60" : "bg-emerald-50 text-emerald-700 border border-emerald-100"}`}>
                          BIO: {teacher.biometric_id || (teacher.permissions as any)?.biometric_id}
                        </span>
                      )}
                      {isCoaching && teacher.salary_type === 'per_class' && (
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-black font-noto tracking-wide shrink-0 ${isDark ? "bg-indigo-900/40 text-indigo-300 border border-indigo-700/50" : "bg-indigo-50 text-indigo-700 border border-indigo-200"}`}>
                          {formatMoney(Number(teacher.per_class_rate || 0), lang)} / {lang === 'bn' ? 'ক্লাস' : 'Class'}
                        </span>
                      )}
                      {(() => {
                        const dutyText = getTeacherDutyBadgeText(teacher);
                        if (!dutyText) return null;
                        return (
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-black font-noto tracking-wide shrink-0 ${isDark ? "bg-purple-900/40 text-purple-300 border border-purple-700/50" : "bg-purple-50 text-purple-700 border border-purple-200"}`}>
                            {dutyText}
                          </span>
                        );
                      })()}
                    </div>
                    <p className="text-[11px] font-bold text-slate-400 mt-1 uppercase tracking-widest flex items-center gap-1.5 flex-wrap">
                      <Briefcase size={12} className="shrink-0" /> <span className="break-words">{teacher.designation || (lang === "bn" ? "শিক্ষক" : "Teacher")}</span>
                      {teacher.leave_date && (
                        <span className="ml-1 px-2 py-0.5 rounded-full bg-red-100 text-red-600 text-[9px] border border-red-200 shrink-0">
                          {lang === 'bn' ? `বিদায়: ${teacher.leave_date}` : `Left: ${teacher.leave_date}`}
                        </span>
                      )}
                    </p>
                    {(teacher.qualification || (teacher.permissions as any)?.qualification) && (
                      <p className={`text-[11px] font-semibold mt-0.5 flex items-center gap-1.5 ${isDark ? "text-slate-400" : "text-slate-500"}`}>
                        <GraduationCap size={12} className="shrink-0 text-blue-500/80" />
                        <span className="break-words">
                          {teacher.qualification || (teacher.permissions as any)?.qualification}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
                
                {teacher.phone && (
                  <a
                    href={`tel:${teacher.phone}`}
                    onClick={(e) => e.stopPropagation()}
                    className={`p-3 rounded-2xl flex items-center justify-center transition-all shrink-0 ${isDark ? "bg-blue-900/30 text-blue-400 hover:bg-blue-900/50" : "bg-blue-50 text-blue-600 hover:bg-blue-100"}`}
                  >
                    <Phone size={18} className="animate-pulse" />
                  </a>
                )}
              </motion.div>
            ))}
          </div>
        ) : (
          <div
            className={`border rounded-[3rem] p-12 text-center space-y-4 ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-200"}`}
          >
            <div
              className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto ${isDark ? "bg-slate-800 text-slate-700" : "bg-slate-50 text-slate-300"}`}
            >
              <Users size={40} />
            </div>
            <div>
              <h3
                className={`text-xl font-black font-noto ${isDark ? "text-white" : "text-slate-900"}`}
              >
                {lang === "bn"
                  ? "কোনো শিক্ষক পাওয়া যায়নি"
                  : "No teachers found"}
              </h3>
              <p className="text-sm font-bold text-slate-400 mt-2">
                {lang === "bn"
                  ? "নতুন শিক্ষক যোগ করতে উপরের বাটনে ক্লিক করুন"
                  : "Click the button above to add a new teacher"}
              </p>
            </div>
          </div>
        )}
        </>
      ) : activeTab === 'attendance' ? (
        <div className="space-y-4 animate-in fade-in">
          {/* Sub-Tabs Switcher & Settings Button */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <div className={`flex p-0.5 rounded-xl border w-fit ${isDark ? 'bg-slate-900 border-slate-800 shadow-xl shadow-black/20' : 'bg-slate-100 border-slate-200'}`}>
              <button 
                onClick={() => setAttendanceSubTab('take')}
                className={`px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${attendanceSubTab === 'take' ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-lg' : 'bg-white text-[#2563EB] shadow-md') : 'text-slate-400'}`}
              >
                {lang === 'bn' ? 'প্রতিদিনের হাজিরা' : 'Daily Attendance'}
              </button>
              <button 
                onClick={() => setAttendanceSubTab('report')}
                className={`px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${attendanceSubTab === 'report' ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-lg' : 'bg-white text-[#2563EB] shadow-md') : 'text-slate-400'}`}
              >
                {lang === 'bn' ? 'হাজিরা রিপোর্ট' : 'Attendance Report'}
              </button>
            </div>

            <button
              type="button"
              onClick={openAttendanceSettingsModal}
              title={lang === 'bn' ? 'শিক্ষক হাজিরা সময় ও লেট সেটিংস' : 'Teacher Attendance Time & Late Settings'}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-[10px] font-black transition-all active:scale-95 cursor-pointer ${
                isDark
                  ? 'bg-slate-900 border-slate-800 text-slate-200 hover:border-blue-500/40 hover:text-blue-400 shadow-xl shadow-black/20'
                  : 'bg-white border-slate-200 text-[#1E3A8A] hover:border-blue-300 hover:bg-blue-50/50 shadow-sm'
              }`}
            >
              <Settings size={16} className="text-[#2563EB] shrink-0" />
              <span className="tracking-tight whitespace-nowrap">
                {activeSessionStartTime} • {teacherLateGraceMinutes}m
                {teacherMultiSessionEnabled && teacherSessions.length > 0 ? ` • ${teacherSessions.length}${lang === 'bn' ? ' বেলা' : 'S'}` : ''}
              </span>
            </button>
          </div>

          {attendanceSettingsToast && (
            <div className={`max-w-md mx-auto px-4 py-2.5 rounded-xl border text-xs font-bold font-noto flex items-center justify-center gap-2 ${isDark ? 'bg-emerald-950/60 border-emerald-800 text-emerald-300' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
              <CheckCircle2 size={15} className="shrink-0" />
              <span>{attendanceSettingsToast}</span>
            </div>
          )}

          {attendanceSubTab === 'take' ? (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mb-3">
                <div className="w-full relative">
                  <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest px-2 mb-1 block text-center sm:text-left">
                    {lang === 'bn' ? 'তারিখ নির্বাচন করুন' : 'Select Date'}
                  </label>
                  <div className="relative max-w-xs mx-auto sm:mx-0">
                    <input 
                      type="date" 
                      className={`w-full h-11 pl-9 pr-2 border-2 rounded-xl font-black outline-none focus:border-[#2563EB]/20 transition-all text-xs ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-100 text-[#1E3A8A]'}`} 
                      value={attendanceDate}
                      onChange={(e) => setAttendanceDate(e.target.value)}
                    />
                    <Calendar className="absolute left-3 top-3 text-[#2563EB]" size={16}/>
                  </div>
                </div>
              </div>

              {teacherMultiSessionEnabled && teacherSessions.length > 0 && (
                <div className={`p-2 rounded-2xl border flex items-center gap-1.5 overflow-x-auto no-scrollbar ${
                  isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-white border-slate-200/70 shadow-sm'
                }`}>
                  {teacherSessions.map((sess) => {
                    const isActive = activeTeacherSession === sess.id;
                    const assignedCount = sortedTeachers.filter(
                      (t) => !(t.leave_date && attendanceDate > t.leave_date) && isTeacherAssignedToSession(t, sess.id)
                    ).length;
                    const isSaved = Boolean(allSessionsForDate[sess.id] && Object.keys(allSessionsForDate[sess.id]).length > 0);
                    return (
                      <button
                        key={sess.id}
                        type="button"
                        onClick={() => setActiveTeacherSession(sess.id)}
                        className={`flex-1 min-w-[100px] py-2 px-3 rounded-xl text-xs font-black font-noto flex flex-col items-center justify-center gap-0.5 transition-all whitespace-nowrap cursor-pointer ${
                          isActive
                            ? 'bg-[#2563EB] text-white shadow-md shadow-blue-500/25'
                            : isDark
                              ? 'text-slate-300 hover:bg-slate-800'
                              : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span>{sess.name}</span>
                          <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                            isActive ? 'bg-white/20 text-white' : isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
                          }`}>
                            {assignedCount}
                          </span>
                          {isSaved && (
                            <span
                              title={lang === 'bn' ? 'সংরক্ষিত' : 'Saved'}
                              className={`w-2 h-2 rounded-full shrink-0 ${isActive ? 'bg-emerald-300' : 'bg-emerald-500'}`}
                            />
                          )}
                        </span>
                        {sess.start_time && (
                          <span className={`text-[9px] font-bold ${isActive ? 'text-blue-100' : 'text-slate-400'}`}>
                            {sess.start_time}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="space-y-3">
                {isHoliday ? (
                  <div className={`p-8 border-2 border-dashed rounded-[2rem] flex flex-col items-center text-center space-y-3 animate-in zoom-in duration-500 mb-6 ${isDark ? 'bg-blue-900/10 border-blue-800/30 shadow-slate-950/50' : 'bg-blue-50/50 border-blue-200/50 shadow-blue-900/5'}`}>
                    <div className="relative inline-block">
                      <div className="absolute inset-0 bg-blue-500 blur-2xl opacity-10 animate-pulse" />
                      <div className={`relative w-14 h-14 rounded-2xl flex items-center justify-center mx-auto shadow-inner border ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-100 text-[#2563EB] border-blue-200'}`}>
                        <CalendarOff size={28} />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <h3 className={`text-lg font-black font-noto ${isDark ? 'text-slate-100' : 'text-blue-900'}`}>{lang === 'bn' ? 'আজ বিশেষ ইভেন্ট বা ছুটি' : 'Special Event or Holiday Today'}</h3>
                      <p className={`text-[11px] font-bold max-w-[300px] mx-auto ${isDark ? 'text-slate-400' : 'text-blue-700/70'}`}>
                        {dayEvents.map(e => e.title).join(', ') || (lang === 'bn' ? 'আজকের দিনে বিশেষ ইভেন্ট বা ছুটি রয়েছে।' : 'There is a special event or holiday today.')}
                      </p>
                      <p className={`text-[9px] font-black uppercase tracking-widest pt-1 ${isDark ? 'text-blue-400/60' : 'text-blue-400'}`}>{lang === 'bn' ? 'ক্যালেন্ডার অনুযায়ী আজ হাজিরা ছুটির দিন হিসেবে গণ্য হবে' : 'According to calendar, today is a holiday'}</p>
                    </div>
                  </div>
                ) : sortedTeachers.length > 0 ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-2 pt-1">
                      <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">
                        {lang === 'bn' ? 'শিক্ষক তালিকা' : 'Teacher List'}
                      </h4>
                      <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">{lang === 'bn' ? 'উপস্থিতি' : 'Attendance'}</h4>
                    </div>
                    
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                      {(() => {
                        const visibleTeachers = sortedTeachers.filter((teacher) => {
                          if (teacher.leave_date && attendanceDate > teacher.leave_date) return false;
                          if (
                            teacherMultiSessionEnabled &&
                            activeTeacherSession &&
                            !isTeacherAssignedToSession(teacher, activeTeacherSession)
                          ) {
                            return false;
                          }
                          return true;
                        });

                        if (visibleTeachers.length === 0) {
                          const activeSessName = teacherSessions.find((s) => s.id === activeTeacherSession)?.name || '';
                          return (
                            <div className={`col-span-full p-8 rounded-2xl border border-dashed text-center space-y-2 ${isDark ? 'bg-slate-900/50 border-slate-700 text-slate-400' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                              <p className="text-sm font-black font-noto">
                                {lang === 'bn'
                                  ? `${activeSessName} সেশনে কোনো শিক্ষক নির্ধারিত নেই`
                                  : `No teachers assigned to ${activeSessName} session`}
                              </p>
                              <p className="text-xs font-bold font-noto opacity-80">
                                {lang === 'bn'
                                  ? 'উপরের সেটিংস বাটনে ক্লিক করে শিক্ষক অনুযায়ী ডিউটি সেশন নির্ধারণ করুন।'
                                  : 'Use the Settings button above to assign teacher duty sessions.'}
                              </p>
                            </div>
                          );
                        }

                        return visibleTeachers.map((teacher) => {
                        const rawVal = teacherAttendance[teacher.id] || 'present';
                        const status = typeof rawVal === 'string' ? rawVal : rawVal.status;
                        const arrival_time = teacherArrivalTime[teacher.id] || (typeof rawVal === 'object' ? rawVal.arrival_time : '');
                        const departure_time = typeof rawVal === 'object' && rawVal !== null ? rawVal.departure_time || '' : '';
                        const dutyDuration = formatTeacherDuration(arrival_time, departure_time);
                        const dutyBadge = getTeacherDutyBadgeText(teacher);

                        const otherSessionStatuses =
                          teacherMultiSessionEnabled && teacherSessions.length > 1
                            ? teacherSessions
                                .filter((s) => s.id !== activeTeacherSession && isTeacherAssignedToSession(teacher, s.id))
                                .map((s) => {
                                  const rawOther = allSessionsForDate?.[s.id]?.[teacher.id];
                                  const stOther = typeof rawOther === 'string' ? rawOther : rawOther?.status;
                                  const icon =
                                    stOther === 'present' ? '✅' :
                                    stOther === 'absent' ? '❌' :
                                    stOther === 'late' ? '⏰' :
                                    stOther === 'half_day' ? '½' :
                                    stOther === 'leave' ? '📋' :
                                    '⏳';
                                  return { id: s.id, name: s.name, icon, recorded: Boolean(stOther) };
                                })
                            : [];

                        return (
                          <div key={teacher.id} className={`p-3.5 sm:p-4 rounded-2xl border shadow-bubble group active:scale-[0.98] transition-all ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-slate-100'}`}>
                            <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                                <div className="flex items-center gap-3 min-w-[140px] sm:min-w-[200px] flex-1">
                                  <div className={`w-10 h-10 rounded-xl flex flex-col items-center justify-center border shrink-0 shadow-inner ${isDark ? 'bg-slate-900 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}>
                                    <User size={18} />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <h5 className={`font-black font-noto text-xs sm:text-sm md:text-[15px] break-words whitespace-normal leading-snug ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`} title={teacher.name}>{teacher.name}</h5>
                                      {dutyBadge && (
                                        <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-black font-noto shrink-0 ${
                                          dutyBadge === 'ফুল-টাইম' || dutyBadge === 'Full-time'
                                            ? (isDark ? 'bg-emerald-900/40 text-emerald-300 border border-emerald-800/50' : 'bg-emerald-50 text-emerald-700 border border-emerald-200')
                                            : (isDark ? 'bg-purple-900/40 text-purple-300 border border-purple-700/50' : 'bg-purple-50 text-purple-700 border border-purple-200')
                                        }`}>
                                          {dutyBadge}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase tracking-wider mt-0.5 truncate">{teacher.designation || (lang === 'bn' ? 'শিক্ষক' : 'Teacher')}</p>
                                    {otherSessionStatuses.length > 0 && (
                                      <p className={`text-[10px] font-bold font-noto mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                                        {otherSessionStatuses.map((os, idx) => (
                                          <span key={os.id} className="inline-flex items-center gap-0.5">
                                            {idx > 0 && <span className="opacity-40 mr-1.5">|</span>}
                                            <span>{os.name} {os.icon}</span>
                                          </span>
                                        ))}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                
                                <div className="flex gap-1.5 shrink-0 ml-auto">
                                  <button onClick={() => setTeacherAttendance({...teacherAttendance, [teacher.id]: 'present'})} className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center transition-all ${status === 'present' ? 'bg-emerald-500 text-white shadow-lg' : (isDark ? 'bg-slate-900 text-slate-600 border border-slate-700' : 'bg-slate-50 text-slate-300')}`} title="Present"><CheckCircle size={15}/></button>
                                  <button onClick={() => setTeacherAttendance({...teacherAttendance, [teacher.id]: 'absent'})} className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center transition-all ${status === 'absent' ? 'bg-red-500 text-white shadow-lg' : (isDark ? 'bg-slate-900 text-slate-600 border border-slate-700' : 'bg-slate-50 text-slate-300')}`} title="Absent"><XCircle size={15}/></button>
                                  <button
                                    onClick={() => {
                                      const existingArr = teacherArrivalTime[teacher.id] || (typeof rawVal === 'object' ? rawVal.arrival_time : '');
                                      let targetArr = existingArr;
                                      if (!targetArr) {
                                        const now = new Date();
                                        const h = now.getHours().toString().padStart(2, '0');
                                        const m = now.getMinutes().toString().padStart(2, '0');
                                        targetArr = `${h}:${m}`;
                                        setTeacherArrivalTime((prev) => ({ ...prev, [teacher.id]: targetArr }));
                                      }
                                      const lateMins = computeLateMins(targetArr);
                                      setTeacherAttendance((prev) => ({
                                        ...prev,
                                        [teacher.id]: {
                                          status: 'late',
                                          arrival_time: targetArr,
                                          late_minutes: lateMins,
                                        },
                                      }));
                                    }}
                                    className={`w-9 h-8 sm:w-10 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center transition-all ${status === 'late' ? 'bg-amber-500 text-white shadow-lg' : (isDark ? 'bg-slate-900 text-slate-600 border border-slate-700' : 'bg-slate-50 text-slate-300')}`}
                                    title="Late"
                                  >
                                    {status === 'late' ? (
                                      <span className="text-[11px] font-black">{computeLateMins(arrival_time)}</span>
                                    ) : (
                                      <Clock size={15}/>
                                    )}
                                  </button>
                                  <button onClick={() => setTeacherAttendance({...teacherAttendance, [teacher.id]: 'half_day'})} className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center transition-all ${status === 'half_day' ? 'bg-purple-500 text-white shadow-lg' : (isDark ? 'bg-slate-900 text-slate-600 border border-slate-700' : 'bg-slate-50 text-slate-300')}`} title="Half Day"><span className="text-[10px] font-black">1/2</span></button>
                                  <button onClick={() => setTeacherAttendance({...teacherAttendance, [teacher.id]: 'leave'})} className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center transition-all ${status === 'leave' ? 'bg-indigo-500 text-white shadow-lg' : (isDark ? 'bg-slate-900 text-slate-600 border border-slate-700' : 'bg-slate-50 text-slate-300')}`} title="Leave"><Briefcase size={15}/></button>
                                </div>
                            </div>

                            {(status === 'late' || ((status === 'present' || status === 'half_day') && (arrival_time || departure_time))) && (
                              <div className={`mt-2.5 pt-2.5 border-t flex flex-wrap items-center justify-between gap-2 ${isDark ? 'border-slate-700/70' : 'border-slate-100'}`}>
                                <div className="flex flex-wrap items-center gap-2">
                                  <Clock size={13} className={status === 'late' ? 'text-amber-500' : 'text-emerald-500'} />
                                  <span className="text-[10px] font-bold text-slate-400 font-noto">
                                    {lang === 'bn' ? 'আগমনের সময়:' : 'Arrival:'}
                                  </span>
                                  <input
                                    type="time"
                                    value={arrival_time || ''}
                                    onChange={(e) => handleTeacherArrivalTimeChange(teacher.id, e.target.value)}
                                    className={`h-7 px-2 rounded-lg border text-[11px] font-black outline-none transition-all ${
                                      isDark
                                        ? 'bg-slate-900 border-slate-700 text-slate-100 focus:border-blue-500/50'
                                        : 'bg-slate-50 border-slate-200 text-[#1E3A8A] focus:border-blue-400'
                                    }`}
                                  />
                                  {departure_time && (
                                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black font-noto whitespace-nowrap ${
                                      isDark ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30' : 'bg-rose-50 text-rose-700 border border-rose-200/70'
                                    }`}>
                                      {lang === 'bn' ? `ছুটি: ${formatTeacherPunchTime(departure_time)}` : `Out: ${formatTeacherPunchTime(departure_time)}`}
                                    </span>
                                  )}
                                  {dutyDuration && (
                                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black font-noto whitespace-nowrap ${
                                      isDark ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30' : 'bg-indigo-50 text-indigo-700 border border-indigo-200/70'
                                    }`}>
                                      {lang === 'bn' ? `মোট: ${dutyDuration}` : `Total: ${dutyDuration}`}
                                    </span>
                                  )}
                                </div>
                                {arrival_time && (
                                  <span
                                    className={`text-[10px] font-black px-2 py-0.5 rounded-md font-noto ${
                                      computeLateMins(arrival_time) > 0
                                        ? (isDark ? 'bg-amber-500/15 text-amber-400' : 'bg-amber-50 text-amber-700')
                                        : (isDark ? 'bg-emerald-500/15 text-emerald-400' : 'bg-emerald-50 text-emerald-700')
                                    }`}
                                  >
                                    {computeLateMins(arrival_time) > 0
                                      ? (lang === 'bn'
                                          ? `${computeLateMins(arrival_time)} মিনিট দেরি`
                                          : `${computeLateMins(arrival_time)}m late`)
                                      : (lang === 'bn'
                                          ? `সময়মতো (গ্রেস ${teacherLateGraceMinutes} মি.)`
                                          : `On time (${teacherLateGraceMinutes}m grace)`)}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                        });
                      })()}
                    </div>
                    
                    <div className="pt-4 border-t border-slate-100 dark:border-slate-700 flex justify-center mt-4">
                      <button
                        onClick={saveTeacherAttendance}
                        disabled={savingAttendance}
                        className={`w-full h-11 rounded-xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all shadow-lg active:scale-95 ${savingAttendance ? "bg-slate-300 text-slate-500 cursor-not-allowed" : "bg-[#2563EB] text-white hover:bg-blue-700 shadow-blue-500/30"}`}
                      >
                        {savingAttendance ? <Loader2 size={20} className="animate-spin" /> : <Save size={20} />}
                        <span>{lang === 'bn' ? 'হাজিরা সংরক্ষণ করুন' : 'Save Attendance'}</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className={`p-10 rounded-[3rem] border flex flex-col items-center justify-center text-center space-y-3 ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                    <Users size={32} className={isDark ? 'text-slate-600' : 'text-slate-300'} />
                    <p className={`text-sm font-bold ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                      {lang === 'bn' ? 'কোনো শিক্ষক পাওয়া যায়নি' : 'No teachers found'}
                    </p>
                  </div>
                )}

              </div>
            </div>
          ) : (
            <div className="space-y-4 animate-in fade-in duration-500">
              <div className={`p-4 rounded-2xl border shadow-bubble space-y-4 transition-all ${isDark ? 'bg-slate-800/50 border-slate-700 shadow-black/20' : 'bg-white border-slate-100'}`}>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest px-2 mb-1.5 block">
                      {lang === 'bn' ? 'রিপোর্টের ধরন' : 'Report Type'}
                    </label>
                    <div className={`flex p-0.5 rounded-lg border transition-all ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-100'}`}>
                      <button onClick={() => setReportType('daily')} className={`flex-1 py-1.5 rounded-md text-[9px] font-black uppercase tracking-widest transition-all ${reportType === 'daily' ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>{lang === 'bn' ? 'দৈনিক' : 'Daily'}</button>
                      <button onClick={() => setReportType('monthly')} className={`flex-1 py-1.5 rounded-md text-[9px] font-black uppercase tracking-widest transition-all ${reportType === 'monthly' ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>{lang === 'bn' ? 'মাসিক' : 'Monthly'}</button>
                      <button onClick={() => setReportType('yearly')} className={`flex-1 py-1.5 rounded-md text-[9px] font-black uppercase tracking-widest transition-all ${reportType === 'yearly' ? (isDark ? 'bg-slate-800 text-[#2563EB] shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>{lang === 'bn' ? 'বাৎসরিক' : 'Yearly'}</button>
                    </div>
                  </div>

                  <div className="relative">
                    <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest px-2 mb-1.5 block">
                      {lang === 'bn' ? 'নির্বাচন করুন' : 'Select'}
                    </label>
                    <div className="relative">
                      {reportType === 'daily' ? (
                        <SmartDatePicker
                          value={reportDate}
                          onChange={setReportDate}
                          lang={lang}
                          isDark={isDark}
                        />
                      ) : reportType === 'monthly' ? (
                        <CompactMonthPicker
                          value={attendanceMonth}
                          onChange={setAttendanceMonth}
                          lang={lang}
                          isDark={isDark}
                        />
                      ) : (
                        <select value={reportYear} onChange={(e) => setReportYear(e.target.value)} className={`w-full h-11 pl-9 pr-4 border-2 rounded-xl font-black outline-none focus:border-[#2563EB]/20 transition-all text-xs ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}>
                          {Array.from({length: 5}).map((_, i) => {
                            const y = (new Date().getFullYear() - i).toString();
                            return <option key={y} value={y}>{y}</option>;
                          })}
                        </select>
                      )}
                      <Calendar className="absolute left-3 top-3 text-[#2563EB]" size={14}/>
                    </div>
                  </div>

                  <div className="flex items-end">
                    <button
                      onClick={handleDownloadPDF}
                      disabled={isGeneratingPDF || Object.keys(reportData).length === 0}
                      className={`w-full h-11 px-6 rounded-xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all shadow-lg active:scale-95 ${
                        isGeneratingPDF || Object.keys(reportData).length === 0
                          ? 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                          : isDark
                          ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-blue-900/50'
                          : 'bg-[#2563EB] hover:bg-blue-600 text-white shadow-blue-500/30'
                      }`}
                    >
                      {isGeneratingPDF ? <Loader2 size={16} className="animate-spin" /> : 
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
                      }
                      <span>{lang === 'bn' ? 'পিডিএফ ডাউনলোড' : 'Download PDF'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-2">
                {activeReportTeachers.length === 0 ? (
                  <div className={`p-8 rounded-2xl border-2 border-dashed flex flex-col items-center justify-center text-center ${isDark ? 'bg-slate-800/30 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                    <Users size={32} className="text-slate-400/20 mb-3" />
                    <p className="text-[13px] font-black text-slate-500 uppercase tracking-widest">{lang === 'bn' ? 'কোনো শিক্ষক পাওয়া যায়নি' : 'No teachers found'}</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                    {activeReportTeachers.map(teacher => {
                      let presentCount = 0;
                      let absentCount = 0;
                      let lateCount = 0;
                      let halfDayCount = 0;
                      let leaveCount = 0;
                      
                      Object.keys(reportData).forEach(dateStr => {
                        if (teacher.join_date && dateStr < teacher.join_date) return;
                        if (teacher.leave_date && dateStr > teacher.leave_date) return;

                        const dailyRecord = reportData[dateStr] || {};
                        const rawStatus = dailyRecord[teacher.id];
                        const status = typeof rawStatus === 'string' ? rawStatus : (rawStatus as any)?.status;
                        
                        if (status === 'present') presentCount++;
                        else if (status === 'absent') absentCount++;
                        else if (status === 'late') lateCount++;
                        else if (status === 'half_day') halfDayCount++;
                        else if (status === 'leave') leaveCount++;
                      });

                      // Compute session-wise breakdown when session_report exists for this period
                      const hasSessionData = Object.keys(sessionReportData || {}).length > 0 && teacherSessions.length > 0;
                      let totalPresentSessions = 0;
                      let totalExpectedSessions = 0;
                      const sessionSummaries = hasSessionData
                        ? teacherSessions
                            .filter((sess) => isTeacherAssignedToSession(teacher, sess.id))
                            .map((sess) => {
                              let sessPresent = 0;
                              let sessTotal = 0;
                              Object.keys(sessionReportData).forEach((dateStr) => {
                                if (teacher.join_date && dateStr < teacher.join_date) return;
                                if (teacher.leave_date && dateStr > teacher.leave_date) return;
                                const daySessMap = sessionReportData[dateStr]?.[sess.id];
                                if (!daySessMap || typeof daySessMap !== 'object') return;
                                const rawSessVal = daySessMap[teacher.id];
                                const st = typeof rawSessVal === 'string' ? rawSessVal : (rawSessVal as any)?.status;
                                if (!st || st === 'holiday') return;
                                sessTotal++;
                                if (st === 'present' || st === 'late') sessPresent++;
                              });
                              totalPresentSessions += sessPresent;
                              totalExpectedSessions += sessTotal;
                              return { id: sess.id, name: sess.name, present: sessPresent, total: sessTotal };
                            })
                        : [];
                      const showSessionBreakdown = hasSessionData && totalExpectedSessions > 0;
                      const dailyTeacherEntry = reportType === 'daily' ? reportData[reportDate]?.[teacher.id] : null;
                      const dailyArrival = typeof dailyTeacherEntry === 'object' && dailyTeacherEntry !== null ? (dailyTeacherEntry as any).arrival_time || '' : '';
                      const dailyDeparture = typeof dailyTeacherEntry === 'object' && dailyTeacherEntry !== null ? (dailyTeacherEntry as any).departure_time || '' : '';
                      const dailyDuration = formatTeacherDuration(dailyArrival, dailyDeparture);
                      
                      return (
                        <div key={teacher.id} className={`p-3.5 sm:p-4 rounded-2xl border shadow-bubble flex flex-col gap-2.5 group transition-all ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-slate-100'}`}>
                          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div className={`w-10 h-10 rounded-xl flex flex-col items-center justify-center border shrink-0 shadow-inner ${isDark ? 'bg-slate-900 text-blue-400 border-slate-700' : 'bg-blue-50 text-blue-600 border-blue-100'}`}>
                                <User size={18} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <h5 className={`font-black font-noto text-xs sm:text-sm md:text-[15px] leading-snug break-words ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`} title={teacher.name}>{teacher.name}</h5>
                                <p className="text-[9px] sm:text-[10px] font-bold text-slate-500 uppercase tracking-wider mt-0.5 truncate">{teacher.designation || (lang === 'bn' ? 'শিক্ষক' : 'Teacher')}</p>
                              </div>
                            </div>
                            
                            <div className="grid grid-cols-5 gap-1.5 w-full sm:w-48 shrink-0">
                              <div className={`px-1 py-1.5 rounded-lg flex flex-col items-center justify-center text-center transition-all ${isDark ? 'bg-slate-900/50' : 'bg-slate-50'} border ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                                <span className={`text-[7px] font-black uppercase tracking-widest ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>P</span>
                                <span className="text-[11px] font-black text-emerald-500">{presentCount}</span>
                              </div>
                              <div className={`px-1 py-1.5 rounded-lg flex flex-col items-center justify-center text-center transition-all ${isDark ? 'bg-slate-900/50' : 'bg-slate-50'} border ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                                <span className={`text-[7px] font-black uppercase tracking-widest ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>A</span>
                                <span className="text-[11px] font-black text-red-500">{absentCount}</span>
                              </div>
                              <div className={`px-1 py-1.5 rounded-lg flex flex-col items-center justify-center text-center transition-all ${isDark ? 'bg-slate-900/50' : 'bg-slate-50'} border ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                                <span className={`text-[7px] font-black uppercase tracking-widest ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>L</span>
                                <span className="text-[11px] font-black text-amber-500">{lateCount}</span>
                              </div>
                              <div className={`px-1 py-1.5 rounded-lg flex flex-col items-center justify-center text-center transition-all ${isDark ? 'bg-slate-900/50' : 'bg-slate-50'} border ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                                <span className={`text-[7px] font-black uppercase tracking-widest ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>H</span>
                                <span className="text-[11px] font-black text-purple-500">{halfDayCount}</span>
                              </div>
                              <div className={`px-1 py-1.5 rounded-lg flex flex-col items-center justify-center text-center transition-all ${isDark ? 'bg-slate-900/50' : 'bg-slate-50'} border ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                                <span className={`text-[7px] font-black uppercase tracking-widest ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>LV</span>
                                <span className="text-[11px] font-black text-indigo-500">{leaveCount}</span>
                              </div>
                            </div>
                          </div>

                          {reportType === 'daily' && (dailyArrival || dailyDeparture) && (
                            <div className={`pt-2 border-t flex flex-wrap items-center gap-1.5 text-[10px] font-black font-noto ${
                              isDark ? 'border-slate-700/70' : 'border-slate-100'
                            }`}>
                              {dailyArrival && (
                                <span className={`px-2 py-0.5 rounded-md whitespace-nowrap ${
                                  isDark ? 'bg-emerald-900/40 text-emerald-300 border border-emerald-800/50' : 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                                }`}>
                                  {lang === 'bn' ? `প্রবেশ: ${formatTeacherPunchTime(dailyArrival)}` : `In: ${formatTeacherPunchTime(dailyArrival)}`}
                                </span>
                              )}
                              {dailyDeparture && (
                                <span className={`px-2 py-0.5 rounded-md whitespace-nowrap ${
                                  isDark ? 'bg-rose-900/40 text-rose-300 border border-rose-800/50' : 'bg-rose-50 text-rose-700 border border-rose-200/70'
                                }`}>
                                  {lang === 'bn' ? `ছুটি: ${formatTeacherPunchTime(dailyDeparture)}` : `Out: ${formatTeacherPunchTime(dailyDeparture)}`}
                                </span>
                              )}
                              {dailyDuration && (
                                <span className={`px-2 py-0.5 rounded-md whitespace-nowrap ${
                                  isDark ? 'bg-indigo-900/40 text-indigo-300 border border-indigo-800/50' : 'bg-indigo-50 text-indigo-700 border border-indigo-200/70'
                                }`}>
                                  {lang === 'bn' ? `মোট: ${dailyDuration}` : `Total: ${dailyDuration}`}
                                </span>
                              )}
                            </div>
                          )}

                          {showSessionBreakdown && (
                            <div className={`pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold font-noto ${
                              isDark ? 'border-slate-700/70 text-slate-300' : 'border-slate-100 text-slate-600'
                            }`}>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                {sessionSummaries.filter((s) => s.total > 0).map((s, idx) => (
                                  <span key={s.id} className="inline-flex items-center gap-1">
                                    {idx > 0 && <span className="opacity-35">•</span>}
                                    <span>{s.name}:</span>
                                    <span className="font-black text-purple-600 dark:text-purple-300">{s.present}/{s.total}</span>
                                  </span>
                                ))}
                              </div>
                              <span className={`px-2 py-0.5 rounded-md font-black shrink-0 ${
                                isDark ? 'bg-purple-900/40 text-purple-300' : 'bg-purple-50 text-purple-700'
                              }`}>
                                {lang === 'bn'
                                  ? `মোট সেশন: ${totalPresentSessions}/${totalExpectedSessions}`
                                  : `Sessions: ${totalPresentSessions}/${totalExpectedSessions}`}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <TeacherPayrollManager
          madrasah={madrasah}
          lang={lang}
          role={role}
        />
      )}
        </>
        )}
      </div>

      {/* Add/Edit Modal */}
      <AnimatePresence>
        {(showAddModal || showEditModal) && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setShowAddModal(false);
                setShowEditModal(false);
              }}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className={`w-full max-w-lg rounded-[3rem] shadow-2xl relative overflow-hidden flex flex-col max-h-[90vh] ${isDark ? "bg-slate-900" : "bg-white"}`}
            >
              <div
                className={`p-6 border-b flex items-center justify-between shrink-0 ${isDark ? "border-slate-800" : "border-slate-100"}`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center ${isDark ? "bg-blue-900/20 text-blue-400" : "bg-blue-50 text-blue-600"}`}
                  >
                    {showAddModal ? (
                      <UserPlus size={20} />
                    ) : (
                      <Edit3 size={20} />
                    )}
                  </div>
                  <h2
                    className={`text-xl font-black font-noto ${isDark ? "text-white" : "text-slate-900"}`}
                  >
                    {showAddModal
                      ? t("add_teacher", lang)
                      : t("edit_teacher", lang)}
                  </h2>
                </div>
                <button
                  onClick={() => {
                    setShowAddModal(false);
                    setShowEditModal(false);
                  }}
                  className={`w-10 h-10 rounded-xl text-slate-400 flex items-center justify-center active:scale-90 transition-all ${isDark ? "bg-slate-800" : "bg-slate-50"}`}
                >
                  <X size={20} />
                </button>
              </div>

              <form
                onSubmit={showAddModal ? handleAddTeacher : handleUpdateTeacher}
                className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar pb-20"
              >
                {error && (
                  <div
                    className={`border p-4 rounded-2xl flex items-center gap-3 text-xs font-bold ${isDark ? "bg-red-900/20 border-red-900/30 text-red-400" : "bg-red-50 border-red-100 text-red-600"}`}
                  >
                    <AlertCircle size={18} />
                    {error}
                  </div>
                )}

                <div className="flex items-center gap-4 px-2">
                  <div className={`w-16 h-16 rounded-2xl border-2 overflow-hidden flex items-center justify-center shrink-0 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-blue-50 border-blue-100'}`}>
                    {photoPreviewUrl ? (
                      <img src={photoPreviewUrl} alt="Teacher" className="w-full h-full object-cover" />
                    ) : (
                      <User size={28} className="text-blue-400" />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm">
                      <Camera size={14} />
                      <span>{photoPreviewUrl ? (lang === 'bn' ? 'ছবি পরিবর্তন করুন' : 'Change Photo') : (lang === 'bn' ? 'শিক্ষকের ছবি যুক্ত করুন' : 'Add Teacher Photo')}</span>
                      <input type="file" accept="image/*" className="hidden" onChange={handleModalPhotoChange} />
                    </label>
                    <p className="text-[10px] font-bold text-slate-400">
                      {lang === 'bn' ? 'ঐচ্ছিক (সর্বোচ্চ সাইজ অটো-কম্প্রেস হবে)' : 'Optional (auto-compressed)'}
                    </p>
                  </div>
                </div>

                <div className="space-y-5">
                  <div className="flex items-center gap-3 px-2">
                    <div className="w-1.5 h-5 bg-[#2563EB] rounded-full" />
                    <h3 className={`text-[11px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E3A8A]'} uppercase tracking-widest`}>
                      {lang === 'bn' ? 'প্রাথমিক তথ্য' : 'Basic Information'}
                    </h3>
                  </div>
                  
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <CreditCard size={11} className="text-[#2563EB]" /> 
                        {lang === 'bn' ? 'আইডি নম্বর' : 'Teacher ID No'}
                      </label>
                      <input
                        type="text"
                        placeholder={lang === 'bn' ? "যেমন: T-101 বা 101" : "e.g. T-101 or 101"}
                        className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                        value={formData.teacher_id_number || ""}
                        onChange={(e) =>
                          setFormData({ ...formData, teacher_id_number: e.target.value })
                        }
                      />
                    </div>

                    {Boolean((madrasah?.config_json as any)?.modules?.biometric_device_sync !== false) && (
                      <div className="space-y-2">
                        <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                          <CreditCard size={11} className="text-[#2563EB]" /> 
                          {lang === 'bn' ? 'বায়োমেট্রিক আইডি' : 'Biometric ID'}
                        </label>
                        <input
                          type="text"
                          placeholder={lang === 'bn' ? "মেশিনের আইডি (যেমন: 101)" : "Machine ID (e.g. 101)"}
                          className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                          value={formData.biometric_id || ""}
                          onChange={(e) =>
                            setFormData({ ...formData, biometric_id: e.target.value })
                          }
                        />
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <User size={11} className="text-[#2563EB]" /> 
                        {t("teacher_name", lang)}
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Full Name"
                        className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                        value={formData.name || ""}
                        onChange={(e) =>
                          setFormData({ ...formData, name: e.target.value })
                        }
                      />
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <Briefcase size={11} className="text-[#2563EB]" /> 
                        {t("designation", lang)}
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Senior Teacher"
                        className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                        value={formData.designation || ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            designation: e.target.value,
                          })
                        }
                      />
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <GraduationCap size={12} className="text-[#2563EB]" />
                        {lang === 'bn' ? 'শিক্ষাগত যোগ্যতা (ঐচ্ছিক)' : 'Educational Qualification (Optional)'}
                      </label>
                      <input
                        type="text"
                        placeholder={
                          madrasah?.institution_type === 'school' ||
                          madrasah?.institution_type === 'kindergarten' ||
                          madrasah?.institution_type === 'choching'
                            ? 'উদা: এম.এসসি / বি.এ (অনার্স) / বি.এড'
                            : 'উদা: দাওরায়ে হাদিস / মুফতি / হাফেজ / কামিল'
                        }
                        className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                        value={formData.qualification || ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            qualification: e.target.value,
                          })
                        }
                      />
                    </div>

                    {isCoaching && (
                      <div className="space-y-2 lg:col-span-2">
                        <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                          <span className="font-bold text-indigo-500">৳</span>
                          {lang === 'bn' ? 'বেতন ধরন (Salary Type)' : 'Salary Type'}
                        </label>
                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={() => setFormData({ ...formData, salary_type: 'monthly' })}
                            className={`h-[48px] px-3 rounded-[1.1rem] border-2 text-xs font-black font-noto transition-all flex items-center justify-center gap-1.5 ${
                              formData.salary_type === 'monthly'
                                ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-md'
                                : isDark
                                  ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-blue-500/50'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-300'
                            }`}
                          >
                            {lang === 'bn' ? 'মাসিক ফিক্সড (Monthly)' : 'Monthly Fixed'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setFormData({ ...formData, salary_type: 'per_class' })}
                            className={`h-[48px] px-3 rounded-[1.1rem] border-2 text-xs font-black font-noto transition-all flex items-center justify-center gap-1.5 ${
                              formData.salary_type === 'per_class'
                                ? 'bg-indigo-600 border-indigo-600 text-white shadow-md'
                                : isDark
                                  ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-indigo-500/50'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300'
                            }`}
                          >
                            {lang === 'bn' ? 'প্রতি ক্লাস / লেকচার' : 'Per Class / Lecture'}
                          </button>
                        </div>
                      </div>
                    )}

                    {(!isCoaching || formData.salary_type !== 'per_class') ? (
                      <div className="space-y-2">
                        <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                          <span className="font-bold text-[#2563EB]">৳</span> 
                          {lang === 'bn' ? 'বেসিক স্যালারি' : 'Basic Salary'}
                        </label>
                        <input
                          type="number"
                          placeholder="Amount"
                          className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                          value={formData.basic_salary || ""}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              basic_salary: e.target.value,
                            })
                          }
                        />
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                          <span className="font-bold text-indigo-500">৳</span>
                          {lang === 'bn' ? 'প্রতি ক্লাস রেট (৳)' : 'Per Class Rate (BDT)'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          placeholder={lang === 'bn' ? 'উদা: ৫০০' : 'e.g. 500'}
                          className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-indigo-700/70 text-white placeholder:text-slate-500 focus:border-indigo-500' : 'bg-indigo-50/40 border-indigo-200 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-indigo-500/10 transition-all shadow-sm`}
                          value={formData.per_class_rate || ""}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              per_class_rate: e.target.value,
                            })
                          }
                        />
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <Smartphone size={11} className="text-[#2563EB]" /> 
                        {t("phone", lang)}
                      </label>
                      <input
                        type="tel"
                        required
                        placeholder="Mobile Number"
                        className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                        value={formData.phone || ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            phone: e.target.value,
                          })
                        }
                      />
                    </div>
                    
                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <Check size={11} className="text-[#2563EB]" /> 
                        {lang === 'bn' ? 'ঠিকানা' : 'Address'}
                      </label>
                      <input
                        type="text"
                        placeholder="Full Address"
                        className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                        value={formData.address || ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            address: e.target.value,
                          })
                        }
                      />
                    </div>
                    
                    <SmartDatePicker
                      label={lang === 'bn' ? 'জয়েন ডেট' : 'Join Date'}
                      value={formData.join_date || ""}
                      onChange={(val) => setFormData({ ...formData, join_date: val })}
                      lang={lang}
                      isDark={isDark}
                    />
                    <SmartDatePicker
                      label={lang === 'bn' ? 'বিদায়ের তারিখ (যদি থাকে)' : 'Leave Date (Optional)'}
                      value={formData.leave_date || ""}
                      onChange={(val) => setFormData({ ...formData, leave_date: val })}
                      lang={lang}
                      isDark={isDark}
                    />
                    
                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <ListOrdered size={11} className="text-[#2563EB]" /> 
                        {lang === 'bn' ? 'সিরিয়াল' : 'Sort Order'}
                      </label>
                      <input
                        type="number"
                        className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                        value={formData.sort_order ?? 0}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            sort_order: parseInt(e.target.value) || 0,
                          })
                        }
                      />
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <Lock size={11} className="text-[#2563EB]" /> 
                        {t("password", lang)}
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? "text" : "password"}
                          required={showAddModal}
                          placeholder={
                            showEditModal ? "Leave blank to keep current" : "Set password"
                          }
                          className={`w-full h-[54px] px-5 pr-12 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`}
                          value={formData.pin || ""}
                          onChange={(e) =>
                            setFormData({ ...formData, pin: e.target.value })
                          }
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className={`absolute right-4 top-1/2 -translate-y-1/2 rounded-full p-1.5 transition-colors ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-400 hover:bg-slate-200'}`}
                        >
                          {showPassword ? (
                            <EyeOff size={16} />
                          ) : (
                            <Eye size={16} />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Personal & ID Card Info (Optional) */}
                <div className={`rounded-[1.6rem] border p-4 sm:p-5 space-y-4 ${isDark ? 'bg-slate-900/60 border-slate-700/80' : 'bg-slate-50/70 border-slate-200/80'}`}>
                  <h3 className={`text-[10px] font-black uppercase tracking-[0.18em] px-1 flex items-center gap-2 ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'}`}>
                    <CreditCard size={13} className="text-[#2563EB]" />
                    <span>{lang === 'bn' ? 'ব্যক্তিগত ও আইডি কার্ডের তথ্য (ঐচ্ছিক)' : 'Personal & ID Card Info (Optional)'}</span>
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <User size={11} className="text-[#2563EB]" />
                        {lang === 'bn' ? 'পিতার নাম' : "Father's Name"}
                      </label>
                      <input
                        type="text"
                        placeholder={lang === 'bn' ? 'পিতার নাম লিখুন' : "Enter father's name"}
                        className={`w-full h-[50px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.1rem] outline-none font-bold text-sm focus:ring-4 focus:ring-[#2563EB]/5 transition-all`}
                        value={formData.father_name || ""}
                        onChange={(e) => setFormData({ ...formData, father_name: e.target.value })}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <User size={11} className="text-[#2563EB]" />
                        {lang === 'bn' ? 'মাতার নাম' : "Mother's Name"}
                      </label>
                      <input
                        type="text"
                        placeholder={lang === 'bn' ? 'মাতার নাম লিখুন' : "Enter mother's name"}
                        className={`w-full h-[50px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.1rem] outline-none font-bold text-sm focus:ring-4 focus:ring-[#2563EB]/5 transition-all`}
                        value={formData.mother_name || ""}
                        onChange={(e) => setFormData({ ...formData, mother_name: e.target.value })}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <Calendar size={11} className="text-[#2563EB]" />
                        {lang === 'bn' ? 'জন্ম তারিখ' : 'Date of Birth'}
                      </label>
                      <input
                        type="date"
                        className={`w-full h-[50px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.1rem] outline-none font-bold text-sm focus:ring-4 focus:ring-[#2563EB]/5 transition-all`}
                        value={formData.date_of_birth || ""}
                        onChange={(e) => setFormData({ ...formData, date_of_birth: e.target.value })}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <Droplet size={11} className="text-red-500" />
                        {lang === 'bn' ? 'রক্তের গ্রুপ' : 'Blood Group'}
                      </label>
                      <select
                        className={`w-full h-[50px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.1rem] outline-none font-bold text-sm focus:ring-4 focus:ring-[#2563EB]/5 transition-all`}
                        value={formData.blood_group || ""}
                        onChange={(e) => setFormData({ ...formData, blood_group: e.target.value })}
                      >
                        <option value="">{lang === 'bn' ? 'নির্বাচন করুন' : 'Select'}</option>
                        <option value="A+">A+</option>
                        <option value="A-">A-</option>
                        <option value="B+">B+</option>
                        <option value="B-">B-</option>
                        <option value="O+">O+</option>
                        <option value="O-">O-</option>
                        <option value="AB+">AB+</option>
                        <option value="AB-">AB-</option>
                      </select>
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <Users size={11} className="text-[#2563EB]" />
                        {lang === 'bn' ? 'লিঙ্গ' : 'Gender'}
                      </label>
                      <select
                        className={`w-full h-[50px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.1rem] outline-none font-bold text-sm focus:ring-4 focus:ring-[#2563EB]/5 transition-all`}
                        value={formData.gender || ""}
                        onChange={(e) => setFormData({ ...formData, gender: e.target.value })}
                      >
                        <option value="">{lang === 'bn' ? 'নির্বাচন করুন' : 'Select'}</option>
                        <option value="male">{lang === 'bn' ? 'পুরুষ' : 'Male'}</option>
                        <option value="female">{lang === 'bn' ? 'মহিলা' : 'Female'}</option>
                      </select>
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <CreditCard size={11} className="text-[#2563EB]" />
                        {lang === 'bn' ? 'এনআইডি / জন্ম নিবন্ধন নম্বর' : 'NID / Birth Reg No'}
                      </label>
                      <input
                        type="text"
                        placeholder={lang === 'bn' ? 'এনআইডি নম্বর লিখুন' : 'Enter NID number'}
                        className={`w-full h-[50px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.1rem] outline-none font-bold text-sm focus:ring-4 focus:ring-[#2563EB]/5 transition-all`}
                        value={formData.nid_number || ""}
                        onChange={(e) => setFormData({ ...formData, nid_number: e.target.value })}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <PhoneCall size={11} className="text-[#2563EB]" />
                        {lang === 'bn' ? 'জরুরি মোবাইল নম্বর' : 'Emergency Phone'}
                      </label>
                      <input
                        type="tel"
                        placeholder={lang === 'bn' ? 'জরুরি যোগাযোগের নম্বর' : 'Emergency mobile number'}
                        className={`w-full h-[50px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.1rem] outline-none font-bold text-sm focus:ring-4 focus:ring-[#2563EB]/5 transition-all`}
                        value={formData.emergency_phone || ""}
                        onChange={(e) => setFormData({ ...formData, emergency_phone: e.target.value })}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                        <Mail size={11} className="text-[#2563EB]" />
                        {lang === 'bn' ? 'ইমেইল' : 'Email'}
                      </label>
                      <input
                        type="email"
                        placeholder={lang === 'bn' ? 'ইমেইল ঠিকানা' : 'Email address'}
                        className={`w-full h-[50px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.1rem] outline-none font-bold text-sm focus:ring-4 focus:ring-[#2563EB]/5 transition-all`}
                        value={formData.email || ""}
                        onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] px-1">
                    {t("permissions", lang)}
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    {[
                      {
                        key: "can_manage_students",
                        label: t("permissions_students", lang),
                        icon: <Users size={14} />,
                      },
                      {
                        key: "can_upload_student_photos",
                        label:
                          lang === "bn"
                            ? "শিক্ষার্থীর ছবি আপলোড"
                            : "Upload Student Photos",
                        icon: <Camera size={14} />,
                        module: "student_photo",
                      },
                      {
                        key: "can_manage_attendance",
                        label: t("permissions_attendance", lang),
                        icon: <ClipboardCheck size={14} />,
                        module: "attendance",
                      },
                      {
                        key: "can_manage_exams",
                        label: t("permissions_exams", lang),
                        icon: <GraduationCap size={14} />,
                        module: "results",
                      },
                      {
                        key: "can_manage_accounting",
                        label: t("permissions_accounting", lang),
                        icon: <Save size={14} />,
                        module: "accounting",
                      },
                      {
                        key: "can_send_sms",
                        label: t("permissions_sms", lang),
                        icon: <MessageSquare size={14} />,
                        module: "sms",
                      },
                      {
                        key: "can_send_messages",
                        label: lang === "bn" ? "বার্তা পাঠান" : "Send Messages",
                        icon: <MessageSquare size={14} />,
                        module: "parent_portal",
                      },
                      {
                        key: "can_manage_classes",
                        label:
                          lang === "bn"
                            ? "শ্রেণি ব্যবস্থাপনা"
                            : "Manage Classes",
                        icon: <Layout size={14} />,
                      },
                      {
                        key: "can_use_voice_call",
                        label:
                          lang === "bn" ? "ভয়েস কল ব্যবহার" : "Use Voice Call",
                        icon: <Smartphone size={14} />,
                        module: "voice_broadcast",
                      },
                      {
                        key: "can_manage_teachers",
                        label:
                          lang === "bn"
                            ? "শিক্ষক ব্যবস্থাপনা"
                            : "Manage Teachers",
                        icon: <UserCheck size={14} />,
                      },
                      {
                        key: "can_manage_settings",
                        label:
                          lang === "bn"
                            ? "সেটিংস ব্যবস্থাপনা"
                            : "Manage Settings",
                        icon: <Settings size={14} />,
                      },
                      {
                        key: "can_view_reports",
                        label: lang === "bn" ? "হিসাব রিপোর্ট দেখা" : "View Financial Reports",
                        icon: <TrendingUp size={14} />,
                        module: "accounting",
                      },
                      {
                        key: "can_manage_hostel",
                        label: lang === "bn" ? "হোস্টেল ও মিল হাজিরা" : "Hostel & Meal Attendance",
                        icon: <BedDouble size={14} />,
                        module: "hostel_management",
                      },
                      {
                        key: "is_hostel_kitchen",
                        label: lang === "bn" ? "বাবুর্চি / কিচেন ড্যাশবোর্ড" : "Cook Kitchen View",
                        icon: <Utensils size={14} />,
                        module: "hostel_management",
                      },
                      {
                        key: "can_manage_hifz",
                        label: lang === "bn" ? "হিফজ ও সবক ট্র্যাকার" : "Hifz & Sabaq Tracker",
                        icon: <BookOpen size={14} />,
                        module: "hifz_tracker",
                        strictOptIn: true,
                      },
                      {
                        key: "can_manage_library",
                        label: lang === "bn" ? "লাইব্রেরি ব্যবস্থাপনা" : "Library Management",
                        icon: <Library size={14} />,
                        module: "library",
                        strictOptIn: true,
                      },
                      {
                        key: "can_manage_id_cards",
                        label: lang === "bn" ? "আইডি কার্ড তৈরি ও ডাউনলোড" : "ID Card Generation",
                        icon: <CreditCard size={14} />,
                        module: "id_cards",
                        strictOptIn: true,
                      },
                      {
                        key: "can_manage_routine",
                        label: lang === "bn" ? "ক্লাস রুটিন ও ক্যালেন্ডার" : "Class Routine & Calendar",
                        icon: <Calendar size={14} />,
                        module: "class_routine",
                        strictOptIn: true,
                      },
                      {
                        key: "can_use_qr_attendance",
                        label: lang === "bn" ? "QR স্ক্যান হাজিরা" : "QR Scan Attendance",
                        icon: <QrCode size={14} />,
                        module: "qr_attendance",
                        strictOptIn: true,
                      },
                      {
                        key: "can_manage_homework",
                        label: lang === "bn" ? "হোমওয়ার্ক চেক ও রিপোর্ট" : "Homework Check & Reports",
                        icon: <ClipboardCheck size={14} />,
                        module: "messages",
                      },
                      {
                        key: "can_manage_website",
                        label: lang === "bn" ? "পাবলিক ওয়েবসাইট ও নোটিশ" : "Public Website & Notices",
                        icon: <Globe size={14} />,
                        module: "public_website",
                        strictOptIn: true,
                      },
                    ].filter((perm: any) => {
                      if (role === 'super_admin') return true;

                      // 1. Check Institution Modules
                      const modules: Record<string, any> = (madrasah?.config_json?.modules as any) || {};
                      if (perm.module === 'hostel_management' || perm.strictOptIn) {
                        if (modules[perm.module] !== true) return false;
                      } else if (perm.module && modules[perm.module] === false) {
                        return false;
                      }

                      // 2. Check current user's permissions
                      // If the current user is a teacher, they can only grant what they have.
                      if (role === 'teacher') {
                        return !!profile?.permissions?.[perm.key as keyof TeacherPermissions];
                      }
                      
                      // If the current user is a madrasah_admin, they are restricted by modules (already checked)
                      // and potentially by their own profile.permissions if the Super Admin set them.
                      if (role === 'madrasah_admin') {
                        if (profile?.permissions && typeof profile.permissions === 'object' && perm.key in profile.permissions) {
                           return !!(profile.permissions as any)[perm.key];
                        }
                        return true;
                      }

                      return true;
                    }).map((perm) => (
                      <motion.label
                        key={perm.key}
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        className={`flex items-center justify-between p-4 rounded-2xl border cursor-pointer transition-all ${permissions[perm.key as keyof TeacherPermissions] ? (isDark ? "bg-blue-900/20 border-blue-900/50" : "bg-blue-50 border-blue-200 shadow-sm") : isDark ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-100"}`}
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors ${permissions[perm.key as keyof TeacherPermissions] ? (isDark ? "bg-blue-500/20 text-blue-400" : "bg-blue-100 text-blue-600") : isDark ? "bg-slate-700 text-slate-400" : "bg-slate-200 text-slate-500"}`}
                          >
                            {perm.icon}
                          </div>
                          <span
                            className={`text-xs font-bold ${isDark ? "text-slate-200" : "text-slate-700"}`}
                          >
                            {perm.label}
                          </span>
                        </div>
                        <div
                          className={`w-10 h-6 rounded-full p-1 transition-colors duration-300 ${permissions[perm.key as keyof TeacherPermissions] ? "bg-blue-600" : "bg-slate-300 dark:bg-slate-700"}`}
                        >
                          <div
                            className={`w-4 h-4 bg-white rounded-full transition-transform duration-300 ${permissions[perm.key as keyof TeacherPermissions] ? "translate-x-4" : "translate-x-0"}`}
                          />
                        </div>
                        <input
                          type="checkbox"
                          className="hidden"
                          checked={
                            !!permissions[perm.key as keyof TeacherPermissions]
                          }
                          onChange={(e) => {
                            const checked = e.target.checked;
                            const nextPerms: Partial<TeacherPermissions> = {
                              ...permissions,
                              [perm.key]: checked,
                            };
                            // Mutual exclusion with corresponding View-Only flags
                            if (checked && perm.key === "can_manage_accounting") {
                              nextPerms.can_view_accounting_only = false;
                            } else if (checked && perm.key === "can_manage_students") {
                              nextPerms.can_view_students_only = false;
                            } else if (checked && perm.key === "can_manage_exams") {
                              nextPerms.can_view_results_only = false;
                            }
                            setPermissions(nextPerms);
                          }}
                        />
                      </motion.label>
                    ))}
                  </div>

                  {/* View-Only Mode Permissions Sub-Section */}
                  <div
                    className={`pt-4 mt-2 border-t space-y-3 ${
                      isDark ? "border-slate-800" : "border-slate-200"
                    }`}
                  >
                    <div className="flex items-center gap-2 px-1">
                      <Eye size={13} className="text-amber-500" />
                      <h4 className="text-[10px] font-black text-amber-600 dark:text-amber-400 uppercase tracking-[0.18em]">
                        {lang === "bn"
                          ? "শুধু দেখার অনুমতি (View-Only Mode)"
                          : "View-Only Mode Permissions"}
                      </h4>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        {
                          key: "can_view_accounting_only",
                          conflictsWith: "can_manage_accounting",
                          label:
                            lang === "bn"
                              ? "হিসাব ও ফি শুধু দেখা (আদায়/এডিট বন্ধ)"
                              : "View Accounting & Fees Only",
                          module: "accounting",
                        },
                        {
                          key: "can_view_students_only",
                          conflictsWith: "can_manage_students",
                          label:
                            lang === "bn"
                              ? "শিক্ষার্থী শুধু দেখা (ভর্তি/এডিট বন্ধ)"
                              : "View Students Only",
                        },
                        {
                          key: "can_view_results_only",
                          conflictsWith: "can_manage_exams",
                          label:
                            lang === "bn"
                              ? "রেজাল্ট শুধু দেখা (নম্বর এডিট বন্ধ)"
                              : "View Results Only",
                          module: "results",
                        },
                      ]
                        .filter((perm) => {
                          if (role === "super_admin") return true;
                          const modules: Record<string, any> =
                            (madrasah?.config_json?.modules as any) || {};
                          if (perm.module && modules[perm.module] === false) return false;
                          if (role === "teacher") {
                            return (
                              !!profile?.permissions?.[perm.key as keyof TeacherPermissions] ||
                              !!profile?.permissions?.[perm.conflictsWith as keyof TeacherPermissions]
                            );
                          }
                          return true;
                        })
                        .map((perm) => {
                          const isChecked = !!permissions[perm.key as keyof TeacherPermissions];
                          return (
                            <motion.label
                              key={perm.key}
                              whileHover={{ scale: 1.02 }}
                              whileTap={{ scale: 0.98 }}
                              className={`flex items-center justify-between gap-2 p-3.5 rounded-2xl border cursor-pointer transition-all ${
                                isChecked
                                  ? isDark
                                    ? "bg-amber-900/20 border-amber-500/40"
                                    : "bg-amber-50 border-amber-200 shadow-sm"
                                  : isDark
                                  ? "bg-slate-800 border-slate-700"
                                  : "bg-slate-50 border-slate-100"
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div
                                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                                    isChecked
                                      ? isDark
                                        ? "bg-amber-500/20 text-amber-400"
                                        : "bg-amber-100 text-amber-600"
                                      : isDark
                                      ? "bg-slate-700 text-slate-400"
                                      : "bg-slate-200 text-slate-500"
                                  }`}
                                >
                                  <Eye size={14} />
                                </div>
                                <span
                                  className={`text-xs font-bold leading-snug ${
                                    isDark ? "text-slate-200" : "text-slate-700"
                                  }`}
                                >
                                  {perm.label}
                                </span>
                              </div>
                              <div
                                className={`w-10 h-6 rounded-full p-1 shrink-0 transition-colors duration-300 ${
                                  isChecked ? "bg-amber-500" : "bg-slate-300 dark:bg-slate-700"
                                }`}
                              >
                                <div
                                  className={`w-4 h-4 bg-white rounded-full transition-transform duration-300 ${
                                    isChecked ? "translate-x-4" : "translate-x-0"
                                  }`}
                                />
                              </div>
                              <input
                                type="checkbox"
                                className="hidden"
                                checked={isChecked}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  const nextPerms: Partial<TeacherPermissions> = {
                                    ...permissions,
                                    [perm.key]: checked,
                                  };
                                  if (checked && perm.conflictsWith) {
                                    (nextPerms as any)[perm.conflictsWith] = false;
                                    if (perm.conflictsWith === "can_manage_exams") {
                                      nextPerms.can_manage_results = false;
                                    }
                                  }
                                  setPermissions(nextPerms);
                                }}
                              />
                            </motion.label>
                          );
                        })}
                    </div>
                  </div>
                </div>

                {teacherMultiSessionEnabled && teacherSessions.length > 0 && (
                  <div className="space-y-4">
                    <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] px-1">
                      {lang === "bn"
                        ? "শিক্ষকের ক্লাস সেশন (কোন কোন বেলা)"
                        : "Teacher Class Sessions"}
                    </h3>
                    <div
                      className={`p-4 rounded-[2rem] border ${isDark ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-100"}`}
                    >
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-4 px-1">
                        {lang === "bn"
                          ? "কিছু সিলেক্ট না করলে শিক্ষক সব সেশনেই দেখাবেন"
                          : "Leave unselected to include this teacher in all sessions"}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {teacherSessions.map((sess) => {
                          const currentAssigned = Array.isArray(permissions.assigned_sessions)
                            ? permissions.assigned_sessions
                            : [];
                          const isSelected = currentAssigned.includes(sess.id);
                          return (
                            <button
                              key={sess.id}
                              type="button"
                              onClick={() => {
                                const next = isSelected
                                  ? currentAssigned.filter((id) => id !== sess.id)
                                  : [...currentAssigned, sess.id];
                                setPermissions({
                                  ...permissions,
                                  assigned_sessions: next,
                                });
                              }}
                              className={`px-4 py-2.5 rounded-2xl text-xs font-black border transition-all flex items-center gap-2 ${
                                isSelected
                                  ? "bg-primary text-white border-primary shadow-md shadow-primary/20"
                                  : isDark
                                    ? "bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500"
                                    : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                              }`}
                            >
                              {isSelected ? (
                                <CheckCircle2 size={14} className="shrink-0" />
                              ) : (
                                <Layers size={14} className="shrink-0 opacity-60" />
                              )}
                              <span>{sess.name}</span>
                            </button>
                          );
                        })}
                        {(permissions.assigned_sessions?.length || 0) > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPermissions({
                                ...permissions,
                                assigned_sessions: [],
                              })
                            }
                            className={`px-3 py-2 rounded-2xl text-[10px] font-black border transition-all ${
                              isDark
                                ? "bg-slate-900/60 text-slate-400 border-slate-700 hover:text-white"
                                : "bg-white text-slate-500 border-slate-200 hover:text-slate-800"
                            }`}
                          >
                            {lang === "bn" ? "সব সেশন" : "All Sessions"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-4">
                  <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] px-1">
                    {lang === "bn"
                      ? "শ্রেণি ভিত্তিক পারমিশন"
                      : "Class Based Permissions"}
                  </h3>
                  <div
                    className={`p-4 rounded-[2rem] border ${isDark ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-100"}`}
                  >
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-4 px-1">
                      {lang === "bn"
                        ? "শিক্ষক কোন কোন শ্রেণির তথ্য দেখতে পারবেন?"
                        : "Which classes can this teacher access?"}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {classes.filter(cls => {
                        if (role === 'super_admin' || role === 'madrasah_admin') return true;
                        if (!profile?.permissions?.allowed_classes || profile.permissions.allowed_classes.length === 0) return true;
                        return profile.permissions.allowed_classes.includes(cls.id);
                      }).map((cls) => {
                        const isSelected =
                          permissions.allowed_classes?.includes(cls.id);
                        return (
                          <button
                            key={cls.id}
                            type="button"
                            onClick={() => {
                              const current = permissions.allowed_classes || [];
                              const next = isSelected
                                ? current.filter((id) => id !== cls.id)
                                : [...current, cls.id];
                              setPermissions({
                                ...permissions,
                                allowed_classes: next,
                              });
                            }}
                            className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-[11px] font-bold transition-all ${isSelected ? (isDark ? "bg-blue-900/30 border-blue-500 text-blue-400" : "bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-600/20") : isDark ? "bg-slate-900 border-slate-700 text-slate-400" : "bg-white border-slate-200 text-slate-600"}`}
                          >
                            {isSelected ? (
                              <CheckCircle2 size={14} />
                            ) : (
                              <BookOpen size={14} />
                            )}
                            <span className="truncate">{cls.class_name}</span>
                          </button>
                        );
                      })}
                    </div>
                    {classes.length === 0 && (
                      <p className="text-center py-4 text-xs font-bold text-slate-400 italic">
                        {lang === "bn"
                          ? "কোনো শ্রেণি পাওয়া যায়নি"
                          : "No classes found"}
                      </p>
                    )}
                  </div>
                </div>

                <div className="pt-4 shrink-0">
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-5 bg-blue-600 text-white font-black rounded-2xl shadow-xl shadow-blue-600/20 flex items-center justify-center gap-3 text-sm uppercase tracking-[0.2em] active:scale-95 transition-all disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="animate-spin" size={20} />
                    ) : (
                      <>
                        <Save size={20} /> {t("save", lang)}
                      </>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal - PORTALED */}
      {deleteModal.show &&
        createPortal(
          <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300 z-[100]">
            <div
              className={`${isDark ? "bg-slate-800 border-slate-700" : "bg-white border-slate-50"} w-full max-w-sm rounded-[3.5rem] p-8 text-center shadow-2xl border animate-in zoom-in-95 duration-500 relative overflow-hidden`}
            >
              <div
                className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6 bg-red-50 text-red-500 border-red-100 border-4 shadow-inner`}
              >
                <Trash2 size={32} strokeWidth={2.5} />
              </div>
              <h3
                className={`text-xl font-black font-noto leading-tight tracking-tight mb-2 ${isDark ? "text-white" : "text-[#1E3A8A]"}`}
              >
                {lang === "bn" ? "শিক্ষক ডিলিট করবেন?" : "Delete Teacher?"}
              </h3>
              <p className="text-xs font-bold text-slate-400 font-noto px-2 leading-relaxed mb-8">
                {lang === "bn"
                  ? "এই শিক্ষকের সমস্ত তথ্য মুছে যাবে। এই কাজটি আর পরিবর্তন করা যাবে না।"
                  : "All information for this teacher will be deleted. This action cannot be undone."}
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() =>
                    setDeleteModal({ show: false, teacherId: null })
                  }
                  className={`flex-1 py-4 font-black rounded-2xl text-xs uppercase tracking-widest transition-all ${isDark ? "bg-slate-700 text-slate-300 hover:bg-slate-600" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}
                >
                  {lang === "bn" ? "বাতিল" : "Cancel"}
                </button>
                <button
                  onClick={() =>
                    deleteModal.teacherId &&
                    handleDeleteTeacher(deleteModal.teacherId)
                  }
                  className="flex-1 py-4 bg-red-500 hover:bg-red-600 text-white font-black rounded-2xl text-xs uppercase tracking-widest shadow-lg shadow-red-500/30 transition-all active:scale-95"
                >
                  {lang === "bn" ? "ডিলিট করুন" : "Delete"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Salary Payment Modal */}
      <AnimatePresence>
        {paymentModal.show && paymentModal.teacher && (
          <div key="salary-payment-modal" className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
             <motion.div
               initial={{ opacity: 0 }}
               animate={{ opacity: 1 }}
               exit={{ opacity: 0 }}
               onClick={() => setPaymentModal({show: false, teacher: null, amount: ""})}
               className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
             />
             <motion.div
               initial={{ opacity: 0, scale: 0.9, y: 20 }}
               animate={{ opacity: 1, scale: 1, y: 0 }}
               exit={{ opacity: 0, scale: 0.9, y: 20 }}
               className={`w-full max-w-sm rounded-[3.5rem] shadow-2xl relative overflow-hidden flex flex-col z-10 ${isDark ? "bg-slate-900 border border-slate-800" : "bg-white"}`}
             >
                <div className={`p-8 pb-6 border-b text-center ${isDark ? "border-slate-800" : "border-slate-100"}`}>
                   <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-500 border-4 border-emerald-100 shadow-inner flex items-center justify-center mx-auto mb-4">
                      <DollarSign size={28} strokeWidth={2.5} />
                   </div>
                   <h2 className={`text-xl font-black font-noto ${isDark ? "text-white" : "text-[#1E3A8A]"}`}>
                     {lang === 'bn' ? 'বেতন পরিশোধ' : 'Pay Salary'}
                   </h2>
                   <p className="text-xs font-bold text-slate-400 mt-2">
                     {paymentModal.teacher.name}
                   </p>
                </div>
                <div className="p-8 space-y-6">
                   <div>
                     <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2 mb-2 block text-center">
                       {lang === 'bn' ? 'পরিমাণ (৳)' : 'Amount (৳)'}
                     </label>
                     <input
                       type="number"
                       min="0"
                       autoFocus
                       value={paymentModal.amount}
                       onChange={(e) => setPaymentModal(p => ({...p, amount: e.target.value}))}
                       className={`w-full h-16 text-center text-3xl font-black rounded-3xl outline-none transition-all ${isDark ? 'bg-slate-800 border-2 border-slate-700 text-emerald-400 focus:border-emerald-500/50' : 'bg-slate-50 border-2 border-slate-100 text-emerald-600 focus:border-emerald-400'}`}
                     />
                     <p className="text-[9px] text-center text-slate-400 mt-2 font-bold uppercase tracking-widest">
                       {lang === 'bn' ? 'পরিশোধের পরিমাণ লিখুন' : 'Enter payment amount'}
                     </p>
                   </div>
                   <div className="flex gap-3">
                     <button
                       onClick={() => setPaymentModal({show: false, teacher: null, amount: ""})}
                       className={`flex-1 py-4 font-black rounded-2xl text-xs uppercase tracking-widest transition-all ${isDark ? "bg-slate-800 text-slate-400 hover:bg-slate-700" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}
                     >
                       {lang === "bn" ? "বাতিল" : "Cancel"}
                     </button>
                     <button
                       onClick={handlePaySalary}
                       disabled={payingId === paymentModal.teacher.id || !paymentModal.amount || parseFloat(paymentModal.amount) <= 0}
                       className="flex-1 py-4 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 disabled:active:scale-100 text-white font-black rounded-2xl text-xs uppercase tracking-widest shadow-lg shadow-emerald-500/30 transition-all active:scale-95 flex items-center justify-center gap-2"
                     >
                       {payingId === paymentModal.teacher.id ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />}
                       {lang === "bn" ? "নিশ্চিত করুন" : "Confirm"}
                     </button>
                   </div>
                </div>
             </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Teacher Attendance Time, Late Grace & Multi-Session Duty Settings Modal */}
      <AnimatePresence>
        {showAttendanceSettingsModal && (
          <div key="teacher-attendance-settings-modal" className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !savingAttendanceSettings && setShowAttendanceSettingsModal(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 16 }}
              className={`w-full max-w-xl max-h-[90vh] rounded-3xl shadow-2xl relative overflow-hidden flex flex-col z-10 border ${
                isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'
              }`}
            >
              <div className={`px-6 py-5 border-b flex items-center justify-between gap-3 shrink-0 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${isDark ? 'bg-blue-900/30 text-blue-400' : 'bg-blue-50 text-[#2563EB]'}`}>
                    <Settings size={20} />
                  </div>
                  <div className="min-w-0">
                    <h3 className={`text-base font-black font-noto leading-snug ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                      {lang === 'bn' ? 'শিক্ষক হাজিরা সময় ও লেট সেটিংস' : 'Teacher Attendance Time & Late Settings'}
                    </h3>
                    <p className="text-[11px] font-bold text-slate-400 font-noto">
                      {lang === 'bn'
                        ? 'হাজিরার সময়, লেট গ্রেস, একাধিক সেশন ও শিক্ষকের ডিউটি শিফট এক জায়গায় সেট করুন'
                        : 'Configure time, late grace, multi-sessions & teacher duty shifts in one place'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => !savingAttendanceSettings && setShowAttendanceSettingsModal(false)}
                  className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
                    isDark ? 'bg-slate-800 text-slate-400 hover:text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                  }`}
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleSaveTeacherAttendanceSettings} className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1">
                {attendanceSettingsError && (
                  <div className={`p-3 rounded-xl border text-xs font-bold font-noto flex items-center gap-2 ${
                    isDark ? 'bg-red-950/50 border-red-800 text-red-300' : 'bg-red-50 border-red-200 text-red-600'
                  }`}>
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{attendanceSettingsError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className={`block text-xs font-black font-noto mb-1.5 ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                      {lang === 'bn' ? 'শুরুর সময়' : 'Start Time'}
                    </label>
                    <input
                      type="time"
                      required
                      value={draftTeacherStartTime}
                      onChange={(e) => setDraftTeacherStartTime(e.target.value)}
                      className={`w-full h-11 px-3 rounded-xl border-2 text-sm font-black outline-none transition-all ${
                        isDark
                          ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500/60'
                          : 'bg-slate-50 border-slate-200 text-[#1E3A8A] focus:border-blue-500/50 focus:bg-white'
                      }`}
                    />
                  </div>

                  <div>
                    <label className={`block text-xs font-black font-noto mb-1.5 ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                      {lang === 'bn' ? 'লেট গ্রেস (মিনিট)' : 'Late Grace (m)'}
                    </label>
                    <input
                      type="number"
                      required
                      min={0}
                      max={180}
                      value={draftTeacherLateGrace}
                      onChange={(e) => setDraftTeacherLateGrace(e.target.value)}
                      className={`w-full h-11 px-3 rounded-xl border-2 text-sm font-black outline-none transition-all ${
                        isDark
                          ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500/60'
                          : 'bg-slate-50 border-slate-200 text-[#1E3A8A] focus:border-blue-500/50 focus:bg-white'
                      }`}
                    />
                  </div>

                  <div>
                    <label className={`block text-xs font-black font-noto mb-1.5 ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                      {lang === 'bn' ? 'ছুটির সময়' : 'End Time'}
                    </label>
                    <input
                      type="time"
                      required
                      value={draftTeacherEndTime}
                      onChange={(e) => setDraftTeacherEndTime(e.target.value)}
                      className={`w-full h-11 px-3 rounded-xl border-2 text-sm font-black outline-none transition-all ${
                        isDark
                          ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500/60'
                          : 'bg-slate-50 border-slate-200 text-[#1E3A8A] focus:border-blue-500/50 focus:bg-white'
                      }`}
                    />
                  </div>
                </div>
                <p className="text-[10px] font-bold text-slate-400 font-noto -mt-3">
                  {lang === 'bn'
                    ? 'উদাহরণ: শুরুর সময় ০৮:০০ এবং গ্রেস ১০ মিনিট হলে ০৮:১১ বা তার পরে আসলে লেট গণ্য হবে।'
                    : 'Example: With 08:00 start and 10m grace, arriving at 08:11 or later counts as late.'}
                </p>

                {/* Integrated Multi-Session & Per-Teacher Duty Shifts Section */}
                <div className={`pt-4 border-t space-y-4 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                  <label className={`flex items-center justify-between gap-3 p-3.5 rounded-2xl border cursor-pointer transition-all ${
                    draftMultiSessionEnabled
                      ? (isDark ? 'bg-blue-950/35 border-blue-700/60' : 'bg-blue-50/70 border-blue-200')
                      : (isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200')
                  }`}>
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Layers size={18} className={draftMultiSessionEnabled ? 'text-[#2563EB] shrink-0' : 'text-slate-400 shrink-0'} />
                      <span className={`text-xs font-black font-noto leading-snug ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                        {lang === 'bn'
                          ? 'একাধিক সেশন চালু করুন (সকাল / দুপুর / বিকাল / রাত)'
                          : 'Enable Multi-Session Attendance (Morning / Noon / Afternoon / Night)'}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={draftMultiSessionEnabled}
                      onChange={(e) => setDraftMultiSessionEnabled(e.target.checked)}
                      className="w-5 h-5 rounded accent-[#2563EB] cursor-pointer shrink-0"
                    />
                  </label>

                  {draftMultiSessionEnabled && (
                    <div className="space-y-4 animate-in fade-in">
                      {/* Quick Presets */}
                      <div className="space-y-2">
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 font-noto">
                          {lang === 'bn' ? 'সেশন নির্বাচন / দ্রুত প্রিসেট' : 'Sessions / Quick Presets'}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {TEACHER_SESSION_PRESETS.map((preset) => {
                            const active = draftSessions.some((s) => s.id === preset.id);
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => togglePresetSession(preset)}
                                className={`px-3 py-1.5 rounded-xl border text-xs font-black font-noto transition-all cursor-pointer ${
                                  active
                                    ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-sm'
                                    : isDark
                                      ? 'bg-slate-800 border-slate-700 text-slate-300 hover:border-blue-500/40'
                                      : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
                                }`}
                              >
                                {active ? `✓ ${preset.name}` : `+ ${preset.name}`}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Add Custom Session */}
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={newCustomSessionName}
                          onChange={(e) => setNewCustomSessionName(e.target.value)}
                          placeholder={lang === 'bn' ? 'কাস্টম সেশন (যেমন: সন্ধ্যা বা মক্তব)' : 'Custom session (e.g. Evening)'}
                          className={`flex-1 h-10 px-3.5 rounded-xl border-2 text-xs font-bold font-noto outline-none transition-all ${
                            isDark
                              ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500/60'
                              : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-blue-500/50 focus:bg-white'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={handleAddCustomSession}
                          className="px-4 h-10 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black flex items-center gap-1 cursor-pointer active:scale-95 transition-all shrink-0"
                        >
                          <Plus size={15} />
                          <span>{lang === 'bn' ? 'যোগ' : 'Add'}</span>
                        </button>
                      </div>

                      {/* Configured Sessions with Optional Start Time */}
                      {draftSessions.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 font-noto">
                            {lang === 'bn' ? 'সেশনের নাম ও শুরুর সময় (ঐচ্ছিক)' : 'Session Start Times (Optional)'}
                          </p>
                          <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                            {draftSessions.map((sess) => (
                              <div
                                key={sess.id}
                                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-black font-noto ${
                                  isDark ? 'bg-slate-800/70 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-200 text-slate-800'
                                }`}
                              >
                                <span className="truncate min-w-[68px]">{sess.name}</span>
                                <div className="flex items-center gap-2 shrink-0">
                                  <input
                                    type="time"
                                    value={sess.start_time || ''}
                                    onChange={(e) => handleDraftSessionStartTimeChange(sess.id, e.target.value)}
                                    className={`h-8 px-2 rounded-lg border text-[11px] font-black outline-none ${
                                      isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-[#1E3A8A]'
                                    }`}
                                    title={lang === 'bn' ? 'শুরুর সময়' : 'Start time'}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveSession(sess.id)}
                                    className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                    title={lang === 'bn' ? 'মুছুন' : 'Delete'}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Per-Teacher Shift / Session Assignment */}
                      {draftSessions.length > 0 && (
                        <div className="space-y-2 pt-1">
                          <div className="px-1">
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest font-noto">
                              {lang === 'bn'
                                ? 'শিক্ষক অনুযায়ী ডিউটি সেশন (কে কোন বেলায় থাকেন)'
                                : 'Per-Teacher Duty Sessions'}
                            </p>
                            <p className="text-[10px] font-bold text-slate-400 font-noto mt-0.5">
                              {lang === 'bn'
                                ? 'ফুল-টাইম রাখলে সব সেশনেই হাজিরা তালিকায় দেখাবেন; নির্দিষ্ট বেলা দিলে শুধু সেই বেলায় দেখাবেন।'
                                : 'Full-time teachers appear in all sessions; specific shifts limit visibility to selected sessions.'}
                            </p>
                          </div>

                          <div className={`rounded-2xl border divide-y max-h-60 overflow-y-auto ${
                            isDark ? 'bg-slate-800/40 border-slate-700 divide-slate-700/70' : 'bg-slate-50/70 border-slate-200 divide-slate-200/80'
                          }`}>
                            {sortedTeachers.filter((t) => !(t.leave_date && attendanceDate > t.leave_date)).map((teacher) => {
                              const assigned = Array.isArray(draftAssignedSessions[teacher.id]) ? draftAssignedSessions[teacher.id] : [];
                              const isFullTime = assigned.length === 0;
                              return (
                                <div key={teacher.id} className="p-2.5 sm:p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className={`text-xs font-black font-noto truncate ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                                      {teacher.name}
                                    </p>
                                    {teacher.designation && (
                                      <p className="text-[10px] font-bold text-slate-400 truncate">{teacher.designation}</p>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => setDraftTeacherFullTime(teacher.id)}
                                      className={`px-2.5 py-1 rounded-lg text-[10px] font-black font-noto border transition-all cursor-pointer ${
                                        isFullTime
                                          ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                                          : isDark
                                            ? 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                                            : 'bg-white border-slate-200 text-slate-500 hover:border-emerald-300'
                                      }`}
                                    >
                                      {lang === 'bn' ? 'ফুল-টাইম (সব বেলা)' : 'Full-time (All)'}
                                    </button>
                                    {draftSessions.map((sess) => {
                                      const selected = assigned.includes(sess.id);
                                      return (
                                        <button
                                          key={sess.id}
                                          type="button"
                                          onClick={() => toggleDraftTeacherSession(teacher.id, sess.id)}
                                          className={`px-2.5 py-1 rounded-lg text-[10px] font-black font-noto border transition-all cursor-pointer ${
                                            selected
                                              ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-sm'
                                              : isDark
                                                ? 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                                                : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
                                          }`}
                                        >
                                          {sess.name}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                            {sortedTeachers.filter((t) => !(t.leave_date && attendanceDate > t.leave_date)).length === 0 && (
                              <p className="p-4 text-center text-xs font-bold text-slate-400 font-noto">
                                {lang === 'bn' ? 'কোনো সক্রিয় শিক্ষক পাওয়া যায়নি।' : 'No active teachers found.'}
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex gap-3 pt-2 sticky bottom-0 bg-inherit pb-1">
                  <button
                    type="button"
                    disabled={savingAttendanceSettings}
                    onClick={() => setShowAttendanceSettingsModal(false)}
                    className={`flex-1 py-3 font-black rounded-xl text-xs uppercase tracking-widest transition-all ${
                      isDark
                        ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    }`}
                  >
                    {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={savingAttendanceSettings}
                    className="flex-1 py-3 bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white font-black rounded-xl text-xs uppercase tracking-widest shadow-lg shadow-blue-500/25 transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {savingAttendanceSettings ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <Save size={16} />
                    )}
                    <span>{lang === 'bn' ? 'সংরক্ষণ করুন' : 'Save'}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default TeacherManagement;
