import React from 'react';
import { Institution, Language, PayrollSettings } from '../../types';
import {
  PayrollTotalsSummary,
  TeacherPayrollRow,
  formatMoney,
  formatPayrollMonth,
  getWorkingDaysBasisLabel,
  toLocaleDigits,
} from '../../utils/payrollCalculator';
const PAYROLL_FONT_STACK = "'SolaimanLipi', 'Noto Sans Bengali', 'Hind Siliguri', sans-serif";

export interface MonthlyPayrollSheetPageProps {
  madrasah: Institution | null;
  monthStr: string;
  rows: TeacherPayrollRow[];
  summary: PayrollTotalsSummary;
  settings: PayrollSettings;
  lang: Language;
  logoDataUrl?: string | null;
  signatureDataUrl?: string | null;
  startIndex: number;
  pageIndex: number;
  totalPages: number;
  isLastPage: boolean;
}

export const MonthlyPayrollSheetPageTemplate: React.FC<MonthlyPayrollSheetPageProps> = ({
  madrasah,
  monthStr,
  rows,
  summary,
  settings,
  lang,
  logoDataUrl,
  signatureDataUrl,
  startIndex,
  pageIndex,
  totalPages,
  isLastPage,
}) => {
  const isBn = lang === 'bn';
  const monthLabel = formatPayrollMonth(monthStr, lang);
  const printDate = toLocaleDigits(
    new Date().toLocaleDateString(isBn ? 'bn-BD' : 'en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
    lang
  );

  const ruleText = settings.deduct_for_absent
    ? isBn
      ? `হিসাব ভিত্তি: ${getWorkingDaysBasisLabel(settings.working_days_basis, lang)} | অনুপস্থিতি কর্তন: চালু${
          settings.late_grace_count > 0
            ? ` (${toLocaleDigits(settings.late_grace_count, lang)} বিলম্ব = ১ দিন)`
            : ''
        }`
      : `Basis: ${getWorkingDaysBasisLabel(settings.working_days_basis, lang)} | Absent Deduction: ON${
          settings.late_grace_count > 0 ? ` (${settings.late_grace_count} lates = 1 day)` : ''
        }`
    : isBn
      ? `হিসাব ভিত্তি: ${getWorkingDaysBasisLabel(settings.working_days_basis, lang)} | অনুপস্থিতি কর্তন: বন্ধ`
      : `Basis: ${getWorkingDaysBasisLabel(settings.working_days_basis, lang)} | Absent Deduction: OFF`;

  return (
    <div
      className="payroll-pdf-root font-solaiman bg-white text-slate-900 relative flex flex-col justify-between"
      style={{
        width: '1123px',
        minHeight: '794px',
        padding: '28px 32px',
        boxSizing: 'border-box',
        fontFamily: PAYROLL_FONT_STACK,
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 1.4,
      }}
    >
      <div>
        {/* Top Institutional Header */}
        <div className="flex items-start justify-between gap-4 border-b-2 border-slate-800 pb-3 mb-4">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            {logoDataUrl && (
              <img
                src={logoDataUrl}
                alt="Logo"
                style={{ width: '56px', height: '56px', objectFit: 'contain' }}
                className="rounded-lg border border-slate-200 p-0.5 bg-white shrink-0"
              />
            )}
            <div className="min-w-0 flex-1">
              <h1 className="text-[22px] font-bold text-slate-900 leading-snug break-words">
                {madrasah?.name || (isBn ? 'শিক্ষা প্রতিষ্ঠান' : 'Institution')}
              </h1>
              {(madrasah?.address || madrasah?.phone) && (
                <p className="text-[11px] text-slate-600 mt-0.5 leading-snug break-words">
                  {[madrasah?.address, madrasah?.phone ? `${isBn ? 'ফোন' : 'Phone'}: ${toLocaleDigits(madrasah.phone, lang)}` : '']
                    .filter(Boolean)
                    .join('  •  ')}
                </p>
              )}
              <p className="text-[10px] text-slate-500 mt-0.5 leading-snug break-words">{ruleText}</p>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="inline-block px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-[13px] font-bold">
              {isBn ? 'মাসিক শিক্ষক বেতন শীট' : 'Monthly Teacher Salary Sheet'}
            </div>
            <p className="text-[13px] font-bold text-blue-800 mt-1.5">
              {isBn ? `মাস: ${monthLabel}` : `Month: ${monthLabel}`}
            </p>
            <p className="text-[10px] text-slate-500">
              {isBn ? `প্রিন্ট তারিখ: ${printDate}` : `Printed: ${printDate}`} |{' '}
              {isBn
                ? `পৃষ্ঠা ${toLocaleDigits(pageIndex + 1, lang)}/${toLocaleDigits(totalPages, lang)}`
                : `Page ${pageIndex + 1}/${totalPages}`}
            </p>
          </div>
        </div>

        {/* Summary KPI Strip on Page 1 */}
        {pageIndex === 0 && (
          <div className="grid grid-cols-6 gap-2.5 mb-4">
            <div className="border border-slate-200 rounded-lg px-3 py-2 bg-slate-50">
              <div className="text-[10px] text-slate-500">{isBn ? 'মোট শিক্ষক' : 'Teachers'}</div>
              <div className="text-[15px] font-bold text-slate-900 mt-0.5">
                {toLocaleDigits(summary.teacherCount, lang)} {isBn ? 'জন' : ''}
              </div>
            </div>
            <div className="border border-slate-200 rounded-lg px-3 py-2 bg-slate-50">
              <div className="text-[10px] text-slate-500">{isBn ? 'মোট মূল বেতন' : 'Basic Total'}</div>
              <div className="text-[15px] font-bold text-slate-900 mt-0.5">
                ৳{formatMoney(summary.totalBasicSalary, lang)}
              </div>
            </div>
            <div className="border border-rose-200 rounded-lg px-3 py-2 bg-rose-50/70">
              <div className="text-[10px] text-rose-700">{isBn ? 'মোট কর্তন' : 'Deductions'}</div>
              <div className="text-[15px] font-bold text-rose-700 mt-0.5">
                -৳{formatMoney(summary.totalDeductions, lang)}
              </div>
            </div>
            <div className="border border-blue-200 rounded-lg px-3 py-2 bg-blue-50/70">
              <div className="text-[10px] text-blue-700">{isBn ? 'মোট বোনাস' : 'Total Bonus'}</div>
              <div className="text-[15px] font-bold text-blue-700 mt-0.5">
                +৳{formatMoney(summary.totalBonus, lang)}
              </div>
            </div>
            <div className="border border-indigo-200 rounded-lg px-3 py-2 bg-indigo-50/70">
              <div className="text-[10px] text-indigo-700">{isBn ? 'নিট প্রদেয়' : 'Net Payable'}</div>
              <div className="text-[15px] font-bold text-indigo-900 mt-0.5">
                ৳{formatMoney(summary.totalNetPayable, lang)}
              </div>
            </div>
            <div className="border border-emerald-200 rounded-lg px-3 py-2 bg-emerald-50/70">
              <div className="text-[10px] text-emerald-700">
                {isBn ? 'পরিশোধিত / বকেয়া' : 'Paid / Due'}
              </div>
              <div className="text-[13px] font-bold text-emerald-800 mt-0.5">
                ৳{formatMoney(summary.totalPaid, lang)} /{' '}
                <span className={summary.totalDue > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                  ৳{formatMoney(summary.totalDue, lang)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Consolidated Salary Table */}
        <table className="w-full table-fixed border-collapse border border-slate-300 text-[11px]">
          <thead>
            <tr className="bg-slate-800 text-white">
              <th className="border border-slate-600 py-2 px-1.5 text-center w-[34px]">
                {isBn ? 'নং' : 'SL'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-left w-[170px]">
                {isBn ? 'শিক্ষকের নাম ও পদবি' : 'Teacher & Designation'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-right w-[82px]">
                {isBn ? 'মূল বেতন' : 'Basic'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-center w-[125px]">
                {isBn ? 'হাজিরা (উ/বি/ছু/অ)' : 'Att. (P/L/Lv/A)'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-right w-[78px]">
                {isBn ? 'হাজিরা কর্তন' : 'Att. Ded.'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-right w-[88px]">
                {isBn ? 'অগ্রিম/অন্যান্য' : 'Adv./Other'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-right w-[74px]">
                {isBn ? 'বোনাস' : 'Bonus'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-right w-[86px]">
                {isBn ? 'নিট বেতন' : 'Net Pay'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-right w-[82px]">
                {isBn ? 'পরিশোধিত' : 'Paid'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-right w-[78px]">
                {isBn ? 'বকেয়া' : 'Due'}
              </th>
              <th className="border border-slate-600 py-2 px-2 text-center w-[110px]">
                {isBn ? 'স্বাক্ষর' : 'Signature'}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const sl = startIndex + idx + 1;
              const advAndOther = row.advanceDeduction + row.otherDeduction;
              return (
                <tr key={row.teacherId} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/80'}>
                  <td className="border border-slate-300 py-2 px-1.5 text-center font-bold text-slate-600">
                    {toLocaleDigits(sl, lang)}
                  </td>
                  <td className="border border-slate-300 py-2 px-2 break-words align-middle">
                    <div className="font-bold text-slate-900 leading-snug break-words">{row.teacherName}</div>
                    <div className="text-[10px] text-slate-500 leading-snug break-words">
                      {row.designation || (isBn ? 'শিক্ষক' : 'Teacher')}
                    </div>
                  </td>
                  <td className="border border-slate-300 py-2 px-2 text-right font-bold">
                    ৳{formatMoney(row.basicSalary, lang)}
                  </td>
                  <td className="border border-slate-300 py-2 px-1.5 text-center text-[10px]">
                    <span className="text-emerald-700 font-bold">
                      {toLocaleDigits(row.attendance.presentDays, lang)}
                    </span>
                    <span className="text-slate-400"> / </span>
                    <span className="text-amber-700 font-bold">
                      {toLocaleDigits(row.attendance.lateDays, lang)}
                    </span>
                    <span className="text-slate-400"> / </span>
                    <span className="text-blue-700 font-bold">
                      {toLocaleDigits(row.attendance.leaveDays, lang)}
                    </span>
                    <span className="text-slate-400"> / </span>
                    <span className="text-rose-700 font-bold">
                      {toLocaleDigits(row.attendance.absentDays, lang)}
                    </span>
                  </td>
                  <td className="border border-slate-300 py-2 px-2 text-right text-rose-700">
                    {row.attendanceDeduction > 0 ? `-৳${formatMoney(row.attendanceDeduction, lang)}` : '—'}
                  </td>
                  <td className="border border-slate-300 py-2 px-2 text-right text-rose-700">
                    {advAndOther > 0 ? `-৳${formatMoney(advAndOther, lang)}` : '—'}
                  </td>
                  <td className="border border-slate-300 py-2 px-2 text-right text-blue-700">
                    {row.bonusAmount > 0 ? `+৳${formatMoney(row.bonusAmount, lang)}` : '—'}
                  </td>
                  <td className="border border-slate-300 py-2 px-2 text-right font-bold text-slate-900 bg-slate-50">
                    ৳{formatMoney(row.netPayable, lang)}
                  </td>
                  <td className="border border-slate-300 py-2 px-2 text-right font-bold text-emerald-700">
                    ৳{formatMoney(row.alreadyPaid, lang)}
                  </td>
                  <td
                    className={`border border-slate-300 py-2 px-2 text-right font-bold ${
                      row.remainingDue > 0 ? 'text-rose-700' : 'text-slate-400'
                    }`}
                  >
                    ৳{formatMoney(row.remainingDue, lang)}
                  </td>
                  <td className="border border-slate-300 py-2 px-2 text-center" style={{ height: '34px' }}>
                    &nbsp;
                  </td>
                </tr>
              );
            })}

            {isLastPage && (
              <tr className="bg-slate-100 font-bold text-[12px]">
                <td colSpan={2} className="border border-slate-400 py-2.5 px-2 text-right text-slate-900">
                  {isBn ? 'সর্বমোট' : 'Grand Total'}
                </td>
                <td className="border border-slate-400 py-2.5 px-2 text-right">
                  ৳{formatMoney(summary.totalBasicSalary, lang)}
                </td>
                <td className="border border-slate-400 py-2.5 px-2 text-center text-[10px] text-slate-600">
                  {isBn
                    ? `পরিশোধ: ${toLocaleDigits(summary.paidCount, lang)} | বাকি: ${toLocaleDigits(summary.unpaidCount + summary.partialCount, lang)}`
                    : `Paid: ${summary.paidCount} | Pending: ${summary.unpaidCount + summary.partialCount}`}
                </td>
                <td className="border border-slate-400 py-2.5 px-2 text-right text-rose-700">
                  -৳{formatMoney(summary.totalAttendanceDeduction, lang)}
                </td>
                <td className="border border-slate-400 py-2.5 px-2 text-right text-rose-700">
                  -৳{formatMoney(summary.totalAdvanceDeduction + summary.totalOtherDeduction, lang)}
                </td>
                <td className="border border-slate-400 py-2.5 px-2 text-right text-blue-700">
                  +৳{formatMoney(summary.totalBonus, lang)}
                </td>
                <td className="border border-slate-400 py-2.5 px-2 text-right text-slate-900">
                  ৳{formatMoney(summary.totalNetPayable, lang)}
                </td>
                <td className="border border-slate-400 py-2.5 px-2 text-right text-emerald-700">
                  ৳{formatMoney(summary.totalPaid, lang)}
                </td>
                <td className="border border-slate-400 py-2.5 px-2 text-right text-rose-700">
                  ৳{formatMoney(summary.totalDue, lang)}
                </td>
                <td className="border border-slate-400 py-2.5 px-2">&nbsp;</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Footer Signature Section */}
      {isLastPage ? (
        <div className="pt-8 mt-6 flex items-end justify-between px-8">
          <div className="text-center w-48">
            <div className="border-t border-slate-500 pt-1.5 text-[11px] font-bold text-slate-700">
              {isBn ? 'প্রস্তুতকারী / হিসাবরক্ষক' : 'Prepared By / Accountant'}
            </div>
          </div>
          <div className="text-center w-48">
            <div className="border-t border-slate-500 pt-1.5 text-[11px] font-bold text-slate-700">
              {isBn ? 'যাচাইকারী / পরিচালক' : 'Verified By / Manager'}
            </div>
          </div>
          <div className="text-center w-52 flex flex-col items-center">
            {signatureDataUrl && (
              <img
                src={signatureDataUrl}
                alt="Signature"
                style={{ height: '38px', objectFit: 'contain', marginBottom: '4px' }}
              />
            )}
            <div className="w-full border-t border-slate-500 pt-1.5 text-[11px] font-bold text-slate-700">
              {isBn ? 'অনুমোদনকারী (মুহতামিম / অধ্যক্ষ)' : 'Approved By (Principal)'}
            </div>
          </div>
        </div>
      ) : (
        <div className="pt-3 text-right text-[10px] text-slate-400">
          {isBn ? 'পরবর্তী পৃষ্ঠায় চলমান...' : 'Continued on next page...'}
        </div>
      )}
    </div>
  );
};

export interface TeacherPayslipTemplateProps {
  madrasah: Institution | null;
  monthStr: string;
  row: TeacherPayrollRow;
  settings: PayrollSettings;
  lang: Language;
  logoDataUrl?: string | null;
  signatureDataUrl?: string | null;
}

export const TeacherPayslipTemplate: React.FC<TeacherPayslipTemplateProps> = ({
  madrasah,
  monthStr,
  row,
  settings,
  lang,
  logoDataUrl,
  signatureDataUrl,
}) => {
  const isBn = lang === 'bn';
  const monthLabel = formatPayrollMonth(monthStr, lang);
  const printDate = toLocaleDigits(
    new Date().toLocaleDateString(isBn ? 'bn-BD' : 'en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
    lang
  );

  const totalEarnings = row.basicSalary + row.bonusAmount;
  const totalDeductions = row.attendanceDeduction + row.advanceDeduction + row.otherDeduction;
  const slipNo = `PS-${monthStr.replace('-', '')}-${row.teacherId.slice(0, 6).toUpperCase()}`;

  const statusLabel =
    row.status === 'paid'
      ? isBn
        ? 'সম্পূর্ণ পরিশোধিত'
        : 'FULLY PAID'
      : row.status === 'partial'
        ? isBn
          ? 'আংশিক পরিশোধিত'
          : 'PARTIALLY PAID'
        : isBn
          ? 'অপরিশোধিত'
          : 'UNPAID';

  const statusClasses =
    row.status === 'paid'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
      : row.status === 'partial'
        ? 'bg-amber-50 text-amber-700 border-amber-300'
        : 'bg-rose-50 text-rose-700 border-rose-300';

  return (
    <div
      className="payroll-pdf-root font-solaiman bg-white text-slate-900 flex flex-col justify-between"
      style={{
        width: '794px',
        minHeight: '1116px',
        padding: '36px 40px',
        boxSizing: 'border-box',
        fontFamily: PAYROLL_FONT_STACK,
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 1.4,
      }}
    >
      <div>
        {/* Outer Frame Accent */}
        <div className="border-b-2 border-slate-900 pb-4 mb-5 flex items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0 flex-1">
            {logoDataUrl && (
              <img
                src={logoDataUrl}
                alt="Logo"
                style={{ width: '64px', height: '64px', objectFit: 'contain' }}
                className="rounded-xl border border-slate-200 p-1 bg-white shrink-0"
              />
            )}
            <div className="min-w-0 flex-1">
              <h1 className="text-[22px] font-bold text-slate-900 leading-snug break-words">
                {madrasah?.name || (isBn ? 'শিক্ষা প্রতিষ্ঠান' : 'Institution')}
              </h1>
              {madrasah?.address && (
                <p className="text-[11.5px] text-slate-600 mt-0.5 leading-snug break-words">{madrasah.address}</p>
              )}
              {madrasah?.phone && (
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  {isBn ? 'ফোন' : 'Phone'}: {toLocaleDigits(madrasah.phone, lang)}
                </p>
              )}
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="inline-block px-4 py-1.5 rounded-lg bg-slate-900 text-white text-[13px] font-bold whitespace-nowrap">
              {isBn ? 'বেতন রসিদ (পে-স্লিপ)' : 'SALARY PAYSLIP'}
            </div>
            <div className="text-[13px] font-bold text-blue-800 mt-2">{monthLabel}</div>
            <div className="text-[10px] text-slate-500 mt-0.5 break-all">
              {isBn ? 'রসিদ নং' : 'Slip No'}: {slipNo}
            </div>
            <div className="text-[10px] text-slate-500">
              {isBn ? 'তারিখ' : 'Date'}: {printDate}
            </div>
          </div>
        </div>

        {/* Teacher Metadata Card */}
        <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-xl p-4 mb-5 text-[12px]">
          <div className="space-y-2 min-w-0">
            <div className="flex justify-between items-start gap-2 min-w-0">
              <span className="text-slate-500 shrink-0">{isBn ? 'শিক্ষকের নাম:' : 'Teacher Name:'}</span>
              <span className="font-bold text-slate-900 text-right min-w-0 break-words">{row.teacherName}</span>
            </div>
            <div className="flex justify-between items-start gap-2 min-w-0">
              <span className="text-slate-500 shrink-0">{isBn ? 'পদবি:' : 'Designation:'}</span>
              <span className="font-bold text-slate-800 text-right min-w-0 break-words">
                {row.designation || (isBn ? 'শিক্ষক' : 'Teacher')}
              </span>
            </div>
            <div className="flex justify-between items-start gap-2 min-w-0">
              <span className="text-slate-500 shrink-0">{isBn ? 'মোবাইল:' : 'Phone:'}</span>
              <span className="font-bold text-slate-800 text-right min-w-0 break-words">
                {row.phone ? toLocaleDigits(row.phone, lang) : '—'}
              </span>
            </div>
          </div>
          <div className="space-y-2 border-l border-slate-200 pl-4 min-w-0">
            <div className="flex justify-between items-start gap-2 min-w-0">
              <span className="text-slate-500 shrink-0">{isBn ? 'বেতন মাস:' : 'Salary Month:'}</span>
              <span className="font-bold text-blue-800 text-right min-w-0 break-words">{monthLabel}</span>
            </div>
            <div className="flex justify-between items-start gap-2 min-w-0">
              <span className="text-slate-500 shrink-0">{isBn ? 'হিসাব ভিত্তি:' : 'Working Basis:'}</span>
              <span className="font-bold text-slate-800 text-right shrink-0">
                {toLocaleDigits(row.attendance.basisDays, lang)} {isBn ? 'দিন' : 'Days'}
              </span>
            </div>
            <div className="flex justify-between items-center gap-2 min-w-0">
              <span className="text-slate-500 shrink-0">{isBn ? 'অবস্থা:' : 'Status:'}</span>
              <span className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${statusClasses}`}>
                {statusLabel}
              </span>
            </div>
          </div>
        </div>

        {/* Attendance Breakdown Strip */}
        <div className="mb-6">
          <h3 className="text-[12px] font-bold text-slate-700 mb-2">
            {isBn ? 'মাসিক হাজিরা সারসংক্ষেপ' : 'Monthly Attendance Summary'}
          </h3>
          <div className="grid grid-cols-5 gap-2.5 text-center">
            <div className="border border-emerald-200 bg-emerald-50/70 rounded-lg py-2 px-2">
              <div className="text-[10px] text-emerald-700">{isBn ? 'উপস্থিত' : 'Present'}</div>
              <div className="text-[16px] font-bold text-emerald-800">
                {toLocaleDigits(row.attendance.presentDays, lang)}
              </div>
            </div>
            <div className="border border-amber-200 bg-amber-50/70 rounded-lg py-2 px-2">
              <div className="text-[10px] text-amber-700">{isBn ? 'বিলম্ব' : 'Late'}</div>
              <div className="text-[16px] font-bold text-amber-800">
                {toLocaleDigits(row.attendance.lateDays, lang)}
              </div>
            </div>
            <div className="border border-blue-200 bg-blue-50/70 rounded-lg py-2 px-2">
              <div className="text-[10px] text-blue-700">{isBn ? 'ছুটি' : 'Leave'}</div>
              <div className="text-[16px] font-bold text-blue-800">
                {toLocaleDigits(row.attendance.leaveDays, lang)}
              </div>
            </div>
            <div className="border border-rose-200 bg-rose-50/70 rounded-lg py-2 px-2">
              <div className="text-[10px] text-rose-700">{isBn ? 'অনুপস্থিত' : 'Absent'}</div>
              <div className="text-[16px] font-bold text-rose-800">
                {toLocaleDigits(row.attendance.absentDays, lang)}
              </div>
            </div>
            <div className="border border-slate-200 bg-slate-50 rounded-lg py-2 px-2">
              <div className="text-[10px] text-slate-600">{isBn ? 'বিলম্ব জরিমানা দিন' : 'Late Penalty Days'}</div>
              <div className="text-[16px] font-bold text-slate-800">
                {toLocaleDigits(row.attendance.latePenaltyDays, lang)}
              </div>
            </div>
          </div>
        </div>

        {/* Earnings vs Deductions Table */}
        <div className="grid grid-cols-2 gap-4 mb-5 items-stretch">
          {/* Earnings */}
          <div className="border border-slate-300 rounded-xl overflow-hidden flex flex-col h-full">
            <div className="bg-emerald-700 text-white px-4 py-2 text-[12px] font-bold">
              {isBn ? 'আয় ও ভাতা সমূহ (Earnings)' : 'Earnings & Additions'}
            </div>
            <table className="w-full table-fixed text-[12px] flex-1">
              <tbody>
                <tr className="border-b border-slate-200">
                  <td className="w-[62%] py-2.5 px-3 text-slate-700 break-words">{isBn ? 'মূল বেতন (Basic)' : 'Basic Salary'}</td>
                  <td className="w-[38%] py-2.5 px-3 text-right font-bold whitespace-nowrap">৳{formatMoney(row.basicSalary, lang)}</td>
                </tr>
                <tr className="border-b border-slate-200">
                  <td className="py-2.5 px-3 text-slate-700 break-words">{isBn ? 'বোনাস / অতিরিক্ত ভাতা' : 'Bonus / Allowance'}</td>
                  <td className="py-2.5 px-3 text-right font-bold text-blue-700 whitespace-nowrap">
                    ৳{formatMoney(row.bonusAmount, lang)}
                  </td>
                </tr>
                <tr className="border-b border-slate-200">
                  <td className="py-2.5 px-3 text-slate-400">&nbsp;</td>
                  <td className="py-2.5 px-3 text-right text-slate-400">&nbsp;</td>
                </tr>
                <tr className="bg-emerald-50 font-bold">
                  <td className="py-2.5 px-3 text-emerald-900">{isBn ? 'মোট আয়' : 'Gross Earnings'}</td>
                  <td className="py-2.5 px-3 text-right text-emerald-900 whitespace-nowrap">
                    ৳{formatMoney(totalEarnings, lang)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Deductions */}
          <div className="border border-slate-300 rounded-xl overflow-hidden flex flex-col h-full">
            <div className="bg-rose-700 text-white px-4 py-2 text-[12px] font-bold">
              {isBn ? 'কর্তন সমূহ (Deductions)' : 'Deductions'}
            </div>
            <table className="w-full table-fixed text-[12px] flex-1">
              <tbody>
                <tr className="border-b border-slate-200">
                  <td className="w-[62%] py-2.5 px-3 text-slate-700 break-words">
                    {isBn ? 'হাজিরা / অনুপস্থিতি কর্তন' : 'Attendance Deduction'}
                    {row.hasAttendanceDeductionOverride && (
                      <span className="text-[10px] text-slate-500 ml-1">
                        ({isBn ? 'সমন্বিত' : 'Adjusted'})
                      </span>
                    )}
                  </td>
                  <td className="w-[38%] py-2.5 px-3 text-right font-bold text-rose-700 whitespace-nowrap">
                    ৳{formatMoney(row.attendanceDeduction, lang)}
                  </td>
                </tr>
                <tr className="border-b border-slate-200">
                  <td className="py-2.5 px-3 text-slate-700 break-words">{isBn ? 'অগ্রিম কর্তন (Advance)' : 'Advance Deduction'}</td>
                  <td className="py-2.5 px-3 text-right font-bold text-rose-700 whitespace-nowrap">
                    ৳{formatMoney(row.advanceDeduction, lang)}
                  </td>
                </tr>
                <tr className="border-b border-slate-200">
                  <td className="py-2.5 px-3 text-slate-700 break-words">{isBn ? 'অন্যান্য কর্তন' : 'Other Deduction'}</td>
                  <td className="py-2.5 px-3 text-right font-bold text-rose-700 whitespace-nowrap">
                    ৳{formatMoney(row.otherDeduction, lang)}
                  </td>
                </tr>
                <tr className="bg-rose-50 font-bold">
                  <td className="py-2.5 px-3 text-rose-900">{isBn ? 'মোট কর্তন' : 'Total Deductions'}</td>
                  <td className="py-2.5 px-3 text-right text-rose-900 whitespace-nowrap">
                    ৳{formatMoney(totalDeductions, lang)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Net Payable Summary Box */}
        <div className="grid grid-cols-3 gap-4 mb-6">
          <div className="rounded-xl border-2 border-slate-900 bg-slate-900 text-white p-4">
            <div className="text-[11px] text-slate-300">{isBn ? 'নিট প্রদেয় বেতন' : 'Net Payable Salary'}</div>
            <div className="text-[22px] font-bold mt-1">৳{formatMoney(row.netPayable, lang)}</div>
          </div>
          <div className="rounded-xl border-2 border-emerald-600 bg-emerald-50 p-4">
            <div className="text-[11px] text-emerald-700">{isBn ? 'মোট পরিশোধিত' : 'Total Paid'}</div>
            <div className="text-[22px] font-bold text-emerald-800 mt-1">
              ৳{formatMoney(row.alreadyPaid, lang)}
            </div>
          </div>
          <div className="rounded-xl border-2 border-rose-300 bg-rose-50 p-4">
            <div className="text-[11px] text-rose-700">{isBn ? 'অবশিষ্ট বকেয়া' : 'Remaining Due'}</div>
            <div
              className={`text-[22px] font-bold mt-1 ${
                row.remainingDue > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              ৳{formatMoney(row.remainingDue, lang)}
            </div>
          </div>
        </div>

        {/* Notes */}
        {row.notes && (
          <div className="mb-6 p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 text-[12px]">
            <span className="font-bold text-amber-900">{isBn ? 'মন্তব্য: ' : 'Note: '}</span>
            <span className="text-slate-700">{row.notes}</span>
          </div>
        )}

        {/* Payment Transaction History */}
        <div>
          <h3 className="text-[12px] font-bold text-slate-700 mb-2">
            {isBn ? 'বেতন পরিশোধের লেনদেন বিবরণী' : 'Payment Transaction History'}
          </h3>
          {row.transactions.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-xl p-4 text-center text-[12px] text-slate-500">
              {isBn
                ? 'এই মাসের জন্য এখনো কোনো পরিশোধ লেনদেন রেকর্ড করা হয়নি।'
                : 'No payment transactions recorded for this month yet.'}
            </div>
          ) : (
            <table className="w-full table-fixed border-collapse border border-slate-300 text-[11px]">
              <thead>
                <tr className="bg-slate-100 text-slate-700">
                  <th className="border border-slate-300 py-2 px-2 text-center w-[46px]">
                    {isBn ? 'নং' : 'SL'}
                  </th>
                  <th className="border border-slate-300 py-2 px-3 text-left w-[120px]">
                    {isBn ? 'তারিখ' : 'Date'}
                  </th>
                  <th className="border border-slate-300 py-2 px-3 text-left">
                    {isBn ? 'বিবরণ' : 'Description'}
                  </th>
                  <th className="border border-slate-300 py-2 px-3 text-right w-[120px]">
                    {isBn ? 'পরিমাণ' : 'Amount'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {row.transactions.map((tx, idx) => (
                  <tr key={tx.id || idx}>
                    <td className="border border-slate-300 py-2 px-2 text-center align-top">
                      {toLocaleDigits(idx + 1, lang)}
                    </td>
                    <td className="border border-slate-300 py-2 px-3 align-top whitespace-nowrap">
                      {toLocaleDigits(
                        new Date(tx.transaction_date).toLocaleDateString(
                          isBn ? 'bn-BD' : 'en-GB',
                          { day: '2-digit', month: 'short', year: 'numeric' }
                        ),
                        lang
                      )}
                    </td>
                    <td className="border border-slate-300 py-2 px-3 text-slate-700 break-words align-top">
                      {tx.description.replace(/\[ID:[^\]]+\]/g, '').trim()}
                    </td>
                    <td className="border border-slate-300 py-2 px-3 text-right font-bold text-emerald-700 whitespace-nowrap align-top">
                      ৳{formatMoney(tx.amount, lang)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Footer Dual Signatures */}
      <div className="pt-12 mt-8 flex items-end justify-between px-6 border-t border-slate-200">
        <div className="text-center w-52">
          <div className="border-t border-slate-500 pt-2 text-[12px] font-bold text-slate-700">
            {isBn ? 'শিক্ষকের স্বাক্ষর' : "Teacher's Signature"}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">{row.teacherName}</div>
        </div>

        <div className="text-center w-56 flex flex-col items-center">
          {signatureDataUrl && (
            <img
              src={signatureDataUrl}
              alt="Signature"
              style={{ height: '42px', objectFit: 'contain', marginBottom: '4px' }}
            />
          )}
          <div className="w-full border-t border-slate-500 pt-2 text-[12px] font-bold text-slate-700">
            {isBn ? 'কর্তৃপক্ষের স্বাক্ষর ও সিল' : 'Authorized Signature & Seal'}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">{madrasah?.name}</div>
        </div>
      </div>
    </div>
  );
};
