import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  CheckCircle2,
  XCircle,
  ClipboardCheck,
  Calendar,
  BookOpen,
  Users,
  Save,
  Loader2,
  Download,
  RefreshCw,
  Search,
  BarChart3,
  CheckCheck,
  AlertTriangle,
  X,
} from 'lucide-react';
import { supabase } from '../../supabase';
import { Institution, Language } from '../../types';
import { getTodayDateString } from '../../utils/calendarUtils';
import { fetchAllPaginated } from '../../utils/paginatedQuery';
import { requestManager } from '../../services/RequestManager';
import { generateHomeworkMonthlyPDF } from '../../utils/pdfGenerator';

const GENERAL_SUBJECT_KEY = '__GENERAL__';
const ALL_SUBJECTS_FILTER = '__ALL__';

const COMMON_SUBJECTS = [
  'বাংলা',
  'ইংরেজি',
  'গণিত',
  'আরবি',
  'কুরআন মজিদ',
  'হাদীস শরীফ',
  'আকাইদ ও ফিকহ',
  'বিজ্ঞান',
  'বাংলাদেশ ও বিশ্বপরিচয়',
  'সাধারণ জ্ঞান',
];

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

const toBnNumber = (val: number | string, lang: Language): string => {
  if (lang !== 'bn') return String(val);
  return String(val).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);
};

const parseRollSortValue = (roll: unknown): number => {
  const normalized = String(roll ?? '')
    .trim()
    .replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
  const num = parseInt(normalized, 10);
  return Number.isNaN(num) ? Number.MAX_SAFE_INTEGER : num;
};

const getCurrentMonthString = (): string => {
  const today = getTodayDateString();
  return today.slice(0, 7);
};

const getMonthDateRange = (monthStr: string): { startDate: string; endDate: string } => {
  const [yStr, mStr] = (monthStr || getCurrentMonthString()).split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || new Date().getMonth() + 1;
  const lastDay = new Date(year, month, 0).getDate();
  const paddedMonth = String(month).padStart(2, '0');
  const paddedLastDay = String(lastDay).padStart(2, '0');
  return {
    startDate: `${year}-${paddedMonth}-01`,
    endDate: `${year}-${paddedMonth}-${paddedLastDay}`,
  };
};

const formatMonthLabel = (monthStr: string, lang: Language): string => {
  const [yStr, mStr] = (monthStr || getCurrentMonthString()).split('-');
  const year = Number(yStr);
  const monthIdx = (Number(mStr) || 1) - 1;
  const monthsBn = [
    'জানুয়ারি',
    'ফেব্রুয়ারি',
    'মার্চ',
    'এপ্রিল',
    'মে',
    'জুন',
    'জুলাই',
    'আগস্ট',
    'সেপ্টেম্বর',
    'অক্টোবর',
    'নভেম্বর',
    'ডিসেম্বর',
  ];
  const monthsEn = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const label = lang === 'bn' ? monthsBn[monthIdx] || mStr : monthsEn[monthIdx] || mStr;
  return `${label} ${toBnNumber(year, lang)}`;
};

interface HomeworkCheckTabProps {
  lang: Language;
  madrasah: Institution;
  profile?: any;
  classes: any[];
}

interface SimpleStudent {
  id: string;
  student_name: string;
  roll?: string | number | null;
}

type CheckStatus = 'done' | 'not_done';

