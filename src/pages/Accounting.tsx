
import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from 'supabase';
import { Institution, LedgerEntry, Language, UserRole, Class, Profile, AcademicYear } from 'types';
import { Calculator, Plus, ArrowUpCircle, ArrowDownCircle, Loader2, Save, X, DollarSign, Tag, FileText, RefreshCw, Bell, Heart, Users, BarChart3, AlertCircle, Trash2, Filter, ChevronDown, Check, Database, CheckCircle2, Clock, Calendar, Settings, Edit2, Download, Hash, ClipboardCheck, MessageCircle, Wallet } from 'lucide-react';
import SmartFeeAnalytics from 'components/SmartFeeAnalytics';
import { SchoolFeeEngine, clearGlobalSchoolFeeCache } from 'components/finance/SchoolFeeEngine';
import { QawmiFeeEngine, clearGlobalQawmiFeeCache } from 'components/finance/QawmiFeeEngine';
import StudentAccountingDetail from 'components/finance/StudentAccountingDetail';
import { motion, AnimatePresence } from 'motion/react';
import { sortMadrasahClasses } from 'pages/Classes';
import { getTodayDateString } from '../utils/calendarUtils';
import { useOfflineStatus } from 'hooks/useOffline';
import { CacheService } from 'services/cacheService';
import { requestManager, CACHE_TTLS } from 'services/RequestManager';
import { SmartDatePicker } from 'components/common/SmartDatePicker';
import Donations from 'pages/Donations';
import { TeacherPayrollManager } from 'components/finance/TeacherPayrollManager';
import { extractVoucherNo, stripVoucherTag, appendVoucherTag } from '../utils/voucherHelper';
import { generateVoucherPDF_Universal, generateDailyClosingPDF_Universal } from '../utils/pdfGenerator';
import { DailyClosingSummaryData } from '../components/pdf/DailyClosingTemplate';
import { CoachingCourseFeePanel } from 'components/finance/CoachingCourseFeePanel';
import { isCoachingInstitution } from '../utils/coachingHelper';

type AccountingTab = 'overview' | 'ledger' | 'automation' | 'fees' | 'coaching_courses' | 'donations' | 'payroll' | 'sms' | 'summary' | 'structures' | 'add-ledger';

interface LedgerCategoryItem {
  name: string;
  defaultAmount?: number;
}

interface CustomLedgerCategories {
  income: LedgerCategoryItem[];
  expense: LedgerCategoryItem[];
  hiddenDefaults: {
    income: string[];
    expense: string[];
  };
}

interface DraftEntryValue {
  amount: string;
  note: string;
}

const normalizeCategoryItems = (rawList: any): LedgerCategoryItem[] => {
  if (!Array.isArray(rawList)) return [];
  const map = new Map<string, LedgerCategoryItem>();
  rawList.forEach((item: any) => {
    if (typeof item === 'string') {
      const name = item.trim();
      if (name && !map.has(name.toLowerCase())) {
        map.set(name.toLowerCase(), { name });
      }
    } else if (item && typeof item === 'object' && typeof item.name === 'string') {
      const name = item.name.trim();
      if (name) {
        const amt = Number(item.defaultAmount);
        map.set(name.toLowerCase(), {
          name,
          ...(amt > 0 && !isNaN(amt) ? { defaultAmount: amt } : {})
        });
      }
    }
  });
  return Array.from(map.values());
};

const MADRASAH_INCOME_CATEGORIES = [
  'ফরম ও সিলেবাস বিক্রি',
  'কিতাব ও ডায়েরি বিক্রি',
  'বোর্ডিং / খানা বাবদ আয়',
  'দোকান / ওয়াকফ ভাড়া',
  'মাহফিল ও জলসা আদায়',
  'এককালীন সদকা / অনুদান',
  'মৌসুমী / চামড়া আদায়',
  'বিবিধ আয়'
];

const MADRASAH_EXPENSE_CATEGORIES = [
  'বোর্ডিং ও কাঁচাবাজার খরচ',
  'রান্না ও জ্বালানি খরচ',
  'উস্তাদ ও স্টাফ বেতন',
  'বিদ্যুৎ ও পানি বিল',
  'মাদরাসা মেরামত ও রক্ষণাবেক্ষণ',
  'ছাপা ও স্টেশনারি খরচ',
  'মেহমানদারি ও আপ্যায়ন',
  'মাহফিল ও অনুষ্ঠান খরচ',
  'যাতায়াত ও পরিবহন',
  'অন্যান্য খরচ'
];

const SCHOOL_INCOME_CATEGORIES = [
  'ফরম ও প্রসপেক্টাস বিক্রি',
  'বই, খাতা ও ডায়েরি বিক্রি',
  'আইডি কার্ড ও ইউনিফর্ম বিক্রি',
  'পরিবহন / স্কুল ভ্যান ফি',
  'ক্যান্টিন / দোকান ভাড়া',
  'অনুষ্ঠান ও শিক্ষা সফর',
  'বিবিধ আয়'
];

const SCHOOL_EXPENSE_CATEGORIES = [
  'শিক্ষক ও স্টাফ বেতন',
  'অফিস ও স্টেশনারি খরচ',
  'ভবন / ক্যাম্পাস ভাড়া',
  'বিদ্যুৎ ও ইন্টারনেট বিল',
  'প্রশ্নপত্র ও ছাপা খরচ',
  'স্কুল ভ্যান ও পরিবহন খরচ',
  'খেলাধুলা ও বার্ষিক অনুষ্ঠান',
  'কম্পিউটার ও আসবাবপত্র মেরামত',
  'বিজ্ঞাপন ও মার্কেটিং',
  'অতিথি আপ্যায়ন',
  'অন্যান্য খরচ'
];

const normalizeLedgerAmount = (val: string): string => {
  const bnToEn: Record<string, string> = {
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9'
  };
  const converted = val.replace(/[০-৯]/g, (d) => bnToEn[d] ?? d);
  const cleaned = converted.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length > 2) return `${parts[0]}.${parts.slice(1).join('')}`;
  return cleaned;
};

const parseInstitutionConfig = (rawConfig: any): Record<string, any> => {
  if (!rawConfig) return {};
  if (typeof rawConfig === 'string') {
    try { return JSON.parse(rawConfig) || {}; } catch { return {}; }
  }
  return typeof rawConfig === 'object' ? rawConfig : {};
};

const sanitizeLedgerEntries = (rows: any): LedgerEntry[] => {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object' && item.id))
    .map((item) => {
      const numericAmount = Number(item.amount ?? 0);
      return {
        ...(item as LedgerEntry),
        type: item.type === 'expense' ? 'expense' : 'income',
        amount: Number.isFinite(numericAmount) ? numericAmount : 0,
        category: typeof item.category === 'string' ? item.category : '',
        description: typeof item.description === 'string' ? item.description : '',
        transaction_date: typeof item.transaction_date === 'string' ? item.transaction_date : '',
      };
    });
};

interface AccountingProps {
  lang: Language;
  madrasah: Institution | null;
  onBack: () => void;
  role: UserRole;
  profile?: Profile | null;
  activeYear?: AcademicYear | null;
  triggerRefresh?: () => void;
  initialTab?: AccountingTab;
  archivedReadOnly?: boolean;
  isViewingArchivedYear?: boolean;
}

