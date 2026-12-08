import React from 'react';
import { Institution, Language } from '../../types';
import { solaimanLipiBase64 } from '../../utils/fonts';

export interface ConsolidatedBranchBreakdown {
  id: string;
  name: string;
  isMain: boolean;
  address: string;
  phone: string;
  institution_type: string;
  status: string;
  is_active: boolean;
  totalStudents: number;
  totalTeachers: number;
  totalClasses: number;
  attendance: {
    studentPresent: number;
    studentOnTime: number;
    studentLate: number;
    studentAbsent: number;
    studentLeave: number;
    studentAttendancePct: number;
    teacherPresent: number;
    teacherOnTime: number;
    teacherLate: number;
    teacherAbsent: number;
    teacherLeave: number;
    teacherAttendancePct: number;
  };
  financials: {
    totalIncome: number;
    totalFeeCollected: number;
    totalExpense: number;
    netBalance: number;
  };
  wallet: {
    balance: number;
    sms_balance: number;
    isSharedPool?: boolean;
  };
}

export interface ConsolidatedSummaryTotals {
  totalBranches: number;
  totalStudents: number;
  totalTeachers: number;
  totalClasses: number;
  studentPresent: number;
  studentOnTime: number;
  studentLate: number;
  studentAbsent: number;
  studentLeave: number;
  studentAttendancePct: number;
  teacherPresent: number;
  teacherOnTime: number;
  teacherLate: number;
  teacherAbsent: number;
  teacherLeave: number;
  teacherAttendancePct: number;
  totalIncome: number;
  totalFeeCollected: number;
  totalExpense: number;
  netBalance: number;
  totalVoiceBalance: number;
  totalSmsBalance: number;
  sharedPoolSmsBalance?: number;
  sharedPoolVoiceBalance?: number;
}

export interface ConsolidatedReportData {
  rootId: string;
  month: string;
  date: string;
  summaryTotals: ConsolidatedSummaryTotals;
  branchesBreakdown: ConsolidatedBranchBreakdown[];
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const BN_MONTHS = [
  'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
  'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
];
const EN_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const toLocaleDigits = (val: string | number, lang: Language): string => {
  const s = String(val);
  if (lang !== 'bn') return s;
  return s.replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
};

export const formatConsolidatedMoney = (amount: number, lang: Language): string => {
  const rounded = Math.round(Number(amount) || 0);
  const absFormatted = Math.abs(rounded).toLocaleString('en-US');
  const sign = rounded < 0 ? '-' : '';
  return `${sign}৳ ${toLocaleDigits(absFormatted, lang)}`;
};

export const formatConsolidatedMonth = (monthStr: string, lang: Language): string => {
  const parts = String(monthStr || '').split('-');
  if (parts.length !== 2) return monthStr;
  const year = parts[0];
  const mIdx = Number(parts[1]) - 1;
  const monthName = (lang === 'bn' ? BN_MONTHS[mIdx] : EN_MONTHS[mIdx]) || parts[1];
  return `${monthName} ${toLocaleDigits(year, lang)}`;
};

export const formatConsolidatedDate = (dateStr: string, lang: Language): string => {
  const parts = String(dateStr || '').split('-');
  if (parts.length !== 3) return toLocaleDigits(dateStr, lang);
  const [y, m, d] = parts;
  return toLocaleDigits(`${d}/${m}/${y}`, lang);
};

interface ConsolidatedBranchPdfPageProps {
  madrasah: Institution | null;
  report: ConsolidatedReportData;
  rows: ConsolidatedBranchBreakdown[];
  lang: Language;
  logoDataUrl?: string | null;
  signatureDataUrl?: string | null;
  startIndex: number;
  pageIndex: number;
  totalPages: number;
  isLastPage: boolean;
}

export const ConsolidatedBranchPdfPageTemplate: React.FC<ConsolidatedBranchPdfPageProps> = ({
  madrasah,
  report,
  rows,
  lang,
  logoDataUrl,
  signatureDataUrl,
  startIndex,
  pageIndex,
  totalPages,
  isLastPage,
}) => {
  const isBn = lang === 'bn';
  const totals = report.summaryTotals;
  const monthLabel = formatConsolidatedMonth(report.month, lang);
  const dateLabel = formatConsolidatedDate(report.date, lang);
  const printDate = formatConsolidatedDate(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date()),
    lang
  );

