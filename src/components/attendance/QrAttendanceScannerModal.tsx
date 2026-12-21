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
} from 'lucide-react';
import { supabase, smsApi } from 'supabase';
import { Institution, Class, Language } from 'types';
import { fetchAllPaginated } from '../../utils/paginatedQuery';
import { SupabaseWrapper } from 'services/supabaseWrapper';
import { requestManager } from 'services/RequestManager';
import { CacheService } from 'services/cacheService';

interface QrStudentRecord {
  id: string;
  student_name: string;
  roll?: string | number | null;
  registration_number?: string | null;
  class_id: string;
  guardian_phone?: string | null;
  photo_url?: string | null;
}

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
}

interface ScanFeedback {
  id: number;
  kind: 'success' | 'duplicate' | 'error';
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
  onAttendanceUpdated: () => void | Promise<void>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COOLDOWN_MS = 3000;
const AUTO_FLUSH_INTERVAL_MS = 5000;
const AUTO_FLUSH_BATCH_SIZE = 5;
const SCAN_INTERVAL_MS = 180;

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
  onAttendanceUpdated,
}) => {
  const isBn = lang === 'bn';

  const isInstitutionAutoSmsEnabled = Boolean(
    (madrasah?.config_json as any)?.features?.student_attendance_sms
  );

  // Compute initial normalized session
  const resolveInitialSession = useCallback(() => {
    if (sessions.length > 0) {
      if (sessions.some((s) => s.id === activeSession)) return activeSession;
      return sessions[0].id;
    }
    return activeSession || 'daily';
  }, [sessions, activeSession]);

  const [currentSession, setCurrentSession] = useState<string>(resolveInitialSession);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [autoSmsEnabled, setAutoSmsEnabled] = useState<boolean>(isInstitutionAutoSmsEnabled);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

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
  const [flashState, setFlashState] = useState<'idle' | 'success' | 'duplicate' | 'error'>('idle');
  const [recentScans, setRecentScans] = useState<
    Array<{ id: string; name: string; className: string; roll?: string | number | null; time: string }>
  >([]);

  // DOM & Media refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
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
    if (isOpen) {
      setCurrentSession(resolveInitialSession());
      setAutoSmsEnabled(isInstitutionAutoSmsEnabled);
    }
  }, [isOpen, resolveInitialSession, isInstitutionAutoSmsEnabled]);

  const classNameMap = useMemo(() => {
    const map = new Map<string, string>();
    classes.forEach((c) => {
      if (c?.id) map.set(c.id, c.class_name || '');
    });
    return map;
  }, [classes]);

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
          if (match.status === 'present') {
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

  // Flush queued scans in batches to Supabase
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
      const resolvedYearId = activeYearId || madrasah.config_json?.active_academic_year_id || null;
      const validatedYearId = resolvedYearId && UUID_REGEX.test(resolvedYearId) ? resolvedYearId : null;

      const updates: any[] = [];
      const inserts: any[] = [];

      snapshot.forEach((item) => {
        const baseRecord = {
          institution_id: madrasah.id,
          class_id: item.student.class_id,
          student_id: item.student.id,
          status: 'present' as const,
          date: selectedDate,
          session: item.session,
          arrival_time: item.arrivalTime,
          late_minutes: null,
          recorded_by: userId,
          academic_year_id: validatedYearId,
        };

        if (item.existingId) {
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

      // Non-blocking Auto Attendance SMS ONLY for newly flushed present students
      if (isInstitutionAutoSmsEnabled && autoSmsEnabledRef.current && snapshot.length > 0) {
        const templates = (madrasah?.config_json as any)?.features?.sms_templates || {};
        const presentTemplate =
          templates.attendance_present ||
          (isBn
            ? '{institution_name}\n{student_name} (রোল:{roll}) আজ উপস্থিত।'
            : '{institution_name}\n{student_name} (Roll:{roll}) is PRESENT today.');

        const smsTargets = snapshot
          .map((item) => ({
            ...item.student,
            institution_id: madrasah.id,
          }))
          .filter((s) => Boolean(s.guardian_phone && String(s.guardian_phone).trim()));

        if (smsTargets.length > 0 && presentTemplate) {
          smsApi.sendBulk(madrasah.id, smsTargets as any, presentTemplate).catch((smsErr) => {
            console.error('[QR Attendance] Auto SMS error:', smsErr);
          });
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
  }, [madrasah, activeYearId, selectedDate, userId, isInstitutionAutoSmsEnabled, isBn]);

  // Backward-compatible QR payload parser (O(1) / in-memory lookup)
  const resolveStudentFromQr = useCallback((rawPayload: string): QrStudentRecord | null => {
    const cleaned = String(rawPayload || '').trim();
    if (!cleaned) return null;

    // Priority 1: DNRA_ID:<uuid> or ID:<uuid>
    const idMatch = cleaned.match(/(?:^|[\r\n])\s*(?:DNRA_ID|ID)\s*:\s*([^\r\n]+)/i);
    if (idMatch && idMatch[1]) {
      const candidateId = idMatch[1].trim().toLowerCase();
      const byId = studentByIdMapRef.current.get(candidateId);
      if (byId) return byId;
      const byReg = studentByRegNoMapRef.current.get(candidateId);
      if (byReg) return byReg;
    }

    // Priority 2: Legacy printed Deenora ID cards: "Student: <name> (<regOrRoll>)"
    const studentLineMatch = cleaned.match(/(?:^|[\r\n])\s*Student\s*:\s*(.+?)\s*\(([^)]*)\)/i);
    if (studentLineMatch) {
      const parsedName = normalizeText(studentLineMatch[1]);
      const parsedIdentifier = (studentLineMatch[2] || '').trim();

      if (parsedIdentifier) {
        const byReg = studentByRegNoMapRef.current.get(parsedIdentifier.toLowerCase());
        if (byReg) return byReg;
      }

      if (parsedName) {
        const sameNameCandidates = studentsByNameMapRef.current.get(parsedName) || [];
        if (sameNameCandidates.length === 1) {
          return sameNameCandidates[0];
        }
        if (sameNameCandidates.length > 1 && parsedIdentifier) {
          const targetRoll = normalizeRoll(parsedIdentifier);
          const matchedByRoll = sameNameCandidates.find(
            (s) =>
              (s.registration_number &&
                s.registration_number.trim().toLowerCase() === parsedIdentifier.toLowerCase()) ||
              (targetRoll && normalizeRoll(s.roll) === targetRoll)
          );
          if (matchedByRoll) return matchedByRoll;
        }
      }
    }

    // Priority 3: Raw QR text is directly a student ID or registration number
    const lowerRaw = cleaned.toLowerCase();
    const directId = studentByIdMapRef.current.get(lowerRaw);
    if (directId) return directId;

    const directReg = studentByRegNoMapRef.current.get(lowerRaw);
    if (directReg) return directReg;

    return null;
  }, []);

  const showVisualFeedback = useCallback(
    (
      kind: 'success' | 'duplicate' | 'error',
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
      const payload = String(rawText || '').trim();
      if (!payload) return;

      const now = Date.now();
      const lastSeen = cooldownMapRef.current.get(payload) || 0;
      if (now - lastSeen < COOLDOWN_MS) {
        return;
      }
      cooldownMapRef.current.set(payload, now);

      const student = resolveStudentFromQr(payload);
      if (!student) {
        playTone('error');
        showVisualFeedback(
          'error',
          isBn ? 'এই প্রতিষ্ঠানের শিক্ষার্থী পাওয়া যায়নি ❌' : 'Student not found in this institution ❌',
          isBn ? 'সঠিক প্রতিষ্ঠানের আইডি কার্ড স্ক্যান করুন' : 'Please scan a valid student ID card'
        );
        return;
      }

      const clsName = classNameMap.get(student.class_id) || '';

      // Already marked present for this date + session
      if (presentStudentIdsRef.current.has(student.id)) {
        playTone('duplicate');
        showVisualFeedback(
          'duplicate',
          isBn ? 'ইতিমধ্যে উপস্থিত আছে ✅' : 'Already Present ✅',
          clsName
            ? `${clsName}${student.roll ? ` • ${isBn ? 'রোল' : 'Roll'}: ${student.roll}` : ''}`
            : student.roll
            ? `${isBn ? 'রোল' : 'Roll'}: ${student.roll}`
            : undefined,
          student,
          clsName
        );
        return;
      }

      // New present scan -> mark in memory immediately & queue for batch upsert
      const arrivalTime = getCurrentHHMM();
      const existing = existingRecordByStudentRef.current.get(student.id);
      const sessVal = currentSessionRef.current;
      const normalizedSession = sessVal === 'all' || sessVal === 'daily' ? null : sessVal;

      presentStudentIdsRef.current.add(student.id);
      pendingQueueRef.current.set(student.id, {
        student,
        arrivalTime,
        existingId: existing?.id,
        session: normalizedSession,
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
        },
        ...prev.slice(0, 4),
      ]);

      playTone('success');
      showVisualFeedback(
        'success',
        isBn ? 'উপস্থিত ✅' : 'Present ✅',
        clsName
          ? `${clsName}${student.roll ? ` • ${isBn ? 'রোল' : 'Roll'}: ${student.roll}` : ''}`
          : student.roll
          ? `${isBn ? 'রোল' : 'Roll'}: ${student.roll}`
          : undefined,
        student,
        clsName
      );

      // Auto-flush immediately once 5 students are queued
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

        const buildStudentsQuery = (includeIsActive: boolean) => {
          let q = supabase
            .from('students')
            .select('id, student_name, roll, registration_number, class_id, guardian_phone, photo_url')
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

        let studentsRes = await fetchAllPaginated<QrStudentRecord>(() => buildStudentsQuery(true));
        if (
          studentsRes.error &&
          (studentsRes.error.code === 'PGRST204' ||
            String(studentsRes.error.message || '').includes('is_active'))
        ) {
          (window as any)._hasIsActive = false;
          studentsRes = await fetchAllPaginated<QrStudentRecord>(() => buildStudentsQuery(false));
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

  // Background auto-flush every 5 seconds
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

  if (!isOpen) return null;

  const formatSessionLabel = (s: { id: string; name: string }) => {
    if (isBn) {
      return s.name === 'Morning' ? 'সকাল' : s.name === 'Afternoon' ? 'বিকাল' : s.name;
    }
    return s.name === 'সকাল' ? 'Morning' : s.name === 'বিকাল' ? 'Afternoon' : s.name;
  };

  const formattedDateDisplay = (() => {
    const parts = String(selectedDate || '').split('-');
    if (parts.length !== 3) return selectedDate;
    const str = `${parts[2]}/${parts[1]}/${parts[0]}`;
    return isBn ? str.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : str;
  })();

  const fmtNum = (n: number) => (isBn ? n.toLocaleString('bn-BD') : String(n));

  return (
    <div className="fixed inset-0 z-[1000] bg-slate-950/90 backdrop-blur-md flex items-center justify-center sm:p-4 animate-in fade-in duration-200">
      <div
        className={`w-full h-full sm:h-auto sm:max-h-[94vh] sm:max-w-lg sm:rounded-3xl border flex flex-col overflow-hidden shadow-2xl ${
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
                    : flashState === 'duplicate'
                    ? 'ring-2 ring-amber-400'
                    : flashState === 'error'
                    ? 'ring-2 ring-rose-500'
                    : 'ring-1 ring-white/30'
                }`}
              >
                {/* Corner Brackets */}
                <span className="absolute -top-0.5 -left-0.5 w-7 h-7 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                <span className="absolute -top-0.5 -right-0.5 w-7 h-7 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                <span className="absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />

                {/* Animated Laser Scan Line */}
                <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_12px_#34d399] animate-pulse" />
              </div>

              <div className="mt-4 px-3.5 py-1 rounded-full bg-slate-950/70 text-white/90 text-[11px] font-bold font-noto backdrop-blur-xs">
                {isBn
                  ? 'আইডি কার্ডের QR কোড ফ্রেমের ভেতর ধরুন'
                  : 'Align Student ID Card QR inside the frame'}
              </div>
            </div>
          )}

          {/* Instant Scan Result Toast Card */}
          {feedback && (
            <div className="absolute bottom-3 inset-x-3 z-30 animate-in slide-in-from-bottom-3 duration-200">
              <div
                className={`rounded-2xl p-3 border shadow-xl backdrop-blur-md flex items-center gap-3 ${
                  feedback.kind === 'success'
                    ? 'bg-emerald-950/95 border-emerald-400/60 text-white'
                    : feedback.kind === 'duplicate'
                    ? 'bg-amber-950/95 border-amber-400/60 text-white'
                    : 'bg-rose-950/95 border-rose-400/60 text-white'
                }`}
              >
                {feedback.student ? (
                  feedback.student.photo_url ? (
                    <img
                      src={feedback.student.photo_url}
                      alt={feedback.student.student_name}
                      className="w-12 h-12 rounded-xl object-cover border border-white/25 shrink-0 bg-slate-800"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center text-lg font-black shrink-0">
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
                        : feedback.kind === 'duplicate'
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
                ) : feedback.kind === 'duplicate' ? (
                  <UserCheck size={24} className="text-amber-400 shrink-0" />
                ) : null}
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
                  isDark
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {item.name}
                {item.roll ? ` (${item.roll})` : ''}
              </span>
            ))}
          </div>
        )}

        {/* Bottom Counter & Save/Close Footer */}
        <div
          className={`px-4 py-3.5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'
          }`}
        >
          <div className="flex items-center justify-between sm:justify-start gap-3">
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

          <button
            type="button"
            disabled={isClosing || isFlushing}
            onClick={handleSaveAndClose}
            className="w-full sm:w-auto px-5 h-11 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-black text-xs font-noto flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer"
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
  );
};