export const HomeworkCheckTab: React.FC<HomeworkCheckTabProps> = ({
  lang,
  madrasah,
  profile,
  classes,
}) => {
  const isBn = lang === 'bn';
  const [subView, setSubView] = useState<'daily' | 'monthly'>('daily');

  // Filter classes for teacher role if allowed_classes is configured
  const accessibleClasses = useMemo(() => {
    if (
      String(profile?.role || '').toLowerCase() === 'teacher' &&
      Array.isArray(profile?.permissions?.allowed_classes) &&
      profile.permissions.allowed_classes.length > 0
    ) {
      const allowed = new Set(profile.permissions.allowed_classes);
      const filtered = classes.filter((c) => allowed.has(c.id));
      return filtered.length > 0 ? filtered : classes;
    }
    return classes;
  }, [classes, profile]);

  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [checkDate, setCheckDate] = useState<string>(getTodayDateString());
  const [selectedSubject, setSelectedSubject] = useState<string>(GENERAL_SUBJECT_KEY);
  const [subjectOptions, setSubjectOptions] = useState<string[]>(COMMON_SUBJECTS);
  const [activeAcademicYearId, setActiveAcademicYearId] = useState<string | null>(
    (madrasah?.config_json as any)?.active_academic_year_id || null
  );

  // Daily Check States
  const [students, setStudents] = useState<SimpleStudent[]>([]);
  const [statusMap, setStatusMap] = useState<Record<string, CheckStatus>>({});
  const [loadingDaily, setLoadingDaily] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Monthly Report States
  const [reportMonth, setReportMonth] = useState<string>(getCurrentMonthString());
  const [reportSubjectFilter, setReportSubjectFilter] = useState<string>(ALL_SUBJECTS_FILTER);
  const [monthlyRecords, setMonthlyRecords] = useState<any[]>([]);
  const [loadingMonthly, setLoadingMonthly] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  }, []);

  // Resolve default class
  useEffect(() => {
    if (accessibleClasses.length === 0) return;
    setSelectedClassId((prev) => {
      if (prev && accessibleClasses.some((c) => c.id === prev)) return prev;
      try {
        const rememberedName = localStorage.getItem('deenora_last_selected_class');
        const matched = accessibleClasses.find((c) => c.class_name === rememberedName);
        if (matched) return matched.id;
      } catch {
        // Ignore storage read error
      }
      return accessibleClasses[0].id;
    });
  }, [accessibleClasses]);

  // Resolve active academic year if not present on config_json
  useEffect(() => {
    const cfgYear = (madrasah?.config_json as any)?.active_academic_year_id || null;
    if (cfgYear) {
      setActiveAcademicYearId(cfgYear);
      return;
    }
    if (!madrasah?.id) return;
    let cancelled = false;
    requestManager
      .cachedFetch(
        'academic_years',
        (q: any) =>
          q
            .select('id, status')
            .eq('institution_id', madrasah.id)
            .eq('status', 'active')
            .limit(1),
        `active_year:${madrasah.id}`,
        15 * 60 * 1000
      )
      .then((res: any) => {
        if (!cancelled && Array.isArray(res?.data) && res.data[0]?.id) {
          setActiveAcademicYearId(res.data[0].id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [madrasah?.id, madrasah?.config_json]);

  const selectedClassObj = useMemo(
    () => accessibleClasses.find((c) => c.id === selectedClassId) || null,
    [accessibleClasses, selectedClassId]
  );

  // Load subjects for selected class
  useEffect(() => {
    if (!selectedClassId || !madrasah?.id) return;
    const className = selectedClassObj?.class_name || selectedClassId;
    const storageKey = `deenora_class_subjects_${madrasah.id}_${className}`;

    try {
      const cached = localStorage.getItem(storageKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSubjectOptions(parsed);
          return;
        }
      }
    } catch {
      // Ignore parse error
    }

    let cancelled = false;
    supabase
      .from('class_routines')
      .select('subject_name')
      .eq('institution_id', madrasah.id)
      .eq('class_id', selectedClassId)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (!error && data && data.length > 0) {
          const unique = Array.from(
            new Set(data.map((r: any) => String(r.subject_name || '').trim()).filter(Boolean))
          );
          if (unique.length > 0) {
            setSubjectOptions(unique);
            return;
          }
        }
        setSubjectOptions(COMMON_SUBJECTS);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedClassId, selectedClassObj?.class_name, madrasah?.id]);

  // Fetch active students of selected class
  const loadClassStudents = useCallback(async (classId: string): Promise<SimpleStudent[]> => {
    if (!madrasah?.id || !classId) return [];
    let query = supabase
      .from('students')
      .select('id, student_name, roll')
      .eq('institution_id', madrasah.id)
      .eq('class_id', classId)
      .order('roll', { ascending: true });

    if ((window as any)._hasIsActive !== false) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;
    if (error) {
      // Fallback if is_active column doesn't exist
      const fallback = await supabase
        .from('students')
        .select('id, student_name, roll')
        .eq('institution_id', madrasah.id)
        .eq('class_id', classId)
        .order('roll', { ascending: true });
      const rows = (fallback.data || []) as SimpleStudent[];
      return [...rows].sort((a, b) => {
        const diff = parseRollSortValue(a.roll) - parseRollSortValue(b.roll);
        if (diff !== 0) return diff;
        return String(a.roll ?? '').localeCompare(String(b.roll ?? ''), undefined, { numeric: true });
      });
    }

    const rows = (data || []) as SimpleStudent[];
    return [...rows].sort((a, b) => {
      const diff = parseRollSortValue(a.roll) - parseRollSortValue(b.roll);
      if (diff !== 0) return diff;
      return String(a.roll ?? '').localeCompare(String(b.roll ?? ''), undefined, { numeric: true });
    });
  }, [madrasah?.id]);

  // Load daily check data (students + existing homework_checks)
  const fetchDailyData = useCallback(async () => {
    if (!madrasah?.id || !selectedClassId || !checkDate) return;
    setLoadingDaily(true);
    try {
      const [stdList, checksRes] = await Promise.all([
        loadClassStudents(selectedClassId),
        supabase
          .from('homework_checks')
          .select('student_id, status')
          .eq('institution_id', madrasah.id)
          .eq('class_id', selectedClassId)
          .eq('check_date', checkDate)
          .eq('subject_name', selectedSubject || GENERAL_SUBJECT_KEY),
      ]);

      setStudents(stdList);
      const nextMap: Record<string, CheckStatus> = {};
      if (!checksRes.error && Array.isArray(checksRes.data)) {
        checksRes.data.forEach((row: any) => {
          if (row?.student_id && (row.status === 'done' || row.status === 'not_done')) {
            nextMap[row.student_id] = row.status;
          }
        });
      }
      setStatusMap(nextMap);
    } catch (err) {
      console.error('Error loading daily homework checks:', err);
      showToast(
        'error',
        isBn ? 'হোমওয়ার্কের তথ্য লোড করতে সমস্যা হয়েছে।' : 'Failed to load homework checks.'
      );
    } finally {
      setLoadingDaily(false);
    }
  }, [madrasah?.id, selectedClassId, checkDate, selectedSubject, loadClassStudents, isBn, showToast]);

  useEffect(() => {
    if (subView === 'daily' && selectedClassId) {
      fetchDailyData();
    }
  }, [subView, selectedClassId, checkDate, selectedSubject, fetchDailyData]);

  // Load monthly report data
  const fetchMonthlyData = useCallback(async () => {
    if (!madrasah?.id || !selectedClassId || !reportMonth) return;
    setLoadingMonthly(true);
    try {
      const { startDate, endDate } = getMonthDateRange(reportMonth);
      const [stdList, checksRes] = await Promise.all([
        loadClassStudents(selectedClassId),
        fetchAllPaginated(() => {
          let q = supabase
            .from('homework_checks')
            .select('student_id, check_date, subject_name, status')
            .eq('institution_id', madrasah.id)
            .eq('class_id', selectedClassId)
            .gte('check_date', startDate)
            .lte('check_date', endDate);
          if (reportSubjectFilter !== ALL_SUBJECTS_FILTER) {
            q = q.eq('subject_name', reportSubjectFilter);
          }
          return q;
        }),
      ]);

      setStudents(stdList);
      setMonthlyRecords(Array.isArray(checksRes.data) ? checksRes.data : []);
    } catch (err) {
      console.error('Error loading monthly homework report:', err);
      showToast(
        'error',
        isBn ? 'মাসিক রিপোর্ট লোড করতে সমস্যা হয়েছে।' : 'Failed to load monthly report.'
      );
    } finally {
      setLoadingMonthly(false);
    }
  }, [madrasah?.id, selectedClassId, reportMonth, reportSubjectFilter, loadClassStudents, isBn, showToast]);

  useEffect(() => {
    if (subView === 'monthly' && selectedClassId) {
      fetchMonthlyData();
    }
  }, [subView, selectedClassId, reportMonth, reportSubjectFilter, fetchMonthlyData]);

  // Daily summary counts
  const dailySummary = useMemo(() => {
    let done = 0;
    let notDone = 0;
    students.forEach((s) => {
      const st = statusMap[s.id];
      if (st === 'done') done += 1;
      else if (st === 'not_done') notDone += 1;
    });
    const remaining = Math.max(0, students.length - done - notDone);
    return { total: students.length, done, notDone, remaining };
  }, [students, statusMap]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        (s.student_name || '').toLowerCase().includes(q) ||
        String(s.roll ?? '').toLowerCase().includes(q)
    );
  }, [students, studentSearch]);

  const handleMarkAllDone = () => {
    const next: Record<string, CheckStatus> = {};
    students.forEach((s) => {
      next[s.id] = 'done';
    });
    setStatusMap(next);
  };

  const handleToggleStudentStatus = (studentId: string, nextStatus: CheckStatus) => {
    setStatusMap((prev) => ({
      ...prev,
      [studentId]: nextStatus,
    }));
  };

  const handleSaveDailyChecks = async () => {
    if (!madrasah?.id || !selectedClassId || !checkDate) return;
    const markedEntries = students
      .filter((s) => statusMap[s.id] === 'done' || statusMap[s.id] === 'not_done')
      .map((s) => ({
        institution_id: madrasah.id,
        academic_year_id: activeAcademicYearId || null,
        class_id: selectedClassId,
        student_id: s.id,
        subject_name: selectedSubject || GENERAL_SUBJECT_KEY,
        check_date: checkDate,
        status: statusMap[s.id],
        checked_by: profile?.id || null,
        updated_at: new Date().toISOString(),
      }));

    if (markedEntries.length === 0) {
      showToast(
        'error',
        isBn
          ? 'অন্তত একজন শিক্ষার্থীর হোমওয়ার্ক স্ট্যাটাস নির্বাচন করুন।'
          : 'Please mark at least one student before saving.'
      );
      return;
    }

    setIsSaving(true);
    try {
      const chunkSize = 100;
      for (let i = 0; i < markedEntries.length; i += chunkSize) {
        const chunk = markedEntries.slice(i, i + chunkSize);
        const { error } = await supabase
          .from('homework_checks')
          .upsert(chunk, {
            onConflict: 'institution_id,student_id,check_date,subject_name',
          });
        if (error) throw error;
      }

      showToast(
        'success',
        isBn
          ? `সফলভাবে ${toBnNumber(markedEntries.length, 'bn')} জন শিক্ষার্থীর হোমওয়ার্ক চেক সংরক্ষণ হয়েছে!`
          : `Saved homework check for ${markedEntries.length} students!`
      );
    } catch (err: any) {
      console.error('Error saving homework checks:', err);
      showToast(
        'error',
        isBn
          ? `সংরক্ষণ করতে সমস্যা হয়েছে: ${err?.message || 'অজানা ত্রুটি'}`
          : `Failed to save: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setIsSaving(false);
    }
  };

  // Monthly report aggregation per student
  const monthlySummaryRows = useMemo(() => {
    const byStudent: Record<string, { total: number; done: number; notDone: number }> = {};
    monthlyRecords.forEach((rec: any) => {
      if (!rec?.student_id) return;
      if (!byStudent[rec.student_id]) {
        byStudent[rec.student_id] = { total: 0, done: 0, notDone: 0 };
      }
      if (rec.status === 'done') {
        byStudent[rec.student_id].done += 1;
        byStudent[rec.student_id].total += 1;
      } else if (rec.status === 'not_done') {
        byStudent[rec.student_id].notDone += 1;
        byStudent[rec.student_id].total += 1;
      }
    });

    return students.map((s) => {
      const stat = byStudent[s.id] || { total: 0, done: 0, notDone: 0 };
      const percentage = stat.total > 0 ? Math.round((stat.done / stat.total) * 100) : 0;
      return {
        student_id: s.id,
        roll: s.roll ?? '-',
        student_name: s.student_name,
        total_checked: stat.total,
        done_count: stat.done,
        not_done_count: stat.notDone,
        percentage,
      };
    });
  }, [students, monthlyRecords]);

  // Distinct recorded subjects in monthly data to include in filter dropdown
  const availableMonthlySubjects = useMemo(() => {
    const set = new Set<string>(subjectOptions);
    monthlyRecords.forEach((r: any) => {
      if (r?.subject_name && r.subject_name !== GENERAL_SUBJECT_KEY) {
        set.add(r.subject_name);
      }
    });
    return Array.from(set);
  }, [subjectOptions, monthlyRecords]);

  const monthlyTotals = useMemo(() => {
    const totalChecks = monthlySummaryRows.reduce((acc, r) => acc + r.total_checked, 0);
    const totalDone = monthlySummaryRows.reduce((acc, r) => acc + r.done_count, 0);
    const totalNotDone = monthlySummaryRows.reduce((acc, r) => acc + r.not_done_count, 0);
    const overallPct = totalChecks > 0 ? Math.round((totalDone / totalChecks) * 100) : 0;
    return { totalChecks, totalDone, totalNotDone, overallPct };
  }, [monthlySummaryRows]);

  const getSubjectDisplayName = (key: string) => {
    if (key === ALL_SUBJECTS_FILTER) return isBn ? 'সকল বিষয় (একসাথে)' : 'All Subjects (Combined)';
    if (key === GENERAL_SUBJECT_KEY) return isBn ? 'সব বিষয় / সাধারণ' : 'All Subjects / General';
    return key;
  };

  const handleDownloadMonthlyPdf = async () => {
    if (!selectedClassObj) return;
    setIsExportingPdf(true);
    try {
      await generateHomeworkMonthlyPDF({
        madrasah,
        className: selectedClassObj.class_name,
        monthLabel: formatMonthLabel(reportMonth, lang),
        subjectLabel: getSubjectDisplayName(reportSubjectFilter),
        rows: monthlySummaryRows,
        totals: monthlyTotals,
        lang,
      });
    } catch (err) {
      console.error('Error generating homework monthly PDF:', err);
      showToast(
        'error',
        isBn ? 'পিডিএফ তৈরি করতে সমস্যা হয়েছে।' : 'Failed to generate PDF.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-5 pb-20 animate-in fade-in slide-in-from-bottom-4 duration-400 font-noto">
      {toast && (
        <div
          className={`p-3.5 rounded-2xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-3 shadow-sm ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'success' ? (
              <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle size={18} className="text-rose-600 shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Sub-view Switcher: Daily Check vs Monthly Report */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setSubView('daily')}
          className={`py-3.5 px-4 rounded-2xl font-black text-sm transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs ${
            subView === 'daily'
              ? 'bg-teal-600 text-white shadow-teal-200 dark:shadow-none'
              : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/60'
          }`}
        >
          <ClipboardCheck size={18} />
          <span>{isBn ? 'দৈনিক চেক' : 'Daily Check'}</span>
        </button>
        <button
          type="button"
          onClick={() => setSubView('monthly')}
          className={`py-3.5 px-4 rounded-2xl font-black text-sm transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs ${
            subView === 'monthly'
              ? 'bg-teal-600 text-white shadow-teal-200 dark:shadow-none'
              : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/60'
          }`}
        >
          <BarChart3 size={18} />
          <span>{isBn ? 'মাসিক রিপোর্ট' : 'Monthly Report'}</span>
        </button>
      </div>

      {/* === SUB-VIEW 1: DAILY CHECK === */}
      {subView === 'daily' && (
        <div className="space-y-4">
          {/* Selectors Card */}
          <div className="bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-3xl border border-slate-200/80 dark:border-slate-700 shadow-xs space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Class */}
              <div className="space-y-1">
                <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5 px-1">
                  <Users size={13} />
                  {isBn ? 'শ্রেণি নির্বাচন করুন' : 'Select Class'}
                </label>
                <select
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white font-bold text-sm outline-none focus:border-teal-500"
                >
                  {accessibleClasses.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.class_name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Date */}
              <div className="space-y-1">
                <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5 px-1">
                  <Calendar size={13} />
                  {isBn ? 'তারিখ' : 'Date'}
                </label>
                <input
                  type="date"
                  value={checkDate}
                  onChange={(e) => setCheckDate(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white font-bold text-sm outline-none focus:border-teal-500"
                />
              </div>

              {/* Subject (Optional) */}
              <div className="space-y-1">
                <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5 px-1">
                  <BookOpen size={13} />
                  {isBn ? 'বিষয় (ঐচ্ছিক)' : 'Subject (Optional)'}
                </label>
                <select
                  value={selectedSubject}
                  onChange={(e) => setSelectedSubject(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white font-bold text-sm outline-none focus:border-teal-500"
                >
                  <option value={GENERAL_SUBJECT_KEY}>
                    {isBn ? 'সব বিষয় / সাধারণ' : 'All Subjects / General'}
                  </option>
                  {subjectOptions.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Summary Pills & 1-Click Mark All Done */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-700/70">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-black">
                  {isBn ? 'মোট' : 'Total'}: {toBnNumber(dailySummary.total, lang)}
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-black">
                  ✅ {isBn ? 'করেছে' : 'Done'}: {toBnNumber(dailySummary.done, lang)}
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-black">
                  ❌ {isBn ? 'করেনি' : 'Not Done'}: {toBnNumber(dailySummary.notDone, lang)}
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-black">
                  {isBn ? 'বাকি' : 'Pending'}: {toBnNumber(dailySummary.remaining, lang)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleMarkAllDone}
                  disabled={students.length === 0 || loadingDaily}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-xs active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                >
                  <CheckCheck size={15} />
                  <span>{isBn ? 'সবাই ✅ (Mark All Done)' : 'Mark All Done ✅'}</span>
                </button>
                <button
                  type="button"
                  onClick={fetchDailyData}
                  disabled={loadingDaily}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-600 dark:text-slate-200 text-xs font-bold transition-all cursor-pointer"
                  title={isBn ? 'রিফ্রেশ' : 'Refresh'}
                >
                  <RefreshCw size={14} className={loadingDaily ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>

            {/* Optional quick search */}
            {students.length > 8 && (
              <div className="relative">
                <Search size={15} className="absolute left-3.5 top-3 text-slate-400" />
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder={isBn ? 'রোল বা নাম দিয়ে খুঁজুন...' : 'Search by roll or name...'}
                  className="w-full h-10 pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:border-teal-500"
                />
              </div>
            )}
          </div>

          {/* Student List */}
          {loadingDaily ? (
            <div className="py-16 flex flex-col items-center justify-center text-slate-400">
              <Loader2 size={28} className="animate-spin text-teal-600 mb-3" />
              <p className="text-sm font-bold">{isBn ? 'শিক্ষার্থী তালিকা লোড হচ্ছে...' : 'Loading students...'}</p>
            </div>
          ) : students.length === 0 ? (
            <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-200/80 dark:border-slate-700 p-10 text-center text-slate-400">
              <Users size={36} className="mx-auto mb-2 opacity-40" />
              <p className="font-bold text-sm">
                {isBn ? 'এই শ্রেণিতে কোনো সক্রিয় শিক্ষার্থী পাওয়া যায়নি।' : 'No active students found in this class.'}
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {filteredStudents.map((student) => {
                  const status = statusMap[student.id];
                  const isDone = status === 'done';
                  const isNotDone = status === 'not_done';

                  return (
                    <div
                      key={student.id}
                      className={`p-3.5 rounded-2xl border transition-all flex items-center justify-between gap-3 ${
                        isDone
                          ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/70'
                          : isNotDone
                          ? 'bg-rose-50/40 dark:bg-rose-950/20 border-rose-200 dark:border-rose-800/70'
                          : 'bg-white dark:bg-slate-800 border-slate-200/80 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`min-w-[2.25rem] h-9 px-2 rounded-xl flex items-center justify-center text-xs font-black shrink-0 ${
                            isDone
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300'
                              : isNotDone
                              ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {student.roll !== null && student.roll !== undefined && String(student.roll).trim() !== ''
                            ? toBnNumber(student.roll, lang)
                            : '-'}
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-black text-sm text-slate-800 dark:text-slate-100 truncate">
                            {student.student_name}
                          </h4>
                          <p className="text-[11px] font-bold text-slate-400">
                            {isDone
                              ? isBn
                                ? 'হোমওয়ার্ক সম্পন্ন'
                                : 'Completed'
                              : isNotDone
                              ? isBn
                                ? 'হোমওয়ার্ক করেনি'
                                : 'Not completed'
                              : isBn
                              ? 'এখনও চেক করা হয়নি'
                              : 'Not checked yet'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleStudentStatus(student.id, 'done')}
                          className={`px-3 py-2 rounded-xl text-xs font-black flex items-center gap-1 transition-all active:scale-95 cursor-pointer border ${
                            isDone
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                          }`}
                        >
                          <CheckCircle2 size={14} />
                          <span>{isBn ? 'করেছে' : 'Done'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStudentStatus(student.id, 'not_done')}
                          className={`px-3 py-2 rounded-xl text-xs font-black flex items-center gap-1 transition-all active:scale-95 cursor-pointer border ${
                            isNotDone
                              ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                          }`}
                        >
                          <XCircle size={14} />
                          <span>{isBn ? 'করেনি' : 'No'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Sticky Save Action Bar */}
              <div className="sticky bottom-3 z-20 pt-2">
                <button
                  type="button"
                  onClick={handleSaveDailyChecks}
                  disabled={isSaving || (dailySummary.done === 0 && dailySummary.notDone === 0)}
                  className="w-full py-4 px-6 rounded-2xl bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-700 hover:to-emerald-700 text-white font-black text-sm sm:text-base shadow-lg flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? <Loader2 size={20} className="animate-spin" /> : <Save size={20} />}
                  <span>
                    {isSaving
                      ? isBn
                        ? 'সংরক্ষণ হচ্ছে...'
                        : 'Saving...'
                      : isBn
                      ? `সংরক্ষণ করুন (${toBnNumber(dailySummary.done + dailySummary.notDone, 'bn')} জন)`
                      : `Save Homework Check (${dailySummary.done + dailySummary.notDone})`}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* === SUB-VIEW 2: MONTHLY REPORT === */}
      {subView === 'monthly' && (
        <div className="space-y-4">
          {/* Monthly Report Selectors */}
          <div className="bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-3xl border border-slate-200/80 dark:border-slate-700 shadow-xs space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Class */}
              <div className="space-y-1">
                <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5 px-1">
                  <Users size={13} />
                  {isBn ? 'শ্রেণি' : 'Class'}
                </label>
                <select
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white font-bold text-sm outline-none focus:border-teal-500"
                >
                  {accessibleClasses.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.class_name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Month */}
              <div className="space-y-1">
                <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5 px-1">
                  <Calendar size={13} />
                  {isBn ? 'মাস নির্বাচন করুন' : 'Select Month'}
                </label>
                <input
                  type="month"
                  value={reportMonth}
                  onChange={(e) => setReportMonth(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white font-bold text-sm outline-none focus:border-teal-500"
                />
              </div>

              {/* Subject Filter */}
              <div className="space-y-1">
                <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5 px-1">
                  <BookOpen size={13} />
                  {isBn ? 'বিষয় ফিল্টার' : 'Subject Filter'}
                </label>
                <select
                  value={reportSubjectFilter}
                  onChange={(e) => setReportSubjectFilter(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white font-bold text-sm outline-none focus:border-teal-500"
                >
                  <option value={ALL_SUBJECTS_FILTER}>
                    {isBn ? 'সকল বিষয় (একসাথে)' : 'All Subjects (Combined)'}
                  </option>
                  <option value={GENERAL_SUBJECT_KEY}>
                    {isBn ? 'সব বিষয় / সাধারণ' : 'All Subjects / General'}
                  </option>
                  {availableMonthlySubjects.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Summary & PDF Export */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-700/70">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-black">
                  {isBn ? 'মোট শিক্ষার্থী' : 'Students'}: {toBnNumber(monthlySummaryRows.length, lang)}
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-black">
                  ✅ {toBnNumber(monthlyTotals.totalDone, lang)}
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-black">
                  ❌ {toBnNumber(monthlyTotals.totalNotDone, lang)}
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-xs font-black">
                  {isBn ? 'গড় হার' : 'Avg'}: {toBnNumber(monthlyTotals.overallPct, lang)}%
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={fetchMonthlyData}
                  disabled={loadingMonthly}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-600 dark:text-slate-200 text-xs font-bold cursor-pointer"
                >
                  <RefreshCw size={14} className={loadingMonthly ? 'animate-spin' : ''} />
                </button>
                <button
                  type="button"
                  onClick={handleDownloadMonthlyPdf}
                  disabled={isExportingPdf || loadingMonthly || monthlySummaryRows.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black shadow-xs active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isExportingPdf ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
                  <span>{isBn ? 'PDF ডাউনলোড / প্রিন্ট' : 'Download / Print PDF'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Monthly Report Table */}
          {loadingMonthly ? (
            <div className="py-16 flex flex-col items-center justify-center text-slate-400">
              <Loader2 size={28} className="animate-spin text-teal-600 mb-3" />
              <p className="text-sm font-bold">{isBn ? 'মাসিক রিপোর্ট তৈরি হচ্ছে...' : 'Loading monthly report...'}</p>
            </div>
          ) : monthlySummaryRows.length === 0 ? (
            <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-200/80 dark:border-slate-700 p-10 text-center text-slate-400">
              <BarChart3 size={36} className="mx-auto mb-2 opacity-40" />
              <p className="font-bold text-sm">
                {isBn ? 'এই শ্রেণিতে কোনো শিক্ষার্থী পাওয়া যায়নি।' : 'No students found for this class.'}
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-200/80 dark:border-slate-700 shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 text-xs font-black text-slate-600 dark:text-slate-300">
                      <th className="py-3.5 px-3 text-center w-16">{isBn ? 'রোল' : 'Roll'}</th>
                      <th className="py-3.5 px-3">{isBn ? 'শিক্ষার্থীর নাম' : 'Student Name'}</th>
                      <th className="py-3.5 px-3 text-center">{isBn ? 'মোট চেক দিন' : 'Checked'}</th>
                      <th className="py-3.5 px-3 text-center text-emerald-700 dark:text-emerald-400">
                        ✅ {isBn ? 'করেছে' : 'Done'}
                      </th>
                      <th className="py-3.5 px-3 text-center text-rose-700 dark:text-rose-400">
                        ❌ {isBn ? 'করেনি' : 'Not Done'}
                      </th>
                      <th className="py-3.5 px-3 text-center">{isBn ? 'শতকরা হার' : 'Rate (%)'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/70 text-sm">
                    {monthlySummaryRows.map((row) => {
                      const pctBadgeClass =
                        row.total_checked === 0
                          ? 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-300'
                          : row.percentage >= 80
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                          : row.percentage >= 50
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                          : 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300';

                      return (
                        <tr
                          key={row.student_id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-700/30 transition-colors"
                        >
                          <td className="py-3 px-3 text-center font-black text-slate-600 dark:text-slate-300">
                            {toBnNumber(row.roll, lang)}
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-800 dark:text-slate-100">
                            {row.student_name}
                          </td>
                          <td className="py-3 px-3 text-center font-black text-slate-700 dark:text-slate-200">
                            {toBnNumber(row.total_checked, lang)}
                          </td>
                          <td className="py-3 px-3 text-center font-black text-emerald-700 dark:text-emerald-400">
                            {toBnNumber(row.done_count, lang)}
                          </td>
                          <td className="py-3 px-3 text-center font-black text-rose-700 dark:text-rose-400">
                            {toBnNumber(row.not_done_count, lang)}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span
                              className={`inline-block px-2.5 py-1 rounded-lg text-xs font-black ${pctBadgeClass}`}
                            >
                              {row.total_checked > 0 ? `${toBnNumber(row.percentage, lang)}%` : '-'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default HomeworkCheckTab;
