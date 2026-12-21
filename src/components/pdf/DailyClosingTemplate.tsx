import React from 'react';
import { Institution } from '../../types';

export interface DailyClosingCategoryRow {
  category: string;
  amount: number;
  count: number;
}

export interface DailyClosingSummaryData {
  date: string; // YYYY-MM-DD
  studentFees: number;
  studentFeeCount: number;
  donations: number;
  donationCount: number;
  otherIncome: number;
  otherIncomeCount: number;
  totalIncome: number;
  incomeCount: number;
  totalExpense: number;
  expenseCount: number;
  netCash: number;
  totalTransactions: number;
  incomeCategories: DailyClosingCategoryRow[];
  expenseCategories: DailyClosingCategoryRow[];
  academicYearName?: string;
}

interface DailyClosingTemplateProps {
  madrasah: Institution;
  data: DailyClosingSummaryData;
  lang?: 'bn' | 'en';
}

const BN_MONTHS = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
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

const EN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const toBnDigits = (val: string | number): string =>
  String(val).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);

const formatAmount = (amount: number, lang: 'bn' | 'en'): string => {
  const safe = Number(amount) || 0;
  const isNeg = safe < 0;
  const abs = Math.abs(Math.round(safe * 100) / 100);
  const hasDecimals = Math.abs(abs - Math.round(abs)) > 0.001;
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  });
  const display = lang === 'bn' ? toBnDigits(formatted) : formatted;
  return `${isNeg ? '-' : ''}৳${display}`;
};

const formatDisplayDate = (dateStr: string, lang: 'bn' | 'en'): string => {
  if (!dateStr) return '-';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (!year || monthIdx < 0 || monthIdx > 11 || !day) return clean;
  if (lang === 'bn') {
    return `${toBnDigits(day)} ${BN_MONTHS[monthIdx]}, ${toBnDigits(year)}`;
  }
  return `${String(day).padStart(2, '0')} ${EN_MONTHS[monthIdx]} ${year}`;
};