  return (
    <div
      style={{
        width: '1123px',
        minHeight: '794px',
        backgroundColor: '#ffffff',
        color: '#0f172a',
        padding: '28px 34px',
        boxSizing: 'border-box',
        fontFamily: "'SolaimanLipi', 'Noto Sans Bengali', sans-serif",
        fontVariantNumeric: 'tabular-nums',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
      }}
    >
      <style>{`
        @font-face {
          font-family: 'SolaimanLipi';
          src: url(data:font/ttf;base64,${solaimanLipiBase64}) format('truetype');
          font-weight: normal;
          font-style: normal;
        }
        * { box-sizing: border-box; }
      `}</style>

      <div>
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '2px solid #1e3a8a',
            paddingBottom: '12px',
            marginBottom: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            {logoDataUrl ? (
              <img
                src={logoDataUrl}
                alt="Logo"
                style={{
                  width: '56px',
                  height: '56px',
                  objectFit: 'contain',
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  padding: '3px',
                }}
              />
            ) : null}
            <div>
              <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 700, color: '#1e3a8a', lineHeight: 1.25 }}>
                {madrasah?.name || (isBn ? 'মূল প্রতিষ্ঠান' : 'Main Institution')}
              </h1>
              {madrasah?.address ? (
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#475569' }}>
                  {madrasah.address}
                  {madrasah?.phone ? ` • ${toLocaleDigits(madrasah.phone, lang)}` : ''}
                </p>
              ) : null}
            </div>
          </div>

          <div style={{ textAlign: 'right' }}>
            <div
              style={{
                display: 'inline-block',
                backgroundColor: '#eff6ff',
                color: '#1d4ed8',
                border: '1px solid #bfdbfe',
                borderRadius: '8px',
                padding: '4px 12px',
                fontSize: '14px',
                fontWeight: 700,
              }}
            >
              {isBn ? 'সকল শাখার সমন্বিত তুলনামূলক রিপোর্ট' : 'Multi-Branch Consolidated Report'}
            </div>
            <div style={{ marginTop: '5px', fontSize: '12px', color: '#334155' }}>
              <span>
                {isBn ? 'আর্থিক মাস: ' : 'Financial Month: '}
                <strong>{monthLabel}</strong>
              </span>
              <span style={{ margin: '0 8px', color: '#cbd5e1' }}>|</span>
              <span>
                {isBn ? 'হাজিরার তারিখ: ' : 'Attendance Date: '}
                <strong>{dateLabel}</strong>
              </span>
              <span style={{ margin: '0 8px', color: '#cbd5e1' }}>|</span>
              <span>
                {isBn ? 'পৃষ্ঠা: ' : 'Page: '}
                <strong>
                  {toLocaleDigits(pageIndex + 1, lang)}/{toLocaleDigits(totalPages, lang)}
                </strong>
              </span>
            </div>
          </div>
        </div>

        {/* Top 6 KPI Summary Strip on First Page */}
        {pageIndex === 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(6, 1fr)',
              gap: '10px',
              marginBottom: '16px',
            }}
          >
            {[
              {
                label: isBn ? 'মোট শিক্ষার্থী' : 'Total Students',
                value: toLocaleDigits(totals.totalStudents.toLocaleString('en-US'), lang),
                sub: isBn
                  ? `${toLocaleDigits(totals.totalBranches, lang)} টি ক্যাম্পাস • ${toLocaleDigits(totals.totalClasses, lang)} টি শ্রেণি`
                  : `${totals.totalBranches} Campuses • ${totals.totalClasses} Classes`,
                bg: '#eff6ff',
                border: '#bfdbfe',
                color: '#1e40af',
              },
              {
                label: isBn ? 'মোট শিক্ষক' : 'Total Teachers',
                value: toLocaleDigits(totals.totalTeachers.toLocaleString('en-US'), lang),
                sub: isBn
                  ? `উপস্থিত: ${toLocaleDigits(totals.teacherPresent, lang)} (${toLocaleDigits(totals.teacherAttendancePct, lang)}%)`
                  : `Present: ${totals.teacherPresent} (${totals.teacherAttendancePct}%)`,
                bg: '#f5f3ff',
                border: '#ddd6fe',
                color: '#5b21b6',
              },
              {
                label: isBn ? 'আজকের উপস্থিতি' : "Today's Attendance",
                value: `${toLocaleDigits(totals.studentAttendancePct, lang)}%`,
                sub: isBn
                  ? `উপস্থিত ${toLocaleDigits(totals.studentPresent, lang)} • অনুপস্থিত ${toLocaleDigits(totals.studentAbsent, lang)}`
                  : `P: ${totals.studentPresent} • A: ${totals.studentAbsent}`,
                bg: '#ecfdf5',
                border: '#a7f3d0',
                color: '#065f46',
              },
              {
                label: isBn ? 'চলতি মাসে মোট আয়' : 'Monthly Income',
                value: formatConsolidatedMoney(totals.totalIncome, lang),
                sub: isBn
                  ? `ফি আদায়: ${formatConsolidatedMoney(totals.totalFeeCollected, lang)}`
                  : `Fee: ${formatConsolidatedMoney(totals.totalFeeCollected, lang)}`,
                bg: '#f0fdf4',
                border: '#bbf7d0',
                color: '#15803d',
              },
              {
                label: isBn ? 'চলতি মাসে মোট ব্যয়' : 'Monthly Expense',
                value: formatConsolidatedMoney(totals.totalExpense, lang),
                sub: isBn ? `মাস: ${monthLabel}` : `Month: ${monthLabel}`,
                bg: '#fff1f2',
                border: '#fecdd3',
                color: '#be123c',
              },
              {
                label: isBn ? 'নিট ব্যালেন্স' : 'Net Balance',
                value: formatConsolidatedMoney(totals.netBalance, lang),
                sub: isBn
                  ? `SMS: ${toLocaleDigits(totals.totalSmsBalance, lang)} • ৳${toLocaleDigits(totals.totalVoiceBalance.toFixed(0), lang)}`
                  : `SMS: ${totals.totalSmsBalance} • ৳${totals.totalVoiceBalance.toFixed(0)}`,
                bg: totals.netBalance >= 0 ? '#f0f9ff' : '#fef2f2',
                border: totals.netBalance >= 0 ? '#bae6fd' : '#fecaca',
                color: totals.netBalance >= 0 ? '#0369a1' : '#b91c1c',
              },
            ].map((kpi, i) => (
              <div
                key={i}
                style={{
                  backgroundColor: kpi.bg,
                  border: `1px solid ${kpi.border}`,
                  borderRadius: '10px',
                  padding: '9px 10px',
                }}
              >
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                  {kpi.label}
                </div>
                <div style={{ fontSize: '17px', fontWeight: 700, color: kpi.color, lineHeight: 1.2 }}>
                  {kpi.value}
                </div>
                <div style={{ fontSize: '10px', color: '#64748b', marginTop: '3px' }}>{kpi.sub}</div>
              </div>
            ))}
          </div>
        )}

        {/* Branch-by-Branch Comparison Table */}
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '11.5px',
          }}
        >
          <thead>
            <tr style={{ backgroundColor: '#1e3a8a', color: '#ffffff' }}>
              <th style={{ padding: '8px 6px', border: '1px solid #1e40af', textAlign: 'center', width: '34px' }}>
                {isBn ? 'ক্র.' : '#'}
              </th>
              <th style={{ padding: '8px 8px', border: '1px solid #1e40af', textAlign: 'left', width: '195px' }}>
                {isBn ? 'ক্যাম্পাস / শাখার নাম' : 'Campus / Branch'}
              </th>
              <th style={{ padding: '8px 6px', border: '1px solid #1e40af', textAlign: 'center' }}>
                {isBn ? 'শিক্ষার্থী' : 'Students'}
              </th>
              <th style={{ padding: '8px 6px', border: '1px solid #1e40af', textAlign: 'center' }}>
                {isBn ? 'শিক্ষক' : 'Teachers'}
              </th>
              <th style={{ padding: '8px 6px', border: '1px solid #1e40af', textAlign: 'center' }}>
                {isBn ? 'শ্রেণি' : 'Classes'}
              </th>
              <th style={{ padding: '8px 6px', border: '1px solid #1e40af', textAlign: 'center' }}>
                {isBn ? 'শিক্ষার্থী হাজিরা' : 'Student Att.'}
              </th>
              <th style={{ padding: '8px 6px', border: '1px solid #1e40af', textAlign: 'center' }}>
                {isBn ? 'শিক্ষক হাজিরা' : 'Teacher Att.'}
              </th>
              <th style={{ padding: '8px 8px', border: '1px solid #1e40af', textAlign: 'right' }}>
                {isBn ? 'মাসিক আয়' : 'Income'}
              </th>
              <th style={{ padding: '8px 8px', border: '1px solid #1e40af', textAlign: 'right' }}>
                {isBn ? 'ফি আদায়' : 'Fee Coll.'}
              </th>
              <th style={{ padding: '8px 8px', border: '1px solid #1e40af', textAlign: 'right' }}>
                {isBn ? 'মাসিক ব্যয়' : 'Expense'}
              </th>
              <th style={{ padding: '8px 8px', border: '1px solid #1e40af', textAlign: 'right' }}>
                {isBn ? 'নিট ব্যালেন্স' : 'Net Balance'}
              </th>
              <th style={{ padding: '8px 6px', border: '1px solid #1e40af', textAlign: 'center' }}>
                {isBn ? 'SMS / ভয়েস' : 'SMS / Voice'}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b, idx) => {
              const rowNum = startIndex + idx + 1;
              const isEven = idx % 2 === 1;
              return (
                <tr
                  key={b.id}
                  style={{
                    backgroundColor: b.isMain ? '#eff6ff' : isEven ? '#f8fafc' : '#ffffff',
                  }}
                >
                  <td style={{ padding: '7px 6px', border: '1px solid #cbd5e1', textAlign: 'center', fontWeight: 700 }}>
                    {toLocaleDigits(rowNum, lang)}
                  </td>
                  <td style={{ padding: '7px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>
                    <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '12px' }}>
                      {b.name}
                      {b.isMain && (
                        <span
                          style={{
                            marginLeft: '6px',
                            fontSize: '9.5px',
                            backgroundColor: '#1d4ed8',
                            color: '#ffffff',
                            padding: '1px 5px',
                            borderRadius: '4px',
                          }}
                        >
                          {isBn ? 'মূল ক্যাম্পাস' : 'Main'}
                        </span>
                      )}
                    </div>
                    {b.address ? (
                      <div style={{ fontSize: '10px', color: '#64748b', marginTop: '1px' }}>{b.address}</div>
                    ) : null}
                  </td>
                  <td style={{ padding: '7px 6px', border: '1px solid #cbd5e1', textAlign: 'center', fontWeight: 700 }}>
                    {toLocaleDigits(b.totalStudents, lang)}
                  </td>
                  <td style={{ padding: '7px 6px', border: '1px solid #cbd5e1', textAlign: 'center', fontWeight: 700 }}>
                    {toLocaleDigits(b.totalTeachers, lang)}
                  </td>
                  <td style={{ padding: '7px 6px', border: '1px solid #cbd5e1', textAlign: 'center' }}>
                    {toLocaleDigits(b.totalClasses, lang)}
                  </td>
                  <td style={{ padding: '7px 6px', border: '1px solid #cbd5e1', textAlign: 'center' }}>
                    <div style={{ fontWeight: 700, color: b.attendance.studentAttendancePct >= 75 ? '#047857' : '#b45309' }}>
                      {toLocaleDigits(b.attendance.studentAttendancePct, lang)}%
                    </div>
                    <div style={{ fontSize: '9.5px', color: '#64748b' }}>
                      {isBn
                        ? `উ: ${toLocaleDigits(b.attendance.studentPresent, lang)} / অ: ${toLocaleDigits(b.attendance.studentAbsent, lang)}`
                        : `P:${b.attendance.studentPresent} A:${b.attendance.studentAbsent}`}
                    </div>
                  </td>
                  <td style={{ padding: '7px 6px', border: '1px solid #cbd5e1', textAlign: 'center' }}>
                    <div style={{ fontWeight: 700, color: '#334155' }}>
                      {toLocaleDigits(b.attendance.teacherPresent, lang)}/{toLocaleDigits(b.totalTeachers, lang)}
                    </div>
                    <div style={{ fontSize: '9.5px', color: '#64748b' }}>
                      {isBn
                        ? `লে: ${toLocaleDigits(b.attendance.teacherLate, lang)} / অ: ${toLocaleDigits(b.attendance.teacherAbsent, lang)}`
                        : `L:${b.attendance.teacherLate} A:${b.attendance.teacherAbsent}`}
                    </div>
                  </td>
                  <td style={{ padding: '7px 8px', border: '1px solid #cbd5e1', textAlign: 'right', color: '#15803d', fontWeight: 700 }}>
                    {formatConsolidatedMoney(b.financials.totalIncome, lang)}
                  </td>
                  <td style={{ padding: '7px 8px', border: '1px solid #cbd5e1', textAlign: 'right', color: '#1d4ed8' }}>
                    {formatConsolidatedMoney(b.financials.totalFeeCollected, lang)}
                  </td>
                  <td style={{ padding: '7px 8px', border: '1px solid #cbd5e1', textAlign: 'right', color: '#be123c' }}>
                    {formatConsolidatedMoney(b.financials.totalExpense, lang)}
                  </td>
                  <td
                    style={{
                      padding: '7px 8px',
                      border: '1px solid #cbd5e1',
                      textAlign: 'right',
                      fontWeight: 700,
                      color: b.financials.netBalance >= 0 ? '#0369a1' : '#b91c1c',
                    }}
                  >
                    {formatConsolidatedMoney(b.financials.netBalance, lang)}
                  </td>
                  <td style={{ padding: '7px 6px', border: '1px solid #cbd5e1', textAlign: 'center', fontSize: '10.5px' }}>
                    {b.wallet.isSharedPool ? (
                      <span style={{ color: '#475569' }}>{isBn ? 'শেয়ার্ড পুল' : 'Shared Pool'}</span>
                    ) : (
                      <>
                        <div style={{ fontWeight: 700 }}>{toLocaleDigits(b.wallet.sms_balance, lang)} SMS</div>
                        <div style={{ color: '#64748b', fontSize: '10px' }}>
                          ৳ {toLocaleDigits(b.wallet.balance.toFixed(0), lang)}
                        </div>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}

            {/* Grand Total Row on Last Page */}
            {isLastPage && (
              <tr style={{ backgroundColor: '#e2e8f0', fontWeight: 700, color: '#0f172a' }}>
                <td colSpan={2} style={{ padding: '9px 8px', border: '1px solid #94a3b8', textAlign: 'right', fontSize: '12px' }}>
                  {isBn
                    ? `সর্বমোট (${toLocaleDigits(totals.totalBranches, lang)} টি ক্যাম্পাস)`
                    : `Grand Total (${totals.totalBranches} Campuses)`}
                </td>
                <td style={{ padding: '9px 6px', border: '1px solid #94a3b8', textAlign: 'center' }}>
                  {toLocaleDigits(totals.totalStudents, lang)}
                </td>
                <td style={{ padding: '9px 6px', border: '1px solid #94a3b8', textAlign: 'center' }}>
                  {toLocaleDigits(totals.totalTeachers, lang)}
                </td>
                <td style={{ padding: '9px 6px', border: '1px solid #94a3b8', textAlign: 'center' }}>
                  {toLocaleDigits(totals.totalClasses, lang)}
                </td>
                <td style={{ padding: '9px 6px', border: '1px solid #94a3b8', textAlign: 'center', color: '#065f46' }}>
                  {toLocaleDigits(totals.studentAttendancePct, lang)}% ({toLocaleDigits(totals.studentPresent, lang)})
                </td>
                <td style={{ padding: '9px 6px', border: '1px solid #94a3b8', textAlign: 'center' }}>
                  {toLocaleDigits(totals.teacherPresent, lang)}/{toLocaleDigits(totals.totalTeachers, lang)}
                </td>
                <td style={{ padding: '9px 8px', border: '1px solid #94a3b8', textAlign: 'right', color: '#15803d' }}>
                  {formatConsolidatedMoney(totals.totalIncome, lang)}
                </td>
                <td style={{ padding: '9px 8px', border: '1px solid #94a3b8', textAlign: 'right', color: '#1d4ed8' }}>
                  {formatConsolidatedMoney(totals.totalFeeCollected, lang)}
                </td>
                <td style={{ padding: '9px 8px', border: '1px solid #94a3b8', textAlign: 'right', color: '#be123c' }}>
                  {formatConsolidatedMoney(totals.totalExpense, lang)}
                </td>
                <td
                  style={{
                    padding: '9px 8px',
                    border: '1px solid #94a3b8',
                    textAlign: 'right',
                    color: totals.netBalance >= 0 ? '#0369a1' : '#b91c1c',
                  }}
                >
                  {formatConsolidatedMoney(totals.netBalance, lang)}
                </td>
                <td style={{ padding: '9px 6px', border: '1px solid #94a3b8', textAlign: 'center', fontSize: '10.5px' }}>
                  <div>{toLocaleDigits(totals.totalSmsBalance, lang)} SMS</div>
                  <div>৳ {toLocaleDigits(totals.totalVoiceBalance.toFixed(0), lang)}</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Footer / Signature */}
      <div
        style={{
          marginTop: '20px',
          paddingTop: '12px',
          borderTop: '1px solid #cbd5e1',
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          fontSize: '11px',
          color: '#64748b',
        }}
      >
        <div>
          {isBn ? `রিপোর্ট তৈরির তারিখ: ${printDate}` : `Generated on: ${printDate}`}
        </div>
        {isLastPage && (
          <div style={{ textAlign: 'center', minWidth: '180px' }}>
            {signatureDataUrl ? (
              <img
                src={signatureDataUrl}
                alt="Signature"
                style={{ height: '38px', maxWidth: '150px', objectFit: 'contain', margin: '0 auto 4px', display: 'block' }}
              />
            ) : (
              <div style={{ height: '32px' }} />
            )}
            <div style={{ borderTop: '1px solid #475569', paddingTop: '4px', fontWeight: 700, color: '#1e293b' }}>
              {isBn ? 'প্রধান পরিচালক / অধ্যক্ষের স্বাক্ষর' : 'Principal / Director Signature'}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
