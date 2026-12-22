import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Users,
  X,
  Hash,
} from 'lucide-react';
import { supabase, smsApi } from 'supabase';
import { AcademicYear, Class, Institution, Language, Profile, Student } from 'types';
import { requestManager } from 'services/RequestManager';
import { appendVoucherTag } from 'utils/voucherHelper';
import { generateFeeReceiptPDF_Universal } from 'utils/pdfGenerator';
import { openWhatsAppChooser } from 'utils/whatsapp';
import {
  addMonthsToIsoDate,
  buildCoachingReminderMessage,
  formatFullCoachingDate,
  formatMoney,
  formatShortCoachingDate,
  getCoachingAlertState,
  getTodayIsoDate,
  parseNumericInput,
  toBengaliDigits,
} from 'utils/coachingHelper';

type CoachingFilterKey = 'overdue' | 'upcoming' | 'package_due' | 'all';

interface CoachingCourseFeePanelProps {
  madrasah: Institution;
  lang: Language;
  classes: Class[];
  profile?: Profile | null;
  activeYear?: AcademicYear | null;
  refreshKey?: number;
  readOnly?: boolean;
  triggerRefresh?: () => void;
}

interface RecentInstallmentReceipt {
  studentPayload: any;
  periodLabel: string;
  receiptTitle: string;
  voucherNo?: string;
  phone: string;
  studentName: string;
  batchName: string;
  amount: number;
  remainingDue: number;
  nextDueDate?: string | null;
  courseEndDate?: string | null;
}

