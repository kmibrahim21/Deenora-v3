import React, { useState, useEffect, useRef } from 'react';
import { supabase } from 'supabase';
import { Institution, Class, Student, UserRole, Profile } from 'types';
import { Loader2, Plus, X, DollarSign, Tag, CheckCircle2, Download, ChevronDown, RefreshCw, AlertCircle, Info, Users, Edit3, Trash2, Calendar, Phone, Check, Printer, Layers, Sparkles, GraduationCap, Hash } from 'lucide-react';
import { sortMadrasahClasses } from 'pages/Classes';
import { generateClassFeeReportPDF, generateFeeReceiptPDF, generateFeeReceiptPDF_Universal } from '../../utils/pdfGenerator';
import { requestManager, CACHE_TTLS } from '../../services/RequestManager';
import { OfflineService } from '../../services/OfflineService';
import { ThermalReceiptPreviewModal } from './ThermalReceiptPreviewModal';
import { appendVoucherTag } from '../../utils/voucherHelper';
import { FeeCategory, FeeStructure } from 'types';
import {
  getInstitutionFeeCategories,
  getCategoryForStructure,
  batchSaveFeeStructureCategories,
  FREQUENCY_LABELS,
  MONTH_DEFINITIONS,
  formatMonthLabel,
  getLastDayOfMonth,
  saveStructureExamMonths,
  getStructureExamMonths,
  isStructureApplicableForMonth
} from '../../utils/feeCategoryHelper';
import { FeeCategoryManagerModal } from './FeeCategoryManagerModal';
import { FeeCategoryMigrationModal } from './FeeCategoryMigrationModal';
import { CompactMonthPicker } from './CompactMonthPicker';
import {
  fetchInstitutionHostelFeeMap,
  fetchSingleStudentHostelFeeInfo,
  resolveStudentHostelInfo,
  getHostelResidentialBadge,
  getHostelFeeCategoryBadge,
  HOSTEL_FEE_ITEM_NAME_BN,
  StudentHostelFeeInfo,
} from '../../utils/hostelFeeHelper';
import { fetchStudentsForAcademicYear } from '../../utils/historicalYearStudents';
import { normalizeFeeStructureName } from '../../utils/normalizeNames';

interface SchoolFeeEngineProps {
  activeTab: 'fees' | 'structures';
  madrasah: Institution;
  lang: 'en' | 'bn';
  classes: Class[];
  onStudentClick?: (student: any) => void;
  role?: UserRole;
  profile?: Profile | null;
  activeYear?: any;
  refreshKey?: number;
  triggerRefresh?: () => void;
  readOnly?: boolean;
}

// Global cache to prevent re-fetching on tab switch
let globalSchoolFeesReport: Record<string, any[]> = {};
let globalSchoolStructures: Record<string, any[]> = {};

export const clearGlobalSchoolFeeCache = () => {
  globalSchoolFeesReport = {};
  globalSchoolStructures = {};
};

