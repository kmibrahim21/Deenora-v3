import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import jsQR from 'jsqr';
import {
  X,
  Camera,
  SwitchCamera,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  MessageSquare,
  Save,
  QrCode,
  Volume2,
  VolumeX,
  Calendar,
  RefreshCw,
  UserCheck,
  Clock,
  UserX,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import { supabase, smsApi } from 'supabase';
import { Institution, Class, Language } from 'types';
import { fetchAllPaginated } from '../../utils/paginatedQuery';
import { SupabaseWrapper } from 'services/supabaseWrapper';
import { requestManager } from 'services/RequestManager';
import { CacheService } from 'services/cacheService';
import { NotificationService } from 'services/NotificationService';

interface QrStudentRecord {
  id: string;
  student_name: string;
  name_en?: string | null;
  roll?: string | number | null;
  registration_number?: string | null;
  class_id: string;
  guardian_phone?: string | null;
  guardian_phone_2?: string | null;
  photo_url?: string | null;
  qr_secret?: string | null;
}

type QrResolveResult =
  | { status: 'valid'; student: QrStudentRecord }
  | { status: 'revoked_or_forged'; student?: QrStudentRecord }
  | { status: 'unsigned_rejected'; student?: QrStudentRecord }
  | { status: 'not_found' };

interface ExistingAttendanceLite {
  id: string;
  student_id: string;
  status: string;
  session: string | null;
  arrival_time?: string | null;
}

interface QueuedScanItem {
  student: QrStudentRecord;
  arrivalTime: string;
  existingId?: string;
  session: string | null;
  status: 'present' | 'late';
}

interface ScanFeedback {
  id: number;
  kind: 'success' | 'late' | 'duplicate' | 'error';
  title: string;
  subtitle?: string;
  student?: QrStudentRecord;
  className?: string;
}

export interface QrAttendanceScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  madrasah: Institution | null;
  selectedDate: string;
  activeSession: string;
  sessions: { id: string; name: string }[];
  activeYearId?: string | null;
  userId: string;
  classes: Class[];
  lang: Language;
  isDark?: boolean;
  allowedClassIds?: string[];
  inlineMode?: boolean;
  onAttendanceUpdated: () => void | Promise<void>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COOLDOWN_MS = 3000;
const AUTO_FLUSH_INTERVAL_MS = 2500;
const AUTO_FLUSH_BATCH_SIZE = 5;
const SCAN_INTERVAL_MS = 180;
const LATE_CUTOFF_STORAGE_PREFIX = 'deenora_qr_late_cutoff_';
const STRICT_MODE_STORAGE_PREFIX = 'deenora_qr_strict_mode_';
const ALL_CLASSES_VALUE = '__all__';
const MARKED_STATUSES = new Set(['present', 'late', 'absent', 'leave']);

const isUsableCustomSmsTemplate = (raw: unknown): raw is string => {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 12) return false;
  const staticText = trimmed
    .replace(/\{[a-z0-9_]+\}/gi, '')
    .replace(/[\s।.,!?;:'"()\-–—:]/g, '');
  return staticText.length >= 6;
};

const getDefaultQrAttendanceTemplate = (
  status: 'present' | 'late' | 'absent',
  isBn: boolean
): string => {
  if (isBn) {
    if (status === 'late') {
      return '{institution_name}\n{student_name} আজ দেরিতে প্রতিষ্ঠানে উপস্থিত হয়েছে।';
    }
    if (status === 'absent') {
      return '{institution_name}\n{student_name} আজ প্রতিষ্ঠানে অনুপস্থিত রয়েছে।';
    }
    return '{institution_name}\n{student_name} আজ প্রতিষ্ঠানে উপস্থিত হয়েছে।';
  }
  if (status === 'late') {
    return '{institution_name}\n{student_name} arrived LATE today.';
  }
  if (status === 'absent') {
    return '{institution_name}\n{student_name} is ABSENT today.';
  }
  return '{institution_name}\n{student_name} is PRESENT today.';
};

const buildQrAttendanceSmsText = (
  status: 'present' | 'late' | 'absent',
  student: Pick<QrStudentRecord, 'student_name' | 'roll'>,
  institutionName: string,
  className: string,
  customTemplate?: string | null,
  options?: { isBn?: boolean; date?: string; time?: string }
): string => {
  const isBn = options?.isBn !== false;
  const template = isUsableCustomSmsTemplate(customTemplate)
    ? customTemplate.trim()
    : getDefaultQrAttendanceTemplate(status, isBn);

  const vars: Record<string, string> = {
    institution_name: institutionName || '',
    institute_name: institutionName || '',
    student_name: student.student_name || '',
    name: student.student_name || '',
    roll: student.roll !== undefined && student.roll !== null ? String(student.roll) : '-',
    class_name: className || '-',
    class: className || '-',
    date: options?.date || '',
    time: options?.time || '',
  };

  let rendered = template;
  Object.entries(vars).forEach(([key, val]) => {
    rendered = rendered.replace(new RegExp(`\\{${key}\\}`, 'gi'), val);
  });
  return rendered.trim();
};

const normalizeTemplateForBulkSms = (
  status: 'present' | 'late' | 'absent',
  customTemplate: string | null | undefined,
  isBn: boolean,
  dateDisplay: string,
  timeDisplay: string
): string => {
  const template = isUsableCustomSmsTemplate(customTemplate)
    ? customTemplate.trim()
    : getDefaultQrAttendanceTemplate(status, isBn);

  // ShortcodeService handles {institution_name}, {student_name}, {roll}, {class}, {date}.
  // Normalize aliases {name}, {class_name}, and pre-fill {date}/{time} cleanly.
  return template
    .replace(/\{name\}/gi, '{student_name}')
    .replace(/\{class_name\}/gi, '{class}')
    .replace(/\{date\}/gi, dateDisplay)
    .replace(/\{time\}/gi, timeDisplay);
};

const isTimeStrictlyAfter = (currentHHMM: string, cutoffHHMM: string): boolean => {
  if (!/^\d{2}:\d{2}$/.test(currentHHMM) || !/^\d{2}:\d{2}$/.test(cutoffHHMM)) {
    return false;
  }
  return currentHHMM > cutoffHHMM;
};

const normalizeText = (val: string | number | null | undefined): string =>
  String(val ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

const normalizeRoll = (val: string | number | null | undefined): string => {
  const s = String(val ?? '').trim();
  if (!s) return '';
  const digits = s.replace(/[০-৯]/g, (ch) => String('০১২৩৪৫৬৭৮৯'.indexOf(ch)));
  const num = parseInt(digits, 10);
  return Number.isFinite(num) ? String(num) : s.toLowerCase();
};

const getCurrentHHMM = (): string => {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
};

const findMatchingSessionRecord = (
  records: ExistingAttendanceLite[],
  currentSession: string,
  sessionsList: { id: string; name: string }[]
): ExistingAttendanceLite | null => {
  if (!records || records.length === 0) return null;

  const exact = records.find((r) => r.session === currentSession);
  if (exact) return exact;

  const isFirstSession =
    currentSession === 'morning' ||
    (sessionsList.length > 0 && currentSession === sessionsList[0]?.id);
  const isSecondSession =
    currentSession === 'afternoon' ||
    (sessionsList.length > 1 && currentSession === sessionsList[1]?.id);

  if (isFirstSession) {
    const m1 = records.find(
      (r) =>
        r.session === 'morning' ||
        (sessionsList.length > 0 && r.session === sessionsList[0]?.id)
    );
    if (m1) return m1;
    const m2 = records.find((r) => !r.session || r.session === 'daily' || r.session === 'all');
    if (m2) return m2;
  } else if (isSecondSession) {
    const m1 = records.find(
      (r) =>
        r.session === 'afternoon' ||
        (sessionsList.length > 1 && r.session === sessionsList[1]?.id)
    );
    if (m1) return m1;
    const m2 = records.find((r) => !r.session || r.session === 'daily');
    if (m2) return m2;
  }

  const isMultiSession = sessionsList.length > 1;
  if (!isMultiSession || currentSession === 'daily' || currentSession === 'all') {
    return records[0] || null;
  }

  return null;
};

export const QrAttendanceScannerModal: React.FC<QrAttendanceScannerModalProps> = ({
  isOpen,
  onClose,
  madrasah,
  selectedDate,
  activeSession,
  sessions,
  activeYearId,
  userId,
  classes,
  lang,
  isDark = false,
  allowedClassIds,
  inlineMode = false,
  onAttendanceUpdated,
}) => {
  const isBn = lang === 'bn';

  const parsedInstConfig = useMemo(() => {
    let cfg = madrasah?.config_json as any;
    if (typeof cfg === 'string') {
      try {
        cfg = JSON.parse(cfg);
      } catch {
        cfg = {};
      }
    }
    return cfg || {};
  }, [madrasah?.config_json]);

  const isInstitutionAutoSmsEnabled = Boolean(parsedInstConfig?.features?.student_attendance_sms);
  const isParentPortalActive = parsedInstConfig?.modules?.parent_portal !== false;

  // Compute initial normalized session
  const resolveInitialSession = useCallback(() => {
    if (sessions.length > 0) {
      if (sessions.some((s) => s.id === activeSession)) return activeSession;
      return sessions[0].id;
    }
    return activeSession || 'daily';
  }, [sessions, activeSession]);

  const lateCutoffStorageKey = madrasah?.id ? `${LATE_CUTOFF_STORAGE_PREFIX}${madrasah.id}` : '';
  const strictModeStorageKey = madrasah?.id ? `${STRICT_MODE_STORAGE_PREFIX}${madrasah.id}` : '';

  const [currentSession, setCurrentSession] = useState<string>(resolveInitialSession);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [autoSmsEnabled, setAutoSmsEnabled] = useState<boolean>(isInstitutionAutoSmsEnabled);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [scanMode, setScanMode] = useState<'present' | 'late'>('present');
  const [strictMode, setStrictMode] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !madrasah?.id) return true;
    try {
      const saved = window.localStorage.getItem(`${STRICT_MODE_STORAGE_PREFIX}${madrasah.id}`);
      if (saved === 'false') return false;
      return true;
    } catch {
      return true;
    }
  });
  const [lateCutoffTime, setLateCutoffTime] = useState<string>(() => {
    if (typeof window === 'undefined' || !madrasah?.id) return '';
    try {
      const saved = window.localStorage.getItem(`${LATE_CUTOFF_STORAGE_PREFIX}${madrasah.id}`) || '';
      return /^\d{2}:\d{2}$/.test(saved) ? saved : '';
    } catch {
      return '';
    }
  });

  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const [loadedStudentCount, setLoadedStudentCount] = useState<number>(0);

  const [cameraStatus, setCameraStatus] = useState<'starting' | 'ready' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [scannedCount, setScannedCount] = useState<number>(0);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [isFlushing, setIsFlushing] = useState<boolean>(false);
  const [isClosing, setIsClosing] = useState<boolean>(false);
  const [flushError, setFlushError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);
  const [flashState, setFlashState] = useState<'idle' | 'success' | 'late' | 'duplicate' | 'error'>('idle');
  const [recentScans, setRecentScans] = useState<
    Array<{
      id: string;
      name: string;
      className: string;
      roll?: string | number | null;
      time: string;
      status: 'present' | 'late';
    }>
  >([]);

  // 1-Click "Mark Remaining Absent" inline sheet state
  const [showAbsentSheet, setShowAbsentSheet] = useState<boolean>(false);
  const [absentClassScope, setAbsentClassScope] = useState<string>(ALL_CLASSES_VALUE);
  const [absentCandidates, setAbsentCandidates] = useState<QrStudentRecord[]>([]);
  const [selectedAbsentIds, setSelectedAbsentIds] = useState<Set<string>>(new Set());
  const [isPreparingAbsent, setIsPreparingAbsent] = useState<boolean>(false);
  const [isSavingAbsent, setIsSavingAbsent] = useState<boolean>(false);
  const [absentError, setAbsentError] = useState<string | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  // DOM & Media refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const barcodeDetectorRef = useRef<any>(null);
  const isDecodingFrameRef = useRef<boolean>(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // In-memory data & queue refs (O(1) lookup, zero per-scan network requests)
  const studentByIdMapRef = useRef<Map<string, QrStudentRecord>>(new Map());
  const studentByRegNoMapRef = useRef<Map<string, QrStudentRecord>>(new Map());
  const studentsByNameMapRef = useRef<Map<string, QrStudentRecord[]>>(new Map());
  const allAttendanceRowsRef = useRef<ExistingAttendanceLite[]>([]);
  const existingRecordByStudentRef = useRef<Map<string, ExistingAttendanceLite>>(new Map());
  const presentStudentIdsRef = useRef<Set<string>>(new Set());
  const pendingQueueRef = useRef<Map<string, QueuedScanItem>>(new Map());
  const cooldownMapRef = useRef<Map<string, number>>(new Map());
  const isFlushingRef = useRef<boolean>(false);
  const hasSavedAnyRef = useRef<boolean>(false);
  const currentSessionRef = useRef<string>(currentSession);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const autoSmsEnabledRef = useRef<boolean>(autoSmsEnabled);
  const scanModeRef = useRef<'present' | 'late'>(scanMode);
  const strictModeRef = useRef<boolean>(strictMode);
  const lateCutoffTimeRef = useRef<string>(lateCutoffTime);
  const showAbsentSheetRef = useRef<boolean>(showAbsentSheet);

  useEffect(() => {
    currentSessionRef.current = currentSession;
  }, [currentSession]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    autoSmsEnabledRef.current = autoSmsEnabled;
  }, [autoSmsEnabled]);

  useEffect(() => {
    scanModeRef.current = scanMode;
  }, [scanMode]);

  useEffect(() => {
    strictModeRef.current = strictMode;
  }, [strictMode]);

  useEffect(() => {
    lateCutoffTimeRef.current = lateCutoffTime;
  }, [lateCutoffTime]);

  useEffect(() => {
    showAbsentSheetRef.current = showAbsentSheet;
  }, [showAbsentSheet]);

  // Load persisted strict mode whenever institution changes (defaults to true)
  useEffect(() => {
    if (!strictModeStorageKey || typeof window === 'undefined') {
      setStrictMode(true);
      return;
    }
    try {
      const saved = window.localStorage.getItem(strictModeStorageKey);
      setStrictMode(saved !== 'false');
    } catch {
      setStrictMode(true);
    }
  }, [strictModeStorageKey]);

  const toggleStrictMode = useCallback(() => {
    setStrictMode((prev) => {
      const next = !prev;
      if (strictModeStorageKey && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(strictModeStorageKey, String(next));
        } catch {
          // ignore storage errors
        }
      }
      return next;
    });
  }, [strictModeStorageKey]);

  // Load persisted late cutoff time whenever institution changes
  useEffect(() => {
    if (!lateCutoffStorageKey || typeof window === 'undefined') {
      setLateCutoffTime('');
      return;
    }
    try {
      const saved = window.localStorage.getItem(lateCutoffStorageKey) || '';
      setLateCutoffTime(/^\d{2}:\d{2}$/.test(saved) ? saved : '');
    } catch {
      setLateCutoffTime('');
    }
  }, [lateCutoffStorageKey]);

  const handleLateCutoffChange = useCallback(
    (value: string) => {
      const clean = /^\d{2}:\d{2}$/.test(value) ? value : '';
      setLateCutoffTime(clean);
      if (lateCutoffStorageKey && typeof window !== 'undefined') {
        try {
          if (clean) window.localStorage.setItem(lateCutoffStorageKey, clean);
          else window.localStorage.removeItem(lateCutoffStorageKey);
        } catch {
          // Ignore storage quota errors
        }
      }
    },
    [lateCutoffStorageKey]
  );

  useEffect(() => {
    if (isOpen) {
      setCurrentSession(resolveInitialSession());
      setAutoSmsEnabled(isInstitutionAutoSmsEnabled);
      setShowAbsentSheet(false);
      setAbsentError(null);
      setStatusToast(null);
    }
  }, [isOpen, resolveInitialSession, isInstitutionAutoSmsEnabled]);

  const classNameMap = useMemo(() => {
    const map = new Map<string, string>();
    classes.forEach((c) => {
      if (c?.id) map.set(c.id, c.class_name || '');
    });
    return map;
  }, [classes]);

  const scopedClasses = useMemo(() => {
    if (allowedClassIds && allowedClassIds.length > 0) {
      const allowedSet = new Set(allowedClassIds);
      return classes.filter((c) => c?.id && allowedSet.has(c.id));
    }
    return classes;
  }, [classes, allowedClassIds]);

  const formattedDateDisplay = useMemo(() => {
    const parts = String(selectedDate || '').split('-');
    if (parts.length !== 3) return selectedDate;
    const str = `${parts[2]}/${parts[1]}/${parts[0]}`;
    return isBn ? str.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : str;
  }, [selectedDate, isBn]);

  const showStatusToastMessage = useCallback((msg: string) => {
    setStatusToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setStatusToast(null);
    }, 4500);
  }, []);

  const invalidateAttendanceCaches = useCallback(async () => {
    if (!madrasah?.id) return;
    await Promise.allSettled([
      requestManager.invalidatePattern('attendance'),
      requestManager.invalidatePattern('fetch:attendance'),
      requestManager.invalidatePattern(`stats:${madrasah.id}`),
      requestManager.invalidatePattern('dashboard_'),
      requestManager.invalidatePattern('get_today_attendance_count'),
      requestManager.invalidatePattern('get_daily_attendance_details'),
      requestManager.invalidatePattern('get_attendance_report'),
      requestManager.invalidatePattern('attendance_check:'),
      CacheService.clearCache('stats', madrasah.id),
    ]);
  }, [madrasah?.id]);

  // Non-blocking SMS dispatcher supporting single-student exact text & grouped batch sending
  const dispatchAttendanceSmsByStatus = useCallback(
    (
      status: 'present' | 'late' | 'absent',
      items: Array<{ student: QrStudentRecord; arrivalTime?: string }>
    ) => {
      if (!madrasah?.id || !isInstitutionAutoSmsEnabled || !autoSmsEnabledRef.current) return;
      if (items.length === 0) return;

      const templates = parsedInstConfig?.features?.sms_templates || {};
      const customTemplateKey =
        status === 'late'
          ? 'attendance_late'
          : status === 'absent'
          ? 'attendance_absent'
          : 'attendance_present';
      const customTemplate = templates[customTemplateKey];

      const targets = items.filter((item) =>
        Boolean(item.student.guardian_phone && String(item.student.guardian_phone).trim())
      );
      if (targets.length === 0) return;

      const enrichTarget = (item: { student: QrStudentRecord; arrivalTime?: string }) => ({
        ...item.student,
        institution_id: madrasah.id,
        institution_name: madrasah.name,
        class_name: classNameMap.get(item.student.class_id) || '',
      });

      const needsPerTimeGroup =
        isUsableCustomSmsTemplate(customTemplate) && /\{time\}/i.test(customTemplate);

      if (targets.length === 1) {
        const single = targets[0];
        const clsName = classNameMap.get(single.student.class_id) || '';
        const text = buildQrAttendanceSmsText(
          status,
          single.student,
          madrasah.name,
          clsName,
          customTemplate,
          { isBn, date: formattedDateDisplay, time: single.arrivalTime || getCurrentHHMM() }
        );
        smsApi.sendBulk(madrasah.id, [enrichTarget(single)] as any, text).catch((smsErr) => {
          console.error(`[QR Attendance] Auto ${status} SMS error:`, smsErr);
        });
        return;
      }

      if (needsPerTimeGroup) {
        const byTime = new Map<string, Array<{ student: QrStudentRecord; arrivalTime?: string }>>();
        targets.forEach((item) => {
          const tKey = item.arrivalTime || getCurrentHHMM();
          const list = byTime.get(tKey) || [];
          list.push(item);
          byTime.set(tKey, list);
        });
        byTime.forEach((groupItems, timeKey) => {
          const normalizedTemplate = normalizeTemplateForBulkSms(
            status,
            customTemplate,
            isBn,
            formattedDateDisplay,
            timeKey
          );
          smsApi
            .sendBulk(madrasah.id, groupItems.map(enrichTarget) as any, normalizedTemplate)
            .catch((smsErr) => {
              console.error(`[QR Attendance] Auto ${status} SMS error:`, smsErr);
            });
        });
        return;
      }

      const normalizedTemplate = normalizeTemplateForBulkSms(
        status,
        customTemplate,
        isBn,
        formattedDateDisplay,
        targets[0]?.arrivalTime || getCurrentHHMM()
      );
      smsApi
        .sendBulk(madrasah.id, targets.map(enrichTarget) as any, normalizedTemplate)
        .catch((smsErr) => {
          console.error(`[QR Attendance] Auto ${status} SMS error:`, smsErr);
        });
    },
    [
      madrasah?.id,
      madrasah?.name,
      isInstitutionAutoSmsEnabled,
      parsedInstConfig,
      classNameMap,
      isBn,
      formattedDateDisplay,
    ]
  );

  // Web Audio API tones (zero external audio dependencies)
  const playTone = useCallback((kind: 'success' | 'duplicate' | 'error') => {
    if (!soundEnabledRef.current) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (kind === 'success') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.setValueAtTime(1174.66, now + 0.075);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.18, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.19);
      } else if (kind === 'duplicate') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(520, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.12, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        osc.start(now);
        osc.stop(now + 0.13);
      } else {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(240, now);
        osc.frequency.linearRampToValueAtTime(175, now + 0.16);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.13, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.19);
      }
    } catch {
      // Ignore audio errors on restricted devices
    }
  }, []);

  // Re-index existing attendance rows for a specific session
  const rebuildSessionAttendanceIndex = useCallback(
    (rows: ExistingAttendanceLite[], sessionId: string) => {
      const groupedByStudent = new Map<string, ExistingAttendanceLite[]>();
      rows.forEach((row) => {
        if (!row?.student_id) return;
        const arr = groupedByStudent.get(row.student_id) || [];
        arr.push(row);
        groupedByStudent.set(row.student_id, arr);
      });

      const matchedMap = new Map<string, ExistingAttendanceLite>();
      const presentSet = new Set<string>();

      groupedByStudent.forEach((studentRows, studentId) => {
        const match = findMatchingSessionRecord(studentRows, sessionId, sessions);
        if (match) {
          matchedMap.set(studentId, match);
          if (match.status === 'present' || match.status === 'late') {
            presentSet.add(studentId);
          }
        }
      });

      existingRecordByStudentRef.current = matchedMap;
      presentStudentIdsRef.current = presentSet;
    },
    [sessions]
  );

  // Stop all camera tracks cleanly
  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch {}
    }
  }, []);

  // Flush queued scans in batches to Supabase + Push + SMS
  const flushQueue = useCallback(async (): Promise<boolean> => {
    if (!madrasah?.id) return true;
    if (isFlushingRef.current) return true;
    if (pendingQueueRef.current.size === 0) return true;

    isFlushingRef.current = true;
    setIsFlushing(true);
    setFlushError(null);

    const snapshot = Array.from(pendingQueueRef.current.values());
    snapshot.forEach((item) => pendingQueueRef.current.delete(item.student.id));
    setPendingCount(pendingQueueRef.current.size);

    try {
      const resolvedYearId = activeYearId || parsedInstConfig?.active_academic_year_id || null;
      const validatedYearId = resolvedYearId && UUID_REGEX.test(resolvedYearId) ? resolvedYearId : null;

      const updates: any[] = [];
      const inserts: any[] = [];

      snapshot.forEach((item) => {
        const baseRecord = {
          institution_id: madrasah.id,
          class_id: item.student.class_id,
          student_id: item.student.id,
          status: item.status,
          date: selectedDate,
          session: item.session,
          arrival_time: item.arrivalTime,
          late_minutes: null,
          recorded_by: userId,
          academic_year_id: validatedYearId,
        };

        if (item.existingId && UUID_REGEX.test(String(item.existingId))) {
          updates.push({ ...baseRecord, id: item.existingId });
        } else {
          inserts.push(baseRecord);
        }
      });

      const savedRows: ExistingAttendanceLite[] = [];

      for (let i = 0; i < updates.length; i += 50) {
        const chunk = updates.slice(i, i + 50);
        const res = await SupabaseWrapper.safeUpsert('attendance', chunk);
        if (Array.isArray(res)) {
          res.forEach((r: any) => {
            if (r?.id && r?.student_id) {
              savedRows.push({
                id: r.id,
                student_id: r.student_id,
                status: r.status || 'present',
                session: r.session ?? null,
                arrival_time: r.arrival_time ?? null,
              });
            }
          });
        }
      }

      for (let i = 0; i < inserts.length; i += 50) {
        const chunk = inserts.slice(i, i + 50);
        const res = await SupabaseWrapper.safeInsert('attendance', chunk);
        if (Array.isArray(res)) {
          res.forEach((r: any) => {
            if (r?.id && r?.student_id) {
              savedRows.push({
                id: r.id,
                student_id: r.student_id,
                status: r.status || 'present',
                session: r.session ?? null,
                arrival_time: r.arrival_time ?? null,
              });
            }
          });
        }
      }

      // Sync persisted IDs back into memory index so future session switches stay accurate
      if (savedRows.length > 0) {
        const nextAll = [...allAttendanceRowsRef.current];
        savedRows.forEach((sr) => {
          const idx = nextAll.findIndex((r) => r.id === sr.id);
          if (idx >= 0) nextAll[idx] = sr;
          else nextAll.push(sr);
          existingRecordByStudentRef.current.set(sr.student_id, sr);
        });
        allAttendanceRowsRef.current = nextAll;
      }

      hasSavedAnyRef.current = true;

      // Invalidate cached attendance queries so Attendance page & dashboard stay fresh
      await invalidateAttendanceCaches();

      // Non-blocking Parent Portal Push Notifications for newly flushed present/late scans
      if (isParentPortalActive && snapshot.length > 0) {
        try {
          NotificationService.sendPresentNotifications({
            institutionId: madrasah.id,
            institutionName: madrasah.name,
            institutionConfig: parsedInstConfig,
            date: selectedDate,
            className: '',
            presents: snapshot.map((item) => ({
              id: item.student.id,
              student_name: item.student.student_name,
              name_en: item.student.name_en || undefined,
              roll: item.student.roll ?? undefined,
              guardian_phone: item.student.guardian_phone || undefined,
              guardian_phone_2: item.student.guardian_phone_2 || undefined,
              class_name: classNameMap.get(item.student.class_id) || '',
              arrival_time: item.arrivalTime,
            })),
          }).catch((pushErr) =>
            console.warn('[QR Attendance] Present push notification notice:', pushErr)
          );
        } catch (pushErr) {
          console.warn('[QR Attendance] Push trigger notice:', pushErr);
        }
      }

      // Non-blocking Auto Attendance SMS grouped by status (present vs late)
      if (isInstitutionAutoSmsEnabled && autoSmsEnabledRef.current && snapshot.length > 0) {
        const presentItems = snapshot.filter((item) => item.status === 'present');
        const lateItems = snapshot.filter((item) => item.status === 'late');
        if (presentItems.length > 0) {
          dispatchAttendanceSmsByStatus('present', presentItems);
        }
        if (lateItems.length > 0) {
          dispatchAttendanceSmsByStatus('late', lateItems);
        }
      }

      return true;
    } catch (err: any) {
      console.error('[QR Attendance] Batch flush failed:', err);
      // Restore unsaved items so zero scans are lost
      snapshot.forEach((item) => {
        if (!pendingQueueRef.current.has(item.student.id)) {
          pendingQueueRef.current.set(item.student.id, item);
        }
      });
      setPendingCount(pendingQueueRef.current.size);
      setFlushError(
        isBn
          ? 'হাজিরা সেভ করতে সমস্যা হয়েছে। ইন্টারনেট চেক করে আবার চেষ্টা করুন।'
          : 'Failed to save attendance batch. Please check connection and retry.'
      );
      return false;
    } finally {
      isFlushingRef.current = false;
      setIsFlushing(false);
    }
  }, [
    madrasah?.id,
    madrasah?.name,
    activeYearId,
    parsedInstConfig,
    selectedDate,
    userId,
    invalidateAttendanceCaches,
    isParentPortalActive,
    classNameMap,
    isInstitutionAutoSmsEnabled,
    dispatchAttendanceSmsByStatus,
    isBn,
  ]);

  // Anti-forgery signed QR payload parser with optional Legacy fallback (O(1) / in-memory lookup)
  const resolveStudentFromQr = useCallback((rawPayload: string): QrResolveResult => {
    const cleaned = String(rawPayload || '').trim();
    if (!cleaned) return { status: 'not_found' };

    const idMatch = cleaned.match(/(?:^|[\r\n])\s*(?:DNRA_ID|ID)\s*:\s*([^\r\n]+)/i);
    const sigMatch = cleaned.match(/(?:^|[\r\n])\s*DNRA_SIG\s*:\s*([^\r\n]+)/i);

    // If DNRA_SIG is present on the QR, ALWAYS verify strictly (even in Legacy Mode!)
    if (sigMatch && sigMatch[1]) {
      const parsedSig = sigMatch[1].trim().toLowerCase();
      const candidateId = idMatch?.[1] ? idMatch[1].trim().toLowerCase() : '';
      const student = candidateId ? studentByIdMapRef.current.get(candidateId) : undefined;
      if (!student) {
        return { status: 'revoked_or_forged' };
      }
      const expectedSig = String(student.qr_secret || '').trim().toLowerCase();
      if (expectedSig && parsedSig === expectedSig) {
        return { status: 'valid', student };
      }
      return { status: 'revoked_or_forged', student };
    }

    // No DNRA_SIG on the QR: block all unsigned QRs when Strict Mode is ON (default)
    if (strictModeRef.current) {
      return { status: 'unsigned_rejected' };
    }

    // Legacy Mode fallback (unsigned cards printed prior to signed QR rollout)
    if (idMatch && idMatch[1]) {
      const candidateId = idMatch[1].trim().toLowerCase();
      const byId = studentByIdMapRef.current.get(candidateId);
      if (byId) return { status: 'valid', student: byId };
      const byReg = studentByRegNoMapRef.current.get(candidateId);
      if (byReg) return { status: 'valid', student: byReg };
    }

    // Priority 2: Legacy printed Deenora ID cards: "Student: <name> (<regOrRoll>)"
    const studentLineMatch = cleaned.match(/(?:^|[\r\n])\s*Student\s*:\s*(.+?)\s*\(([^)]*)\)/i);
    if (studentLineMatch) {
      const parsedName = normalizeText(studentLineMatch[1]);
      const parsedIdentifier = (studentLineMatch[2] || '').trim();

      if (parsedIdentifier) {
        const byReg = studentByRegNoMapRef.current.get(parsedIdentifier.toLowerCase());
        if (byReg) return { status: 'valid', student: byReg };
      }

      if (parsedName) {
        const sameNameCandidates = studentsByNameMapRef.current.get(parsedName) || [];
        if (sameNameCandidates.length === 1) {
          return { status: 'valid', student: sameNameCandidates[0] };
        }
        if (sameNameCandidates.length > 1 && parsedIdentifier) {
          const targetRoll = normalizeRoll(parsedIdentifier);
          const matchedByRoll = sameNameCandidates.find(
            (s) =>
              (s.registration_number &&
                s.registration_number.trim().toLowerCase() === parsedIdentifier.toLowerCase()) ||
              (targetRoll && normalizeRoll(s.roll) === targetRoll)
          );
          if (matchedByRoll) return { status: 'valid', student: matchedByRoll };
        }
      }
    }

    // Priority 3: Raw QR text is directly a student ID or registration number
    const lowerRaw = cleaned.toLowerCase();
    const directId = studentByIdMapRef.current.get(lowerRaw);
    if (directId) return { status: 'valid', student: directId };

    const directReg = studentByRegNoMapRef.current.get(lowerRaw);
    if (directReg) return { status: 'valid', student: directReg };

    return { status: 'not_found' };
  }, []);

  const showVisualFeedback = useCallback(
    (
      kind: 'success' | 'late' | 'duplicate' | 'error',
      title: string,
      subtitle?: string,
      student?: QrStudentRecord,
      className?: string
    ) => {
      setFeedback({
        id: Date.now(),
        kind,
        title,
        subtitle,
        student,
        className,
      });
      setFlashState(kind);

      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => {
        setFlashState('idle');
      }, 650);

      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = window.setTimeout(() => {
        setFeedback(null);
      }, 3200);
    },
    []
  );

  // Handle decoded QR text with 3-second cooldown & anti-duplicate protection
  const handleDecodedQr = useCallback(
    (rawText: string) => {
      if (showAbsentSheetRef.current) return;

      const payload = String(rawText || '').trim();
      if (!payload) return;

      const now = Date.now();
      const lastSeen = cooldownMapRef.current.get(payload) || 0;
      if (now - lastSeen < COOLDOWN_MS) {
        return;
      }
      cooldownMapRef.current.set(payload, now);

      const resolveResult = resolveStudentFromQr(payload);
      if (resolveResult.status === 'revoked_or_forged') {
        playTone('error');
        showVisualFeedback(
          'error',
          isBn
            ? 'অবৈধ বা বাতিলকৃত QR কোড! (নকল অথবা রিসেট করা কার্ড)'
            : 'Invalid or revoked QR code!',
          isBn ? 'শিক্ষার্থীর নতুন আইডি কার্ড প্রিন্ট করুন' : 'Please print a new verified ID card'
        );
        return;
      }
      if (resolveResult.status === 'unsigned_rejected') {
        playTone('error');
        showVisualFeedback(
          'error',
          isBn
            ? "অবৈধ / নকল QR! শুধু Deenora ভেরিফায়েড কার্ড দিন (পুরনো কার্ডের জন্য 'পুরনো কার্ড' চালু করুন)"
            : 'Unverified QR! Only Deenora verified cards accepted.',
          isBn ? "নতুন কার্ড ব্যবহার করুন অথবা 'নিরাপদ QR' বন্ধ করুন" : 'Use a verified card or enable Legacy QR'
        );
        return;
      }
      if (resolveResult.status !== 'valid') {
        playTone('error');
        showVisualFeedback(
          'error',
          isBn ? 'এই প্রতিষ্ঠানের শিক্ষার্থী পাওয়া যায়নি ❌' : 'Student not found in this institution ❌',
          isBn ? 'সঠিক প্রতিষ্ঠানের আইডি কার্ড স্ক্যান করুন' : 'Please scan a valid student ID card'
        );
        return;
      }
      const student = resolveResult.student;

      const clsName = classNameMap.get(student.class_id) || '';
      const detailSub = clsName
        ? `${clsName}${student.roll ? ` • ${isBn ? 'রোল' : 'Roll'}: ${student.roll}` : ''}`
        : student.roll
        ? `${isBn ? 'রোল' : 'Roll'}: ${student.roll}`
        : undefined;

      // Already marked present OR late for this date + session
      if (presentStudentIdsRef.current.has(student.id)) {
        const queued = pendingQueueRef.current.get(student.id);
        const existingRec = existingRecordByStudentRef.current.get(student.id);
        const isExistingLate = (queued?.status || existingRec?.status) === 'late';
        playTone('duplicate');
        showVisualFeedback(
          'duplicate',
          isExistingLate
            ? isBn
              ? 'ইতিমধ্যে দেরিতে উপস্থিত আছে ⏰'
              : 'Already Marked Late ⏰'
            : isBn
            ? 'ইতিমধ্যে উপস্থিত আছে ✅'
            : 'Already Present ✅',
          detailSub,
          student,
          clsName
        );
        return;
      }

      // Resolve Present vs Late from manual mode toggle OR optional auto late cutoff time
      const arrivalTime = getCurrentHHMM();
      const isAutoLate = Boolean(
        lateCutoffTimeRef.current && isTimeStrictlyAfter(arrivalTime, lateCutoffTimeRef.current)
      );
      const effectiveStatus: 'present' | 'late' =
        scanModeRef.current === 'late' || isAutoLate ? 'late' : 'present';

      const existing = existingRecordByStudentRef.current.get(student.id);
      const sessVal = currentSessionRef.current;
      const normalizedSession = sessVal === 'all' || sessVal === 'daily' ? null : sessVal;

      presentStudentIdsRef.current.add(student.id);
      pendingQueueRef.current.set(student.id, {
        student,
        arrivalTime,
        existingId: existing?.id,
        session: normalizedSession,
        status: effectiveStatus,
      });

      setScannedCount((prev) => prev + 1);
      setPendingCount(pendingQueueRef.current.size);
      setRecentScans((prev) => [
        {
          id: `${student.id}-${now}`,
          name: student.student_name,
          className: clsName,
          roll: student.roll,
          time: arrivalTime,
          status: effectiveStatus,
        },
        ...prev.slice(0, 4),
      ]);

      playTone('success');
      showVisualFeedback(
        effectiveStatus === 'late' ? 'late' : 'success',
        effectiveStatus === 'late'
          ? isBn
            ? 'দেরি (Late) ⏰'
            : 'Late ⏰'
          : isBn
          ? 'উপস্থিত ✅'
          : 'Present ✅',
        detailSub ? `${detailSub} • ${arrivalTime}` : arrivalTime,
        student,
        clsName
      );

      // Auto-flush immediately once batch size is reached
      if (pendingQueueRef.current.size >= AUTO_FLUSH_BATCH_SIZE) {
        void flushQueue();
      }
    },
    [resolveStudentFromQr, playTone, showVisualFeedback, isBn, classNameMap, flushQueue]
  );

  // Load active students & today's attendance ONCE when opening scanner
  useEffect(() => {
    if (!isOpen || !madrasah?.id) return;

    let cancelled = false;
    setIsLoadingData(true);
    setDataError(null);
    setFlushError(null);
    setScannedCount(0);
    setPendingCount(0);
    setRecentScans([]);
    setFeedback(null);
    pendingQueueRef.current.clear();
    cooldownMapRef.current.clear();
    hasSavedAnyRef.current = false;

    const loadInitialData = async () => {
      try {
        const resolvedYearId = activeYearId || madrasah.config_json?.active_academic_year_id || null;
        const validatedYearId =
          resolvedYearId && UUID_REGEX.test(resolvedYearId) ? resolvedYearId : null;

        const buildStudentsQuery = (includeIsActive: boolean, includeQrSecret: boolean) => {
          const cols = includeQrSecret
            ? 'id, student_name, name_en, roll, registration_number, class_id, guardian_phone, guardian_phone_2, photo_url, qr_secret'
            : 'id, student_name, name_en, roll, registration_number, class_id, guardian_phone, guardian_phone_2, photo_url';
          let q = supabase
            .from('students')
            .select(cols)
            .eq('institution_id', madrasah.id);

          if (validatedYearId) {
            q = q.or(`academic_year_id.eq.${validatedYearId},academic_year_id.is.null`);
          }
          if (includeIsActive && (window as any)._hasIsActive !== false) {
            q = q.eq('is_active', true);
          }
          if (allowedClassIds && allowedClassIds.length > 0) {
            q = q.in('class_id', allowedClassIds);
          }
          return q;
        };

        let includeQrSecretCol = true;
        let includeIsActiveCol = true;
        let studentsRes = await fetchAllPaginated<QrStudentRecord>(() =>
          buildStudentsQuery(includeIsActiveCol, includeQrSecretCol)
        );
        if (
          studentsRes.error &&
          /qr_secret/i.test(String(studentsRes.error.message || ''))
        ) {
          includeQrSecretCol = false;
          studentsRes = await fetchAllPaginated<QrStudentRecord>(() =>
            buildStudentsQuery(includeIsActiveCol, includeQrSecretCol)
          );
        }
        if (
          studentsRes.error &&
          (studentsRes.error.code === 'PGRST204' ||
            String(studentsRes.error.message || '').includes('is_active'))
        ) {
          (window as any)._hasIsActive = false;
          includeIsActiveCol = false;
          studentsRes = await fetchAllPaginated<QrStudentRecord>(() =>
            buildStudentsQuery(includeIsActiveCol, includeQrSecretCol)
          );
        }
        if (studentsRes.error) throw studentsRes.error;

        const attendanceRes = await fetchAllPaginated<ExistingAttendanceLite>(() =>
          supabase
            .from('attendance')
            .select('id, student_id, status, session, arrival_time')
            .eq('institution_id', madrasah.id)
            .eq('date', selectedDate)
        );
        if (attendanceRes.error) throw attendanceRes.error;

        if (cancelled) return;

        // Build O(1) lookup maps
        const byId = new Map<string, QrStudentRecord>();
        const byReg = new Map<string, QrStudentRecord>();
        const byName = new Map<string, QrStudentRecord[]>();

        (studentsRes.data || []).forEach((st) => {
          if (!st?.id) return;
          byId.set(st.id.toLowerCase(), st);
          if (st.registration_number) {
            const regKey = String(st.registration_number).trim().toLowerCase();
            if (regKey) byReg.set(regKey, st);
          }
          const nameKey = normalizeText(st.student_name);
          if (nameKey) {
            const list = byName.get(nameKey) || [];
            list.push(st);
            byName.set(nameKey, list);
          }
        });

        studentByIdMapRef.current = byId;
        studentByRegNoMapRef.current = byReg;
        studentsByNameMapRef.current = byName;
        setLoadedStudentCount(byId.size);

        const attRows = attendanceRes.data || [];
        allAttendanceRowsRef.current = attRows;
        rebuildSessionAttendanceIndex(attRows, currentSessionRef.current);
      } catch (err: any) {
        if (cancelled) return;
        console.error('[QR Attendance] Failed to load student index:', err);
        setDataError(
          isBn
            ? 'শিক্ষার্থী তথ্য লোড করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।'
            : 'Failed to load student data. Please try again.'
        );
      } finally {
        if (!cancelled) setIsLoadingData(false);
      }
    };

    void loadInitialData();

    return () => {
      cancelled = true;
    };
  }, [isOpen, madrasah?.id, selectedDate, activeYearId, allowedClassIds, rebuildSessionAttendanceIndex, isBn]);

  // Initialize native BarcodeDetector if available
  useEffect(() => {
    if (!isOpen) return;
    let mounted = true;
    const initDetector = async () => {
      try {
        const BD = (window as any).BarcodeDetector;
        if (typeof BD === 'function') {
          if (typeof BD.getSupportedFormats === 'function') {
            const formats: string[] = await BD.getSupportedFormats();
            if (mounted && Array.isArray(formats) && formats.includes('qr_code')) {
              barcodeDetectorRef.current = new BD({ formats: ['qr_code'] });
              return;
            }
          } else if (mounted) {
            barcodeDetectorRef.current = new BD({ formats: ['qr_code'] });
            return;
          }
        }
      } catch {
        // Fallback smoothly to jsQR
      }
      if (mounted) barcodeDetectorRef.current = null;
    };
    void initDetector();
    return () => {
      mounted = false;
    };
  }, [isOpen]);

  // Start / restart live camera stream & 180ms decoding loop
  useEffect(() => {
    if (!isOpen || isLoadingData || dataError) {
      stopCamera();
      return;
    }

    let cancelled = false;

    const startCameraAndScanner = async () => {
      stopCamera();
      setCameraStatus('starting');
      setCameraError(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('error');
        setCameraError(
          isBn
            ? 'এই ব্রাউজারে ক্যামেরা সাপোর্ট পাওয়া যায়নি। HTTPS সংযোগে Chrome/Safari ব্যবহার করুন।'
            : 'Camera access is not supported in this browser. Please use HTTPS with Chrome/Safari.'
        );
        return;
      }

      let stream: MediaStream | null = null;
      const constraintAttempts: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        {
          video: { facingMode },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let lastErr: any = null;
      for (const constraints of constraintAttempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (cancelled) {
        if (stream) stream.getTracks().forEach((t) => t.stop());
        return;
      }

      if (!stream) {
        setCameraStatus('error');
        const errName = lastErr?.name || '';
        setCameraError(
          errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
            ? isBn
              ? 'ক্যামেরা পারমিশন দেওয়া হয়নি। ব্রাউজার সেটিংস থেকে ক্যামেরা অনুমতি দিন।'
              : 'Camera permission denied. Please allow camera access in browser settings.'
            : isBn
            ? 'ক্যামেরা চালু করা সম্ভব হয়নি। অন্য কোনো অ্যাপ ক্যামেরা ব্যবহার করছে কিনা চেক করুন।'
            : 'Unable to start camera. Please ensure no other app is using it.'
        );
        return;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      video.muted = true;

      try {
        await video.play();
      } catch {
        // Some WebViews resolve play slightly later; readyState check handles it
      }

      if (cancelled) {
        stopCamera();
        return;
      }

      setCameraStatus('ready');

      scanTimerRef.current = window.setInterval(async () => {
        if (cancelled || isDecodingFrameRef.current) return;
        const vid = videoRef.current;
        const canvas = canvasRef.current;
        if (!vid || !canvas || vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) {
          return;
        }

        isDecodingFrameRef.current = true;
        try {
          // Downscale to max 720px wide for ultra-fast decoding even on low-end phones
          const maxDim = 720;
          const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
          const targetW = Math.max(1, Math.round(vid.videoWidth * scale));
          const targetH = Math.max(1, Math.round(vid.videoHeight * scale));

          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          ctx.drawImage(vid, 0, 0, targetW, targetH);

          let decodedValue: string | null = null;

          // 1. Native BarcodeDetector (fastest when supported)
          if (barcodeDetectorRef.current) {
            try {
              const barcodes = await barcodeDetectorRef.current.detect(canvas);
              if (Array.isArray(barcodes) && barcodes.length > 0 && barcodes[0]?.rawValue) {
                decodedValue = String(barcodes[0].rawValue);
              }
            } catch {
              barcodeDetectorRef.current = null;
            }
          }

          // 2. Universal jsQR fallback
          if (!decodedValue) {
            const imageData = ctx.getImageData(0, 0, targetW, targetH);
            const qrResult = jsQR(imageData.data, targetW, targetH, {
              inversionAttempts: 'dontInvert',
            });
            if (qrResult?.data) {
              decodedValue = qrResult.data;
            }
          }

          if (decodedValue) {
            handleDecodedQr(decodedValue);
          }
        } finally {
          isDecodingFrameRef.current = false;
        }
      }, SCAN_INTERVAL_MS);
    };

    void startCameraAndScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [isOpen, isLoadingData, dataError, facingMode, stopCamera, handleDecodedQr, isBn]);

  // Background auto-flush every 2.5 seconds
  useEffect(() => {
    if (!isOpen) return;
    flushTimerRef.current = window.setInterval(() => {
      if (pendingQueueRef.current.size > 0 && !isFlushingRef.current) {
        void flushQueue();
      }
    }, AUTO_FLUSH_INTERVAL_MS);

    return () => {
      if (flushTimerRef.current !== null) {
        window.clearInterval(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, [isOpen, flushQueue]);

  // Clean up all timers, camera tracks, and audio context on unmount
  useEffect(() => {
    return () => {
      stopCamera();
      if (flushTimerRef.current !== null) window.clearInterval(flushTimerRef.current);
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [stopCamera]);

  // Switch session safely (flush current session queue first)
  const handleSessionChange = async (newSessionId: string) => {
    if (newSessionId === currentSession) return;
    if (pendingQueueRef.current.size > 0) {
      await flushQueue();
    }
    setCurrentSession(newSessionId);
    currentSessionRef.current = newSessionId;
    cooldownMapRef.current.clear();
    rebuildSessionAttendanceIndex(allAttendanceRowsRef.current, newSessionId);
  };

  // Safe Save & Close handler
  const handleSaveAndClose = async () => {
    if (isClosing) return;
    setIsClosing(true);
    try {
      stopCamera();
      if (pendingQueueRef.current.size > 0) {
        const ok = await flushQueue();
        if (!ok) {
          setIsClosing(false);
          return;
        }
      }
      if (hasSavedAnyRef.current) {
        await Promise.resolve(onAttendanceUpdated());
      }
      onClose();
    } finally {
      setIsClosing(false);
    }
  };

  // Compute unscanned active students for a chosen class scope
  const computeRemainingUnmarked = useCallback(
    (classScope: string): QrStudentRecord[] => {
      const allowedSet =
        allowedClassIds && allowedClassIds.length > 0 ? new Set(allowedClassIds) : null;
      const list: QrStudentRecord[] = [];

      studentByIdMapRef.current.forEach((student) => {
        if (allowedSet && !allowedSet.has(student.class_id)) return;
        if (classScope !== ALL_CLASSES_VALUE && student.class_id !== classScope) return;
        if (pendingQueueRef.current.has(student.id)) return;
        const existing = existingRecordByStudentRef.current.get(student.id);
        if (existing && MARKED_STATUSES.has(String(existing.status || '').toLowerCase())) {
          return;
        }
        list.push(student);
      });

      list.sort((a, b) => {
        const clsA = classNameMap.get(a.class_id) || '';
        const clsB = classNameMap.get(b.class_id) || '';
        if (clsA !== clsB) return clsA.localeCompare(clsB);
        const rA = parseInt(normalizeRoll(a.roll), 10);
        const rB = parseInt(normalizeRoll(b.roll), 10);
        if (Number.isFinite(rA) && Number.isFinite(rB) && rA !== rB) return rA - rB;
        return a.student_name.localeCompare(b.student_name);
      });

      return list;
    },
    [allowedClassIds, classNameMap]
  );

  const handleOpenAbsentSheet = async () => {
    if (isPreparingAbsent || isSavingAbsent || isLoadingData) return;
    setShowAbsentSheet(true);
    setAbsentError(null);
    setIsPreparingAbsent(true);
    try {
      if (pendingQueueRef.current.size > 0) {
        await flushQueue();
      }
      const nextScope = absentClassScope || ALL_CLASSES_VALUE;
      const unmarked = computeRemainingUnmarked(nextScope);
      setAbsentCandidates(unmarked);
      setSelectedAbsentIds(new Set(unmarked.map((s) => s.id)));
    } finally {
      setIsPreparingAbsent(false);
    }
  };

  const handleAbsentScopeChange = (nextScope: string) => {
    setAbsentClassScope(nextScope);
    const unmarked = computeRemainingUnmarked(nextScope);
    setAbsentCandidates(unmarked);
    setSelectedAbsentIds(new Set(unmarked.map((s) => s.id)));
  };

  const handleToggleAbsentStudent = (studentId: string) => {
    setSelectedAbsentIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const handleConfirmMarkAbsent = async () => {
    if (!madrasah?.id || isSavingAbsent) return;
    const toMark = absentCandidates.filter((s) => selectedAbsentIds.has(s.id));
    if (toMark.length === 0) return;

    setIsSavingAbsent(true);
    setAbsentError(null);

    try {
      if (pendingQueueRef.current.size > 0) {
        const flushedOk = await flushQueue();
        if (!flushedOk) {
          setAbsentError(
            isBn
              ? 'আগের স্ক্যান করা হাজিরা সিঙ্ক হয়নি। ইন্টারনেট চেক করে আবার চেষ্টা করুন।'
              : 'Pending scans failed to sync. Please check connection and retry.'
          );
          return;
        }
      }

      const resolvedYearId = activeYearId || parsedInstConfig?.active_academic_year_id || null;
      const validatedYearId = resolvedYearId && UUID_REGEX.test(resolvedYearId) ? resolvedYearId : null;
      const sessVal = currentSessionRef.current;
      const normalizedSession = sessVal === 'all' || sessVal === 'daily' ? null : sessVal;

      const insertRows = toMark.map((student) => ({
        institution_id: madrasah.id,
        class_id: student.class_id,
        student_id: student.id,
        status: 'absent' as const,
        date: selectedDate,
        session: normalizedSession,
        arrival_time: null,
        late_minutes: null,
        recorded_by: userId,
        academic_year_id: validatedYearId,
      }));

      const savedRows: ExistingAttendanceLite[] = [];
      for (let i = 0; i < insertRows.length; i += 50) {
        const chunk = insertRows.slice(i, i + 50);
        const res = await SupabaseWrapper.safeInsert('attendance', chunk);
        if (Array.isArray(res)) {
          res.forEach((r: any) => {
            if (r?.id && r?.student_id) {
              savedRows.push({
                id: r.id,
                student_id: r.student_id,
                status: r.status || 'absent',
                session: r.session ?? null,
                arrival_time: r.arrival_time ?? null,
              });
            }
          });
        }
      }

      // Sync newly marked absent rows into local memory index
      const nextAll = [...allAttendanceRowsRef.current];
      const byStudentSaved = new Map<string, ExistingAttendanceLite>();
      savedRows.forEach((sr) => byStudentSaved.set(sr.student_id, sr));

      toMark.forEach((student) => {
        const row = byStudentSaved.get(student.id) || {
          id: `local-absent-${student.id}`,
          student_id: student.id,
          status: 'absent',
          session: normalizedSession,
          arrival_time: null,
        };
        const idx = nextAll.findIndex((r) => r.id === row.id);
        if (idx >= 0) nextAll[idx] = row;
        else nextAll.push(row);
        existingRecordByStudentRef.current.set(student.id, row);
      });
      allAttendanceRowsRef.current = nextAll;
      hasSavedAnyRef.current = true;

      await invalidateAttendanceCaches();

      // Non-blocking Parent Portal Push Notifications for newly marked absent students
      if (isParentPortalActive) {
        try {
          NotificationService.sendAbsentNotifications({
            institutionId: madrasah.id,
            institutionName: madrasah.name,
            institutionConfig: parsedInstConfig,
            date: selectedDate,
            className:
              absentClassScope !== ALL_CLASSES_VALUE
                ? classNameMap.get(absentClassScope) || ''
                : '',
            absentees: toMark.map((s) => ({
              id: s.id,
              student_name: s.student_name,
              name_en: s.name_en || undefined,
              roll: s.roll ?? undefined,
              guardian_phone: s.guardian_phone || undefined,
              guardian_phone_2: s.guardian_phone_2 || undefined,
              class_name: classNameMap.get(s.class_id) || '',
            })),
          }).catch((pushErr) =>
            console.warn('[QR Attendance] Absent push notification notice:', pushErr)
          );
        } catch (pushErr) {
          console.warn('[QR Attendance] Absent push trigger notice:', pushErr);
        }
      }

      // Non-blocking Auto SMS for newly marked absent students
      if (isInstitutionAutoSmsEnabled && autoSmsEnabledRef.current) {
        dispatchAttendanceSmsByStatus(
          'absent',
          toMark.map((student) => ({ student }))
        );
      }

      const countStr = isBn ? toMark.length.toLocaleString('bn-BD') : String(toMark.length);
      showStatusToastMessage(
        isBn
          ? `${countStr} জনকে অনুপস্থিত সেভ ও নোটিফিকেশন পাঠানো হয়েছে ✅`
          : `${countStr} marked absent & notifications sent ✅`
      );
      setShowAbsentSheet(false);
      playTone('success');
    } catch (err) {
      console.error('[QR Attendance] Mark remaining absent error:', err);
      setAbsentError(
        isBn
          ? 'অনুপস্থিত সেভ করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।'
          : 'Failed to save absent records. Please try again.'
      );
    } finally {
      setIsSavingAbsent(false);
    }
  };

  if (!isOpen) return null;

  const formatSessionLabel = (s: { id: string; name: string }) => {
    if (isBn) {
      return s.name === 'Morning' ? 'সকাল' : s.name === 'Afternoon' ? 'বিকাল' : s.name;
    }
    return s.name === 'সকাল' ? 'Morning' : s.name === 'বিকাল' ? 'Afternoon' : s.name;
  };

  const fmtNum = (n: number) => (isBn ? n.toLocaleString('bn-BD') : String(n));

  return (
    <div
      className={
        inlineMode
          ? 'w-full max-w-lg mx-auto animate-in fade-in duration-200'
          : 'fixed inset-0 z-[1000] bg-slate-950/90 backdrop-blur-md flex items-center justify-center sm:p-4 animate-in fade-in duration-200'
      }
    >
      <div
        className={`${
          inlineMode
            ? 'w-full rounded-3xl shadow-xl'
            : 'w-full h-full sm:h-auto sm:max-h-[94vh] sm:max-w-lg sm:rounded-3xl shadow-2xl'
        } border flex flex-col overflow-hidden ${
          isDark
            ? 'bg-slate-900 border-slate-700 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Top Bar */}
        <div
          className={`px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <QrCode size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black font-noto leading-tight truncate">
                {isBn ? 'QR স্মার্ট হাজিরা স্ক্যানার' : 'QR Smart Attendance Scanner'}
              </h2>
              <div className="flex items-center gap-2 text-[10.5px] font-bold text-slate-400 mt-0.5">
                <span className="inline-flex items-center gap-1">
                  <Calendar size={11} />
                  {formattedDateDisplay}
                </span>
                {!isLoadingData && (
                  <span>
                    • {isBn ? `${fmtNum(loadedStudentCount)} শিক্ষার্থী প্রস্তুত` : `${loadedStudentCount} students ready`}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              title={isBn ? 'সাউন্ড চালু/বন্ধ' : 'Toggle Beep Sound'}
              className={`w-9 h-9 rounded-xl flex items-center justify-center border transition-colors ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} className="text-slate-400" />}
            </button>
            <button
              type="button"
              onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
              title={isBn ? 'ক্যামেরা পরিবর্তন করুন' : 'Switch Camera'}
              className={`w-9 h-9 rounded-xl flex items-center justify-center border transition-colors ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-blue-400 hover:bg-slate-700'
                  : 'bg-blue-50 border-blue-100 text-[#2563EB] hover:bg-blue-100'
              }`}
            >
              <SwitchCamera size={16} />
            </button>
            <button
              type="button"
              onClick={handleSaveAndClose}
              disabled={isClosing || isFlushing}
              title={isBn ? 'বন্ধ করুন' : 'Close'}
              className={`w-9 h-9 rounded-xl flex items-center justify-center border transition-colors ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                  : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
              }`}
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Session & Auto-SMS Controls Strip */}
        <div
          className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${
            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-slate-50/80 border-slate-100'
          }`}
        >
          {sessions.length > 0 ? (
            <div className="flex items-center gap-1 flex-wrap">
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => void handleSessionChange(s.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-black font-noto transition-all border ${
                    currentSession === s.id
                      ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                      : isDark
                      ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {formatSessionLabel(s)}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-[11px] font-bold text-slate-500 font-noto">
              {isBn ? 'দৈনিক হাজিরা' : 'Daily Attendance'}
            </span>
          )}

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Strict / Verified QR Anti-Forgery Toggle */}
            <button
              type="button"
              onClick={toggleStrictMode}
              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black font-noto inline-flex items-center gap-1 border transition-all cursor-pointer ${
                strictMode
                  ? isDark
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : isDark
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : 'bg-amber-50 border-amber-300 text-amber-800'
              }`}
              title={
                strictMode
                  ? isBn
                    ? 'শুধু স্বাক্ষরিত ভেরিফায়েড কার্ড গ্রহণ করা হবে'
                    : 'Only signed verified Deenora cards accepted'
                  : isBn
                  ? 'পুরনো আনসাইনড কার্ডও স্ক্যান করা যাবে (রিসেট/ভুল সিগনেচার তবুও বাতিল হবে)'
                  : 'Legacy unsigned cards allowed (revoked/invalid signatures remain blocked)'
              }
            >
              {strictMode ? <ShieldCheck size={12} /> : <ShieldAlert size={12} />}
              <span>
                {strictMode
                  ? isBn ? 'নিরাপদ QR' : 'Verified QR'
                  : isBn ? 'পুরনো কার্ড চালু' : 'Legacy QR On'}
              </span>
            </button>

            {/* Auto-SMS Status & Toggle */}
            <button
              type="button"
              disabled={!isInstitutionAutoSmsEnabled}
              onClick={() => isInstitutionAutoSmsEnabled && setAutoSmsEnabled((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black font-noto inline-flex items-center gap-1.5 border transition-all ${
                !isInstitutionAutoSmsEnabled
                  ? isDark
                    ? 'bg-slate-800/60 border-slate-700 text-slate-500 cursor-not-allowed'
                    : 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                  : autoSmsEnabled
                  ? isDark
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-400'
                  : 'bg-white border-slate-200 text-slate-500'
              }`}
              title={
                isInstitutionAutoSmsEnabled
                  ? isBn
                    ? 'নতুন স্ক্যানের পর অটো উপস্থিতি SMS চালু/বন্ধ করুন'
                    : 'Toggle Auto Attendance SMS for newly scanned students'
                  : isBn
                  ? 'প্রতিষ্ঠানের অটো হাজিরা SMS ফিচার বন্ধ আছে'
                  : 'Institution Auto Attendance SMS is disabled'
              }
            >
              <MessageSquare size={12} />
              <span>
                {isBn ? 'অটো SMS:' : 'Auto SMS:'}{' '}
                {!isInstitutionAutoSmsEnabled
                  ? 'OFF'
                  : autoSmsEnabled
                  ? 'ON'
                  : 'PAUSED'}
              </span>
            </button>
          </div>
        </div>

        {/* Present / Late Mode + Optional Late Cutoff Time Strip */}
        <div
          className={`px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${
            isDark ? 'bg-slate-900/90 border-slate-800' : 'bg-white border-slate-100'
          }`}
        >
          <div
            className={`inline-flex items-center p-0.5 rounded-xl border ${
              isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-100 border-slate-200'
            }`}
            role="group"
            aria-label={isBn ? 'স্ক্যান স্ট্যাটাস মোড' : 'Scan status mode'}
          >
            <button
              type="button"
              onClick={() => setScanMode('present')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-black font-noto transition-all cursor-pointer ${
                scanMode === 'present'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : isDark
                  ? 'text-slate-300 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isBn ? 'উপস্থিত (Present)' : 'Present'}
            </button>
            <button
              type="button"
              onClick={() => setScanMode('late')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-black font-noto transition-all cursor-pointer ${
                scanMode === 'late'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : isDark
                  ? 'text-slate-300 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isBn ? 'দেরি (Late)' : 'Late'}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <label
              htmlFor="qr-late-cutoff-time"
              className={`inline-flex items-center gap-1 text-[10.5px] font-bold font-noto whitespace-nowrap ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              <Clock size={12} className={lateCutoffTime ? 'text-amber-500' : ''} />
              <span>{isBn ? 'দেরি সময়:' : 'Late After:'}</span>
            </label>
            <input
              id="qr-late-cutoff-time"
              type="time"
              value={lateCutoffTime}
              onChange={(e) => handleLateCutoffChange(e.target.value)}
              className={`h-7 px-1.5 rounded-lg border text-[11px] font-mono font-bold outline-none ${
                lateCutoffTime
                  ? isDark
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-amber-50 border-amber-300 text-amber-800'
                  : isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-300'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            />
            {lateCutoffTime && (
              <button
                type="button"
                onClick={() => handleLateCutoffChange('')}
                title={isBn ? 'সময় সীমা মুছুন' : 'Clear cutoff time'}
                className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                  isDark
                    ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                    : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                }`}
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Live Camera Viewport */}
        <div className="relative flex-1 min-h-[300px] sm:min-h-[360px] bg-slate-950 overflow-hidden flex items-center justify-center">
          {/* Hidden offscreen canvas for QR decoding */}
          <canvas ref={canvasRef} className="hidden" />

          {/* Live Video Element */}
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`w-full h-full object-cover ${
              facingMode === 'user' ? 'scale-x-[-1]' : ''
            } ${cameraStatus === 'ready' ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Loading Students State */}
          {isLoadingData && (
            <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center p-6 text-center gap-3 z-20">
              <Loader2 size={32} className="text-emerald-400 animate-spin" />
              <p className="text-sm font-bold text-slate-200 font-noto">
                {isBn ? 'শিক্ষার্থীদের তালিকা লোড হচ্ছে...' : 'Loading student index...'}
              </p>
            </div>
          )}

          {/* Data Error State */}
          {!isLoadingData && dataError && (
            <div className="absolute inset-0 bg-slate-950/95 flex flex-col items-center justify-center p-6 text-center gap-3 z-20">
              <XCircle size={36} className="text-rose-400" />
              <p className="text-sm font-bold text-slate-200 font-noto max-w-xs">{dataError}</p>
            </div>
          )}

          {/* Camera Starting State */}
          {!isLoadingData && !dataError && cameraStatus === 'starting' && (
            <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center p-6 text-center gap-3 z-10">
              <Camera size={32} className="text-blue-400 animate-pulse" />
              <p className="text-sm font-bold text-slate-200 font-noto">
                {isBn ? 'ক্যামেরা চালু হচ্ছে...' : 'Starting camera...'}
              </p>
            </div>
          )}

          {/* Camera Error State */}
          {!isLoadingData && !dataError && cameraStatus === 'error' && (
            <div className="absolute inset-0 bg-slate-950/95 flex flex-col items-center justify-center p-6 text-center gap-3 z-20">
              <AlertTriangle size={36} className="text-amber-400" />
              <p className="text-sm font-bold text-slate-200 font-noto max-w-xs">
                {cameraError}
              </p>
              <button
                type="button"
                onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-black font-noto inline-flex items-center gap-1.5"
              >
                <RefreshCw size={14} />
                {isBn ? 'আবার চেষ্টা করুন' : 'Try Again'}
              </button>
            </div>
          )}

          {/* Viewfinder Frame Overlay */}
          {!isLoadingData && !dataError && cameraStatus === 'ready' && (
            <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center z-10">
              {/* Subtle Edge Flash Overlay */}
              <div
                className={`absolute inset-0 border-4 transition-colors duration-200 ${
                  flashState === 'success'
                    ? 'border-emerald-400 bg-emerald-500/10'
                    : flashState === 'late'
                    ? 'border-amber-400 bg-amber-500/15'
                    : flashState === 'duplicate'
                    ? 'border-amber-400 bg-amber-500/10'
                    : flashState === 'error'
                    ? 'border-rose-500 bg-rose-500/15'
                    : 'border-transparent'
                }`}
              />

              {/* Central Scanning Frame */}
              <div
                className={`relative w-56 h-56 sm:w-64 sm:h-64 rounded-2xl transition-all duration-200 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] ${
                  flashState === 'success'
                    ? 'ring-2 ring-emerald-400'
                    : flashState === 'late' || flashState === 'duplicate'
                    ? 'ring-2 ring-amber-400'
                    : flashState === 'error'
                    ? 'ring-2 ring-rose-500'
                    : 'ring-1 ring-white/30'
                }`}
              >
                {/* Corner Brackets */}
                <span
                  className={`absolute -top-0.5 -left-0.5 w-7 h-7 border-t-4 border-l-4 rounded-tl-xl ${
                    scanMode === 'late' ? 'border-amber-400' : 'border-emerald-400'
                  }`}
                />
                <span
                  className={`absolute -top-0.5 -right-0.5 w-7 h-7 border-t-4 border-r-4 rounded-tr-xl ${
                    scanMode === 'late' ? 'border-amber-400' : 'border-emerald-400'
                  }`}
                />
                <span
                  className={`absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-4 border-l-4 rounded-bl-xl ${
                    scanMode === 'late' ? 'border-amber-400' : 'border-emerald-400'
                  }`}
                />
                <span
                  className={`absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-4 border-r-4 rounded-br-xl ${
                    scanMode === 'late' ? 'border-amber-400' : 'border-emerald-400'
                  }`}
                />

                {/* Animated Laser Scan Line */}
                <div
                  className={`absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-gradient-to-r from-transparent to-transparent animate-pulse ${
                    scanMode === 'late'
                      ? 'via-amber-400 shadow-[0_0_12px_#fbbf24]'
                      : 'via-emerald-400 shadow-[0_0_12px_#34d399]'
                  }`}
                />
              </div>

              <div className="mt-4 px-3.5 py-1 rounded-full bg-slate-950/70 text-white/90 text-[11px] font-bold font-noto backdrop-blur-xs">
                {isBn
                  ? 'আইডি কার্ডের QR কোড ফ্রেমের ভেতর ধরুন'
                  : 'Align Student ID Card QR inside the frame'}
              </div>
            </div>
          )}

          {/* Status Toast Banner (e.g. Mark Remaining Absent success) */}
          {statusToast && !showAbsentSheet && (
            <div className="absolute top-3 inset-x-3 z-30 animate-in fade-in slide-in-from-top-2 duration-200">
              <div className="rounded-xl px-3.5 py-2.5 bg-emerald-950/95 border border-emerald-400/60 text-white text-xs font-black font-noto flex items-center justify-between gap-2 shadow-lg">
                <span>{statusToast}</span>
                <button
                  type="button"
                  onClick={() => setStatusToast(null)}
                  className="text-emerald-200 hover:text-white shrink-0 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {/* Instant Scan Result Toast Card */}
          {feedback && !showAbsentSheet && (
            <div className="absolute bottom-3 inset-x-3 z-30 animate-in slide-in-from-bottom-3 duration-200">
              <div
                className={`rounded-2xl p-3 border shadow-xl backdrop-blur-md flex items-center gap-3 ${
                  feedback.kind === 'success'
                    ? 'bg-emerald-950/95 border-emerald-400/60 text-white'
                    : feedback.kind === 'late' || feedback.kind === 'duplicate'
                    ? 'bg-amber-950/95 border-amber-400/60 text-white'
                    : 'bg-rose-950/95 border-rose-400/60 text-white'
                }`}
              >
                {feedback.student ? (
                  feedback.student.photo_url ? (
                    <img
                      src={feedback.student.photo_url}
                      alt={feedback.student.student_name}
                      className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl object-cover border-2 border-white/30 shrink-0 bg-slate-800 shadow-md"
                    />
                  ) : (
                    <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-white/15 border-2 border-white/25 flex items-center justify-center text-xl font-black shrink-0">
                      {feedback.student.student_name.charAt(0).toUpperCase()}
                    </div>
                  )
                ) : (
                  <div className="w-11 h-11 rounded-xl bg-rose-500/20 flex items-center justify-center shrink-0">
                    <XCircle size={22} className="text-rose-300" />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  {feedback.student && (
                    <div className="text-sm font-black font-noto truncate leading-tight">
                      {feedback.student.student_name}
                    </div>
                  )}
                  <div
                    className={`text-xs font-black font-noto mt-0.5 ${
                      feedback.kind === 'success'
                        ? 'text-emerald-300'
                        : feedback.kind === 'late' || feedback.kind === 'duplicate'
                        ? 'text-amber-300'
                        : 'text-rose-200'
                    }`}
                  >
                    {feedback.title}
                  </div>
                  {feedback.subtitle && (
                    <div className="text-[11px] text-white/80 font-medium truncate mt-0.5 font-noto">
                      {feedback.subtitle}
                    </div>
                  )}
                </div>

                {feedback.kind === 'success' ? (
                  <CheckCircle2 size={24} className="text-emerald-400 shrink-0" />
                ) : feedback.kind === 'late' ? (
                  <Clock size={24} className="text-amber-400 shrink-0" />
                ) : feedback.kind === 'duplicate' ? (
                  <UserCheck size={24} className="text-amber-400 shrink-0" />
                ) : null}
              </div>
            </div>
          )}

          {/* Inline Confirmation Sheet: Mark Remaining Absent */}
          {showAbsentSheet && (
            <div
              className={`absolute inset-0 z-40 flex flex-col p-4 overflow-hidden animate-in fade-in duration-150 ${
                isDark ? 'bg-slate-900/98 text-slate-100' : 'bg-white/98 text-slate-900'
              }`}
            >
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                    <UserX size={17} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black font-noto leading-tight">
                      {isBn ? 'বাকিদের অনুপস্থিত করুন' : 'Mark Remaining Absent'}
                    </h3>
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto">
                      {formattedDateDisplay}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSavingAbsent}
                  onClick={() => setShowAbsentSheet(false)}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center border cursor-pointer ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-300'
                      : 'bg-slate-50 border-slate-200 text-slate-500'
                  }`}
                >
                  <X size={15} />
                </button>
              </div>

              {/* Class Scope Selector */}
              <div className="py-2.5 flex items-center justify-between gap-2 shrink-0">
                <label
                  htmlFor="qr-absent-class-scope"
                  className="text-xs font-black font-noto whitespace-nowrap"
                >
                  {isBn ? 'শ্রেণি নির্বাচন:' : 'Class Scope:'}
                </label>
                <select
                  id="qr-absent-class-scope"
                  value={absentClassScope}
                  disabled={isPreparingAbsent || isSavingAbsent}
                  onChange={(e) => handleAbsentScopeChange(e.target.value)}
                  className={`flex-1 max-w-[230px] h-9 px-2.5 rounded-xl border text-xs font-bold font-noto outline-none ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-100'
                      : 'bg-slate-50 border-slate-200 text-slate-800'
                  }`}
                >
                  <option value={ALL_CLASSES_VALUE}>
                    {isBn ? 'সব শ্রেণি' : 'All Classes'}
                  </option>
                  {scopedClasses.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.class_name}
                    </option>
                  ))}
                </select>
              </div>

              {isPreparingAbsent ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs font-bold font-noto text-slate-500">
                  <Loader2 size={24} className="animate-spin text-rose-500" />
                  <span>{isBn ? 'তালিকা প্রস্তুত হচ্ছে...' : 'Preparing list...'}</span>
                </div>
              ) : absentCandidates.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center p-4">
                  <CheckCircle2 size={32} className="text-emerald-500" />
                  <p className="text-sm font-black font-noto">
                    {isBn
                      ? 'সব শিক্ষার্থীর হাজিরা নেওয়া হয়েছে ✅'
                      : 'All students already have attendance marked ✅'}
                  </p>
                </div>
              ) : (
                <>
                  <div
                    className={`px-3 py-2 rounded-xl border text-xs font-bold font-noto mb-2 shrink-0 ${
                      isDark
                        ? 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {isBn
                      ? `মোট ${fmtNum(absentCandidates.length)} জন শিক্ষার্থী এখনো স্ক্যান করেনি। এদের সবাইকে অনুপস্থিত (Absent) হিসেবে সেভ করবেন?`
                      : `${absentCandidates.length} students have not been scanned yet. Mark selected (${selectedAbsentIds.size}) as Absent?`}
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-bold font-noto mb-1.5 px-1 shrink-0">
                    <span className="text-slate-500 dark:text-slate-400">
                      {isBn
                        ? `নির্বাচিত: ${fmtNum(selectedAbsentIds.size)} / ${fmtNum(absentCandidates.length)} জন`
                        : `Selected: ${selectedAbsentIds.size} / ${absentCandidates.length}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedAbsentIds.size === absentCandidates.length) {
                          setSelectedAbsentIds(new Set());
                        } else {
                          setSelectedAbsentIds(new Set(absentCandidates.map((s) => s.id)));
                        }
                      }}
                      className="text-[#2563EB] dark:text-blue-400 font-black cursor-pointer"
                    >
                      {selectedAbsentIds.size === absentCandidates.length
                        ? isBn
                          ? 'সব আনচেক করুন'
                          : 'Uncheck all'
                        : isBn
                        ? 'সব নির্বাচন করুন'
                        : 'Select all'}
                    </button>
                  </div>

                  <div
                    className={`flex-1 overflow-y-auto rounded-xl border divide-y ${
                      isDark
                        ? 'border-slate-800 divide-slate-800 bg-slate-950/40'
                        : 'border-slate-200 divide-slate-100 bg-slate-50/50'
                    }`}
                  >
                    {absentCandidates.map((st) => {
                      const checked = selectedAbsentIds.has(st.id);
                      const cName = classNameMap.get(st.class_id) || '';
                      return (
                        <label
                          key={st.id}
                          className={`flex items-center gap-2.5 px-3 py-2 cursor-pointer text-xs font-noto transition-colors ${
                            checked
                              ? isDark
                                ? 'bg-rose-500/10'
                                : 'bg-rose-50/70'
                              : ''
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isSavingAbsent}
                            onChange={() => handleToggleAbsentStudent(st.id)}
                            className="w-4 h-4 accent-rose-600 rounded shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-bold truncate">{st.student_name}</div>
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                              {cName}
                              {st.roll !== undefined && st.roll !== null && String(st.roll) !== ''
                                ? `${cName ? ' • ' : ''}${isBn ? 'রোল' : 'Roll'}: ${st.roll}`
                                : ''}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}

              {absentError && (
                <p className="mt-2 text-xs font-bold text-rose-600 dark:text-rose-400 font-noto shrink-0">
                  {absentError}
                </p>
              )}

              <div className="pt-3 flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isSavingAbsent}
                  onClick={() => setShowAbsentSheet(false)}
                  className={`flex-1 h-10 rounded-xl border text-xs font-black font-noto cursor-pointer ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-200'
                      : 'bg-slate-100 border-slate-200 text-slate-700'
                  }`}
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={
                    isPreparingAbsent || isSavingAbsent || selectedAbsentIds.size === 0
                  }
                  onClick={() => void handleConfirmMarkAbsent()}
                  className="flex-[1.6] h-10 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-black font-noto inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {isSavingAbsent ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <UserX size={14} />
                  )}
                  <span>
                    {isSavingAbsent
                      ? isBn
                        ? 'সেভ হচ্ছে...'
                        : 'Saving...'
                      : isBn
                      ? `অনুপস্থিত সেভ করুন (${fmtNum(selectedAbsentIds.size)})`
                      : `Save Absent (${selectedAbsentIds.size})`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Flush Error Alert */}
        {flushError && (
          <div className="px-4 py-2 bg-rose-500/15 border-t border-rose-500/30 flex items-center justify-between gap-2 text-rose-600 dark:text-rose-300 text-xs font-bold font-noto">
            <span>{flushError}</span>
            <button
              type="button"
              onClick={() => void flushQueue()}
              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-black shrink-0"
            >
              {isBn ? 'আবার চেষ্টা' : 'Retry'}
            </button>
          </div>
        )}

        {/* Recent Scans Mini Strip */}
        {recentScans.length > 0 && (
          <div
            className={`px-4 py-2 border-t flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0 ${
              isDark ? 'bg-slate-900/80 border-slate-800' : 'bg-slate-50 border-slate-100'
            }`}
          >
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider shrink-0">
              {isBn ? 'সাম্প্রতিক:' : 'Recent:'}
            </span>
            {recentScans.map((item) => (
              <span
                key={item.id}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold font-noto whitespace-nowrap shrink-0 border ${
                  item.status === 'late'
                    ? isDark
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                    : isDark
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {item.name}
                {item.roll ? ` (${item.roll})` : ''}
                {item.status === 'late' ? ' ⏰' : ''}
              </span>
            ))}
          </div>
        )}

        {/* Bottom Counter, Mark Remaining Absent & Save/Close Footer */}
        <div
          className={`px-4 py-3 border-t flex flex-col gap-2.5 shrink-0 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
              <span className="text-xs font-black font-noto">
                {isBn
                  ? `আজ স্ক্যান হয়েছে: ${fmtNum(scannedCount)} জন`
                  : `Scanned Today: ${scannedCount}`}
              </span>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-black font-noto inline-flex items-center gap-1.5 border ${
                pendingCount > 0
                  ? isDark
                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                    : 'bg-amber-50 border-amber-200 text-amber-700'
                  : isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-400'
                  : 'bg-slate-100 border-slate-200 text-slate-500'
              }`}
            >
              {isFlushing && <Loader2 size={11} className="animate-spin" />}
              {isBn
                ? `সিঙ্ক বাকি: ${fmtNum(pendingCount)} জন`
                : `Pending Sync: ${pendingCount}`}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isLoadingData || Boolean(dataError) || isClosing || isSavingAbsent || isPreparingAbsent}
              onClick={() => void handleOpenAbsentSheet()}
              className={`w-full px-4 h-11 rounded-2xl border font-black text-xs font-noto flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer ${
                isDark
                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-300 hover:bg-rose-500/25'
                  : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
              }`}
            >
              {isPreparingAbsent ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <UserX size={15} />
              )}
              <span>
                {isBn ? 'বাকিদের অনুপস্থিত করুন' : 'Mark Remaining Absent'}
              </span>
            </button>

            <button
              type="button"
              disabled={isClosing || isFlushing || isSavingAbsent}
              onClick={handleSaveAndClose}
              className="w-full px-5 h-11 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-black text-xs font-noto flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer"
            >
              {isClosing || isFlushing ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Save size={15} />
              )}
              <span>
                {isClosing
                  ? isBn
                    ? 'সেভ হচ্ছে...'
                    : 'Saving...'
                  : isBn
                  ? 'এখনই সেভ ও বন্ধ করুন'
                  : 'Save & Close'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
