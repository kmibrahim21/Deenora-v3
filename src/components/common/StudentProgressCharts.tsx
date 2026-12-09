import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { TrendingUp, TrendingDown, Award, CalendarCheck, Minus, Loader2 } from 'lucide-react';
import { toBnDigit } from '../../utils/calendarUtils';

export interface ExamProgressPoint {
  examName: string;
  percentage: number;
  obtained: number;
  fullMarks: number;
  grade?: string;
  date?: string;
}

export interface AttendanceProgressPoint {
  monthLabel: string;
  monthKey: string;
  percentage: number;
  presentDays: number;
  absentDays: number;
  lateDays: number;
  totalDays: number;
}

interface StudentProgressChartsProps {
  examSeries: ExamProgressPoint[];
  attendanceSeries: AttendanceProgressPoint[];
  lang: 'bn' | 'en';
  isDark?: boolean;
  isLoading?: boolean;
  compact?: boolean;
}

const BN_MONTH_SHORT = ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'];
const EN_MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function buildLastSixMonthsAttendanceSeries(
  rows: Array<{ date?: string | null; status?: string | null }>,
  lang: 'bn' | 'en'
): AttendanceProgressPoint[] {
  const now = new Date();
  const months: { monthKey: string; monthLabel: string; presentDays: number; absentDays: number; lateDays: number; halfDays: number; totalDays: number }[] = [];
  const monthMap = new Map<string, number>();

  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const year = d.getFullYear();
    const month = d.getMonth();
    const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
    const monthLabel = lang === 'bn' ? BN_MONTH_SHORT[month] : EN_MONTH_SHORT[month];
    monthMap.set(monthKey, months.length);
    months.push({
      monthKey,
      monthLabel,
      presentDays: 0,
      absentDays: 0,
      lateDays: 0,
      halfDays: 0,
      totalDays: 0,
    });
  }

  (rows || []).forEach((row) => {
    if (!row?.date) return;
    const key = String(row.date).slice(0, 7);
    const idx = monthMap.get(key);
    if (idx === undefined) return;
    const status = String(row.status || '').toLowerCase();
    const bucket = months[idx];
    if (status === 'present') {
      bucket.presentDays += 1;
      bucket.totalDays += 1;
    } else if (status === 'late') {
      bucket.lateDays += 1;
      bucket.totalDays += 1;
    } else if (status === 'absent') {
      bucket.absentDays += 1;
      bucket.totalDays += 1;
    } else if (status === 'half_day') {
      bucket.halfDays += 1;
      bucket.totalDays += 1;
    }
  });

  return months.map((m) => {
    const attended = m.presentDays + m.lateDays + m.halfDays * 0.5;
    const percentage = m.totalDays > 0 ? Math.min(100, Math.max(0, Math.round((attended / m.totalDays) * 100))) : 0;
    return {
      monthLabel: m.monthLabel,
      monthKey: m.monthKey,
      percentage,
      presentDays: m.presentDays,
      absentDays: m.absentDays,
      lateDays: m.lateDays,
      totalDays: m.totalDays,
    };
  });
}

const fmtNum = (val: number | string, lang: 'bn' | 'en') => (lang === 'bn' ? toBnDigit(val) : String(val));

