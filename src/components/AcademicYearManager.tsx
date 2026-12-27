import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { supabase } from "lib/supabase";
import { requestManager } from "services/RequestManager";
import { hardReload } from "utils/reloadUtils";
import { fetchAllPaginated } from "utils/paginatedQuery";
import { Institution, Class, Exam, Student, AcademicYear } from "types";
import {
  Loader2,
  Calendar,
  ArrowRight,
  Save,
  AlertTriangle,
  CheckCircle2,
  X,
  ChevronRight,
  School,
  List,
  BarChart3,
  Plus,
  Trash2,
  Archive,
  Check,
  GraduationCap,
  TrendingUp,
  RefreshCw,
  Copy,
  Info,
  Users,
  UserCheck,
  Search,
  CheckSquare,
  Square,
  Filter,
  Eye,
  Award,
  Hash,
  Lock,
} from "lucide-react";
import {
  RollMode,
  PromotionCriteriaOption,
  evaluateStandardExamForStudent,
  evaluateBefaqExamForStudent,
  evaluateCombinedFinalResultForStudent,
  assignMeritAndRolls,
  formatMeritPosition,
  normalizeDigitsToAscii,
} from "utils/promotionEngine";
import {
  normalizeAcademicYearName,
  normalizeFeeStructureName,
  normalizeExamName,
} from "utils/normalizeNames";
import { fetchExamAttendanceStats } from "utils/examAttendanceStats";

interface CopySetupOptions {
  copyFeeStructures: boolean;
  copyExamSubjects: boolean;
}

interface CopySetupResult {
  copiedFees: number;
  skippedDuplicateFees: number;
  feesSkippedLegacySchema: boolean;
  copiedExams: number;
  skippedDuplicateExams: number;
  copiedSubjects: number;
  notes: string[];
}

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
const toLocaleNum = (n: number, lang: "en" | "bn"): string =>
  lang === "bn"
    ? String(n).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d)
    : String(n);

const parseAttendancePct = (val: any): number => {
  if (val === null || val === undefined || val === "") return 0;
  const cleaned = normalizeDigitsToAscii(String(val)).replace(/[^0-9.]/g, "");
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
};

const generateSafeUuid = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

const isMissingColumnErr = (err: any, colName?: string): boolean => {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || err.details || "").toLowerCase();
  const isMissing =
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("does not exist") ||
    msg.includes("could not find");
  if (!isMissing) return false;
  if (!colName) return true;
  return msg.includes(colName.toLowerCase()) || code === "42703";
};