export const CoachingCourseFeePanel: React.FC<CoachingCourseFeePanelProps> = ({
  madrasah,
  lang,
  classes,
  profile,
  activeYear,
  refreshKey = 0,
  readOnly = false,
  triggerRefresh,
}) => {
  const isDark = madrasah?.theme === 'dark';
  const todayStr = useMemo(() => getTodayIsoDate(), []);

  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterKey, setFilterKey] = useState<CoachingFilterKey>('overdue');
  const [selectedClassId, setSelectedClassId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Feedback toast/banner
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [sendingSmsId, setSendingSmsId] = useState<string | null>(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);

  // Collect Installment Modal State
  const [activeStudent, setActiveStudent] = useState<Student | null>(null);
  const [installmentAmount, setInstallmentAmount] = useState('');
  const [voucherNo, setVoucherNo] = useState('');
  const [newNextDueDate, setNewNextDueDate] = useState('');
  const [newCourseEndDate, setNewCourseEndDate] = useState('');
  const [savingInstallment, setSavingInstallment] = useState(false);

  // Recent Receipt Banner (1-click PDF + WhatsApp share)
  const [recentReceipt, setRecentReceipt] = useState<RecentInstallmentReceipt | null>(null);

  const showNotice = useCallback((type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  const activeYearId = useMemo(() => {
    if (activeYear?.id) return activeYear.id;
    let cfg: any = madrasah?.config_json;
    if (typeof cfg === 'string') {
      try {
        cfg = JSON.parse(cfg);
      } catch {
        cfg = {};
      }
    }
    const id = cfg?.active_academic_year_id;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
  }, [activeYear?.id, madrasah?.config_json]);

  const classMap = useMemo(() => {
    const map = new Map<string, Class>();
    classes.forEach((c) => map.set(c.id, c));
    return map;
  }, [classes]);

  const allowedClasses = useMemo(() => {
    if (profile?.role === 'teacher' && Array.isArray(profile?.permissions?.allowed_classes) && profile.permissions.allowed_classes.length > 0) {
      return profile.permissions.allowed_classes;
    }
    return null;
  }, [profile?.role, profile?.permissions?.allowed_classes]);

  const fetchStudents = useCallback(async () => {
    if (!madrasah?.id) return;
    setLoading(true);
    try {
      let query = supabase
        .from('students')
        .select(
          'id, institution_id, class_id, student_name, roll, guardian_name, guardian_phone, is_active, academic_year_id, admission_date, course_end_date, billing_mode, course_fee_total, course_fee_paid, next_due_date'
        )
        .eq('institution_id', madrasah.id)
        .order('roll', { ascending: true, nullsFirst: false })
        .order('student_name', { ascending: true });

      if (activeYearId) {
        query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
      }
      if (allowedClasses) {
        query = query.in('class_id', allowedClasses);
      }

      const { data, error } = await query;
      if (error) throw error;

      const activeOnly = ((data as Student[]) || []).filter((s) => s.is_active !== false);
      setStudents(activeOnly);
    } catch (err: any) {
      console.error('Failed to load coaching students:', err);
      showNotice('error', lang === 'bn' ? 'শিক্ষার্থীদের তথ্য লোড করতে সমস্যা হয়েছে।' : 'Failed to load students.');
    } finally {
      setLoading(false);
    }
  }, [madrasah?.id, activeYearId, allowedClasses, lang, showNotice]);

  useEffect(() => {
    fetchStudents();
  }, [fetchStudents, refreshKey]);

  const enrichedRows = useMemo(() => {
    return students.map((student) => {
      const cls = classMap.get(student.class_id);
      const alert = getCoachingAlertState(student, todayStr);
      return { student, cls, alert };
    });
  }, [students, classMap, todayStr]);

  const kpiCounts = useMemo(() => {
    let overdue = 0;
    let upcoming = 0;
    let packageDue = 0;
    let totalDueAmount = 0;
    enrichedRows.forEach(({ alert }) => {
      if (alert.isOverdue) overdue += 1;
      if (alert.isUpcoming7Days) upcoming += 1;
      if (alert.hasPackageDue) {
        packageDue += 1;
        totalDueAmount += alert.due;
      }
    });
    return { overdue, upcoming, packageDue, total: enrichedRows.length, totalDueAmount };
  }, [enrichedRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedRows
      .filter(({ student, cls, alert }) => {
        if (selectedClassId !== 'all' && student.class_id !== selectedClassId) return false;
        if (filterKey === 'overdue' && !alert.isOverdue) return false;
        if (filterKey === 'upcoming' && !alert.isUpcoming7Days) return false;
        if (filterKey === 'package_due' && !alert.hasPackageDue) return false;
        if (q) {
          const hay = [
            student.student_name,
            student.guardian_name,
            student.guardian_phone,
            String(student.roll ?? ''),
            cls?.class_name,
            cls?.batch_time,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Put overdue items first, then upcoming, then remaining due desc
        if (a.alert.isOverdue !== b.alert.isOverdue) return a.alert.isOverdue ? -1 : 1;
        if (a.alert.isUpcoming7Days !== b.alert.isUpcoming7Days) return a.alert.isUpcoming7Days ? -1 : 1;
        return b.alert.due - a.alert.due;
      });
  }, [enrichedRows, selectedClassId, filterKey, searchQuery]);

  const openCollectModal = (student: Student) => {
    if (readOnly) return;
    const alert = getCoachingAlertState(student, todayStr);
    setActiveStudent(student);
    setInstallmentAmount(alert.isCoursePackage && alert.due > 0 ? String(alert.due) : '');
    setVoucherNo('');
    setNewNextDueDate(student.next_due_date || '');
    setNewCourseEndDate(student.course_end_date || '');
  };

  const handleSaveInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !activeStudent || !madrasah?.id) return;

    const amount = parseNumericInput(installmentAmount);
    if (!amount || amount <= 0) {
      showNotice('error', lang === 'bn' ? 'সঠিক কিস্তির পরিমাণ লিখুন।' : 'Enter a valid installment amount.');
      return;
    }

    setSavingInstallment(true);
    try {
      const prevPaid = Math.max(0, Number(activeStudent.course_fee_paid || 0));
      const totalFee = Math.max(0, Number(activeStudent.course_fee_total || 0));
      const isPkg = activeStudent.billing_mode === 'course_package';
      const newPaid = Math.round((prevPaid + amount) * 100) / 100;
      const newDue = isPkg ? Math.max(0, Math.round((totalFee - newPaid) * 100) / 100) : 0;

      // Auto-clear next_due_date if fully paid for course_package
      const finalNextDueDate =
        isPkg && totalFee > 0 && newPaid >= totalFee
          ? null
          : newNextDueDate.trim() || null;

      const finalCourseEndDate = newCourseEndDate.trim() || activeStudent.course_end_date || null;

      const studentUpdate: Record<string, any> = {
        course_fee_paid: isPkg ? newPaid : newPaid,
        next_due_date: finalNextDueDate,
        course_end_date: finalCourseEndDate,
      };
      if (!activeStudent.billing_mode) {
        studentUpdate.billing_mode = 'course_package';
      }

      const { error: updErr } = await supabase
        .from('students')
        .update(studentUpdate)
        .eq('id', activeStudent.id)
        .eq('institution_id', madrasah.id);

      if (updErr) throw updErr;

      const cls = classMap.get(activeStudent.class_id);
      const batchName = cls?.class_name || '';
      const rollLabel = activeStudent.roll != null ? ` | Roll: ${activeStudent.roll}` : '';
      const baseDesc = `কোর্স কিস্তি - ${activeStudent.student_name}${batchName ? ` (${batchName}${rollLabel})` : ''}`;
      const cleanVoucher = voucherNo.replace(/[\[\]]/g, '').trim() || undefined;
      const finalDesc = appendVoucherTag(baseDesc, cleanVoucher);

      const { error: ledgerErr } = await supabase.from('ledger').insert({
        institution_id: madrasah.id,
        type: 'income',
        category: 'Student Fee',
        amount,
        description: finalDesc,
        transaction_date: todayStr,
        academic_year_id: activeYearId,
      });

      if (ledgerErr) throw ledgerErr;

      // Update local state immediately
      setStudents((prev) =>
        prev.map((s) =>
          s.id === activeStudent.id
            ? {
                ...s,
                ...studentUpdate,
              }
            : s
        )
      );

      // Invalidate caches so Accounting Summary / Ledger / Students stay synced
      await Promise.all([
        requestManager.invalidatePattern('fetch:students:'),
        requestManager.invalidatePattern('students'),
        requestManager.invalidatePattern(`fees:${madrasah.id}`),
        requestManager.invalidatePattern(`ledger:${madrasah.id}`),
        requestManager.invalidatePattern(`stats:${madrasah.id}`),
        requestManager.invalidatePattern('dashboard_'),
      ]);

      const receiptTitle = lang === 'bn' ? 'কোর্স কিস্তি রসিদ' : 'COURSE INSTALLMENT RECEIPT';
      const studentPayload = {
        ...activeStudent,
        class_name: batchName,
        total_paid: amount,
        total_payable: isPkg ? Math.max(amount, totalFee - prevPaid) : amount,
        balance_due: newDue,
        discount: 0,
        previous_due: isPkg ? Math.max(0, totalFee - prevPaid) : 0,
        fee_items: [{ name: lang === 'bn' ? 'কোর্স কিস্তি' : 'Course Installment', amount }],
        receipt_title: receiptTitle,
        voucher_no: cleanVoucher,
      };

      setRecentReceipt({
        studentPayload,
        periodLabel: todayStr,
        receiptTitle,
        voucherNo: cleanVoucher,
        phone: activeStudent.guardian_phone || '',
        studentName: activeStudent.student_name,
        batchName,
        amount,
        remainingDue: newDue,
        nextDueDate: finalNextDueDate,
        courseEndDate: finalCourseEndDate,
      });

      setActiveStudent(null);
      showNotice(
        'success',
        lang === 'bn'
          ? `${activeStudent.student_name}-এর ${formatMoney(amount, lang)} কিস্তি সফলভাবে জমা হয়েছে!`
          : `Collected ${formatMoney(amount, lang)} installment for ${activeStudent.student_name}!`
      );
      triggerRefresh?.();
    } catch (err: any) {
      console.error('Installment save error:', err);
      showNotice(
        'error',
        err?.message || (lang === 'bn' ? 'কিস্তি জমা করতে সমস্যা হয়েছে।' : 'Failed to collect installment.')
      );
    } finally {
      setSavingInstallment(false);
    }
  };

  const handleDownloadInstallmentPDF = async (
    payload: any,
    periodLabel: string,
    receiptTitle: string,
    vNo?: string,
    loadingId?: string
  ) => {
    setDownloadingPdfId(loadingId || 'recent');
    try {
      await generateFeeReceiptPDF_Universal(
        payload,
        periodLabel,
        madrasah,
        lang,
        undefined,
        false,
        receiptTitle,
        vNo
      );
    } catch (err) {
      console.error('Receipt PDF error:', err);
      showNotice('error', lang === 'bn' ? 'রসিদ PDF তৈরি করতে সমস্যা হয়েছে।' : 'Failed to generate receipt PDF.');
    } finally {
      setDownloadingPdfId(null);
    }
  };

  const handleSendSmsReminder = async (student: Student, cls?: Class) => {
    if (!student.guardian_phone) {
      showNotice('error', lang === 'bn' ? 'শিক্ষার্থীর মোবাইল নম্বর পাওয়া যায়নি।' : 'No phone number found.');
      return;
    }
    const alert = getCoachingAlertState(student, todayStr);
    const message = buildCoachingReminderMessage({
      institutionName: madrasah.name,
      studentName: student.student_name,
      batchName: cls?.class_name,
      dueAmount: alert.due,
      courseEndDate: student.course_end_date,
      nextDueDate: student.next_due_date,
      isExpired: alert.isExpired,
      isCoursePackage: alert.isCoursePackage,
      lang: 'bn',
    });
    setSendingSmsId(student.id);
    try {
      await smsApi.sendBulk(madrasah.id, [student], message);
      showNotice(
        'success',
        lang === 'bn'
          ? `${student.student_name}-কে SMS রিমাইন্ডার পাঠানো হয়েছে।`
          : `SMS reminder sent to ${student.student_name}.`
      );
    } catch (err: any) {
      console.error('SMS reminder failed:', err);
      showNotice(
        'error',
        err?.message || (lang === 'bn' ? 'SMS পাঠাতে ব্যর্থ হয়েছে। ব্যালেন্স চেক করুন।' : 'Failed to send SMS.')
      );
    } finally {
      setSendingSmsId(null);
    }
  };

  const handleSendWhatsAppReminder = (student: Student, cls?: Class) => {
    if (!student.guardian_phone) {
      showNotice('error', lang === 'bn' ? 'শিক্ষার্থীর মোবাইল নম্বর পাওয়া যায়নি।' : 'No phone number found.');
      return;
    }
    const alert = getCoachingAlertState(student, todayStr);
    const message = buildCoachingReminderMessage({
      institutionName: madrasah.name,
      studentName: student.student_name,
      batchName: cls?.class_name,
      dueAmount: alert.due,
      courseEndDate: student.course_end_date,
      nextDueDate: student.next_due_date,
      isExpired: alert.isExpired,
      isCoursePackage: alert.isCoursePackage,
      lang: 'bn',
    });
    openWhatsAppChooser(student.guardian_phone, message);
  };

  const handleShareRecentReceiptWhatsApp = () => {
    if (!recentReceipt?.phone) return;
    const parts = [
      `আসসালামু আলাইকুম। ${madrasah.name || 'কোচিং সেন্টার'} থেকে পেমেন্ট রসিদ:`,
      `শিক্ষার্থী: ${recentReceipt.studentName}${recentReceipt.batchName ? ` (${recentReceipt.batchName})` : ''}`,
      `জমা পরিমাণ: ${formatMoney(recentReceipt.amount, 'bn')}`,
    ];
    if (recentReceipt.voucherNo) parts.push(`ভাউচার নং: ${recentReceipt.voucherNo}`);
    if (recentReceipt.remainingDue > 0) parts.push(`বাকি বকেয়া: ${formatMoney(recentReceipt.remainingDue, 'bn')}`);
    else parts.push('অবস্থা: সম্পূর্ণ পরিশোধিত ✅');
    if (recentReceipt.nextDueDate) parts.push(`পরবর্তী কিস্তির তারিখ: ${formatFullCoachingDate(recentReceipt.nextDueDate, 'bn')}`);
    if (recentReceipt.courseEndDate) parts.push(`মেয়াদ শেষ: ${formatFullCoachingDate(recentReceipt.courseEndDate, 'bn')}`);
    parts.push('ধন্যবাদ।');
    openWhatsAppChooser(recentReceipt.phone, parts.join('\n'));
  };

  return (
    <div className="space-y-4 animate-in fade-in duration-300">
      {/* Inline feedback banner */}
      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border flex items-center justify-between gap-2 text-xs font-black font-noto ${
            feedback.type === 'success'
              ? isDark
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : isDark
              ? 'bg-red-950/50 border-red-500/40 text-red-300'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="shrink-0 opacity-70 hover:opacity-100">
            <X size={15} />
          </button>
        </div>
      )}

      {/* Recent Collected Installment Receipt Bar */}
      {recentReceipt && (
        <div
          className={`p-4 rounded-[1.8rem] border-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isDark
              ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-100'
              : 'bg-emerald-50 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <CheckCircle2 size={20} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-black font-noto truncate">
                {lang === 'bn'
                  ? `${recentReceipt.studentName} — ${formatMoney(recentReceipt.amount, lang)} জমা সম্পন্ন`
                  : `${recentReceipt.studentName} — ${formatMoney(recentReceipt.amount, lang)} collected`}
              </p>
              <p className="text-[11px] font-bold opacity-80 font-noto">
                {recentReceipt.remainingDue > 0
                  ? lang === 'bn'
                    ? `বাকি বকেয়া: ${formatMoney(recentReceipt.remainingDue, lang)}`
                    : `Remaining due: ${formatMoney(recentReceipt.remainingDue, lang)}`
                  : lang === 'bn'
                  ? 'সম্পূর্ণ কোর্স ফি পরিশোধিত'
                  : 'Course fee fully paid'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              disabled={downloadingPdfId === 'recent'}
              onClick={() =>
                handleDownloadInstallmentPDF(
                  recentReceipt.studentPayload,
                  recentReceipt.periodLabel,
                  recentReceipt.receiptTitle,
                  recentReceipt.voucherNo,
                  'recent'
                )
              }
              className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black font-noto flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
            >
              {downloadingPdfId === 'recent' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              {lang === 'bn' ? 'রসিদ PDF' : 'Receipt PDF'}
            </button>
            {recentReceipt.phone && (
              <button
                type="button"
                onClick={handleShareRecentReceiptWhatsApp}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black font-noto flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
              >
                <MessageCircle size={14} />
                WhatsApp
              </button>
            )}
            <button
              type="button"
              onClick={() => setRecentReceipt(null)}
              className={`w-8 h-8 rounded-xl flex items-center justify-center border ${
                isDark ? 'border-emerald-500/30 text-emerald-300' : 'border-emerald-200 text-emerald-700 bg-white'
              }`}
              aria-label="Close receipt banner"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Top Alert KPI Cards / Filter Pills */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={() => setFilterKey('overdue')}
          className={`p-3.5 sm:p-4 rounded-[1.6rem] border-2 text-left transition-all active:scale-[0.98] ${
            filterKey === 'overdue'
              ? 'bg-red-600 border-red-600 text-white shadow-lg shadow-red-600/20'
              : isDark
              ? 'bg-slate-800 border-slate-700 text-slate-200 hover:border-red-500/40'
              : 'bg-white border-red-100 text-slate-800 hover:border-red-300'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <AlertTriangle size={18} className={filterKey === 'overdue' ? 'text-white' : 'text-red-500'} />
            <span className="text-xl font-black font-noto">
              {lang === 'bn' ? toBengaliDigits(kpiCounts.overdue) : kpiCounts.overdue}
            </span>
          </div>
          <p className={`text-[11px] font-black font-noto leading-tight ${filterKey === 'overdue' ? 'text-red-50' : isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {lang === 'bn' ? 'মেয়াদ শেষ / বকেয়া তারিখ পার' : 'Expired / Overdue'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterKey('upcoming')}
          className={`p-3.5 sm:p-4 rounded-[1.6rem] border-2 text-left transition-all active:scale-[0.98] ${
            filterKey === 'upcoming'
              ? 'bg-amber-500 border-amber-500 text-white shadow-lg shadow-amber-500/20'
              : isDark
              ? 'bg-slate-800 border-slate-700 text-slate-200 hover:border-amber-500/40'
              : 'bg-white border-amber-100 text-slate-800 hover:border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <Clock size={18} className={filterKey === 'upcoming' ? 'text-white' : 'text-amber-500'} />
            <span className="text-xl font-black font-noto">
              {lang === 'bn' ? toBengaliDigits(kpiCounts.upcoming) : kpiCounts.upcoming}
            </span>
          </div>
          <p className={`text-[11px] font-black font-noto leading-tight ${filterKey === 'upcoming' ? 'text-amber-50' : isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {lang === 'bn' ? 'আগামী ৭ দিনে মেয়াদ/কিস্তি' : 'Due in 7 Days'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterKey('package_due')}
          className={`p-3.5 sm:p-4 rounded-[1.6rem] border-2 text-left transition-all active:scale-[0.98] ${
            filterKey === 'package_due'
              ? 'bg-indigo-600 border-indigo-600 text-white shadow-lg shadow-indigo-600/20'
              : isDark
              ? 'bg-slate-800 border-slate-700 text-slate-200 hover:border-indigo-500/40'
              : 'bg-white border-indigo-100 text-slate-800 hover:border-indigo-300'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <Banknote size={18} className={filterKey === 'package_due' ? 'text-white' : 'text-indigo-500'} />
            <span className="text-xl font-black font-noto">
              {lang === 'bn' ? toBengaliDigits(kpiCounts.packageDue) : kpiCounts.packageDue}
            </span>
          </div>
          <p className={`text-[11px] font-black font-noto leading-tight ${filterKey === 'package_due' ? 'text-indigo-50' : isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {lang === 'bn' ? 'কোর্স প্যাকেজ বকেয়া' : 'Package Due'}
          </p>
          <p className={`text-[10px] font-bold mt-0.5 font-noto ${filterKey === 'package_due' ? 'text-indigo-100' : 'text-slate-400'}`}>
            {formatMoney(kpiCounts.totalDueAmount, lang)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterKey('all')}
          className={`p-3.5 sm:p-4 rounded-[1.6rem] border-2 text-left transition-all active:scale-[0.98] ${
            filterKey === 'all'
              ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-lg shadow-blue-600/20'
              : isDark
              ? 'bg-slate-800 border-slate-700 text-slate-200 hover:border-blue-500/40'
              : 'bg-white border-slate-100 text-slate-800 hover:border-blue-300'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <Users size={18} className={filterKey === 'all' ? 'text-white' : 'text-[#2563EB]'} />
            <span className="text-xl font-black font-noto">
              {lang === 'bn' ? toBengaliDigits(kpiCounts.total) : kpiCounts.total}
            </span>
          </div>
          <p className={`text-[11px] font-black font-noto leading-tight ${filterKey === 'all' ? 'text-blue-50' : isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {lang === 'bn' ? 'সকল শিক্ষার্থী' : 'All Students'}
          </p>
        </button>
      </div>

      {/* Search & Batch Filter Bar */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div
          className={`relative flex-1 flex items-center rounded-2xl border-2 px-3.5 ${
            isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
          }`}
        >
          <Search size={16} className="text-slate-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={lang === 'bn' ? 'শিক্ষার্থীর নাম, রোল বা মোবাইল খুঁজুন...' : 'Search name, roll or phone...'}
            className={`w-full h-11 px-3 bg-transparent outline-none text-xs sm:text-sm font-bold font-noto ${
              isDark ? 'text-white placeholder:text-slate-500' : 'text-slate-800 placeholder:text-slate-400'
            }`}
          />
          {searchQuery && (
            <button onClick={() => setSearchQuery('')} className="text-slate-400 hover:text-slate-600">
              <X size={15} />
            </button>
          )}
        </div>

        <div className="flex gap-2">
          <select
            value={selectedClassId}
            onChange={(e) => setSelectedClassId(e.target.value)}
            className={`h-11 px-3.5 rounded-2xl border-2 text-xs font-black font-noto outline-none flex-1 sm:flex-none sm:min-w-[160px] ${
              isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-100 text-slate-800'
            }`}
          >
            <option value="all">{lang === 'bn' ? 'সকল ব্যাচ' : 'All Batches'}</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.class_name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={fetchStudents}
            className={`w-11 h-11 rounded-2xl border-2 flex items-center justify-center shrink-0 active:scale-95 transition-all ${
              isDark ? 'bg-slate-800 border-slate-700 text-blue-400' : 'bg-white border-slate-100 text-[#2563EB]'
            }`}
            title={lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Student Course Fee Cards */}
      {loading ? (
        <div className="flex flex-col items-center justify-center py-16 gap-3">
          <Loader2 className="animate-spin text-[#2563EB]" size={30} />
          <p className="text-xs font-bold text-slate-400 font-noto">
            {lang === 'bn' ? 'কোর্স ফি ও মেয়াদের তথ্য লোড হচ্ছে...' : 'Loading course fees...'}
          </p>
        </div>
      ) : filteredRows.length === 0 ? (
        <div
          className={`rounded-[2rem] border-2 p-10 text-center space-y-2 ${
            isDark ? 'bg-slate-800/60 border-slate-700 text-slate-400' : 'bg-white border-slate-100 text-slate-500'
          }`}
        >
          <CheckCircle2 size={36} className="mx-auto text-emerald-500 opacity-80" />
          <p className="text-sm font-black font-noto">
            {filterKey === 'overdue'
              ? lang === 'bn'
                ? 'কোনো মেয়াদোত্তীর্ণ বা বকেয়া তারিখ পার হওয়া শিক্ষার্থী নেই।'
                : 'No expired or overdue students.'
              : filterKey === 'upcoming'
              ? lang === 'bn'
                ? 'আগামী ৭ দিনে কোনো শিক্ষার্থীর মেয়াদ বা কিস্তির তারিখ নেই।'
                : 'No students due in the next 7 days.'
              : lang === 'bn'
              ? 'এই ফিল্টারে কোনো শিক্ষার্থী পাওয়া যায়নি।'
              : 'No students match this filter.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
          {filteredRows.map(({ student, cls, alert }) => {
            const batchLabel = cls?.class_name || (lang === 'bn' ? 'ব্যাচ নির্ধারিত নয়' : 'Unassigned');
            const progressPct =
              alert.isCoursePackage && alert.total > 0
                ? Math.min(100, Math.round((alert.paid / alert.total) * 100))
                : 0;

            return (
              <div
                key={student.id}
                className={`rounded-[1.8rem] border-2 p-4 sm:p-5 space-y-3.5 transition-all ${
                  alert.isOverdue
                    ? isDark
                      ? 'bg-slate-800 border-red-500/40'
                      : 'bg-white border-red-200 shadow-sm'
                    : isDark
                    ? 'bg-slate-800 border-slate-700'
                    : 'bg-white border-slate-100 shadow-sm'
                }`}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className={`text-base font-black font-noto truncate ${isDark ? 'text-white' : 'text-[#1E293B]'}`}>
                        {student.student_name}
                      </h3>
                      {student.roll != null && (
                        <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-md ${isDark ? 'bg-slate-700 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
                          #{student.roll}
                        </span>
                      )}
                      {alert.isOverdue && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black font-noto bg-red-600 text-white">
                          {alert.isExpired
                            ? lang === 'bn'
                              ? 'মেয়াদ শেষ'
                              : 'Expired'
                            : lang === 'bn'
                            ? 'তারিখ পার'
                            : 'Overdue'}
                        </span>
                      )}
                      {!alert.isOverdue && alert.isUpcoming7Days && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black font-noto bg-amber-500 text-white">
                          {lang === 'bn' ? 'আসন্ন' : 'Due Soon'}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg font-noto border ${isDark ? 'bg-blue-500/15 text-blue-300 border-blue-500/30' : 'bg-blue-50 text-blue-700 border-blue-100'}`}>
                        {batchLabel}
                      </span>
                      {cls?.batch_time && (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg font-noto border ${isDark ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-100'}`}>
                          <Clock size={10} /> {cls.batch_time}
                        </span>
                      )}
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg font-noto border ${isDark ? 'bg-slate-900 text-slate-300 border-slate-700' : 'bg-slate-50 text-slate-600 border-slate-200'}`}>
                        {alert.isCoursePackage
                          ? lang === 'bn'
                            ? 'কোর্স প্যাকেজ'
                            : 'Course Package'
                          : lang === 'bn'
                          ? 'মাসিক বেতন'
                          : 'Monthly'}
                      </span>
                    </div>
                  </div>
                  {student.guardian_phone && (
                    <span className="text-[11px] font-bold text-slate-400 shrink-0 hidden sm:inline">
                      {student.guardian_phone}
                    </span>
                  )}
                </div>

                {/* Dates Grid */}
                <div className="grid grid-cols-3 gap-2">
                  <div className={`p-2.5 rounded-xl border ${isDark ? 'bg-slate-900/70 border-slate-700/80' : 'bg-slate-50 border-slate-100'}`}>
                    <p className="text-[9px] font-black text-slate-400 font-noto">
                      {lang === 'bn' ? 'ভর্তির তারিখ' : 'Admitted'}
                    </p>
                    <p className={`text-xs font-black font-noto mt-0.5 ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {student.admission_date ? formatShortCoachingDate(student.admission_date, lang) : '—'}
                    </p>
                  </div>
                  <div className={`p-2.5 rounded-xl border ${
                    alert.isExpired
                      ? isDark
                        ? 'bg-red-950/35 border-red-500/40'
                        : 'bg-red-50 border-red-200'
                      : isDark
                      ? 'bg-slate-900/70 border-slate-700/80'
                      : 'bg-slate-50 border-slate-100'
                  }`}>
                    <p className={`text-[9px] font-black font-noto ${alert.isExpired ? 'text-red-500' : 'text-slate-400'}`}>
                      {lang === 'bn' ? 'মেয়াদ শেষ' : 'Expiry'}
                    </p>
                    <p className={`text-xs font-black font-noto mt-0.5 ${alert.isExpired ? 'text-red-600 dark:text-red-300' : isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {student.course_end_date ? formatShortCoachingDate(student.course_end_date, lang) : '—'}
                    </p>
                  </div>
                  <div className={`p-2.5 rounded-xl border ${
                    alert.isDueDatePassed
                      ? isDark
                        ? 'bg-red-950/35 border-red-500/40'
                        : 'bg-red-50 border-red-200'
                      : isDark
                      ? 'bg-slate-900/70 border-slate-700/80'
                      : 'bg-slate-50 border-slate-100'
                  }`}>
                    <p className={`text-[9px] font-black font-noto ${alert.isDueDatePassed ? 'text-red-500' : 'text-slate-400'}`}>
                      {lang === 'bn' ? 'পরবর্তী কিস্তি' : 'Next Due'}
                    </p>
                    <p className={`text-xs font-black font-noto mt-0.5 ${alert.isDueDatePassed ? 'text-red-600 dark:text-red-300' : isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {student.next_due_date ? formatShortCoachingDate(student.next_due_date, lang) : '—'}
                    </p>
                  </div>
                </div>

                {/* Course Fee Summary Bar */}
                {alert.isCoursePackage && (
                  <div className={`p-3 rounded-2xl border space-y-2 ${isDark ? 'bg-slate-900/80 border-slate-700' : 'bg-slate-50/90 border-slate-100'}`}>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div>
                        <p className="text-[9px] font-black text-slate-400 font-noto">
                          {lang === 'bn' ? 'মোট ফি' : 'Total'}
                        </p>
                        <p className={`text-xs sm:text-sm font-black font-noto ${isDark ? 'text-white' : 'text-slate-900'}`}>
                          {formatMoney(alert.total, lang)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[9px] font-black text-emerald-500 font-noto">
                          {lang === 'bn' ? 'জমা' : 'Paid'}
                        </p>
                        <p className="text-xs sm:text-sm font-black font-noto text-emerald-600 dark:text-emerald-400">
                          {formatMoney(alert.paid, lang)}
                        </p>
                      </div>
                      <div>
                        <p className={`text-[9px] font-black font-noto ${alert.due > 0 ? 'text-red-500' : 'text-emerald-500'}`}>
                          {lang === 'bn' ? 'বকেয়া' : 'Due'}
                        </p>
                        <p className={`text-xs sm:text-sm font-black font-noto ${alert.due > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {formatMoney(alert.due, lang)}
                        </p>
                      </div>
                    </div>
                    <div className={`h-2 rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${progressPct >= 100 ? 'bg-emerald-500' : 'bg-[#2563EB]'}`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => openCollectModal(student)}
                      className="flex-1 min-w-[130px] h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black font-noto flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all"
                    >
                      <Banknote size={15} />
                      {lang === 'bn' ? 'কিস্তি জমা নিন' : 'Collect Installment'}
                    </button>
                  )}

                  {alert.isCoursePackage && alert.paid > 0 && (
                    <button
                      type="button"
                      disabled={downloadingPdfId === student.id}
                      onClick={() => {
                        const rTitle = lang === 'bn' ? 'কোর্স ফি রসিদ' : 'COURSE FEE RECEIPT';
                        const payload = {
                          ...student,
                          class_name: batchLabel,
                          total_paid: alert.paid,
                          total_payable: alert.total,
                          balance_due: alert.due,
                          discount: 0,
                          previous_due: alert.total,
                          fee_items: [{ name: lang === 'bn' ? 'মোট কোর্স ফি (জমা)' : 'Course Fee Paid', amount: alert.paid }],
                          receipt_title: rTitle,
                        };
                        handleDownloadInstallmentPDF(payload, todayStr, rTitle, undefined, student.id);
                      }}
                      className={`h-10 px-3 rounded-xl border text-xs font-black font-noto flex items-center justify-center gap-1.5 active:scale-95 transition-all ${
                        isDark ? 'bg-slate-900 border-slate-700 text-blue-300 hover:border-blue-500/40' : 'bg-blue-50 border-blue-100 text-[#2563EB] hover:bg-blue-100'
                      }`}
                      title={lang === 'bn' ? 'রসিদ PDF' : 'Receipt PDF'}
                    >
                      {downloadingPdfId === student.id ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                      <span className="hidden sm:inline">{lang === 'bn' ? 'রসিদ' : 'PDF'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={sendingSmsId === student.id || !student.guardian_phone}
                    onClick={() => handleSendSmsReminder(student, cls)}
                    className={`h-10 px-3 rounded-xl border text-xs font-black font-noto flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 ${
                      isDark ? 'bg-slate-900 border-slate-700 text-amber-300 hover:border-amber-500/40' : 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100'
                    }`}
                    title={lang === 'bn' ? 'SMS রিমাইন্ডার পাঠান' : 'Send SMS Reminder'}
                  >
                    {sendingSmsId === student.id ? <Loader2 size={14} className="animate-spin" /> : <MessageSquare size={14} />}
                    <span>SMS</span>
                  </button>

                  <button
                    type="button"
                    disabled={!student.guardian_phone}
                    onClick={() => handleSendWhatsAppReminder(student, cls)}
                    className="h-10 px-3 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-black font-noto flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50"
                    title={lang === 'bn' ? 'WhatsApp রিমাইন্ডার পাঠান' : 'Send WhatsApp Reminder'}
                  >
                    <MessageCircle size={14} />
                    <span>WhatsApp</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 1-Click Collect Installment Modal */}
      {activeStudent &&
        createPortal(
          <div className="modal-overlay bg-[#080A12]/60 backdrop-blur-xl animate-in fade-in duration-200">
            <div
              className={`w-full max-w-md max-h-[92vh] overflow-y-auto rounded-[2.4rem] p-6 sm:p-7 border shadow-2xl relative animate-in zoom-in-95 duration-200 ${
                isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-100 text-slate-900'
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveStudent(null)}
                className="absolute top-6 right-6 text-slate-400 hover:text-slate-600"
              >
                <X size={22} />
              </button>

              <div className="flex items-center gap-3 mb-5">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Banknote size={24} />
                </div>
                <div className="min-w-0 pr-6">
                  <h3 className="text-lg font-black font-noto leading-tight truncate">
                    {lang === 'bn' ? 'কিস্তি জমা নিন' : 'Collect Installment'}
                  </h3>
                  <p className="text-xs font-bold text-slate-400 font-noto truncate">
                    {activeStudent.student_name}
                    {classMap.get(activeStudent.class_id)?.class_name
                      ? ` • ${classMap.get(activeStudent.class_id)?.class_name}`
                      : ''}
                  </p>
                </div>
              </div>

              {(() => {
                const alert = getCoachingAlertState(activeStudent, todayStr);
                const typedAmt = parseNumericInput(installmentAmount) ?? 0;
                const projectedDue = alert.isCoursePackage ? Math.max(0, alert.due - typedAmt) : 0;

                return (
                  <form onSubmit={handleSaveInstallment} className="space-y-4">
                    {alert.isCoursePackage && (
                      <div className={`grid grid-cols-3 gap-2 p-3 rounded-2xl border text-center ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                        <div>
                          <p className="text-[9px] font-black text-slate-400 font-noto">{lang === 'bn' ? 'মোট ফি' : 'Total'}</p>
                          <p className="text-sm font-black font-noto">{formatMoney(alert.total, lang)}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-black text-emerald-500 font-noto">{lang === 'bn' ? 'আগের জমা' : 'Paid'}</p>
                          <p className="text-sm font-black font-noto text-emerald-600 dark:text-emerald-400">{formatMoney(alert.paid, lang)}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-black text-red-500 font-noto">{lang === 'bn' ? 'বর্তমান বকেয়া' : 'Due'}</p>
                          <p className="text-sm font-black font-noto text-red-600 dark:text-red-400">{formatMoney(alert.due, lang)}</p>
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 px-1 font-noto">
                        {lang === 'bn' ? 'জমার পরিমাণ (৳) *' : 'Installment Amount (৳) *'}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        required
                        autoFocus
                        value={installmentAmount}
                        onChange={(e) => setInstallmentAmount(e.target.value)}
                        placeholder={alert.due > 0 ? String(alert.due) : '1000'}
                        className={`w-full h-12 px-4 rounded-2xl border-2 text-lg font-black outline-none transition-all ${
                          isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-emerald-500' : 'bg-slate-50 border-emerald-200 text-slate-900 focus:border-emerald-500'
                        }`}
                      />
                      {alert.isCoursePackage && typedAmt > 0 && (
                        <p className="text-[11px] font-bold px-1 font-noto text-slate-500 dark:text-slate-400">
                          {projectedDue === 0
                            ? lang === 'bn'
                              ? '✅ এই কিস্তিতে সম্পূর্ণ কোর্স ফি পরিশোধ হবে (পরবর্তী কিস্তির তারিখ অটো মুছে যাবে)।'
                              : '✅ This clears the entire course fee (next due date will auto-clear).'
                            : lang === 'bn'
                            ? `এই কিস্তির পর বাকি বকেয়া থাকবে: ${formatMoney(projectedDue, lang)}`
                            : `Remaining due after payment: ${formatMoney(projectedDue, lang)}`}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-400 px-1 font-noto">
                        <Hash size={11} /> {lang === 'bn' ? 'ভাউচার / রসিদ নং (ঐচ্ছিক)' : 'Voucher / Serial No. (Optional)'}
                      </label>
                      <input
                        type="text"
                        value={voucherNo}
                        onChange={(e) => setVoucherNo(e.target.value)}
                        placeholder={lang === 'bn' ? 'যেমন: 1024' : 'e.g. 1024'}
                        className={`w-full h-11 px-4 rounded-2xl border-2 text-sm font-bold outline-none transition-all ${
                          isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-blue-500'
                        }`}
                      />
                    </div>

                    {(!alert.isCoursePackage || projectedDue > 0) && (
                      <div className="space-y-1.5">
                        <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400 px-1 font-noto">
                          <Calendar size={11} /> {lang === 'bn' ? 'নতুন পরবর্তী কিস্তির তারিখ (ঐচ্ছিক)' : 'New Next Due Date (Optional)'}
                        </label>
                        <input
                          type="date"
                          value={newNextDueDate}
                          onChange={(e) => setNewNextDueDate(e.target.value)}
                          className={`w-full h-11 px-4 rounded-2xl border-2 text-sm font-bold outline-none transition-all ${
                            isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-amber-500' : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                          }`}
                        />
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-blue-600 dark:text-blue-400 px-1 font-noto">
                        <Calendar size={11} /> {lang === 'bn' ? 'মেয়াদ বাড়ানোর তারিখ (ঐচ্ছিক)' : 'Extend Expiry Date (Optional)'}
                      </label>
                      <input
                        type="date"
                        value={newCourseEndDate}
                        onChange={(e) => setNewCourseEndDate(e.target.value)}
                        className={`w-full h-11 px-4 rounded-2xl border-2 text-sm font-bold outline-none transition-all ${
                          isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-blue-500'
                        }`}
                      />
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {[1, 3, 6].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              const base =
                                newCourseEndDate && newCourseEndDate > todayStr
                                  ? newCourseEndDate
                                  : todayStr;
                              setNewCourseEndDate(addMonthsToIsoDate(base, m));
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-black font-noto border active:scale-95 transition-all ${
                              isDark ? 'bg-slate-800 border-slate-700 text-blue-300' : 'bg-blue-50 border-blue-100 text-blue-700'
                            }`}
                          >
                            {lang === 'bn' ? `+${toBengaliDigits(m)} মাস` : `+${m} mo`}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={savingInstallment || typedAmt <= 0}
                      className="w-full h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black font-noto text-sm flex items-center justify-center gap-2 shadow-lg active:scale-[0.98] transition-all disabled:opacity-50"
                    >
                      {savingInstallment ? <Loader2 size={18} className="animate-spin" /> : <Send size={16} />}
                      {lang === 'bn' ? 'কিস্তি সংরক্ষণ করুন ও রসিদ তৈরি করুন' : 'Save Installment & Receipt'}
                    </button>
                  </form>
                );
              })()}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default CoachingCourseFeePanel;
