import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Users,
  Search,
  Printer,
  Trash2,
  CheckCircle2,
  ChevronLeft,
  PieChart,
  UserPlus,
  RefreshCw,
  Edit2,
  X,
  AlertCircle,
  Loader2,
  Receipt,
  DollarSign,
  Phone,
  Download,
} from 'lucide-react';
import { Institution, Language, Profile, UserRole, Donation, Donor } from 'types';
import { supabase } from 'supabase';
import { requestManager } from 'services/RequestManager';
import { CacheService } from 'services/cacheService';
import { toBanglaDigits } from 'utils/numberToBanglaWords';
import { DonationReceiptModal } from 'components/donation/DonationReceiptModal';
import { DonorProfileModal, MultiDonationSavePayload } from 'components/donation/DonorProfileModal';

interface DonationsProps {
  lang: Language;
  madrasah: Institution | null;
  role: UserRole;
  profile: Profile | null;
  onBack: () => void;
  triggerRefresh?: () => void;
  activeYear?: any;
  embeddedInAccounting?: boolean;
  readOnly?: boolean;
}

export const fundCategories = [
  { id: 'general', nameBn: 'সাধারণ অনুদান', nameEn: 'General Donation', color: 'bg-blue-600' },
  { id: 'zakat', nameBn: 'যাকাত ও ফিতরা ফান্ড', nameEn: 'Zakat & Fitra Fund', color: 'bg-emerald-600' },
  { id: 'lillah', nameBn: 'লিল্লাহ বোর্ডিং ও এতিম তহবিল', nameEn: 'Lillah Boarding & Orphan Fund', color: 'bg-indigo-600' },
  { id: 'development', nameBn: 'ভবন ও মাদরাসা উন্নয়ন তহবিল', nameEn: 'Building & Development Fund', color: 'bg-amber-600' },
  { id: 'orphan', nameBn: 'এতিম ও দুঃস্থ সহায়তা', nameEn: 'Orphan & Poor Support', color: 'bg-rose-600' },
  { id: 'ramadan', nameBn: 'রমযান ইফতার ও খাদ্য তহবিল', nameEn: 'Ramadan Iftar & Food Fund', color: 'bg-teal-600' },
  { id: 'sadaqah', nameBn: 'সদকায়ে জারিয়া', nameEn: 'Sadaqah Jariyah', color: 'bg-sky-600' },
  { id: 'mosque', nameBn: 'মসজিদ ফান্ড', nameEn: 'Mosque Fund', color: 'bg-cyan-600' },
  { id: 'other', nameBn: 'অন্যান্য দান', nameEn: 'Other Donation', color: 'bg-slate-600' },
];

export const paymentMethods = [
  { id: 'cash', nameBn: 'নগদ / ক্যাশ', nameEn: 'Cash' },
  { id: 'bkash', nameBn: 'বিকাশ (bKash)', nameEn: 'bKash' },
  { id: 'nagad', nameBn: 'নগদ (Nagad)', nameEn: 'Nagad' },
  { id: 'rocket', nameBn: 'রকেট (Rocket)', nameEn: 'Rocket' },
  { id: 'bank', nameBn: 'ব্যাংক হিসাব', nameEn: 'Bank' },
  { id: 'other', nameBn: 'অন্যান্য', nameEn: 'Other' },
];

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

const normalizeAmountInput = (raw: string): string => {
  const converted = raw.replace(/[০-৯]/g, (ch) => BN_TO_EN_DIGITS[ch] ?? ch);
  const cleaned = converted.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length <= 1) return cleaned;
  return `${parts[0]}.${parts.slice(1).join('')}`;
};

const normalizePhoneInput = (raw: string): string =>
  raw.replace(/[০-৯]/g, (ch) => BN_TO_EN_DIGITS[ch] ?? ch);

const getCurrentMonthStr = () => new Date().toISOString().slice(0, 7);
const getTodayStr = () => new Date().toISOString().slice(0, 10);

const getDonationMonth = (d: Donation): string => {
  if (d.donation_month && /^\d{4}-\d{2}$/.test(d.donation_month)) {
    return d.donation_month;
  }
  return (d.donation_date || d.created_at || '').slice(0, 7);
};

const buildDateForMonth = (targetMonth: string, currentDate?: string): string => {
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) return getTodayStr();
  const today = getTodayStr();
  if (targetMonth === today.slice(0, 7)) {
    return currentDate && currentDate.startsWith(targetMonth) ? currentDate : today;
  }
  const [yStr, mStr] = targetMonth.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  const maxDay = new Date(year, month, 0).getDate();
  let day = 1;
  if (currentDate && /^\d{4}-\d{2}-\d{2}$/.test(currentDate)) {
    day = Math.min(parseInt(currentDate.slice(8, 10), 10) || 1, maxDay);
  }
  return `${targetMonth}-${String(day).padStart(2, '0')}`;
};

