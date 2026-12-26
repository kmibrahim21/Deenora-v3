import React from 'react';

export interface FeeReceiptProps {
  student: any;
  month: string;
  madrasah: any;
  lang: 'en' | 'bn';
  receiptId?: string;
  receiptTitle?: string;
  voucherNo?: string | null;
  /** Optional: render only one copy per page (used automatically when items overflow half-A4) */
  singleCopyMode?: 'office' | 'student';
}

interface ReceiptMeta {
  isBangla: boolean;
  config: any;
  cleanVoucherNo: string;
  receiptId: string;
  isAdmissionReceipt: boolean;
  isNonMonthlyReceipt: boolean;
  t: {
    title: string;
    receiptNo: string;
    date: string;
    studentDetails: string;
    name: string;
    class: string;
    roll: string;
    section: string;
    month: string;
    description: string;
    amount: string;
    monthlyFees: string;
    discount: string;
    totalPaid: string;
    balanceDue: string;
    previousDue: string;
    authSignature: string;
    principalSignature: string;
    computerGenerated: string;
    currency: string;
    officeCopy: string;
    studentCopy: string;
    cutHere: string;
  };
  discountVal: number;
  paidVal: number;
  prevDueVal: number;
  balDueVal: number;
  feeItems: Array<{ name?: string; category_name?: string; amount?: number }>;
  dateStr: string;
  institutionName: string;
  className: string;
}

const FONT_STACK = "'SolaimanLipi', 'Noto Sans Bengali', 'Hind Siliguri', sans-serif";

function parseConfigJson(raw: any): any {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) || {};
    } catch {
      return {};
    }
  }
  return raw;
}

