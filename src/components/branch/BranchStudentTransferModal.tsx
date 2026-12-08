import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ArrowRightLeft,
  Building2,
  BookOpen,
  Users,
  Search,
  AlertTriangle,
  AlertCircle,
  Loader2,
  CheckCircle2,
  ShieldAlert,
  RefreshCw,
  SlidersHorizontal,
  ChevronDown,
} from 'lucide-react';
import { Language } from 'types';
import { getAuthHeaders, offlineApi } from 'supabase';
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
}

interface TransferReport {
  transferredCount: number;
  failedCount: number;
  transferredIds: string[];
  createdClasses: Array<{ id: string; class_name: string }>;
  transferred: Array<{
    old_id: string;
    new_id: string;
    student_name: string;
    target_class_name: string;
    new_roll: number;
    new_registration_number?: string | null;
  }>;
  failed: Array<{
    student_id: string;
    student_name: string;
    reason: string;
  }>;
  targetBranchName: string;
  targetClassName: string;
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
  initialSourceClassId?: string | null;
  initialSelectedStudentIds?: string[];
  isDark: boolean;
  lang: Language;
  onTransferComplete: (transferredIds?: string[]) => void;
}

type ClassMappingMode = 'auto_match' | 'existing' | 'create_new';
type RollStrategy = 'next_sequential' | 'keep_or_next';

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
  initialSourceClassId,
  initialSelectedStudentIds,
  isDark,
  lang,
  onTransferComplete,
}) => {
  const activeBranches = useMemo(
    () => childBranches.filter((b) => b.status !== 'suspended' && b.is_active !== false),
    [childBranches]
  );

  // Clean 2-view modal: 'select' (single-screen transfer) -> 'result' (report)
  const [view, setView] = useState<'select' | 'result'>('select');
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [showConfirmDialog, setShowConfirmDialog] = useState<boolean>(false);

  // Destination & Smart Defaults State
  const [targetBranchId, setTargetBranchId] = useState<string>('');
  const [targetAcademicYearId, setTargetAcademicYearId] = useState<string>('');
  const [classMappingMode, setClassMappingMode] = useState<ClassMappingMode>('auto_match');
  const [targetClassId, setTargetClassId] = useState<string>('');
  const [newClassName, setNewClassName] = useState<string>('');
  const [zeroBalanceStartMonth, setZeroBalanceStartMonth] = useState<string>(getDefaultStartMonth);
  const [rollStrategy, setRollStrategy] = useState<RollStrategy>('next_sequential');

  // Loaded Metadata State
  const [loadingMeta, setLoadingMeta] = useState<boolean>(false);
  const [metaError, setMetaError] = useState<string>('');
  const [sourceAcademicYears, setSourceAcademicYears] = useState<TargetAcademicYearItem[]>([]);
  const [sourceClasses, setSourceClasses] = useState<SourceClassItem[]>([]);
  const [sourceStudents, setSourceStudents] = useState<SourceStudentItem[]>([]);
  const [targetAcademicYears, setTargetAcademicYears] = useState<TargetAcademicYearItem[]>([]);
  const [targetClasses, setTargetClasses] = useState<TargetClassItem[]>([]);

  // Selection State
  const [sourceYearFilter, setSourceYearFilter] = useState<string>('ALL');
  const [sourceClassFilter, setSourceClassFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [selectionLimitNotice, setSelectionLimitNotice] = useState<string>('');

  // Execution State
  const [isTransferring, setIsTransferring] = useState<boolean>(false);
  const [transferError, setTransferError] = useState<string>('');
  const [transferReport, setTransferReport] = useState<TransferReport | null>(null);

  const wasOpenRef = useRef<boolean>(false);
  const initialSelectionAppliedRef = useRef<boolean>(false);

  const loadMetadata = async (branchId: string) => {
    if (!mainCampusId || !branchId) return;
    setLoadingMeta(true);
    setMetaError('');
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/branches', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'get-transfer-metadata',
          parent_institution_id: mainCampusId,
          target_branch_id: branchId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.error ||
            (lang === 'bn' ? 'তথ্য লোড করতে ব্যর্থ হয়েছে।' : 'Failed to load transfer metadata.')
        );
      }

      const srcYears: TargetAcademicYearItem[] = data.sourceAcademicYears || [];
      const srcClasses: SourceClassItem[] = data.sourceClasses || [];
      const srcStudents: SourceStudentItem[] = data.sourceStudents || [];
      const years: TargetAcademicYearItem[] = data.targetAcademicYears || [];
      const classes: TargetClassItem[] = data.targetClasses || [];

      setSourceAcademicYears(srcYears);
      setSourceYearFilter((prev) =>
        prev !== 'ALL' && !srcYears.some((y) => y.id === prev) ? 'ALL' : prev
      );
      setSourceClasses(srcClasses);
      setSourceStudents(srcStudents);
      setTargetAcademicYears(years);
      setTargetClasses(classes);
      setTargetAcademicYearId(data.targetActiveYearId || years[0]?.id || '');

      // Auto-select source class if initialSourceClassId exists in Main Account classes
      setSourceClassFilter((prev) => {
        if (prev !== 'ALL' && srcClasses.some((c) => c.id === prev)) return prev;
        if (initialSourceClassId && srcClasses.some((c) => c.id === initialSourceClassId)) {
          return initialSourceClassId;
        }
        return prev === 'ALL' ? 'ALL' : 'ALL';
      });

      // Prune or initialize pre-selected student IDs against live source students
      const validIds = new Set(srcStudents.map((s) => s.id));
      if (!initialSelectionAppliedRef.current) {
        initialSelectionAppliedRef.current = true;
        if (Array.isArray(initialSelectedStudentIds) && initialSelectedStudentIds.length > 0) {
          const validPreselected = initialSelectedStudentIds
            .filter((id) => validIds.has(id))
            .slice(0, MAX_TRANSFER_BATCH);
          setSelectedStudentIds(new Set(validPreselected));
        }
      } else {
        setSelectedStudentIds((prev) => {
          const pruned = new Set<string>();
          prev.forEach((id) => {
            if (validIds.has(id)) pruned.add(id);
          });
          return pruned;
        });
      }

      if (classes.length > 0) {
        setTargetClassId((prev) => (classes.some((c) => c.id === prev) ? prev : classes[0].id));
      } else {
        setTargetClassId('');
        setClassMappingMode((prev) => (prev === 'existing' ? 'auto_match' : prev));
      }
    } catch (err: any) {
      console.error('Transfer metadata load error:', err);
      setMetaError(
        err.message || (lang === 'bn' ? 'তথ্য লোড করতে সমস্যা হয়েছে।' : 'Failed to load data.')
      );
    } finally {
      setLoadingMeta(false);
    }
  };

  // Initialize modal state ONLY on closed -> open transition
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      initialSelectionAppliedRef.current = false;
      return;
    }

    const defaultBranch =
      (initialTargetBranchId && activeBranches.some((b) => b.id === initialTargetBranchId)
        ? initialTargetBranchId
        : activeBranches[0]?.id) || '';

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      initialSelectionAppliedRef.current = false;
      setView('select');
      setShowAdvanced(false);
      setShowConfirmDialog(false);
      setTargetBranchId(defaultBranch);
      setTargetAcademicYearId('');
      setClassMappingMode('auto_match');
      setTargetClassId('');
      setNewClassName('');
      setZeroBalanceStartMonth(getDefaultStartMonth());
      setRollStrategy('next_sequential');
      setSourceYearFilter('ALL');
      setSourceClassFilter(initialSourceClassId || 'ALL');
      setSearchQuery('');
      setSelectedStudentIds(
        new Set((initialSelectedStudentIds || []).slice(0, MAX_TRANSFER_BATCH))
      );
      setSelectionLimitNotice('');
      setTransferError('');
      setTransferReport(null);
      setMetaError('');
    } else if (defaultBranch) {
      setTargetBranchId((prev) => prev || defaultBranch);
    }
  }, [isOpen, initialTargetBranchId, initialSourceClassId, initialSelectedStudentIds, activeBranches]);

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

  // Target class preview for confirmation dialog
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
      if (next.size < MAX_TRANSFER_BATCH) setSelectionLimitNotice('');
      return;
    }

    if (next.size >= MAX_TRANSFER_BATCH) {
      setSelectionLimitNotice(
        lang === 'bn'
          ? `একবারে সর্বোচ্চ ${MAX_TRANSFER_BATCH} জন শিক্ষার্থী ট্রান্সফার করা যাবে।`
          : `Maximum ${MAX_TRANSFER_BATCH} students can be transferred per batch.`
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
          ? `সর্বোচ্চ ${MAX_TRANSFER_BATCH} জন সিলেক্ট করা হয়েছে (${skippedCount} জন পরবর্তী ব্যাচের জন্য বাকি)।`
          : `Selected up to ${MAX_TRANSFER_BATCH} (${skippedCount} remaining for next batch).`
      );
    } else {
      setSelectionLimitNotice('');
    }
  };

  const canTriggerTransfer =
    Boolean(targetBranchId) &&
    Boolean(targetAcademicYearId) &&
    !loadingMeta &&
    !isTransferring &&
    selectedStudentIds.size > 0 &&
    selectedStudentIds.size <= MAX_TRANSFER_BATCH &&
    (classMappingMode === 'auto_match' ||
      (classMappingMode === 'existing' && Boolean(targetClassId)) ||
      (classMappingMode === 'create_new' && newClassName.trim().length > 0));

  const handleExecuteTransfer = async () => {
    if (!canTriggerTransfer) return;
    setIsTransferring(true);
    setTransferError('');

    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/branches', {
        method: 'POST',
        headers,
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
        throw new Error(
          data.error || (lang === 'bn' ? 'ট্রান্সফার সম্পন্ন করা যায়নি।' : 'Transfer failed.')
        );
      }

      const transferredIds: string[] =
        Array.isArray(data.transferredIds)
          ? data.transferredIds
          : (data.transferred || []).map((t: any) => t.old_id).filter(Boolean);

      setTransferReport({
        transferredCount: Number(data.transferredCount || 0),
        failedCount: Number(data.failedCount || 0),
        transferredIds,
        createdClasses: data.createdClasses || [],
        transferred: data.transferred || [],
        failed: data.failed || [],
        targetBranchName: data.targetBranchName || selectedBranchObj?.name || '',
        targetClassName: data.targetClassName || '',
        targetAcademicYearName: data.targetAcademicYearName || selectedYearObj?.year_name || '',
        zeroBalanceStartMonth: data.zeroBalanceStartMonth || zeroBalanceStartMonth,
        message: data.message || '',
      });

      // Immediately remove transferred students from local modal state so they can never be re-submitted
      const movedSet = new Set(transferredIds);
      if (movedSet.size > 0) {
        setSourceStudents((prev) => prev.filter((s) => !movedSet.has(s.id)));
        setSelectedStudentIds((prev) => {
          const next = new Set(prev);
          movedSet.forEach((id) => next.delete(id));
          return next;
        });
      }

      // Aggressively invalidate all student/class/attendance/fee/dashboard caches so Main & Branch stay 100% synced
      try {
        requestManager.invalidatePattern('fetch:students:');
        requestManager.invalidatePattern('v6_students:');
        requestManager.invalidatePattern('v10_students:');
        requestManager.invalidatePattern('v10_sub_students:');
        requestManager.invalidatePattern('students');
        requestManager.invalidatePattern(`student_counts:${mainCampusId}`);
        requestManager.invalidatePattern(`student_counts:${targetBranchId}`);
        requestManager.invalidatePattern(`stats:${mainCampusId}`);
        requestManager.invalidatePattern(`stats:${targetBranchId}`);
        requestManager.invalidatePattern(`fees:${mainCampusId}`);
        requestManager.invalidatePattern(`fees:${targetBranchId}`);
        requestManager.invalidatePattern('attendance');
        requestManager.invalidatePattern('dashboard_');
        requestManager.invalidatePattern('classes');

        offlineApi.removeCache(`classes_${mainCampusId}`);
        offlineApi.removeCache(`classes_${targetBranchId}`);
        offlineApi.removeCache(`students_${mainCampusId}`);
        offlineApi.removeCache(`students_${targetBranchId}`);

        if (movedSet.size > 0) {
          const cachedMain = await CacheService.getCachedData('students', mainCampusId);
          if (Array.isArray(cachedMain) && cachedMain.length > 0) {
            await CacheService.cacheData(
              'students',
              mainCampusId,
              cachedMain.filter((s: any) => !movedSet.has(s.id))
            );
          }
          await Promise.all([
            CacheService.clearCache('students', targetBranchId),
            CacheService.clearCache('fees', mainCampusId),
            CacheService.clearCache('fees', targetBranchId),
            CacheService.clearCache('attendance', mainCampusId),
            CacheService.clearCache('attendance_daily', mainCampusId),
            CacheService.clearCache('stats', mainCampusId),
            CacheService.clearCache('stats', targetBranchId),
          ]);
        }
      } catch (cacheErr) {
        console.warn('Non-fatal cache invalidation error after transfer:', cacheErr);
      }

      setShowConfirmDialog(false);
      setView('result');
      onTransferComplete(transferredIds);
    } catch (err: any) {
      console.error('Transfer execution error:', err);
      setTransferError(
        err.message || (lang === 'bn' ? 'ট্রান্সফার ব্যর্থ হয়েছে।' : 'Transfer failed.')
      );
    } finally {
      setIsTransferring(false);
    }
  };

  if (!isOpen) return null;

  const surfaceBg = isDark
    ? 'bg-slate-900 border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';
  const subtleBorder = isDark ? 'border-slate-800' : 'border-slate-200';
  const inputBg = isDark
    ? 'bg-slate-950 border-slate-700 text-slate-100 focus:border-blue-500'
    : 'bg-white border-slate-300 text-slate-900 focus:border-blue-600';
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';
  const subtleSurface = isDark ? 'bg-slate-950/60' : 'bg-slate-50';

  const classRuleSummary =
    classMappingMode === 'auto_match'
      ? lang === 'bn'
        ? 'একই ক্লাস (অটো ম্যাচ)'
        : 'Auto-match class'
      : classMappingMode === 'existing'
      ? targetClasses.find((c) => c.id === targetClassId)?.class_name || '—'
      : newClassName.trim() || (lang === 'bn' ? 'নতুন ক্লাস' : 'New class');

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        className={`relative w-full max-w-3xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[90dvh] flex flex-col rounded-none sm:rounded-2xl border-0 sm:border shadow-2xl overflow-hidden ${surfaceBg}`}
      >
        {/* Modal Header */}
        <div
          className={`px-4 sm:px-6 py-3.5 sm:py-4 border-b flex items-center justify-between gap-3 shrink-0 ${subtleBorder}`}
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <ArrowRightLeft size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm sm:text-base font-bold font-noto tracking-tight truncate">
                {lang === 'bn' ? 'শাখায় শিক্ষার্থী ট্রান্সফার' : 'Transfer Students to Branch'}
              </h3>
              <p className={`text-xs truncate font-noto ${mutedText}`}>
                {lang === 'bn'
                  ? `উৎস: ${mainCampusName} · মেইন থেকে মুছে শাখায় নতুন শিক্ষার্থী হিসেবে যুক্ত হবে`
                  : `From: ${mainCampusName} · Moves permanently as fresh students`}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isTransferring}
            onClick={onClose}
            className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
              isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-100 text-slate-500'
            } disabled:opacity-40`}
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 sm:px-6 py-4 space-y-4 custom-scrollbar">
          {activeBranches.length === 0 ? (
            <div
              className={`py-14 px-6 text-center rounded-xl border border-dashed ${subtleBorder} space-y-2.5`}
            >
              <Building2 size={30} className="mx-auto text-slate-400" />
              <p className="text-sm font-bold font-noto">
                {lang === 'bn'
                  ? 'ট্রান্সফার করার জন্য কোনো সক্রিয় শাখা নেই'
                  : 'No active branches available'}
              </p>
              <p className={`text-xs max-w-sm mx-auto font-noto ${mutedText}`}>
                {lang === 'bn'
                  ? 'প্রথমে শাখা পরিচালনা প্যানেল থেকে একটি শাখা তৈরি করুন, তারপর শিক্ষার্থী ট্রান্সফার করতে পারবেন।'
                  : 'Create an active branch first before transferring students.'}
              </p>
            </div>
          ) : view === 'select' ? (
            <>
              {metaError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 flex items-center justify-between gap-3 text-xs font-semibold">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle size={15} className="shrink-0" />
                    <span className="truncate">{metaError}</span>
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

              {/* 1. Top Selectors: Target Branch + Source Class */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold font-noto flex items-center gap-1.5">
                    <Building2 size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>{lang === 'bn' ? 'কোন শাখায় যাবে' : 'Target Branch'}</span>
                  </label>
                  <select
                    value={targetBranchId}
                    onChange={(e) => {
                      setTargetBranchId(e.target.value);
                      setTransferError('');
                    }}
                    className={`w-full h-11 px-3 rounded-xl text-sm font-semibold border outline-none transition-colors ${inputBg}`}
                  >
                    {activeBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.studentCount} {lang === 'bn' ? 'জন' : 'students'})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold font-noto flex items-center gap-1.5">
                    <BookOpen size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>{lang === 'bn' ? 'ক্লাস বাছাই (মেইন অ্যাকাউন্ট)' : 'Source Class'}</span>
                  </label>
                  <select
                    value={sourceClassFilter}
                    onChange={(e) => setSourceClassFilter(e.target.value)}
                    className={`w-full h-11 px-3 rounded-xl text-sm font-semibold border outline-none transition-colors ${inputBg}`}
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
              </div>

              {/* Warning if target branch has no academic year */}
              {!loadingMeta && targetBranchId && targetAcademicYears.length === 0 && (
                <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 flex items-center gap-2 text-xs font-semibold font-noto">
                  <AlertTriangle size={15} className="shrink-0" />
                  <span>
                    {lang === 'bn'
                      ? 'এই শাখায় কোনো শিক্ষাবর্ষ পাওয়া যায়নি। প্রথমে শাখাটিতে একটি শিক্ষাবর্ষ তৈরি করুন।'
                      : 'No academic year found in this branch. Create an academic year in the branch first.'}
                  </span>
                </div>
              )}

              {/* 2. Student Checklist (Immediately visible on the same screen) */}
              <div className={`rounded-xl border overflow-hidden ${subtleBorder}`}>
                {/* Search & Select All Bar */}
                <div className={`p-3 border-b space-y-2.5 ${subtleBorder} ${subtleSurface}`}>
                  <div className="relative">
                    <Search
                      size={15}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={
                        lang === 'bn'
                          ? 'নাম, রোল বা মোবাইল নম্বর দিয়ে খুঁজুন...'
                          : 'Search by name, roll, or phone...'
                      }
                      className={`w-full h-10 pl-9 pr-3 rounded-lg text-xs sm:text-sm font-medium border outline-none ${inputBg}`}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleToggleSelectFiltered}
                        disabled={filteredStudents.length === 0 || loadingMeta}
                        className="font-bold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40 whitespace-nowrap"
                      >
                        {allFilteredSelected
                          ? lang === 'bn'
                            ? 'সব আনসিলেক্ট করুন'
                            : 'Deselect all'
                          : sourceClassFilter !== 'ALL'
                          ? lang === 'bn'
                            ? `ক্লাসের সকলকে সিলেক্ট করুন (${filteredStudents.length})`
                            : `Select All in Class (${filteredStudents.length})`
                          : lang === 'bn'
                          ? `সকলকে সিলেক্ট করুন (${filteredStudents.length})`
                          : `Select all visible (${filteredStudents.length})`}
                      </button>

                      {selectedStudentIds.size > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedStudentIds(new Set());
                            setSelectionLimitNotice('');
                          }}
                          className="font-semibold text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
                        >
                          {lang === 'bn' ? 'সিলেকশন মুছুন' : 'Clear'}
                        </button>
                      )}
                    </div>

                    <div className="font-semibold tabular-nums">
                      {lang === 'bn' ? 'নির্বাচিত: ' : 'Selected: '}
                      <span
                        className={
                          selectedStudentIds.size >= MAX_TRANSFER_BATCH
                            ? 'text-amber-600 dark:text-amber-400 font-bold'
                            : 'text-blue-600 dark:text-blue-400 font-bold'
                        }
                      >
                        {selectedStudentIds.size}
                      </span>
                      <span className={mutedText}> / {filteredStudents.length}</span>
                    </div>
                  </div>

                  {selectionLimitNotice && (
                    <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle size={13} className="shrink-0" />
                      <span>{selectionLimitNotice}</span>
                    </div>
                  )}
                </div>

                {/* High-Density Student Rows */}
                {loadingMeta ? (
                  <div className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <div
                        key={n}
                        className="px-3.5 py-3 flex items-center justify-between animate-pulse"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-4 h-4 rounded bg-slate-200 dark:bg-slate-800" />
                          <div className="space-y-1.5">
                            <div className="w-36 h-3.5 rounded bg-slate-200 dark:bg-slate-800" />
                            <div className="w-24 h-2.5 rounded bg-slate-200 dark:bg-slate-800" />
                          </div>
                        </div>
                        <div className="w-14 h-3 rounded bg-slate-200 dark:bg-slate-800" />
                      </div>
                    ))}
                  </div>
                ) : filteredStudents.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-1.5">
                    <Users size={24} className="mx-auto text-slate-400" />
                    <p className="text-sm font-bold font-noto">
                      {sourceStudents.length === 0
                        ? lang === 'bn'
                          ? 'মেইন অ্যাকাউন্টে ট্রান্সফার করার মতো কোনো শিক্ষার্থী নেই'
                          : 'No active students found in Main Campus'
                        : lang === 'bn'
                        ? 'এই ক্লাস বা সার্চে কোনো শিক্ষার্থী পাওয়া যায়নি'
                        : 'No students match this class or search'}
                    </p>
                  </div>
                ) : (
                  <div className="max-h-[38dvh] sm:max-h-[300px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar">
                    {filteredStudents.map((st) => {
                      const isChecked = selectedStudentIds.has(st.id);
                      const clsName = (st.class_id && sourceClassNameMap.get(st.class_id)) || '—';
                      const yearName = st.academic_year_id
                        ? sourceYearNameMap.get(st.academic_year_id)
                        : null;
                      return (
                        <label
                          key={st.id}
                          className={`min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                            isChecked
                              ? isDark
                                ? 'bg-blue-600/15'
                                : 'bg-blue-50/80'
                              : isDark
                              ? 'hover:bg-slate-800/50'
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
                              <div className="text-sm font-bold font-noto truncate">
                                {st.student_name}
                              </div>
                              <div className={`text-xs flex items-center gap-1.5 truncate ${mutedText}`}>
                                <span className="truncate">{clsName}</span>
                                {yearName && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="tabular-nums shrink-0">{yearName}</span>
                                  </>
                                )}
                                {st.guardian_phone && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="tabular-nums truncate">{st.guardian_phone}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className={`text-xs font-semibold tabular-nums shrink-0 ${mutedText}`}>
                            {lang === 'bn' ? 'রোল' : 'Roll'}: {st.roll ?? '—'}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 3. Smart "New Student" Defaults + Collapsible Advanced Options */}
              <div className={`rounded-xl border ${subtleBorder}`}>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs font-bold font-noto">
                      <SlidersHorizontal size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>{lang === 'bn' ? 'অ্যাডভান্সড সেটিংস (ঐচ্ছিক)' : 'Advanced Options (Optional)'}</span>
                    </div>
                    <p className={`text-[11px] mt-0.5 truncate tabular-nums ${mutedText}`}>
                      {selectedYearObj?.year_name || '—'} · {classRuleSummary} ·{' '}
                      {rollStrategy === 'next_sequential'
                        ? lang === 'bn'
                          ? 'নতুন রোল'
                          : 'Fresh roll'
                        : lang === 'bn'
                        ? 'আগের রোল'
                        : 'Keep roll'}{' '}
                      · {formatMonthDisplay(zeroBalanceStartMonth, lang)} (৳ 0)
                    </p>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 transition-transform ${mutedText} ${
                      showAdvanced ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {showAdvanced && (
                  <div className={`px-3.5 pb-4 pt-3 border-t space-y-3.5 ${subtleBorder}`}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/* Target Academic Year */}
                      <div className="space-y-1">
                        <label className={`text-[11px] font-bold block ${mutedText}`}>
                          {lang === 'bn' ? 'টার্গেট শাখার শিক্ষাবর্ষ' : 'Target Academic Year'}
                        </label>
                        <select
                          value={targetAcademicYearId}
                          onChange={(e) => setTargetAcademicYearId(e.target.value)}
                          disabled={targetAcademicYears.length === 0}
                          className={`w-full h-10 px-3 rounded-lg text-xs font-semibold border outline-none ${inputBg}`}
                        >
                          {targetAcademicYears.map((y) => (
                            <option key={y.id} value={y.id}>
                              {y.year_name}
                              {y.status === 'active'
                                ? lang === 'bn'
                                  ? ' (চলমান)'
                                  : ' (Active)'
                                : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Zero-Balance Start Month */}
                      <div className="space-y-1">
                        <label className={`text-[11px] font-bold block ${mutedText}`}>
                          {lang === 'bn' ? 'শূন্য ব্যালেন্স হিসাব শুরুর মাস' : 'Zero-Balance Start Month'}
                        </label>
                        <input
                          type="month"
                          value={zeroBalanceStartMonth}
                          onChange={(e) => setZeroBalanceStartMonth(e.target.value)}
                          className={`w-full h-10 px-3 rounded-lg text-xs font-semibold tabular-nums border outline-none ${inputBg}`}
                        />
                      </div>

                      {/* Roll Strategy */}
                      <div className="space-y-1">
                        <label className={`text-[11px] font-bold block ${mutedText}`}>
                          {lang === 'bn' ? 'রোল নম্বর নির্ধারণ' : 'Roll Number Assignment'}
                        </label>
                        <select
                          value={rollStrategy}
                          onChange={(e) => setRollStrategy(e.target.value as RollStrategy)}
                          className={`w-full h-10 px-3 rounded-lg text-xs font-semibold border outline-none ${inputBg}`}
                        >
                          <option value="next_sequential">
                            {lang === 'bn'
                              ? 'শাখায় নতুন ধারাবাহিক রোল (প্রস্তাবিত)'
                              : 'Fresh sequential roll (Recommended)'}
                          </option>
                          <option value="keep_or_next">
                            {lang === 'bn'
                              ? 'আগের রোল রাখুন (খালি থাকলে)'
                              : 'Keep old roll if available'}
                          </option>
                        </select>
                      </div>

                      {/* Source Session Filter */}
                      <div className="space-y-1">
                        <label className={`text-[11px] font-bold block ${mutedText}`}>
                          {lang === 'bn' ? 'মেইন শিক্ষাবর্ষ ফিল্টার' : 'Main Campus Session Filter'}
                        </label>
                        <select
                          value={sourceYearFilter}
                          onChange={(e) => setSourceYearFilter(e.target.value)}
                          className={`w-full h-10 px-3 rounded-lg text-xs font-semibold border outline-none ${inputBg}`}
                        >
                          <option value="ALL">
                            {lang === 'bn'
                              ? `সকল শিক্ষাবর্ষ (${sourceStudents.length} জন)`
                              : `All Sessions (${sourceStudents.length})`}
                          </option>
                          {sourceAcademicYears.map((y) => (
                            <option key={y.id} value={y.id}>
                              {y.year_name}
                              {y.status === 'active'
                                ? lang === 'bn'
                                  ? ' (চলমান)'
                                  : ' (Active)'
                                : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Target Class Mapping */}
                    <div className="space-y-2 pt-1">
                      <label className={`text-[11px] font-bold block ${mutedText}`}>
                        {lang === 'bn' ? 'টার্গেট শাখায় ক্লাস নির্ধারণ' : 'Target Branch Class Mapping'}
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-950">
                        <button
                          type="button"
                          onClick={() => setClassMappingMode('auto_match')}
                          className={`flex-1 min-w-[110px] py-2 px-2.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                            classMappingMode === 'auto_match'
                              ? isDark
                                ? 'bg-slate-800 text-white shadow-sm'
                                : 'bg-white text-slate-900 shadow-sm'
                              : mutedText
                          }`}
                        >
                          {lang === 'bn' ? 'অটো ম্যাচ / তৈরি' : 'Auto-Match'}
                        </button>
                        <button
                          type="button"
                          disabled={targetClasses.length === 0}
                          onClick={() => setClassMappingMode('existing')}
                          className={`flex-1 min-w-[110px] py-2 px-2.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap disabled:opacity-40 ${
                            classMappingMode === 'existing'
                              ? isDark
                                ? 'bg-slate-800 text-white shadow-sm'
                                : 'bg-white text-slate-900 shadow-sm'
                              : mutedText
                          }`}
                        >
                          {lang === 'bn' ? 'শাখার ক্লাস বাছাই' : 'Existing Class'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setClassMappingMode('create_new')}
                          className={`flex-1 min-w-[110px] py-2 px-2.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                            classMappingMode === 'create_new'
                              ? isDark
                                ? 'bg-slate-800 text-white shadow-sm'
                                : 'bg-white text-slate-900 shadow-sm'
                              : mutedText
                          }`}
                        >
                          {lang === 'bn' ? 'নতুন ক্লাস নাম' : 'New Class Name'}
                        </button>
                      </div>

                      {classMappingMode === 'existing' && targetClasses.length > 0 && (
                        <select
                          value={targetClassId}
                          onChange={(e) => setTargetClassId(e.target.value)}
                          className={`w-full h-10 px-3 rounded-lg text-xs font-semibold border outline-none ${inputBg}`}
                        >
                          {targetClasses.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.class_name} ({c.studentCount || 0}{' '}
                              {lang === 'bn' ? 'জন' : 'students'})
                            </option>
                          ))}
                        </select>
                      )}

                      {classMappingMode === 'create_new' && (
                        <input
                          type="text"
                          value={newClassName}
                          onChange={(e) => setNewClassName(e.target.value)}
                          placeholder={
                            lang === 'bn'
                              ? 'যেমন: হিফজ বিভাগ / শ্রেণি ৫'
                              : 'e.g. Grade 5 / Hifz Section'
                          }
                          className={`w-full h-10 px-3 rounded-lg text-xs font-semibold border outline-none ${inputBg}`}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>

              {transferError && !showConfirmDialog && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 flex items-start gap-2 text-xs font-semibold">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                  <span>{transferError}</span>
                </div>
              )}
            </>
          ) : (
            /* RESULT SUMMARY SCREEN */
            transferReport && (
              <div className="space-y-4">
                <div
                  className={`p-4 rounded-xl border flex items-start gap-3 ${
                    transferReport.failedCount === 0
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  <CheckCircle2 size={22} className="shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h4 className="text-sm sm:text-base font-bold font-noto">
                      {transferReport.failedCount === 0
                        ? lang === 'bn'
                          ? 'শিক্ষার্থী ট্রান্সফার সফল হয়েছে!'
                          : 'Student Transfer Completed!'
                        : lang === 'bn'
                        ? 'ট্রান্সফার আংশিকভাবে সম্পন্ন হয়েছে'
                        : 'Transfer Partially Completed'}
                    </h4>
                    <p className="text-xs font-medium font-noto">{transferReport.message}</p>
                  </div>
                </div>

                {/* Result Metrics */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className={`p-3 rounded-xl border ${subtleBorder}`}>
                    <div className={`text-[11px] font-semibold ${mutedText}`}>
                      {lang === 'bn' ? 'সফল ট্রান্সফার' : 'Transferred'}
                    </div>
                    <div className="text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {transferReport.transferredCount}
                    </div>
                  </div>
                  <div className={`p-3 rounded-xl border ${subtleBorder}`}>
                    <div className={`text-[11px] font-semibold ${mutedText}`}>
                      {lang === 'bn' ? 'ব্যর্থ / বাদ' : 'Skipped'}
                    </div>
                    <div
                      className={`text-xl font-bold tabular-nums mt-0.5 ${
                        transferReport.failedCount > 0 ? 'text-rose-600 dark:text-rose-400' : mutedText
                      }`}
                    >
                      {transferReport.failedCount}
                    </div>
                  </div>
                  <div className={`p-3 rounded-xl border ${subtleBorder}`}>
                    <div className={`text-[11px] font-semibold ${mutedText}`}>
                      {lang === 'bn' ? 'নতুন ক্লাস' : 'New Classes'}
                    </div>
                    <div className="text-xl font-bold tabular-nums text-blue-600 dark:text-blue-400 mt-0.5">
                      {transferReport.createdClasses.length}
                    </div>
                  </div>
                </div>

                {transferReport.createdClasses.length > 0 && (
                  <div className={`px-3.5 py-2.5 rounded-xl border text-xs ${subtleBorder}`}>
                    <span className="font-bold">
                      {lang === 'bn' ? 'শাখায় অটো তৈরি ক্লাস: ' : 'Auto-created branch classes: '}
                    </span>
                    <span className={mutedText}>
                      {transferReport.createdClasses.map((c) => c.class_name).join(', ')}
                    </span>
                  </div>
                )}

                {transferReport.transferred.length > 0 && (
                  <div className={`rounded-xl border overflow-hidden ${subtleBorder}`}>
                    <div
                      className={`px-3.5 py-2.5 text-xs font-bold border-b ${subtleBorder} ${subtleSurface}`}
                    >
                      {lang === 'bn'
                        ? `নতুন শিক্ষার্থী তালিকা · ${transferReport.targetBranchName} (${transferReport.targetAcademicYearName})`
                        : `Transferred Students · ${transferReport.targetBranchName}`}
                    </div>
                    <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar">
                      {transferReport.transferred.map((item) => (
                        <div
                          key={item.new_id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold font-noto truncate">{item.student_name}</div>
                            {item.new_registration_number && (
                              <div className={`text-[11px] tabular-nums ${mutedText}`}>
                                {lang === 'bn' ? 'নতুন রেজি:' : 'New Reg:'}{' '}
                                {item.new_registration_number}
                              </div>
                            )}
                          </div>
                          <span className={`tabular-nums shrink-0 ${mutedText}`}>
                            {item.target_class_name} · {lang === 'bn' ? 'রোল' : 'Roll'}{' '}
                            {item.new_roll}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {transferReport.failed.length > 0 && (
                  <div className="rounded-xl border border-rose-500/30 overflow-hidden">
                    <div className="px-3.5 py-2.5 text-xs font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 border-b border-rose-500/20">
                      {lang === 'bn' ? 'যেসব শিক্ষার্থীর ক্ষেত্রে সমস্যা হয়েছে' : 'Failed Items'}
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-rose-500/15 custom-scrollbar">
                      {transferReport.failed.map((f) => (
                        <div key={f.student_id} className="px-3.5 py-2 text-xs space-y-0.5">
                          <div className="font-bold font-noto">{f.student_name}</div>
                          <div className="text-rose-600 dark:text-rose-400 text-[11px] font-noto">
                            {f.reason}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          )}
        </div>

        {/* Bottom Sticky Footer */}
        <div
          className={`px-4 sm:px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t flex items-center justify-between gap-2.5 shrink-0 ${subtleBorder} ${
            isDark ? 'bg-slate-900' : 'bg-white'
          }`}
        >
          {view === 'select' ? (
            <>
              <button
                type="button"
                disabled={isTransferring}
                onClick={onClose}
                className={`px-4 h-11 rounded-xl text-xs sm:text-sm font-bold transition-colors shrink-0 ${
                  isDark
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={!canTriggerTransfer}
                onClick={() => {
                  setTransferError('');
                  setShowConfirmDialog(true);
                }}
                className="flex-1 sm:flex-initial justify-center px-5 h-11 rounded-xl text-xs sm:text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap tabular-nums"
              >
                <ArrowRightLeft size={15} className="shrink-0" />
                <span>
                  {lang === 'bn'
                    ? `শাখায় ট্রান্সফার করুন (${selectedStudentIds.size} জন)`
                    : `Transfer to Branch (${selectedStudentIds.size})`}
                </span>
              </button>
            </>
          ) : (
            <div className="w-full flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setView('select');
                  setTransferReport(null);
                  setTransferError('');
                  setSelectedStudentIds(new Set());
                  if (targetBranchId) loadMetadata(targetBranchId);
                }}
                className={`w-full sm:w-auto px-4 h-11 rounded-xl text-xs sm:text-sm font-bold transition-colors ${
                  isDark
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                {lang === 'bn' ? 'আরও ট্রান্সফার করুন' : 'Transfer More'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto px-6 h-11 rounded-xl text-xs sm:text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
              >
                {lang === 'bn' ? 'সম্পন্ন' : 'Done'}
              </button>
            </div>
          )}
        </div>

        {/* Clean One-Click Confirmation Overlay */}
        {showConfirmDialog && view === 'select' && (
          <div className="absolute inset-0 z-20 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
            <div
              className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-4 ${surfaceBg}`}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                  <ShieldAlert size={20} />
                </div>
                <div className="space-y-1">
                  <h4 className="text-sm sm:text-base font-bold font-noto">
                    {lang === 'bn' ? 'ট্রান্সফার নিশ্চিত করুন' : 'Confirm Student Transfer'}
                  </h4>
                  <p className="text-xs leading-relaxed font-noto text-rose-700 dark:text-rose-300">
                    {lang === 'bn'
                      ? 'এই শিক্ষার্থীরা মেইন অ্যাকাউন্ট থেকে স্থায়ীভাবে মুছে যাবে এবং নির্বাচিত শাখায় একদম নতুন শিক্ষার্থী হিসেবে যুক্ত হবে (ডাবল থাকবে না)।'
                      : 'These students will be permanently removed from the Main Account and created as brand-new students in the selected branch (no duplicates).'}
                  </p>
                </div>
              </div>

              <div className={`rounded-xl border divide-y text-xs ${subtleBorder} ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className={mutedText}>{lang === 'bn' ? 'গন্তব্য শাখা' : 'Target Branch'}</span>
                  <span className="font-bold text-blue-600 dark:text-blue-400 truncate">
                    {selectedBranchObj?.name || '—'}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className={mutedText}>{lang === 'bn' ? 'শিক্ষার্থী সংখ্যা' : 'Students'}</span>
                  <span className="font-bold tabular-nums">
                    {selectedStudentIds.size} {lang === 'bn' ? 'জন' : 'selected'}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className={mutedText}>{lang === 'bn' ? 'শাখার ক্লাস' : 'Target Class'}</span>
                  <span className="font-semibold truncate text-right">
                    {classMappingPreview
                      .map((p) => `${p.className}${p.willAutoCreate ? (lang === 'bn' ? ' (নতুন)' : ' (New)') : ''}`)
                      .join(', ')}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className={mutedText}>{lang === 'bn' ? 'হিসাব শুরু (শূন্য ব্যালেন্স)' : 'Zero-Balance Start'}</span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {formatMonthDisplay(zeroBalanceStartMonth, lang)} (৳ 0)
                  </span>
                </div>
              </div>

              {transferError && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-start gap-2">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>{transferError}</span>
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isTransferring}
                  onClick={() => setShowConfirmDialog(false)}
                  className={`flex-1 h-11 rounded-xl text-xs font-bold transition-colors ${
                    isDark
                      ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  } disabled:opacity-40`}
                >
                  {lang === 'bn' ? 'ফিরে যান' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isTransferring}
                  onClick={handleExecuteTransfer}
                  className="flex-[1.4] h-11 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {isTransferring ? (
                    <>
                      <Loader2 size={15} className="animate-spin shrink-0" />
                      <span>{lang === 'bn' ? 'ট্রান্সফার হচ্ছে...' : 'Transferring...'}</span>
                    </>
                  ) : (
                    <>
                      <ArrowRightLeft size={14} className="shrink-0" />
                      <span>{lang === 'bn' ? 'নিশ্চিত ও ট্রান্সফার' : 'Confirm & Transfer'}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
