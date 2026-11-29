import React, { useState, useMemo } from 'react';
import {
  X,
  Phone,
  MapPin,
  Calendar,
  Receipt,
  CheckCircle2,
  Edit2,
  Trash2,
  DollarSign,
  Check,
  Loader2,
  ArrowLeft,
} from 'lucide-react';
import { Donor, Donation, Institution, Language } from 'types';
import { toBanglaDigits } from 'utils/numberToBanglaWords';

export interface MultiDonationSavePayload {
  donor: Donor;
  months: string[];
  totalAmount: number;
  fundCategory: string;
}

interface DonorProfileModalProps {
  donor: Donor;
  donations: Donation[];
  madrasah: Institution | null;
  lang: Language;
  onClose: () => void;
  onNewDonation?: (donor: Donor) => void;
  onViewReceipt: (donation: Donation) => void;
  onEditDonor?: (donor: Donor) => void;
  onDeleteDonor?: (donor: Donor) => void;
  onSaveMultiDonations?: (payload: MultiDonationSavePayload) => Promise<boolean>;
}

const FUND_OPTIONS = [
  { id: 'general', nameBn: 'সাধারণ অনুদান', nameEn: 'General Donation' },
  { id: 'zakat', nameBn: 'যাকাত ও ফিতরা ফান্ড', nameEn: 'Zakat & Fitra Fund' },
  { id: 'lillah', nameBn: 'লিল্লাহ বোর্ডিং ও এতিম তহবিল', nameEn: 'Lillah Boarding & Orphan Fund' },
  { id: 'development', nameBn: 'ভবন ও মাদরাসা উন্নয়ন তহবিল', nameEn: 'Building & Development Fund' },
  { id: 'orphan', nameBn: 'এতিম ও দুঃস্থ সহায়তা', nameEn: 'Orphan & Poor Support' },
  { id: 'ramadan', nameBn: 'রমযান ইফতার ও খাদ্য তহবিল', nameEn: 'Ramadan Iftar & Food Fund' },
  { id: 'sadaqah', nameBn: 'সদকায়ে জারিয়া', nameEn: 'Sadaqah Jariyah' },
  { id: 'mosque', nameBn: 'মসজিদ ফান্ড', nameEn: 'Mosque Fund' },
  { id: 'other', nameBn: 'অন্যান্য দান', nameEn: 'Other Donation' },
];