function buildReceiptMeta(
  student: any,
  month: string,
  madrasah: any,
  lang: 'en' | 'bn',
  propReceiptId?: string,
  receiptTitle?: string,
  voucherNo?: string | null
): ReceiptMeta {
  const isBangla = lang === 'bn';
  const config = parseConfigJson(madrasah?.config_json);
  const cleanVoucherNo = String(voucherNo || student?.voucher_no || '').trim();
  const receiptId = propReceiptId || (cleanVoucherNo ? `#${cleanVoucherNo}` : `#REC-${Date.now().toString().slice(-6)}`);

  const rawFeeItems: Array<{ name?: string; category_name?: string; amount?: number }> = Array.isArray(student?.fee_items)
    ? student.fee_items
    : [];
  const hasAdmissionInItems = rawFeeItems.some(item => /ভর্তি|admission/i.test(`${item?.name || ''} ${item?.category_name || ''}`));
  const hasMonthlyInItems = rawFeeItems.some(item => /মাসিক|বেতন|monthly|tuition/i.test(`${item?.name || ''} ${item?.category_name || ''}`));
  const isAdmissionMonthLabel = /ভর্তি|admission/i.test(month || '');
  const isOneTimeMonthLabel = /এককালীন|one[\s-]?time/i.test(month || '');
  const isAdmissionReceipt = Boolean(
    student?.is_admission_receipt ||
    isAdmissionMonthLabel ||
    (hasAdmissionInItems && !hasMonthlyInItems)
  );
  const isNonMonthlyReceipt = isAdmissionReceipt || isOneTimeMonthLabel;

  const resolvedTitle =
    receiptTitle ||
    student?.receipt_title ||
    (isAdmissionReceipt
      ? (isBangla ? 'ভর্তি রসিদ' : 'ADMISSION RECEIPT')
      : (isBangla ? 'ফি পেমেন্ট মানি রিসিট' : 'FEE PAYMENT RECEIPT'));

  const t = {
    title: resolvedTitle,
    receiptNo: cleanVoucherNo
      ? (isBangla ? 'ভাউচার / রিসিট নং' : 'Voucher / Receipt No')
      : (isBangla ? 'রিসিট নং' : 'Receipt No'),
    date: isBangla ? 'তারিখ' : 'Date',
    studentDetails: isBangla ? 'শিক্ষার্থীর বিবরণ:' : 'Student Details:',
    name: isBangla ? 'নাম' : 'Name',
    class: isBangla ? 'শ্রেণি' : 'Class',
    roll: isBangla ? 'রোল' : 'Roll',
    section: isBangla ? 'শাখা' : 'Section',
    month: isNonMonthlyReceipt ? (isBangla ? 'ধরন' : 'Type') : (isBangla ? 'মাস' : 'Month'),
    description: isBangla ? 'বিবরণ' : 'Description',
    amount: isBangla ? 'পরিমাণ' : 'Amount',
    monthlyFees: isAdmissionReceipt
      ? (isBangla ? 'ভর্তি ফি ও অন্যান্য চার্জ' : 'Admission Fee & Other Charges')
      : (isBangla ? 'মাসিক ফি ও অন্যান্য চার্জ' : 'Monthly Fees & Other Charges'),
    discount: isBangla ? 'ডিসকাউন্ট (ছাড়)' : 'Discount Applied',
    totalPaid: isNonMonthlyReceipt
      ? (isBangla ? 'মোট জমা' : 'Total Paid')
      : (isBangla ? 'মোট জমা (এই মাসে)' : 'Total Paid (This Month)'),
    balanceDue: isBangla ? 'বকেয়া' : 'Balance Due',
    previousDue: isBangla ? 'পূর্বের বকেয়া' : 'Previous Due',
    authSignature: isBangla ? 'হিসাব রক্ষক' : 'Accounts Officer',
    principalSignature: isBangla ? 'প্রতিষ্ঠান প্রধান' : 'Head of Institution',
    computerGenerated: isBangla ? 'এটি একটি কম্পিউটার জেনারেটেড রিসিট' : 'Computer-generated official receipt',
    currency: isBangla ? '৳' : 'BDT',
    officeCopy: isBangla ? 'অফিস কপি' : 'Office Copy',
    studentCopy: isBangla ? 'শিক্ষার্থী কপি' : 'Student Copy',
    cutHere: isBangla ? 'এখান থেকে কাটুন' : 'Cut Here',
  };

  const discountVal = Number(
    student?.discount ?? student?.total_discount ?? student?.discount_amount ?? student?.paymentDetails?.discount ?? 0
  ) || 0;
  const paidVal = Number(student?.total_paid ?? 0) || 0;
  const prevDueVal = Number(student?.previous_due ?? 0) || 0;
  const balDueVal = Math.max(0, Number(student?.balance_due ?? 0) || 0);

  const fallbackPayable = Number(student?.total_payable ?? 0) > 0
    ? Number(student.total_payable)
    : Math.max(0, paidVal + discountVal + balDueVal - prevDueVal);

  const feeItems = rawFeeItems.length > 0
    ? rawFeeItems
    : [{ name: t.monthlyFees, amount: fallbackPayable || (paidVal + discountVal) }];

  const dateStr = (() => {
    const rawDate = student?.transaction_date;
    try {
      const dt = rawDate ? new Date(rawDate.includes('T') ? rawDate : `${rawDate}T00:00:00`) : new Date();
      if (!isNaN(dt.getTime())) {
        return dt.toLocaleDateString(isBangla ? 'bn-BD' : 'en-US');
      }
    } catch {
      // fall through
    }
    return new Date().toLocaleDateString(isBangla ? 'bn-BD' : 'en-US');
  })();

  const institutionName = String(madrasah?.name || (isBangla ? 'শিক্ষা প্রতিষ্ঠান' : 'Institution')).trim();
  const className = String(student?.class_name || student?.classes?.class_name || '-').trim();

  return {
    isBangla,
    config,
    cleanVoucherNo,
    receiptId,
    isAdmissionReceipt,
    isNonMonthlyReceipt,
    t,
    discountVal,
    paidVal,
    prevDueVal,
    balDueVal,
    feeItems,
    dateStr,
    institutionName,
    className,
  };
}

