import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  BookOpen,
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  Download,
  RefreshCw,
  Clock,
  Receipt,
  Users,
  Wallet,
} from 'lucide-react';
import { supabase } from '../../supabase';
import { Class, Institution, Language, TeacherLectureLog } from '../../types';
import { requestManager } from '../../services/RequestManager';
import { getTodayDateString, getTodayMonthString } from '../../utils/calendarUtils';
import {
  formatFullCoachingDate,
  formatMoney,
  toBengaliDigits,
  toEnglishDigits,
} from '../../utils/coachingHelper';
import { appendVoucherTag, extractVoucherNo, stripVoucherTag } from '../../utils/voucherHelper';
import { generateVoucherPDF_Universal } from '../../utils/pdfGenerator';

interface TeacherLectureLogPanelProps {
  madrasah: Institution | null;
  lang: Language;
  teachers: any[];
  liveConfig?: Record<string, any>;
  readOnly?: boolean;
  triggerRefresh?: () => void;
}

interface NormalizedTeacher {
  id: string;
  name: string;
  phone: string;
  designation: string;
  salary_type: 'monthly' | 'per_class';
  per_class_rate: number;
  is_active: boolean;
}

interface LecturePaymentRow {
  id: string;
  amount: number;
  description: string;
  transaction_date: string;
  category: string;
}

const LECTURE_CHIPS = [1, 2, 3, 4] as const;

