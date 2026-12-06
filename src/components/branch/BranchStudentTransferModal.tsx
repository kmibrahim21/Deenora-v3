import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ArrowRightLeft,
  Building2,
  Calendar,
  BookOpen,
  Users,
  Search,
  Check,
  AlertTriangle,
  AlertCircle,
  Loader2,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  PlusCircle,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';
import { Language } from 'types';
import { supabase } from 'supabase';
import { requestManager } from '../../services/RequestManager';
import { CacheService } from '../../services/cacheService';

export interface TransferBranchOption {
  id: string;
  name: string;
  studentCount: number;
  status?: string;
  is_active?: boolean;
}

interface SourceClassItem {
  id: string;
  class_name: string;
  sort_order?: number | null;
}

interface TargetClassItem {
  id: string;
  class_name: string;
  sort_order?: number | null;
  studentCount?: number;
}

interface TargetAcademicYearItem {
  id: string;
  year_name: string;
  start_date?: string;
  end_date?: string;
  status?: string;
}

interface SourceStudentItem {
  id: string;
  student_name: string;
  name_en?: string | null;
  roll?: number | null;
  class_id?: string | null;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  academic_year_id?: string | null;
  photo_url?: string | null;
  student_type?: string | null;
  department?: string | null;
}

interface TransferReport {
  transferredCount: number;
  failedCount: number;
  createdClasses: Array<{ id: string; class_name: string }>;
  transferred: Array<{
    old_id: string;
    new_id: string;
    student_name: string;
    target_class_name: string;
    new_roll: number;
  }>;
  failed: Array<{
    student_id: string;
    student_name: string;
    reason: string;
  }>;
  targetBranchName: string;
  targetAcademicYearName: string;
  zeroBalanceStartMonth: string;
  message: string;
}

interface BranchStudentTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  mainCampusId: string;
  mainCampusName: string;
  childBranches: TransferBranchOption[];
  initialTargetBranchId?: string | null;
  isDark: boolean;
  lang: Language;
  onTransferComplete: () => void;
}

type ClassMappingMode = 'auto_match' | 'existing' | 'create_new';
type RollStrategy = 'keep_or_next' | 'auto_sequential';

const MAX_TRANSFER_BATCH = 500;

const getDefaultStartMonth = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};

const formatMonthDisplay = (yyyyMm: string, lang: Language): string => {
  if (!yyyyMm || !/^\d{4}-\d{2}$/.test(yyyyMm)) return yyyyMm;
  const [yr, mStr] = yyyyMm.split('-');
  const idx = parseInt(mStr, 10) - 1;
  const bnMonths = [
    'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
    'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
  ];
  const enMonths = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const label = lang === 'bn' ? bnMonths[idx] : enMonths[idx];
  return label ? `${label} ${yr}` : yyyyMm;
};