const getMonthLastDay = (ym: string): string => {
  const [yStr, mStr] = ym.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m || m < 1 || m > 12) return `${ym}-28`;
  const lastDay = new Date(y, m, 0).getDate();
  return `${yStr}-${mStr.padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
};

const alignFeeDatesForTargetYear = (
  src: { start_date?: string | null; due_date?: string | null },
  targetYear: AcademicYear,
): { start_date: string | null; due_date: string | null } => {
  const hasStart = Boolean(src.start_date);
  const hasDue = Boolean(src.due_date);
  if (!hasStart && !hasDue) {
    return { start_date: null, due_date: null };
  }

  const targetStartYm =
    targetYear.start_date && /^\d{4}-\d{2}/.test(targetYear.start_date)
      ? targetYear.start_date.slice(0, 7)
      : null;
  const targetEndYm =
    targetYear.end_date && /^\d{4}-\d{2}/.test(targetYear.end_date)
      ? targetYear.end_date.slice(0, 7)
      : null;

  return {
    start_date: targetStartYm ? `${targetStartYm}-01` : (src.start_date ?? null),
    due_date: targetEndYm ? getMonthLastDay(targetEndYm) : (src.due_date ?? null),
  };
};

const shiftExamDateForTargetYear = (
  srcDate: string | null | undefined,
  targetYear: AcademicYear,
): string | null => {
  const targetYearPrefix =
    targetYear.start_date && /^\d{4}/.test(targetYear.start_date)
      ? targetYear.start_date.slice(0, 4)
      : null;

  if (!srcDate) {
    return targetYear.start_date || null;
  }
  const cleanSrc = String(srcDate).slice(0, 10);
  if (!targetYearPrefix || !/^\d{4}-\d{2}-\d{2}$/.test(cleanSrc)) {
    return cleanSrc;
  }

  const [, mm, dd] = cleanSrc.split("-");
  const yNum = Number(targetYearPrefix);
  const mNum = Number(mm);
  const maxDay = new Date(yNum, mNum, 0).getDate();
  const safeDay = String(Math.min(Number(dd) || 1, maxDay)).padStart(2, "0");
  return `${targetYearPrefix}-${mm}-${safeDay}`;
};

import { sortMadrasahClasses } from "pages/Classes";
import { ModernDatePicker } from "components/common/ModernDatePicker";
import { HijriDatePicker } from "components/common/HijriDatePicker";

interface AcademicYearManagerProps {
  institution: Institution;
  onClose: () => void;
  onUpdate?: () => void;
  lang?: "en" | "bn";
  userRole?: string;
  selectedViewingYear?: AcademicYear | null;
  onSelectViewingYear?: (year: AcademicYear | null) => void;
  onResetViewingYear?: () => void;
}

export const AcademicYearManager: React.FC<AcademicYearManagerProps> = ({
  institution,
  onClose,
  onUpdate,
  lang = "en",
  userRole,
  selectedViewingYear,
  onSelectViewingYear,
  onResetViewingYear,
}) => {
  const isDark = institution?.theme === "dark";
  const institutionConfig = React.useMemo(() => {
    let configObj: any = {};
    if (institution?.config_json) {
      if (typeof institution.config_json === 'string') {
        try { configObj = JSON.parse(institution.config_json); } catch (e) { configObj = {}; }
      } else {
        configObj = institution.config_json;
      }
    }
    return configObj;
  }, [institution]);

  const resultSystem: string = institutionConfig?.result_system || "grading";
  const isGradingSystem =
    resultSystem === "grading" || resultSystem === "high_school";

  const isPromotionActive = React.useMemo(() => {
    return institutionConfig.modules?.academic_year_promotion ?? true;
  }, [institutionConfig]);

  const isSystemAdmin =
    userRole === "super_admin" || userRole === "manager";
  const canUsePromotionWidget =
    userRole === "super_admin" ||
    userRole === "manager" ||
    (institutionConfig?.modules?.academic_year_promotion ?? true);
  const allowSelfPromotion =
    institutionConfig?.allow_self_promotion !== false;
  const isPromotionLockedByAdmin =
    isPromotionActive && !isSystemAdmin && !allowSelfPromotion;
  const canRunPromotion = canUsePromotionWidget && !isPromotionLockedByAdmin;

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"years" | "promotion" | "reports">(
    "years",
  );
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [currentYear, setCurrentYear] = useState<AcademicYear | null>(null);
  const [step, setStep] = useState<
    "status" | "config" | "preview" | "executing"
  >("status");

  // Config State
  const [targetYearId, setTargetYearId] = useState<string>("");
  const [newYearName, setNewYearName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [hijriStartDate, setHijriStartDate] = useState("");
  const [hijriEndDate, setHijriEndDate] = useState("");
  const [classes, setClasses] = useState<Class[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [befaqExams, setBefaqExams] = useState<any[]>([]);
  const [schoolFinalResults, setSchoolFinalResults] = useState<any[]>([]);
  const [befaqFinalResults, setBefaqFinalResults] = useState<any[]>([]);
  const [dbFinalResults, setDbFinalResults] = useState<any[]>([]);

  // Roll Number Assignment Mode: keep old rolls vs auto-assign by merit rank
  const [rollMode, setRollMode] = useState<RollMode>("keep_old");
  const userOverrodeRollModeToKeepOldRef = React.useRef(false);
  const [existingMaxRollByClass, setExistingMaxRollByClass] = useState<
    Record<string, number>
  >({});
  const [occupiedRollsByClass, setOccupiedRollsByClass] = useState<
    Record<string, number[]>
  >({});

  // Map: classId -> { nextClassId, examId, passMark }
  const [promotionMap, setPromotionMap] = useState<
    Record<string, { nextClassId: string; examId: string; passMark: number }>
  >({});

  // Promotion Mode: class-wise rules vs specific student selection
  const [promotionMode, setPromotionMode] = useState<"class" | "students">("class");
  const [promoStudents, setPromoStudents] = useState<Student[]>([]);
  const [loadingPromoStudents, setLoadingPromoStudents] = useState(false);
  const [studentClassFilter, setStudentClassFilter] = useState<string>("all");
  const [studentSearchQuery, setStudentSearchQuery] = useState<string>("");
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [studentNextClassMap, setStudentNextClassMap] = useState<Record<string, string>>({});
  const [bulkTargetClassId, setBulkTargetClassId] = useState<string>("__auto__");
  const [activateTargetYearOnSelected, setActivateTargetYearOnSelected] = useState<boolean>(false);
  const [previewClassFilter, setPreviewClassFilter] = useState<string>("all");
  const [previewSearch, setPreviewSearch] = useState<string>("");
  const [promotionFormError, setPromotionFormError] = useState<string>("");

  // Preview State
  const [previewData, setPreviewData] = useState<any[]>([]);
  const [executingLog, setExecutingLog] = useState<string[]>([]);

  // New Year Modal State
  const [showNewYearModal, setShowNewYearModal] = useState(false);
  const [isCreatingYear, setIsCreatingYear] = useState(false);
  const [alreadyPromotedStudentIds, setAlreadyPromotedStudentIds] = useState<Set<string>>(new Set());
  const [alreadyPromotedFromClasses, setAlreadyPromotedFromClasses] = useState<Set<string>>(new Set());
  const creatingYearLockRef = useRef(false);
  const copyingSetupLockRef = useRef(false);
  const executingPromotionLockRef = useRef(false);

  // 1-Click Setup Copy State (New Year Modal, Promotion Wizard, and Existing Year Mini Modal)
  const [newYearCopySourceId, setNewYearCopySourceId] = useState<string>("");
  const [newYearCopyFees, setNewYearCopyFees] = useState<boolean>(true);
  const [newYearCopyExams, setNewYearCopyExams] = useState<boolean>(false);

  const [promoCopyFees, setPromoCopyFees] = useState<boolean>(true);
  const [promoCopyExams, setPromoCopyExams] = useState<boolean>(false);

  const [copyModalTargetYear, setCopyModalTargetYear] = useState<AcademicYear | null>(null);
  const [copyModalSourceId, setCopyModalSourceId] = useState<string>("");
  const [copyModalCopyFees, setCopyModalCopyFees] = useState<boolean>(true);
  const [copyModalCopyExams, setCopyModalCopyExams] = useState<boolean>(false);
  const [isCopyingSetup, setIsCopyingSetup] = useState<boolean>(false);
  const [copyModalError, setCopyModalError] = useState<string>("");

  const [confirmModal, setConfirmModal] = useState<{
    show: boolean;
    type: "delete" | "archive" | "active" | "promotion" | "none";
    yearId: string;
    title: string;
    message: string;
  }>({ show: false, type: "none", yearId: "", title: "", message: "" });

  const [successModal, setSuccessModal] = useState<{
    show: boolean;
    title: string;
    message: string;
  }>({ show: false, title: "", message: "" });

  const [yearStudentCounts, setYearStudentCounts] = useState<Record<string, number>>({});
  const [selectedReportYear, setSelectedReportYear] = useState<AcademicYear | null>(null);
  const [viewConfirmYear, setViewConfirmYear] = useState<AcademicYear | null>(null);
  const [reportData, setReportData] = useState<any>(null);
  const [fetchingReport, setFetchingReport] = useState(false);

  const availableTargetYears = React.useMemo(() => {
    return academicYears
      .filter((y) => y.id !== currentYear?.id)
      .sort((a, b) => {
        const dateCmp = (b.start_date || "").localeCompare(a.start_date || "");
        if (dateCmp !== 0) return dateCmp;
        return (b.year_name || "").localeCompare(a.year_name || "");
      });
  }, [academicYears, currentYear?.id]);

  const selectedTargetYear = React.useMemo(
    () => availableTargetYears.find((y) => y.id === targetYearId) || null,
    [availableTargetYears, targetYearId],
  );

  useEffect(() => {
    if (availableTargetYears.length === 0) {
      if (targetYearId) setTargetYearId("");
      return;
    }
    if (!targetYearId || !availableTargetYears.some((y) => y.id === targetYearId)) {
      setTargetYearId(availableTargetYears[0].id);
    }
  }, [availableTargetYears, targetYearId]);

  useEffect(() => {
    if (showNewYearModal) return;
    if (selectedTargetYear && (step === "config" || activeTab === "promotion")) {
      setNewYearName(selectedTargetYear.year_name || "");
      setStartDate(selectedTargetYear.start_date || "");
      setEndDate(selectedTargetYear.end_date || "");
      setHijriStartDate(selectedTargetYear.hijri_start_date || "");
      setHijriEndDate(selectedTargetYear.hijri_end_date || "");
    }
  }, [selectedTargetYear, step, activeTab, showNewYearModal]);

  useEffect(() => {
    fetchData();
  }, [institution.id]);

  // Track students/classes already promoted into the selected target year to prevent double promotion
  useEffect(() => {
    let cancelled = false;
    const loadExistingPromotions = async () => {
      const targetId = selectedTargetYear?.id;
      if (!institution?.id || !targetId) {
        if (!cancelled) {
          setAlreadyPromotedStudentIds(new Set());
          setAlreadyPromotedFromClasses(new Set());
        }
        return;
      }
      try {
        let res: any = await supabase
          .from("promotion_logs")
          .select("student_id, from_class")
          .eq("institution_id", institution.id)
          .eq("academic_year_to", targetId);

        if (res.error && isMissingColumnErr(res.error)) {
          res = await supabase
            .from("promotion_logs")
            .select("student_id, from_class_id")
            .eq("institution_id", institution.id)
            .eq("academic_year_to_id", targetId);
        }

        if (cancelled) return;
        const stdIds = new Set<string>();
        const fromClasses = new Set<string>();
        if (!res.error && Array.isArray(res.data)) {
          res.data.forEach((row: any) => {
            if (row?.student_id) stdIds.add(String(row.student_id));
            if (row?.from_class) fromClasses.add(String(row.from_class));
            if (row?.from_class_id) fromClasses.add(String(row.from_class_id));
          });
        }
        setAlreadyPromotedStudentIds(stdIds);
        setAlreadyPromotedFromClasses(fromClasses);
      } catch {
        if (!cancelled) {
          setAlreadyPromotedStudentIds(new Set());
          setAlreadyPromotedFromClasses(new Set());
        }
      }
    };
    loadExistingPromotions();
    return () => {
      cancelled = true;
    };
  }, [institution?.id, selectedTargetYear?.id]);

  const fetchPromotionStudents = async () => {
    setLoadingPromoStudents(true);
    try {
      const { data, error } = await fetchAllPaginated(() =>
        supabase
          .from("students")
          .select("*")
          .eq("institution_id", institution.id)
          .order("roll", { ascending: true }),
      );
      if (error) throw error;
      setPromoStudents((data || []) as Student[]);
    } catch (err) {
      console.error("Error fetching students for promotion:", err);
    } finally {
      setLoadingPromoStudents(false);
    }
  };

  useEffect(() => {
    if (step === "config" && promotionMode === "students") {
      fetchPromotionStudents();
    }
  }, [step, promotionMode, institution.id]);

  useEffect(() => {
    setSelectedStudentIds(new Set());
    setPromotionFormError("");
  }, [targetYearId]);

  const classOrderMap = React.useMemo(() => {
    const map = new Map<string, number>();
    classes.forEach((c, idx) => map.set(c.id, idx));
    return map;
  }, [classes]);

  const classNameMap = React.useMemo(() => {
    const map = new Map<string, string>();
    classes.forEach((c) => map.set(c.id, c.class_name));
    return map;
  }, [classes]);

  const yearNameMap = React.useMemo(() => {
    const map = new Map<string, string>();
    academicYears.forEach((y) => map.set(y.id, y.year_name));
    return map;
  }, [academicYears]);

  const getDefaultNextClassId = (classId: string): string =>
    promotionMap[classId]?.nextClassId || classId;

  const resolveNextClassName = (nextClassId: string, fallbackClassName: string): string => {
    if (nextClassId === "graduated") {
      return lang === "bn" ? "বিদায় (গ্র্যাজুয়েট)" : "Graduated";
    }
    return classNameMap.get(nextClassId) || fallbackClassName;
  };

  const eligiblePromoStudents = React.useMemo(() => {
    return promoStudents
      .filter((s: any) => {
        if (s.is_active === false) return false;
        if (selectedTargetYear && s.academic_year_id === selectedTargetYear.id) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const clsA = classOrderMap.get(a.class_id) ?? 9999;
        const clsB = classOrderMap.get(b.class_id) ?? 9999;
        if (clsA !== clsB) return clsA - clsB;
        const rollA = Number(a.roll) || 0;
        const rollB = Number(b.roll) || 0;
        if (rollA !== rollB) return rollA - rollB;
        return (a.student_name || "").localeCompare(b.student_name || "");
      });
  }, [promoStudents, selectedTargetYear?.id, classOrderMap]);

  const eligibleCountByClass = React.useMemo(() => {
    const counts: Record<string, number> = {};
    eligiblePromoStudents.forEach((s) => {
      counts[s.class_id] = (counts[s.class_id] || 0) + 1;
    });
    return counts;
  }, [eligiblePromoStudents]);

  const filteredPromoStudents = React.useMemo(() => {
    const q = studentSearchQuery.trim().toLowerCase();
    return eligiblePromoStudents.filter((s) => {
      if (studentClassFilter !== "all" && s.class_id !== studentClassFilter) {
        return false;
      }
      if (!q) return true;
      const nameBn = (s.student_name || "").toLowerCase();
      const nameEn = ((s as any).name_en || "").toLowerCase();
      const rollStr = String(s.roll ?? "").toLowerCase();
      const phoneStr = String(s.guardian_phone || "").toLowerCase();
      return (
        nameBn.includes(q) ||
        nameEn.includes(q) ||
        rollStr.includes(q) ||
        phoneStr.includes(q)
      );
    });
  }, [eligiblePromoStudents, studentClassFilter, studentSearchQuery]);

  const selectableFilteredPromoStudents = React.useMemo(
    () => filteredPromoStudents.filter((s) => !alreadyPromotedStudentIds.has(String(s.id))),
    [filteredPromoStudents, alreadyPromotedStudentIds],
  );

  const allFilteredSelected = React.useMemo(() => {
    if (selectableFilteredPromoStudents.length === 0) return false;
    return selectableFilteredPromoStudents.every((s) => selectedStudentIds.has(s.id));
  }, [selectableFilteredPromoStudents, selectedStudentIds]);

  const toggleSelectStudent = (student: Student) => {
    if (alreadyPromotedStudentIds.has(String(student.id))) return;
    setPromotionFormError("");
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(student.id)) {
        next.delete(student.id);
      } else {
        next.add(student.id);
      }
      return next;
    });
    setStudentNextClassMap((prev) => {
      if (prev[student.id]) return prev;
      return {
        ...prev,
        [student.id]: getDefaultNextClassId(student.class_id),
      };
    });
  };

  const toggleSelectAllFiltered = () => {
    setPromotionFormError("");
    if (allFilteredSelected) {
      setSelectedStudentIds((prev) => {
        const next = new Set(prev);
        selectableFilteredPromoStudents.forEach((s) => next.delete(s.id));
        return next;
      });
    } else {
      setSelectedStudentIds((prev) => {
        const next = new Set(prev);
        selectableFilteredPromoStudents.forEach((s) => next.add(s.id));
        return next;
      });
      setStudentNextClassMap((prev) => {
        const updated = { ...prev };
        selectableFilteredPromoStudents.forEach((s) => {
          if (!updated[s.id]) {
            updated[s.id] = getDefaultNextClassId(s.class_id);
          }
        });
        return updated;
      });
    }
  };

  const handleApplyBulkTargetClass = () => {
    if (selectedStudentIds.size === 0) return;
    setStudentNextClassMap((prev) => {
      const updated = { ...prev };
      eligiblePromoStudents.forEach((s) => {
        if (!selectedStudentIds.has(s.id)) return;
        updated[s.id] =
          bulkTargetClassId === "__auto__"
            ? getDefaultNextClassId(s.class_id)
            : bulkTargetClassId;
      });
      return updated;
    });
  };

  const previewSummary = React.useMemo(() => {
    let selectedCount = 0;
    let promotedCount = 0;
    let retainedCount = 0;
    let graduatedCount = 0;
    previewData.forEach((p) => {
      if (p.selected === false) return;
      selectedCount += 1;
      if (p.result_status === "graduated") graduatedCount += 1;
      else if (p.result_status === "retained") retainedCount += 1;
      else promotedCount += 1;
    });
    return { selectedCount, promotedCount, retainedCount, graduatedCount };
  }, [previewData]);

  const filteredPreviewData = React.useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    return previewData
      .map((item, originalIndex) => ({ item, originalIndex }))
      .filter(({ item }) => {
        if (previewClassFilter !== "all" && item.current_class_id !== previewClassFilter) {
          return false;
        }
        if (!q) return true;
        return (
          String(item.student_name || "").toLowerCase().includes(q) ||
          String(item.roll ?? "").toLowerCase().includes(q) ||
          String(item.current_class_name || "").toLowerCase().includes(q)
        );
      });
  }, [previewData, previewClassFilter, previewSearch]);

  const allFilteredPreviewSelected = React.useMemo(() => {
    if (filteredPreviewData.length === 0) return false;
    return filteredPreviewData.every(({ item }) => item.selected !== false);
  }, [filteredPreviewData]);

  const togglePreviewRowSelected = (originalIndex: number) => {
    setPreviewData((prev) => {
      const updated = prev.map((row, i) =>
        i === originalIndex ? { ...row, selected: row.selected === false } : row,
      );
      return rollMode === "merit_rank"
        ? assignMeritAndRolls(updated, {
            rollMode: "merit_rank",
            existingMaxRollByClass,
            occupiedRollsByClass,
            isGradingSystem,
          })
        : updated;
    });
  };

  const toggleAllFilteredPreview = () => {
    const targetState = !allFilteredPreviewSelected;
    const indexSet = new Set(filteredPreviewData.map((x) => x.originalIndex));
    setPreviewData((prev) => {
      const updated = prev.map((row, i) =>
        indexSet.has(i) ? { ...row, selected: targetState } : row,
      );
      return rollMode === "merit_rank"
        ? assignMeritAndRolls(updated, {
            rollMode: "merit_rank",
            existingMaxRollByClass,
            occupiedRollsByClass,
            isGradingSystem,
          })
        : updated;
    });
  };

  const updatePreviewRowNextClass = (originalIndex: number, nextClassId: string) => {
    setPreviewData((prev) => {
      const updated = prev.map((row, i) => {
        if (i !== originalIndex) return row;
        const nextClassName = resolveNextClassName(nextClassId, row.current_class_name);
        const resultStatus =
          nextClassId === "graduated"
            ? "graduated"
            : nextClassId === row.current_class_id
              ? "retained"
              : "promoted";
        return {
          ...row,
          next_class_id: nextClassId,
          next_class_name: nextClassName,
          result_status: resultStatus,
          ...(resultStatus === "retained"
            ? { new_roll: row.roll !== undefined && row.roll !== null ? String(row.roll) : "" }
            : {}),
        };
      });
      return rollMode === "merit_rank"
        ? assignMeritAndRolls(updated, {
            rollMode: "merit_rank",
            existingMaxRollByClass,
            occupiedRollsByClass,
            isGradingSystem,
          })
        : updated;
    });
  };

  const updatePreviewRowNewRoll = (originalIndex: number, value: string) => {
    const cleaned = normalizeDigitsToAscii(value).replace(/[^\d]/g, "");
    setPreviewData((prev) =>
      prev.map((row, i) =>
        i === originalIndex ? { ...row, new_roll: cleaned } : row,
      ),
    );
  };

  const getCriteriaOptionsForClass = React.useCallback(
    (classId: string): PromotionCriteriaOption[] => {
      const options: PromotionCriteriaOption[] = [];
      const activeYearId = currentYear?.id || null;
      const yearNameById = new Map(academicYears.map((y) => [y.id, y.year_name]));

      // 1. Standard Exams for this class (prioritize source academic year or untagged)
      const classExams = exams
        .filter((e) => e.class_id === classId)
        .sort((a, b) => {
          const aMatch = !activeYearId || !a.academic_year_id || a.academic_year_id === activeYearId ? 0 : 1;
          const bMatch = !activeYearId || !b.academic_year_id || b.academic_year_id === activeYearId ? 0 : 1;
          if (aMatch !== bMatch) return aMatch - bMatch;
          return String(b.exam_date || b.created_at || "").localeCompare(
            String(a.exam_date || a.created_at || ""),
          );
        });

      classExams.forEach((e) => {
        const yrLabel =
          e.academic_year_id && yearNameById.get(e.academic_year_id)
            ? ` (${yearNameById.get(e.academic_year_id)})`
            : "";
        options.push({
          value: `exam:${e.id}`,
          label: `${e.exam_name}${yrLabel}`,
          kind: "exam",
          classId,
          academicYearId: e.academic_year_id || null,
          sourceId: e.id,
          meta: e,
        });
      });

      // 2. Combined School Final Results
      schoolFinalResults
        .filter((fr) => fr && fr.class_id === classId)
        .forEach((fr) => {
          options.push({
            value: `final_school:${fr.id}`,
            label: `${lang === "bn" ? "🏆 চূড়ান্ত ফলাফল:" : "🏆 Final Result:"} ${fr.title || "Final"}`,
            kind: "final_school",
            classId,
            sourceId: fr.id,
            meta: fr,
          });
        });

      // 3. Befaq / Qawmi Exams
      befaqExams
        .filter((be) => be && (be.marhala_id === classId || be.class_id === classId))
        .forEach((be) => {
          const yrLabel =
            be.academic_year_id && yearNameById.get(be.academic_year_id)
              ? ` (${yearNameById.get(be.academic_year_id)})`
              : "";
          options.push({
            value: `befaq:${be.id}`,
            label: `${lang === "bn" ? "📘 বেফাক পরীক্ষা:" : "📘 Befaq Exam:"} ${be.exam_name || be.name || "Befaq"}${yrLabel}`,
            kind: "befaq",
            classId,
            academicYearId: be.academic_year_id || null,
            sourceId: be.id,
            meta: be,
          });
        });

      // 4. Combined Befaq Final Results
      befaqFinalResults
        .filter((fr) => fr && (fr.class_id === classId || fr.marhala_id === classId))
        .forEach((fr) => {
          options.push({
            value: `final_befaq:${fr.id}`,
            label: `${lang === "bn" ? "🏆 বেফাক চূড়ান্ত ফলাফল:" : "🏆 Befaq Final:"} ${fr.title || "Final"}`,
            kind: "final_befaq",
            classId,
            sourceId: fr.id,
            meta: fr,
          });
        });

      // 5. DB final_results table entries (if table exists in deployment)
      dbFinalResults
        .filter((fr) => fr && fr.class_id === classId)
        .forEach((fr) => {
          options.push({
            value: `final_db:${fr.id}`,
            label: `${lang === "bn" ? "🏆 ফাইনাল রেজাল্ট:" : "🏆 Final Result:"} ${fr.title || fr.name || "Final"}`,
            kind: "final_db",
            classId,
            academicYearId: fr.academic_year_id || null,
            sourceId: fr.id,
            meta: fr,
          });
        });

      return options;
    },
    [exams, befaqExams, schoolFinalResults, befaqFinalResults, dbFinalResults, currentYear?.id, academicYears, lang],
  );

  const fetchReportData = async (year: AcademicYear) => {
    setFetchingReport(true);
    try {
      // Fetch income/expense summary
      const { data: ledgerData } = await supabase
        .from("ledger")
        .select("type, amount")
        .eq("academic_year_id", year.id);

      const income = ledgerData?.filter(l => l.type === 'income').reduce((sum, l) => sum + Number(l.amount), 0) || 0;
      const expense = ledgerData?.filter(l => l.type === 'expense').reduce((sum, l) => sum + Number(l.amount), 0) || 0;

      // Fetch fees summary
      const { data: feesData } = await supabase
        .from("fees")
        .select("amount_paid, amount_due")
        .eq("academic_year_id", year.id);
      
      const totalPaid = feesData?.reduce((sum, f) => sum + Number(f.amount_paid), 0) || 0;
      const totalDue = feesData?.reduce((sum, f) => sum + Number(f.amount_due), 0) || 0;

      // Fetch student count & list
      const { data: yearStudents, count: studentCount } = await supabase
        .from("students")
        .select("id, student_name, name_en, roll, class_id, guardian_phone, classes(class_name)", { count: 'exact' })
        .eq("academic_year_id", year.id)
        .order("roll", { ascending: true })
        .limit(100);

      // Fetch exams summary
      const { data: yearExams } = await supabase
        .from("exams")
        .select("id, exam_name, exam_date, is_published")
        .eq("institution_id", institution.id)
        .eq("academic_year_id", year.id);

      setReportData({
        income,
        expense,
        totalPaid,
        totalDue,
        studentCount: studentCount || 0,
        students: yearStudents || [],
        exams: yearExams || []
      });
    } catch (err) {
      console.error("Error fetching report data:", err);
    } finally {
      setFetchingReport(false);
    }
  };

  const fetchData = async () => {
    setLoading(true);
    try {
      // Fetch all academic years
      const { data: years } = await supabase
        .from("academic_years")
        .select("*")
        .eq("institution_id", institution.id)
        .order("start_date", { ascending: false });

      if (years) {
        setAcademicYears(years);
        const active = years.find((y) => y.status === "active");
        if (active) setCurrentYear(active);
      }

      // Fetch student count grouped by academic year
      const { data: stdCounts } = await supabase
        .from("students")
        .select("academic_year_id")
        .eq("institution_id", institution.id);

      if (stdCounts) {
        const countsMap: Record<string, number> = {};
        stdCounts.forEach((s) => {
          if (s.academic_year_id) {
            countsMap[s.academic_year_id] = (countsMap[s.academic_year_id] || 0) + 1;
          }
        });
        setYearStudentCounts(countsMap);
      }

      // Fetch classes
      const { data: cls } = await supabase
        .from("classes")
        .select("*")
        .eq("institution_id", institution.id)
        .order("sort_order", { ascending: true });

      if (cls) {
        const sorted = sortMadrasahClasses(cls);
        setClasses(sorted);
        // Auto-populate promotion map
        const map: any = {};
        sorted.forEach((c, idx) => {
          const nextClass = sorted[idx + 1];
          map[c.id] = {
            nextClassId: nextClass ? nextClass.id : "graduated",
            examId: "",
            passMark: 33,
          };
        });
        setPromotionMap(map);
      }

      // Fetch exams
      const { data: ex } = await supabase
        .from("exams")
        .select("*")
        .eq("institution_id", institution.id)
        .order("exam_date", { ascending: false });

      if (ex) setExams(ex);

      // Fetch Befaq / Qawmi exams (gracefully optional)
      try {
        const { data: bEx, error: bExErr } = await supabase
          .from("befaq_exams")
          .select("*")
          .eq("institution_id", institution.id)
          .order("created_at", { ascending: false });
        if (!bExErr && bEx) {
          setBefaqExams(bEx);
        }
      } catch {
        // Optional table
      }

      // Load combined final results from institution config_json (+ localStorage fallback)
      try {
        let freshConfig: any = institutionConfig;
        const { data: instCfgRow } = await supabase
          .from("institutions")
          .select("config_json")
          .eq("id", institution.id)
          .maybeSingle();
        if (instCfgRow?.config_json) {
          freshConfig =
            typeof instCfgRow.config_json === "string"
              ? JSON.parse(instCfgRow.config_json)
              : instCfgRow.config_json;
        }
        const sFinals = Array.isArray(freshConfig?.school_final_results)
          ? freshConfig.school_final_results
          : (() => {
              try {
                const raw = localStorage.getItem(`final_results_${institution.id}`);
                return raw ? JSON.parse(raw) : [];
              } catch {
                return [];
              }
            })();
        setSchoolFinalResults(Array.isArray(sFinals) ? sFinals : []);

        const bFinals = Array.isArray(freshConfig?.befaq_final_results)
          ? freshConfig.befaq_final_results
          : (() => {
              try {
                const raw = localStorage.getItem(`befaq_final_results_${institution.id}`);
                return raw ? JSON.parse(raw) : [];
              } catch {
                return [];
              }
            })();
        setBefaqFinalResults(Array.isArray(bFinals) ? bFinals : []);
      } catch {
        // Keep empty gracefully
      }

      // Optionally check DB final_results table if present
      try {
        const { data: dbFinals, error: dbFinalsErr } = await supabase
          .from("final_results")
          .select("*")
          .eq("institution_id", institution.id);
        if (!dbFinalsErr && Array.isArray(dbFinals)) {
          setDbFinalResults(dbFinals);
        }
      } catch {
        // Table not present in this schema — ignore gracefully
      }
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  const formatCopySetupSummary = (res: CopySetupResult): string => {
    const parts: string[] = [];
    if (res.copiedFees > 0) {
      parts.push(
        lang === "bn"
          ? `${toLocaleNum(res.copiedFees, "bn")}টি ফি স্ট্রাকচার`
          : `${res.copiedFees} fee structure(s)`,
      );
    }
    if (res.copiedExams > 0) {
      parts.push(
        lang === "bn"
          ? `${toLocaleNum(res.copiedExams, "bn")}টি পরীক্ষার ${toLocaleNum(res.copiedSubjects, "bn")}টি বিষয়`
          : `${res.copiedExams} exam(s) with ${res.copiedSubjects} subject(s)`,
      );
    }

    const totalSkipped = res.skippedDuplicateFees + res.skippedDuplicateExams;
    let summary = "";

    if (parts.length > 0) {
      summary =
        lang === "bn"
          ? `${parts.join(" ও ")} সফলভাবে কপি হয়েছে।`
          : `Successfully copied ${parts.join(" and ")}.`;
    } else if (totalSkipped > 0) {
      summary =
        lang === "bn"
          ? "নির্বাচিত সেটআপ ইতিমধ্যেই এই শিক্ষাবর্ষে বিদ্যমান আছে (কোনো ডুপ্লিকেট তৈরি করা হয়নি)।"
          : "Selected setup already exists in this academic year (no duplicates created).";
    } else if (res.feesSkippedLegacySchema) {
      summary =
        lang === "bn"
          ? "ফি স্ট্রাকচার গ্লোবাল থাকায় অটোমেটিক নতুন বছরে পাওয়া যাবে।"
          : "Fee structures are shared globally and already available in the new year.";
    } else {
      summary =
        lang === "bn"
          ? "আগের শিক্ষাবর্ষে কপি করার মতো নতুন কোনো ফি স্ট্রাকচার বা পরীক্ষা পাওয়া যায়নি।"
          : "No new fee structures or exam templates were found in the source year to copy.";
    }

    if (totalSkipped > 0 && parts.length > 0) {
      summary +=
        lang === "bn"
          ? ` (${toLocaleNum(totalSkipped, "bn")}টি ডুপ্লিকেট বাদ দেওয়া হয়েছে)`
          : ` (${totalSkipped} duplicate(s) skipped)`;
    }

    if (res.notes.length > 0) {
      summary += `\n${res.notes.join(" ")}`;
    }

    return summary;
  };

  /**
   * Safe, idempotent, zero-data-loss setup copier.
   * ONLY reads from sourceYearId and inserts brand-new rows into targetYear.id.
   * NEVER duplicates classes or fee_categories, NEVER modifies/deletes old year data,
   * and NEVER copies students, attendance, fees, ledger, exam_marks, befaq_exam_marks, or befaq_results.
   */
  const copyAcademicSetupToYear = async (
    sourceYearId: string,
    targetYear: AcademicYear,
    options: CopySetupOptions,
  ): Promise<CopySetupResult> => {
    const result: CopySetupResult = {
      copiedFees: 0,
      skippedDuplicateFees: 0,
      feesSkippedLegacySchema: false,
      copiedExams: 0,
      skippedDuplicateExams: 0,
      copiedSubjects: 0,
      notes: [],
    };

    if (
      !sourceYearId ||
      !targetYear?.id ||
      sourceYearId === targetYear.id ||
      (!options.copyFeeStructures && !options.copyExamSubjects)
    ) {
      return result;
    }

    // Parse existing institution fee_structure_categories mapping (read-only)
    let instConfigObj: Record<string, any> = {};
    if (institution?.config_json) {
      if (typeof institution.config_json === "string") {
        try {
          instConfigObj = JSON.parse(institution.config_json);
        } catch {
          instConfigObj = {};
        }
      } else {
        instConfigObj = institution.config_json as Record<string, any>;
      }
    }
    const existingFeeCategoryMap: Record<string, string> =
      instConfigObj?.fee_structure_categories || {};

    // =========================================================================
    // A. Copy Fee Structures (strictly idempotent + monthly date alignment)
    // =========================================================================
    if (options.copyFeeStructures) {
      const { data: srcFees, error: srcFeesErr } = await supabase
        .from("fee_structures")
        .select("*")
        .eq("institution_id", institution.id)
        .eq("academic_year_id", sourceYearId);

      if (srcFeesErr) {
        if (isMissingColumnErr(srcFeesErr, "academic_year_id")) {
          // Legacy schema: fee_structures is global without academic_year_id — NEVER duplicate global rows
          result.feesSkippedLegacySchema = true;
          result.notes.push(
            lang === "bn"
              ? "ফি স্ট্রাকচার গ্লোবাল হিসেবে থাকায় ডুপ্লিকেট এড়াতে কপি স্কিপ করা হয়েছে।"
              : "Skipped cloning fee structures because they are shared globally in this schema.",
          );
        } else {
          console.warn("[copyAcademicSetupToYear] Failed to read source fee_structures:", srcFeesErr);
        }
      } else if (Array.isArray(srcFees) && srcFees.length > 0) {
        const { data: existingTargetFees } = await supabase
          .from("fee_structures")
          .select("id, fee_name, class_id, amount")
          .eq("institution_id", institution.id)
          .eq("academic_year_id", targetYear.id);

        const existingFeeKeys = new Set<string>(
          (existingTargetFees || []).map(
            (row: any) =>
              `${normalizeFeeStructureName(row.fee_name)}|${row.class_id || "all"}`,
          ),
        );

        let hasCategoryIdCol = true;
        let hasStartDateCol = true;
        const newCategoryMappings: Record<string, string> = {};

        for (const src of srcFees) {
          const dedupKey = `${normalizeFeeStructureName(src.fee_name)}|${src.class_id || "all"}`;
          if (existingFeeKeys.has(dedupKey)) {
            result.skippedDuplicateFees += 1;
            continue;
          }
          existingFeeKeys.add(dedupKey);

          const newId = generateSafeUuid();
          const aligned = alignFeeDatesForTargetYear(src, targetYear);
          const resolvedCategoryId =
            src.category_id || existingFeeCategoryMap[src.id] || null;

          const payload: Record<string, any> = {
            id: newId,
            institution_id: institution.id,
            academic_year_id: targetYear.id,
            class_id: src.class_id ?? null,
            fee_name: src.fee_name,
            amount: Number(src.amount) || 0,
            due_date: aligned.due_date,
          };
          if (hasStartDateCol) {
            payload.start_date = aligned.start_date;
          }
          if (hasCategoryIdCol && resolvedCategoryId) {
            payload.category_id = resolvedCategoryId;
          }

          let insertErr: any = null;
          const firstTry = await supabase.from("fee_structures").insert(payload);
          insertErr = firstTry.error;

          if (insertErr && isMissingColumnErr(insertErr, "category_id")) {
            hasCategoryIdCol = false;
            delete payload.category_id;
            const retryCat = await supabase.from("fee_structures").insert(payload);
            insertErr = retryCat.error;
          }

          if (insertErr && isMissingColumnErr(insertErr, "start_date")) {
            hasStartDateCol = false;
            delete payload.start_date;
            const retryStart = await supabase.from("fee_structures").insert(payload);
            insertErr = retryStart.error;
          }

          if (!insertErr) {
            result.copiedFees += 1;
            if (resolvedCategoryId) {
              newCategoryMappings[newId] = resolvedCategoryId;
            }
          } else {
            console.warn("[copyAcademicSetupToYear] Failed inserting fee_structure copy:", insertErr);
          }
        }

        // Preserve category mappings in config_json for newly created structure IDs only (never modifies old IDs)
        if (Object.keys(newCategoryMappings).length > 0) {
          try {
            const { data: latestInst } = await supabase
              .from("institutions")
              .select("config_json")
              .eq("id", institution.id)
              .maybeSingle();

            let latestConfig: Record<string, any> = {};
            if (latestInst?.config_json) {
              if (typeof latestInst.config_json === "string") {
                try {
                  latestConfig = JSON.parse(latestInst.config_json);
                } catch {
                  latestConfig = {};
                }
              } else {
                latestConfig = { ...latestInst.config_json };
              }
            }

            const mergedMap = {
              ...(latestConfig.fee_structure_categories || {}),
              ...newCategoryMappings,
            };

            await supabase
              .from("institutions")
              .update({
                config_json: {
                  ...latestConfig,
                  fee_structure_categories: mergedMap,
                },
              })
              .eq("id", institution.id);
          } catch (cfgErr) {
            console.warn("[copyAcademicSetupToYear] Non-fatal category mapping save warning:", cfgErr);
          }
        }
      }
    }

    // =========================================================================
    // B. Copy Exam Templates & Subjects (WITHOUT any marks/results)
    // =========================================================================
    if (options.copyExamSubjects) {
      // B1. Standard `exams` + linked `exam_subjects` (and any linked `befaq_subjects`)
      const { data: srcExams, error: srcExamsErr } = await supabase
        .from("exams")
        .select("*")
        .eq("institution_id", institution.id)
        .eq("academic_year_id", sourceYearId);

      if (srcExamsErr) {
        if (!isMissingColumnErr(srcExamsErr, "academic_year_id")) {
          console.warn("[copyAcademicSetupToYear] Failed reading source exams:", srcExamsErr);
        }
      } else if (Array.isArray(srcExams) && srcExams.length > 0) {
        const { data: targetExams } = await supabase
          .from("exams")
          .select("id, exam_name, class_id")
          .eq("institution_id", institution.id)
          .eq("academic_year_id", targetYear.id);

        const existingExamKeys = new Set<string>(
          (targetExams || []).map(
            (e: any) =>
              `${normalizeExamName(e.exam_name)}|${e.class_id || ""}`,
          ),
        );

        for (const srcExam of srcExams) {
          const examKey = `${normalizeExamName(srcExam.exam_name)}|${srcExam.class_id || ""}`;
          if (existingExamKeys.has(examKey)) {
            result.skippedDuplicateExams += 1;
            continue;
          }
          existingExamKeys.add(examKey);

          const newExamId = generateSafeUuid();
          const {
            id: _oldId,
            created_at: _c,
            updated_at: _u,
            classes: _cls,
            ...examRest
          } = srcExam;

          const newExamPayload: Record<string, any> = {
            ...examRest,
            id: newExamId,
            institution_id: institution.id,
            academic_year_id: targetYear.id,
            class_id: srcExam.class_id ?? null,
            exam_name: srcExam.exam_name,
            is_published: false,
            exam_date: shiftExamDateForTargetYear(srcExam.exam_date, targetYear),
          };

          let examInsertErr: any = null;
          const firstExamTry = await supabase.from("exams").insert(newExamPayload);
          examInsertErr = firstExamTry.error;

          if (examInsertErr && isMissingColumnErr(examInsertErr, "is_published")) {
            delete newExamPayload.is_published;
            const retryExam = await supabase.from("exams").insert(newExamPayload);
            examInsertErr = retryExam.error;
          }

          if (examInsertErr) {
            console.warn("[copyAcademicSetupToYear] Failed inserting exam copy:", examInsertErr);
            continue;
          }

          result.copiedExams += 1;

          // Copy linked school `exam_subjects`
          try {
            const { data: srcSchoolSubs, error: subErr } = await supabase
              .from("exam_subjects")
              .select("*")
              .eq("exam_id", srcExam.id);

            if (!subErr && Array.isArray(srcSchoolSubs) && srcSchoolSubs.length > 0) {
              const subPayloads = srcSchoolSubs.map((s: any) => {
                const {
                  id: _sid,
                  created_at: _sc,
                  updated_at: _su,
                  exam_id: _seid,
                  pair_with_id: _pair,
                  ...subRest
                } = s;
                return {
                  ...subRest,
                  id: generateSafeUuid(),
                  exam_id: newExamId,
                  ...(Object.prototype.hasOwnProperty.call(s, "pair_with_id")
                    ? { pair_with_id: null }
                    : {}),
                };
              });

              const { error: insertSubErr } = await supabase
                .from("exam_subjects")
                .insert(subPayloads);

              if (!insertSubErr) {
                result.copiedSubjects += subPayloads.length;
              } else {
                console.warn("[copyAcademicSetupToYear] exam_subjects copy warning:", insertSubErr);
              }
            }
          } catch {
            // Gracefully ignore if table unavailable
          }

          // Also copy any `befaq_subjects` directly linked to `srcExam.id`
          try {
            const { data: srcLinkedBefaqSubs, error: bSubErr } = await supabase
              .from("befaq_subjects")
              .select("*")
              .eq("exam_id", srcExam.id);

            if (!bSubErr && Array.isArray(srcLinkedBefaqSubs) && srcLinkedBefaqSubs.length > 0) {
              const bSubPayloads = srcLinkedBefaqSubs.map((s: any) => {
                const {
                  id: _sid,
                  created_at: _sc,
                  updated_at: _su,
                  exam_id: _seid,
                  ...subRest
                } = s;
                return {
                  ...subRest,
                  id: generateSafeUuid(),
                  exam_id: newExamId,
                };
              });

              const { error: insertBSubErr } = await supabase
                .from("befaq_subjects")
                .insert(bSubPayloads);

              if (!insertBSubErr) {
                result.copiedSubjects += bSubPayloads.length;
              }
            }
          } catch {
            // Gracefully ignore if table unavailable
          }
        }
      }

      // B2. Befaq / Qawmi `befaq_exams` + linked `befaq_subjects`
      try {
        const { data: srcBefaqExams, error: srcBefaqErr } = await supabase
          .from("befaq_exams")
          .select("*")
          .eq("institution_id", institution.id)
          .eq("academic_year_id", sourceYearId);

        if (!srcBefaqErr && Array.isArray(srcBefaqExams) && srcBefaqExams.length > 0) {
          const { data: targetBefaqExams } = await supabase
            .from("befaq_exams")
            .select("id, exam_name, marhala_id")
            .eq("institution_id", institution.id)
            .eq("academic_year_id", targetYear.id);

          const existingBefaqKeys = new Set<string>(
            (targetBefaqExams || []).map(
              (e: any) =>
                `${normalizeExamName(e.exam_name)}|${e.marhala_id || ""}`,
            ),
          );

          for (const srcBExam of srcBefaqExams) {
            const bKey = `${normalizeExamName(srcBExam.exam_name)}|${srcBExam.marhala_id || ""}`;
            if (existingBefaqKeys.has(bKey)) {
              result.skippedDuplicateExams += 1;
              continue;
            }
            existingBefaqKeys.add(bKey);

            const newBefaqExamId = generateSafeUuid();
            const {
              id: _oldId,
              created_at: _c,
              updated_at: _u,
              classes: _cls,
              ...bExamRest
            } = srcBExam;

            const newBefaqPayload: Record<string, any> = {
              ...bExamRest,
              id: newBefaqExamId,
              institution_id: institution.id,
              academic_year_id: targetYear.id,
              is_published: false,
              is_active: true,
              ...(Object.prototype.hasOwnProperty.call(srcBExam, "exam_year")
                ? {
                    exam_year:
                      targetYear.year_name ||
                      targetYear.start_date?.slice(0, 4) ||
                      srcBExam.exam_year,
                  }
                : {}),
            };

            let bInsertErr: any = null;
            const firstB = await supabase.from("befaq_exams").insert(newBefaqPayload);
            bInsertErr = firstB.error;

            if (bInsertErr && isMissingColumnErr(bInsertErr, "is_published")) {
              delete newBefaqPayload.is_published;
              const retryB = await supabase.from("befaq_exams").insert(newBefaqPayload);
              bInsertErr = retryB.error;
            }

            if (bInsertErr) {
              console.warn("[copyAcademicSetupToYear] Failed inserting befaq_exam copy:", bInsertErr);
              continue;
            }

            result.copiedExams += 1;

            const { data: srcBSubs, error: bSubsErr } = await supabase
              .from("befaq_subjects")
              .select("*")
              .eq("exam_id", srcBExam.id);

            if (!bSubsErr && Array.isArray(srcBSubs) && srcBSubs.length > 0) {
              const bSubPayloads = srcBSubs.map((s: any) => {
                const {
                  id: _sid,
                  created_at: _sc,
                  updated_at: _su,
                  exam_id: _seid,
                  ...subRest
                } = s;
                return {
                  ...subRest,
                  id: generateSafeUuid(),
                  exam_id: newBefaqExamId,
                };
              });

              const { error: insBSubErr } = await supabase
                .from("befaq_subjects")
                .insert(bSubPayloads);

              if (!insBSubErr) {
                result.copiedSubjects += bSubPayloads.length;
              }
            }
          }
        }
      } catch {
        // Gracefully ignore if befaq_exams table does not exist in this installation
      }
    }

    // Invalidate all relevant caches
    requestManager.invalidatePattern(`academic_years:${institution.id}`);
    requestManager.invalidatePattern("fee_structures");
    requestManager.invalidatePattern(`fees:${institution.id}`);
    requestManager.invalidatePattern("exams");
    requestManager.invalidatePattern("exam_subjects");
    requestManager.invalidatePattern("befaq_exams");
    requestManager.invalidatePattern("befaq_subjects");
    requestManager.invalidatePattern(`stats:${institution.id}`);
    requestManager.invalidatePattern("dashboard_");

    return result;
  };

  const handleCreateYear = async () => {
    if (!isSystemAdmin) return;
    if (!isPromotionActive || creatingYearLockRef.current) return;
    const trimmedName = newYearName.trim();
    if (!trimmedName || !startDate || !endDate) return;

    const normalizedName = normalizeAcademicYearName(trimmedName);
    const duplicate = academicYears.some(
      (y) => normalizeAcademicYearName(y.year_name) === normalizedName,
    );
    if (duplicate) {
      alert(
        lang === "bn"
          ? `এই নামে (${trimmedName}) ইতিমধ্যে একটি শিক্ষাবর্ষ তৈরি করা আছে! একই শিক্ষাবর্ষ দ্বিতীয়বার তৈরি করা যাবে না।`
          : `An academic year named "${trimmedName}" already exists! Duplicate academic years are not allowed.`,
      );
      return;
    }

    creatingYearLockRef.current = true;
    setIsCreatingYear(true);
    try {
      const isFirstYear = academicYears.length === 0;
      const { data, error } = await supabase
        .from("academic_years")
        .insert({
          institution_id: institution.id,
          year_name: trimmedName,
          start_date: startDate,
          end_date: endDate,
          hijri_start_date: hijriStartDate || null,
          hijri_end_date: hijriEndDate || null,
          status: isFirstYear ? "active" : "archived",
        })
        .select()
        .single();

      if (error) throw error;

      // Invalidate Pattern-based caches
      requestManager.invalidatePattern(`academic_years:${institution.id}`);
      requestManager.invalidatePattern(`stats:${institution.id}`);
      requestManager.invalidatePattern(`dashboard_`);

      if (isFirstYear) {
        // Update institution config if it's the first year
        const updatedConfig = {
          ...(institution.config_json || {}),
          academic_year_start: data.start_date,
          active_academic_year_id: data.id,
        };

        await supabase
          .from("institutions")
          .update({ config_json: updatedConfig })
          .eq("id", institution.id);

        setCurrentYear(data);
      }

      // Optionally copy setup from previous year (non-fatal so newly created year is always preserved)
      let copySummaryText = "";
      const shouldCopySetup =
        !isFirstYear &&
        Boolean(newYearCopySourceId) &&
        (newYearCopyFees || newYearCopyExams);

      if (shouldCopySetup) {
        try {
          const copyRes = await copyAcademicSetupToYear(newYearCopySourceId, data, {
            copyFeeStructures: newYearCopyFees,
            copyExamSubjects: newYearCopyExams,
          });
          copySummaryText = formatCopySetupSummary(copyRes);
        } catch (copyErr) {
          console.warn("[handleCreateYear] Non-fatal setup copy warning:", copyErr);
          copySummaryText =
            lang === "bn"
              ? "শিক্ষাবর্ষ তৈরি হয়েছে, তবে সেটআপ কপিতে আংশিক সমস্যা হয়েছে। কার্ডের 'সেটআপ কপি' বাটন থেকে আবার চেষ্টা করতে পারবেন।"
              : "Academic year created, but copying setup encountered a warning. You can retry from the year card's Copy Setup button.";
        }
      }

      setAcademicYears([data, ...academicYears]);
      setYearStudentCounts((prev) => ({ ...prev, [data.id]: 0 }));
      setShowNewYearModal(false);
      setNewYearName("");
      setStartDate("");
      setEndDate("");
      setHijriStartDate("");
      setHijriEndDate("");

      if (shouldCopySetup) {
        setSuccessModal({
          show: true,
          title:
            lang === "bn"
              ? "নতুন শিক্ষাবর্ষ ও সেটআপ সম্পন্ন!"
              : "New Academic Year Ready!",
          message: `${data.year_name} ${lang === "bn" ? "শিক্ষাবর্ষ তৈরি হয়েছে।" : "academic year created."} ${copySummaryText}`,
        });
      }

      if (onUpdate) onUpdate();
    } catch (error: any) {
      alert(error.message);
    } finally {
      creatingYearLockRef.current = false;
      setIsCreatingYear(false);
    }
  };

  const handleRunManualCopySetup = async () => {
    if (!copyModalTargetYear || !copyModalSourceId || copyingSetupLockRef.current) return;
    if (!copyModalCopyFees && !copyModalCopyExams) {
      setCopyModalError(
        lang === "bn"
          ? "কমপক্ষে একটি অপশন (ফি স্ট্রাকচার অথবা পরীক্ষা) নির্বাচন করুন।"
          : "Please select at least one item (Fee Structures or Exam Templates) to copy.",
      );
      return;
    }

    copyingSetupLockRef.current = true;
    setCopyModalError("");
    setIsCopyingSetup(true);
    try {
      const res = await copyAcademicSetupToYear(copyModalSourceId, copyModalTargetYear, {
        copyFeeStructures: copyModalCopyFees,
        copyExamSubjects: copyModalCopyExams,
      });

      const targetName = copyModalTargetYear.year_name;
      setCopyModalTargetYear(null);
      if (onUpdate) onUpdate();
      await fetchData();

      setSuccessModal({
        show: true,
        title: lang === "bn" ? "সেটআপ কপি সম্পন্ন!" : "Setup Copy Complete!",
        message: `${targetName}: ${formatCopySetupSummary(res)}`,
      });
    } catch (err: any) {
      console.error("[handleRunManualCopySetup] Error:", err);
      setCopyModalError(
        err?.message ||
          (lang === "bn"
            ? "সেটআপ কপি করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।"
            : "Failed to copy setup. Please try again."),
      );
    } finally {
      copyingSetupLockRef.current = false;
      setIsCopyingSetup(false);
    }
  };

  const handleSetActive = async (yearId: string) => {
    if (!isSystemAdmin || !isPromotionActive) return;
    setConfirmModal({
      show: true,
      type: "active",
      yearId,
      title: lang === "bn" ? "শিক্ষাবর্ষ সক্রিয় করুন" : "Activate Year",
      message: lang === "bn"
        ? "আপনি কি নিশ্চিত যে আপনি এই শিক্ষাবর্ষটিকে সক্রিয় করতে চান?"
        : "Are you sure you want to set this year as active?",
    });
  };

  const executeSetActive = async (yearId: string) => {
    if (!isSystemAdmin) return;
    setConfirmModal({ ...confirmModal, show: false });
    setLoading(true);
    try {
      // 1. Archive all years for this institution
      await supabase
        .from("academic_years")
        .update({ status: "archived" })
        .eq("institution_id", institution.id);

      // 2. Set selected year as active
      const { data: updatedYear, error } = await supabase
        .from("academic_years")
        .update({ status: "active" })
        .eq("id", yearId)
        .select()
        .single();

      if (error) throw error;

      // 3. Update institution config
      const updatedConfig = {
        ...(institution.config_json || {}),
        academic_year_start: updatedYear.start_date,
        active_academic_year_id: updatedYear.id,
      };

      await supabase
        .from("institutions")
        .update({ config_json: updatedConfig })
        .eq("id", institution.id);

      // Invalidate ALL caches as active year affects everything
      requestManager.invalidatePattern(`academic_years:${institution.id}`);
      requestManager.invalidatePattern(`students:${institution.id}`);
      requestManager.invalidatePattern(`fees:${institution.id}`);
      requestManager.invalidatePattern(`stats:${institution.id}`);
      requestManager.invalidatePattern('fetch:ledger:');
      requestManager.invalidatePattern('fetch_all:ledger:');
      requestManager.invalidatePattern(`dashboard_`);

      setCurrentYear(updatedYear);
      setAcademicYears(
        academicYears.map((y) =>
          y.id === yearId ? updatedYear : { ...y, status: "archived" },
        ),
      );

      if (onUpdate) onUpdate();
      setSuccessModal({
        show: true,
        title: lang === "bn" ? "সফল!" : "Success!",
        message: lang === "bn"
          ? "শিক্ষাবর্ষ সফলভাবে সক্রিয় করা হয়েছে।"
          : "Academic year activated successfully.",
      });
    } catch (error: any) {
      alert(error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleArchive = async (yearId: string) => {
    if (!isSystemAdmin || !isPromotionActive) return;
    setConfirmModal({
      show: true,
      type: "archive",
      yearId,
      title: lang === "bn" ? "শিক্ষাবর্ষ আর্কাইভ" : "Archive Year",
      message: lang === "bn"
        ? "আপনি কি নিশ্চিত যে আপনি এই শিক্ষাবর্ষটিকে আর্কাইভ করতে চান?"
        : "Are you sure you want to archive this year?",
    });
  };

  const executeArchive = async (yearId: string) => {
    if (!isSystemAdmin) return;
    setConfirmModal({ ...confirmModal, show: false });
    setLoading(true);
    try {
      const { data: updatedYear, error } = await supabase
        .from("academic_years")
        .update({ status: "archived" })
        .eq("id", yearId)
        .select()
        .single();

      if (error) throw error;

      // Invalidate caches
      requestManager.invalidatePattern(`academic_years:${institution.id}`);
      requestManager.invalidatePattern(`dashboard_`);

      setAcademicYears(
        academicYears.map((y) => (y.id === yearId ? updatedYear : y)),
      );
      if (currentYear?.id === yearId) setCurrentYear(null);

      if (onUpdate) onUpdate();
      setSuccessModal({
        show: true,
        title: lang === "bn" ? "সফল!" : "Success!",
        message: lang === "bn"
          ? "শিক্ষাবর্ষ সফলভাবে আর্কাইভ করা হয়েছে।"
          : "Academic year archived successfully.",
      });
    } catch (error: any) {
      alert(error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteYear = async (yearId: string) => {
    if (userRole !== "super_admin") return;
    setConfirmModal({
      show: true,
      type: "delete",
      yearId,
      title: lang === "bn" ? "শিক্ষাবর্ষ ডিলিট" : "Delete Year",
      message: lang === "bn"
        ? "আপনি কি নিশ্চিত যে আপনি এই শিক্ষাবর্ষটি ডিলিট করতে চান? এটি স্থায়ীভাবে মুছে যাবে।"
        : "Are you sure you want to delete this academic year? This will be permanently removed.",
    });
  };

  const executeDelete = async (yearId: string) => {
    if (userRole !== "super_admin") return;
    setConfirmModal({ ...confirmModal, show: false });
    setLoading(true);
    try {
      const { error } = await supabase
        .from("academic_years")
        .delete()
        .eq("id", yearId);

      if (error) throw error;

      // Invalidate caches
      requestManager.invalidatePattern(`academic_years:${institution.id}`);
      requestManager.invalidatePattern(`dashboard_`);

      setAcademicYears(academicYears.filter((y) => y.id !== yearId));
      if (currentYear?.id === yearId) setCurrentYear(null);

      if (onUpdate) onUpdate();
      setSuccessModal({
        show: true,
        title: lang === "bn" ? "সফল!" : "Success!",
        message: lang === "bn"
          ? "শিক্ষাবর্ষ সফলভাবে ডিলিট করা হয়েছে।"
          : "Academic year deleted successfully.",
      });
    } catch (error: any) {
      alert(error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleGeneratePreview = async () => {
    if (!canRunPromotion) return;
    setPromotionFormError("");
    if (!currentYear?.id || !selectedTargetYear?.id || currentYear.id === selectedTargetYear.id) {
      setPromotionFormError(
        lang === "bn"
          ? "অনুগ্রহ করে প্রথমে একটি বৈধ ও ভিন্ন টার্গেট শিক্ষাবর্ষ নির্বাচন করুন।"
          : "Please select a valid target academic year different from the current year.",
      );
      return;
    }

    if (
      currentYear.start_date &&
      selectedTargetYear.start_date &&
      selectedTargetYear.start_date < currentYear.start_date
    ) {
      setPromotionFormError(
        lang === "bn"
          ? "পুরনো শিক্ষাবর্ষে উল্টো প্রমোশন দেওয়া সম্ভব নয়। অনুগ্রহ করে পরবর্তী শিক্ষাবর্ষ নির্বাচন করুন।"
          : "Reverse promotion into an older academic year is not allowed. Please select a newer academic year.",
      );
      return;
    }

    setNewYearName(selectedTargetYear.year_name || "");
    setStartDate(selectedTargetYear.start_date || "");
    setEndDate(selectedTargetYear.end_date || "");
    setHijriStartDate(selectedTargetYear.hijri_start_date || "");
    setHijriEndDate(selectedTargetYear.hijri_end_date || "");
    setPreviewClassFilter("all");
    setPreviewSearch("");

    if (promotionMode === "students" && selectedStudentIds.size === 0) {
      setPromotionFormError(
        lang === "bn"
          ? "কমপক্ষে একজন শিক্ষার্থী নির্বাচন করুন।"
          : "Please select at least one student to promote.",
      );
      return;
    }

    setLoading(true);
    try {
      // 1. Fetch all institution students (paginated to avoid 1,000-row cap)
      const { data: allInstStudents, error: stdErr } = await fetchAllPaginated(() =>
        supabase
          .from("students")
          .select("*")
          .eq("institution_id", institution.id)
      );
      if (stdErr) throw stdErr;

      const safeAllStudents = allInstStudents || [];

      // Compute highest existing roll per class ALREADY inside target academic year (prevents 23505 collisions)
      const maxRollMap: Record<string, number> = {};
      safeAllStudents.forEach((s: any) => {
        if (
          s.is_active !== false &&
          s.academic_year_id === selectedTargetYear.id &&
          s.class_id
        ) {
          const parsed = Number(normalizeDigitsToAscii(String(s.roll ?? "")));
          if (Number.isFinite(parsed) && parsed > (maxRollMap[s.class_id] || 0)) {
            maxRollMap[s.class_id] = parsed;
          }
        }
      });
      setExistingMaxRollByClass(maxRollMap);

      // 2. Refresh already-promoted logs for selectedTargetYear to strictly block duplicate promotion
      let promotedToTargetSet = new Set<string>(alreadyPromotedStudentIds);
      try {
        let logRes = await supabase
          .from("promotion_logs")
          .select("student_id")
          .eq("institution_id", institution.id)
          .eq("academic_year_to", selectedTargetYear.id);
        if (logRes.error && isMissingColumnErr(logRes.error)) {
          logRes = await supabase
            .from("promotion_logs")
            .select("student_id")
            .eq("institution_id", institution.id)
            .eq("academic_year_to_id", selectedTargetYear.id);
        }
        if (!logRes.error && Array.isArray(logRes.data)) {
          promotedToTargetSet = new Set<string>(
            logRes.data.map((r: any) => String(r.student_id || "")).filter(Boolean),
          );
          setAlreadyPromotedStudentIds(promotedToTargetSet);
        }
      } catch {
        // Use previously loaded set if query fails transiently
      }

      // 3. Determine source student pool based on promotionMode (excluding already promoted students)
      let candidateStudents: any[] = [];
      let sourceStudents: any[] = [];
      if (promotionMode === "students") {
        candidateStudents = eligiblePromoStudents.filter((s) =>
          selectedStudentIds.has(s.id),
        );
        sourceStudents = candidateStudents.filter(
          (s: any) => !promotedToTargetSet.has(String(s.id)),
        );
      } else {
        candidateStudents = safeAllStudents.filter((s: any) => {
          if (s.is_active === false) return false;
          if (selectedTargetYear && s.academic_year_id === selectedTargetYear.id) {
            return false;
          }
          return true;
        });
        sourceStudents = candidateStudents.filter(
          (s: any) => !promotedToTargetSet.has(String(s.id)),
        );
      }

      // Compute exact rolls already occupied by active non-moving students inside target academic year
      const movingIdSet = new Set(sourceStudents.map((s: any) => String(s.id)));
      const occupiedRollsMap: Record<string, number[]> = {};
      safeAllStudents.forEach((s: any) => {
        if (
          s.is_active !== false &&
          s.academic_year_id === selectedTargetYear.id &&
          s.class_id &&
          !movingIdSet.has(String(s.id))
        ) {
          const parsed = parseInt(normalizeDigitsToAscii(String(s.roll ?? "")).trim(), 10);
          if (Number.isFinite(parsed) && parsed > 0) {
            if (!occupiedRollsMap[s.class_id]) occupiedRollsMap[s.class_id] = [];
            occupiedRollsMap[s.class_id].push(parsed);
          }
        }
      });
      setOccupiedRollsByClass(occupiedRollsMap);

      if (sourceStudents.length === 0) {
        if (
          (candidateStudents.length > 0 && promotedToTargetSet.size > 0) ||
          (promotionMode === "class" && promotedToTargetSet.size > 0)
        ) {
          setPromotionFormError(
            lang === "bn"
              ? `এই শিক্ষাবর্ষে (${selectedTargetYear.year_name}) ইতিমধ্যে শিক্ষার্থী প্রমোশন সম্পন্ন হয়েছে! একই শিক্ষাবর্ষে দ্বিতীয়বার প্রমোশন করা যাবে না।`
              : `Students have already been promoted to ${selectedTargetYear.year_name}! Duplicate promotion into the same year is blocked.`,
          );
          return;
        }
        setPreviewData([]);
        setStep("preview");
        return;
      }

      // 3. Parse all selected exam / final-result criteria across classes involved
      const involvedClassIds = Array.from(
        new Set(sourceStudents.map((s) => s.class_id).filter(Boolean)),
      );

      const standardExamIdsToFetch = new Set<string>();
      const befaqExamIdsToFetch = new Set<string>();
      const criteriaByClass = new Map<
        string,
        {
          kind: "direct" | "exam" | "befaq" | "final_school" | "final_befaq" | "final_db";
          sourceId: string;
          label: string;
          meta?: any;
          passMark: number;
        }
      >();

      involvedClassIds.forEach((clsId) => {
        const cfg = promotionMap[clsId];
        const rawVal = (cfg?.examId || "").trim();
        const passMark =
          cfg?.passMark !== undefined &&
          cfg?.passMark !== null &&
          !isNaN(cfg.passMark)
            ? Number(cfg.passMark)
            : 0;

        if (!rawVal) {
          criteriaByClass.set(clsId, {
            kind: "direct",
            sourceId: "",
            label: "",
            passMark,
          });
          return;
        }

        const options = getCriteriaOptionsForClass(clsId);
        const matchedOpt =
          options.find((o) => o.value === rawVal) ||
          options.find((o) => o.kind === "exam" && o.sourceId === rawVal);

        if (matchedOpt) {
          criteriaByClass.set(clsId, {
            kind: matchedOpt.kind,
            sourceId: matchedOpt.sourceId,
            label: matchedOpt.label,
            meta: matchedOpt.meta,
            passMark,
          });
          if (matchedOpt.kind === "exam") {
            standardExamIdsToFetch.add(matchedOpt.sourceId);
          } else if (matchedOpt.kind === "befaq") {
            befaqExamIdsToFetch.add(matchedOpt.sourceId);
          } else if (
            matchedOpt.kind === "final_school" ||
            matchedOpt.kind === "final_db"
          ) {
            const subExams = Array.isArray(matchedOpt.meta?.exams)
              ? matchedOpt.meta.exams
              : [];
            subExams.forEach((se: any) => {
              if (se?.exam_id) standardExamIdsToFetch.add(String(se.exam_id));
            });
          } else if (matchedOpt.kind === "final_befaq") {
            const subExams = Array.isArray(matchedOpt.meta?.exams)
              ? matchedOpt.meta.exams
              : [];
            subExams.forEach((se: any) => {
              if (se?.exam_id) befaqExamIdsToFetch.add(String(se.exam_id));
            });
          }
        } else {
          // Legacy direct exam UUID fallback
          standardExamIdsToFetch.add(rawVal);
          criteriaByClass.set(clsId, {
            kind: "exam",
            sourceId: rawVal,
            label: exams.find((e) => e.id === rawVal)?.exam_name || "Exam",
            passMark,
          });
        }
      });

      // 4. Batch-fetch all required standard & Befaq exam subjects + marks
      const stdSubjectsByExamId = new Map<string, any[]>();
      const stdMarksByExamId = new Map<string, any[]>();
      const befaqSubjectsByExamId = new Map<string, any[]>();
      const befaqMarksByExamId = new Map<string, any[]>();

      const stdIds = Array.from(standardExamIdsToFetch);
      if (stdIds.length > 0) {
        const [{ data: marksData, error: marksErr }, { data: subjectsData }] =
          await Promise.all([
            fetchAllPaginated(() =>
              supabase.from("exam_marks").select("*").in("exam_id", stdIds),
            ),
            supabase.from("exam_subjects").select("*").in("exam_id", stdIds),
          ]);
        if (marksErr) throw marksErr;

        (subjectsData || []).forEach((s: any) => {
          const list = stdSubjectsByExamId.get(String(s.exam_id)) || [];
          list.push(s);
          stdSubjectsByExamId.set(String(s.exam_id), list);
        });
        (marksData || []).forEach((m: any) => {
          const list = stdMarksByExamId.get(String(m.exam_id)) || [];
          list.push(m);
          stdMarksByExamId.set(String(m.exam_id), list);
        });
      }

      const befaqIds = Array.from(befaqExamIdsToFetch);
      if (befaqIds.length > 0) {
        try {
          const { data: bSubs } = await supabase
            .from("befaq_subjects")
            .select("*")
            .in("exam_id", befaqIds);
          (bSubs || []).forEach((s: any) => {
            const list = befaqSubjectsByExamId.get(String(s.exam_id)) || [];
            list.push(s);
            befaqSubjectsByExamId.set(String(s.exam_id), list);
          });
        } catch {
          // Optional
        }

        // Primary Befaq marks table is `befaq_results`; fallback to `befaq_exam_marks` if empty
        let bMarksLoaded = false;
        try {
          const { data: bRes, error: bResErr } = await fetchAllPaginated(() =>
            supabase.from("befaq_results").select("*").in("exam_id", befaqIds),
          );
          if (!bResErr && bRes && bRes.length > 0) {
            bMarksLoaded = true;
            bRes.forEach((m: any) => {
              const list = befaqMarksByExamId.get(String(m.exam_id)) || [];
              list.push(m);
              befaqMarksByExamId.set(String(m.exam_id), list);
            });
          }
        } catch {
          // Try fallback below
        }

        if (!bMarksLoaded) {
          try {
            const { data: bMarks, error: bMarksErr } = await fetchAllPaginated(() =>
              supabase.from("befaq_exam_marks").select("*").in("exam_id", befaqIds),
            );
            if (!bMarksErr && bMarks) {
              bMarks.forEach((m: any) => {
                const list = befaqMarksByExamId.get(String(m.exam_id)) || [];
                list.push(m);
                befaqMarksByExamId.set(String(m.exam_id), list);
              });
            }
          } catch {
            // Optional
          }
        }
      }

      // 5. Evaluate every student per class
      const rawPromotions: any[] = [];
      const orderedClassList =
        promotionMode === "class"
          ? classes
          : classes.filter((c) => involvedClassIds.includes(c.id));

      // Also capture any student whose class_id isn't in `classes`
      const knownClassIds = new Set(orderedClassList.map((c) => c.id));
      const extraClassIds = involvedClassIds.filter((id) => !knownClassIds.has(id));
      const iterateClassIds = [
        ...orderedClassList.map((c) => c.id),
        ...extraClassIds,
      ];

      const manualAttendanceConfig: Record<string, Record<string, any>> =
        institutionConfig?.exam_manual_attendance || {};
      const yearById = new Map(academicYears.map((y) => [y.id, y]));

      for (const clsId of iterateClassIds) {
        const clsObj = classes.find((c) => c.id === clsId);
        const clsName =
          clsObj?.class_name ||
          classNameMap.get(clsId) ||
          (lang === "bn" ? "অনির্ধারিত ক্লাস" : "Unassigned");
        const classConfig = promotionMap[clsId];
        const criteria = criteriaByClass.get(clsId) || {
          kind: "direct" as const,
          sourceId: "",
          label: "",
          passMark: 0,
        };

        const classStudents = sourceStudents
          .filter((s) => s.class_id === clsId)
          .sort(
            (a, b) =>
              (Number(normalizeDigitsToAscii(String(a.roll ?? ""))) || 999999) -
              (Number(normalizeDigitsToAscii(String(b.roll ?? ""))) || 999999),
          );

        const resolvedManualAttByStudent = new Map<string, number>();
        let classAttStatsMap: Record<string, string> = {};

        if (criteria.kind !== "direct" && classStudents.length > 0) {
          if (criteria.kind === "exam" || criteria.kind === "befaq") {
            const examManualMap = manualAttendanceConfig?.[criteria.sourceId] || {};
            classStudents.forEach((student) => {
              const rawManual = examManualMap[student.id];
              if (
                rawManual !== undefined &&
                rawManual !== null &&
                String(rawManual).trim() !== ""
              ) {
                resolvedManualAttByStudent.set(
                  student.id,
                  parseAttendancePct(rawManual),
                );
              }
            });
          } else {
            const constituentExams = Array.isArray(criteria.meta?.exams)
              ? criteria.meta.exams
              : [];
            if (constituentExams.length > 0) {
              classStudents.forEach((student) => {
                let sum = 0;
                let count = 0;
                constituentExams.forEach((ex: any) => {
                  const exId = ex?.exam_id ? String(ex.exam_id) : "";
                  if (!exId) return;
                  const rawManual = manualAttendanceConfig?.[exId]?.[student.id];
                  if (
                    rawManual !== undefined &&
                    rawManual !== null &&
                    String(rawManual).trim() !== ""
                  ) {
                    sum += parseAttendancePct(rawManual);
                    count += 1;
                  }
                });
                if (count > 0) {
                  resolvedManualAttByStudent.set(student.id, sum / count);
                }
              });
            }
          }

          const missingAttStudentIds = classStudents
            .filter((s) => !resolvedManualAttByStudent.has(s.id))
            .map((s) => s.id)
            .filter(Boolean);

          if (missingAttStudentIds.length > 0) {
            const sourceYearId =
              criteria.meta?.academic_year_id || currentYear?.id || null;
            const sourceYearObj = sourceYearId
              ? yearById.get(sourceYearId) || (currentYear?.id === sourceYearId ? currentYear : null)
              : null;
            try {
              classAttStatsMap = await fetchExamAttendanceStats({
                supabase,
                institutionId: institution.id,
                studentIds: missingAttStudentIds,
                classId: clsId,
                academicYearId: sourceYearId,
                startDate: sourceYearObj?.start_date || null,
                endDate: sourceYearObj?.end_date || null,
                includePercentSign: false,
              });
            } catch (attErr) {
              console.warn(
                "[AcademicYearManager] Failed fetching attendance stats for promotion tie-breaker:",
                attErr,
              );
              classAttStatsMap = {};
            }
          }
        }

        for (const student of classStudents) {
          const intendedNextClassId =
            promotionMode === "students"
              ? studentNextClassMap[student.id] || getDefaultNextClassId(clsId)
              : classConfig?.nextClassId || clsId;

          let evalResult = {
            hasExam: false,
            isPassed: true,
            totalObtained: 0,
            totalFull: 0,
            percentage: 0,
            gpa: 0,
            failedSubjects: 0,
          };

          if (criteria.kind === "exam") {
            const subList = stdSubjectsByExamId.get(criteria.sourceId) || [];
            const studentMarks = (stdMarksByExamId.get(criteria.sourceId) || []).filter(
              (m) => m.student_id === student.id,
            );
            evalResult = evaluateStandardExamForStudent({
              studentId: student.id,
              examSubjects: subList,
              studentMarks,
              resultSystem,
              passMarkPercent: criteria.passMark,
            });
          } else if (criteria.kind === "befaq") {
            const subList = befaqSubjectsByExamId.get(criteria.sourceId) || [];
            const studentMarks = (befaqMarksByExamId.get(criteria.sourceId) || []).filter(
              (m) => m.student_id === student.id,
            );
            evalResult = evaluateBefaqExamForStudent({
              studentId: student.id,
              befaqSubjects: subList,
              studentBefaqMarks: studentMarks,
              passMarkPercent: criteria.passMark,
            });
          } else if (
            criteria.kind === "final_school" ||
            criteria.kind === "final_db"
          ) {
            const constituentExams = Array.isArray(criteria.meta?.exams)
              ? criteria.meta.exams.map((e: any) => ({
                  exam_id: String(e.exam_id),
                  weight: Number(e.weight || 100),
                }))
              : [];
            evalResult = evaluateCombinedFinalResultForStudent({
              studentId: student.id,
              constituentExams,
              examSubjectsByExamId: stdSubjectsByExamId,
              examMarksByExamId: stdMarksByExamId,
              isBefaq: false,
              resultSystem,
              passMarkPercent: criteria.passMark,
            });
          } else if (criteria.kind === "final_befaq") {
            const constituentExams = Array.isArray(criteria.meta?.exams)
              ? criteria.meta.exams.map((e: any) => ({
                  exam_id: String(e.exam_id),
                  weight: Number(e.weight || 100),
                }))
              : [];
            evalResult = evaluateCombinedFinalResultForStudent({
              studentId: student.id,
              constituentExams,
              examSubjectsByExamId: befaqSubjectsByExamId,
              examMarksByExamId: befaqMarksByExamId,
              isBefaq: true,
              resultSystem,
              passMarkPercent: criteria.passMark,
            });
          }

          const finalNextClassId = evalResult.isPassed ? intendedNextClassId : clsId;
          const nextClassName = resolveNextClassName(finalNextClassId, clsName);
          const resultStatus = evalResult.isPassed
            ? intendedNextClassId === "graduated"
              ? "graduated"
              : intendedNextClassId === clsId
                ? "retained"
                : "promoted"
            : "retained";

          const attendancePct =
            criteria.kind === "direct"
              ? 0
              : resolvedManualAttByStudent.has(student.id)
                ? (resolvedManualAttByStudent.get(student.id) ?? 0)
                : parseAttendancePct(classAttStatsMap[student.id]);

          rawPromotions.push({
            selected: true,
            student_id: student.id,
            student_name: student.student_name,
            roll: student.roll,
            new_roll:
              student.roll !== undefined && student.roll !== null
                ? String(student.roll)
                : "",
            current_class_id: clsId,
            current_class_name: clsName,
            next_class_id: finalNextClassId,
            next_class_name: nextClassName,
            result_status: resultStatus,
            is_passed: evalResult.isPassed,
            percentage: evalResult.hasExam
              ? evalResult.percentage.toFixed(1)
              : "-",
            percentage_num: evalResult.percentage,
            total_obtained: evalResult.totalObtained,
            total_full: evalResult.totalFull,
            gpa: evalResult.gpa,
            attendance_pct: attendancePct,
            failed_subjects: evalResult.failedSubjects,
            has_exam: evalResult.hasExam,
            criteria_label: criteria.label || "",
            merit_position: null as number | null,
          });
        }
      }

      // 6. Compute Merit Rank & Optional Auto New Roll per target class
      const rankedPromotions = assignMeritAndRolls(rawPromotions, {
        rollMode,
        existingMaxRollByClass: maxRollMap,
        occupiedRollsByClass: occupiedRollsMap,
        isGradingSystem,
      });

      // Sort nicely within each current class so #1, #2, #3 appear at top when merit ranking is active
      const classOrderIdx = new Map(iterateClassIds.map((id, i) => [id, i]));
      rankedPromotions.sort((a, b) => {
        const clsDiff =
          (classOrderIdx.get(a.current_class_id) ?? 999) -
          (classOrderIdx.get(b.current_class_id) ?? 999);
        if (clsDiff !== 0) return clsDiff;

        // Promoted/Graduated before Retained
        const statusOrder = (st: string) =>
          st === "promoted" || st === "graduated" ? 0 : 1;
        const stDiff = statusOrder(a.result_status) - statusOrder(b.result_status);
        if (stDiff !== 0) return stDiff;

        if (a.merit_position && b.merit_position) {
          return a.merit_position - b.merit_position;
        }
        const rA = Number(normalizeDigitsToAscii(String(a.roll ?? ""))) || 999999;
        const rB = Number(normalizeDigitsToAscii(String(b.roll ?? ""))) || 999999;
        return rA - rB;
      });

      setPreviewData(rankedPromotions);
      setStep("preview");
    } catch (error: any) {
      console.error("Error generating promotion preview:", error);
      setPromotionFormError(
        error.message ||
          (lang === "bn"
            ? "প্রিভিউ তৈরি করতে সমস্যা হয়েছে"
            : "Error generating preview"),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleExecutePromotion = async () => {
    if (!canRunPromotion) return;
    const selectedCount = previewData.filter((p) => p.selected !== false).length;
    if (selectedCount === 0) {
      setPromotionFormError(
        lang === "bn"
          ? "প্রমোশন দেওয়ার জন্য কমপক্ষে একজন শিক্ষার্থী নির্বাচন করুন।"
          : "Please select at least one student to promote.",
      );
      return;
    }

    const willActivateYear =
      promotionMode === "class" ? true : activateTargetYearOnSelected;
    const targetName = selectedTargetYear?.year_name || newYearName;

    setConfirmModal({
      show: true,
      type: "promotion",
      yearId: "",
      title: lang === "bn" ? "প্রমোশন নিশ্চিত করুন" : "Confirm Promotion",
      message:
        lang === "bn"
          ? willActivateYear
            ? `আপনি কি নিশ্চিত যে ${toLocaleNum(selectedCount, "bn")} জন শিক্ষার্থীকে "${targetName}" শিক্ষাবর্ষে প্রমোশন দিয়ে এটিকে সক্রিয় করতে চান?`
            : `আপনি কি নিশ্চিত যে নির্বাচিত ${toLocaleNum(selectedCount, "bn")} জন শিক্ষার্থীকে "${targetName}" শিক্ষাবর্ষে প্রমোশন দিতে চান? (বর্তমান শিক্ষাবর্ষ সক্রিয় থাকবে)`
          : willActivateYear
            ? `Are you sure you want to promote ${selectedCount} student(s) into "${targetName}" and set it as the active year?`
            : `Are you sure you want to promote ${selectedCount} selected student(s) into "${targetName}"? (Current active year will remain unchanged.)`,
    });
  };

  const insertPromotionLogs = async (
    rows: any[],
    targetYearIdVal: string,
  ): Promise<void> => {
    if (!rows.length || !targetYearIdVal) return;
    try {
      const { data: userData } = await supabase.auth.getUser();
      const executorId = userData?.user?.id || null;

      const primaryLogs = rows.map((p) => ({
        institution_id: institution.id,
        student_id: p.student_id,
        from_class: p.current_class_name || "",
        to_class: p.next_class_name || "",
        academic_year_from: currentYear?.id || null,
        academic_year_to: targetYearIdVal,
        ...(executorId ? { executed_by: executorId } : {}),
      }));

      const { error: firstLogErr } = await supabase
        .from("promotion_logs")
        .insert(primaryLogs);

      if (firstLogErr && isMissingColumnErr(firstLogErr)) {
        const legacyLogs = rows.map((p) => ({
          institution_id: institution.id,
          student_id: p.student_id,
          from_class_id: p.current_class_id || null,
          to_class_id: p.next_class_id === "graduated" ? null : p.next_class_id,
          academic_year_from_id: currentYear?.id || null,
          academic_year_to_id: targetYearIdVal,
          status: p.result_status || "promoted",
        }));
        await supabase.from("promotion_logs").insert(legacyLogs);
      }
    } catch (logErr) {
      console.warn("[insertPromotionLogs] Non-fatal audit log warning:", logErr);
    }
  };

  const executePromotion = async () => {
    setConfirmModal({ ...confirmModal, show: false });
    if (executingPromotionLockRef.current) return;
    if (!canUsePromotionWidget) {
      setPromotionFormError(
        lang === "bn"
          ? "শিক্ষার্থী প্রমোশন উইজেট বর্তমানে বন্ধ রয়েছে। প্রমোশন চালু করতে সুপার অ্যাডমিন / সাপোর্টে যোগাযোগ করুন।"
          : "The Student Promotion widget is currently disabled. Please contact Super Admin / Support to enable it."
      );
      return;
    }
    if (!currentYear?.id || !selectedTargetYear?.id || currentYear.id === selectedTargetYear.id) {
      setPromotionFormError(
        lang === "bn"
          ? "অনুগ্রহ করে প্রথমে একটি বৈধ ও ভিন্ন টার্গেট শিক্ষাবর্ষ নির্বাচন করুন।"
          : "Please select a valid target academic year different from the current year."
      );
      return;
    }
    if (
      currentYear.start_date &&
      selectedTargetYear.start_date &&
      selectedTargetYear.start_date < currentYear.start_date
    ) {
      setPromotionFormError(
        lang === "bn"
          ? "পুরনো শিক্ষাবর্ষে উল্টো প্রমোশন দেওয়া সম্ভব নয়। অনুগ্রহ করে পরবর্তী শিক্ষাবর্ষ নির্বাচন করুন।"
          : "Reverse promotion into an older academic year is not allowed. Please select a newer academic year."
      );
      return;
    }
    const activePreviewItems = previewData.filter(
      (p) => p.selected !== false && !alreadyPromotedStudentIds.has(String(p.student_id)),
    );
    if (activePreviewItems.length === 0) {
      setPromotionFormError(
        lang === "bn"
          ? `এই শিক্ষাবর্ষে (${selectedTargetYear.year_name}) ইতিমধ্যে শিক্ষার্থী প্রমোশন সম্পন্ন হয়েছে! একই শিক্ষাবর্ষে দ্বিতীয়বার প্রমোশন করা যাবে না।`
          : `Students have already been promoted to ${selectedTargetYear.year_name}! Duplicate promotion is blocked.`
      );
      return;
    }

    executingPromotionLockRef.current = true;
    setStep("executing");
    setExecutingLog([
      lang === "bn"
        ? "প্রমোশন প্রক্রিয়া শুরু হচ্ছে..."
        : "Starting promotion process...",
    ]);

    try {
      // Resolve target academic year details from selectedTargetYear (fallback to synced state)
      const promoYearName = selectedTargetYear?.year_name || newYearName;
      const promoStartDate = selectedTargetYear?.start_date || startDate;
      const promoEndDate = selectedTargetYear?.end_date || endDate;
      const promoHijriStart = selectedTargetYear?.hijri_start_date || hijriStartDate || null;
      const promoHijriEnd = selectedTargetYear?.hijri_end_date || hijriEndDate || null;
      const shouldActivateTargetYear =
        promotionMode === "class" ? true : activateTargetYearOnSelected;

      // Step 1: Prepare promotions payload (separate active promotions from graduated students)
      const validPromotions = activePreviewItems.filter(
        (p) => p.next_class_id !== "graduated",
      );
      const graduatedPromotions = activePreviewItems.filter(
        (p) => p.next_class_id === "graduated",
      );

      const payload = validPromotions.map((p) => ({
        student_id: p.student_id,
        next_class_id: p.next_class_id,
        current_class_name: p.current_class_name,
        next_class_name: p.next_class_name,
      }));

      let graduatedMarked = false;
      const markGraduatedStudents = async () => {
        if (graduatedMarked || graduatedPromotions.length === 0) return;
        const noteText =
          lang === "bn"
            ? `বিদায়ী শিক্ষার্থী (${promoYearName})`
            : `Graduated (${promoYearName})`;

        for (const promo of graduatedPromotions) {
          const { error: gradErr } = await supabase
            .from("students")
            .update({ is_active: false, roll: null, notes: noteText })
            .eq("id", promo.student_id)
            .eq("institution_id", institution.id);

          if (
            gradErr &&
            (gradErr.code === "PGRST204" || gradErr.message?.includes("is_active"))
          ) {
            await supabase
              .from("students")
              .update({ roll: null, notes: noteText })
              .eq("id", promo.student_id)
              .eq("institution_id", institution.id);
          }
        }
        graduatedMarked = true;
      };

      const parseFinalRoll = (promo: any): number | null => {
        const raw = normalizeDigitsToAscii(String(promo.new_roll ?? "")).trim();
        if (!raw) return null;
        const n = parseInt(raw, 10);
        return Number.isFinite(n) && n > 0 ? n : null;
      };

      const parseExistingRoll = (promo: any): number | null => {
        const raw = normalizeDigitsToAscii(String(promo.roll ?? "")).trim();
        if (!raw) return null;
        const n = parseInt(raw, 10);
        return Number.isFinite(n) && n > 0 ? n : null;
      };

      const movingStudentIds = new Set(validPromotions.map((p) => String(p.student_id)));
      const graduatedStudentIds = new Set(
        graduatedPromotions.map((p) => String(p.student_id)),
      );
      const targetClassIds = Array.from(
        new Set(validPromotions.map((p) => String(p.next_class_id || "")).filter(Boolean)),
      );

      // Sort validPromotions so incoming promoted students ordered by merit_position (1, 2, 3...)
      // are allocated rolls BEFORE retained students.
      const sortedValidPromotions = [...validPromotions].sort((a, b) => {
        const rankGroup = (p: any) => (p.result_status === "promoted" ? 0 : 1);
        const gDiff = rankGroup(a) - rankGroup(b);
        if (gDiff !== 0) return gDiff;
        if (a.merit_position && b.merit_position) {
          return Number(a.merit_position) - Number(b.merit_position);
        }
        const rA = parseExistingRoll(a) ?? 999999;
        const rB = parseExistingRoll(b) ?? 999999;
        return rA - rB;
      });

      // Compute collision-free final rolls per target class against active non-moving students.
      // Exclude moving & graduated students, and collect inactive legacy students whose rolls
      // conflict with needed rolls so we clear those inactive rolls to null BEFORE Pass 2.
      const resolvedRollMap = new Map<string, number>();
      const inactiveIdsToClearRoll = new Set<string>();
      let hasAnyRollCollision = false;

      if (targetClassIds.length > 0) {
        const occupiedByClass = new Map<string, Set<number>>();
        const inactiveByClassRoll = new Map<string, Map<number, string[]>>();
        try {
          let targetOccupants: any[] | null = null;
          const occRes = await supabase
            .from("students")
            .select("id, class_id, roll, is_active")
            .eq("institution_id", institution.id)
            .in("class_id", targetClassIds);

          if (occRes.error && isMissingColumnErr(occRes.error)) {
            const legacyOccRes = await supabase
              .from("students")
              .select("id, class_id, roll")
              .eq("institution_id", institution.id)
              .in("class_id", targetClassIds);
            targetOccupants = legacyOccRes.data || [];
          } else {
            targetOccupants = occRes.data || [];
          }

          (targetOccupants || []).forEach((st: any) => {
            const sid = String(st?.id || "");
            if (!sid || movingStudentIds.has(sid) || graduatedStudentIds.has(sid)) return;
            const cid = String(st.class_id || "");
            const rNum = parseInt(normalizeDigitsToAscii(String(st.roll ?? "")).trim(), 10);
            if (!cid || !Number.isFinite(rNum) || rNum <= 0) return;

            if (st.is_active === false) {
              if (!inactiveByClassRoll.has(cid)) {
                inactiveByClassRoll.set(cid, new Map<number, string[]>());
              }
              const rollMap = inactiveByClassRoll.get(cid)!;
              const ids = rollMap.get(rNum) || [];
              ids.push(sid);
              rollMap.set(rNum, ids);
              return;
            }

            if (!occupiedByClass.has(cid)) occupiedByClass.set(cid, new Set<number>());
            occupiedByClass.get(cid)!.add(rNum);
          });
        } catch (occErr) {
          console.warn("Could not pre-check target class rolls:", occErr);
        }

        sortedValidPromotions.forEach((promo) => {
          const cid = String(promo.next_class_id || "");
          if (!occupiedByClass.has(cid)) occupiedByClass.set(cid, new Set<number>());
          const used = occupiedByClass.get(cid)!;
          const desired = parseFinalRoll(promo) ?? parseExistingRoll(promo);

          let chosenRoll: number;
          if (desired !== null && !used.has(desired)) {
            chosenRoll = desired;
          } else {
            hasAnyRollCollision = true;
            let candidate =
              rollMode === "merit_rank"
                ? 1
                : desired !== null && desired > 0
                  ? desired
                  : 1;
            while (used.has(candidate)) {
              candidate += 1;
            }
            chosenRoll = candidate;
          }

          used.add(chosenRoll);
          resolvedRollMap.set(String(promo.student_id), chosenRoll);

          const blockingInactiveIds = inactiveByClassRoll.get(cid)?.get(chosenRoll);
          if (blockingInactiveIds && blockingInactiveIds.length > 0) {
            blockingInactiveIds.forEach((id) => inactiveIdsToClearRoll.add(id));
          }
        });
      }

      const clearConflictingInactiveRolls = async () => {
        const ids = Array.from(inactiveIdsToClearRoll);
        if (ids.length === 0) return;
        const chunkSize = 10;
        for (let i = 0; i < ids.length; i += chunkSize) {
          const chunk = ids.slice(i, i + chunkSize);
          await Promise.all(
            chunk.map((inactiveId) =>
              supabase
                .from("students")
                .update({ roll: null })
                .eq("id", inactiveId)
                .eq("institution_id", institution.id),
            ),
          );
        }
      };

      const needsRollUpdate =
        rollMode === "merit_rank" ||
        hasAnyRollCollision ||
        inactiveIdsToClearRoll.size > 0 ||
        validPromotions.some((p) => {
          const nextR = normalizeDigitsToAscii(String(p.new_roll ?? "")).trim();
          const oldR = normalizeDigitsToAscii(String(p.roll ?? "")).trim();
          return nextR !== "" && nextR !== oldR;
        });

      const getAssignedRoll = (promo: any): number | null => {
        const resolved = resolvedRollMap.get(String(promo.student_id));
        if (resolved !== undefined) return resolved;
        return parseFinalRoll(promo);
      };

      let tempRollsApplied = false;

      // Safe 2-Pass Roll Update (Pass 1): temporarily shift moving rolls to 100000+idx to prevent PostgreSQL (class_id, roll) 23505 collisions
      const applyTempRollsPass1 = async () => {
        if (tempRollsApplied || validPromotions.length === 0) return;
        const chunkSize = 10;
        const baseTemp = 100000 + Math.floor(Date.now() % 80000);
        for (let i = 0; i < validPromotions.length; i += chunkSize) {
          const chunk = validPromotions.slice(i, i + chunkSize);
          const results = await Promise.all(
            chunk.map((promo, offset) =>
              supabase
                .from("students")
                .update({ roll: baseTemp + i + offset })
                .eq("id", promo.student_id)
                .eq("institution_id", institution.id),
            ),
          );
          const failed = results.find((r: any) => r?.error);
          if (failed?.error) throw failed.error;
        }
        tempRollsApplied = true;
      };

      // Safe 2-Pass Roll Update (Pass 2): assign collision-free final rolls after class moves
      const applyFinalRollsPass2 = async () => {
        if (validPromotions.length === 0) return;
        const chunkSize = 10;
        for (let i = 0; i < validPromotions.length; i += chunkSize) {
          const chunk = validPromotions.slice(i, i + chunkSize);
          const results = await Promise.all(
            chunk.map((promo) => {
              const finalRoll = getAssignedRoll(promo);
              if (finalRoll === null) return Promise.resolve({ error: null });
              return supabase
                .from("students")
                .update({ roll: finalRoll })
                .eq("id", promo.student_id)
                .eq("institution_id", institution.id);
            }),
          );
          const failed = results.find((r: any) => r?.error);
          if (failed?.error) throw failed.error;
        }
      };

      const updateStudentsDirect = async (targetYearUuid: string) => {
        // Always perform Pass 1 temp roll shift for chained/multi-class promotions so (class_id, roll) 23505 cannot occur
        await applyTempRollsPass1();
        const chunkSize = 10;
        for (let i = 0; i < validPromotions.length; i += chunkSize) {
          const chunk = validPromotions.slice(i, i + chunkSize);
          const results = await Promise.all(
            chunk.map((promo) => {
              const finalRoll = getAssignedRoll(promo);
              return supabase
                .from("students")
                .update({
                  class_id: promo.next_class_id,
                  ...(targetYearUuid ? { academic_year_id: targetYearUuid } : {}),
                  ...(finalRoll !== null ? { roll: finalRoll } : {}),
                })
                .eq("id", promo.student_id)
                .eq("institution_id", institution.id);
            }),
          );
          const failed = results.find((r) => r.error);
          if (failed?.error) throw failed.error;
        }
      };

      setExecutingLog((prev) => [
        ...prev,
        lang === "bn"
          ? `${toLocaleNum(activePreviewItems.length, "bn")} জন শিক্ষার্থীর প্রমোশন "${promoYearName}" শিক্ষাবর্ষে প্রক্রিয়া করা হচ্ছে...`
          : `Processing promotion for ${activePreviewItems.length} student(s) into "${promoYearName}"...`,
      ]);

      let newYearId = selectedTargetYear?.id || "";

      if (promotionMode === "students") {
        // Specific student promotion path: strictly reuse selectedTargetYear without duplicating academic_years
        if (!newYearId) {
          throw new Error(
            lang === "bn"
              ? "টার্গেট শিক্ষাবর্ষ পাওয়া যায়নি।"
              : "Target academic year not found.",
          );
        }

        await markGraduatedStudents();
        await clearConflictingInactiveRolls();
        await updateStudentsDirect(newYearId);
        await insertPromotionLogs(activePreviewItems, newYearId);

        setExecutingLog((prev) => [
          ...prev,
          lang === "bn"
            ? `${toLocaleNum(activePreviewItems.length, "bn")} জন নির্বাচিত শিক্ষার্থীর তথ্য "${promoYearName}" শিক্ষাবর্ষে আপডেট হয়েছে।`
            : `Updated ${activePreviewItems.length} selected student(s) into "${promoYearName}".`,
        ]);

        if (shouldActivateTargetYear) {
          await supabase
            .from("academic_years")
            .update({ status: "archived" })
            .eq("institution_id", institution.id);

          const { error: activateErr } = await supabase
            .from("academic_years")
            .update({ status: "active" })
            .eq("id", newYearId);
          if (activateErr) throw activateErr;

          let baseConfig: Record<string, any> = {};
          if (institution.config_json) {
            if (typeof institution.config_json === "string") {
              try {
                baseConfig = JSON.parse(institution.config_json);
              } catch {
                baseConfig = {};
              }
            } else {
              baseConfig = { ...institution.config_json };
            }
          }

          await supabase
            .from("institutions")
            .update({
              config_json: {
                ...baseConfig,
                academic_year_start: promoStartDate,
                active_academic_year_id: newYearId,
              },
            })
            .eq("id", institution.id);

          setExecutingLog((prev) => [
            ...prev,
            lang === "bn"
              ? `"${promoYearName}" শিক্ষাবর্ষটি সক্রিয় করা হয়েছে।`
              : `Academic year "${promoYearName}" is now active.`,
          ]);
        }
      } else {
        // Free graduated and conflicting inactive students' rolls BEFORE Pass 1 / RPC / Pass 2
        await markGraduatedStudents();
        await clearConflictingInactiveRolls();

        // Class-wise promotion path: shift temporary rolls first if roll updates are requested so RPC never hits 23505
        if (needsRollUpdate) {
          setExecutingLog((prev) => [
            ...prev,
            lang === "bn"
              ? "নিরাপদ রোল আপডেটের জন্য অস্থায়ী রোল সেট করা হচ্ছে (ধাপ ১/২)..."
              : "Preparing collision-free roll updates (Pass 1/2)...",
          ]);
          await applyTempRollsPass1();
        }

        let rpcYearId: any = null;
        let rpcErr: any = null;
        try {
          const res = await supabase.rpc("promote_students", {
            p_institution_id: institution.id,
            p_new_year_name: promoYearName,
            p_start_date: promoStartDate,
            p_end_date: promoEndDate,
            p_hijri_start_date: promoHijriStart,
            p_hijri_end_date: promoHijriEnd,
            p_promotions: payload,
          });
          rpcYearId = res.data;
          rpcErr = res.error;
        } catch (e) {
          rpcErr = e;
        }

        newYearId = "";

        if (!rpcErr) {
          newYearId = typeof rpcYearId === "string" ? rpcYearId : "";
          if (!newYearId) {
            const { data: activeYearRow } = await supabase
              .from("academic_years")
              .select("id")
              .eq("institution_id", institution.id)
              .eq("year_name", promoYearName)
              .eq("status", "active")
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            if (activeYearRow?.id) {
              newYearId = activeYearRow.id;
            }
          }

          if (needsRollUpdate) {
            setExecutingLog((prev) => [
              ...prev,
              lang === "bn"
                ? "মেধাস্থান অনুযায়ী চূড়ান্ত নতুন রোল সংরক্ষণ করা হচ্ছে (ধাপ ২/২)..."
                : "Assigning final merit-based roll numbers (Pass 2/2)...",
            ]);
            await applyFinalRollsPass2();
          }

          setExecutingLog((prev) => [
            ...prev,
            lang === "bn"
              ? `নতুন শিক্ষাবর্ষ "${promoYearName}" সক্রিয় ও প্রমোশন সম্পন্ন হয়েছে।`
              : `Academic year "${promoYearName}" activated and promotion completed.`,
          ]);
        } else {
          // Fallback path ONLY when promote_students RPC fails
          console.warn("promote_students RPC error, using fallback updates:", rpcErr);

          const { data: existingYears } = await supabase
            .from("academic_years")
            .select("*")
            .eq("institution_id", institution.id)
            .eq("year_name", promoYearName)
            .order("created_at", { ascending: false });

          // Archive all existing years first so strictly ONE year remains active
          await supabase
            .from("academic_years")
            .update({ status: "archived" })
            .eq("institution_id", institution.id);

          const reuseYearId = selectedTargetYear?.id || existingYears?.[0]?.id;
          if (reuseYearId) {
            newYearId = reuseYearId;
            const { error: activateErr } = await supabase
              .from("academic_years")
              .update({
                status: "active",
                start_date: promoStartDate,
                end_date: promoEndDate,
                hijri_start_date: promoHijriStart,
                hijri_end_date: promoHijriEnd,
              })
              .eq("id", newYearId);
            if (activateErr) throw activateErr;
          } else {
            if (!isSystemAdmin) {
              throw new Error(
                lang === "bn"
                  ? "প্রমোশনের জন্য পরবর্তী শিক্ষাবর্ষ এখনো যুক্ত করা হয়নি। অনুগ্রহ করে সাপোর্ট টিমের সাথে যোগাযোগ করুন—নতুন শিক্ষাবর্ষ যুক্ত করে দিলেই আপনি প্রমোশন সম্পন্ন করতে পারবেন।"
                  : "No target academic year exists yet. Please contact the support team to add the next academic year before running promotion.",
              );
            }
            const { data: createdYear, error: createError } = await supabase
              .from("academic_years")
              .insert({
                institution_id: institution.id,
                year_name: promoYearName,
                start_date: promoStartDate,
                end_date: promoEndDate,
                hijri_start_date: promoHijriStart,
                hijri_end_date: promoHijriEnd,
                status: "active",
              })
              .select()
              .single();

            if (createError) throw createError;
            if (createdYear) newYearId = createdYear.id;
          }

          setExecutingLog((prev) => [
            ...prev,
            lang === "bn"
              ? `নতুন শিক্ষাবর্ষ "${promoYearName}" তৈরি ও সক্রিয় করা হয়েছে।`
              : `New academic year "${promoYearName}" created and activated.`,
          ]);

          // Update promoted students' BOTH class_id AND academic_year_id (graduated/inactive rolls already cleared above)
          await updateStudentsDirect(newYearId);

          // Record audit logs
          await insertPromotionLogs(activePreviewItems, newYearId);

          // Update institution config_json with active_academic_year_id & academic_year_start
          let baseConfig: Record<string, any> = {};
          if (institution.config_json) {
            if (typeof institution.config_json === "string") {
              try {
                baseConfig = JSON.parse(institution.config_json);
              } catch {
                baseConfig = {};
              }
            } else {
              baseConfig = { ...institution.config_json };
            }
          }

          const updatedConfig = {
            ...baseConfig,
            academic_year_start: promoStartDate,
            ...(newYearId ? { active_academic_year_id: newYearId } : {}),
          };

          const { error: configError } = await supabase
            .from("institutions")
            .update({ config_json: updatedConfig })
            .eq("id", institution.id);

          if (configError) {
            console.warn("Error updating institution config:", configError);
          }
        }
      }

      // Step 2.5: Optionally copy Fee Structures & Exam Templates from previous year (idempotent & non-fatal)
      if (
        currentYear?.id &&
        newYearId &&
        currentYear.id !== newYearId &&
        (promoCopyFees || promoCopyExams)
      ) {
        setExecutingLog((prev) => [
          ...prev,
          lang === "bn"
            ? "আগের শিক্ষাবর্ষ থেকে নির্বাচিত সেটআপ কপি করা হচ্ছে..."
            : "Copying selected setup templates from previous year...",
        ]);
        try {
          const targetYearObj: AcademicYear = {
            id: newYearId,
            institution_id: institution.id,
            year_name: promoYearName,
            start_date: promoStartDate,
            end_date: promoEndDate,
            hijri_start_date: promoHijriStart || undefined,
            hijri_end_date: promoHijriEnd || undefined,
            status: shouldActivateTargetYear ? "active" : (selectedTargetYear?.status || "archived"),
            created_at: selectedTargetYear?.created_at || new Date().toISOString(),
          };
          const copyRes = await copyAcademicSetupToYear(
            currentYear.id,
            targetYearObj,
            {
              copyFeeStructures: promoCopyFees,
              copyExamSubjects: promoCopyExams,
            },
          );
          setExecutingLog((prev) => [
            ...prev,
            formatCopySetupSummary(copyRes).replace(/\n/g, " "),
          ]);
        } catch (copyErr: any) {
          console.warn("[executePromotion] Non-fatal setup copy warning:", copyErr);
          setExecutingLog((prev) => [
            ...prev,
            lang === "bn"
              ? "সতর্কতা: সেটআপ কপিতে আংশিক সমস্যা হয়েছে (প্রমোশন সফল হয়েছে)।"
              : "Warning: Setup copy had a partial issue (promotion succeeded).",
          ]);
        }
      }

      // Step 2.8: Auto-lock promotion widget when full promotion runs or 0 unpromoted active students remain in currentYear
      try {
        let shouldAutoLock = promotionMode === "class";
        if (!shouldAutoLock && currentYear?.id) {
          const { count: remainingInCurrent } = await supabase
            .from("students")
            .select("id", { count: "exact", head: true })
            .eq("institution_id", institution.id)
            .eq("academic_year_id", currentYear.id)
            .neq("is_active", false);
          if ((remainingInCurrent ?? 0) === 0) {
            shouldAutoLock = true;
          }
        }
        if (shouldAutoLock) {
          const { data: latestInstRow } = await supabase
            .from("institutions")
            .select("config_json")
            .eq("id", institution.id)
            .maybeSingle();
          let latestCfg: Record<string, any> = {};
          if (latestInstRow?.config_json) {
            if (typeof latestInstRow.config_json === "string") {
              try {
                latestCfg = JSON.parse(latestInstRow.config_json);
              } catch {
                latestCfg = {};
              }
            } else {
              latestCfg = { ...latestInstRow.config_json };
            }
          }
          await supabase
            .from("institutions")
            .update({
              config_json: {
                ...latestCfg,
                modules: {
                  ...(latestCfg.modules || {}),
                  academic_year_promotion: false,
                },
              },
            })
            .eq("id", institution.id);
        }
      } catch (lockErr) {
        console.warn("[executePromotion] Non-fatal promotion auto-lock warning:", lockErr);
      }

      // Step 3: Clear caches
      requestManager.invalidatePattern(`academic_years:${institution.id}`);
      requestManager.invalidatePattern(`students:${institution.id}`);
      requestManager.invalidatePattern("fee_structures");
      requestManager.invalidatePattern(`fees:${institution.id}`);
      requestManager.invalidatePattern("exams");
      requestManager.invalidatePattern(`stats:${institution.id}`);
      requestManager.invalidatePattern(`dashboard_`);
      requestManager.invalidatePattern(`fetch:ledger:`);
      requestManager.invalidatePattern(`fetch_all:ledger:`);

      setExecutingLog((prev) => [
        ...prev,
        lang === "bn"
          ? "প্রমোশন ও সকল ডেটা আপডেট সফলভাবে সম্পন্ন হয়েছে!"
          : "Promotion and data update completed successfully!",
      ]);

      if (shouldActivateTargetYear) {
        setTimeout(() => {
          onClose();
          hardReload(); // Refresh app to load new active academic year
        }, 1500);
      } else {
        // Stay in wizard with refreshed lists so admin can promote additional batches smoothly
        setSelectedStudentIds(new Set());
        setPreviewData([]);
        await fetchData();
        await fetchPromotionStudents();
        if (onUpdate) onUpdate();
        setStep("config");
        setSuccessModal({
          show: true,
          title: lang === "bn" ? "প্রমোশন সম্পন্ন!" : "Promotion Complete!",
          message:
            lang === "bn"
              ? `${toLocaleNum(activePreviewItems.length, "bn")} জন শিক্ষার্থীকে সফলভাবে "${promoYearName}" শিক্ষাবর্ষে প্রমোশন দেওয়া হয়েছে।`
              : `${activePreviewItems.length} student(s) successfully promoted into "${promoYearName}".`,
        });
      }
    } catch (error: any) {
      console.error(error);
      setExecutingLog((prev) => [...prev, `Error: ${error.message}`]);
    } finally {
      executingPromotionLockRef.current = false;
    }
  };

  return (
    <div className={`w-full max-w-7xl mx-auto space-y-6 pb-12 ${isDark ? "text-white" : "text-slate-900"}`}>
      {/* Header */}
      <div
        className={`p-4 md:p-5 rounded-3xl border flex flex-col md:flex-row md:items-center justify-between gap-4 sticky top-2 z-20 shadow-sm ${isDark ? "bg-slate-900/95 border-slate-800" : "bg-white/95 border-slate-200"}`}
      >
        <div className="flex items-center gap-3 md:gap-4">
          <button
            type="button"
            onClick={onClose}
            className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center transition-colors shadow-sm border touch-manipulation ${
              isDark
                ? "bg-slate-800 text-slate-400 hover:text-white border-slate-700"
                : "bg-white text-slate-500 hover:text-slate-900 border-slate-200"
            }`}
          >
            <ArrowRight size={20} className="rotate-180" />
          </button>
          <div className="w-10 h-10 md:w-12 md:h-12 bg-[#2563EB] text-white rounded-xl md:rounded-2xl flex items-center justify-center shadow-lg shadow-blue-200 shrink-0">
            <Calendar size={20} className="md:w-6 md:h-6" />
          </div>
          <div>
            <h2
              className={`text-lg md:text-xl font-black font-noto ${isDark ? "text-blue-400" : "text-[#1E3A8A]"}`}
            >
              {lang === "bn"
                ? "শিক্ষাবর্ষ ব্যবস্থাপনা"
                : "Academic Year Management"}
            </h2>
            <p
              className={`text-[10px] md:text-xs font-bold mt-0.5 md:mt-1 ${isDark ? "text-slate-500" : "text-slate-400"}`}
            >
              {institution.name}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 md:pb-0 [touch-action:pan-x_pan-y] overscroll-y-auto">
          <div
            className={`flex p-1 rounded-xl md:rounded-2xl border min-w-max ${isDark ? "bg-slate-900 border-slate-700" : "bg-slate-100 border-slate-200"}`}
          >
            <button
              type="button"
              onClick={() => {
                setStep("status");
                setActiveTab("years");
              }}
              className={`px-3 md:px-4 py-2 rounded-lg md:rounded-xl text-[10px] font-black transition-all touch-manipulation flex items-center gap-2 ${activeTab === "years" ? (isDark ? "bg-slate-800 text-blue-400 shadow-sm" : "bg-white text-[#2563EB] shadow-sm") : "text-slate-400"}`}
            >
              <List size={14} />{" "}
              {lang === "bn" ? "শিক্ষাবর্ষ তালিকা" : "Years List"}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!canUsePromotionWidget) return;
                setActiveTab("promotion");
              }}
              disabled={!canUsePromotionWidget}
              title={!canUsePromotionWidget ? (lang === "bn" ? "শিক্ষার্থী প্রমোশন উইজেট বর্তমানে বন্ধ রয়েছে" : "Student Promotion widget is disabled") : undefined}
              className={`px-3 md:px-4 py-2 rounded-lg md:rounded-xl text-[10px] font-black transition-all touch-manipulation flex items-center gap-2 ${
                !canUsePromotionWidget
                  ? "text-slate-400/60 cursor-not-allowed opacity-60"
                  : activeTab === "promotion"
                    ? isDark
                      ? "bg-slate-800 text-blue-400 shadow-sm"
                      : "bg-white text-[#2563EB] shadow-sm"
                    : "text-slate-400"
              }`}
            >
              <GraduationCap size={14} />{" "}
              {lang === "bn" ? "প্রমোশন উইজার্ড" : "Promotion"}
              {!canUsePromotionWidget && <span>🔒</span>}
            </button>
            <button
              type="button"
              onClick={() => {
                setStep("status");
                setActiveTab("reports");
              }}
              className={`px-3 md:px-4 py-2 rounded-lg md:rounded-xl text-[10px] font-black transition-all touch-manipulation flex items-center gap-2 ${activeTab === "reports" ? (isDark ? "bg-slate-800 text-blue-400 shadow-sm" : "bg-white text-[#2563EB] shadow-sm") : "text-slate-400"}`}
            >
              <BarChart3 size={14} /> {lang === "bn" ? "রিপোর্ট" : "Reports"}
            </button>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="space-y-6 w-full">
        {!canUsePromotionWidget && (
          <div className={`mb-6 p-5 rounded-[2rem] border flex flex-col sm:flex-row sm:items-center gap-4 ${isDark ? "bg-amber-950/20 border-amber-900/40 text-amber-300" : "bg-amber-50 border-amber-200 text-amber-800"}`}>
            <AlertTriangle className="shrink-0" size={24} />
            <div className="space-y-1">
              <h4 className="font-black text-xs uppercase tracking-widest">
                {lang === "bn" ? "প্রমোশন উইজেট বন্ধ রয়েছে" : "Promotion Widget Disabled"}
              </h4>
              <p className="text-xs font-semibold leading-relaxed font-noto">
                {lang === "bn"
                  ? "শিক্ষার্থী প্রমোশন উইজেট বর্তমানে বন্ধ রয়েছে। প্রমোশন চালু করতে সুপার অ্যাডমিন / সাপোর্টে যোগাযোগ করুন।"
                  : "The Student Promotion widget is currently disabled. Please contact Super Admin / Support to enable promotion. You can still view and switch academic years freely."}
              </p>
            </div>
          </div>
        )}

        {activeTab === "years" && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h3
                className={`text-lg font-black ${isDark ? "text-slate-300" : "text-slate-700"}`}
              >
                {lang === "bn" ? "সকল শিক্ষাবর্ষ" : "All Academic Years"}
              </h3>
              {isSystemAdmin && (
                <button
                  onClick={() => {
                    if (!canUsePromotionWidget) return;
                    setNewYearName("");
                    setStartDate("");
                    setEndDate("");
                    setHijriStartDate("");
                    setHijriEndDate("");
                    setNewYearCopySourceId(currentYear?.id || academicYears[0]?.id || "");
                    setNewYearCopyFees(true);
                    setNewYearCopyExams(false);
                    setShowNewYearModal(true);
                  }}
                  disabled={!canUsePromotionWidget}
                  className={`px-4 py-2 text-white font-black rounded-xl text-[10px] uppercase tracking-widest flex items-center gap-2 shadow-premium ${!canUsePromotionWidget ? "opacity-50 cursor-not-allowed bg-slate-400" : "bg-[#2563EB]"}`}
                >
                  <Plus size={14} />{" "}
                  {lang === "bn" ? "নতুন শিক্ষাবর্ষ" : "New Year"}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {academicYears.map((year) => {
                const isActiveYear = year.status === "active";
                const isCurrentlyViewing = selectedViewingYear ? selectedViewingYear.id === year.id : isActiveYear;
                const isPastViewing = isCurrentlyViewing && !isActiveYear;

                return (
                  <div
                    key={year.id}
                    className={`p-6 rounded-[2rem] border relative group transition-all ${
                      isActiveYear
                        ? (isDark
                            ? "bg-gradient-to-br from-emerald-700 to-green-800 border-emerald-500/70 text-white ring-2 ring-emerald-400/25 shadow-lg shadow-emerald-950/40 hover:border-emerald-400"
                            : "bg-gradient-to-br from-emerald-600 to-green-600 border-emerald-500 text-white ring-2 ring-emerald-500/25 shadow-lg shadow-emerald-600/20 hover:from-emerald-600 hover:to-green-700")
                        : isPastViewing
                          ? (isDark ? "bg-amber-950/20 border-amber-500/50" : "bg-amber-50/50 border-amber-200")
                          : (isDark ? "bg-slate-800/50 border-slate-800 hover:border-blue-500/30" : "bg-white border-slate-100 hover:border-blue-200")
                    }`}
                  >
                    <div className="flex items-center justify-between mb-4">
                      <div
                        className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                          isActiveYear
                            ? "bg-white/20 text-white border border-white/25 backdrop-blur-sm shadow-sm"
                            : isPastViewing
                              ? "bg-amber-100 text-amber-600"
                              : (isDark ? "bg-slate-800 text-slate-400" : "bg-slate-50 text-slate-400")
                        }`}
                      >
                        <Calendar size={24} />
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isPastViewing && (
                          <div className="px-3 py-1 rounded-lg text-[8px] font-black uppercase tracking-widest bg-amber-500 text-white animate-pulse">
                            {lang === "bn" ? "দেখা হচ্ছে (Read Only)" : "Viewing (Read Only)"}
                          </div>
                        )}
                        <div
                          className={`px-3 py-1 rounded-lg text-[8px] font-black uppercase tracking-widest ${
                            isActiveYear
                              ? "bg-white text-emerald-700 shadow-xs"
                              : (isDark ? "bg-slate-800 text-slate-400" : "bg-slate-100 text-slate-400")
                          }`}
                        >
                          {isActiveYear
                            ? lang === "bn"
                              ? "সক্রিয়"
                              : "Active"
                            : lang === "bn"
                              ? "আর্কাইভ"
                              : "Archived"}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h4
                          className={`text-xl font-black ${
                            isActiveYear
                              ? "text-white"
                              : (isDark ? "text-white" : "text-[#1E3A8A]")
                          }`}
                        >
                          {year.year_name}
                        </h4>
                        <div className="flex flex-col gap-1 mt-2">
                          <div className={`flex items-center gap-2 text-[10px] font-bold ${
                            isActiveYear
                              ? "text-emerald-100"
                              : "text-slate-400"
                          }`}>
                            <span>{year.start_date}</span>
                            <ArrowRight size={10} />
                            <span>{year.end_date}</span>
                          </div>
                          {(year.hijri_start_date || year.hijri_end_date) && (
                            <div className={`flex items-center gap-2 text-[10px] font-bold ${
                              isActiveYear
                                ? "text-emerald-50/90"
                                : "text-emerald-500/70"
                            }`}>
                              <span>{year.hijri_start_date || "—"}</span>
                              <ArrowRight size={10} />
                              <span>{year.hijri_end_date || "—"}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Student Count Display */}
                      <div className={`px-3.5 py-2 rounded-2xl border flex items-center gap-2.5 shrink-0 shadow-sm ${
                        isActiveYear
                          ? "bg-white/15 border-white/25 text-white backdrop-blur-sm"
                          : (isDark
                              ? "bg-slate-900/90 border-slate-700/80 text-blue-300"
                              : "bg-blue-50/90 border-blue-100 text-[#1E3A8A]")
                      }`}>
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                          isActiveYear
                            ? "bg-white/20 text-white"
                            : "bg-blue-500/10 text-[#2563EB]"
                        }`}>
                          <GraduationCap size={16} />
                        </div>
                        <div className="text-right">
                          <div className={`text-[9px] font-black uppercase tracking-wider ${
                            isActiveYear
                              ? "text-emerald-100"
                              : "text-slate-400"
                          }`}>
                            {lang === "bn" ? "শিক্ষার্থী" : "Students"}
                          </div>
                          <div className={`text-sm font-black leading-tight ${
                            isActiveYear
                              ? "text-white"
                              : "text-slate-800 dark:text-white"
                          }`}>
                            {lang === "bn" 
                              ? `${String(yearStudentCounts[year.id] || 0).replace(/[0-9]/g, (d) => ['০','১','২','৩','৪','৫','৬','৭','৮','৯'][parseInt(d)])} জন`
                              : `${yearStudentCounts[year.id] || 0}`}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
                      {year.status !== "active" && onSelectViewingYear && (
                        isPastViewing ? (
                          <button
                            type="button"
                            onClick={() => onResetViewingYear && onResetViewingYear()}
                            className="flex-1 min-w-[140px] py-2.5 px-3 bg-amber-500 hover:bg-amber-600 text-white font-black rounded-xl text-[10px] tracking-wide flex items-center justify-center gap-1.5 transition-all active:scale-95 shadow-md shadow-amber-500/20 font-noto cursor-pointer"
                          >
                            <RefreshCw size={13} />
                            <span>{lang === "bn" ? "বর্তমান বর্ষে ফিরুন" : "Return to Active"}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectViewingYear(year)}
                            className={`flex-1 min-w-[140px] py-2.5 px-3 font-black rounded-xl text-[10px] tracking-wide flex items-center justify-center gap-1.5 transition-all active:scale-95 border font-noto cursor-pointer ${
                              isDark
                                ? "bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40"
                                : "bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300"
                            }`}
                            title={
                              lang === "bn"
                                ? "মূল সক্রিয় শিক্ষাবর্ষ পরিবর্তন না করে শুধু এই ব্রাউজার সেশনে পুরনো তথ্য দেখুন"
                                : "Temporarily inspect this archived year without changing the active year"
                            }
                          >
                            <Eye size={14} />
                            <span>{lang === "bn" ? "পুরনো বর্ষ দেখুন (অস্থায়ী)" : "View Archive (Temp)"}</span>
                          </button>
                        )
                      )}
                      {isSystemAdmin && year.status !== "active" && (
                        <button
                          onClick={() => {
                            if (!isPromotionActive) return;
                            handleSetActive(year.id);
                          }}
                          disabled={!isPromotionActive}
                          className={`flex-1 min-w-[130px] py-2.5 px-3 text-white font-black rounded-xl text-[10px] tracking-wide flex items-center justify-center gap-1.5 transition-all active:scale-95 font-noto ${!isPromotionActive ? "opacity-40 bg-slate-500 cursor-not-allowed" : "bg-emerald-600 hover:bg-emerald-700 shadow-md shadow-emerald-500/20 cursor-pointer"}`}
                          title={
                            lang === "bn"
                              ? "সতর্কতা: এটি পুরো প্রতিষ্ঠানের স্থায়ী সক্রিয় শিক্ষাবর্ষ পরিবর্তন করবে"
                              : "Warning: Permanently switches the active academic year for all users"
                          }
                        >
                          <Check size={14} />
                          <span>{lang === "bn" ? "সক্রিয় করুন (স্থায়ী)" : "Set Active (Perm)"}</span>
                        </button>
                      )}
                      {isSystemAdmin && year.status === "active" && (
                        <button
                          onClick={() => {
                            if (!isPromotionActive) return;
                            handleArchive(year.id);
                          }}
                          disabled={!isPromotionActive}
                          className={`flex-1 py-2.5 px-3 text-white font-black rounded-xl text-[10px] uppercase tracking-widest flex items-center justify-center gap-1.5 transition-all active:scale-95 ${!isPromotionActive ? "opacity-40 bg-slate-500 cursor-not-allowed" : "bg-amber-500 hover:bg-amber-600 shadow-md shadow-amber-500/20"}`}
                          title={lang === "bn" ? "আর্কাইভ করুন" : "Archive"}
                        >
                          <Archive size={14} />
                          <span>{lang === "bn" ? "আর্কাইভ করুন" : "Archive"}</span>
                        </button>
                      )}
                      {academicYears.length >= 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!isPromotionActive) return;
                            const otherYears = academicYears.filter((y) => y.id !== year.id);
                            const defaultSource =
                              currentYear && currentYear.id !== year.id
                                ? currentYear.id
                                : otherYears[0]?.id || "";
                            setCopyModalTargetYear(year);
                            setCopyModalSourceId(defaultSource);
                            setCopyModalCopyFees(true);
                            setCopyModalCopyExams(false);
                            setCopyModalError("");
                          }}
                          disabled={!isPromotionActive}
                          className={`py-2.5 px-3 font-black rounded-xl text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all border shrink-0 active:scale-95 ${
                            !isPromotionActive
                              ? "opacity-40 bg-slate-400 text-slate-200 border-slate-300 cursor-not-allowed"
                              : isActiveYear
                                ? "bg-white/15 hover:bg-white/25 text-white border-white/30 backdrop-blur-sm"
                                : isDark
                                  ? "bg-blue-950/30 text-blue-300 border-blue-800/60 hover:bg-blue-900/40"
                                  : "bg-blue-50 text-[#2563EB] border-blue-200 hover:bg-blue-100"
                          }`}
                          title={lang === "bn" ? "আগের বছর থেকে সেটআপ কপি করুন" : "Copy setup from another year"}
                        >
                          <Copy size={13} />
                          <span className="font-noto">{lang === "bn" ? "সেটআপ কপি" : "Copy Setup"}</span>
                        </button>
                      )}
                      {userRole === "super_admin" && (
                        <button
                          onClick={() => {
                            handleDeleteYear(year.id);
                          }}
                          className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all border shrink-0 cursor-pointer ${
                            isActiveYear
                              ? "bg-red-500/90 hover:bg-red-600 text-white border-red-400/50 shadow-sm"
                              : isDark
                                ? "bg-red-900/20 text-red-400 border-red-900/30 hover:bg-red-900/40"
                                : "bg-red-50 text-red-500 border-red-100 hover:bg-red-100"
                          }`}
                          title={lang === "bn" ? "ডিলিট করুন" : "Delete"}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === "promotion" && (
          <div className="space-y-8">
            <div
              className={`p-6 rounded-[2rem] border flex items-center justify-between text-white ${
                isDark
                  ? "bg-gradient-to-br from-emerald-700 to-green-800 border-emerald-500/70 shadow-lg shadow-emerald-950/40"
                  : "bg-gradient-to-br from-emerald-600 to-green-600 border-emerald-500 shadow-lg shadow-emerald-600/20"
              }`}
            >
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-white/20 text-white border border-white/25 backdrop-blur-sm rounded-2xl flex items-center justify-center shadow-sm">
                  <Calendar size={24} />
                </div>
                <div>
                  <h3 className="text-lg font-black text-white">
                    {lang === "bn"
                      ? "বর্তমান শিক্ষাবর্ষ"
                      : "Current Academic Year"}
                  </h3>
                  <p className="text-sm font-bold mt-1 text-emerald-100">
                    {currentYear
                      ? `${currentYear.year_name} (${currentYear.start_date} - ${currentYear.end_date})`
                      : lang === "bn"
                        ? "কোনো সক্রিয় শিক্ষাবর্ষ নেই"
                        : "No Active Year"}
                  </p>
                </div>
              </div>
              <div className="px-4 py-2 bg-white text-emerald-700 rounded-xl text-xs font-black uppercase tracking-widest shadow-xs">
                {lang === "bn" ? "সক্রিয়" : "Active"}
              </div>
            </div>

            {step === "status" && (
              isPromotionLockedByAdmin ? (
                <div
                  className={`p-6 md:p-8 rounded-[2.5rem] text-center space-y-4 border-2 ${
                    isDark
                      ? "bg-amber-950/25 border-amber-700/50 text-amber-200"
                      : "bg-amber-50 border-amber-300 text-amber-900"
                  }`}
                >
                  <div
                    className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto shadow-bubble ${
                      isDark
                        ? "bg-amber-900/40 text-amber-400"
                        : "bg-amber-100 text-amber-600"
                    }`}
                  >
                    <Lock size={30} />
                  </div>
                  <h3 className="text-lg sm:text-xl font-black font-noto">
                    {lang === "bn"
                      ? "প্রমোশন বর্তমানে লক করা আছে"
                      : "Promotion Is Currently Locked"}
                  </h3>
                  <p className="text-sm max-w-lg mx-auto font-bold font-noto leading-relaxed">
                    {lang === "bn"
                      ? "নিরাপত্তার স্বার্থে প্রমোশন অ্যাডমিন প্যানেল থেকে লক করা আছে। প্রমোশনের জন্য সাপোর্টে যোগাযোগ করুন।"
                      : "For safety, student promotion is locked from the Super Admin panel. Please contact support to perform promotion."}
                  </p>
                </div>
              ) : (
              <div
                className={`p-6 md:p-8 rounded-[2.5rem] text-center space-y-4 border ${
                  isDark
                    ? "bg-slate-800/50 border-slate-700"
                    : "bg-slate-50 border-slate-100"
                }`}
              >
                <div
                  className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto shadow-bubble ${
                    isDark
                      ? "bg-slate-800 text-blue-400"
                      : "bg-white text-[#2563EB]"
                  }`}
                >
                  <GraduationCap size={32} />
                </div>
                <h3
                  className={`text-xl font-black font-noto ${isDark ? "text-slate-200" : "text-slate-700"}`}
                >
                  {lang === "bn"
                    ? "শিক্ষার্থী প্রমোশন শুরু করতে প্রস্তুত?"
                    : "Ready to promote students?"}
                </h3>
                <p
                  className={`text-sm max-w-lg mx-auto font-noto ${isDark ? "text-slate-400" : "text-slate-500"}`}
                >
                  {lang === "bn"
                    ? "সম্পূর্ণ ক্লাস অনুযায়ী অথবা নির্দিষ্ট শিক্ষার্থী সিলেক্ট করে পরীক্ষার ফলাফল ও মেধাস্থান অনুযায়ী নতুন রোলসহ প্রমোশন দিতে পারবেন।"
                    : "Promote students class-wise or individually with exam/final-result evaluation and optional merit-based auto new roll assignment."}
                </p>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    disabled={!canRunPromotion}
                    onClick={() => {
                      if (!canRunPromotion) return;
                      setPromotionMode("class");
                      setPromotionFormError("");
                      setStep("config");
                    }}
                    className={`w-full sm:w-auto px-6 py-3.5 text-white font-black rounded-2xl shadow-premium transition-all flex items-center justify-center gap-2 text-xs font-noto ${
                      !canRunPromotion
                        ? "bg-slate-400 cursor-not-allowed opacity-50"
                        : "bg-[#2563EB] hover:scale-[1.02] active:scale-95 cursor-pointer"
                    }`}
                  >
                    <School size={16} />
                    <span>
                      {lang === "bn"
                        ? "ক্লাস অনুযায়ী প্রমোশন"
                        : "Class-Wise Promotion"}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={!canRunPromotion}
                    onClick={() => {
                      if (!canRunPromotion) return;
                      setPromotionMode("students");
                      setPromotionFormError("");
                      setStep("config");
                    }}
                    className={`w-full sm:w-auto px-6 py-3.5 font-black rounded-2xl border transition-all flex items-center justify-center gap-2 text-xs font-noto ${
                      !canRunPromotion
                        ? "opacity-50 cursor-not-allowed bg-slate-200 text-slate-400 border-slate-300"
                        : isDark
                          ? "bg-slate-900 border-blue-500/40 text-blue-300 hover:bg-slate-800 hover:scale-[1.02] active:scale-95 cursor-pointer"
                          : "bg-white border-blue-200 text-[#1E3A8A] hover:bg-blue-50 shadow-sm hover:scale-[1.02] active:scale-95 cursor-pointer"
                    }`}
                  >
                    <UserCheck size={16} className="text-[#2563EB]" />
                    <span>
                      {lang === "bn"
                        ? "নির্দিষ্ট শিক্ষার্থী প্রমোশন"
                        : "Selected Students Promotion"}
                    </span>
                  </button>
                </div>
              </div>
              )
            )}
          </div>
        )}

        {activeTab === "reports" && !selectedReportYear && (
          <div className="space-y-6">
            <div
              className={`p-8 rounded-[2.5rem] border text-center space-y-4 ${isDark ? "bg-slate-800/50 border-slate-700" : "bg-slate-50 border-slate-100"}`}
            >
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto shadow-bubble ${isDark ? "bg-slate-800 text-purple-400" : "bg-white text-purple-600"}`}
              >
                <BarChart3 size={32} />
              </div>
              <h3
                className={`text-xl font-black ${isDark ? "text-slate-300" : "text-slate-700"}`}
              >
                {lang === "bn"
                  ? "শিক্ষাবর্ষ ভিত্তিক রিপোর্ট"
                  : "Year-wise Reports"}
              </h3>
              <p
                className={`text-sm max-w-md mx-auto ${isDark ? "text-slate-500" : "text-slate-400"}`}
              >
                {lang === "bn"
                  ? "নির্দিষ্ট শিক্ষাবর্ষের আয়-ব্যয়, বকেয়া ফি এবং পরীক্ষার ফলাফল দেখতে শিক্ষাবর্ষ নির্বাচন করুন।"
                  : "Select an academic year to view its income, expenses, due fees, and exam results."}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl mx-auto mt-8">
                {academicYears.map((year) => {
                  const isActiveYear = year.status === "active";
                  return (
                    <button
                      key={year.id}
                      onClick={() => {
                        setViewConfirmYear(year);
                      }}
                      className={`p-6 rounded-3xl border text-left group transition-all active:scale-95 ${
                        isActiveYear
                          ? (isDark
                              ? "bg-gradient-to-br from-emerald-700 to-green-800 border-emerald-500/70 text-white shadow-md shadow-emerald-950/40 hover:border-emerald-400"
                              : "bg-gradient-to-br from-emerald-600 to-green-600 border-emerald-500 text-white shadow-md shadow-emerald-600/20 hover:from-emerald-600 hover:to-green-700")
                          : (isDark
                              ? "bg-slate-900 border-slate-800 hover:border-purple-500/30"
                              : "bg-white border-slate-200 hover:border-purple-200")
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span
                          className={`text-lg font-black ${
                            isActiveYear
                              ? "text-white"
                              : (isDark ? "text-white" : "text-[#1E3A8A]")
                          }`}
                        >
                          {year.year_name}
                        </span>
                        <ChevronRight
                          size={18}
                          className={`${isActiveYear ? "text-white" : "text-slate-300"} group-hover:translate-x-1 transition-transform`}
                        />
                      </div>
                      <p className={`text-[10px] font-bold uppercase tracking-widest ${
                        isActiveYear
                          ? "text-emerald-100"
                          : "text-slate-400"
                      }`}>
                        {year.start_date} - {year.end_date}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {activeTab === "reports" && selectedReportYear && (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* Header / Nav */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button 
                onClick={() => setSelectedReportYear(null)}
                className={`flex items-center gap-2 text-xs font-black uppercase tracking-widest ${isDark ? "text-slate-400 hover:text-white" : "text-slate-500 hover:text-slate-800"}`}
              >
                <ArrowRight size={16} className="rotate-180" />
                {lang === "bn" ? "অন্যান্য শিক্ষাবর্ষে ফিরুন" : "Back to Years List"}
              </button>
              <h3 className={`text-lg font-black ${isDark ? "text-white" : "text-[#1E3A8A]"}`}>
                {selectedReportYear.year_name} {lang === "bn" ? "শিক্ষাবর্ষের ফুল রিপোর্ট (Read-Only)" : "Academic Year Report"}
              </h3>
            </div>

            {/* Read-Only Status Banner */}
            <div className="p-5 rounded-2xl bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-purple-600 text-white flex items-center justify-center shrink-0">
                  <BarChart3 size={20} />
                </div>
                <div>
                  <h4 className="font-black text-sm font-noto text-purple-900 dark:text-purple-200">
                    {selectedReportYear.year_name} {lang === 'bn' ? 'শিক্ষাবর্ষ দেখছেন (Read-Only Mode)' : 'Viewing Historical Academic Year'}
                  </h4>
                  <p className="text-xs font-bold text-purple-600 dark:text-purple-400 mt-0.5 font-noto">
                    {lang === 'bn' ? 'এই শিক্ষাবর্ষের সকল ডাটা সংরক্ষিত ও রিড-অনলি মোডে আছে। নতুন কিছু যোগ/এডিট করা যাবে না।' : 'All historical records are strictly read-only.'}
                  </p>
                </div>
              </div>
              {onResetViewingYear && (
                <button
                  onClick={() => {
                    onResetViewingYear();
                    setSelectedReportYear(null);
                  }}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-black rounded-xl transition-all active:scale-95 shrink-0 flex items-center gap-1.5 font-noto shadow-sm"
                >
                  <RefreshCw size={14} />
                  <span>{lang === 'bn' ? 'বর্তমান শিক্ষাবর্ষে ফিরুন' : 'Return to Current Year'}</span>
                </button>
              )}
            </div>

            {fetchingReport ? (
              <div className="flex flex-col items-center justify-center py-20 gap-4">
                <Loader2 size={40} className="text-purple-500 animate-spin" />
                <p className="text-slate-400 font-bold text-xs uppercase tracking-widest animate-pulse">
                  {lang === "bn" ? "ডাটা লোড হচ্ছে..." : "Fetching Data..."}
                </p>
              </div>
            ) : reportData ? (
              <div className="space-y-6">
                {/* Metric Summary Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {/* Student Count */}
                  <div className={`p-6 rounded-3xl border ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"} shadow-sm`}>
                    <div className="flex items-center gap-4 mb-2">
                      <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center">
                        <GraduationCap size={24} />
                      </div>
                      <div>
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                          {lang === "bn" ? "মোট শিক্ষার্থী" : "Total Students"}
                        </p>
                        <h4 className={`text-2xl font-black ${isDark ? "text-white" : "text-slate-900"}`}>{reportData.studentCount}</h4>
                      </div>
                    </div>
                  </div>

                  {/* Income */}
                  <div className={`p-6 rounded-3xl border ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"} shadow-sm`}>
                    <div className="flex items-center gap-4 mb-2">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                        <TrendingUp size={24} />
                      </div>
                      <div>
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                          {lang === "bn" ? "মোট আয়" : "Total Income"}
                        </p>
                        <h4 className={`text-2xl font-black ${isDark ? "text-white" : "text-slate-900"}`}>৳{reportData.income.toLocaleString()}</h4>
                      </div>
                    </div>
                  </div>

                  {/* Expense */}
                  <div className={`p-6 rounded-3xl border ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"} shadow-sm`}>
                    <div className="flex items-center gap-4 mb-2">
                      <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center">
                        <TrendingUp size={24} className="rotate-180" />
                      </div>
                      <div>
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                          {lang === "bn" ? "মোট ব্যয়" : "Total Expense"}
                        </p>
                        <h4 className={`text-2xl font-black ${isDark ? "text-white" : "text-slate-900"}`}>৳{reportData.expense.toLocaleString()}</h4>
                      </div>
                    </div>
                  </div>

                  {/* Fees Paid */}
                  <div className={`p-6 rounded-3xl border ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"} shadow-sm`}>
                    <div className="flex items-center gap-4 mb-2">
                      <div className="w-12 h-12 rounded-2xl bg-purple-50 text-purple-600 flex items-center justify-center">
                        <CheckCircle2 size={24} />
                      </div>
                      <div>
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                          {lang === "bn" ? "সংগৃহীত ফি" : "Fees Collected"}
                        </p>
                        <h4 className={`text-2xl font-black ${isDark ? "text-white" : "text-slate-900"}`}>৳{reportData.totalPaid.toLocaleString()}</h4>
                      </div>
                    </div>
                  </div>

                  {/* Fees Due */}
                  <div className={`p-6 rounded-3xl border ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"} shadow-sm`}>
                    <div className="flex items-center gap-4 mb-2">
                      <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center">
                        <AlertTriangle size={24} />
                      </div>
                      <div>
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                          {lang === "bn" ? "মোট বকেয়া" : "Total Due"}
                        </p>
                        <h4 className={`text-2xl font-black ${isDark ? "text-white" : "text-slate-900"}`}>৳{reportData.totalDue.toLocaleString()}</h4>
                      </div>
                    </div>
                  </div>

                  {/* Net Balance */}
                  <div className={`p-6 rounded-3xl border ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"} shadow-sm`}>
                    <div className="flex items-center gap-4 mb-2">
                      <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center">
                        <List size={24} />
                      </div>
                      <div>
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                          {lang === "bn" ? "নীট ব্যালেন্স" : "Net Balance"}
                        </p>
                        <h4 className={`text-2xl font-black ${isDark ? "text-white" : "text-slate-900"}`}>৳{(reportData.income - reportData.expense).toLocaleString()}</h4>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Enrolled Students Table */}
                {reportData.students && reportData.students.length > 0 && (
                  <div className={`p-6 rounded-[2rem] border ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"} shadow-sm`}>
                    <h4 className={`text-base font-black font-noto mb-4 ${isDark ? "text-white" : "text-[#1E3A8A]"}`}>
                      {lang === "bn" ? `${selectedReportYear.year_name} শিক্ষাবর্ষের এনরোল্ড শিক্ষার্থী (তখনকার ক্লাস ও রোল)` : `Enrolled Students in ${selectedReportYear.year_name}`}
                    </h4>
                    <div className="overflow-x-auto scrollbar-thin [touch-action:pan-x_pan-y] overscroll-y-auto">
                      <table className="w-full text-left text-xs font-bold">
                        <thead>
                          <tr className={`border-b ${isDark ? "border-slate-800 text-slate-400" : "border-slate-100 text-slate-500"}`}>
                            <th className="py-3 px-4">{lang === "bn" ? "রোল" : "Roll"}</th>
                            <th className="py-3 px-4">{lang === "bn" ? "শিক্ষার্থীর নাম" : "Student Name"}</th>
                            <th className="py-3 px-4">{lang === "bn" ? "তখনকার ক্লাস" : "Class"}</th>
                            <th className="py-3 px-4">{lang === "bn" ? "অভিভাবকের মোবাইল" : "Guardian Phone"}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/50">
                          {reportData.students.map((st: any) => (
                            <tr key={st.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                              <td className="py-3 px-4 font-black text-purple-600 dark:text-purple-400">{st.roll || "—"}</td>
                              <td className="py-3 px-4 font-black">{st.student_name}</td>
                              <td className="py-3 px-4">{st.classes?.class_name || "—"}</td>
                              <td className="py-3 px-4 text-slate-500">{st.guardian_phone || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-20 text-slate-400 font-bold">No data found for this year.</div>
            )}
          </div>
        )}

        {step === "config" && (
          <div className="space-y-8">
            <div className="space-y-3">
              {availableTargetYears.length === 0 ? (
                <div
                  className={`p-5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    isDark
                      ? "bg-amber-950/20 border-amber-900/40 text-amber-300"
                      : "bg-amber-50 border-amber-200 text-amber-800"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="shrink-0 mt-0.5" size={20} />
                    <div className="space-y-1">
                      <h4 className="font-black text-xs uppercase tracking-widest">
                        {lang === "bn"
                          ? "কোনো টার্গেট শিক্ষাবর্ষ পাওয়া যায়নি"
                          : "No Target Academic Year Found"}
                      </h4>
                      <p className="text-xs font-semibold leading-relaxed font-noto">
                        {isSystemAdmin
                          ? lang === "bn"
                            ? "প্রমোশন শুরু করার আগে অনুগ্রহ করে শিক্ষাবর্ষ তালিকা থেকে নতুন শিক্ষাবর্ষ তৈরি করুন।"
                            : "Please create a new target academic year in the Academic Years tab before running promotion."
                          : lang === "bn"
                            ? "প্রমোশনের জন্য পরবর্তী শিক্ষাবর্ষ এখনো যুক্ত করা হয়নি। অনুগ্রহ করে সাপোর্ট টিমের সাথে যোগাযোগ করুন—নতুন শিক্ষাবর্ষ যুক্ত করে দিলেই আপনি প্রমোশন সম্পন্ন করতে পারবেন।"
                            : "The next academic year for promotion has not been added yet. Please contact the support team—once they add the new academic year, you will be able to complete promotion."}
                      </p>
                    </div>
                  </div>
                  {isSystemAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setStep("status");
                        setActiveTab("years");
                      }}
                      className="px-4 py-2.5 bg-[#2563EB] text-white font-black rounded-xl text-xs shrink-0 flex items-center justify-center gap-1.5 shadow-sm hover:bg-blue-700 transition-colors"
                    >
                      <Plus size={14} />
                      {lang === "bn" ? "নতুন শিক্ষাবর্ষ যোগ করুন" : "Add New Academic Year"}
                    </button>
                  )}
                </div>
              ) : availableTargetYears.length === 1 && selectedTargetYear ? (
                <div
                  className={`p-4 md:p-5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isDark
                      ? "bg-blue-950/20 border-blue-900/40"
                      : "bg-blue-50/70 border-blue-100"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shrink-0 shadow-sm">
                      <Calendar size={18} />
                    </div>
                    <div>
                      <div
                        className={`text-[10px] font-black uppercase tracking-widest ${
                          isDark ? "text-slate-400" : "text-slate-500"
                        }`}
                      >
                        {lang === "bn" ? "টার্গেট শিক্ষাবর্ষ" : "Target Academic Year"}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5">
                        <span
                          className={`text-base font-black ${
                            isDark ? "text-blue-300" : "text-[#1E3A8A]"
                          }`}
                        >
                          {selectedTargetYear.year_name}
                        </span>
                        <span
                          className={`text-xs font-bold ${
                            isDark ? "text-slate-400" : "text-slate-500"
                          }`}
                        >
                          ({selectedTargetYear.start_date} → {selectedTargetYear.end_date})
                        </span>
                      </div>
                      {(selectedTargetYear.hijri_start_date ||
                        selectedTargetYear.hijri_end_date) && (
                        <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                          {selectedTargetYear.hijri_start_date || "—"} →{" "}
                          {selectedTargetYear.hijri_end_date || "—"}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest bg-blue-100 text-[#2563EB] dark:bg-blue-900/40 dark:text-blue-300 self-start sm:self-center">
                    {lang === "bn" ? "স্বয়ংক্রিয়ভাবে নির্বাচিত" : "Auto-Selected"}
                  </span>
                </div>
              ) : (
                <div
                  className={`p-4 md:p-5 rounded-2xl border flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                    isDark
                      ? "bg-blue-950/20 border-blue-900/40"
                      : "bg-blue-50/70 border-blue-100"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shrink-0 shadow-sm">
                      <Calendar size={18} />
                    </div>
                    <div>
                      <label
                        htmlFor="target-academic-year-select"
                        className={`block text-[10px] font-black uppercase tracking-widest ${
                          isDark ? "text-slate-400" : "text-slate-500"
                        }`}
                      >
                        {lang === "bn" ? "টার্গেট শিক্ষাবর্ষ" : "Target Academic Year"}
                      </label>
                      {selectedTargetYear && (
                        <div
                          className={`text-xs font-bold mt-0.5 ${
                            isDark ? "text-blue-300" : "text-[#1E3A8A]"
                          }`}
                        >
                          {selectedTargetYear.year_name} ({selectedTargetYear.start_date} →{" "}
                          {selectedTargetYear.end_date})
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="w-full md:w-72">
                    <select
                      id="target-academic-year-select"
                      value={targetYearId}
                      onChange={(e) => setTargetYearId(e.target.value)}
                      className={`w-full h-11 border rounded-xl px-3 text-xs font-black outline-none ${
                        isDark
                          ? "bg-slate-900 border-slate-700 text-slate-200"
                          : "bg-white border-blue-200 text-[#1E3A8A]"
                      }`}
                    >
                      {availableTargetYears.map((y) => (
                        <option key={y.id} value={y.id}>
                          {y.year_name} ({y.start_date} → {y.end_date})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Promotion Mode Switcher */}
            <div
              className={`p-1.5 rounded-2xl border grid grid-cols-2 gap-1.5 ${
                isDark
                  ? "bg-slate-900 border-slate-800"
                  : "bg-slate-100/90 border-slate-200/80"
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setPromotionMode("class");
                  setPromotionFormError("");
                }}
                className={`py-3 px-3 sm:px-4 rounded-xl text-xs font-black font-noto transition-all flex items-center justify-center gap-2 ${
                  promotionMode === "class"
                    ? isDark
                      ? "bg-[#2563EB] text-white shadow-md"
                      : "bg-white text-[#1E3A8A] shadow-sm border border-blue-100"
                    : isDark
                      ? "text-slate-400 hover:text-slate-200"
                      : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <School size={15} className={promotionMode === "class" ? "text-[#2563EB] dark:text-white" : ""} />
                <span>
                  {lang === "bn"
                    ? "ক্লাস অনুযায়ী প্রমোশন"
                    : "Class-Wise Promotion"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPromotionMode("students");
                  setPromotionFormError("");
                }}
                className={`py-3 px-3 sm:px-4 rounded-xl text-xs font-black font-noto transition-all flex items-center justify-center gap-2 ${
                  promotionMode === "students"
                    ? isDark
                      ? "bg-[#2563EB] text-white shadow-md"
                      : "bg-white text-[#1E3A8A] shadow-sm border border-blue-100"
                    : isDark
                      ? "text-slate-400 hover:text-slate-200"
                      : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <UserCheck size={15} className={promotionMode === "students" ? "text-[#2563EB] dark:text-white" : ""} />
                <span>
                  {lang === "bn"
                    ? "নির্দিষ্ট শিক্ষার্থী প্রমোশন"
                    : "Select Specific Students"}
                </span>
                {selectedStudentIds.size > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[#2563EB] text-white">
                    {toLocaleNum(selectedStudentIds.size, lang)}
                  </span>
                )}
              </button>
            </div>

            {/* Roll Number Assignment Mode Toggle */}
            <div
              className={`p-4 sm:p-5 rounded-2xl border space-y-3 ${
                isDark
                  ? "bg-slate-900/70 border-slate-800"
                  : "bg-gradient-to-br from-indigo-50/60 via-white to-blue-50/50 border-indigo-100"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                    <Hash size={15} />
                  </div>
                  <div>
                    <h4 className={`text-xs font-black font-noto ${isDark ? "text-slate-100" : "text-slate-800"}`}>
                      {lang === "bn"
                        ? "নতুন ক্লাসে রোল নম্বর নির্ধারণ পদ্ধতি"
                        : "New Class Roll Number Assignment"}
                    </h4>
                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 font-noto">
                      {lang === "bn"
                        ? "প্রিভিউ ধাপে প্রয়োজনে যেকোনো শিক্ষার্থীর রোল হাতে এডিট করতে পারবেন"
                        : "You can still manually edit any student's roll number in the preview step"}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    userOverrodeRollModeToKeepOldRef.current = true;
                    setRollMode("keep_old");
                  }}
                  className={`p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    rollMode === "keep_old"
                      ? isDark
                        ? "bg-blue-950/40 border-blue-500 text-white shadow-sm"
                        : "bg-white border-[#2563EB] text-[#1E3A8A] shadow-sm"
                      : isDark
                        ? "bg-slate-900/50 border-slate-800 text-slate-400 hover:border-slate-700"
                        : "bg-white/70 border-slate-200 text-slate-600 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black font-noto">
                      {lang === "bn" ? "পুরনো রোল রাখুন" : "Keep Existing Roll Numbers"}
                    </span>
                    <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${rollMode === "keep_old" ? "border-[#2563EB]" : "border-slate-300"}`}>
                      {rollMode === "keep_old" && <span className="w-2 h-2 rounded-full bg-[#2563EB]" />}
                    </span>
                  </div>
                  <p className="text-[10px] font-semibold text-slate-400 mt-1 font-noto">
                    {lang === "bn"
                      ? "শিক্ষার্থীরা তাদের বর্তমান রোল নম্বর নিয়েই পরবর্তী ক্লাসে যাবে"
                      : "Students carry their current roll numbers into the next class"}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    userOverrodeRollModeToKeepOldRef.current = false;
                    setRollMode("merit_rank");
                  }}
                  className={`p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    rollMode === "merit_rank"
                      ? isDark
                        ? "bg-emerald-950/35 border-emerald-500 text-white shadow-sm"
                        : "bg-emerald-50/60 border-emerald-500 text-emerald-950 shadow-sm"
                      : isDark
                        ? "bg-slate-900/50 border-slate-800 text-slate-400 hover:border-slate-700"
                        : "bg-white/70 border-slate-200 text-slate-600 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black font-noto flex items-center gap-1.5">
                      <Award size={14} className="text-emerald-500 shrink-0" />
                      <span>
                        {lang === "bn"
                          ? "মেধাস্থান অনুযায়ী নতুন রোল দিন (১, ২, ৩...)"
                          : "Auto-Assign New Roll by Merit (1, 2, 3...)"}
                      </span>
                    </span>
                    <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${rollMode === "merit_rank" ? "border-emerald-500" : "border-slate-300"}`}>
                      {rollMode === "merit_rank" && <span className="w-2 h-2 rounded-full bg-emerald-500" />}
                    </span>
                  </div>
                  <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-1 font-noto">
                    {lang === "bn"
                      ? "সর্বোচ্চ GPA ও মোট নম্বরের ভিত্তিতে ১ম, ২য়, ৩য় মেধাক্রম অনুযায়ী অটো রোল সেট হবে"
                      : "Sorts promoted students by highest GPA & total marks to assign sequential rolls"}
                  </p>
                </button>
              </div>
            </div>

            {promotionFormError && (
              <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 text-xs font-bold flex items-center gap-2 font-noto">
                <AlertTriangle size={16} className="shrink-0" />
                <span>{promotionFormError}</span>
              </div>
            )}

            {promotionMode === "class" ? (
              <div className="space-y-4">
                <h3
                  className={`text-sm font-black uppercase tracking-widest border-b pb-2 ${isDark ? "text-slate-500 border-slate-800" : "text-slate-400 border-slate-100"}`}
                >
                  {lang === "bn" ? "প্রমোশন নিয়মাবলী (ক্লাস অনুযায়ী)" : "Promotion Rules (Class-Wise)"}
                </h3>

                {classes.map((cls) => (
                  <div
                    key={cls.id}
                    className={`p-4 rounded-2xl border flex flex-col md:flex-row md:items-center gap-4 ${
                      isDark
                        ? "bg-slate-800/50 border-slate-700"
                        : "bg-slate-50 border-slate-100"
                    }`}
                  >
                    <div className="w-full md:w-1/4">
                      <div className="flex items-center gap-2">
                        <School size={16} className="text-slate-400" />
                        <span
                          className={`font-black ${isDark ? "text-slate-300" : "text-slate-700"}`}
                        >
                          {cls.class_name}
                        </span>
                      </div>
                    </div>

                    <div className="hidden md:block">
                      <ArrowRight size={16} className="text-slate-300" />
                    </div>

                    <div className="w-full md:w-1/4">
                      <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block md:hidden">
                        {lang === "bn" ? "পরবর্তী ক্লাস" : "Next Class"}
                      </label>
                      <select
                        className={`w-full h-10 border rounded-lg px-3 text-xs font-bold outline-none ${
                          isDark
                            ? "bg-slate-900 border-slate-700 text-slate-300"
                            : "bg-white border-slate-200 text-slate-700"
                        }`}
                        value={promotionMap[cls.id]?.nextClassId || ""}
                        onChange={(e) =>
                          setPromotionMap({
                            ...promotionMap,
                            [cls.id]: {
                              ...promotionMap[cls.id],
                              nextClassId: e.target.value,
                            },
                          })
                        }
                      >
                        <option value="graduated">
                          {lang === "bn"
                            ? "গ্র্যাজুয়েট (বিদায়)"
                            : "Graduate (Leave)"}
                        </option>
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.class_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="w-full md:w-1/3">
                      <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block">
                        {lang === "bn" ? "প্রমোশন ভিত্তি (পরীক্ষা / ফাইনাল রেজাল্ট)" : "Promotion Criteria (Exam / Final Result)"}
                      </label>
                      <select
                        className={`w-full h-10 border rounded-lg px-3 text-xs font-bold font-noto outline-none ${
                          isDark
                            ? "bg-slate-900 border-slate-700 text-slate-200"
                            : "bg-white border-slate-200 text-slate-700"
                        }`}
                        value={promotionMap[cls.id]?.examId || ""}
                        onChange={(e) => {
                          const nextExamId = e.target.value;
                          if (nextExamId && !userOverrodeRollModeToKeepOldRef.current) {
                            setRollMode("merit_rank");
                          }
                          setPromotionMap({
                            ...promotionMap,
                            [cls.id]: {
                              ...promotionMap[cls.id],
                              examId: nextExamId,
                            },
                          });
                        }}
                      >
                        <option value="">
                          {lang === "bn"
                            ? "সরাসরি প্রমোশন (পরীক্ষা ছাড়া)"
                            : "Direct Promotion (Without Exam)"}
                        </option>
                        {getCriteriaOptionsForClass(cls.id).map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="w-full md:w-1/6">
                      <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block">
                        {lang === "bn" ? "পাস মার্ক % (ঐচ্ছিক)" : "Pass Mark % (Optional)"}
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          className={`w-full h-10 border rounded-lg px-3 text-xs font-bold outline-none ${
                            isDark
                              ? "bg-slate-900 border-slate-700 text-slate-300"
                              : "bg-white border-slate-200 text-slate-700"
                          }`}
                          placeholder="Pass %"
                          value={promotionMap[cls.id]?.passMark ?? ""}
                          onChange={(e) =>
                            setPromotionMap({
                              ...promotionMap,
                              [cls.id]: {
                                ...promotionMap[cls.id],
                                passMark: e.target.value === "" ? 0 : parseFloat(e.target.value),
                              },
                            })
                          }
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">
                          %
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 border-slate-100 dark:border-slate-800">
                  <h3
                    className={`text-sm font-black uppercase tracking-widest ${isDark ? "text-slate-400" : "text-slate-500"}`}
                  >
                    {lang === "bn"
                      ? "নির্দিষ্ট শিক্ষার্থী নির্বাচন করুন"
                      : "Select Specific Students"}
                  </h3>
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <span
                      className={`px-2.5 py-1 rounded-lg font-noto ${
                        isDark
                          ? "bg-slate-800 text-slate-300"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {lang === "bn"
                        ? `মোট যোগ্য: ${toLocaleNum(eligiblePromoStudents.length, "bn")} জন`
                        : `Eligible: ${eligiblePromoStudents.length}`}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-black font-noto">
                      {lang === "bn"
                        ? `নির্বাচিত: ${toLocaleNum(selectedStudentIds.size, "bn")} জন`
                        : `Selected: ${selectedStudentIds.size}`}
                    </span>
                  </div>
                </div>

                {/* Filter & Search Bar */}
                <div
                  className={`p-4 rounded-2xl border space-y-3 ${
                    isDark
                      ? "bg-slate-800/50 border-slate-700"
                      : "bg-slate-50 border-slate-200/70"
                  }`}
                >
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-4">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">
                        {lang === "bn" ? "ক্লাস ফিল্টার" : "Filter by Class"}
                      </label>
                      <div className="relative">
                        <Filter
                          size={14}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                        />
                        <select
                          value={studentClassFilter}
                          onChange={(e) => setStudentClassFilter(e.target.value)}
                          className={`w-full h-10 pl-8 pr-3 border rounded-xl text-xs font-bold outline-none ${
                            isDark
                              ? "bg-slate-900 border-slate-700 text-slate-200"
                              : "bg-white border-slate-200 text-slate-700"
                          }`}
                        >
                          <option value="all">
                            {lang === "bn"
                              ? `সকল ক্লাস (${toLocaleNum(eligiblePromoStudents.length, "bn")})`
                              : `All Classes (${eligiblePromoStudents.length})`}
                          </option>
                          {classes.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.class_name} ({toLocaleNum(eligibleCountByClass[c.id] || 0, lang)})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="md:col-span-5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">
                        {lang === "bn" ? "শিক্ষার্থী খুঁজুন" : "Search Student"}
                      </label>
                      <div className="relative">
                        <Search
                          size={14}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                        />
                        <input
                          type="text"
                          value={studentSearchQuery}
                          onChange={(e) => setStudentSearchQuery(e.target.value)}
                          placeholder={
                            lang === "bn"
                              ? "নাম, রোল বা মোবাইল নম্বর দিয়ে খুঁজুন..."
                              : "Search by name, roll, or phone..."
                          }
                          className={`w-full h-10 pl-9 pr-8 border rounded-xl text-xs font-bold outline-none ${
                            isDark
                              ? "bg-slate-900 border-slate-700 text-slate-200 placeholder:text-slate-500"
                              : "bg-white border-slate-200 text-slate-700 placeholder:text-slate-400"
                          }`}
                        />
                        {studentSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setStudentSearchQuery("")}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            <X size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="md:col-span-3 flex items-end gap-2">
                      <button
                        type="button"
                        onClick={toggleSelectAllFiltered}
                        disabled={filteredPromoStudents.length === 0}
                        className={`flex-1 h-10 px-3 rounded-xl text-xs font-black font-noto border flex items-center justify-center gap-1.5 transition-all active:scale-95 disabled:opacity-40 ${
                          allFilteredSelected
                            ? "bg-[#2563EB] text-white border-[#2563EB]"
                            : isDark
                              ? "bg-slate-900 border-slate-700 text-slate-200 hover:border-blue-500/50"
                              : "bg-white border-slate-200 text-[#1E3A8A] hover:border-blue-300"
                        }`}
                      >
                        {allFilteredSelected ? (
                          <CheckSquare size={14} />
                        ) : (
                          <Square size={14} />
                        )}
                        <span>
                          {allFilteredSelected
                            ? lang === "bn"
                              ? "সব বাদ দিন"
                              : "Deselect All"
                            : lang === "bn"
                              ? "সব সিলেক্ট"
                              : "Select All"}
                        </span>
                      </button>
                      {selectedStudentIds.size > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedStudentIds(new Set())}
                          className={`h-10 px-3 rounded-xl text-xs font-black font-noto border transition-all ${
                            isDark
                              ? "bg-red-950/30 border-red-900/50 text-red-400 hover:bg-red-900/40"
                              : "bg-red-50 border-red-200 text-red-600 hover:bg-red-100"
                          }`}
                          title={lang === "bn" ? "সকল সিলেকশন মুছুন" : "Clear selection"}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Bulk Next Class Assignment Bar for Selected Students */}
                  {selectedStudentIds.size > 0 && (
                    <div
                      className={`pt-3 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        isDark ? "border-slate-700" : "border-slate-200/80"
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-black font-noto text-[#2563EB] dark:text-blue-400">
                        <Users size={15} />
                        <span>
                          {lang === "bn"
                            ? `নির্বাচিত ${toLocaleNum(selectedStudentIds.size, "bn")} জনের পরবর্তী ক্লাস একসাথে সেট করুন:`
                            : `Set Next Class for ${selectedStudentIds.size} selected:`}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={bulkTargetClassId}
                          onChange={(e) => setBulkTargetClassId(e.target.value)}
                          className={`h-9 border rounded-xl px-3 text-xs font-bold outline-none ${
                            isDark
                              ? "bg-slate-900 border-slate-700 text-slate-200"
                              : "bg-white border-blue-200 text-[#1E3A8A]"
                          }`}
                        >
                          <option value="__auto__">
                            {lang === "bn"
                              ? "স্বয়ংক্রিয় পরবর্তী ক্লাস"
                              : "Auto Next Class"}
                          </option>
                          <option value="graduated">
                            {lang === "bn"
                              ? "গ্র্যাজুয়েট (বিদায়)"
                              : "Graduate (Leave)"}
                          </option>
                          {classes.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.class_name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={handleApplyBulkTargetClass}
                          className="h-9 px-3.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black font-noto transition-all active:scale-95 shrink-0"
                        >
                          {lang === "bn" ? "প্রয়োগ করুন" : "Apply"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Student Selection List */}
                <div
                  className={`rounded-2xl border overflow-hidden ${
                    isDark
                      ? "bg-slate-900 border-slate-800"
                      : "bg-white border-slate-200/80"
                  }`}
                >
                  {loadingPromoStudents ? (
                    <div className="py-14 flex flex-col items-center justify-center gap-3">
                      <Loader2 size={28} className="animate-spin text-[#2563EB]" />
                      <p className="text-xs font-bold text-slate-400 font-noto">
                        {lang === "bn"
                          ? "শিক্ষার্থী তালিকা লোড হচ্ছে..."
                          : "Loading students..."}
                      </p>
                    </div>
                  ) : filteredPromoStudents.length === 0 ? (
                    <div className="py-12 px-4 text-center space-y-2">
                      <Users size={32} className="mx-auto text-slate-300 dark:text-slate-600" />
                      <p className="text-sm font-black text-slate-500 dark:text-slate-400 font-noto">
                        {eligiblePromoStudents.length === 0
                          ? lang === "bn"
                            ? "এই টার্গেট শিক্ষাবর্ষে প্রমোশন দেওয়ার মতো আর কোনো শিক্ষার্থী বাকি নেই।"
                            : "No eligible students remaining for this target academic year."
                          : lang === "bn"
                            ? "এই ফিল্টার বা সার্চে কোনো শিক্ষার্থী পাওয়া যায়নি।"
                            : "No students matched your filter or search."}
                      </p>
                    </div>
                  ) : (
                    <div className="max-h-[55dvh] sm:max-h-[420px] overflow-y-auto overscroll-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredPromoStudents.map((student) => {
                        const isAlreadyPromoted = alreadyPromotedStudentIds.has(String(student.id));
                        const isSelected = !isAlreadyPromoted && selectedStudentIds.has(student.id);
                        const currentClassName =
                          classNameMap.get(student.class_id) ||
                          (lang === "bn" ? "অনির্ধারিত" : "Unassigned");
                        const assignedNextId =
                          studentNextClassMap[student.id] ||
                          getDefaultNextClassId(student.class_id);
                        const studentYearName = student.academic_year_id
                          ? yearNameMap.get(student.academic_year_id)
                          : null;

                        return (
                          <div
                            key={student.id}
                            className={`p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                              isAlreadyPromoted
                                ? isDark
                                  ? "bg-slate-900/40 opacity-60"
                                  : "bg-slate-100/70 opacity-70"
                                : isSelected
                                  ? isDark
                                    ? "bg-blue-950/30"
                                    : "bg-blue-50/70"
                                  : isDark
                                    ? "hover:bg-slate-800/40"
                                    : "hover:bg-slate-50/70"
                            }`}
                          >
                            <div
                              onClick={() => {
                                if (!isAlreadyPromoted) toggleSelectStudent(student);
                              }}
                              className={`flex items-center gap-3 flex-1 min-w-0 ${
                                isAlreadyPromoted ? "cursor-not-allowed" : "cursor-pointer"
                              }`}
                            >
                              <div
                                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-all ${
                                  isAlreadyPromoted
                                    ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-600"
                                    : isSelected
                                      ? "bg-[#2563EB] border-[#2563EB] text-white"
                                      : isDark
                                        ? "border-slate-600 bg-slate-800"
                                        : "border-slate-300 bg-white"
                                }`}
                              >
                                {isAlreadyPromoted ? (
                                  <Lock size={11} />
                                ) : (
                                  isSelected && <Check size={13} strokeWidth={3} />
                                )}
                              </div>
                              <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center text-xs font-black shrink-0 ${
                                  isSelected
                                    ? "bg-[#2563EB] text-white"
                                    : isDark
                                      ? "bg-slate-800 text-slate-300"
                                      : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {student.roll !== null && student.roll !== undefined
                                  ? toLocaleNum(Number(student.roll) || 0, lang)
                                  : "—"}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`text-xs sm:text-sm font-black truncate font-noto ${
                                      isDark ? "text-slate-100" : "text-slate-800"
                                    }`}
                                  >
                                    {student.student_name}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold font-noto ${
                                      isDark
                                        ? "bg-slate-800 text-slate-300"
                                        : "bg-slate-100 text-slate-600"
                                    }`}
                                  >
                                    {currentClassName}
                                  </span>
                                  {isAlreadyPromoted && (
                                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-noto">
                                      ইতিমধ্যে প্রমোটকৃত
                                    </span>
                                  )}
                                  {studentYearName &&
                                    student.academic_year_id !== currentYear?.id && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                                        {studentYearName}
                                      </span>
                                    )}
                                </div>
                                {student.guardian_phone && (
                                  <div className="text-[11px] font-semibold text-slate-400 mt-0.5">
                                    {student.guardian_phone}
                                  </div>
                                )}
                              </div>
                            </div>

                            {isSelected && (
                              <div
                                className="flex items-center gap-2 pl-8 sm:pl-0 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <ArrowRight
                                  size={14}
                                  className="text-[#2563EB] shrink-0 hidden sm:block"
                                />
                                <select
                                  value={assignedNextId}
                                  onChange={(e) =>
                                    setStudentNextClassMap((prev) => ({
                                      ...prev,
                                      [student.id]: e.target.value,
                                    }))
                                  }
                                  className={`w-full sm:w-44 h-9 border rounded-xl px-2.5 text-xs font-bold outline-none ${
                                    isDark
                                      ? "bg-slate-900 border-blue-700/60 text-blue-300"
                                      : "bg-white border-blue-200 text-[#1E3A8A]"
                                  }`}
                                >
                                  <option value="graduated">
                                    {lang === "bn"
                                      ? "গ্র্যাজুয়েট (বিদায়)"
                                      : "Graduate (Leave)"}
                                  </option>
                                  {classes.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.class_name}
                                      {c.id === student.class_id
                                        ? lang === "bn"
                                          ? " (পুনরাবৃত্তি)"
                                          : " (Retain)"
                                        : ""}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Optional Exam / Final Result Criteria per Class for Specific Student Mode */}
                {(() => {
                  const relevantClassIds = Array.from(
                    new Set(
                      (selectedStudentIds.size > 0
                        ? eligiblePromoStudents.filter((s) => selectedStudentIds.has(s.id))
                        : studentClassFilter !== "all"
                          ? eligiblePromoStudents.filter((s) => s.class_id === studentClassFilter)
                          : []
                      )
                        .map((s) => s.class_id)
                        .filter(Boolean),
                    ),
                  );
                  const relevantClasses = classes.filter((c) =>
                    relevantClassIds.includes(c.id),
                  );
                  if (relevantClasses.length === 0) return null;
                  return (
                    <div
                      className={`p-4 rounded-2xl border space-y-3 ${
                        isDark
                          ? "bg-slate-800/50 border-slate-700"
                          : "bg-blue-50/40 border-blue-100"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Award size={15} className="text-[#2563EB]" />
                          <h4 className={`text-xs font-black font-noto ${isDark ? "text-slate-200" : "text-[#1E3A8A]"}`}>
                            {lang === "bn"
                              ? "পরীক্ষা / চূড়ান্ত ফলাফল ভিত্তিক মূল্যায়ন (ঐচ্ছিক)"
                              : "Exam / Final Result Criteria per Class (Optional)"}
                          </h4>
                        </div>
                        <span className="text-[10px] font-bold text-slate-400 font-noto">
                          {lang === "bn"
                            ? "ফেল করলে বর্তমান ক্লাসেই থাকবে"
                            : "Failed students default to retained"}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {relevantClasses.map((cls) => (
                          <div
                            key={cls.id}
                            className={`p-3 rounded-xl border flex flex-col gap-1.5 ${
                              isDark
                                ? "bg-slate-900/70 border-slate-700"
                                : "bg-white border-slate-200"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-black font-noto truncate">
                                {cls.class_name}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="text-[10px] font-bold text-slate-400">
                                  {lang === "bn" ? "পাস %" : "Pass %"}
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  className={`w-14 h-7 border rounded-lg px-2 text-[11px] font-bold outline-none ${
                                    isDark
                                      ? "bg-slate-800 border-slate-700 text-slate-200"
                                      : "bg-slate-50 border-slate-200 text-slate-700"
                                  }`}
                                  value={promotionMap[cls.id]?.passMark ?? 33}
                                  onChange={(e) =>
                                    setPromotionMap((prev) => ({
                                      ...prev,
                                      [cls.id]: {
                                        ...(prev[cls.id] || {
                                          nextClassId: getDefaultNextClassId(cls.id),
                                          examId: "",
                                          passMark: 33,
                                        }),
                                        passMark:
                                          e.target.value === ""
                                            ? 0
                                            : parseFloat(e.target.value),
                                      },
                                    }))
                                  }
                                />
                              </div>
                            </div>
                            <select
                              className={`w-full h-9 border rounded-lg px-2.5 text-xs font-bold font-noto outline-none ${
                                isDark
                                  ? "bg-slate-800 border-slate-700 text-slate-200"
                                  : "bg-slate-50 border-slate-200 text-slate-700"
                              }`}
                              value={promotionMap[cls.id]?.examId || ""}
                              onChange={(e) => {
                                const nextExamId = e.target.value;
                                if (nextExamId && !userOverrodeRollModeToKeepOldRef.current) {
                                  setRollMode("merit_rank");
                                }
                                setPromotionMap((prev) => ({
                                  ...prev,
                                  [cls.id]: {
                                    ...(prev[cls.id] || {
                                      nextClassId: getDefaultNextClassId(cls.id),
                                      examId: "",
                                      passMark: 33,
                                    }),
                                    examId: nextExamId,
                                  },
                                }));
                              }}
                            >
                              <option value="">
                                {lang === "bn"
                                  ? "সরাসরি প্রমোশন (পরীক্ষা ছাড়া)"
                                  : "Direct Promotion (Without Exam)"}
                              </option>
                              {getCriteriaOptionsForClass(cls.id).map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Target Year Activation Control for Partial/Specific Student Promotion */}
                {selectedTargetYear && (
                  <label
                    className={`flex items-start gap-3 p-4 rounded-2xl border cursor-pointer transition-colors ${
                      activateTargetYearOnSelected
                        ? isDark
                          ? "bg-emerald-950/25 border-emerald-700/60"
                          : "bg-emerald-50/70 border-emerald-200"
                        : isDark
                          ? "bg-slate-800/50 border-slate-700"
                          : "bg-slate-50 border-slate-200/80"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={activateTargetYearOnSelected}
                      onChange={(e) =>
                        setActivateTargetYearOnSelected(e.target.checked)
                      }
                      className="mt-1 w-4 h-4 rounded accent-[#2563EB]"
                    />
                    <div className="space-y-0.5">
                      <div className="text-xs font-black font-noto">
                        {lang === "bn"
                          ? `প্রমোশন শেষে টার্গেট শিক্ষাবর্ষ (${selectedTargetYear.year_name}) সক্রিয় (Active) করুন`
                          : `Activate target academic year (${selectedTargetYear.year_name}) after promotion`}
                      </div>
                      <p
                        className={`text-[11px] font-semibold font-noto leading-relaxed ${
                          isDark ? "text-slate-400" : "text-slate-500"
                        }`}
                      >
                        {lang === "bn"
                          ? "টিক না দিলে বর্তমান শিক্ষাবর্ষ সক্রিয় থাকবে, ফলে পরবর্তীতে ধাপে ধাপে অন্যান্য শিক্ষার্থীদেরও প্রমোশন দেওয়া যাবে।"
                          : "Leave unchecked to keep the current year active while promoting students in batches."}
                      </p>
                    </div>
                  </label>
                )}
              </div>
            )}

            {/* Optional Setup Carry-Over for Promotion Target Year */}
            {currentYear && selectedTargetYear && (
              <div
                className={`p-5 rounded-2xl border space-y-3 ${
                  isDark
                    ? "bg-slate-800/60 border-slate-700"
                    : "bg-blue-50/40 border-blue-100"
                }`}
              >
                <div className="flex items-center gap-2">
                  <Copy size={15} className="text-[#2563EB]" />
                  <h4
                    className={`text-xs font-black font-noto ${
                      isDark ? "text-slate-200" : "text-[#1E3A8A]"
                    }`}
                  >
                    {lang === "bn"
                      ? `আগের বছর (${currentYear.year_name}) থেকে সেটআপ কপি (ঐচ্ছিক)`
                      : `Copy Setup from ${currentYear.year_name} (Optional)`}
                  </h4>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <label
                    className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                      promoCopyFees
                        ? isDark
                          ? "bg-blue-950/30 border-blue-700/60"
                          : "bg-white border-blue-300"
                        : isDark
                          ? "bg-slate-900/50 border-slate-700"
                          : "bg-white/70 border-slate-200"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={promoCopyFees}
                      onChange={(e) => setPromoCopyFees(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded accent-[#2563EB]"
                    />
                    <span className="text-xs font-bold font-noto leading-snug">
                      {lang === "bn"
                        ? "ফি স্ট্রাকচার কপি করুন (মাসিক ও অন্যান্য ফি)"
                        : "Copy Fee Structures (Monthly & Other Fees)"}
                    </span>
                  </label>

                  <label
                    className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                      promoCopyExams
                        ? isDark
                          ? "bg-blue-950/30 border-blue-700/60"
                          : "bg-white border-blue-300"
                        : isDark
                          ? "bg-slate-900/50 border-slate-700"
                          : "bg-white/70 border-slate-200"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={promoCopyExams}
                      onChange={(e) => setPromoCopyExams(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded accent-[#2563EB]"
                    />
                    <span className="text-xs font-bold font-noto leading-snug">
                      {lang === "bn"
                        ? "পরীক্ষার নাম ও বিষয় তালিকা (Subjects) কপি করুন (নম্বর ছাড়া)"
                        : "Copy Exam Names & Subjects (Without Marks)"}
                    </span>
                  </label>
                </div>

                <div
                  className={`flex items-start gap-2 text-[11px] font-semibold font-noto leading-relaxed ${
                    isDark ? "text-slate-400" : "text-slate-500"
                  }`}
                >
                  <Info size={14} className="shrink-0 mt-0.5 text-[#2563EB]" />
                  <span>
                    {lang === "bn"
                      ? "শ্রেণি (Classes) ও ফি ক্যাটাগরি অটোমেটিক নতুন বছরে যুক্ত থাকবে (কোনো ডুপ্লিকেট হবে না)। পুরনো বছরের কোনো তথ্য, হাজিরা, ফি বা নম্বর পরিবর্তিত হবে না।"
                      : "Classes and Fee Categories automatically carry over without duplication. Old academic year records remain 100% untouched."}
                  </span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-4">
              <button
                type="button"
                onClick={() => {
                  setPromotionFormError("");
                  setStep("status");
                }}
                className={`px-5 py-3.5 font-black rounded-2xl text-xs transition-colors ${
                  isDark
                    ? "bg-slate-800 text-slate-400 hover:bg-slate-700"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {lang === "bn" ? "ফিরে যান" : "Back"}
              </button>
              <button
                type="button"
                onClick={handleGeneratePreview}
                disabled={
                  loading ||
                  !canRunPromotion ||
                  !selectedTargetYear ||
                  (promotionMode === "students" && selectedStudentIds.size === 0)
                }
                className={`px-7 py-4 text-white font-black rounded-2xl shadow-premium flex items-center gap-2 text-xs sm:text-sm font-noto ${
                  !canRunPromotion ||
                  !selectedTargetYear ||
                  (promotionMode === "students" && selectedStudentIds.size === 0)
                    ? "bg-slate-400 cursor-not-allowed opacity-50"
                    : "bg-[#2563EB] hover:scale-[1.02] active:scale-95 transition-transform cursor-pointer"
                } disabled:opacity-50`}
              >
                {loading ? (
                  <Loader2 className="animate-spin" size={18} />
                ) : (
                  <>
                    <span>
                      {promotionMode === "students" && selectedStudentIds.size > 0
                        ? lang === "bn"
                          ? `প্রিভিউ দেখুন (${toLocaleNum(selectedStudentIds.size, "bn")} জন)`
                          : `Review (${selectedStudentIds.size})`
                        : lang === "bn"
                          ? "প্রিভিউ তৈরি করুন"
                          : "Generate Preview"}
                    </span>
                    <ArrowRight size={18} />
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {step === "preview" && (
          <div className="space-y-5">
            <div
              className={`flex items-center gap-3 p-4 rounded-2xl border text-xs sm:text-sm font-bold font-noto ${
                isDark
                  ? "bg-amber-900/20 border-amber-900/30 text-amber-400"
                  : "bg-amber-50 border-amber-100 text-amber-800"
              }`}
            >
              <AlertTriangle size={20} className="shrink-0" />
              <p>
                {lang === "bn"
                  ? "দয়া করে প্রমোশন তালিকাটি সাবধানে পর্যালোচনা করুন। প্রয়োজনে এখান থেকেও নির্দিষ্ট শিক্ষার্থী আনচেক বা পরবর্তী ক্লাস পরিবর্তন করতে পারবেন।"
                  : "Please review the promotion list carefully. You can still uncheck specific students or adjust their next class before confirming."}
              </p>
            </div>

            {/* Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div
                className={`p-3.5 rounded-2xl border ${
                  isDark
                    ? "bg-slate-900 border-slate-800"
                    : "bg-white border-slate-200/80"
                }`}
              >
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  {lang === "bn" ? "মোট নির্বাচিত" : "Selected"}
                </div>
                <div className="text-xl font-black text-[#2563EB] mt-0.5">
                  {toLocaleNum(previewSummary.selectedCount, lang)}
                </div>
              </div>
              <div
                className={`p-3.5 rounded-2xl border ${
                  isDark
                    ? "bg-slate-900 border-slate-800"
                    : "bg-white border-slate-200/80"
                }`}
              >
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  {lang === "bn" ? "প্রমোশন" : "Promoted"}
                </div>
                <div className="text-xl font-black text-emerald-500 mt-0.5">
                  {toLocaleNum(previewSummary.promotedCount, lang)}
                </div>
              </div>
              <div
                className={`p-3.5 rounded-2xl border ${
                  isDark
                    ? "bg-slate-900 border-slate-800"
                    : "bg-white border-slate-200/80"
                }`}
              >
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  {lang === "bn" ? "পুনরাবৃত্তি" : "Retained"}
                </div>
                <div className="text-xl font-black text-amber-500 mt-0.5">
                  {toLocaleNum(previewSummary.retainedCount, lang)}
                </div>
              </div>
              <div
                className={`p-3.5 rounded-2xl border ${
                  isDark
                    ? "bg-slate-900 border-slate-800"
                    : "bg-white border-slate-200/80"
                }`}
              >
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  {lang === "bn" ? "বিদায়" : "Graduated"}
                </div>
                <div className="text-xl font-black text-purple-500 mt-0.5">
                  {toLocaleNum(previewSummary.graduatedCount, lang)}
                </div>
              </div>
            </div>

            {/* Live Roll Mode Toggle in Preview */}
            <div
              className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                isDark
                  ? "bg-slate-900/70 border-slate-800"
                  : "bg-indigo-50/50 border-indigo-100"
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-black font-noto">
                <Hash size={15} className="text-indigo-500 shrink-0" />
                <span>
                  {lang === "bn" ? "রোল নির্ধারণ মোড:" : "Roll Assignment Mode:"}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    userOverrodeRollModeToKeepOldRef.current = true;
                    setRollMode("keep_old");
                    setPreviewData((prev) =>
                      assignMeritAndRolls(prev, {
                        rollMode: "keep_old",
                        existingMaxRollByClass,
                        occupiedRollsByClass,
                        isGradingSystem,
                      }),
                    );
                  }}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-black font-noto transition-all cursor-pointer ${
                    rollMode === "keep_old"
                      ? "bg-[#2563EB] text-white shadow-sm"
                      : isDark
                        ? "bg-slate-800 text-slate-300 hover:bg-slate-700"
                        : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {lang === "bn" ? "পুরনো রোল রাখুন" : "Keep Old Rolls"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    userOverrodeRollModeToKeepOldRef.current = false;
                    setRollMode("merit_rank");
                    setPreviewData((prev) =>
                      assignMeritAndRolls(prev, {
                        rollMode: "merit_rank",
                        existingMaxRollByClass,
                        occupiedRollsByClass,
                        isGradingSystem,
                      }),
                    );
                  }}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-black font-noto transition-all flex items-center gap-1.5 cursor-pointer ${
                    rollMode === "merit_rank"
                      ? "bg-emerald-600 text-white shadow-sm"
                      : isDark
                        ? "bg-slate-800 text-slate-300 hover:bg-slate-700"
                        : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <Award size={13} />
                  <span>
                    {lang === "bn"
                      ? "মেধাস্থান অনুযায়ী নতুন রোল (১, ২, ৩...)"
                      : "Auto Merit Roll (1, 2, 3...)"}
                  </span>
                </button>
              </div>
            </div>

            {/* Preview Quick Filter Bar */}
            {previewData.length > 5 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={previewClassFilter}
                  onChange={(e) => setPreviewClassFilter(e.target.value)}
                  className={`h-10 border rounded-xl px-3 text-xs font-bold outline-none ${
                    isDark
                      ? "bg-slate-900 border-slate-700 text-slate-200"
                      : "bg-white border-slate-200 text-slate-700"
                  }`}
                >
                  <option value="all">
                    {lang === "bn" ? "সকল ক্লাস দেখুন" : "All Classes"}
                  </option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.class_name}
                    </option>
                  ))}
                </select>
                <div className="relative">
                  <Search
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={previewSearch}
                    onChange={(e) => setPreviewSearch(e.target.value)}
                    placeholder={
                      lang === "bn"
                        ? "প্রিভিউ তালিকায় নাম বা রোল খুঁজুন..."
                        : "Search preview by name or roll..."
                    }
                    className={`w-full h-10 pl-9 pr-3 border rounded-xl text-xs font-bold outline-none ${
                      isDark
                        ? "bg-slate-900 border-slate-700 text-slate-200 placeholder:text-slate-500"
                        : "bg-white border-slate-200 text-slate-700 placeholder:text-slate-400"
                    }`}
                  />
                </div>
              </div>
            )}

            <div
              className={`rounded-[2rem] border overflow-x-auto scrollbar-thin [touch-action:pan-x_pan-y] overscroll-y-auto ${
                isDark
                  ? "bg-slate-900 border-slate-800"
                  : "bg-white border-slate-100"
              }`}
            >
              <table className="w-full text-left min-w-[820px]">
                <thead className={isDark ? "bg-slate-800" : "bg-slate-50"}>
                  <tr>
                    <th className="p-3.5 w-11">
                      <button
                        type="button"
                        onClick={toggleAllFilteredPreview}
                        className="flex items-center justify-center text-[#2563EB]"
                        title={
                          allFilteredPreviewSelected
                            ? lang === "bn"
                              ? "সব বাদ দিন"
                              : "Deselect all"
                            : lang === "bn"
                              ? "সব সিলেক্ট"
                              : "Select all"
                        }
                      >
                        {allFilteredPreviewSelected ? (
                          <CheckSquare size={17} />
                        ) : (
                          <Square size={17} className="text-slate-400" />
                        )}
                      </button>
                    </th>
                    <th
                      className={`p-3.5 text-[10px] font-black uppercase ${isDark ? "text-slate-400" : "text-slate-500"}`}
                    >
                      {lang === "bn" ? "শিক্ষার্থী" : "Student"}
                    </th>
                    <th
                      className={`p-3.5 text-[10px] font-black uppercase ${isDark ? "text-slate-400" : "text-slate-500"}`}
                    >
                      {lang === "bn" ? "বর্তমান ক্লাস" : "Current Class"}
                    </th>
                    <th
                      className={`p-3.5 text-[10px] font-black uppercase ${isDark ? "text-slate-400" : "text-slate-500"}`}
                    >
                      {lang === "bn" ? "মেধাস্থান" : "Merit Pos"}
                    </th>
                    <th
                      className={`p-3.5 text-[10px] font-black uppercase ${isDark ? "text-slate-400" : "text-slate-500"}`}
                    >
                      {lang === "bn" ? "রোল পরিবর্তন" : "Roll Change"}
                    </th>
                    <th
                      className={`p-3.5 text-[10px] font-black uppercase ${isDark ? "text-slate-400" : "text-slate-500"}`}
                    >
                      {lang === "bn" ? "ফলাফল" : "Result"}
                    </th>
                    <th
                      className={`p-3.5 text-[10px] font-black uppercase ${isDark ? "text-slate-400" : "text-slate-500"}`}
                    >
                      {lang === "bn" ? "পদক্ষেপ" : "Action"}
                    </th>
                    <th
                      className={`p-3.5 text-[10px] font-black uppercase ${isDark ? "text-slate-400" : "text-slate-500"}`}
                    >
                      {lang === "bn" ? "পরবর্তী ক্লাস" : "Next Class"}
                    </th>
                  </tr>
                </thead>
                <tbody
                  className={`divide-y ${isDark ? "divide-slate-800" : "divide-slate-100"}`}
                >
                  {filteredPreviewData.map(({ item: p, originalIndex }) => {
                    const isChecked = p.selected !== false;
                    const meritBadge = formatMeritPosition(p.merit_position, lang);
                    const rollChanged =
                      p.new_roll !== undefined &&
                      p.new_roll !== "" &&
                      String(p.new_roll) !== String(p.roll ?? "");
                    return (
                      <tr
                        key={p.student_id || originalIndex}
                        className={`transition-opacity ${
                          !isChecked ? "opacity-45" : ""
                        } ${
                          isDark
                            ? "hover:bg-slate-800/50"
                            : "hover:bg-slate-50/50"
                        }`}
                      >
                        <td className="p-3.5">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => togglePreviewRowSelected(originalIndex)}
                            className="w-4 h-4 rounded accent-[#2563EB] cursor-pointer"
                          />
                        </td>
                        <td className="p-3.5">
                          <div
                            className={`font-black text-xs font-noto ${isDark ? "text-slate-200" : "text-slate-700"}`}
                          >
                            {p.student_name}
                          </div>
                          {p.has_exam && p.total_full > 0 && (
                            <div className="text-[10px] font-bold text-slate-400 font-noto">
                              {lang === "bn"
                                ? `মোট: ${toLocaleNum(p.total_obtained, "bn")}/${toLocaleNum(p.total_full, "bn")}`
                                : `Marks: ${p.total_obtained}/${p.total_full}`}
                            </div>
                          )}
                        </td>
                        <td
                          className={`p-3.5 text-xs font-bold font-noto ${isDark ? "text-slate-400" : "text-slate-500"}`}
                        >
                          {p.current_class_name}
                        </td>
                        <td className="p-3.5">
                          {p.merit_position ? (
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-black font-noto ${
                                p.merit_position === 1
                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                                  : p.merit_position === 2
                                    ? "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                                    : p.merit_position === 3
                                      ? "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300"
                                      : "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300"
                              }`}
                            >
                              {p.merit_position <= 3 && <Award size={12} />}
                              <span>{meritBadge}</span>
                            </span>
                          ) : (
                            <span className="text-xs font-bold text-slate-400">—</span>
                          )}
                        </td>
                        <td className="p-3.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`text-xs font-bold px-2 py-1 rounded-lg ${
                                isDark
                                  ? "bg-slate-800 text-slate-400"
                                  : "bg-slate-100 text-slate-500"
                              }`}
                              title={lang === "bn" ? "পুরনো রোল" : "Old Roll"}
                            >
                              {p.roll !== undefined && p.roll !== null && p.roll !== ""
                                ? toLocaleNum(Number(p.roll) || 0, lang)
                                : "—"}
                            </span>
                            <ArrowRight size={12} className="text-slate-400 shrink-0" />
                            <input
                              type="text"
                              inputMode="numeric"
                              disabled={!isChecked || p.next_class_id === "graduated"}
                              value={p.new_roll ?? ""}
                              onChange={(e) =>
                                updatePreviewRowNewRoll(originalIndex, e.target.value)
                              }
                              placeholder={lang === "bn" ? "রোল" : "Roll"}
                              className={`w-16 h-8 px-2 text-center text-xs font-black rounded-lg border outline-none transition-colors disabled:opacity-40 ${
                                rollChanged
                                  ? isDark
                                    ? "bg-emerald-950/40 border-emerald-500/60 text-emerald-300"
                                    : "bg-emerald-50 border-emerald-400 text-emerald-800"
                                  : isDark
                                    ? "bg-slate-800 border-slate-700 text-slate-200"
                                    : "bg-white border-slate-200 text-slate-700"
                              }`}
                            />
                          </div>
                        </td>
                        <td className="p-3.5">
                          {!p.has_exam ? (
                            <span className="inline-flex px-2.5 py-1 rounded-lg text-[10px] font-black bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300 font-noto">
                              {lang === "bn" ? "পরীক্ষা ছাড়া" : "Direct"}
                            </span>
                          ) : p.is_passed !== false ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 font-noto">
                                {lang === "bn"
                                  ? `পাস (${toLocaleNum(Number(p.percentage) || 0, "bn")}%)`
                                  : `Pass (${p.percentage}%)`}
                              </span>
                              {isGradingSystem && Number(p.gpa) > 0 && (
                                <div className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 pl-1">
                                  GPA {Number(p.gpa).toFixed(2)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 font-noto">
                                {lang === "bn" ? "ফেল" : "Fail"}
                                {p.failed_subjects > 0
                                  ? lang === "bn"
                                    ? ` (${toLocaleNum(p.failed_subjects, "bn")}টি বিষয়)`
                                    : ` (${p.failed_subjects} sub)`
                                  : ""}
                              </span>
                              {p.percentage !== "-" && (
                                <div className="text-[10px] font-bold text-rose-500 pl-1">
                                  {p.percentage}%
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-3.5">
                          <span
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase font-noto ${
                              p.result_status === "promoted"
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                                : p.result_status === "graduated"
                                  ? "bg-purple-100 text-purple-700 dark:bg-purple-950/50 dark:text-purple-400"
                                  : "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                            }`}
                          >
                            {p.result_status === "promoted"
                              ? (lang === "bn" ? "প্রমোশন" : "Promoted")
                              : p.result_status === "graduated"
                                ? (lang === "bn" ? "বিদায়" : "Graduated")
                                : (lang === "bn" ? "পুনরাবৃত্তি" : "Retained")}
                          </span>
                        </td>
                        <td className="p-3.5">
                          <select
                            disabled={!isChecked}
                            value={p.next_class_id}
                            onChange={(e) =>
                              updatePreviewRowNextClass(originalIndex, e.target.value)
                            }
                            className={`h-9 border rounded-xl px-2.5 text-xs font-bold font-noto outline-none disabled:opacity-50 ${
                              isDark
                                ? "bg-slate-800 border-slate-700 text-blue-300"
                                : "bg-slate-50 border-slate-200 text-[#1E3A8A]"
                            }`}
                          >
                            <option value="graduated">
                              {lang === "bn"
                                ? "বিদায় (গ্র্যাজুয়েট)"
                                : "Graduated"}
                            </option>
                            {classes.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.class_name}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Activation Status Strip for Specific Student Mode */}
            {promotionMode === "students" && selectedTargetYear && (
              <label
                className={`p-4 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer ${
                  activateTargetYearOnSelected
                    ? isDark
                      ? "bg-emerald-950/25 border-emerald-700/60"
                      : "bg-emerald-50/70 border-emerald-200"
                    : isDark
                      ? "bg-slate-800/60 border-slate-700"
                      : "bg-slate-50 border-slate-200"
                }`}
              >
                <div className="flex items-center gap-2.5 text-xs font-black font-noto">
                  <input
                    type="checkbox"
                    checked={activateTargetYearOnSelected}
                    onChange={(e) =>
                      setActivateTargetYearOnSelected(e.target.checked)
                    }
                    className="w-4 h-4 rounded accent-[#2563EB]"
                  />
                  <span>
                    {lang === "bn"
                      ? `টার্গেট শিক্ষাবর্ষ (${selectedTargetYear.year_name}) সক্রিয় (Active) করুন`
                      : `Activate target academic year (${selectedTargetYear.year_name})`}
                  </span>
                </div>
                <span className="text-[11px] font-bold text-slate-400 font-noto">
                  {activateTargetYearOnSelected
                    ? lang === "bn"
                      ? "সক্রিয় হবে"
                      : "Will activate"
                    : lang === "bn"
                      ? "বর্তমান বছর সক্রিয় থাকবে"
                      : "Current year stays active"}
                </span>
              </label>
            )}

            {/* Setup Copy Confirmation Strip inside Preview Step */}
            {currentYear && selectedTargetYear && (
              <div
                className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isDark
                    ? "bg-slate-800/60 border-slate-700"
                    : "bg-blue-50/50 border-blue-100"
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-black font-noto">
                  <Copy size={15} className="text-[#2563EB] shrink-0" />
                  <span>
                    {lang === "bn"
                      ? "প্রমোশনের সাথে সেটআপ কপি:"
                      : "Setup Copy with Promotion:"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs font-bold font-noto">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={promoCopyFees}
                      onChange={(e) => setPromoCopyFees(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#2563EB]"
                    />
                    <span>{lang === "bn" ? "ফি স্ট্রাকচার" : "Fee Structures"}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={promoCopyExams}
                      onChange={(e) => setPromoCopyExams(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#2563EB]"
                    />
                    <span>{lang === "bn" ? "পরীক্ষা ও বিষয় (নম্বর ছাড়া)" : "Exams & Subjects"}</span>
                  </label>
                </div>
              </div>
            )}

            <div className="flex justify-between pt-4">
              <button
                type="button"
                onClick={() => setStep("config")}
                className={`px-6 py-3 font-black rounded-xl transition-colors ${
                  isDark
                    ? "bg-slate-800 text-slate-400 hover:bg-slate-700"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {lang === "bn" ? "ফিরে যান" : "Back"}
              </button>
              <button
                type="button"
                onClick={handleExecutePromotion}
                disabled={!canRunPromotion || previewSummary.selectedCount === 0}
                className={`px-7 py-4 text-white font-black rounded-2xl shadow-premium flex items-center gap-2 text-xs sm:text-sm font-noto ${
                  !canRunPromotion || previewSummary.selectedCount === 0
                    ? "opacity-50 cursor-not-allowed bg-slate-400"
                    : "bg-emerald-500 hover:scale-[1.02] active:scale-95 transition-transform cursor-pointer"
                }`}
              >
                <CheckCircle2 size={18} />
                <span>
                  {lang === "bn"
                    ? `নিশ্চিত করুন ও প্রমোশন দিন (${toLocaleNum(previewSummary.selectedCount, "bn")} জন)`
                    : `Confirm & Promote (${previewSummary.selectedCount})`}
                </span>
              </button>
            </div>
          </div>
        )}

        {step === "executing" && (
          <div className="flex flex-col items-center justify-center py-10 space-y-6">
            <Loader2 className="animate-spin text-[#2563EB]" size={48} />
            <h3
              className={`text-xl font-black ${isDark ? "text-slate-300" : "text-slate-700"}`}
            >
              {lang === "bn"
                ? "প্রমোশন প্রসেস করা হচ্ছে..."
                : "Processing Promotions..."}
            </h3>
            <div className="w-full max-w-md bg-slate-950 text-emerald-400 font-mono text-xs p-4 rounded-xl h-48 overflow-y-auto border border-slate-800">
              {executingLog.map((log, i) => (
                <div key={i}>&gt; {log}</div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* New Year Modal */}
      {isSystemAdmin && showNewYearModal && (
        <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-sm z-[10000] flex items-center justify-center p-4">
          <div
            className={`w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-[2.5rem] p-6 sm:p-8 shadow-2xl space-y-5 animate-in zoom-in-95 duration-300 ${isDark ? "bg-slate-900 border border-slate-800" : "bg-white"}`}
          >
            <div className="flex items-center justify-between">
              <h3
                className={`text-xl font-black font-noto ${isDark ? "text-white" : "text-[#1E3A8A]"}`}
              >
                {lang === "bn" ? "নতুন শিক্ষাবর্ষ যোগ করুন" : "Add New Year"}
              </h3>
              <button
                onClick={() => setShowNewYearModal(false)}
                className="text-slate-400 hover:text-red-500 transition-colors"
              >
                <X size={24} />
              </button>
            </div>
            <div className="space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">
                  {lang === "bn" ? "শিক্ষাবর্ষের নাম" : "Year Name"}
                </label>
                <input
                  type="text"
                  className={`w-full h-12 border rounded-xl px-4 font-black text-sm outline-none ${isDark ? "bg-slate-800 border-slate-700 text-white" : "bg-slate-50 border-slate-100 text-[#1E3A8A]"}`}
                  placeholder="e.g. 2026"
                  value={newYearName}
                  onChange={(e) => setNewYearName(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <ModernDatePicker
                  label={lang === "bn" ? "ইংরেজি শুরুর তারিখ" : "English Start Date"}
                  value={startDate}
                  onChange={setStartDate}
                  lang={lang}
                  isDark={isDark}
                />
                <ModernDatePicker
                  label={lang === "bn" ? "ইংরেজি শেষের তারিখ" : "English End Date"}
                  value={endDate}
                  onChange={setEndDate}
                  lang={lang}
                  isDark={isDark}
                />
              </div>
              {!(institution?.institution_type === "school" || institution?.institution_type === "choching" || institution?.institution_type === "kindergarten") && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <HijriDatePicker
                    label={lang === "bn" ? "আরবি শুরুর তারিখ (ঐচ্ছিক)" : "Arabic Start Date (Opt.)"}
                    value={hijriStartDate}
                    onChange={setHijriStartDate}
                    lang={lang}
                    isDark={isDark}
                    placeholder={lang === "bn" ? "০১ মুহাররম ১৪৪৬" : "e.g. 01 Muharram"}
                  />
                  <HijriDatePicker
                    label={lang === "bn" ? "আরবি শেষের তারিখ (ঐচ্ছিক)" : "Arabic End Date (Opt.)"}
                    value={hijriEndDate}
                    onChange={setHijriEndDate}
                    lang={lang}
                    isDark={isDark}
                    placeholder={lang === "bn" ? "৩০ জিলহজ ১৪৪৬" : "e.g. 30 Dhul Hijjah"}
                  />
                </div>
              )}

              {/* 1-Click Setup Copy Section */}
              {academicYears.length > 0 && (
                <div
                  className={`p-4 rounded-2xl border space-y-3 ${
                    isDark
                      ? "bg-slate-800/70 border-slate-700"
                      : "bg-blue-50/50 border-blue-100"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Copy size={15} className="text-[#2563EB] shrink-0" />
                    <h4
                      className={`text-xs font-black font-noto ${
                        isDark ? "text-blue-300" : "text-[#1E3A8A]"
                      }`}
                    >
                      {lang === "bn"
                        ? "আগের বছর থেকে সেটআপ কপি (ঐচ্ছিক)"
                        : "Copy Setup from Previous Year (Optional)"}
                    </h4>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 block">
                      {lang === "bn" ? "সোর্স শিক্ষাবর্ষ" : "Source Year"}
                    </label>
                    <select
                      value={newYearCopySourceId}
                      onChange={(e) => setNewYearCopySourceId(e.target.value)}
                      className={`w-full h-10 border rounded-xl px-3 text-xs font-bold outline-none ${
                        isDark
                          ? "bg-slate-900 border-slate-700 text-slate-200"
                          : "bg-white border-blue-200 text-[#1E3A8A]"
                      }`}
                    >
                      {academicYears.map((y) => (
                        <option key={y.id} value={y.id}>
                          {y.year_name} ({y.start_date} → {y.end_date})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                        newYearCopyFees
                          ? isDark
                            ? "bg-blue-950/30 border-blue-700/60"
                            : "bg-white border-blue-300"
                          : isDark
                            ? "bg-slate-900/50 border-slate-700"
                            : "bg-white/70 border-slate-200"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={newYearCopyFees}
                        onChange={(e) => setNewYearCopyFees(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded accent-[#2563EB]"
                      />
                      <span className="text-xs font-bold font-noto leading-snug">
                        {lang === "bn"
                          ? "ফি স্ট্রাকচার কপি করুন (মাসিক ও অন্যান্য ফি)"
                          : "Copy Fee Structures (Monthly & Other Fees)"}
                      </span>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                        newYearCopyExams
                          ? isDark
                            ? "bg-blue-950/30 border-blue-700/60"
                            : "bg-white border-blue-300"
                          : isDark
                            ? "bg-slate-900/50 border-slate-700"
                            : "bg-white/70 border-slate-200"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={newYearCopyExams}
                        onChange={(e) => setNewYearCopyExams(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded accent-[#2563EB]"
                      />
                      <span className="text-xs font-bold font-noto leading-snug">
                        {lang === "bn"
                          ? "পরীক্ষার নাম ও বিষয় তালিকা (Subjects) কপি করুন (নম্বর ছাড়া)"
                          : "Copy Exam Names & Subjects (Without Marks)"}
                      </span>
                    </label>
                  </div>

                  <div
                    className={`p-2.5 rounded-xl border flex items-start gap-2 text-[11px] font-semibold font-noto leading-relaxed ${
                      isDark
                        ? "bg-slate-900/60 border-slate-700/80 text-slate-300"
                        : "bg-white/80 border-blue-100 text-slate-600"
                    }`}
                  >
                    <Info size={14} className="shrink-0 mt-0.5 text-[#2563EB]" />
                    <span>
                      {lang === "bn"
                        ? "শ্রেণি (Classes) ও ফি ক্যাটাগরি অটোমেটিক নতুন বছরে যুক্ত থাকবে (কোনো ডুপ্লিকেট হবে না)। পুরনো বছরের কোনো তথ্য, হাজিরা, ফি বা নম্বর পরিবর্তিত হবে না।"
                        : "Classes & Fee Categories carry over automatically (no duplicates). Old year attendance, fees, and marks remain completely untouched."}
                    </span>
                  </div>
                </div>
              )}

              <button
                onClick={handleCreateYear}
                disabled={isCreatingYear || !isPromotionActive}
                className={`w-full h-14 text-white font-black rounded-2xl shadow-premium flex items-center justify-center gap-2 transition-all ${!isPromotionActive ? "bg-slate-400 cursor-not-allowed opacity-50" : "bg-[#2563EB] active:scale-95"}`}
              >
                {isCreatingYear ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Plus size={20} />
                )}
                {lang === "bn" ? "শিক্ষাবর্ষ তৈরি করুন" : "Create Year"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Existing Year Mini Copy Setup Modal */}
      {copyModalTargetYear && (
        <div
          className="fixed inset-0 bg-slate-950/45 backdrop-blur-sm z-[10000] flex items-center justify-center p-4"
          onClick={() => !isCopyingSetup && setCopyModalTargetYear(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-[2.5rem] p-6 sm:p-7 shadow-2xl space-y-5 border animate-in zoom-in-95 duration-200 ${
              isDark
                ? "bg-slate-900 border-slate-800 text-white"
                : "bg-white border-slate-100 text-slate-900"
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-[#2563EB]/10 text-[#2563EB] flex items-center justify-center shrink-0">
                  <Copy size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-black font-noto truncate">
                    {lang === "bn" ? "সেটআপ কপি করুন" : "Copy Academic Setup"}
                  </h3>
                  <p className="text-xs font-bold text-slate-400 truncate">
                    {lang === "bn" ? "টার্গেট:" : "Target:"}{" "}
                    <span className={isDark ? "text-blue-400" : "text-[#2563EB]"}>
                      {copyModalTargetYear.year_name}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isCopyingSetup}
                onClick={() => setCopyModalTargetYear(null)}
                className="text-slate-400 hover:text-red-500 transition-colors"
              >
                <X size={22} />
              </button>
            </div>

            <div className="space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 block">
                  {lang === "bn" ? "কোন শিক্ষাবর্ষ থেকে কপি করবেন?" : "Copy From Year"}
                </label>
                <select
                  value={copyModalSourceId}
                  onChange={(e) => setCopyModalSourceId(e.target.value)}
                  disabled={isCopyingSetup}
                  className={`w-full h-11 border rounded-xl px-3 text-xs font-black outline-none ${
                    isDark
                      ? "bg-slate-800 border-slate-700 text-slate-200"
                      : "bg-slate-50 border-slate-200 text-[#1E3A8A]"
                  }`}
                >
                  {academicYears
                    .filter((y) => y.id !== copyModalTargetYear.id)
                    .map((y) => (
                      <option key={y.id} value={y.id}>
                        {y.year_name} ({y.start_date} → {y.end_date})
                      </option>
                    ))}
                </select>
              </div>

              <div className="space-y-2">
                <label
                  className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                    copyModalCopyFees
                      ? isDark
                        ? "bg-blue-950/30 border-blue-700/60"
                        : "bg-blue-50/50 border-blue-300"
                      : isDark
                        ? "bg-slate-800/50 border-slate-700"
                        : "bg-slate-50 border-slate-200"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={copyModalCopyFees}
                    disabled={isCopyingSetup}
                    onChange={(e) => {
                      setCopyModalCopyFees(e.target.checked);
                      setCopyModalError("");
                    }}
                    className="mt-0.5 w-4 h-4 rounded accent-[#2563EB]"
                  />
                  <span className="text-xs font-bold font-noto leading-snug">
                    {lang === "bn"
                      ? "ফি স্ট্রাকচার কপি করুন (মাসিক ও অন্যান্য ফি)"
                      : "Copy Fee Structures (Monthly & Other Fees)"}
                  </span>
                </label>

                <label
                  className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                    copyModalCopyExams
                      ? isDark
                        ? "bg-blue-950/30 border-blue-700/60"
                        : "bg-blue-50/50 border-blue-300"
                      : isDark
                        ? "bg-slate-800/50 border-slate-700"
                        : "bg-slate-50 border-slate-200"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={copyModalCopyExams}
                    disabled={isCopyingSetup}
                    onChange={(e) => {
                      setCopyModalCopyExams(e.target.checked);
                      setCopyModalError("");
                    }}
                    className="mt-0.5 w-4 h-4 rounded accent-[#2563EB]"
                  />
                  <span className="text-xs font-bold font-noto leading-snug">
                    {lang === "bn"
                      ? "পরীক্ষার নাম ও বিষয় তালিকা (Subjects) কপি করুন (নম্বর ছাড়া)"
                      : "Copy Exam Names & Subjects (Without Marks)"}
                  </span>
                </label>
              </div>

              <div
                className={`p-3 rounded-xl border flex items-start gap-2 text-[11px] font-semibold font-noto leading-relaxed ${
                  isDark
                    ? "bg-slate-800/60 border-slate-700 text-slate-300"
                    : "bg-slate-50 border-slate-200 text-slate-600"
                }`}
              >
                <Info size={14} className="shrink-0 mt-0.5 text-[#2563EB]" />
                <span>
                  {lang === "bn"
                    ? "শ্রেণি (Classes) ও ফি ক্যাটাগরি অটোমেটিক নতুন বছরে যুক্ত থাকবে (কোনো ডুপ্লিকেট হবে না)। ইতিমধ্যে থাকা আইটেম বাদ যাবে এবং পুরনো বছরের কোনো ডেটা বদলাবে না।"
                    : "Classes & Fee Categories carry over automatically. Existing items are skipped safely and old year data is never modified."}
                </span>
              </div>

              {copyModalError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 text-xs font-bold flex items-center gap-2 font-noto">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{copyModalError}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  disabled={isCopyingSetup}
                  onClick={() => setCopyModalTargetYear(null)}
                  className={`py-3 rounded-2xl font-black text-xs transition-all ${
                    isDark
                      ? "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {lang === "bn" ? "বাতিল" : "Cancel"}
                </button>
                <button
                  type="button"
                  disabled={isCopyingSetup || !copyModalSourceId || (!copyModalCopyFees && !copyModalCopyExams)}
                  onClick={handleRunManualCopySetup}
                  className="py-3 rounded-2xl font-black text-xs text-white bg-[#2563EB] hover:bg-blue-700 shadow-md flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 font-noto"
                >
                  {isCopyingSetup ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Copy size={14} />
                  )}
                  <span>{lang === "bn" ? "সেটআপ কপি করুন" : "Copy Setup"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Modals */}
      <AnimatePresence>
        {confirmModal.show && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setConfirmModal({ ...confirmModal, show: false })}
              className="absolute inset-0 bg-slate-950/40 backdrop-blur-md"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className={`relative w-full max-w-sm rounded-[2.5rem] shadow-2xl border overflow-hidden ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"}`}
            >
              <div className="p-8 text-center">
                <div
                  className={`w-20 h-20 rounded-3xl flex items-center justify-center mx-auto mb-6 shadow-lg ${
                    confirmModal.type === "delete"
                      ? "bg-red-50 text-red-500 shadow-red-100"
                      : confirmModal.type === "archive"
                        ? "bg-amber-50 text-amber-500 shadow-amber-100"
                        : confirmModal.type === "promotion"
                          ? "bg-purple-50 text-purple-500 shadow-purple-100"
                          : "bg-blue-50 text-blue-500 shadow-blue-100"
                  }`}
                >
                  {confirmModal.type === "delete" ? (
                    <Trash2 size={36} />
                  ) : confirmModal.type === "archive" ? (
                    <Archive size={36} />
                  ) : confirmModal.type === "promotion" ? (
                    <GraduationCap size={36} />
                  ) : (
                    <CheckCircle2 size={36} />
                  )}
                </div>

                <h3
                  className={`text-xl font-black mb-2 font-noto ${isDark ? "text-white" : "text-slate-800"}`}
                >
                  {confirmModal.title}
                </h3>
                <p
                  className={`text-sm font-bold mb-8 ${isDark ? "text-slate-400" : "text-slate-500"}`}
                >
                  {confirmModal.message}
                </p>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() =>
                      setConfirmModal({ ...confirmModal, show: false })
                    }
                    className={`py-4 rounded-2xl font-black text-sm transition-all active:scale-95 ${isDark ? "bg-slate-800 text-slate-400" : "bg-slate-50 text-slate-400"}`}
                  >
                    {lang === "bn" ? "না" : "Cancel"}
                  </button>
                  <button
                    onClick={() => {
                      if (confirmModal.type === "delete")
                        executeDelete(confirmModal.yearId);
                      else if (confirmModal.type === "archive")
                        executeArchive(confirmModal.yearId);
                      else if (confirmModal.type === "active")
                        executeSetActive(confirmModal.yearId);
                      else if (confirmModal.type === "promotion")
                        executePromotion();
                    }}
                    className={`py-4 rounded-2xl font-black text-sm text-white transition-all active:scale-95 shadow-lg ${
                      confirmModal.type === "delete"
                        ? "bg-red-500 shadow-red-200"
                        : confirmModal.type === "archive"
                          ? "bg-amber-500 shadow-amber-200"
                          : confirmModal.type === "promotion"
                            ? "bg-purple-500 shadow-purple-200"
                            : "bg-blue-500 shadow-blue-200"
                    }`}
                  >
                    {lang === "bn" ? "হ্যাঁ, নিশ্চিত" : "Yes, Confirm"}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}

        {successModal.show && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSuccessModal({ ...successModal, show: false })}
              className="absolute inset-0 bg-slate-950/40 backdrop-blur-md"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className={`relative w-full max-w-sm rounded-[2.5rem] shadow-2xl border overflow-hidden ${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"}`}
            >
              <div className="p-8 text-center">
                <div className="w-20 h-20 bg-emerald-50 text-emerald-500 rounded-3xl flex items-center justify-center mx-auto mb-6 shadow-lg shadow-emerald-100">
                  <CheckCircle2 size={36} />
                </div>

                <h3
                  className={`text-xl font-black mb-2 font-noto ${isDark ? "text-white" : "text-slate-800"}`}
                >
                  {successModal.title}
                </h3>
                <p
                  className={`text-sm font-bold mb-8 whitespace-pre-line font-noto leading-relaxed ${isDark ? "text-slate-400" : "text-slate-500"}`}
                >
                  {successModal.message}
                </p>

                <button
                  onClick={() =>
                    setSuccessModal({ ...successModal, show: false })
                  }
                  className="w-full py-4 bg-emerald-500 text-white font-black rounded-2xl shadow-lg shadow-emerald-200 active:scale-95 transition-all"
                >
                  {lang === "bn" ? "ঠিক আছে" : "Done"}
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {viewConfirmYear && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setViewConfirmYear(null)}
              className="absolute inset-0 bg-slate-950/50 backdrop-blur-md"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className={`relative w-full max-w-md rounded-[2.5rem] shadow-2xl border overflow-hidden ${isDark ? "bg-slate-900 border-slate-800 text-white" : "bg-white border-slate-100 text-slate-800"}`}
            >
              <div className="p-8 text-center space-y-4">
                <div className="w-20 h-20 bg-purple-50 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 rounded-3xl flex items-center justify-center mx-auto shadow-lg shadow-purple-200/50">
                  <BarChart3 size={36} />
                </div>

                <h3 className="text-xl font-black font-noto">
                  {lang === "bn" ? "বিগত শিক্ষাবর্ষের ডাটা দেখার নিশ্চিতকরণ" : "Confirm Historical Year View"}
                </h3>

                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-semibold text-left space-y-2">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle size={16} className="text-amber-500 shrink-0" />
                    <span>{viewConfirmYear.year_name} {lang === "bn" ? "শিক্ষাবর্ষ (রিড-অনলি মোড)" : "Academic Year (Read-Only)"}</span>
                  </p>
                  <p className="leading-relaxed font-noto">
                    {lang === "bn" 
                      ? `কনফার্ম করলে ${viewConfirmYear.year_name} শিক্ষাবর্ষের ফুল রিপোর্ট (শিক্ষার্থী সংখ্যা, ফি সংগ্রহ, বাৎসরিক বিবরণী ইত্যাদি) ওপেন হবে এবং সমগ্র অ্যাপস রিড-অনলি (Read-Only) মোডে সেট হবে। কোনো নতুন শিক্ষার্থী ভর্তি, পরীক্ষা তৈরি বা ডাটা পরিবর্তন করা যাবে না।`
                      : `Confirming will load all reports for ${viewConfirmYear.year_name} in Read-Only Mode. All historical records will be viewable, but no additions, edits, or deletions will be allowed.`}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <button
                    onClick={() => setViewConfirmYear(null)}
                    className={`py-3.5 rounded-2xl font-black text-xs transition-all active:scale-95 ${isDark ? "bg-slate-800 text-slate-400 hover:text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
                  >
                    {lang === "bn" ? "বাতিল" : "Cancel"}
                  </button>
                  <button
                    onClick={() => {
                      const targetYear = viewConfirmYear;
                      setViewConfirmYear(null);
                      setSelectedReportYear(targetYear);
                      fetchReportData(targetYear);
                      if (onSelectViewingYear) {
                        onSelectViewingYear(targetYear);
                      }
                    }}
                    className="py-3.5 rounded-2xl font-black text-xs text-white bg-purple-600 hover:bg-purple-700 transition-all active:scale-95 shadow-lg shadow-purple-500/30 font-noto"
                  >
                    {lang === "bn" ? "হ্যাঁ, ডাটা দেখুন (Read-Only)" : "Confirm & View Data"}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