const getMonthBounds = (monthStr: string) => {
  const match = /^(\d{4})-(\d{2})$/.exec((monthStr || '').trim());
  if (!match) {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    const lastDay = new Date(y, m, 0).getDate();
    return {
      start: `${y}-${String(m).padStart(2, '0')}-01`,
      end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const lastDay = new Date(y, m, 0).getDate();
  return {
    start: `${y}-${String(m).padStart(2, '0')}-01`,
    end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
};

const formatMonthLabel = (monthStr: string, lang: Language): string => {
  const match = /^(\d{4})-(\d{2})$/.exec((monthStr || '').trim());
  if (!match) return monthStr;
  const year = Number(match[1]);
  const monthIdx = Math.max(0, Math.min(11, Number(match[2]) - 1));
  const monthsBn = [
    'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
    'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
  ];
  const monthsEn = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  return lang === 'bn'
    ? `${monthsBn[monthIdx]} ${toBengaliDigits(year)}`
    : `${monthsEn[monthIdx]} ${year}`;
};

const extractLectureTeacherId = (desc: string): string | null => {
  const match = /\[LECTURE_BILL:[^\]:]+:([^\]]+)\]/.exec(desc || '');
  return match ? match[1].trim() : null;
};

export const TeacherLectureLogPanel: React.FC<TeacherLectureLogPanelProps> = ({
  madrasah,
  lang,
  teachers: rawTeachers,
  liveConfig = {},
  readOnly = false,
  triggerRefresh,
}) => {
  const isBn = lang === 'bn';
  const isDark = madrasah?.theme === 'dark';

  const normalizedTeachers = useMemo<NormalizedTeacher[]>(() => {
    const list = (rawTeachers || [])
      .map((t: any): NormalizedTeacher => ({
        id: String(t.id),
        name: String(t.name || t.teacher_name || (isBn ? 'শিক্ষক' : 'Teacher')),
        phone: String(t.phone || t.mobile || ''),
        designation: String(t.designation || ''),
        salary_type: t.salary_type === 'per_class' ? 'per_class' : 'monthly',
        per_class_rate: Math.max(0, Number(t.per_class_rate || 0) || 0),
        is_active: t.is_active !== false,
      }))
      .filter((t) => Boolean(t.id));

    return list.sort((a, b) => {
      if (a.salary_type !== b.salary_type) {
        return a.salary_type === 'per_class' ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
  }, [rawTeachers, isBn]);

  const activeTeachers = useMemo(
    () => normalizedTeachers.filter((t) => t.is_active),
    [normalizedTeachers]
  );

  const teacherMap = useMemo(() => {
    const map: Record<string, NormalizedTeacher> = {};
    normalizedTeachers.forEach((t) => {
      map[t.id] = t;
    });
    return map;
  }, [normalizedTeachers]);

  const [selectedMonth, setSelectedMonth] = useState<string>(() => getTodayMonthString());
  const [classes, setClasses] = useState<Class[]>([]);
  const [logs, setLogs] = useState<TeacherLectureLog[]>([]);
  const [paymentsByTeacher, setPaymentsByTeacher] = useState<Record<string, LecturePaymentRow[]>>({});
  const [loading, setLoading] = useState(true);
  const [expandedTeacherIds, setExpandedTeacherIds] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string; voucherEntry?: LecturePaymentRow } | null>(null);

  // Entry form states
  const [entryDate, setEntryDate] = useState<string>(() => getTodayDateString());
  const [entryTeacherId, setEntryTeacherId] = useState<string>('');
  const [entryClassId, setEntryClassId] = useState<string>('');
  const [entryCount, setEntryCount] = useState<string>('1');
  const [entryRate, setEntryRate] = useState<string>('');
  const [entryNote, setEntryNote] = useState<string>('');
  const [savingEntry, setSavingEntry] = useState(false);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);

  // Pay modal states
  const [payModalTeacher, setPayModalTeacher] = useState<{
    teacher: NormalizedTeacher;
    totalLectures: number;
    totalBill: number;
    totalPaid: number;
    remainingDue: number;
  } | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState<string>(() => getTodayDateString());
  const [payVoucherNo, setPayVoucherNo] = useState('');
  const [payNote, setPayNote] = useState('');
  const [paying, setPaying] = useState(false);
  const [downloadingVoucherId, setDownloadingVoucherId] = useState<string | null>(null);

  const showNotice = useCallback(
    (type: 'success' | 'error', message: string, voucherEntry?: LecturePaymentRow) => {
      setFeedback({ type, message, voucherEntry });
      setTimeout(() => {
        setFeedback((prev) => (prev?.message === message && !prev?.voucherEntry ? null : prev));
      }, 5000);
    },
    []
  );

  // Select default teacher (prefer first per_class teacher)
  useEffect(() => {
    if (!entryTeacherId && activeTeachers.length > 0) {
      const first = activeTeachers[0];
      setEntryTeacherId(first.id);
      setEntryRate(first.per_class_rate > 0 ? String(first.per_class_rate) : '0');
    }
  }, [activeTeachers, entryTeacherId]);

  const handleTeacherChange = (nextId: string) => {
    setEntryTeacherId(nextId);
    const t = teacherMap[nextId];
    setEntryRate(t && t.per_class_rate > 0 ? String(t.per_class_rate) : '0');
  };

  const classMap = useMemo(() => {
    const map: Record<string, string> = {};
    classes.forEach((c) => {
      map[c.id] = c.class_name;
    });
    return map;
  }, [classes]);

  const fetchData = useCallback(async () => {
    if (!madrasah?.id) return;
    setLoading(true);
    try {
      const { start, end } = getMonthBounds(selectedMonth);
      const [classesRes, logsRes, ledgerRes] = await Promise.all([
        supabase
          .from('classes')
          .select('id, class_name, institution_id')
          .eq('institution_id', madrasah.id)
          .order('class_name', { ascending: true }),
        supabase
          .from('teacher_lecture_logs')
          .select('*')
          .eq('institution_id', madrasah.id)
          .gte('lecture_date', start)
          .lte('lecture_date', end)
          .order('lecture_date', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('ledger')
          .select('id, amount, description, transaction_date, category')
          .eq('institution_id', madrasah.id)
          .eq('type', 'expense')
          .ilike('description', `%LECTURE_BILL:${selectedMonth}:%`)
          .order('transaction_date', { ascending: false }),
      ]);

      if (!classesRes.error && classesRes.data) {
        setClasses(classesRes.data as Class[]);
      }

      if (logsRes.error) {
        console.error('[LectureLog] Fetch logs error:', logsRes.error);
        showNotice(
          'error',
          isBn ? 'লেকচার হিসাব লোড করা যায়নি।' : 'Failed to load lecture logs.'
        );
      } else {
        setLogs((logsRes.data || []) as TeacherLectureLog[]);
      }

      const groupedPayments: Record<string, LecturePaymentRow[]> = {};
      if (!ledgerRes.error && ledgerRes.data) {
        ledgerRes.data.forEach((row: any) => {
          const tid = extractLectureTeacherId(row.description || '');
          if (!tid) return;
          if (!groupedPayments[tid]) groupedPayments[tid] = [];
          groupedPayments[tid].push({
            id: row.id,
            amount: Number(row.amount || 0),
            description: row.description || '',
            transaction_date: row.transaction_date || '',
            category: row.category || '',
          });
        });
      }
      setPaymentsByTeacher(groupedPayments);
    } catch (err) {
      console.error('[LectureLog] Unexpected fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [madrasah?.id, selectedMonth, isBn, showNotice]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleSaveLectureLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !madrasah?.id) return;
    if (!entryTeacherId) {
      showNotice('error', isBn ? 'শিক্ষক নির্বাচন করুন।' : 'Please select a teacher.');
      return;
    }
    const parsedCount = parseInt(toEnglishDigits(entryCount).replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(parsedCount) || parsedCount <= 0) {
      showNotice(
        'error',
        isBn ? 'সঠিক ক্লাস সংখ্যা লিখুন (কমপক্ষে ১)।' : 'Enter a valid class count (min 1).'
      );
      return;
    }
    const teacher = teacherMap[entryTeacherId];
    const cleanRateRaw = toEnglishDigits(entryRate).replace(/[^\d.]/g, '');
    const parsedRate = cleanRateRaw
      ? Math.max(0, Number(cleanRateRaw) || 0)
      : Number(teacher?.per_class_rate || 0);

    setSavingEntry(true);
    try {
      const payload = {
        institution_id: madrasah.id,
        teacher_id: entryTeacherId,
        class_id: entryClassId || null,
        lecture_date: entryDate || getTodayDateString(),
        lecture_count: parsedCount,
        rate_snapshot: parsedRate,
        subject_note: entryNote.trim() || null,
      };
      const { error } = await supabase.from('teacher_lecture_logs').insert(payload);
      if (error) throw error;

      setEntryNote('');
      setEntryCount('1');
      showNotice(
        'success',
        isBn
          ? `${teacher?.name || 'শিক্ষক'}-এর ${toBengaliDigits(parsedCount)}টি ক্লাস সংরক্ষণ হয়েছে।`
          : `Saved ${parsedCount} lecture(s) for ${teacher?.name || 'teacher'}.`
      );

      // If entry date belongs to the currently selected month, refresh
      if (payload.lecture_date.startsWith(selectedMonth)) {
        await fetchData();
      } else {
        setSelectedMonth(payload.lecture_date.slice(0, 7));
      }
    } catch (err: any) {
      console.error('[LectureLog] Save error:', err);
      showNotice(
        'error',
        isBn
          ? `সংরক্ষণ ব্যর্থ: ${err?.message || 'অজানা ত্রুটি'}`
          : `Save failed: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setSavingEntry(false);
    }
  };

  const handleDeleteLog = async (logId: string) => {
    if (readOnly || !madrasah?.id) return;
    setDeletingLogId(logId);
    try {
      const { error } = await supabase
        .from('teacher_lecture_logs')
        .delete()
        .eq('id', logId)
        .eq('institution_id', madrasah.id);
      if (error) throw error;
      setLogs((prev) => prev.filter((l) => l.id !== logId));
      showNotice('success', isBn ? 'লেকচার এন্ট্রি মুছে ফেলা হয়েছে।' : 'Lecture entry deleted.');
    } catch (err: any) {
      showNotice(
        'error',
        isBn
          ? `মুছতে ব্যর্থ: ${err?.message || 'অজানা ত্রুটি'}`
          : `Delete failed: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setDeletingLogId(null);
    }
  };

  const teacherSummaries = useMemo(() => {
    const byTeacher: Record<string, TeacherLectureLog[]> = {};
    logs.forEach((log) => {
      if (!byTeacher[log.teacher_id]) byTeacher[log.teacher_id] = [];
      byTeacher[log.teacher_id].push(log);
    });

    const ids = new Set<string>([
      ...Object.keys(byTeacher),
      ...Object.keys(paymentsByTeacher),
      ...normalizedTeachers.filter((t) => t.salary_type === 'per_class' && t.is_active).map((t) => t.id),
    ]);

    const rows = Array.from(ids).map((tid) => {
      const teacher = teacherMap[tid] || {
        id: tid,
        name: isBn ? 'অজানা শিক্ষক' : 'Unknown Teacher',
        phone: '',
        designation: '',
        salary_type: 'per_class' as const,
        per_class_rate: 0,
        is_active: true,
      };
      const tLogs = byTeacher[tid] || [];
      const totalLectures = tLogs.reduce((sum, l) => sum + Number(l.lecture_count || 0), 0);
      const totalBill = Math.round(
        tLogs.reduce((sum, l) => sum + Number(l.lecture_count || 0) * Number(l.rate_snapshot || 0), 0)
      );
      const tPayments = paymentsByTeacher[tid] || [];
      const totalPaid = Math.round(tPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0));
      const remainingDue = Math.max(0, totalBill - totalPaid);
      const effectiveRate =
        totalLectures > 0 ? Math.round(totalBill / totalLectures) : teacher.per_class_rate;

      return {
        teacher,
        logs: tLogs,
        payments: tPayments,
        totalLectures,
        effectiveRate,
        totalBill,
        totalPaid,
        remainingDue,
      };
    });

    return rows.sort((a, b) => {
      if (a.remainingDue !== b.remainingDue) return b.remainingDue - a.remainingDue;
      if (a.totalBill !== b.totalBill) return b.totalBill - a.totalBill;
      return a.teacher.name.localeCompare(b.teacher.name);
    });
  }, [logs, paymentsByTeacher, normalizedTeachers, teacherMap, isBn]);

  const monthTotals = useMemo(() => {
    return teacherSummaries.reduce(
      (acc, r) => ({
        lectures: acc.lectures + r.totalLectures,
        bill: acc.bill + r.totalBill,
        paid: acc.paid + r.totalPaid,
        due: acc.due + r.remainingDue,
      }),
      { lectures: 0, bill: 0, paid: 0, due: 0 }
    );
  }, [teacherSummaries]);

  const openPayModal = (row: (typeof teacherSummaries)[number]) => {
    setPayModalTeacher({
      teacher: row.teacher,
      totalLectures: row.totalLectures,
      totalBill: row.totalBill,
      totalPaid: row.totalPaid,
      remainingDue: row.remainingDue,
    });
    const defaultAmt = row.remainingDue > 0 ? row.remainingDue : row.totalBill;
    setPayAmount(defaultAmt > 0 ? String(defaultAmt) : '');
    setPayDate(getTodayDateString());
    setPayVoucherNo('');
    setPayNote('');
  };

  const handleConfirmLecturePay = async () => {
    if (readOnly || !madrasah?.id || !payModalTeacher) return;
    const numericAmount = Math.round(Number(toEnglishDigits(payAmount).replace(/[^\d.]/g, '')));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      showNotice(
        'error',
        isBn ? 'অনুগ্রহ করে সঠিক টাকার পরিমাণ লিখুন।' : 'Please enter a valid payment amount.'
      );
      return;
    }

    setPaying(true);
    try {
      const { teacher, totalLectures } = payModalTeacher;
      const monthLabel = formatMonthLabel(selectedMonth, lang);
      const baseDesc = `${teacher.name} - লেকচার বিল (${selectedMonth}, ${totalLectures}টি ক্লাস)${
        payNote.trim() ? ` - ${payNote.trim()}` : ''
      } [LECTURE_BILL:${selectedMonth}:${teacher.id}]`;
      const description = appendVoucherTag(baseDesc, payVoucherNo);

      const payload: Record<string, any> = {
        institution_id: madrasah.id,
        category: isBn ? 'শিক্ষক বেতন' : 'Teacher Salary',
        amount: numericAmount,
        type: 'expense',
        description,
        transaction_date: payDate || getTodayDateString(),
      };
      if (liveConfig?.active_academic_year_id) {
        payload.academic_year_id = liveConfig.active_academic_year_id;
      }

      const { data, error } = await supabase.from('ledger').insert(payload).select().single();
      if (error) throw error;

      requestManager.invalidatePattern(`stats:${madrasah.id}`);
      requestManager.invalidatePattern('fetch:ledger:');
      requestManager.invalidatePattern('fetch_all:ledger:');
      requestManager.invalidatePattern('dashboard_');
      triggerRefresh?.();

      const savedRow: LecturePaymentRow | undefined = data
        ? {
            id: data.id,
            amount: Number(data.amount) || numericAmount,
            description: data.description || description,
            transaction_date: data.transaction_date || payload.transaction_date,
            category: data.category || payload.category,
          }
        : undefined;

      if (savedRow) {
        setPaymentsByTeacher((prev) => ({
          ...prev,
          [teacher.id]: [savedRow, ...(prev[teacher.id] || [])],
        }));
      }

      // Optional Auto SMS if teacher_salary_sms is enabled
      if (liveConfig?.features?.teacher_salary_sms && teacher.phone) {
        try {
          const { smsApi } = await import('../../supabase');
          const templates = liveConfig?.features?.sms_templates || {};
          const template =
            templates.teacher_salary ||
            (isBn
              ? '{institution_name}\nআস-সালামু আলাইকুম, আপনার {month} মাসের বেতন বাবদ {amount} টাকা প্রদান করা হয়েছে।'
              : '{institution_name}\nAs-salamu Alaikum, {amount} BDT has been paid as your salary for {month}.');
          const smsText = template
            .replace(/\{month\}/g, monthLabel)
            .replace(/\{amount\}/g, String(numericAmount))
            .replace(/\{paid_amount\}/g, String(numericAmount))
            .replace(/\{institution_name\}/g, madrasah.name || '')
            .replace(/\{institute_name\}/g, madrasah.name || '')
            .replace(/\{teacher_name\}/g, teacher.name || '');
          await smsApi.sendBulk(
            madrasah.id,
            [{ id: teacher.id, guardian_phone: teacher.phone, student_name: teacher.name } as any],
            smsText
          );
        } catch (smsErr) {
          console.warn('[LectureLog] Optional salary SMS warning:', smsErr);
        }
      }

      setPayModalTeacher(null);
      showNotice(
        'success',
        isBn
          ? `${teacher.name}-এর লেকচার বিল ${formatMoney(numericAmount, lang)} পরিশোধ হয়েছে।`
          : `Paid ${formatMoney(numericAmount, lang)} lecture bill for ${teacher.name}.`,
        savedRow
      );
    } catch (err: any) {
      console.error('[LectureLog] Payment error:', err);
      showNotice(
        'error',
        isBn
          ? `পেমেন্ট ব্যর্থ: ${err?.message || 'অজানা ত্রুটি'}`
          : `Payment failed: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setPaying(false);
    }
  };

  const handleDownloadVoucher = async (payment: LecturePaymentRow) => {
    if (!madrasah) return;
    setDownloadingVoucherId(payment.id);
    try {
      const voucherNo = extractVoucherNo(payment.description);
      const cleanDescription = stripVoucherTag(payment.description);
      const displayDesc = cleanDescription.replace(/\s*\[LECTURE_BILL:[^\]]+\]/g, '').trim();
      await generateVoucherPDF_Universal(
        madrasah,
        {
          id: payment.id,
          type: 'expense',
          category: payment.category || (isBn ? 'শিক্ষক বেতন' : 'Teacher Salary'),
          amount: payment.amount,
          description: displayDesc,
          transaction_date: payment.transaction_date,
        },
        voucherNo,
        lang
      );
    } catch (err: any) {
      showNotice(
        'error',
        isBn
          ? `ভাউচার পিডিএফ তৈরি ব্যর্থ: ${err?.message || 'অজানা ত্রুটি'}`
          : `Voucher PDF failed: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setDownloadingVoucherId(null);
    }
  };

  const selectedTeacherObj = entryTeacherId ? teacherMap[entryTeacherId] : null;
  const previewCount = Math.max(0, parseInt(toEnglishDigits(entryCount).replace(/[^\d]/g, ''), 10) || 0);
  const previewRate = Math.max(0, Number(toEnglishDigits(entryRate).replace(/[^\d.]/g, '')) || 0);
  const previewTotal = Math.round(previewCount * previewRate);

  return (
    <div className="space-y-4 font-noto animate-in fade-in duration-300">
      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-2xl border flex flex-wrap items-center justify-between gap-3 text-xs font-bold shadow-sm ${
            feedback.type === 'success'
              ? isDark
                ? 'bg-emerald-950/60 border-emerald-700/50 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : isDark
                ? 'bg-rose-950/60 border-rose-700/50 text-rose-300'
                : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {feedback.type === 'success' ? (
              <CheckCircle2 size={16} className="shrink-0" />
            ) : (
              <AlertCircle size={16} className="shrink-0" />
            )}
            <span className="break-words">{feedback.message}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {feedback.voucherEntry && (
              <button
                type="button"
                onClick={() => handleDownloadVoucher(feedback.voucherEntry!)}
                disabled={downloadingVoucherId === feedback.voucherEntry.id}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-black flex items-center gap-1.5 hover:bg-emerald-700 active:scale-95 transition-all"
              >
                {downloadingVoucherId === feedback.voucherEntry.id ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Download size={13} />
                )}
                <span>{isBn ? 'ভাউচার PDF' : 'Voucher PDF'}</span>
              </button>
            )}
            <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Quick Daily Lecture Entry */}
      {!readOnly && (
        <form
          onSubmit={handleSaveLectureLog}
          className={`p-4 sm:p-5 rounded-[2rem] border shadow-sm space-y-4 ${
            isDark ? 'bg-slate-800/70 border-slate-700/80' : 'bg-white border-slate-200/70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                  isDark ? 'bg-indigo-500/20 text-indigo-300' : 'bg-indigo-50 text-indigo-600'
                }`}
              >
                <Plus size={18} strokeWidth={2.5} />
              </div>
              <div>
                <h3 className={`text-sm font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                  {isBn ? 'দ্রুত দৈনিক লেকচার এন্ট্রি' : 'Quick Daily Lecture Entry'}
                </h3>
                <p className="text-[10px] font-bold text-slate-400">
                  {isBn
                    ? 'প্রতিটি এন্ট্রিতে শিক্ষকের বর্তমান রেট অটো-স্ন্যাপশট হিসেবে সংরক্ষিত হবে'
                    : 'Teacher rate is snapshotted per entry for accurate audit history'}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Date */}
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-400 uppercase px-1 flex items-center gap-1">
                <Calendar size={11} />
                {isBn ? 'তারিখ' : 'Date'}
              </label>
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                required
                className={`w-full h-11 px-3.5 rounded-xl border text-xs font-black outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-white focus:border-indigo-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-indigo-500 focus:bg-white'
                }`}
              />
            </div>

            {/* Teacher */}
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-400 uppercase px-1 flex items-center gap-1">
                <Users size={11} />
                {isBn ? 'শিক্ষক' : 'Teacher'}
              </label>
              <select
                value={entryTeacherId}
                onChange={(e) => handleTeacherChange(e.target.value)}
                required
                className={`w-full h-11 px-3 rounded-xl border text-xs font-black outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-white focus:border-indigo-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-indigo-500 focus:bg-white'
                }`}
              >
                <option value="">{isBn ? 'শিক্ষক নির্বাচন করুন' : 'Select Teacher'}</option>
                {activeTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.salary_type === 'per_class'
                      ? ` (${formatMoney(t.per_class_rate, lang)}/${isBn ? 'ক্লাস' : 'cls'})`
                      : ` (${isBn ? 'মাসিক' : 'Monthly'})`}
                  </option>
                ))}
              </select>
            </div>

            {/* Batch (Optional) */}
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-400 uppercase px-1 flex items-center gap-1">
                <BookOpen size={11} />
                {isBn ? 'ব্যাচ (ঐচ্ছিক)' : 'Batch (Optional)'}
              </label>
              <select
                value={entryClassId}
                onChange={(e) => setEntryClassId(e.target.value)}
                className={`w-full h-11 px-3 rounded-xl border text-xs font-black outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-white focus:border-indigo-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-indigo-500 focus:bg-white'
                }`}
              >
                <option value="">{isBn ? 'সব ব্যাচ / নির্ধারিত নয়' : 'Not specified'}</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.class_name}
                  </option>
                ))}
              </select>
            </div>

            {/* Rate Snapshot */}
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-400 uppercase px-1 flex items-center gap-1">
                <span>৳</span>
                {isBn ? 'প্রতি ক্লাস রেট (৳)' : 'Rate per Class (BDT)'}
              </label>
              <input
                type="number"
                min="0"
                value={entryRate}
                onChange={(e) => setEntryRate(e.target.value)}
                placeholder={selectedTeacherObj ? String(selectedTeacherObj.per_class_rate || 0) : '0'}
                className={`w-full h-11 px-3.5 rounded-xl border text-xs font-black outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-white focus:border-indigo-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-indigo-500 focus:bg-white'
                }`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
            {/* Lecture count chips + custom input */}
            <div className="lg:col-span-5 space-y-1">
              <label className="text-[10px] font-black text-slate-400 uppercase px-1 flex items-center gap-1">
                <Clock size={11} />
                {isBn ? 'ক্লাস সংখ্যা' : 'No. of Classes'}
              </label>
              <div className="flex items-center gap-1.5">
                {LECTURE_CHIPS.map((num) => {
                  const active = entryCount === String(num);
                  return (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setEntryCount(String(num))}
                      className={`h-11 w-11 rounded-xl border text-xs font-black transition-all active:scale-95 shrink-0 ${
                        active
                          ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                          : isDark
                            ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-indigo-500/50'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300'
                      }`}
                    >
                      {isBn ? toBengaliDigits(num) : num}
                    </button>
                  );
                })}
                <input
                  type="number"
                  min="1"
                  value={entryCount}
                  onChange={(e) => setEntryCount(e.target.value)}
                  placeholder={isBn ? 'অন্য' : 'Custom'}
                  className={`h-11 flex-1 min-w-[70px] px-3 rounded-xl border text-xs font-black text-center outline-none transition-all ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-white focus:border-indigo-500'
                      : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-indigo-500 focus:bg-white'
                  }`}
                />
              </div>
            </div>

            {/* Subject / Topic note */}
            <div className="lg:col-span-4 space-y-1">
              <label className="text-[10px] font-black text-slate-400 uppercase px-1">
                {isBn ? 'বিষয় / টপিক নোট (ঐচ্ছিক)' : 'Subject / Topic Note (Optional)'}
              </label>
              <input
                type="text"
                value={entryNote}
                onChange={(e) => setEntryNote(e.target.value)}
                placeholder={isBn ? 'উদা: ত্রিকোণমিতি / অধ্যায় ৪' : 'e.g. Trigonometry Ch. 4'}
                className={`w-full h-11 px-3.5 rounded-xl border text-xs font-bold outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-indigo-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white'
                }`}
              />
            </div>

            {/* Submit */}
            <div className="lg:col-span-3">
              <button
                type="submit"
                disabled={savingEntry || activeTeachers.length === 0}
                className="w-full h-11 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-2 shadow-md shadow-indigo-500/20 active:scale-[0.98] transition-all"
              >
                {savingEntry ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} strokeWidth={3} />}
                <span>
                  {isBn
                    ? `সংরক্ষণ (${formatMoney(previewTotal, lang)})`
                    : `Save (${formatMoney(previewTotal, lang)})`}
                </span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Monthly Filter + KPI Strip */}
      <div
        className={`p-4 rounded-[2rem] border shadow-sm space-y-3.5 ${
          isDark ? 'bg-slate-800/70 border-slate-700/80' : 'bg-white border-slate-200/70'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="relative min-w-[190px]">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-indigo-500 pointer-events-none">
                <Calendar size={15} />
              </div>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className={`w-full pl-10 pr-3.5 py-2.5 rounded-2xl border text-xs font-black outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-white focus:border-indigo-500'
                    : 'bg-slate-50 border-slate-200 text-[#1E3A8A] focus:border-indigo-500 focus:bg-white'
                }`}
              />
            </div>
            <span className={`text-xs font-black ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              {formatMonthLabel(selectedMonth, lang)}
            </span>
          </div>

          <button
            type="button"
            onClick={fetchData}
            disabled={loading}
            className={`h-10 px-3.5 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
              isDark
                ? 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-white'
            }`}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {[
            {
              label: isBn ? 'মোট ক্লাস / লেকচার' : 'Total Lectures',
              value: isBn ? `${toBengaliDigits(monthTotals.lectures)}টি` : String(monthTotals.lectures),
              tone: isDark ? 'bg-indigo-500/10 border-indigo-500/25 text-indigo-300' : 'bg-indigo-50 border-indigo-100 text-indigo-700',
              icon: BookOpen,
            },
            {
              label: isBn ? 'মোট প্রদেয় বিল' : 'Total Payable',
              value: formatMoney(monthTotals.bill, lang),
              tone: isDark ? 'bg-blue-500/10 border-blue-500/25 text-blue-300' : 'bg-blue-50 border-blue-100 text-blue-700',
              icon: Wallet,
            },
            {
              label: isBn ? 'পরিশোধিত' : 'Paid',
              value: formatMoney(monthTotals.paid, lang),
              tone: isDark ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300' : 'bg-emerald-50 border-emerald-100 text-emerald-700',
              icon: CheckCircle2,
            },
            {
              label: isBn ? 'বকেয়া বিল' : 'Remaining Due',
              value: formatMoney(monthTotals.due, lang),
              tone: isDark ? 'bg-rose-500/10 border-rose-500/25 text-rose-300' : 'bg-rose-50 border-rose-100 text-rose-700',
              icon: AlertCircle,
            },
          ].map((stat, idx) => {
            const Icon = stat.icon;
            return (
              <div key={idx} className={`p-3 rounded-2xl border ${stat.tone} flex items-center gap-2.5`}>
                <div className="w-8 h-8 rounded-xl bg-white/40 dark:bg-black/20 flex items-center justify-center shrink-0">
                  <Icon size={15} />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold opacity-80 truncate">{stat.label}</p>
                  <p className="text-sm font-black truncate">{stat.value}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Teacher-wise Summary Cards */}
      {loading ? (
        <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400">
          <Loader2 size={24} className="animate-spin text-indigo-500" />
          <p className="text-xs font-bold">{isBn ? 'হিসাব লোড হচ্ছে...' : 'Loading lecture summary...'}</p>
        </div>
      ) : teacherSummaries.length === 0 ? (
        <div
          className={`p-10 rounded-[2rem] border text-center space-y-2 ${
            isDark ? 'bg-slate-800/40 border-slate-700' : 'bg-white border-slate-200'
          }`}
        >
          <BookOpen size={32} className="mx-auto text-slate-300 dark:text-slate-600" />
          <p className={`text-sm font-black ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
            {isBn ? 'এই মাসে কোনো লেকচার এন্ট্রি নেই' : 'No lecture logs for this month'}
          </p>
          <p className="text-xs font-bold text-slate-400">
            {isBn
              ? 'উপরের ফর্ম থেকে দৈনিক ক্লাস সংখ্যা যুক্ত করুন অথবা শিক্ষক প্রোফাইলে "প্রতি ক্লাস" বেতন ধরন নির্ধারণ করুন।'
              : 'Add daily lectures above or set a teacher salary type to Per Class.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {teacherSummaries.map((row) => {
            const isExpanded = Boolean(expandedTeacherIds[row.teacher.id]);
            const isFullyPaid = row.totalBill > 0 && row.remainingDue === 0;
            return (
              <div
                key={row.teacher.id}
                className={`rounded-[1.8rem] border overflow-hidden transition-all shadow-sm ${
                  isDark ? 'bg-slate-800/70 border-slate-700/80' : 'bg-white border-slate-200/80'
                }`}
              >
                <div className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className={`text-sm sm:text-[15px] font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                        {row.teacher.name}
                      </h4>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-black border ${
                          row.teacher.salary_type === 'per_class'
                            ? isDark
                              ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                              : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : isDark
                              ? 'bg-slate-700 text-slate-300 border-slate-600'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {row.teacher.salary_type === 'per_class'
                          ? `${formatMoney(row.teacher.per_class_rate, lang)} / ${isBn ? 'ক্লাস' : 'cls'}`
                          : isBn
                            ? 'মাসিক শিক্ষক'
                            : 'Monthly'}
                      </span>
                      {isFullyPaid && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30">
                          {isBn ? 'পরিশোধিত' : 'Paid'}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-bold">
                      <span className={isDark ? 'text-slate-300' : 'text-slate-600'}>
                        {isBn ? 'মোট ক্লাস:' : 'Lectures:'}{' '}
                        <strong className="font-black text-indigo-600 dark:text-indigo-400">
                          {isBn ? `${toBengaliDigits(row.totalLectures)}টি` : row.totalLectures}
                        </strong>
                      </span>
                      <span className={isDark ? 'text-slate-300' : 'text-slate-600'}>
                        {isBn ? 'গড় রেট:' : 'Rate:'}{' '}
                        <strong className="font-black">{formatMoney(row.effectiveRate, lang)}</strong>
                      </span>
                      <span className={isDark ? 'text-slate-300' : 'text-slate-600'}>
                        {isBn ? 'মোট বিল:' : 'Total Bill:'}{' '}
                        <strong className="font-black text-blue-600 dark:text-blue-400">
                          {formatMoney(row.totalBill, lang)}
                        </strong>
                      </span>
                      <span className={isDark ? 'text-emerald-300' : 'text-emerald-700'}>
                        {isBn ? 'পরিশোধিত:' : 'Paid:'}{' '}
                        <strong className="font-black">{formatMoney(row.totalPaid, lang)}</strong>
                      </span>
                      {row.remainingDue > 0 && (
                        <span className={isDark ? 'text-rose-300' : 'text-rose-600'}>
                          {isBn ? 'বকেয়া:' : 'Due:'}{' '}
                          <strong className="font-black">{formatMoney(row.remainingDue, lang)}</strong>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTeacherIds((prev) => ({
                          ...prev,
                          [row.teacher.id]: !prev[row.teacher.id],
                        }))
                      }
                      className={`h-9 px-3 rounded-xl border text-[11px] font-black flex items-center gap-1.5 transition-all active:scale-95 ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      <span>
                        {isBn
                          ? `বিস্তারিত (${toBengaliDigits(row.logs.length)})`
                          : `Logs (${row.logs.length})`}
                      </span>
                    </button>

                    {!readOnly && row.totalBill > 0 && (
                      <button
                        type="button"
                        onClick={() => openPayModal(row)}
                        className={`h-9 px-3.5 rounded-xl text-[11px] font-black flex items-center gap-1.5 transition-all active:scale-95 shadow-sm ${
                          row.remainingDue > 0
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            : isDark
                              ? 'bg-slate-700 hover:bg-slate-600 text-slate-100'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                        }`}
                      >
                        <CreditCard size={13} />
                        <span>
                          {row.remainingDue > 0
                            ? isBn
                              ? 'বেতন পরিশোধ করুন'
                              : 'Pay Lecture Bill'
                            : isBn
                              ? 'অতিরিক্ত পেমেন্ট'
                              : 'Pay More'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div
                    className={`border-t px-4 py-3 space-y-3 ${
                      isDark ? 'bg-slate-900/50 border-slate-700/80' : 'bg-slate-50/80 border-slate-200/70'
                    }`}
                  >
                    {/* Daily Lecture Log Rows */}
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                        {isBn ? 'দৈনিক ক্লাস লগ' : 'Daily Lecture Logs'}
                      </p>
                      {row.logs.length === 0 ? (
                        <p className="text-xs font-bold text-slate-400 py-1">
                          {isBn ? 'এই মাসে কোনো ক্লাস লগ নেই।' : 'No lecture logs in this month.'}
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {row.logs.map((log) => {
                            const lineAmount = Math.round(
                              Number(log.lecture_count || 0) * Number(log.rate_snapshot || 0)
                            );
                            const batchName = log.class_id ? classMap[log.class_id] || '' : '';
                            return (
                              <div
                                key={log.id}
                                className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                                  isDark
                                    ? 'bg-slate-800/80 border-slate-700 text-slate-200'
                                    : 'bg-white border-slate-200/80 text-slate-700'
                                }`}
                              >
                                <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                                  <span className="font-black text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                                    {formatFullCoachingDate(log.lecture_date, lang)}
                                  </span>
                                  <span className="font-black whitespace-nowrap">
                                    {isBn
                                      ? `${toBengaliDigits(log.lecture_count)}টি ক্লাস × ${formatMoney(Number(log.rate_snapshot || 0), lang)}`
                                      : `${log.lecture_count} × ${formatMoney(Number(log.rate_snapshot || 0), lang)}`}
                                  </span>
                                  {batchName && (
                                    <span
                                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                                        isDark ? 'bg-slate-700 text-slate-300' : 'bg-slate-100 text-slate-600'
                                      }`}
                                    >
                                      {batchName}
                                    </span>
                                  )}
                                  {log.subject_note && (
                                    <span className="text-[11px] font-semibold text-slate-400 truncate max-w-[260px]">
                                      • {log.subject_note}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                    {formatMoney(lineAmount, lang)}
                                  </span>
                                  {!readOnly && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteLog(log.id)}
                                      disabled={deletingLogId === log.id}
                                      title={isBn ? 'মুছুন' : 'Delete'}
                                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors"
                                    >
                                      {deletingLogId === log.id ? (
                                        <Loader2 size={13} className="animate-spin" />
                                      ) : (
                                        <Trash2 size={13} />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Payment History */}
                    {row.payments.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                        <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                          <Receipt size={11} />
                          {isBn ? 'পরিশোধের ইতিহাস' : 'Payment History'}
                        </p>
                        {row.payments.map((p) => {
                          const voucherNo = extractVoucherNo(p.description);
                          return (
                            <div
                              key={p.id}
                              className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                                isDark
                                  ? 'bg-emerald-950/25 border-emerald-800/40 text-emerald-200'
                                  : 'bg-emerald-50/70 border-emerald-200/70 text-emerald-900'
                              }`}
                            >
                              <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-black">
                                  {formatFullCoachingDate(p.transaction_date, lang)}
                                </span>
                                <span className="font-black">{formatMoney(p.amount, lang)}</span>
                                {voucherNo && (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-600/15 text-[10px] font-black">
                                    #{voucherNo}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDownloadVoucher(p)}
                                disabled={downloadingVoucherId === p.id}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-black flex items-center gap-1 hover:bg-emerald-700 active:scale-95 shrink-0"
                              >
                                {downloadingVoucherId === p.id ? (
                                  <Loader2 size={11} className="animate-spin" />
                                ) : (
                                  <Download size={11} />
                                )}
                                <span>{isBn ? 'ভাউচার' : 'Voucher'}</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Pay Lecture Bill Confirmation Modal */}
      {payModalTeacher &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200 font-noto">
            <div
              className={`w-full max-w-md rounded-[2rem] border shadow-2xl overflow-hidden ${
                isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              <div className="px-5 py-4 border-b border-slate-200/70 dark:border-slate-700 flex items-center justify-between">
                <div>
                  <h3 className={`text-base font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                    {isBn ? 'লেকচার বিল পরিশোধ' : 'Pay Lecture Bill'}
                  </h3>
                  <p className="text-[11px] font-bold text-slate-400">
                    {payModalTeacher.teacher.name} • {formatMonthLabel(selectedMonth, lang)} (
                    {isBn
                      ? `${toBengaliDigits(payModalTeacher.totalLectures)}টি ক্লাস`
                      : `${payModalTeacher.totalLectures} lectures`}
                    )
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPayModalTeacher(null)}
                  className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="p-5 space-y-3.5">
                <div
                  className={`p-3 rounded-2xl border grid grid-cols-3 gap-2 text-center text-xs ${
                    isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div>
                    <p className="text-[10px] font-bold text-slate-400">{isBn ? 'মোট বিল' : 'Total'}</p>
                    <p className="font-black text-blue-600 dark:text-blue-400">
                      {formatMoney(payModalTeacher.totalBill, lang)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-slate-400">{isBn ? 'পরিশোধিত' : 'Paid'}</p>
                    <p className="font-black text-emerald-600 dark:text-emerald-400">
                      {formatMoney(payModalTeacher.totalPaid, lang)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-slate-400">{isBn ? 'বকেয়া' : 'Due'}</p>
                    <p className="font-black text-rose-600 dark:text-rose-400">
                      {formatMoney(payModalTeacher.remainingDue, lang)}
                    </p>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-black text-slate-500 dark:text-slate-300">
                    {isBn ? 'পরিশোধের পরিমাণ (৳)' : 'Payment Amount (BDT)'}
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className={`w-full h-11 px-4 rounded-xl border text-sm font-black outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white focus:border-emerald-500'
                        : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-500 focus:bg-white'
                    }`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-black text-slate-500 dark:text-slate-300">
                      {isBn ? 'তারিখ' : 'Payment Date'}
                    </label>
                    <input
                      type="date"
                      value={payDate}
                      onChange={(e) => setPayDate(e.target.value)}
                      className={`w-full h-11 px-3 rounded-xl border text-xs font-black outline-none ${
                        isDark
                          ? 'bg-slate-800 border-slate-700 text-white focus:border-emerald-500'
                          : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-500 focus:bg-white'
                      }`}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-black text-slate-500 dark:text-slate-300">
                      {isBn ? 'ভাউচার নং (ঐচ্ছিক)' : 'Voucher No. (Optional)'}
                    </label>
                    <input
                      type="text"
                      value={payVoucherNo}
                      onChange={(e) => setPayVoucherNo(e.target.value)}
                      placeholder={isBn ? 'উদা: V-101' : 'e.g. V-101'}
                      className={`w-full h-11 px-3 rounded-xl border text-xs font-bold outline-none ${
                        isDark
                          ? 'bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 focus:border-emerald-500'
                          : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white'
                      }`}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-black text-slate-500 dark:text-slate-300">
                    {isBn ? 'নোট (ঐচ্ছিক)' : 'Note (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={payNote}
                    onChange={(e) => setPayNote(e.target.value)}
                    placeholder={isBn ? 'পেমেন্ট মাধ্যম বা মন্তব্য...' : 'Method or note...'}
                    className={`w-full h-11 px-3.5 rounded-xl border text-xs font-bold outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 focus:border-emerald-500'
                        : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white'
                    }`}
                  />
                </div>

                <div className="flex items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setPayModalTeacher(null)}
                    disabled={paying}
                    className={`flex-1 h-11 rounded-xl border text-xs font-black ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-300'
                        : 'bg-slate-100 border-slate-200 text-slate-700'
                    }`}
                  >
                    {isBn ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmLecturePay}
                    disabled={paying}
                    className="flex-1 h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 shadow-md active:scale-95 disabled:opacity-60"
                  >
                    {paying ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={15} />}
                    <span>{isBn ? 'নিশ্চিত ও পরিশোধ' : 'Confirm & Pay'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