export const StudentProgressCharts: React.FC<StudentProgressChartsProps> = ({
  examSeries,
  attendanceSeries,
  lang,
  isDark = false,
  isLoading = false,
  compact = false,
}) => {
  const isBn = lang === 'bn';

  const stats = useMemo(() => {
    const examCount = examSeries.length;
    const examAvg =
      examCount > 0
        ? Math.round(examSeries.reduce((acc, cur) => acc + (Number(cur.percentage) || 0), 0) / examCount)
        : 0;

    const latestExam = examCount > 0 ? examSeries[examCount - 1] : null;
    const prevExam = examCount > 1 ? examSeries[examCount - 2] : null;
    const examDelta =
      latestExam && prevExam ? Math.round((latestExam.percentage || 0) - (prevExam.percentage || 0)) : null;

    let totalAttDays = 0;
    let attendedWeighted = 0;
    attendanceSeries.forEach((m) => {
      totalAttDays += m.totalDays;
      const monthWeighted = (m.percentage / 100) * m.totalDays;
      attendedWeighted += monthWeighted;
    });
    const overallAttPct = totalAttDays > 0 ? Math.round((attendedWeighted / totalAttDays) * 100) : 0;

    let statusTone: 'emerald' | 'blue' | 'amber' | 'slate' = 'slate';
    let statusLabel = isBn ? 'তথ্য নেই' : 'No Data';

    if (examCount > 0 || totalAttDays > 0) {
      const hasLowAtt = totalAttDays > 0 && overallAttPct < 65;
      const hasLowExam = examCount > 0 && examAvg < 45;
      const hasSharpDrop = examDelta !== null && examDelta <= -10;

      if (hasLowAtt || hasLowExam || hasSharpDrop) {
        statusTone = 'amber';
        statusLabel = isBn ? 'বিশেষ নজর প্রয়োজন' : 'Needs Attention';
      } else if (
        (examCount > 0 && (examAvg >= 75 || (examDelta !== null && examDelta >= 5))) ||
        (totalAttDays > 0 && overallAttPct >= 85 && examCount === 0)
      ) {
        statusTone = 'emerald';
        statusLabel = isBn ? 'উন্নতি করছে' : 'Improving';
      } else {
        statusTone = 'blue';
        statusLabel = isBn ? 'স্থিতিশীল' : 'Steady';
      }
    }

    return {
      examCount,
      examAvg,
      examDelta,
      totalAttDays,
      overallAttPct,
      statusTone,
      statusLabel,
    };
  }, [examSeries, attendanceSeries, isBn]);

  const hasAttendanceData = useMemo(
    () => attendanceSeries.some((m) => m.totalDays > 0),
    [attendanceSeries]
  );

  const chartExamData = useMemo(
    () =>
      examSeries.map((pt) => ({
        ...pt,
        shortName: pt.examName.length > 14 ? `${pt.examName.slice(0, 12)}…` : pt.examName,
      })),
    [examSeries]
  );

  const gridColor = isDark ? '#1e293b' : '#f1f5f9';
  const axisTickColor = isDark ? '#94a3b8' : '#64748b';

  const statusClasses =
    stats.statusTone === 'emerald'
      ? isDark
        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
        : 'bg-emerald-50 border-emerald-200 text-emerald-700'
      : stats.statusTone === 'amber'
      ? isDark
        ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
        : 'bg-amber-50 border-amber-200 text-amber-700'
      : stats.statusTone === 'blue'
      ? isDark
        ? 'bg-blue-500/10 border-blue-500/20 text-blue-400'
        : 'bg-blue-50 border-blue-200 text-blue-700'
      : isDark
      ? 'bg-slate-800 border-slate-700 text-slate-400'
      : 'bg-slate-50 border-slate-200 text-slate-600';

  if (isLoading) {
    return (
      <div className="space-y-3 py-4">
        <div className="flex items-center justify-center gap-2 text-xs font-bold text-slate-400 font-noto">
          <Loader2 size={16} className="animate-spin text-blue-500" />
          <span>{isBn ? 'প্রগ্রেস গ্রাফ লোড হচ্ছে...' : 'Loading progress charts...'}</span>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className={`h-16 rounded-xl animate-pulse ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}
            />
          ))}
        </div>
        <div className={`grid grid-cols-1 ${compact ? '' : 'lg:grid-cols-2'} gap-4`}>
          <div className={`h-48 rounded-2xl animate-pulse ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
          <div className={`h-48 rounded-2xl animate-pulse ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 font-noto">
      {/* Top 3 Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {/* Metric 1: Exam Average */}
        <div
          className={`p-3.5 rounded-xl border ${
            isDark ? 'bg-slate-800/70 border-slate-700/80' : 'bg-slate-50/70 border-slate-200/80'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              {isBn ? 'পরীক্ষার গড় নম্বর' : 'Exam Average'}
            </span>
            <Award size={15} className="text-blue-600 shrink-0" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
            <span
              className={`text-xl font-black tabular-nums ${
                isDark ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              {stats.examCount > 0 ? `${fmtNum(stats.examAvg, lang)}%` : '—'}
            </span>
            {stats.examDelta !== null && (
              <span
                className={`inline-flex items-center gap-0.5 text-[11px] font-bold px-1.5 py-0.5 rounded-md tabular-nums ${
                  stats.examDelta > 0
                    ? isDark
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-emerald-50 text-emerald-700'
                    : stats.examDelta < 0
                    ? isDark
                      ? 'bg-rose-500/15 text-rose-400'
                      : 'bg-rose-50 text-rose-700'
                    : isDark
                    ? 'bg-slate-700 text-slate-300'
                    : 'bg-slate-200/70 text-slate-600'
                }`}
              >
                {stats.examDelta > 0 ? (
                  <TrendingUp size={11} />
                ) : stats.examDelta < 0 ? (
                  <TrendingDown size={11} />
                ) : (
                  <Minus size={11} />
                )}
                {stats.examDelta > 0 ? '+' : ''}
                {fmtNum(stats.examDelta, lang)}%
              </span>
            )}
          </div>
          <p className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
            {stats.examCount > 0
              ? isBn
                ? `মোট ${fmtNum(stats.examCount, lang)}টি পরীক্ষার ভিত্তিতে`
                : `Across ${stats.examCount} exam${stats.examCount > 1 ? 's' : ''}`
              : isBn
              ? 'কোনো পরীক্ষার ফলাফল নেই'
              : 'No published exams yet'}
          </p>
        </div>

        {/* Metric 2: Overall 6-Month Attendance */}
        <div
          className={`p-3.5 rounded-xl border ${
            isDark ? 'bg-slate-800/70 border-slate-700/80' : 'bg-slate-50/70 border-slate-200/80'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              {isBn ? 'সামগ্রিক উপস্থিতি (৬ মাস)' : 'Attendance (6 Months)'}
            </span>
            <CalendarCheck size={15} className="text-emerald-600 shrink-0" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-xl font-black tabular-nums ${
                isDark ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              {stats.totalAttDays > 0 ? `${fmtNum(stats.overallAttPct, lang)}%` : '—'}
            </span>
          </div>
          <p className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
            {stats.totalAttDays > 0
              ? isBn
                ? `মোট ${fmtNum(stats.totalAttDays, lang)} কার্যদিবসের হিসাব`
                : `${stats.totalAttDays} recorded days`
              : isBn
              ? 'কোনো হাজিরার তথ্য নেই'
              : 'No attendance records'}
          </p>
        </div>

        {/* Metric 3: Overall Status */}
        <div
          className={`p-3.5 rounded-xl border ${
            isDark ? 'bg-slate-800/70 border-slate-700/80' : 'bg-slate-50/70 border-slate-200/80'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              {isBn ? 'সার্বিক মূল্যায়ন' : 'Overall Status'}
            </span>
            <TrendingUp size={15} className="text-indigo-500 shrink-0" />
          </div>
          <div className="mt-2">
            <span className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-xs font-black ${statusClasses}`}>
              {stats.statusLabel}
            </span>
          </div>
          <p className="text-[10px] text-slate-400 mt-1">
            {isBn ? 'পরীক্ষা ও উপস্থিতির সমন্বিত অবস্থা' : 'Combined exam & attendance trend'}
          </p>
        </div>
      </div>

      {/* Charts Grid */}
      <div className={`grid grid-cols-1 ${compact ? 'md:grid-cols-2' : 'lg:grid-cols-2'} gap-4`}>
        {/* Chart 1: Exam Results Progression (AreaChart) */}
        <div
          className={`p-4 rounded-2xl border ${
            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-white border-slate-200/90'
          }`}
        >
          <div className="flex items-center justify-between mb-3">
            <div>
              <h4 className={`text-xs font-black ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                {isBn ? 'পরীক্ষার ফলাফলের ধারা' : 'Exam Results Trend'}
              </h4>
              <p className="text-[10px] text-slate-400">
                {isBn ? 'পূর্বের পরীক্ষা থেকে বর্তমান পরীক্ষা (%)' : 'Chronological score percentage (%)'}
              </p>
            </div>
          </div>

          {chartExamData.length === 0 ? (
            <div
              className={`h-48 rounded-xl border border-dashed flex items-center justify-center text-center px-4 ${
                isDark ? 'border-slate-800 text-slate-500' : 'border-slate-200 text-slate-400'
              }`}
            >
              <p className="text-xs font-semibold">
                {isBn ? 'এখনও কোনো পরীক্ষার ফলাফল পাওয়া যায়নি।' : 'No exam results available yet.'}
              </p>
            </div>
          ) : (
            <div className="w-full h-52 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartExamData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="studentExamAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis
                    dataKey="shortName"
                    tick={{ fontSize: 10, fill: axisTickColor, fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 75, 100]}
                    tickFormatter={(v) => `${fmtNum(v, lang)}%`}
                    tick={{ fontSize: 10, fill: axisTickColor, fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || !payload.length) return null;
                      const pt = payload[0].payload as ExamProgressPoint;
                      return (
                        <div
                          className={`p-2.5 rounded-xl border shadow-lg text-xs font-noto ${
                            isDark
                              ? 'bg-slate-900 border-slate-700 text-slate-100'
                              : 'bg-white border-slate-200 text-slate-800'
                          }`}
                        >
                          <p className="font-black text-[11px] mb-1">{pt.examName}</p>
                          <div className="space-y-0.5 text-[11px] tabular-nums">
                            <p>
                              <span className="text-slate-400">{isBn ? 'প্রাপ্ত নম্বর:' : 'Marks:'}</span>{' '}
                              <span className="font-bold">
                                {fmtNum(pt.obtained, lang)} / {fmtNum(pt.fullMarks, lang)}
                              </span>
                            </p>
                            <p>
                              <span className="text-slate-400">{isBn ? 'শতকরা:' : 'Percentage:'}</span>{' '}
                              <span className="font-black text-blue-600 dark:text-blue-400">
                                {fmtNum(pt.percentage, lang)}%
                              </span>
                            </p>
                            {pt.grade && (
                              <p>
                                <span className="text-slate-400">{isBn ? 'গ্রেড / বিভাগ:' : 'Grade:'}</span>{' '}
                                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                  {pt.grade}
                                </span>
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="percentage"
                    stroke="#2563EB"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#studentExamAreaGrad)"
                    dot={{ r: 4, fill: '#2563EB', strokeWidth: 2, stroke: isDark ? '#0f172a' : '#ffffff' }}
                    activeDot={{ r: 6, fill: '#1D4ED8', strokeWidth: 2, stroke: '#ffffff' }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 2: Last 6 Months Attendance (BarChart) */}
        <div
          className={`p-4 rounded-2xl border ${
            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-white border-slate-200/90'
          }`}
        >
          <div className="flex items-center justify-between mb-3">
            <div>
              <h4 className={`text-xs font-black ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                {isBn ? 'মাসভিত্তিক উপস্থিতির হার' : 'Monthly Attendance Rate'}
              </h4>
              <p className="text-[10px] text-slate-400">
                {isBn ? 'সর্বশেষ ৬ মাসের উপস্থিতি (%)' : 'Last 6 months attendance (%)'}
              </p>
            </div>
          </div>

          {!hasAttendanceData ? (
            <div
              className={`h-48 rounded-xl border border-dashed flex items-center justify-center text-center px-4 ${
                isDark ? 'border-slate-800 text-slate-500' : 'border-slate-200 text-slate-400'
              }`}
            >
              <p className="text-xs font-semibold">
                {isBn ? 'গত ৬ মাসের উপস্থিতির কোনো তথ্য নেই।' : 'No attendance records in the last 6 months.'}
              </p>
            </div>
          ) : (
            <div className="w-full h-52 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={attendanceSeries} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis
                    dataKey="monthLabel"
                    tick={{ fontSize: 10, fill: axisTickColor, fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 75, 100]}
                    tickFormatter={(v) => `${fmtNum(v, lang)}%`}
                    tick={{ fontSize: 10, fill: axisTickColor, fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(241, 245, 249, 0.7)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || !payload.length) return null;
                      const pt = payload[0].payload as AttendanceProgressPoint;
                      return (
                        <div
                          className={`p-2.5 rounded-xl border shadow-lg text-xs font-noto ${
                            isDark
                              ? 'bg-slate-900 border-slate-700 text-slate-100'
                              : 'bg-white border-slate-200 text-slate-800'
                          }`}
                        >
                          <p className="font-black text-[11px] mb-1">{pt.monthLabel}</p>
                          <div className="space-y-0.5 text-[11px] tabular-nums">
                            <p>
                              <span className="text-slate-400">{isBn ? 'উপস্থিত:' : 'Present:'}</span>{' '}
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                {fmtNum(pt.presentDays, lang)}
                              </span>
                            </p>
                            <p>
                              <span className="text-slate-400">{isBn ? 'দেরি:' : 'Late:'}</span>{' '}
                              <span className="font-bold text-amber-600 dark:text-amber-400">
                                {fmtNum(pt.lateDays, lang)}
                              </span>
                            </p>
                            <p>
                              <span className="text-slate-400">{isBn ? 'অনুপস্থিত:' : 'Absent:'}</span>{' '}
                              <span className="font-bold text-rose-600 dark:text-rose-400">
                                {fmtNum(pt.absentDays, lang)}
                              </span>
                            </p>
                            <p className="pt-0.5 border-t border-slate-100 dark:border-slate-800">
                              <span className="text-slate-400">{isBn ? 'উপস্থিতি হার:' : 'Rate:'}</span>{' '}
                              <span className="font-black text-blue-600 dark:text-blue-400">
                                {fmtNum(pt.percentage, lang)}%
                              </span>
                            </p>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="percentage"
                    fill="#10B981"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={36}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default StudentProgressCharts;