const Accounting: React.FC<AccountingProps> = ({ lang, madrasah, onBack, role, profile, activeYear, triggerRefresh, initialTab, archivedReadOnly = false, isViewingArchivedYear = false }) => {
  const isTeacher = role === 'teacher';
  const teacherAccountingReadOnly =
    isTeacher &&
    !profile?.permissions?.can_manage_accounting &&
    (Boolean(profile?.permissions?.can_view_accounting_only) || Boolean(profile?.permissions?.can_view_reports));
  const isAccountingReadOnly = teacherAccountingReadOnly || Boolean(archivedReadOnly);
  const canViewReports =
    !isTeacher ||
    Boolean(profile?.permissions?.can_view_reports) ||
    Boolean(profile?.permissions?.can_view_accounting_only);
  const isMadrasah = !madrasah?.institution_type || madrasah.institution_type === 'madrasah';
  const isCoaching = isCoachingInstitution(madrasah);
  const accountingModuleEnabled = parseInstitutionConfig(madrasah?.config_json)?.modules?.accounting !== false;
  const showDonationsTab =
    isMadrasah &&
    (role === 'super_admin' ||
      (accountingModuleEnabled &&
        (role === 'madrasah_admin' || role === 'accountant' || role === 'manager' || !isTeacher || !!profile?.permissions?.accounting || !!profile?.permissions?.can_manage_accounting || !!profile?.permissions?.can_view_accounting_only)));

  const [activeTab, setActiveTab] = useState<AccountingTab>(() => {
    const openDonationsFlag = localStorage.getItem('open_donations_tab') === 'true';
    if (openDonationsFlag) {
      localStorage.removeItem('open_donations_tab');
      if (showDonationsTab) return 'donations';
    }
    if (initialTab) {
      if (initialTab === 'summary' && !canViewReports) return 'fees';
      if (initialTab === 'donations' && !showDonationsTab) return 'fees';
      return initialTab;
    }
    return 'fees';
  });
  const [transactionDate, setTransactionDate] = useState(getTodayDateString());
  const [activeFeeTab, setActiveFeeTab] = useState<'settings' | 'reminders' | 'stats'>('settings');

  const [selectedStudentForDetail, setSelectedStudentForDetail] = useState<any>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [selectedLedgerIds, setSelectedLedgerIds] = useState<string[]>([]);
  const [deleteConfirm, setDeleteConfirm] = useState<{show: boolean, ids: string[]}>({show: false, ids: []});
  const [syncModal, setSyncModal] = useState<{
    show: boolean;
    step: 'confirm' | 'loading' | 'success' | 'error';
    message?: string;
    deletedCount?: number;
  }>({ show: false, step: 'confirm' });
  const [historyTab, setHistoryTab] = useState<'student_history' | 'income_expense'>(() => (localStorage.getItem('accounting_historyTab') as any) || 'student_history');
  const [selectedHistoryClass, setSelectedHistoryClass] = useState<string>(() => localStorage.getItem('accounting_selectedHistoryClass') || 'all');
  const [showClassFilterMenu, setShowClassFilterMenu] = useState(false);
  const [selectedHistoryMonth, setSelectedHistoryMonth] = useState<string>(() => localStorage.getItem('accounting_selectedHistoryMonth') || 'all');
  const [showMonthFilterMenu, setShowMonthFilterMenu] = useState(false);
  const [historyFilterType, setHistoryFilterType] = useState<'month' | 'daily'>('month');
  const [selectedHistoryDate, setSelectedHistoryDate] = useState<string>(getTodayDateString());
  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'income' | 'expense'>('all');
  const isDark = madrasah?.theme === 'dark';
  const isOnline = useOfflineStatus();
  const feeEngine = madrasah?.config_json?.fee_engine || 'school';
  const canDeleteAccounting = !isAccountingReadOnly && (madrasah?.config_json as any)?.features?.delete_accounting === true;

  const [type, setType] = useState<'income' | 'expense'>('income');
  const [customCategories, setCustomCategories] = useState<CustomLedgerCategories>({
    income: [],
    expense: [],
    hiddenDefaults: { income: [], expense: [] }
  });
  const [showCategorySettingsModal, setShowCategorySettingsModal] = useState(false);
  const [settingsCatType, setSettingsCatType] = useState<'income' | 'expense'>('income');
  const [editingCategoryName, setEditingCategoryName] = useState<string | null>(null);
  const [newCatName, setNewCatName] = useState('');
  const [newCatDefaultAmount, setNewCatDefaultAmount] = useState('');
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [draftEntries, setDraftEntries] = useState<Record<string, DraftEntryValue>>({});
  const [voucherNo, setVoucherNo] = useState('');
  const [downloadingVoucherId, setDownloadingVoucherId] = useState<string | null>(null);
  const [showDailyClosingModal, setShowDailyClosingModal] = useState(false);
  const [dailyClosingDate, setDailyClosingDate] = useState<string>(() => getTodayDateString());
  const [isDownloadingClosingPdf, setIsDownloadingClosingPdf] = useState(false);
  const [toast, setToast] = useState<{ show: boolean; message: string; type: 'success' | 'error' }>({
    show: false,
    message: '',
    type: 'success'
  });

  const showToast = (message: string, toastType: 'success' | 'error' = 'success') => {
    setToast({ show: true, message, type: toastType });
  };

  const dailyClosingData = useMemo<DailyClosingSummaryData>(() => {
    const roundMoney = (val: number) => Math.round((Number(val) || 0) * 100) / 100;
    const targetDate = String(dailyClosingDate || getTodayDateString()).slice(0, 10);

    let studentFees = 0;
    let studentFeeCount = 0;
    let donations = 0;
    let donationCount = 0;
    let otherIncome = 0;
    let otherIncomeCount = 0;
    let totalIncome = 0;
    let incomeCount = 0;
    let totalExpense = 0;
    let expenseCount = 0;

    const incomeCatMap = new Map<string, { category: string; amount: number; count: number }>();
    const expenseCatMap = new Map<string, { category: string; amount: number; count: number }>();

    ledger.forEach((entry) => {
      const entryDate = String(entry.transaction_date || '').slice(0, 10);
      if (entryDate !== targetDate) return;

      const amount = Number(entry.amount) || 0;
      const rawDesc = String(entry.description || '');
      const cleanCat = stripVoucherTag(String(entry.category || '')).trim();
      const catLower = cleanCat.toLowerCase();

      if (entry.type === 'income') {
        totalIncome = roundMoney(totalIncome + amount);
        incomeCount += 1;

        const isDonation =
          catLower === 'donation' ||
          catLower === 'donations' ||
          /\[DONATION:[^\]]+\]/i.test(rawDesc);

        const isStudentFee =
          !isDonation &&
          (cleanCat === 'Student Fee' ||
            cleanCat.includes('Fee') ||
            cleanCat.includes('ফি') ||
            cleanCat.includes('ভর্তি') ||
            cleanCat.includes('Admission') ||
            rawDesc.includes('FEE_ID:') ||
            (rawDesc.includes('(') && rawDesc.includes('|') && rawDesc.includes(')')));

        if (isStudentFee) {
          studentFees = roundMoney(studentFees + amount);
          studentFeeCount += 1;
        } else if (isDonation) {
          donations = roundMoney(donations + amount);
          donationCount += 1;
        } else {
          otherIncome = roundMoney(otherIncome + amount);
          otherIncomeCount += 1;
        }

        let displayCat = cleanCat;
        if (isDonation && (!displayCat || catLower === 'donation' || catLower === 'donations')) {
          displayCat = lang === 'bn' ? 'দান ও সাদাকা' : 'Donations';
        } else if (isStudentFee && (!displayCat || displayCat === 'Student Fee')) {
          displayCat = lang === 'bn' ? 'শিক্ষার্থী ফি / বেতন আদায়' : 'Student Fees';
        } else if (!displayCat) {
          displayCat = lang === 'bn' ? 'অন্যান্য আয়' : 'Other Income';
        }

        const key = displayCat.toLowerCase();
        const prev = incomeCatMap.get(key);
        if (prev) {
          prev.amount = roundMoney(prev.amount + amount);
          prev.count += 1;
        } else {
          incomeCatMap.set(key, { category: displayCat, amount: roundMoney(amount), count: 1 });
        }
      } else {
        totalExpense = roundMoney(totalExpense + amount);
        expenseCount += 1;

        const displayCat = cleanCat || (lang === 'bn' ? 'অন্যান্য ব্যয়' : 'Other Expense');
        const key = displayCat.toLowerCase();
        const prev = expenseCatMap.get(key);
        if (prev) {
          prev.amount = roundMoney(prev.amount + amount);
          prev.count += 1;
        } else {
          expenseCatMap.set(key, { category: displayCat, amount: roundMoney(amount), count: 1 });
        }
      }
    });

    const incomeCategories = Array.from(incomeCatMap.values()).sort((a, b) => b.amount - a.amount);
    const expenseCategories = Array.from(expenseCatMap.values()).sort((a, b) => b.amount - a.amount);
    const netCash = roundMoney(totalIncome - totalExpense);

    return {
      date: targetDate,
      studentFees,
      studentFeeCount,
      donations,
      donationCount,
      otherIncome,
      otherIncomeCount,
      totalIncome,
      incomeCount,
      totalExpense,
      expenseCount,
      netCash,
      totalTransactions: incomeCount + expenseCount,
      incomeCategories,
      expenseCategories,
      academicYearName: activeYear?.year_name || undefined,
    };
  }, [ledger, dailyClosingDate, lang, activeYear?.year_name]);

  const formatClosingMoney = (val: number) => {
    const safe = Number(val) || 0;
    const isNeg = safe < 0;
    const abs = Math.abs(Math.round(safe * 100) / 100);
    const hasDec = Math.abs(abs - Math.round(abs)) > 0.001;
    const formatted = abs.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-IN', {
      minimumFractionDigits: hasDec ? 2 : 0,
      maximumFractionDigits: 2,
    });
    return `${isNeg ? '-' : ''}৳${formatted}`;
  };

  const dailyClosingWhatsappUrl = useMemo(() => {
    const instName = madrasah?.name || (lang === 'bn' ? 'প্রতিষ্ঠান' : 'Institution');
    const d = dailyClosingData;
    const formattedDateText = (() => {
      const parts = String(d.date || '').split('-');
      if (parts.length !== 3) return d.date;
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    })();

    const lines =
      lang === 'bn'
        ? [
            `*${instName}*`,
            `দৈনিক ক্যাশ-ক্লোজিং রিপোর্ট`,
            `তারিখ: ${formattedDateText}`,
            `------------------------`,
            `শিক্ষার্থী ফি / বেতন আদায়: ${formatClosingMoney(d.studentFees)}`,
            `দান ও সাদাকা: ${formatClosingMoney(d.donations)}`,
            `অন্যান্য আয়: ${formatClosingMoney(d.otherIncome)}`,
            `------------------------`,
            `*মোট আয়:* ${formatClosingMoney(d.totalIncome)}`,
            `*মোট ব্যয়:* ${formatClosingMoney(d.totalExpense)}`,
            `*দিনের শেষে হাতে নগদ:* ${formatClosingMoney(d.netCash)}`,
            `মোট লেনদেন: ${d.totalTransactions.toLocaleString('bn-BD')} টি`,
          ]
        : [
            `*${instName}*`,
            `Daily Cash-Closing Report`,
            `Date: ${formattedDateText}`,
            `------------------------`,
            `Student Fees: ${formatClosingMoney(d.studentFees)}`,
            `Donations: ${formatClosingMoney(d.donations)}`,
            `Other Income: ${formatClosingMoney(d.otherIncome)}`,
            `------------------------`,
            `*Total Income:* ${formatClosingMoney(d.totalIncome)}`,
            `*Total Expense:* ${formatClosingMoney(d.totalExpense)}`,
            `*Net Cash in Hand:* ${formatClosingMoney(d.netCash)}`,
            `Total Transactions: ${d.totalTransactions}`,
          ];

    return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
  }, [madrasah?.name, dailyClosingData, lang]);

  const handleDownloadDailyClosingPdf = async () => {
    if (!madrasah) return;
    setIsDownloadingClosingPdf(true);
    try {
      await generateDailyClosingPDF_Universal(madrasah, dailyClosingData, lang);
      showToast(
        lang === 'bn' ? 'দৈনিক ক্যাশ-ক্লোজিং PDF ডাউনলোড সম্পন্ন হয়েছে' : 'Daily Cash-Closing PDF downloaded',
        'success'
      );
    } catch (err) {
      console.error('Daily closing PDF error:', err);
      showToast(
        lang === 'bn' ? 'PDF তৈরি করতে সমস্যা হয়েছে, আবার চেষ্টা করুন' : 'Failed to generate PDF, please try again',
        'error'
      );
    } finally {
      setIsDownloadingClosingPdf(false);
    }
  };

  useEffect(() => {
    if (!toast.show) return;
    const timer = setTimeout(() => {
      setToast(prev => ({ ...prev, show: false }));
    }, 3200);
    return () => clearTimeout(timer);
  }, [toast.show, toast.message]);

  const defaultIncomeCategories = useMemo(
    () => (isMadrasah ? MADRASAH_INCOME_CATEGORIES : SCHOOL_INCOME_CATEGORIES),
    [isMadrasah]
  );

  const defaultExpenseCategories = useMemo(
    () => (isMadrasah ? MADRASAH_EXPENSE_CATEGORIES : SCHOOL_EXPENSE_CATEGORIES),
    [isMadrasah]
  );

  useEffect(() => {
    if (!madrasah?.id) return;
    const config = parseInstitutionConfig(madrasah.config_json);
    const configCustom = config?.custom_ledger_categories || {};
    let localCustom: any = {};
    try {
      const stored = localStorage.getItem(`ledger_custom_cats_${madrasah.id}`);
      if (stored) localCustom = JSON.parse(stored) || {};
    } catch {
      localCustom = {};
    }

    const mergeList = (a: any, b: any): LedgerCategoryItem[] => {
      const map = new Map<string, LedgerCategoryItem>();
      [...normalizeCategoryItems(a), ...normalizeCategoryItems(b)].forEach(item => {
        const key = item.name.toLowerCase();
        const prev = map.get(key);
        map.set(key, {
          name: item.name,
          ...(item.defaultAmount ? { defaultAmount: item.defaultAmount } : prev?.defaultAmount ? { defaultAmount: prev.defaultAmount } : {})
        });
      });
      return Array.from(map.values());
    };

    const hiddenIncome = Array.from(new Set([
      ...(Array.isArray(configCustom?.hiddenDefaults?.income) ? configCustom.hiddenDefaults.income : []),
      ...(Array.isArray(localCustom?.hiddenDefaults?.income) ? localCustom.hiddenDefaults.income : [])
    ].map((s: any) => String(s || '').trim()).filter(Boolean)));

    const hiddenExpense = Array.from(new Set([
      ...(Array.isArray(configCustom?.hiddenDefaults?.expense) ? configCustom.hiddenDefaults.expense : []),
      ...(Array.isArray(localCustom?.hiddenDefaults?.expense) ? localCustom.hiddenDefaults.expense : [])
    ].map((s: any) => String(s || '').trim()).filter(Boolean)));

    setCustomCategories({
      income: mergeList(configCustom.income, localCustom.income),
      expense: mergeList(configCustom.expense, localCustom.expense),
      hiddenDefaults: {
        income: hiddenIncome,
        expense: hiddenExpense
      }
    });
  }, [madrasah?.id, madrasah?.config_json, defaultIncomeCategories, defaultExpenseCategories]);

  const getCategoriesForType = (catType: 'income' | 'expense'): Array<LedgerCategoryItem & { isCustom: boolean }> => {
    const defaults = catType === 'income' ? defaultIncomeCategories : defaultExpenseCategories;
    const hidden = customCategories.hiddenDefaults?.[catType] || [];
    const customs = customCategories[catType] || [];
    const customMap = new Map<string, LedgerCategoryItem>();
    customs.forEach(item => customMap.set(item.name.toLowerCase(), item));

    const result: Array<LedgerCategoryItem & { isCustom: boolean }> = [];
    const seen = new Set<string>();

    defaults.forEach(defName => {
      const key = defName.toLowerCase();
      if (hidden.includes(defName)) return;
      const customOverride = customMap.get(key);
      result.push({
        name: defName,
        ...(customOverride?.defaultAmount ? { defaultAmount: customOverride.defaultAmount } : {}),
        isCustom: false
      });
      seen.add(key);
    });

    customs.forEach(item => {
      const key = item.name.toLowerCase();
      if (!seen.has(key)) {
        result.push({ ...item, isCustom: true });
        seen.add(key);
      }
    });

    return result;
  };

  const activeCategoryList = useMemo(
    () => getCategoriesForType(type),
    [type, defaultIncomeCategories, defaultExpenseCategories, customCategories]
  );

  const settingsCategoryList = useMemo(
    () => getCategoriesForType(settingsCatType),
    [settingsCatType, defaultIncomeCategories, defaultExpenseCategories, customCategories]
  );

  const totalSelectedAmount = useMemo(() => {
    return selectedCategories.reduce((sum, catName) => {
      const draft = draftEntries[`${type}::${catName}`];
      const num = parseFloat(normalizeLedgerAmount(draft?.amount || ''));
      return sum + (!isNaN(num) && num > 0 ? num : 0);
    }, 0);
  }, [selectedCategories, draftEntries, type]);

  const uniqueMonths = React.useMemo(() => {
    const monthsSet = new Set<string>();
    ledger.forEach(entry => {
      if (entry.transaction_date) {
        const month = entry.transaction_date.substring(0, 7); // "YYYY-MM"
        monthsSet.add(month);
      }
    });
    return Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
  }, [ledger]);

  const formatMonth = (monthStr: string, language: 'en' | 'bn' = 'bn') => {
    if (!monthStr) return '';
    const [year, month] = monthStr.split('-');
    const bnMonths = [
      'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
      'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'
    ];
    const enMonths = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    const monthIdx = parseInt(month, 10) - 1;
    if (monthIdx < 0 || monthIdx > 11) return monthStr;
    
    if (language === 'bn') {
      const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
      const bnYear = year.split('').map(d => bnDigits[parseInt(d, 10)] || d).join('');
      return `${bnMonths[monthIdx]} ${bnYear}`;
    } else {
      return `${enMonths[monthIdx]} ${year}`;
    }
  };

  useEffect(() => {
    if (initialTab) {
      if (initialTab === 'summary' && !canViewReports) {
        setActiveTab('fees');
      } else if (initialTab === 'donations' && !showDonationsTab) {
        setActiveTab('fees');
      } else if (isAccountingReadOnly && (initialTab === 'add-ledger' || initialTab === 'structures')) {
        setActiveTab('fees');
      } else {
        setActiveTab(initialTab);
      }
    }
  }, [initialTab, canViewReports, showDonationsTab, isAccountingReadOnly]);

  useEffect(() => {
    if (!canViewReports && activeTab === 'summary') {
      setActiveTab('fees');
    }
    if (!showDonationsTab && activeTab === 'donations') {
      setActiveTab('fees');
    }
    if (!isCoaching && activeTab === 'coaching_courses') {
      setActiveTab('fees');
    }
    if (isAccountingReadOnly && (activeTab === 'add-ledger' || activeTab === 'structures')) {
      setActiveTab('fees');
    }
  }, [canViewReports, showDonationsTab, activeTab, isAccountingReadOnly, isCoaching]);

  useEffect(() => {
    localStorage.setItem('accounting_historyTab', historyTab);
  }, [historyTab]);

  useEffect(() => {
    localStorage.setItem('accounting_selectedHistoryClass', selectedHistoryClass);
  }, [selectedHistoryClass]);

  useEffect(() => {
    localStorage.setItem('accounting_selectedHistoryMonth', selectedHistoryMonth);
  }, [selectedHistoryMonth]);

  const activeYearId = React.useMemo(() => {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (activeYear?.id && uuidRegex.test(String(activeYear.id))) {
      return String(activeYear.id);
    }
    if (!madrasah?.config_json) return null;
    let config = madrasah.config_json as any;
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch (e) { config = {}; }
    }
    const yearId = config?.active_academic_year_id;
    return uuidRegex.test(yearId) ? yearId : null;
  }, [activeYear?.id, madrasah]);

  const filterLedgerByActiveYear = (rows: any[]) => {
    if (!rows || !activeYearId) return rows || [];
    let config = madrasah?.config_json as any;
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch { config = {}; }
    }
    const startDate = activeYear?.start_date ? String(activeYear.start_date).slice(0, 10) : (config?.academic_year_start ? String(config.academic_year_start).slice(0, 10) : '');
    const endDate = activeYear?.end_date ? String(activeYear.end_date).slice(0, 10) : '';
    return rows.filter((entry: any) => {
      if (entry.academic_year_id === activeYearId) return true;
      if (!entry.academic_year_id) {
        if (startDate && endDate && entry.transaction_date) {
          const txDate = String(entry.transaction_date).slice(0, 10);
          return txDate >= startDate && txDate <= endDate;
        }
        if (startDate && entry.transaction_date) {
          return String(entry.transaction_date).slice(0, 10) >= startDate;
        }
        return true;
      }
      return false;
    });
  };

  useEffect(() => {
    if (madrasah?.id) {
      fetchData();
      fetchClasses();
      
      const unsubscribeLedger = requestManager.subscribe(`fetch_all:ledger:ledger:${madrasah.id}:${activeYearId || 'current'}`, (result) => {
        if (result.data) setLedger(sanitizeLedgerEntries(filterLedgerByActiveYear(result.data)));
      });
      
      const unsubscribeClasses = requestManager.subscribe(`fetch:classes:classes:${madrasah.id}`, (result) => {
        if (result.data) {
          let filteredClasses = result.data;
          if (role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0) {
            filteredClasses = result.data.filter((cls: any) => (profile.permissions.allowed_classes || []).includes(cls.id));
          }
          const sorted = sortMadrasahClasses(filteredClasses);
          setClasses(sorted);
        }
      });

      return () => {
        unsubscribeLedger();
        unsubscribeClasses();
      };
    }
  }, [madrasah, activeTab, activeYearId]);

  const fetchClasses = async () => {
    if (!madrasah?.id) return;
    try {
      const { data } = await requestManager.cachedFetch(
        'classes',
        (q) => q.select('id, class_name, sort_order').eq('institution_id', madrasah.id),
        `classes:${madrasah.id}`,
        CACHE_TTLS.LONG
      );
      
      if (data) {
        let filteredClasses = data;
        if (role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0) {
          filteredClasses = data.filter(cls => (profile.permissions.allowed_classes || []).includes(cls.id));
        }
        const sorted = sortMadrasahClasses(filteredClasses);
        setClasses(sorted);
      }
    } catch (err) {
      console.error('Fetch Classes Error:', err);
    }
  };

  const fetchData = async (force = false) => {
    if (!madrasah?.id) return;
    
    if (force || activeTab === 'summary' || activeTab === 'ledger') {
      if (ledger.length === 0) setLoading(true);
      try {
        if (!isOnline) {
          const cachedLedger = await CacheService.getCachedData('fees', madrasah.id);
          setLedger(sanitizeLedgerEntries(cachedLedger));
          if (ledger.length === 0) setLoading(false);
          return;
        }

        const cacheKey = `ledger:${madrasah.id}:${activeYearId || 'current'}`;

        const { data } = await requestManager.cachedFetchAll(
          'ledger',
          (q) => {
            let query = q.select('id, institution_id, academic_year_id, type, amount, category, description, transaction_date, created_at').eq('institution_id', madrasah.id);
            let config = madrasah.config_json as any;
            if (typeof config === 'string') {
              try { config = JSON.parse(config); } catch (e) { config = {}; }
            }
            if (activeYearId) {
              query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
            } else {
              const yearStart = config?.academic_year_start;
              if (yearStart) query = query.gte('transaction_date', yearStart);
            }
            return query.order('transaction_date', { ascending: false }).order('id', { ascending: false });
          },
          cacheKey,
          CACHE_TTLS.MEDIUM
        );

        if (data) {
          const safeLedger = sanitizeLedgerEntries(filterLedgerByActiveYear(data));
          setLedger(safeLedger);
          await CacheService.cacheData('fees', madrasah.id, safeLedger);
        }
      } catch (e: any) { 
        console.error("Accounting Fetch Error:", e);
      } finally { setLoading(false); }
    }
  };

  const handleDeleteLedger = async () => {
    if (isAccountingReadOnly) return;
    if (!madrasah?.id || deleteConfirm.ids.length === 0) return;
    if (!isOnline) {
      alert("Internet required to delete ledger entry.");
      return;
    }
    
    setIsSaving(true);
    
    try {
      // Optimistic Update
      const oldLedger = [...ledger];
      setLedger(prev => prev.filter(item => !deleteConfirm.ids.includes(item.id)));
      
      // First find if there are any associated fees/donations by grabbing the descriptions
      const { data: recordsToDelete } = await supabase
        .from('ledger')
        .select('description, category')
        .in('id', deleteConfirm.ids)
        .eq('institution_id', madrasah.id);

      // Two-way delete sync: remove any linked rows in donations table before deleting ledger entries
      const { error: dnDelErr } = await supabase
        .from('donations')
        .delete()
        .in('ledger_id', deleteConfirm.ids)
        .eq('institution_id', madrasah.id);
      if (dnDelErr) console.warn("Donation deletion error by ledger_id:", dnDelErr);

      if (recordsToDelete && recordsToDelete.length > 0) {
        const receiptNosToDelete: string[] = [];
        for (const record of recordsToDelete) {
          const match = record.description?.match(/\[DONATION:([^\]]+)\]/);
          if (match?.[1]) {
            receiptNosToDelete.push(match[1].trim());
          }
        }
        if (receiptNosToDelete.length > 0) {
          const { error: dnFallbackErr } = await supabase
            .from('donations')
            .delete()
            .in('receipt_no', receiptNosToDelete)
            .eq('institution_id', madrasah.id);
          if (dnFallbackErr) console.warn("Donation fallback deletion error:", dnFallbackErr);
        }
      }

      try {
        localStorage.removeItem('donations_' + madrasah.id);
      } catch {
        // ignore storage errors
      }

      const { error } = await supabase
        .from('ledger')
        .delete()
        .in('id', deleteConfirm.ids)
        .eq('institution_id', madrasah.id);
      if (error) throw error;
      
      // Attempt to clean up fees table based on descriptions
      if (recordsToDelete) {
         const feeIdsToDelete = [];
         const fallbackDeletions = [];

         for (const record of recordsToDelete) {
            // Priority 1: Direct FEE_ID match (Global search for multi-month transactions)
            if (record.description?.includes('FEE_ID: ')) {
               const regex = /FEE_ID:\s*([a-f0-9\-]+)/g;
               let match;
               while ((match = regex.exec(record.description)) !== null) {
                  feeIdsToDelete.push(match[1]);
               }
            }
            
            // Priority 2: Fallback for older or multi-item records without IDs
            if (record.category === 'Student Fee' || record.category?.includes('Fee') || record.category?.includes('ফি')) {
               // Extract all YYYY-MM patterns (handles both Month: and Months: formats)
               const monthMatches = record.description?.match(/[\d]{4}-[\d]{2}/g) || [];
               
               let name = null;
               if (record.description?.includes(' - ')) {
                  const parts = record.description.split(' - ');
                  const namePart = parts.slice(1).join(' - ').split(' (')[0];
                  if (namePart) name = namePart.trim();
               }

               if (name) {
                  monthMatches.forEach(month => {
                     fallbackDeletions.push({ name, month });
                  });
               }
            }
         }

         // Batch delete known fee IDs
         if (feeIdsToDelete.length > 0) {
            const { error: fErr } = await supabase.from('fees').delete().in('id', feeIdsToDelete);
            if (fErr) console.warn("Fee deletion error by ID:", fErr);
         }

         // Perform fallback deletions by name and month
         for (const del of fallbackDeletions) {
            const { data: students } = await supabase.from('students').select('id').eq('institution_id', madrasah.id).eq('student_name', del.name);
            if (students && students.length > 0) {
               const studentIds = students.map(s => s.id);
               const { error: fbErr } = await supabase.from('fees').delete().in('student_id', studentIds).eq('month', del.month);
               if (fbErr) console.warn("Fallback fee deletion error:", fbErr);
            }
         }
      }

      setSelectedLedgerIds([]);
      setDeleteConfirm({show: false, ids: []});
      
      // Clear all relevant caches
      if (madrasah?.id) {
        requestManager.invalidatePattern('fetch:ledger:');
        requestManager.invalidatePattern('fetch_all:ledger:');
        requestManager.invalidatePattern(`stats:${madrasah.id}`);
        requestManager.invalidatePattern(`fees:${madrasah.id}`);
        requestManager.invalidatePattern(`dashboard_`);
        await CacheService.clearCache('stats', madrasah.id);
        await CacheService.clearCache('fees', madrasah.id);
        clearGlobalSchoolFeeCache();
        clearGlobalQawmiFeeCache();
      }
      
      if (triggerRefresh) triggerRefresh();
      // Background fetchData is still good to sync fully
      fetchData();
    } catch (err: any) {
      alert(err.message);
      fetchData(); // Revert on failure
    } finally {
      setIsSaving(false);
    }
  };

  const handleSyncAndRepairFees = async () => {
    if (isAccountingReadOnly) return;
    if (!madrasah?.id) return;
    if (!isOnline) {
      alert(lang === 'bn' ? "ডাটা সংশোধন করতে ইন্টারনেট সংযোগ প্রয়োজন।" : "Internet connection required to sync and repair data.");
      return;
    }
    
    setSyncModal({ show: true, step: 'loading' });
    setIsSyncing(true);

    try {
      // 1. Fetch all ledger entries for the institution (paginated to prevent 1,000-row truncation)
      const allLedger: any[] = [];
      let lPage = 0;
      const pageSize = 1000;
      let hasMoreLedger = true;

      while (hasMoreLedger) {
        const { data: ledgerPage, error: lErr } = await supabase
          .from('ledger')
          .select('id, description, category')
          .eq('institution_id', madrasah.id)
          .order('id', { ascending: true })
          .range(lPage * pageSize, (lPage + 1) * pageSize - 1);

        if (lErr) throw lErr;
        if (ledgerPage && ledgerPage.length > 0) {
          allLedger.push(...ledgerPage);
          if (ledgerPage.length < pageSize) {
            hasMoreLedger = false;
          } else {
            lPage++;
          }
        } else {
          hasMoreLedger = false;
        }
      }

      // 2. Fetch all student fee records for the institution (paginated to prevent 1,000-row truncation)
      const allFees: any[] = [];
      let fPage = 0;
      let hasMoreFees = true;

      while (hasMoreFees) {
        const { data: feesPage, error: fErr } = await supabase
          .from('fees')
          .select('id, student_id, month, amount_paid')
          .eq('institution_id', madrasah.id)
          .order('id', { ascending: true })
          .range(fPage * pageSize, (fPage + 1) * pageSize - 1);

        if (fErr) throw fErr;
        if (feesPage && feesPage.length > 0) {
          allFees.push(...feesPage);
          if (feesPage.length < pageSize) {
            hasMoreFees = false;
          } else {
            fPage++;
          }
        } else {
          hasMoreFees = false;
        }
      }

      if (!allFees || allFees.length === 0) {
        setSyncModal({ 
          show: true, 
          step: 'success', 
          deletedCount: 0,
          message: lang === 'bn' ? "কোনো ফি ডাটা পাওয়া যায়নি। ডাটা ইতোমধ্যে পরিষ্কার আছে।" : "No fee records found. Data is already clean." 
        });
        setIsSyncing(false);
        return;
      }

      // 3. Find orphaned fee records
      const ledgerList = allLedger || [];
      const orphanedFeeIds: string[] = [];

      for (const fee of allFees) {
        // Check if there's any ledger entry referencing this fee ID
        const hasDirectLedger = ledgerList.some(l => 
          (l.description || '').includes(`FEE_ID: ${fee.id}`)
        );

        if (!hasDirectLedger) {
          // If no direct FEE_ID match, let's check if there are no student fee entries in ledger at all.
          // Since they deleted ALL history, there should be no ledger entries left.
          orphanedFeeIds.push(fee.id);
        }
      }

      // 4. Batch delete the orphaned fee records
      if (orphanedFeeIds.length > 0) {
        // Chunk deletions to avoid hitting database limits or timeouts
        const chunkSize = 50;
        for (let i = 0; i < orphanedFeeIds.length; i += chunkSize) {
          const chunk = orphanedFeeIds.slice(i, i + chunkSize);
          const { error: delErr } = await supabase
            .from('fees')
            .delete()
            .in('id', chunk);
          
          if (delErr) {
            console.error("Error deleting fee chunk:", delErr);
          }
        }

        // 5. Clear all caches
        requestManager.invalidatePattern(`fees:${madrasah.id}`);
        requestManager.invalidatePattern(`stats:${madrasah.id}`);
        requestManager.invalidatePattern(`dashboard_`);
        await CacheService.clearCache('stats', madrasah.id);
        await CacheService.clearCache('fees', madrasah.id);
        clearGlobalSchoolFeeCache();
        clearGlobalQawmiFeeCache();
      }

      setSyncModal({
        show: true,
        step: 'success',
        deletedCount: orphanedFeeIds.length
      });

      if (triggerRefresh) triggerRefresh();
      fetchData(true);
    } catch (err: any) {
      console.error("Error repairing fees:", err);
      setSyncModal({
        show: true,
        step: 'error',
        message: err.message
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleFixFeeNames = async () => {
    if (!madrasah?.id) return;
    if (!isOnline) {
      alert(lang === 'bn' ? "ডাটা সংশোধন করতে ইন্টারনেট সংযোগ প্রয়োজন।" : "Internet connection required to sync and repair data.");
      return;
    }
    if (!confirm(lang === 'bn' ? 'আপনি কি নিশ্চিত যে এলোমেলো ফি-এর নামগুলো ঠিক করতে চান?' : 'Are you sure you want to fix overlapping fee names?')) return;
    
    setIsSyncing(true);
    
    try {
      // 1. Fetch all ledgers that are student fees
      const { data: allLedgers, error: lErr } = await supabase
        .from('ledger')
        .select('id, description')
        .eq('institution_id', madrasah.id)
        .eq('category', 'Student Fee')
        .eq('type', 'income');
        
      if (lErr) throw lErr;
      
      // 2. Fetch all fees
      const { data: allFees, error: fErr } = await supabase
        .from('fees')
        .select('id, student_id')
        .eq('institution_id', madrasah.id);
        
      if (fErr) throw fErr;
      
      // 3. Fetch all students
      const { data: allStudents, error: sErr } = await supabase
        .from('students')
        .select('id, student_id, student_name, class_id, roll')
        .eq('institution_id', madrasah.id);
        
      if (sErr) throw sErr;
      
      const studentsMap = new Map();
      allStudents?.forEach(s => studentsMap.set(s.student_id || s.id, s));
      
      const feesMap = new Map();
      allFees?.forEach(f => feesMap.set(f.id, f));
      
      let updatedCount = 0;
      
      // 4. Loop through ledger and fix names
      for (const l of (allLedgers || [])) {
        if (!l.description) continue;
        
        // Extract FEE_ID
        const feeIdMatches = [...l.description.matchAll(/FEE_ID:\s*([a-f0-9\-]+)/g)];
        if (feeIdMatches.length === 0) continue;
        
        const firstFeeId = feeIdMatches[0][1];
        const feeRecord = feesMap.get(firstFeeId);
        
        if (!feeRecord) continue;
        
        const student = studentsMap.get(feeRecord.student_id);
        if (!student) continue;
        
        const className = classes.find(c => c.id === student.class_id)?.class_name || '';
        const roll = student.roll || '-';
        
        if (l.description.includes(`| Roll:`)) continue; // Already fixed!
        
        let newDesc = l.description.replace(
          new RegExp(`- ${student.student_name} \\(Month`), 
          `- ${student.student_name} (${className} | Roll: ${roll} | Month`
        );
        
        if (newDesc === l.description) {
           newDesc = l.description.replace(
             `${student.student_name} (Month`, 
             `${student.student_name} (${className} | Roll: ${roll} | Month`
           );
        }
        
        if (newDesc !== l.description) {
          const { error: updErr } = await supabase.from('ledger').update({ description: newDesc }).eq('id', l.id);
          if (updErr) console.error(updErr);
          else updatedCount++;
        }
      }
      
      alert(lang === 'bn' ? `সফলভাবে ${updatedCount} টি ফি রেকর্ড সংশোধন করা হয়েছে।` : `Successfully fixed ${updatedCount} fee records.`);
      
      // Clear caches
      requestManager.invalidatePattern(`fees:${madrasah.id}`);
      requestManager.invalidatePattern(`all_fees:${madrasah.id}`);
      requestManager.invalidatePattern(`all_fees_qawmi:${madrasah.id}`);
      requestManager.invalidatePattern(`accounting-history`);
      requestManager.invalidatePattern(`fetch:ledger:`);
      requestManager.invalidatePattern(`fetch_all:ledger:`);
      clearGlobalSchoolFeeCache();
      clearGlobalQawmiFeeCache();
      if (triggerRefresh) triggerRefresh();
      fetchData(true);
      
    } catch (err: any) {
      alert(err.message);
    } finally {
      setIsSyncing(false);
    }
  };

  const persistCustomCategories = async (updated: CustomLedgerCategories) => {
    if (!madrasah?.id) return;
    try {
      localStorage.setItem(`ledger_custom_cats_${madrasah.id}`, JSON.stringify(updated));
    } catch (e) {
      console.error('LocalStorage save failed:', e);
    }

    if (!isOnline) return;
    try {
      const { data: instRow } = await supabase
        .from('institutions')
        .select('config_json')
        .eq('id', madrasah.id)
        .single();

      const latestConfig = parseInstitutionConfig(instRow?.config_json ?? madrasah.config_json);
      const nextConfig = {
        ...latestConfig,
        custom_ledger_categories: updated
      };

      await supabase
        .from('institutions')
        .update({ config_json: nextConfig })
        .eq('id', madrasah.id);
    } catch (err) {
      console.error('Failed to sync custom ledger categories:', err);
    }
  };

  const handleSwitchLedgerType = (nextType: 'income' | 'expense') => {
    if (nextType === type) return;
    setType(nextType);
    setSelectedCategories([]);
    setShowCategoryDropdown(false);
  };

  const toggleSelectCategory = (catItem: LedgerCategoryItem) => {
    const catName = catItem.name;
    const isAlreadySelected = selectedCategories.includes(catName);
    if (isAlreadySelected) {
      setSelectedCategories(prev => prev.filter(c => c !== catName));
    } else {
      setSelectedCategories(prev => [...prev, catName]);
      const draftKey = `${type}::${catName}`;
      if (catItem.defaultAmount && catItem.defaultAmount > 0 && !draftEntries[draftKey]?.amount) {
        setDraftEntries(prev => ({
          ...prev,
          [draftKey]: {
            amount: String(catItem.defaultAmount),
            note: prev[draftKey]?.note || ''
          }
        }));
      }
    }
  };

  const startEditCategory = (catItem: LedgerCategoryItem) => {
    setEditingCategoryName(catItem.name);
    setNewCatName(catItem.name);
    setNewCatDefaultAmount(catItem.defaultAmount && catItem.defaultAmount > 0 ? String(catItem.defaultAmount) : '');
  };

  const cancelEditCategory = () => {
    setEditingCategoryName(null);
    setNewCatName('');
    setNewCatDefaultAmount('');
  };

  const handleAddCustomCategory = async () => {
    if (isAccountingReadOnly) return;
    const trimmed = newCatName.trim();
    if (!trimmed || !madrasah?.id) return;

    const currentVisible = getCategoriesForType(settingsCatType);
    const oldName = editingCategoryName;
    const isEditing = oldName !== null;

    const alreadyExists = currentVisible.some(
      c =>
        c.name.toLowerCase() === trimmed.toLowerCase() &&
        (!isEditing || c.name.toLowerCase() !== oldName.toLowerCase())
    );
    if (alreadyExists) {
      showToast(lang === 'bn' ? 'এই খাতটি ইতিমধ্যেই তালিকাভুক্ত আছে।' : 'This category already exists.', 'error');
      return;
    }

    const parsedDefault = parseFloat(normalizeLedgerAmount(newCatDefaultAmount));
    const newItem: LedgerCategoryItem = {
      name: trimmed,
      ...(!isNaN(parsedDefault) && parsedDefault > 0 ? { defaultAmount: Math.round(parsedDefault * 100) / 100 } : {})
    };

    setIsSavingCategory(true);
    const defaults = settingsCatType === 'income' ? defaultIncomeCategories : defaultExpenseCategories;
    const prevHidden = customCategories.hiddenDefaults?.[settingsCatType] || [];
    let nextHiddenForType = prevHidden.filter(h => h.toLowerCase() !== trimmed.toLowerCase());

    if (isEditing && oldName) {
      const wasDefault = defaults.includes(oldName);
      const renamed = oldName.toLowerCase() !== trimmed.toLowerCase();
      if (wasDefault && renamed && !nextHiddenForType.includes(oldName)) {
        nextHiddenForType = [...nextHiddenForType, oldName];
      }
    }

    let nextListForType: LedgerCategoryItem[];
    if (isEditing && oldName) {
      const existingIdx = customCategories[settingsCatType].findIndex(
        c => c.name.toLowerCase() === oldName.toLowerCase()
      );
      if (existingIdx >= 0) {
        nextListForType = customCategories[settingsCatType]
          .map((c, idx) => (idx === existingIdx ? newItem : c))
          .filter((c, idx, arr) => idx === arr.findIndex(x => x.name.toLowerCase() === c.name.toLowerCase()));
      } else {
        nextListForType = [
          ...customCategories[settingsCatType].filter(
            c => c.name.toLowerCase() !== oldName.toLowerCase() && c.name.toLowerCase() !== trimmed.toLowerCase()
          ),
          newItem
        ];
      }
    } else {
      nextListForType = [
        ...customCategories[settingsCatType].filter(c => c.name.toLowerCase() !== trimmed.toLowerCase()),
        newItem
      ];
    }

    const updated: CustomLedgerCategories = {
      ...customCategories,
      [settingsCatType]: nextListForType,
      hiddenDefaults: {
        ...customCategories.hiddenDefaults,
        [settingsCatType]: nextHiddenForType
      }
    };

    setCustomCategories(updated);

    if (isEditing && oldName && settingsCatType === type) {
      const oldKey = `${type}::${oldName}`;
      const newKey = `${type}::${trimmed}`;
      setSelectedCategories(prev => {
        if (!prev.includes(oldName)) return prev;
        return Array.from(new Set(prev.map(c => (c === oldName ? trimmed : c))));
      });
      setDraftEntries(prev => {
        if (!prev[oldKey] && oldName === trimmed) return prev;
        const next = { ...prev };
        const existingDraft = next[oldKey];
        if (existingDraft) {
          if (oldKey !== newKey) delete next[oldKey];
          next[newKey] = {
            amount: existingDraft.amount || (newItem.defaultAmount ? String(newItem.defaultAmount) : ''),
            note: existingDraft.note || ''
          };
        }
        return next;
      });
    }

    setEditingCategoryName(null);
    setNewCatName('');
    setNewCatDefaultAmount('');
    try {
      await persistCustomCategories(updated);
      showToast(
        isEditing
          ? (lang === 'bn' ? `"${trimmed}" খাত আপডেট করা হয়েছে।` : `Category "${trimmed}" updated.`)
          : (lang === 'bn' ? `"${trimmed}" খাত যুক্ত করা হয়েছে।` : `Category "${trimmed}" added.`)
      );
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleRemoveCustomCategory = async (catType: 'income' | 'expense', catName: string) => {
    if (isAccountingReadOnly) return;
    if (!madrasah?.id) return;
    const defaults = catType === 'income' ? defaultIncomeCategories : defaultExpenseCategories;
    const isDefault = defaults.includes(catName);
    const prevHidden = customCategories.hiddenDefaults?.[catType] || [];

    const updated: CustomLedgerCategories = {
      ...customCategories,
      [catType]: customCategories[catType].filter(c => c.name.toLowerCase() !== catName.toLowerCase()),
      hiddenDefaults: {
        ...customCategories.hiddenDefaults,
        [catType]: isDefault && !prevHidden.includes(catName) ? [...prevHidden, catName] : prevHidden
      }
    };
    setCustomCategories(updated);
    if (catType === type) {
      setSelectedCategories(prev => prev.filter(c => c !== catName));
    }
    if (editingCategoryName && editingCategoryName.toLowerCase() === catName.toLowerCase()) {
      cancelEditCategory();
    }
    setDraftEntries(prev => {
      const next = { ...prev };
      delete next[`${catType}::${catName}`];
      return next;
    });
    await persistCustomCategories(updated);
    showToast(lang === 'bn' ? `"${catName}" খাত মুছে ফেলা হয়েছে।` : `Category "${catName}" removed.`);
  };

  const updateDraftEntry = (catType: 'income' | 'expense', catName: string, field: 'amount' | 'note', value: string) => {
    const key = `${catType}::${catName}`;
    const nextValue = field === 'amount' ? normalizeLedgerAmount(value) : value;
    setDraftEntries(prev => ({
      ...prev,
      [key]: {
        amount: prev[key]?.amount || '',
        note: prev[key]?.note || '',
        [field]: nextValue
      }
    }));
  };

  const handleBatchSaveLedger = async () => {
    if (isAccountingReadOnly) return;
    if (!madrasah?.id) return;
    if (!isOnline) {
      showToast(lang === 'bn' ? 'লেনদেন সংরক্ষণের জন্য ইন্টারনেট প্রয়োজন।' : 'Internet connection required to save entries.', 'error');
      return;
    }

    const txDate = transactionDate || getTodayDateString();
    const rowsToInsert: Array<{
      institution_id: string;
      academic_year_id: string | null;
      type: 'income' | 'expense';
      amount: number;
      category: string;
      description: string;
      transaction_date: string;
    }> = [];

    selectedCategories.forEach((catName) => {
      const val = draftEntries[`${type}::${catName}`];
      const amountNum = parseFloat(normalizeLedgerAmount(val?.amount || ''));
      if (!isNaN(amountNum) && amountNum > 0 && catName.trim()) {
        const baseDesc = val?.note?.trim() || catName.trim();
        rowsToInsert.push({
          institution_id: madrasah.id,
          academic_year_id: activeYearId || null,
          type,
          amount: Math.round(amountNum * 100) / 100,
          category: catName.trim(),
          description: appendVoucherTag(baseDesc, voucherNo),
          transaction_date: txDate
        });
      }
    });

    if (rowsToInsert.length === 0) {
      showToast(
        lang === 'bn'
          ? 'খাত নির্বাচন করে সঠিক টাকার পরিমাণ লিখুন।'
          : 'Select at least one category and enter a valid amount.',
        'error'
      );
      return;
    }

    setIsSaving(true);
    try {
      const { data, error } = await supabase
        .from('ledger')
        .insert(rowsToInsert)
        .select('id, institution_id, academic_year_id, type, amount, category, description, transaction_date, created_at');

      if (error) throw error;

      const inserted = sanitizeLedgerEntries(data);
      setLedger(prev => {
        const merged = [...inserted.reverse(), ...prev];
        CacheService.cacheData('fees', madrasah.id, merged).catch(() => {});
        return merged;
      });
      setDraftEntries(prev => {
        const next = { ...prev };
        selectedCategories.forEach(catName => {
          delete next[`${type}::${catName}`];
        });
        return next;
      });
      setSelectedCategories([]);
      setShowCategoryDropdown(false);
      setVoucherNo('');

      requestManager.invalidatePattern('fetch:ledger:');
      requestManager.invalidatePattern('fetch_all:ledger:');
      requestManager.invalidatePattern(`ledger:${madrasah.id}`);
      requestManager.invalidatePattern(`stats:${madrasah.id}`);
      requestManager.invalidatePattern(`dashboard_`);
      await CacheService.clearCache('stats', madrasah.id);

      if (triggerRefresh) triggerRefresh();
      showToast(
        lang === 'bn'
          ? `সফলভাবে ${inserted.length} টি লেনদেন সংরক্ষিত হয়েছে!`
          : `Successfully saved ${inserted.length} transaction(s)!`,
        'success'
      );
    } catch (err: any) {
      if (err.message?.includes('row-level security policy')) {
        showToast(
          lang === 'bn'
            ? 'ডাটাবেজ পারমিশন ত্রুটি (RLS)। অ্যাডমিনের সাথে যোগাযোগ করুন।'
            : 'Database RLS Error. Please check permissions for ledger table.',
          'error'
        );
      } else {
        showToast(err.message || (lang === 'bn' ? 'সংরক্ষণ ব্যর্থ হয়েছে।' : 'Failed to save transactions.'), 'error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadVoucherPDF = async (entry: LedgerEntry) => {
    if (!madrasah || downloadingVoucherId) return;
    setDownloadingVoucherId(entry.id);
    try {
      const entryVoucherNo = extractVoucherNo(entry.description);
      await generateVoucherPDF_Universal(
        madrasah,
        {
          id: entry.id,
          type: entry.type,
          category: entry.category,
          amount: Number(entry.amount) || 0,
          description: entry.description,
          transaction_date: entry.transaction_date,
          created_at: entry.created_at,
        },
        entryVoucherNo,
        lang
      );
    } catch (err: any) {
      console.error('Voucher PDF error:', err);
      showToast(
        lang === 'bn' ? 'ভাউচার PDF ডাউনলোড করতে সমস্যা হয়েছে।' : 'Failed to download voucher PDF.',
        'error'
      );
    } finally {
      setDownloadingVoucherId(null);
    }
  };

  const [refreshKey, setRefreshKey] = useState(0);

  const handleTriggerRefresh = () => {
    fetchData(true);
    setRefreshKey(prev => prev + 1);
    if (triggerRefresh) triggerRefresh();
  };

  return (
    <div className={`space-y-6 animate-in fade-in duration-500 pb-24 ${isDark ? 'text-slate-200' : ''}`}>
      {/* Header Section */}
      <div className={`flex items-center justify-between px-4 py-2 backdrop-blur-md sticky top-0 z-50 -mx-4 border-b ${isDark ? 'bg-slate-900/80 border-slate-800' : 'bg-white/50 border-slate-100'}`}>
        <div className="flex items-center gap-4">
          <button 
            onClick={onBack} 
            className={`w-10 h-10 rounded-2xl flex items-center justify-center border transition-all active:scale-90 ${isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700' : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'}`}
          >
            <Calculator size={18}/>
          </button>
          <div>
            <h1 className={`text-lg font-black font-noto leading-none ${isDark ? 'text-slate-100' : 'text-[#1E293B]'}`}>{lang === 'bn' ? 'ফি ও হিসাব' : 'Fees & Accounts'}</h1>
            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider mt-1">{lang === 'bn' ? 'অ্যাকাউন্টিং এবং ফি' : 'Accounting & Fees'}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowDailyClosingModal(true)}
              className={`px-3 sm:px-3.5 h-10 rounded-2xl shadow-sm flex items-center justify-center gap-1.5 active:scale-95 transition-all text-[11px] sm:text-xs font-black border font-noto ${
                isDark
                  ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'
                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
              }`}
              title={lang === 'bn' ? 'দৈনিক ক্যাশ-ক্লোজিং রিপোর্ট' : 'Daily Cash Closing Report'}
            >
              <ClipboardCheck size={16} className="shrink-0" />
              <span className="sm:hidden">{lang === 'bn' ? 'ক্যাশ-ক্লোজিং' : 'Closing'}</span>
              <span className="hidden sm:inline">{lang === 'bn' ? 'দৈনিক ক্যাশ-ক্লোজিং' : 'Daily Cash Closing'}</span>
            </button>
            <button 
              onClick={() => fetchData()} 
              className={`w-10 h-10 rounded-2xl border flex items-center justify-center active:scale-95 transition-all shadow-sm ${isDark ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-white text-slate-400 border-slate-200'} ${loading ? 'animate-spin' : ''}`}
            >
              <RefreshCw size={16}/>
            </button>
            {canViewReports && (
              <button 
                onClick={() => setActiveTab('summary')} 
                className={`px-4 h-10 rounded-2xl shadow-sm flex items-center justify-center gap-2 active:scale-95 transition-all text-xs font-black uppercase tracking-widest border ${activeTab === 'summary' ? (isDark ? 'bg-blue-500/20 text-blue-400 border-blue-500/30' : 'bg-blue-50 text-[#2563EB] border-blue-100') : (isDark ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-white text-slate-600 border-slate-200')}`}
              >
                <BarChart3 size={18}/>
                <span className="hidden sm:inline">{lang === 'bn' ? 'ড্যাশবোর্ড' : 'Dashboard'}</span>
              </button>
            )}
        </div>
      </div>

      {isAccountingReadOnly && (
        <div className={`mx-1 px-4 py-2.5 rounded-2xl border flex items-center gap-2 text-xs sm:text-sm font-black font-noto ${
          isDark
            ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            : 'bg-amber-50 border-amber-200 text-amber-800'
        }`}>
          <span>{archivedReadOnly && !teacherAccountingReadOnly ? '🔒' : '👁️'}</span>
          <span>
            {archivedReadOnly && !teacherAccountingReadOnly
              ? (lang === 'bn'
                  ? `পুরনো শিক্ষাবর্ষ (${activeYear?.year_name || ''}) — শুধু দেখার মোড (Read-Only)। রিপোর্ট ও রশিদ দেখা যাবে।`
                  : `Archived academic year (${activeYear?.year_name || ''}) — Read-Only mode. Reports and receipts remain viewable.`)
              : (lang === 'bn'
                  ? 'শুধু দেখার মোড (View Only) — বেতন আদায় বা পরিবর্তন বন্ধ আছে'
                  : 'View Only Mode — fee collection and modifications are disabled')}
          </span>
        </div>
      )}

      {/* Main Tabs */}
      <div className="px-1">
        <div className={`flex p-1.5 rounded-[2rem] border overflow-x-auto no-scrollbar gap-1 ${isDark ? 'bg-slate-800/80 border-slate-700/50' : 'bg-slate-100/80 border-slate-200/50'}`}>
          <button 
            onClick={() => { setActiveTab('fees'); setSelectedStudentForDetail(null); }} 
            className={`flex-1 min-w-[90px] py-3 text-[10px] font-black uppercase tracking-widest rounded-[1.5rem] transition-all duration-300 whitespace-nowrap ${activeTab === 'fees' ? (isDark ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50') : 'text-slate-400 hover:text-slate-600'}`}
          >
            {lang === 'bn' ? 'শিক্ষার্থী ফি' : 'Student Fees'}
          </button>
          {isCoaching && (
            <button
              onClick={() => { setActiveTab('coaching_courses'); setSelectedStudentForDetail(null); }}
              className={`flex-1 min-w-[116px] py-3 px-2 text-[10px] font-black uppercase tracking-widest rounded-[1.5rem] transition-all duration-300 whitespace-nowrap ${activeTab === 'coaching_courses' ? (isDark ? 'bg-slate-900 text-emerald-400 shadow-sm border border-emerald-500/40' : 'bg-white text-emerald-600 shadow-sm border border-emerald-200') : 'text-slate-400 hover:text-slate-600'}`}
            >
              {lang === 'bn' ? 'কোর্স ফি ও মেয়াদ' : 'Course Fees'}
            </button>
          )}
          {!isAccountingReadOnly && (
            <>
              <button 
                onClick={() => { setActiveTab('structures'); setSelectedStudentForDetail(null); }} 
                className={`flex-1 min-w-[90px] py-3 text-[10px] font-black uppercase tracking-widest rounded-[1.5rem] transition-all duration-300 whitespace-nowrap ${activeTab === 'structures' ? (isDark ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50') : 'text-slate-400 hover:text-slate-600'}`}
              >
                {lang === 'bn' ? 'ফি সেটিংস' : 'Fee Settings'}
              </button>
              <button 
                onClick={() => { setActiveTab('add-ledger'); setSelectedStudentForDetail(null); }} 
                className={`flex-1 min-w-[90px] py-3 text-[10px] font-black uppercase tracking-widest rounded-[1.5rem] transition-all duration-300 whitespace-nowrap ${activeTab === 'add-ledger' ? (isDark ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50') : 'text-slate-400 hover:text-slate-600'}`}
              >
                {lang === 'bn' ? 'লেনদেন' : 'Transactions'}
              </button>
            </>
          )}
          {showDonationsTab && (
            <button
              onClick={() => { setActiveTab('donations'); setSelectedStudentForDetail(null); }}
              className={`flex-1 min-w-[96px] py-3 text-[10px] font-black uppercase tracking-widest rounded-[1.5rem] transition-all duration-300 whitespace-nowrap ${activeTab === 'donations' ? (isDark ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50') : 'text-slate-400 hover:text-slate-600'}`}
            >
              {lang === 'bn' ? 'দান ও অনুদান' : 'Donations'}
            </button>
          )}
          <button
            onClick={() => { setActiveTab('payroll'); setSelectedStudentForDetail(null); }}
            className={`flex-1 min-w-[100px] py-3 text-[10px] font-black uppercase tracking-widest rounded-[1.5rem] transition-all duration-300 whitespace-nowrap ${activeTab === 'payroll' ? (isDark ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50') : 'text-slate-400 hover:text-slate-600'}`}
          >
            {lang === 'bn' ? 'শিক্ষক বেতন' : 'Payroll'}
          </button>
          <button 
            onClick={() => { setActiveTab('ledger'); setSelectedStudentForDetail(null); }} 
            className={`flex-1 min-w-[90px] py-3 text-[10px] font-black uppercase tracking-widest rounded-[1.5rem] transition-all duration-300 whitespace-nowrap ${activeTab === 'ledger' ? (isDark ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-sm border border-slate-200/50') : 'text-slate-400 hover:text-slate-600'}`}
          >
            {lang === 'bn' ? 'ইতিহাস' : 'History'}
          </button>
        </div>
      </div>

      <div className={selectedStudentForDetail ? 'block' : 'hidden'}>
        {selectedStudentForDetail && (
          <StudentAccountingDetail 
            student={selectedStudentForDetail}
            madrasah={madrasah!}
            lang={lang}
            classes={classes}
            activeYear={activeYear}
            readOnly={isAccountingReadOnly}
            onBack={() => {
              setSelectedStudentForDetail(null);
              handleTriggerRefresh();
            }}
          />
        )}
      </div>

      <div className={!selectedStudentForDetail ? 'block' : 'hidden'}>
          <div className={(activeTab === 'fees' || activeTab === 'structures') && madrasah ? 'block' : 'hidden'}>
            <>
              {feeEngine === 'school' && (
                <SchoolFeeEngine activeTab={activeTab === 'structures' && !isAccountingReadOnly ? 'structures' : 'fees'} madrasah={madrasah} lang={lang} classes={classes} onStudentClick={(student) => setSelectedStudentForDetail(student)} role={role} profile={profile} activeYear={activeYear} triggerRefresh={handleTriggerRefresh} refreshKey={refreshKey} readOnly={isAccountingReadOnly} />
              )}
              {feeEngine === 'qawmi' && (
                <QawmiFeeEngine activeTab={activeTab === 'structures' && !isAccountingReadOnly ? 'structures' : 'fees'} madrasah={madrasah} lang={lang} classes={classes} onStudentClick={(student) => setSelectedStudentForDetail(student)} role={role} profile={profile} activeYear={activeYear} triggerRefresh={handleTriggerRefresh} refreshKey={refreshKey} readOnly={isAccountingReadOnly} />
              )}
              {/* Default to School Engine for others for now */}
              {feeEngine !== 'school' && feeEngine !== 'qawmi' && (
                <SchoolFeeEngine activeTab={activeTab === 'structures' && !isAccountingReadOnly ? 'structures' : 'fees'} madrasah={madrasah} lang={lang} classes={classes} onStudentClick={(student) => setSelectedStudentForDetail(student)} role={role} profile={profile} activeYear={activeYear} triggerRefresh={handleTriggerRefresh} refreshKey={refreshKey} readOnly={isAccountingReadOnly} />
              )}
            </>
          </div>

          {activeTab === 'coaching_courses' && isCoaching && madrasah && (
            <CoachingCourseFeePanel
              madrasah={madrasah}
              lang={lang}
              classes={classes}
              profile={profile}
              activeYear={activeYear}
              refreshKey={refreshKey}
              readOnly={isAccountingReadOnly}
              triggerRefresh={handleTriggerRefresh}
            />
          )}

          {activeTab === 'donations' && showDonationsTab && (
            <Donations
              lang={lang}
              madrasah={madrasah}
              role={role}
              profile={profile || null}
              onBack={onBack}
              activeYear={activeYear}
              triggerRefresh={handleTriggerRefresh}
              embeddedInAccounting={true}
              readOnly={isAccountingReadOnly}
            />
          )}

          {activeTab === 'payroll' && madrasah && (
            <TeacherPayrollManager
              madrasah={madrasah}
              lang={lang}
              role={role}
              triggerRefresh={handleTriggerRefresh}
              refreshKey={refreshKey}
              readOnly={isAccountingReadOnly}
            />
          )}

          
          <div className={activeTab === 'summary' && canViewReports ? 'block' : 'hidden'}>
        <div className="space-y-6 animate-in slide-in-from-bottom-5">
          <div className={`rounded-[2.5rem] p-1 border ${isDark ? 'bg-slate-900/40 border-slate-800' : 'bg-white/40 border-white/20'}`}>
            {madrasah && (
              <SmartFeeAnalytics 
                institutionId={madrasah.id} 
                lang={lang} 
                month={(() => {
                  const todayMonth = getTodayDateString().slice(0, 7);
                  const startMonth = activeYear?.start_date ? String(activeYear.start_date).slice(0, 7) : '';
                  const endMonth = activeYear?.end_date ? String(activeYear.end_date).slice(0, 7) : '';
                  if (startMonth && todayMonth < startMonth) return startMonth;
                  if (endMonth && todayMonth > endMonth) return endMonth;
                  return todayMonth;
                })()} 
                refreshKey={refreshKey}
                classes={classes}
                madrasah={madrasah}
                role={role}
                profile={profile}
                activeYear={activeYear}
              />
            )}
          </div>
        </div>
      </div>

      <div className={activeTab === 'ledger' ? 'block' : 'hidden'}>
        <div className="space-y-4 animate-in slide-in-from-bottom-5">
          <div className="flex flex-col gap-4 px-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center justify-between sm:justify-start gap-4">
                <div>
                  <h3 className={`text-sm font-black uppercase tracking-widest ${isDark ? 'text-blue-400' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'লেনদেনের ইতিহাস' : 'Transaction History'}</h3>
                  <div className="flex items-center gap-3 mt-1">
                    <span className="text-[10px] font-bold text-slate-400 uppercase">{ledger.length} {lang === 'bn' ? 'লেনদেন' : 'Transactions'}</span>
                    <div className={`flex p-0.5 rounded-lg border ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-100'}`}>
                      <button 
                        onClick={() => setHistoryFilterType('month')}
                        className={`px-2 py-0.5 rounded-md text-[8px] font-black uppercase transition-all ${historyFilterType === 'month' ? (isDark ? 'bg-slate-800 text-blue-400' : 'bg-white text-blue-600 shadow-sm') : 'text-slate-400'}`}
                      >
                        {lang === 'bn' ? 'মাসিক' : 'Month'}
                      </button>
                      <button 
                        onClick={() => setHistoryFilterType('daily')}
                        className={`px-2 py-0.5 rounded-md text-[8px] font-black uppercase transition-all ${historyFilterType === 'daily' ? (isDark ? 'bg-slate-800 text-blue-400' : 'bg-white text-blue-600 shadow-sm') : 'text-slate-400'}`}
                      >
                        {lang === 'bn' ? 'দৈনিক' : 'Daily'}
                      </button>
                    </div>
                  </div>
                </div>
                {/* Action Buttons */}
                <div className="flex items-center gap-2">
                  {canDeleteAccounting && selectedLedgerIds.length > 0 && (
                    <button
                      onClick={() => setDeleteConfirm({show: true, ids: selectedLedgerIds})}
                      className="px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all bg-red-500 text-white shadow-sm hover:bg-red-600 flex items-center gap-1 active:scale-95"
                    >
                      <span>{lang === 'bn' ? `${selectedLedgerIds.length} টি মুছুন` : `Delete ${selectedLedgerIds.length}`}</span>
                    </button>
                  )}
                  {canDeleteAccounting && ledger.length > 0 && (
                    <button
                      onClick={() => setDeleteConfirm({show: true, ids: ledger.map(l => l.id)})}
                      className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all shadow-sm flex items-center gap-1 active:scale-95 ${isDark ? 'bg-red-500/10 text-red-400 hover:bg-red-500/20' : 'bg-red-50 text-red-600 hover:bg-red-100'}`}
                    >
                      <span>{lang === 'bn' ? 'সব মুছুন' : 'Delete All'}</span>
                    </button>
                  )}
                </div>
              </div>
              
              {/* Primary Tabs & Class Filter */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3 w-full sm:w-auto">
                {/* Tabs */}
                <div className={`flex p-1 rounded-2xl border w-full sm:w-auto shrink-0 ${isDark ? 'bg-slate-800 border-slate-700 shadow-inner' : 'bg-slate-100 border-slate-200/50 shadow-inner'}`}>
                  <button 
                    onClick={() => setHistoryTab('student_history')}
                    className={`flex-1 sm:flex-none text-center px-3 sm:px-5 py-2 sm:py-1.5 rounded-xl text-[10px] sm:text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap ${historyTab === 'student_history' ? (isDark ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-md border border-slate-200/50') : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    {lang === 'bn' ? 'শিক্ষার্থী ইতিহাস' : 'Student History'}
                  </button>
                  <button 
                    onClick={() => setHistoryTab('income_expense')}
                    className={`flex-1 sm:flex-none text-center px-3 sm:px-5 py-2 sm:py-1.5 rounded-xl text-[10px] sm:text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap ${historyTab === 'income_expense' ? (isDark ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-md border border-slate-200/50') : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    {lang === 'bn' ? 'আয় ব্যয় ইতিহাস' : 'Income & Expenses'}
                  </button>
                </div>

                {/* Filter Dropdowns container */}
                <div className={`grid ${historyTab === 'student_history' ? 'grid-cols-2' : 'grid-cols-1'} sm:flex sm:items-center gap-2 w-full sm:w-auto`}>
                  {historyTab === 'student_history' && (
                    <div className="relative w-full sm:w-auto">
                      <button
                        onClick={() => setShowClassFilterMenu(!showClassFilterMenu)}
                        className={`flex items-center justify-between sm:justify-start gap-2 h-9 w-full sm:w-auto px-4 rounded-xl text-[10px] font-black tracking-wider transition-all border outline-none shadow-sm ${
                          isDark 
                            ? 'bg-slate-900/50 border-slate-700/50 text-slate-400 hover:text-slate-200' 
                            : 'bg-white border-slate-200 text-slate-500 hover:text-slate-700 hover:border-blue-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <Filter size={12} className={selectedHistoryClass !== 'all' ? 'text-blue-500' : ''} />
                          <span className="truncate">
                            {selectedHistoryClass === 'all' ? (lang === 'bn' ? 'সব ক্লাস' : 'All Classes') : classes.find(c => c.id === selectedHistoryClass)?.class_name}
                          </span>
                        </div>
                        <ChevronDown size={12} className={`transition-transform duration-300 ${showClassFilterMenu ? 'rotate-180' : ''}`} />
                      </button>

                      <AnimatePresence>
                        {showClassFilterMenu && (
                          <>
                            <div 
                              className="fixed inset-0 z-[60]" 
                              onClick={() => setShowClassFilterMenu(false)}
                            />
                            <motion.div
                              initial={{ opacity: 0, y: 10, scale: 0.95 }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              exit={{ opacity: 0, y: 10, scale: 0.95 }}
                              transition={{ duration: 0.2, ease: "easeOut" }}
                              className={`absolute right-0 top-full mt-2 w-48 sm:w-56 z-[70] rounded-2xl border shadow-2xl overflow-hidden ${
                                isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-blue-900/10'
                              }`}
                            >
                              <div className="p-1.5 max-h-64 overflow-y-auto no-scrollbar">
                                <button
                                  onClick={() => { setSelectedHistoryClass('all'); setShowClassFilterMenu(false); }}
                                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[10px] font-black uppercase transition-all mb-1 ${
                                    selectedHistoryClass === 'all' 
                                      ? (isDark ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-50 text-blue-600 font-black')
                                      : (isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-50')
                                  }`}
                                >
                                  {lang === 'bn' ? 'সব ক্লাস' : 'All Classes'}
                                  {selectedHistoryClass === 'all' && <Check size={12} />}
                                </button>
                                
                                <div className={`h-px my-1 mx-2 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
                                
                                {classes.map(cls => (
                                  <button
                                    key={cls.id}
                                    onClick={() => { setSelectedHistoryClass(cls.id); setShowClassFilterMenu(false); }}
                                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[10px] font-black uppercase transition-all ${
                                      selectedHistoryClass === cls.id 
                                        ? (isDark ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-50 text-blue-600 font-black')
                                        : (isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-50')
                                    }`}
                                  >
                                    {cls.class_name}
                                    {selectedHistoryClass === cls.id && <Check size={12} />}
                                  </button>
                                ))}
                              </div>
                            </motion.div>
                          </>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Filter Inputs */}
                  <div className="relative w-full sm:w-auto">
                    {historyFilterType === 'month' ? (
                      <button
                        onClick={() => setShowMonthFilterMenu(!showMonthFilterMenu)}
                        className={`flex items-center justify-between sm:justify-start gap-2 h-9 w-full sm:w-auto px-4 rounded-xl text-[10px] font-black tracking-wider transition-all border outline-none shadow-sm ${
                          isDark 
                            ? 'bg-slate-900/50 border-slate-700/50 text-slate-400 hover:text-slate-200' 
                            : 'bg-white border-slate-200 text-slate-500 hover:text-slate-700 hover:border-blue-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <Calendar size={12} className={selectedHistoryMonth !== 'all' ? 'text-blue-500' : ''} />
                          <span className="truncate">
                            {selectedHistoryMonth === 'all' 
                              ? (lang === 'bn' ? 'সব মাস' : 'All Months') 
                              : formatMonth(selectedHistoryMonth, lang)}
                          </span>
                        </div>
                        <ChevronDown size={12} className={`transition-transform duration-300 ${showMonthFilterMenu ? 'rotate-180' : ''}`} />
                      </button>
                    ) : (
                      <SmartDatePicker
                        value={selectedHistoryDate}
                        onChange={setSelectedHistoryDate}
                        lang={lang}
                        isDark={isDark}
                      />
                    )}

                    <AnimatePresence>
                      {showMonthFilterMenu && (
                        <>
                          <div 
                            className="fixed inset-0 z-[60]" 
                            onClick={() => setShowMonthFilterMenu(false)}
                          />
                          <motion.div
                            initial={{ opacity: 0, y: 10, scale: 0.95 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: 10, scale: 0.95 }}
                            transition={{ duration: 0.2, ease: "easeOut" }}
                            className={`absolute right-0 top-full mt-2 w-48 sm:w-56 z-[70] rounded-2xl border shadow-2xl overflow-hidden ${
                              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100 shadow-blue-900/10'
                            }`}
                          >
                            <div className="p-1.5 max-h-64 overflow-y-auto no-scrollbar">
                              <button
                                onClick={() => { setSelectedHistoryMonth('all'); setShowMonthFilterMenu(false); }}
                                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[10px] font-black uppercase transition-all mb-1 ${
                                  selectedHistoryMonth === 'all' 
                                    ? (isDark ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-50 text-blue-600 font-black')
                                    : (isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-50')
                                }`}
                              >
                                {lang === 'bn' ? 'সব মাস' : 'All Months'}
                                {selectedHistoryMonth === 'all' && <Check size={12} />}
                              </button>
                              
                              <div className={`h-px my-1 mx-2 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
                              
                              {uniqueMonths.length === 0 ? (
                                <div className="px-3 py-2.5 text-[10px] text-slate-400 font-bold text-center">
                                  {lang === 'bn' ? 'কোনো মাস নেই' : 'No months found'}
                                </div>
                              ) : (
                                uniqueMonths.map(m => (
                                  <button
                                    key={m}
                                    onClick={() => { setSelectedHistoryMonth(m); setShowMonthFilterMenu(false); }}
                                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[10px] font-black uppercase transition-all ${
                                      selectedHistoryMonth === m 
                                        ? (isDark ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-50 text-blue-600 font-black')
                                        : (isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-50')
                                    }`}
                                  >
                                    {formatMonth(m, lang)}
                                    {selectedHistoryMonth === m && <Check size={12} />}
                                  </button>
                                ))
                              )}
                            </div>
                          </motion.div>
                        </>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>
            </div>

            {/* Sub Filters - Income/Expense Only */}
            {historyTab === 'income_expense' && (
              <div className="flex justify-start sm:justify-end pt-2 sm:border-t border-slate-200 dark:border-slate-800">
                <div className={`flex p-1 rounded-2xl border w-full sm:w-auto overflow-x-auto no-scrollbar snap-x ${isDark ? 'bg-slate-800 border-slate-700 shadow-inner' : 'bg-slate-100 border-slate-200/50 shadow-inner'}`}>
                  <button 
                    onClick={() => setLedgerFilter('all')}
                    className={`flex-1 sm:flex-none px-6 py-2 sm:py-1.5 rounded-xl text-[11px] sm:text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap snap-start ${ledgerFilter === 'all' ? (isDark ? 'bg-slate-900 text-blue-400 shadow-sm border border-slate-700/50' : 'bg-white text-[#2563EB] shadow-md border border-slate-200/50') : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    {lang === 'bn' ? 'সব' : 'All'}
                  </button>
                  <button 
                    onClick={() => setLedgerFilter('income')}
                    className={`flex-1 sm:flex-none px-6 py-2 sm:py-1.5 rounded-xl text-[11px] sm:text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap snap-start ${ledgerFilter === 'income' ? (isDark ? 'bg-slate-900 text-emerald-400 shadow-sm border border-slate-700/50' : 'bg-white text-emerald-500 shadow-md border border-slate-200/50') : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    {lang === 'bn' ? 'আয়' : 'Income'}
                  </button>
                  <button 
                    onClick={() => setLedgerFilter('expense')}
                    className={`flex-1 sm:flex-none px-6 py-2 sm:py-1.5 rounded-xl text-[11px] sm:text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap snap-start ${ledgerFilter === 'expense' ? (isDark ? 'bg-slate-900 text-red-400 shadow-sm border border-slate-700/50' : 'bg-white text-red-500 shadow-md border border-slate-200/50') : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    {lang === 'bn' ? 'ব্যয়' : 'Expense'}
                  </button>
                </div>
              </div>
            )}
          </div>
          
          {loading ? (
            <div className="flex justify-center py-20"><Loader2 className="animate-spin text-[#2563EB]" size={32} /></div>
          ) : ledger.length > 0 ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
              {ledger.filter(e => {
                const category = e.category || '';
                const description = e.description || '';
                const transactionDate = e.transaction_date || '';

                if (historyFilterType === 'month') {
                  if (selectedHistoryMonth !== 'all') {
                    const isMatchByDate = transactionDate.startsWith(selectedHistoryMonth);
                    
                    // For student fees, also match if the month is mentioned in the description
                    const isStudentFee = category === 'Student Fee' || description.includes('FEE_ID:');
                    const isMatchByDesc = isStudentFee && description.includes(selectedHistoryMonth);
                    
                    if (!isMatchByDate && !isMatchByDesc) {
                      return false;
                    }
                  }
                } else {
                  // Daily Filter
                  if (transactionDate !== selectedHistoryDate) {
                    return false;
                  }
                }
                const isStudent = 
                  (category === 'Student Fee' || 
                  category.includes('Fee') || 
                  (category.includes('ফি') && !SCHOOL_INCOME_CATEGORIES.includes(category) && !MADRASAH_INCOME_CATEGORIES.includes(category)) || 
                  category.includes('ভর্তি') || 
                  category.includes('Admission') ||
                  description.includes('FEE_ID:') ||
                  (description.includes('(') && description.includes('|') && description.includes(')')) ||
                  (description.includes('Roll:') || description.includes('রোল:')) ||
                  (description.includes('Month:') || description.includes('মাস:'))) &&
                  category !== 'donation' && category !== 'donations';
                if (historyTab === 'student_history') {
                   if (!isStudent) return false;
                   if (selectedHistoryClass !== 'all') {
                      const className = classes.find(c => c.id === selectedHistoryClass)?.class_name;
                      if (className && !e.description?.includes(`${className} |`)) { 
                        // Exact match for class name within the identifier section
                        return false; 
                      }
                   }
                   return true;
                }
                if (historyTab === 'income_expense') {
                   if (isStudent) return false;
                   if (ledgerFilter !== 'all' && e.type !== ledgerFilter) return false;
                   return true;
                }
                return true;
              }).map(entry => {
                let displayName = entry.category;
                let details = '';
                let feeType = '';
                const entryVoucherNo = extractVoucherNo(entry.description);
                const rawDescription = stripVoucherTag((entry.description || '').split(' || FEE_ID: ')[0]);
                const cleanDescription = stripVoucherTag(rawDescription.split(' {')[0]);

                const isStudentDisplay = 
                  (entry.category === 'Student Fee' || 
                  entry.category?.includes('Fee') || 
                  entry.category?.includes('ফি') || 
                  entry.category?.includes('ভর্তি') || 
                  entry.category?.includes('Admission') ||
                  entry.description?.includes('FEE_ID:') ||
                  (entry.description?.includes('(') && entry.description?.includes('|') && entry.description?.includes(')'))) &&
                  entry.category !== 'donation' && entry.category !== 'donations';

                if (entry.category === 'donation' || entry.category === 'donations') {
                  const donationParts = cleanDescription.split(' {');
                  const mainDesc = donationParts[0];
                  // Extract donor name and receipt from "[DONATION:XXX] Donor Name - Fund"
                  const donorMatch = mainDesc.match(/\[DONATION:(.*?)\]\s*(.*)/);
                  if (donorMatch) {
                    feeType = lang === 'bn' ? `রশিদ: ${donorMatch[1]}` : `Receipt: ${donorMatch[1]}`;
                    displayName = donorMatch[2];
                  } else {
                    displayName = mainDesc;
                  }
                  details = lang === 'bn' ? 'অনুদান' : 'Donation';
                } else if (isStudentDisplay) {
                  // Try to find Fee Type and Details in description
                  // Expected format often: "Monthly Fee - Student Name (Details)" or similar
                  const parts = cleanDescription.split(' - ');
                  if (parts.length >= 2) {
                    feeType = parts[0];
                    const nameAndDetails = parts.slice(1).join(' - ');
                    
                    // Regex for "Name (Details)"
                    const match = nameAndDetails.match(/^(.*?)\s*(\(.*)$/);
                    if (match) {
                      displayName = match[1];
                      details = match[2].trim();
                    } else {
                      displayName = nameAndDetails;
                      details = ''; // Reset details if no parenthesis match
                    }
                  } else {
                    // Fallback if no " - " separator
                    feeType = entry.category;
                    displayName = cleanDescription;
                  }
                }
                
                // Robust date formatter for Safari/iOS
                const formatDate = (dateStr: string) => {
                  if (!dateStr) return '';
                  try {
                    // Replace dashes with slashes for better Safari compatibility if needed, 
                    // but usually T00:00:00 works if handled correctly.
                    // Let's normalize it.
                    const normalized = dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00`;
                    const date = new Date(normalized);
                    if (isNaN(date.getTime())) return dateStr; // Fallback to raw string
                    return date.toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' });
                  } catch (e) {
                    return dateStr;
                  }
                };

                return (
                  <div key={entry.id} className={`group p-4 sm:p-5 rounded-[2rem] sm:rounded-[2.5rem] border transition-all flex flex-col gap-4 shadow-sm hover:shadow-xl active:scale-[0.98] min-w-0 ${isDark ? 'bg-slate-900 border-slate-800 hover:border-slate-700' : 'bg-white border-slate-100 hover:border-blue-100'}`}>
                    <div className="flex items-start gap-4 w-full min-w-0">
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="pt-1">
                          <input 
                             type="checkbox" 
                             checked={selectedLedgerIds.includes(entry.id)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedLedgerIds([...selectedLedgerIds, entry.id]);
                              } else {
                                setSelectedLedgerIds(selectedLedgerIds.filter(id => id !== entry.id));
                              }
                            }}
                            className={`w-5 h-5 rounded-lg border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer ${isDark ? 'bg-slate-800 border-slate-600' : ''}`}
                          />
                        </div>
                        <div className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center shrink-0 shadow-inner border transition-all group-hover:scale-105 ${entry.type === 'income' ? (isDark ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-emerald-50 text-emerald-600 border-emerald-100') : (isDark ? 'bg-red-500/10 text-red-400 border-red-500/20' : 'bg-red-50 text-red-600 border-red-100')}`}>
                          {entry.type === 'income' ? <ArrowUpCircle size={24} className="sm:w-7 sm:h-7" /> : <ArrowDownCircle size={24} className="sm:w-7 sm:h-7" />}
                        </div>
                      </div>
                      
                      <div className="flex-1 min-w-0 py-0.5">
                        <div className="flex flex-col gap-1">
                          <h5 className={`font-black font-noto text-sm sm:text-base leading-snug break-words line-clamp-2 ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                            {displayName}
                          </h5>
                          
                          <div className="flex flex-wrap items-center gap-2">
                            {(entry.category === 'Student Fee' || entry.category === 'donation' || entry.category === 'donations') ? (
                              <>
                                <span className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-50 text-blue-600'}`}>
                                  {feeType}
                                </span>
                                <span className="text-[10px] text-slate-500 font-bold break-words italic">{details}</span>
                              </>
                            ) : (
                              <span className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'}`}>
                                {entry.category}
                              </span>
                            )}
                            {entryVoucherNo && (
                              <span className={`px-2 py-0.5 rounded-md text-[9px] font-black tracking-wider ${isDark ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30' : 'bg-indigo-50 text-indigo-700 border border-indigo-200/80'}`}>
                                {lang === 'bn' ? `ভাউচার/সিরিয়াল: #${entryVoucherNo}` : `Voucher/SL: #${entryVoucherNo}`}
                              </span>
                            )}
                          </div>

                          {cleanDescription && cleanDescription !== entry.category && entry.category !== 'Student Fee' && entry.category !== 'donation' && entry.category !== 'donations' && (
                            <p className="text-[10px] text-slate-400 font-medium font-noto leading-tight mt-1 break-words italic">
                              {cleanDescription}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className={`flex items-center justify-between gap-2 pt-4 border-t ${isDark ? 'border-slate-800' : 'border-slate-50'}`}>
                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-black uppercase tracking-widest">
                          <Clock size={12} className="text-slate-300" />
                          {formatDate(entry.transaction_date)}
                        </div>
                        <p className={`text-xl sm:text-2xl font-black mt-1 ${entry.type === 'income' ? (isDark ? 'text-emerald-400' : 'text-emerald-600') : (isDark ? 'text-red-400' : 'text-red-600')}`}>
                          {entry.type === 'income' ? '+' : '-'} ৳{(Number(entry?.amount) || 0).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}
                        </p>
                      </div>
                      
                      <div className="flex items-center gap-2 shrink-0">
                        {!isStudentDisplay && (
                          <button
                            type="button"
                            onClick={() => handleDownloadVoucherPDF(entry)}
                            disabled={downloadingVoucherId === entry.id}
                            className={`px-3.5 py-2.5 rounded-xl text-[11px] font-black tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-60 ${isDark ? 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/20' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200/80'}`}
                            title={lang === 'bn' ? 'ভাউচার PDF ডাউনলোড করুন' : 'Download Voucher PDF'}
                          >
                            {downloadingVoucherId === entry.id ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Download size={14} />
                            )}
                            <span>{lang === 'bn' ? 'ভাউচার PDF' : 'Voucher PDF'}</span>
                          </button>
                        )}
                        {canDeleteAccounting && (
                          <button 
                             onClick={() => setDeleteConfirm({show: true, ids: [entry.id]})}
                            className={`px-5 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all flex items-center justify-center shadow-sm active:scale-95 ${isDark ? 'bg-red-500/10 text-red-400 hover:bg-red-500/20' : 'bg-red-50 text-red-600 hover:bg-red-100 border border-red-100'}`}
                          >
                            {lang === 'bn' ? 'মুছুন' : 'Delete'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className={`text-center py-32 rounded-[3rem] border-2 border-dashed flex flex-col items-center justify-center ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
               <div className={`w-16 h-16 rounded-full flex items-center justify-center mb-4 ${isDark ? 'bg-slate-800 text-slate-700' : 'bg-slate-100 text-slate-300'}`}>
                  <FileText size={32} />
               </div>
               <p className="text-xs font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'কোনো লেনদেন পাওয়া যায়নি' : 'No transactions found'}</p>
            </div>
          )}
        </div>
      </div>

      <div className={activeTab === 'add-ledger' ? 'block' : 'hidden'}>
        <div className="space-y-5 animate-in slide-in-from-bottom-5 max-w-xl mx-auto px-1 sm:px-2">
          {/* Compact Main Entry Card */}
          <div className={`rounded-[2.2rem] p-5 sm:p-7 space-y-5 border shadow-bubble ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
            {/* Header with Settings Icon */}
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className={`text-base sm:text-lg font-black font-noto leading-tight ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                  {lang === 'bn' ? 'দৈনিক আয় ও ব্যয় এন্ট্রি' : 'Daily Income & Expense'}
                </h3>
                <p className="text-[10px] text-slate-400 font-bold mt-0.5 font-noto">
                  {lang === 'bn'
                    ? 'প্রয়োজনীয় খাত নির্বাচন করে একসাথে সংরক্ষণ করুন'
                    : 'Select categories and save transactions in one batch'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSettingsCatType(type);
                  setShowCategoryDropdown(false);
                  setShowCategorySettingsModal(true);
                }}
                title={lang === 'bn' ? 'খাত সেটিংস' : 'Category Settings'}
                className={`w-10 h-10 rounded-2xl border flex items-center justify-center transition-all active:scale-95 shrink-0 ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-300 hover:text-blue-400 hover:border-blue-500/40'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-[#2563EB] hover:border-blue-200 hover:bg-blue-50/60'
                }`}
              >
                <Settings size={18} />
              </button>
            </div>

            {/* 1. Income / Expense Toggle & Date Row */}
            <div className="space-y-3">
              <div className={`flex p-1 rounded-2xl border ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-100/90 border-slate-200/70'}`}>
                <button
                  type="button"
                  onClick={() => handleSwitchLedgerType('income')}
                  className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 ${
                    type === 'income'
                      ? (isDark ? 'bg-slate-900 text-emerald-400 shadow-sm border border-emerald-500/30' : 'bg-white text-emerald-600 shadow-sm border border-emerald-200/70')
                      : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>{lang === 'bn' ? 'আয় (Income)' : 'Income'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchLedgerType('expense')}
                  className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 ${
                    type === 'expense'
                      ? (isDark ? 'bg-slate-900 text-rose-400 shadow-sm border border-rose-500/30' : 'bg-white text-rose-600 shadow-sm border border-rose-200/70')
                      : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                  <span>{lang === 'bn' ? 'ব্যয় (Expense)' : 'Expense'}</span>
                </button>
              </div>

              <SmartDatePicker
                label={lang === 'bn' ? 'লেনদেনের তারিখ' : 'Transaction Date'}
                value={transactionDate}
                onChange={setTransactionDate}
                lang={lang}
                isDark={isDark}
              />

              <div>
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1.5 block font-noto">
                  {lang === 'bn' ? 'ভাউচার নাম্বার (ঐচ্ছিক)' : 'Voucher No. (Optional)'}
                </label>
                <div className="relative">
                  <Hash size={15} className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${isDark ? 'text-indigo-400' : 'text-indigo-500'}`} />
                  <input
                    type="text"
                    value={voucherNo}
                    onChange={(e) => setVoucherNo(e.target.value)}
                    placeholder={lang === 'bn' ? 'যেমন: V-101 বা 0045 (না দিলেও চলবে)' : 'e.g., V-101 or 0045 (optional)'}
                    className={`w-full h-12 pl-9 pr-4 rounded-2xl border font-bold font-noto text-xs sm:text-sm outline-none transition-all ${
                      isDark
                        ? 'bg-slate-800/80 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-blue-500'
                        : 'bg-slate-50 border-slate-200 text-slate-700 placeholder:text-slate-400 focus:border-blue-400 focus:bg-white'
                    }`}
                  />
                </div>
              </div>
            </div>

            {/* 2. Multi-Select Category Dropdown */}
            <div className="relative">
              <label className="text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1.5 block font-noto">
                {lang === 'bn' ? 'খাত নির্বাচন করুন' : 'Select Categories'}
              </label>
              <button
                type="button"
                onClick={() => setShowCategoryDropdown(prev => !prev)}
                className={`w-full h-13 px-4 rounded-2xl border flex items-center justify-between gap-2 font-black text-xs sm:text-sm transition-all ${
                  showCategoryDropdown
                    ? (isDark ? 'bg-slate-800 border-blue-500/60 text-slate-100' : 'bg-white border-blue-400 text-slate-800 ring-2 ring-blue-500/10')
                    : (isDark ? 'bg-slate-800/80 border-slate-700 text-slate-200 hover:border-slate-600' : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-300')
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Tag size={15} className={type === 'income' ? 'text-emerald-500 shrink-0' : 'text-rose-500 shrink-0'} />
                  {selectedCategories.length === 0 ? (
                    <span className="text-slate-400 font-bold font-noto truncate">
                      {lang === 'bn' ? 'খাত নির্বাচন করুন (এক বা একাধিক)...' : 'Select one or more categories...'}
                    </span>
                  ) : (
                    <span className={`font-black font-noto truncate ${type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {lang === 'bn'
                        ? `${selectedCategories.length} টি খাত নির্বাচিত`
                        : `${selectedCategories.length} categor${selectedCategories.length === 1 ? 'y' : 'ies'} selected`}
                    </span>
                  )}
                </div>
                <ChevronDown
                  size={16}
                  className={`text-slate-400 shrink-0 transition-transform duration-200 ${showCategoryDropdown ? 'rotate-180' : ''}`}
                />
              </button>

              {showCategoryDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setShowCategoryDropdown(false)}
                  />
                  <div className={`absolute left-0 right-0 top-full mt-2 z-40 rounded-2xl border shadow-xl overflow-hidden animate-in fade-in slide-in-from-top-1 duration-150 ${
                    isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
                  }`}>
                    <div className="max-h-60 overflow-y-auto p-2 space-y-1">
                      {activeCategoryList.length === 0 ? (
                        <div className="py-5 text-center text-xs font-bold text-slate-400 font-noto">
                          {lang === 'bn' ? 'কোনো খাত নেই। নতুন খাত যোগ করুন।' : 'No categories found. Add a new one.'}
                        </div>
                      ) : (
                        activeCategoryList.map((catItem) => {
                          const isSelected = selectedCategories.includes(catItem.name);
                          return (
                            <button
                              key={catItem.name}
                              type="button"
                              onClick={() => toggleSelectCategory(catItem)}
                              className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2 text-left transition-all ${
                                isSelected
                                  ? type === 'income'
                                    ? (isDark ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-50 text-emerald-700')
                                    : (isDark ? 'bg-rose-500/15 text-rose-300' : 'bg-rose-50 text-rose-700')
                                  : (isDark ? 'text-slate-200 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-50')
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {isSelected ? (
                                  <CheckCircle2
                                    size={17}
                                    className={type === 'income' ? 'text-emerald-500 shrink-0' : 'text-rose-500 shrink-0'}
                                  />
                                ) : (
                                  <span className={`w-[17px] h-[17px] rounded-full border-2 shrink-0 ${isDark ? 'border-slate-600' : 'border-slate-300'}`} />
                                )}
                                <span className="text-xs sm:text-sm font-bold font-noto truncate">
                                  {catItem.name}
                                </span>
                              </div>
                              {catItem.defaultAmount && catItem.defaultAmount > 0 && (
                                <span className={`text-[10px] font-mono font-black px-2 py-0.5 rounded-lg shrink-0 ${
                                  isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                                }`}>
                                  ৳{(Number(catItem.defaultAmount) || 0).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>

                    <div className={`p-2 border-t ${isDark ? 'border-slate-800 bg-slate-900/90' : 'border-slate-100 bg-slate-50/70'}`}>
                      <button
                        type="button"
                        onClick={() => {
                          setShowCategoryDropdown(false);
                          setSettingsCatType(type);
                          setShowCategorySettingsModal(true);
                        }}
                        className={`w-full py-2 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all ${
                          isDark ? 'text-blue-400 hover:bg-blue-500/10' : 'text-[#2563EB] hover:bg-blue-50'
                        }`}
                      >
                        <Plus size={14} />
                        <span className="font-noto">{lang === 'bn' ? 'নতুন খাত যোগ করুন' : 'Add New Category'}</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* 3. Selected Categories Amount & Note Cards (Only selected!) */}
            {selectedCategories.length > 0 && (
              <div className="space-y-3">
                {selectedCategories.map((catName) => {
                  const draftKey = `${type}::${catName}`;
                  const draft = draftEntries[draftKey] || { amount: '', note: '' };

                  return (
                    <div
                      key={draftKey}
                      className={`p-3.5 sm:p-4 rounded-2xl border space-y-3 transition-all ${
                        type === 'income'
                          ? (isDark ? 'bg-emerald-500/5 border-emerald-500/25' : 'bg-emerald-50/40 border-emerald-200/80')
                          : (isDark ? 'bg-rose-500/5 border-rose-500/25' : 'bg-rose-50/40 border-rose-200/80')
                      }`}
                    >
                      {/* Top Row: Category Name + Remove Button */}
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs sm:text-sm font-black font-noto leading-snug break-words ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                          {catName}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedCategories(prev => prev.filter(c => c !== catName))}
                          title={lang === 'bn' ? 'সরান' : 'Remove'}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                            isDark ? 'text-slate-400 hover:text-rose-400 hover:bg-slate-800' : 'text-slate-400 hover:text-rose-600 hover:bg-white'
                          }`}
                        >
                          <X size={15} />
                        </button>
                      </div>

                      {/* Inputs Row: Full width stacked on mobile, 5/7 split on sm+ */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-5 relative">
                          <span className={`absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-black ${
                            type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}>
                            ৳
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={draft.amount}
                            onChange={(e) => updateDraftEntry(type, catName, 'amount', e.target.value)}
                            placeholder={lang === 'bn' ? 'টাকার পরিমাণ' : 'Amount'}
                            className={`w-full h-11 sm:h-12 pl-8 pr-3.5 rounded-xl border font-black font-mono tabular-nums text-sm sm:text-base text-right outline-none transition-all ${
                              isDark
                                ? 'bg-slate-900 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-blue-500'
                                : 'bg-white border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-blue-400'
                            }`}
                          />
                        </div>

                        <div className="sm:col-span-7">
                          <input
                            type="text"
                            value={draft.note}
                            onChange={(e) => updateDraftEntry(type, catName, 'note', e.target.value)}
                            placeholder={lang === 'bn' ? 'বিবরণ লিখুন (ঐচ্ছিক)...' : 'Add a note (optional)...'}
                            className={`w-full h-11 sm:h-12 px-3.5 rounded-xl border font-bold font-noto text-xs sm:text-sm outline-none transition-all ${
                              isDark
                                ? 'bg-slate-900 border-slate-700 text-slate-200 placeholder:text-slate-500 focus:border-blue-500'
                                : 'bg-white border-slate-200 text-slate-700 placeholder:text-slate-400 focus:border-blue-400'
                            }`}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 4. Live Total Summary Bar & Save Button */}
            <div className="space-y-3 pt-1">
              <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-2 ${
                isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-slate-50 border-slate-200/80'
              }`}>
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400 font-noto">
                  {lang === 'bn'
                    ? `নির্বাচিত খাত (${selectedCategories.length} টি) • সর্বমোট:`
                    : `Selected (${selectedCategories.length}) • Total:`}
                </span>
                <span className={`text-base sm:text-lg font-black font-mono tabular-nums ${
                  type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}>
                  ৳ {(Number(totalSelectedAmount) || 0).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}
                </span>
              </div>

              <button
                type="button"
                onClick={handleBatchSaveLedger}
                disabled={isSaving || selectedCategories.length === 0 || totalSelectedAmount <= 0}
                className="w-full h-13 rounded-2xl bg-[#2563EB] hover:bg-blue-700 text-white font-black flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-all text-sm disabled:opacity-45 disabled:active:scale-100"
              >
                {isSaving ? (
                  <Loader2 className="animate-spin" size={18} />
                ) : (
                  <>
                    <Save size={17} />
                    <span className="font-noto">{lang === 'bn' ? 'সংরক্ষণ করুন' : 'Save Transactions'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
      </div>

  {/* ADD LEDGER MODAL REMOVED */}

      {/* Floating Action Button for New Transaction removed as per request */}
      
      {deleteConfirm.show && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-in fade-in">
          <div className={`w-full max-w-sm rounded-[2rem] p-6 shadow-2xl ${isDark ? 'bg-slate-900 border border-slate-800' : 'bg-white'}`}>
            <div className="flex flex-col items-center text-center mb-6">
              <div className={`w-16 h-16 rounded-full flex items-center justify-center mb-4 ${isDark ? 'bg-red-500/20 text-red-400' : 'bg-red-100 text-red-500'}`}>
                <Trash2 size={32} />
              </div>
              <h3 className={`text-xl font-black mb-2 ${isDark ? 'text-white' : 'text-slate-800'}`}>
                {lang === 'bn' ? 'নিশ্চিত করুন' : 'Confirm Deletion'}
              </h3>
              <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {lang === 'bn' 
                  ? `আপনি কি নিশ্চিত যে আপনি ${deleteConfirm.ids.length} টি লেনদেন মুছে ফেলতে চান? এই কাজ বাতিল করা যাবে না।` 
                  : `Are you sure you want to delete ${deleteConfirm.ids.length} record(s)? This action cannot be undone.`}
              </p>
            </div>
            <div className="flex gap-3">
              <button 
                onClick={() => setDeleteConfirm({show: false, ids: []})}
                className={`flex-1 py-3 rounded-xl font-bold transition-all ${isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button 
                onClick={handleDeleteLedger}
                disabled={isSaving}
                className="flex-1 py-3 rounded-xl font-bold bg-red-500 text-white hover:bg-red-600 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isSaving ? <Loader2 size={18} className="animate-spin" /> : (lang === 'bn' ? 'মুছে ফেলুন' : 'Delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* State-Driven Sync & Repair Modal */}
      {syncModal.show && (
        <div id="sync-repair-modal" className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-300">
          <div id="sync-repair-modal-content" className={`w-full max-w-md rounded-[2.5rem] p-8 shadow-2xl transition-all duration-300 transform scale-100 ${
            isDark 
              ? 'bg-slate-900/95 border border-slate-800 text-slate-100 shadow-blue-950/20' 
              : 'bg-white text-slate-800 shadow-indigo-900/10'
          }`}>
            
            {/* Step 1: CONFIRM */}
            {syncModal.step === 'confirm' && (
              <div id="sync-step-confirm" className="space-y-6">
                <div className="flex flex-col items-center text-center">
                  <div className={`w-20 h-20 rounded-full flex items-center justify-center mb-5 ${
                    isDark ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20' : 'bg-indigo-50 text-indigo-600'
                  }`}>
                    <Database size={38} className="animate-pulse" />
                  </div>
                  <h3 className={`text-2xl font-black font-noto tracking-tight ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                    {lang === 'bn' ? 'ডাটা সিঙ্ক ও মেরামত' : 'Data Sync & Repair'}
                  </h3>
                  <p className={`text-xs font-bold uppercase tracking-widest mt-1 ${isDark ? 'text-indigo-400' : 'text-[#2563EB]'}`}>
                    {lang === 'bn' ? 'ডাটাবেজ অসংগতি সংশোধন' : 'Database Inconsistency repair'}
                  </p>
                  
                  <div className={`mt-6 p-5 rounded-2xl text-left border text-sm leading-relaxed ${
                    isDark ? 'bg-slate-800/50 border-slate-700/50 text-slate-300' : 'bg-slate-50 border-slate-100 text-slate-600'
                  }`}>
                    <div className="flex gap-2.5 items-start">
                      <AlertCircle className="text-amber-500 shrink-0 mt-0.5" size={18} />
                      <p className="font-semibold text-xs sm:text-sm font-noto">
                        {lang === 'bn' 
                          ? 'লেনদেন ইতিহাস ছাড়া কোনো ফি ডাটা (Paid status) থাকলে এই প্রক্রিয়াটি তা স্বয়ংক্রিয়ভাবে শনাক্ত করবে এবং অতিরিক্ত বা অনাথ ডাটাগুলো মুছে দিয়ে ডাটাবেজ সচল রাখবে।'
                          : 'This process automatically scans your database, detects paid/fee records that do not have matching financial transaction history, and deletes them to keep your data perfectly consistent.'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex gap-3 pt-2">
                  <button 
                    id="btn-sync-cancel"
                    onClick={() => setSyncModal({ show: false, step: 'confirm' })}
                    className={`flex-1 py-3.5 rounded-2xl font-black transition-all text-xs uppercase tracking-wider border active:scale-95 ${
                      isDark 
                        ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700' 
                        : 'bg-slate-100 text-slate-600 border-slate-200/50 hover:bg-slate-200'
                    }`}
                  >
                    {lang === 'bn' ? 'বাতিল করুন' : 'Cancel'}
                  </button>
                  <button 
                    id="btn-sync-proceed"
                    onClick={handleSyncAndRepairFees}
                    className={`flex-1 py-3.5 rounded-2xl font-black text-white transition-all text-xs uppercase tracking-wider bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700 active:scale-95 shadow-md hover:shadow-lg`}
                  >
                    {lang === 'bn' ? 'শুরু করুন' : 'Begin Repair'}
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: LOADING */}
            {syncModal.step === 'loading' && (
              <div id="sync-step-loading" className="py-6 flex flex-col items-center justify-center text-center space-y-6">
                <div className="relative flex items-center justify-center">
                  <div className="w-24 h-24 rounded-full border-4 border-indigo-500/10 animate-ping absolute" />
                  <div className={`w-20 h-20 rounded-full flex items-center justify-center ${
                    isDark ? 'bg-indigo-500/10 text-indigo-400' : 'bg-indigo-50 text-indigo-600'
                  }`}>
                    <Loader2 size={38} className="animate-spin" />
                  </div>
                </div>
                
                <div className="space-y-2">
                  <h3 className={`text-xl font-black font-noto ${isDark ? 'text-white' : 'text-slate-800'}`}>
                    {lang === 'bn' ? 'ডাটা মেরামত করা হচ্ছে...' : 'Repairing Database...'}
                  </h3>
                  <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'} max-w-xs mx-auto leading-relaxed font-noto`}>
                    {lang === 'bn' 
                      ? 'ডাটাবেজ স্ক্যান করে অসংগতিপূর্ণ বা অনাথ ফি রেকর্ডগুলো মুছে ফেলা হচ্ছে। অনুগ্রহ করে উইন্ডোটি বন্ধ করবেন না।' 
                      : 'Scanning and removing orphaned student fee entries to restore structural integrity. Please do not close this window.'}
                  </p>
                </div>
              </div>
            )}

            {/* Step 3: SUCCESS */}
            {syncModal.step === 'success' && (
              <div id="sync-step-success" className="space-y-6">
                <div className="flex flex-col items-center text-center">
                  <div className="w-20 h-20 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 flex items-center justify-center mb-5 animate-bounce">
                    <CheckCircle2 size={38} />
                  </div>
                  
                  <h3 className={`text-2xl font-black font-noto ${isDark ? 'text-white' : 'text-[#065F46]'}`}>
                    {lang === 'bn' ? 'মেরামত সম্পন্ন!' : 'Repair Completed!'}
                  </h3>
                  <p className={`text-xs font-bold uppercase tracking-widest mt-1 text-emerald-500`}>
                    {lang === 'bn' ? 'ডাটাবেজ এখন সচল' : 'Database is fully sync\'d'}
                  </p>

                  <div className={`w-full mt-6 p-5 rounded-2xl border text-left ${
                    isDark ? 'bg-slate-800/40 border-slate-700/50 text-slate-300' : 'bg-emerald-50/50 border-emerald-100 text-emerald-900 font-medium'
                  }`}>
                    <div className="space-y-3 font-noto text-xs sm:text-sm">
                      <div className="flex justify-between items-center pb-2 border-b border-dashed border-slate-700/20">
                        <span className="font-bold">{lang === 'bn' ? 'সংশোধিত রেকর্ড:' : 'Repaired Records:'}</span>
                        <span className="font-extrabold text-base px-2 py-0.5 rounded-lg bg-emerald-500/10 text-emerald-500">
                          {syncModal.deletedCount ?? 0}
                        </span>
                      </div>
                      <p className="leading-relaxed text-xs">
                        {syncModal.message || (lang === 'bn' 
                          ? 'ডাটাবেজ থেকে অনাথ ফি ডাটা সফলভাবে পরিষ্কার করা হয়েছে এবং ক্যাশ রিফ্রেশ করা হয়েছে।' 
                          : 'Successfully cleaned up orphaned/inconsistent student fee records and invalidated matching app cache patterns.')}
                      </p>
                    </div>
                  </div>
                </div>

                <button 
                  id="btn-sync-success-close"
                  onClick={() => setSyncModal({ show: false, step: 'confirm' })}
                  className="w-full py-3.5 bg-emerald-500 text-white font-black rounded-2xl shadow-lg hover:bg-emerald-600 active:scale-95 transition-all text-xs uppercase tracking-wider"
                >
                  {lang === 'bn' ? 'দারুণ! বন্ধ করুন' : 'Awesome, Close'}
                </button>
              </div>
            )}

            {/* Step 4: ERROR */}
            {syncModal.step === 'error' && (
              <div id="sync-step-error" className="space-y-6">
                <div className="flex flex-col items-center text-center">
                  <div className="w-20 h-20 rounded-full bg-rose-500/10 text-rose-500 border border-rose-500/20 flex items-center justify-center mb-5 animate-pulse">
                    <AlertCircle size={38} />
                  </div>
                  
                  <h3 className={`text-2xl font-black font-noto ${isDark ? 'text-white' : 'text-[#991B1B]'}`}>
                    {lang === 'bn' ? 'সংশোধন ব্যর্থ হয়েছে' : 'Repair Failed'}
                  </h3>
                  
                  <div className={`mt-6 p-5 rounded-2xl border text-left w-full ${
                    isDark ? 'bg-slate-800/40 border-slate-700/50 text-rose-400' : 'bg-rose-50 border-rose-100 text-rose-700 font-semibold'
                  }`}>
                    <p className="font-mono text-xs break-all">
                      {syncModal.message || 'Unknown database exception occurred.'}
                    </p>
                  </div>
                </div>

                <div className="flex gap-3">
                  <button 
                    id="btn-sync-error-retry"
                    onClick={handleSyncAndRepairFees}
                    className="flex-1 py-3.5 bg-rose-500 text-white font-black rounded-2xl hover:bg-rose-600 active:scale-95 transition-all text-xs uppercase tracking-wider font-bold"
                  >
                    {lang === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
                  </button>
                  <button 
                    id="btn-sync-error-close"
                    onClick={() => setSyncModal({ show: false, step: 'confirm' })}
                    className={`flex-1 py-3.5 rounded-2xl font-black transition-all text-xs uppercase tracking-wider border active:scale-95 ${
                      isDark ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 border-slate-200/50 hover:bg-slate-200'
                    }`}
                  >
                    {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>
      )}

      {/* Category Settings Popup Modal */}
      {showCategorySettingsModal && (
        <div
          className="fixed inset-0 z-[135] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-in fade-in"
          onClick={() => {
            cancelEditCategory();
            setShowCategorySettingsModal(false);
          }}
        >
          <div
            className={`w-full max-w-md rounded-[2.2rem] p-6 shadow-2xl border animate-in zoom-in-95 space-y-5 ${
              isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-slate-100 text-slate-800'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className={`text-base sm:text-lg font-black font-noto ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                  {lang === 'bn' ? 'খাত সেটিংস' : 'Category Settings'}
                </h3>
                <p className="text-[10px] font-bold text-slate-400 font-noto">
                  {lang === 'bn' ? 'আয় ও ব্যয়ের খাত যোগ, এডিট বা পরিচালনা করুন' : 'Add, edit, or manage income & expense categories'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  cancelEditCategory();
                  setShowCategorySettingsModal(false);
                }}
                className={`w-9 h-9 rounded-xl flex items-center justify-center border transition-all ${
                  isDark ? 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-500 hover:text-slate-700'
                }`}
              >
                <X size={16} />
              </button>
            </div>

            {/* Income / Expense Categories Toggle */}
            <div className={`flex p-1 rounded-2xl border ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-100 border-slate-200/70'}`}>
              <button
                type="button"
                onClick={() => {
                  setSettingsCatType('income');
                  cancelEditCategory();
                }}
                className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 ${
                  settingsCatType === 'income'
                    ? (isDark ? 'bg-slate-900 text-emerald-400 shadow-sm border border-emerald-500/30' : 'bg-white text-emerald-600 shadow-sm border border-emerald-200/70')
                    : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                <span className="font-noto">{lang === 'bn' ? 'আয়ের খাতসমূহ' : 'Income Categories'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSettingsCatType('expense');
                  cancelEditCategory();
                }}
                className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 ${
                  settingsCatType === 'expense'
                    ? (isDark ? 'bg-slate-900 text-rose-400 shadow-sm border border-rose-500/30' : 'bg-white text-rose-600 shadow-sm border border-rose-200/70')
                    : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                <span className="font-noto">{lang === 'bn' ? 'ব্যয়ের খাতসমূহ' : 'Expense Categories'}</span>
              </button>
            </div>

            {/* Add / Edit Category Form */}
            <div className={`p-3.5 rounded-2xl border space-y-2.5 transition-colors ${
              editingCategoryName
                ? (isDark ? 'bg-blue-500/10 border-blue-500/40' : 'bg-blue-50/70 border-blue-200')
                : (isDark ? 'bg-slate-800/50 border-slate-700/80' : 'bg-slate-50 border-slate-200/80')
            }`}>
              {editingCategoryName && (
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <span className={`text-[10px] font-black font-noto ${isDark ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                    {lang === 'bn' ? `খাত এডিট: ${editingCategoryName}` : `Editing: ${editingCategoryName}`}
                  </span>
                </div>
              )}
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomCategory();
                  }
                }}
                placeholder={lang === 'bn' ? 'নতুন খাতের নাম লিখুন...' : 'Enter new category name...'}
                className={`w-full h-10 px-3.5 rounded-xl text-xs font-bold font-noto outline-none border ${
                  isDark ? 'bg-slate-900 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-blue-500' : 'bg-white border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-blue-400'
                }`}
              />
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-slate-400">৳</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={newCatDefaultAmount}
                    onChange={(e) => setNewCatDefaultAmount(normalizeLedgerAmount(e.target.value))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCustomCategory();
                      }
                    }}
                    placeholder={lang === 'bn' ? 'নির্ধারিত টাকা (ঐচ্ছিক)' : 'Default amount (optional)'}
                    className={`w-full h-10 pl-7 pr-3 rounded-xl text-xs font-mono font-bold outline-none border ${
                      isDark ? 'bg-slate-900 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-blue-500' : 'bg-white border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-blue-400'
                    }`}
                  />
                </div>
                {editingCategoryName && (
                  <button
                    type="button"
                    onClick={cancelEditCategory}
                    disabled={isSavingCategory}
                    className={`h-10 px-3 rounded-xl text-xs font-black border transition-all active:scale-95 shrink-0 ${
                      isDark ? 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className="font-noto">{lang === 'bn' ? 'বাতিল' : 'Cancel'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleAddCustomCategory}
                  disabled={isSavingCategory || !newCatName.trim()}
                  className="h-10 px-4 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 shrink-0"
                >
                  {isSavingCategory ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : editingCategoryName ? (
                    <Save size={14} />
                  ) : (
                    <Plus size={14} />
                  )}
                  <span className="font-noto">
                    {editingCategoryName
                      ? (lang === 'bn' ? 'আপডেট করুন' : 'Update')
                      : (lang === 'bn' ? 'যুক্ত করুন' : 'Add')}
                  </span>
                </button>
              </div>
            </div>

            {/* Saved Categories List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 font-noto">
                  {lang === 'bn' ? 'সংরক্ষিত খাতসমূহ' : 'Saved Categories'}
                </span>
                <span className="text-[10px] font-mono font-black text-slate-400">
                  {settingsCategoryList.length}
                </span>
              </div>

              <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                {settingsCategoryList.length === 0 ? (
                  <div className="py-8 text-center text-xs font-bold text-slate-400 font-noto">
                    {lang === 'bn' ? 'কোনো খাত নেই' : 'No categories available'}
                  </div>
                ) : (
                  settingsCategoryList.map((catItem) => {
                    const isBeingEdited = editingCategoryName === catItem.name;
                    return (
                      <div
                        key={catItem.name}
                        className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                          isBeingEdited
                            ? (isDark ? 'bg-blue-500/15 border-blue-500/40' : 'bg-blue-50 border-blue-200')
                            : (isDark ? 'bg-slate-800/50 border-slate-800' : 'bg-slate-50/80 border-slate-200/70')
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`text-xs font-bold font-noto truncate ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                            {catItem.name}
                          </span>
                          {catItem.defaultAmount && catItem.defaultAmount > 0 && (
                            <span className={`text-[10px] font-mono font-black px-2 py-0.5 rounded-md shrink-0 ${
                              settingsCatType === 'income'
                                ? (isDark ? 'bg-emerald-500/15 text-emerald-400' : 'bg-emerald-50 text-emerald-700')
                                : (isDark ? 'bg-rose-500/15 text-rose-400' : 'bg-rose-50 text-rose-700')
                            }`}>
                              ৳{(Number(catItem.defaultAmount) || 0).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEditCategory(catItem)}
                            title={lang === 'bn' ? 'খাত এডিট করুন' : 'Edit category'}
                            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                              isBeingEdited
                                ? (isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-100 text-[#2563EB]')
                                : (isDark ? 'text-slate-400 hover:text-blue-400 hover:bg-blue-500/10' : 'text-slate-400 hover:text-[#2563EB] hover:bg-blue-50')
                            }`}
                          >
                            <Edit2 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomCategory(settingsCatType, catItem.name)}
                            title={lang === 'bn' ? 'খাত মুছুন' : 'Delete category'}
                            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                              isDark ? 'text-slate-500 hover:text-rose-400 hover:bg-rose-500/10' : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                            }`}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Daily Cash-Closing Report Modal */}
      {showDailyClosingModal && (
        <div
          onClick={() => setShowDailyClosingModal(false)}
          className="fixed inset-0 z-[120] bg-slate-950/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full sm:max-w-2xl max-h-[92vh] rounded-t-3xl sm:rounded-3xl border shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200 ${
              isDark
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {/* Modal Header */}
            <div
              className={`px-5 py-4 border-b flex items-center justify-between gap-3 shrink-0 ${
                isDark ? 'border-slate-800 bg-slate-900/95' : 'border-slate-100 bg-slate-50/70'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                    isDark
                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
                      : 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                  }`}
                >
                  <ClipboardCheck size={20} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-black font-noto leading-tight truncate">
                    {lang === 'bn' ? 'দৈনিক ক্যাশ-ক্লোজিং রিপোর্ট' : 'Daily Cash-Closing Report'}
                  </h2>
                  <p className={`text-[11px] font-medium truncate mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {lang === 'bn'
                      ? isMadrasah
                        ? 'মুহতামিম ও হিসাবরক্ষকের জন্য দৈনিক নগদ সারসংক্ষেপ'
                        : 'প্রধান শিক্ষক ও হিসাবরক্ষকের জন্য দৈনিক নগদ সারসংক্ষেপ'
                      : 'Daily Cash Summary for Principal / Muhtamim'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDailyClosingModal(false)}
                className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
                  isDark
                    ? 'bg-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-700'
                    : 'bg-white text-slate-400 hover:text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Date Picker + Transaction Count Bar */}
              <div
                className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-end gap-3 ${
                  isDark ? 'bg-slate-800/60 border-slate-700/80' : 'bg-slate-50 border-slate-200/80'
                }`}
              >
                <div className="flex-1">
                  <SmartDatePicker
                    value={dailyClosingDate}
                    onChange={(val) => setDailyClosingDate(val)}
                    label={lang === 'bn' ? 'রিপোর্টের তারিখ নির্বাচন করুন' : 'Select Closing Date'}
                    lang={lang}
                    isDark={isDark}
                  />
                </div>
                <div className="flex items-center justify-between sm:flex-col sm:items-end gap-1.5 sm:pb-1">
                  {dailyClosingDate !== getTodayDateString() && (
                    <button
                      type="button"
                      onClick={() => setDailyClosingDate(getTodayDateString())}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-colors ${
                        isDark
                          ? 'bg-blue-500/20 text-blue-300 hover:bg-blue-500/30'
                          : 'bg-blue-50 text-[#2563EB] hover:bg-blue-100 border border-blue-200'
                      }`}
                    >
                      {lang === 'bn' ? 'আজকের তারিখ' : 'Today'}
                    </button>
                  )}
                  <span
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-black font-noto border ${
                      isDark
                        ? 'bg-slate-900 border-slate-700 text-slate-300'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    {lang === 'bn'
                      ? `মোট লেনদেন: ${dailyClosingData.totalTransactions.toLocaleString('bn-BD')} টি`
                      : `Transactions: ${dailyClosingData.totalTransactions}`}
                  </span>
                </div>
              </div>

              {/* Net Cash in Hand Hero Card */}
              <div
                className={`rounded-2xl p-4 sm:p-5 border-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  dailyClosingData.netCash >= 0
                    ? isDark
                      ? 'bg-emerald-950/40 border-emerald-500/40'
                      : 'bg-emerald-50/80 border-emerald-200'
                    : isDark
                    ? 'bg-rose-950/40 border-rose-500/40'
                    : 'bg-rose-50/80 border-rose-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                      dailyClosingData.netCash >= 0
                        ? isDark
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : 'bg-emerald-600 text-white'
                        : isDark
                        ? 'bg-rose-500/20 text-rose-400'
                        : 'bg-rose-600 text-white'
                    }`}
                  >
                    <Wallet size={20} />
                  </div>
                  <div>
                    <div
                      className={`text-xs font-black font-noto ${
                        dailyClosingData.netCash >= 0
                          ? isDark
                            ? 'text-emerald-300'
                            : 'text-emerald-800'
                          : isDark
                          ? 'text-rose-300'
                          : 'text-rose-800'
                      }`}
                    >
                      {lang === 'bn' ? 'দিনের শেষে হাতে নগদ / নেট ব্যালেন্স' : 'Net Cash in Hand (End of Day)'}
                    </div>
                    <div className={`text-[11px] font-medium mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      {lang === 'bn' ? 'মোট আয় − মোট ব্যয়' : 'Total Income − Total Expense'}
                    </div>
                  </div>
                </div>
                <div
                  className={`text-2xl sm:text-3xl font-black font-mono tracking-tight ${
                    dailyClosingData.netCash >= 0
                      ? isDark
                        ? 'text-emerald-400'
                        : 'text-emerald-700'
                      : isDark
                      ? 'text-rose-400'
                      : 'text-rose-700'
                  }`}
                >
                  {formatClosingMoney(dailyClosingData.netCash)}
                </div>
              </div>

              {/* Total Income & Total Expense Cards */}
              <div className="grid grid-cols-2 gap-3">
                <div
                  className={`rounded-2xl p-3.5 border ${
                    isDark
                      ? 'bg-slate-800/70 border-slate-700/80'
                      : 'bg-white border-slate-200 shadow-xs'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[11px] font-black font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {lang === 'bn' ? 'মোট আয়' : 'Total Income'}
                    </span>
                    <ArrowUpCircle size={16} className="text-emerald-500 shrink-0" />
                  </div>
                  <div className="text-lg sm:text-xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                    {formatClosingMoney(dailyClosingData.totalIncome)}
                  </div>
                  <div className="text-[10px] text-slate-400 font-bold mt-0.5">
                    {lang === 'bn'
                      ? `${dailyClosingData.incomeCount.toLocaleString('bn-BD')} টি আয়ের এন্ট্রি`
                      : `${dailyClosingData.incomeCount} income entries`}
                  </div>
                </div>

                <div
                  className={`rounded-2xl p-3.5 border ${
                    isDark
                      ? 'bg-slate-800/70 border-slate-700/80'
                      : 'bg-white border-slate-200 shadow-xs'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[11px] font-black font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {lang === 'bn' ? 'মোট ব্যয়' : 'Total Expense'}
                    </span>
                    <ArrowDownCircle size={16} className="text-rose-500 shrink-0" />
                  </div>
                  <div className="text-lg sm:text-xl font-black font-mono text-rose-600 dark:text-rose-400 mt-1">
                    {formatClosingMoney(dailyClosingData.totalExpense)}
                  </div>
                  <div className="text-[10px] text-slate-400 font-bold mt-0.5">
                    {lang === 'bn'
                      ? `${dailyClosingData.expenseCount.toLocaleString('bn-BD')} টি ব্যয়ের এন্ট্রি`
                      : `${dailyClosingData.expenseCount} expense entries`}
                  </div>
                </div>
              </div>

              {/* 3 Core Income Sources */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div
                  className={`rounded-2xl p-3 border ${
                    isDark ? 'bg-slate-800/50 border-slate-700/70' : 'bg-blue-50/50 border-blue-100'
                  }`}
                >
                  <div className={`text-[11px] font-black font-noto ${isDark ? 'text-blue-300' : 'text-blue-800'}`}>
                    {lang === 'bn' ? 'শিক্ষার্থী ফি / বেতন আদায়' : 'Student Fees'}
                  </div>
                  <div className={`text-base font-black font-mono mt-1 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                    {formatClosingMoney(dailyClosingData.studentFees)}
                  </div>
                  <div className="text-[10px] text-slate-400 font-semibold mt-0.5">
                    {lang === 'bn'
                      ? `${dailyClosingData.studentFeeCount.toLocaleString('bn-BD')} টি`
                      : `${dailyClosingData.studentFeeCount} entries`}
                  </div>
                </div>

                <div
                  className={`rounded-2xl p-3 border ${
                    isDark ? 'bg-slate-800/50 border-slate-700/70' : 'bg-teal-50/50 border-teal-100'
                  }`}
                >
                  <div className={`text-[11px] font-black font-noto ${isDark ? 'text-teal-300' : 'text-teal-800'}`}>
                    {lang === 'bn' ? 'দান ও সাদাকা' : 'Donations'}
                  </div>
                  <div className={`text-base font-black font-mono mt-1 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                    {formatClosingMoney(dailyClosingData.donations)}
                  </div>
                  <div className="text-[10px] text-slate-400 font-semibold mt-0.5">
                    {lang === 'bn'
                      ? `${dailyClosingData.donationCount.toLocaleString('bn-BD')} টি`
                      : `${dailyClosingData.donationCount} entries`}
                  </div>
                </div>

                <div
                  className={`rounded-2xl p-3 border ${
                    isDark ? 'bg-slate-800/50 border-slate-700/70' : 'bg-amber-50/50 border-amber-100'
                  }`}
                >
                  <div className={`text-[11px] font-black font-noto ${isDark ? 'text-amber-300' : 'text-amber-800'}`}>
                    {lang === 'bn' ? 'অন্যান্য আয়' : 'Other Income'}
                  </div>
                  <div className={`text-base font-black font-mono mt-1 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                    {formatClosingMoney(dailyClosingData.otherIncome)}
                  </div>
                  <div className="text-[10px] text-slate-400 font-semibold mt-0.5">
                    {lang === 'bn'
                      ? `${dailyClosingData.otherIncomeCount.toLocaleString('bn-BD')} টি`
                      : `${dailyClosingData.otherIncomeCount} entries`}
                  </div>
                </div>
              </div>

              {/* Category-wise Mini Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {/* Income Categories */}
                <div
                  className={`rounded-2xl border overflow-hidden ${
                    isDark ? 'bg-slate-800/40 border-slate-700/80' : 'bg-white border-slate-200'
                  }`}
                >
                  <div
                    className={`px-3.5 py-2.5 border-b flex items-center justify-between ${
                      isDark
                        ? 'bg-emerald-500/10 border-slate-700/80 text-emerald-300'
                        : 'bg-emerald-50/80 border-emerald-100 text-emerald-800'
                    }`}
                  >
                    <span className="text-xs font-black font-noto">
                      {lang === 'bn' ? 'খাতওয়ারি আয়' : 'Income by Category'}
                    </span>
                    <span className="text-[11px] font-mono font-black">
                      {formatClosingMoney(dailyClosingData.totalIncome)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-52 overflow-y-auto">
                    {dailyClosingData.incomeCategories.length === 0 ? (
                      <div className="px-3.5 py-6 text-center text-xs text-slate-400 font-noto">
                        {lang === 'bn' ? 'এই তারিখে কোনো আয় নেই' : 'No income recorded'}
                      </div>
                    ) : (
                      dailyClosingData.incomeCategories.map((item) => (
                        <div key={item.category} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-bold font-noto truncate">{item.category}</div>
                            <div className="text-[10px] text-slate-400">
                              {lang === 'bn'
                                ? `${item.count.toLocaleString('bn-BD')} টি এন্ট্রি`
                                : `${item.count} ${item.count === 1 ? 'entry' : 'entries'}`}
                            </div>
                          </div>
                          <span className="text-xs font-mono font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                            {formatClosingMoney(item.amount)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Expense Categories */}
                <div
                  className={`rounded-2xl border overflow-hidden ${
                    isDark ? 'bg-slate-800/40 border-slate-700/80' : 'bg-white border-slate-200'
                  }`}
                >
                  <div
                    className={`px-3.5 py-2.5 border-b flex items-center justify-between ${
                      isDark
                        ? 'bg-rose-500/10 border-slate-700/80 text-rose-300'
                        : 'bg-rose-50/80 border-rose-100 text-rose-800'
                    }`}
                  >
                    <span className="text-xs font-black font-noto">
                      {lang === 'bn' ? 'খাতওয়ারি ব্যয়' : 'Expense by Category'}
                    </span>
                    <span className="text-[11px] font-mono font-black">
                      {formatClosingMoney(dailyClosingData.totalExpense)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-52 overflow-y-auto">
                    {dailyClosingData.expenseCategories.length === 0 ? (
                      <div className="px-3.5 py-6 text-center text-xs text-slate-400 font-noto">
                        {lang === 'bn' ? 'এই তারিখে কোনো ব্যয় নেই' : 'No expenses recorded'}
                      </div>
                    ) : (
                      dailyClosingData.expenseCategories.map((item) => (
                        <div key={item.category} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-bold font-noto truncate">{item.category}</div>
                            <div className="text-[10px] text-slate-400">
                              {lang === 'bn'
                                ? `${item.count.toLocaleString('bn-BD')} টি এন্ট্রি`
                                : `${item.count} ${item.count === 1 ? 'entry' : 'entries'}`}
                            </div>
                          </div>
                          <span className="text-xs font-mono font-black text-rose-600 dark:text-rose-400 shrink-0">
                            {formatClosingMoney(item.amount)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer: 2 Action Buttons */}
            <div
              className={`px-5 py-4 border-t flex flex-col sm:flex-row gap-2.5 shrink-0 ${
                isDark ? 'border-slate-800 bg-slate-900/95' : 'border-slate-100 bg-slate-50/70'
              }`}
            >
              <button
                type="button"
                disabled={isDownloadingClosingPdf}
                onClick={handleDownloadDailyClosingPdf}
                className="flex-1 h-11 px-4 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-black text-xs font-noto flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer"
              >
                {isDownloadingClosingPdf ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Download size={16} />
                )}
                <span>
                  {isDownloadingClosingPdf
                    ? lang === 'bn'
                      ? 'PDF তৈরি হচ্ছে...'
                      : 'Generating PDF...'
                    : lang === 'bn'
                    ? 'PDF ডাউনলোড'
                    : 'Download Daily Closing PDF'}
                </span>
              </button>

              <a
                href={dailyClosingWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 h-11 px-4 rounded-2xl bg-[#16A34A] hover:bg-[#15803D] text-white font-black text-xs font-noto flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all"
              >
                <MessageCircle size={16} />
                <span>{lang === 'bn' ? 'WhatsApp-এ পাঠান' : 'Share via WhatsApp'}</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* In-App Toast Banner */}
      {toast.show && (
        <div className="fixed bottom-20 sm:bottom-6 right-4 left-4 sm:left-auto z-[150] flex justify-end pointer-events-none">
          <div className={`pointer-events-auto px-4 py-3 rounded-2xl shadow-lg border flex items-center gap-2.5 max-w-sm animate-in slide-in-from-bottom-4 duration-200 ${
            toast.type === 'success'
              ? (isDark ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-300' : 'bg-emerald-600 border-emerald-500 text-white')
              : (isDark ? 'bg-rose-950/95 border-rose-500/40 text-rose-300' : 'bg-rose-600 border-rose-500 text-white')
          }`}>
            {toast.type === 'success' ? <CheckCircle2 size={17} className="shrink-0" /> : <AlertCircle size={17} className="shrink-0" />}
            <span className="text-xs font-bold font-noto leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(prev => ({ ...prev, show: false }))}
              className="ml-1 opacity-80 hover:opacity-100"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default Accounting;