export const BranchStudentTransferModal: React.FC<BranchStudentTransferModalProps> = ({
  isOpen,
  onClose,
  mainCampusId,
  mainCampusName,
  childBranches,
  initialTargetBranchId,
  isDark,
  lang,
  onTransferComplete,
}) => {
  const activeBranches = useMemo(
    () => childBranches.filter((b) => b.status !== 'suspended' && b.is_active !== false),
    [childBranches]
  );

  // Wizard Step: 1 = Target & Rules, 2 = Student Selection, 3 = Review & Confirm, 4 = Result
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // Destination & Rules State
  const [targetBranchId, setTargetBranchId] = useState<string>('');
  const [targetAcademicYearId, setTargetAcademicYearId] = useState<string>('');
  const [classMappingMode, setClassMappingMode] = useState<ClassMappingMode>('auto_match');
  const [targetClassId, setTargetClassId] = useState<string>('');
  const [newClassName, setNewClassName] = useState<string>('');
  const [zeroBalanceStartMonth, setZeroBalanceStartMonth] = useState<string>(getDefaultStartMonth);
  const [rollStrategy, setRollStrategy] = useState<RollStrategy>('keep_or_next');

  // Loaded Metadata State
  const [loadingMeta, setLoadingMeta] = useState<boolean>(false);
  const [metaError, setMetaError] = useState<string>('');
  const [sourceAcademicYears, setSourceAcademicYears] = useState<TargetAcademicYearItem[]>([]);
  const [sourceClasses, setSourceClasses] = useState<SourceClassItem[]>([]);
  const [sourceStudents, setSourceStudents] = useState<SourceStudentItem[]>([]);
  const [targetAcademicYears, setTargetAcademicYears] = useState<TargetAcademicYearItem[]>([]);
  const [targetClasses, setTargetClasses] = useState<TargetClassItem[]>([]);

  // Selection State (Step 2)
  const [sourceYearFilter, setSourceYearFilter] = useState<string>('ALL');
  const [sourceClassFilter, setSourceClassFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [selectionLimitNotice, setSelectionLimitNotice] = useState<string>('');

  // Confirmation & Execution State (Step 3 & 4)
  const [confirmChecked, setConfirmChecked] = useState<boolean>(false);
  const [isTransferring, setIsTransferring] = useState<boolean>(false);
  const [transferError, setTransferError] = useState<string>('');
  const [transferReport, setTransferReport] = useState<TransferReport | null>(null);

  const wasOpenRef = useRef<boolean>(false);

  const getFreshAccessToken = async (): Promise<string> => {
    const { data: sessionData } = await supabase.auth.getSession();
    let session = sessionData?.session;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!session?.access_token || (session.expires_at && session.expires_at - nowSec < 60)) {
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed?.session?.access_token) {
        session = refreshed.session;
      }
    }
    if (!session?.access_token) {
      throw new Error(
        lang === 'bn'
          ? 'সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় লগইন করুন।'
          : 'Session expired. Please log in again.'
      );
    }
    return session.access_token;
  };

  const loadMetadata = async (branchId: string) => {
    if (!mainCampusId || !branchId) return;
    setLoadingMeta(true);
    setMetaError('');
    try {
      const accessToken = await getFreshAccessToken();
      const res = await fetch('/api/branches', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          action: 'get-transfer-metadata',
          parent_institution_id: mainCampusId,
          target_branch_id: branchId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || (lang === 'bn' ? 'তথ্য লোড করতে ব্যর্থ হয়েছে।' : 'Failed to load transfer metadata.'));
      }
      const srcYears: TargetAcademicYearItem[] = data.sourceAcademicYears || [];
      setSourceAcademicYears(srcYears);
      setSourceYearFilter((prev) =>
        prev !== 'ALL' && !srcYears.some((y) => y.id === prev) ? 'ALL' : prev
      );
      setSourceClasses(data.sourceClasses || []);
      setSourceStudents(data.sourceStudents || []);
      const years: TargetAcademicYearItem[] = data.targetAcademicYears || [];
      const classes: TargetClassItem[] = data.targetClasses || [];
      setTargetAcademicYears(years);
      setTargetClasses(classes);
      setTargetAcademicYearId(data.targetActiveYearId || years[0]?.id || '');

      if (classes.length > 0) {
        setTargetClassId((prev) => (classes.some((c) => c.id === prev) ? prev : classes[0].id));
      } else {
        setTargetClassId('');
        setClassMappingMode((prev) => (prev === 'existing' ? 'auto_match' : prev));
      }
    } catch (err: any) {
      console.error('Transfer metadata load error:', err);
      setMetaError(err.message || (lang === 'bn' ? 'তথ্য লোড করতে সমস্যা হয়েছে।' : 'Failed to load data.'));
    } finally {
      setLoadingMeta(false);
    }
  };

  // Initialize wizard state ONLY when transitioning from closed -> open
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }

    const defaultBranch =
      (initialTargetBranchId && activeBranches.some((b) => b.id === initialTargetBranchId)
        ? initialTargetBranchId
        : activeBranches[0]?.id) || '';

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setStep(1);
      setTargetBranchId(defaultBranch);
      setTargetAcademicYearId('');
      setClassMappingMode('auto_match');
      setTargetClassId('');
      setNewClassName('');
      setZeroBalanceStartMonth(getDefaultStartMonth());
      setRollStrategy('keep_or_next');
      setSourceYearFilter('ALL');
      setSourceClassFilter('ALL');
      setSearchQuery('');
      setSelectedStudentIds(new Set());
      setSelectionLimitNotice('');
      setConfirmChecked(false);
      setTransferError('');
      setTransferReport(null);
      setMetaError('');
    } else if (defaultBranch) {
      setTargetBranchId((prev) => prev || defaultBranch);
    }
  }, [isOpen, initialTargetBranchId, activeBranches]);

  // Fetch metadata whenever target branch changes while open
  useEffect(() => {
    if (isOpen && targetBranchId) {
      loadMetadata(targetBranchId);
    }
  }, [isOpen, targetBranchId]);

  const sourceYearNameMap = useMemo(() => {
    const map = new Map<string, string>();
    sourceAcademicYears.forEach((y) => map.set(y.id, y.year_name));
    return map;
  }, [sourceAcademicYears]);

  const sourceStudentCountByYear = useMemo(() => {
    const counts: Record<string, number> = {};
    sourceStudents.forEach((s) => {
      if (s.academic_year_id) {
        counts[s.academic_year_id] = (counts[s.academic_year_id] || 0) + 1;
      }
    });
    return counts;
  }, [sourceStudents]);

  const studentsInSelectedYear = useMemo(() => {
    if (sourceYearFilter === 'ALL') return sourceStudents;
    return sourceStudents.filter((s) => s.academic_year_id === sourceYearFilter);
  }, [sourceStudents, sourceYearFilter]);

  const sourceClassNameMap = useMemo(() => {
    const map = new Map<string, string>();
    sourceClasses.forEach((c) => map.set(c.id, c.class_name));
    return map;
  }, [sourceClasses]);

  const sourceStudentCountByClass = useMemo(() => {
    const counts: Record<string, number> = {};
    studentsInSelectedYear.forEach((s) => {
      if (s.class_id) {
        counts[s.class_id] = (counts[s.class_id] || 0) + 1;
      }
    });
    return counts;
  }, [studentsInSelectedYear]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return studentsInSelectedYear.filter((s) => {
      if (sourceClassFilter !== 'ALL' && s.class_id !== sourceClassFilter) {
        return false;
      }
      if (!q) return true;
      const nameMatch = (s.student_name || '').toLowerCase().includes(q);
      const enMatch = (s.name_en || '').toLowerCase().includes(q);
      const rollMatch = s.roll != null && String(s.roll).includes(q);
      const phoneMatch = (s.guardian_phone || '').toLowerCase().includes(q);
      const guardianMatch = (s.guardian_name || '').toLowerCase().includes(q);
      return nameMatch || enMatch || rollMatch || phoneMatch || guardianMatch;
    });
  }, [studentsInSelectedYear, sourceClassFilter, searchQuery]);

  const selectedStudentsList = useMemo(
    () => sourceStudents.filter((s) => selectedStudentIds.has(s.id)),
    [sourceStudents, selectedStudentIds]
  );

  // Preview which classes will be matched vs auto-created in Step 3
  const classMappingPreview = useMemo(() => {
    const targetByLower = new Map<string, TargetClassItem>();
    targetClasses.forEach((c) => targetByLower.set(c.class_name.trim().toLowerCase(), c));

    if (classMappingMode === 'existing') {
      const chosen = targetClasses.find((c) => c.id === targetClassId);
      return [
        {
          className: chosen?.class_name || '—',
          studentCount: selectedStudentsList.length,
          willAutoCreate: false,
        },
      ];
    }

    if (classMappingMode === 'create_new') {
      const clean = newClassName.trim();
      const exists = clean ? targetByLower.has(clean.toLowerCase()) : false;
      return [
        {
          className: clean || '—',
          studentCount: selectedStudentsList.length,
          willAutoCreate: !exists,
        },
      ];
    }

    // auto_match: group selected students by source class name
    const countsByName = new Map<string, number>();
    selectedStudentsList.forEach((s) => {
      const clsName = (s.class_id && sourceClassNameMap.get(s.class_id)) || 'সাধারণ ক্লাস';
      countsByName.set(clsName, (countsByName.get(clsName) || 0) + 1);
    });

    return Array.from(countsByName.entries()).map(([className, count]) => ({
      className,
      studentCount: count,
      willAutoCreate: !targetByLower.has(className.trim().toLowerCase()),
    }));
  }, [classMappingMode, targetClasses, targetClassId, newClassName, selectedStudentsList, sourceClassNameMap]);

  const selectedBranchObj = activeBranches.find((b) => b.id === targetBranchId);
  const selectedYearObj = targetAcademicYears.find((y) => y.id === targetAcademicYearId);

  const toggleStudent = (id: string) => {
    const next = new Set(selectedStudentIds);
    if (next.has(id)) {
      next.delete(id);
      setSelectedStudentIds(next);
      if (next.size < MAX_TRANSFER_BATCH) {
        setSelectionLimitNotice('');
      }
      return;
    }

    if (next.size >= MAX_TRANSFER_BATCH) {
      setSelectionLimitNotice(
        lang === 'bn'
          ? `একবারে সর্বোচ্চ ${MAX_TRANSFER_BATCH} জন শিক্ষার্থী ট্রান্সফার করা যাবে। বাকি শিক্ষার্থীদের পরবর্তী ব্যাচে ট্রান্সফার করুন।`
          : `Maximum ${MAX_TRANSFER_BATCH} students can be transferred per batch. Please transfer the remaining students in the next batch.`
      );
      return;
    }

    next.add(id);
    setSelectedStudentIds(next);
    setSelectionLimitNotice('');
  };

  const allFilteredSelected =
    filteredStudents.length > 0 && filteredStudents.every((s) => selectedStudentIds.has(s.id));

  const handleToggleSelectFiltered = () => {
    const next = new Set(selectedStudentIds);
    if (allFilteredSelected) {
      filteredStudents.forEach((s) => next.delete(s.id));
      setSelectedStudentIds(next);
      setSelectionLimitNotice('');
      return;
    }

    let skippedCount = 0;
    for (const s of filteredStudents) {
      if (next.has(s.id)) continue;
      if (next.size >= MAX_TRANSFER_BATCH) {
        skippedCount += 1;
        continue;
      }
      next.add(s.id);
    }

    setSelectedStudentIds(next);
    if (skippedCount > 0) {
      setSelectionLimitNotice(
        lang === 'bn'
          ? `একবারে সর্বোচ্চ ${MAX_TRANSFER_BATCH} জন শিক্ষার্থী সিলেক্ট করা যাবে। প্রথম ${MAX_TRANSFER_BATCH} জন সিলেক্ট করা হয়েছে (${skippedCount} জন পরবর্তী ব্যাচের জন্য বাকি রয়েছে)।`
          : `Maximum ${MAX_TRANSFER_BATCH} students can be selected per batch. Selected up to ${MAX_TRANSFER_BATCH} (${skippedCount} left for the next batch).`
      );
    } else {
      setSelectionLimitNotice('');
    }
  };

  const canProceedStep1 =
    Boolean(targetBranchId) &&
    Boolean(targetAcademicYearId) &&
    !loadingMeta &&
    (classMappingMode === 'auto_match' ||
      (classMappingMode === 'existing' && Boolean(targetClassId)) ||
      (classMappingMode === 'create_new' && newClassName.trim().length > 0));

  const handleExecuteTransfer = async () => {
    if (!confirmChecked || selectedStudentIds.size === 0 || isTransferring) return;
    setIsTransferring(true);
    setTransferError('');

    try {
      const accessToken = await getFreshAccessToken();
      const res = await fetch('/api/branches', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          action: 'transfer-students',
          parent_institution_id: mainCampusId,
          target_branch_id: targetBranchId,
          target_academic_year_id: targetAcademicYearId,
          class_mapping_mode: classMappingMode,
          target_class_id: classMappingMode === 'existing' ? targetClassId : undefined,
          new_class_name: classMappingMode === 'create_new' ? newClassName.trim() : undefined,
          student_ids: Array.from(selectedStudentIds),
          zero_balance_start_month: zeroBalanceStartMonth,
          roll_strategy: rollStrategy,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || (lang === 'bn' ? 'ট্রান্সফার সম্পন্ন করা যায়নি।' : 'Transfer failed.'));
      }

      setTransferReport({
        transferredCount: Number(data.transferredCount || 0),
        failedCount: Number(data.failedCount || 0),
        createdClasses: data.createdClasses || [],
        transferred: data.transferred || [],
        failed: data.failed || [],
        targetBranchName: data.targetBranchName || selectedBranchObj?.name || '',
        targetAcademicYearName: data.targetAcademicYearName || selectedYearObj?.year_name || '',
        zeroBalanceStartMonth: data.zeroBalanceStartMonth || zeroBalanceStartMonth,
        message: data.message || '',
      });

      // Invalidate local caches so Main Account & Branch lists reflect updated counts immediately
      try {
        requestManager.invalidatePattern('fetch:students:');
        requestManager.invalidatePattern('v6_students:');
        requestManager.invalidatePattern('students');
        requestManager.invalidatePattern(`student_counts:${mainCampusId}`);
        requestManager.invalidatePattern(`student_counts:${targetBranchId}`);
        requestManager.invalidatePattern(`stats:${mainCampusId}`);
        requestManager.invalidatePattern(`stats:${targetBranchId}`);
        requestManager.invalidatePattern(`fees:${mainCampusId}`);
        requestManager.invalidatePattern(`fees:${targetBranchId}`);
        requestManager.invalidatePattern('dashboard_');
        requestManager.invalidatePattern('classes');

        const transferredOldIds = new Set((data.transferred || []).map((t: any) => t.old_id));
        if (transferredOldIds.size > 0) {
          const cached = await CacheService.getCachedData('students', mainCampusId);
          if (Array.isArray(cached)) {
            await CacheService.cacheData(
              'students',
              mainCampusId,
              cached.filter((s: any) => !transferredOldIds.has(s.id))
            );
          }
        }
      } catch (cacheErr) {
        console.warn('Non-fatal cache invalidation error after transfer:', cacheErr);
      }

      setStep(4);
      onTransferComplete();
    } catch (err: any) {
      console.error('Transfer execution error:', err);
      setTransferError(err.message || (lang === 'bn' ? 'ট্রান্সফার ব্যর্থ হয়েছে।' : 'Transfer failed.'));
    } finally {
      setIsTransferring(false);
    }
  };

  if (!isOpen) return null;

  const surfaceBg = isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900';
  const subtleBorder = isDark ? 'border-slate-800' : 'border-slate-200';
  const inputBg = isDark
    ? 'bg-slate-950 border-slate-700 text-slate-100 focus:border-blue-500'
    : 'bg-white border-slate-300 text-slate-900 focus:border-blue-600';
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';

  const stepsMeta = [
    { num: 1, label: lang === 'bn' ? 'গন্তব্য ও নিয়ম' : 'Destination' },
    { num: 2, label: lang === 'bn' ? 'শিক্ষার্থী নির্বাচন' : 'Students' },
    { num: 3, label: lang === 'bn' ? 'নিশ্চিতকরণ' : 'Confirm' },
    { num: 4, label: lang === 'bn' ? 'ফলাফল' : 'Report' },
  ];

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        className={`w-full max-w-3xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[92dvh] flex flex-col rounded-none sm:rounded-3xl border-0 sm:border shadow-2xl overflow-hidden ${surfaceBg}`}
      >
        {/* Top Bar */}
        <div className={`px-4 sm:px-7 py-3.5 sm:py-5 border-b flex items-center justify-between gap-3 shrink-0 ${subtleBorder}`}>
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 flex items-center justify-center shrink-0">
              <ArrowRightLeft size={18} className="sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm sm:text-lg font-black font-noto tracking-tight leading-snug line-clamp-1">
                {lang === 'bn' ? 'শাখায় শূন্য ব্যালেন্স শিক্ষার্থী ট্রান্সফার' : 'Zero-Balance Student Transfer'}
              </h3>
              <p className={`text-[11px] sm:text-xs font-medium truncate ${mutedText}`}>
                {lang === 'bn'
                  ? `উৎস: ${mainCampusName} → মেইন অ্যাকাউন্ট থেকে মুছে শাখায় নতুন সৃষ্টি`
                  : `Source: ${mainCampusName} → Fresh zero-balance creation in Branch`}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isTransferring}
            onClick={onClose}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
              isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-100 text-slate-500'
            } disabled:opacity-40`}
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        {/* 4-Step Progress Strip */}
        <div className={`px-3 sm:px-7 py-2.5 sm:py-3 border-b shrink-0 ${subtleBorder} ${isDark ? 'bg-slate-950/40' : 'bg-slate-50/70'}`}>
          <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
            {stepsMeta.map((item) => {
              const isCurrent = step === item.num;
              const isDone = step > item.num;
              return (
                <div key={item.num} className="flex flex-col sm:flex-row items-center text-center sm:text-left gap-1 sm:gap-2 min-w-0">
                  <div
                    className={`w-6 h-6 rounded-lg text-[11px] sm:text-xs font-bold tabular-nums flex items-center justify-center shrink-0 border transition-colors ${
                      isDone
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : isCurrent
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : isDark
                        ? 'bg-slate-900 border-slate-700 text-slate-500'
                        : 'bg-white border-slate-300 text-slate-400'
                    }`}
                  >
                    {isDone ? <Check size={13} strokeWidth={3} /> : item.num}
                  </div>
                  <span
                    className={`text-[10px] sm:text-xs font-bold font-noto leading-tight line-clamp-2 sm:line-clamp-none sm:truncate w-full sm:w-auto ${
                      isCurrent
                        ? isDark
                          ? 'text-white'
                          : 'text-slate-900'
                        : isDone
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : mutedText
                    }`}
                  >
                    {item.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 sm:px-7 py-4 sm:py-5 space-y-4 sm:space-y-5 custom-scrollbar">
          {activeBranches.length === 0 ? (
            <div className={`py-14 px-6 text-center rounded-2xl border border-dashed ${subtleBorder} space-y-3`}>
              <Building2 size={32} className="mx-auto text-slate-400" />
              <p className="text-sm font-bold font-noto">
                {lang === 'bn' ? 'ট্রান্সফার করার জন্য কোনো সক্রিয় শাখা নেই' : 'No active branches available'}
              </p>
              <p className={`text-xs max-w-sm mx-auto ${mutedText}`}>
                {lang === 'bn'
                  ? 'প্রথমে শাখা পরিচালনা প্যানেল থেকে একটি শাখা তৈরি করুন, তারপর শিক্ষার্থী ট্রান্সফার করতে পারবেন।'
                  : 'Create an active branch first before transferring students.'}
              </p>
            </div>
          ) : (
            <>
              {metaError && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 flex items-center justify-between gap-3 text-xs font-bold">
                  <div className="flex items-center gap-2.5">
                    <AlertCircle size={16} className="shrink-0" />
                    <span>{metaError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => targetBranchId && loadMetadata(targetBranchId)}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold whitespace-nowrap shrink-0 flex items-center gap-1.5"
                  >
                    <RefreshCw size={12} />
                    {lang === 'bn' ? 'পুনরায় চেষ্টা' : 'Retry'}
                  </button>
                </div>
              )}

              {/* STEP 1: DESTINATION & RULES */}
              {step === 1 && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Target Branch */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold flex items-center gap-1.5 font-noto">
                        <Building2 size={14} className="text-blue-600 dark:text-blue-400" />
                        <span>{lang === 'bn' ? 'টার্গেট শাখা নির্বাচন করুন' : 'Target Branch'}</span>
                      </label>
                      <select
                        value={targetBranchId}
                        onChange={(e) => {
                          setTargetBranchId(e.target.value);
                          setSelectedStudentIds(new Set());
                          setSelectionLimitNotice('');
                        }}
                        className={`w-full h-11 px-3.5 rounded-xl text-sm font-bold border outline-none transition-colors ${inputBg}`}
                      >
                        {activeBranches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.studentCount} {lang === 'bn' ? 'জন' : 'students'})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Target Academic Year */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold flex items-center gap-1.5 font-noto">
                        <Calendar size={14} className="text-blue-600 dark:text-blue-400" />
                        <span>{lang === 'bn' ? 'টার্গেট শাখার শিক্ষাবর্ষ' : 'Target Academic Year'}</span>
                      </label>
                      {loadingMeta ? (
                        <div className={`h-11 px-3.5 rounded-xl border flex items-center gap-2 text-xs ${subtleBorder} ${mutedText}`}>
                          <Loader2 size={14} className="animate-spin" />
                          <span>{lang === 'bn' ? 'শিক্ষাবর্ষ লোড হচ্ছে...' : 'Loading sessions...'}</span>
                        </div>
                      ) : targetAcademicYears.length === 0 ? (
                        <div className="h-11 px-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400 flex items-center text-xs font-bold">
                          {lang === 'bn' ? 'এই শাখায় কোনো শিক্ষাবর্ষ নেই — আগে শিক্ষাবর্ষ তৈরি করুন' : 'No academic year in this branch'}
                        </div>
                      ) : (
                        <select
                          value={targetAcademicYearId}
                          onChange={(e) => setTargetAcademicYearId(e.target.value)}
                          className={`w-full h-11 px-3.5 rounded-xl text-sm font-bold border outline-none transition-colors ${inputBg}`}
                        >
                          {targetAcademicYears.map((y) => (
                            <option key={y.id} value={y.id}>
                              {y.year_name}
                              {y.status === 'active' ? (lang === 'bn' ? ' (চলমান)' : ' (Active)') : ''}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>

                  {/* Class Mapping Mode */}
                  <div className={`p-3.5 sm:p-4 rounded-2xl border space-y-3.5 ${subtleBorder}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <BookOpen size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                        <span className="text-xs sm:text-sm font-bold font-noto">
                          {lang === 'bn' ? 'টার্গেট শাখায় ক্লাস নির্ধারণ পদ্ধতি' : 'Target Class Assignment'}
                        </span>
                      </div>
                      <span className={`text-[11px] font-semibold tabular-nums shrink-0 ${mutedText}`}>
                        {lang === 'bn'
                          ? `শাখায় বর্তমান ক্লাস: ${targetClasses.length}টি`
                          : `Branch classes: ${targetClasses.length}`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setClassMappingMode('auto_match')}
                        className={`p-3 rounded-xl border text-left transition-all ${
                          classMappingMode === 'auto_match'
                            ? 'border-blue-600 bg-blue-600/10 text-blue-700 dark:text-blue-300'
                            : `${subtleBorder} hover:border-slate-400 dark:hover:border-slate-600`
                        }`}
                      >
                        <div className="text-xs font-black font-noto">
                          {lang === 'bn' ? 'অটো ম্যাচ / অটো তৈরি' : 'Auto-Match / Create'}
                        </div>
                        <p className={`text-[11px] mt-1 leading-snug ${mutedText}`}>
                          {lang === 'bn'
                            ? 'মূল ক্লাসের নামে ম্যাচ করবে; না থাকলে অটো তৈরি হবে'
                            : 'Match by source class name, auto-create if missing'}
                        </p>
                      </button>

                      <button
                        type="button"
                        disabled={targetClasses.length === 0}
                        onClick={() => setClassMappingMode('existing')}
                        className={`p-3 rounded-xl border text-left transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                          classMappingMode === 'existing'
                            ? 'border-blue-600 bg-blue-600/10 text-blue-700 dark:text-blue-300'
                            : `${subtleBorder} hover:border-slate-400 dark:hover:border-slate-600`
                        }`}
                      >
                        <div className="text-xs font-black font-noto">
                          {lang === 'bn' ? 'বিদ্যমান ক্লাস সিলেক্ট' : 'Existing Branch Class'}
                        </div>
                        <p className={`text-[11px] mt-1 leading-snug ${mutedText}`}>
                          {lang === 'bn'
                            ? 'নির্বাচিত সবাইকে শাখার একটি নির্দিষ্ট ক্লাসে রাখবে'
                            : 'Place all selected students into one branch class'}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setClassMappingMode('create_new')}
                        className={`p-3 rounded-xl border text-left transition-all ${
                          classMappingMode === 'create_new'
                            ? 'border-blue-600 bg-blue-600/10 text-blue-700 dark:text-blue-300'
                            : `${subtleBorder} hover:border-slate-400 dark:hover:border-slate-600`
                        }`}
                      >
                        <div className="text-xs font-black font-noto flex items-center gap-1">
                          <PlusCircle size={13} />
                          <span>{lang === 'bn' ? 'নতুন ক্লাস তৈরি করুন' : 'Create New Class'}</span>
                        </div>
                        <p className={`text-[11px] mt-1 leading-snug ${mutedText}`}>
                          {lang === 'bn'
                            ? 'শাখায় নতুন নামে ক্লাস তৈরি করে শিক্ষার্থী যুক্ত করবে'
                            : 'Create a custom class name in target branch'}
                        </p>
                      </button>
                    </div>

                    {classMappingMode === 'existing' && targetClasses.length > 0 && (
                      <div className="pt-1">
                        <label className={`block text-[11px] font-bold mb-1.5 ${mutedText}`}>
                          {lang === 'bn' ? 'টার্গেট শাখার ক্লাস নির্বাচন করুন' : 'Select Target Branch Class'}
                        </label>
                        <select
                          value={targetClassId}
                          onChange={(e) => setTargetClassId(e.target.value)}
                          className={`w-full h-11 px-3.5 rounded-xl text-sm font-bold border outline-none ${inputBg}`}
                        >
                          {targetClasses.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.class_name} ({c.studentCount || 0} {lang === 'bn' ? 'জন' : 'students'})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {classMappingMode === 'create_new' && (
                      <div className="pt-1">
                        <label className={`block text-[11px] font-bold mb-1.5 ${mutedText}`}>
                          {lang === 'bn' ? 'নতুন ক্লাসের নাম লিখুন' : 'New Class Name'}
                        </label>
                        <input
                          type="text"
                          value={newClassName}
                          onChange={(e) => setNewClassName(e.target.value)}
                          placeholder={lang === 'bn' ? 'যেমন: হিফজ বিভাগ / শ্রেণি ৫' : 'e.g. Grade 5 / Hifz Section'}
                          className={`w-full h-11 px-3.5 rounded-xl text-sm font-bold border outline-none ${inputBg}`}
                        />
                      </div>
                    )}
                  </div>

                  {/* Zero Balance Start Month & Roll Strategy */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <label className="text-xs font-bold font-noto block">
                        {lang === 'bn' ? 'শূন্য ব্যালেন্স হিসাব শুরুর মাস' : 'Zero-Balance Fee Start Month'}
                      </label>
                      <input
                        type="month"
                        value={zeroBalanceStartMonth}
                        onChange={(e) => setZeroBalanceStartMonth(e.target.value)}
                        className={`w-full min-w-0 max-w-full h-11 px-3.5 rounded-xl text-sm font-bold tabular-nums border outline-none ${inputBg}`}
                      />
                      <p className={`text-[11px] leading-relaxed ${mutedText}`}>
                        {lang === 'bn'
                          ? 'এই মাস থেকে শাখায় নতুন ফি গণনা শুরু হবে; পূর্বের কোনো বকেয়া (০ টাকা) দেখাবে না।'
                          : 'Branch fee calculation starts from this month with 0 BDT prior due.'}
                      </p>
                    </div>

                    <div className="space-y-1.5 min-w-0">
                      <label className="text-xs font-bold font-noto block">
                        {lang === 'bn' ? 'রোল নম্বর নির্ধারণ নীতি' : 'Roll Number Handling'}
                      </label>
                      <select
                        value={rollStrategy}
                        onChange={(e) => setRollStrategy(e.target.value as RollStrategy)}
                        className={`w-full min-w-0 max-w-full h-11 px-3.5 rounded-xl text-sm font-bold border outline-none ${inputBg}`}
                      >
                        <option value="keep_or_next">
                          {lang === 'bn'
                            ? 'আগের রোল রাখুন (মিললে পরবর্তী খালি রোল)'
                            : 'Keep original roll (next free if taken)'}
                        </option>
                        <option value="auto_sequential">
                          {lang === 'bn'
                            ? 'শাখায় নতুন ধারাবাহিক রোল অটো দিন'
                            : 'Assign fresh sequential rolls'}
                        </option>
                      </select>
                      <p className={`text-[11px] leading-relaxed ${mutedText}`}>
                        {lang === 'bn'
                          ? 'টার্গেট ক্লাসে ডুপ্লিকেট রোল এড়াতে স্বয়ংক্রিয়ভাবে রোল সমন্বয় হবে।'
                          : 'Prevents duplicate rolls inside the target branch class.'}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 2: STUDENT SELECTION */}
              {step === 2 && (
                <div className="space-y-4">
                  {/* Filter & Search Toolbar */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    {/* Main Account Academic Year Filter */}
                    <div className="sm:col-span-6">
                      <select
                        value={sourceYearFilter}
                        onChange={(e) => setSourceYearFilter(e.target.value)}
                        className={`w-full h-10 px-3 rounded-xl text-xs font-bold border outline-none ${inputBg}`}
                        aria-label={lang === 'bn' ? 'মেইন অ্যাকাউন্টের শিক্ষাবর্ষ ফিল্টার' : 'Main Account Academic Year Filter'}
                      >
                        <option value="ALL">
                          {lang === 'bn'
                            ? `সকল শিক্ষাবর্ষ (${sourceStudents.length} জন)`
                            : `All Sessions (${sourceStudents.length})`}
                        </option>
                        {sourceAcademicYears.map((y) => (
                          <option key={y.id} value={y.id}>
                            {y.year_name}
                            {y.status === 'active' ? (lang === 'bn' ? ' (চলমান)' : ' (Active)') : ''} (
                            {sourceStudentCountByYear[y.id] || 0} {lang === 'bn' ? 'জন' : 'students'})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Main Account Class Filter */}
                    <div className="sm:col-span-6">
                      <select
                        value={sourceClassFilter}
                        onChange={(e) => setSourceClassFilter(e.target.value)}
                        className={`w-full h-10 px-3 rounded-xl text-xs font-bold border outline-none ${inputBg}`}
                        aria-label={lang === 'bn' ? 'মেইন অ্যাকাউন্টের ক্লাস ফিল্টার' : 'Main Account Class Filter'}
                      >
                        <option value="ALL">
                          {lang === 'bn'
                            ? `সকল ক্লাস (${studentsInSelectedYear.length} জন)`
                            : `All Classes (${studentsInSelectedYear.length})`}
                        </option>
                        {sourceClasses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.class_name} ({sourceStudentCountByClass[c.id] || 0}{' '}
                            {lang === 'bn' ? 'জন' : 'students'})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Search Input */}
                    <div className="sm:col-span-12 relative">
                      <Search
                        size={15}
                        className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                      />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={
                          lang === 'bn'
                            ? 'শিক্ষার্থীর নাম, রোল বা মোবাইল নম্বর খুঁজুন...'
                            : 'Search by name, roll, or phone...'
                        }
                        className={`w-full h-10 pl-9 pr-3.5 rounded-xl text-xs font-semibold border outline-none ${inputBg}`}
                      />
                    </div>
                  </div>

                  {/* Selection Control Strip */}
                  <div
                    className={`px-3.5 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${subtleBorder} ${
                      isDark ? 'bg-slate-950/50' : 'bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleToggleSelectFiltered}
                        disabled={filteredStudents.length === 0}
                        className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40 whitespace-nowrap"
                      >
                        {allFilteredSelected
                          ? lang === 'bn'
                            ? 'এই তালিকা আনসিলেক্ট করুন'
                            : 'Deselect visible'
                          : sourceClassFilter !== 'ALL'
                          ? lang === 'bn'
                            ? `পুরো ক্লাস সিলেক্ট করুন (${filteredStudents.length} জন)`
                            : `Select entire class (${filteredStudents.length})`
                          : lang === 'bn'
                          ? `সবাই সিলেক্ট করুন (${filteredStudents.length} জন)`
                          : `Select all visible (${filteredStudents.length})`}
                      </button>

                      {selectedStudentIds.size > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedStudentIds(new Set());
                            setSelectionLimitNotice('');
                          }}
                          className="text-xs font-bold text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
                        >
                          {lang === 'bn' ? 'সিলেকশন মুছুন' : 'Clear all'}
                        </button>
                      )}
                    </div>

                    <div className="text-xs font-bold tabular-nums">
                      {lang === 'bn' ? 'নির্বাচিত: ' : 'Selected: '}
                      <span
                        className={
                          selectedStudentIds.size >= MAX_TRANSFER_BATCH
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-blue-600 dark:text-blue-400'
                        }
                      >
                        {selectedStudentIds.size}
                      </span>
                      <span className={mutedText}> / {sourceStudents.length}</span>
                    </div>
                  </div>

                  {/* 500-Student Batch Limit Notice */}
                  {selectionLimitNotice && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 flex items-start gap-2.5 text-xs font-bold font-noto">
                      <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                      <span>{selectionLimitNotice}</span>
                    </div>
                  )}

                  {/* Compact Student Data Grid */}
                  {loadingMeta ? (
                    <div className={`rounded-2xl border divide-y ${subtleBorder} ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <div key={n} className="px-4 py-3 flex items-center justify-between animate-pulse">
                          <div className="flex items-center gap-3">
                            <div className="w-4 h-4 rounded bg-slate-200 dark:bg-slate-800" />
                            <div className="w-36 h-3.5 rounded bg-slate-200 dark:bg-slate-800" />
                          </div>
                          <div className="w-16 h-3 rounded bg-slate-200 dark:bg-slate-800" />
                        </div>
                      ))}
                    </div>
                  ) : filteredStudents.length === 0 ? (
                    <div className={`py-12 px-4 text-center rounded-2xl border border-dashed ${subtleBorder} space-y-2`}>
                      <Users size={26} className="mx-auto text-slate-400" />
                      <p className="text-sm font-bold font-noto">
                        {sourceStudents.length === 0
                          ? lang === 'bn'
                            ? 'মেইন অ্যাকাউন্টে ট্রান্সফার করার মতো কোনো শিক্ষার্থী নেই'
                            : 'No active students found in Main Campus'
                          : lang === 'bn'
                          ? 'এই ফিল্টার বা সার্চে কোনো শিক্ষার্থী পাওয়া যায়নি'
                          : 'No students match this filter'}
                      </p>
                    </div>
                  ) : (
                    <div
                      className={`rounded-2xl border overflow-hidden ${subtleBorder}`}
                    >
                      <div className="max-h-[42dvh] sm:max-h-[340px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar">
                        {filteredStudents.map((st) => {
                          const isChecked = selectedStudentIds.has(st.id);
                          const clsName = (st.class_id && sourceClassNameMap.get(st.class_id)) || '—';
                          const yearName = st.academic_year_id ? sourceYearNameMap.get(st.academic_year_id) : null;
                          return (
                            <label
                              key={st.id}
                              className={`px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2.5 sm:gap-3 cursor-pointer transition-colors ${
                                isChecked
                                  ? isDark
                                    ? 'bg-blue-600/10'
                                    : 'bg-blue-50/70'
                                  : isDark
                                  ? 'hover:bg-slate-800/40'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleStudent(st.id)}
                                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="text-xs sm:text-sm font-bold font-noto truncate">
                                    {st.student_name}
                                  </div>
                                  <div className={`text-[11px] flex items-center gap-1.5 flex-wrap ${mutedText}`}>
                                    <span className="truncate">{clsName}</span>
                                    {yearName && (
                                      <span
                                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums shrink-0 ${
                                          isDark
                                            ? 'bg-slate-800 text-slate-300 border border-slate-700'
                                            : 'bg-slate-100 text-slate-600 border border-slate-200'
                                        }`}
                                      >
                                        {yearName}
                                      </span>
                                    )}
                                    {st.guardian_phone && <span className="truncate">· {st.guardian_phone}</span>}
                                  </div>
                                </div>
                              </div>
                              <div className={`text-xs font-bold tabular-nums shrink-0 ${mutedText}`}>
                                {lang === 'bn' ? 'রোল' : 'Roll'}: {st.roll ?? '—'}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 3: DESTRUCTIVE REVIEW & CONFIRMATION */}
              {step === 3 && (
                <div className="space-y-4">
                  {/* Structured Summary Grid */}
                  <div className={`rounded-2xl border divide-y ${subtleBorder} ${isDark ? 'divide-slate-800' : 'divide-slate-200'}`}>
                    <div className="px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 text-xs">
                      <span className={`shrink-0 ${mutedText}`}>{lang === 'bn' ? 'উৎস ক্যাম্পাস' : 'Source Campus'}</span>
                      <span className="font-bold text-right truncate min-w-0">{mainCampusName}</span>
                    </div>
                    <div className="px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 text-xs">
                      <span className={`shrink-0 ${mutedText}`}>{lang === 'bn' ? 'গন্তব্য শাখা' : 'Target Branch'}</span>
                      <span className="font-bold text-right text-blue-600 dark:text-blue-400 truncate min-w-0">
                        {selectedBranchObj?.name || '—'}
                      </span>
                    </div>
                    <div className="px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 text-xs">
                      <span className={`shrink-0 ${mutedText}`}>{lang === 'bn' ? 'টার্গেট শিক্ষাবর্ষ' : 'Target Session'}</span>
                      <span className="font-bold text-right tabular-nums truncate min-w-0">
                        {selectedYearObj?.year_name || '—'}
                      </span>
                    </div>
                    <div className="px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 text-xs">
                      <span className={`shrink-0 ${mutedText}`}>{lang === 'bn' ? 'মোট নির্বাচিত শিক্ষার্থী' : 'Selected Students'}</span>
                      <span className="font-black text-right tabular-nums text-sm shrink-0">
                        {selectedStudentIds.size} {lang === 'bn' ? 'জন' : 'Students'}
                      </span>
                    </div>
                    <div className="px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 text-xs">
                      <span className={mutedText}>{lang === 'bn' ? 'হিসাব শুরুর মাস (শূন্য ব্যালেন্স)' : 'Zero-Balance Start Month'}</span>
                      <span className="font-bold text-right text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                        {formatMonthDisplay(zeroBalanceStartMonth, lang)} (৳ 0)
                      </span>
                    </div>
                  </div>

                  {/* Class Mapping Breakdown */}
                  <div className={`rounded-2xl border p-3.5 sm:p-4 space-y-2.5 ${subtleBorder}`}>
                    <div className="text-xs font-bold font-noto">
                      {lang === 'bn' ? 'শাখায় ক্লাস বিন্যাস প্রিভিউ' : 'Target Branch Class Preview'}
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {classMappingPreview.map((row) => (
                        <div key={row.className} className="py-2 flex items-start justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                            <span className="font-bold break-words">{row.className}</span>
                            {row.willAutoCreate && (
                              <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                                ({lang === 'bn' ? 'শাখায় নতুন ক্লাস অটো তৈরি হবে' : 'Auto-create in branch'})
                              </span>
                            )}
                          </div>
                          <span className={`font-bold tabular-nums shrink-0 ${mutedText}`}>
                            {row.studentCount} {lang === 'bn' ? 'জন' : 'students'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Selected Student Names Preview */}
                  <div className={`rounded-2xl border p-4 space-y-2 ${subtleBorder}`}>
                    <div className="text-xs font-bold font-noto">
                      {lang === 'bn'
                        ? `নির্বাচিত শিক্ষার্থী তালিকা (${selectedStudentsList.length} জন)`
                        : `Selected Students (${selectedStudentsList.length})`}
                    </div>
                    <div className="max-h-32 overflow-y-auto text-xs space-y-1 custom-scrollbar">
                      {selectedStudentsList.map((st, idx) => (
                        <div key={st.id} className="flex items-center justify-between gap-2 py-0.5">
                          <span className="truncate font-medium">
                            <span className={`tabular-nums mr-1.5 ${mutedText}`}>{idx + 1}.</span>
                            {st.student_name}
                          </span>
                          <span className={`tabular-nums shrink-0 ${mutedText}`}>
                            {(st.class_id && sourceClassNameMap.get(st.class_id)) || '—'} ·{' '}
                            {lang === 'bn' ? 'রোল' : 'Roll'} {st.roll ?? '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Destructive Warning Box */}
                  <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-3">
                    <div className="flex items-start gap-3 text-rose-600 dark:text-rose-400">
                      <ShieldAlert size={20} className="shrink-0 mt-0.5" />
                      <div className="space-y-1 text-xs leading-relaxed font-noto">
                        <p className="font-black">
                          {lang === 'bn'
                            ? 'স্থায়ী অপসারণ সতর্কবার্তা (পূর্বাবস্থায় ফেরানো যাবে না)'
                            : 'Permanent Deletion Warning (Irreversible)'}
                        </p>
                        <p className="font-medium">
                          {lang === 'bn'
                            ? 'ট্রান্সফার নিশ্চিত করলে নির্বাচিত শিক্ষার্থীদের সকল ব্যক্তিগত রেকর্ড (ফি বকেয়া, হাজিরা, পরীক্ষার নম্বর ইত্যাদি) মেইন অ্যাকাউন্ট থেকে স্থায়ীভাবে মুছে যাবে এবং টার্গেট শাখায় শূন্য ব্যালেন্সে নতুন করে তৈরি হবে। মেইন অ্যাকাউন্টের অতীতের ক্যাশ লেজার (Ledger) অক্ষুণ্ণ থাকবে।'
                            : 'Selected students and their operational records will be permanently removed from Main Campus and created fresh in the branch at 0 balance. Historical Main Campus cash ledger entries remain untouched.'}
                        </p>
                      </div>
                    </div>

                    <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={confirmChecked}
                        onChange={(e) => setConfirmChecked(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded border-rose-400 text-rose-600 focus:ring-rose-500 shrink-0"
                      />
                      <span className="text-xs font-bold text-rose-700 dark:text-rose-300 font-noto">
                        {lang === 'bn'
                          ? `আমি নিশ্চিত করছি যে এই ${selectedStudentIds.size} জন শিক্ষার্থী মেইন অ্যাকাউন্ট থেকে মুছে "${selectedBranchObj?.name || ''}" শাখায় শূন্য ব্যালেন্সে যুক্ত হবে।`
                          : `I understand these ${selectedStudentIds.size} students will be deleted from Main Campus and recreated in "${selectedBranchObj?.name || ''}" at zero balance.`}
                      </span>
                    </label>
                  </div>

                  {transferError && (
                    <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 flex items-start gap-2.5 text-xs font-bold">
                      <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                      <span>{transferError}</span>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 4: RESULT REPORT */}
              {step === 4 && transferReport && (
                <div className="space-y-4">
                  <div
                    className={`p-5 rounded-2xl border flex items-start gap-3.5 ${
                      transferReport.failedCount === 0
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <CheckCircle2 size={24} className="shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h4 className="text-sm sm:text-base font-black font-noto">
                        {transferReport.failedCount === 0
                          ? lang === 'bn'
                            ? 'শূন্য ব্যালেন্স শিক্ষার্থী ট্রান্সফার সম্পন্ন হয়েছে!'
                            : 'Zero-Balance Transfer Completed!'
                          : lang === 'bn'
                          ? 'ট্রান্সফার আংশিকভাবে সম্পন্ন হয়েছে'
                          : 'Transfer Partially Completed'}
                      </h4>
                      <p className="text-xs font-semibold">{transferReport.message}</p>
                    </div>
                  </div>

                  {/* Result Metrics */}
                  <div className="grid grid-cols-3 gap-2 sm:gap-3">
                    <div className={`p-2.5 sm:p-3.5 rounded-xl border ${subtleBorder}`}>
                      <div className={`text-[10px] sm:text-[11px] font-bold ${mutedText}`}>
                        {lang === 'bn' ? 'সফল ট্রান্সফার' : 'Transferred'}
                      </div>
                      <div className="text-lg sm:text-xl font-black tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
                        {transferReport.transferredCount}
                      </div>
                    </div>
                    <div className={`p-2.5 sm:p-3.5 rounded-xl border ${subtleBorder}`}>
                      <div className={`text-[10px] sm:text-[11px] font-bold ${mutedText}`}>
                        {lang === 'bn' ? 'ব্যর্থ' : 'Failed'}
                      </div>
                      <div
                        className={`text-lg sm:text-xl font-black tabular-nums mt-1 ${
                          transferReport.failedCount > 0 ? 'text-rose-600 dark:text-rose-400' : mutedText
                        }`}
                      >
                        {transferReport.failedCount}
                      </div>
                    </div>
                    <div className={`p-2.5 sm:p-3.5 rounded-xl border ${subtleBorder}`}>
                      <div className={`text-[10px] sm:text-[11px] font-bold ${mutedText}`}>
                        {lang === 'bn' ? 'নতুন ক্লাস তৈরি' : 'Auto Classes'}
                      </div>
                      <div className="text-lg sm:text-xl font-black tabular-nums text-blue-600 dark:text-blue-400 mt-1">
                        {transferReport.createdClasses.length}
                      </div>
                    </div>
                  </div>

                  {transferReport.createdClasses.length > 0 && (
                    <div className={`p-3.5 rounded-xl border text-xs ${subtleBorder}`}>
                      <span className="font-bold">
                        {lang === 'bn' ? 'শাখায় অটো তৈরি হওয়া ক্লাস: ' : 'Auto-created branch classes: '}
                      </span>
                      <span className={mutedText}>
                        {transferReport.createdClasses.map((c) => c.class_name).join(', ')}
                      </span>
                    </div>
                  )}

                  {transferReport.transferred.length > 0 && (
                    <div className={`rounded-2xl border overflow-hidden ${subtleBorder}`}>
                      <div
                        className={`px-4 py-2.5 text-xs font-bold border-b ${subtleBorder} ${
                          isDark ? 'bg-slate-950/50' : 'bg-slate-50'
                        }`}
                      >
                        {lang === 'bn'
                          ? `ট্রান্সফারকৃত শিক্ষার্থী (${transferReport.targetBranchName} · ${transferReport.targetAcademicYearName})`
                          : `Transferred Students (${transferReport.targetBranchName})`}
                      </div>
                      <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar">
                        {transferReport.transferred.map((item) => (
                          <div key={item.new_id} className="px-4 py-2 flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold truncate">{item.student_name}</span>
                            <span className={`tabular-nums shrink-0 ${mutedText}`}>
                              {item.target_class_name} · {lang === 'bn' ? 'নতুন রোল' : 'New Roll'} {item.new_roll}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {transferReport.failed.length > 0 && (
                    <div className="rounded-2xl border border-rose-500/30 overflow-hidden">
                      <div className="px-4 py-2.5 text-xs font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 border-b border-rose-500/20">
                        {lang === 'bn' ? 'যেসব শিক্ষার্থীর ক্ষেত্রে সমস্যা হয়েছে' : 'Failed Items'}
                      </div>
                      <div className="max-h-36 overflow-y-auto divide-y divide-rose-500/15 custom-scrollbar">
                        {transferReport.failed.map((f) => (
                          <div key={f.student_id} className="px-4 py-2 text-xs space-y-0.5">
                            <div className="font-bold">{f.student_name}</div>
                            <div className="text-rose-600 dark:text-rose-400 text-[11px]">{f.reason}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom Action Bar */}
        <div
          className={`px-4 sm:px-7 py-3 sm:py-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t flex items-center justify-between gap-2 sm:gap-3 shrink-0 z-10 ${subtleBorder} ${
            isDark ? 'bg-slate-900' : 'bg-white'
          }`}
        >
          {step === 1 && (
            <>
              <button
                type="button"
                onClick={onClose}
                className={`px-3.5 sm:px-5 h-11 rounded-xl text-xs font-bold transition-colors shrink-0 ${
                  isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={!canProceedStep1 || activeBranches.length === 0}
                onClick={() => setStep(2)}
                className="flex-1 sm:flex-initial justify-center px-3.5 sm:px-6 h-11 rounded-xl text-xs font-black bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5 sm:gap-2 transition-colors disabled:opacity-45 min-w-0"
              >
                <span className="truncate">
                  {lang === 'bn' ? 'পরবর্তী: শিক্ষার্থী নির্বাচন' : 'Next: Select Students'}
                </span>
                <ChevronRight size={16} className="shrink-0" />
              </button>
            </>
          )}

          {step === 2 && (
            <>
              <button
                type="button"
                onClick={() => setStep(1)}
                className={`px-3 sm:px-4 h-11 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors shrink-0 ${
                  isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                <ChevronLeft size={16} className="shrink-0" />
                <span>{lang === 'bn' ? 'পূর্ববর্তী' : 'Back'}</span>
              </button>
              <button
                type="button"
                disabled={selectedStudentIds.size === 0 || selectedStudentIds.size > MAX_TRANSFER_BATCH}
                onClick={() => {
                  setConfirmChecked(false);
                  setTransferError('');
                  setStep(3);
                }}
                className="flex-1 sm:flex-initial justify-center px-3.5 sm:px-6 h-11 rounded-xl text-xs font-black bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5 sm:gap-2 transition-colors disabled:opacity-45 min-w-0 tabular-nums"
              >
                <span className="truncate">
                  {lang === 'bn'
                    ? `পরবর্তী: যাচাই করুন (${selectedStudentIds.size} জন)`
                    : `Next: Review (${selectedStudentIds.size})`}
                </span>
                <ChevronRight size={16} className="shrink-0" />
              </button>
            </>
          )}

          {step === 3 && (
            <>
              <button
                type="button"
                disabled={isTransferring}
                onClick={() => setStep(2)}
                className={`px-3 sm:px-4 h-11 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors disabled:opacity-40 shrink-0 ${
                  isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                <ChevronLeft size={16} className="shrink-0" />
                <span>{lang === 'bn' ? 'পূর্ববর্তী' : 'Back'}</span>
              </button>
              <button
                type="button"
                disabled={!confirmChecked || isTransferring}
                onClick={handleExecuteTransfer}
                className="flex-1 sm:flex-initial justify-center px-3.5 sm:px-6 h-11 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-1.5 sm:gap-2 transition-colors disabled:opacity-45 min-w-0"
              >
                {isTransferring ? (
                  <>
                    <Loader2 size={16} className="animate-spin shrink-0" />
                    <span className="truncate">{lang === 'bn' ? 'ট্রান্সফার হচ্ছে...' : 'Transferring...'}</span>
                  </>
                ) : (
                  <>
                    <ArrowRightLeft size={15} className="shrink-0" />
                    <span className="truncate">{lang === 'bn' ? 'নিশ্চিত ও ট্রান্সফার করুন' : 'Confirm & Transfer'}</span>
                  </>
                )}
              </button>
            </>
          )}

          {step === 4 && (
            <div className="w-full flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => {
                  setStep(1);
                  setSelectedStudentIds(new Set());
                  setSelectionLimitNotice('');
                  setConfirmChecked(false);
                  setTransferReport(null);
                  if (targetBranchId) loadMetadata(targetBranchId);
                }}
                className={`w-full sm:w-auto px-5 h-11 rounded-xl text-xs font-bold transition-colors ${
                  isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                {lang === 'bn' ? 'আরও ট্রান্সফার করুন' : 'Transfer More'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto px-7 h-11 rounded-xl text-xs font-black bg-blue-600 hover:bg-blue-700 text-white transition-colors"
              >
                {lang === 'bn' ? 'সম্পন্ন' : 'Done'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