const shiftMonth = (ym: string, delta: number): string => {
  const [yStr, mStr] = ym.split('-');
  const date = new Date(parseInt(yStr, 10), parseInt(mStr, 10) - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};

const formatMonthLabel = (ym: string, lang: Language): string => {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [year, month] = ym.split('-');
  const idx = parseInt(month, 10) - 1;
  const bnMonths = [
    'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
    'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
  ];
  const enMonths = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  if (idx < 0 || idx > 11) return ym;
  return lang === 'bn' ? `${bnMonths[idx]} ${toBanglaDigits(year)}` : `${enMonths[idx]} ${year}`;
};

const Donations: React.FC<DonationsProps> = ({
  lang,
  madrasah,
  role,
  profile,
  onBack,
  triggerRefresh,
  activeYear,
  embeddedInAccounting = false,
  readOnly = false,
}) => {
  const isDark = madrasah?.theme === 'dark';
  const isReadOnly = readOnly || (role === 'teacher' && !profile?.permissions?.can_manage_accounting);
  const isAdmin = !isReadOnly && (role === 'madrasah_admin' || role === 'super_admin' || role === 'accountant');
  const isReceiptPrintMode = Boolean((madrasah?.config_json as any)?.features?.receipt_print_mode);

  // Sub-navigation: Donors first (Fee-style), then History, then Reports
  const [activeTab, setActiveTab] = useState<'donors' | 'history' | 'reports'>('donors');

  // Core data
  const [donations, setDonations] = useState<Donation[]>([]);
  const [donors, setDonors] = useState<Donor[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);

  // Month-wise collection & filters (Tab 1: Donors)
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthStr());
  const [donorSearchQuery, setDonorSearchQuery] = useState<string>('');
  const [donorFilterType, setDonorFilterType] = useState<'all' | 'monthly' | 'general' | 'permanent'>('all');
  const [donorStatusFilter, setDonorStatusFilter] = useState<'all' | 'paid' | 'partial' | 'unpaid'>('all');

  // Filters (Tab 2: History)
  const [historySearchQuery, setHistorySearchQuery] = useState<string>('');
  const [filterFund, setFilterFund] = useState<string>('all');
  const [filterPayment, setFilterPayment] = useState<string>('all');
  const [filterDateRange, setFilterDateRange] = useState<'all' | 'selected_month' | 'today' | 'this_month' | 'custom'>('all');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');

  // Reports scope toggle (Tab 3: Reports)
  const [reportScope, setReportScope] = useState<'all' | 'selected_month'>('all');

  // Collect / Edit Donation Modal States
  const [showCollectModal, setShowCollectModal] = useState<boolean>(false);
  const [editingDonation, setEditingDonation] = useState<Donation | null>(null);
  const [isWalkInMode, setIsWalkInMode] = useState<boolean>(false);
  const [selectedDonorId, setSelectedDonorId] = useState<string | null>(null);
  const [donorName, setDonorName] = useState<string>('');
  const [donorPhone, setDonorPhone] = useState<string>('');
  const [donorAddress, setDonorAddress] = useState<string>('');
  const [donationMonth, setDonationMonth] = useState<string>(getCurrentMonthStr());
  const [donationDate, setDonationDate] = useState<string>(getTodayStr());
  const [fundCategory, setFundCategory] = useState<string>('general');
  const [amount, setAmount] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<string>('cash');
  const [prayerRequest, setPrayerRequest] = useState<string>('');
  const [isMonthlyDonor, setIsMonthlyDonor] = useState<boolean>(false);
  const [receiptNo, setReceiptNo] = useState<string>('');
  const [showDonorSuggestions, setShowDonorSuggestions] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string>('');

  // Add / Edit Donor Modal States
  const [showNewDonorModal, setShowNewDonorModal] = useState<boolean>(false);
  const [editingDonor, setEditingDonor] = useState<Donor | null>(null);
  const [newDonorName, setNewDonorName] = useState<string>('');
  const [newDonorPhone, setNewDonorPhone] = useState<string>('');
  const [newDonorEmail, setNewDonorEmail] = useState<string>('');
  const [newDonorAddress, setNewDonorAddress] = useState<string>('');
  const [newDonorType, setNewDonorType] = useState<'general' | 'monthly' | 'permanent' | 'corporate'>('monthly');
  const [newDonorPledge, setNewDonorPledge] = useState<string>('');
  const [newDonorNotes, setNewDonorNotes] = useState<string>('');
  const [savingDonor, setSavingDonor] = useState<boolean>(false);

  // Receipt, Profile & Confirmation Modals
  const [selectedDonationForReceipt, setSelectedDonationForReceipt] = useState<Donation | null>(null);
  const [selectedDonorForProfile, setSelectedDonorForProfile] = useState<Donor | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<
    | { kind: 'donation'; item: Donation }
    | { kind: 'donor'; item: Donor }
    | null
  >(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  // Toast
  const [notification, setNotification] = useState<{ show: boolean; message: string; type: 'success' | 'error' }>({
    show: false,
    message: '',
    type: 'success',
  });

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ show: true, message, type });
    window.setTimeout(() => {
      setNotification((prev) => ({ ...prev, show: false }));
    }, 3800);
  };

  const generateReceiptNumber = () => {
    const year = new Date().getFullYear().toString().slice(-2);
    const random = Math.floor(1000 + Math.random() * 9000);
    return `DON-${year}${random}`;
  };

  const invalidateAccountingCaches = async () => {
    if (!madrasah?.id) return;
    try {
      await CacheService.clearCache('fees', madrasah.id);
      await CacheService.clearCache('stats', madrasah.id);
      requestManager.invalidatePattern(`ledger:${madrasah.id}`);
      requestManager.invalidatePattern('fetch:ledger:');
      requestManager.invalidatePattern('fetch_all:ledger:');
      requestManager.invalidatePattern(`stats:${madrasah.id}`);
      requestManager.invalidatePattern('dashboard_');
    } catch (err) {
      console.warn('Cache invalidation warning:', err);
    }
    if (triggerRefresh) {
      triggerRefresh();
    }
  };

  useEffect(() => {
    if (!madrasah?.id) return;
    loadData();
  }, [madrasah?.id]);

  const loadData = async () => {
    if (!madrasah?.id) return;
    setLoading(true);
    try {
      // 1. Fetch Donors
      let fetchedDonors: Donor[] = [];
      let sponsorsLoadedFromDb = false;
      try {
        const { data: donorData, error: donorErr } = await supabase
          .from('sponsors')
          .select('*')
          .eq('institution_id', madrasah.id)
          .order('name', { ascending: true });

        if (!donorErr && donorData) {
          sponsorsLoadedFromDb = true;
          fetchedDonors = donorData.map((d: any) => ({
            id: d.id,
            institution_id: d.institution_id,
            name: d.name,
            phone: d.phone === 'N/A' ? '' : (d.phone || ''),
            email: d.email || '',
            address: d.address || '',
            donor_type: (d.donor_type as any) || 'general',
            monthly_pledge_amount: d.monthly_pledge_amount ? Number(d.monthly_pledge_amount) : undefined,
            notes: d.notes || '',
            status: 'active',
            created_at: d.created_at,
          }));
        }
      } catch (e) {
        console.warn('Sponsors table read fallback:', e);
      }

      if (!sponsorsLoadedFromDb) {
        const localDonors = localStorage.getItem(`donors_${madrasah.id}`);
        if (localDonors) {
          try {
            fetchedDonors = JSON.parse(localDonors);
          } catch {}
        }
      } else {
        localStorage.setItem(`donors_${madrasah.id}`, JSON.stringify(fetchedDonors));
      }
      setDonors(fetchedDonors);

      // 2. Fetch Donations
      let fetchedDonations: Donation[] = [];
      let donationsLoadedFromDb = false;
      try {
        const { data: donationData, error: donationErr } = await supabase
          .from('donations')
          .select('*')
          .eq('institution_id', madrasah.id)
          .order('donation_date', { ascending: false });

        if (!donationErr && donationData) {
          donationsLoadedFromDb = true;
          fetchedDonations = donationData.map((d: any) => ({
            ...d,
            amount: Number(d.amount) || 0,
            donation_month: d.donation_month || (d.donation_date || d.created_at || '').slice(0, 7),
          }));
        } else {
          const { data: ledgerData } = await supabase
            .from('ledger')
            .select('*')
            .eq('institution_id', madrasah.id)
            .like('description', '%[DONATION%')
            .order('transaction_date', { ascending: false });

          if (ledgerData) {
            donationsLoadedFromDb = true;
            ledgerData.forEach((item: any) => {
              let parsedInfo: any = {};
              try {
                const metaMatch = item.description?.match(/\{[\s\S]*\}/);
                if (metaMatch) parsedInfo = JSON.parse(metaMatch[0]);
              } catch {}

              fetchedDonations.push({
                id: parsedInfo.donation_id || `ledger-${item.id}`,
                institution_id: item.institution_id,
                donor_id: parsedInfo.donor_id,
                donor_name: parsedInfo.donor_name || item.description?.split('-')[1]?.trim() || 'Anonymous',
                donor_phone: parsedInfo.donor_phone,
                donor_address: parsedInfo.donor_address,
                amount: Number(item.amount) || 0,
                fund_category: parsedInfo.fund_category || 'general',
                payment_method: (parsedInfo.payment_method || item.payment_method || 'cash') as any,
                donation_date: item.transaction_date,
                donation_month: parsedInfo.donation_month || (item.transaction_date || '').slice(0, 7),
                receipt_no: parsedInfo.receipt_no || `L-${String(item.id).slice(0, 6)}`,
                prayer_request: parsedInfo.prayer_request,
                ledger_id: item.id,
                created_at: item.created_at,
              });
            });
          }
        }
      } catch (e) {
        console.warn('Donations query error:', e);
      }

      if (!donationsLoadedFromDb) {
        const localDonations = localStorage.getItem(`donations_${madrasah.id}`);
        if (localDonations) {
          try {
            fetchedDonations = JSON.parse(localDonations);
          } catch {}
        }
      } else {
        localStorage.setItem(`donations_${madrasah.id}`, JSON.stringify(fetchedDonations));
      }

      fetchedDonations.sort((a, b) => {
        const dateA = new Date(a.donation_date || a.created_at || 0).getTime();
        const dateB = new Date(b.donation_date || b.created_at || 0).getTime();
        return dateB - dateA;
      });

      setDonations(fetchedDonations);
    } catch (err) {
      console.error('Error loading donations:', err);
    } finally {
      setLoading(false);
    }
  };

  // Match donations belonging to a donor
  const getDonorDonations = (donor: Donor) => {
    const cleanPhone = (donor.phone || '').trim();
    const cleanName = donor.name.trim().toLowerCase();
    return donations.filter(
      (dn) =>
        (dn.donor_id && dn.donor_id === donor.id) ||
        (cleanPhone && dn.donor_phone && dn.donor_phone.trim() === cleanPhone) ||
        (!cleanPhone && !dn.donor_id && dn.donor_name.trim().toLowerCase() === cleanName)
    );
  };

  // Precomputed per-donor month & lifetime metrics
  const donorSummaries = useMemo(() => {
    return donors.map((donor) => {
      const allDonorDonations = getDonorDonations(donor);
      const monthDonations = allDonorDonations.filter((dn) => getDonationMonth(dn) === selectedMonth);
      const paidInMonth = monthDonations.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
      const totalDonated = allDonorDonations.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
      const pledge = Number(donor.monthly_pledge_amount || 0);

      let monthStatus: 'paid' | 'partial' | 'unpaid' = 'unpaid';
      if (pledge > 0) {
        if (paidInMonth >= pledge) monthStatus = 'paid';
        else if (paidInMonth > 0) monthStatus = 'partial';
        else monthStatus = 'unpaid';
      } else {
        monthStatus = paidInMonth > 0 ? 'paid' : 'unpaid';
      }

      const dueInMonth = pledge > 0 ? Math.max(0, pledge - paidInMonth) : 0;

      return {
        donor,
        allDonorDonations,
        monthDonations,
        paidInMonth,
        totalDonated,
        pledge,
        dueInMonth,
        monthStatus,
      };
    });
  }, [donors, donations, selectedMonth]);

  // Filtered donors for Tab 1
  const filteredDonorSummaries = useMemo(() => {
    return donorSummaries.filter(({ donor, paidInMonth, dueInMonth }) => {
      if (donorFilterType === 'monthly' && donor.donor_type !== 'monthly') return false;
      if (donorFilterType === 'general' && (donor.donor_type === 'monthly' || donor.donor_type === 'permanent')) return false;
      if (donorFilterType === 'permanent' && donor.donor_type !== 'permanent') return false;

      if (donorStatusFilter === 'paid' && paidInMonth <= 0) return false;
      if (donorStatusFilter === 'unpaid' && paidInMonth > 0 && dueInMonth <= 0) return false;

      if (donorSearchQuery.trim()) {
        const q = donorSearchQuery.toLowerCase();
        const matchName = donor.name.toLowerCase().includes(q);
        const matchPhone = donor.phone?.toLowerCase().includes(q);
        const matchAddress = donor.address?.toLowerCase().includes(q);
        if (!matchName && !matchPhone && !matchAddress) return false;
      }

      return true;
    });
  }, [donorSummaries, donorFilterType, donorStatusFilter, donorSearchQuery]);

  // Overview stats
  const stats = useMemo(() => {
    let totalAmount = 0;
    let selectedMonthAmount = 0;
    let selectedMonthReceipts = 0;
    const fundTotalsAll: Record<string, number> = {};
    const fundTotalsMonth: Record<string, number> = {};

    donations.forEach((d) => {
      const amt = Number(d.amount) || 0;
      totalAmount += amt;
      fundTotalsAll[d.fund_category] = (fundTotalsAll[d.fund_category] || 0) + amt;

      if (getDonationMonth(d) === selectedMonth) {
        selectedMonthAmount += amt;
        selectedMonthReceipts += 1;
        fundTotalsMonth[d.fund_category] = (fundTotalsMonth[d.fund_category] || 0) + amt;
      }
    });

    const monthlyDonorsCount = donors.filter((d) => d.donor_type === 'monthly').length;

    return {
      totalAmount,
      totalReceipts: donations.length,
      selectedMonthAmount,
      selectedMonthReceipts,
      totalDonors: donors.length,
      monthlyDonorsCount,
      fundTotalsAll,
      fundTotalsMonth,
    };
  }, [donations, donors, selectedMonth]);

  // Filtered Donations for Tab 2 (History)
  const filteredDonations = useMemo(() => {
    const todayStr = getTodayStr();
    const thisMonthStr = getCurrentMonthStr();

    return donations.filter((d) => {
      if (historySearchQuery.trim()) {
        const q = historySearchQuery.toLowerCase();
        const matchName = d.donor_name.toLowerCase().includes(q);
        const matchPhone = d.donor_phone?.toLowerCase().includes(q);
        const matchReceipt = d.receipt_no?.toLowerCase().includes(q);
        const matchNote = d.prayer_request?.toLowerCase().includes(q);
        if (!matchName && !matchPhone && !matchReceipt && !matchNote) return false;
      }

      if (filterFund !== 'all' && d.fund_category !== filterFund) return false;
      if (filterPayment !== 'all' && d.payment_method !== filterPayment) return false;

      const dateStr = d.donation_date || d.created_at?.slice(0, 10) || '';
      const monthStr = getDonationMonth(d);
      if (filterDateRange === 'selected_month' && monthStr !== selectedMonth) return false;
      if (filterDateRange === 'today' && dateStr !== todayStr) return false;
      if (filterDateRange === 'this_month' && monthStr !== thisMonthStr) return false;
      if (filterDateRange === 'custom') {
        if (customStartDate && dateStr < customStartDate) return false;
        if (customEndDate && dateStr > customEndDate) return false;
      }

      return true;
    });
  }, [
    donations,
    historySearchQuery,
    filterFund,
    filterPayment,
    filterDateRange,
    selectedMonth,
    customStartDate,
    customEndDate,
  ]);

  const filteredHistoryTotal = useMemo(
    () => filteredDonations.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0),
    [filteredDonations]
  );

  // Auto-suggest donors inside Quick Walk-in Collect Modal
  const filteredDonorSuggestions = useMemo(() => {
    if (!isWalkInMode || !donorName.trim()) return [];
    const q = donorName.toLowerCase();
    return donors
      .filter((d) => d.name.toLowerCase().includes(q) || (d.phone && d.phone.includes(q)))
      .slice(0, 6);
  }, [donors, donorName, isWalkInMode]);

  // Live Donor Summary (Pledge / Paid / Due) for the currently selected modal donor & month
  const modalDonorSummary = useMemo(() => {
    const matchedDonor =
      (selectedDonorId && donors.find((d) => d.id === selectedDonorId)) ||
      (editingDonation?.donor_id && donors.find((d) => d.id === editingDonation.donor_id)) ||
      (donorPhone
        ? donors.find((d) => d.phone && d.phone.trim() === donorPhone.trim())
        : undefined) ||
      (donorName.trim()
        ? donors.find((d) => d.name.trim().toLowerCase() === donorName.trim().toLowerCase())
        : undefined) ||
      null;

    const pledge = Number(matchedDonor?.monthly_pledge_amount || 0);
    const targetMonth = donationMonth || selectedMonth;
    const paidInMonth = donations
      .filter((dn) => {
        if (getDonationMonth(dn) !== targetMonth) return false;
        if (matchedDonor) {
          return (
            dn.donor_id === matchedDonor.id ||
            (matchedDonor.phone && dn.donor_phone && dn.donor_phone.trim() === matchedDonor.phone.trim()) ||
            dn.donor_name.trim().toLowerCase() === matchedDonor.name.trim().toLowerCase()
          );
        }
        return editingDonation ? dn.id === editingDonation.id : false;
      })
      .reduce((sum, dn) => sum + (Number(dn.amount) || 0), 0);

    const dueInMonth = Math.max(0, pledge - paidInMonth);
    return { matchedDonor, pledge, paidInMonth, dueInMonth };
  }, [donors, donations, selectedDonorId, editingDonation, donorPhone, donorName, donationMonth, selectedMonth]);

  // Open Collect Modal for a Specific Donor (Tab 1 card click)
  const openCollectModalForDonor = (donor: Donor, suggestedAmount?: number) => {
    setEditingDonation(null);
    setIsWalkInMode(false);
    setSelectedDonorId(donor.id);
    setDonorName(donor.name);
    setDonorPhone(donor.phone || '');
    setDonorAddress(donor.address || '');
    setIsMonthlyDonor(donor.donor_type === 'monthly');
    setDonationMonth(selectedMonth);
    setDonationDate(buildDateForMonth(selectedMonth));
    setFundCategory('general');
    const prefill =
      suggestedAmount && suggestedAmount > 0
        ? String(suggestedAmount)
        : donor.monthly_pledge_amount
        ? String(donor.monthly_pledge_amount)
        : '';
    setAmount(prefill);
    setPaymentMethod('cash');
    setPrayerRequest('');
    setReceiptNo(generateReceiptNumber());
    setShowDonorSuggestions(false);
    setModalError('');
    setShowCollectModal(true);
  };

  // Open Collect Modal for Quick Walk-in / Anonymous Donation
  const openQuickWalkInModal = () => {
    setEditingDonation(null);
    setIsWalkInMode(true);
    setSelectedDonorId(null);
    setDonorName('');
    setDonorPhone('');
    setDonorAddress('');
    setIsMonthlyDonor(false);
    setDonationMonth(selectedMonth);
    setDonationDate(buildDateForMonth(selectedMonth));
    setFundCategory('general');
    setAmount('');
    setPaymentMethod('cash');
    setPrayerRequest('');
    setReceiptNo(generateReceiptNumber());
    setShowDonorSuggestions(false);
    setModalError('');
    setShowCollectModal(true);
  };

  // Open Collect Modal in EDIT Mode for an Existing Donation
  const openEditDonationModal = (donation: Donation) => {
    if (isReadOnly) return;
    setEditingDonation(donation);
    setIsWalkInMode(false);
    setSelectedDonorId(donation.donor_id || null);
    setDonorName(donation.donor_name || '');
    setDonorPhone(donation.donor_phone || '');
    setDonorAddress(donation.donor_address || '');
    setIsMonthlyDonor(Boolean(donation.is_monthly_pledge));
    const dnMonth = getDonationMonth(donation) || selectedMonth;
    setDonationMonth(dnMonth);
    setDonationDate(donation.donation_date || buildDateForMonth(dnMonth));
    setFundCategory(donation.fund_category || 'general');
    setAmount(String(donation.amount ?? ''));
    setPaymentMethod(donation.payment_method || 'cash');
    setPrayerRequest(donation.prayer_request || '');
    setReceiptNo(donation.receipt_no || generateReceiptNumber());
    setShowDonorSuggestions(false);
    setModalError('');
    setShowCollectModal(true);
  };

  const handleModalMonthChange = (newMonth: string) => {
    setDonationMonth(newMonth);
    if (/^\d{4}-\d{2}$/.test(newMonth)) {
      setDonationDate((prev) => buildDateForMonth(newMonth, prev));
    }
  };

  const buildLedgerDescription = (
    rcpt: string,
    dName: string,
    fundId: string,
    meta: Record<string, any>
  ) => {
    const fundObj = fundCategories.find((f) => f.id === fundId);
    const fundLabel = fundObj ? fundObj.nameBn : fundId;
    return `[DONATION:${rcpt}] ${dName} - ${fundLabel} ${JSON.stringify(meta)}`;
  };

  // Save (Create OR Edit) Donation with Two-Way Ledger Sync
  const handleSaveDonation = async (printAfterSave: boolean = false) => {
    if (isReadOnly) return;
    setModalError('');
    const cleanDonorName = donorName.trim();
    if (!cleanDonorName) {
      const msg = lang === 'bn' ? 'অনুগ্রহ করে দাতার নাম লিখুন' : 'Please enter donor name';
      setModalError(msg);
      showToast(msg, 'error');
      return;
    }
    const normalizedAmt = normalizeAmountInput(amount);
    const numAmount = parseFloat(normalizedAmt);
    if (!normalizedAmt || isNaN(numAmount) || numAmount <= 0) {
      const msg = lang === 'bn' ? 'সঠিক টাকার পরিমাণ দিন' : 'Please enter a valid amount';
      setModalError(msg);
      showToast(msg, 'error');
      return;
    }
    if (!madrasah?.id) return;

    const finalDate = donationDate || buildDateForMonth(donationMonth);
    const finalMonth = donationMonth || finalDate.slice(0, 7);
    const cleanPhone = normalizePhoneInput(donorPhone).trim();
    const cleanAddress = donorAddress.trim();
    const cleanPrayer = prayerRequest.trim();

    setSaving(true);
    try {
      // ===================== EDIT EXISTING DONATION =====================
      if (editingDonation) {
        const metaObj = {
          donation_id: editingDonation.id,
          receipt_no: editingDonation.receipt_no,
          donor_id: selectedDonorId || editingDonation.donor_id || null,
          donor_name: cleanDonorName,
          donor_phone: cleanPhone,
          donor_address: cleanAddress,
          fund_category: fundCategory,
          payment_method: paymentMethod,
          donation_month: finalMonth,
          collected_by: editingDonation.collected_by || profile?.full_name || 'Admin',
          prayer_request: cleanPrayer,
        };
        const updatedLedgerDesc = buildLedgerDescription(
          editingDonation.receipt_no,
          cleanDonorName,
          fundCategory,
          metaObj
        );

        // 1. Update donations table
        const { error: dnUpdErr } = await supabase
          .from('donations')
          .update({
            donor_name: cleanDonorName,
            donor_phone: cleanPhone || null,
            donor_address: cleanAddress || null,
            amount: numAmount,
            fund_category: fundCategory,
            payment_method: paymentMethod,
            donation_date: finalDate,
            prayer_request: cleanPrayer || null,
          })
          .eq('id', editingDonation.id)
          .eq('institution_id', madrasah.id);

        if (dnUpdErr) {
          console.warn('Donations update warning:', dnUpdErr);
        }

        // 2. Auto-sync linked ledger entry (by ledger_id or receipt_no fallback)
        if (editingDonation.ledger_id) {
          const siblingDonations = donations.filter(
            (d) => d.id !== editingDonation.id && d.ledger_id === editingDonation.ledger_id
          );
          const siblingSum = siblingDonations.reduce((s, d) => s + (Number(d.amount) || 0), 0);
          const newLedgerTotal = Math.round((siblingSum + numAmount) * 100) / 100;

          const ledgerUpdatePayload =
            siblingDonations.length > 0
              ? { amount: newLedgerTotal }
              : {
                  amount: newLedgerTotal,
                  transaction_date: finalDate,
                  description: updatedLedgerDesc,
                };

          const { error: ledUpdErr } = await supabase
            .from('ledger')
            .update(ledgerUpdatePayload)
            .eq('id', editingDonation.ledger_id)
            .eq('institution_id', madrasah.id);

          if (ledUpdErr) {
            console.warn('Ledger update by id warning:', ledUpdErr);
          }
        } else if (editingDonation.receipt_no) {
          const { error: ledFallbackErr } = await supabase
            .from('ledger')
            .update({
              amount: numAmount,
              transaction_date: finalDate,
              description: updatedLedgerDesc,
            })
            .eq('institution_id', madrasah.id)
            .like('description', `%[DONATION:${editingDonation.receipt_no}]%`);

          if (ledFallbackErr) {
            console.warn('Ledger update fallback warning:', ledFallbackErr);
          }
        }

        const updatedDonation: Donation = {
          ...editingDonation,
          donor_name: cleanDonorName,
          donor_phone: cleanPhone || undefined,
          donor_address: cleanAddress || undefined,
          amount: numAmount,
          fund_category: fundCategory,
          payment_method: paymentMethod as any,
          donation_date: finalDate,
          donation_month: finalMonth,
          prayer_request: cleanPrayer || undefined,
        };

        const updatedList = donations
          .map((d) => (d.id === editingDonation.id ? updatedDonation : d))
          .sort((a, b) => new Date(b.donation_date || b.created_at || 0).getTime() - new Date(a.donation_date || a.created_at || 0).getTime());

        setDonations(updatedList);
        localStorage.setItem(`donations_${madrasah.id}`, JSON.stringify(updatedList));

        setShowCollectModal(false);
        setEditingDonation(null);
        showToast(lang === 'bn' ? 'অনুদান ও লেজার সফলভাবে আপডেট হয়েছে!' : 'Donation & ledger updated!');

        if (printAfterSave) {
          setSelectedDonationForReceipt(updatedDonation);
        }

        await invalidateAccountingCaches();
        return;
      }

      // ===================== CREATE NEW DONATION =====================
      const donationId = crypto.randomUUID();
      const activeReceipt = receiptNo || generateReceiptNumber();
      let ledgerId: string | undefined = undefined;

      // Resolve or auto-create donor in sponsors
      let finalDonorId = selectedDonorId;
      const isAnonymousWalkIn =
        cleanDonorName === 'বেনামী দাতা' ||
        cleanDonorName === 'আল্লাহর বান্দা' ||
        cleanDonorName.toLowerCase() === 'anonymous';

      if (!finalDonorId && !isAnonymousWalkIn) {
        const existingMatch = donors.find(
          (d) =>
            (cleanPhone && d.phone && d.phone.trim() === cleanPhone) ||
            (!cleanPhone && d.name.trim().toLowerCase() === cleanDonorName.toLowerCase())
        );

        if (existingMatch) {
          finalDonorId = existingMatch.id;
        } else {
          const newId = crypto.randomUUID();
          const donorRecord: Donor = {
            id: newId,
            institution_id: madrasah.id,
            name: cleanDonorName,
            phone: cleanPhone,
            address: cleanAddress,
            donor_type: isMonthlyDonor ? 'monthly' : 'general',
            monthly_pledge_amount: isMonthlyDonor ? numAmount : undefined,
            status: 'active',
            created_at: new Date().toISOString(),
          };

          const { error: sponsorErr } = await supabase.from('sponsors').insert({
            id: newId,
            institution_id: madrasah.id,
            name: cleanDonorName,
            phone: cleanPhone || 'N/A',
            address: cleanAddress || null,
            donor_type: isMonthlyDonor ? 'monthly' : 'general',
            monthly_pledge_amount: isMonthlyDonor ? numAmount : null,
          });

          if (sponsorErr) {
            console.warn('Sponsors table insert warning:', sponsorErr);
          }

          const updatedDonors = [donorRecord, ...donors];
          setDonors(updatedDonors);
          localStorage.setItem(`donors_${madrasah.id}`, JSON.stringify(updatedDonors));
          finalDonorId = newId;
        }
      }

      // 1. Insert into accounting ledger
      try {
        let yearIdToUse: string | null = activeYear?.id || null;
        if (!yearIdToUse && madrasah?.config_json) {
          let config = madrasah.config_json as any;
          if (typeof config === 'string') {
            try {
              config = JSON.parse(config);
            } catch {}
          }
          if (config?.active_academic_year_id) {
            yearIdToUse = config.active_academic_year_id;
          }
        }

        const metaObj = {
          donation_id: donationId,
          receipt_no: activeReceipt,
          donor_id: finalDonorId,
          donor_name: cleanDonorName,
          donor_phone: cleanPhone,
          donor_address: cleanAddress,
          fund_category: fundCategory,
          payment_method: paymentMethod,
          donation_month: finalMonth,
          collected_by: profile?.full_name || 'Admin',
          prayer_request: cleanPrayer,
        };

        const ledgerPayload: any = {
          institution_id: madrasah.id,
          type: 'income',
          category: 'donation',
          amount: numAmount,
          description: buildLedgerDescription(activeReceipt, cleanDonorName, fundCategory, metaObj),
          transaction_date: finalDate,
        };

        if (yearIdToUse) {
          ledgerPayload.academic_year_id = yearIdToUse;
        }

        const { data: ledgerRes, error: ledgerErr } = await supabase
          .from('ledger')
          .insert(ledgerPayload)
          .select('id')
          .single();

        if (ledgerErr) {
          console.error('Ledger insert error:', ledgerErr);
        } else if (ledgerRes) {
          ledgerId = ledgerRes.id;
        }
      } catch (err) {
        console.warn('Ledger sync warning:', err);
      }

      // 2. Insert into donations table
      const donationDbPayload: any = {
        id: donationId,
        institution_id: madrasah.id,
        donor_id: finalDonorId || null,
        donor_name: cleanDonorName,
        donor_phone: cleanPhone || null,
        donor_address: cleanAddress || null,
        amount: numAmount,
        fund_category: fundCategory,
        payment_method: paymentMethod,
        donation_date: finalDate,
        receipt_no: activeReceipt,
        prayer_request: cleanPrayer || null,
        is_monthly_pledge: isMonthlyDonor,
        ledger_id: ledgerId || null,
        collected_by: profile?.full_name || 'Admin',
      };

      const { error: donationErr } = await supabase.from('donations').insert(donationDbPayload);
      if (donationErr) {
        console.warn('Donations table insert warning:', donationErr);
      }

      const newDonation: Donation = {
        ...donationDbPayload,
        donation_month: finalMonth,
        created_at: new Date().toISOString(),
      };

      const updatedDonations = [newDonation, ...donations].sort(
        (a, b) => new Date(b.donation_date || b.created_at || 0).getTime() - new Date(a.donation_date || a.created_at || 0).getTime()
      );
      setDonations(updatedDonations);
      localStorage.setItem(`donations_${madrasah.id}`, JSON.stringify(updatedDonations));

      setShowCollectModal(false);
      setModalError('');
      showToast(lang === 'bn' ? 'অনুদান সফলভাবে জমা হয়েছে!' : 'Donation recorded successfully!');

      if (printAfterSave) {
        setSelectedDonationForReceipt(newDonation);
      }

      await invalidateAccountingCaches();
    } catch (err) {
      console.error('Error saving donation:', err);
      const errMsg = lang === 'bn' ? 'সংরক্ষণ করতে সমস্যা হয়েছে' : 'Failed to save donation';
      setModalError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setSaving(false);
    }
  };

  // Add / Edit Donor Modal handlers
  const handleOpenAddDonorModal = () => {
    setEditingDonor(null);
    setNewDonorName('');
    setNewDonorPhone('');
    setNewDonorEmail('');
    setNewDonorAddress('');
    setNewDonorType('monthly');
    setNewDonorPledge('');
    setNewDonorNotes('');
    setShowNewDonorModal(true);
  };

  const handleOpenEditDonorModal = (donor: Donor) => {
    setEditingDonor(donor);
    setNewDonorName(donor.name || '');
    setNewDonorPhone(donor.phone || '');
    setNewDonorEmail(donor.email || '');
    setNewDonorAddress(donor.address || '');
    setNewDonorType((donor.donor_type as any) || 'general');
    setNewDonorPledge(donor.monthly_pledge_amount ? String(donor.monthly_pledge_amount) : '');
    setNewDonorNotes(donor.notes || '');
    setShowNewDonorModal(true);
  };

  const handleSaveDonor = async () => {
    if (isReadOnly) return;
    if (!newDonorName.trim()) {
      showToast(lang === 'bn' ? 'দাতার নাম দিন' : 'Please provide donor name', 'error');
      return;
    }
    if (!madrasah?.id) return;

    const cleanPhone = normalizePhoneInput(newDonorPhone).trim();
    const cleanPledgeStr = normalizeAmountInput(newDonorPledge);
    const pledgeNum = cleanPledgeStr ? parseFloat(cleanPledgeStr) : undefined;

    setSavingDonor(true);
    try {
      if (editingDonor) {
        const updatedDonorRecord: Donor = {
          ...editingDonor,
          name: newDonorName.trim(),
          phone: cleanPhone,
          email: newDonorEmail.trim(),
          address: newDonorAddress.trim(),
          donor_type: newDonorType,
          monthly_pledge_amount: pledgeNum && !isNaN(pledgeNum) ? pledgeNum : undefined,
          notes: newDonorNotes.trim(),
        };

        const { error: updateErr } = await supabase
          .from('sponsors')
          .update({
            name: updatedDonorRecord.name,
            phone: cleanPhone || 'N/A',
            email: updatedDonorRecord.email || null,
            address: updatedDonorRecord.address || null,
            donor_type: newDonorType,
            monthly_pledge_amount: updatedDonorRecord.monthly_pledge_amount ?? null,
            notes: updatedDonorRecord.notes || null,
          })
          .eq('id', editingDonor.id)
          .eq('institution_id', madrasah.id);

        if (updateErr) {
          console.warn('Sponsors table update warning:', updateErr);
        }

        const updated = donors.map((d) => (d.id === editingDonor.id ? updatedDonorRecord : d));
        setDonors(updated);
        localStorage.setItem(`donors_${madrasah.id}`, JSON.stringify(updated));

        if (selectedDonorForProfile?.id === editingDonor.id) {
          setSelectedDonorForProfile(updatedDonorRecord);
        }
        showToast(lang === 'bn' ? 'দাতার তথ্য আপডেট হয়েছে!' : 'Donor profile updated!');
      } else {
        const newId = crypto.randomUUID();
        const donorRecord: Donor = {
          id: newId,
          institution_id: madrasah.id,
          name: newDonorName.trim(),
          phone: cleanPhone,
          email: newDonorEmail.trim(),
          address: newDonorAddress.trim(),
          donor_type: newDonorType,
          monthly_pledge_amount: pledgeNum && !isNaN(pledgeNum) ? pledgeNum : undefined,
          notes: newDonorNotes.trim(),
          status: 'active',
          created_at: new Date().toISOString(),
        };

        const { error: sponsorErr } = await supabase.from('sponsors').insert({
          id: newId,
          institution_id: madrasah.id,
          name: donorRecord.name,
          phone: cleanPhone || 'N/A',
          email: donorRecord.email || null,
          address: donorRecord.address || null,
          donor_type: newDonorType,
          monthly_pledge_amount: donorRecord.monthly_pledge_amount ?? null,
          notes: donorRecord.notes || null,
        });

        if (sponsorErr) {
          console.warn('Sponsors table insert warning:', sponsorErr);
        }

        const updated = [donorRecord, ...donors];
        setDonors(updated);
        localStorage.setItem(`donors_${madrasah.id}`, JSON.stringify(updated));
        showToast(lang === 'bn' ? 'নতুন দাতা সফলভাবে যুক্ত হয়েছে!' : 'Donor added successfully!');
      }

      setShowNewDonorModal(false);
      setEditingDonor(null);
    } catch (e) {
      console.error('Error saving donor:', e);
      showToast(lang === 'bn' ? 'দাতার তথ্য সংরক্ষণ করা যায়নি' : 'Failed to save donor', 'error');
    } finally {
      setSavingDonor(false);
    }
  };

  // Confirmed Delete Handler (Donation -> deletes BOTH donations & ledger; Donor -> deletes sponsor)
  const executeConfirmedDelete = async () => {
    if (isReadOnly) return;
    if (!confirmDelete || !madrasah?.id) return;
    setDeleting(true);
    try {
      if (confirmDelete.kind === 'donation') {
        const donation = confirmDelete.item;
        // 1. Delete from donations table
        const { error: dnDelErr } = await supabase
          .from('donations')
          .delete()
          .eq('id', donation.id)
          .eq('institution_id', madrasah.id);
        if (dnDelErr) {
          console.warn('Donations delete warning:', dnDelErr);
        }

        // 2. Sync or delete linked ledger entry (sibling-safe for multi-month batches)
        if (donation.ledger_id) {
          const remainingSiblings = donations.filter(
            (d) => d.id !== donation.id && d.ledger_id === donation.ledger_id
          );
          if (remainingSiblings.length > 0) {
            const newLedgerAmount = remainingSiblings.reduce((s, d) => s + (Number(d.amount) || 0), 0);
            const { error: ledRecalcErr } = await supabase
              .from('ledger')
              .update({ amount: newLedgerAmount })
              .eq('id', donation.ledger_id)
              .eq('institution_id', madrasah.id);
            if (ledRecalcErr) {
              console.warn('Ledger recalculate warning:', ledRecalcErr);
            }
          } else {
            const { error: ledDelErr } = await supabase
              .from('ledger')
              .delete()
              .eq('id', donation.ledger_id)
              .eq('institution_id', madrasah.id);
            if (ledDelErr) {
              console.warn('Ledger delete by id warning:', ledDelErr);
            }
          }
        } else if (donation.receipt_no) {
          const { error: ledFallbackDelErr } = await supabase
            .from('ledger')
            .delete()
            .eq('institution_id', madrasah.id)
            .like('description', `%[DONATION:${donation.receipt_no}]%`);
          if (ledFallbackDelErr) {
            console.warn('Ledger delete fallback warning:', ledFallbackDelErr);
          }
        }

        const updated = donations.filter((d) => d.id !== donation.id);
        setDonations(updated);
        localStorage.setItem(`donations_${madrasah.id}`, JSON.stringify(updated));

        showToast(lang === 'bn' ? 'অনুদান ও লেজার রেকর্ড মুছে ফেলা হয়েছে' : 'Donation & ledger entry deleted');
        await invalidateAccountingCaches();
      } else {
        const donor = confirmDelete.item;
        const { error } = await supabase
          .from('sponsors')
          .delete()
          .eq('id', donor.id)
          .eq('institution_id', madrasah.id);
        if (error) {
          console.warn('Sponsors delete warning:', error);
        }

        const updated = donors.filter((d) => d.id !== donor.id);
        setDonors(updated);
        localStorage.setItem(`donors_${madrasah.id}`, JSON.stringify(updated));

        if (selectedDonorForProfile?.id === donor.id) {
          setSelectedDonorForProfile(null);
        }
        showToast(lang === 'bn' ? 'দাতা মুছে ফেলা হয়েছে' : 'Donor deleted successfully');
      }

      setConfirmDelete(null);
    } catch (e) {
      console.error('Delete error:', e);
      showToast(lang === 'bn' ? 'মুছে ফেলা সম্ভব হয়নি' : 'Failed to delete', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleRequestDeleteDonation = (donation: Donation) => {
    if (!isAdmin) {
      showToast(lang === 'bn' ? 'আপনার ডিলিট করার অনুমতি নেই' : 'Permission denied', 'error');
      return;
    }
    setConfirmDelete({ kind: 'donation', item: donation });
  };

  const handleRequestDeleteDonor = (donor: Donor) => {
    if (!isAdmin) {
      showToast(lang === 'bn' ? 'আপনার ডিলিট করার অনুমতি নেই' : 'Permission denied', 'error');
      return;
    }
    setConfirmDelete({ kind: 'donor', item: donor });
  };

  // Multi-Month Donation Collection Handler (called from DonorProfileModal "একাধিক দান")
  const handleSaveMultiDonations = async ({
    donor,
    months,
    totalAmount,
    fundCategory: multiFund,
  }: MultiDonationSavePayload): Promise<boolean> => {
    if (isReadOnly) return false;
    if (!madrasah?.id || months.length === 0 || totalAmount <= 0) return false;

    const sortedMonths = [...months].sort();
    const batchReceipt = generateReceiptNumber();
    const todayStr = getTodayStr();
    const monthsLabel = sortedMonths.map((m) => formatMonthLabel(m, lang)).join(', ');
    const fundObj = fundCategories.find((f) => f.id === multiFund);
    const fundLabel = fundObj ? fundObj.nameBn : multiFund;

    try {
      // 1. Insert combined income entry into accounting ledger
      let ledgerId: string | undefined = undefined;
      try {
        let yearIdToUse: string | null = activeYear?.id || null;
        if (!yearIdToUse && madrasah?.config_json) {
          let config = madrasah.config_json as any;
          if (typeof config === 'string') {
            try {
              config = JSON.parse(config);
            } catch {}
          }
          if (config?.active_academic_year_id) {
            yearIdToUse = config.active_academic_year_id;
          }
        }

        const metaObj = {
          receipt_no: batchReceipt,
          donor_id: donor.id,
          donor_name: donor.name,
          donor_phone: donor.phone || '',
          donor_address: donor.address || '',
          fund_category: multiFund,
          payment_method: 'cash',
          months: sortedMonths,
          collected_by: profile?.full_name || 'Admin',
        };

        const ledgerPayload: any = {
          institution_id: madrasah.id,
          type: 'income',
          category: 'donation',
          amount: totalAmount,
          description: `[DONATION:${batchReceipt}] ${donor.name} (Months: ${monthsLabel}) - ${fundLabel} ${JSON.stringify(metaObj)}`,
          transaction_date: todayStr,
        };
        if (yearIdToUse) {
          ledgerPayload.academic_year_id = yearIdToUse;
        }

        const { data: ledgerRes, error: ledgerErr } = await supabase
          .from('ledger')
          .insert(ledgerPayload)
          .select('id')
          .single();

        if (ledgerErr) {
          console.error('Multi-donation ledger insert error:', ledgerErr);
        } else if (ledgerRes) {
          ledgerId = ledgerRes.id;
        }
      } catch (err) {
        console.warn('Multi-donation ledger sync warning:', err);
      }

      // 2. Split totalAmount cleanly across selected months (integer/cent exact sum)
      const count = sortedMonths.length;
      const totalCents = Math.round(totalAmount * 100);
      const baseCents = Math.floor(totalCents / count);
      const remainderCents = totalCents - baseCents * count;

      const nowIso = new Date().toISOString();
      const dbPayloads: any[] = [];
      const localRecords: Donation[] = [];

      sortedMonths.forEach((mStr, idx) => {
        const shareCents = baseCents + (idx === count - 1 ? remainderCents : 0);
        const shareAmount = shareCents / 100;
        const dnId = crypto.randomUUID();
        const dnDate = buildDateForMonth(mStr);
        const rcpt = count === 1 ? batchReceipt : `${batchReceipt}-${idx + 1}`;

        const row: any = {
          id: dnId,
          institution_id: madrasah.id,
          donor_id: donor.id,
          donor_name: donor.name,
          donor_phone: donor.phone || null,
          donor_address: donor.address || null,
          amount: shareAmount,
          fund_category: multiFund,
          payment_method: 'cash',
          donation_date: dnDate,
          receipt_no: rcpt,
          prayer_request: null,
          is_monthly_pledge: donor.donor_type === 'monthly',
          ledger_id: ledgerId || null,
          collected_by: profile?.full_name || 'Admin',
        };
        dbPayloads.push(row);
        localRecords.push({
          ...row,
          donation_month: mStr,
          created_at: nowIso,
        });
      });

      const { error: dnInsErr } = await supabase.from('donations').insert(dbPayloads);
      if (dnInsErr) {
        console.warn('Multi-donation insert warning:', dnInsErr);
      }

      const updatedDonations = [...localRecords, ...donations].sort(
        (a, b) => new Date(b.donation_date || b.created_at || 0).getTime() - new Date(a.donation_date || a.created_at || 0).getTime()
      );
      setDonations(updatedDonations);
      localStorage.setItem(`donations_${madrasah.id}`, JSON.stringify(updatedDonations));

      showToast(
        lang === 'bn'
          ? `${toBanglaDigits(String(count))} মাসের অনুদান (৳${totalAmount.toLocaleString()}) সফলভাবে জমা হয়েছে!`
          : `${count} month(s) donation (৳${totalAmount.toLocaleString()}) recorded!`
      );

      await invalidateAccountingCaches();
      return true;
    } catch (err) {
      console.error('Error saving multi-month donations:', err);
      showToast(lang === 'bn' ? 'সংরক্ষণ করতে সমস্যা হয়েছে' : 'Failed to save multi-month donation', 'error');
      return false;
    }
  };

  return (
    <div className={`space-y-5 animate-in fade-in duration-300 ${embeddedInAccounting ? 'pb-10' : 'pb-28'}`}>
      {/* Toast Notification */}
      {notification.show && (
        <div
          className={`fixed top-5 right-5 z-[99999] px-5 py-3 rounded-2xl shadow-xl flex items-center gap-3 text-white text-xs md:text-sm font-bold animate-in slide-in-from-top-5 duration-300 ${
            notification.type === 'success' ? 'bg-emerald-600' : 'bg-rose-600'
          }`}
        >
          {notification.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          <span>{notification.message}</span>
        </div>
      )}

      {/* Standalone Page Header (Hidden when embedded inside Accounting.tsx) */}
      {!embeddedInAccounting && (
        <div
          className={`flex items-center justify-between px-4 py-2.5 backdrop-blur-md sticky top-0 z-40 -mx-4 border-b ${
            isDark ? 'bg-slate-900/85 border-slate-800' : 'bg-white/80 border-slate-200/80'
          }`}
        >
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-colors active:scale-95 ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
              aria-label="Back"
            >
              <ChevronLeft size={18} />
            </button>
            <div>
              <h1 className={`text-lg font-black font-noto leading-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                {lang === 'bn' ? 'দান ও অনুদান' : 'Donations & Grants'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn' ? 'মাসিক দাতা ব্যবস্থাপনা ও অনুদান আদায়' : 'Donor management & monthly collections'}
              </p>
            </div>
          </div>

          <button
            onClick={loadData}
            className={`w-10 h-10 rounded-xl border flex items-center justify-center transition-colors ${
              isDark
                ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
            title={lang === 'bn' ? 'রিফ্রেশ করুন' : 'Refresh'}
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      )}

      {/* Top 3 Compact Summary Cards — Always Single Row on Mobile & Desktop */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <div
          className={`p-2.5 sm:p-3.5 rounded-2xl border text-center shadow-sm ${
            isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
          }`}
        >
          <span className="text-[8px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider truncate block">
            {lang === 'bn' ? 'নির্বাচিত মাস' : 'This Month'}
          </span>
          <span className="text-xs sm:text-lg font-black text-emerald-600 dark:text-emerald-400 font-mono tabular-nums mt-0.5 block truncate">
            ৳{stats.selectedMonthAmount.toLocaleString()}
          </span>
        </div>

        <div
          className={`p-2.5 sm:p-3.5 rounded-2xl border text-center shadow-sm ${
            isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
          }`}
        >
          <span className="text-[8px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider truncate block">
            {lang === 'bn' ? 'সর্বমোট আদায়' : 'Total Raised'}
          </span>
          <span className="text-xs sm:text-lg font-black text-[#2563EB] dark:text-blue-400 font-mono tabular-nums mt-0.5 block truncate">
            ৳{stats.totalAmount.toLocaleString()}
          </span>
        </div>

        <div
          className={`p-2.5 sm:p-3.5 rounded-2xl border text-center shadow-sm ${
            isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
          }`}
        >
          <span className="text-[8px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider truncate block">
            {lang === 'bn' ? 'মোট দাতা' : 'Total Donors'}
          </span>
          <span className="text-xs sm:text-lg font-black text-purple-600 dark:text-purple-400 font-mono tabular-nums mt-0.5 block truncate">
            {stats.totalDonors} {lang === 'bn' ? 'জন' : ''}
          </span>
        </div>
      </div>

      {/* Compact Sub-Navigation Tabs */}
      <div
        className={`flex p-1 rounded-[1.4rem] border overflow-x-auto no-scrollbar gap-1 ${
          isDark ? 'bg-slate-800/80 border-slate-700/60' : 'bg-slate-100/80 border-slate-200/60'
        }`}
      >
        <button
          onClick={() => setActiveTab('donors')}
          className={`flex-1 py-2.5 px-2 text-[10px] sm:text-xs font-black rounded-2xl flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'donors'
              ? isDark
                ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50'
                : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
          }`}
        >
          <Users size={14} className="shrink-0" />
          <span>{lang === 'bn' ? 'দাতা তালিকা ও দান আদায়' : 'Donors & Collection'}</span>
        </button>

        <button
          onClick={() => setActiveTab('history')}
          className={`flex-1 py-2.5 px-2 text-[10px] sm:text-xs font-black rounded-2xl flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'history'
              ? isDark
                ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50'
                : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
          }`}
        >
          <Receipt size={14} className="shrink-0" />
          <span>{lang === 'bn' ? 'সাম্প্রতিক লেনদেন' : 'Recent Transactions'}</span>
        </button>

        <button
          onClick={() => setActiveTab('reports')}
          className={`flex-1 py-2.5 px-2 text-[10px] sm:text-xs font-black rounded-2xl flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'reports'
              ? isDark
                ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50'
                : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
          }`}
        >
          <PieChart size={14} className="shrink-0" />
          <span>{lang === 'bn' ? 'খাতভিত্তিক রিপোর্ট' : 'Fund Reports'}</span>
        </button>
      </div>

      {/* ===================== TAB 1: DONOR LIST & MONTH-WISE COLLECTION ===================== */}
      {activeTab === 'donors' && (
        <div className="space-y-3.5">
          {/* Student-Fee-Style Compact Responsive Filter Bar */}
          <div
            className={`p-3.5 sm:p-4 rounded-[1.8rem] border shadow-bubble space-y-2.5 ${
              isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
            }`}
          >
            {/* Row 1: Search Input + Add Donor Button */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                <input
                  type="text"
                  value={donorSearchQuery}
                  onChange={(e) => setDonorSearchQuery(e.target.value)}
                  placeholder={lang === 'bn' ? 'দাতার নাম বা মোবাইল...' : 'Search donor name or phone...'}
                  className={`w-full h-10 sm:h-11 pl-9 pr-3 border rounded-xl text-xs font-bold outline-none transition-all ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-blue-500/40'
                      : 'bg-slate-50 border-slate-100 text-[#1E3A8A] placeholder:text-slate-400 focus:border-[#2563EB]/30'
                  }`}
                />
              </div>

              {!isReadOnly && (
                <button
                  type="button"
                  onClick={handleOpenAddDonorModal}
                  className="h-10 sm:h-11 px-3.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-[11px] font-black flex items-center gap-1.5 shrink-0 active:scale-95 transition-all cursor-pointer whitespace-nowrap shadow-sm"
                >
                  <UserPlus size={14} />
                  <span>{lang === 'bn' ? '+ নতুন দাতা' : '+ Add Donor'}</span>
                </button>
              )}
            </div>

            {/* Row 2: Month Selector + Donor Type + Status Filter */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => {
                  if (e.target.value) setSelectedMonth(e.target.value);
                }}
                className={`w-full h-10 sm:h-11 px-3 border rounded-xl text-[11px] font-black outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-100 focus:border-blue-500/40'
                    : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:border-[#2563EB]/30'
                }`}
              />

              <select
                value={donorFilterType}
                onChange={(e) => setDonorFilterType(e.target.value as any)}
                className={`w-full h-10 sm:h-11 px-3 border rounded-xl text-[11px] font-black outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-100 focus:border-blue-500/40'
                    : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:border-[#2563EB]/30'
                }`}
              >
                <option value="all">{lang === 'bn' ? 'সকল দাতা' : 'All Donors'}</option>
                <option value="monthly">{lang === 'bn' ? 'মাসিক দাতা' : 'Monthly Donors'}</option>
                <option value="general">{lang === 'bn' ? 'সাধারণ দাতা' : 'General Donors'}</option>
                <option value="permanent">{lang === 'bn' ? 'স্থায়ী সদস্য' : 'Permanent Members'}</option>
              </select>

              <select
                value={donorStatusFilter}
                onChange={(e) => setDonorStatusFilter(e.target.value as any)}
                className={`col-span-2 sm:col-span-1 w-full h-10 sm:h-11 px-3 border rounded-xl text-[11px] font-black outline-none transition-all ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-100 focus:border-blue-500/40'
                    : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:border-[#2563EB]/30'
                }`}
              >
                <option value="all">{lang === 'bn' ? 'সব স্ট্যাটাস' : 'All Status'}</option>
                <option value="paid">{lang === 'bn' ? 'পরিশোধিত (Paid)' : 'Paid'}</option>
                <option value="unpaid">{lang === 'bn' ? 'বকেয়া (Unpaid)' : 'Unpaid'}</option>
              </select>
            </div>
          </div>

          {/* Loading Skeleton */}
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 sm:gap-3">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div
                  key={i}
                  className={`h-20 rounded-[1.6rem] border animate-pulse ${
                    isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-100/80 border-slate-200'
                  }`}
                />
              ))}
            </div>
          ) : filteredDonorSummaries.length === 0 ? (
            <div
              className={`py-12 px-5 rounded-[1.8rem] border shadow-bubble text-center space-y-3 ${
                isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
              }`}
            >
              <Users size={30} className="mx-auto text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-black text-slate-700 dark:text-slate-200 font-noto">
                {lang === 'bn' ? 'কোনো দাতা পাওয়া যায়নি' : 'No donors found'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'নতুন দাতা যুক্ত করুন অথবা সরাসরি দ্রুত দান গ্রহণ করুন।'
                  : 'Add a new donor or record a quick donation directly.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleOpenAddDonorModal}
                  className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black cursor-pointer"
                >
                  {lang === 'bn' ? '+ নতুন দাতা' : '+ Add Donor'}
                </button>
                <button
                  type="button"
                  onClick={openQuickWalkInModal}
                  className={`px-4 py-2.5 rounded-xl border text-xs font-black cursor-pointer ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-slate-200'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  {lang === 'bn' ? '+ দ্রুত দান গ্রহণ' : '+ Quick Donation'}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 sm:gap-3">
              {filteredDonorSummaries.map(
                ({ donor, allDonorDonations, monthDonations, paidInMonth, totalDonated, pledge, dueInMonth }) => {
                  const latestMonthDonation = monthDonations[0] || null;
                  const receiptTargetDonation = latestMonthDonation || allDonorDonations[0] || null;
                  const isPaidInMonth = paidInMonth > 0;
                  const isMonthlyUnpaid = !isPaidInMonth && donor.donor_type === 'monthly';
                  const formattedMonth = formatMonthLabel(selectedMonth, lang);

                  return (
                    <div
                      key={donor.id}
                      className={`p-3.5 sm:p-4 rounded-[1.6rem] border shadow-bubble flex items-center justify-between gap-2.5 group active:scale-[0.98] transition-all ${
                        isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
                      }`}
                    >
                      {/* Left Side: Compact Avatar + Donor Name & Status Line */}
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setSelectedDonorForProfile(donor)}
                          className={`w-10 h-10 rounded-xl flex items-center justify-center font-black text-xs shrink-0 cursor-pointer transition-transform active:scale-95 ${
                            isPaidInMonth
                              ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400'
                              : isMonthlyUnpaid
                              ? 'bg-orange-50 text-orange-500 dark:bg-orange-500/20 dark:text-orange-400'
                              : 'bg-blue-50 text-[#2563EB] dark:bg-blue-500/20 dark:text-blue-400'
                          }`}
                          title={lang === 'bn' ? 'দাতার প্রোফাইল দেখুন' : 'View Donor Profile'}
                        >
                          {donor.name.charAt(0)}
                        </button>

                        <div className="min-w-0 flex-1">
                          <h5
                            onClick={() => setSelectedDonorForProfile(donor)}
                            className={`font-black font-noto text-[13px] leading-tight truncate cursor-pointer hover:underline decoration-2 underline-offset-2 ${
                              isDark ? 'text-slate-100' : 'text-[#1E3A8A]'
                            }`}
                          >
                            {donor.name}
                          </h5>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[10px] font-bold">
                            {pledge > 0 && (
                              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                                {lang === 'bn'
                                  ? `নির্ধারিত: ৳${pledge.toLocaleString()}`
                                  : `Pledge: ৳${pledge.toLocaleString()}`}
                              </span>
                            )}
                            {isPaidInMonth ? (
                              <span className="text-emerald-600 dark:text-emerald-400 whitespace-nowrap tabular-nums">
                                {lang === 'bn'
                                  ? `জমা: ৳${paidInMonth.toLocaleString()} (${formattedMonth})`
                                  : `Paid: ৳${paidInMonth.toLocaleString()} (${formattedMonth})`}
                              </span>
                            ) : donor.donor_type === 'monthly' ? (
                              <span className="text-red-500 dark:text-orange-400 whitespace-nowrap tabular-nums">
                                {lang === 'bn'
                                  ? `বকেয়া: ৳${pledge.toLocaleString()}`
                                  : `Due: ৳${pledge.toLocaleString()}`}
                              </span>
                            ) : (
                              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                                {lang === 'bn'
                                  ? `মোট দান: ৳${totalDonated.toLocaleString()}`
                                  : `Total: ৳${totalDonated.toLocaleString()}`}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Right Side: Call Icon + Profile-Settings Print/PDF Icon + Collect/Paid Button */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        {donor.phone && (
                          <a
                            href={`tel:${donor.phone}`}
                            onClick={(e) => e.stopPropagation()}
                            className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center border shadow-sm shrink-0 active:scale-95 transition-all ${
                              isDark
                                ? 'bg-slate-900 text-orange-400 border-orange-500/20 hover:bg-orange-500/10'
                                : 'bg-white text-orange-500 border-orange-200 hover:bg-orange-50'
                            }`}
                            title={lang === 'bn' ? 'কল করুন' : 'Call'}
                          >
                            <Phone size={14} />
                          </a>
                        )}

                        {isReceiptPrintMode ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (receiptTargetDonation) {
                                setSelectedDonationForReceipt(receiptTargetDonation);
                              } else {
                                showToast(
                                  lang === 'bn' ? 'এই দাতার কোনো রসিদ এখনো নেই' : 'No receipt found for this donor yet',
                                  'error'
                                );
                              }
                            }}
                            className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center border shadow-sm shrink-0 active:scale-95 transition-all cursor-pointer ${
                              isDark
                                ? 'bg-blue-900/20 text-blue-400 border-blue-700/50 hover:bg-blue-800/40'
                                : 'bg-blue-50 text-blue-600 border-blue-100 hover:bg-blue-100'
                            }`}
                            title={lang === 'bn' ? 'রসিদ প্রিন্ট করুন' : 'Print Receipt'}
                          >
                            <Printer size={15} />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (receiptTargetDonation) {
                                setSelectedDonationForReceipt(receiptTargetDonation);
                              } else {
                                showToast(
                                  lang === 'bn' ? 'এই দাতার কোনো রসিদ এখনো নেই' : 'No receipt found for this donor yet',
                                  'error'
                                );
                              }
                            }}
                            className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center border shadow-sm shrink-0 active:scale-95 transition-all cursor-pointer ${
                              isDark
                                ? 'bg-slate-900 text-slate-400 border-slate-700 hover:bg-slate-700 hover:text-blue-400'
                                : 'bg-white text-slate-500 border-slate-200 hover:bg-blue-50 hover:text-[#2563EB] hover:border-blue-100'
                            }`}
                            title={lang === 'bn' ? 'পিডিএফ রসিদ ডাউনলোড' : 'Download PDF Receipt'}
                          >
                            <Download size={15} />
                          </button>
                        )}

                        {isReadOnly ? (
                          <span
                            className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase shrink-0 whitespace-nowrap border ${
                              isPaidInMonth
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30'
                                : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                            }`}
                          >
                            {isPaidInMonth ? (lang === 'bn' ? 'পরিশোধিত' : 'Paid') : (lang === 'bn' ? 'বকেয়া' : 'Due')}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (isPaidInMonth && latestMonthDonation) {
                                openEditDonationModal(latestMonthDonation);
                              } else {
                                openCollectModalForDonor(donor, dueInMonth > 0 ? dueInMonth : pledge);
                              }
                            }}
                            className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase transition-all shadow-sm shrink-0 whitespace-nowrap cursor-pointer active:scale-95 ${
                              isPaidInMonth
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                                : isMonthlyUnpaid
                                ? 'bg-orange-500 hover:bg-orange-600 text-white'
                                : 'bg-[#2563EB] hover:bg-blue-700 text-white'
                            }`}
                          >
                          {isPaidInMonth
                            ? lang === 'bn'
                              ? 'পরিশোধিত'
                              : 'Paid'
                            : lang === 'bn'
                            ? 'দান জমা'
                            : 'Collect'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================== TAB 2: RECENT TRANSACTIONS (HISTORY) ===================== */}
      {activeTab === 'history' && (
        <div className="space-y-3.5">
          {/* Responsive Filter Bar */}
          <div
            className={`p-3.5 sm:p-4 rounded-[1.8rem] border shadow-bubble space-y-2.5 ${
              isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
            }`}
          >
            <div className="grid grid-cols-2 sm:grid-cols-12 gap-2">
              <div className="col-span-2 sm:col-span-4 relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                <input
                  type="text"
                  value={historySearchQuery}
                  onChange={(e) => setHistorySearchQuery(e.target.value)}
                  placeholder={lang === 'bn' ? 'দাতার নাম, মোবাইল বা রসিদ নং...' : 'Donor name, phone or receipt #...'}
                  className={`w-full h-10 pl-9 pr-3 rounded-xl border text-xs font-bold outline-none ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-blue-500/40'
                      : 'bg-slate-50 border-slate-100 text-[#1E3A8A] placeholder:text-slate-400 focus:border-[#2563EB]/30'
                  }`}
                />
              </div>

              <div className="col-span-1 sm:col-span-3">
                <select
                  value={filterFund}
                  onChange={(e) => setFilterFund(e.target.value)}
                  className={`w-full h-10 px-2.5 sm:px-3 rounded-xl border text-[11px] font-black outline-none ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-slate-100'
                      : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'
                  }`}
                >
                  <option value="all">{lang === 'bn' ? 'সকল অনুদান খাত' : 'All Funds'}</option>
                  {fundCategories.map((f) => (
                    <option key={f.id} value={f.id}>
                      {lang === 'bn' ? f.nameBn : f.nameEn}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-1 sm:col-span-3">
                <select
                  value={filterDateRange}
                  onChange={(e) => setFilterDateRange(e.target.value as any)}
                  className={`w-full h-10 px-2.5 sm:px-3 rounded-xl border text-[11px] font-black outline-none ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-slate-100'
                      : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'
                  }`}
                >
                  <option value="all">{lang === 'bn' ? 'সব সময়' : 'All Time'}</option>
                  <option value="selected_month">
                    {lang === 'bn' ? `নির্বাচিত মাস (${formatMonthLabel(selectedMonth, lang)})` : `Selected Month (${selectedMonth})`}
                  </option>
                  <option value="today">{lang === 'bn' ? 'আজকের' : 'Today'}</option>
                  <option value="this_month">{lang === 'bn' ? 'চলতি মাস' : 'This Month'}</option>
                  <option value="custom">{lang === 'bn' ? 'কাস্টম তারিখ' : 'Custom Range'}</option>
                </select>
              </div>

              <div className="col-span-2 sm:col-span-2">
                <select
                  value={filterPayment}
                  onChange={(e) => setFilterPayment(e.target.value)}
                  className={`w-full h-10 px-2.5 sm:px-3 rounded-xl border text-[11px] font-black outline-none ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-slate-100'
                      : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'
                  }`}
                >
                  <option value="all">{lang === 'bn' ? 'সব মাধ্যম' : 'All Methods'}</option>
                  {paymentMethods.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {lang === 'bn' ? pm.nameBn : pm.nameEn}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filterDateRange === 'custom' && (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className={`w-full h-9 px-3 rounded-xl border text-[11px] font-bold ${
                    isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-800'
                  }`}
                />
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className={`w-full h-9 px-3 rounded-xl border text-[11px] font-bold ${
                    isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-800'
                  }`}
                />
              </div>
            )}

            {/* Filtered Summary Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/70">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                {lang === 'bn'
                  ? `মোট ${toBanglaDigits(String(filteredDonations.length))} টি লেনদেন`
                  : `${filteredDonations.length} transactions`}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 px-2.5 py-1 rounded-lg font-mono tabular-nums">
                  {lang === 'bn' ? 'মোট:' : 'Total:'} ৳{filteredHistoryTotal.toLocaleString()}
                </span>
                <button
                  type="button"
                  onClick={openQuickWalkInModal}
                  className="h-8 px-3 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-[11px] font-black flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
                >
                  <Plus size={13} />
                  <span>{lang === 'bn' ? 'দ্রুত দান' : 'Quick'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Mobile Compact Transaction List + Desktop Table */}
          <div
            className={`overflow-hidden rounded-[1.8rem] border shadow-bubble ${
              isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
            }`}
          >
            {/* Mobile Compact Card Rows */}
            <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-700/70">
              {filteredDonations.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs font-bold text-slate-400">
                  {lang === 'bn' ? 'কোনো অনুদানের লেনদেন পাওয়া যায়নি' : 'No donation transactions found'}
                </div>
              ) : (
                filteredDonations.map((dn) => {
                  const fundObj = fundCategories.find((f) => f.id === dn.fund_category);
                  return (
                    <div key={dn.id} className="p-3.5 flex items-center justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-xs font-black font-noto truncate ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                            {dn.donor_name}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">#{dn.receipt_no}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                          <span className="truncate max-w-[150px]">
                            {fundObj ? (lang === 'bn' ? fundObj.nameBn : fundObj.nameEn) : dn.fund_category}
                          </span>
                          <span>·</span>
                          <span className="tabular-nums">
                            {new Date(dn.donation_date || dn.created_at).toLocaleDateString(
                              lang === 'bn' ? 'bn-BD' : 'en-US',
                              { day: 'numeric', month: 'short' }
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs font-black font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mr-1">
                          ৳{Number(dn.amount).toLocaleString()}
                        </span>
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => openEditDonationModal(dn)}
                            className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer ${
                              isDark ? 'bg-slate-900 text-blue-400' : 'bg-blue-50 text-blue-600'
                            }`}
                            title={lang === 'bn' ? 'এডিট করুন' : 'Edit'}
                          >
                            <Edit2 size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedDonationForReceipt(dn)}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer ${
                            isDark ? 'bg-slate-900 text-emerald-400' : 'bg-emerald-50 text-emerald-600'
                          }`}
                          title={lang === 'bn' ? 'রসিদ' : 'Receipt'}
                        >
                          <Printer size={12} />
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleRequestDeleteDonation(dn)}
                            className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer ${
                              isDark ? 'bg-rose-500/15 text-rose-400' : 'bg-rose-50 text-rose-600'
                            }`}
                            title={lang === 'bn' ? 'ডিলিট' : 'Delete'}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={`${isDark ? 'bg-slate-900/60' : 'bg-slate-50/80'} border-b border-slate-100 dark:border-slate-700`}>
                    <th className="px-4 py-3 text-[11px] font-black text-slate-400 uppercase">
                      {lang === 'bn' ? 'তারিখ ও রসিদ' : 'Date & Receipt'}
                    </th>
                    <th className="px-4 py-3 text-[11px] font-black text-slate-400 uppercase">
                      {lang === 'bn' ? 'দাতার তথ্য' : 'Donor'}
                    </th>
                    <th className="px-4 py-3 text-[11px] font-black text-slate-400 uppercase">
                      {lang === 'bn' ? 'খাত ও মাধ্যম' : 'Fund & Method'}
                    </th>
                    <th className="px-4 py-3 text-[11px] font-black text-slate-400 uppercase text-right">
                      {lang === 'bn' ? 'পরিমাণ' : 'Amount'}
                    </th>
                    <th className="px-4 py-3 text-[11px] font-black text-slate-400 uppercase text-right">
                      {lang === 'bn' ? 'অ্যাকশন' : 'Actions'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/70">
                  {filteredDonations.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-xs font-bold text-slate-400">
                        {lang === 'bn' ? 'কোনো অনুদানের লেনদেন পাওয়া যায়নি' : 'No donation transactions found'}
                      </td>
                    </tr>
                  ) : (
                    filteredDonations.map((dn) => {
                      const fundObj = fundCategories.find((f) => f.id === dn.fund_category);
                      const payObj = paymentMethods.find((p) => p.id === dn.payment_method);
                      return (
                        <tr
                          key={dn.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-700/30 transition-colors"
                        >
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                              {new Date(dn.donation_date || dn.created_at).toLocaleDateString(
                                lang === 'bn' ? 'bn-BD' : 'en-US',
                                { day: 'numeric', month: 'short', year: 'numeric' }
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              #{dn.receipt_no}
                            </div>
                          </td>

                          <td className="px-4 py-3">
                            <div className={`text-xs font-black truncate max-w-[180px] font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                              {dn.donor_name}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {dn.donor_phone || '—'}
                            </div>
                          </td>

                          <td className="px-4 py-3">
                            <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                              {fundObj ? (lang === 'bn' ? fundObj.nameBn : fundObj.nameEn) : dn.fund_category}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {payObj ? (lang === 'bn' ? payObj.nameBn : payObj.nameEn) : dn.payment_method}
                            </div>
                          </td>

                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <span className="text-sm font-black font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                              ৳{Number(dn.amount).toLocaleString()}
                            </span>
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {!isReadOnly && (
                                <button
                                  type="button"
                                  onClick={() => openEditDonationModal(dn)}
                                  className={`h-8 px-2.5 rounded-lg text-[11px] font-black flex items-center gap-1 transition-colors cursor-pointer ${
                                    isDark
                                      ? 'bg-slate-900 text-blue-400 hover:bg-slate-700'
                                      : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                                  }`}
                                  title={lang === 'bn' ? 'এডিট করুন' : 'Edit'}
                                >
                                  <Edit2 size={12} />
                                  <span>{lang === 'bn' ? 'এডিট' : 'Edit'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedDonationForReceipt(dn)}
                                className={`h-8 px-2.5 rounded-lg text-[11px] font-black flex items-center gap-1 transition-colors cursor-pointer ${
                                  isDark
                                    ? 'bg-slate-900 text-emerald-400 hover:bg-slate-700'
                                    : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                }`}
                                title={lang === 'bn' ? 'রসিদ প্রিন্ট' : 'Print Receipt'}
                              >
                                <Printer size={12} />
                                <span>{lang === 'bn' ? 'রসিদ' : 'Receipt'}</span>
                              </button>
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestDeleteDonation(dn)}
                                  className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                                    isDark
                                      ? 'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25'
                                      : 'bg-rose-50 text-rose-600 hover:bg-rose-100'
                                  }`}
                                  title={lang === 'bn' ? 'ডিলিট করুন' : 'Delete'}
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================== TAB 3: FUND REPORTS ===================== */}
      {activeTab === 'reports' && (
        <div
          className={`p-4 sm:p-6 rounded-[1.8rem] sm:rounded-[2.2rem] border shadow-bubble space-y-4 ${
            isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-100 dark:border-slate-700/70">
            <div>
              <h2 className={`text-sm sm:text-base font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                {lang === 'bn' ? 'খাতভিত্তিক অনুদান রিপোর্ট' : 'Fund-wise Donation Report'}
              </h2>
              <p className="text-[11px] font-bold text-slate-400 mt-0.5">
                {reportScope === 'selected_month'
                  ? formatMonthLabel(selectedMonth, lang)
                  : lang === 'bn'
                  ? 'সর্বমোট সংগৃহীত অনুদানের খাতভিত্তিক হিসাব'
                  : 'Lifetime breakdown by donation fund'}
              </p>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-3">
              <div
                className={`flex p-0.5 rounded-xl border ${
                  isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-100 border-slate-200/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setReportScope('all')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] sm:text-xs font-black transition-colors cursor-pointer ${
                    reportScope === 'all'
                      ? isDark
                        ? 'bg-slate-800 text-blue-400 shadow-sm'
                        : 'bg-white text-[#2563EB] shadow-sm'
                      : 'text-slate-400'
                  }`}
                >
                  {lang === 'bn' ? 'সর্বমোট' : 'All Time'}
                </button>
                <button
                  type="button"
                  onClick={() => setReportScope('selected_month')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] sm:text-xs font-black transition-colors cursor-pointer ${
                    reportScope === 'selected_month'
                      ? isDark
                        ? 'bg-slate-800 text-blue-400 shadow-sm'
                        : 'bg-white text-[#2563EB] shadow-sm'
                      : 'text-slate-400'
                  }`}
                >
                  {lang === 'bn' ? 'নির্বাচিত মাস' : 'Selected Month'}
                </button>
              </div>

              <div className="text-right shrink-0">
                <span className="text-[9px] font-black text-slate-400 uppercase block">
                  {lang === 'bn' ? 'মোট আদায়' : 'Total'}
                </span>
                <span className="text-sm sm:text-lg font-black font-mono tabular-nums text-[#2563EB] dark:text-blue-400">
                  ৳{(reportScope === 'selected_month' ? stats.selectedMonthAmount : stats.totalAmount).toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
            {fundCategories.map((fund) => {
              const totalsMap = reportScope === 'selected_month' ? stats.fundTotalsMonth : stats.fundTotalsAll;
              const grandTotal = reportScope === 'selected_month' ? stats.selectedMonthAmount : stats.totalAmount;
              const fundAmount = totalsMap[fund.id] || 0;
              const percentage = grandTotal > 0 ? Math.round((fundAmount / grandTotal) * 100) : 0;
              const count = donations.filter(
                (d) =>
                  d.fund_category === fund.id &&
                  (reportScope === 'all' || getDonationMonth(d) === selectedMonth)
              ).length;

              return (
                <div
                  key={fund.id}
                  className={`p-3.5 rounded-2xl border space-y-2 ${
                    isDark ? 'bg-slate-900/60 border-slate-700/80' : 'bg-slate-50/70 border-slate-200/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className={`text-xs font-black font-noto truncate ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                      {lang === 'bn' ? fund.nameBn : fund.nameEn}
                    </h4>
                    <span className="text-[11px] font-black font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {percentage}%
                    </span>
                  </div>

                  <div className="w-full bg-slate-200 dark:bg-slate-700 h-1.5 rounded-full overflow-hidden">
                    <div
                      className={`h-full ${fund.color} rounded-full transition-all duration-300`}
                      style={{ width: `${percentage}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] pt-0.5">
                    <span className="font-bold text-slate-400 tabular-nums">
                      {lang === 'bn' ? `${toBanglaDigits(String(count))} টি রসিদ` : `${count} receipts`}
                    </span>
                    <span className="font-black font-mono tabular-nums text-slate-900 dark:text-white text-xs sm:text-sm">
                      ৳{fundAmount.toLocaleString()}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================== ULTRA-MINIMAL COLLECT / EDIT DONATION MODAL ===================== */}
      {showCollectModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xl z-[999] flex items-center justify-center p-4 sm:p-6">
          <div
            className={`w-full max-w-sm rounded-[2.5rem] shadow-2xl border overflow-hidden animate-in zoom-in-95 ${
              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'
            }`}
          >
            <div className="p-6 sm:p-8 space-y-5 overflow-y-auto max-h-[85vh]">
              {/* Header */}
              <div className="flex items-center justify-between">
                <h3 className={`text-xl font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                  {editingDonation
                    ? lang === 'bn'
                      ? 'দান এডিট করুন'
                      : 'Edit Donation'
                    : lang === 'bn'
                    ? 'দান সংগ্রহ করুন'
                    : 'Collect Donation'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setShowCollectModal(false);
                    setEditingDonation(null);
                    setModalError('');
                  }}
                  className={`w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                    isDark ? 'bg-slate-800 text-slate-400 hover:text-slate-200' : 'bg-slate-50 text-slate-400 hover:text-slate-600'
                  }`}
                >
                  <X size={20} />
                </button>
              </div>

              {/* Donor Summary Card (Registered Donor or Edit Mode) */}
              {!isWalkInMode ? (
                <div
                  className={`p-5 rounded-3xl border text-center ${
                    isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'
                  }`}
                >
                  <p className="text-[10px] font-black text-slate-400 uppercase mb-1">
                    {lang === 'bn' ? 'দাতার নাম' : 'Donor Name'}
                  </p>
                  <h4 className={`text-xl font-black font-noto truncate ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                    {donorName}
                  </h4>
                  <div className="grid grid-cols-3 gap-2 mt-4">
                    <div
                      className={`p-2.5 rounded-2xl border shadow-sm ${
                        isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'
                      }`}
                    >
                      <p className="text-[9px] font-black text-slate-400 uppercase">
                        {lang === 'bn' ? 'নির্ধারিত' : 'Pledge'}
                      </p>
                      <p className={`font-black text-sm tabular-nums ${isDark ? 'text-blue-400' : 'text-blue-600'}`}>
                        ৳{modalDonorSummary.pledge}
                      </p>
                    </div>
                    <div
                      className={`p-2.5 rounded-2xl border shadow-sm ${
                        isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'
                      }`}
                    >
                      <p className="text-[9px] font-black text-slate-400 uppercase">
                        {lang === 'bn' ? 'পরিশোধিত' : 'Paid'}
                      </p>
                      <p className={`font-black text-sm tabular-nums ${isDark ? 'text-emerald-400' : 'text-green-600'}`}>
                        ৳{modalDonorSummary.paidInMonth}
                      </p>
                    </div>
                    <div
                      className={`p-2.5 rounded-2xl border shadow-sm ${
                        isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'
                      }`}
                    >
                      <p className="text-[9px] font-black text-slate-400 uppercase">
                        {lang === 'bn' ? 'বকেয়া' : 'Due'}
                      </p>
                      <p className={`font-black text-sm tabular-nums ${isDark ? 'text-red-400' : 'text-red-600'}`}>
                        ৳{modalDonorSummary.dueInMonth}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                /* Walk-in Donor Name Input + 1-Click Anonymous Chip */
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                      {lang === 'bn' ? 'দাতার নাম' : 'Donor Name'}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDonorId(null);
                        setDonorName('বেনামী দাতা');
                        setDonorPhone('');
                        setDonorAddress('');
                        setShowDonorSuggestions(false);
                        setModalError('');
                      }}
                      className={`px-2.5 py-0.5 rounded-lg text-[10px] font-black transition-colors cursor-pointer ${
                        isDark
                          ? 'bg-blue-500/20 text-blue-300 hover:bg-blue-500/30'
                          : 'bg-blue-50 text-[#2563EB] hover:bg-blue-100'
                      }`}
                    >
                      {lang === 'bn' ? 'বেনামী দাতা' : 'Anonymous'}
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      value={donorName}
                      onChange={(e) => {
                        setDonorName(e.target.value);
                        setSelectedDonorId(null);
                        setShowDonorSuggestions(true);
                        setModalError('');
                      }}
                      onFocus={() => setShowDonorSuggestions(true)}
                      placeholder={lang === 'bn' ? 'দাতার নাম লিখুন...' : 'Enter donor name...'}
                      className={`w-full h-12 rounded-2xl px-4 font-bold text-sm outline-none border-2 border-transparent transition-all ${
                        isDark
                          ? 'bg-slate-800 text-slate-100 focus:border-blue-500/30'
                          : 'bg-slate-50 text-[#1E293B] focus:border-[#2563EB]/20'
                      }`}
                    />
                    {showDonorSuggestions && filteredDonorSuggestions.length > 0 && (
                      <div
                        className={`absolute left-0 right-0 top-13 z-30 rounded-2xl border shadow-xl max-h-40 overflow-y-auto divide-y ${
                          isDark
                            ? 'bg-slate-800 border-slate-700 divide-slate-700'
                            : 'bg-white border-slate-200 divide-slate-100'
                        }`}
                      >
                        {filteredDonorSuggestions.map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => {
                              setSelectedDonorId(d.id);
                              setDonorName(d.name);
                              setDonorPhone(d.phone || '');
                              setDonorAddress(d.address || '');
                              setIsMonthlyDonor(d.donor_type === 'monthly');
                              if (d.monthly_pledge_amount && !amount) {
                                setAmount(String(d.monthly_pledge_amount));
                              }
                              setShowDonorSuggestions(false);
                              setModalError('');
                            }}
                            className="w-full px-3.5 py-2.5 text-left hover:bg-blue-50 dark:hover:bg-slate-700/70 flex items-center justify-between gap-2 text-xs cursor-pointer"
                          >
                            <span className="font-bold text-slate-900 dark:text-white truncate">{d.name}</span>
                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                              {d.phone || ''}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 3 Minimal Form Controls: Month, Fund Category, Amount */}
              <div className="space-y-4">
                {/* 1. Month Selector */}
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">
                    {lang === 'bn' ? 'মাস' : 'Month'}
                  </label>
                  <input
                    type="month"
                    value={donationMonth}
                    onChange={(e) => handleModalMonthChange(e.target.value)}
                    className={`w-full h-12 rounded-2xl px-4 font-bold text-sm outline-none border-2 border-transparent transition-all ${
                      isDark
                        ? 'bg-slate-800 text-slate-100 focus:border-blue-500/30'
                        : 'bg-slate-50 text-[#1E293B] focus:border-[#2563EB]/20'
                    }`}
                  />
                </div>

                {/* 2. Fund Category */}
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">
                    {lang === 'bn' ? 'অনুদানের খাত' : 'Fund Category'}
                  </label>
                  <select
                    value={fundCategory}
                    onChange={(e) => setFundCategory(e.target.value)}
                    className={`w-full h-12 rounded-2xl px-4 font-bold text-sm outline-none border-2 border-transparent transition-all ${
                      isDark
                        ? 'bg-slate-800 text-slate-100 focus:border-blue-500/30'
                        : 'bg-slate-50 text-[#1E293B] focus:border-[#2563EB]/20'
                    }`}
                  >
                    {fundCategories.map((f) => (
                      <option key={f.id} value={f.id}>
                        {lang === 'bn' ? f.nameBn : f.nameEn}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 3. Amount Input */}
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">
                    {lang === 'bn' ? 'জমা টাকার পরিমাণ' : 'Donation Amount'}
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      inputMode="decimal"
                      className={`w-full h-14 rounded-2xl px-12 font-black text-lg tabular-nums outline-none border-2 border-transparent transition-all ${
                        isDark
                          ? 'bg-slate-800 text-slate-100 focus:border-blue-500/20'
                          : 'bg-slate-50 text-[#1E293B] focus:border-[#2563EB]/20'
                      }`}
                      placeholder="0.00"
                      value={amount}
                      onChange={(e) => {
                        setModalError('');
                        setAmount(normalizeAmountInput(e.target.value));
                      }}
                    />
                    <DollarSign
                      className={`absolute left-4 top-4 ${isDark ? 'text-blue-400' : 'text-[#2563EB]'}`}
                      size={20}
                    />
                  </div>
                </div>

                {/* Inline Error Message */}
                {modalError && (
                  <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-500 text-xs font-bold text-center">
                    {modalError}
                  </div>
                )}

                {/* Single Primary Confirm Button */}
                <button
                  type="button"
                  onClick={() => handleSaveDonation(false)}
                  disabled={saving || amount.trim() === ''}
                  className="w-full py-4 bg-[#2563EB] hover:bg-blue-700 text-white font-black rounded-full shadow-premium flex items-center justify-center gap-3 active:scale-95 transition-all text-base cursor-pointer disabled:opacity-60"
                >
                  {saving ? (
                    <Loader2 className="animate-spin" size={20} />
                  ) : (
                    <>
                      <CheckCircle2 size={20} />
                      <span>
                        {editingDonation
                          ? lang === 'bn'
                            ? 'আপডেট নিশ্চিত করুন'
                            : 'Confirm Update'
                          : lang === 'bn'
                          ? 'পেমেন্ট নিশ্চিত করুন'
                          : 'Confirm Payment'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MONEY RECEIPT MODAL ===================== */}
      {selectedDonationForReceipt && (
        <DonationReceiptModal
          donation={selectedDonationForReceipt}
          madrasah={madrasah}
          lang={lang}
          initialPrintType={isReceiptPrintMode ? 'pos' : 'a4'}
          onClose={() => setSelectedDonationForReceipt(null)}
        />
      )}

      {/* ===================== DONOR PROFILE MODAL ===================== */}
      {selectedDonorForProfile && (
        <DonorProfileModal
          donor={selectedDonorForProfile}
          donations={donations}
          madrasah={madrasah}
          lang={lang}
          onClose={() => setSelectedDonorForProfile(null)}
          onNewDonation={(d) => {
            setSelectedDonorForProfile(null);
            openCollectModalForDonor(d);
          }}
          onViewReceipt={(d) => setSelectedDonationForReceipt(d)}
          onEditDonor={(d) => handleOpenEditDonorModal(d)}
          onDeleteDonor={(d) => handleRequestDeleteDonor(d)}
          onSaveMultiDonations={handleSaveMultiDonations}
        />
      )}

      {/* ===================== ADD / EDIT DONOR MODAL ===================== */}
      {showNewDonorModal && (
        <div className="fixed inset-0 z-[9996] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div
            className={`w-full max-w-lg rounded-2xl border shadow-2xl p-5 sm:p-6 space-y-5 my-auto ${
              isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="flex items-center justify-between border-b pb-3.5 border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-black font-noto">
                {editingDonor
                  ? lang === 'bn'
                    ? 'দাতার তথ্য সংশোধন করুন'
                    : 'Edit Donor Profile'
                  : lang === 'bn'
                  ? 'নতুন দাতা যুক্ত করুন'
                  : 'Add New Donor'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowNewDonorModal(false);
                  setEditingDonor(null);
                }}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold mb-1 text-slate-700 dark:text-slate-300">
                  {lang === 'bn' ? 'দাতার নাম *' : 'Donor Name *'}
                </label>
                <input
                  type="text"
                  value={newDonorName}
                  onChange={(e) => setNewDonorName(e.target.value)}
                  placeholder={lang === 'bn' ? 'দাতার পূর্ণ নাম' : 'Full name'}
                  className={`w-full h-10 px-3 rounded-xl border outline-none font-bold ${
                    isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1 text-slate-700 dark:text-slate-300">
                    {lang === 'bn' ? 'মোবাইল নম্বর' : 'Mobile Number'}
                  </label>
                  <input
                    type="tel"
                    value={newDonorPhone}
                    onChange={(e) => setNewDonorPhone(normalizePhoneInput(e.target.value))}
                    placeholder="017XXXXXXXX"
                    className={`w-full h-10 px-3 rounded-xl border outline-none font-mono font-bold ${
                      isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1 text-slate-700 dark:text-slate-300">
                    {lang === 'bn' ? 'ইমেইল (ঐচ্ছিক)' : 'Email (Optional)'}
                  </label>
                  <input
                    type="email"
                    value={newDonorEmail}
                    onChange={(e) => setNewDonorEmail(e.target.value)}
                    placeholder="donor@example.com"
                    className={`w-full h-10 px-3 rounded-xl border outline-none font-semibold ${
                      isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold mb-1 text-slate-700 dark:text-slate-300">
                  {lang === 'bn' ? 'ঠিকানা / এলাকা' : 'Address'}
                </label>
                <input
                  type="text"
                  value={newDonorAddress}
                  onChange={(e) => setNewDonorAddress(e.target.value)}
                  placeholder={lang === 'bn' ? 'ঠিকানা' : 'Address'}
                  className={`w-full h-10 px-3 rounded-xl border outline-none font-semibold ${
                    isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1 text-slate-700 dark:text-slate-300">
                    {lang === 'bn' ? 'দাতার ধরণ' : 'Donor Type'}
                  </label>
                  <select
                    value={newDonorType}
                    onChange={(e) => setNewDonorType(e.target.value as any)}
                    className={`w-full h-10 px-3 rounded-xl border outline-none font-bold ${
                      isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  >
                    <option value="monthly">{lang === 'bn' ? 'মাসিক নিয়মিত দাতা' : 'Monthly Donor'}</option>
                    <option value="general">{lang === 'bn' ? 'সাধারণ দাতা' : 'General Donor'}</option>
                    <option value="permanent">{lang === 'bn' ? 'স্থায়ী / আজীবন সদস্য' : 'Permanent Member'}</option>
                    <option value="corporate">{lang === 'bn' ? 'প্রাতিষ্ঠানিক দাতা' : 'Corporate Donor'}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1 text-slate-700 dark:text-slate-300">
                    {lang === 'bn' ? 'মাসিক নির্ধারিত টাকা (৳)' : 'Monthly Pledge (৳)'}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={newDonorPledge}
                    onChange={(e) => setNewDonorPledge(normalizeAmountInput(e.target.value))}
                    placeholder={lang === 'bn' ? 'যেমন: ৫০০' : 'e.g. 500'}
                    className={`w-full h-10 px-3 rounded-xl border outline-none font-mono font-black ${
                      isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold mb-1 text-slate-700 dark:text-slate-300">
                  {lang === 'bn' ? 'মন্তব্য (ঐচ্ছিক)' : 'Notes (Optional)'}
                </label>
                <input
                  type="text"
                  value={newDonorNotes}
                  onChange={(e) => setNewDonorNotes(e.target.value)}
                  placeholder={lang === 'bn' ? 'অতিরিক্ত তথ্য...' : 'Additional notes...'}
                  className={`w-full h-10 px-3 rounded-xl border outline-none font-medium ${
                    isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3.5 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setShowNewDonorModal(false);
                  setEditingDonor(null);
                }}
                disabled={savingDonor}
                className={`h-10 px-4 rounded-xl border text-xs font-bold cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleSaveDonor}
                disabled={savingDonor}
                className="h-10 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {savingDonor && <Loader2 size={14} className="animate-spin" />}
                <span>
                  {editingDonor
                    ? lang === 'bn'
                      ? 'আপডেট করুন'
                      : 'Update'
                    : lang === 'bn'
                    ? 'সংরক্ষণ করুন'
                    : 'Save'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== DELETE CONFIRMATION MODAL ===================== */}
      {confirmDelete && (
        <div className="fixed inset-0 z-[9998] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className={`w-full max-w-md rounded-2xl border shadow-2xl p-5 space-y-4 ${
              isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 size={18} />
              </div>
              <div>
                <h3 className="text-sm font-black font-noto">
                  {confirmDelete.kind === 'donation'
                    ? lang === 'bn'
                      ? 'অনুদান রসিদ ডিলিট করবেন?'
                      : 'Delete Donation Receipt?'
                    : lang === 'bn'
                    ? 'দাতার তথ্য ডিলিট করবেন?'
                    : 'Delete Donor Profile?'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {confirmDelete.kind === 'donation'
                    ? lang === 'bn'
                      ? `রসিদ #${confirmDelete.item.receipt_no} (${confirmDelete.item.donor_name} - ৳${confirmDelete.item.amount}) অনুদান তালিকা ও অ্যাকাউন্টিং লেজার উভয় জায়গা থেকে মুছে যাবে।`
                      : `Receipt #${confirmDelete.item.receipt_no} (${confirmDelete.item.donor_name} - ৳${confirmDelete.item.amount}) will be deleted from both donations and ledger.`
                    : lang === 'bn'
                    ? `দাতা "${confirmDelete.item.name}" এর প্রোফাইল তালিকা থেকে মুছে যাবে।`
                    : `Donor "${confirmDelete.item.name}" will be removed from the donor list.`}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                disabled={deleting}
                className={`h-9 px-4 rounded-xl border text-xs font-bold cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={executeConfirmedDelete}
                disabled={deleting}
                className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {deleting && <Loader2 size={13} className="animate-spin" />}
                <span>{lang === 'bn' ? 'হ্যাঁ, মুছে ফেলুন' : 'Yes, Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Donations;
