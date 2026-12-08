import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Building2,
  Users,
  GraduationCap,
  CheckCircle2,
  TrendingUp,
  TrendingDown,
  Wallet,
  RefreshCw,
  FileDown,
  ArrowRight,
  Calendar,
  AlertCircle,
  Loader2,
  BarChart3,
  Smartphone,
  PhoneCall,
  Layers,
} from 'lucide-react';
import { Institution, Language } from '../../types';
import { getAuthHeaders } from 'supabase';
import {
  ConsolidatedReportData,
  ConsolidatedBranchBreakdown,
  toLocaleDigits,
  formatConsolidatedMoney,
  formatConsolidatedMonth,
  formatConsolidatedDate,
} from '../pdf/ConsolidatedBranchPdfTemplate';
import { generateConsolidatedBranchReportPDF } from '../../utils/pdfGenerator';

interface ConsolidatedBranchDashboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  madrasah: Institution | null;
  lang: Language;
  activeBranchId?: string;
  onSwitchBranch?: (branchId: string) => void;
}

const getDhakaToday = (): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
};

export const ConsolidatedBranchDashboardModal: React.FC<ConsolidatedBranchDashboardModalProps> = ({
  isOpen,
  onClose,
  madrasah,
  lang,
  activeBranchId,
  onSwitchBranch,
}) => {
  const isBn = lang === 'bn';
  const isDark = madrasah?.theme === 'dark';

  const defaultToday = useMemo(() => getDhakaToday(), []);
  const [selectedMonth, setSelectedMonth] = useState<string>(defaultToday.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState<string>(defaultToday);
  const [report, setReport] = useState<ConsolidatedReportData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  const fetchReport = useCallback(async () => {
    if (!madrasah?.id) return;
    setLoading(true);
    setError('');
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/branches', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'get-consolidated-report',
          institutionId: madrasah.id,
          month: selectedMonth,
          date: selectedDate,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(
          data?.error ||
            (isBn ? 'সকল শাখার রিপোর্ট লোড করা যায়নি।' : 'Failed to load consolidated branch report.')
        );
      }
      setReport({
        rootId: data.rootId,
        month: data.month,
        date: data.date,
        summaryTotals: data.summaryTotals,
        branchesBreakdown: data.branchesBreakdown || [],
      });
    } catch (err: any) {
      console.error('Consolidated Branch Report Error:', err);
      setError(
        err?.message ||
          (isBn ? 'রিপোর্ট লোড করতে সমস্যা হয়েছে।' : 'Failed to load consolidated report.')
      );
    } finally {
      setLoading(false);
    }
  }, [madrasah?.id, selectedMonth, selectedDate, isBn]);

  useEffect(() => {
    if (isOpen && madrasah?.id) {
      fetchReport();
    }
  }, [isOpen, madrasah?.id, fetchReport]);

  const handleExportPdf = async () => {
    if (!report || exportingPdf) return;
    setExportingPdf(true);
    setError('');
    try {
      await generateConsolidatedBranchReportPDF(madrasah, report, lang);
    } catch (err: any) {
      console.error('Consolidated PDF export error:', err);
      setError(
        isBn
          ? 'PDF ডাউনলোড করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
          : 'Failed to export PDF report. Please try again.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleSwitch = (branchId: string) => {
    if (!onSwitchBranch) return;
    onSwitchBranch(branchId);
    onClose();
  };

  if (!isOpen) return null;

  const totals = report?.summaryTotals;
  const branches: ConsolidatedBranchBreakdown[] = report?.branchesBreakdown || [];
  const maxBranchIncome = Math.max(
    1,
    ...branches.map((b) => Math.max(0, Number(b.financials.totalIncome) || 0))
  );
  const currentActiveId = activeBranchId || madrasah?.id;

  return createPortal(
    <div
      className="fixed inset-0 z-[9996] bg-slate-950/75 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200 font-noto"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-6xl h-[95dvh] sm:h-auto sm:max-h-[92dvh] rounded-t-[2rem] sm:rounded-[2.25rem] border shadow-2xl flex flex-col overflow-hidden ${
          isDark
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-slate-50 border-slate-200 text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header Bar */}
        <div
          className={`px-4 sm:px-7 py-4 sm:py-5 border-b flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0 ${
            isDark
              ? 'bg-slate-950/70 border-slate-800'
              : 'bg-white border-slate-200/80'
          }`}
        >
          <div className="flex items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-600/25 shrink-0">
                <BarChart3 size={22} />
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-xl font-black tracking-tight truncate">
                  {isBn ? 'সকল শাখার সমন্বিত ড্যাশবোর্ড ও রিপোর্ট' : 'Multi-Branch Consolidated Dashboard'}
                </h2>
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400 truncate">
                  {madrasah?.name}
                  {totals
                    ? ` • ${toLocaleDigits(totals.totalBranches, lang)} ${
                        isBn ? 'টি ক্যাম্পাস' : 'Campuses'
                      }`
                    : ''}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className={`lg:hidden w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>

          {/* Filter & Action Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <label
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold ${
                isDark ? 'bg-slate-800/80 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <Calendar size={14} className="text-blue-500 shrink-0" />
              <span className="text-[10px] uppercase tracking-wider text-slate-400 hidden sm:inline">
                {isBn ? 'মাস' : 'Month'}
              </span>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-transparent outline-none font-bold text-xs cursor-pointer"
              />
            </label>

            <label
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold ${
                isDark ? 'bg-slate-800/80 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />
              <span className="text-[10px] uppercase tracking-wider text-slate-400 hidden sm:inline">
                {isBn ? 'হাজিরা' : 'Date'}
              </span>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent outline-none font-bold text-xs cursor-pointer"
              />
            </label>

            <button
              type="button"
              onClick={fetchReport}
              disabled={loading}
              className={`px-3 py-2 rounded-xl border text-xs font-black flex items-center gap-1.5 transition-all active:scale-95 ${
                isDark
                  ? 'bg-slate-800 border-slate-700 hover:bg-slate-700 text-slate-200'
                  : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-700'
              }`}
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportPdf}
              disabled={loading || exportingPdf || !report || branches.length === 0}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 shadow-md shadow-blue-600/25 transition-all active:scale-95"
            >
              {exportingPdf ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}
              <span>{isBn ? 'PDF রিপোর্ট' : 'Export PDF'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className={`hidden lg:flex w-9 h-9 rounded-full items-center justify-center transition-colors ${
                isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {error && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs sm:text-sm font-bold flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertCircle size={18} className="shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={fetchReport}
                className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-black shrink-0"
              >
                {isBn ? 'পুনরায় চেষ্টা' : 'Retry'}
              </button>
            </div>
          )}

          {loading && !report ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
              <Loader2 size={32} className="animate-spin text-blue-500" />
              <p className="text-xs sm:text-sm font-bold">
                {isBn ? 'সকল শাখার তথ্য একত্রিত করা হচ্ছে...' : 'Aggregating statistics across all branches...'}
              </p>
            </div>
          ) : totals ? (
            <>
              {/* Active Period Subtitle */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-500 dark:text-slate-400 px-1">
                <span>
                  {isBn
                    ? `আর্থিক হিসাব: ${formatConsolidatedMonth(report.month, lang)} • হাজিরা তারিখ: ${formatConsolidatedDate(report.date, lang)}`
                    : `Financials: ${formatConsolidatedMonth(report.month, lang)} • Attendance Date: ${formatConsolidatedDate(report.date, lang)}`}
                </span>
                <span className="tabular-nums">
                  {isBn
                    ? `মোট শ্রেণি: ${toLocaleDigits(totals.totalClasses, lang)} টি`
                    : `Total Classes: ${totals.totalClasses}`}
                </span>
              </div>

              {/* Top 6 KPI Summary Cards */}
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                {/* 1. Total Students */}
                <div
                  className={`p-4 rounded-2xl border ${
                    isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {isBn ? 'মোট শিক্ষার্থী' : 'Total Students'}
                    </span>
                    <div className="w-8 h-8 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                      <Users size={16} />
                    </div>
                  </div>
                  <div className="text-xl sm:text-2xl font-black tabular-nums text-blue-700 dark:text-blue-300">
                    {toLocaleDigits(totals.totalStudents.toLocaleString('en-US'), lang)}
                  </div>
                  <p className="text-[10px] font-bold text-slate-400 mt-1 tabular-nums">
                    {isBn
                      ? `${toLocaleDigits(totals.totalBranches, lang)} ক্যাম্পাস • ${toLocaleDigits(totals.totalClasses, lang)} শ্রেণি`
                      : `${totals.totalBranches} Campuses • ${totals.totalClasses} Classes`}
                  </p>
                </div>

                {/* 2. Total Teachers */}
                <div
                  className={`p-4 rounded-2xl border ${
                    isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {isBn ? 'মোট শিক্ষক' : 'Total Teachers'}
                    </span>
                    <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                      <GraduationCap size={16} />
                    </div>
                  </div>
                  <div className="text-xl sm:text-2xl font-black tabular-nums text-purple-700 dark:text-purple-300">
                    {toLocaleDigits(totals.totalTeachers.toLocaleString('en-US'), lang)}
                  </div>
                  <p className="text-[10px] font-bold text-slate-400 mt-1 tabular-nums">
                    {isBn
                      ? `উপস্থিত: ${toLocaleDigits(totals.teacherPresent, lang)} (${toLocaleDigits(totals.teacherAttendancePct, lang)}%)`
                      : `Present: ${totals.teacherPresent} (${totals.teacherAttendancePct}%)`}
                  </p>
                </div>

                {/* 3. Today's Attendance % */}
                <div
                  className={`p-4 rounded-2xl border ${
                    isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {isBn ? 'আজকের উপস্থিতি' : "Today's Att."}
                    </span>
                    <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                      <CheckCircle2 size={16} />
                    </div>
                  </div>
                  <div className="text-xl sm:text-2xl font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                    {toLocaleDigits(totals.studentAttendancePct, lang)}%
                  </div>
                  <p className="text-[10px] font-bold text-slate-400 mt-1 tabular-nums">
                    {isBn
                      ? `উ: ${toLocaleDigits(totals.studentPresent, lang)} • অ: ${toLocaleDigits(totals.studentAbsent, lang)}`
                      : `P: ${totals.studentPresent} • A: ${totals.studentAbsent}`}
                  </p>
                </div>

                {/* 4. Monthly Income */}
                <div
                  className={`p-4 rounded-2xl border ${
                    isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {isBn ? 'মোট মাসিক আয়' : 'Monthly Income'}
                    </span>
                    <div className="w-8 h-8 rounded-xl bg-green-500/10 text-green-600 dark:text-green-400 flex items-center justify-center">
                      <TrendingUp size={16} />
                    </div>
                  </div>
                  <div className="text-lg sm:text-xl font-black tabular-nums text-green-600 dark:text-green-400 truncate">
                    {formatConsolidatedMoney(totals.totalIncome, lang)}
                  </div>
                  <p className="text-[10px] font-bold text-slate-400 mt-1 tabular-nums truncate">
                    {isBn
                      ? `ফি আদায়: ${formatConsolidatedMoney(totals.totalFeeCollected, lang)}`
                      : `Fees: ${formatConsolidatedMoney(totals.totalFeeCollected, lang)}`}
                  </p>
                </div>

                {/* 5. Monthly Expense */}
                <div
                  className={`p-4 rounded-2xl border ${
                    isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {isBn ? 'মোট মাসিক ব্যয়' : 'Monthly Expense'}
                    </span>
                    <div className="w-8 h-8 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                      <TrendingDown size={16} />
                    </div>
                  </div>
                  <div className="text-lg sm:text-xl font-black tabular-nums text-rose-600 dark:text-rose-400 truncate">
                    {formatConsolidatedMoney(totals.totalExpense, lang)}
                  </div>
                  <p className="text-[10px] font-bold text-slate-400 mt-1 truncate">
                    {formatConsolidatedMonth(report.month, lang)}
                  </p>
                </div>

                {/* 6. Net Balance */}
                <div
                  className={`p-4 rounded-2xl border ${
                    isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {isBn ? 'নিট ব্যালেন্স' : 'Net Balance'}
                    </span>
                    <div className="w-8 h-8 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                      <Wallet size={16} />
                    </div>
                  </div>
                  <div
                    className={`text-lg sm:text-xl font-black tabular-nums truncate ${
                      totals.netBalance >= 0
                        ? 'text-indigo-600 dark:text-indigo-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatConsolidatedMoney(totals.netBalance, lang)}
                  </div>
                  <p className="text-[10px] font-bold text-slate-400 mt-1 tabular-nums truncate">
                    {toLocaleDigits(totals.totalSmsBalance, lang)} SMS • ৳{' '}
                    {toLocaleDigits(totals.totalVoiceBalance.toFixed(0), lang)}
                  </p>
                </div>
              </div>

              {/* Visual Progress Bars Comparison */}
              {branches.length > 0 && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Attendance Comparison Bars */}
                  <div
                    className={`p-4 sm:p-5 rounded-2xl border space-y-3.5 ${
                      isDark ? 'bg-slate-800/50 border-slate-700/80' : 'bg-white border-slate-200/80 shadow-sm'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs sm:text-sm font-black flex items-center gap-2">
                        <CheckCircle2 size={16} className="text-emerald-500" />
                        <span>{isBn ? 'শাখাভিত্তিক আজকের হাজিরা তুলনা' : "Branch Attendance Comparison"}</span>
                      </h3>
                      <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                        {formatConsolidatedDate(report.date, lang)}
                      </span>
                    </div>
                    <div className="space-y-3">
                      {branches.map((b) => {
                        const pct = Math.min(100, Math.max(0, b.attendance.studentAttendancePct));
                        return (
                          <div key={b.id} className="space-y-1">
                            <div className="flex items-center justify-between text-xs font-bold gap-2">
                              <span className="truncate flex items-center gap-1.5">
                                <span className="truncate">{b.name}</span>
                                {b.isMain && (
                                  <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-blue-500/15 text-blue-600 dark:text-blue-400 shrink-0">
                                    {isBn ? 'মূল' : 'Main'}
                                  </span>
                                )}
                              </span>
                              <span className="tabular-nums shrink-0 text-emerald-600 dark:text-emerald-400">
                                {toLocaleDigits(pct, lang)}% ({toLocaleDigits(b.attendance.studentPresent, lang)}/
                                {toLocaleDigits(b.totalStudents, lang)})
                              </span>
                            </div>
                            <div className="h-2.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-700 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${
                                  pct >= 80
                                    ? 'bg-emerald-500'
                                    : pct >= 50
                                    ? 'bg-amber-500'
                                    : 'bg-rose-500'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Monthly Income Comparison Bars */}
                  <div
                    className={`p-4 sm:p-5 rounded-2xl border space-y-3.5 ${
                      isDark ? 'bg-slate-800/50 border-slate-700/80' : 'bg-white border-slate-200/80 shadow-sm'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs sm:text-sm font-black flex items-center gap-2">
                        <TrendingUp size={16} className="text-blue-500" />
                        <span>{isBn ? 'শাখাভিত্তিক মাসিক আয় ও ব্যয় তুলনা' : 'Branch Monthly Revenue Comparison'}</span>
                      </h3>
                      <span className="text-[11px] font-bold text-slate-400">
                        {formatConsolidatedMonth(report.month, lang)}
                      </span>
                    </div>
                    <div className="space-y-3">
                      {branches.map((b) => {
                        const incWidth = Math.min(
                          100,
                          Math.round((Math.max(0, b.financials.totalIncome) / maxBranchIncome) * 100)
                        );
                        return (
                          <div key={b.id} className="space-y-1">
                            <div className="flex items-center justify-between text-xs font-bold gap-2">
                              <span className="truncate flex items-center gap-1.5">
                                <span className="truncate">{b.name}</span>
                                {b.isMain && (
                                  <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-blue-500/15 text-blue-600 dark:text-blue-400 shrink-0">
                                    {isBn ? 'মূল' : 'Main'}
                                  </span>
                                )}
                              </span>
                              <span className="tabular-nums shrink-0 text-blue-600 dark:text-blue-400">
                                {formatConsolidatedMoney(b.financials.totalIncome, lang)}
                                <span className="text-slate-400 font-normal mx-1">/</span>
                                <span className="text-rose-500">
                                  {formatConsolidatedMoney(b.financials.totalExpense, lang)}
                                </span>
                              </span>
                            </div>
                            <div className="h-2.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-700 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-blue-600 to-indigo-500 transition-all duration-500"
                                style={{ width: `${incWidth}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Branch-by-Branch Detailed Comparison Table (Desktop) */}
              <div
                className={`hidden md:block rounded-2xl border overflow-hidden ${
                  isDark ? 'bg-slate-800/40 border-slate-700/80' : 'bg-white border-slate-200/80 shadow-sm'
                }`}
              >
                <div className="px-5 py-3.5 border-b border-slate-200/70 dark:border-slate-700/80 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Layers size={16} className="text-blue-500" />
                    <h3 className="text-sm font-black">
                      {isBn ? 'শাখাভিত্তিক বিস্তারিত তুলনামূলক তালিকা' : 'Detailed Branch-by-Branch Breakdown'}
                    </h3>
                  </div>
                  <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                    {toLocaleDigits(branches.length, lang)} {isBn ? 'টি ক্যাম্পাস' : 'Campuses'}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr
                        className={
                          isDark
                            ? 'bg-slate-900/80 text-slate-300 border-b border-slate-700'
                            : 'bg-slate-50 text-slate-600 border-b border-slate-200'
                        }
                      >
                        <th className="py-3 px-4 font-black">{isBn ? 'ক্যাম্পাস / শাখা' : 'Campus / Branch'}</th>
                        <th className="py-3 px-3 font-black text-center">{isBn ? 'শিক্ষার্থী' : 'Students'}</th>
                        <th className="py-3 px-3 font-black text-center">{isBn ? 'শিক্ষক' : 'Teachers'}</th>
                        <th className="py-3 px-3 font-black text-center">{isBn ? 'শ্রেণি' : 'Classes'}</th>
                        <th className="py-3 px-3 font-black text-center">{isBn ? 'শিক্ষার্থী হাজিরা' : 'Student Att.'}</th>
                        <th className="py-3 px-3 font-black text-center">{isBn ? 'শিক্ষক হাজিরা' : 'Teacher Att.'}</th>
                        <th className="py-3 px-3 font-black text-right">{isBn ? 'মাসিক আয়' : 'Income'}</th>
                        <th className="py-3 px-3 font-black text-right">{isBn ? 'ফি আদায়' : 'Fee Coll.'}</th>
                        <th className="py-3 px-3 font-black text-right">{isBn ? 'মাসিক ব্যয়' : 'Expense'}</th>
                        <th className="py-3 px-3 font-black text-right">{isBn ? 'নিট ব্যালেন্স' : 'Net'}</th>
                        <th className="py-3 px-3 font-black text-center">{isBn ? 'SMS / ভয়েস' : 'Wallet'}</th>
                        {onSwitchBranch && (
                          <th className="py-3 px-4 font-black text-right">{isBn ? 'অ্যাকশন' : 'Action'}</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/60 tabular-nums">
                      {branches.map((b) => {
                        const isActive = currentActiveId === b.id;
                        return (
                          <tr
                            key={b.id}
                            className={`transition-colors ${
                              b.isMain
                                ? isDark
                                  ? 'bg-blue-950/25 hover:bg-blue-950/40'
                                  : 'bg-blue-50/50 hover:bg-blue-50'
                                : isDark
                                ? 'hover:bg-slate-800/70'
                                : 'hover:bg-slate-50/80'
                            }`}
                          >
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-2">
                                <div
                                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                                    b.isMain
                                      ? 'bg-blue-600 text-white'
                                      : isDark
                                      ? 'bg-slate-700 text-slate-300'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  <Building2 size={15} />
                                </div>
                                <div className="min-w-0">
                                  <div className="font-black text-xs flex items-center gap-1.5">
                                    <span className="truncate max-w-[175px]">{b.name}</span>
                                    {b.isMain && (
                                      <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                        {isBn ? 'মূল' : 'Main'}
                                      </span>
                                    )}
                                    {isActive && (
                                      <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-blue-600 text-white">
                                        {isBn ? 'চালু' : 'Active'}
                                      </span>
                                    )}
                                  </div>
                                  {b.address && (
                                    <div className="text-[10px] text-slate-400 truncate max-w-[200px]">
                                      {b.address}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-center font-black">
                              {toLocaleDigits(b.totalStudents, lang)}
                            </td>
                            <td className="py-3.5 px-3 text-center font-bold">
                              {toLocaleDigits(b.totalTeachers, lang)}
                            </td>
                            <td className="py-3.5 px-3 text-center font-bold text-slate-500 dark:text-slate-400">
                              {toLocaleDigits(b.totalClasses, lang)}
                            </td>
                            <td className="py-3.5 px-3 text-center">
                              <div
                                className={`font-black ${
                                  b.attendance.studentAttendancePct >= 75
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {toLocaleDigits(b.attendance.studentAttendancePct, lang)}%
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {isBn
                                  ? `উ:${toLocaleDigits(b.attendance.studentPresent, lang)} অ:${toLocaleDigits(b.attendance.studentAbsent, lang)}`
                                  : `P:${b.attendance.studentPresent} A:${b.attendance.studentAbsent}`}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-center">
                              <div className="font-bold">
                                {toLocaleDigits(b.attendance.teacherPresent, lang)}/
                                {toLocaleDigits(b.totalTeachers, lang)}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {isBn
                                  ? `লে:${toLocaleDigits(b.attendance.teacherLate, lang)} অ:${toLocaleDigits(b.attendance.teacherAbsent, lang)}`
                                  : `L:${b.attendance.teacherLate} A:${b.attendance.teacherAbsent}`}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                              {formatConsolidatedMoney(b.financials.totalIncome, lang)}
                            </td>
                            <td className="py-3.5 px-3 text-right font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                              {formatConsolidatedMoney(b.financials.totalFeeCollected, lang)}
                            </td>
                            <td className="py-3.5 px-3 text-right font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                              {formatConsolidatedMoney(b.financials.totalExpense, lang)}
                            </td>
                            <td
                              className={`py-3.5 px-3 text-right font-black whitespace-nowrap ${
                                b.financials.netBalance >= 0
                                  ? 'text-indigo-600 dark:text-indigo-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {formatConsolidatedMoney(b.financials.netBalance, lang)}
                            </td>
                            <td className="py-3.5 px-3 text-center">
                              {b.wallet.isSharedPool ? (
                                <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-[10px] font-bold text-slate-500 dark:text-slate-300">
                                  {isBn ? 'শেয়ার্ড পুল' : 'Shared Pool'}
                                </span>
                              ) : (
                                <div className="text-[10px] leading-tight">
                                  <div className="font-black text-blue-600 dark:text-blue-400">
                                    {toLocaleDigits(b.wallet.sms_balance, lang)} SMS
                                  </div>
                                  <div className="font-bold text-slate-500 dark:text-slate-400">
                                    ৳ {toLocaleDigits(b.wallet.balance.toFixed(0), lang)}
                                  </div>
                                </div>
                              )}
                            </td>
                            {onSwitchBranch && (
                              <td className="py-3.5 px-4 text-right">
                                <button
                                  type="button"
                                  disabled={isActive}
                                  onClick={() => handleSwitch(b.id)}
                                  className={`px-3 py-1.5 rounded-xl text-[11px] font-black inline-flex items-center gap-1 transition-all active:scale-95 ${
                                    isActive
                                      ? isDark
                                        ? 'bg-slate-700/60 text-slate-400 cursor-default'
                                        : 'bg-slate-100 text-slate-400 cursor-default'
                                      : 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm'
                                  }`}
                                >
                                  <span>{isActive ? (isBn ? 'সক্রিয়' : 'Current') : isBn ? 'সুইচ করুন' : 'Switch'}</span>
                                  {!isActive && <ArrowRight size={12} />}
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr
                        className={`font-black border-t-2 tabular-nums ${
                          isDark
                            ? 'bg-slate-900 border-slate-700 text-white'
                            : 'bg-slate-100 border-slate-300 text-slate-900'
                        }`}
                      >
                        <td className="py-3.5 px-4">
                          {isBn
                            ? `সর্বমোট (${toLocaleDigits(totals.totalBranches, lang)} টি ক্যাম্পাস)`
                            : `Grand Total (${totals.totalBranches} Campuses)`}
                        </td>
                        <td className="py-3.5 px-3 text-center">{toLocaleDigits(totals.totalStudents, lang)}</td>
                        <td className="py-3.5 px-3 text-center">{toLocaleDigits(totals.totalTeachers, lang)}</td>
                        <td className="py-3.5 px-3 text-center">{toLocaleDigits(totals.totalClasses, lang)}</td>
                        <td className="py-3.5 px-3 text-center text-emerald-600 dark:text-emerald-400">
                          {toLocaleDigits(totals.studentAttendancePct, lang)}%
                        </td>
                        <td className="py-3.5 px-3 text-center">
                          {toLocaleDigits(totals.teacherPresent, lang)}/{toLocaleDigits(totals.totalTeachers, lang)}
                        </td>
                        <td className="py-3.5 px-3 text-right text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                          {formatConsolidatedMoney(totals.totalIncome, lang)}
                        </td>
                        <td className="py-3.5 px-3 text-right text-blue-600 dark:text-blue-400 whitespace-nowrap">
                          {formatConsolidatedMoney(totals.totalFeeCollected, lang)}
                        </td>
                        <td className="py-3.5 px-3 text-right text-rose-600 dark:text-rose-400 whitespace-nowrap">
                          {formatConsolidatedMoney(totals.totalExpense, lang)}
                        </td>
                        <td
                          className={`py-3.5 px-3 text-right whitespace-nowrap ${
                            totals.netBalance >= 0
                              ? 'text-indigo-600 dark:text-indigo-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatConsolidatedMoney(totals.netBalance, lang)}
                        </td>
                        <td className="py-3.5 px-3 text-center text-[10px]">
                          <div>{toLocaleDigits(totals.totalSmsBalance, lang)} SMS</div>
                          <div>৳ {toLocaleDigits(totals.totalVoiceBalance.toFixed(0), lang)}</div>
                        </td>
                        {onSwitchBranch && <td />}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* Mobile Branch Cards */}
              <div className="md:hidden space-y-3">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-400 px-1">
                  {isBn ? 'শাখাভিত্তিক বিস্তারিত বিবরণ' : 'Branch-by-Branch Breakdown'}
                </h3>
                {branches.map((b) => {
                  const isActive = currentActiveId === b.id;
                  return (
                    <div
                      key={b.id}
                      className={`p-4 rounded-2xl border space-y-3 tabular-nums ${
                        b.isMain
                          ? isDark
                            ? 'bg-blue-950/30 border-blue-500/30'
                            : 'bg-blue-50/50 border-blue-200'
                          : isDark
                          ? 'bg-slate-800/60 border-slate-700'
                          : 'bg-white border-slate-200 shadow-sm'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="font-black text-sm truncate">{b.name}</h4>
                            {b.isMain && (
                              <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                {isBn ? 'মূল ক্যাম্পাস' : 'Main'}
                              </span>
                            )}
                            {isActive && (
                              <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-blue-600 text-white">
                                {isBn ? 'চালু' : 'Active'}
                              </span>
                            )}
                          </div>
                          {b.address && <p className="text-[11px] text-slate-400 truncate mt-0.5">{b.address}</p>}
                        </div>
                        {onSwitchBranch && !isActive && (
                          <button
                            type="button"
                            onClick={() => handleSwitch(b.id)}
                            className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-[11px] font-black flex items-center gap-1 shrink-0 active:scale-95"
                          >
                            <span>{isBn ? 'সুইচ' : 'Switch'}</span>
                            <ArrowRight size={12} />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className={`p-2 rounded-xl ${isDark ? 'bg-slate-900/60' : 'bg-slate-50'}`}>
                          <div className="text-[10px] font-bold text-slate-400">{isBn ? 'শিক্ষার্থী' : 'Students'}</div>
                          <div className="text-sm font-black">{toLocaleDigits(b.totalStudents, lang)}</div>
                        </div>
                        <div className={`p-2 rounded-xl ${isDark ? 'bg-slate-900/60' : 'bg-slate-50'}`}>
                          <div className="text-[10px] font-bold text-slate-400">{isBn ? 'শিক্ষক' : 'Teachers'}</div>
                          <div className="text-sm font-black">{toLocaleDigits(b.totalTeachers, lang)}</div>
                        </div>
                        <div className={`p-2 rounded-xl ${isDark ? 'bg-slate-900/60' : 'bg-slate-50'}`}>
                          <div className="text-[10px] font-bold text-slate-400">{isBn ? 'হাজিরা' : 'Att.'}</div>
                          <div className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                            {toLocaleDigits(b.attendance.studentAttendancePct, lang)}%
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className={`p-2.5 rounded-xl ${isDark ? 'bg-slate-900/60' : 'bg-emerald-50/60'}`}>
                          <div className="text-[10px] font-bold text-slate-400">{isBn ? 'মাসিক আয় (ফি)' : 'Income (Fee)'}</div>
                          <div className="font-black text-emerald-600 dark:text-emerald-400">
                            {formatConsolidatedMoney(b.financials.totalIncome, lang)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {isBn ? 'ফি: ' : 'Fee: '}
                            {formatConsolidatedMoney(b.financials.totalFeeCollected, lang)}
                          </div>
                        </div>
                        <div className={`p-2.5 rounded-xl ${isDark ? 'bg-slate-900/60' : 'bg-rose-50/60'}`}>
                          <div className="text-[10px] font-bold text-slate-400">{isBn ? 'ব্যয় / নিট' : 'Expense / Net'}</div>
                          <div className="font-black text-rose-600 dark:text-rose-400">
                            {formatConsolidatedMoney(b.financials.totalExpense, lang)}
                          </div>
                          <div className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                            {isBn ? 'নিট: ' : 'Net: '}
                            {formatConsolidatedMoney(b.financials.netBalance, lang)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                        <span>
                          {isBn
                            ? `শিক্ষক হাজিরা: ${toLocaleDigits(b.attendance.teacherPresent, lang)}/${toLocaleDigits(b.totalTeachers, lang)}`
                            : `Teacher Att: ${b.attendance.teacherPresent}/${b.totalTeachers}`}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1">
                            <Smartphone size={11} className="text-blue-500" />
                            {b.wallet.isSharedPool
                              ? isBn
                                ? 'শেয়ার্ড'
                                : 'Shared'
                              : `${toLocaleDigits(b.wallet.sms_balance, lang)} SMS`}
                          </span>
                          {!b.wallet.isSharedPool && (
                            <span className="inline-flex items-center gap-1">
                              <PhoneCall size={11} className="text-emerald-500" />৳{' '}
                              {toLocaleDigits(b.wallet.balance.toFixed(0), lang)}
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
};