export const DailyClosingTemplate: React.FC<DailyClosingTemplateProps> = ({
  madrasah,
  data,
  lang = 'bn',
}) => {
  const isBn = lang === 'bn';
  const isMadrasah = madrasah?.institution_type !== 'school';
  const config =
    typeof madrasah?.config_json === 'string'
      ? (() => {
          try {
            return JSON.parse(madrasah.config_json);
          } catch {
            return {};
          }
        })()
      : madrasah?.config_json || {};

  const isPositiveNet = data.netCash >= 0;
  const fmtCount = (n: number) => (isBn ? toBnDigits(n) : String(n));
  const formattedDate = formatDisplayDate(data.date, lang);
  const printedAt = (() => {
    const now = new Date();
    const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    const timeStr = `${h}:${m}`;
    return isBn
      ? `${formatDisplayDate(d, 'bn')} | ${toBnDigits(timeStr)}`
      : `${formatDisplayDate(d, 'en')} | ${timeStr}`;
  })();

  return (
    <div
      className="bg-white text-slate-900 w-[794px] p-8 box-border relative flex flex-col justify-between"
      style={{
        fontFamily: "'SolaimanLipi', 'Noto Sans Bengali', sans-serif",
        minHeight: '1080px',
      }}
    >
      <div>
        {/* Outer Top Accent Bar */}
        <div className="border-2 border-slate-300 rounded-xl overflow-hidden bg-white">
          <div className="h-2 w-full bg-slate-900" />

          {/* Institution Header */}
          <div className="px-6 py-5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0 flex-1">
              {madrasah?.logo_url ? (
                <img
                  src={madrasah.logo_url}
                  alt="Logo"
                  className="w-14 h-14 object-contain rounded-lg border border-slate-200 bg-white p-1 shrink-0"
                  crossOrigin="anonymous"
                />
              ) : (
                <div className="w-12 h-12 rounded-lg bg-slate-900 text-white flex items-center justify-center font-black text-lg shrink-0">
                  {(madrasah?.name || 'I').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <h1 className="text-[20px] font-bold text-slate-900 leading-tight">
                  {madrasah?.name || (isBn ? 'প্রতিষ্ঠানের নাম' : 'Institution Name')}
                </h1>
                {madrasah?.address && (
                  <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                    {madrasah.address}
                  </p>
                )}
                {madrasah?.phone && (
                  <p className="text-[11px] text-slate-500 mt-0.5 font-medium">
                    {isBn ? `ফোন: ${toBnDigits(madrasah.phone)}` : `Phone: ${madrasah.phone}`}
                  </p>
                )}
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="inline-block px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-[12px] font-bold tracking-wide">
                {isBn ? 'দৈনিক ক্যাশ-ক্লোজিং রিপোর্ট' : 'DAILY CASH-CLOSING REPORT'}
              </div>
              <div className="mt-2 text-[12px] font-bold text-slate-800">
                {isBn ? 'তারিখ: ' : 'Date: '}
                <span>{formattedDate}</span>
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                {data.academicYearName ? (
                  <span>
                    {isBn ? `শিক্ষাবর্ষ: ${data.academicYearName}` : `Session: ${data.academicYearName}`}
                    {'  •  '}
                  </span>
                ) : null}
                <span>
                  {isBn
                    ? `মোট লেনদেন: ${fmtCount(data.totalTransactions)} টি`
                    : `Total Entries: ${fmtCount(data.totalTransactions)}`}
                </span>
              </div>
            </div>
          </div>

          <div className="p-6 space-y-5">
            {/* 3 Primary KPI Summary Cards */}
            <div className="grid grid-cols-3 gap-3.5">
              {/* Total Income */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                <div className="text-[11px] font-bold text-emerald-700">
                  {isBn ? 'আজকের মোট আয়' : 'Total Daily Income'}
                </div>
                <div className="text-[22px] font-bold text-emerald-800 mt-1 leading-tight">
                  {formatAmount(data.totalIncome, lang)}
                </div>
                <div className="text-[10px] text-emerald-700/80 mt-1">
                  {isBn
                    ? `আয়ের এন্ট্রি: ${fmtCount(data.incomeCount)} টি`
                    : `${fmtCount(data.incomeCount)} income entries`}
                </div>
              </div>

              {/* Total Expense */}
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4">
                <div className="text-[11px] font-bold text-rose-700">
                  {isBn ? 'আজকের মোট ব্যয়' : 'Total Daily Expense'}
                </div>
                <div className="text-[22px] font-bold text-rose-800 mt-1 leading-tight">
                  {formatAmount(data.totalExpense, lang)}
                </div>
                <div className="text-[10px] text-rose-700/80 mt-1">
                  {isBn
                    ? `ব্যয়ের এন্ট্রি: ${fmtCount(data.expenseCount)} টি`
                    : `${fmtCount(data.expenseCount)} expense entries`}
                </div>
              </div>

              {/* Net Cash in Hand */}
              <div
                className={`rounded-xl border p-4 ${
                  isPositiveNet
                    ? 'border-teal-300 bg-teal-50/80'
                    : 'border-red-300 bg-red-50/80'
                }`}
              >
                <div
                  className={`text-[11px] font-bold ${
                    isPositiveNet ? 'text-teal-800' : 'text-red-800'
                  }`}
                >
                  {isBn ? 'দিনের শেষে হাতে নগদ' : 'Net Cash in Hand'}
                </div>
                <div
                  className={`text-[22px] font-bold mt-1 leading-tight ${
                    isPositiveNet ? 'text-teal-900' : 'text-red-800'
                  }`}
                >
                  {formatAmount(data.netCash, lang)}
                </div>
                <div
                  className={`text-[10px] mt-1 font-bold ${
                    isPositiveNet ? 'text-teal-700' : 'text-red-700'
                  }`}
                >
                  {isPositiveNet
                    ? isBn
                      ? 'উদ্বৃত্ত ব্যালেন্স (আয় − ব্যয়)'
                      : 'Surplus Balance (Income − Expense)'
                    : isBn
                    ? 'ঘাটতি ব্যালেন্স (ব্যয় বেশি)'
                    : 'Deficit Balance (Expense Exceeds)'}
                </div>
              </div>
            </div>

            {/* Income Source Highlight Row (Student Fees, Donations, Other Income) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
              <div className="text-[11px] font-bold text-slate-600 mb-2.5 uppercase tracking-wide">
                {isBn ? 'আয়ের প্রধান উৎসসমূহ' : 'Income Source Summary'}
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-white rounded-lg border border-slate-200 px-3.5 py-2.5">
                  <div className="text-[10.5px] text-slate-500 font-bold">
                    {isBn ? 'শিক্ষার্থী ফি / বেতন আদায়' : 'Student Fees'}
                  </div>
                  <div className="text-[15px] font-bold text-slate-900 mt-0.5">
                    {formatAmount(data.studentFees, lang)}
                  </div>
                  <div className="text-[9.5px] text-slate-400">
                    {isBn
                      ? `${fmtCount(data.studentFeeCount)} টি রসিদ/এন্ট্রি`
                      : `${fmtCount(data.studentFeeCount)} entries`}
                  </div>
                </div>

                <div className="bg-white rounded-lg border border-slate-200 px-3.5 py-2.5">
                  <div className="text-[10.5px] text-slate-500 font-bold">
                    {isBn ? 'দান ও সাদাকা' : 'Donations & Sadaqah'}
                  </div>
                  <div className="text-[15px] font-bold text-slate-900 mt-0.5">
                    {formatAmount(data.donations, lang)}
                  </div>
                  <div className="text-[9.5px] text-slate-400">
                    {isBn
                      ? `${fmtCount(data.donationCount)} টি এন্ট্রি`
                      : `${fmtCount(data.donationCount)} entries`}
                  </div>
                </div>

                <div className="bg-white rounded-lg border border-slate-200 px-3.5 py-2.5">
                  <div className="text-[10.5px] text-slate-500 font-bold">
                    {isBn ? 'অন্যান্য আয়' : 'Other Income'}
                  </div>
                  <div className="text-[15px] font-bold text-slate-900 mt-0.5">
                    {formatAmount(data.otherIncome, lang)}
                  </div>
                  <div className="text-[9.5px] text-slate-400">
                    {isBn
                      ? `${fmtCount(data.otherIncomeCount)} টি এন্ট্রি`
                      : `${fmtCount(data.otherIncomeCount)} entries`}
                  </div>
                </div>
              </div>
            </div>

            {/* Two-Column Category Breakdown Tables */}
            <div className="grid grid-cols-2 gap-4 items-start">
              {/* Income Breakdown Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-emerald-700 text-white px-3.5 py-2 flex items-center justify-between">
                  <span className="text-[12px] font-bold">
                    {isBn ? 'খাতওয়ারি আয়ের বিবরণ' : 'Income Breakdown'}
                  </span>
                  <span className="text-[10.5px] opacity-90">
                    {isBn ? `${fmtCount(data.incomeCount)} টি` : `${fmtCount(data.incomeCount)}`}
                  </span>
                </div>
                <table className="w-full border-collapse text-[11.5px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="text-left py-2 px-3 font-bold">
                        {isBn ? 'আয়ের খাত' : 'Category'}
                      </th>
                      <th className="text-center py-2 px-2 font-bold w-14">
                        {isBn ? 'সংখ্যা' : 'Qty'}
                      </th>
                      <th className="text-right py-2 px-3 font-bold w-24">
                        {isBn ? 'পরিমাণ' : 'Amount'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.incomeCategories.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-5 text-center text-slate-400 text-[11px]">
                          {isBn ? 'এই তারিখে কোনো আয় লিপিবদ্ধ নেই' : 'No income recorded for this date'}
                        </td>
                      </tr>
                    ) : (
                      data.incomeCategories.map((row, idx) => (
                        <tr
                          key={`${row.category}-${idx}`}
                          className={`border-b border-slate-100 ${idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}`}
                        >
                          <td className="py-2 px-3 text-slate-800 font-medium break-words">
                            {row.category}
                          </td>
                          <td className="py-2 px-2 text-center text-slate-500">
                            {fmtCount(row.count)}
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-emerald-700 whitespace-nowrap">
                            {formatAmount(row.amount, lang)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-emerald-50 border-t border-emerald-200 font-bold text-emerald-900">
                      <td className="py-2.5 px-3" colSpan={2}>
                        {isBn ? 'মোট আয়' : 'Total Income'}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {formatAmount(data.totalIncome, lang)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Expense Breakdown Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-rose-700 text-white px-3.5 py-2 flex items-center justify-between">
                  <span className="text-[12px] font-bold">
                    {isBn ? 'খাতওয়ারি ব্যয়ের বিবরণ' : 'Expense Breakdown'}
                  </span>
                  <span className="text-[10.5px] opacity-90">
                    {isBn ? `${fmtCount(data.expenseCount)} টি` : `${fmtCount(data.expenseCount)}`}
                  </span>
                </div>
                <table className="w-full border-collapse text-[11.5px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="text-left py-2 px-3 font-bold">
                        {isBn ? 'ব্যয়ের খাত' : 'Category'}
                      </th>
                      <th className="text-center py-2 px-2 font-bold w-14">
                        {isBn ? 'সংখ্যা' : 'Qty'}
                      </th>
                      <th className="text-right py-2 px-3 font-bold w-24">
                        {isBn ? 'পরিমাণ' : 'Amount'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.expenseCategories.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-5 text-center text-slate-400 text-[11px]">
                          {isBn ? 'এই তারিখে কোনো ব্যয় লিপিবদ্ধ নেই' : 'No expenses recorded for this date'}
                        </td>
                      </tr>
                    ) : (
                      data.expenseCategories.map((row, idx) => (
                        <tr
                          key={`${row.category}-${idx}`}
                          className={`border-b border-slate-100 ${idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}`}
                        >
                          <td className="py-2 px-3 text-slate-800 font-medium break-words">
                            {row.category}
                          </td>
                          <td className="py-2 px-2 text-center text-slate-500">
                            {fmtCount(row.count)}
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-rose-700 whitespace-nowrap">
                            {formatAmount(row.amount, lang)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-rose-50 border-t border-rose-200 font-bold text-rose-900">
                      <td className="py-2.5 px-3" colSpan={2}>
                        {isBn ? 'মোট ব্যয়' : 'Total Expense'}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {formatAmount(data.totalExpense, lang)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Closing Summary Formula Box */}
            <div
              className={`rounded-xl border-2 px-5 py-4 flex items-center justify-between gap-4 ${
                isPositiveNet
                  ? 'border-emerald-300 bg-emerald-50/50'
                  : 'border-rose-300 bg-rose-50/50'
              }`}
            >
              <div>
                <div className="text-[11px] font-bold text-slate-500">
                  {isBn ? 'দৈনিক হিসাব সমাপ্তি সারসংক্ষেপ' : 'Daily Closing Equation'}
                </div>
                <div className="text-[13.5px] font-bold text-slate-800 mt-1">
                  <span>
                    {isBn ? 'মোট আয় ' : 'Income '}
                    <span className="text-emerald-700">{formatAmount(data.totalIncome, lang)}</span>
                  </span>
                  <span className="mx-2 text-slate-400">−</span>
                  <span>
                    {isBn ? 'মোট ব্যয় ' : 'Expense '}
                    <span className="text-rose-700">{formatAmount(data.totalExpense, lang)}</span>
                  </span>
                  <span className="mx-2 text-slate-400">=</span>
                  <span className={isPositiveNet ? 'text-emerald-800' : 'text-rose-800'}>
                    {isBn ? 'হাতে নগদ ' : 'Net Cash '}
                    {formatAmount(data.netCash, lang)}
                  </span>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-[10px] font-bold text-slate-500 uppercase">
                  {isBn ? 'নেট ব্যালেন্স' : 'NET BALANCE'}
                </div>
                <div
                  className={`text-[20px] font-bold leading-tight ${
                    isPositiveNet ? 'text-emerald-800' : 'text-rose-800'
                  }`}
                >
                  {formatAmount(data.netCash, lang)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Signature Section & Footer */}
      <div className="pt-12 pb-2 px-4">
        <div className="grid grid-cols-2 gap-16 items-end">
          <div className="text-center">
            <div className="h-12" />
            <div className="border-t border-slate-400 pt-2 text-[12px] font-bold text-slate-800">
              {isBn ? 'হিসাবরক্ষক / ক্যাশিয়ার' : 'Accountant / Cashier'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {isBn ? 'প্রস্তুতকারী ও স্বাক্ষর' : 'Prepared By & Signature'}
            </div>
          </div>

          <div className="text-center">
            <div className="h-12 flex items-end justify-center pb-1">
              {config?.signature_url ? (
                <img
                  src={config.signature_url}
                  alt="Signature"
                  className="max-h-11 object-contain"
                  crossOrigin="anonymous"
                />
              ) : null}
            </div>
            <div className="border-t border-slate-400 pt-2 text-[12px] font-bold text-slate-800">
              {isBn
                ? isMadrasah
                  ? 'মুহতামিম / প্রতিষ্ঠান প্রধান'
                  : 'প্রধান শিক্ষক / অধ্যক্ষ'
                : isMadrasah
                ? 'Muhtamim / Head of Institution'
                : 'Principal / Head Teacher'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {isBn ? 'যাচাই ও অনুমোদন' : 'Verified & Approved By'}
            </div>
          </div>
        </div>

        <div className="mt-6 pt-3 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-400">
          <span>
            {madrasah?.name || ''} — {isBn ? 'দৈনিক ক্যাশ-ক্লোজিং রিপোর্ট' : 'Daily Cash-Closing Report'}
          </span>
          <span>
            {isBn ? `প্রিন্টের সময়: ${printedAt}` : `Generated: ${printedAt}`}
          </span>
        </div>
      </div>
    </div>
  );
};
