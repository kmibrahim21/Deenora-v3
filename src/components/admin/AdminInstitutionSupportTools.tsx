import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Calendar,
  Plus,
  Edit2,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Upload,
  Download,
  FileSpreadsheet,
  Trash2,
  KeyRound,
  RefreshCw,
  Eye,
  EyeOff,
  Check,
  X,
  Users,
  Sparkles,
  ShieldAlert,
  Archive,
} from 'lucide-react';
import { supabase } from 'supabase';
import { AcademicYear, Institution, Language } from 'types';
import {
  downloadSampleStudentExcel,
  exportStudentRowsToExcel,
  parseStudentExcelBuffer,
  ParsedExcelResult,
} from '../../utils/studentExcelUtils';
import { normalizeAcademicYearName } from '../../utils/normalizeNames';

interface AdminInstitutionSupportToolsProps {
  institution: Institution;
  isDark: boolean;
  lang: Language;
  canEditSupport: boolean;
  canResetPassword: boolean;
  onDataChanged?: () => void;
  onPasswordReset?: (newPin: string, email?: string) => void;
}

interface DuplicateMember {
  id: string;
  student_name: string;
  class_id: string | null;
  class_name: string;
  roll: number | null;
  guardian_name: string;
  guardian_phone: string;
  academic_year_id: string | null;
  created_at: string | null;
  linked_attendance: number;
  linked_fees: number;
  linked_marks: number;
  linked_total: number;
  recommended_delete?: boolean;
}

interface DuplicateGroup {
  key: string;
  reason: string;
  keep: DuplicateMember;
  duplicates: DuplicateMember[];
}