export const SchoolFeeEngine: React.FC<SchoolFeeEngineProps> = ({ activeTab, madrasah, lang, classes: initialClasses, onStudentClick, role, profile, activeYear, refreshKey, triggerRefresh, readOnly = false }) => {
  const isDark = madrasah.theme === 'dark';
  const isTeacher = role === 'teacher';
  const isReadOnly = readOnly || (isTeacher && !profile?.permissions?.can_manage_accounting);
  const canViewReports = !isTeacher || !!profile?.permissions?.can_view_reports || !!profile?.permissions?.can_view_accounting_only;
  const isHostelEnabled = Boolean(madrasah?.config_json?.modules?.hostel_management === true);
  const [classes, setClasses] = useState<Class[]>(initialClasses || []);
  const collectFeeLockRef = useRef(false);
  const saveStructureLockRef = useRef(false);

  const institutionPossessiveBn = React.useMemo(() => {
    if (madrasah?.institution_type === 'school') return 'স্কুলের';
    if (madrasah?.institution_type === 'kindergarten') return 'কিন্ডারগার্টেনের';
    if (madrasah?.institution_type === 'choching') return 'কোচিংয়ের';
    return 'মাদরাসার';
  }, [madrasah?.institution_type]);

  const configActiveYearId = React.useMemo(() => {
    if (!madrasah?.config_json) return null;
    let config = madrasah.config_json as any;
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch (e) { config = {}; }
    }
    const yearId = config?.active_academic_year_id;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return uuidRegex.test(yearId) ? yearId : null;
  }, [madrasah]);

  const activeYearId = React.useMemo(() => {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (activeYear?.id && uuidRegex.test(String(activeYear.id))) {
      return String(activeYear.id);
    }
    return configActiveYearId;
  }, [activeYear?.id, configActiveYearId]);

  const isArchivedYear = Boolean(
    activeYear?.id &&
    (activeYear?.status === 'archived' ||
      (configActiveYearId && String(activeYear.id) !== String(configActiveYearId) && activeYear?.status !== 'upcoming'))
  );
  
  const effectiveYearStart = activeYear?.start_date || madrasah.config_json?.academic_year_start;

  const selectedClassInitial = () => localStorage.getItem('school_fee_selectedClass') || '';
  const selectedMonthInitial = () => localStorage.getItem('school_fee_selectedMonth') || new Date().toISOString().slice(0, 7);
  const cacheKey = `${madrasah.id}_${activeYearId || 'current'}_${selectedMonthInitial()}_${selectedClassInitial()}`;
  
  const [feesReport, setFeesReport] = useState<any[]>(() => globalSchoolFeesReport[cacheKey] || []);
  const [structures, setStructures] = useState<any[]>(() => globalSchoolStructures[madrasah.id] || []);
  const [loading, setLoading] = useState(() => !globalSchoolFeesReport[cacheKey]);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Fee Collection State
  const [selectedClass, setSelectedClass] = useState<string>(selectedClassInitial);
  const [selectedMonth, setSelectedMonth] = useState(selectedMonthInitial);
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'partial' | 'unpaid'>('all');

  const [showClassDropdown, setShowClassDropdown] = useState(false);
  const [anyStudentsInMadrasah, setAnyStudentsInMadrasah] = useState<boolean | null>(null);

  useEffect(() => {
    localStorage.setItem('school_fee_selectedClass', selectedClass);
  }, [selectedClass]);

  useEffect(() => {
    localStorage.setItem('school_fee_selectedMonth', selectedMonth);
  }, [selectedMonth]);

  useEffect(() => {
    const startM = activeYear?.start_date ? String(activeYear.start_date).slice(0, 7) : '';
    const endM = activeYear?.end_date ? String(activeYear.end_date).slice(0, 7) : '';
    if (!startM && !endM) return;
    setSelectedMonth((prev) => {
      if (endM && prev > endM) return endM;
      if (startM && prev < startM) return startM;
      return prev;
    });
  }, [activeYear?.id, activeYear?.start_date, activeYear?.end_date]);
  
  // Collection Modal State
  const [showFeeCollection, setShowFeeCollection] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<any>(null);
  const [collectAmount, setCollectAmount] = useState('');
  const [discount, setDiscount] = useState('');
  const [voucherNo, setVoucherNo] = useState('');
  const [collectError, setCollectError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [availableFeeItems, setAvailableFeeItems] = useState<any[]>([]);
  const [selectedFeeCategories, setSelectedFeeCategories] = useState<string[]>([]);
  const [paidFeeCategories, setPaidFeeCategories] = useState<string[]>([]);

  // History Modal State
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyStudent, setHistoryStudent] = useState<any>(null);
  const [studentFeeHistory, setStudentFeeHistory] = useState<any[]>([]);
  const [historyStudentSettings, setHistoryStudentSettings] = useState<any[]>([]);
  const [historyYear, setHistoryYear] = useState(new Date().getFullYear().toString());

  // Structure State
  const [showAddStructure, setShowAddStructure] = useState(false);

  // 58mm Thermal Print Modal State
  const [showThermalModal, setShowThermalModal] = useState(false);
  const [thermalReceiptData, setThermalReceiptData] = useState<{
    student: any;
    month: string;
    receiptId?: string;
    voucherNo?: string;
    paymentDetails?: any;
  } | null>(null);
  const [recentCollectedReceipt, setRecentCollectedReceipt] = useState<{
    student: any;
    month: string;
    receiptTitle?: string;
    voucherNo?: string;
    isAdmission: boolean;
    paidAmount: number;
    discount: number;
    feeItems: Array<{ name: string; amount: number }>;
  } | null>(null);
  const [structureSelectedClass, setStructureSelectedClass] = useState<string>('');
  const [showStructureClassDropdown, setShowStructureClassDropdown] = useState(false);
  const [showStructureCategoryDropdown, setShowStructureCategoryDropdown] = useState(false);
  const currentCalendarYear = new Date().getFullYear();
  const [startMonth, setStartMonth] = useState(`${currentCalendarYear}-01`);
  const [endMonth, setEndMonth] = useState(`${currentCalendarYear}-12`);
  const [hasDateRange, setHasDateRange] = useState<boolean>(true);
  const [examFeeMode, setExamFeeMode] = useState<'same_all_year' | 'different_per_exam'>('same_all_year');
  const [selectedExamMonths, setSelectedExamMonths] = useState<string[]>(['04', '08', '11']);
  const [specificExamTitle, setSpecificExamTitle] = useState<string>('১ম সাময়িক পরীক্ষা ফি');
  const [singleExamMonth, setSingleExamMonth] = useState<string>(`${currentCalendarYear}-04`);
  const [editingStructureId, setEditingStructureId] = useState<string | null>(null);
  const [structureCategoryId, setStructureCategoryId] = useState<string>('monthly_tuition');
  const [feeCategories, setFeeCategories] = useState<FeeCategory[]>(() => getInstitutionFeeCategories(madrasah));
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [showMigrationModal, setShowMigrationModal] = useState(false);
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [startDate, setStartDate] = useState('');
  const [activeYearEndDate, setActiveYearEndDate] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [showDownloadLangModal, setShowDownloadLangModal] = useState(false);
  const [downloadAction, setDownloadAction] = useState<((lang: 'en' | 'bn') => Promise<void>) | null>(null);

  useEffect(() => {
    setFeeCategories(getInstitutionFeeCategories(madrasah));
  }, [madrasah]);

  useEffect(() => {
    fetchData();
  }, [madrasah.id, activeTab, selectedMonth, selectedClass, refreshKey, activeYearId]);

  useEffect(() => {
    if (selectedStudent) {
      initializeFeeCollection(selectedStudent);
    }
  }, [selectedStudent]);

  useEffect(() => {
    if (initialClasses) {
      setClasses(initialClasses);
    }
  }, [initialClasses]);

  const fetchData = async () => {
    if (feesReport.length === 0 && structures.length === 0) {
      setLoading(true);
    }
    setFetchError(null);
    try {
      if (activeYearId) {
          const { data: yearData } = await requestManager.cachedFetch(
            'academic_years',
            (q) => q.select('end_date').eq('id', activeYearId).single(),
            `academic_year_end:${activeYearId}`,
            CACHE_TTLS.LONG
          );
          if (yearData) {
              setActiveYearEndDate(yearData.end_date);
          }
      }

      if (activeTab === 'fees') {
        if (!selectedClass && selectedClass !== 'all') {
          setFeesReport([]);
          setLoading(false);
          return;
        }

        const classId = selectedClass;
        
        const { data: rawFeeStructures } = await requestManager.cachedFetch(
          'fee_structures',
          (q) => q.select('*').eq('institution_id', madrasah.id),
          `structures:${madrasah.id}`,
          CACHE_TTLS.MEDIUM
        );

        const feeStructures = activeYearId
          ? (rawFeeStructures || []).filter((fs: any) => !fs.academic_year_id || String(fs.academic_year_id) === String(activeYearId))
          : (rawFeeStructures || []);

        const yearStart = effectiveYearStart;
        const startMonth = yearStart ? yearStart.slice(0, 7) : `${selectedMonth.slice(0, 4)}-01`;

        // Fetch ALL fees for the madrasah for the current academic cycle and previous year to catch all relevant payments
        const fetchStartMonth = `${Number(startMonth.slice(0, 4)) - 1}-01`; 

        const { data: allFeesData } = await requestManager.cachedFetchAll(
          'fees',
          (q) => {
            let query = q.select('student_id, amount_paid, discount, month')
              .eq('institution_id', madrasah.id)
              .gte('month', fetchStartMonth);
            if (activeYearId) {
              query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
            }
            return query;
          },
          `all_fees:${madrasah.id}_${fetchStartMonth}_full_${activeYearId || 'current'}`,
          CACHE_TTLS.SHORT 
        );

        const feesData = allFeesData?.filter(f => f.month === selectedMonth) || [];

        const getMonthsInRange = (startMonthStr: string, endMonthStr: string): string[] => {
          const months: string[] = [];
          let [startYear, startMonth] = startMonthStr.split('-').map(Number);
          const [endYear, endMonth] = endMonthStr.split('-').map(Number);
          
          if (!startYear || !startMonth || !endYear || !endMonth) return [];
          
          while (startYear < endYear || (startYear === endYear && startMonth <= endMonth)) {
            months.push(`${startYear}-${String(startMonth).padStart(2, '0')}`);
            startMonth++;
            if (startMonth > 12) {
              startMonth = 1;
              startYear++;
            }
          }
          return months;
        };

        const now = new Date();
        const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const isFutureMonth = selectedMonth > currentMonthStr;
        const previousMonths = getMonthsInRange(startMonth, selectedMonth).filter(m => m < selectedMonth && m <= currentMonthStr);

        // Fetch student fee settings for the whole institution
        const { data: allSettings } = await requestManager.cachedFetchAll(
          'student_fee_settings',
          (q) => q.select('*').eq('institution_id', madrasah.id),
          `settings:${madrasah.id}`,
          CACHE_TTLS.MEDIUM
        );

        let studentsData: any[] | null = null;
        if (isArchivedYear && activeYearId) {
          const reconstructed = await fetchStudentsForAcademicYear({
            institutionId: madrasah.id,
            targetYear: activeYear || { id: activeYearId, status: 'archived' },
            isArchivedYear: true,
            classes,
            selectFields: 'id, student_name, roll, class_id, classes(class_name), guardian_phone, is_active, notes',
            classId: classId && classId !== 'all' && classId !== '' ? classId : null,
            includeInactive: true,
          });
          const mergedMap = new Map<string, any>();
          reconstructed.forEach((s: any) => {
            if (s?.id) mergedMap.set(String(s.id), s);
          });
          // Also include any student who actually has fee records in this archived academic year
          const feeStudentIds = Array.from(
            new Set(
              (allFeesData || [])
                .map((f: any) => String(f?.student_id || ''))
                .filter((id) => id && !mergedMap.has(id))
            )
          );
          if (feeStudentIds.length > 0) {
            for (let i = 0; i < feeStudentIds.length; i += 200) {
              const chunk = feeStudentIds.slice(i, i + 200);
              let extraQ = supabase
                .from('students')
                .select('id, student_name, roll, class_id, classes(class_name), guardian_phone, is_active, notes')
                .eq('institution_id', madrasah.id)
                .in('id', chunk);
              if (classId && classId !== 'all' && classId !== '') {
                extraQ = extraQ.eq('class_id', classId);
              }
              const { data: extraRows } = await extraQ;
              (extraRows || []).forEach((s: any) => {
                if (s?.id && !mergedMap.has(String(s.id))) mergedMap.set(String(s.id), s);
              });
            }
          }
          studentsData = Array.from(mergedMap.values());
        } else {
          const { data: fetchedStudents, error } = await requestManager.cachedFetchAll(
            'students',
            (q) => {
              let query = q.select('id, student_name, roll, class_id, classes(class_name), guardian_phone, is_active, notes')
                .eq('institution_id', madrasah.id);
              
              // If classId is 'all' or empty, we skip the class_id filter to fetch all students
              if (classId && classId !== 'all' && classId !== '') {
                query = query.eq('class_id', classId);
              }
              
              if (activeYearId) {
                query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
              }
              if ((window as any)._hasIsActive !== false) {
                query = query.eq('is_active', true);
              }
              return query;
            },
            `students_report:${madrasah.id}_${selectedClass || 'all'}_${activeYearId || 'current'}`,
            CACHE_TTLS.LONG
          );
          
          if (error) throw error;
          studentsData = fetchedStudents || [];
        }
        
        const data = (studentsData || []).map((s: any) => ({
          student_id: s.id,
          id: s.id, // required for shortcode parsing
          student_name: s.student_name,
          roll: s.roll,
          class_id: s.class_id,
          class_name: s.classes?.class_name,
          guardian_phone: s.guardian_phone,
          notes: s.notes
        }));

        let filteredData = data || [];
        if (role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0 && !classId) {
          filteredData = data.filter((student: any) => (profile.permissions.allowed_classes || []).includes(student.class_id));
        }

        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

        const hostelFeeMap: Map<string, StudentHostelFeeInfo> = isHostelEnabled
          ? await fetchInstitutionHostelFeeMap(madrasah.id)
          : new Map();
        
        const correctedData = filteredData.map((student: any) => {
            const hostelInfo = isHostelEnabled ? resolveStudentHostelInfo(student, hostelFeeMap) : null;
            const studentSettings = allSettings?.filter(as => as.student_id === student.student_id) || [];
            
            // Calculate previous due
            let previousPayable = 0;
            const studentNotes = student.notes || '';
            const accStartMatch = studentNotes.match(/\[ACC_START:(.*?)\]/);
            const accStartDate = accStartMatch ? accStartMatch[1] : null;

            previousMonths.forEach(m => {
                const studentFeeStructuresForMonth = feeStructures?.filter(fs => {
                    const isClassMatch = fs.class_id === student.class_id || fs.class_id === null;
                    if (!isClassMatch) return false;
                    
                    const setting = studentSettings.find(ss => ss.fee_structure_id === fs.id);
                    const isEnabled = setting ? setting.is_enabled : true;
                    const isApplicable = isStructureApplicableForMonth(fs, m, madrasah);
                    const isBeforeYearStart = yearStart && m < yearStart.slice(0, 7);
                    
                    // Respect student individual accounting start date
                    const isBeforeAccStart = accStartDate && m < accStartDate.slice(0, 7);

                    return isEnabled && isApplicable && !isBeforeYearStart && !isBeforeAccStart;
                }) || [];
                
                const monthPayable = studentFeeStructuresForMonth.reduce((sum, fs) => {
                    const setting = studentSettings.find(ss => ss.fee_structure_id === fs.id);
                    const amountToCharge = setting?.custom_amount !== undefined && setting?.custom_amount !== null ? Number(setting.custom_amount) : Number(fs.amount);
                    return sum + amountToCharge;
                }, 0);
                previousPayable += monthPayable;
            });

            const allStudentFees = allFeesData?.filter(f => f.student_id === student.student_id) || [];
            
            const previousPaid = allStudentFees
              .filter(f => previousMonths.includes(f.month))
              .reduce((sum, f) => sum + Number(f.amount_paid) + Number(f.discount || 0), 0);
            
            const previousDue = Math.max(0, previousPayable - previousPaid);

            const studentFeeStructures = feeStructures?.filter(fs => {
                const isClassMatch = fs.class_id === student.class_id || fs.class_id === null;
                if (!isClassMatch) return false;
                
                const setting = studentSettings.find(ss => ss.fee_structure_id === fs.id);
                const isEnabled = setting ? setting.is_enabled : true;
                const isApplicable = isStructureApplicableForMonth(fs, selectedMonth, madrasah);

                // If yearStart exists, ensure selectedMonth >= yearStart
                const isBeforeYearStart = yearStart && selectedMonth < yearStart.slice(0, 7);

                // Respect student individual accounting start date
                const isBeforeAccStart = accStartDate && selectedMonth < accStartDate.slice(0, 7);

                return isEnabled && isApplicable && !isBeforeYearStart && !isBeforeAccStart;
            }) || [];
            
            const totalPayable = studentFeeStructures.reduce((sum, fs) => {
                const setting = studentSettings.find(ss => ss.fee_structure_id === fs.id);
                const amountToCharge = setting?.custom_amount !== undefined && setting?.custom_amount !== null ? Number(setting.custom_amount) : Number(fs.amount);
                return sum + amountToCharge;
            }, 0);
            
            const studentFees = feesData?.filter(f => f.student_id === student.student_id) || [];
            const cashPaid = studentFees.reduce((sum, f) => sum + Number(f.amount_paid || 0), 0);
            const studentDiscount = studentFees.reduce((sum, f) => sum + Number(f.discount || 0), 0);
            const totalSettled = cashPaid + studentDiscount;
            
            const effectiveCurrentPayableForDue = isFutureMonth ? 0 : totalPayable;
            const balanceDue = Math.max(0, previousDue + effectiveCurrentPayableForDue - totalSettled);
            
            let status = 'unpaid';
            if (totalPayable > 0) {
                if (totalSettled >= totalPayable) status = 'paid';
                else if (totalSettled > 0) status = 'partial';
                else status = isFutureMonth ? 'upcoming' : 'unpaid';
            } else {
                status = totalSettled > 0 ? 'paid' : 'no_fee';
            }

            return {
                ...student,
                previous_due: previousDue,
                total_payable: totalPayable,
                total_paid: cashPaid,
                discount: studentDiscount,
                total_settled: totalSettled,
                balance_due: balanceDue,
                status: status,
                hostel_info: hostelInfo,
                fee_items: studentFeeStructures.map(fs => {
                    const setting = studentSettings.find(ss => ss.fee_structure_id === fs.id);
                    return {
                        name: fs.fee_name,
                        amount: setting?.custom_amount !== undefined && setting?.custom_amount !== null ? Number(setting.custom_amount) : Number(fs.amount)
                    };
                })
            };
        });

        // Sort students by roll in continuous numeric order, placing empty or non-numeric roll at the end
        if (correctedData) {
            correctedData.sort((a, b) => {
                const rA = a.roll != null && a.roll !== '' ? Number(a.roll) : 999999;
                const rB = b.roll != null && b.roll !== '' ? Number(b.roll) : 999999;
                if (isNaN(rA) && isNaN(rB)) {
                    return String(a.roll || '').localeCompare(String(b.roll || ''));
                }
                if (isNaN(rA)) return 1;
                if (isNaN(rB)) return -1;
                if (rA !== rB) {
                    return rA - rB;
                }
                return String(a.student_name || '').localeCompare(String(b.student_name || ''));
            });
        }

        setFeesReport(correctedData || []);
        const cacheKeyCurrent = `${madrasah.id}_${activeYearId || 'current'}_${selectedMonth}_${selectedClass}`;
        globalSchoolFeesReport[cacheKeyCurrent] = correctedData || [];

        if (!data || data.length === 0) {
          let checkQuery = supabase.from('students').select('id', { count: 'exact', head: true }).eq('institution_id', madrasah.id);
          if (classId) checkQuery = checkQuery.eq('class_id', classId);
          if (activeYearId) checkQuery = checkQuery.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
          const { count } = await checkQuery;
          setAnyStudentsInMadrasah(count && count > 0 ? true : false);
        } else {
          setAnyStudentsInMadrasah(true);
        }
      }

      if (activeTab === 'structures') {
        const targetYearId = activeYear?.id || activeYearId;
        const isAdvanceOrHistorical = Boolean(activeYear && activeYear.status !== 'active');

        const { data } = await requestManager.cachedFetch(
          'fee_structures',
          (q) => q.select('*, classes(class_name)').eq('institution_id', madrasah.id),
          `structures_full:${madrasah.id}:${targetYearId || 'all'}`,
          CACHE_TTLS.MEDIUM
        );
        if (data) {
          let list = data || [];
          if (isAdvanceOrHistorical && activeYear) {
            const yStart = activeYear.start_date || '';
            const yEnd = activeYear.end_date || '';
            list = list.filter((s: any) => {
              if (s.academic_year_id) {
                return s.academic_year_id === targetYearId;
              }
              if (s.start_date && yStart && yEnd) {
                return s.start_date >= yStart && s.start_date <= yEnd;
              }
              if (s.due_date && yStart && yEnd) {
                return s.due_date >= yStart && s.due_date <= yEnd;
              }
              return false;
            });
          }
          setStructures(list);
          globalSchoolStructures[`${madrasah.id}:${targetYearId || 'all'}`] = list;
        }
      }
    } catch (e: any) {
      console.error("Fetch Error:", e);
      setFetchError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const initializeFeeCollection = async (student: any) => {
    setDiscount('');
    setVoucherNo('');
    setCollectError(null);
    
    // 1. Fetch structures
    const { data: structures } = await requestManager.cachedFetch(
      'fee_structures',
      (q) => {
        const base = q.select('*').eq('institution_id', madrasah.id);
        const validClassId = (student?.class_id && student.class_id !== 'null' && student.class_id !== 'undefined') ? String(student.class_id).trim() : null;
        return validClassId ? base.or(`class_id.eq.${validClassId},class_id.is.null`) : base.is('class_id', null);
      },
      `structures:${madrasah.id}:${student.class_id || 'unassigned'}`,
      CACHE_TTLS.LONG
    );
    if (!structures) {
        setAvailableFeeItems([]);
        return;
    }

    // Fetch student fee settings
    const { data: settings } = await requestManager.cachedFetch(
      'student_fee_settings',
      (q) => q.select('*').eq('student_id', student.student_id),
      `student_settings:${student.student_id}`,
      CACHE_TTLS.LONG
    );
    
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    
    const enabledStructures: any[] = structures.filter(s => {
        if (activeYearId && s.academic_year_id && String(s.academic_year_id) !== String(activeYearId)) {
          return false;
        }
        const setting = settings?.find(set => set.fee_structure_id === s.id);
        const isEnabled = setting ? setting.is_enabled : true;
        
        const isApplicable = isStructureApplicableForMonth(s, selectedMonth, madrasah);
        return isEnabled && isApplicable;
    }).map(s => {
        const setting = settings?.find(set => set.fee_structure_id === s.id);
        if (setting?.custom_amount !== undefined && setting?.custom_amount !== null) {
            return { ...s, amount: Number(setting.custom_amount) };
        }
        return s;
    });

    if (isHostelEnabled) {
      let hostelInfo: StudentHostelFeeInfo | null = student.hostel_info || null;
      if (!hostelInfo && student.student_id) {
        hostelInfo = await fetchSingleStudentHostelFeeInfo(madrasah.id, student.student_id, student.notes);
        setSelectedStudent((prev: any) =>
          prev && prev.student_id === student.student_id ? { ...prev, hostel_info: hostelInfo } : prev
        );
      }
      if (hostelInfo && hostelInfo.suggested_hostel_fee > 0) {
        const alreadyHasHostelItem = enabledStructures.some(
          (item) => item.id === 'hostel_boarding_fee' || item.fee_name === HOSTEL_FEE_ITEM_NAME_BN
        );
        if (!alreadyHasHostelItem) {
          enabledStructures.push({
            id: 'hostel_boarding_fee',
            fee_name: HOSTEL_FEE_ITEM_NAME_BN,
            amount: hostelInfo.suggested_hostel_fee,
            isHostelFee: true,
          });
        }
      }
    }

    setAvailableFeeItems(enabledStructures);

    // 2. Fetch ledger entries for this student/month to see what's paid
    const yearStart = effectiveYearStart;
    const ledgerYearId = activeYearId || madrasah.config_json?.active_academic_year_id;
    const className = classes.find(c => c.id === student.class_id)?.class_name || '';
    const roll = student.roll || '-';
    
    const { data: ledgerData } = await requestManager.cachedFetch(
      'ledger',
      (q) => {
        let qry = q.select('description').eq('institution_id', madrasah.id).eq('type', 'income').eq('category', 'Student Fee').ilike('description', `%${student.student_name} (${className} | Roll: ${roll} | Month: ${selectedMonth})%`);
        if (ledgerYearId) {
          qry = qry.eq('academic_year_id', ledgerYearId);
        } else if (yearStart) {
          qry = qry.gte('created_at', yearStart);
        }
        return qry;
      },
      `ledger_paid:${madrasah.id}:${student.student_id}:${selectedMonth}:${ledgerYearId || 'all'}`,
      CACHE_TTLS.SHORT
    );

    const paidItems: string[] = [];
    ledgerData?.forEach(l => {
        const desc = (l.description || '').split(' - ')[0];
        if (desc) {
            desc.split(', ').forEach(item => paidItems.push(item));
        }
    });
    setPaidFeeCategories(paidItems);

    // 3. Select unpaid items (only from available/non-expired items)
    const unpaid = enabledStructures.filter(s => !(paidItems || []).includes(s.fee_name));
    const unpaidNames = unpaid.map(s => s.fee_name);
    setSelectedFeeCategories(unpaidNames);
    
    // 4. Set initial amount
    const total = unpaid.reduce((sum, s) => sum + s.amount, 0);
    setCollectAmount(total > 0 ? total.toString() : '');
  };

  const calculateTotal = (categories: string[], discountVal: string, items = availableFeeItems, monthsCount = 1) => {
    const gross = items
        .filter(item => (categories || []).includes(item.fee_name))
        .reduce((sum, item) => sum + item.amount, 0) * monthsCount;
    
    const disc = parseFloat(discountVal) || 0;
    const net = Math.max(0, gross - disc);
    return categories.length > 0 ? net.toString() : '';
  };

  const handleCollectFee = async () => {
    if (isReadOnly || collectFeeLockRef.current) return;
    if (!selectedStudent || collectAmount === '') return;
    
    // Capture student for SMS before clearing state
    const currentStudent = { ...selectedStudent };

    const totalAmt = parseFloat(collectAmount) || 0;
    const totalDueStr = calculateTotal(selectedFeeCategories, discount, availableFeeItems);
    const maxAllowed = parseFloat(totalDueStr) || 0;
    
    if (totalAmt > maxAllowed) {
        setCollectError(lang === 'bn' ? 'নির্ধারিত পরিমাণের চেয়ে বেশি নেওয়া যাবে না।' : 'Cannot collect more than the total due amount.');
        return;
    }

    collectFeeLockRef.current = true;
    setCollectError(null);
    setIsSaving(true);
    try {
      // Ensure config_json is an object
      let config = madrasah?.config_json as any;
      if (typeof config === 'string') {
        try { config = JSON.parse(config); } catch (e) { config = {}; }
      }
      const feeWriteYearId = activeYearId || config?.active_academic_year_id;
      const totalDiscount = parseFloat(discount) || 0;
      
      const feeData = {
        institution_id: madrasah.id,
        student_id: currentStudent.student_id,
        class_id: currentStudent.class_id,
        amount_paid: totalAmt,
        month: selectedMonth,
        academic_year_id: feeWriteYearId,
        status: (Number(currentStudent.total_paid) + totalAmt + totalDiscount) >= Number(currentStudent.total_payable) ? 'paid' : 'partial'
      };

      // Try inserting with discount first
      let feeIdToSave = '';
      if (navigator.onLine) {
        let { data: feeRes, error: feeErr } = await supabase.from('fees').insert({
          ...feeData,
          discount: totalDiscount
        }).select('id');
        
        // If error is about missing column, retry without discount
        if (feeErr && (feeErr.message.includes('column') || feeErr.code === '42703')) {
            const { data: retryRes, error: retryErr } = await supabase.from('fees').insert(feeData).select('id');
            feeErr = retryErr;
            if (retryRes && retryRes.length > 0) feeIdToSave = retryRes[0].id;
        } else if (feeRes && feeRes.length > 0) {
            feeIdToSave = feeRes[0].id;
        }
        
        if (feeErr) throw feeErr;
      } else {
        await OfflineService.safeInsert('fees', { ...feeData, discount: totalDiscount });
      }

      // Add to Ledger asynchronously alongside cache invalidations
      const feeDescription = selectedFeeCategories.length > 0 ? selectedFeeCategories.join(', ') : (lang === 'bn' ? 'স্টুডেন্ট ফি' : 'Student Fee');
      const className = classes.find(c => c.id === currentStudent.class_id)?.class_name || '';
      const roll = currentStudent.roll || '-';
      
      let finalDescription = `${feeDescription} - ${currentStudent.student_name} (${className} | Roll: ${roll} | Month: ${selectedMonth})${totalDiscount > 0 ? " (ছাড়: ৳" + totalDiscount + ")" : ""}`;
      if (feeIdToSave) {
          finalDescription += ` || FEE_ID: ${feeIdToSave}`;
      }
      finalDescription = appendVoucherTag(finalDescription, voucherNo);
      const cleanVoucherNo = voucherNo.replace(/[\[\]]/g, '').trim() || undefined;

      // Close modal and reset fields immediately for instant UI feedback
      setShowFeeCollection(false);
      setCollectAmount('');
      setDiscount('');
      setVoucherNo('');
      setSelectedStudent(null);

      // Prepare Receipt Data & trigger Thermal Modal (if enabled) or Instant Receipt PDF Banner
      const previousDue = Math.max(0, Number(currentStudent.balance_due || 0));
      const currentDue = Math.max(0, previousDue - totalAmt - totalDiscount);
      const collectedFeeItems = selectedFeeCategories.length > 0 
        ? selectedFeeCategories.map(c => {
            const matched = availableFeeItems.find((fi: any) => (fi.fee_name || fi.name) === c);
            return { name: c, amount: selectedFeeCategories.length === 1 ? (totalAmt + totalDiscount) : (Number(matched?.amount) || (totalAmt + totalDiscount)) };
          })
        : [{ name: lang === 'bn' ? 'স্টুডেন্ট ফি' : 'Fee Collection', amount: totalAmt + totalDiscount }];

      const hasAdmissionItem = collectedFeeItems.some(fi => /ভর্তি|admission/i.test(fi.name));
      const hasMonthlyItem = collectedFeeItems.some(fi => /মাসিক|বেতন|monthly|tuition/i.test(fi.name));
      const isAdmissionOnly = hasAdmissionItem && !hasMonthlyItem;
      const receiptPeriodLabel = isAdmissionOnly
        ? (lang === 'bn' ? 'ভর্তি রসিদ' : 'Admission Receipt')
        : selectedMonth;
      const receiptTitle = isAdmissionOnly
        ? (lang === 'bn' ? 'ভর্তি রসিদ' : 'ADMISSION RECEIPT')
        : (hasAdmissionItem ? (lang === 'bn' ? 'ভর্তি ও ফি রসিদ' : 'ADMISSION & FEE RECEIPT') : undefined);

      const receiptStudentPayload = {
        ...currentStudent,
        class_name: className,
        total_paid: totalAmt,
        total_payable: totalAmt + totalDiscount,
        balance_due: currentDue,
        discount: totalDiscount,
        previous_due: previousDue,
        fee_items: collectedFeeItems,
        receipt_title: receiptTitle,
        is_admission_receipt: isAdmissionOnly,
        voucher_no: cleanVoucherNo,
      };

      setRecentCollectedReceipt({
        student: receiptStudentPayload,
        month: receiptPeriodLabel,
        receiptTitle,
        voucherNo: cleanVoucherNo,
        isAdmission: hasAdmissionItem,
        paidAmount: totalAmt,
        discount: totalDiscount,
        feeItems: collectedFeeItems,
      });

      if ((madrasah?.config_json as any)?.features?.receipt_print_mode) {
        setThermalReceiptData({
          student: receiptStudentPayload,
          month: receiptPeriodLabel,
          receiptId: cleanVoucherNo ? `#${cleanVoucherNo}` : undefined,
          voucherNo: cleanVoucherNo,
          paymentDetails: {
            paidAmount: totalAmt,
            discount: totalDiscount,
            previousDue: previousDue,
            currentDue: currentDue,
            paymentMethod: 'Cash',
            feeItems: collectedFeeItems,
          }
        });
        setShowThermalModal(true);
      }

      const sId = currentStudent.student_id;

      // Parallelize Ledger Insert & Cache Invalidations
      const ledgerPromise = OfflineService.safeInsert('ledger', {
        institution_id: madrasah.id,
        type: 'income',
        amount: totalAmt,
        category: 'Student Fee',
        description: finalDescription,
        transaction_date: new Date().toISOString().split('T')[0],
        academic_year_id: feeWriteYearId
      });

      const cachePromise = Promise.all([
        requestManager.invalidatePattern(`fees:${madrasah.id}`),
        requestManager.invalidatePattern(`all_fees:${madrasah.id}`),
        requestManager.invalidatePattern(`all_fees_qawmi:${madrasah.id}`),
        requestManager.invalidatePattern(`stats:${madrasah.id}`),
        requestManager.invalidatePattern(`dashboard_`),
        sId ? requestManager.invalidatePattern(`accounting-fees-${sId}`) : Promise.resolve(),
        sId ? requestManager.invalidatePattern(`accounting-history-${sId}`) : Promise.resolve(),
        requestManager.invalidatePattern(`fetch:ledger:`),
        requestManager.invalidatePattern(`fetch_all:ledger:`)
      ]);

      clearGlobalSchoolFeeCache();

      // Auto Send SMS in background without blocking UI
      if (config?.features?.fee_collection_sms) {
        (async () => {
          try {
            const { smsApi: smsApiModule } = await import('../../supabase');
            
            const templates = config?.features?.sms_templates || {};
            let template = templates.fee_collection || (lang === 'bn' 
              ? `{institution_name}\n{student_name}-এর {month} মাসের ফি ৳{amount} জমা হয়েছে। ধন্যবাদ।`
              : `{institution_name}\nReceived BDT {amount} ({month} fee) for {student_name}. Thank you.`);
            
            const bnMonths = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
            const enMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
            
            let formattedMonth = selectedMonth;
            if (selectedMonth && selectedMonth.includes('-')) {
              const mIdx = parseInt(selectedMonth.split('-')[1], 10) - 1;
              if (mIdx >= 0 && mIdx < 12) {
                formattedMonth = lang === 'bn' ? bnMonths[mIdx] : enMonths[mIdx];
              }
            }

            const stName = currentStudent.student_name || '';
            const fatherName = currentStudent.father_name || '';
            const stRoll = currentStudent.roll || '';
            const stClass = classes.find(c => c.id === currentStudent.class_id)?.class_name || '';

            let collectMsg = template
               .replace(/\{student_name\}/g, stName)
               .replace(/\{father_name\}/g, fatherName)
               .replace(/\{class\}/g, stClass)
               .replace(/\{roll\}/g, stRoll)
               .replace(/\{month\}/g, formattedMonth)
               .replace(/\{paid_amount\}/g, totalAmt.toString())
               .replace(/\{amount\}/g, totalAmt.toString())
               .replace(/\{due_amount\}/g, currentDue.toString())
               .replace(/\{institution_name\}/g, madrasah.name || '')
               .replace(/\{institute_name\}/g, madrasah.name || '');
              
            await smsApiModule.sendBulk(madrasah.id, [currentStudent], collectMsg);
          } catch (smsError: any) {
            console.error("Fee SMS background error: ", smsError);
          }
        })();
      }

      // Smartphone App Push & In-App Notification (Only if Parent Portal is active)
      if (config?.modules?.parent_portal !== false) {
        (async () => {
          try {
            const { NotificationService } = await import('../../services/NotificationService');
            const bnMonths = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
            let formattedMonth = selectedMonth;
            if (selectedMonth && selectedMonth.includes('-')) {
              const mIdx = parseInt(selectedMonth.split('-')[1], 10) - 1;
              if (mIdx >= 0 && mIdx < 12) {
                formattedMonth = bnMonths[mIdx];
              }
            }
            const stClass = classes.find(c => c.id === currentStudent.class_id)?.class_name || '';

            await NotificationService.sendFeeNotification({
              institutionId: madrasah.id,
              institutionName: madrasah.name,
              institutionConfig: config,
              student: {
                id: currentStudent.id,
                student_name: currentStudent.student_name,
                roll: currentStudent.roll,
                guardian_phone: currentStudent.guardian_phone,
                guardian_phone_2: currentStudent.guardian_phone_2,
                class_name: stClass,
              },
              amount: totalAmt,
              month: formattedMonth,
            });
          } catch (notifErr) {
            console.warn('School fee notification notice:', notifErr);
          }
        })();
      }

      await Promise.all([ledgerPromise, cachePromise]);
      
      if (triggerRefresh) triggerRefresh();
      fetchData();
    } catch (err: any) { 
      if (err.message?.includes('row-level security policy')) {
         setActionError("Database RLS Error: Please run the SQL migration script in Supabase SQL Editor to fix permissions for 'fees' and 'ledger' tables. You can find the script in 'src/services/migration_fees_and_ledger_rls.sql'.");
      } else {
         setActionError(err.message); 
      }
    } finally { 
      collectFeeLockRef.current = false;
      setIsSaving(false); 
    }
  };

  const handleShowHistory = async (student: any) => {
    setHistoryStudent(student);
    setShowHistoryModal(true);
    fetchStudentHistory(student.student_id, historyYear);
  };

  const fetchStudentHistory = async (studentId: string, year: string) => {
    const [{ data }, { data: settingsData }] = await Promise.all([
      supabase.from('fees')
        .select('*')
        .eq('student_id', studentId)
        .like('month', `${year}-%`),
      supabase.from('student_fee_settings').select('*').eq('student_id', studentId)
    ]);
    setStudentFeeHistory(data || []);
    setHistoryStudentSettings(settingsData || []);
  };

  useEffect(() => {
      if (historyStudent) {
          fetchStudentHistory(historyStudent.student_id, historyYear);
      }
  }, [historyYear]);

  const handleDownloadClassReport = async (downloadLang: 'en' | 'bn' = lang) => {
    if (feesReport.length === 0) {
      setActionError('No data to download');
      return;
    }

    const className = classes.find(c => c.id === selectedClass)?.class_name || 'All Classes';

    setIsDownloading(true);
    setDownloadProgress(0);
    try {
      await generateClassFeeReportPDF(
          className,
          selectedMonth,
          feesReport,
          madrasah,
          downloadLang,
          (p) => setDownloadProgress(p)
      );
    } catch (error) {
      console.error('Download error:', error);
      setActionError('Error downloading PDF');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  const handleDownloadRecentReceiptPDF = async () => {
    if (!recentCollectedReceipt) return;
    setIsDownloading(true);
    setDownloadProgress(0);
    try {
      await generateFeeReceiptPDF_Universal(
        recentCollectedReceipt.student,
        recentCollectedReceipt.month,
        madrasah,
        lang,
        (p) => setDownloadProgress(p),
        false,
        recentCollectedReceipt.receiptTitle,
        recentCollectedReceipt.voucherNo
      );
    } catch (error) {
      console.error('Recent Receipt Download Error:', error);
      setActionError(lang === 'bn' ? 'রসিদ ডাউনলোড করতে সমস্যা হয়েছে।' : 'Error downloading PDF');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  const handleDownloadReceipt = async (student: any, downloadLang: 'en' | 'bn' = lang, mode: 'print' | 'download' = 'download') => {
    const className = classes.find(c => c.id === student.class_id)?.class_name || student.class_name || '';
    const feeCats = student.fee_items && student.fee_items.length > 0
      ? student.fee_items
      : [{ name: downloadLang === 'bn' ? 'স্টুডেন্ট ফি' : 'Student Fee', amount: Number(student.total_payable || student.total_paid || 0) }];
    const hasAdmission = feeCats.some((fi: any) => /ভর্তি|admission/i.test(fi?.name || ''));
    const hasMonthly = feeCats.some((fi: any) => /মাসিক|বেতন|monthly|tuition/i.test(fi?.name || ''));
    const isAdmissionOnly = hasAdmission && !hasMonthly;
    const periodLabel = isAdmissionOnly
      ? (downloadLang === 'bn' ? 'ভর্তি রসিদ' : 'Admission Receipt')
      : selectedMonth;
    const receiptTitle = isAdmissionOnly
      ? (downloadLang === 'bn' ? 'ভর্তি রসিদ' : 'ADMISSION RECEIPT')
      : undefined;

    if (mode === 'print') {
      const previousDue = Math.max(0, Number(student.balance_due || 0));
      setThermalReceiptData({
        student: {
          ...student,
          class_name: className,
          section: student.student_type || '',
          previous_due: previousDue,
          fee_items: feeCats,
          discount: Number(student.discount || 0),
          receipt_title: receiptTitle,
          is_admission_receipt: isAdmissionOnly,
        },
        month: periodLabel,
        paymentDetails: {
          paidAmount: Number(student.total_paid || 0),
          discount: Number(student.discount || 0),
          previousDue: previousDue,
          currentDue: Number(student.balance_due || 0),
          paymentMethod: 'Cash',
          feeItems: feeCats
        }
      });
      setShowThermalModal(true);
      return;
    }

    setIsDownloading(true);
    setDownloadProgress(0);
    try {
        await generateFeeReceiptPDF_Universal(
            { 
              ...student, 
              class_name: className, 
              section: student.student_type ? student.student_type : '',
              discount: Number(student.discount || 0),
              receipt_title: receiptTitle,
              is_admission_receipt: isAdmissionOnly,
            },
            periodLabel,
            madrasah,
            downloadLang,
            (p) => setDownloadProgress(p),
            false,
            receiptTitle
        );
    } catch (error) {
        console.error('Download error:', error);
        setActionError('Error downloading PDF');
    } finally {
        setIsDownloading(false);
        setDownloadProgress(0);
    }
  };

  if (activeTab === 'fees') {
    return (
      <div className="space-y-4 animate-in slide-in-from-bottom-5 relative">
         {/* Download Indicator */}
         {isDownloading && (
           <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[1000] flex items-center justify-center p-4">
             <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 max-w-sm w-full shadow-2xl text-center animate-in zoom-in duration-300">
               <div className="relative w-24 h-24 mx-auto mb-6">
                 <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                   <circle 
                     className="text-slate-100 dark:text-slate-800" 
                     strokeWidth="8" 
                     stroke="currentColor" 
                     fill="transparent" 
                     r="42" 
                     cx="50" 
                     cy="50" 
                   />
                   <circle 
                     className="text-blue-600 transition-all duration-300 ease-out" 
                     strokeWidth="8" 
                     strokeDasharray={263.89} 
                     strokeDashoffset={263.89 * (1 - downloadProgress / 100)} 
                     strokeLinecap="round" 
                     stroke="currentColor" 
                     fill="transparent" 
                     r="42" 
                     cx="50" 
                     cy="50" 
                   />
                 </svg>
                 <div className="absolute inset-0 flex items-center justify-center font-black text-xl dark:text-white">
                   {downloadProgress}%
                 </div>
               </div>
               <h3 className="text-xl font-black mb-2 dark:text-white">
                 {lang === 'bn' ? 'ফাইল তৈরি হচ্ছে...' : 'Generating File...'}
               </h3>
               <p className="text-slate-500 text-sm">
                 {lang === 'bn' ? 'দয়া করে কিছুক্ষণ অপেক্ষা করুন।' : 'Please wait while we prepare your document.'}
               </p>
             </div>
           </div>
         )}

         <div className={`${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-4 rounded-[2rem] border shadow-bubble space-y-4`}>
            <div className="flex flex-wrap gap-3 items-center justify-between">
               {/* Class Selector */}
               <div className="relative flex-1 min-w-[140px]">
                  <button onClick={() => setShowClassDropdown(!showClassDropdown)} className={`w-full h-11 px-4 rounded-xl border flex items-center justify-between group active:scale-[0.98] transition-all ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                     <span className={`text-[11px] font-black truncate ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                        {selectedClass === 'all' 
                          ? (lang === 'bn' ? 'সব ক্লাস' : 'All Classes') 
                          : (classes.find(c => c.id === selectedClass)?.class_name || (lang === 'bn' ? 'শ্রেণি নির্বাচন করুন' : 'Select Class'))}
                      </span>
                     <ChevronDown size={16} className={`transition-colors ${isDark ? 'text-slate-500 group-hover:text-blue-400' : 'text-slate-400 group-hover:text-[#2563EB]'}`} />
                  </button>
                  {showClassDropdown && (
                      <div className={`absolute top-full left-0 right-0 mt-2 rounded-xl shadow-xl border z-50 p-1 max-h-48 overflow-y-auto animate-in fade-in zoom-in-95 duration-200 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}>
                          <button 
                            onClick={() => { setSelectedClass('all'); setShowClassDropdown(false); }} 
                            className={`w-full text-left px-3 py-2.5 rounded-lg text-[11px] font-black transition-colors flex items-center justify-between border-b ${isDark ? 'border-slate-700' : 'border-slate-50'} ${
                              selectedClass === 'all'
                                ? (isDark ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-50 text-blue-600')
                                : (isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-50')
                            }`}
                          >
                            {lang === 'bn' ? 'সব ক্লাস' : 'All Classes'}
                            {selectedClass === 'all' && <Check size={14} />}
                          </button>
                          {classes.map(c => (
                              <button 
                                key={c.id} 
                                onClick={() => { setSelectedClass(c.id); setShowClassDropdown(false); }} 
                                className={`w-full text-left px-3 py-2.5 rounded-lg text-[11px] font-black transition-colors flex items-center justify-between ${
                                  selectedClass === c.id
                                    ? (isDark ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-50 text-blue-600')
                                    : (isDark ? 'text-slate-400 hover:bg-slate-700 hover:text-blue-400' : 'text-slate-600 hover:bg-slate-50 hover:text-[#2563EB]')
                                }`}
                              >
                                {c.class_name}
                                {selectedClass === c.id && <Check size={14} />}
                              </button>
                          ))}
                      </div>
                  )}
               </div>

               {/* Month Selector */}
               <div className="relative flex-1 min-w-[140px]">
                  <input 
                    type="month" 
                    className={`w-full h-11 px-4 border rounded-xl text-[11px] font-black outline-none transition-all ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100 focus:border-blue-500/30' : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:border-[#2563EB]/30'}`} 
                    value={selectedMonth} 
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    min={activeYear?.start_date ? activeYear.start_date.slice(0, 7) : undefined}
                    max={activeYear?.end_date ? activeYear.end_date.slice(0, 7) : undefined}
                  />
               </div>

               {/* Status Filter */}
               <div className="relative flex-1 min-w-[140px]">
                   <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as any)}
                      className={`w-full h-11 pl-4 pr-9 border rounded-xl text-[11px] font-black outline-none appearance-none bg-none transition-all ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100 focus:border-blue-500/30' : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:border-[#2563EB]/30'}`}
                  >
                      <option value="all">{lang === 'bn' ? 'সব স্ট্যাটাস' : 'All Status'}</option>
                      <option value="paid">{lang === 'bn' ? 'পরিশোধিত (Paid)' : 'Paid'}</option>
                      <option value="partial">{lang === 'bn' ? 'আংশিক (Partial)' : 'Partial'}</option>
                      <option value="unpaid">{lang === 'bn' ? 'বকেয়া (Unpaid)' : 'Unpaid'}</option>
                  </select>
                  <ChevronDown className={`absolute right-3 top-3.5 pointer-events-none ${isDark ? 'text-slate-500' : 'text-slate-400'}`} size={16}/>
               </div>

               {/* Download Report Button */}
               {canViewReports && (
                 <button 
                    onClick={() => {
                        setDownloadAction(() => (l: 'en' | 'bn') => handleDownloadClassReport(l));
                        setShowDownloadLangModal(true);
                    }}
                    disabled={feesReport.length === 0}
                    className={`h-11 px-6 rounded-xl text-[11px] font-black uppercase flex items-center gap-2 active:scale-95 transition-all shadow-lg disabled:opacity-50 disabled:shadow-none ${isDark ? 'bg-emerald-500/20 text-emerald-400 shadow-emerald-900/20' : 'bg-emerald-500 text-white shadow-emerald-200'}`}
                 >
                    <Download size={16} />
                    {lang === 'bn' ? 'রিপোর্ট ডাউনলোড' : 'Download Report'}
                 </button>
               )}
            </div>
         </div>

         {fetchError && (
            <div className={`p-4 border rounded-2xl flex items-center gap-3 text-xs font-bold shadow-sm ${isDark ? 'bg-red-500/10 border-red-500/20 text-red-400' : 'bg-red-50 border-red-100 text-red-600'}`}>
               <div className="bg-red-500 text-white p-2 rounded-xl">
                  <AlertCircle size={20} />
               </div>
               <div className="flex-1">
                  <p className="font-black">স্কিমা এরর!</p>
                  <p className="opacity-70">{fetchError}</p>
                  <p className="mt-1 font-normal opacity-60">সমাধান: SQL এডিটর থেকে নতুন প্রোভাইড করা কোডটি রান করুন।</p>
               </div>
               <button onClick={() => fetchData()} className={`px-3 py-1.5 rounded-lg border active:scale-95 ${isDark ? 'bg-slate-800 border-slate-700 text-slate-400' : 'bg-white border-red-200 text-red-600'}`}><RefreshCw size={14}/></button>
            </div>
         )}

         {actionError && (
            <div className={`p-4 border rounded-2xl flex items-center gap-3 text-xs font-bold shadow-sm mb-4 ${isDark ? 'bg-red-500/10 border-red-500/20 text-red-400' : 'bg-red-50 border-red-100 text-red-600'}`}>
               <div className="bg-red-500 text-white p-2 rounded-xl">
                  <AlertCircle size={20} />
               </div>
               <div className="flex-1">
                  <p className="font-black">ত্রুটি!</p>
                  <p className="opacity-70">{actionError}</p>
               </div>
               <button onClick={() => setActionError(null)} className={`p-1.5 rounded-lg border active:scale-95 ${isDark ? 'bg-slate-800 border-slate-700 text-slate-400' : 'bg-white border-red-200 text-red-600'}`}><X size={14}/></button>
            </div>
         )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {loading ? (
              <div className={`flex flex-col items-center justify-center py-16 col-span-full ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                <Loader2 className="animate-spin mb-4" size={32} />
                <p className="text-[10px] font-black uppercase tracking-widest">ডাটা লোড হচ্ছে...</p>
              </div>
            ) : feesReport.length > 0 ? (
                (() => {
                  const filteredData = feesReport.filter((item: any) => {
                    if (statusFilter === 'all') return true;
                    return item.status === statusFilter;
                  });

                  return (
                    <>
                      {statusFilter !== 'all' && (
                        <div className="col-span-full mb-1">
                          <span className={`px-3 py-1 rounded-full text-[10px] font-black tracking-widest uppercase ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
                            {statusFilter === 'paid' ? 'পরিশোধিত' : statusFilter === 'partial' ? 'আংশিক' : 'বকেয়া'}: {filteredData.length} জন
                          </span>
                        </div>
                      )}
                      {filteredData.map((item: any) => {
                        const balance = Number(item.balance_due) || 0;
                        const paid = Number(item.total_paid) || 0;

                        const isFullyPaid = item.status === 'paid';
                        const isNoFeeSet = item.status === 'no_fee';
                        const isPartial = item.status === 'partial';
                        const isUnpaid = item.status === 'unpaid';
                        const isUpcoming = item.status === 'upcoming';
                        const hasBalance = balance > 0;
                        const hostelInfo: StudentHostelFeeInfo | null = isHostelEnabled ? (item.hostel_info || null) : null;
                        const canCollectHostelOnly = isNoFeeSet && Boolean(hostelInfo && hostelInfo.suggested_hostel_fee > 0);

                        return (
                        <div key={item.student_id} className={`p-3.5 sm:p-4 rounded-[1.8rem] border shadow-bubble flex items-center justify-between gap-2.5 group active:scale-[0.98] transition-all ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}>
                     <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-[0.95rem] flex items-center justify-center font-black shrink-0 ${isFullyPaid ? (isDark ? 'bg-emerald-500/20 text-emerald-400' : 'bg-emerald-50 text-emerald-500') : hasBalance ? (isDark ? 'bg-orange-500/20 text-orange-400' : 'bg-orange-50 text-orange-500') : (isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-50 text-[#2563EB]')}`}>
                           {item.roll || '-'}
                        </div>
                        <div className="min-w-0 flex-1">
                           <h5 
                             className={`font-black font-noto whitespace-normal break-words leading-snug mb-0.5 cursor-pointer hover:underline decoration-2 underline-offset-2 text-[13px] sm:text-sm ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}
                             onClick={() => onStudentClick ? onStudentClick(item) : handleShowHistory(item)}
                           >
                             {item.student_name}
                           </h5>
                           <div className="flex items-center gap-2 flex-wrap">
                              <p className={`text-[10px] font-bold uppercase whitespace-nowrap ${isUpcoming && balance === 0 ? (isDark ? 'text-slate-400' : 'text-slate-500') : 'text-red-500'}`}>বকেয়া: ৳{Math.max(0, balance)}</p>
                              {isUpcoming && (
                                <span className={`text-[9px] px-1.5 py-0.5 rounded-md font-black uppercase whitespace-nowrap ${isDark ? 'bg-indigo-500/20 text-indigo-300' : 'bg-blue-50 text-blue-700'}`}>
                                  {lang === 'bn' ? 'আসন্ন' : 'Upcoming'}
                                </span>
                              )}
                              {isNoFeeSet && !canCollectHostelOnly && <span className={`text-[7px] px-1.5 py-0.5 rounded-md font-black uppercase whitespace-nowrap ${isDark ? 'bg-slate-700 text-slate-400' : 'bg-slate-100 text-slate-500'}`}>No Fee Set</span>}
                           </div>
                        </div>
                     </div>
                     <div className="flex items-center gap-1.5 shrink-0">
                       {item.guardian_phone && (
                          <a
                            href={`tel:${item.guardian_phone}`}
                            className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center border shadow-sm shrink-0 transition-all ${isDark ? 'bg-slate-900 text-orange-400 border-orange-500/20 hover:bg-orange-500/10' : 'bg-white text-orange-500 border-orange-200 hover:bg-orange-50'} active:scale-95`}
                            title="কল করুন"
                          >
                             <Phone size={14} />
                          </a>
                       )}
                       {(madrasah?.config_json as any)?.features?.receipt_print_mode ? (
                        <button 
                           onClick={() => handleDownloadReceipt(item, lang, 'print')}
                           className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center border shadow-sm shrink-0 transition-all ${isDark ? 'bg-blue-900/20 text-blue-400 border-blue-700/50 hover:bg-blue-800/40 hover:text-blue-300' : 'bg-blue-50 text-blue-600 border-blue-100 hover:bg-blue-100 hover:text-[#1d4ed8]'} active:scale-95`}
                           title="Print Receipt"
                        >
                           <Printer size={15} />
                        </button>
                      ) : (
                        <button 
                           onClick={() => {
                               setDownloadAction(() => (l: 'en' | 'bn') => handleDownloadReceipt(item, l, 'download'));
                               setShowDownloadLangModal(true);
                           }}
                           className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center border shadow-sm shrink-0 transition-all ${isDark ? 'bg-slate-900 text-slate-400 border-slate-700 hover:bg-slate-700 hover:text-blue-400' : 'bg-white text-slate-400 border-slate-100 hover:bg-blue-50 hover:text-[#2563EB] hover:border-blue-100'} active:scale-95`}
                           title="Download Receipt"
                        >
                           <Download size={15} />
                        </button>
                      )}
                       {isReadOnly ? (
                         <span
                           className={`px-3 py-2 rounded-lg text-[10px] font-black uppercase whitespace-nowrap shrink-0 border ${
                             isFullyPaid ? (isDark ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' : 'bg-emerald-100 text-emerald-700 border-emerald-200') :
                             isPartial ? (isDark ? 'bg-blue-500/20 text-blue-300 border-blue-500/30' : 'bg-blue-50 text-blue-600 border-blue-100') :
                             isUpcoming ? (isDark ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' : 'bg-blue-50 text-blue-700 border-blue-200') :
                             (isNoFeeSet && !canCollectHostelOnly) ? (isDark ? 'bg-slate-700/60 text-slate-400 border-slate-600' : 'bg-slate-100 text-slate-500 border-slate-200') :
                             (isDark ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' : 'bg-amber-50 text-amber-700 border-amber-200')
                           }`}
                         >
                           {isFullyPaid ? (lang === 'bn' ? 'পরিশোধিত' : 'PAID') : isPartial ? (lang === 'bn' ? 'আংশিক' : 'PARTIAL') : isUpcoming ? (lang === 'bn' ? 'আসন্ন' : 'Upcoming') : (isNoFeeSet && !canCollectHostelOnly) ? (lang === 'bn' ? 'ফি নেই' : 'No Fee') : (lang === 'bn' ? 'বকেয়া' : 'DUE')}
                         </span>
                       ) : (
                         <button 
                            onClick={() => { setSelectedStudent(item); initializeFeeCollection(item); setShowFeeCollection(true); }} 
                            disabled={isFullyPaid || (isNoFeeSet && !canCollectHostelOnly)} 
                            className={`px-3 py-2 rounded-lg text-[10px] font-black uppercase whitespace-nowrap shrink-0 transition-all shadow-sm ${
                              isFullyPaid ? (isDark ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-emerald-100 text-emerald-600 border border-emerald-200') : 
                              isPartial ? (isDark ? 'bg-[#2563EB]/20 text-[#2563EB] border border-[#2563EB]/30' : 'bg-blue-50 text-blue-600 border border-blue-100') :
                              (isNoFeeSet && !canCollectHostelOnly) ? (isDark ? 'bg-slate-700 text-slate-500 cursor-not-allowed' : 'bg-slate-100 text-slate-400 cursor-not-allowed') : 
                              isUnpaid ? 'bg-orange-500 text-white active:scale-95 shadow-orange-200' : 
                              'bg-[#2563EB] text-white active:scale-95 shadow-blue-200'
                            }`}
                         >
                            {isFullyPaid ? (lang === 'bn' ? 'পরিশোধিত' : 'PAID') : isPartial ? (lang === 'bn' ? 'আংশিক' : 'PARTIAL') : (isNoFeeSet && !canCollectHostelOnly) ? (lang === 'bn' ? 'ফি নেই' : 'No Fee') : (lang === 'bn' ? 'ফি জমা' : 'Collect')}
                         </button>
                       )}
                     </div>
                  </div>
                  );
                })}
                </>
                );
              })()
            ) : !selectedClass ? (
              <div className={`text-center py-16 rounded-[3rem] border-2 border-dashed mx-2 px-6 flex flex-col items-center col-span-full ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                 <div className={`w-16 h-16 rounded-full flex items-center justify-center mb-5 ${isDark ? 'bg-slate-800 text-slate-700' : 'bg-blue-50 text-blue-200'}`}>
                    <Info size={32} />
                 </div>
                 <h3 className={`text-lg font-black font-noto leading-tight ${isDark ? 'text-slate-100' : 'text-[#1E293B]'}`}>
                   {lang === 'bn' ? 'শ্রেণি নির্বাচন করুন' : 'Select Class'}
                 </h3>
                 <p className="text-slate-400 text-[10px] font-bold mt-2 uppercase tracking-wide leading-relaxed">
                   {lang === 'bn' ? 'শিক্ষার্থীদের ফি দেখতে একটি নির্দিষ্ট শ্রেণি নির্বাচন করুন।' : 'Select a specific class to view student fees.'}
                 </p>
              </div>
            ) : !fetchError && (
              <div className={`text-center py-16 rounded-[3rem] border-2 border-dashed mx-2 px-6 flex flex-col items-center col-span-full ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                 <div className={`w-16 h-16 rounded-full flex items-center justify-center mb-5 ${isDark ? 'bg-slate-800 text-slate-700' : 'bg-blue-50 text-blue-200'}`}>
                    {anyStudentsInMadrasah ? <Info size={32} /> : <Users size={32} />}
                 </div>
                 <h3 className={`text-lg font-black font-noto leading-tight ${isDark ? 'text-slate-100' : 'text-[#1E293B]'}`}>
                   {anyStudentsInMadrasah ? 'রিপোর্ট পাওয়া যায়নি' : 'কোনো শিক্ষার্থী পাওয়া যায়নি'}
                 </h3>
                 <p className="text-slate-400 text-[10px] font-bold mt-2 uppercase tracking-wide leading-relaxed">
                   {anyStudentsInMadrasah 
                      ? 'আপনার ডাটাবেসে শিক্ষার্থী আছে, কিন্তু তারা সম্ভবত সঠিক শ্রেণিতে নিবন্ধিত নয় অথবা ডাটাবেস ফাংশনে সমস্যা হচ্ছে।'
                      : `এই ${institutionPossessiveBn} অধীনে কোনো শিক্ষার্থী নিবন্ধিত নেই। অনুগ্রহ করে শিক্ষার্থী যোগ করুন।`}
                 </p>
              </div>
            )}
          </div>

         {/* COLLECT FEE MODAL */}
         {/* Modals */}
      {showDownloadLangModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-md z-[1001] flex items-center justify-center p-4">
              <div className={`rounded-[2.5rem] p-8 w-full max-w-sm shadow-2xl border animate-in zoom-in-95 duration-300 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-white/20'}`}>
                  <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-sm ${isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-50 text-blue-600'}`}>
                      <Download size={32} strokeWidth={2.5} />
                  </div>
                  
                  <h3 className={`text-xl font-black mb-2 text-center font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>ভাষা নির্বাচন করুন</h3>
                  <p className="text-[10px] text-slate-400 font-bold uppercase text-center mb-8 tracking-widest">Select PDF Language</p>
                  
                  <div className="space-y-3">
                      <button 
                          onClick={async () => {
                              if (downloadAction) {
                                  setShowDownloadLangModal(false);
                                  await downloadAction('bn');
                              }
                          }}
                          className={`w-full py-4 font-black rounded-2xl shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-3 ${isDark ? 'bg-emerald-600 text-white shadow-emerald-900/20 hover:bg-emerald-500' : 'bg-emerald-500 text-white shadow-emerald-200 hover:bg-emerald-600'}`}
                      >
                          <span className="text-sm">বাংলা (Bengali)</span>
                      </button>
                      
                      <button 
                          onClick={async () => {
                              if (downloadAction) {
                                  setShowDownloadLangModal(false);
                                  await downloadAction('en');
                              }
                          }}
                          className={`w-full py-4 font-black rounded-2xl shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-3 ${isDark ? 'bg-blue-600 text-white shadow-blue-900/20 hover:bg-blue-500' : 'bg-blue-600 text-white shadow-blue-200 hover:bg-blue-700'}`}
                      >
                          <span className="text-sm">English</span>
                      </button>
                      
                      <button 
                          onClick={() => setShowDownloadLangModal(false)}
                          className={`w-full py-4 rounded-2xl active:scale-[0.98] transition-all mt-4 font-black ${isDark ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-50 text-slate-400 hover:bg-slate-100'}`}
                      >
                          বাতিল (Cancel)
                      </button>
                  </div>
              </div>
          </div>
      )}

      {showFeeCollection && selectedStudent && (
            <div className="fixed inset-0 bg-black/60 backdrop-blur-xl z-[999] flex items-center justify-center p-4 sm:p-6">
                <div className={`w-full max-w-sm rounded-[2.5rem] shadow-2xl border overflow-hidden animate-in zoom-in-95 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                    <div className="p-6 sm:p-8 space-y-6 overflow-y-auto max-h-[80vh]">
                    <div className="flex items-center justify-between">
                        <h3 className={`text-xl font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>ফি সংগ্রহ করুন</h3>
                        <button onClick={() => { setShowFeeCollection(false); setVoucherNo(''); }} className={`w-9 h-9 rounded-xl flex items-center justify-center ${isDark ? 'bg-slate-800 text-slate-500' : 'bg-slate-50 text-slate-300'}`}><X size={20} /></button>
                    </div>
                    <div className={`p-6 rounded-3xl border text-center ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                        <p className="text-[10px] font-black text-slate-400 uppercase mb-1">শিক্ষার্থীর নাম</p>
                        <h4 className={`text-xl font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>{selectedStudent.student_name}</h4>
                        {isHostelEnabled && selectedStudent.hostel_info && (() => {
                          const hInfo: StudentHostelFeeInfo = selectedStudent.hostel_info;
                          const rBadge = getHostelResidentialBadge(hInfo.residential_type, lang, isDark);
                          const fBadge = getHostelFeeCategoryBadge(hInfo.fee_category, lang, isDark);
                          return (
                            <div className="mt-2 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-center gap-1.5">
                                <span className={`text-[10px] px-2 py-0.5 rounded-lg border font-black font-noto ${rBadge.cls}`}>{rBadge.label}</span>
                                <span className={`text-[10px] px-2 py-0.5 rounded-lg border font-black font-noto ${fBadge.cls}`}>{fBadge.label}</span>
                                {hInfo.room_number && (
                                  <span className={`text-[10px] px-2 py-0.5 rounded-lg border font-bold font-noto ${isDark ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' : 'bg-indigo-50 text-indigo-700 border-indigo-200'}`}>
                                    {lang === 'bn' ? `রুম ${hInfo.room_number}` : `Room ${hInfo.room_number}`}{hInfo.seat_number ? ` · ${hInfo.seat_number}` : ''}
                                  </span>
                                )}
                              </div>
                              {hInfo.residential_type !== 'non_residential' && (hInfo.monthly_seat_fee > 0 || hInfo.monthly_boarding_fee > 0) && (
                                <p className={`text-[10px] font-bold font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                                  {lang === 'bn'
                                    ? `সিট ৳${hInfo.monthly_seat_fee} + বোর্ডিং ৳${hInfo.monthly_boarding_fee} → প্রস্তাবিত ৳${hInfo.suggested_hostel_fee}`
                                    : `Seat ৳${hInfo.monthly_seat_fee} + Boarding ৳${hInfo.monthly_boarding_fee} → Suggested ৳${hInfo.suggested_hostel_fee}`}
                                  {hInfo.fee_category === 'half_free' ? (lang === 'bn' ? ' (৫০% ছাড়)' : ' (50% off)') : hInfo.fee_category === 'lillah_free' ? (lang === 'bn' ? ' (লিল্লাহ ফ্রি)' : ' (Lillah Free)') : ''}
                                </p>
                              )}
                            </div>
                          );
                        })()}
                        <div className="grid grid-cols-3 gap-2 mt-4">
                            <div className={`p-2.5 rounded-2xl border shadow-sm ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
                              <p className="text-[7px] font-black text-slate-400 uppercase"> প্রদেয় </p>
                              <p className={`font-black text-sm ${isDark ? 'text-blue-400' : 'text-blue-600'}`}>৳{selectedStudent.total_payable}</p>
                            </div>
                            <div className={`p-2.5 rounded-2xl border shadow-sm ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
                              <p className="text-[7px] font-black text-slate-400 uppercase"> পরিশোধিত </p>
                              <p className={`font-black text-sm ${isDark ? 'text-emerald-400' : 'text-green-600'}`}>৳{selectedStudent.total_paid}</p>
                            </div>
                            <div className={`p-2.5 rounded-2xl border shadow-sm ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
                              <p className="text-[7px] font-black text-slate-400 uppercase"> বকেয়া </p>
                              <p className={`font-black text-sm ${isDark ? 'text-red-400' : 'text-red-600'}`}>৳{Math.max(0, Number(selectedStudent.balance_due))}</p>
                            </div>
                        </div>
                    </div>
                    <div className="space-y-4">
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">ফি-র বিবরণ ও ধরণ (Fee Names)</label>
                            <div className={`rounded-2xl p-4 border max-h-40 overflow-y-auto ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                                <div className="space-y-2">
                                    {(() => {
                                        const displayItems = availableFeeItems.length > 0 ? availableFeeItems : (selectedStudent.fee_items || []);
                                        if (displayItems.length > 0) {
                                            return displayItems.map((item: any, idx: number) => {
                                                const itemName = item.fee_name || item.name || `ফি ${idx + 1}`;
                                                const itemAmt = item.amount || 0;
                                                const isPaid = (paidFeeCategories || []).includes(itemName);
                                                const isSelected = (selectedFeeCategories || []).includes(itemName);
                                                
                                                return (
                                                    <div key={item.id || idx} className={`flex flex-col gap-2 p-3 rounded-xl transition-colors ${isPaid ? (isDark ? 'bg-emerald-500/10' : 'bg-emerald-50') : (isDark ? 'bg-slate-900 border border-slate-700' : 'bg-white border border-slate-100')}`}>
                                                        <label className={`flex items-center gap-3 cursor-pointer`}>
                                                            <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${isSelected || isPaid ? 'bg-[#2563EB] border-[#2563EB]' : (isDark ? 'border-slate-600' : 'border-slate-300')} ${isPaid ? 'opacity-50' : ''}`}>
                                                                {(isSelected || isPaid) && <CheckCircle2 size={14} className="text-white" />}
                                                            </div>
                                                            <input 
                                                                type="checkbox" 
                                                                className="hidden"
                                                                checked={isSelected || isPaid}
                                                                disabled={isPaid}
                                                                onChange={(e) => {
                                                                    if (isPaid) return;
                                                                    let newCategories = [];
                                                                    if (e.target.checked) {
                                                                        newCategories = [...selectedFeeCategories, itemName];
                                                                    } else {
                                                                        newCategories = selectedFeeCategories.filter(c => c !== itemName);
                                                                    }
                                                                    setSelectedFeeCategories(newCategories);
                                                                    setCollectAmount(calculateTotal(newCategories, discount, displayItems));
                                                                }}
                                                            />
                                                            <div className="flex-1 flex justify-between items-center">
                                                                <span className={`text-xs font-black ${isPaid ? (isDark ? 'text-emerald-400' : 'text-emerald-600') : (isDark ? 'text-slate-200' : 'text-[#1E3A8A]')}`}>
                                                                    {itemName} {isPaid && '(পরিশোধিত)'}
                                                                </span>
                                                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${isDark ? 'text-slate-400 bg-slate-800' : 'text-slate-400 bg-slate-100'}`}>৳{itemAmt}</span>
                                                            </div>
                                                        </label>
                                                    </div>
                                                );
                                            });
                                        }
                                        return (
                                            <div className="text-center py-4 text-slate-400 text-xs font-bold">কোনো ফি আইটেম পাওয়া যায়নি। দয়া করে ফি সেটিংস থেকে আইটেম যোগ করুন।</div>
                                        );
                                     })()}
                                </div>
                            </div>
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">জমা টাকার পরিমাণ</label>
                            <div className="relative">
                              <input 
                                type="text" 
                                inputMode="decimal"
                                className={`w-full h-14 rounded-2xl px-12 font-black text-lg outline-none border-2 border-transparent transition-all ${isDark ? 'bg-slate-800 text-slate-100 focus:border-blue-500/20' : 'bg-slate-50 text-[#1E293B] focus:border-[#2563EB]/20'}`} 
                                placeholder="0.00" 
                                value={collectAmount} 
                                onChange={(e) => {
                                  let val = e.target.value;
                                  const numbers: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
                                  val = val.replace(/[০-৯]/g, match => numbers[match]);
                                  val = val.replace(/[^0-9.]/g, '');
                                  setCollectAmount(val);
                                }} 
                              />
                              <DollarSign className={`absolute left-4 top-4 ${isDark ? 'text-blue-400' : 'text-[#2563EB]'}`} size={20}/>
                            </div>
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">ছাড় / ডিসকাউন্ট (যদি থাকে)</label>
                            <div className="relative">
                              <input 
                                type="text" 
                                inputMode="decimal"
                                className={`w-full h-14 rounded-2xl px-12 font-black text-lg outline-none border-2 border-transparent transition-all ${isDark ? 'bg-slate-800 text-slate-100 focus:border-orange-500/20' : 'bg-slate-50 text-[#1E293B] focus:border-orange-500/20'}`} 
                                placeholder="0.00" 
                                value={discount} 
                                onChange={(e) => {
                                  let val = e.target.value;
                                  const numbers: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
                                  val = val.replace(/[০-৯]/g, match => numbers[match]);
                                  val = val.replace(/[^0-9.]/g, '');
                                  setDiscount(val);
                                  setCollectAmount(calculateTotal(selectedFeeCategories, val, availableFeeItems));
                                }} 
                              />
                              <Tag className={`absolute left-4 top-4 ${isDark ? 'text-orange-400' : 'text-orange-500'}`} size={20}/>
                            </div>
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">
                              {lang === 'bn' ? 'ভাউচার / সিরিয়াল নাম্বার (ঐচ্ছিক)' : 'Voucher / Serial No. (Optional)'}
                            </label>
                            <div className="relative">
                              <input 
                                type="text" 
                                className={`w-full h-12 rounded-2xl px-12 font-bold text-sm outline-none border-2 border-transparent transition-all ${isDark ? 'bg-slate-800 text-slate-100 placeholder:text-slate-500 focus:border-indigo-500/30' : 'bg-slate-50 text-[#1E293B] placeholder:text-slate-400 focus:border-indigo-500/20'}`} 
                                placeholder={lang === 'bn' ? 'যেমন: V-101 বা 0045 (না দিলেও চলবে)' : 'e.g., V-101 or 0045 (optional)'} 
                                value={voucherNo} 
                                onChange={(e) => setVoucherNo(e.target.value)} 
                              />
                              <Hash className={`absolute left-4 top-3.5 ${isDark ? 'text-indigo-400' : 'text-indigo-500'}`} size={18}/>
                            </div>
                        </div>
                        {collectError && (
                            <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-500 text-xs font-bold text-center">
                                {collectError}
                            </div>
                        )}
                        <button onClick={handleCollectFee} disabled={isSaving || collectAmount === ''} className="w-full py-5 bg-[#2563EB] text-white font-black rounded-full shadow-premium flex items-center justify-center gap-3 active:scale-95 transition-all text-base">
                            {isSaving ? <Loader2 className="animate-spin" /> : <><CheckCircle2 size={20}/> পেমেন্ট নিশ্চিত করুন</>}
                        </button>
                    </div>
                    </div>
                </div>
            </div>
         )}

         {/* HISTORY MODAL */}
         {showHistoryModal && historyStudent && (
            <div className="fixed inset-0 bg-black/60 backdrop-blur-xl z-[999] flex items-center justify-center p-4 sm:p-6">
                <div className={`w-full max-w-2xl rounded-[2.5rem] shadow-2xl border overflow-hidden animate-in zoom-in-95 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                    <div className="p-6 sm:p-8 space-y-6 overflow-y-auto max-h-[85vh]">
                    <div className="flex items-center justify-between">
                        <h3 className={`text-xl font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>ফি হিস্ট্রি</h3>
                        <button onClick={() => setShowHistoryModal(false)} className={`w-9 h-9 rounded-xl flex items-center justify-center ${isDark ? 'bg-slate-800 text-slate-500' : 'bg-slate-50 text-slate-300'}`}><X size={20} /></button>
                    </div>
                    
                    <div className={`flex items-center justify-between p-4 rounded-3xl border ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                        <div>
                            <p className="text-[10px] font-black text-slate-400 uppercase mb-1">শিক্ষার্থীর নাম</p>
                            <h4 className={`text-lg font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>{historyStudent.student_name}</h4>
                        </div>
                        <div className="w-32">
                            <select 
                                value={historyYear}
                                onChange={(e) => setHistoryYear(e.target.value)}
                                className={`w-full h-10 px-3 border rounded-xl text-sm font-bold outline-none ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-[#1E3A8A]'}`}
                            >
                                {[0, 1, 2].map(offset => {
                                    const year = (new Date().getFullYear() - offset).toString();
                                    return <option key={year} value={year}>{year}</option>;
                                })}
                            </select>
                        </div>
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                        {Array.from({ length: 12 }, (_, i) => {
                            const monthStr = `${historyYear}-${String(i + 1).padStart(2, '0')}`;
                            const monthName = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'][i];
                            
                            const recordsForMonth = studentFeeHistory.filter(f => f.month === monthStr);
                            let status = 'unpaid';
                            let totalProcessed = 0;
                            let totalCash = 0;
                            let totalDiscount = 0;
                            
                            const studentSettings = historyStudentSettings;
                            const now = new Date();
                            const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                            const yearStart = effectiveYearStart;
                            const isBeforeYearStart = yearStart && monthStr < yearStart.slice(0, 7);
                            
                            const studentFeeStructures = structures.filter(fs => {
                                const isClassMatch = fs.class_id === historyStudent.class_id || fs.class_id === null;
                                if (!isClassMatch) return false;
                                
                                const setting = studentSettings.find(ss => ss.fee_structure_id === fs.id);
                                const isEnabled = setting ? setting.is_enabled : true;
                                const isApplicable = isStructureApplicableForMonth(fs, monthStr, madrasah);
                                return isEnabled && isApplicable && !isBeforeYearStart;
                            });
                            const totalPayable = studentFeeStructures.reduce((sum, fs) => {
                                const setting = studentSettings?.find(ss => ss.fee_structure_id === fs.id);
                                const amountToCharge = setting?.custom_amount !== undefined && setting?.custom_amount !== null ? Number(setting.custom_amount) : Number(fs.amount);
                                return sum + amountToCharge;
                            }, 0);

                            if (recordsForMonth.length > 0) {
                                totalCash = recordsForMonth.reduce((sum, r) => sum + (Number(r.amount_paid) || 0), 0);
                                totalDiscount = recordsForMonth.reduce((sum, r) => sum + (Number(r.discount) || 0), 0);
                                totalProcessed = totalCash + totalDiscount;
                                
                                if (totalPayable > 0) {
                                    if (totalProcessed >= totalPayable) status = 'paid';
                                    else if (totalProcessed > 0) status = 'partial';
                                    else status = 'unpaid';
                                } else {
                                    status = totalProcessed > 0 ? 'paid' : 'no_fee';
                                }
                            } else if (totalPayable === 0) {
                                status = 'no_fee';
                            } else {
                                status = 'unpaid';
                            }

                            return (
                                <div key={monthStr} className={`p-4 rounded-2xl border flex flex-col items-center justify-center text-center gap-1 transition-all ${status === 'paid' ? (isDark ? 'bg-emerald-500/20 border-emerald-500/30' : 'bg-emerald-50 border-emerald-100') : status === 'partial' ? (isDark ? 'bg-orange-500/20 border-orange-500/30' : 'bg-orange-50 border-orange-100') : (isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100')}`}>
                                    <span className={`text-sm font-black ${status === 'paid' ? (isDark ? 'text-emerald-400' : 'text-emerald-700') : status === 'partial' ? (isDark ? 'text-orange-400' : 'text-orange-700') : 'text-slate-500'}`}>
                                        {monthName}
                                    </span>
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                                        status === 'paid' ? (isDark ? 'bg-emerald-500/30 text-emerald-300' : 'bg-emerald-200 text-emerald-800') : 
                                        status === 'partial' ? (isDark ? 'bg-orange-500/30 text-orange-300' : 'bg-orange-200 text-orange-800') : 
                                        status === 'no_fee' ? (isDark ? 'bg-slate-700 text-slate-400' : 'bg-slate-100 text-slate-500') :
                                        (isDark ? 'bg-slate-700 text-slate-400' : 'bg-slate-200 text-slate-600')
                                    }`}>
                                        {status === 'paid' ? 'পরিশোধিত' : status === 'partial' ? 'পরিশোধিত' : status === 'no_fee' ? 'ফি নেই' : 'বকেয়া'}
                                    </span>
                                    {totalProcessed > 0 && (
                                        <div className="flex flex-col items-center mt-1">
                                           <span className={`text-xs font-black ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>৳{totalCash}</span>
                                           {totalDiscount > 0 && <span className="text-[7px] font-bold text-orange-500 leading-none">(-৳{totalDiscount} ছাড়)</span>}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                    </div>
                </div>
            </div>
         )}

         {/* Instant Receipt PDF Download Banner after Fee Collection */}
         {recentCollectedReceipt && !showThermalModal && (
            <div className={`fixed bottom-20 sm:bottom-6 left-4 right-4 sm:left-auto sm:right-6 z-[950] sm:max-w-md rounded-2xl border shadow-2xl p-4 animate-in slide-in-from-bottom-4 duration-300 ${isDark ? 'bg-slate-900 border-emerald-500/30 text-white' : 'bg-white border-emerald-200 text-slate-900'}`}>
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <CheckCircle2 size={22} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-black font-noto text-emerald-600 dark:text-emerald-400">
                        {recentCollectedReceipt.isAdmission
                          ? (lang === 'bn' ? 'ভর্তি ফি সংগ্রহ সফল হয়েছে!' : 'Admission Fee Collected!')
                          : (lang === 'bn' ? 'ফি সংগ্রহ সফল হয়েছে!' : 'Fee Collected Successfully!')}
                      </p>
                      <p className={`text-sm font-black font-noto truncate mt-0.5 ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                        {recentCollectedReceipt.student?.student_name} · ৳{(Number(recentCollectedReceipt.paidAmount) || 0).toLocaleString()}
                      </p>
                      <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto truncate">
                        {recentCollectedReceipt.feeItems.map(i => i.name).join(', ')}
                      </p>
                      {recentCollectedReceipt.voucherNo && (
                        <span className={`inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-black tracking-wider ${isDark ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30' : 'bg-indigo-50 text-indigo-700 border border-indigo-200'}`}>
                          {lang === 'bn' ? `ভাউচার/সিরিয়াল: #${recentCollectedReceipt.voucherNo}` : `Voucher/SL: #${recentCollectedReceipt.voucherNo}`}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setRecentCollectedReceipt(null)}
                      aria-label={lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
                      className={`p-1.5 rounded-lg transition-colors shrink-0 ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-400 hover:bg-slate-100'}`}
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    <button
                      type="button"
                      onClick={handleDownloadRecentReceiptPDF}
                      disabled={isDownloading}
                      className="flex-1 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1d4ed8] text-white text-xs font-black font-noto flex items-center justify-center gap-2 shadow-md shadow-blue-500/20 active:scale-[0.98] transition-all disabled:opacity-60"
                    >
                      {isDownloading ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
                      <span>
                        {recentCollectedReceipt.isAdmission
                          ? (lang === 'bn' ? 'ভর্তি রসিদ PDF ডাউনলোড করুন' : 'Download Admission Receipt PDF')
                          : (lang === 'bn' ? 'রসিদ PDF ডাউনলোড করুন' : 'Download Receipt PDF')}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
         )}

         {/* 58mm Thermal Receipt Preview & Print Modal */}
         {thermalReceiptData && (
            <ThermalReceiptPreviewModal
              isOpen={showThermalModal}
              onClose={() => {
                setShowThermalModal(false);
                setThermalReceiptData(null);
              }}
              student={thermalReceiptData.student}
              month={thermalReceiptData.month}
              madrasah={madrasah}
              lang={lang}
              receiptId={thermalReceiptData.receiptId}
              voucherNo={thermalReceiptData.voucherNo}
              paymentDetails={thermalReceiptData.paymentDetails}
            />
         )}
      </div>
    );
  }

  if (activeTab === 'structures') {
    return (
      <div className="space-y-4 animate-in slide-in-from-bottom-5">
         {actionError && (
            <div className={`p-4 border rounded-2xl flex items-center gap-3 text-xs font-bold shadow-sm mb-4 ${isDark ? 'bg-red-500/10 border-red-500/20 text-red-400' : 'bg-red-50 border-red-100 text-red-600'}`}>
               <div className="bg-red-500 text-white p-2 rounded-xl">
                  <AlertCircle size={20} />
               </div>
               <div className="flex-1">
                  <p className="font-black">ত্রুটি!</p>
                  <p className="opacity-70">{actionError}</p>
               </div>
               <button onClick={() => setActionError(null)} className={`p-1.5 rounded-lg border active:scale-95 ${isDark ? 'bg-slate-800 border-slate-700 text-slate-400' : 'bg-white border-red-200 text-red-600'}`}><X size={14}/></button>
            </div>
         )}

         <div className={`p-6 rounded-[2.5rem] border shadow-bubble ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                <div>
                    <h3 className={`text-lg font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'ফি সেটিংস' : 'Fee Settings'}</h3>
                    <p className="text-[10px] font-bold text-slate-400 uppercase">{lang === 'bn' ? `${institutionPossessiveBn} ফি কাঠামো ও ক্যাটাগরি নির্ধারণ করুন` : 'Set up institution fee structures & categories'}</p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    <button 
                        onClick={() => setShowCategoryManager(true)}
                        className={`px-3.5 py-2.5 rounded-xl border text-xs font-black flex items-center gap-1.5 transition-all active:scale-95 shadow-sm ${isDark ? 'bg-slate-800 border-slate-700 text-blue-400 hover:bg-slate-700' : 'bg-blue-50 border-blue-100 text-[#2563EB] hover:bg-blue-100'}`}
                        title={lang === 'bn' ? 'ফি ক্যাটাগরি সেটিংস' : 'Fee Categories'}
                    >
                        <Layers size={15} />
                        <span>{lang === 'bn' ? 'ক্যাটাগরি সেটিংস' : 'Categories'}</span>
                    </button>

                    <button 
                        onClick={() => {
                            const defCat = feeCategories[0] || { id: 'monthly_tuition', name: 'মাসিক বেতন', frequency: 'monthly' };
                            setEditingStructureId(null);
                            setStructureCategoryId(defCat.id);
                            setCategory(defCat.name);
                            setAmount('');
                            setStructureSelectedClass('');
                            const yr = new Date().getFullYear();
                            setStartMonth(`${yr}-01`);
                            setEndMonth(`${yr}-12`);
                            setDueDate(activeYearEndDate);
                            setStartDate(effectiveYearStart || '');
                            setHasDateRange(defCat.frequency === 'monthly');
                            setExamFeeMode('same_all_year');
                            setSelectedExamMonths(['04', '08', '11']);
                            setSpecificExamTitle(lang === 'bn' ? '১ম সাময়িক পরীক্ষা ফি' : '1st Term Exam Fee');
                            setSingleExamMonth(`${yr}-04`);
                            setShowStructureCategoryDropdown(false);
                            setShowStructureClassDropdown(false);
                            setShowAddStructure(true);
                        }} 
                        className="px-4 py-2.5 bg-[#2563EB] text-white rounded-xl flex items-center justify-center gap-1.5 shadow-md shadow-blue-200 active:scale-95 transition-all text-xs font-black"
                    >
                        <Plus size={16} strokeWidth={3} />
                        <span>{lang === 'bn' ? 'নতুন ফি' : 'Add Fee'}</span>
                    </button>
                </div>
            </div>

            <div className="space-y-3">
                {structures.length > 0 ? (
                    Object.entries(structures.reduce((acc: any, s: any) => {
                        const className = s.classes?.class_name || (lang === 'bn' ? 'সব শ্রেণি' : 'All Classes');
                        if (!acc[className]) acc[className] = [];
                        acc[className].push(s);
                        return acc;
                    }, {})).map(([className, items]: [string, any]) => (
                        <div key={className} className="space-y-2">
                            <div className="flex items-center gap-2 px-2">
                                <div className={`h-px flex-1 ${isDark ? 'bg-slate-700' : 'bg-slate-100'}`}></div>
                                <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">{className}</span>
                                <div className={`h-px flex-1 ${isDark ? 'bg-slate-700' : 'bg-slate-100'}`}></div>
                            </div>
                            <div className="grid grid-cols-1 gap-2">
                                {items.map((s: any) => {
                                    const assignedCategory = getCategoryForStructure(s, feeCategories, madrasah);
                                    const freqInfo = FREQUENCY_LABELS[assignedCategory.frequency] || FREQUENCY_LABELS.custom;
                                    return (
                                    <div key={s.id} className={`p-4 rounded-2xl border flex items-center justify-between group transition-all ${isDark ? 'bg-slate-900/50 border-slate-700 hover:bg-slate-900' : 'bg-slate-50/50 border-slate-100 hover:bg-white hover:shadow-sm'}`}>
                                        <div className="flex items-center gap-3">
                                            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-sm ${isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-white text-[#2563EB]'}`}>
                                                <Tag size={18} />
                                            </div>
                                            <div>
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <h5 className={`font-black font-noto text-sm ${isDark ? 'text-slate-200' : 'text-[#1E3A8A]'}`}>{s.fee_name}</h5>
                                                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-md border flex items-center gap-1 ${
                                                        assignedCategory.color === 'emerald'
                                                          ? (isDark ? 'bg-emerald-950/60 border-emerald-800 text-emerald-300' : 'bg-emerald-50 border-emerald-200 text-emerald-700')
                                                          : assignedCategory.color === 'purple'
                                                          ? (isDark ? 'bg-purple-950/60 border-purple-800 text-purple-300' : 'bg-purple-50 border-purple-200 text-purple-700')
                                                          : assignedCategory.color === 'amber'
                                                          ? (isDark ? 'bg-amber-950/60 border-amber-800 text-amber-300' : 'bg-amber-50 border-amber-200 text-amber-700')
                                                          : (isDark ? 'bg-blue-950/60 border-blue-800 text-blue-300' : 'bg-blue-50 border-blue-200 text-blue-700')
                                                    }`}>
                                                        <Tag size={10} />
                                                        {assignedCategory.name}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2 flex-wrap mt-0.5">
                                                    <span className="text-[10px] font-bold text-slate-400">
                                                        {lang === 'bn' ? freqInfo.badgeBn : freqInfo.en}
                                                    </span>
                                                    {(() => {
                                                        const examMonths = getStructureExamMonths(s.id, madrasah);
                                                        if (examMonths.length > 0) {
                                                            const mNames = examMonths.map(m => MONTH_DEFINITIONS.find(d => d.value === m)?.nameBn).filter(Boolean).join(', ');
                                                            return (
                                                                <span className="text-[8.5px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
                                                                    {lang === 'bn' ? `পরীক্ষার মাস: ${mNames}` : `Exam: ${mNames}`}
                                                                </span>
                                                            );
                                                        }
                                                        if (s.start_date || s.due_date) {
                                                            return (
                                                                <span className="text-[10px] font-medium text-slate-400">
                                                                    • {formatMonthLabel(s.start_date?.slice(0, 7) || '', lang)} - {formatMonthLabel(s.due_date?.slice(0, 7) || '', lang)}
                                                                </span>
                                                            );
                                                        }
                                                        return (
                                                            <span className="text-[8.5px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                                                {lang === 'bn' ? 'উন্মুক্ত সময়সীমা' : 'No Date Limit'}
                                                            </span>
                                                        );
                                                    })()}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-4">
                                            <div className={`text-lg font-black ${isDark ? 'text-blue-400' : 'text-[#2563EB]'}`}>৳{s.amount?.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')}</div>
                                            {deleteConfirmId === s.id ? (
                                                <div className="flex flex-col items-end gap-1">
                                                    <span className="text-[9px] font-bold text-red-500">{lang === 'bn' ? 'সব ডাটা ডিলিট হয়ে যাবে!' : 'All structure data will be deleted!'}</span>
                                                    <div className="flex items-center gap-1">
                                                        <button onClick={async () => {
                                                            const { error } = await supabase.from('fee_structures').delete().eq('id', s.id);
                                                            if (error) {
                                                                console.error("Delete Error:", error);
                                                                setActionError((lang === 'bn' ? "ডিলিট করতে সমস্যা হয়েছে: " : "Failed to delete: ") + error.message);
                                                            } else {
                                                                await requestManager.invalidatePattern(`structures:${madrasah.id}`);
                                                                await requestManager.invalidatePattern(`structures_full:${madrasah.id}`);
                                                                clearGlobalSchoolFeeCache();
                                                                if (triggerRefresh) triggerRefresh();
                                                                fetchData();
                                                            }
                                                            setDeleteConfirmId(null);
                                                        }} className="bg-red-500 text-white text-[9px] px-2.5 py-1.5 rounded-lg font-black">{lang === 'bn' ? 'হ্যাঁ' : 'Yes'}</button>
                                                        <button onClick={() => setDeleteConfirmId(null)} className={`text-[9px] px-2.5 py-1.5 rounded-lg font-black ${isDark ? 'bg-slate-700 text-slate-300 hover:bg-slate-600' : 'bg-slate-200 text-slate-600 hover:bg-slate-300'}`}>{lang === 'bn' ? 'না' : 'No'}</button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="flex items-center gap-1">
                                                    <button onClick={() => {
                                                        setEditingStructureId(s.id);
                                                        const cat = getCategoryForStructure(s, feeCategories, madrasah);
                                                        setStructureCategoryId(cat.id);
                                                        setCategory(s.fee_name || cat.name);
                                                        setAmount(s.amount?.toString() || '');
                                                        setStructureSelectedClass(s.class_id || '');
                                                        setDueDate(s.due_date || '');
                                                        setStartDate(s.start_date || '');
                                                        const yr = new Date().getFullYear();
                                                        setStartMonth(s.start_date ? s.start_date.slice(0, 7) : `${yr}-01`);
                                                        setEndMonth(s.due_date ? s.due_date.slice(0, 7) : `${yr}-12`);
                                                        setHasDateRange(Boolean(s.start_date || s.due_date));
                                                        
                                                        const examMonths = getStructureExamMonths(s.id, madrasah);
                                                        const isExamCat = cat.id === 'exam_fee' || cat.frequency === 'exam' || cat.name?.includes('পরীক্ষা') || s.fee_name?.includes('পরীক্ষা') || s.fee_name?.includes('Exam');

                                                        if (examMonths && examMonths.length > 0) {
                                                            if (examMonths.length === 1 && !s.fee_name?.includes('সকল')) {
                                                                setExamFeeMode('different_per_exam');
                                                                setSpecificExamTitle(s.fee_name || '');
                                                                const examYr = s.due_date ? s.due_date.slice(0, 4) : s.start_date ? s.start_date.slice(0, 4) : `${yr}`;
                                                                setSingleExamMonth(`${examYr}-${examMonths[0].padStart(2, '0')}`);
                                                            } else {
                                                                setExamFeeMode('same_all_year');
                                                                setSelectedExamMonths(examMonths);
                                                            }
                                                        } else if (isExamCat) {
                                                            const derivedMonth = s.due_date ? s.due_date.slice(0, 7) : s.start_date ? s.start_date.slice(0, 7) : null;
                                                            if (derivedMonth) {
                                                                setExamFeeMode('different_per_exam');
                                                                setSpecificExamTitle(s.fee_name || '');
                                                                setSingleExamMonth(derivedMonth);
                                                            } else {
                                                                setExamFeeMode('same_all_year');
                                                                setSelectedExamMonths(['04', '08', '11']);
                                                                setSpecificExamTitle(s.fee_name || (lang === 'bn' ? '১ম সাময়িক পরীক্ষা ফি' : '1st Term Exam Fee'));
                                                                setSingleExamMonth(`${yr}-04`);
                                                            }
                                                        } else {
                                                            setExamFeeMode('same_all_year');
                                                            setSelectedExamMonths(['04', '08', '11']);
                                                            setSpecificExamTitle(s.fee_name || (lang === 'bn' ? '১ম সাময়িক পরীক্ষা ফি' : '1st Term Exam Fee'));
                                                            setSingleExamMonth(s.due_date ? s.due_date.slice(0, 7) : `${yr}-04`);
                                                        }

                                                        setShowStructureCategoryDropdown(false);
                                                        setShowStructureClassDropdown(false);
                                                        setShowAddStructure(true);
                                                    }} className={`w-8 h-8 flex items-center justify-center transition-colors ${isDark ? 'text-blue-400 hover:bg-slate-700' : 'text-[#2563EB] hover:bg-blue-50 rounded-lg'}`}>
                                                        <Edit3 size={16}/>
                                                    </button>
                                                    <button onClick={() => setDeleteConfirmId(s.id)} className={`w-8 h-8 flex items-center justify-center transition-colors ${isDark ? 'text-red-400 hover:bg-slate-700' : 'text-red-500 hover:bg-red-50 rounded-lg'}`}>
                                                        <Trash2 size={16}/>
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))
                ) : (
                    <div className={`text-center py-12 rounded-3xl border-2 border-dashed ${isDark ? 'bg-slate-900/50 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                        <div className={`w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-3 ${isDark ? 'bg-slate-800 text-slate-700' : 'bg-white text-slate-200'}`}>
                            <Tag size={24} />
                        </div>
                        <p className="text-slate-400 uppercase text-[10px] font-black">{lang === 'bn' ? 'কোনো ফি আইটেম নেই' : 'No fee structures found'}</p>
                    </div>
                )}
            </div>
         </div>

         {/* ADD / EDIT STRUCTURE MODAL */}
         {showAddStructure && (() => {
           const activeSelectedCat = feeCategories.find(c => c.id === structureCategoryId) || feeCategories[0];
           const isMonthlyCategory = activeSelectedCat?.frequency === 'monthly';
           const isExamCategory = structureCategoryId === 'exam_fee' || activeSelectedCat?.frequency === 'exam' || activeSelectedCat?.name?.includes('পরীক্ষা');
           const activeCatFreqLabel = activeSelectedCat ? (FREQUENCY_LABELS[activeSelectedCat.frequency] || FREQUENCY_LABELS.custom) : FREQUENCY_LABELS.custom;
           
           const calYear = new Date().getFullYear();
           const availableYears = [calYear - 1, calYear, calYear + 1];
           const monthPickerOptions = availableYears.flatMap(yr =>
             MONTH_DEFINITIONS.map(m => {
               const yrText = lang === 'bn' ? yr.toString().replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : yr.toString();
               return {
                 value: `${yr}-${m.value}`,
                 label: `${lang === 'bn' ? m.nameBn : m.nameEn} ${yrText}`
               };
             })
           );

           return (
            <div className="fixed inset-0 bg-black/60 backdrop-blur-xl z-[999] flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
               <div className={`w-full max-w-md rounded-2xl sm:rounded-[2.5rem] p-4 sm:p-6 space-y-4 animate-in zoom-in-95 shadow-2xl relative max-h-[92vh] flex flex-col my-auto border ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                  {/* Modal Header */}
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
                    <div>
                      <h3 className={`text-base sm:text-xl font-black font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>
                        {editingStructureId ? (lang === 'bn' ? 'ফি এডিট করুন' : 'Edit Fee Structure') : (lang === 'bn' ? 'ফি সেটআপ করুন' : 'Setup Fee Structure')}
                      </h3>
                      <p className="text-[11px] text-slate-400 font-medium">
                        {lang === 'bn' ? 'শ্রেণি ও ক্যাটাগরি অনুযায়ী ফি নির্ধারণ' : 'Configure fees by class and category'}
                      </p>
                    </div>
                    <button 
                      onClick={() => {
                        setShowAddStructure(false);
                        setShowStructureClassDropdown(false);
                        setShowStructureCategoryDropdown(false);
                      }} 
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isDark ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-50 text-slate-400 hover:bg-slate-100'}`}
                    >
                      <X size={18} />
                    </button>
                  </div>

                  {/* Scrollable Form Body */}
                  <div className="flex-1 overflow-y-auto pr-0.5 space-y-4 py-1">
                     {/* 1. SELECT CLASS (First field as requested) */}
                     <div className="relative">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 mb-1.5 block">
                          {lang === 'bn' ? '১. শ্রেণি নির্বাচন করুন *' : '1. Select Class *'}
                        </label>
                        <button 
                          type="button"
                          onClick={() => {
                            setShowStructureClassDropdown(!showStructureClassDropdown);
                            setShowStructureCategoryDropdown(false);
                          }} 
                          className={`w-full h-12 sm:h-13 px-4 rounded-xl sm:rounded-2xl border-2 flex items-center justify-between font-black transition-all ${
                            isDark ? 'bg-slate-800 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'
                          }`}
                        >
                           <div className="flex items-center gap-2 truncate">
                             <Users size={18} className="text-[#2563EB] shrink-0" />
                             <span className="truncate text-xs sm:text-sm font-black">
                               {classes.find(c => c.id === structureSelectedClass)?.class_name || (lang === 'bn' ? 'সব শ্রেণি (All Classes)' : 'All Classes')}
                             </span>
                           </div>
                           <ChevronDown size={18} className={`text-slate-400 transition-transform ${showStructureClassDropdown ? 'rotate-180' : ''}`} />
                        </button>
                        {showStructureClassDropdown && (
                            <div className={`absolute top-full left-0 right-0 mt-1.5 rounded-xl sm:rounded-2xl shadow-2xl border z-[1001] p-1.5 max-h-48 overflow-y-auto ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}>
                                <button 
                                  type="button"
                                  onClick={() => { setStructureSelectedClass(''); setShowStructureClassDropdown(false); }} 
                                  className={`w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-black transition-colors ${
                                    !structureSelectedClass 
                                      ? (isDark ? 'bg-blue-600/25 text-blue-300' : 'bg-blue-50 text-[#2563EB]') 
                                      : (isDark ? 'text-slate-100 hover:bg-slate-700' : 'text-[#1E3A8A] hover:bg-slate-50')
                                  }`}
                                >
                                  {lang === 'bn' ? 'সব শ্রেণি (সকল শিক্ষার্থীর জন্য)' : 'All Classes'}
                                </button>
                                {classes.map(c => (
                                    <button 
                                      key={c.id} 
                                      type="button"
                                      onClick={() => { setStructureSelectedClass(c.id); setShowStructureClassDropdown(false); }} 
                                      className={`w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-black transition-colors ${
                                        structureSelectedClass === c.id 
                                          ? (isDark ? 'bg-blue-600/25 text-blue-300' : 'bg-blue-50 text-[#2563EB]') 
                                          : (isDark ? 'text-slate-100 hover:bg-slate-700' : 'text-[#1E3A8A] hover:bg-slate-50')
                                      }`}
                                    >
                                      {c.class_name}
                                    </button>
                                ))}
                            </div>
                        )}
                     </div>

                     {/* 2. SELECT CATEGORY (Second field - Dropdown selection, replacing redundant fee name input) */}
                     <div className="relative">
                        <div className="flex items-center justify-between px-1 mb-1.5">
                           <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
                             {lang === 'bn' ? '২. ফি ক্যাটাগরি নির্বাচন *' : '2. Fee Category *'}
                           </label>
                           <button 
                              type="button" 
                              onClick={() => setShowCategoryManager(true)}
                              className="text-[10px] font-bold text-[#2563EB] dark:text-blue-400 hover:underline flex items-center gap-1"
                           >
                              <Plus size={12} />
                              {lang === 'bn' ? 'নতুন ক্যাটাগরি যোগ' : '+ Add New'}
                           </button>
                        </div>
                        <button 
                          type="button"
                          onClick={() => {
                            setShowStructureCategoryDropdown(!showStructureCategoryDropdown);
                            setShowStructureClassDropdown(false);
                          }}
                          className={`w-full h-12 sm:h-13 px-4 rounded-xl sm:rounded-2xl border-2 flex items-center justify-between font-black transition-all ${
                            isDark ? 'bg-slate-800 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'
                          }`}
                        >
                           <div className="flex items-center gap-2.5 truncate">
                             <Tag size={18} className="text-[#2563EB] shrink-0" />
                             <span className="truncate text-xs sm:text-sm font-black">
                               {activeSelectedCat?.name || (lang === 'bn' ? 'ক্যাটাগরি নির্বাচন করুন' : 'Select Category')}
                             </span>
                             {activeSelectedCat && (
                               <span className="text-[9px] font-bold px-2 py-0.5 rounded-md border bg-blue-50 text-[#2563EB] border-blue-200 dark:bg-blue-900/40 dark:border-blue-800 dark:text-blue-300 shrink-0">
                                 {lang === 'bn' ? activeCatFreqLabel.badgeBn : activeCatFreqLabel.en}
                               </span>
                             )}
                           </div>
                           <ChevronDown size={18} className={`text-slate-400 transition-transform ${showStructureCategoryDropdown ? 'rotate-180' : ''}`} />
                        </button>

                        {showStructureCategoryDropdown && (
                            <div className={`absolute top-full left-0 right-0 mt-1.5 rounded-xl sm:rounded-2xl shadow-2xl border z-[1002] p-1.5 max-h-56 overflow-y-auto ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}>
                               {feeCategories.map(cat => {
                                  const freq = FREQUENCY_LABELS[cat.frequency] || FREQUENCY_LABELS.custom;
                                  const isSelected = structureCategoryId === cat.id;
                                  return (
                                     <button
                                        key={cat.id}
                                        type="button"
                                        onClick={() => {
                                           setStructureCategoryId(cat.id);
                                           setCategory(cat.name);
                                           setShowStructureCategoryDropdown(false);
                                        }}
                                        className={`w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-black flex items-center justify-between transition-colors ${
                                           isSelected
                                              ? (isDark ? 'bg-blue-600/30 text-blue-300' : 'bg-blue-50 text-[#2563EB]')
                                              : (isDark ? 'text-slate-100 hover:bg-slate-700' : 'text-[#1E3A8A] hover:bg-slate-50')
                                        }`}
                                     >
                                        <div className="flex items-center gap-2 truncate">
                                           <span className="truncate">{cat.name}</span>
                                           {cat.is_default && (
                                              <span className="text-[8px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-200 shrink-0">
                                                 {lang === 'bn' ? 'ডিফল্ট' : 'Default'}
                                              </span>
                                           )}
                                        </div>
                                        <span className="text-[10px] font-bold text-slate-400 shrink-0">
                                           {lang === 'bn' ? freq.badgeBn : freq.en}
                                        </span>
                                     </button>
                                  );
                               })}
                               <div className="pt-1.5 mt-1 border-t border-slate-100 dark:border-slate-700">
                                  <button
                                     type="button"
                                     onClick={() => {
                                        setShowStructureCategoryDropdown(false);
                                        setShowCategoryManager(true);
                                     }}
                                     className="w-full text-left px-3.5 py-2 rounded-lg text-xs font-bold text-[#2563EB] dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700 flex items-center gap-1.5"
                                  >
                                     <Layers size={13} />
                                     <span>{lang === 'bn' ? '+ নতুন ক্যাটাগরি তৈরি বা এডিট' : '+ Add / Manage Categories'}</span>
                                  </button>
                               </div>
                            </div>
                        )}
                     </div>

                     {/* 3. AMOUNT */}
                     <div className="relative">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 mb-1.5 block">
                          {lang === 'bn' ? '৩. টাকার পরিমাণ *' : '3. Amount *'}
                        </label>
                        <div className="relative">
                          <input 
                            type="text" 
                            inputMode="decimal"
                            className={`w-full h-12 sm:h-13 rounded-xl sm:rounded-2xl px-11 font-black text-base sm:text-lg outline-none border-2 border-transparent transition-all ${
                              isDark ? 'bg-slate-800 text-slate-100 focus:border-blue-500/20' : 'bg-slate-50 text-[#1E293B] focus:border-[#2563EB]/20'
                            }`} 
                            placeholder="0" 
                            value={amount} 
                            onChange={(e) => {
                              let val = e.target.value;
                              const numbers: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
                              val = val.replace(/[০-৯]/g, match => numbers[match]);
                              val = val.replace(/[^0-9.]/g, '');
                              setAmount(val);
                            }} 
                          />
                          <DollarSign className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${isDark ? 'text-blue-400' : 'text-[#2563EB]'}`} size={18}/>
                        </div>
                     </div>

                     {/* 4. EXAM FEE SETTINGS: If Exam category is chosen */}
                     {isExamCategory && (
                       <div className="p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border space-y-3.5 bg-purple-50/40 border-purple-100 dark:bg-slate-800/60 dark:border-slate-700/80">
                         <div className="flex items-center justify-between">
                           <label className="text-[11px] font-black uppercase tracking-wider text-purple-700 dark:text-purple-400 flex items-center gap-1.5">
                             <GraduationCap size={15} />
                             <span>{lang === 'bn' ? 'পরীক্ষা ফি নির্ধারণ ও আদায় পদ্ধতি' : 'Exam Fee Setup Method'}</span>
                           </label>
                         </div>

                         {/* Option selector pills */}
                         <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                           <button
                             type="button"
                             onClick={() => setExamFeeMode('same_all_year')}
                             className={`p-2.5 rounded-xl border text-left transition-all ${
                               examFeeMode === 'same_all_year'
                                 ? 'bg-purple-600 text-white border-purple-600 shadow-md shadow-purple-500/20'
                                 : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-purple-300'
                             }`}
                           >
                             <div className="flex items-center gap-2">
                               <div className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center ${examFeeMode === 'same_all_year' ? 'border-white bg-white' : 'border-slate-400'}`}>
                                 {examFeeMode === 'same_all_year' && <div className="w-1.5 h-1.5 rounded-full bg-purple-600" />}
                               </div>
                               <span className="text-xs font-black">{lang === 'bn' ? 'সকল পরীক্ষায় একই ফি' : 'Same Fee For All Exams'}</span>
                             </div>
                             <p className={`text-[10px] mt-1 pl-5 ${examFeeMode === 'same_all_year' ? 'text-purple-100' : 'text-slate-400'}`}>
                               {lang === 'bn' ? 'নির্দিষ্ট মাসগুলোতে ফি জমার সময় শো করবে' : 'Shows up in selected exam months'}
                             </p>
                           </button>

                           <button
                             type="button"
                             onClick={() => setExamFeeMode('different_per_exam')}
                             className={`p-2.5 rounded-xl border text-left transition-all ${
                               examFeeMode === 'different_per_exam'
                                 ? 'bg-purple-600 text-white border-purple-600 shadow-md shadow-purple-500/20'
                                 : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-purple-300'
                             }`}
                           >
                             <div className="flex items-center gap-2">
                               <div className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center ${examFeeMode === 'different_per_exam' ? 'border-white bg-white' : 'border-slate-400'}`}>
                                 {examFeeMode === 'different_per_exam' && <div className="w-1.5 h-1.5 rounded-full bg-purple-600" />}
                               </div>
                               <span className="text-xs font-black">{lang === 'bn' ? 'আলাদা পরীক্ষা আলাদা ফি' : 'Separate Fee Per Exam'}</span>
                             </div>
                             <p className={`text-[10px] mt-1 pl-5 ${examFeeMode === 'different_per_exam' ? 'text-purple-100' : 'text-slate-400'}`}>
                               {lang === 'bn' ? 'নির্দিষ্ট পরীক্ষার নাম ও মাস নির্ধারণ' : 'Set specific exam name & month'}
                             </p>
                           </button>
                         </div>

                         {/* Mode 1: Same Fee For All Exams */}
                         {examFeeMode === 'same_all_year' && (
                           <div className="space-y-2.5 pt-1">
                             <div className="flex items-center justify-between">
                               <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                                 {lang === 'bn' ? 'যে যে মাসে পরীক্ষা হয় সিলেক্ট করুন (একাধিক নির্বাচনযোগ্য):' : 'Select exam months (multi-select):'}
                               </span>
                               <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400">
                                 {selectedExamMonths.length} {lang === 'bn' ? 'টি মাস নির্বাচিত' : 'months selected'}
                               </span>
                             </div>

                             {/* 12 Months Selection Grid */}
                             <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                               {MONTH_DEFINITIONS.map(m => {
                                 const isSelected = selectedExamMonths.includes(m.value);
                                 return (
                                   <button
                                     key={m.value}
                                     type="button"
                                     onClick={() => {
                                       setSelectedExamMonths(prev =>
                                         prev.includes(m.value) ? prev.filter(x => x !== m.value) : [...prev, m.value].sort()
                                       );
                                     }}
                                     className={`py-1.5 px-2 rounded-lg text-xs font-black flex items-center justify-center gap-1 transition-all ${
                                       isSelected
                                         ? 'bg-purple-600 text-white shadow-sm shadow-purple-500/30'
                                         : 'bg-white dark:bg-slate-700/80 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-600 hover:border-purple-300'
                                     }`}
                                   >
                                     {isSelected && <Check size={11} strokeWidth={3} />}
                                     <span>{lang === 'bn' ? m.nameBn : m.nameEn.slice(0, 3)}</span>
                                   </button>
                                 );
                               })}
                             </div>

                             {/* Quick Presets */}
                             <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                               <span className="text-[9px] font-bold text-slate-400">{lang === 'bn' ? 'প্রিসেট:' : 'Presets:'}</span>
                               <button
                                 type="button"
                                 onClick={() => setSelectedExamMonths(['04', '08', '11'])}
                                 className="text-[9px] font-bold px-2 py-0.5 rounded bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300 hover:opacity-80"
                               >
                                 {lang === 'bn' ? '৩টি পরীক্ষা (এপ্রিল, আগস্ট, নভেম্বর)' : '3 Exams (Apr, Aug, Nov)'}
                               </button>
                               <button
                                 type="button"
                                 onClick={() => setSelectedExamMonths(['06', '12'])}
                                 className="text-[9px] font-bold px-2 py-0.5 rounded bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300 hover:opacity-80"
                               >
                                 {lang === 'bn' ? '২টি পরীক্ষা (জুন, ডিসেম্বর)' : '2 Exams (Jun, Dec)'}
                               </button>
                               <button
                                 type="button"
                                 onClick={() => setSelectedExamMonths([])}
                                 className="text-[9px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 hover:opacity-80"
                               >
                                 {lang === 'bn' ? 'রিসেট' : 'Reset'}
                               </button>
                             </div>

                             <p className="text-[10px] text-purple-700 dark:text-purple-300 bg-purple-100/50 dark:bg-purple-950/40 p-2 rounded-lg">
                               {lang === 'bn'
                                 ? `💡 'ফি জমা' নেওয়ার সময় শুধুমাত্র নির্বাচিত ${selectedExamMonths.map(v => MONTH_DEFINITIONS.find(m => m.value === v)?.nameBn).filter(Boolean).join(', ') || 'মাসগুলোতে'} পরীক্ষা ফি (৳${amount || '০'}) স্বয়ংক্রিয়ভাবে যোগ হবে।`
                                 : `💡 Exam fee will only be charged in the selected months during fee collection.`}
                             </p>
                           </div>
                         )}

                         {/* Mode 2: Different Fee Per Exam */}
                         {examFeeMode === 'different_per_exam' && (
                           <div className="space-y-2.5 pt-1">
                             <CompactMonthPicker
    label={lang === 'bn' ? 'যে মাসে এই পরীক্ষা ফি আদায় হবে' : 'Month to collect this exam fee'}
    value={singleExamMonth}
    onChange={setSingleExamMonth}
    lang={lang}
    isDark={isDark}
  />

                             <p className="text-[10px] text-purple-700 dark:text-purple-300 bg-purple-100/50 dark:bg-purple-950/40 p-2 rounded-lg">
                               {lang === 'bn'
                                 ? `💡 এই পরীক্ষা ফি-টি শুধুমাত্র নির্বাচিত মাসে ফি জমার সময় শো করবে। অন্য পরীক্ষার জন্য আলাদা ফি তৈরি করতে পারবেন।`
                                 : `💡 This exam fee will only be billed in the chosen month.`}
                             </p>
                           </div>
                         )}
                       </div>
                     )}

                     {/* 5. OPTIONAL START & END DATES TOGGLE: Requirement 1 */}
                     <div className="p-3.5 sm:p-4 rounded-xl sm:rounded-2xl border space-y-3 bg-slate-50/70 border-slate-200/80 dark:bg-slate-800/40 dark:border-slate-700/60">
                       <div className="flex items-center justify-between">
                         <div className="flex items-center gap-2">
                           <Calendar size={16} className={hasDateRange ? 'text-[#2563EB]' : 'text-slate-400'} />
                           <div>
                             <span className="text-xs font-black block text-slate-700 dark:text-slate-200">
                               {lang === 'bn' ? 'শুরু ও শেষের তারিখ নির্ধারণ (অপশনাল)' : 'Start & End Dates (Optional)'}
                             </span>
                             <span className="text-[10px] text-slate-400 font-medium">
                               {hasDateRange 
                                 ? (lang === 'bn' ? 'চালু আছে: নির্দিষ্ট সময়সীমা বা মাস নির্বাচন করুন' : 'ON: Date range enabled')
                                 : (lang === 'bn' ? 'বন্ধ আছে: কোনো নির্দিষ্ট সময়সীমা নেই (যেকোনো সময় প্রযোজ্য)' : 'OFF: No date constraints')}
                             </span>
                           </div>
                         </div>
                         
                         {/* ON / OFF Toggle Switch Button */}
                         <button
                           type="button"
                           onClick={() => setHasDateRange(!hasDateRange)}
                           className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                             hasDateRange ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-600'
                           }`}
                           aria-label="Toggle start and end dates"
                         >
                           <span
                             className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform shadow-md ${
                               hasDateRange ? 'translate-x-6' : 'translate-x-1'
                             }`}
                           />
                         </button>
                       </div>

                       {/* When Date Range is ON */}
                       {hasDateRange ? (
                         <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 space-y-3">
                           <div className="grid grid-cols-2 gap-2.5">
  <CompactMonthPicker
    label={lang === 'bn' ? 'শুরুর মাস' : 'Start Month'}
    value={startMonth}
    onChange={setStartMonth}
    lang={lang}
    isDark={isDark}
  />
  <CompactMonthPicker
    label={lang === 'bn' ? 'শেষের মাস' : 'End Month'}
    value={endMonth}
    onChange={setEndMonth}
    lang={lang}
    isDark={isDark}
  />
</div>

                           {/* Quick Month Shortcuts */}
                           <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                             <button
                               type="button"
                               onClick={() => {
                                 const curY = new Date().getFullYear();
                                 setStartMonth(`${curY}-01`);
                                 setEndMonth(`${curY}-12`);
                               }}
                               className="text-[9px] sm:text-[10px] font-bold px-2 py-1 rounded-lg bg-blue-100 text-[#2563EB] dark:bg-blue-900/50 dark:text-blue-300 hover:opacity-80 transition-opacity"
                             >
                               {lang === 'bn' ? 'পুরো শিক্ষাবর্ষ (জানু - ডিসে)' : 'Full Year (Jan - Dec)'}
                             </button>
                             <button
                               type="button"
                               onClick={() => {
                                 const now = new Date();
                                 const curY = now.getFullYear();
                                 const curM = String(now.getMonth() + 1).padStart(2, '0');
                                 setStartMonth(`${curY}-${curM}`);
                                 setEndMonth(`${curY}-12`);
                               }}
                               className="text-[9px] sm:text-[10px] font-bold px-2 py-1 rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 hover:opacity-80 transition-opacity"
                             >
                               {lang === 'bn' ? 'চলতি মাস থেকে' : 'From Current Month'}
                             </button>
                           </div>
                         </div>
                       ) : (
                         <div className="pt-1 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                           <Info size={14} className="text-[#2563EB] shrink-0" />
                           <span>
                             {lang === 'bn' 
                               ? 'তারিখ নির্ধারণ বন্ধ আছে। এই ফি-টি কোনো মাস বা তারিখ দ্বারা সীমাবদ্ধ থাকবে না।'
                               : 'Dates are disabled. This fee has no time constraint.'}
                           </span>
                         </div>
                       )}
                     </div>
                  </div>

                  {/* Submit Button */}
                  <div className="pt-2 shrink-0">
                    <button 
                      type="button"
                      disabled={isSaving}
                      onClick={async () => {
                        if (saveStructureLockRef.current) return;
                        setActionError(null);
                        const baseFeeName = activeSelectedCat?.name || category || (lang === 'bn' ? 'ফি' : 'Fee');
                        const finalFeeName = (isExamCategory && examFeeMode === 'different_per_exam' && specificExamTitle.trim())
                          ? specificExamTitle.trim()
                          : baseFeeName;

                        if (!finalFeeName || !amount) {
                            setActionError(lang === 'bn' ? 'দয়া করে ফি ক্যাটাগরি এবং টাকার পরিমাণ দিন।' : 'Please select fee category and amount.');
                            return;
                        }
                        saveStructureLockRef.current = true;
                        setIsSaving(true);
                        try {
                            let finalStartDate: string | null = null;
                            let finalDueDate: string | null = null;

                            // Requirement 1: Check optional dates toggle
                            if (isExamCategory) {
                              if (examFeeMode === 'different_per_exam' && singleExamMonth) {
                                finalStartDate = `${singleExamMonth}-01`;
                                finalDueDate = getLastDayOfMonth(singleExamMonth);
                              } else if (examFeeMode === 'same_all_year') {
                                const yr = singleExamMonth ? singleExamMonth.slice(0, 4) : `${new Date().getFullYear()}`;
                                finalStartDate = `${yr}-01-01`;
                                finalDueDate = `${yr}-12-31`;
                              }
                            } else if (hasDateRange) {
                              if (startMonth || endMonth) {
                                finalStartDate = startMonth ? `${startMonth}-01` : (startDate || null);
                                finalDueDate = endMonth ? getLastDayOfMonth(endMonth) : (dueDate || null);
                              }
                            } else {
                              // Dates turned OFF by user toggle
                              finalStartDate = null;
                              finalDueDate = null;
                            }

                            const targetYearId = activeYear?.id || activeYearId;
                            const payload: any = {
                                institution_id: madrasah.id,
                                class_id: structureSelectedClass || null,
                                fee_name: finalFeeName,
                                amount: parseFloat(amount),
                                due_date: finalDueDate,
                                start_date: finalStartDate
                            };
                            if (targetYearId) {
                                payload.academic_year_id = targetYearId;
                            }
                            if (structureCategoryId) {
                                payload.category_id = structureCategoryId;
                            }

                            // Anti-duplication check: same institution, target academic year, class scope & normalized fee_name
                            const targetClassKey = payload.class_id || 'all';
                            const normalizedTargetFee = normalizeFeeStructureName(payload.fee_name);
                            let dupQuery = supabase
                              .from('fee_structures')
                              .select('id, fee_name, class_id')
                              .eq('institution_id', madrasah.id);
                            if (targetYearId) {
                              dupQuery = dupQuery.eq('academic_year_id', targetYearId);
                            }
                            let { data: existingFeeRows, error: dupErr } = await dupQuery;
                            if (dupErr && (dupErr.message?.includes('academic_year_id') || dupErr.code === '42703')) {
                              const fallbackRes = await supabase
                                .from('fee_structures')
                                .select('id, fee_name, class_id')
                                .eq('institution_id', madrasah.id);
                              existingFeeRows = fallbackRes.data;
                            }
                            const isDuplicateFee = (existingFeeRows || []).some(
                              (row: any) =>
                                row.id !== editingStructureId &&
                                (row.class_id || 'all') === targetClassKey &&
                                normalizeFeeStructureName(row.fee_name) === normalizedTargetFee
                            );
                            if (isDuplicateFee) {
                              setActionError(`এই ক্লাসে ও শিক্ষাবর্ষে '${payload.fee_name}' নামে ইতিমধ্যে ফি সেটিং করা আছে! দ্বিতীয়বার যোগ না করে আগের ফি সেটিংটি এডিট করুন।`);
                              return;
                            }
                            
                            let error: any;
                            let savedId: string | null = editingStructureId;
                            if (editingStructureId) {
                                const { error: updateError } = await supabase.from('fee_structures').update(payload).eq('id', editingStructureId);
                                error = updateError;
                            } else {
                                const { data: insertRes, error: insertError } = await supabase.from('fee_structures').insert(payload).select('id');
                                error = insertError;
                                if (insertRes && insertRes.length > 0) savedId = insertRes[0].id;
                            }
                            
                            if (error && (error.message?.includes('academic_year_id') || error.code === '42703')) {
                                delete payload.academic_year_id;
                                if (editingStructureId) {
                                    const { error: retryError } = await supabase.from('fee_structures').update(payload).eq('id', editingStructureId);
                                    error = retryError;
                                } else {
                                    const { data: retryInsertRes, error: retryInsertError } = await supabase.from('fee_structures').insert(payload).select('id');
                                    error = retryInsertError;
                                    if (retryInsertRes && retryInsertRes.length > 0) savedId = retryInsertRes[0].id;
                                }
                            }
                            
                            if (error && (error.message?.includes('category_id') || error.code === '42703')) {
                                delete payload.category_id;
                                if (editingStructureId) {
                                    const { error: retryError } = await supabase.from('fee_structures').update(payload).eq('id', editingStructureId);
                                    error = retryError;
                                } else {
                                    const { data: retryInsertRes, error: retryInsertError } = await supabase.from('fee_structures').insert(payload).select('id');
                                    error = retryInsertError;
                                    if (retryInsertRes && retryInsertRes.length > 0) savedId = retryInsertRes[0].id;
                                }
                            }
                            
                            if (error) {
                                if (error.message?.includes('start_date does not exist')) {
                                    throw new Error("Database schema error: Please run the SQL migration script 'src/services/migration_add_start_date_fee_structures.sql' in Supabase SQL Editor to add the 'start_date' column.");
                                }
                                throw error;
                            }

                            // Guarantee category mapping is saved in institution config
                            if (savedId && structureCategoryId) {
                                await batchSaveFeeStructureCategories(supabase, madrasah, {
                                    [savedId]: structureCategoryId
                                });
                            }

                            // Requirement 2: Save exam fee month selection in config_json if exam category
                            if (savedId && isExamCategory) {
                                const targetMonths = examFeeMode === 'different_per_exam'
                                  ? (singleExamMonth ? [singleExamMonth.slice(5, 7)] : ['04'])
                                  : selectedExamMonths;
                                await saveStructureExamMonths(supabase, madrasah, savedId, targetMonths);
                            }

                            setShowAddStructure(false);
                            setCategory(''); setAmount(''); setStructureSelectedClass(''); setDueDate(''); setStartDate(''); setEditingStructureId(null);
                            await requestManager.invalidatePattern(`structures:${madrasah.id}`);
                            await requestManager.invalidatePattern(`structures_full:${madrasah.id}`);
                            clearGlobalSchoolFeeCache();
                            if (triggerRefresh) triggerRefresh();
                            fetchData();
                        } catch (e: any) { setActionError(e.message); } finally { saveStructureLockRef.current = false; setIsSaving(false); }
                      }} 
                      className="w-full py-3.5 sm:py-4 bg-[#2563EB] hover:bg-blue-700 text-white font-black rounded-xl sm:rounded-2xl shadow-lg active:scale-95 transition-all text-sm flex items-center justify-center gap-2"
                    >
                       {isSaving ? <Loader2 className="animate-spin" size={18} /> : <Check size={18} />}
                       <span>{lang === 'bn' ? 'সংরক্ষণ করুন' : 'Save Structure'}</span>
                    </button>
                  </div>
               </div>
            </div>
           );
         })()}

         {/* CATEGORY MANAGER MODAL */}
         <FeeCategoryManagerModal
            isOpen={showCategoryManager}
            onClose={() => setShowCategoryManager(false)}
            categories={feeCategories}
            madrasah={madrasah}
            supabase={supabase}
            lang={lang}
            onCategoriesUpdated={(updatedList) => {
               setFeeCategories(updatedList);
               if (triggerRefresh) triggerRefresh();
            }}
         />


      </div>
    );
  }

  return null;
};