const BN_SHORT_MONTHS = ['জানু', 'ফেব', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'];
const EN_SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const BN_TO_EN_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const normalizeAmountStr = (val: string): string => {
  const en = val.replace(/[০-৯]/g, (m) => BN_TO_EN_DIGITS[m] || m);
  return en.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
};

const getDonationMonthKey = (d: Donation): string => {
  if (d.donation_month && /^\d{4}-\d{2}$/.test(d.donation_month)) return d.donation_month;
  return (d.donation_date || d.created_at || '').slice(0, 7);
};

export const DonorProfileModal: React.FC<DonorProfileModalProps> = ({
  donor,
  donations,
  madrasah,
  lang,
  onClose,
  onViewReceipt,
  onEditDonor,
  onDeleteDonor,
  onSaveMultiDonations,
}) => {
  const isDark = madrasah?.theme === 'dark';

  // Multi-month donation collection state
  const currentYear = new Date().getFullYear();
  const [showMultiCollect, setShowMultiCollect] = useState<boolean>(false);
  const [multiYear, setMultiYear] = useState<string>(String(currentYear));
  const [selectedMonths, setSelectedMonths] = useState<string[]>([]);
  const [multiFundCategory, setMultiFundCategory] = useState<string>('general');
  const [multiAmount, setMultiAmount] = useState<string>('');
  const [multiSaving, setMultiSaving] = useState<boolean>(false);
  const [multiError, setMultiError] = useState<string>('');

  // Filter donations specific to this donor
  const donorDonations = useMemo(() => {
    const cleanPhone = (donor.phone || '').trim();
    const cleanName = donor.name.trim().toLowerCase();
    return donations.filter(
      (d) =>
        (d.donor_id && d.donor_id === donor.id) ||
        (cleanPhone && d.donor_phone && d.donor_phone.trim() === cleanPhone) ||
        (!cleanPhone && !d.donor_id && d.donor_name.trim().toLowerCase() === cleanName)
    );
  }, [donations, donor]);

  const totalDonated = useMemo(() => {
    return donorDonations.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
  }, [donorDonations]);

  // Paid totals by YYYY-MM for this donor
  const paidByMonth = useMemo(() => {
    const map: Record<string, number> = {};
    donorDonations.forEach((d) => {
      const m = getDonationMonthKey(d);
      if (m) {
        map[m] = (map[m] || 0) + (Number(d.amount) || 0);
      }
    });
    return map;
  }, [donorDonations]);

  const donorTypeLabel = {
    general: lang === 'bn' ? 'সাধারণ দাতা' : 'General Donor',
    monthly: lang === 'bn' ? 'মাসিক দাতা' : 'Monthly Donor',
    permanent: lang === 'bn' ? 'স্থায়ী সদস্য' : 'Lifetime Member',
    corporate: lang === 'bn' ? 'প্রাতিষ্ঠানিক' : 'Corporate',
  }[donor.donor_type || 'general'];

  const pledge = Number(donor.monthly_pledge_amount || 0);

  const openMultiCollectView = () => {
    setSelectedMonths([]);
    setMultiAmount('');
    setMultiFundCategory('general');
    setMultiError('');
    setMultiYear(String(currentYear));
    setShowMultiCollect(true);
  };

  const toggleMonthChip = (monthStr: string) => {
    setMultiError('');
    setSelectedMonths((prev) => {
      const next = prev.includes(monthStr)
        ? prev.filter((m) => m !== monthStr)
        : [...prev, monthStr].sort();
      if (pledge > 0) {
        const autoTotal = next.length * pledge;
        setMultiAmount(autoTotal > 0 ? String(autoTotal) : '');
      }
      return next;
    });
  };

  const handleConfirmMultiCollect = async () => {
    setMultiError('');
    if (selectedMonths.length === 0) {
      setMultiError(lang === 'bn' ? 'অনুগ্রহ করে অন্তত একটি মাস নির্বাচন করুন' : 'Please select at least one month');
      return;
    }
    const cleanAmt = normalizeAmountStr(multiAmount);
    const numAmt = parseFloat(cleanAmt);
    if (!cleanAmt || isNaN(numAmt) || numAmt <= 0) {
      setMultiError(lang === 'bn' ? 'সঠিক টাকার পরিমাণ দিন' : 'Please enter a valid amount');
      return;
    }
    if (!onSaveMultiDonations) return;

    setMultiSaving(true);
    try {
      const ok = await onSaveMultiDonations({
        donor,
        months: selectedMonths,
        totalAmount: numAmt,
        fundCategory: multiFundCategory,
      });
      if (ok) {
        setShowMultiCollect(false);
        setSelectedMonths([]);
        setMultiAmount('');
        setMultiError('');
      }
    } finally {
      setMultiSaving(false);
    }
  };

  const getFundLabel = (fundId: string) => {
    const f = FUND_OPTIONS.find((item) => item.id === fundId);
    return f ? (lang === 'bn' ? f.nameBn : f.nameEn) : fundId;
  };

  return (
    <div
      className="fixed inset-0 z-[9990] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md rounded-[2rem] shadow-2xl border overflow-hidden my-auto max-h-[80vh] flex flex-col animate-in zoom-in-95 duration-200 ${
          isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        {/* Compact Header Banner */}
        <div className="bg-gradient-to-r from-[#1E3A8A] to-[#2563EB] p-4 sm:p-5 text-white relative shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-black/20 hover:bg-black/35 text-white flex items-center justify-center transition-all cursor-pointer"
            aria-label="Close"
          >
            <X size={16} />
          </button>

          <div className="flex items-center gap-3 pr-8">
            <div className="w-12 h-12 rounded-xl bg-white/20 backdrop-blur-md text-white flex items-center justify-center font-black text-lg border border-white/30 shrink-0">
              {donor.name.charAt(0)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-base sm:text-lg font-black font-noto truncate">{donor.name}</h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-white/20 border border-white/25 shrink-0">
                  {donorTypeLabel}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-blue-100 mt-1">
                {donor.phone && (
                  <span className="flex items-center gap-1 font-mono">
                    <Phone size={11} />
                    {donor.phone}
                  </span>
                )}
                {donor.address && (
                  <span className="flex items-center gap-1 truncate max-w-[200px]">
                    <MapPin size={11} className="shrink-0" />
                    <span className="truncate">{donor.address}</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Compact Header Action Bar: ONLY Edit, Delete, and একাধিক দান */}
          <div className="flex items-center justify-between gap-2 mt-3.5 pt-3 border-t border-white/15">
            <div className="flex items-center gap-1.5">
              {onEditDonor && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEditDonor(donor);
                  }}
                  className="h-8 px-2.5 rounded-xl bg-white/20 hover:bg-white/30 text-white text-[11px] font-black flex items-center gap-1 transition-all active:scale-95 cursor-pointer"
                  title={lang === 'bn' ? 'দাতার তথ্য এডিট' : 'Edit Donor'}
                >
                  <Edit2 size={13} />
                  <span>{lang === 'bn' ? 'এডিট' : 'Edit'}</span>
                </button>
              )}
              {onDeleteDonor && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onDeleteDonor(donor);
                  }}
                  className="h-8 px-2.5 rounded-xl bg-rose-500/85 hover:bg-rose-500 text-white text-[11px] font-black flex items-center gap-1 transition-all active:scale-95 cursor-pointer"
                  title={lang === 'bn' ? 'দাতা ডিলিট' : 'Delete Donor'}
                >
                  <Trash2 size={13} />
                  <span>{lang === 'bn' ? 'ডিলিট' : 'Delete'}</span>
                </button>
              )}
            </div>

            {!showMultiCollect ? (
              <button
                type="button"
                onClick={openMultiCollectView}
                className="h-8 px-3.5 rounded-xl bg-white text-[#1E3A8A] hover:bg-blue-50 text-[11px] font-black flex items-center gap-1.5 shadow-md active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <DollarSign size={14} />
                <span>{lang === 'bn' ? 'একাধিক দান' : 'Multi Donate'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowMultiCollect(false)}
                className="h-8 px-3 rounded-xl bg-white/20 hover:bg-white/30 text-white text-[11px] font-black flex items-center gap-1 transition-all cursor-pointer shrink-0"
              >
                <ArrowLeft size={13} />
                <span>{lang === 'bn' ? 'ইতিহাস' : 'History'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Body Content: Either Profile + History OR Multi-Month Donation Collection */}
        <div className={`p-4 overflow-y-auto space-y-4 flex-1 ${isDark ? 'bg-slate-900' : 'bg-slate-50/70'}`}>
          {showMultiCollect ? (
            /* ===================== MULTI-MONTH DONATION COLLECTION ===================== */
            <div className="space-y-4">
              {/* Year Header */}
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                  <Calendar size={13} className="text-[#2563EB] dark:text-blue-400" />
                  <span>{lang === 'bn' ? 'মাস নির্বাচন করুন' : 'Select Months'}</span>
                </p>
                <select
                  value={multiYear}
                  onChange={(e) => setMultiYear(e.target.value)}
                  className={`h-8 px-2.5 rounded-xl border text-xs font-black outline-none ${
                    isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-[#1E3A8A]'
                  }`}
                >
                  {[1, 0, -1, -2].map((offset) => {
                    const y = String(currentYear + offset);
                    return (
                      <option key={y} value={y}>
                        {lang === 'bn' ? toBanglaDigits(y) : y}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* 12-Month Grid */}
              <div className="grid grid-cols-4 gap-2">
                {Array.from({ length: 12 }).map((_, idx) => {
                  const monthStr = `${multiYear}-${String(idx + 1).padStart(2, '0')}`;
                  const label = lang === 'bn' ? BN_SHORT_MONTHS[idx] : EN_SHORT_MONTHS[idx];
                  const paidAmt = paidByMonth[monthStr] || 0;
                  const isPaid = paidAmt > 0;
                  const isSelected = selectedMonths.includes(monthStr);

                  return (
                    <button
                      key={monthStr}
                      type="button"
                      onClick={() => toggleMonthChip(monthStr)}
                      className={`relative p-2 rounded-xl border-2 transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer active:scale-95 ${
                        isSelected
                          ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-md'
                          : isPaid
                          ? isDark
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : isDark
                          ? 'bg-slate-800 border-slate-700 text-slate-300 hover:border-blue-500/50'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300'
                      }`}
                    >
                      <span className="text-[11px] font-black leading-tight">{label}</span>
                      <span
                        className={`text-[9px] font-bold tabular-nums leading-tight ${
                          isSelected
                            ? 'text-blue-100'
                            : isPaid
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {isPaid ? `✓ ৳${paidAmt}` : pledge > 0 ? `৳${pledge}` : '—'}
                      </span>

                      {isSelected && (
                        <span className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-white rounded-full flex items-center justify-center text-[#2563EB] shadow border border-[#2563EB]">
                          <Check size={10} strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {selectedMonths.length > 0 && (
                <div
                  className={`px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-between ${
                    isDark
                      ? 'bg-blue-500/10 border-blue-500/20 text-blue-300'
                      : 'bg-blue-50 border-blue-100 text-[#1E3A8A]'
                  }`}
                >
                  <span>
                    {lang === 'bn'
                      ? `নির্বাচিত: ${toBanglaDigits(String(selectedMonths.length))} টি মাস`
                      : `Selected: ${selectedMonths.length} month(s)`}
                  </span>
                  {pledge > 0 && (
                    <span className="font-mono tabular-nums">
                      {lang === 'bn'
                        ? `নির্ধারিত মোট: ৳${(selectedMonths.length * pledge).toLocaleString()}`
                        : `Pledge: ৳${(selectedMonths.length * pledge).toLocaleString()}`}
                    </span>
                  )}
                </div>
              )}

              {/* Fund Category */}
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">
                  {lang === 'bn' ? 'অনুদানের খাত' : 'Fund Category'}
                </label>
                <select
                  value={multiFundCategory}
                  onChange={(e) => setMultiFundCategory(e.target.value)}
                  className={`w-full h-11 px-3.5 rounded-2xl border text-xs font-bold outline-none ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500'
                      : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'
                  }`}
                >
                  {FUND_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {lang === 'bn' ? f.nameBn : f.nameEn}
                    </option>
                  ))}
                </select>
              </div>

              {/* Total Amount Input */}
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">
                  {lang === 'bn' ? 'মোট জমা টাকার পরিমাণ (৳)' : 'Total Donation Amount (৳)'}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={multiAmount}
                    onChange={(e) => {
                      setMultiError('');
                      setMultiAmount(normalizeAmountStr(e.target.value));
                    }}
                    placeholder="0.00"
                    className={`w-full h-12 rounded-2xl px-10 font-black text-base tabular-nums outline-none border transition-all ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-blue-500'
                        : 'bg-white border-slate-200 text-[#1E293B] focus:border-[#2563EB]'
                    }`}
                  />
                  <DollarSign
                    size={18}
                    className={`absolute left-3.5 top-3.5 ${isDark ? 'text-blue-400' : 'text-[#2563EB]'}`}
                  />
                </div>
              </div>

              {multiError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs font-bold text-center">
                  {multiError}
                </div>
              )}

              {/* Confirm Button */}
              <button
                type="button"
                onClick={handleConfirmMultiCollect}
                disabled={multiSaving || selectedMonths.length === 0 || multiAmount.trim() === ''}
                className="w-full py-3.5 bg-[#2563EB] hover:bg-blue-700 text-white font-black rounded-full shadow-premium flex items-center justify-center gap-2 active:scale-95 transition-all text-sm cursor-pointer disabled:opacity-60"
              >
                {multiSaving ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <>
                    <CheckCircle2 size={18} />
                    <span>{lang === 'bn' ? 'পেমেন্ট নিশ্চিত করুন' : 'Confirm Payment'}</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            /* ===================== COMPACT PROFILE STATS & HISTORY ===================== */
            <>
              {/* 3 Compact Stat Cards */}
              <div className="grid grid-cols-3 gap-2">
                <div
                  className={`p-2.5 rounded-xl border shadow-sm text-center ${
                    isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200/80'
                  }`}
                >
                  <span className="text-[9px] font-black text-slate-400 uppercase block truncate">
                    {lang === 'bn' ? 'সর্বমোট দান' : 'Total'}
                  </span>
                  <span className="text-xs sm:text-sm font-black font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5 block truncate">
                    ৳{totalDonated.toLocaleString()}
                  </span>
                </div>

                <div
                  className={`p-2.5 rounded-xl border shadow-sm text-center ${
                    isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200/80'
                  }`}
                >
                  <span className="text-[9px] font-black text-slate-400 uppercase block truncate">
                    {lang === 'bn' ? 'মোট সংখ্যা' : 'Count'}
                  </span>
                  <span className="text-xs sm:text-sm font-black font-mono tabular-nums text-[#2563EB] dark:text-blue-400 mt-0.5 block truncate">
                    {donorDonations.length} {lang === 'bn' ? 'বার' : 'x'}
                  </span>
                </div>

                <div
                  className={`p-2.5 rounded-xl border shadow-sm text-center ${
                    isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200/80'
                  }`}
                >
                  <span className="text-[9px] font-black text-slate-400 uppercase block truncate">
                    {pledge > 0
                      ? lang === 'bn'
                        ? 'মাসিক নির্ধারিত'
                        : 'Pledge'
                      : lang === 'bn'
                      ? 'স্ট্যাটাস'
                      : 'Status'}
                  </span>
                  {pledge > 0 ? (
                    <span className="text-xs sm:text-sm font-black font-mono tabular-nums text-purple-600 dark:text-purple-400 mt-0.5 block truncate">
                      ৳{pledge.toLocaleString()}
                    </span>
                  ) : (
                    <span className="text-xs font-black text-emerald-600 dark:text-emerald-400 mt-0.5 inline-flex items-center gap-1">
                      <CheckCircle2 size={12} />
                      {lang === 'bn' ? 'সক্রিয়' : 'Active'}
                    </span>
                  )}
                </div>
              </div>

              {/* Compact Donation History */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-0.5">
                  <h3 className="text-xs font-black text-slate-700 dark:text-slate-200 font-noto flex items-center gap-1.5">
                    <Receipt size={14} className="text-emerald-600 dark:text-emerald-400" />
                    <span>{lang === 'bn' ? 'অনুদানের ইতিহাস' : 'Donation History'}</span>
                  </h3>
                  <span className="text-[10px] text-slate-400 font-bold tabular-nums">
                    {donorDonations.length} {lang === 'bn' ? 'টি রসিদ' : 'entries'}
                  </span>
                </div>

                {donorDonations.length === 0 ? (
                  <div
                    className={`text-center py-6 rounded-2xl border text-slate-400 text-xs font-bold ${
                      isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200/80'
                    }`}
                  >
                    {lang === 'bn'
                      ? 'এই দাতার এখনও কোনো অনুদানের রেকর্ড নেই।'
                      : 'No donation records found yet.'}
                  </div>
                ) : (
                  <div
                    className={`rounded-2xl border overflow-hidden divide-y shadow-sm ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 divide-slate-700/60'
                        : 'bg-white border-slate-200/80 divide-slate-100'
                    }`}
                  >
                    {donorDonations.map((d) => (
                      <div
                        key={d.id}
                        className="p-3 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-black font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                              ৳{Number(d.amount).toLocaleString()}
                            </span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-[#2563EB] dark:bg-blue-500/15 dark:text-blue-300 truncate max-w-[160px]">
                              {getFundLabel(d.fund_category)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mt-0.5 font-mono">
                            <span>#{d.receipt_no}</span>
                            <span>•</span>
                            <span>{d.donation_date || (d.created_at || '').slice(0, 10)}</span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onViewReceipt(d)}
                          className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-400 rounded-xl font-black text-[10px] flex items-center gap-1 transition-all shrink-0 cursor-pointer"
                        >
                          <Receipt size={12} />
                          <span>{lang === 'bn' ? 'রসিদ' : 'Receipt'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
