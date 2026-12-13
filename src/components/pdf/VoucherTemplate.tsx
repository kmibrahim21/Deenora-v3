import React from 'react';
import { stripVoucherTag } from '../../utils/voucherHelper';

export interface VoucherEntryInput {
  id: string;
  type: 'income' | 'expense';
  category: string;
  amount: number;
  description?: string | null;
  transaction_date: string;
  created_at?: string;
}

interface VoucherTemplateProps {
  madrasah: any;
  entry: VoucherEntryInput;
  voucherNo: string;
  lang: 'en' | 'bn';
}

export const VoucherTemplate: React.FC<VoucherTemplateProps> = ({
  madrasah,
  entry,
  voucherNo,
  lang,
}) => {
  const isBangla = lang === 'bn';
  const isIncome = entry.type === 'income';
  const config = (() => {
    const raw = madrasah?.config_json;
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw);
      } catch {
        return {};
      }
    }
    return raw || {};
  })();

  const formattedDate = (() => {
    const dateStr = entry.transaction_date;
    if (!dateStr) return '-';
    try {
      const normalized = dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00`;
      const d = new Date(normalized);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString(isBangla ? 'bn-BD' : 'en-US', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  })();

  const rawWithoutFeeId = (entry.description || '').split(' || FEE_ID: ')[0];
  const rawWithoutMeta = rawWithoutFeeId.split(' {')[0].replace(/\s*\{[\s\S]*$/, '');
  const cleanDescription = stripVoucherTag(rawWithoutMeta) || entry.category || '-';

  const displayCategory =
    entry.category === 'donation' || entry.category === 'donations'
      ? isBangla
        ? 'দান ও অনুদান'
        : 'Donation'
      : entry.category || (isIncome ? (isBangla ? 'আয়' : 'Income') : isBangla ? 'ব্যয়' : 'Expense');

  const amountNum = Number(entry.amount) || 0;
  const formattedAmount = amountNum.toLocaleString(isBangla ? 'bn-BD' : 'en-US', {
    minimumFractionDigits: amountNum % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });

  const accentBorder = isIncome ? '#059669' : '#e11d48';
  const accentSoftBg = isIncome ? '#ecfdf5' : '#fff1f2';
  const accentText = isIncome ? '#065f46' : '#9f1239';
  const accentBadgeBg = isIncome ? '#059669' : '#e11d48';

  const t = {
    bannerTitle: isIncome
      ? isBangla
        ? 'আয় ভাউচার (INCOME VOUCHER)'
        : 'INCOME VOUCHER'
      : isBangla
        ? 'ব্যয় ভাউচার (EXPENSE VOUCHER)'
        : 'EXPENSE VOUCHER',
    voucherNo: isBangla ? 'ভাউচার নং' : 'Voucher No',
    date: isBangla ? 'তারিখ' : 'Date',
    typeLabel: isBangla ? 'লেনদেনের ধরন' : 'Transaction Type',
    typeValue: isIncome
      ? isBangla
        ? 'আয় (Income)'
        : 'Income'
      : isBangla
        ? 'ব্যয় (Expense)'
        : 'Expense',
    category: isBangla ? 'খাত' : 'Category',
    description: isBangla ? 'বিবরণ' : 'Description',
    amount: isBangla ? 'পরিমাণ' : 'Amount',
    totalAmount: isBangla ? 'সর্বমোট পরিমাণ' : 'Total Amount',
    currency: '৳',
    partySig: isIncome
      ? isBangla
        ? 'প্রদানকারীর স্বাক্ষর'
        : 'Depositor / Payer'
      : isBangla
        ? 'গ্রহণকারীর স্বাক্ষর'
        : 'Receiver Signature',
    accountantSig: isBangla ? 'হিসাবরক্ষক' : 'Accountant',
    principalSig: isBangla ? 'প্রধান শিক্ষক / মুহতামিম' : 'Head / Muhtamim',
    footerNote: isBangla
      ? 'সফটওয়্যার জেনারেটেড অফিসিয়াল ভাউচার'
      : 'Computer-generated official accounting voucher',
  };

  return (
    <div
      className={`w-[794px] bg-white p-8 box-border text-slate-900 font-solaiman`}
      style={{ fontFamily: "'SolaimanLipi', 'Noto Sans Bengali', sans-serif" }}
    >
      <div
        className="border-[2.5px] rounded-2xl p-6 relative overflow-hidden bg-white flex flex-col justify-between min-h-[540px]"
        style={{ borderColor: accentBorder }}
      >
        {/* Subtle Watermark */}
        <div className="absolute inset-0 flex items-center justify-center opacity-[0.035] pointer-events-none -rotate-[24deg] px-12">
          {madrasah?.logo_url ? (
            <img
              src={madrasah.logo_url}
              alt="Watermark"
              className="max-w-[55%] max-h-[55%] object-contain grayscale"
              crossOrigin="anonymous"
            />
          ) : (
            <h1 className="text-5xl font-black uppercase text-center text-slate-900 leading-tight">
              {madrasah?.name || ''}
            </h1>
          )}
        </div>

        <div className="relative z-10 space-y-5">
          {/* Institution Header */}
          <div className="flex items-center gap-4 pb-4 border-b-2 border-slate-200">
            <div
              className="w-16 h-16 rounded-xl border-2 flex items-center justify-center p-1 shrink-0 bg-slate-50"
              style={{ borderColor: `${accentBorder}40` }}
            >
              {madrasah?.logo_url ? (
                <img
                  src={madrasah.logo_url}
                  alt="Logo"
                  className="max-w-full max-h-full object-contain"
                  crossOrigin="anonymous"
                />
              ) : (
                <span className="text-2xl font-black" style={{ color: accentText }}>
                  {(madrasah?.name || 'V').charAt(0)}
                </span>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <h1 className="text-2xl font-black text-slate-900 leading-tight break-words">
                {madrasah?.name || (isBangla ? 'প্রতিষ্ঠানের নাম' : 'Institution Name')}
              </h1>
              {madrasah?.address && (
                <p className="text-xs font-bold text-slate-600 mt-0.5 break-words">
                  {madrasah.address}
                </p>
              )}
              {madrasah?.phone && (
                <p className="text-xs font-bold text-slate-600">
                  {isBangla ? 'মোবাইল:' : 'Phone:'} {madrasah.phone}
                </p>
              )}
            </div>
          </div>

          {/* Colored Title Banner */}
          <div className="flex justify-center">
            <div
              className="px-7 py-2 rounded-full text-white text-sm font-black tracking-wider shadow-sm"
              style={{ backgroundColor: accentBadgeBg }}
            >
              {t.bannerTitle}
            </div>
          </div>

          {/* Metadata Row */}
          <div
            className="grid grid-cols-3 gap-3 p-3.5 rounded-xl border text-xs"
            style={{ backgroundColor: accentSoftBg, borderColor: `${accentBorder}35` }}
          >
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                {t.voucherNo}
              </p>
              <p className="text-sm font-black mt-0.5 font-mono" style={{ color: accentText }}>
                #{voucherNo}
              </p>
            </div>
            <div className="text-center">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                {t.typeLabel}
              </p>
              <p className="text-sm font-black mt-0.5" style={{ color: accentText }}>
                {t.typeValue}
              </p>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                {t.date}
              </p>
              <p className="text-sm font-black text-slate-900 mt-0.5">{formattedDate}</p>
            </div>
          </div>

          {/* Details Table */}
          <div className="border-2 border-slate-300 rounded-xl overflow-hidden">
            <table className="w-full border-collapse">
              <thead>
                <tr className="text-white" style={{ backgroundColor: accentBadgeBg }}>
                  <th className="py-2.5 px-4 text-left text-xs font-black uppercase tracking-wider w-[28%]">
                    {t.category}
                  </th>
                  <th className="py-2.5 px-4 text-left text-xs font-black uppercase tracking-wider w-[48%]">
                    {t.description}
                  </th>
                  <th className="py-2.5 px-4 text-right text-xs font-black uppercase tracking-wider w-[24%]">
                    {t.amount}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="bg-white border-b border-slate-200">
                  <td className="py-4 px-4 text-sm font-black text-slate-900 align-top">
                    {displayCategory}
                  </td>
                  <td className="py-4 px-4 text-sm font-bold text-slate-700 align-top whitespace-pre-wrap break-words">
                    {cleanDescription}
                  </td>
                  <td className="py-4 px-4 text-base font-black text-slate-900 text-right align-top font-mono whitespace-nowrap">
                    {t.currency} {formattedAmount}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Total Amount Highlight Box */}
          <div className="flex justify-end">
            <div
              className="px-5 py-3 rounded-xl border-2 flex items-center gap-6 min-w-[260px] justify-between"
              style={{ backgroundColor: accentSoftBg, borderColor: accentBorder }}
            >
              <span className="text-xs font-black uppercase tracking-wider" style={{ color: accentText }}>
                {t.totalAmount}
              </span>
              <span className="text-xl font-black font-mono" style={{ color: accentText }}>
                {t.currency} {formattedAmount}
              </span>
            </div>
          </div>
        </div>

        {/* Footer Signature Lines */}
        <div className="relative z-10 pt-12 mt-6">
          <div className="grid grid-cols-3 gap-6 items-end text-center">
            <div>
              <div className="h-9" />
              <div className="border-t-2 border-slate-800 pt-1.5">
                <p className="text-[11px] font-black text-slate-800">{t.partySig}</p>
              </div>
            </div>

            <div>
              <div className="h-9" />
              <div className="border-t-2 border-slate-800 pt-1.5">
                <p className="text-[11px] font-black text-slate-800">{t.accountantSig}</p>
              </div>
            </div>

            <div>
              <div className="h-9 flex items-center justify-center">
                {config?.signature_url ? (
                  <img
                    src={config.signature_url}
                    style={{ height: `${Math.min(Number(config.signature_height) || 32, 36)}px` }}
                    className="object-contain mix-blend-multiply"
                    alt="Signature"
                    crossOrigin="anonymous"
                  />
                ) : null}
              </div>
              <div className="border-t-2 border-slate-800 pt-1.5">
                <p className="text-[11px] font-black text-slate-800">{t.principalSig}</p>
              </div>
            </div>
          </div>

          <p className="text-center text-slate-400 text-[9px] font-bold tracking-widest uppercase border-t border-slate-200 mt-5 pt-2">
            {t.footerNote} {madrasah?.name ? `• ${madrasah.name}` : ''}
          </p>
        </div>
      </div>
    </div>
  );
};