export const AdminInstitutionSupportTools: React.FC<AdminInstitutionSupportToolsProps> = ({
  institution,
  isDark,
  lang,
  canEditSupport,
  canResetPassword,
  onDataChanged,
  onPasswordReset,
}) => {
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Academic Years & Classes State
  const [loadingYears, setLoadingYears] = useState(true);
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [countsByYear, setCountsByYear] = useState<Record<string, number>>({});
  const [linkedCountsByYear, setLinkedCountsByYear] = useState<
    Record<string, { students: number; fees: number; exams: number; fee_structures: number }>
  >({});
  const [unassignedCount, setUnassignedCount] = useState(0);
  const [totalStudentsCount, setTotalStudentsCount] = useState(0);
  const [activeYearIdConfig, setActiveYearIdConfig] = useState<string | null>(null);
  const [existingClasses, setExistingClasses] = useState<Array<{ id: string; class_name: string }>>([]);

  // Academic Year Add / Edit Form State
  const [showYearForm, setShowYearForm] = useState(false);
  const [editingYearId, setEditingYearId] = useState<string | null>(null);
  const [yearName, setYearName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [hijriStartDate, setHijriStartDate] = useState('');
  const [hijriEndDate, setHijriEndDate] = useState('');
  const [setYearActive, setSetYearActive] = useState(true);
  const [savingYear, setSavingYear] = useState(false);
  const [activatingYearId, setActivatingYearId] = useState<string | null>(null);
  const [confirmDeleteYearId, setConfirmDeleteYearId] = useState<string | null>(null);
  const [deletingYearId, setDeletingYearId] = useState<string | null>(null);
  const savingYearLockRef = useRef(false);
  const deletingYearLockRef = useRef(false);

  // Excel Import & Export State
  const [targetYearId, setTargetYearId] = useState<string>('');
  const [exportYearScope, setExportYearScope] = useState<string>('selected'); // 'selected' | 'all'
  const [exportingExcel, setExportingExcel] = useState(false);
  const [parsedExcel, setParsedExcel] = useState<ParsedExcelResult | null>(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [importingExcel, setImportingExcel] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [importResult, setImportResult] = useState<{
    insertedCount: number;
    createdClassesCount: number;
    skippedCount: number;
    skippedRows: Array<{ row: number; name: string; class: string; reason: string }>;
  } | null>(null);
  const [showSkippedDetails, setShowSkippedDetails] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Duplicate Cleanup State
  const [dupYearFilter, setDupYearFilter] = useState<string>('all');
  const [scanningDuplicates, setScanningDuplicates] = useState(false);
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[] | null>(null);
  const [selectedDupIds, setSelectedDupIds] = useState<Set<string>>(new Set());
  const [confirmDeleteDups, setConfirmDeleteDups] = useState(false);
  const [deletingDuplicates, setDeletingDuplicates] = useState(false);

  // Password Reset State
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [confirmResetPassword, setConfirmResetPassword] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [passwordSuccessEmail, setPasswordSuccessEmail] = useState<string | null>(null);

  const yearFormRef = useRef<HTMLDivElement>(null);

  const studentLimit = useMemo(() => {
    let cfg: any = institution?.config_json;
    if (typeof cfg === 'string') {
      try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
    }
    return Number(cfg?.student_limit || 0);
  }, [institution?.config_json]);

  const instituteCode = useMemo(() => {
    let cfg: any = institution?.config_json;
    if (typeof cfg === 'string') {
      try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
    }
    return cfg?.institute_code || institution?.institute_code || '';
  }, [institution]);

  const callAdminApi = useCallback(async (payload: Record<string, any>) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      throw new Error('অথেনটিকেশন টোকেন পাওয়া যায়নি। দয়া করে আবার লগইন করুন।');
    }
    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.error) {
      throw new Error(json.error || `Request failed (${res.status})`);
    }
    return json;
  }, []);

  const fetchYearsAndMeta = useCallback(async () => {
    if (!institution?.id) return;
    setLoadingYears(true);
    try {
      const data = await callAdminApi({
        action: 'get_institution_academic_years',
        institution_id: institution.id,
      });
      const years: AcademicYear[] = data.years || [];
      setAcademicYears(years);
      setCountsByYear(data.counts_by_year || {});
      setLinkedCountsByYear(data.linked_counts_by_year || {});
      setUnassignedCount(Number(data.unassigned_students_count || 0));
      setTotalStudentsCount(Number(data.total_students_count || 0));
      setActiveYearIdConfig(data.active_academic_year_id || null);
      setExistingClasses(data.classes || []);

      const activeYr =
        years.find((y) => y.id === data.active_academic_year_id) ||
        years.find((y) => y.status === 'active') ||
        years[0] ||
        null;
      setTargetYearId((prev) => {
        if (prev && years.some((y) => y.id === prev)) return prev;
        return activeYr ? activeYr.id : '';
      });
    } catch (err: any) {
      setBanner({ type: 'error', message: err.message || 'শিক্ষাবর্ষের তথ্য লোড করা যায়নি' });
    } finally {
      setLoadingYears(false);
    }
  }, [institution?.id, callAdminApi]);

  useEffect(() => {
    // Reset transient tool state when switching institution
    setBanner(null);
    setParsedExcel(null);
    setSelectedFileName('');
    setImportResult(null);
    setDupGroups(null);
    setSelectedDupIds(new Set());
    setConfirmDeleteDups(false);
    setNewPassword('');
    setConfirmResetPassword(false);
    setPasswordSuccessEmail(null);
    setShowYearForm(false);
    setEditingYearId(null);
    setConfirmDeleteYearId(null);
    fetchYearsAndMeta();
  }, [institution?.id, fetchYearsAndMeta]);

  const openAddYearForm = () => {
    const currentYrNum = new Date().getFullYear();
    setEditingYearId(null);
    setYearName(String(currentYrNum));
    setStartDate(`${currentYrNum}-01-01`);
    setEndDate(`${currentYrNum}-12-31`);
    setHijriStartDate('');
    setHijriEndDate('');
    setSetYearActive(academicYears.length === 0);
    setShowYearForm(true);
    setTimeout(() => yearFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  };

  const openEditYearForm = (yr: AcademicYear) => {
    setEditingYearId(yr.id);
    setYearName(yr.year_name || '');
    setStartDate((yr.start_date || '').slice(0, 10));
    setEndDate((yr.end_date || '').slice(0, 10));
    setHijriStartDate((yr.hijri_start_date || '').slice(0, 10));
    setHijriEndDate((yr.hijri_end_date || '').slice(0, 10));
    setSetYearActive(yr.status === 'active');
    setShowYearForm(true);
    setTimeout(() => yearFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  };

  const handleSaveYear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSupport || savingYearLockRef.current) return;
    const trimmedName = yearName.trim();
    if (!trimmedName || !startDate || !endDate) {
      setBanner({ type: 'error', message: 'শিক্ষাবর্ষের নাম, শুরুর তারিখ ও শেষের তারিখ দিন' });
      return;
    }
    if (startDate > endDate) {
      setBanner({ type: 'error', message: 'শুরুর তারিখ শেষের তারিখের চেয়ে বড় হতে পারবে না' });
      return;
    }
    const normalizedName = normalizeAcademicYearName(trimmedName);
    const hasDuplicate = academicYears.some(
      (y) => y.id !== editingYearId && normalizeAcademicYearName(y.year_name) === normalizedName
    );
    if (hasDuplicate) {
      setBanner({
        type: 'error',
        message: `এই নামে (${trimmedName}) ইতিমধ্যে একটি শিক্ষাবর্ষ তৈরি করা আছে! একই শিক্ষাবর্ষ দ্বিতীয়বার তৈরি করা যাবে না।`,
      });
      return;
    }
    savingYearLockRef.current = true;
    setSavingYear(true);
    setBanner(null);
    try {
      const res = await callAdminApi({
        action: 'upsert_institution_academic_year',
        institution_id: institution.id,
        year_id: editingYearId || undefined,
        year_name: trimmedName,
        start_date: startDate,
        end_date: endDate,
        hijri_start_date: hijriStartDate.trim() || null,
        hijri_end_date: hijriEndDate.trim() || null,
        status: setYearActive ? 'active' : 'archived',
      });
      setShowYearForm(false);
      setEditingYearId(null);
      if (res.year?.id && setYearActive) {
        setTargetYearId(res.year.id);
      }
      setBanner({
        type: 'success',
        message: editingYearId ? 'শিক্ষাবর্ষ সফলভাবে আপডেট হয়েছে।' : 'নতুন শিক্ষাবর্ষ সফলভাবে যোগ হয়েছে।',
      });
      await fetchYearsAndMeta();
      onDataChanged?.();
    } catch (err: any) {
      setBanner({ type: 'error', message: err.message || 'শিক্ষাবর্ষ সংরক্ষণ করা যায়নি' });
    } finally {
      savingYearLockRef.current = false;
      setSavingYear(false);
    }
  };

  const handleActivateYear = async (yr: AcademicYear) => {
    if (!canEditSupport) return;
    setActivatingYearId(yr.id);
    setBanner(null);
    try {
      await callAdminApi({
        action: 'upsert_institution_academic_year',
        institution_id: institution.id,
        year_id: yr.id,
        year_name: yr.year_name,
        start_date: (yr.start_date || '').slice(0, 10),
        end_date: (yr.end_date || '').slice(0, 10),
        hijri_start_date: yr.hijri_start_date || null,
        hijri_end_date: yr.hijri_end_date || null,
        status: 'active',
      });
      setTargetYearId(yr.id);
      setBanner({
        type: 'success',
        message: `"${yr.year_name}" শিক্ষাবর্ষটি এখন সক্রিয় করা হয়েছে।`,
      });
      await fetchYearsAndMeta();
      onDataChanged?.();
    } catch (err: any) {
      setBanner({ type: 'error', message: err.message || 'শিক্ষাবর্ষ সক্রিয় করতে সমস্যা হয়েছে' });
    } finally {
      setActivatingYearId(null);
    }
  };

  const handleDeleteYear = async (yr: AcademicYear) => {
    if (!canEditSupport || deletingYearLockRef.current) return;
    deletingYearLockRef.current = true;
    setDeletingYearId(yr.id);
    setBanner(null);
    try {
      const res = await callAdminApi({
        action: 'delete_institution_academic_year',
        institution_id: institution.id,
        year_id: yr.id,
      });
      setConfirmDeleteYearId(null);
      const reassigned = Number(res.reassigned_students_count || 0);
      const fallbackName = res.fallback_year_name ? `"${res.fallback_year_name}"` : null;
      setBanner({
        type: 'success',
        message:
          reassigned > 0
            ? `"${yr.year_name}" শিক্ষাবর্ষটি নিরাপদে ডিলিট করা হয়েছে। ${reassigned.toLocaleString('bn-BD')} জন শিক্ষার্থী ও তাদের হিসাব/উপস্থিতির তথ্য ডিলিট না হয়ে ${fallbackName ? `${fallbackName} শিক্ষাবর্ষে স্থানান্তরিত` : 'অরক্ষিত ছাড়াই সংরক্ষিত'} হয়েছে।`
            : `"${yr.year_name}" শিক্ষাবর্ষটি সফলভাবে ডিলিট করা হয়েছে।${fallbackName ? ` সক্রিয় শিক্ষাবর্ষ: ${fallbackName}।` : ''}`,
      });
      await fetchYearsAndMeta();
      onDataChanged?.();
    } catch (err: any) {
      setBanner({ type: 'error', message: err.message || 'শিক্ষাবর্ষ ডিলিট করা যায়নি' });
    } finally {
      deletingYearLockRef.current = false;
      setDeletingYearId(null);
    }
  };

  // Excel Parsing & Validation
  const existingClassNamesLower = useMemo(
    () => new Set(existingClasses.map((c) => c.class_name.trim().toLowerCase())),
    [existingClasses]
  );

  const newClassesToCreate = useMemo(() => {
    if (!parsedExcel) return [];
    return parsedExcel.uniqueClasses.filter(
      (cls) => !existingClassNamesLower.has(cls.trim().toLowerCase())
    );
  }, [parsedExcel, existingClassNamesLower]);

  const handleFileSelected = async (file: File) => {
    setBanner(null);
    setImportResult(null);
    setShowSkippedDetails(false);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseStudentExcelBuffer(buffer);
      setParsedExcel(parsed);
      setSelectedFileName(file.name);
    } catch (err: any) {
      setParsedExcel(null);
      setSelectedFileName('');
      setBanner({ type: 'error', message: err.message || 'এক্সেল ফাইলটি পড়া যায়নি' });
    }
  };

  const handleConfirmImport = async () => {
    if (!canEditSupport || !parsedExcel || parsedExcel.validRows.length === 0) return;
    setImportingExcel(true);
    setImportProgress(5);
    setBanner(null);
    setImportResult(null);

    try {
      const allValid = parsedExcel.validRows;
      const chunkSize = 350;
      let totalInserted = 0;
      let totalCreatedClasses = 0;
      const combinedSkipped: Array<{ row: number; name: string; class: string; reason: string }> =
        parsedExcel.invalidRows.map((r) => ({
          row: r.rowNumber,
          name: r.studentName || 'অজানা',
          class: r.className || 'অজানা',
          reason: r.warnings.join(', '),
        }));

      for (let i = 0; i < allValid.length; i += chunkSize) {
        const chunk = allValid.slice(i, i + chunkSize);
        const res = await callAdminApi({
          action: 'admin_excel_import_students',
          institution_id: institution.id,
          academic_year_id: targetYearId || null,
          skip_duplicates: skipDuplicates,
          rows: chunk,
        });
        totalInserted += Number(res.insertedCount || 0);
        totalCreatedClasses += Number(res.createdClassesCount || 0);
        if (Array.isArray(res.skippedRows) && res.skippedRows.length > 0) {
          combinedSkipped.push(...res.skippedRows);
        }
        setImportProgress(Math.min(98, Math.round(((i + chunk.length) / allValid.length) * 100)));
      }

      setImportProgress(100);
      setImportResult({
        insertedCount: totalInserted,
        createdClassesCount: totalCreatedClasses,
        skippedCount: combinedSkipped.length,
        skippedRows: combinedSkipped,
      });

      setBanner({
        type: 'success',
        message: `${totalInserted} জন শিক্ষার্থী সফলভাবে আপলোড হয়েছে${totalCreatedClasses > 0 ? `, ${totalCreatedClasses} টি নতুন শ্রেণি তৈরি হয়েছে` : ''}${combinedSkipped.length > 0 ? ` (${combinedSkipped.length} টি বাদ পড়েছে)` : ''}।`,
      });
      setParsedExcel(null);
      setSelectedFileName('');
      if (fileInputRef.current) fileInputRef.current.value = '';

      await fetchYearsAndMeta();
      onDataChanged?.();
    } catch (err: any) {
      setBanner({ type: 'error', message: err.message || 'শিক্ষার্থী আপলোড ব্যর্থ হয়েছে' });
    } finally {
      setImportingExcel(false);
    }
  };

  const handleExportStudentsExcel = async () => {
    setExportingExcel(true);
    setBanner(null);
    try {
      const yearScope = exportYearScope === 'selected' && targetYearId ? targetYearId : 'all';
      const activeTarget = academicYears.find((y) => y.id === yearScope);
      const res = await callAdminApi({
        action: 'admin_export_institution_students',
        institution_id: institution.id,
        academic_year_id: yearScope,
        include_unassigned: activeTarget?.status === 'active',
      });
      const rows = Array.isArray(res.rows) ? res.rows : [];
      if (rows.length === 0) {
        setBanner({ type: 'error', message: 'ডাউনলোডের জন্য কোনো শিক্ষার্থী পাওয়া যায়নি' });
        return;
      }
      await exportStudentRowsToExcel(
        rows,
        res.institution_name || institution.name,
        activeTarget?.year_name
      );
      setBanner({
        type: 'success',
        message: `${rows.length} জন শিক্ষার্থীর Excel ফাইল ডাউনলোড হয়েছে।`,
      });
    } catch (err: any) {
      setBanner({ type: 'error', message: err.message || 'Excel ডাউনলোড ব্যর্থ হয়েছে' });
    } finally {
      setExportingExcel(false);
    }
  };

  // Duplicate Scan & Cleanup
  const handleScanDuplicates = async () => {
    setScanningDuplicates(true);
    setBanner(null);
    setConfirmDeleteDups(false);
    try {
      const res = await callAdminApi({
        action: 'admin_cleanup_duplicate_students',
        institution_id: institution.id,
        academic_year_id: dupYearFilter,
        mode: 'preview',
      });
      const groups: DuplicateGroup[] = res.groups || [];
      setDupGroups(groups);
      setSelectedDupIds(new Set(res.safe_to_delete_ids || []));
      if (groups.length === 0) {
        setBanner({ type: 'success', message: 'কোনো ডুপ্লিকেট শিক্ষার্থী পাওয়া যায়নি।' });
      }
    } catch (err: any) {
      setBanner({ type: 'error', message: err.message || 'ডুপ্লিকেট স্ক্যান করা যায়নি' });
    } finally {
      setScanningDuplicates(false);
    }
  };

  const toggleDupCheckbox = (studentId: string) => {
    setSelectedDupIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const handleDeleteSelectedDuplicates = async () => {
    if (!canEditSupport || selectedDupIds.size === 0) return;
    setDeletingDuplicates(true);
    setBanner(null);
    try {
      const res = await callAdminApi({
        action: 'admin_cleanup_duplicate_students',
        institution_id: institution.id,
        mode: 'delete',
        student_ids: Array.from(selectedDupIds),
      });
      setConfirmDeleteDups(false);
      setBanner({
        type: 'success',
        message: `${res.deletedCount || 0} টি ডুপ্লিকেট শিক্ষার্থী রেকর্ড মুছে ফেলা হয়েছে।`,
      });
      setDupGroups(null);
      setSelectedDupIds(new Set());
      await fetchYearsAndMeta();
      onDataChanged?.();
    } catch (err: any) {
      setBanner({ type: 'error', message: err.message || 'ডুপ্লিকেট শিক্ষার্থী মুছতে সমস্যা হয়েছে' });
    } finally {
      setDeletingDuplicates(false);
    }
  };

  // Password Reset
  const handleConfirmResetPassword = async () => {
    if (!canResetPassword) return;
    const trimmed = newPassword.trim();
    if (trimmed.length < 6) {
      setBanner({ type: 'error', message: 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে' });
      return;
    }
    setResettingPassword(true);
    setBanner(null);
    setPasswordSuccessEmail(null);
    try {
      const res = await callAdminApi({
        action: 'reset_institution_password',
        institution_id: institution.id,
        new_password: trimmed,
      });
      const updatedPin = typeof res.user_pin === 'string' && res.user_pin.trim() ? res.user_pin.trim() : trimmed;
      const updatedEmail = res.email || institution.email || '';
      setNewPassword('');
      setConfirmResetPassword(false);
      setPasswordSuccessEmail(updatedEmail);
      onPasswordReset?.(updatedPin, updatedEmail);
      setBanner({
        type: 'success',
        message: `প্রতিষ্ঠানের এডমিন পাসওয়ার্ড সফলভাবে রিসেট হয়েছে${updatedEmail ? ` (${updatedEmail})` : ''}।`,
      });
    } catch (err: any) {
      setBanner({ type: 'error', message: err.message || 'পাসওয়ার্ড রিসেট করা যায়নি' });
    } finally {
      setResettingPassword(false);
    }
  };

  const cardSurface = isDark
    ? 'bg-slate-800/40 border-slate-700/60'
    : 'bg-slate-50/70 border-slate-200/80';
  const innerCardSurface = isDark
    ? 'bg-slate-900/80 border-slate-700/70'
    : 'bg-white border-slate-200/80 shadow-sm';
  const inputSurface = isDark
    ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500'
    : 'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400';

  return (
    <div className="space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300 font-noto min-w-0">
      {/* Top Summary Strip */}
      <div className={`p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border ${cardSurface} flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 min-w-0`}>
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-black uppercase tracking-normal sm:tracking-wider text-blue-500 flex items-center gap-1.5">
              <Sparkles size={15} className="shrink-0" /> প্রতিষ্ঠান সেটআপ ও সাপোর্ট টুলকিট
            </span>
            {instituteCode && (
              <span className={`px-2.5 py-0.5 rounded-lg text-[10px] font-black font-mono ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-white text-slate-600 border border-slate-200'}`}>
                Code: {instituteCode}
              </span>
            )}
          </div>
          <p className={`text-xs font-bold leading-snug ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {lang === 'bn'
              ? `কাস্টমারের অ্যাকাউন্টে লগইন ছাড়াই শিক্ষাবর্ষ সেটআপ, Excel দিয়ে শিক্ষার্থী আপলোড/এক্সপোর্ট, ডুপ্লিকেট পরিষ্কার এবং পাসওয়ার্ড রিসেট করুন।`
              : `Manage academic years, import/export students via Excel, clean duplicates, and reset passwords directly.`}
          </p>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 flex-wrap">
          <div className={`px-3 sm:px-3.5 py-2 rounded-xl border text-xs font-black flex items-center gap-1.5 sm:gap-2 ${innerCardSurface}`}>
            <Users size={14} className="text-blue-500 shrink-0" />
            <span>মোট: {totalStudentsCount.toLocaleString('bn-BD')}</span>
            <span className="text-slate-400">/</span>
            <span className={studentLimit > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600'}>
              {studentLimit > 0 ? `${studentLimit.toLocaleString('bn-BD')} লিমিট` : 'আনলিমিটেড'}
            </span>
          </div>
          <button
            type="button"
            onClick={fetchYearsAndMeta}
            disabled={loadingYears}
            className={`px-3 sm:px-3.5 py-2 rounded-xl border text-xs font-black flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer ${innerCardSurface}`}
          >
            <RefreshCw size={14} className={loadingYears ? 'animate-spin' : ''} />
            <span>রিফ্রেশ</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border flex items-start justify-between gap-3 animate-in fade-in duration-200 ${
            banner.type === 'success'
              ? isDark
                ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : isDark
                ? 'bg-rose-950/40 border-rose-800 text-rose-300'
                : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {banner.type === 'success' ? (
              <CheckCircle2 size={18} className="shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            )}
            <p className="text-xs font-black leading-relaxed break-words">{banner.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded-lg hover:bg-black/10 transition-colors cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* SECTION 1: Academic Years Manager */}
      <div className={`p-3.5 sm:p-5 md:p-7 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-5 ${cardSurface}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl sm:rounded-2xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Calendar size={19} />
            </div>
            <div className="min-w-0">
              <h4 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                ১. শিক্ষাবর্ষ ম্যানেজার (Academic Years)
              </h4>
              <p className="text-[11px] font-bold text-slate-400 leading-snug">
                প্রতিষ্ঠানের শিক্ষাবর্ষ তৈরি, সম্পাদনা এবং সক্রিয় শিক্ষাবর্ষ নির্বাচন করুন
              </p>
            </div>
          </div>

          {canEditSupport && (
            <button
              type="button"
              onClick={openAddYearForm}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 shadow-md shadow-blue-600/20 active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <Plus size={16} />
              <span>নতুন শিক্ষাবর্ষ যোগ করুন</span>
            </button>
          )}
        </div>

        {/* Add / Edit Year Inline Form */}
        {showYearForm && (
          <form
            ref={yearFormRef as any}
            onSubmit={handleSaveYear}
            className={`p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border space-y-4 ${innerCardSurface} animate-in fade-in duration-200`}
          >
            <div className="flex items-center justify-between">
              <h5 className={`text-sm font-black ${isDark ? 'text-white' : 'text-slate-800'}`}>
                {editingYearId ? 'শিক্ষাবর্ষ সম্পাদনা করুন' : 'নতুন শিক্ষাবর্ষ যোগ করুন'}
              </h5>
              <button
                type="button"
                onClick={() => {
                  setShowYearForm(false);
                  setEditingYearId(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
                  শিক্ষাবর্ষের নাম *
                </label>
                <input
                  type="text"
                  required
                  value={yearName}
                  onChange={(e) => setYearName(e.target.value)}
                  placeholder="যেমন: ২০২৬ বা 2026-2027"
                  className={`w-full h-11 sm:h-12 rounded-xl border px-3.5 sm:px-4 text-sm font-black outline-none focus:border-blue-500 ${inputSurface}`}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
                  শুরুর তারিখ *
                </label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className={`w-full h-11 sm:h-12 rounded-xl border px-3.5 sm:px-4 text-sm font-black outline-none focus:border-blue-500 ${inputSurface}`}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
                  শেষের তারিখ *
                </label>
                <input
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className={`w-full h-11 sm:h-12 rounded-xl border px-3.5 sm:px-4 text-sm font-black outline-none focus:border-blue-500 ${inputSurface}`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
                  হিজরি শুরুর তারিখ (ঐচ্ছিক)
                </label>
                <input
                  type="text"
                  value={hijriStartDate}
                  onChange={(e) => setHijriStartDate(e.target.value)}
                  placeholder="যেমন: 1447-01-01"
                  className={`w-full h-11 rounded-xl border px-4 text-xs font-bold outline-none focus:border-blue-500 ${inputSurface}`}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
                  হিজরি শেষের তারিখ (ঐচ্ছিক)
                </label>
                <input
                  type="text"
                  value={hijriEndDate}
                  onChange={(e) => setHijriEndDate(e.target.value)}
                  placeholder="যেমন: 1447-12-29"
                  className={`w-full h-11 rounded-xl border px-4 text-xs font-bold outline-none focus:border-blue-500 ${inputSurface}`}
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={setYearActive}
                onChange={(e) => setSetYearActive(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
              />
              <span className={`text-xs font-black ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                এটিকে সক্রিয় শিক্ষাবর্ষ হিসেবে সেট করুন (Active & Sync config)
              </span>
            </label>

            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="submit"
                disabled={savingYear}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {savingYear ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                <span>{editingYearId ? 'আপডেট করুন' : 'সংরক্ষণ করুন'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowYearForm(false);
                  setEditingYearId(null);
                }}
                className={`px-4 py-2.5 rounded-xl text-xs font-black border cursor-pointer ${inputSurface}`}
              >
                বাতিল
              </button>
            </div>
          </form>
        )}

        {/* Academic Years List */}
        {loadingYears ? (
          <div className="flex items-center justify-center py-8 gap-2 text-slate-400 text-xs font-bold">
            <Loader2 size={18} className="animate-spin text-blue-500" />
            <span>শিক্ষাবর্ষ লোড হচ্ছে...</span>
          </div>
        ) : academicYears.length === 0 ? (
          <div className={`p-6 rounded-3xl border border-dashed text-center space-y-2 ${isDark ? 'border-slate-700 bg-slate-900/40' : 'border-amber-200 bg-amber-50/50'}`}>
            <p className="text-xs font-black text-amber-600 dark:text-amber-400">
              এই প্রতিষ্ঠানে এখনো কোনো শিক্ষাবর্ষ তৈরি করা হয়নি।
            </p>
            <p className="text-[11px] font-bold text-slate-400">
              নতুন শিক্ষাবর্ষ তৈরি করলে শিক্ষার্থী ও পরীক্ষার ডাটা সুন্দরভাবে বছরভিত্তিক সংরক্ষিত থাকবে।
              {unassignedCount > 0 ? ` (বর্তমানে শিক্ষাবর্ষবিহীন ${unassignedCount} জন শিক্ষার্থী রয়েছে)` : ''}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {academicYears.map((yr) => {
                const isActiveYr = yr.status === 'active' || yr.id === activeYearIdConfig;
                const yrStudents = countsByYear[yr.id] || 0;
                return (
                  <div
                    key={yr.id}
                    className={`p-4 rounded-2xl border flex flex-col justify-between gap-3 transition-all ${
                      isActiveYr
                        ? isDark
                          ? 'bg-gradient-to-br from-emerald-700 to-green-800 border-emerald-500/70 text-white shadow-md shadow-emerald-950/40 ring-2 ring-emerald-400/20'
                          : 'bg-gradient-to-br from-emerald-600 to-green-600 border-emerald-500 text-white shadow-md shadow-emerald-600/20 ring-2 ring-emerald-500/20'
                        : innerCardSurface
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h5 className={`text-sm font-black truncate ${
                            isActiveYr
                              ? 'text-white'
                              : (isDark ? 'text-white' : 'text-slate-900')
                          }`}>
                            {yr.year_name}
                          </h5>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black inline-flex items-center gap-1 ${
                              yr.status === 'active'
                                ? 'bg-white text-emerald-700 shadow-xs'
                                : isActiveYr
                                  ? 'bg-white/20 text-white border border-white/25'
                                  : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {yr.status === 'active' ? <CheckCircle2 size={11} /> : <Archive size={11} />}
                            {yr.status === 'active' ? 'সক্রিয় (Active)' : 'আর্কাইভ (Archived)'}
                          </span>
                        </div>
                        <p className={`text-[11px] font-bold mt-1 ${
                          isActiveYr
                            ? 'text-emerald-100'
                            : 'text-slate-400'
                        }`}>
                          {(yr.start_date || '').slice(0, 10)} → {(yr.end_date || '').slice(0, 10)}
                        </p>
                      </div>
                      <span className={`px-2.5 py-1 rounded-xl text-[11px] font-black shrink-0 ${
                        isActiveYr
                          ? 'bg-white/15 text-white border border-white/25 backdrop-blur-sm'
                          : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                      }`}>
                        {yrStudents.toLocaleString('bn-BD')} শিক্ষার্থী
                      </span>
                    </div>

                    {canEditSupport && (
                      <div className={`space-y-2.5 pt-2 border-t ${
                        isActiveYr ? 'border-white/20' : 'border-slate-200/50 dark:border-slate-800'
                      }`}>
                        <div className="flex flex-wrap items-center gap-2">
                          {yr.status !== 'active' && (
                            <button
                              type="button"
                              disabled={activatingYearId === yr.id || deletingYearId === yr.id}
                              onClick={() => handleActivateYear(yr)}
                              className="flex-1 min-h-[38px] py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {activatingYearId === yr.id ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : (
                                <CheckCircle2 size={12} />
                              )}
                              <span>সক্রিয় করুন</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={deletingYearId === yr.id}
                            onClick={() => openEditYearForm(yr)}
                            className={`min-h-[38px] py-2 px-3 rounded-xl border text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                              yr.status === 'active' ? 'flex-1' : ''
                            } ${
                              isActiveYr
                                ? 'bg-white/15 hover:bg-white/25 text-white border-white/30 backdrop-blur-sm'
                                : inputSurface
                            }`}
                          >
                            <Edit2 size={12} />
                            <span>সম্পাদনা</span>
                          </button>
                          <button
                            type="button"
                            disabled={deletingYearId === yr.id}
                            onClick={() =>
                              setConfirmDeleteYearId((prev) => (prev === yr.id ? null : yr.id))
                            }
                            className={`min-h-[38px] py-2 px-3 rounded-xl border text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
                              isActiveYr
                                ? 'bg-rose-500/90 hover:bg-rose-600 border-rose-400/50 text-white shadow-sm'
                                : isDark
                                  ? 'bg-rose-950/30 border-rose-800/60 text-rose-300 hover:bg-rose-900/40'
                                  : 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
                            }`}
                            title="নিরাপদে শিক্ষাবর্ষ ডিলিট করুন"
                          >
                            <Trash2 size={12} />
                            <span>ডিলিট</span>
                          </button>
                        </div>

                        {confirmDeleteYearId === yr.id && (() => {
                          const linked = linkedCountsByYear[yr.id];
                          const extraInfo = linked
                            ? ` (ফি রেকর্ড: ${linked.fees.toLocaleString('bn-BD')}, পরীক্ষা: ${linked.exams.toLocaleString('bn-BD')}, ফি সেটিং: ${linked.fee_structures.toLocaleString('bn-BD')})`
                            : '';
                          return (
                            <div
                              className={`p-3 rounded-2xl border space-y-2.5 animate-in fade-in duration-150 ${
                                isActiveYr
                                  ? isDark
                                    ? 'bg-slate-900/95 border-rose-500/50 text-rose-200'
                                    : 'bg-white border-rose-200 text-rose-800 shadow-sm'
                                  : isDark
                                    ? 'bg-rose-950/40 border-rose-800/70 text-rose-200'
                                    : 'bg-rose-50 border-rose-200 text-rose-800'
                              }`}
                            >
                              <div className="flex items-start gap-2">
                                <AlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-500" />
                                <p className="text-[11px] font-bold leading-relaxed">
                                  <strong>&ldquo;{yr.year_name}&rdquo;</strong> শিক্ষাবর্ষটি ডিলিট করতে চান?
                                  এই বর্ষে <strong>{yrStudents.toLocaleString('bn-BD')} জন</strong> শিক্ষার্থী রয়েছে{extraInfo}।
                                  কোনো শিক্ষার্থী, ফি, লেজার বা হাজিরার তথ্য ডিলিট হবে না—সেগুলো নিরাপদে অবশিষ্ট সক্রিয় শিক্ষাবর্ষে (যদি থাকে) স্থানান্তরিত হবে।
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={deletingYearId === yr.id}
                                  onClick={() => handleDeleteYear(yr)}
                                  className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  {deletingYearId === yr.id ? (
                                    <Loader2 size={12} className="animate-spin" />
                                  ) : (
                                    <Trash2 size={12} />
                                  )}
                                  <span>হ্যাঁ, শিক্ষাবর্ষ ডিলিট করুন</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingYearId === yr.id}
                                  onClick={() => setConfirmDeleteYearId(null)}
                                  className={`px-3 py-2 rounded-xl border text-[11px] font-black cursor-pointer disabled:opacity-50 ${inputSurface}`}
                                >
                                  বাতিল
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {unassignedCount > 0 && (
              <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400 px-1">
                নোট: শিক্ষাবর্ষ সেট করা নেই এমন {unassignedCount.toLocaleString('bn-BD')} জন শিক্ষার্থী রয়েছে।
              </p>
            )}
          </div>
        )}
      </div>

      {/* SECTION 2: Smart Excel Student Upload & Export */}
      <div className={`p-3.5 sm:p-5 md:p-7 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-5 ${cardSurface}`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl sm:rounded-2xl bg-emerald-600/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <FileSpreadsheet size={19} />
            </div>
            <div className="min-w-0">
              <h4 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                ২. স্মার্ট Excel শিক্ষার্থী আপলোড ও এক্সপোর্ট
              </h4>
              <p className="text-[11px] font-bold text-slate-400 leading-snug">
                বাংলা/ইংরেজি হেডার স্বয়ংক্রিয়ভাবে চিনে শ্রেণি তৈরি ও শিক্ষার্থী ইমপোর্ট করুন
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2">
            <button
              type="button"
              onClick={() => downloadSampleStudentExcel(institution.name)}
              className={`w-full sm:w-auto px-3.5 py-2.5 sm:py-2 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all ${innerCardSurface}`}
            >
              <Download size={14} className="text-blue-500 shrink-0" />
              <span>স্যাম্পল Excel ডাউনলোড</span>
            </button>
            <button
              type="button"
              onClick={handleExportStudentsExcel}
              disabled={exportingExcel}
              className="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all disabled:opacity-50"
            >
              {exportingExcel ? <Loader2 size={14} className="animate-spin shrink-0" /> : <Download size={14} className="shrink-0" />}
              <span>বর্তমান শিক্ষার্থীদের Excel ডাউনলোড</span>
            </button>
          </div>
        </div>

        {/* Target Academic Year Selector & Export Scope */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          <div className="space-y-1.5">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
              টার্গেট শিক্ষাবর্ষ (Target Academic Year)
            </label>
            <select
              value={targetYearId}
              onChange={(e) => setTargetYearId(e.target.value)}
              className={`w-full h-11 sm:h-12 rounded-xl border px-3.5 sm:px-4 text-xs font-black outline-none focus:border-blue-500 ${inputSurface}`}
            >
              {academicYears.length === 0 ? (
                <option value="">কোনো শিক্ষাবর্ষ নেই (বছর ছাড়াই ইমপোর্ট হবে)</option>
              ) : (
                <>
                  {academicYears.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.year_name} {y.status === 'active' ? '(সক্রিয়)' : '(আর্কাইভ)'}
                    </option>
                  ))}
                  <option value="">শিক্ষাবর্ষ ছাড়া (Unassigned)</option>
                </>
              )}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
              এক্সেল এক্সপোর্ট পরিসর
            </label>
            <select
              value={exportYearScope}
              onChange={(e) => setExportYearScope(e.target.value)}
              className={`w-full h-11 sm:h-12 rounded-xl border px-3.5 sm:px-4 text-xs font-black outline-none focus:border-blue-500 ${inputSurface}`}
            >
              <option value="selected">নির্বাচিত শিক্ষাবর্ষের শিক্ষার্থী</option>
              <option value="all">সকল শিক্ষাবর্ষের সব শিক্ষার্থী</option>
            </select>
          </div>
        </div>

        {academicYears.length === 0 && (
          <div className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${isDark ? 'bg-amber-950/30 border-amber-800/60 text-amber-300' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
            <span className="text-xs font-bold">
              সতর্কতা: এখনো কোনো শিক্ষাবর্ষ তৈরি করা হয়নি। চাইলে আগে একটি শিক্ষাবর্ষ তৈরি করে নিতে পারেন।
            </span>
            {canEditSupport && (
              <button
                type="button"
                onClick={openAddYearForm}
                className="px-3 py-2 sm:py-1.5 rounded-xl bg-amber-600 text-white text-[11px] font-black shrink-0 cursor-pointer w-full sm:w-auto"
              >
                + শিক্ষাবর্ষ যোগ করুন
              </button>
            )}
          </div>
        )}

        {/* File Dropzone */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFileSelected(file);
          }}
        />

        {canEditSupport ? (
          <div
            onClick={() => {
              if (!importingExcel) fileInputRef.current?.click();
            }}
            className={`p-4 sm:p-6 rounded-2xl sm:rounded-3xl border-2 border-dashed flex flex-col items-center justify-center gap-2 sm:gap-2.5 text-center transition-all cursor-pointer ${
              isDark
                ? 'border-slate-600 bg-slate-900/50 hover:border-blue-500 text-slate-300'
                : 'border-blue-200 bg-blue-50/40 hover:border-blue-400 text-blue-700'
            } ${importingExcel ? 'opacity-60 cursor-wait' : ''}`}
          >
            {importingExcel ? (
              <>
                <Loader2 size={28} className="animate-spin text-blue-500" />
                <p className="text-sm font-black">আপলোড হচ্ছে... ({importProgress}%)</p>
              </>
            ) : (
              <>
                <Upload size={26} className="text-blue-500 sm:w-7 sm:h-7" />
                <p className="text-xs sm:text-sm font-black break-words">
                  {selectedFileName
                    ? `নির্বাচিত ফাইল: ${selectedFileName} (পরিবর্তন করতে ক্লিক করুন)`
                    : 'Excel (.xlsx, .xls) অথবা CSV ফাইল নির্বাচন করুন'}
                </p>
                <p className="text-[11px] font-bold text-slate-400 leading-snug">
                  আবশ্যিক কলাম: Class / শ্রেণি, Student Name / শিক্ষার্থীর নাম, Phone 1 / মোবাইল (ঐচ্ছিক: Roll, Guardian Name, Phone 2, Section, Address, DOB, Biometric ID)
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="p-4 rounded-2xl border border-amber-300/60 bg-amber-50/40 text-xs font-bold text-amber-700">
            রিড-অনলি মোড: শিক্ষার্থী আপলোড করার অনুমতি নেই।
          </div>
        )}

        {/* Pre-Import Preview & Validation Table */}
        {parsedExcel && (
          <div className={`p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border space-y-4 ${innerCardSurface} animate-in fade-in duration-200 min-w-0`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h5 className={`text-sm font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  প্রি-ইমপোর্ট প্রিভিউ ও ভ্যালিডেশন ({parsedExcel.rows.length} টি সারি)
                </h5>
                <p className="text-[11px] font-bold text-slate-400">
                  আপলোড নিশ্চিত করার আগে তথ্যগুলো যাচাই করে নিন
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setParsedExcel(null);
                  setSelectedFileName('');
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="text-xs font-black text-slate-400 hover:text-rose-500 flex items-center gap-1 cursor-pointer self-start sm:self-auto"
              >
                <X size={14} /> ফাইল বাতিল করুন
              </button>
            </div>

            {/* Summary Metric Boxes */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className={`p-3 rounded-2xl border ${cardSurface}`}>
                <p className="text-[10px] font-black text-slate-400 uppercase">মোট সারি</p>
                <p className={`text-lg font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  {parsedExcel.rows.length}
                </p>
              </div>
              <div className="p-3 rounded-2xl border border-emerald-200/70 dark:border-emerald-800/50 bg-emerald-500/10">
                <p className="text-[10px] font-black text-emerald-600 uppercase">সঠিক / প্রস্তুত</p>
                <p className="text-lg font-black text-emerald-600 dark:text-emerald-400">
                  {parsedExcel.validRows.length}
                </p>
              </div>
              <div className="p-3 rounded-2xl border border-amber-200/70 dark:border-amber-800/50 bg-amber-500/10">
                <p className="text-[10px] font-black text-amber-600 uppercase">ত্রুটি / বাদ পড়বে</p>
                <p className="text-lg font-black text-amber-600 dark:text-amber-400">
                  {parsedExcel.invalidRows.length}
                </p>
              </div>
              <div className="p-3 rounded-2xl border border-blue-200/70 dark:border-blue-800/50 bg-blue-500/10">
                <p className="text-[10px] font-black text-blue-600 uppercase">নতুন শ্রেণি তৈরি হবে</p>
                <p className="text-lg font-black text-blue-600 dark:text-blue-400">
                  {newClassesToCreate.length} টি
                </p>
              </div>
            </div>

            {newClassesToCreate.length > 0 && (
              <div className={`p-3.5 rounded-2xl border text-xs font-bold ${isDark ? 'bg-blue-950/30 border-blue-800/60 text-blue-300' : 'bg-blue-50 border-blue-200 text-blue-800'}`}>
                <span className="font-black">স্বয়ংক্রিয়ভাবে তৈরি হবে এমন নতুন শ্রেণিসমূহ: </span>
                <span>{newClassesToCreate.join(', ')}</span>
              </div>
            )}

            {parsedExcel.duplicateInFileCount > 0 && (
              <div className={`p-3.5 rounded-2xl border text-xs font-bold ${isDark ? 'bg-amber-950/30 border-amber-800/60 text-amber-300' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
                এই এক্সেল ফাইলের ভেতরেই {parsedExcel.duplicateInFileCount} টি সম্ভাব্য ডুপ্লিকেট সারি রয়েছে।
              </div>
            )}

            {/* Preview Table */}
            <div className="overflow-x-auto max-h-72 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700">
              <table className="w-full text-left border-collapse text-xs min-w-[640px]">
                <thead className={`sticky top-0 z-10 ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
                  <tr>
                    <th className="py-2.5 px-3 font-black">রো</th>
                    <th className="py-2.5 px-3 font-black">শ্রেণি</th>
                    <th className="py-2.5 px-3 font-black">রোল</th>
                    <th className="py-2.5 px-3 font-black">শিক্ষার্থীর নাম</th>
                    <th className="py-2.5 px-3 font-black">অভিভাবক</th>
                    <th className="py-2.5 px-3 font-black">মোবাইল</th>
                    <th className="py-2.5 px-3 font-black">অবস্থা</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {parsedExcel.rows.slice(0, 100).map((row) => {
                    const isNewClass =
                      row.className && !existingClassNamesLower.has(row.className.trim().toLowerCase());
                    return (
                      <tr
                        key={row.rowNumber}
                        className={!row.isValid ? 'bg-rose-500/5' : row.isDuplicateInFile ? 'bg-amber-500/5' : ''}
                      >
                        <td className="py-2 px-3 font-mono text-slate-400">#{row.rowNumber}</td>
                        <td className="py-2 px-3 font-bold">
                          <span>{row.className || '—'}</span>
                          {isNewClass && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-600 dark:text-blue-400 text-[9px] font-black">
                              নতুন
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono">{row.roll ?? '—'}</td>
                        <td className="py-2 px-3 font-bold">{row.studentName || '—'}</td>
                        <td className="py-2 px-3 text-slate-500">{row.guardianName || '—'}</td>
                        <td className="py-2 px-3 font-mono">{row.phone || '—'}</td>
                        <td className="py-2 px-3">
                          {row.isValid && !row.isDuplicateInFile ? (
                            <span className="text-emerald-600 font-black">প্রস্তুত</span>
                          ) : (
                            <span className={`font-black ${!row.isValid ? 'text-rose-500' : 'text-amber-600'}`}>
                              {row.warnings.join(', ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {parsedExcel.rows.length > 100 && (
                <div className="p-2.5 text-center text-[11px] font-bold text-slate-400 bg-slate-50 dark:bg-slate-800/50">
                  প্রিভিউতে প্রথম ১০০টি সারি দেখানো হচ্ছে (মোট {parsedExcel.rows.length} টি সারি আপলোড হবে)।
                </div>
              )}
            </div>

            {/* Duplicate Toggle & Confirm Button */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                />
                <span className={`text-xs font-black ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                  ডুপ্লিকেট শিক্ষার্থী স্কিপ করুন (একই ক্লাস+রোল বা নাম+মোবাইল)
                </span>
              </label>

              <button
                type="button"
                disabled={importingExcel || parsedExcel.validRows.length === 0}
                onClick={handleConfirmImport}
                className="w-full sm:w-auto px-5 sm:px-6 py-3 rounded-xl sm:rounded-2xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20 active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
              >
                {importingExcel ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>আপলোড হচ্ছে ({importProgress}%)</span>
                  </>
                ) : (
                  <>
                    <Upload size={15} />
                    <span>আপলোড নিশ্চিত করুন ({parsedExcel.validRows.length} জন)</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Post-Import Result Summary */}
        {importResult && (
          <div className={`p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border space-y-3 ${innerCardSurface}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-black text-emerald-600 dark:text-emerald-400 leading-snug">
                আপলোড সম্পন্ন: {importResult.insertedCount} জন যুক্ত হয়েছে • {importResult.createdClassesCount} টি শ্রেণি তৈরি হয়েছে • {importResult.skippedCount} টি বাদ পড়েছে
              </p>
              {importResult.skippedRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSkippedDetails((v) => !v)}
                  className="text-xs font-black text-amber-600 underline cursor-pointer"
                >
                  {showSkippedDetails ? 'বিস্তারিত লুকান' : 'বাদ পড়ার কারণ দেখুন'}
                </button>
              )}
            </div>

            {showSkippedDetails && importResult.skippedRows.length > 0 && (
              <div className="max-h-48 overflow-x-auto overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                <table className="w-full text-left border-collapse min-w-[440px]">
                  <thead className={isDark ? 'bg-slate-800' : 'bg-slate-100'}>
                    <tr>
                      <th className="py-2 px-3 font-black">রো</th>
                      <th className="py-2 px-3 font-black">নাম</th>
                      <th className="py-2 px-3 font-black">শ্রেণি</th>
                      <th className="py-2 px-3 font-black">কারণ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {importResult.skippedRows.map((sr, i) => (
                      <tr key={i}>
                        <td className="py-1.5 px-3 font-mono text-slate-400">#{sr.row}</td>
                        <td className="py-1.5 px-3 font-bold">{sr.name}</td>
                        <td className="py-1.5 px-3">{sr.class}</td>
                        <td className="py-1.5 px-3 text-amber-600 font-bold">{sr.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* SECTION 3: Quick Support Tools (Duplicate Cleanup & Admin Password Reset) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        {/* Card A: Duplicate Student Cleanup */}
        <div className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 min-w-0 ${cardSurface}`}>
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl sm:rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Trash2 size={18} />
            </div>
            <div className="min-w-0">
              <h4 className={`text-sm font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                ৩ক. ডুপ্লিকেট শিক্ষার্থী পরিষ্কার করুন
              </h4>
              <p className="text-[11px] font-bold text-slate-400 leading-snug">
                ভুলক্রমে একাধিকবার আপলোড হওয়া একই রোল বা নাম+নম্বরের শিক্ষার্থী খুঁজুন ও নিরাপদে মুছুন
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <select
              value={dupYearFilter}
              onChange={(e) => setDupYearFilter(e.target.value)}
              className={`flex-1 h-11 rounded-xl border px-3 text-xs font-black outline-none ${inputSurface}`}
            >
              <option value="all">সকল শিক্ষাবর্ষ</option>
              {academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.year_name}
                </option>
              ))}
              <option value="unassigned">শিক্ষাবর্ষবিহীন</option>
            </select>
            <button
              type="button"
              onClick={handleScanDuplicates}
              disabled={scanningDuplicates}
              className="px-4 h-11 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              {scanningDuplicates ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              <span>ডুপ্লিকেট খুঁজুন</span>
            </button>
          </div>

          {dupGroups && dupGroups.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs font-black">
                <span className="text-amber-600 dark:text-amber-400">
                  {dupGroups.length} টি ডুপ্লিকেট গ্রুপ পাওয়া গেছে
                </span>
                <span className="text-slate-400">
                  নির্বাচিত: {selectedDupIds.size} জন
                </span>
              </div>

              <div className="max-h-72 overflow-y-auto space-y-2.5 pr-1">
                {dupGroups.map((g) => (
                  <div key={g.key} className={`p-3 sm:p-3.5 rounded-xl sm:rounded-2xl border space-y-2 ${innerCardSurface}`}>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-black text-slate-400">
                      <span>{g.keep.class_name} • রোল: {g.keep.roll ?? '—'}</span>
                      <span className="text-amber-600">{g.reason}</span>
                    </div>

                    {/* Primary Record (Kept) */}
                    <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-black text-emerald-700 dark:text-emerald-300 truncate">
                          {g.keep.student_name} ({g.keep.guardian_phone || 'ফোন নেই'})
                        </p>
                        <p className="text-[10px] font-bold text-slate-500">
                          হাজিরা: {g.keep.linked_attendance} • ফি: {g.keep.linked_fees} • মার্কস: {g.keep.linked_marks}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-black shrink-0">
                        রাখা হবে
                      </span>
                    </div>

                    {/* Duplicate Candidates */}
                    {g.duplicates.map((d) => {
                      const hasLinkedData = d.linked_total > 0;
                      const isChecked = selectedDupIds.has(d.id);
                      return (
                        <label
                          key={d.id}
                          className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                            hasLinkedData
                              ? 'border-amber-300/60 bg-amber-500/5'
                              : isDark
                                ? 'border-slate-700 bg-slate-800/40'
                                : 'border-slate-200 bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              disabled={!canEditSupport}
                              checked={isChecked}
                              onChange={() => toggleDupCheckbox(d.id)}
                              className="w-4 h-4 rounded accent-rose-600 cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <p className={`font-bold truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                                {d.student_name} ({d.guardian_phone || 'ফোন নেই'})
                              </p>
                              <p className="text-[10px] font-bold text-slate-400 leading-snug">
                                {hasLinkedData
                                  ? `⚠️ ডাটা যুক্ত: হাজিরা ${d.linked_attendance}, ফি ${d.linked_fees}, মার্কস ${d.linked_marks}`
                                  : 'নিরাপদ: কোনো ফি বা হাজিরার রেকর্ড নেই'}
                              </p>
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>

              {canEditSupport && (
                <>
                  {!confirmDeleteDups ? (
                    <button
                      type="button"
                      disabled={selectedDupIds.size === 0}
                      onClick={() => setConfirmDeleteDups(true)}
                      className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 size={14} />
                      <span>নির্বাচিত {selectedDupIds.size} জন ডুপ্লিকেট মুছুন</span>
                    </button>
                  ) : (
                    <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-2.5">
                      <p className="text-xs font-black text-rose-600 dark:text-rose-300">
                        আপনি কি নিশ্চিতভাবে {selectedDupIds.size} জন ডুপ্লিকেট শিক্ষার্থী স্থায়ীভাবে মুছতে চান?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={deletingDuplicates}
                          onClick={handleDeleteSelectedDuplicates}
                          className="flex-1 py-2 rounded-xl bg-rose-600 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {deletingDuplicates ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                          <span>হ্যাঁ, মুছে ফেলুন</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteDups(false)}
                          className={`px-4 py-2 rounded-xl border text-xs font-black cursor-pointer ${inputSurface}`}
                        >
                          বাতিল
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Card B: Institution Admin Password Reset */}
        <div className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 min-w-0 ${cardSurface}`}>
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl sm:rounded-2xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <KeyRound size={18} />
            </div>
            <div className="min-w-0">
              <h4 className={`text-sm font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                ৩খ. প্রতিষ্ঠান এডমিনের পাসওয়ার্ড রিসেট
              </h4>
              <p className="text-[11px] font-bold text-slate-400 leading-snug">
                কাস্টমার পাসওয়ার্ড ভুলে গেলে এখান থেকেই নতুন পাসওয়ার্ড সেট করে দিন
              </p>
            </div>
          </div>

          <div className={`p-3.5 rounded-xl sm:rounded-2xl border text-xs ${innerCardSurface}`}>
            <span className="text-[10px] font-black text-slate-400 uppercase block">লগইন ইমেইল</span>
            <span className={`font-black font-mono break-all ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
              {institution.email || 'ইমেইল নির্ধারিত নেই'}
            </span>
          </div>

          {!canResetPassword ? (
            <div className="p-3.5 rounded-xl sm:rounded-2xl border border-amber-300/60 bg-amber-50/40 text-xs font-bold text-amber-700 flex items-center gap-2">
              <ShieldAlert size={16} className="shrink-0" />
              <span>আপনার পাসওয়ার্ড রিসেট করার অনুমতি নেই।</span>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
                  নতুন পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      setConfirmResetPassword(false);
                    }}
                    placeholder="নতুন পাসওয়ার্ড লিখুন..."
                    className={`w-full h-11 sm:h-12 rounded-xl border pl-3.5 sm:pl-4 pr-11 text-sm font-black outline-none focus:border-blue-500 ${inputSurface}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {!confirmResetPassword ? (
                <button
                  type="button"
                  disabled={newPassword.trim().length < 6}
                  onClick={() => setConfirmResetPassword(true)}
                  className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <KeyRound size={14} />
                  <span>পাসওয়ার্ড রিসেট করুন</span>
                </button>
              ) : (
                <div className="p-3 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 space-y-2.5">
                  <p className="text-xs font-black text-indigo-700 dark:text-indigo-300">
                    প্রতিষ্ঠান "{institution.name}"-এর এডমিন পাসওয়ার্ড পরিবর্তন নিশ্চিত করুন।
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={resettingPassword}
                      onClick={handleConfirmResetPassword}
                      className="flex-1 py-2 rounded-xl bg-indigo-600 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {resettingPassword ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                      <span>নিশ্চিত করুন</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetPassword(false)}
                      className={`px-4 py-2 rounded-xl border text-xs font-black cursor-pointer ${inputSurface}`}
                    >
                      বাতিল
                    </button>
                  </div>
                </div>
              )}

              {passwordSuccessEmail && (
                <p className="text-[11px] font-black text-emerald-600 dark:text-emerald-400">
                  ✓ পাসওয়ার্ড আপডেট সম্পন্ন ({passwordSuccessEmail})
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AdminInstitutionSupportTools;