export const FeeReceiptTemplate: React.FC<FeeReceiptProps> = ({
  student,
  month,
  madrasah,
  lang,
  receiptId: propReceiptId,
  receiptTitle,
  voucherNo,
  singleCopyMode,
}) => {
  const receiptIdStable = React.useMemo(
    () => propReceiptId || (String(voucherNo || student?.voucher_no || '').trim()
      ? `#${String(voucherNo || student?.voucher_no || '').trim()}`
      : `#REC-${Date.now().toString().slice(-6)}`),
    [propReceiptId, voucherNo, student?.voucher_no]
  );

  const meta = buildReceiptMeta(student, month, madrasah, lang, receiptIdStable, receiptTitle, voucherNo);
  const { isBangla, config, t, discountVal, paidVal, prevDueVal, balDueVal, feeItems, dateStr, institutionName, className } = meta;

  const isSingleCopy = Boolean(singleCopyMode);
  const itemCount = feeItems.length;
  // Auto-compact spacing when stacked dual-copy holds 5+ rows (common on Admission receipts)
  const isCompact = !isSingleCopy && itemCount >= 5;
  const isUltraCompact = !isSingleCopy && itemCount >= 7;

  // Never apply letter-spacing on Bengali text — it breaks conjuncts (যুক্তাক্ষর) in Chromium & html-to-image.
  const enTrack = (val: string) => (isBangla ? {} : { letterSpacing: val });
  const logoSize = isSingleCopy ? 56 : isUltraCompact ? 40 : isCompact ? 44 : 50;
  const sigHeight = Math.min(Math.max(Number(config?.signature_height) || 28, 22), isSingleCopy ? 42 : isUltraCompact ? 24 : 30);

  const cellPadY = isSingleCopy ? '7px' : isUltraCompact ? '3px' : isCompact ? '4px' : '5px';
  const cellFontSize = isSingleCopy ? '12.5px' : isUltraCompact ? '10.5px' : isCompact ? '11px' : '11.5px';
  const cardPad = isSingleCopy ? '22px' : isUltraCompact ? '10px 14px' : isCompact ? '12px 14px' : '14px 16px';

  const ReceiptContent = ({ copyType }: { copyType: string }) => (
    <div
      className="relative bg-white flex flex-col justify-between"
      style={{
        width: '100%',
        boxSizing: 'border-box',
        border: '2px dashed #1E3A8A',
        borderRadius: '12px',
        padding: cardPad,
        minHeight: isSingleCopy ? '540px' : '504px',
        flex: isSingleCopy ? '0 0 auto' : '1 1 auto',
        fontFamily: FONT_STACK,
        lineHeight: 1.4,
      }}
    >
      {/* Background Watermark — strictly behind foreground content */}
      <div
        className="pointer-events-none"
        style={{
          position: 'absolute',
          inset: '8px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          opacity: 0.04,
          zIndex: 0,
        }}
      >
        {madrasah?.logo_url ? (
          <img
            src={madrasah.logo_url}
            alt=""
            style={{
              maxWidth: '48%',
              maxHeight: '58%',
              objectFit: 'contain',
              filter: 'grayscale(100%)',
              transform: 'rotate(-22deg)',
            }}
            crossOrigin="anonymous"
          />
        ) : (
          <div
            style={{
              fontSize: '42px',
              fontWeight: 700,
              textAlign: 'center',
              color: '#0f172a',
              transform: 'rotate(-22deg)',
              lineHeight: 1.25,
              maxWidth: '85%',
              wordBreak: 'break-word',
            }}
          >
            {institutionName}
          </div>
        )}
      </div>

      {/* Main Content */}
      <div style={{ position: 'relative', zIndex: 10 }}>
        {/* Header Row: Logo + Institution Name/Address + Inline Copy Badge (NO absolute overlap!) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '12px',
            borderBottom: '2px solid rgba(30, 58, 138, 0.2)',
            paddingBottom: isUltraCompact ? '6px' : '8px',
            marginBottom: isUltraCompact ? '6px' : '8px',
          }}
        >
          <div
            style={{
              width: `${logoSize}px`,
              height: `${logoSize}px`,
              minWidth: `${logoSize}px`,
              minHeight: `${logoSize}px`,
              backgroundColor: '#eff6ff',
              border: '1.5px solid rgba(30, 58, 138, 0.35)',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '2px',
              boxSizing: 'border-box',
              overflow: 'hidden',
              flexShrink: 0,
            }}
          >
            {madrasah?.logo_url ? (
              <img
                src={madrasah.logo_url}
                alt="Logo"
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                crossOrigin="anonymous"
              />
            ) : (
              <span style={{ fontSize: `${Math.round(logoSize * 0.48)}px`, fontWeight: 700, color: '#1E3A8A', lineHeight: 1 }}>
                {institutionName.charAt(0)}
              </span>
            )}
          </div>

          <div style={{ flex: '1 1 0%', minWidth: 0 }}>
            <h1
              style={{
                margin: 0,
                fontSize: isSingleCopy ? '21px' : isUltraCompact ? '16px' : '18px',
                fontWeight: 700,
                color: '#1E3A8A',
                lineHeight: 1.32,
                wordBreak: 'break-word',
                overflowWrap: 'anywhere',
              }}
            >
              {institutionName}
            </h1>
            {madrasah?.address && (
              <p
                style={{
                  margin: '2px 0 0 0',
                  fontSize: isSingleCopy ? '11.5px' : '10px',
                  fontWeight: 600,
                  color: '#334155',
                  lineHeight: 1.38,
                  wordBreak: 'break-word',
                }}
              >
                {madrasah.address}
              </p>
            )}
            {madrasah?.phone && (
              <p
                style={{
                  margin: '1px 0 0 0',
                  fontSize: isSingleCopy ? '11px' : '9.5px',
                  fontWeight: 600,
                  color: '#475569',
                  lineHeight: 1.35,
                }}
              >
                {isBangla ? 'মোবাইল:' : 'Phone:'} {madrasah.phone}
              </p>
            )}
          </div>

          {/* Copy Badge inline — never overlaps header text */}
          <div
            style={{
              flexShrink: 0,
              alignSelf: 'flex-start',
              padding: '4px 10px',
              backgroundColor: '#1E3A8A',
              color: '#ffffff',
              borderRadius: '6px',
              fontSize: '10px',
              fontWeight: 700,
              lineHeight: 1.3,
              whiteSpace: 'nowrap',
              textTransform: isBangla ? 'none' : 'uppercase',
              ...enTrack('0.08em'),
            }}
          >
            {copyType}
          </div>
        </div>

        {/* Title Pill */}
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: isUltraCompact ? '6px' : '8px' }}>
          <div
            style={{
              padding: isUltraCompact ? '3px 16px' : '4px 20px',
              backgroundColor: '#1E3A8A',
              color: '#ffffff',
              borderRadius: '9999px',
              fontSize: isSingleCopy ? '13px' : '11.5px',
              fontWeight: 700,
              lineHeight: 1.35,
              textAlign: 'center',
              textTransform: isBangla ? 'none' : 'uppercase',
              ...enTrack('0.1em'),
            }}
          >
            {t.title}
          </div>
        </div>

        {/* Receipt No & Date Bar */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            marginBottom: isUltraCompact ? '6px' : '8px',
            padding: '0 4px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
            <span style={{ fontSize: '10px', fontWeight: 700, color: '#475569', lineHeight: 1.35, ...enTrack('0.05em') }}>
              {t.receiptNo}:
            </span>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#1E3A8A', lineHeight: 1.35, wordBreak: 'break-all' }}>
              {meta.receiptId}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            <span style={{ fontSize: '10px', fontWeight: 700, color: '#475569', lineHeight: 1.35, ...enTrack('0.05em') }}>
              {t.date}:
            </span>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0f172a', lineHeight: 1.35, whiteSpace: 'nowrap' }}>
              {dateStr}
            </span>
          </div>
        </div>

        {/* Student Details Box — fixed 2-column grid (NO sm: breakpoints that collapse on mobile!) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1.75fr) minmax(0, 1fr)',
            columnGap: '14px',
            rowGap: '4px',
            backgroundColor: '#f1f5f9',
            border: '1.5px solid #cbd5e1',
            borderRadius: '8px',
            padding: isUltraCompact ? '7px 10px' : '9px 12px',
            marginBottom: isUltraCompact ? '7px' : '10px',
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              borderRight: '1.5px solid #cbd5e1',
              paddingRight: '12px',
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', minWidth: 0 }}>
              <span style={{ fontSize: '10px', fontWeight: 700, color: '#475569', width: isBangla ? '42px' : '46px', flexShrink: 0, lineHeight: 1.4 }}>
                {t.name}:
              </span>
              <span
                style={{
                  fontSize: isSingleCopy ? '13px' : '12px',
                  fontWeight: 700,
                  color: '#020617',
                  lineHeight: 1.4,
                  minWidth: 0,
                  wordBreak: 'break-word',
                  overflowWrap: 'anywhere',
                }}
              >
                {student?.student_name || '-'}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', minWidth: 0 }}>
              <span style={{ fontSize: '10px', fontWeight: 700, color: '#475569', width: isBangla ? '42px' : '46px', flexShrink: 0, lineHeight: 1.4 }}>
                {t.class}:
              </span>
              <span
                style={{
                  fontSize: isSingleCopy ? '12.5px' : '11.5px',
                  fontWeight: 700,
                  color: '#0f172a',
                  lineHeight: 1.4,
                  minWidth: 0,
                  wordBreak: 'break-word',
                }}
              >
                {className}
                {student?.section ? ` (${student.section})` : ''}
              </span>
            </div>
          </div>

          <div
            style={{
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', minWidth: 0 }}>
              <span style={{ fontSize: '10px', fontWeight: 700, color: '#475569', width: isBangla ? '38px' : '44px', flexShrink: 0, lineHeight: 1.4 }}>
                {t.roll}:
              </span>
              <span style={{ fontSize: isSingleCopy ? '12.5px' : '11.5px', fontWeight: 700, color: '#0f172a', lineHeight: 1.4, minWidth: 0, wordBreak: 'break-word' }}>
                {student?.roll ?? '-'}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', minWidth: 0 }}>
              <span style={{ fontSize: '10px', fontWeight: 700, color: '#475569', width: isBangla ? '38px' : '44px', flexShrink: 0, lineHeight: 1.4 }}>
                {t.month}:
              </span>
              <span style={{ fontSize: isSingleCopy ? '12px' : '11px', fontWeight: 700, color: '#1E3A8A', lineHeight: 1.4, minWidth: 0, wordBreak: 'break-word' }}>
                {month || '-'}
              </span>
            </div>
          </div>
        </div>

        {/* Fee Items Table — fixed column widths to prevent horizontal overlap */}
        <div
          style={{
            border: '1.5px solid #94a3b8',
            borderRadius: '6px',
            overflow: 'hidden',
          }}
        >
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              tableLayout: 'fixed',
            }}
          >
            <thead>
              <tr style={{ backgroundColor: '#1E3A8A', color: '#ffffff' }}>
                <th
                  style={{
                    width: '72%',
                    padding: `${cellPadY} 12px`,
                    textAlign: 'left',
                    fontSize: '10.5px',
                    fontWeight: 700,
                    color: '#ffffff',
                    lineHeight: 1.4,
                    borderBottom: '1.5px solid #64748b',
                    textTransform: isBangla ? 'none' : 'uppercase',
                    ...enTrack('0.08em'),
                  }}
                >
                  {t.description}
                </th>
                <th
                  style={{
                    width: '28%',
                    padding: `${cellPadY} 12px`,
                    textAlign: 'right',
                    fontSize: '10.5px',
                    fontWeight: 700,
                    color: '#ffffff',
                    lineHeight: 1.4,
                    borderBottom: '1.5px solid #64748b',
                    textTransform: isBangla ? 'none' : 'uppercase',
                    ...enTrack('0.08em'),
                  }}
                >
                  {t.amount}
                </th>
              </tr>
            </thead>
            <tbody>
              {feeItems.map((item, idx) => (
                <tr key={idx} style={{ backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc' }}>
                  <td
                    style={{
                      padding: `${cellPadY} 12px`,
                      fontSize: cellFontSize,
                      fontWeight: 600,
                      color: '#0f172a',
                      lineHeight: 1.45,
                      borderBottom: '1px solid #cbd5e1',
                      wordBreak: 'break-word',
                      overflowWrap: 'anywhere',
                      verticalAlign: 'top',
                    }}
                  >
                    <span>{item?.name || '-'}</span>
                    {item?.category_name && item.category_name !== item.name && (
                      <span
                        style={{
                          display: 'inline-block',
                          marginLeft: '6px',
                          fontSize: '9px',
                          fontWeight: 700,
                          color: '#1e3a8a',
                          backgroundColor: '#dbeafe',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          border: '1px solid #93c5fd',
                          lineHeight: 1.35,
                        }}
                      >
                        {item.category_name}
                      </span>
                    )}
                  </td>
                  <td
                    style={{
                      padding: `${cellPadY} 12px`,
                      textAlign: 'right',
                      fontSize: cellFontSize,
                      fontWeight: 700,
                      color: '#020617',
                      lineHeight: 1.45,
                      borderBottom: '1px solid #cbd5e1',
                      whiteSpace: 'nowrap',
                      verticalAlign: 'top',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {t.currency} {Number(item?.amount || 0).toLocaleString()}
                  </td>
                </tr>
              ))}
              {prevDueVal > 0 && (
                <tr style={{ backgroundColor: '#fef3c7' }}>
                  <td
                    style={{
                      padding: `${cellPadY} 12px`,
                      fontSize: cellFontSize,
                      fontWeight: 700,
                      color: '#78350f',
                      lineHeight: 1.45,
                      borderBottom: '1px solid #fcd34d',
                    }}
                  >
                    {t.previousDue}
                  </td>
                  <td
                    style={{
                      padding: `${cellPadY} 12px`,
                      textAlign: 'right',
                      fontSize: cellFontSize,
                      fontWeight: 700,
                      color: '#78350f',
                      lineHeight: 1.45,
                      borderBottom: '1px solid #fcd34d',
                      whiteSpace: 'nowrap',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {t.currency} {prevDueVal.toLocaleString()}
                  </td>
                </tr>
              )}
              {discountVal > 0 && (
                <tr style={{ backgroundColor: '#ffedd5' }}>
                  <td
                    style={{
                      padding: `${cellPadY} 12px`,
                      fontSize: cellFontSize,
                      fontWeight: 700,
                      color: '#7c2d12',
                      fontStyle: isBangla ? 'normal' : 'italic',
                      lineHeight: 1.45,
                      borderBottom: '1px solid #fdba74',
                    }}
                  >
                    {t.discount}
                  </td>
                  <td
                    style={{
                      padding: `${cellPadY} 12px`,
                      textAlign: 'right',
                      fontSize: cellFontSize,
                      fontWeight: 700,
                      color: '#7c2d12',
                      lineHeight: 1.45,
                      borderBottom: '1px solid #fdba74',
                      whiteSpace: 'nowrap',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    -{t.currency} {discountVal.toLocaleString()}
                  </td>
                </tr>
              )}
              <tr style={{ backgroundColor: '#d1fae5' }}>
                <td
                  style={{
                    padding: `${cellPadY} 12px`,
                    fontSize: isSingleCopy ? '13px' : '12px',
                    fontWeight: 700,
                    color: '#064e3b',
                    lineHeight: 1.45,
                    borderTop: '2px solid #059669',
                  }}
                >
                  {t.totalPaid}
                </td>
                <td
                  style={{
                    padding: `${cellPadY} 12px`,
                    textAlign: 'right',
                    fontSize: isSingleCopy ? '13.5px' : '12.5px',
                    fontWeight: 700,
                    color: '#064e3b',
                    lineHeight: 1.45,
                    borderTop: '2px solid #059669',
                    whiteSpace: 'nowrap',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {t.currency} {paidVal.toLocaleString()}
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr style={{ backgroundColor: '#ffe4e6' }}>
                <td
                  style={{
                    padding: `${cellPadY} 12px`,
                    textAlign: 'right',
                    fontSize: isSingleCopy ? '11.5px' : '10.5px',
                    fontWeight: 700,
                    color: '#881337',
                    lineHeight: 1.45,
                    borderTop: '2px solid #e11d48',
                    textTransform: isBangla ? 'none' : 'uppercase',
                    ...enTrack('0.08em'),
                  }}
                >
                  {t.balanceDue}:
                </td>
                <td
                  style={{
                    padding: `${cellPadY} 12px`,
                    textAlign: 'right',
                    fontSize: isSingleCopy ? '14px' : '13px',
                    fontWeight: 700,
                    color: '#881337',
                    lineHeight: 1.45,
                    borderTop: '2px solid #e11d48',
                    whiteSpace: 'nowrap',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {t.currency} {balDueVal.toLocaleString()}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Footer Signature & Disclaimer */}
      <div style={{ position: 'relative', zIndex: 10, paddingTop: isSingleCopy ? '32px' : isUltraCompact ? '10px' : '14px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: '24px',
            marginBottom: isUltraCompact ? '6px' : '8px',
          }}
        >
          <div style={{ textAlign: 'center', width: '150px' }}>
            <div style={{ height: `${sigHeight}px`, marginBottom: '4px' }} />
            <div style={{ borderTop: '1.5px solid #0f172a', paddingTop: '4px' }}>
              <p style={{ margin: 0, fontSize: '10px', fontWeight: 700, color: '#0f172a', lineHeight: 1.35, ...enTrack('0.08em') }}>
                {t.authSignature}
              </p>
            </div>
          </div>

          <div style={{ textAlign: 'center', width: '160px' }}>
            <div
              style={{
                height: `${sigHeight}px`,
                marginBottom: '4px',
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'center',
              }}
            >
              {config?.signature_url ? (
                <img
                  src={config.signature_url}
                  style={{ maxHeight: `${sigHeight}px`, maxWidth: '140px', objectFit: 'contain', mixBlendMode: 'multiply' }}
                  alt="Signature"
                  crossOrigin="anonymous"
                />
              ) : null}
            </div>
            <div style={{ borderTop: '1.5px solid #0f172a', paddingTop: '4px' }}>
              <p style={{ margin: 0, fontSize: '10px', fontWeight: 700, color: '#0f172a', lineHeight: 1.35, ...enTrack('0.08em') }}>
                {t.principalSignature}
              </p>
            </div>
          </div>
        </div>

        <p
          style={{
            margin: 0,
            textAlign: 'center',
            color: '#475569',
            fontSize: '8.5px',
            fontWeight: 600,
            lineHeight: 1.4,
            borderTop: '1px solid #cbd5e1',
            paddingTop: '4px',
            wordBreak: 'break-word',
            ...enTrack('0.1em'),
          }}
        >
          {t.computerGenerated} • {institutionName}
        </p>
      </div>
    </div>
  );

  if (isSingleCopy) {
    return (
      <div
        className="font-solaiman"
        style={{
          width: '794px',
          minHeight: '580px',
          boxSizing: 'border-box',
          padding: '28px',
          backgroundColor: '#ffffff',
          display: 'flex',
          flexDirection: 'column',
          fontFamily: FONT_STACK,
        }}
      >
        <ReceiptContent copyType={singleCopyMode === 'student' ? t.studentCopy : t.officeCopy} />
      </div>
    );
  }

  return (
    <div
      className="font-solaiman"
      style={{
        width: '794px',
        minHeight: '1118px',
        boxSizing: 'border-box',
        padding: '16px 20px',
        backgroundColor: '#ffffff',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: '12px',
        fontFamily: FONT_STACK,
      }}
    >
      <ReceiptContent copyType={t.officeCopy} />

      {/* Clean 3-part flex Cut-Here divider (never overlaps!) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          padding: '2px 0',
          flexShrink: 0,
        }}
      >
        <div style={{ flex: 1, borderTop: '2px dashed #94a3b8' }} />
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexShrink: 0,
            fontSize: '9.5px',
            fontWeight: 700,
            color: '#475569',
            lineHeight: 1.3,
            textTransform: isBangla ? 'none' : 'uppercase',
            ...enTrack('0.25em'),
          }}
        >
          <span>✂</span>
          <span>{t.cutHere}</span>
        </div>
        <div style={{ flex: 1, borderTop: '2px dashed #94a3b8' }} />
      </div>

      <ReceiptContent copyType={t.studentCopy} />
    </div>
  );
};

/**
 * Compact single-copy thermal receipt layout for 58mm / 80mm printers.
 * Prevents squishing the dual-copy A4 template into narrow thermal paper.
 */
export const ThermalFeeReceiptTemplate: React.FC<FeeReceiptProps & { paperSize?: '58mm' | '80mm' }> = ({
  student,
  month,
  madrasah,
  lang,
  receiptId: propReceiptId,
  receiptTitle,
  voucherNo,
  paperSize = '58mm',
}) => {
  const receiptIdStable = React.useMemo(
    () => propReceiptId || (String(voucherNo || student?.voucher_no || '').trim()
      ? `#${String(voucherNo || student?.voucher_no || '').trim()}`
      : `#REC-${Date.now().toString().slice(-6)}`),
    [propReceiptId, voucherNo, student?.voucher_no]
  );

  const meta = buildReceiptMeta(student, month, madrasah, lang, receiptIdStable, receiptTitle, voucherNo);
  const { isBangla, t, discountVal, paidVal, prevDueVal, balDueVal, feeItems, dateStr, institutionName, className } = meta;
  const widthPx = paperSize === '80mm' ? 302 : 219;

  return (
    <div
      className="font-solaiman"
      style={{
        width: `${widthPx}px`,
        boxSizing: 'border-box',
        padding: paperSize === '80mm' ? '12px' : '8px',
        backgroundColor: '#ffffff',
        color: '#000000',
        fontFamily: FONT_STACK,
        fontSize: paperSize === '80mm' ? '11px' : '9.5px',
        lineHeight: 1.45,
      }}
    >
      <div style={{ textAlign: 'center', borderBottom: '1px dashed #000000', paddingBottom: '6px', marginBottom: '6px' }}>
        {madrasah?.logo_url && (
          <img
            src={madrasah.logo_url}
            alt=""
            style={{ width: '36px', height: '36px', objectFit: 'contain', margin: '0 auto 4px auto', display: 'block', filter: 'grayscale(100%)' }}
            crossOrigin="anonymous"
          />
        )}
        <div style={{ fontSize: paperSize === '80mm' ? '14px' : '12px', fontWeight: 700, wordBreak: 'break-word', lineHeight: 1.3 }}>
          {institutionName}
        </div>
        {madrasah?.address && (
          <div style={{ fontSize: paperSize === '80mm' ? '9.5px' : '8.5px', wordBreak: 'break-word', marginTop: '2px' }}>
            {madrasah.address}
          </div>
        )}
        {madrasah?.phone && (
          <div style={{ fontSize: paperSize === '80mm' ? '9.5px' : '8.5px' }}>
            {isBangla ? 'মোবাইল:' : 'Phone:'} {madrasah.phone}
          </div>
        )}
      </div>

      <div style={{ textAlign: 'center', marginBottom: '6px' }}>
        <span
          style={{
            display: 'inline-block',
            border: '1px solid #000000',
            borderRadius: '4px',
            padding: '2px 8px',
            fontWeight: 700,
            fontSize: paperSize === '80mm' ? '11px' : '9.5px',
          }}
        >
          {t.title}
        </span>
      </div>

      <div style={{ borderBottom: '1px dashed #000000', paddingBottom: '5px', marginBottom: '5px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
          <span>{t.receiptNo}: <strong>{meta.receiptId}</strong></span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
          <span>{t.date}: {dateStr}</span>
        </div>
        <div style={{ wordBreak: 'break-word' }}>
          <strong>{t.name}:</strong> {student?.student_name || '-'}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px', flexWrap: 'wrap' }}>
          <span>{t.class}: {className}</span>
          <span>{t.roll}: {student?.roll ?? '-'}</span>
        </div>
        <div>{t.month}: <strong>{month || '-'}</strong></div>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginBottom: '6px' }}>
        <thead>
          <tr style={{ borderBottom: '1px dashed #000000' }}>
            <th style={{ width: '68%', textAlign: 'left', padding: '2px 0', fontWeight: 700 }}>{t.description}</th>
            <th style={{ width: '32%', textAlign: 'right', padding: '2px 0', fontWeight: 700 }}>{t.amount}</th>
          </tr>
        </thead>
        <tbody>
          {feeItems.map((item, idx) => (
            <tr key={idx} style={{ borderBottom: '1px dotted #cbd5e1' }}>
              <td style={{ padding: '3px 4px 3px 0', wordBreak: 'break-word', verticalAlign: 'top' }}>{item?.name || '-'}</td>
              <td style={{ padding: '3px 0', textAlign: 'right', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                {t.currency}{Number(item?.amount || 0).toLocaleString()}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ borderTop: '1px dashed #000000', paddingTop: '4px' }}>
        {prevDueVal > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{t.previousDue}:</span>
            <span>{t.currency}{prevDueVal.toLocaleString()}</span>
          </div>
        )}
        {discountVal > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{t.discount}:</span>
            <span>-{t.currency}{discountVal.toLocaleString()}</span>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, borderTop: '1px solid #000000', marginTop: '3px', paddingTop: '3px', fontSize: paperSize === '80mm' ? '12.5px' : '11px' }}>
          <span>{t.totalPaid}:</span>
          <span>{t.currency}{paidVal.toLocaleString()}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, borderTop: '1px dotted #000000', marginTop: '2px', paddingTop: '2px' }}>
          <span>{t.balanceDue}:</span>
          <span>{t.currency}{balDueVal.toLocaleString()}</span>
        </div>
      </div>

      <div style={{ textAlign: 'center', borderTop: '1px dashed #000000', marginTop: '8px', paddingTop: '6px', fontSize: paperSize === '80mm' ? '9.5px' : '8.5px' }}>
        <div>{t.computerGenerated}</div>
        <div style={{ fontWeight: 700, marginTop: '2px' }}>{isBangla ? '*** ধন্যবাদ ***' : '*** THANK YOU ***'}</div>
      </div>
    </div>
  );
};
