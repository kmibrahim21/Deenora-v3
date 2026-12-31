import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { supabase, ensureValidSupabaseSession } from 'supabase';
import { requestManager } from '../../../../services/RequestManager';
import { Institution, Class, Student, Exam, ExamSubject, Language, UserRole, ExamRoom, SeatAssignment, Profile } from 'types';
import { GraduationCap, Plus, ChevronRight, ChevronLeft, ArrowUp, ArrowDown, BookOpen, Trophy, Save, X, Edit3, Trash2, HelpCircle, Loader2, ArrowLeft, Calendar, LayoutGrid, Link, CheckCircle2, FileText, Send, User, Hash, Star, AlertCircle, TrendingUp, Download, CreditCard, Grid3X3, Printer, RefreshCw, Clock, Palette, ZoomIn, ZoomOut, Maximize, Upload, Layout, Globe, Eye, EyeOff, Type, Settings, XCircle, Sparkles, Check } from 'lucide-react';
import { t } from 'translations';
import { sortMadrasahClasses } from '../../../../pages/Classes';
import SmartResultAnalytics from '../../../../components/SmartResultAnalytics';
import FinalResults from './FinalResults';
import { normalizeExamName } from '../../../../utils/normalizeNames';
import { generateSeatPlanPDF, generateResultPDF, generateClassResultPDF, generateExamRoutinePDF, generateMassMarksheetPDF } from '../../../../utils/pdfGenerator';
import { generateAdmitCardPDF } from '../../../../utils/admitCardGenerator';
import { getComponentPassMark, resolvePassMark, hasHighSchoolComponentFailure, getHighSchoolComponentFailureDetails, getCombinedComponentFailureDetails, getSubjectGradeAndPoint, getOptionalBonusMarks, getBefaqGradeAndGpa, resolveResultEngine } from '../../../../utils/resultCalculations';
import { resolveExamStudents, isAcademicYearActive } from '../../../../utils/historicalExamStudents';
import { fetchExamAttendanceStats } from '../../../../utils/examAttendanceStats';

import ExamSettingsModal from '../../ExamSettingsModal';
import { SmartDatePicker } from '../../../../components/common/SmartDatePicker';

interface SchoolResultEngineProps {
  lang: Language;
  madrasah: Institution | null;
  onBack: () => void;
  role: UserRole;
  activeYear?: any;
  onNavigateToFinalResults?: () => void;
  profile?: Profile | null;
  initialClassId?: string | null;
  onSwitchEngineAndClass?: (engine: 'school' | 'befaq', classId: string) => void;
  onClassBack?: () => void;
  readOnly?: boolean;
}

const SchoolResultEngine: React.FC<SchoolResultEngineProps> = ({ 
  lang, 
  madrasah, 
  onBack, 
  role, 
  activeYear, 
  onNavigateToFinalResults, 
  profile,
  initialClassId,
  onSwitchEngineAndClass,
  onClassBack,
  readOnly = false
}) => {
  const isReadOnly = readOnly || (role === 'teacher' && !profile?.permissions?.can_manage_results && !profile?.permissions?.can_manage_exams);
  const [activeTab, setActiveTab] = useState<'exams' | 'final-results' | 'seat-plan' | 'analytics' | 'exam-routine'>('exams');
  const [view, setView] = useState<'list' | 'subjects' | 'marks' | 'report'>('list');
  const [selectedClassId, setSelectedClassId] = useState<string | null>(initialClassId || null);

  useEffect(() => {
    if (initialClassId !== undefined) {
      setSelectedClassId(initialClassId);
    }
  }, [initialClassId]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [selectedExam, setSelectedExam] = useState<Exam | null>(null);
  const [selectedSeatPlanExamId, setSelectedSeatPlanExamId] = useState<string>('');
  const [subjects, setSubjects] = useState<ExamSubject[]>([]);
  const [marksData, setMarksData] = useState<any>({});
  const [rankingData, setRankingData] = useState<any[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  
  // Seat Plan State
  const [rooms, setRooms] = useState<ExamRoom[]>([{ id: '1', room_name: 'Room 101', capacity: 30 }]);
  const [seatAssignments, setSeatAssignments] = useState<SeatAssignment[]>([]);
  const [selectedClassesForSeatPlan, setSelectedClassesForSeatPlan] = useState<string[]>([]);
  
  useEffect(() => {
    if (selectedSeatPlanExamId) {
      const activeExam = exams.find(e => e.id === selectedSeatPlanExamId);
      if (activeExam) {
        const isClassSelected = selectedClassesForSeatPlan.includes(activeExam.class_id);
        if (selectedClassesForSeatPlan.length > 0 && !isClassSelected) {
          setSelectedSeatPlanExamId('');
        }
      }
    }
  }, [selectedClassesForSeatPlan, exams, selectedSeatPlanExamId]);
  const [seatPlanConfig, setSeatPlanConfig] = useState({
      randomize: false
  });

  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const saveExamLockRef = useRef(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [showAddExam, setShowAddExam] = useState(false);
  const [editingExam, setEditingExam] = useState<Exam | null>(null);
  const [showAddSubject, setShowAddSubject] = useState(false);
  const [editingSubject, setEditingSubject] = useState<ExamSubject | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showDeleteSubjectConfirm, setShowDeleteSubjectConfirm] = useState(false);
  const [examToDelete, setExamToDelete] = useState<string | null>(null);
  const [subjectToDelete, setSubjectToDelete] = useState<string | null>(null);
  const [selectedResultTemplate, setSelectedResultTemplate] = useState<'classic' | 'premium'>('classic');
  const [resultSheetSection, setResultSheetSection] = useState('');
  const [resultSheetGroup, setResultSheetGroup] = useState('');
  const resultSheetSectionRef = useRef('');
  const resultSheetGroupRef = useRef('');
  resultSheetSectionRef.current = resultSheetSection;
  resultSheetGroupRef.current = resultSheetGroup;
  const [marksheetLayoutMode, setMarksheetLayoutMode] = useState<'a4_one' | 'a4_two'>('a4_one');
  const [showDownloadLangModal, setShowDownloadLangModal] = useState(false);
  const [downloadAction, setDownloadAction] = useState<((lang: 'en' | 'bn', templateId?: 'classic' | 'premium', layoutMode?: 'a4_two' | 'a4_one') => Promise<void>) | null>(null);
  const [downloadActionType, setDownloadActionType] = useState<'marksheet' | 'result-sheet' | 'seat-plan' | 'admit-card' | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successTitle, setSuccessTitle] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [modalMode, setModalMode] = useState<'success' | 'error' | 'confirm'>('success');
  const [onConfirm, setOnConfirm] = useState<(() => void) | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [cancelText, setCancelText] = useState('');
  const [showExamSettingsModal, setShowExamSettingsModal] = useState(false);
  const [classAttStatsMap, setClassAttStatsMap] = useState<Record<string, string>>({});
  const [showSmartRemarksModal, setShowSmartRemarksModal] = useState(false);
  const [examRemarksMap, setExamRemarksMap] = useState<Record<string, { full_remark_bn: string; full_remark_en: string }>>({});
  const marksTableScrollRef = useRef<HTMLDivElement | null>(null);
  const saveMarksBarRef = useRef<HTMLDivElement | null>(null);

  const handleSetMeritRankingMode = async (mode: 'gpa_first' | 'total_marks_first' | 'off') => {
    if (!madrasah?.id) return;
    setIsSaving(true);
    try {
      const updatedConfig = {
        ...(madrasah.config_json || {}),
        merit_ranking_mode: mode
      };
      const { error } = await supabase
        .from('institutions')
        .update({ config_json: updatedConfig })
        .eq('id', madrasah.id);

      if (error) throw error;

      if (madrasah.config_json) {
        (madrasah.config_json as any).merit_ranking_mode = mode;
      }

      if (selectedExam) {
        await fetchRanking(selectedExam.id, selectedExam.class_id);
      }
    } catch (err) {
      console.error('Error updating merit ranking mode:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSetOptionalSubjectTotalMode = async (mode: 'exclude' | 'bonus_above_40' | 'include') => {
    if (!madrasah?.id) return;
    setIsSaving(true);
    try {
      const updatedConfig = {
        ...(madrasah.config_json || {}),
        optional_subject_total_mode: mode
      };
      const { error } = await supabase
        .from('institutions')
        .update({ config_json: updatedConfig })
        .eq('id', madrasah.id);

      if (error) throw error;

      if (madrasah.config_json) {
        (madrasah.config_json as any).optional_subject_total_mode = mode;
      }

      if (selectedExam) {
        await fetchRanking(selectedExam.id, selectedExam.class_id);
      }
    } catch (err) {
      console.error('Error updating optional subject total mode:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // Exam Routine Feature States
  const [routineTermGroup, setRoutineTermGroup] = useState<string>('');
  const [selectedRoutineExamId, setSelectedRoutineExamId] = useState<string>('');
  const [selectedRoutineAllExamIds, setSelectedRoutineAllExamIds] = useState<string[]>([]);
  const [selectedMasterClassIds, setSelectedMasterClassIds] = useState<string[]>([]);
  const [customRoutineTitle, setCustomRoutineTitle] = useState<string>('');
  const [routineSelectionMode, setRoutineSelectionMode] = useState<'all' | 'class' | 'saved'>('all');
  const [selectedRoutineClassId, setSelectedRoutineClassId] = useState<string>('');
  const [routineMorningTime, setRoutineMorningTime] = useState<string>('09:00 AM - 12:00 PM');
  const [routineAfternoonTime, setRoutineAfternoonTime] = useState<string>('02:00 PM - 05:00 PM');
  const [routineEveningTime, setRoutineEveningTime] = useState<string>('04:00 PM - 06:00 PM');
  const [routineEveningLabel, setRoutineEveningLabel] = useState<string>('');
  const [showRoutineAfternoon, setShowRoutineAfternoon] = useState<boolean>(true);
  const [showRoutineEvening, setShowRoutineEvening] = useState<boolean>(false);

  const getBanglaNumber = (str: string) => {
    const englishDigits: { [key: string]: string } = { '0': '০', '1': '১', '2': '২', '3': '৩', '4': '৪', '5': '৫', '6': '৬', '7': '৭', '8': '৮', '9': '৯' };
    return str.replace(/[0-9]/g, d => englishDigits[d]);
  };
  const currentYear = new Date().getFullYear().toString();
  const currentYearBn = getBanglaNumber(currentYear);
  const [routineMorningStart, setRoutineMorningStart] = useState<string>('09:00');
  const [routineMorningEnd, setRoutineMorningEnd] = useState<string>('12:00');
  const [routineAfternoonStart, setRoutineAfternoonStart] = useState<string>('14:00');
  const [routineAfternoonEnd, setRoutineAfternoonEnd] = useState<string>('17:00');
  const [routineEveningStart, setRoutineEveningStart] = useState<string>('16:00');
  const [routineEveningEnd, setRoutineEveningEnd] = useState<string>('18:00');
  const routineEveningDisplayLabel = (routineEveningLabel || '').trim() || (lang === 'bn' ? 'সন্ধ্যা' : 'Evening');
  const activeRoutineShiftCount = 1 + (showRoutineAfternoon ? 1 : 0) + (showRoutineEvening ? 1 : 0);
  const [routineStartDate, setRoutineStartDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [routineThemeColor, setRoutineThemeColor] = useState<string>('emerald');
  const [fontScale, setFontScale] = useState<number>(1.2);
  const [routinePrincipalName, setRoutinePrincipalName] = useState<string>('');
  const [routinePrincipalMobile, setRoutinePrincipalMobile] = useState<string>('');
  const [routineInstructions, setRoutineInstructions] = useState<string[]>([
    'পরীক্ষার ১৫ মিনিট পূর্বে আসনে উপস্থিত হতে হবে',
    'অবশ্যই সাথে প্রবেশপত্র আনতে হবে',
    'মোবাইল ও যেকোনো ইলেকট্রনিক ডিভাইস নিষিদ্ধ',
    'পরিষ্কার-পরিচ্ছন্ন ও সুশৃঙ্খলভাবে পরীক্ষা দিতে হবে'
  ]);
  const [routineData, setRoutineData] = useState<any[]>([]);
  const [savedRoutines, setSavedRoutines] = useState<any[]>([]);
  const [isRestoringRoutine, setIsRestoringRoutine] = useState(false);
  const [routineIsPublished, setRoutineIsPublished] = useState<boolean>(true);
  const [editingRoutineId, setEditingRoutineId] = useState<string | null>(null);
  const [editingRoutineName, setEditingRoutineName] = useState<string>('');

  // Load saved routines from config_json
  React.useEffect(() => {
    if ((madrasah?.config_json as any)?.saved_exam_routines) {
      setSavedRoutines((madrasah.config_json as any).saved_exam_routines);
    }
  }, [madrasah?.config_json]);

  // Scaler Hook/Ref for responsive A4 Live Preview
  const previewContainerRef = React.useRef<HTMLDivElement>(null);
  const [previewScale, setPreviewScale] = useState<number>(1);
  const [userZoom, setUserZoom] = useState<number>(1);

  const fetchClassAttendanceStats = async (
    classId: string,
    targetStudentIds?: string[],
    targetAcademicYearId?: string | null
  ) => {
    if (!madrasah) return {};
    try {
      const resolvedStudentIds = (
        targetStudentIds && targetStudentIds.length > 0
          ? targetStudentIds
          : (students || []).map((s: any) => s.id)
      ).filter(Boolean);

      const resolvedYearId =
        targetAcademicYearId ||
        activeYear?.id ||
        madrasah?.config_json?.active_academic_year_id ||
        null;

      const matchesActiveYear = Boolean(
        resolvedYearId && activeYear?.id && String(resolvedYearId) === String(activeYear.id)
      );

      return await fetchExamAttendanceStats({
        supabase,
        institutionId: madrasah.id,
        studentIds: resolvedStudentIds,
        classId,
        academicYearId: resolvedYearId,
        startDate: matchesActiveYear ? activeYear?.start_date : null,
        endDate: matchesActiveYear ? activeYear?.end_date : null,
        includePercentSign: true,
      });
    } catch (err) {
      console.error('Error fetching attendance stats:', err);
      return {};
    }
  };

  const routineThemes = {
    'emerald': { primary: '#013c28', secondary: '#023c28', light: '#E6F4EA', accent: '#EAF7EE' },
    'blue': { primary: '#1e3a8a', secondary: '#1e40af', light: '#eff6ff', accent: '#f8fafc' },
    'slate': { primary: '#334155', secondary: '#475569', light: '#f1f5f9', accent: '#f8fafc' },
    'purple': { primary: '#581c87', secondary: '#6b21a8', light: '#faf5ff', accent: '#fdf4ff' },
    'rose': { primary: '#881337', secondary: '#9f1239', light: '#fff1f2', accent: '#fff5f5' }
  };
  const rtTheme = routineThemes[routineThemeColor as keyof typeof routineThemes] || routineThemes.emerald;

  // Helper to format time for display (removes AM/PM and converts to BN if needed)
  const formatRoutineTime = (timeStr: string) => {
    if (!timeStr) return '';
    // Remove AM, PM, am, pm and any extra spaces
    const cleanTime = timeStr.replace(/\s*(am|pm|AM|PM)\s*/g, '').trim();
    
    if (lang === 'bn') {
      return cleanTime.replace(/\d/g, d => "০১২৩৪৫৬৭৮৯"[parseInt(d)]);
    }
    return cleanTime;
  };

  React.useEffect(() => {
    if (!previewContainerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = entry.contentRect.width;
        // On mobile/narrow screens, allow a slightly larger scale even if it overflows slightly 
        // to improve readability of the small text
        const isMobile = window.innerWidth < 768;
        const targetWidth = 1123; // Landscape width
        // On mobile, try to fit the width more accurately with slight padding
        const s = Math.min(1.2, isMobile ? (width / 1160) : (width / (targetWidth + 40)));
        setPreviewScale(s);
      }
    });
    observer.observe(previewContainerRef.current);
    return () => observer.disconnect();
  }, [activeTab]);

  // Set default Selected Class for Routine
  React.useEffect(() => {
    if (classes.length > 0 && !selectedRoutineClassId) {
      setSelectedRoutineClassId(classes[0].id);
    }
  }, [classes, selectedRoutineClassId]);

  // Dynamic Exam Group Names compiled from existing exams
  const examTermGroups = React.useMemo(() => {
    const groups = new Set<string>();
    exams.forEach(e => {
      const cleaned = e.exam_name.replace(/[0-9]|Class|শ্রেণি|শ্রেণী/g, '').trim();
      if (cleaned) groups.add(cleaned);
    });
    const arr = Array.from(groups);
    return arr.length > 0 ? arr : ['প্রথম সাময়িক', 'অর্ধ-বার্ষিক', 'বার্ষিক'];
  }, [exams]);

  // Set default Term Group
  React.useEffect(() => {
    if (examTermGroups.length > 0 && !routineTermGroup) {
      setRoutineTermGroup(examTermGroups[0]);
    }
  }, [examTermGroups, routineTermGroup]);

  // Update routine times whenever start/end times change
  React.useEffect(() => {
    const formatTime = (time24: string) => {
      const [h, m] = time24.split(':');
      const hour = parseInt(h);
      const ampm = hour >= 12 ? 'PM' : 'AM';
      const h12 = hour % 12 || 12;
      return `${h12.toString().padStart(2, '0')}:${m} ${ampm}`;
    };
    setRoutineMorningTime(`${formatTime(routineMorningStart)} - ${formatTime(routineMorningEnd)}`);
    setRoutineAfternoonTime(`${formatTime(routineAfternoonStart)} - ${formatTime(routineAfternoonEnd)}`);
  }, [routineMorningStart, routineMorningEnd, routineAfternoonStart, routineAfternoonEnd]);

  React.useEffect(() => {
    const formatTime = (time24: string) => {
      const [h, m] = time24.split(':');
      const hour = parseInt(h);
      const ampm = hour >= 12 ? 'PM' : 'AM';
      const h12 = hour % 12 || 12;
      return `${h12.toString().padStart(2, '0')}:${m} ${ampm}`;
    };
    setRoutineEveningTime(`${formatTime(routineEveningStart)} - ${formatTime(routineEveningEnd)}`);
  }, [routineEveningStart, routineEveningEnd]);

  // Automatically fetch / prepare data when active tab is exam-routine or filters update
  React.useEffect(() => {
    if (isRestoringRoutine) return;
    
    const loadRoutineData = async () => {
      try {
        let relevantExams = [];
        
        if (routineSelectionMode === 'class' && selectedRoutineClassId) {
          if (selectedRoutineExamId) {
            const pickedExam = exams.find(e => e.id === selectedRoutineExamId);
            if (pickedExam) relevantExams = [pickedExam];
          } else {
            const classExams = exams.filter(e => e.class_id === selectedRoutineClassId);
            if (classExams.length > 0) {
              relevantExams = [classExams[0]];
            }
          }
        } else {
          const allowedClassIds = selectedMasterClassIds.length > 0 ? new Set(selectedMasterClassIds) : null;
          if (selectedRoutineAllExamIds.length > 0) {
            relevantExams = exams.filter(e =>
              selectedRoutineAllExamIds.includes(e.id) &&
              (!allowedClassIds || allowedClassIds.has(e.class_id))
            );
          } else {
            const classScopedExams = allowedClassIds
              ? exams.filter(e => allowedClassIds.has(e.class_id))
              : exams;
            if (routineTermGroup) {
              const targetTerm = routineTermGroup;
              relevantExams = classScopedExams.filter(e => e.exam_name.includes(targetTerm));
            } else if (allowedClassIds) {
              const latestByClass = new Map<string, Exam>();
              [...classScopedExams]
                .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
                .forEach(e => {
                  if (!latestByClass.has(e.class_id)) latestByClass.set(e.class_id, e);
                });
              relevantExams = Array.from(latestByClass.values());
            } else {
              return;
            }
          }
        }

        if (relevantExams.length === 0) {
          if (routineSelectionMode !== 'all' || routineData.length === 0) {
            setDefaultSampleRoutine();
          }
          return;
        }

        const { data: allSubs, error } = await supabase
          .from('exam_subjects')
          .select('*')
          .in('exam_id', relevantExams.map(e => e.id))
          .order('sort_order', { ascending: true });

        if (error || !allSubs || allSubs.length === 0) {
          if (routineSelectionMode !== 'all' || routineData.length === 0) {
            setDefaultSampleRoutine();
          }
          return;
        }

        const startDate = routineStartDate ? new Date(routineStartDate) : new Date();

        // Get unique sort orders and sort them
        const uniqueSortOrders = Array.from(new Set(allSubs.map(s => s.sort_order || 0))).sort((a, b) => a - b);
        const compiled: any[] = [];
        let currentDate = new Date(startDate);
        const weeklyHolidays = madrasah?.config_json?.weekly_holidays || [5];

        for (const order of uniqueSortOrders) {
          while (weeklyHolidays.includes(currentDate.getDay())) {
            currentDate.setDate(currentDate.getDate() + 1);
          }

          const isoDate = `${currentDate.getFullYear()}-${(currentDate.getMonth() + 1).toString().padStart(2, '0')}-${currentDate.getDate().toString().padStart(2, '0')}`;
          const dateStr = currentDate.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' });
          const dayStr = currentDate.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', { weekday: 'long' });

          const slotSubs = allSubs.filter(s => s.sort_order === order);
          if (slotSubs.length === 0) continue;

          const morningSubjects = slotSubs.map(s => {
            const exam = relevantExams.find(e => e.id === s.exam_id);
            const cls = classes.find(c => c.id === exam?.class_id);
            return {
              classId: cls?.id || '',
              className: cls?.class_name || 'Class',
              subject: s.subject_name
            };
          });

          compiled.push({
            id: crypto.randomUUID(),
            isoDate: isoDate,
            date: dateStr,
            day: dayStr,
            morning: {
              time: routineMorningTime || '09:00 AM - 12:00 PM',
              subjects: morningSubjects
            },
            afternoon: {
              time: routineAfternoonTime || '02:00 PM - 05:00 PM',
              subjects: []
            },
            evening: {
              time: routineEveningTime || '04:00 PM - 06:00 PM',
              subjects: []
            }
          });

          currentDate.setDate(currentDate.getDate() + 1);
        }

        setRoutineData(compiled);
      } catch (err) {
        console.error('Error compiling routine:', err);
        setDefaultSampleRoutine();
      }
    };

    const setDefaultSampleRoutine = () => {
      const compiled: any[] = [];
      const sampleDays = [
        { 
          dayName: lang === 'bn' ? 'শনিবার' : 'Saturday',
          subjects: [
            { classId: 'p', className: lang === 'bn' ? 'প্লে' : 'Play', subject: lang === 'bn' ? 'আরবি' : 'Arabic' },
            { classId: 'n', className: lang === 'bn' ? 'নার্সারি' : 'Nursery', subject: lang === 'bn' ? 'আরবি' : 'Arabic' },
            { classId: '1', className: lang === 'bn' ? 'প্রথম শ্রেণি' : 'Class 1', subject: lang === 'bn' ? 'কুরআন মজিদ' : 'Quran' },
            { classId: '2', className: lang === 'bn' ? 'দ্বিতীয় শ্রেণি' : 'Class 2', subject: lang === 'bn' ? 'কুরআন মজিদ' : 'Quran' },
            { classId: '3', className: lang === 'bn' ? 'তৃতীয় শ্রেণি' : 'Class 3', subject: lang === 'bn' ? 'তাজবীদ ও আকাইদ' : 'Tajweed' }
          ]
        },
        { 
          dayName: lang === 'bn' ? 'রোববার' : 'Sunday',
          subjects: [
            { classId: 'p', className: lang === 'bn' ? 'প্লে' : 'Play', subject: lang === 'bn' ? 'বাংলা' : 'Bangla' },
            { classId: 'n', className: lang === 'bn' ? 'নার্সারি' : 'Nursery', subject: lang === 'bn' ? 'বাংলা' : 'Bangla' },
            { classId: '1', className: lang === 'bn' ? 'প্রথম শ্রেণি' : 'Class 1', subject: lang === 'bn' ? 'সহজ বাংলা' : 'Bangla' },
            { classId: '2', className: lang === 'bn' ? 'দ্বিতীয় শ্রেণি' : 'Class 2', subject: lang === 'bn' ? 'সহজ বাংলা' : 'Bangla' },
            { classId: '3', className: lang === 'bn' ? 'তৃতীয় শ্রেণি' : 'Class 3', subject: lang === 'bn' ? 'বাংলা সাহিত্য' : 'Bangla Literature' }
          ]
        },
        { 
          dayName: lang === 'bn' ? 'সোমবার' : 'Monday',
          subjects: [
            { classId: 'p', className: lang === 'bn' ? 'প্লে' : 'Play', subject: lang === 'bn' ? 'ইংরেজি' : 'English' },
            { classId: 'n', className: lang === 'bn' ? 'নার্সারি' : 'Nursery', subject: lang === 'bn' ? 'ইংরেজি' : 'English' },
            { classId: '1', className: lang === 'bn' ? 'প্রথম শ্রেণি' : 'Class 1', subject: lang === 'bn' ? 'ইংরেজি' : 'English' },
            { classId: '2', className: lang === 'bn' ? 'দ্বিতীয় শ্রেণি' : 'Class 2', subject: lang === 'bn' ? 'ইংরেজি' : 'English' },
            { classId: '3', className: lang === 'bn' ? 'তৃতীয় শ্রেণি' : 'Class 3', subject: lang === 'bn' ? 'ইংরেজী ব্যাকরণ' : 'Grammar' }
          ]
        },
        { 
          dayName: lang === 'bn' ? 'মঙ্গলবার' : 'Tuesday',
          subjects: [
            { classId: 'p', className: lang === 'bn' ? 'প্লে' : 'Play', subject: lang === 'bn' ? 'গণিত' : 'Math' },
            { classId: 'n', className: lang === 'bn' ? 'নার্সারি' : 'Nursery', subject: lang === 'bn' ? 'গণিত' : 'Math' },
            { classId: '1', className: lang === 'bn' ? 'প্রথম শ্রেণি' : 'Class 1', subject: lang === 'bn' ? 'এসো অংক শিখি' : 'Math' },
            { classId: '2', className: lang === 'bn' ? 'দ্বিতীয় শ্রেণি' : 'Class 2', subject: lang === 'bn' ? 'এসো অংক শিখি' : 'Math' },
            { classId: '3', className: lang === 'bn' ? 'তৃতীয় শ্রেণি' : 'Class 3', subject: lang === 'bn' ? 'গণিত ও বিজ্ঞান' : 'Math' }
          ]
        },
        { 
          dayName: lang === 'bn' ? 'বুধবার' : 'Wednesday',
          subjects: [
            { classId: 'p', className: lang === 'bn' ? 'প্লে' : 'Play', subject: lang === 'bn' ? 'দ্বীনিয়্যাত' : 'Deeniyat' },
            { classId: 'n', className: lang === 'bn' ? 'নার্সারি' : 'Nursery', subject: lang === 'bn' ? 'দ্বীনিয়্যাত' : 'Deeniyat' },
            { classId: '1', className: lang === 'bn' ? 'প্রথম শ্রেণি' : 'Class 1', subject: lang === 'bn' ? 'আকাঈদ ও ফিকাহ' : 'Aqaid' },
            { classId: '2', className: lang === 'bn' ? 'দ্বিতীয় শ্রেণি' : 'Class 2', subject: lang === 'bn' ? 'আকাঈদ ও ফিকাহ' : 'Aqaid' },
            { classId: '3', className: lang === 'bn' ? 'তৃতীয় শ্রেণি' : 'Class 3', subject: lang === 'bn' ? 'সীরাতুন্নবী' : 'Seerat' }
          ]
        }
      ];

      const getSampleMorningSubjects = (subs: any[]) => {
        if (routineSelectionMode === 'all') {
          return subs;
        }
        const selectedClassName = classes.find(c => c.id === selectedRoutineClassId)?.class_name || '';
        const matched = subs.find(sub => 
          sub.className.includes(selectedClassName) || 
          selectedClassName.includes(sub.className)
        );
        if (matched) {
          return [matched];
        } else {
          return [{ className: selectedClassName || 'Class 1', subject: subs[0]?.subject || (lang === 'bn' ? 'আরবি' : 'Arabic') }];
        }
      };

      let initialDate = routineStartDate ? new Date(routineStartDate) : new Date();
      let runDate = new Date(initialDate);
      const weeklyHolidays = madrasah?.config_json?.weekly_holidays || [5];
      sampleDays.forEach((sd) => {
        while (weeklyHolidays.includes(runDate.getDay())) {
          runDate.setDate(runDate.getDate() + 1);
        }

        const dateStr = runDate.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const isoDate = `${runDate.getFullYear()}-${(runDate.getMonth() + 1).toString().padStart(2, '0')}-${runDate.getDate().toString().padStart(2, '0')}`;
        
        compiled.push({
          id: crypto.randomUUID(),
          isoDate: isoDate,
          date: dateStr,
          day: sd.dayName,
          morning: {
            time: routineMorningTime || '09:00 AM - 12:00 PM',
            subjects: getSampleMorningSubjects(sd.subjects)
          },
          afternoon: {
            time: routineAfternoonTime || '02:00 PM - 05:00 PM',
            subjects: []
          },
          evening: {
            time: routineEveningTime || '04:00 PM - 06:00 PM',
            subjects: []
          }
        });

        runDate.setDate(runDate.getDate() + 1);
      });

      setRoutineData(compiled);
    };

    loadRoutineData();
  }, [routineTermGroup, exams, classes, routineMorningTime, routineAfternoonTime, lang, routineSelectionMode, selectedRoutineClassId, selectedRoutineExamId, selectedRoutineAllExamIds, selectedMasterClassIds]);

  // Automated name of the active exam
  const activeExamName = React.useMemo(() => {
    if (customRoutineTitle && customRoutineTitle.trim() !== '') {
      return customRoutineTitle.trim();
    }
    if (routineSelectionMode === 'class' && selectedRoutineClassId) {
      if (selectedRoutineExamId) {
        const pickedExam = exams.find(e => e.id === selectedRoutineExamId);
        if (pickedExam) return pickedExam.exam_name;
      }
      const classExams = exams.filter(e => e.class_id === selectedRoutineClassId);
      if (classExams.length > 0) {
        return classExams[0].exam_name;
      }
      const selectedClass = classes.find(c => c.id === selectedRoutineClassId);
      if (selectedClass) {
        return lang === 'bn' 
          ? `${selectedClass.class_name} পরীক্ষা` 
          : `${selectedClass.class_name} Exam`;
      }
    }
    
    if (routineTermGroup) {
      const matched = exams.find(e => {
        const cleaned = e.exam_name.replace(/[0-9]|Class|শ্রেণি|শ্রেণী/g, '').trim();
        return cleaned.includes(routineTermGroup) || routineTermGroup.includes(cleaned);
      });
      if (matched) {
        return matched.exam_name.replace(/Class\s*\d+|Class\s*[a-zA-Z]+|\d+\s*শ্রেণি|\d+\s*শ্রেণী|শ্রেণি\s*\d+|শ্রেণী\s*\d+|প্লে|নার্সারি|প্রথম|দ্বিতীয়|তৃতীয়|চতুর্থ|পঞ্চম|ষষ্ঠ|সপ্তম|অষ্টম|নবম|দশম/g, '').trim();
      }
    }
    if (exams.length > 0) {
      return exams[0].exam_name.replace(/Class\s*\d+|Class\s*[a-zA-Z]+|\d+\s*শ্রেণি|\d+\s*শ্রেণী|শ্রেণি\s*\d+|শ্রেণী\s*\d+|প্লে|নার্সারি|প্রথম|দ্বিতীয়|তৃতীয়|চতুর্থ|পঞ্চম|ষষ্ঠ|সপ্তম|অষ্টম|নবম|দশম/g, '').trim();
    }
    return lang === 'bn' ? 'বার্ষিক পরীক্ষা' : 'Annual Exam';
  }, [routineSelectionMode, selectedRoutineClassId, exams, routineTermGroup, classes, lang, customRoutineTitle, selectedRoutineExamId]);

  // Compute display classes for routine mode
  const routineDisplayClasses = React.useMemo(() => {
    if (classes.length === 0) return [];
    if (routineSelectionMode === 'all') {
      if (selectedMasterClassIds.length > 0) {
        const filtered = classes.filter(c => selectedMasterClassIds.includes(c.id));
        if (filtered.length > 0) return filtered;
      }
      if (selectedRoutineAllExamIds.length > 0) {
        const filtered = classes.filter(c =>
          selectedRoutineAllExamIds.some(examId => exams.find(e => e.id === examId)?.class_id === c.id)
        );
        if (filtered.length > 0) return filtered;
      }
    }
    return classes;
  }, [classes, routineSelectionMode, selectedMasterClassIds, selectedRoutineAllExamIds, exams]);

  const handleAddRoutineDay = () => {
    const lastDay = routineData[routineData.length - 1];
    let nextDate = new Date();
    if (lastDay && lastDay.isoDate) {
      nextDate = new Date(lastDay.isoDate);
      nextDate.setDate(nextDate.getDate() + 1);
    }
    
    const weeklyHolidays = madrasah?.config_json?.weekly_holidays || [5];
    while (weeklyHolidays.includes(nextDate.getDay())) {
      nextDate.setDate(nextDate.getDate() + 1);
    }
    
    const isoDate = `${nextDate.getFullYear()}-${(nextDate.getMonth() + 1).toString().padStart(2, '0')}-${nextDate.getDate().toString().padStart(2, '0')}`;
    const dateStr = nextDate.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const dayStr = nextDate.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', { weekday: 'long' });
    
    const newRow = {
      id: crypto.randomUUID(),
      isoDate,
      date: dateStr,
      day: dayStr,
      morning: { 
        time: routineMorningTime || '09:00 AM - 12:00 PM', 
        subjects: [] 
      },
      afternoon: { 
        time: routineAfternoonTime || '02:00 PM - 05:00 PM', 
        subjects: [] 
      },
      evening: {
        time: routineEveningTime || '04:00 PM - 06:00 PM',
        subjects: []
      }
    };
    if (routineSelectionMode === 'class') {
      newRow.morning.subjects = [{ 
        classId: selectedRoutineClassId, 
        className: classes.find(c => c.id === selectedRoutineClassId)?.class_name || 'Class', 
        subject: '' 
      }];
    }
    setRoutineData([...routineData, newRow]);
  };

  const handleRemoveRoutineDay = (id: string) => {
    setRoutineData(prev => prev.filter(d => d.id !== id));
  };

  const handleCreateNewRoutine = () => {
    setEditingRoutineId(null);
    setEditingRoutineName('');
    setCustomRoutineTitle('');
    setSelectedMasterClassIds([]);
    setSelectedRoutineAllExamIds([]);
  };

  const saveRoutineToDB = async (saveAsNew: boolean = false) => {
    if (!madrasah) return;
    try {
      const isUpdating = !saveAsNew && Boolean(editingRoutineId);
      const currentConfig = madrasah.config_json || {};
      const existingRoutines: any[] = (currentConfig as any).saved_exam_routines || [];
      const existingRoutine = isUpdating ? existingRoutines.find((r: any) => r.id === editingRoutineId) : null;
      
      const routineId = isUpdating && existingRoutine ? existingRoutine.id : Date.now().toString();

      const payload = {
        id: routineId,
        name: customRoutineTitle || activeExamName || (lang === 'bn' ? 'পরীক্ষার রুটিন' : 'Exam Routine'),
        createdAt: existingRoutine?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        is_published: routineIsPublished,
        routineData,
        routineInstructions,
        routineMorningTime,
        routineAfternoonTime,
        routineEveningTime,
        routineEveningLabel,
        routineThemeColor,
        fontScale: fontScale || 1.2,
        activeExamName,
        routineStartDate,
        showRoutineAfternoon,
        showRoutineEvening,
        routineSelectionMode,
        selectedRoutineClassId,
        customRoutineTitle,
        routineMorningStart,
        routineMorningEnd,
        routineAfternoonStart,
        routineAfternoonEnd,
        routineEveningStart,
        routineEveningEnd,
        routinePrincipalName,
        routinePrincipalMobile,
        selectedRoutineExamId,
        selectedRoutineAllExamIds,
        selectedMasterClassIds,
        routineTermGroup
      };

      let updatedRoutines: any[];
      if (isUpdating && existingRoutines.some((r: any) => r.id === routineId)) {
        updatedRoutines = existingRoutines.map((r: any) => r.id === routineId ? payload : r);
      } else {
        updatedRoutines = [...existingRoutines, payload];
      }

      const updatedConfig = { ...currentConfig, saved_exam_routines: updatedRoutines };

      const { error } = await supabase
        .from('institutions')
        .update({ config_json: updatedConfig })
        .eq('id', madrasah.id);

      if (error) throw error;
      setSavedRoutines(updatedRoutines);
      // We also update the madrasah prop config_json contextually to keep UI in sync without reload
      if (madrasah.config_json) {
        (madrasah.config_json as any).saved_exam_routines = updatedRoutines;
      }
      
      setEditingRoutineId(routineId);
      setEditingRoutineName(payload.name);

      setSuccessTitle(
        isUpdating 
          ? (lang === 'bn' ? 'রুটিন আপডেট হয়েছে' : 'Routine Updated') 
          : (lang === 'bn' ? 'রুটিন সেভ হয়েছে' : 'Routine Saved')
      );
      setSuccessMessage(
        isUpdating 
          ? (lang === 'bn' ? 'আপনার পরীক্ষার রুটিনটি সফলভাবে আপডেট করা হয়েছে।' : 'Your exam routine has been successfully updated.')
          : (lang === 'bn' ? 'আপনার পরীক্ষার রুটিনটি সফলভাবে সার্ভারে সংরক্ষিত হয়েছে।' : 'Your exam routine has been successfully saved to the server.')
      );
      setModalMode('success');
      setShowSuccessModal(true);
    } catch (err) {
      console.error('Error saving routine:', err);
      setSuccessTitle(lang === 'bn' ? 'সমস্যা হয়েছে' : 'Error Occurred');
      setSuccessMessage(lang === 'bn' ? 'রুটিন সেভ করতে সমস্যা হয়েছে। দয়া করে আবার চেষ্টা করুন।' : 'Failed to save routine. Please try again.');
      setModalMode('error');
      setShowSuccessModal(true);
    }
  };

  const loadRoutineFromDB = (routine: any) => {
    setIsRestoringRoutine(true);
    setEditingRoutineId(routine.id);
    setEditingRoutineName(routine.name || routine.customRoutineTitle || (lang === 'bn' ? 'পরীক্ষার রুটিন' : 'Exam Routine'));

    if (routine.routineData) setRoutineData(routine.routineData);
    if (routine.routineInstructions) setRoutineInstructions(routine.routineInstructions);
    if (routine.routineMorningTime) setRoutineMorningTime(routine.routineMorningTime);
    if (routine.routineAfternoonTime) setRoutineAfternoonTime(routine.routineAfternoonTime);
    setRoutineEveningTime(routine.routineEveningTime || '04:00 PM - 06:00 PM');
    setRoutineEveningLabel(routine.routineEveningLabel || '');
    if (routine.routineThemeColor) setRoutineThemeColor(routine.routineThemeColor);
    if (routine.fontScale) setFontScale(routine.fontScale);
    if (routine.customRoutineTitle) setCustomRoutineTitle(routine.customRoutineTitle);
    else if (routine.activeExamName && routine.routineSelectionMode === 'all') setCustomRoutineTitle(routine.activeExamName);
    if (routine.routineStartDate) setRoutineStartDate(routine.routineStartDate);
    if (routine.showRoutineAfternoon !== undefined) setShowRoutineAfternoon(routine.showRoutineAfternoon);
    setShowRoutineEvening(Boolean(routine.showRoutineEvening));
    if (routine.routineSelectionMode) setRoutineSelectionMode(routine.routineSelectionMode);
    if (routine.selectedRoutineClassId) setSelectedRoutineClassId(routine.selectedRoutineClassId);
    
    // Additional fields for complete restore
    if (routine.routineMorningStart) setRoutineMorningStart(routine.routineMorningStart);
    if (routine.routineMorningEnd) setRoutineMorningEnd(routine.routineMorningEnd);
    if (routine.routineAfternoonStart) setRoutineAfternoonStart(routine.routineAfternoonStart);
    if (routine.routineAfternoonEnd) setRoutineAfternoonEnd(routine.routineAfternoonEnd);
    setRoutineEveningStart(routine.routineEveningStart || '16:00');
    setRoutineEveningEnd(routine.routineEveningEnd || '18:00');
    if (routine.routinePrincipalName) setRoutinePrincipalName(routine.routinePrincipalName);
    if (routine.routinePrincipalMobile) setRoutinePrincipalMobile(routine.routinePrincipalMobile);
    if (routine.selectedRoutineExamId) setSelectedRoutineExamId(routine.selectedRoutineExamId);
    setSelectedRoutineAllExamIds(Array.isArray(routine.selectedRoutineAllExamIds) ? routine.selectedRoutineAllExamIds : []);
    setSelectedMasterClassIds(Array.isArray(routine.selectedMasterClassIds) ? routine.selectedMasterClassIds : []);
    if (routine.routineTermGroup) setRoutineTermGroup(routine.routineTermGroup);
    if (routine.is_published !== undefined) setRoutineIsPublished(Boolean(routine.is_published));

    setSuccessTitle(lang === 'bn' ? 'রুটিন লোড হয়েছে' : 'Routine Loaded');
    setSuccessMessage(lang === 'bn' ? `"${routine.name || 'রুটিন'}" সফলভাবে লোড হয়েছে। পরিবর্তন করে 'রুটিন আপডেট' চাপলে এটিই আপডেট হবে।` : `"${routine.name || 'Routine'}" has been loaded. Clicking 'Update Routine' will update this routine.`);
    setModalMode('success');
    setShowSuccessModal(true);

    // Release the lock after a delay to ensure effects have finished triggering
    setTimeout(() => {
      setIsRestoringRoutine(false);
    }, 500);
  };

  const toggleRoutinePublish = async (id: string, currentPublished: boolean) => {
    if (!madrasah) return;
    try {
      const currentConfig = madrasah.config_json || {};
      const updatedRoutines = ((currentConfig as any).saved_exam_routines || []).map((r: any) => {
        if (r.id === id) {
          return { ...r, is_published: !currentPublished };
        }
        return r;
      });
      const updatedConfig = { ...currentConfig, saved_exam_routines: updatedRoutines };

      const { error } = await supabase
        .from('institutions')
        .update({ config_json: updatedConfig })
        .eq('id', madrasah.id);

      if (error) throw error;
      setSavedRoutines(updatedRoutines);
      if (madrasah.config_json) {
        (madrasah.config_json as any).saved_exam_routines = updatedRoutines;
      }
    } catch (err) {
      console.error('Error toggling routine publish status:', err);
    }
  };

  const deleteRoutineFromDB = async (id: string) => {
    if (!madrasah) return;
    
    setModalMode('confirm');
    setSuccessTitle(lang === 'bn' ? 'মুছে ফেলতে নিশ্চিত?' : 'Confirm Delete');
    setSuccessMessage(lang === 'bn' ? 'আপনি কি রুটিনটি মুছে ফেলতে নিশ্চিত?' : 'Are you sure you want to delete this routine?');
    setConfirmText(lang === 'bn' ? 'মুছে ফেলুন' : 'Delete');
    setCancelText(lang === 'bn' ? 'বাতিল' : 'Cancel');
    
    setOnConfirm(() => async () => {
      try {
        const currentConfig = madrasah.config_json || {};
        const updatedRoutines = ((currentConfig as any).saved_exam_routines || []).filter((r: any) => r.id !== id);
        const updatedConfig = { ...currentConfig, saved_exam_routines: updatedRoutines };

        const { error } = await supabase
          .from('institutions')
          .update({ config_json: updatedConfig })
          .eq('id', madrasah.id);

        if (error) throw error;
        setSavedRoutines(updatedRoutines);
        if (madrasah.config_json) {
          (madrasah.config_json as any).saved_exam_routines = updatedRoutines;
        }
        
        if (id === editingRoutineId) {
          setEditingRoutineId(null);
          setEditingRoutineName('');
        }
        
        setSuccessTitle(lang === 'bn' ? 'রুটিন মুছে ফেলা হয়েছে' : 'Routine Deleted');
        setSuccessMessage(lang === 'bn' ? 'রুটিনটি সফলভাবে তালিকা থেকে সরিয়ে ফেলা হয়েছে।' : 'The routine has been successfully removed from the list.');
        setModalMode('success');
        setShowSuccessModal(true);
      } catch (err) {
        console.error('Error deleting routine:', err);
        setSuccessTitle(lang === 'bn' ? 'মুছে ফেলা যায়নি' : 'Delete Failed');
        setSuccessMessage(lang === 'bn' ? 'রুটিন মুছতে সমস্যা হয়েছে।' : 'Failed to delete routine.');
        setModalMode('error');
        setShowSuccessModal(true);
      }
    });

    setShowSuccessModal(true);
  };

  const formatExamRoutineTitle = (customTitle?: string, fallbackExamName?: string) => {
    const isBn = lang === 'bn';
    const yearBn = currentYearBn || '২০২৬';
    const yearEn = currentYear || '2026';
    const yearBnWithIng = yearBn.includes('ইং') ? yearBn : `${yearBn} ইং`;
    const userVal = (customTitle || '').trim();

    if (userVal) {
      if (userVal.includes('সময়সূচী') || userVal.includes('সময়সূচি') || userVal.toLowerCase().includes('schedule')) {
        if (!userVal.includes(yearBn) && !userVal.includes(yearEn)) {
          return `${userVal} ${isBn ? yearBnWithIng : yearEn}`;
        }
        if (isBn && !userVal.includes('ইং')) {
          return `${userVal} ইং`;
        }
        return userVal;
      }
      const cleanVal = userVal.replace(/\s*(?:[০-৯]{4}|20\d{2})(?:\s*ইং)?\s*/g, ' ').replace(/\s*ইং\s*$/g, '').trim();
      return isBn ? `${cleanVal} সময়সূচী ${yearBnWithIng}` : `${cleanVal} Schedule ${yearEn}`;
    }

    const base = (fallbackExamName || '').trim();
    if (base && base !== 'বেফাক পরীক্ষা' && base !== 'বার্ষিক পরীক্ষা' && base !== 'Annual Exam' && base !== 'Befaq Exam' && base !== 'পরীক্ষার রুটিন' && base !== 'বেফাক পরীক্ষার রুটিন') {
      if (base.includes('সময়সূচী') || base.includes('সময়সূচি') || base.toLowerCase().includes('schedule')) {
        if (!base.includes(yearBn) && !base.includes(yearEn)) {
          return `${base} ${isBn ? yearBnWithIng : yearEn}`;
        }
        if (isBn && !base.includes('ইং')) {
          return `${base} ইং`;
        }
        return base;
      }
      const cleanBase = base.replace(/\s*(?:[০-৯]{4}|20\d{2})(?:\s*ইং)?\s*/g, ' ').replace(/\s*ইং\s*$/g, '').trim();
      return isBn ? `${cleanBase} সময়সূচী ${yearBnWithIng}` : `${cleanBase} Schedule ${yearEn}`;
    }

    // Default: "পরীক্ষা সময়সূচী ২০২৬ ইং"
    return isBn ? `পরীক্ষা সময়সূচী ${yearBnWithIng}` : `Exam Schedule ${yearEn}`;
  };

  const handleDownloadCustomExamRoutine = async () => {
    setIsDownloading(true);
    try {
      const examTitle = formatExamRoutineTitle(customRoutineTitle, activeExamName);

      await generateExamRoutinePDF(
        {
          ...madrasah,
          phone: routinePrincipalMobile || madrasah?.phone || ''
        } as any, 
        examTitle, 
        routineData, 
        lang,
        {
          routineSelectionMode: routineSelectionMode as any,
          selectedRoutineClassId,
          classesList: routineDisplayClasses,
          routineMorningTime,
          routineAfternoonTime,
          routineEveningTime,
          routineEveningLabel,
          routineInstructions,
          routinePrincipalName,
          routinePrincipalMobile,
          showRoutineAfternoon,
          showRoutineEvening,
          examYear: currentYear,
          themeColor: routineThemeColor,
          fontScale: fontScale || 1.2
        }
      );
    } catch (err) {
      console.error(err);
    } finally {
      setIsDownloading(false);
    }
  };

  // Dynamic configuration helper
  const config = React.useMemo(() => {
    let conf = madrasah?.config_json as any;
    if (typeof conf === 'string') {
      try {
        conf = JSON.parse(conf);
      } catch (e) {
        conf = {};
      }
    }
    return (typeof conf === 'object' && conf !== null) ? conf : {};
  }, [madrasah]);

  const resolveExamResultSystem = React.useCallback((examObj?: any, explicitClassId?: string): string => {
    const cId = explicitClassId || examObj?.class_id || selectedExam?.class_id || selectedClassId;
    const targetExam = examObj ?? selectedExam;
    const classEngine = cId ? config?.class_result_engines?.[cId] : undefined;
    const resolved = resolveResultEngine(
      targetExam ? { ...targetExam, class_id: cId } : { class_id: cId },
      madrasah,
      cId
    );
    if (resolved.isBefaq) return 'befaq';
    if (resolved.isHighSchool) return 'high_school';
    if (
      config.result_system === 'grading_optional' &&
      (!classEngine || classEngine === 'school' || classEngine === 'gpa' || classEngine === 'grading_optional')
    ) {
      return 'grading_optional';
    }
    return config.result_system === 'high_school' ? 'grading' : (config.result_system || 'grading');
  }, [config, madrasah, selectedExam, selectedClassId]);

  const resultSystem = React.useMemo(
    () => resolveExamResultSystem(selectedExam, selectedClassId || selectedExam?.class_id),
    [resolveExamResultSystem, selectedExam, selectedClassId]
  );

  // Dynamic module configuration
  const modules = React.useMemo(() => {
    return {
      attendance: config.modules?.attendance ?? true,
      results: config.modules?.results ?? true,
      admit_card: config.modules?.admit_card ?? true,
      seat_plan: config.modules?.seat_plan ?? true,
      accounting: config.modules?.accounting ?? true,
      academic_year_promotion: config.modules?.academic_year_promotion ?? true,
      voice_broadcast: config.modules?.voice_broadcast ?? true,
      sms: config.modules?.sms ?? true,
      exam_routine: config.modules?.exam_routine ?? true,
    };
  }, [config]);

  // Form states
  const [examName, setExamName] = useState('');
  const [examDate, setExamDate] = useState(activeYear?.start_date || new Date().toISOString().split('T')[0]);
  const [classId, setClassId] = useState('');
  const [isPublished, setIsPublished] = useState(false);
  const [subName, setSubName] = useState('');
  const [fullMarks, setFullMarks] = useState('100');
  const [passMarks, setPassMarks] = useState('33');
  const [cqFullMarks, setCqFullMarks] = useState('');
  const [mcqFullMarks, setMcqFullMarks] = useState('');
  const [practicalFullMarks, setPracticalFullMarks] = useState('');
  const [ctFullMarks, setCtFullMarks] = useState('');
  const [cqPassMarks, setCqPassMarks] = useState('');
  const [mcqPassMarks, setMcqPassMarks] = useState('');
  const [practicalPassMarks, setPracticalPassMarks] = useState('');
  const [ctPassMarks, setCtPassMarks] = useState('');
  const [pairWithId, setPairWithId] = useState<string>('');
  const [sortOrder, setSortOrder] = useState('0');
  const [isOptional, setIsOptional] = useState(false);

  const handleComponentFullMarkChange = (
    field: 'cq' | 'mcq' | 'pr' | 'ct',
    value: string
  ) => {
    const nextCq = field === 'cq' ? value : cqFullMarks;
    const nextMcq = field === 'mcq' ? value : mcqFullMarks;
    const nextPr = field === 'pr' ? value : practicalFullMarks;
    const nextCt = field === 'ct' ? value : ctFullMarks;

    if (field === 'cq') setCqFullMarks(value);
    else if (field === 'mcq') setMcqFullMarks(value);
    else if (field === 'pr') setPracticalFullMarks(value);
    else setCtFullMarks(value);

    const componentSum =
      (parseInt(nextCq, 10) || 0) +
      (parseInt(nextMcq, 10) || 0) +
      (parseInt(nextPr, 10) || 0) +
      (parseInt(nextCt, 10) || 0);

    if (componentSum > 0) {
      const prevTotal = parseInt(fullMarks, 10);
      const prevAutoPass = !isNaN(prevTotal) && prevTotal > 0 ? String(getComponentPassMark(prevTotal)) : '';
      setFullMarks(String(componentSum));
      const currPass = parseInt(passMarks, 10);
      if (passMarks === '' || passMarks === prevAutoPass || (!isNaN(currPass) && currPass > componentSum)) {
        setPassMarks(String(getComponentPassMark(componentSum)));
      }
    }
  };

  // High School Student-wise 4th / Optional Subject State
  const [showHighSchool4thSubModal, setShowHighSchool4thSubModal] = useState(false);
  const [selectedExamFor4thSub, setSelectedExamFor4thSub] = useState<Exam | null>(null);
  const [studentsFor4thSub, setStudentsFor4thSub] = useState<Student[]>([]);
  const [subjectsFor4thSub, setSubjectsFor4thSub] = useState<ExamSubject[]>([]);
  const [student4thSubMap, setStudent4thSubMap] = useState<Record<string, string>>({});
  const [bulk4thSubSelect, setBulk4thSubSelect] = useState<string>('');
  const [saving4thSub, setSaving4thSub] = useState(false);
  const [subFilterText, setSubFilterText] = useState('');

  // Helper to determine if a subject is optional for a specific student in High School
  const getIsSubjectOptionalForStudent = (
    studentId: string,
    subjectId: string,
    examId?: string,
    classId?: string,
    fallbackIsOptional?: boolean
  ): boolean => {
    const eId = examId || selectedExam?.id;
    const cId = classId || selectedExam?.class_id || selectedClassId;
    const localResultSystem = resolveExamResultSystem(
      eId && selectedExam?.id === eId ? selectedExam : { id: eId, class_id: cId },
      cId
    );
    if (localResultSystem !== 'high_school') {
      return localResultSystem === 'grading_optional' ? !!fallbackIsOptional : false;
    }
    const studentOptSubId = (eId ? config?.exam_student_optional_subjects?.[eId]?.[studentId] : undefined)
      ?? (cId ? config?.class_student_optional_subjects?.[cId]?.[studentId] : undefined);

    if (studentOptSubId !== undefined) {
      return studentOptSubId === subjectId;
    }
    return !!fallbackIsOptional;
  };

  const handleOpen4thSubModal = async (exam: Exam) => {
    setSelectedExamFor4thSub(exam);
    setLoading(true);
    try {
      // 1. Fetch subjects if needed
      let curSubjects = subjects;
      if (selectedExam?.id !== exam.id || subjects.length === 0) {
        const { data: subsData } = await supabase
          .from('exam_subjects')
          .select('*')
          .eq('exam_id', exam.id)
          .order('sort_order', { ascending: true });
        if (subsData) {
          curSubjects = subsData;
        }
      }
      setSubjectsFor4thSub(curSubjects);

      // 2. Fetch students for this exam's class (including promoted historical students)
      let curStudents = students;
      if (!selectedClassId || selectedClassId !== exam.class_id || students.length === 0) {
        const { data: markIdRows } = await supabase
          .from('exam_marks')
          .select('student_id')
          .eq('exam_id', exam.id);
        const markStudentIds = Array.from(
          new Set((markIdRows || []).map((r: any) => r?.student_id).filter(Boolean).map(String))
        );
        const configActiveYearId = madrasah?.config_json?.active_academic_year_id;
        const targetYearId = (exam as any)?.academic_year_id || activeYear?.id || configActiveYearId || null;
        const resolvedClassName = exam.classes?.class_name || classes.find(c => c.id === exam.class_id)?.class_name || '';
        curStudents = await resolveExamStudents({
          supabase,
          institutionId: madrasah!.id,
          classId: exam.class_id,
          className: resolvedClassName,
          academicYearId: targetYearId,
          isActiveYear: isAcademicYearActive(targetYearId, activeYear, configActiveYearId),
          markStudentIds
        });
      }
      setStudentsFor4thSub(curStudents);

      // 3. Load existing mapping from madrasah.config_json
      const examMap = (madrasah?.config_json as any)?.exam_student_optional_subjects?.[exam.id] || {};
      const classMap = (madrasah?.config_json as any)?.class_student_optional_subjects?.[exam.class_id] || {};

      const initialMap: Record<string, string> = {};
      curStudents.forEach((std: any) => {
        if (examMap[std.id] !== undefined) {
          initialMap[std.id] = examMap[std.id];
        } else if (classMap[std.id] !== undefined) {
          initialMap[std.id] = classMap[std.id];
        } else {
          // If a subject already has is_optional true, set as default
          const defaultOpt = curSubjects.find((s: any) => s.is_optional);
          initialMap[std.id] = defaultOpt ? defaultOpt.id : '';
        }
      });

      setStudent4thSubMap(initialMap);
      setBulk4thSubSelect('');
      setSubFilterText('');
      setShowHighSchool4thSubModal(true);
    } catch (err) {
      console.error('Error opening 4th subject modal:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSave4thSubMap = async () => {
    if (!selectedExamFor4thSub || !madrasah) return;
    setSaving4thSub(true);
    try {
      const examId = selectedExamFor4thSub.id;
      const cId = selectedExamFor4thSub.class_id;

      const { data: instData } = await supabase.from('institutions').select('config_json').eq('id', madrasah.id).single();
      const currentConfig = instData?.config_json || madrasah.config_json || {};

      const updatedExamMap = {
        ...(currentConfig.exam_student_optional_subjects || {}),
        [examId]: student4thSubMap
      };

      const updatedClassMap = {
        ...(currentConfig.class_student_optional_subjects || {}),
        [cId]: student4thSubMap
      };

      const updatedConfig = {
        ...currentConfig,
        exam_student_optional_subjects: updatedExamMap,
        class_student_optional_subjects: updatedClassMap
      };

      const { error: configError } = await supabase.from('institutions').update({ config_json: updatedConfig }).eq('id', madrasah.id);
      if (configError) throw configError;

      // Update in-memory madrasah.config_json
      if (madrasah.config_json) {
        (madrasah.config_json as any).exam_student_optional_subjects = updatedExamMap;
        (madrasah.config_json as any).class_student_optional_subjects = updatedClassMap;
      }

      // If we are currently viewing this exam, re-calculate ranking and marks view
      if (selectedExam && selectedExam.id === examId) {
        await fetchRanking(examId, cId);
      }

      setShowHighSchool4thSubModal(false);
      setModalMode('success');
      setSuccessTitle(lang === 'bn' ? '৪র্থ বিষয় সংরক্ষিত হয়েছে!' : '4th Subjects Saved!');
      setSuccessMessage(lang === 'bn' ? 'শিক্ষার্থীদের ৪র্থ বিষয় সফলভাবে নির্ধারিত হয়েছে এবং রেজাল্ট ইঞ্জিন আপডেট করা হয়েছে।' : 'Student 4th subjects have been successfully assigned and result calculations updated.');
      setShowSuccessModal(true);
    } catch (err: any) {
      console.error('Error saving 4th subject map:', err);
      alert(lang === 'bn' ? 'সংরক্ষণে ব্যর্থ: ' + (err.message || '') : 'Failed to save: ' + (err.message || ''));
    } finally {
      setSaving4thSub(false);
    }
  };

  useEffect(() => {
    if (madrasah) {
      fetchClasses();
    }
  }, [madrasah?.id]);

  useEffect(() => {
    if (madrasah) {
      if (activeTab === 'exam-routine') {
        fetchExams(routineSelectionMode === 'all' ? null : selectedRoutineClassId);
      } else if (activeTab === 'seat-plan') {
        fetchExams(null);
      } else if (selectedClassId) {
        fetchExams(selectedClassId);
      }
    }
  }, [madrasah?.id, selectedClassId, view, activeTab, selectedRoutineClassId, routineSelectionMode, activeYear?.id]);

  const fetchExams = async (targetClassId?: string | null) => {
    if (!madrasah) return;
    const activeYearId = activeYear?.id || madrasah?.config_json?.active_academic_year_id;
    const classToFetch = targetClassId !== undefined ? targetClassId : selectedClassId;
    
    const cacheKey = `exams:${madrasah.id}:${classToFetch || 'all'}:${activeYearId || 'no-year'}`;
    
    const { data } = await requestManager.cachedFetch('exams', (q: any) => {
      let query = q.select('*, classes(class_name)').eq('institution_id', madrasah.id);
      
      if (activeYearId) {
        query = query.eq('academic_year_id', activeYearId);
      } else {
        const yearStart = madrasah?.config_json?.academic_year_start;
        if (yearStart) {
          query = query.gte('created_at', yearStart);
        }
      }

      if (classToFetch) {
          query = query.eq('class_id', classToFetch);
      }
      return query.order('created_at', { ascending: false });
    }, cacheKey);

    if (data) {
      let filteredExams = data;
      if (profile?.role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0) {
        filteredExams = data.filter((exam: any) => profile.permissions?.allowed_classes?.includes(exam.class_id));
      }
      setExams(filteredExams);
    }
    setLoading(false);
  };

  const fetchClasses = async () => {
    if (!madrasah) return;
    const { data } = await requestManager.cachedFetch('classes', (q: any) => 
      q.select('*').eq('institution_id', madrasah.id).order('sort_order', { ascending: true }),
      `classes:${madrasah.id}`
    );
    
    if (data) {
      let filteredClasses = data;
      if (profile?.role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0) {
        filteredClasses = data.filter((cls: any) => profile.permissions?.allowed_classes?.includes(cls.id));
      }
      setClasses(sortMadrasahClasses(filteredClasses));
    }
    setLoading(false);
  };

  const fetchSubjects = async (examId: string) => {
    setLoading(true);
    const { data } = await requestManager.cachedFetch('exam_subjects', (q: any) => 
      q.select('*').eq('exam_id', examId).order('sort_order', { ascending: true }),
      `exam_subjects:${examId}`
    );

    if (data) setSubjects(data);
    setLoading(false);
  };

  const fetchMarkEntryData = async (examId: string, classId: string) => {
    if (!madrasah) return;
    setLoading(true);
    const configActiveYearId = madrasah?.config_json?.active_academic_year_id;
    const examObj = exams.find(e => e.id === examId) || (selectedExam?.id === examId ? selectedExam : null);
    const targetYearId = (examObj as any)?.academic_year_id || activeYear?.id || configActiveYearId || null;
    const resolvedClassName = examObj?.classes?.class_name || classes.find(c => c.id === classId)?.class_name || '';

    // 1. Fetch existing marks first so historical promoted student IDs can be recovered
    const { data: marks } = await requestManager.cachedFetchAll('exam_marks', (q: any) =>
      q.eq('exam_id', examId).order('id', { ascending: true }),
      `exam_marks:${examId}`
    );

    const markStudentIds: string[] = Array.from(
      new Set<string>((marks || []).map((m: any) => String(m?.student_id || '')).filter(Boolean))
    );

    // 2. Resolve students first, then fetch paginated live attendance stats strictly by resolved student_ids
    const manualAttendanceMap = (madrasah?.config_json as any)?.exam_manual_attendance?.[examId] || {};
    const stds = await resolveExamStudents({
      supabase,
      institutionId: madrasah.id,
      classId,
      className: resolvedClassName,
      academicYearId: targetYearId,
      isActiveYear: isAcademicYearActive(targetYearId, activeYear, configActiveYearId),
      markStudentIds
    });

    const attStats = await fetchClassAttendanceStats(
      classId,
      (stds || []).map((s: any) => s.id).filter(Boolean),
      targetYearId
    ).catch((e) => {
      console.error('Error fetching attendance stats for mark entry:', e);
      return {} as Record<string, string>;
    });

    setClassAttStatsMap(attStats);
    if (stds) setStudents(stds);
    if (marks) {
        const initialMarks: any = {};
        marks.forEach((m: any) => {
            if (!initialMarks[m.student_id]) initialMarks[m.student_id] = {};
            initialMarks[m.student_id][m.subject_id] = m.marks_obtained;
            if (m.cq_marks !== undefined) initialMarks[m.student_id][`${m.subject_id}_cq`] = m.cq_marks;
            if (m.mcq_marks !== undefined) initialMarks[m.student_id][`${m.subject_id}_mcq`] = m.mcq_marks;
            if (m.practical_marks !== undefined) initialMarks[m.student_id][`${m.subject_id}_practical`] = m.practical_marks;
            if (m.ct_marks !== undefined && m.ct_marks !== null) initialMarks[m.student_id][`${m.subject_id}_ct`] = m.ct_marks;
        });
        
        // Fill manual attendance
        Object.entries(manualAttendanceMap).forEach(([studentId, val]: [string, any]) => {
            if (!initialMarks[studentId]) initialMarks[studentId] = {};
            if (val !== undefined && val !== null && String(val).trim() !== '') {
                initialMarks[studentId]['attendance'] = String(val).trim();
            }
        });
        
        setMarksData(initialMarks);
    }
    setLoading(false);
  };

  const handleDownloadExamRoutineMaster = async () => {
    if (!madrasah || exams.length === 0) return;
    setIsDownloading(true);

    try {
      // 1. Identify "Terms" or Exam Names
      const demoExamGroups = Array.from(new Set(exams.map(e => e.exam_name.replace(/[0-9]|Class|শ্রেণি|শ্রেণী/g, '').trim())));
      const targetTerm = demoExamGroups[0] || 'পরীক্ষা';
      
      const relevantExams = exams.filter(e => e.exam_name.includes(targetTerm));
      
      // 2. Fetch all subjects for these exams
      const { data: allSubs } = await requestManager.cachedFetch('exam_subjects', (q: any) => 
        q.select('*').in('exam_id', relevantExams.map(e => e.id)).order('sort_order', { ascending: true }),
        `exam_subjects:multiple:${relevantExams.map(e => e.id).join('-')}`
      );
      
      if (!allSubs || allSubs.length === 0) {
        alert(lang === 'bn' ? 'কোনো বিষয় পাওয়া যায়নি' : 'No subjects found for routine');
        return;
      }

      // 3. Build a "Smart Routine" starting from the earliest exam_date
      const startDate = new Date(Math.min(...relevantExams.map(e => new Date(e.exam_date).getTime())));
      
      // We group subjects by their sort_order (Day 1, Day 2, etc.)
      const maxSlots = Math.max(...allSubs.map(s => s.sort_order || 0)) + 1;
      const routineData: any[] = [];
      
      let currentDate = new Date(startDate);
      const weeklyHolidays = madrasah?.config_json?.weekly_holidays || [5];
      for (let i = 0; i < maxSlots; i++) {
        while (weeklyHolidays.includes(currentDate.getDay())) {
          currentDate.setDate(currentDate.getDate() + 1);
        }

        const dateStr = currentDate.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const dayStr = currentDate.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', { weekday: 'long' });

        const slotSubs = allSubs.filter(s => s.sort_order === i);
        if (slotSubs.length === 0) continue;

        const morningSubjects = slotSubs.map(s => {
          const exam = relevantExams.find(e => e.id === s.exam_id);
          return {
            className: exam?.classes?.class_name || 'Class',
            subject: s.subject_name
          };
        });

        routineData.push({
          date: dateStr,
          day: dayStr,
          morning: {
            time: '09:00 - 12:00',
            subjects: morningSubjects
          },
          afternoon: {
            time: '',
            subjects: [] // Usually morning only for standard exams, or interleaved
          }
        });

        currentDate.setDate(currentDate.getDate() + 1);
      }

      const examTitle = formatExamRoutineTitle(targetTerm, '');
      await generateExamRoutinePDF(madrasah, examTitle, routineData, lang, { 
        examYear: currentYear,
        themeColor: routineThemeColor 
      }, (p) => setDownloadProgress(p));
    } catch (error) {
      console.error('Error generating routine:', error);
    } finally {
      setIsDownloading(false);
    }
  };

  const fetchRanking = async (examId: string, classId: string) => {
    setLoading(true);
    try {
      const configActiveYearId = madrasah?.config_json?.active_academic_year_id;
      const examObj = exams.find(e => e.id === examId) || (selectedExam?.id === examId ? selectedExam : null);
      const targetYearId = (examObj as any)?.academic_year_id || activeYear?.id || configActiveYearId || null;
      const resolvedClassName = examObj?.classes?.class_name || classes.find(c => c.id === classId)?.class_name || '';

      // Fetch subjects & marks first so promoted students in exam_marks are recovered before attendance lookup
      const [subsRes, marksRes] = await Promise.all([
        requestManager.cachedFetch('exam_subjects', (q: any) => q.select('*').eq('exam_id', examId), `exam_subjects:${examId}`),
        requestManager.cachedFetchAll('exam_marks', (q: any) => q.eq('exam_id', examId).order('id', { ascending: true }), `exam_marks:${examId}`)
      ]);

      const subs = subsRes.data || [];
      const mks = marksRes.data || [];
      const markStudentIds: string[] = Array.from(
        new Set<string>(mks.map((m: any) => String(m?.student_id || '')).filter(Boolean))
      );

      const stds = madrasah
        ? await resolveExamStudents({
            supabase,
            institutionId: madrasah.id,
            classId,
            className: resolvedClassName,
            academicYearId: targetYearId,
            isActiveYear: isAcademicYearActive(targetYearId, activeYear, configActiveYearId),
            markStudentIds
          })
        : [];
      if (stds.length > 0) {
        setStudents(stds);
      }

      const attStats = await fetchClassAttendanceStats(
        classId,
        stds.map((s: any) => s.id).filter(Boolean),
        targetYearId
      );

      const sortedRanked = stds.map(student => {
        const studentMarksForStudent = mks.filter(m => m.student_id === student.id);
        const studentMarksObjLocal: Record<string, string> = {};
        studentMarksForStudent.forEach(m => {
          studentMarksObjLocal[m.subject_id] = m.marks_obtained;
          if (m.cq_marks !== undefined && m.cq_marks !== null) studentMarksObjLocal[`${m.subject_id}_cq`] = m.cq_marks;
          if (m.mcq_marks !== undefined && m.mcq_marks !== null) studentMarksObjLocal[`${m.subject_id}_mcq`] = m.mcq_marks;
          if (m.practical_marks !== undefined && m.practical_marks !== null) studentMarksObjLocal[`${m.subject_id}_practical`] = m.practical_marks;
          if (m.ct_marks !== undefined && m.ct_marks !== null) studentMarksObjLocal[`${m.subject_id}_ct`] = m.ct_marks;
        });

        const hasAnyMark = subs.some(s => studentMarksObjLocal[s.id] !== undefined && studentMarksObjLocal[s.id] !== '' && studentMarksObjLocal[s.id] !== null);

        const processedSubjectIds = new Set<string>();
        let totalMarks = 0;
        let totalPossible = 0;
        let passStatus = true;
        let pointsSum = 0;
        let numMainSubjects = 0;

        const localResultSystem = resolveExamResultSystem(
          examId && selectedExam?.id === examId ? selectedExam : { id: examId, class_id: classId },
          classId
        );
        const isBefaqLocal = localResultSystem === 'befaq';
        const optTotalMode = config?.optional_subject_total_mode || 'include';

        subs.forEach(sub => {
          if (processedSubjectIds.has(sub.id)) return;

          const isSubOptionalForStudent = getIsSubjectOptionalForStudent(student.id, sub.id, examId, classId, sub.is_optional);

          // Combinations for paired subjects (non-Befaq)
          const children = !isBefaqLocal ? subs.filter(child => child.pair_with_id === sub.id) : [];
          const isChild = !isBefaqLocal && !!sub.pair_with_id;

          if (isChild) return;

          if (children.length > 0) {
            let combinedObtained = parseFloat(studentMarksObjLocal[sub.id] || '0');
            let combinedFull = sub.full_marks || 100;
            let combinedFailed = false;

            const pairedSubjects = [sub, ...children];
            const pairedMarks = pairedSubjects.map(pSub => ({
              cq: studentMarksObjLocal[`${pSub.id}_cq`],
              mcq: studentMarksObjLocal[`${pSub.id}_mcq`],
              practical: studentMarksObjLocal[`${pSub.id}_practical`],
              ct: studentMarksObjLocal[`${pSub.id}_ct`]
            }));

            children.forEach(child => {
              const childObtained = parseFloat(studentMarksObjLocal[child.id] || '0');
              combinedObtained += childObtained;
              combinedFull += (child.full_marks || 100);
              processedSubjectIds.add(child.id);
            });

            if (localResultSystem === 'high_school' && getCombinedComponentFailureDetails(pairedSubjects, pairedMarks).anyFailed) {
              combinedFailed = true;
            }

            const combinedPassMark = pairedSubjects.reduce(
              (sum, pSub) => sum + resolvePassMark(pSub.pass_marks, pSub.full_marks || 100),
              0
            );
            if (combinedObtained < combinedPassMark) combinedFailed = true;

            const pct = (combinedObtained / combinedFull) * 100;
            const { gpa: gpStr } = getGradeInfo(pct, !combinedFailed);
            const gp = parseFloat(gpStr);

            if (!isBefaqLocal && !isSubOptionalForStudent && combinedFailed) passStatus = false;

            if (!isSubOptionalForStudent || optTotalMode === 'include') {
              totalMarks += combinedObtained;
              totalPossible += combinedFull;
            } else if (optTotalMode === 'bonus_above_40') {
              totalMarks += getOptionalBonusMarks(combinedObtained, combinedFull);
            }

            if (isSubOptionalForStudent) {
              if (gp > 2) pointsSum += (gp - 2);
            } else {
              pointsSum += gp;
              numMainSubjects++;
            }
            processedSubjectIds.add(sub.id);
          } else {
            // Standard
            const score = parseFloat(studentMarksObjLocal[sub.id] || '0');
            const full = sub.full_marks || 100;
            const pass = resolvePassMark(sub.pass_marks, full);
            let failed = score < pass;

            if (localResultSystem === 'high_school' && hasHighSchoolComponentFailure(sub, {
              cq: studentMarksObjLocal[`${sub.id}_cq`],
              mcq: studentMarksObjLocal[`${sub.id}_mcq`],
              practical: studentMarksObjLocal[`${sub.id}_practical`],
              ct: studentMarksObjLocal[`${sub.id}_ct`]
            })) {
              failed = true;
            }

            const isOptionalEffectively = isSubOptionalForStudent && (localResultSystem === 'grading_optional' || localResultSystem === 'high_school');
            if (!isBefaqLocal && !isOptionalEffectively && failed) passStatus = false;

            const pct = (score / full) * 100;
            const { gpa: gpStr } = getGradeInfo(pct, !failed);
            const gp = parseFloat(gpStr);

            if (!isOptionalEffectively || optTotalMode === 'include') {
              totalMarks += score;
              totalPossible += full;
            } else if (optTotalMode === 'bonus_above_40') {
              totalMarks += getOptionalBonusMarks(score, full);
            }

            if (localResultSystem === 'grading_optional' || localResultSystem === 'high_school') {
              if (!isSubOptionalForStudent) {
                pointsSum += gp;
                numMainSubjects++;
              } else {
                if (gp > 2) pointsSum += (gp - 2);
              }
            } else {
              pointsSum += gp;
              numMainSubjects++;
            }
            processedSubjectIds.add(sub.id);
          }
        });

        // For non grading_optional, we still need totalPossible for pct if used
        if (subs.length === 0) passStatus = totalMarks > 0;

        let finalGpa = '0.00';
        if (isBefaqLocal) {
          const avgPct = totalPossible > 0 ? (totalMarks / totalPossible) * 100 : 0;
          const befaqRes = getBefaqGradeAndGpa(avgPct);
          passStatus = !befaqRes.failed;
          finalGpa = befaqRes.gpa;
        } else if ((localResultSystem === 'grading' || localResultSystem === 'grading_optional' || localResultSystem === 'high_school') && numMainSubjects > 0) {
          if (!passStatus) finalGpa = '0.00';
          else {
            let avgGp = pointsSum / numMainSubjects;
            if (avgGp > 5.0) avgGp = 5.0;
            finalGpa = avgGp.toFixed(2);
          }
        }

        const manualAttMap = (madrasah?.config_json as any)?.exam_manual_attendance?.[examId] || {};
        const stdMarksObj = marksData[student.id] || {};
        
        let rawAtt = '';
        if (stdMarksObj['attendance'] !== undefined && String(stdMarksObj['attendance']).trim() !== '') {
          rawAtt = String(stdMarksObj['attendance']).trim();
        } else if (manualAttMap[student.id] !== undefined && String(manualAttMap[student.id]).trim() !== '') {
          rawAtt = String(manualAttMap[student.id]).trim();
        } else if (studentMarksObjLocal['attendance'] !== undefined && String(studentMarksObjLocal['attendance']).trim() !== '') {
          rawAtt = String(studentMarksObjLocal['attendance']).trim();
        } else if (attStats[student.id] !== undefined && String(attStats[student.id]).trim() !== '') {
          rawAtt = String(attStats[student.id]).trim();
        } else {
          rawAtt = '';
        }

        const attVal = parseFloat(String(rawAtt).replace(/[^0-9.]/g, '')) || 0;

        return {
          student_id: student.id,
          student_name: student.student_name,
          roll: student.roll,
          total_marks: totalMarks,
          pass_status: passStatus,
          gpa: finalGpa,
          attendance: attVal,
          raw_attendance: rawAtt,
          has_any_mark: hasAnyMark
        };
      })
      .sort((a, b) => {
        if (a.has_any_mark && !b.has_any_mark) return -1;
        if (!a.has_any_mark && b.has_any_mark) return 1;
        if (a.pass_status && !b.pass_status) return -1;
        if (!a.pass_status && b.pass_status) return 1;

        const meritMode = (madrasah?.config_json as any)?.merit_ranking_mode || 'total_marks_first';

        if (meritMode === 'gpa_first') {
          // 1. GPA
          const gpaA = parseFloat(a.gpa) || 0;
          const gpaB = parseFloat(b.gpa) || 0;
          const gpaDiff = gpaB - gpaA;
          if (Math.abs(gpaDiff) > 0.001) return gpaDiff;

          // 2. Total Marks
          const marksDiff = b.total_marks - a.total_marks;
          if (Math.abs(marksDiff) > 0.001) return marksDiff;

          // 3. Attendance (Hajira)
          const attA = parseFloat(String(a.attendance ?? '')) || 0;
          const attB = parseFloat(String(b.attendance ?? '')) || 0;
          const attDiff = attB - attA;
          if (Math.abs(attDiff) > 0.001) return attDiff;

          // 4. Roll Order
          const rollA = parseInt(a.roll) || 0;
          const rollB = parseInt(b.roll) || 0;
          return rollA - rollB;
        } else if (meritMode === 'total_marks_first') {
          // 1. Total Marks
          const marksDiff = b.total_marks - a.total_marks;
          if (Math.abs(marksDiff) > 0.001) return marksDiff;

          // 2. GPA
          const gpaA = parseFloat(a.gpa) || 0;
          const gpaB = parseFloat(b.gpa) || 0;
          const gpaDiff = gpaB - gpaA;
          if (Math.abs(gpaDiff) > 0.001) return gpaDiff;

          // 3. Attendance (Hajira)
          const attA = parseFloat(String(a.attendance ?? '')) || 0;
          const attB = parseFloat(String(b.attendance ?? '')) || 0;
          const attDiff = attB - attA;
          if (Math.abs(attDiff) > 0.001) return attDiff;

          // 4. Roll Order
          const rollA = parseInt(a.roll) || 0;
          const rollB = parseInt(b.roll) || 0;
          return rollA - rollB;
        } else {
          // Standard Total Marks only
          const marksDiff = b.total_marks - a.total_marks;
          if (Math.abs(marksDiff) > 0.001) return marksDiff;

          const rollA = parseInt(a.roll) || 0;
          const rollB = parseInt(b.roll) || 0;
          return rollA - rollB;
        }
      });

      const currentMeritMode = (madrasah?.config_json as any)?.merit_ranking_mode || 'total_marks_first';
      let currentRank = 1;
      let rankedValidCount = 0;
      const ranked = sortedRanked.map((item) => {
        if (!item.has_any_mark) {
          return { ...item, rank: null };
        }
        if (rankedValidCount > 0) {
          const prev = sortedRanked[rankedValidCount - 1];
          let isTie = false;

          if (currentMeritMode === 'gpa_first' || currentMeritMode === 'total_marks_first') {
            isTie = (
              prev.pass_status === item.pass_status &&
              Math.abs((parseFloat(prev.gpa) || 0) - (parseFloat(item.gpa) || 0)) < 0.001 &&
              Math.abs(prev.total_marks - item.total_marks) < 0.001 &&
              Math.abs((parseFloat(String(prev.attendance ?? '')) || 0) - (parseFloat(String(item.attendance ?? '')) || 0)) < 0.001
            );
          } else {
            isTie = (
              prev.pass_status === item.pass_status &&
              Math.abs(prev.total_marks - item.total_marks) < 0.001
            );
          }

          if (!isTie) {
            currentRank++;
          }
        }
        rankedValidCount++;
        return { ...item, rank: currentRank };
      });

      setRankingData(ranked);
      return ranked;
    } catch (e) {
      console.error('Frontend Ranking Error:', e);
      setRankingData([]);
      return [];
    }
    setLoading(false);
  };

  const getGradeInfo = (scorePercentage: number, passStatus: boolean) => {
    if (!passStatus) return { gpa: '0.00', grade: 'F' };
    
    if (scorePercentage >= 80) return { gpa: '5.00', grade: 'A+' };
    if (scorePercentage >= 70) return { gpa: '4.00', grade: 'A' };
    if (scorePercentage >= 60) return { gpa: '3.50', grade: 'A-' };
    if (scorePercentage >= 50) return { gpa: '3.00', grade: 'B' };
    if (scorePercentage >= 40) return { gpa: '2.00', grade: 'C' };
    return { gpa: '1.00', grade: 'D' };
  };

  const calculateStudentResult = (studentId: string, currentSubjects: ExamSubject[]) => {
    const studentMarksObj = marksData[studentId] || {};
    const localResultSystem = resolveExamResultSystem(selectedExam, selectedClassId || selectedExam?.class_id);
    const isBefaqLocal = localResultSystem === 'befaq';
    const optTotalMode = config?.optional_subject_total_mode || 'include';
    let totalMarks = 0;
    let totalPossible = 0;
    let hasFailedSub = false;

    let pointsSum = 0;
    let numMainSubjects = 0;

    // Handle Subject Combinations (non-Befaq)
    const processedSubjectIds = new Set<string>();

    for (const s of currentSubjects) {
      if (processedSubjectIds.has(s.id)) continue;

      const isSubOptionalForStudent = getIsSubjectOptionalForStudent(studentId, s.id, selectedExam?.id, selectedExam?.class_id, s.is_optional);

      if (!isBefaqLocal && s.pair_with_id) {
        // This is a child subject, it will be handled by its parent
        continue;
      }

      // Check if any other subject is paired with this one
      const children = !isBefaqLocal ? currentSubjects.filter(child => child.pair_with_id === s.id) : [];
      if (children.length > 0) {
        // Create a virtual combined subject
        let combinedObtained = parseFloat(studentMarksObj[s.id] || '0');
        let combinedFull = s.full_marks || 100;
        let combinedFailed = false;

        const pairedSubjects = [s, ...children];
        const pairedMarks = pairedSubjects.map(pSub => ({
          cq: studentMarksObj[`${pSub.id}_cq`],
          mcq: studentMarksObj[`${pSub.id}_mcq`],
          practical: studentMarksObj[`${pSub.id}_practical`],
          ct: studentMarksObj[`${pSub.id}_ct`]
        }));

        for (const child of children) {
          const childObtained = parseFloat(studentMarksObj[child.id] || '0');
          combinedObtained += childObtained;
          combinedFull += (child.full_marks || 100);
          processedSubjectIds.add(child.id);
        }

        if (localResultSystem === 'high_school' && getCombinedComponentFailureDetails(pairedSubjects, pairedMarks).anyFailed) {
          combinedFailed = true;
        }

        // Combined pass check using sum of each paired paper's resolved pass mark
        const combinedPassMark = pairedSubjects.reduce(
          (sum, pSub) => sum + resolvePassMark(pSub.pass_marks, pSub.full_marks || 100),
          0
        );
        if (combinedObtained < combinedPassMark) combinedFailed = true;

        const pct = (combinedObtained / combinedFull) * 100;
        const { gpa: gpStr } = getGradeInfo(pct, !combinedFailed);
        const gp = parseFloat(gpStr);

        if (!isBefaqLocal && !isSubOptionalForStudent && combinedFailed) hasFailedSub = true;

        if (!isSubOptionalForStudent || optTotalMode === 'include') {
          totalMarks += combinedObtained;
          totalPossible += combinedFull;
        } else if (optTotalMode === 'bonus_above_40') {
          totalMarks += getOptionalBonusMarks(combinedObtained, combinedFull);
        }
        
        if (isSubOptionalForStudent) {
          if (gp > 2) pointsSum += (gp - 2);
        } else {
          pointsSum += gp;
          numMainSubjects++;
        }
        
        processedSubjectIds.add(s.id);
      } else {
        // Regular subject calculation
        const obtained = parseFloat(studentMarksObj[s.id] || '0');
        const full = s.full_marks || 100;
        const pass = resolvePassMark(s.pass_marks, full);
        
        const pct = (obtained / full) * 100;
        let failed = obtained < pass;

        if (localResultSystem === 'high_school' && hasHighSchoolComponentFailure(s, {
          cq: studentMarksObj[`${s.id}_cq`],
          mcq: studentMarksObj[`${s.id}_mcq`],
          practical: studentMarksObj[`${s.id}_practical`],
          ct: studentMarksObj[`${s.id}_ct`]
        })) {
          failed = true;
        }

        const isOptionalEffectively = isSubOptionalForStudent && (localResultSystem === 'grading_optional' || localResultSystem === 'high_school');
        if (!isBefaqLocal && !isOptionalEffectively && failed) hasFailedSub = true;

        const { gpa: gpStr } = getGradeInfo(pct, !failed);
        const gp = parseFloat(gpStr);

        if (!isOptionalEffectively || optTotalMode === 'include') {
          totalMarks += obtained;
          totalPossible += full;
        } else if (optTotalMode === 'bonus_above_40') {
          totalMarks += getOptionalBonusMarks(obtained, full);
        }

        if (localResultSystem === 'grading_optional' || localResultSystem === 'high_school') {
          if (!isSubOptionalForStudent) {
            pointsSum += gp;
            numMainSubjects++;
          } else {
            if (gp > 2) pointsSum += (gp - 2);
          }
        } else {
          pointsSum += gp;
          numMainSubjects++;
        }
        processedSubjectIds.add(s.id);
      }
    }

    const pct = totalPossible > 0 ? (totalMarks / totalPossible) * 100 : 0;

    if (isBefaqLocal && numMainSubjects > 0) {
      const befaqRes = getBefaqGradeAndGpa(pct);
      const cleanPct = ((Math.round(pct * 10) / 10) % 1 === 0)
        ? String(Math.round(pct))
        : (Math.round(pct * 10) / 10).toFixed(1);
      return {
        total: totalMarks,
        average: pct,
        gpa: `${cleanPct}%`,
        grade: befaqRes.grade,
        pass_status: !befaqRes.failed
      };
    }

    if (numMainSubjects > 0) {
      if (hasFailedSub) return { total: totalMarks, average: pct, gpa: '0.00', grade: 'F', pass_status: false };
      
      let finalGpa = '0.00';
      let finalGrade = 'F';

      if (localResultSystem === 'grading' || localResultSystem === 'grading_optional' || localResultSystem === 'high_school') {
        let avgGp = pointsSum / numMainSubjects;
        if (avgGp > 5.0) avgGp = 5.0;
        finalGpa = avgGp.toFixed(2);
        
        if (avgGp >= 5.0) finalGrade = 'A+';
        else if (avgGp >= 4.0) finalGrade = 'A';
        else if (avgGp >= 3.5) finalGrade = 'A-';
        else if (avgGp >= 3.0) finalGrade = 'B';
        else if (avgGp >= 2.0) finalGrade = 'C';
        else if (avgGp >= 1.0) finalGrade = 'D';
        else finalGrade = 'F';
      } else {
        const gradeInfo = getGradeInfo(pct, !hasFailedSub);
        finalGpa = gradeInfo.gpa;
        finalGrade = gradeInfo.grade;
      }

      return { total: totalMarks, average: pct, gpa: finalGpa, grade: finalGrade, pass_status: true };
    }

    return { 
      total: totalMarks, 
      average: pct, 
      gpa: '0.00', 
      grade: 'F', 
      pass_status: false 
    };
  };

  // Template Configurations
  const admitCardTemplates = [
    { id: 'admission', name: lang === 'bn' ? 'ভর্তি পরীক্ষা (প্রিমিয়াম)' : 'Admission (Premium)', description: lang === 'bn' ? 'উন্নত মানের ডায়নামিক ডিজাইন' : 'High-quality dynamic design' },
    { id: 'classic', name: 'Classic', description: 'Traditional layout with border' },
    { id: 'modern', name: 'Modern', description: 'Clean design with accent colors' }
  ];

  const seatPlanTemplates = [
    { id: 'list', name: 'List View', description: 'Room-wise student list (Wall Posting)' },
    { id: 'grid', name: 'Grid View', description: 'Visual seat arrangement' }
  ];

  const [showAdmitCardModal, setShowAdmitCardModal] = useState(false);
  const [selectedAdmitCardTemplate, setSelectedAdmitCardTemplate] = useState('classic');
  const [selectedSeatPlanTemplate, setSelectedSeatPlanTemplate] = useState('list');
  const [examForAdmitCard, setExamForAdmitCard] = useState<Exam | null>(null);

  const handleDownloadAdmitCard = (exam: Exam) => {
      setExamForAdmitCard(exam);
      setShowAdmitCardModal(true);
  };

  const confirmDownloadAdmitCard = async (downloadLang: 'en' | 'bn' = lang) => {
    if (!madrasah || !examForAdmitCard) return;
    
    setIsDownloading(true);
    try {
        // Fetch fresh students directly so recently updated sections appear immediately
        let query = supabase
          .from('students')
          .select('*, classes(class_name)')
          .eq('institution_id', madrasah.id)
          .eq('class_id', examForAdmitCard.class_id)
          .order('roll', { ascending: true });
        if ((window as any)._hasIsActive !== false) query = query.eq('is_active', true);
        const { data: stds } = await query;
        
        if (!stds || stds.length === 0) {
            alert('No students found for this class');
            setIsDownloading(false);
            return;
        }

        await generateAdmitCardPDF(
            examForAdmitCard,
            stds,
            madrasah,
            selectedAdmitCardTemplate,
            downloadLang,
            (p) => setDownloadProgress(p)
        );
        setShowAdmitCardModal(false);
    } catch (error) {
        console.error('Download error:', error);
        alert('Error downloading Admit Cards');
    } finally {
        setIsDownloading(false);
    }
  };

  const handleGenerateSeatPlan = async () => {
      if (selectedClassesForSeatPlan.length === 0) {
          alert('Please select at least one class');
          return;
      }
      
      setLoading(true);
      // Fetch students from selected classes
      const { data: stds } = await requestManager.cachedFetch('students', (q: any) => {
        let query = q.select('*, classes(class_name)')
          .in('class_id', selectedClassesForSeatPlan)
          .order('class_id', { ascending: true })
          .order('roll', { ascending: true });
        if ((window as any)._hasIsActive !== false) query = query.eq('is_active', true);
        return query;
      }, `students:seatplan:${selectedClassesForSeatPlan.join('-')}`);
        
      if (!stds || stds.length === 0) {
          setLoading(false);
          alert('No students found');
          return;
      }

      let studentsToAssign = [...stds];
      if (seatPlanConfig.randomize) {
          // Fisher-Yates shuffle for true randomness
          for (let i = studentsToAssign.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              [studentsToAssign[i], studentsToAssign[j]] = [studentsToAssign[j], studentsToAssign[i]];
          }
      }

      const assignments: SeatAssignment[] = [];
      let currentRoomIndex = 0;
      let currentSeat = 1;

      for (const student of studentsToAssign) {
          if (currentRoomIndex >= rooms.length) break; // No more rooms

          const room = rooms[currentRoomIndex];
          
          assignments.push({
              student_id: student.id,
              student_name: student.student_name,
              class_name: student.classes?.class_name || '',
              roll: student.roll || 0,
              room_name: room.room_name,
              seat_number: currentSeat
          });

          currentSeat++;
          if (currentSeat > room.capacity) {
              currentRoomIndex++;
              currentSeat = 1;
          }
      }

      setSeatAssignments(assignments);
      setLoading(false);
  };

  const handleDownloadSeatPlan = async (downloadLang: 'en' | 'bn' = lang) => {
      if (seatAssignments.length === 0) return;
      
      setIsDownloading(true);
      setDownloadProgress(0);
      try {
        const seatPlanExamName = exams.find(e => e.id === selectedSeatPlanExamId)?.exam_name || '';
        await generateSeatPlanPDF(
            seatAssignments,
            madrasah,
            selectedSeatPlanTemplate,
            downloadLang,
            seatPlanExamName,
            (p) => setDownloadProgress(p)
        );
      } catch (e) {
          console.error(e);
          alert('Error downloading Seat Plan');
      } finally {
          setIsDownloading(false);
          setDownloadProgress(0);
      }
  };

  const handleAddExam = async () => {
    if (!madrasah || !examName.trim() || !classId || saveExamLockRef.current) return;
    saveExamLockRef.current = true;
    setIsSaving(true);
    try {
      const trimmedExamName = examName.trim();
      const activeYearId = activeYear?.id || madrasah.config_json?.active_academic_year_id;
      
      // Validate UUID format for academic_year_id
      const isValidUUID = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      const validYearId = (activeYearId && isValidUUID(activeYearId)) ? activeYearId : null;

      // Anti-duplication check: same institution, academic year, and class (excluding currently edited exam)
      let dupExamQuery = supabase
        .from('exams')
        .select('id, exam_name')
        .eq('institution_id', madrasah.id)
        .eq('class_id', classId);
      if (validYearId) {
        dupExamQuery = dupExamQuery.eq('academic_year_id', validYearId);
      }
      const { data: existingExamRows, error: dupExamErr } = await dupExamQuery;
      let checkRows = existingExamRows;
      if (dupExamErr && (dupExamErr.message?.includes('academic_year_id') || dupExamErr.code === '42703')) {
        const fbRes = await supabase
          .from('exams')
          .select('id, exam_name')
          .eq('institution_id', madrasah.id)
          .eq('class_id', classId);
        checkRows = fbRes.data;
      }
      const normalizedNewExam = normalizeExamName(trimmedExamName);
      const hasDupExam = (checkRows || []).some(
        (ex: any) => ex.id !== editingExam?.id && normalizeExamName(ex.exam_name) === normalizedNewExam
      );
      if (hasDupExam) {
        alert(`এই ক্লাসে ও শিক্ষাবর্ষে '${trimmedExamName}' নামে ইতিমধ্যে একটি পরীক্ষা তৈরি করা আছে! ডুপ্লিকেট পরীক্ষা তৈরি করা যাবে না।`);
        return;
      }
      
      const examData: any = {
        institution_id: madrasah.id,
        academic_year_id: validYearId,
        class_id: classId,
        exam_name: trimmedExamName,
        exam_date: examDate,
        is_published: isPublished
      };

      let error;
      if (editingExam) {
        const { error: updateError } = await supabase
          .from('exams')
          .update(examData)
          .eq('id', editingExam.id);
        error = updateError;
      } else {
        const { error: insertError } = await supabase
          .from('exams')
          .insert(examData);
        error = insertError;
      }
      
      // If still getting foreign key error, retry with null academic_year_id
      if (error && error.message.includes('foreign key constraint')) {
        console.warn('Foreign key violation for academic_year_id, retrying with null...');
        const retryData = { ...examData, academic_year_id: null };
        if (editingExam) {
          const { error: retryError } = await supabase.from('exams').update(retryData).eq('id', editingExam.id);
          error = retryError;
        } else {
          const { error: retryError } = await supabase.from('exams').insert(retryData);
          error = retryError;
        }
      }
      
      if (error) {
          console.error('Error saving exam:', error);
          alert('Failed to save exam: ' + error.message);
      } else {
        if (madrasah?.id) {
          requestManager.invalidatePattern(`exams:${madrasah.id}`);
          requestManager.invalidatePattern('dashboard_');
          // Also invalidate routine data as it depends on exams
          requestManager.invalidatePattern(`exam_subjects:`);
        }
        setShowAddExam(false);
        setEditingExam(null);
        setExamName('');
        setClassId('');
        setIsPublished(false);
        fetchExams();
      }
    } catch (e) {
        console.error('Unexpected error:', e);
        alert('An unexpected error occurred');
    } finally {
        saveExamLockRef.current = false;
        setIsSaving(false);
    }
  };

  const handleEditClick = (exam: Exam) => {
    setEditingExam(exam);
    setExamName(exam.exam_name || '');
    setExamDate(exam.exam_date || '');
    setClassId(exam.class_id || '');
    setIsPublished(exam.is_published || false);
    setShowAddExam(true);
  };

  const handleDeleteExam = async (examId: string) => {
    if (isReadOnly) return;
    setIsSaving(true);
    try {
      // Delete marks first
      await supabase.from('exam_marks').delete().eq('exam_id', examId);
      // Delete subjects
      await supabase.from('exam_subjects').delete().eq('exam_id', examId);
      // Delete exam
      const { error } = await supabase.from('exams').delete().eq('id', examId);
      
      if (error) {
        console.error('Error deleting exam:', error);
        alert('Failed to delete exam: ' + error.message);
      } else {
        if (madrasah?.id) {
          requestManager.invalidatePattern(`exams:${madrasah.id}`);
          requestManager.invalidatePattern(`exam_subjects:${examId}`);
          requestManager.invalidatePattern(`exam_marks:${examId}`);
          requestManager.invalidatePattern('dashboard_');
        }
        fetchExams();
      }
    } catch (e) {
      console.error('Unexpected error:', e);
      alert('An unexpected error occurred');
    } finally {
      setIsSaving(false);
      setShowDeleteConfirm(false);
      setExamToDelete(null);
    }
  };

  const handleAddSubject = async () => {
    const cleanedSubName = String(subName || '').trim().replace(/\s+/g, ' ');
    if (!selectedExam || !cleanedSubName) return;
    setIsSaving(true);
    
    const parsedFull = parseInt(fullMarks, 10);
    const effectiveFull = !isNaN(parsedFull) && parsedFull > 0 ? parsedFull : 100;
    const parsedPass = parseInt(passMarks, 10);
    const effectivePass = !isNaN(parsedPass) && parsedPass >= 0 && parsedPass <= effectiveFull ? parsedPass : getComponentPassMark(effectiveFull);

    const parseOptionalPositiveInt = (raw: string): number | null => {
      const trimmed = String(raw ?? '').trim();
      if (!trimmed) return null;
      const num = parseInt(trimmed, 10);
      return !isNaN(num) && num > 0 ? num : null;
    };

    const subjectData = {
      exam_id: selectedExam.id,
      subject_name: cleanedSubName,
      full_marks: effectiveFull,
      pass_marks: effectivePass,
      cq_full_marks: cqFullMarks ? parseInt(cqFullMarks) : null,
      mcq_full_marks: mcqFullMarks ? parseInt(mcqFullMarks) : null,
      practical_full_marks: practicalFullMarks ? parseInt(practicalFullMarks) : null,
      ct_full_marks: resultSystem === 'high_school' ? (parseOptionalPositiveInt(ctFullMarks) ?? 0) : 0,
      cq_pass_marks: parseOptionalPositiveInt(cqPassMarks),
      mcq_pass_marks: parseOptionalPositiveInt(mcqPassMarks),
      practical_pass_marks: parseOptionalPositiveInt(practicalPassMarks),
      ct_pass_marks: resultSystem === 'high_school' ? (parseOptionalPositiveInt(ctPassMarks) ?? 0) : 0,
      pair_with_id: pairWithId || null,
      sort_order: parseInt(sortOrder) || 0,
      is_optional: isOptional
    };

    let error;
    if (editingSubject) {
      const { error: updateError } = await supabase
        .from('exam_subjects')
        .update(subjectData)
        .eq('id', editingSubject.id);
      error = updateError;
    } else {
      const { error: insertError } = await supabase
        .from('exam_subjects')
        .insert(subjectData);
      error = insertError;
    }

    if (!error) {
      if (madrasah?.id) {
        requestManager.invalidatePattern(`exam_subjects:${selectedExam.id}`);
        requestManager.invalidatePattern('dashboard_');
      }
      setShowAddSubject(false);
      setEditingSubject(null);
      setSubName('');
      setFullMarks('100');
      setPassMarks('33');
      setCqFullMarks('');
      setMcqFullMarks('');
      setPracticalFullMarks('');
      setCtFullMarks('');
      setCqPassMarks('');
      setMcqPassMarks('');
      setPracticalPassMarks('');
      setCtPassMarks('');
      setPairWithId('');
      setSortOrder('0');
      setIsOptional(false);
      fetchSubjects(selectedExam.id);
    } else {
      console.error('Error saving subject:', error);
      alert('Failed to save subject: ' + error.message);
    }
    setIsSaving(false);
  };

  const handleEditSubjectClick = (subject: ExamSubject) => {
    setEditingSubject(subject);
    setSubName(subject.subject_name || '');
    setFullMarks(subject.full_marks !== null && subject.full_marks !== undefined ? String(subject.full_marks) : '100');
    setPassMarks(subject.pass_marks !== null && subject.pass_marks !== undefined ? String(subject.pass_marks) : '33');
    setCqFullMarks(subject.cq_full_marks?.toString() || '');
    setMcqFullMarks(subject.mcq_full_marks?.toString() || '');
    setPracticalFullMarks(subject.practical_full_marks?.toString() || '');
    setCtFullMarks(Number(subject.ct_full_marks || 0) > 0 ? String(subject.ct_full_marks) : '');
    setCqPassMarks(subject.cq_pass_marks !== null && subject.cq_pass_marks !== undefined ? String(subject.cq_pass_marks) : '');
    setMcqPassMarks(subject.mcq_pass_marks !== null && subject.mcq_pass_marks !== undefined ? String(subject.mcq_pass_marks) : '');
    setPracticalPassMarks(subject.practical_pass_marks !== null && subject.practical_pass_marks !== undefined ? String(subject.practical_pass_marks) : '');
    setCtPassMarks(Number(subject.ct_pass_marks || 0) > 0 ? String(subject.ct_pass_marks) : '');
    setPairWithId(subject.pair_with_id || '');
    setSortOrder(subject.sort_order !== null && subject.sort_order !== undefined ? String(subject.sort_order) : '0');
    setIsOptional(subject.is_optional || false);
    setShowAddSubject(true);
  };

  const handleDeleteSubject = (subjectId: string) => {
    setSubjectToDelete(subjectId);
    setShowDeleteSubjectConfirm(true);
  };

  const handleCopySubjects = async () => {
    if (!selectedExam || !madrasah) return;
    setIsSaving(true);

    try {
      // Find previous exams for the same class
      const activeYearId = madrasah?.config_json?.active_academic_year_id;
      let query = supabase.from('exams')
        .select('id, exam_name')
        .eq('institution_id', madrasah.id)
        .eq('class_id', selectedExam.class_id)
        .neq('id', selectedExam.id); // Not the current exam

      if (activeYearId) {
        query = query.eq('academic_year_id', activeYearId);
      }

      const { data: prevExams, error: examsError } = await query.order('created_at', { ascending: false });

      if (examsError) throw examsError;
      if (!prevExams || prevExams.length === 0) {
        alert(lang === 'bn' ? 'আগের কোনো পরীক্ষা পাওয়া যায়নি' : 'No previous exams found for this class');
        setIsSaving(false);
        return;
      }

      // Pick the most recent one
      const lastExamId = prevExams[0].id;

      // Fetch subjects from that exam
      const { data: prevSubjects, error: subjectsError } = await supabase
        .from('exam_subjects')
        .select('*')
        .eq('exam_id', lastExamId)
        .order('sort_order', { ascending: true });

      if (subjectsError) throw subjectsError;
      if (!prevSubjects || prevSubjects.length === 0) {
        alert(lang === 'bn' ? 'আগের পরীক্ষায় কোনো বিষয় পাওয়া যায়নি' : 'No subjects found in the previous exam');
        setIsSaving(false);
        return;
      }

      // Insert these subjects into current exam
      const newSubjects = prevSubjects.map(s => ({
        exam_id: selectedExam.id,
        subject_name: String(s.subject_name || '').trim().replace(/\s+/g, ' '),
        full_marks: s.full_marks,
        pass_marks: s.pass_marks,
        cq_full_marks: s.cq_full_marks ?? null,
        mcq_full_marks: s.mcq_full_marks ?? null,
        practical_full_marks: s.practical_full_marks ?? null,
        ct_full_marks: s.ct_full_marks ?? 0,
        cq_pass_marks: s.cq_pass_marks ?? null,
        mcq_pass_marks: s.mcq_pass_marks ?? null,
        practical_pass_marks: s.practical_pass_marks ?? null,
        ct_pass_marks: s.ct_pass_marks ?? 0,
        pair_with_id: null, // Reset pair as the ID would be different
        sort_order: s.sort_order || 0,
        is_optional: s.is_optional || false
      }));

      const { error: insertError } = await supabase
        .from('exam_subjects')
        .insert(newSubjects);

      if (insertError) throw insertError;

      if (madrasah?.id) {
        requestManager.invalidatePattern(`exam_subjects:${selectedExam.id}`);
      }
      fetchSubjects(selectedExam.id);
      
      setSuccessTitle(lang === 'bn' ? 'সফল হয়েছে' : 'Success');
      setSuccessMessage(lang === 'bn' ? 'আগের পরীক্ষা থেকে বিষয়গুলো কপি করা হয়েছে।' : 'Subjects have been copied from the previous exam.');
      setModalMode('success');
      setShowSuccessModal(true);
    } catch (err: any) {
      console.error('Error copying subjects:', err);
      alert('Failed to copy subjects: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const confirmDeleteSubject = async () => {
    if (!subjectToDelete) return;
    setIsSaving(true);
    const { error } = await supabase.from('exam_subjects').delete().eq('id', subjectToDelete);
    if (!error && selectedExam) {
      if (madrasah?.id) {
        requestManager.invalidatePattern(`exam_subjects:${selectedExam.id}`);
        // Routine data also depends on subjects
        requestManager.invalidatePattern(`exam_subjects:multiple:`);
        requestManager.invalidatePattern('dashboard_');
      }
      fetchSubjects(selectedExam.id);
    } else if (error) {
       console.error("Error deleting subject", error);
       alert(lang === 'bn' ? "বিষয়টি ডিলিট করা সম্ভব হয়নি।" : "Failed to delete subject.");
    }
    setIsSaving(false);
    setShowDeleteSubjectConfirm(false);
    setSubjectToDelete(null);
  };

  const handleSaveMarks = async () => {
    if (isReadOnly) return;
    if (!selectedExam) return;
    setIsSaving(true);
    const payload: any[] = [];
    const toDelete: { student_id: string; subject_id: string }[] = [];
    
    Object.entries(marksData).forEach(([studentId, subMarks]: any) => {
        // Filter out attendance and sub-mark keys to get actual subject IDs
        const actualSubjectIds = Object.keys(subMarks).filter(key => 
            key !== 'attendance' && !key.endsWith('_cq') && !key.endsWith('_mcq') && !key.endsWith('_practical') && !key.endsWith('_ct')
        );

        actualSubjectIds.forEach((subjectId) => {
            const marks = subMarks[subjectId];
            if (marks !== undefined && marks !== null && marks !== '') {
              const subMeta = subjects.find(s => s.id === subjectId);
              const hasCtConfigured = resultSystem === 'high_school' && Number(subMeta?.ct_full_marks || 0) > 0;
              payload.push({
                  exam_id: selectedExam.id,
                  student_id: studentId,
                  subject_id: subjectId,
                  marks_obtained: parseFloat(marks as string),
                  cq_marks: subMarks[`${subjectId}_cq`] !== undefined && subMarks[`${subjectId}_cq`] !== '' ? parseFloat(subMarks[`${subjectId}_cq`] as string) : null,
                  mcq_marks: subMarks[`${subjectId}_mcq`] !== undefined && subMarks[`${subjectId}_mcq`] !== '' ? parseFloat(subMarks[`${subjectId}_mcq`] as string) : null,
                  practical_marks: subMarks[`${subjectId}_practical`] !== undefined && subMarks[`${subjectId}_practical`] !== '' ? parseFloat(subMarks[`${subjectId}_practical`] as string) : null,
                  ct_marks: hasCtConfigured && subMarks[`${subjectId}_ct`] !== undefined && subMarks[`${subjectId}_ct`] !== '' && subMarks[`${subjectId}_ct`] !== null
                    ? parseFloat(subMarks[`${subjectId}_ct`] as string)
                    : null,
              });
            } else {
              toDelete.push({
                  student_id: studentId,
                  subject_id: subjectId
              });
            }
        });
    });

    // Validate that no marks exceed the subject's full marks
    for (const item of payload) {
        if (item.subject_id === 'attendance') continue;
        const sub = subjects.find(s => s.id === item.subject_id);
        if (sub && item.marks_obtained > sub.full_marks) {
            alert(lang === 'bn' ? `${sub.subject_name} বিষয়ের প্রাপ্ত নম্বর পূর্ণ নম্বর (${sub.full_marks}) এর বেশি হতে পারে না!` : `Obtained marks for ${sub.subject_name} cannot exceed full marks (${sub.full_marks})!`);
            setIsSaving(false);
            return;
        }
    }

    // Proactively ensure JWT is valid before running delete/upsert writes
    await ensureValidSupabaseSession(120);

    // Delete cleared/deleted marks in parallel
    if (toDelete.length > 0) {
        try {
            const delResults = await Promise.all(toDelete.map(item => 
                supabase.from('exam_marks')
                    .delete()
                    .eq('exam_id', selectedExam.id)
                    .eq('student_id', item.student_id)
                    .eq('subject_id', item.subject_id)
            ));
            const firstDelErr = delResults.find(r => r.error)?.error;
            if (firstDelErr) {
                console.error("Error deleting marks:", firstDelErr);
                if (/jwt expired|invalid jwt|refresh_token|pgrst301/i.test(firstDelErr.message || '')) {
                    alert(lang === 'bn' ? 'আপনার লগইন সেশন মেয়াদোত্তীর্ণ হয়েছে। অনুগ্রহ করে পেজ রিলোড করে পুনরায় লগইন করুন।' : 'Your session has expired. Please reload and log in again.');
                    setIsSaving(false);
                    return;
                }
            }
        } catch (delError) {
            console.error("Error deleting marks:", delError);
        }
    }

    // Fast Batch Upsert Logic (All rows in single bulk operation instead of slow loop)
    const validMarksPayload = payload.filter(row => row.subject_id !== 'attendance');
    if (validMarksPayload.length > 0) {
        const { error: upsertError } = await supabase.from('exam_marks').upsert(validMarksPayload, { onConflict: 'exam_id,student_id,subject_id' });
        if (upsertError) {
            if (/jwt expired|invalid jwt|refresh_token|pgrst301/i.test(upsertError.message || '')) {
                console.error("Auth error saving marks:", upsertError);
                alert(lang === 'bn' ? 'আপনার লগইন সেশন মেয়াদোত্তীর্ণ হয়েছে। অনুগ্রহ করে পেজ রিলোড করে পুনরায় লগইন করুন।' : 'Your session has expired. Please reload and log in again.');
                setIsSaving(false);
                return;
            }
            console.warn("Batch upsert warning, retrying in parallel chunks:", upsertError);
            const chunkSize = 40;
            for (let i = 0; i < validMarksPayload.length; i += chunkSize) {
                const chunk = validMarksPayload.slice(i, i + chunkSize);
                const results = await Promise.all(chunk.map(row => supabase.from('exam_marks').upsert(row, { onConflict: 'exam_id,student_id,subject_id' })));
                const firstErr = results.find(r => r.error);
                if (firstErr?.error) {
                    console.error("Error saving marks in chunk:", firstErr.error);
                    const msg = firstErr.error.message || '';
                    if (/jwt expired|invalid jwt|refresh_token|pgrst301/i.test(msg)) {
                        alert(lang === 'bn' ? 'আপনার লগইন সেশন মেয়াদোত্তীর্ণ হয়েছে। অনুগ্রহ করে পেজ রিলোড করে পুনরায় লগইন করুন।' : 'Your session has expired. Please reload and log in again.');
                    } else {
                        alert("Error saving marks: " + msg);
                    }
                    setIsSaving(false);
                    return;
                }
            }
        }
    }
    
    // Save manual attendance to madrasah config
    try {
        const examId = selectedExam.id;
        const currentManualAttendance = (madrasah?.config_json as any)?.exam_manual_attendance || {};
        const examAttendance: any = { ...(currentManualAttendance[examId] || {}) };
        
        Object.entries(marksData).forEach(([studentId, subMarks]: any) => {
            if (subMarks && subMarks.attendance !== undefined) {
                const val = String(subMarks.attendance).trim();
                if (val !== '') {
                    examAttendance[studentId] = val;
                } else {
                    delete examAttendance[studentId];
                }
            }
        });

        if (madrasah?.id) {
          const { data: instData } = await supabase.from('institutions').select('config_json').eq('id', madrasah.id).single();
          const updatedConfig = {
              ...(instData?.config_json || madrasah?.config_json || {}),
              exam_manual_attendance: {
                  ...((instData?.config_json || madrasah?.config_json)?.exam_manual_attendance || {}),
                  [examId]: examAttendance
              }
          };

          const { error: configError } = await supabase.from('institutions').update({ config_json: updatedConfig }).eq('id', madrasah.id);
          if (configError) throw configError;

          madrasah.config_json = updatedConfig;
        }
    } catch (err) {
        console.error("Error saving manual attendance to config:", err);
    }
    
    if (madrasah?.id && selectedExam) {
      requestManager.invalidatePattern(`exam_marks:${selectedExam.id}`);
      requestManager.invalidatePattern('dashboard_');
    }

    setShowSuccessModal(true);
    setIsSaving(false);
  };

  const handleDownloadClassResult = async (downloadLang: 'en' | 'bn' = lang, templateId: 'classic' | 'premium' = selectedResultTemplate) => {
    if (!selectedExam || !madrasah) return;
    
    setIsDownloading(true);
    // Ensure we have marks data and resolved historical students
    let activeStudents = students;
    if (Object.keys(marksData).length === 0 || activeStudents.length === 0) {
        await fetchMarkEntryData(selectedExam.id, selectedExam.class_id);
        const configActiveYearId = madrasah?.config_json?.active_academic_year_id;
        const targetYearId = (selectedExam as any)?.academic_year_id || activeYear?.id || configActiveYearId || null;
        const resolvedClassName = selectedExam.classes?.class_name || classes.find(c => c.id === selectedExam.class_id)?.class_name || '';
        const { data: markIdRows } = await supabase.from('exam_marks').select('student_id').eq('exam_id', selectedExam.id);
        const markStudentIds = Array.from(new Set((markIdRows || []).map((r: any) => r?.student_id).filter(Boolean).map(String)));
        activeStudents = await resolveExamStudents({
          supabase,
          institutionId: madrasah.id,
          classId: selectedExam.class_id,
          className: resolvedClassName,
          academicYearId: targetYearId,
          isActiveYear: isAcademicYearActive(targetYearId, activeYear, configActiveYearId),
          markStudentIds
        });
    }

    const downloadTargetYearId =
      (selectedExam as any)?.academic_year_id ||
      activeYear?.id ||
      madrasah?.config_json?.active_academic_year_id ||
      null;
    const attStats = await fetchClassAttendanceStats(
      selectedExam.class_id,
      activeStudents.map((s: any) => s.id).filter(Boolean),
      downloadTargetYearId
    );
    const manualAttMap = (madrasah?.config_json as any)?.exam_manual_attendance?.[selectedExam.id] || {};

    const enrichedMarksData = { ...marksData };
    activeStudents.forEach(st => {
      const currentMarks = { ...(enrichedMarksData[st.id] || {}) };
      if (currentMarks['attendance'] === undefined || String(currentMarks['attendance']).trim() === '') {
        currentMarks['attendance'] = (manualAttMap[st.id] !== undefined && String(manualAttMap[st.id]).trim() !== '') 
          ? String(manualAttMap[st.id]).trim() 
          : (attStats[st.id] || '0%');
      }
      enrichedMarksData[st.id] = currentMarks;
    });

    try {
      const targetClassId = selectedClassId || selectedExam.class_id;
      const resolvedPdfEngine = resolveResultEngine(selectedExam, madrasah, targetClassId);
      const examForPdf = {
        ...selectedExam,
        class_id: targetClassId,
        result_engine: resolvedPdfEngine.effectiveEngine,
        is_befaq: resolvedPdfEngine.isBefaq,
        section: resultSheetSectionRef.current.trim() || undefined,
        group: resultSheetGroupRef.current.trim() || undefined,
      };

      await generateClassResultPDF(
          examForPdf,
          subjects,
          activeStudents,
          enrichedMarksData,
          madrasah,
          downloadLang,
          (p) => setDownloadProgress(p),
          templateId
      );
    } catch (error) {
      console.error('Download error:', error);
      alert('Error downloading PDF');
    } finally {
      setIsDownloading(false);
    }
  };

  const buildPreparedMarksForStudent = (studentId: string, examId?: string, examClassId?: string) => {
    const studentMarks = marksData[studentId] || {};

    const localResultSystem = resolveExamResultSystem(
      examId && selectedExam?.id === examId ? selectedExam : { id: examId, class_id: examClassId },
      examClassId || selectedClassId || selectedExam?.class_id
    );
    const isBefaqLocal = localResultSystem === 'befaq';

    // Pre-compute paired subject group outcomes (parent + children via pair_with_id)
    const pairedOutcomeBySubjectId = new Map<
      string,
      {
        grade: string;
        gpa: string;
        compFailure: { cqFailed: boolean; mcqFailed: boolean; practicalFailed: boolean; ctFailed?: boolean; anyFailed: boolean };
      }
    >();

    if (!isBefaqLocal) {
      subjects.forEach(parent => {
        if (parent.pair_with_id) return;
        const children = subjects.filter(child => child.pair_with_id === parent.id);
        if (children.length === 0) return;

        const pairedSubjects = [parent, ...children];
        const combinedObtained = pairedSubjects.reduce(
          (sum, pSub) => sum + parseFloat(studentMarks[pSub.id] || '0'),
          0
        );
        const combinedFull = pairedSubjects.reduce(
          (sum, pSub) => sum + (pSub.full_marks || 100),
          0
        );
        const combinedPassMark = pairedSubjects.reduce(
          (sum, pSub) => sum + resolvePassMark(pSub.pass_marks, pSub.full_marks || 100),
          0
        );
        const pairedMarks = pairedSubjects.map(pSub => ({
          cq: studentMarks[`${pSub.id}_cq`],
          mcq: studentMarks[`${pSub.id}_mcq`],
          practical: studentMarks[`${pSub.id}_practical`],
          ct: studentMarks[`${pSub.id}_ct`]
        }));

        const combinedCompFailure = localResultSystem === 'high_school'
          ? getCombinedComponentFailureDetails(pairedSubjects, pairedMarks)
          : { cqFailed: false, mcqFailed: false, practicalFailed: false, ctFailed: false, anyFailed: false };

        const combinedFailed = combinedObtained < combinedPassMark || combinedCompFailure.anyFailed;
        const combinedPct = combinedFull > 0 ? (combinedObtained / combinedFull) * 100 : 0;
        const combinedGrade = getSubjectGradeAndPoint(combinedPct, !combinedFailed);

        pairedSubjects.forEach(pSub => {
          pairedOutcomeBySubjectId.set(pSub.id, {
            grade: combinedGrade.grade,
            gpa: combinedGrade.gpa,
            compFailure: combinedCompFailure
          });
        });
      });
    }

    return subjects.map(s => {
      const obtained = parseFloat(studentMarks[s.id] || '0');
      const full = s.full_marks || 100;
      const pass = resolvePassMark(s.pass_marks, full);
      const pct = full > 0 ? (obtained / full) * 100 : 0;

      const pairedOutcome = pairedOutcomeBySubjectId.get(s.id);

      let subGrade: { grade: string; gpa: string };
      let compFailure: { cqFailed: boolean; mcqFailed: boolean; practicalFailed: boolean; ctFailed?: boolean; anyFailed: boolean };

      if (pairedOutcome) {
        subGrade = { grade: pairedOutcome.grade, gpa: pairedOutcome.gpa };
        compFailure = pairedOutcome.compFailure;
      } else if (isBefaqLocal) {
        const befaqSub = getBefaqGradeAndGpa(pct);
        subGrade = { grade: befaqSub.grade, gpa: befaqSub.gpa };
        compFailure = { cqFailed: false, mcqFailed: false, practicalFailed: false, ctFailed: false, anyFailed: false };
      } else {
        let hasFailedSub = obtained < pass;
        compFailure = localResultSystem === 'high_school'
          ? getHighSchoolComponentFailureDetails(s, {
              cq: studentMarks[`${s.id}_cq`],
              mcq: studentMarks[`${s.id}_mcq`],
              practical: studentMarks[`${s.id}_practical`],
              ct: studentMarks[`${s.id}_ct`]
            })
          : { cqFailed: false, mcqFailed: false, practicalFailed: false, ctFailed: false, anyFailed: false };

        if (compFailure.anyFailed) {
          hasFailedSub = true;
        }
        subGrade = getSubjectGradeAndPoint(pct, !hasFailedSub);
      }

      const classHighest = Object.keys(marksData || {}).reduce((max, stdId) => {
        const markVal = parseFloat(marksData[stdId]?.[s.id] || '0');
        return markVal > max ? markVal : max;
      }, 0);

      return {
        id: s.id,
        subject_name: s.subject_name,
        marks_obtained: obtained,
        grade: subGrade.grade,
        grade_point: subGrade.gpa,
        full_marks: full,
        pass_marks: pass,
        class_highest: classHighest,
        is_optional: getIsSubjectOptionalForStudent(studentId, s.id, examId, examClassId, s.is_optional),
        cq_marks: studentMarks[`${s.id}_cq`] ?? null,
        mcq_marks: studentMarks[`${s.id}_mcq`] ?? null,
        practical_marks: studentMarks[`${s.id}_practical`] ?? null,
        ct_marks: studentMarks[`${s.id}_ct`] ?? null,
        cq_full_marks: s.cq_full_marks ?? null,
        mcq_full_marks: s.mcq_full_marks ?? null,
        practical_full_marks: s.practical_full_marks ?? null,
        ct_full_marks: s.ct_full_marks ?? 0,
        cq_pass_marks: s.cq_pass_marks ?? null,
        mcq_pass_marks: s.mcq_pass_marks ?? null,
        practical_pass_marks: s.practical_pass_marks ?? null,
        ct_pass_marks: s.ct_pass_marks ?? 0,
        cq_failed: compFailure.cqFailed,
        mcq_failed: compFailure.mcqFailed,
        practical_failed: compFailure.practicalFailed,
        ct_failed: Boolean(compFailure.ctFailed),
        pair_with_id: s.pair_with_id ?? null
      };
    });
  };

  const handleDownloadMassMarksheets = async (downloadLang: 'en' | 'bn' = lang, _templateId: 'classic' | 'premium' = 'classic', layoutMode: 'a4_one' | 'a4_two' = marksheetLayoutMode) => {
    if (!selectedExam || !madrasah) return;
    
    setIsDownloading(true);
    setDownloadProgress(2);
    try {
      if (Object.keys(marksData).length === 0) {
          await fetchMarkEntryData(selectedExam.id, selectedExam.class_id);
      }
      
      const manualAttMap = (madrasah?.config_json as any)?.exam_manual_attendance?.[selectedExam.id] || {};
      
      // Always fetch fresh ranking to guarantee active merit mode is applied to PDF marksheets
      const currentRanking = await fetchRanking(selectedExam.id, selectedExam.class_id);

      const configActiveYearId = madrasah?.config_json?.active_academic_year_id;
      const targetYearId = (selectedExam as any)?.academic_year_id || activeYear?.id || configActiveYearId || null;
      const resolvedClassName = selectedExam.classes?.class_name || classes.find(c => c.id === selectedExam.class_id)?.class_name || '';
      const activeStudents = students.length > 0
        ? students
        : await resolveExamStudents({
            supabase,
            institutionId: madrasah.id,
            classId: selectedExam.class_id,
            className: resolvedClassName,
            academicYearId: targetYearId,
            isActiveYear: isAcademicYearActive(targetYearId, activeYear, configActiveYearId),
            markStudentIds: currentRanking.map((r: any) => String(r?.student_id || '')).filter(Boolean)
          });

      const attStats = await fetchClassAttendanceStats(
        selectedExam.class_id,
        activeStudents.map((s: any) => s.id).filter(Boolean),
        targetYearId
      );
      
      const validStudents = currentRanking.filter((item: any) => activeStudents.find(st => st.id === item.student_id));
      
      if (validStudents.length === 0) {
        setModalMode('error');
        setSuccessTitle(downloadLang === 'bn' ? 'কোনো শিক্ষার্থী পাওয়া যায়নি' : 'No Students Found');
        setSuccessMessage(downloadLang === 'bn' ? 'মার্কশীট তৈরির জন্য কোনো শিক্ষার্থী পাওয়া যায়নি।' : 'No students found for marksheets.');
        setShowSuccessModal(true);
        return;
      }

      const preppedStudents = validStudents.map((item: any) => {
          const studentObj = activeStudents.find(st => st.id === item.student_id);
          const resultInfo = calculateStudentResult(item.student_id, subjects);
          
          const studentAtt = (marksData[item.student_id]?.['attendance'] !== undefined && String(marksData[item.student_id]?.['attendance']).trim() !== '')
            ? String(marksData[item.student_id]?.['attendance']).trim()
            : ((manualAttMap[item.student_id] !== undefined && String(manualAttMap[item.student_id]).trim() !== '')
                ? String(manualAttMap[item.student_id]).trim()
                : (attStats[item.student_id] || 'N/A'));
          const preparedMarks = buildPreparedMarksForStudent(item.student_id, selectedExam.id, selectedExam.class_id);
          
          return {
             info: {
                 ...studentObj,
                 student_name: item.student_name, 
                 roll: item.roll, 
                 classes: { class_name: selectedExam.classes?.class_name }, 
                 photo_url: studentObj?.photo_url, 
                 attendance: studentAtt, 
                 merit_position: item.rank || '-', 
                 gpa: resultInfo.gpa,
                 grade: resultInfo.grade,
                 smart_remarks: examRemarksMap[item.student_id]?.full_remark_bn || examRemarksMap[item.student_id]?.full_remark_en || (studentObj as any)?.smart_remarks,
                 teacher_remarks: examRemarksMap[item.student_id]?.full_remark_bn || examRemarksMap[item.student_id]?.full_remark_en || (studentObj as any)?.teacher_remarks
             },
             marks: preparedMarks
          };
      });

      const targetClassId = selectedClassId || selectedExam.class_id;
      const resolvedPdfEngine = resolveResultEngine(selectedExam, madrasah, targetClassId);
      const examForPdf = {
        ...selectedExam,
        class_id: targetClassId,
        result_engine: resolvedPdfEngine.effectiveEngine,
        is_befaq: resolvedPdfEngine.isBefaq
      };

      await generateMassMarksheetPDF(
          preppedStudents,
          examForPdf,
          madrasah,
          downloadLang,
          (p) => setDownloadProgress(p),
          'classic',
          layoutMode
      );
    } catch (error) {
      console.error('Download error:', error);
      setModalMode('error');
      setSuccessTitle(downloadLang === 'bn' ? 'ডাউনলোড ব্যর্থ' : 'Download Failed');
      setSuccessMessage(downloadLang === 'bn' ? 'মার্কশীট ডাউনলোডে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।' : 'Error downloading PDF. Please try again.');
      setShowSuccessModal(true);
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-20 relative">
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

      {/* Loading Overlay */}
      {isSaving && (
        <div className="fixed inset-0 bg-white/80 backdrop-blur-sm z-[9999] flex flex-col items-center justify-center">
          <div className="relative">
            <div className="w-16 h-16 border-4 border-blue-100 border-t-blue-600 rounded-full animate-spin"></div>
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="w-8 h-8 bg-blue-600 rounded-full animate-pulse"></div>
            </div>
          </div>
          <p className="mt-4 text-blue-900 font-black tracking-widest uppercase text-sm animate-pulse">
            {lang === 'bn' ? 'অপেক্ষা করুন...' : 'Please Wait...'}
          </p>
        </div>
      )}
      {activeTab !== 'final-results' && (
      <div className="flex items-center justify-between px-2">
        <div className="flex items-center gap-3">
          <button onClick={view === 'list' ? onBack : () => setView('list')} className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-blue-50 border-blue-100 text-[#2563EB]'}`}>
            <ArrowLeft size={20}/>
          </button>
          <h1 className={`text-lg sm:text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'} font-noto truncate max-w-[50vw]`}>
            {activeTab === 'exams' && view === 'list' ? t('exams', lang) : 
             activeTab === 'exams' && selectedExam ? selectedExam.exam_name :
             activeTab === 'seat-plan' ? 'Seat Plan' :
             activeTab === 'analytics' ? t('prediction_system', lang) : t('exams', lang)}
          </h1>
          {activeTab === 'exams' && view === 'report' && (
              <div className="flex items-center gap-2">
                <button onClick={() => {
                    setDownloadAction(() => (l: 'en' | 'bn', tId?: 'classic' | 'premium') => handleDownloadClassResult(l, tId));
                    setDownloadActionType('result-sheet');
                    setShowDownloadLangModal(true);
                }} className="px-2.5 h-8 bg-blue-50 text-[#2563EB] rounded-lg flex items-center justify-center border border-blue-100 hover:bg-blue-100 transition-colors text-[10px] font-black uppercase tracking-widest gap-1.5">
                    <Download size={14} />
                    {lang === 'bn' ? 'ফলাফল' : 'Result'}
                </button>
                <button onClick={() => {
                    setDownloadAction(() => (l: 'en' | 'bn', _tId?: 'classic' | 'premium', lMode?: 'a4_two' | 'a4_one') => handleDownloadMassMarksheets(l, 'classic', lMode));
                    setDownloadActionType('marksheet');
                    setShowDownloadLangModal(true);
                }} className="px-2.5 h-8 bg-purple-50 text-purple-600 rounded-lg flex items-center justify-center border border-purple-100 hover:bg-purple-100 transition-colors text-[10px] font-black uppercase tracking-widest gap-1.5">
                    <Printer size={14} />
                    {lang === 'bn' ? 'মার্কশীট' : 'Marksheet'}
                </button>
              </div>
          )}
        </div>
        {activeTab === 'exams' && view === 'list' && role === 'madrasah_admin' && (
            <div className="flex gap-2 items-center">
                <button
                  onClick={() => setShowExamSettingsModal(true)}
                  className={`w-10 h-10 rounded-xl flex items-center justify-center border shadow-sm active:scale-95 transition-all ${
                    madrasah?.theme === 'dark' 
                      ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700' 
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                  title={lang === 'bn' ? 'পরীক্ষা ও মেধা সেটিংস' : 'Exam & Merit Settings'}
                >
                  <Settings size={20} />
                </button>
                {!isReadOnly && selectedClassId && (
                    <button onClick={() => { setClassId(selectedClassId); setShowAddExam(true); }} className="w-10 h-10 bg-[#2563EB] text-white rounded-xl shadow-premium flex items-center justify-center active:scale-95 transition-all"><Plus size={20}/></button>
                )}
                <button onClick={() => setActiveTab('final-results')} className={`w-10 h-10 rounded-xl flex items-center justify-center border shadow-sm active:scale-95 transition-all ${madrasah?.theme === 'dark' ? 'bg-purple-500/20 text-purple-400 border-purple-500/30' : 'bg-purple-50 text-purple-600 border-purple-100'}`} title="Final Results">
                  <Trophy size={20} />
                </button>
            </div>
        )}
      </div>
      )}

      {activeTab !== 'final-results' && (
      <div className={`flex p-1.5 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-100'} rounded-[1.5rem] border overflow-x-auto no-scrollbar`}>
        <button onClick={() => setActiveTab('exams')} className={`flex-1 min-w-[85px] py-3 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all duration-300 ${activeTab === 'exams' ? 'bg-[#2563EB] text-white shadow-premium' : 'text-slate-400'}`}>
            {t('exams', lang)}
        </button>
        {modules.seat_plan && (
          <button onClick={() => setActiveTab('seat-plan')} className={`flex-1 min-w-[85px] py-3 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all duration-300 ${activeTab === 'seat-plan' ? 'bg-[#2563EB] text-white shadow-premium' : 'text-slate-400'}`}>
              {lang === 'bn' ? 'আসন বিন্যাস' : 'Seat Plan'}
          </button>
        )}
        {modules.exam_routine && (
          <button onClick={() => setActiveTab('exam-routine')} className={`flex-1 min-w-[85px] py-3 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all duration-300 ${activeTab === 'exam-routine' ? 'bg-[#2563EB] text-white shadow-premium' : 'text-slate-400'}`}>
              {lang === 'bn' ? 'পরীক্ষার রুটিন' : 'Exam Routine'}
          </button>
        )}
        <button onClick={() => setActiveTab('analytics')} className={`flex-1 min-w-[85px] py-3 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all duration-300 ${activeTab === 'analytics' ? 'bg-[#2563EB] text-white shadow-premium' : 'text-slate-400'}`}>
            {lang === 'bn' ? 'অ্যানালিটিক্স' : 'Analytics'}
        </button>
      </div>
      )}

      {activeTab === 'analytics' && madrasah && (
          <SmartResultAnalytics institutionId={madrasah.id} lang={lang} madrasah={madrasah} />
      )}

      {activeTab === 'final-results' && (
          <FinalResults lang={lang} madrasah={madrasah} role={role} activeYear={activeYear} profile={profile} onBack={() => setActiveTab('exams')} />
      )}

      {activeTab === 'seat-plan' && (
        <div className="space-y-6">
            {/* Configuration Section */}
            <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-6 rounded-[2.5rem] border shadow-bubble space-y-6`}>
                <h3 className={`text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>Seat Plan Configuration</h3>
                
                {/* Class Selection */}
                <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Select Classes</label>
                    <div className="flex flex-wrap gap-2">
                        {classes.map(c => (
                            <button 
                                key={c.id}
                                onClick={() => {
                                    if (selectedClassesForSeatPlan.includes(c.id)) {
                                        setSelectedClassesForSeatPlan(prev => prev.filter(id => id !== c.id));
                                    } else {
                                        setSelectedClassesForSeatPlan(prev => [...prev, c.id]);
                                    }
                                }}
                                className={`px-4 py-2 rounded-xl text-xs font-black border transition-all ${selectedClassesForSeatPlan.includes(c.id) ? (madrasah?.theme === 'dark' ? 'bg-blue-500/20 text-blue-400 border-blue-500/30' : 'bg-blue-50 text-[#2563EB] border-blue-200') : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 border-slate-700' : 'bg-slate-50 text-slate-400 border-slate-100')}`}
                            >
                                {c.class_name}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Exam Selection */}
                <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'পরীক্ষা নির্বাচন করুন' : 'Select Exam'}</label>
                    <select
                        value={selectedSeatPlanExamId}
                        onChange={(e) => setSelectedSeatPlanExamId(e.target.value)}
                        className={`w-full h-11 px-3.5 py-2 text-xs font-black rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-200 text-slate-600 focus:border-blue-500'} outline-none`}
                    >
                        <option value="">{lang === 'bn' ? '-- পরীক্ষা নির্বাচন করুন (ঐচ্ছিক) --' : '-- Select Exam (Optional) --'}</option>
                        {exams
                            .filter(e => selectedClassesForSeatPlan.length === 0 || selectedClassesForSeatPlan.includes(e.class_id))
                            .map(e => (
                                <option key={e.id} value={e.id}>{e.exam_name}</option>
                            ))
                        }
                    </select>
                </div>

                {/* Room Configuration */}
                <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Rooms & Capacity</label>
                    {rooms.map((room, idx) => (
                        <div key={room.id} className="flex gap-2">
                            <input 
                                type="text" 
                                value={room.room_name}
                                onChange={(e) => {
                                    const newRooms = [...rooms];
                                    newRooms[idx].room_name = e.target.value;
                                    setRooms(newRooms);
                                }}
                                className={`flex-1 h-10 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E293B]'} rounded-xl px-3 text-xs font-bold outline-none`}
                                placeholder="Room Name"
                            />
                            <input 
                                type="number" 
                                value={room.capacity}
                                onChange={(e) => {
                                    const newRooms = [...rooms];
                                    newRooms[idx].capacity = parseInt(e.target.value) || 0;
                                    setRooms(newRooms);
                                }}
                                className={`w-24 h-10 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E293B]'} rounded-xl px-3 text-xs font-bold outline-none`}
                                placeholder="Capacity"
                            />
                            <button onClick={() => setRooms(rooms.filter((_, i) => i !== idx))} className="w-10 h-10 bg-red-50 text-red-500 rounded-xl flex items-center justify-center"><Trash2 size={16}/></button>
                        </div>
                    ))}
                    <button onClick={() => setRooms([...rooms, { id: Date.now().toString(), room_name: `Room ${101 + rooms.length}`, capacity: 30 }])} className="text-xs font-black text-[#2563EB] flex items-center gap-1 mt-2">
                        <Plus size={14}/> Add Room
                    </button>
                </div>

                {/* Options */}
                <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Template</label>
                    <div className="grid grid-cols-2 gap-2">
                        {seatPlanTemplates.map(t => (
                            <button 
                                key={t.id}
                                onClick={() => setSelectedSeatPlanTemplate(t.id)}
                                className={`p-3 rounded-xl border text-left transition-all ${selectedSeatPlanTemplate === t.id ? (madrasah?.theme === 'dark' ? 'bg-blue-500/20 border-blue-500/30 ring-2 ring-blue-500/20' : 'bg-blue-50 border-blue-200 ring-2 ring-blue-100') : (madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-slate-50 border-slate-100 hover:bg-slate-100')}`}
                            >
                                <div className={`font-black text-xs ${selectedSeatPlanTemplate === t.id ? (madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]') : (madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-600')}`}>{t.name}</div>
                                <div className="text-[10px] text-slate-400 mt-1">{t.description}</div>
                            </button>
                        ))}
                    </div>
                </div>

                <div className="flex items-center gap-2">
                    <input 
                        type="checkbox" 
                        checked={seatPlanConfig.randomize}
                        onChange={(e) => setSeatPlanConfig(prev => ({ ...prev, randomize: e.target.checked }))}
                        className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                    />
                    <label className={`text-xs font-bold ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-600'}`}>Randomize Seating</label>
                </div>

                <button onClick={handleGenerateSeatPlan} disabled={loading} className="w-full h-14 bg-[#2563EB] text-white font-black rounded-2xl shadow-premium flex items-center justify-center gap-2 active:scale-95 transition-all">
                    {loading && seatAssignments.length === 0 ? <Loader2 className="animate-spin" /> : <><RefreshCw size={20}/> Generate Seat Plan</>}
                </button>
            </div>

            {/* Results */}
            {seatAssignments.length > 0 && (
                <div className="space-y-4">
                    <div className="flex items-center justify-between">
                        <h3 className={`text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>Generated Plan</h3>
                        <button onClick={() => {
                            setDownloadAction(() => (l: 'en' | 'bn') => handleDownloadSeatPlan(l));
                            setDownloadActionType('seat-plan');
                            setShowDownloadLangModal(true);
                        }} className={`px-4 py-2 ${madrasah?.theme === 'dark' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-emerald-50 text-emerald-600 border-emerald-100'} rounded-xl font-black text-xs flex items-center gap-2 border`}>
                            <Printer size={16}/> Print / Download
                        </button>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {rooms.map(room => {
                            const roomAssignments = seatAssignments.filter(sa => sa.room_name === room.room_name);
                            if (roomAssignments.length === 0) return null;
                            
                            return (
                                <div key={room.id} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-5 rounded-[2rem] border shadow-bubble`}>
                                    <div className="flex justify-between items-center mb-4">
                                        <h4 className={`font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{room.room_name}</h4>
                                        <span className={`text-[10px] font-bold ${madrasah?.theme === 'dark' ? 'text-slate-400 bg-slate-800' : 'text-slate-400 bg-slate-50'} px-2 py-1 rounded-lg`}>{roomAssignments.length} / {room.capacity}</span>
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 font-solaiman">
                                        {roomAssignments.map(sa => (
                                            <div key={sa.student_id} className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-200'} p-2.5 rounded-xl border flex flex-col justify-between text-left h-[90px]`}>
                                                <div className="flex items-center justify-between gap-1 mb-1 border-b border-slate-200/50 pb-1">
                                                    <span className={`text-[10px] font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>আসন {sa.seat_number}</span>
                                                    <span className="text-[9px] font-mono font-bold text-slate-400">রোল {sa.roll}</span>
                                                </div>
                                                <div className={`text-[11px] font-black leading-tight ${madrasah?.theme === 'dark' ? 'text-slate-200' : 'text-slate-800'} break-words line-clamp-2 my-auto`}>
                                                    {sa.student_name}
                                                </div>
                                                <div className="text-[9px] font-extrabold text-slate-400 truncate mt-1 pt-0.5 border-t border-slate-200/40">
                                                    {sa.class_name}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
      )}

      {activeTab === 'exam-routine' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            
            {/* Left Controls Column */}
            <div className="lg:col-span-1 space-y-4">
              <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-6 rounded-[2.5rem] border shadow-bubble space-y-6`}>
                <h3 className={`text-base font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto flex items-center gap-2`}>
                  <Calendar size={18} className="text-emerald-600" />
                  {lang === 'bn' ? 'রুটিন কনফিগারেশন' : 'Routine Configuration'}
                </h3>

                {/* Active Editing Notification Banner */}
                {editingRoutineId && (
                  <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-2xl flex items-center justify-between gap-2 shadow-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-7 h-7 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                        <Edit3 size={13} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] font-black text-amber-900 dark:text-amber-200 uppercase tracking-wider font-noto">
                          {lang === 'bn' ? 'এডিট মোড সক্রিয়' : 'Editing Mode Active'}
                        </p>
                        <p className="text-xs font-bold text-amber-700 dark:text-amber-300 truncate max-w-[160px] sm:max-w-[180px]">
                          {editingRoutineName || customRoutineTitle || (lang === 'bn' ? 'রুটিন' : 'Routine')}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleCreateNewRoutine}
                      className="text-[10px] font-black bg-white dark:bg-slate-800 hover:bg-amber-100 text-amber-800 dark:text-amber-200 px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-700 shadow-xs transition-colors shrink-0 whitespace-nowrap"
                    >
                      {lang === 'bn' ? '+ নতুন তৈরি' : '+ New'}
                    </button>
                  </div>
                )}

                {/* Routine Selection Mode Option */}
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'রুটিনের ধরণ' : 'Routine Type'}</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => setRoutineSelectionMode('all')}
                      className={`py-2 px-1 rounded-xl text-xs font-black border transition-all ${routineSelectionMode === 'all' ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-premium' : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100')}`}
                    >
                      {lang === 'bn' ? 'সব ক্লাস' : 'All Classes'}
                    </button>
                    <button
                      onClick={() => setRoutineSelectionMode('class')}
                      className={`py-2 px-1 rounded-xl text-xs font-black border transition-all ${routineSelectionMode === 'class' ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-premium' : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100')}`}
                    >
                      {lang === 'bn' ? 'ক্লাস ভিত্তিক' : 'Class-wise'}
                    </button>
                    <button
                      onClick={() => setRoutineSelectionMode('saved')}
                      className={`py-2 px-1 rounded-xl text-xs font-black border transition-all ${routineSelectionMode === 'saved' ? 'bg-emerald-600 border-emerald-600 text-white shadow-premium' : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100')}`}
                    >
                      {lang === 'bn' ? 'সেভ করা রুটিন' : 'Saved'}
                    </button>
                  </div>
                </div>

                {/* Options below the tabs - only show when not in 'saved' tab */}
                {routineSelectionMode !== 'saved' && (
                  <>
                    {/* Dropdown for class selection */}
                    {routineSelectionMode === 'class' && (
                      <div className="space-y-4 pt-2 border-t border-dashed border-slate-200/50 animate-fadeIn">
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'ক্লাস নির্বাচন করুন' : 'Select Class'}</label>
                      <select
                        value={selectedRoutineClassId}
                        onChange={e => setSelectedRoutineClassId(e.target.value)}
                        className={`w-full px-3.5 py-2.5 text-xs font-black rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-200 text-slate-600 focus:border-blue-500'} outline-none`}
                      >
                        {classes.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.class_name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {/* Specific Exam Selection */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'পরীক্ষা নির্বাচন করুন' : 'Select Exam'}</label>
                      <select
                        value={selectedRoutineExamId}
                        onChange={e => setSelectedRoutineExamId(e.target.value)}
                        className={`w-full px-3.5 py-2.5 text-xs font-black rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-200 text-slate-600 focus:border-blue-500'} outline-none`}
                      >
                        <option value="">{lang === 'bn' ? '-- সর্বশেষ পরীক্ষা --' : '-- Latest Exam --'}</option>
                        {exams.filter(e => e.class_id === selectedRoutineClassId).map(e => (
                          <option key={e.id} value={e.id}>
                            {e.exam_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* Name override & class/exam selection for Master Routine */}
                {routineSelectionMode === 'all' && (
                  <div className="space-y-4 pt-2 border-t border-dashed border-slate-200/50 animate-fadeIn">
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'পরীক্ষার নাম' : 'Exam Title'}</label>
                      <input 
                        type="text" 
                        value={customRoutineTitle} 
                        onChange={e => setCustomRoutineTitle(e.target.value)} 
                        className={`w-full px-3.5 py-2.5 text-xs font-bold rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-200 text-slate-700 focus:border-blue-500'} outline-none transition-all`} 
                        placeholder={lang === 'bn' ? 'যেমন: প্রথম সাময়িক পরীক্ষা (ঐচ্ছিক)' : 'e.g., Half Yearly Exam (Optional)'}
                      />
                    </div>

                    {/* Multi-select Classes for Master Routine */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                          {lang === 'bn' ? 'নির্দিষ্ট ক্লাস বাছাই করুন' : 'Select Classes'}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded-md ${
                            selectedMasterClassIds.length > 0
                              ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                          }`}>
                            {selectedMasterClassIds.length > 0
                              ? (lang === 'bn' ? `${selectedMasterClassIds.length}/${classes.length} টি ক্লাস` : `${selectedMasterClassIds.length}/${classes.length} Selected`)
                              : (lang === 'bn' ? `সব ক্লাস (${classes.length})` : `All (${classes.length})`)}
                          </span>
                          {classes.length > 0 && selectedMasterClassIds.length !== classes.length && (
                            <button
                              type="button"
                              onClick={() => setSelectedMasterClassIds(classes.map(c => c.id))}
                              className="text-[10px] font-black text-blue-600 hover:text-blue-700 dark:text-blue-400 px-1.5 py-0.5 rounded-md hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
                            >
                              {lang === 'bn' ? 'সব বাছাই' : 'Select All'}
                            </button>
                          )}
                          {selectedMasterClassIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSelectedMasterClassIds([])}
                              className="text-[10px] font-black text-slate-500 hover:text-red-600 px-1.5 py-0.5 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                            >
                              {lang === 'bn' ? 'রিসেট' : 'Reset'}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className={`max-h-44 overflow-y-auto w-full p-2.5 rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                        {classes.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {classes.map((cls) => {
                              const isSelected = selectedMasterClassIds.includes(cls.id);
                              return (
                                <button
                                  key={cls.id}
                                  type="button"
                                  onClick={() => {
                                    const nextIds = isSelected
                                      ? selectedMasterClassIds.filter(id => id !== cls.id)
                                      : [...selectedMasterClassIds, cls.id];
                                    setSelectedMasterClassIds(nextIds);
                                    if (nextIds.length > 0 && selectedRoutineAllExamIds.length > 0) {
                                      setSelectedRoutineAllExamIds(prev =>
                                        prev.filter(examId => {
                                          const ex = exams.find(x => x.id === examId);
                                          return ex ? nextIds.includes(ex.class_id) : false;
                                        })
                                      );
                                    }
                                  }}
                                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black border transition-all flex items-center gap-1.5 active:scale-95 ${
                                    isSelected
                                      ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-xs'
                                      : (madrasah?.theme === 'dark'
                                          ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-blue-500'
                                          : 'bg-white border-slate-200 text-slate-600 hover:border-blue-400 hover:text-blue-700')
                                  }`}
                                >
                                  <span className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[9px] leading-none border ${
                                    isSelected
                                      ? 'bg-white/20 border-white/40 text-white'
                                      : (madrasah?.theme === 'dark' ? 'border-slate-600' : 'border-slate-300')
                                  }`}>
                                    {isSelected ? '✓' : ''}
                                  </span>
                                  <span>{cls.class_name}</span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-[11px] font-bold text-slate-400 text-center py-2">
                            {lang === 'bn' ? 'কোনো ক্লাস পাওয়া যায়নি' : 'No classes found'}
                          </p>
                        )}
                      </div>
                      <p className="text-[10px] font-bold text-slate-400 leading-snug">
                        {selectedMasterClassIds.length === 0
                          ? (lang === 'bn' ? 'কোনো ক্লাস বাছাই না করলে সব ক্লাস মাস্টার রুটিনে থাকবে।' : 'All classes are included when none are specifically picked.')
                          : (lang === 'bn' ? 'শুধুমাত্র নির্বাচিত ক্লাসগুলো মাস্টার রুটিন ও পিডিএফ-এ দেখা যাবে।' : 'Only the selected classes will appear in the master routine & PDF.')}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'পরীক্ষা নির্বাচন করুন (ঐচ্ছিক)' : 'Select Exams (Optional)'}</label>
                      <div className={`max-h-52 overflow-y-auto w-full p-2 text-xs font-bold rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'} space-y-1.5`}>
                        {(() => {
                          const visibleExams = [...exams]
                            .filter(e => selectedMasterClassIds.length === 0 || selectedMasterClassIds.includes(e.class_id))
                            .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
                          if (visibleExams.length === 0) {
                            return (
                              <p className="text-[11px] font-bold text-slate-400 p-2 text-center">
                                {lang === 'bn' ? 'নির্বাচিত ক্লাসের কোনো পরীক্ষা পাওয়া যায়নি (ম্যানুয়ালি বিষয় লিখতে পারবেন)' : 'No exams found for selected classes (you can type subjects manually)'}
                              </p>
                            );
                          }
                          return visibleExams.map((e) => {
                            const cls = classes.find(c => c.id === e.class_id);
                            return (
                              <label key={e.id} className="flex items-start gap-2 cursor-pointer p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors">
                                <input 
                                  type="checkbox" 
                                  className="rounded w-4 h-4 text-emerald-600 focus:ring-emerald-500 mt-0.5"
                                  checked={selectedRoutineAllExamIds.includes(e.id)}
                                  onChange={(evt) => {
                                    if (evt.target.checked) {
                                      setSelectedRoutineAllExamIds(prev => [...prev, e.id]);
                                    } else {
                                      setSelectedRoutineAllExamIds(prev => prev.filter(id => id !== e.id));
                                    }
                                  }}
                                />
                                <span className="leading-tight">
                                  {e.exam_name} <span className="text-emerald-600 opacity-80 whitespace-nowrap ml-1">({cls?.class_name})</span>
                                </span>
                              </label>
                            );
                          });
                        })()}
                      </div>
                    </div>
                  </div>
                )}

                {/* Theme Selection */}
                <div className="space-y-4 pt-2 border-t border-dashed border-slate-200/50 animate-fadeIn">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                       <Palette size={12} className="text-emerald-600" />
                       {lang === 'bn' ? 'থিম কালার নির্বাচন করুন' : 'Select Theme Color'}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { id: 'emerald', color: '#013c28', label: lang === 'bn' ? 'সবুজ' : 'Emerald' },
                        { id: 'blue', color: '#1e3a8a', label: lang === 'bn' ? 'নীল' : 'Blue' },
                        { id: 'slate', color: '#334155', label: lang === 'bn' ? 'ধূসর' : 'Slate' },
                        { id: 'purple', color: '#581c87', label: lang === 'bn' ? 'বেগুনি' : 'Purple' },
                        { id: 'rose', color: '#881337', label: lang === 'bn' ? 'লাল' : 'Rose' }
                      ].map((theme) => (
                        <button
                          key={theme.id}
                          onClick={() => setRoutineThemeColor(theme.id)}
                          className={`flex items-center gap-2 px-3 py-1.5 rounded-full border transition-all text-[10px] font-bold ${routineThemeColor === theme.id ? 'border-transparent shadow-md text-white' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}
                          style={{ backgroundColor: routineThemeColor === theme.id ? theme.color : undefined }}
                        >
                          <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: theme.color }}></div>
                          {theme.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Font Scale Selection */}
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <Type size={12} className="text-emerald-600" />
                        {lang === 'bn' ? 'ফন্ট সাইজ' : 'Font Size'}
                      </span>
                      <span className="text-[10px] font-bold text-emerald-600">
                        {fontScale === 1.0 ? (lang === 'bn' ? 'স্বাভাবিক' : 'Normal') : fontScale === 1.2 ? (lang === 'bn' ? 'বড়' : 'Large') : (lang === 'bn' ? 'অনেক বড়' : 'Extra Large')}
                      </span>
                    </label>
                    <div className={`grid grid-cols-3 gap-1 p-1 rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-100 border-slate-200'}`}>
                      <button
                        type="button"
                        onClick={() => setFontScale(1.0)}
                        className={`h-8 rounded-lg text-[10px] font-black tracking-wider transition-all flex items-center justify-center ${fontScale === 1.0 ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs' : 'text-slate-500 hover:text-slate-700'}`}
                      >
                        {lang === 'bn' ? 'স্বাভাবিক' : 'Normal'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFontScale(1.2)}
                        className={`h-8 rounded-lg text-[10px] font-black tracking-wider transition-all flex items-center justify-center ${fontScale === 1.2 ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs' : 'text-slate-500 hover:text-slate-700'}`}
                      >
                        {lang === 'bn' ? 'বড়' : 'Large'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFontScale(1.4)}
                        className={`h-8 rounded-lg text-[10px] font-black tracking-wider transition-all flex items-center justify-center ${fontScale === 1.4 ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs' : 'text-slate-500 hover:text-slate-700'}`}
                      >
                        {lang === 'bn' ? 'অনেক বড়' : 'Extra Large'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Exam Times */}
                <div className="space-y-4">
                  {/* Start Date */}
                  <div className="p-1">
                    <SmartDatePicker
                      label={lang === 'bn' ? 'পরীক্ষা শুরুর তারিখ' : 'Exam Start Date'}
                      value={routineStartDate}
                      onChange={setRoutineStartDate}
                      lang={lang}
                      isDark={madrasah?.theme === 'dark'}
                    />
                  </div>

                  {/* Morning Shift */}
                  <div className="space-y-2 p-3 rounded-xl border border-dashed border-slate-200">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                       <Clock size={12} className="text-emerald-600" />
                       {lang === 'bn' ? 'সকালের সময়সূচি' : 'Morning Shift Time'}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <span className="text-[9px] font-bold text-slate-400">{lang === 'bn' ? 'শুরু' : 'Start'}</span>
                        <input 
                          type="time" 
                          value={routineMorningStart} 
                          onChange={e => setRoutineMorningStart(e.target.value)} 
                          className={`w-full py-1.5 px-2 text-xs font-bold rounded-lg border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'} outline-none focus:border-emerald-500`}
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="text-[9px] font-bold text-slate-400">{lang === 'bn' ? 'শেষ' : 'End'}</span>
                        <input 
                          type="time" 
                          value={routineMorningEnd} 
                          onChange={e => setRoutineMorningEnd(e.target.value)} 
                          className={`w-full py-1.5 px-2 text-xs font-bold rounded-lg border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'} outline-none focus:border-emerald-500`}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Afternoon Shift Toggle & Time */}
                  <div className="space-y-3 p-3 rounded-xl border border-dashed border-slate-200">
                    <div className="flex justify-between items-center">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                         <Clock size={12} className="text-blue-600" />
                         {lang === 'bn' ? 'বিকালের সময়সূচি' : 'Afternoon Shift'}
                      </label>
                      <button 
                        onClick={() => setShowRoutineAfternoon(!showRoutineAfternoon)}
                        className={`w-8 h-4 rounded-full relative transition-colors ${showRoutineAfternoon ? 'bg-emerald-500' : 'bg-slate-300'}`}
                      >
                        <div className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${showRoutineAfternoon ? 'left-4.5' : 'left-0.5'}`} />
                      </button>
                    </div>

                    {showRoutineAfternoon && (
                      <div className="grid grid-cols-2 gap-2 pt-1 animate-fadeIn">
                        <div className="space-y-1">
                          <span className="text-[9px] font-bold text-slate-400">{lang === 'bn' ? 'শুরু' : 'Start'}</span>
                          <input 
                            type="time" 
                            value={routineAfternoonStart} 
                            onChange={e => setRoutineAfternoonStart(e.target.value)} 
                            className={`w-full py-1.5 px-2 text-xs font-bold rounded-lg border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'} outline-none focus:border-blue-500`}
                          />
                        </div>
                        <div className="space-y-1">
                          <span className="text-[9px] font-bold text-slate-400">{lang === 'bn' ? 'শেষ' : 'End'}</span>
                          <input 
                            type="time" 
                            value={routineAfternoonEnd} 
                            onChange={e => setRoutineAfternoonEnd(e.target.value)} 
                            className={`w-full py-1.5 px-2 text-xs font-bold rounded-lg border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'} outline-none focus:border-blue-500`}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Optional 3rd Shift Toggle & Time */}
                  <div className="space-y-3 p-3 rounded-xl border border-dashed border-slate-200">
                    <div className="flex justify-between items-center">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                         <Clock size={12} className="text-amber-600" />
                         {lang === 'bn' ? '৩য় সময়সূচি (ঐচ্ছিক)' : '3rd Shift (Optional)'}
                      </label>
                      <button 
                        type="button"
                        onClick={() => setShowRoutineEvening(!showRoutineEvening)}
                        className={`w-8 h-4 rounded-full relative transition-colors ${showRoutineEvening ? 'bg-emerald-500' : 'bg-slate-300'}`}
                      >
                        <div className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${showRoutineEvening ? 'left-4.5' : 'left-0.5'}`} />
                      </button>
                    </div>

                    {showRoutineEvening && (
                      <div className="space-y-2 pt-1 animate-fadeIn">
                        <div className="space-y-1">
                          <span className="text-[9px] font-bold text-slate-400">{lang === 'bn' ? 'শিফটের নাম (যেমন: দুপুর / সন্ধ্যা / ৩য় বেলা)' : 'Shift Label (e.g. Noon / Evening)'}</span>
                          <input 
                            type="text"
                            value={routineEveningLabel}
                            onChange={e => setRoutineEveningLabel(e.target.value)}
                            placeholder={lang === 'bn' ? 'সন্ধ্যা' : 'Evening'}
                            className={`w-full py-1.5 px-2 text-xs font-bold rounded-lg border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'} outline-none focus:border-amber-500`}
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <span className="text-[9px] font-bold text-slate-400">{lang === 'bn' ? 'শুরু' : 'Start'}</span>
                            <input 
                              type="time" 
                              value={routineEveningStart} 
                              onChange={e => setRoutineEveningStart(e.target.value)} 
                              className={`w-full py-1.5 px-2 text-xs font-bold rounded-lg border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'} outline-none focus:border-amber-500`}
                            />
                          </div>
                          <div className="space-y-1">
                            <span className="text-[9px] font-bold text-slate-400">{lang === 'bn' ? 'শেষ' : 'End'}</span>
                            <input 
                              type="time" 
                              value={routineEveningEnd} 
                              onChange={e => setRoutineEveningEnd(e.target.value)} 
                              className={`w-full py-1.5 px-2 text-xs font-bold rounded-lg border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'} outline-none focus:border-amber-500`}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Add Row Button */}
                  <button
                    onClick={handleAddRoutineDay}
                    className="w-full py-3 px-4 rounded-xl text-xs font-black bg-emerald-600 text-white shadow-lg hover:bg-emerald-700 transition-all flex items-center justify-center gap-2"
                  >
                    <Plus size={16} />
                    {lang === 'bn' ? 'আরও একটি দিন যোগ করুন' : 'Add Another Exam Day'}
                  </button>
                </div>



                {/* Special Instructions List Editor */}
                <div className="space-y-3 pt-2 border-t border-dashed border-slate-200/50">
                  <div className="flex justify-between items-center font-noto">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{lang === 'bn' ? 'বিশেষ নির্দেশনা' : 'Special Instructions'}</label>
                    <button 
                      onClick={() => setRoutineInstructions(prev => [...prev, ''])}
                      className="text-[10px] font-black text-emerald-600 hover:text-emerald-700 flex items-center gap-1"
                    >
                      <Plus size={12} /> {lang === 'bn' ? 'যুক্ত করুন' : 'Add'}
                    </button>
                  </div>
                  <div className="space-y-2 max-h-[130px] overflow-y-auto pr-1">
                    {routineInstructions.map((inst, index) => (
                      <div key={index} className="flex gap-2">
                        <input 
                          type="text" 
                          value={inst} 
                          onChange={e => {
                            const updated = [...routineInstructions];
                            updated[index] = e.target.value;
                            setRoutineInstructions(updated);
                          }} 
                          className={`flex-1 px-3 py-1.5 text-xs font-bold rounded-lg border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'} outline-none`}
                          placeholder={lang === 'bn' ? `নির্দেশনা ${index+1}` : `Instruction ${index+1}`}
                        />
                        <button 
                          onClick={() => setRoutineInstructions(prev => prev.filter((_, i) => i !== index))}
                          className="w-8 h-8 rounded-lg bg-red-50 text-red-500 border border-red-100 flex items-center justify-center hover:bg-red-100 transition-colors shrink-0"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Published Option Toggle */}
                <div className={`flex items-center justify-between p-3.5 rounded-2xl border transition-all ${routineIsPublished ? (madrasah?.theme === 'dark' ? 'bg-emerald-950/30 border-emerald-800/60' : 'bg-emerald-50/70 border-emerald-200') : (madrasah?.theme === 'dark' ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200')}`}>
                  <div className="flex items-center gap-2.5">
                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${routineIsPublished ? 'bg-emerald-500 text-white shadow-sm' : 'bg-slate-200 text-slate-500 dark:bg-slate-700'}`}>
                      <Globe size={16} />
                    </div>
                    <div>
                      <p className={`text-xs font-black ${routineIsPublished ? (madrasah?.theme === 'dark' ? 'text-emerald-300' : 'text-emerald-800') : (madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-700')}`}>
                        {lang === 'bn' ? 'পাবলিশ করুন (Published)' : 'Publish to Parent Portal'}
                      </p>
                      <p className="text-[9px] font-bold text-slate-400">
                        {lang === 'bn' ? 'অন থাকলে অভিভাবকরা প্যারেন্ট পোর্টালে রুটিন দেখতে পাবেন' : 'Visible to parents in their portal'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRoutineIsPublished(prev => !prev)}
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-300 ${routineIsPublished ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}
                  >
                    <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-300 ${routineIsPublished ? 'translate-x-5' : 'translate-x-0'}`} />
                  </button>
                </div>

                {/* Master Action Button */}
                <button 
                  onClick={handleDownloadCustomExamRoutine}
                  disabled={isDownloading}
                  className="w-full h-11 bg-[#013c28] hover:bg-[#01261a] text-white rounded-xl font-black text-xs flex items-center justify-center gap-2 shadow-premium active:scale-95 transition-all disabled:opacity-50 font-noto"
                >
                  {isDownloading ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Download size={16} />
                  )}
                  {lang === 'bn' ? 'পিডিএফ ডাউনলোড করুন' : 'Download Printable PDF'}
                </button>
              </>
            )}

            {/* Content for Saved tab */}
            {routineSelectionMode === 'saved' && (
              <div className="space-y-4 pt-2 border-t border-dashed border-slate-200/50 animate-fadeIn">
                
                {/* Saved Routines List */}
                {savedRoutines.length > 0 ? (
                  <div className="mb-4 bg-slate-50 border border-slate-200 rounded-xl p-3">
                    <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">
                      {lang === 'bn' ? 'সেভ করা রুটিন সমূহ' : 'Saved Routines'}
                    </h4>
                    <div className="space-y-2">
                      {savedRoutines.map((r, i) => {
                        const isCurrentEditing = r.id === editingRoutineId;
                        return (
                          <div 
                            key={r.id || i} 
                            className={`flex flex-col gap-3.5 p-4 sm:p-5 rounded-2xl border transition-all shadow-sm ${
                              isCurrentEditing 
                                ? 'bg-amber-50/80 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 ring-2 ring-amber-400/50' 
                                : 'bg-white dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                            }`}
                          >
                            {/* Card Header & Controls (Same line on mobile & desktop) */}
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                  <h5 className="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-100 font-noto truncate" title={r.name}>
                                    {r.name}
                                  </h5>
                                  {isCurrentEditing && (
                                    <span className="bg-amber-500 text-white text-[9px] sm:text-[10px] font-black px-1.5 sm:px-2 py-0.5 rounded-full flex items-center gap-0.5 shrink-0 shadow-xs">
                                      <Edit3 size={9} /> <span className="hidden xs:inline">{lang === 'bn' ? 'এডিট হচ্ছে' : 'Editing'}</span>
                                    </span>
                                  )}
                                </div>

                                {/* Right Controls: Status, Publish Toggle, Delete */}
                                <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                                  <span className={`inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-black border ${
                                    r.is_published !== false 
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300' 
                                      : 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-300'
                                  }`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${r.is_published !== false ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'}`} />
                                    <span>{r.is_published !== false ? (lang === 'bn' ? 'পাবলিশড' : 'Published') : (lang === 'bn' ? 'ড্রাফট' : 'Draft')}</span>
                                  </span>

                                  <button
                                    type="button"
                                    onClick={() => toggleRoutinePublish(r.id, r.is_published !== false)}
                                    className={`text-[9px] sm:text-[10px] font-black px-2 sm:px-2.5 py-1 rounded-lg sm:rounded-xl border transition-all flex items-center gap-1 shadow-xs ${
                                      r.is_published !== false
                                        ? 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:border-slate-600'
                                        : 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                                    }`}
                                    title={r.is_published !== false ? (lang === 'bn' ? 'প্যারেন্ট পোর্টাল থেকে হাইড করুন' : 'Hide from parent portal') : (lang === 'bn' ? 'প্যারেন্ট পোর্টালে পাবলিশ করুন' : 'Publish to parent portal')}
                                  >
                                    {r.is_published !== false ? <EyeOff size={11} /> : <Eye size={11} />}
                                    <span className="hidden sm:inline">{r.is_published !== false ? (lang === 'bn' ? 'আনপাবলিশ' : 'Unpublish') : (lang === 'bn' ? 'পাবলিশ' : 'Publish')}</span>
                                  </button>

                                  <button 
                                    onClick={() => deleteRoutineFromDB(r.id)}
                                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-red-50 hover:bg-red-100 text-red-500 hover:text-red-600 dark:bg-red-950/40 dark:text-red-400 dark:hover:bg-red-900/50 border border-red-100 dark:border-red-900/50 flex items-center justify-center transition-colors shadow-xs"
                                    title={lang === 'bn' ? 'মুছে ফেলুন' : 'Delete'}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 sm:gap-2 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 font-medium font-noto flex-wrap">
                                <span>
                                  {new Date(r.createdAt).toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', {
                                    day: '2-digit', month: 'short', year: 'numeric'
                                  })}
                                </span>
                                <span>•</span>
                                <span className="bg-slate-100 dark:bg-slate-700/60 text-slate-600 dark:text-slate-300 px-1.5 sm:px-2 py-0.5 rounded-md text-[9px] sm:text-[10px] font-bold">
                                  {r.routineSelectionMode === 'all'
                                    ? (Array.isArray(r.selectedMasterClassIds) && r.selectedMasterClassIds.length > 0
                                        ? (lang === 'bn' ? `মাস্টার রুটিন (${r.selectedMasterClassIds.length} ক্লাস)` : `Master (${r.selectedMasterClassIds.length} Classes)`)
                                        : (lang === 'bn' ? 'মাস্টার রুটিন' : 'Master Routine'))
                                    : (lang === 'bn' ? 'সিঙ্গেল ক্লাস' : 'Single Class')}
                                </span>
                                {r.updatedAt && r.updatedAt !== r.createdAt && (
                                  <>
                                    <span>•</span>
                                    <span className="text-amber-600 dark:text-amber-400 font-bold text-[9px] sm:text-[10px]">
                                      {lang === 'bn' ? 'আপডেট:' : 'Updated:'} {new Date(r.updatedAt).toLocaleTimeString(lang === 'bn' ? 'bn-BD' : 'en-US', { hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Action Buttons: Edit / Load and Download */}
                            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-700/60 font-noto">
                              <button 
                                onClick={() => loadRoutineFromDB(r)}
                                className={`h-9 sm:h-10 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition-all shadow-xs ${
                                  isCurrentEditing 
                                    ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/20' 
                                    : 'bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50 border border-blue-200 dark:border-blue-800'
                                }`}
                              >
                                {isCurrentEditing ? <Edit3 size={14} /> : <Upload size={14} />}
                                {isCurrentEditing ? (lang === 'bn' ? 'বর্তমানে এডিট হচ্ছে' : 'Currently Editing') : (lang === 'bn' ? 'এডিট / লোড করুন' : 'Edit / Load Routine')}
                              </button>

                              <button 
                                onClick={async () => {
                                  // Direct download of this saved routine context
                                  setIsDownloading(true);
                                  try {
                                    const tempName = formatExamRoutineTitle(r.customRoutineTitle, r.activeExamName);
                                    const savedClassesList = r.routineSelectionMode === 'all'
                                      ? (Array.isArray(r.selectedMasterClassIds) && r.selectedMasterClassIds.length > 0
                                          ? classes.filter(c => r.selectedMasterClassIds.includes(c.id))
                                          : (Array.isArray(r.selectedRoutineAllExamIds) && r.selectedRoutineAllExamIds.length > 0
                                              ? classes.filter(c => r.selectedRoutineAllExamIds.some((examId: string) => exams.find(e => e.id === examId)?.class_id === c.id))
                                              : classes))
                                      : classes;
                                    await generateExamRoutinePDF(
                                      { ...madrasah, name: madrasah?.name || 'School' } as any,
                                      tempName,
                                      r.routineData,
                                      lang,
                                      {
                                        routineSelectionMode: r.routineSelectionMode,
                                        selectedRoutineClassId: r.selectedRoutineClassId,
                                        classesList: savedClassesList.length > 0 ? savedClassesList : classes,
                                        routineMorningTime: r.routineMorningTime,
                                        routineAfternoonTime: r.routineAfternoonTime,
                                        routineEveningTime: r.routineEveningTime,
                                        routineEveningLabel: r.routineEveningLabel,
                                        routineInstructions: r.routineInstructions,
                                        routinePrincipalName: routinePrincipalName,
                                        routinePrincipalMobile: routinePrincipalMobile,
                                        showRoutineAfternoon: r.showRoutineAfternoon,
                                        showRoutineEvening: Boolean(r.showRoutineEvening),
                                        examYear: currentYear,
                                        themeColor: r.routineThemeColor,
                                        fontScale: r.fontScale || fontScale || 1.2
                                      }
                                    );
                                  } finally {
                                    setIsDownloading(false);
                                  }
                                }}
                                className="h-9 sm:h-10 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition-colors border border-emerald-200 dark:border-emerald-800 shadow-xs"
                              >
                                <Download size={14} />
                                {lang === 'bn' ? 'পিডিএফ ডাউনলোড' : 'Download PDF'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-8 bg-slate-50 border border-slate-200 rounded-xl">
                    <Calendar size={24} className="mx-auto text-slate-300 mb-2" />
                    <p className="text-xs font-bold text-slate-400">
                      {lang === 'bn' ? 'কোনো রুটিন সেভ করা নেই' : 'No saved routines'}
                    </p>
                  </div>
                )}
              </div>
            )}
              </div>
            </div>

            {/* Right Live Preview Column */}
            <div className="lg:col-span-2 space-y-4">
              <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-6 rounded-[2.5rem] border shadow-bubble`}>
                <div className="flex flex-col sm:flex-row sm:justify-between items-start sm:items-center mb-4 gap-3">
                  <h3 className={`text-base font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>
                    {lang === 'bn' ? 'লাইভ প্রিন্ট প্রিভিউ' : 'Live Print Preview'}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    {routineSelectionMode !== 'saved' && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {editingRoutineId ? (
                          <button 
                            onClick={() => saveRoutineToDB(false)}
                            className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-black rounded-lg transition-all flex items-center gap-1.5 shadow-sm active:scale-95"
                            title={lang === 'bn' ? 'বর্তমান রুটিনটি আপডেট করুন' : 'Update existing routine'}
                          >
                            <Save size={12} />
                            {lang === 'bn' ? 'রুটিন আপডেট' : 'Update Routine'}
                          </button>
                        ) : (
                          <button 
                            onClick={() => saveRoutineToDB(false)}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-black rounded-lg transition-all flex items-center gap-1.5 shadow-sm active:scale-95"
                          >
                            <Save size={12} />
                            {lang === 'bn' ? 'রুটিন সেভ' : 'Save Routine'}
                          </button>
                        )}
                      </div>
                    )}
                    <div className="flex items-center bg-slate-100 rounded-lg overflow-hidden border border-slate-200 shadow-sm shrink-0">
                      <button onClick={() => setUserZoom(z => Math.max(0.5, z - 0.2))} className="p-1.5 text-slate-600 hover:bg-slate-200 active:bg-slate-300 transition-colors" title={lang === 'bn' ? 'জুম আউট' : 'Zoom Out'}><ZoomOut size={16} /></button>
                      <span className="text-[11px] font-black text-slate-700 min-w-[44px] text-center">{Math.round(userZoom * 100)}%</span>
                      <button onClick={() => setUserZoom(z => Math.min(3, z + 0.2))} className="p-1.5 text-slate-600 hover:bg-slate-200 active:bg-slate-300 transition-colors" title={lang === 'bn' ? 'জুম ইন' : 'Zoom In'}><ZoomIn size={16} /></button>
                      <div className="w-[1px] h-4 bg-slate-300 mx-0.5"></div>
                      <button onClick={() => setUserZoom(1)} className="p-1.5 text-slate-600 hover:bg-slate-200 active:bg-slate-300 transition-colors" title={lang === 'bn' ? 'রিসেট জুম' : 'Reset Zoom'}><Maximize size={14} /></button>
                    </div>
                    <div className="hidden sm:block text-[10px] font-bold text-slate-500 uppercase tracking-widest bg-emerald-50/50 border border-emerald-100 text-emerald-800 px-2 py-1.5 rounded-lg whitespace-nowrap">
                      {lang === 'bn' ? 'এ৪ সাইজ' : 'A4 Size'}
                    </div>
                  </div>
                </div>

                {/* Scalable, responsive container for Live Preview page to prevent overflow/side-scrolling */}
                <div 
                  ref={previewContainerRef}
                  className="w-full py-8 px-2 sm:px-8 bg-slate-100/50 rounded-[2.8rem] border border-slate-200/50 overflow-auto custom-scrollbar"
                  style={{ minHeight: `${794 * previewScale * userZoom + 40}px`, maxHeight: '75vh' }}
                >
                  <div className="min-w-full w-max flex justify-center">
                    <div 
                      className="relative shrink-0 text-left"
                      style={{ 
                        width: `${1123 * previewScale * userZoom}px`,
                        height: `${794 * previewScale * userZoom}px`
                      }}
                    >
                      <div 
                        className="shadow-3xl origin-top-left transition-transform duration-200 bg-white font-noto rounded-lg absolute top-0 left-0"
                        style={{ 
                          transform: `scale(${previewScale * userZoom})`,
                          width: '1123px',
                          height: '794px'
                        }}
                      >
                    
                    {/* Render live mockup copy matching true output */}
                    {(() => {
                      const isClassMode = routineSelectionMode === 'class';
                      const previewNameFontSize = isClassMode 
                        ? (madrasah?.name && madrasah.name.length > 25 ? 'text-[22px]' : 'text-[26px]') 
                        : (madrasah?.name && madrasah.name.length > 25 ? 'text-[28px]' : 'text-[34px]');
                      
                      const numSingleDays = routineData.length;
const singleCellPy = numSingleDays >= 10 ? 'p-1' : numSingleDays >= 7 ? 'py-1.5 px-2' : 'p-2';
const singleHeaderH = numSingleDays >= 10 ? 'h-8' : numSingleDays >= 7 ? 'h-9' : 'h-11';
const singleFontSize = numSingleDays >= 10 ? 10.5 : numSingleDays >= 7 ? 11.5 : 12.5;
const previewLogoSize = isClassMode ? 'w-[68px] h-[68px]' : 'w-[88px] h-[88px]';
                      const previewCalendarBoxClass = isClassMode ? 'w-[130px] h-[88px] p-2' : 'w-[170px] h-[105px] p-2.5';
                      const previewCalendarIconSize = isClassMode ? 'w-5 h-5 text-xs' : 'w-7 h-7 text-sm';
                      const previewCalendarTextClass1 = isClassMode ? 'text-[11px]' : 'text-[13px]';
                      const previewCalendarTextClass2 = isClassMode ? 'text-[10px]' : 'text-[12px]';
                      const previewCalendarTextClass3 = isClassMode ? 'text-[9px]' : 'text-[11px]';
                      const previewContactTextSize = isClassMode ? 'text-[11px]' : 'text-[12.5px]';
                      const previewPillBadgeClass = isClassMode ? 'px-4 py-1 text-[10.5px]' : 'px-6 py-1.5 text-[12.5px]';

                      return (
                        <div className="text-slate-800 w-[1123px] h-[794px] p-6 relative border-[10px] flex flex-col justify-between font-noto" style={{ borderColor: `${rtTheme.primary}1a` }}>
                          {/* Frame Design corners */}
                          <div className="absolute top-0 left-0 w-16 h-16 border-t-4 border-l-4 rounded-tl-xl m-2" style={{ borderColor: rtTheme.primary }}></div>
                          <div className="absolute top-0 right-0 w-16 h-16 border-t-4 border-r-4 rounded-tr-xl m-2" style={{ borderColor: rtTheme.primary }}></div>
                          <div className="absolute bottom-0 left-0 w-16 h-16 border-b-4 border-l-4 rounded-bl-xl m-2" style={{ borderColor: rtTheme.primary }}></div>
                          <div className="absolute bottom-0 right-0 w-16 h-16 border-b-4 border-r-4 rounded-br-xl m-2" style={{ borderColor: rtTheme.primary }}></div>

                          <div className="flex-1 flex flex-col justify-between">
                            {/* Banner Block */}
                            <div className="flex justify-between items-center w-full px-4 py-2.5 rounded-3xl border mb-2 relative" style={{ backgroundColor: `${rtTheme.light}66`, borderColor: `${rtTheme.primary}1a`, backgroundImage: `linear-gradient(to right, ${rtTheme.light}33, ${rtTheme.accent}66)` }}>
                              
                              {/* Left Column: Logotype */}
                              <div className="flex-shrink-0 flex items-center justify-center pl-2">
                                <div className="relative p-1 rounded-full border bg-white shadow-sm" style={{ borderColor: rtTheme.primary }}>
                                  {madrasah?.logo_url ? (
                                    <img src={madrasah.logo_url} className={`${previewLogoSize} object-contain rounded-full bg-white`} alt="Logo" referrerPolicy="no-referrer" />
                                  ) : (
                                    <div className={`${previewLogoSize} bg-emerald-50 rounded-full border border-emerald-100 flex items-center justify-center text-emerald-900 font-black text-[10px]`}>LOGO</div>
                                  )}
                                </div>
                              </div>

                              {/* Center Column: Madrasah Title, location, etc */}
                              <div className="flex-1 text-center px-4 leading-normal">
                                <h1 className={`${previewNameFontSize} font-black tracking-tight leading-tight mb-1 font-solaiman`} style={{ color: rtTheme.primary }}>
                                  {madrasah?.name || 'মাদরাসার নাম'}
                                </h1>
                                
                                <div className={`flex items-center justify-center gap-2 ${previewContactTextSize} font-bold text-[#475569] leading-tight flex-wrap font-solaiman`}>
                                  <span className="inline-flex items-center gap-0.5" style={{ color: rtTheme.primary }}>
                                    {madrasah?.address || 'ঠিকানা'}
                                  </span>
                                  <span className="text-slate-300">|</span>
                                  <span className="inline-flex items-center gap-0.5" style={{ color: rtTheme.primary }}>
                                    {lang === 'bn' ? 'মোবাইলঃ ' : 'Mobile: '} {madrasah?.phone || '০১৭XXXXXXXX'}
                                  </span>
                                </div>

                                {/* Center pill badge matching bottom-center of image */}
                                <div className="mt-1.5 inline-block">
                                  <div className={`text-white ${previewPillBadgeClass} rounded-full shadow-sm font-black tracking-wide border font-solaiman`} style={{ backgroundColor: rtTheme.secondary, borderColor: `${rtTheme.primary}80` }}>
                                    {formatExamRoutineTitle(customRoutineTitle, activeExamName)}
                                  </div>
                                </div>
                              </div>

                               {/* Right Column: Solid Premium Calendar Box matching top-right box exactly */}
                              <div className={`flex-shrink-0 ${previewCalendarBoxClass} text-white rounded-2xl flex flex-col justify-center border shadow mr-2`} style={{ backgroundColor: rtTheme.primary, borderColor: `${rtTheme.primary}b3` }}>
                                <div className="text-center leading-normal">
                                  {(() => {
                                    const cleanSubTitle = (customRoutineTitle || activeExamName || '')
                                      .replace(/\s*(?:[০-৯]{4}|20\d{2})(?:\s*ইং)?\s*/g, ' ')
                                      .replace(/সময়সূচি|সময়সূচী|Schedule|ইং/gi, '')
                                      .replace(/^[-:\s]+|[-:\s]+$/g, '')
                                      .trim();
                                    return cleanSubTitle ? (
                                      <>
                                        <p className={`${previewCalendarTextClass1} font-black leading-tight mb-0.5 whitespace-normal break-words px-1 font-solaiman`} style={{ color: rtTheme.accent }}>
                                          {cleanSubTitle}
                                        </p>
                                        <p className={`${previewCalendarTextClass2} font-extrabold block mb-0.5 font-solaiman`} style={{ color: `${rtTheme.accent}cc` }}>
                                          সময়সূচী
                                        </p>
                                      </>
                                    ) : (
                                      <p className={`${previewCalendarTextClass2} font-extrabold block mb-0.5 font-solaiman`} style={{ color: `${rtTheme.accent}cc` }}>
                                        পরীক্ষা সময়সূচী
                                      </p>
                                    );
                                  })()}
                                  <p className={`${previewCalendarTextClass3} font-semibold text-white/70 block font-solaiman`}>
                                    {currentYearBn} ইং
                                  </p>
                                </div>
                              </div>
                            </div>

                        {/* Main Grid Table matching image perfectly */}
                        <div className="flex-1 mt-2.5 mb-auto flex flex-col justify-start overflow-x-auto custom-scrollbar min-h-0">
                          
                          {routineSelectionMode === 'all' ? (
                            /* FORMAT A: ALL CLASSES TOGETHER GRID */
                            <table className="w-full border-collapse border-2 rounded-xl overflow-hidden shadow-sm text-center" style={{ borderColor: rtTheme.primary }}>
                              <thead>
                                {/* First row of Table Header: Days/Dates */}
                                <tr className="text-white h-11 border-b" style={{ backgroundColor: rtTheme.primary, borderColor: rtTheme.primary }}>
                                  <th className="border-r px-2 py-1.5 font-black w-24 align-middle" rowSpan={2} style={{ borderColor: `${rtTheme.primary}b3`, backgroundColor: rtTheme.primary, fontSize: `${Math.round(12 * fontScale)}px` }}>
                                    <div className="flex flex-col items-center justify-center">
                                      <span className="tracking-wider leading-none mb-1 border-b pb-0.5" style={{ borderColor: `${rtTheme.primary}66` }}>{lang === 'bn' ? 'বার' : 'DAY'}</span>
                                      <span className="tracking-widest opacity-80 leading-none">{lang === 'bn' ? 'তারিখ' : 'DATE'}</span>
                                    </div>
                                  </th>
                                  {routineData.map((col, idx) => (
                                    <th key={col.id || idx} className="border-r p-1 font-black min-w-[100px] relative group" colSpan={activeRoutineShiftCount} style={{ borderColor: `${rtTheme.primary}b3`, backgroundColor: rtTheme.primary }}>
                                      <button 
                                        onClick={() => handleRemoveRoutineDay(col.id)}
                                        className="absolute -top-2 -right-2 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-30 shadow-sm"
                                        title={lang === 'bn' ? 'মুছে ফেলুন' : 'Delete Day'}
                                      >
                                        <X size={10} strokeWidth={4} />
                                      </button>
                                      
                                      <SmartDatePicker
                                        value={col.isoDate || ''}
                                        onChange={(selectedDate) => {
                                          if (!selectedDate) return;
                                          const [y, m, dayNum] = selectedDate.split('-').map(Number);
                                          const d = new Date(y, m - 1, dayNum);
                                          const dd = String(dayNum).padStart(2, '0');
                                          const mm = String(m).padStart(2, '0');
                                          const yyyy = String(y);
                                          const toBnDigits = (s: string) => s.replace(/\d/g, ch => '০১২৩৪৫৬৭৮৯'[Number(ch)]);
                                          const formattedDate = lang === 'bn' ? toBnDigits(`${dd}/${mm}/${yyyy}`) : `${mm}/${dd}/${yyyy}`;
                                          const bnDays = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
                                          const enDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
                                          const formattedDay = lang === 'bn' ? bnDays[d.getDay()] : enDays[d.getDay()];

                                          setRoutineData(prev => prev.map((item, i) => i === idx ? {
                                            ...item,
                                            isoDate: selectedDate,
                                            date: formattedDate,
                                            day: formattedDay
                                          } : item));
                                        }}
                                        lang={lang}
                                        isDark={madrasah?.theme === 'dark'}
                                        label={lang === 'bn' ? 'পরীক্ষার তারিখ ও বার নির্বাচন' : 'Select Exam Date & Day'}
                                        renderTrigger={(openPicker) => (
                                          <button
                                            type="button"
                                            onClick={openPicker}
                                            title={lang === 'bn' ? 'তারিখ ও বার পরিবর্তন করতে ক্লিক করুন' : 'Click to change date & day'}
                                            className="w-full p-1 border border-white/15 hover:border-white/50 hover:bg-white/10 rounded-lg transition-all cursor-pointer flex flex-col items-center justify-center"
                                          >
                                            <span
                                              style={{ fontSize: `${Math.round(12 * fontScale)}px` }}
                                              className="font-black leading-tight text-white text-center block select-none"
                                            >
                                              {col.day}
                                            </span>
                                            <div className="flex items-center justify-center gap-1 mt-0.5 opacity-90">
                                              <Calendar size={10} style={{ color: rtTheme.accent }} />
                                              <span className="font-bold select-none" style={{ color: rtTheme.accent, fontSize: `${Math.round(11 * fontScale)}px` }}>
                                                {col.date}
                                              </span>
                                            </div>
                                          </button>
                                        )}
                                      />
                                    </th>
                                  ))}
                                </tr>
                                
                                {/* Second row of Table Header: Morning/Afternoon Shifts */}
                                <tr className="h-10 border-b" style={{ backgroundColor: rtTheme.accent, borderColor: rtTheme.primary }}>
                                  {routineData.map((_, idx) => (
                                    <React.Fragment key={idx}>
                                      <th className="border-r p-1 font-black font-solaiman tracking-tighter w-[60px]" style={{ borderColor: `${rtTheme.primary}33`, backgroundColor: rtTheme.accent, color: rtTheme.primary, fontSize: `${Math.round(12 * fontScale)}px` }}>
                                        {lang === 'bn' ? 'সকাল' : 'Morning'}
                                        <span className="block font-black text-[#1e293b] mt-0.5 leading-tight" style={{ fontSize: `${Math.round(11 * fontScale)}px` }}>
                                          {formatRoutineTime(routineMorningTime)}
                                        </span>
                                      </th>
                                      {showRoutineAfternoon && (
                                        <th className="border-r p-1 font-black font-solaiman tracking-tighter w-[60px]" style={{ borderColor: `${rtTheme.primary}33`, backgroundColor: rtTheme.accent, color: rtTheme.primary, fontSize: `${Math.round(12 * fontScale)}px` }}>
                                          {lang === 'bn' ? 'বিকাল' : 'Afternoon'}
                                          <span className="block font-black text-[#1e293b] mt-0.5 leading-tight" style={{ fontSize: `${Math.round(11 * fontScale)}px` }}>
                                            {formatRoutineTime(routineAfternoonTime)}
                                          </span>
                                        </th>
                                      )}
                                      {showRoutineEvening && (
                                        <th className="border-r p-1 font-black font-solaiman tracking-tighter w-[60px]" style={{ borderColor: `${rtTheme.primary}33`, backgroundColor: rtTheme.accent, color: rtTheme.primary, fontSize: `${Math.round(12 * fontScale)}px` }}>
                                          {routineEveningDisplayLabel}
                                          <span className="block font-black text-[#1e293b] mt-0.5 leading-tight" style={{ fontSize: `${Math.round(11 * fontScale)}px` }}>
                                            {formatRoutineTime(routineEveningTime)}
                                          </span>
                                        </th>
                                      )}
                                    </React.Fragment>
                                  ))}
                                </tr>
                              </thead>
                              
                              <tbody>
                                {/* Classes display rows */}
                                {(() => {
                                  const defaultClassesList = [
                                    { id: '5', class_name: lang === 'bn' ? '৫ম শ্রেণি' : 'Class 5' },
                                    { id: 'n', class_name: lang === 'bn' ? 'নার্সারি' : 'Nursery' },
                                    { id: '1', class_name: lang === 'bn' ? 'প্রথম শ্রেণি' : 'Class 1' },
                                    { id: '2', class_name: lang === 'bn' ? 'দ্বিতীয় শ্রেণি' : 'Class 2' },
                                    { id: '3', class_name: lang === 'bn' ? 'তৃতীয় শ্রেণি' : 'Class 3' }
                                  ];
                                  const displayClassesList = classes.length > 0 
                                    ? (routineDisplayClasses.length > 0 ? routineDisplayClasses : classes)
                                    : defaultClassesList;
                                  
                                  const getSubjectForClassAndDayAndShift = (cls: any, dayIdx: number, shift: 'morning' | 'afternoon' | 'evening') => {
                                    const dayObj = routineData[dayIdx];
                                    if (!dayObj) return '*****';
                                    const slots = dayObj[shift]?.subjects || [];
                                    const found = slots.find((s: any) => 
                                      s.classId === cls.id || 
                                      s.className === cls.class_name || 
                                      (s.className && cls.class_name && (s.className.includes(cls.class_name) || cls.class_name.includes(s.className)))
                                    );
                                    return found ? found.subject : '*****';
                                  };

                                  const cellPy = displayClassesList.length <= 4 ? 'py-3' : displayClassesList.length <= 6 ? 'py-2' : 'py-1.5';

                                  return displayClassesList.map((cls, idx) => (
                                    <tr key={cls.id} className={`${idx % 2 === 0 ? 'bg-white' : ''} hover:opacity-80 transition-opacity border-b`} style={{ backgroundColor: idx % 2 === 0 ? '#ffffff' : `${rtTheme.accent}4d`, borderColor: `${rtTheme.primary}26` }}>
                                      {/* Leftmost column showing class label */}
                                      <td className={`border-r-2 ${cellPy} px-2 font-black text-center align-middle`} style={{ borderColor: rtTheme.primary, backgroundColor: `${rtTheme.light}66`, color: rtTheme.primary, fontSize: `${Math.round(14 * fontScale)}px` }}>
                                        <div className="flex items-center justify-center gap-1">
                                          <span className="font-black tracking-tight">{cls.class_name}</span>
                                        </div>
                                      </td>

                                      {/* Map days */}
                                      {routineData.map((_, dayIdx) => {
                                        const mrnSub = getSubjectForClassAndDayAndShift(cls, dayIdx, 'morning');
                                        const aftSub = getSubjectForClassAndDayAndShift(cls, dayIdx, 'afternoon');
                                        const evnSub = getSubjectForClassAndDayAndShift(cls, dayIdx, 'evening');

                                        return (
                                          <React.Fragment key={dayIdx}>
                                            {/* Morning Shift subject cell */}
                                            <td className={`border-r ${cellPy} px-1 align-middle text-center`} style={{ borderColor: `${rtTheme.primary}26` }}>
                                              <input 
                                                type="text"
                                                value={mrnSub === '*****' ? '' : mrnSub}
                                                onChange={(e) => {
                                                  const updated = [...routineData];
                                                  const subjects = updated[dayIdx].morning.subjects;
                                                  const foundIdx = subjects.findIndex((s: any) => 
                                                    s.classId === cls.id || 
                                                    s.className === cls.class_name || 
                                                    (s.className && cls.class_name && (s.className.includes(cls.class_name) || cls.class_name.includes(s.className)))
                                                  );
                                                  if (foundIdx > -1) {
                                                    subjects[foundIdx].subject = e.target.value;
                                                  } else {
                                                    subjects.push({
                                                      classId: cls.id,
                                                      className: cls.class_name,
                                                      subject: e.target.value
                                                    });
                                                  }
                                                  setRoutineData(updated);
                                                }}
                                                placeholder="-"
                                                className={`w-full bg-transparent text-center font-black border-none focus:ring-1 focus:ring-${routineThemeColor === 'emerald' ? 'emerald' : 'blue'}-400 rounded outline-none p-0.5`}
                                                style={{ 
                                                  color: mrnSub === '*****' ? '#cbd5e1' : rtTheme.primary,
                                                  fontSize: `${Math.round(14 * fontScale)}px`
                                                }}
                                              />
                                            </td>
                                            {/* Afternoon Shift subject cell */}
                                            {showRoutineAfternoon && (
                                              <td className={`border-r ${cellPy} px-1 align-middle text-center`} style={{ borderColor: `${rtTheme.primary}26` }}>
                                                <input 
                                                  type="text"
                                                  value={aftSub === '*****' ? '' : aftSub}
                                                  onChange={(e) => {
                                                    const updated = [...routineData];
                                                    if (!updated[dayIdx].afternoon) {
                                                      updated[dayIdx].afternoon = { time: routineAfternoonTime || '02:00 PM - 05:00 PM', subjects: [] };
                                                    }
                                                    const subjects = updated[dayIdx].afternoon.subjects;
                                                    const foundIdx = subjects.findIndex((s: any) => 
                                                      s.classId === cls.id || 
                                                      s.className === cls.class_name || 
                                                      (s.className && cls.class_name && (s.className.includes(cls.class_name) || cls.class_name.includes(s.className)))
                                                    );
                                                    if (foundIdx > -1) {
                                                      subjects[foundIdx].subject = e.target.value;
                                                    } else {
                                                      subjects.push({
                                                        classId: cls.id,
                                                        className: cls.class_name,
                                                        subject: e.target.value
                                                      });
                                                    }
                                                    setRoutineData(updated);
                                                  }}
                                                  placeholder="-"
                                                  className={`w-full bg-transparent text-center font-black border-none focus:ring-1 focus:ring-${routineThemeColor === 'emerald' ? 'emerald' : 'blue'}-400 rounded outline-none p-0.5`}
                                                  style={{ 
                                                    color: aftSub === '*****' ? '#cbd5e1' : rtTheme.primary,
                                                    fontSize: `${Math.round(14 * fontScale)}px`
                                                  }}
                                                />
                                              </td>
                                            )}
                                            {/* Optional 3rd Shift (Evening) subject cell */}
                                            {showRoutineEvening && (
                                              <td className={`border-r ${cellPy} px-1 align-middle text-center`} style={{ borderColor: `${rtTheme.primary}26` }}>
                                                <input 
                                                  type="text"
                                                  value={evnSub === '*****' ? '' : evnSub}
                                                  onChange={(e) => {
                                                    const updated = [...routineData];
                                                    if (!updated[dayIdx].evening) {
                                                      updated[dayIdx].evening = { time: routineEveningTime || '04:00 PM - 06:00 PM', subjects: [] };
                                                    }
                                                    const subjects = updated[dayIdx].evening.subjects;
                                                    const foundIdx = subjects.findIndex((s: any) => 
                                                      s.classId === cls.id || 
                                                      s.className === cls.class_name || 
                                                      (s.className && cls.class_name && (s.className.includes(cls.class_name) || cls.class_name.includes(s.className)))
                                                    );
                                                    if (foundIdx > -1) {
                                                      subjects[foundIdx].subject = e.target.value;
                                                    } else {
                                                      subjects.push({
                                                        classId: cls.id,
                                                        className: cls.class_name,
                                                        subject: e.target.value
                                                      });
                                                    }
                                                    setRoutineData(updated);
                                                  }}
                                                  placeholder="-"
                                                  className={`w-full bg-transparent text-center font-black border-none focus:ring-1 focus:ring-${routineThemeColor === 'emerald' ? 'emerald' : 'blue'}-400 rounded outline-none p-0.5`}
                                                  style={{ 
                                                    color: evnSub === '*****' ? '#cbd5e1' : rtTheme.primary,
                                                    fontSize: `${Math.round(14 * fontScale)}px`
                                                  }}
                                                />
                                              </td>
                                            )}
                                          </React.Fragment>
                                        );
                                      })}
                                    </tr>
                                  ));
                                })()}
                              </tbody>
                            </table>
                          ) : (
                            /* FORMAT B: CLASS-WISE SINGLE ROUTINE */
                            <>
                              {(() => {
                                const selectedPreviewClass = classes.find(c => c.id === selectedRoutineClassId) || classes[0];
                                return selectedPreviewClass?.class_name ? (
                                  <div
                                    className="mb-2 py-1.5 px-4 rounded-xl border text-center font-black font-solaiman flex items-center justify-center gap-2 shrink-0"
                                    style={{ backgroundColor: rtTheme.light, borderColor: `${rtTheme.primary}40`, color: rtTheme.primary, fontSize: `${Math.round(14 * fontScale)}px` }}
                                  >
                                    <span>{lang === 'bn' ? 'শ্রেণি :' : 'Class :'}</span>
                                    <span>{selectedPreviewClass.class_name}</span>
                                  </div>
                                ) : null;
                              })()}
                                <table className="w-full border-collapse border-2 rounded-xl overflow-hidden shadow-sm text-center" style={{ borderColor: rtTheme.primary }}>
                                  <thead>
                                    <tr className={`text-white ${singleHeaderH}`} style={{ backgroundColor: rtTheme.primary }}>
                                      <th className="border-r p-1.5 font-black w-32" style={{ borderColor: `${rtTheme.primary}b3`, fontSize: `${Math.round(singleFontSize * fontScale)}px` }}>
                                        {lang === 'bn' ? 'বার / তারিখ' : 'Day / Date'}
                                      </th>
                                      <th className={`${(showRoutineAfternoon || showRoutineEvening) ? 'border-r' : ''} p-1.5 font-black`} style={{ borderColor: `${rtTheme.primary}b3`, fontSize: `${Math.round(singleFontSize * fontScale)}px` }}>
                                        {lang === 'bn' ? `সকাল (${formatRoutineTime(routineMorningTime)})` : `Morning (${formatRoutineTime(routineMorningTime)})`}
                                      </th>
                                      {showRoutineAfternoon && (
                                        <th className={`${showRoutineEvening ? 'border-r' : ''} p-1.5 font-black w-48`} style={{ borderColor: `${rtTheme.primary}b3`, fontSize: `${Math.round(singleFontSize * fontScale)}px` }}>
                                          {lang === 'bn' ? `বিকাল (${formatRoutineTime(routineAfternoonTime)})` : `Afternoon (${formatRoutineTime(routineAfternoonTime)})`}
                                        </th>
                                      )}
                                      {showRoutineEvening && (
                                        <th className="p-1.5 font-black w-48" style={{ fontSize: `${Math.round(singleFontSize * fontScale)}px` }}>
                                          {`${routineEveningDisplayLabel} (${formatRoutineTime(routineEveningTime)})`}
                                        </th>
                                      )}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {(() => {
                                      const activeClassObj = classes.find(c => c.id === selectedRoutineClassId) || classes[0];
                                      const getSubjectForClassAndDayAndShift = (cls: any, dayIdx: number, shift: 'morning' | 'afternoon' | 'evening') => {
                                        const dayObj = routineData[dayIdx];
                                        if (!dayObj) return '*****';
                                        const slots = dayObj[shift]?.subjects || [];
                                        const found = slots.find((s: any) => 
                                          s.classId === cls?.id || 
                                          s.className === cls?.class_name || 
                                          (s.className && cls?.class_name && (s.className.includes(cls.class_name) || cls.class_name.includes(s.className)))
                                        );
                                        return found ? found.subject : '*****';
                                      };

                                      return routineData.map((row, idx) => (
                                        <tr key={row.id || idx} className={`${idx % 2 === 0 ? 'bg-white' : ''} border-b relative group`} style={{ backgroundColor: idx % 2 === 0 ? '#ffffff' : `${rtTheme.accent}33`, borderColor: `${rtTheme.primary}26` }}>
                                          <td className={`border-r ${singleCellPy} text-center align-middle relative group`} style={{ borderColor: `${rtTheme.primary}26`, backgroundColor: `${rtTheme.light}4d` }}>
                                            <button 
                                              onClick={() => handleRemoveRoutineDay(row.id)}
                                              className="absolute -left-2 top-1/2 -translate-y-1/2 w-6 h-6 bg-red-500 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-20 shadow-sm"
                                              title={lang === 'bn' ? 'মুছে ফেলুন' : 'Delete Row'}
                                            >
                                              <Trash2 size={12} />
                                            </button>
                                            <SmartDatePicker
                                              value={row.isoDate || ''}
                                              onChange={(selectedDate) => {
                                                if (!selectedDate) return;
                                                const [y, m, dayNum] = selectedDate.split('-').map(Number);
                                                const d = new Date(y, m - 1, dayNum);
                                                const dd = String(dayNum).padStart(2, '0');
                                                const mm = String(m).padStart(2, '0');
                                                const yyyy = String(y);
                                                const toBnDigits = (s: string) => s.replace(/\d/g, ch => '০১২৩৪৫৬৭৮৯'[Number(ch)]);
                                                const formattedDate = lang === 'bn' ? toBnDigits(`${dd}/${mm}/${yyyy}`) : `${mm}/${dd}/${yyyy}`;
                                                const bnDays = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
                                                const enDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
                                                const formattedDay = lang === 'bn' ? bnDays[d.getDay()] : enDays[d.getDay()];

                                                setRoutineData(prev => prev.map((item, i) => i === idx ? {
                                                  ...item,
                                                  isoDate: selectedDate,
                                                  date: formattedDate,
                                                  day: formattedDay
                                                } : item));
                                              }}
                                              lang={lang}
                                              isDark={madrasah?.theme === 'dark'}
                                              label={lang === 'bn' ? 'পরীক্ষার তারিখ ও বার নির্বাচন' : 'Select Exam Date & Day'}
                                              renderTrigger={(openPicker) => (
                                                <button
                                                  type="button"
                                                  onClick={openPicker}
                                                  title={lang === 'bn' ? 'তারিখ ও বার পরিবর্তন করতে ক্লিক করুন' : 'Click to change date & day'}
                                                  className="w-full border rounded-lg p-1 transition-all cursor-pointer hover:bg-white/60 flex flex-col items-center justify-center"
                                                  style={{ borderColor: `${rtTheme.primary}26` }}
                                                >
                                                  <p className="font-black leading-none mb-0.5 font-solaiman select-none" style={{ color: rtTheme.primary, fontSize: `${Math.round((numSingleDays >= 10 ? 10.5 : 12) * fontScale)}px` }}>
                                                    {row.day}
                                                  </p>
                                                  <p className="font-bold text-slate-500 flex items-center gap-1 font-solaiman select-none" style={{ fontSize: `${Math.round((numSingleDays >= 10 ? 9 : 10.5) * fontScale)}px` }}>
                                                    <Calendar size={9} />
                                                    {row.date}
                                                  </p>
                                                </button>
                                              )}
                                            />
                                          </td>
                                          
                                          {/* Morning subject for selected class */}
                                          <td className={`${(showRoutineAfternoon || showRoutineEvening) ? 'border-r' : ''} ${singleCellPy} align-middle`} style={{ borderColor: `${rtTheme.primary}26` }}>
                                        <input 
                                          type="text"
                                          value={getSubjectForClassAndDayAndShift(activeClassObj, idx, 'morning')}
                                          onChange={(e) => {
                                            const updated = [...routineData];
                                            const subjects = updated[idx].morning.subjects;
                                            const foundIdx = subjects.findIndex((s: any) => 
                                              s.classId === activeClassObj?.id || 
                                              s.className === activeClassObj?.class_name || 
                                              (s.className && activeClassObj?.class_name && (s.className.includes(activeClassObj.class_name) || activeClassObj.class_name.includes(s.className)))
                                            );
                                            if (foundIdx > -1) {
                                              subjects[foundIdx].subject = e.target.value;
                                            } else {
                                              subjects.push({
                                                classId: activeClassObj?.id || '',
                                                className: activeClassObj?.class_name || '',
                                                subject: e.target.value
                                              });
                                            }
                                            setRoutineData(updated);
                                          }}
                                          className={`bg-transparent text-center font-black w-full border-none focus:ring-1 focus:ring-${routineThemeColor === 'emerald' ? 'emerald' : 'blue'}-400 rounded outline-none p-1`}
                                          style={{ color: rtTheme.primary, fontSize: `${Math.round(14 * fontScale)}px` }}
                                          placeholder={lang === 'bn' ? 'বিষয়ের নাম লেখুন' : 'Enter Topic'}
                                        />
                                      </td>

                                      {/* Afternoon items */}
                                      {showRoutineAfternoon && (
                                        <td className={`${showRoutineEvening ? 'border-r' : ''} p-2 align-middle`} style={{ borderColor: `${rtTheme.primary}26` }}>
                                          <input 
                                            type="text"
                                            value={getSubjectForClassAndDayAndShift(activeClassObj, idx, 'afternoon')}
                                            onChange={(e) => {
                                              const updated = [...routineData];
                                              if (!updated[idx].afternoon) {
                                                updated[idx].afternoon = { time: routineAfternoonTime || '02:00 PM - 05:00 PM', subjects: [] };
                                              }
                                              const subjects = updated[idx].afternoon.subjects;
                                              const foundIdx = subjects.findIndex((s: any) => 
                                                s.classId === activeClassObj?.id || 
                                                s.className === activeClassObj?.class_name || 
                                                (s.className && activeClassObj?.class_name && (s.className.includes(activeClassObj.class_name) || activeClassObj.class_name.includes(s.className)))
                                              );
                                              if (foundIdx > -1) {
                                                subjects[foundIdx].subject = e.target.value;
                                              } else {
                                                subjects.push({
                                                  classId: activeClassObj?.id || '',
                                                  className: activeClassObj?.class_name || '',
                                                  subject: e.target.value
                                                });
                                              }
                                              setRoutineData(updated);
                                            }}
                                            className={`bg-transparent text-center font-black w-full border-none focus:ring-1 focus:ring-${routineThemeColor === 'emerald' ? 'emerald' : 'blue'}-400 rounded outline-none p-1`}
                                            style={{ color: rtTheme.primary, fontSize: `${Math.round(14 * fontScale)}px` }}
                                            placeholder={lang === 'bn' ? 'বিষয়ের নাম লেখুন' : 'Enter Topic'}
                                          />
                                        </td>
                                      )}

                                      {/* Optional 3rd shift (Evening) items */}
                                      {showRoutineEvening && (
                                        <td className="p-2 align-middle">
                                          <input 
                                            type="text"
                                            value={(() => { const v = getSubjectForClassAndDayAndShift(activeClassObj, idx, 'evening'); return v === '*****' ? '' : v; })()}
                                            onChange={(e) => {
                                              const updated = [...routineData];
                                              if (!updated[idx].evening) {
                                                updated[idx].evening = { time: routineEveningTime || '04:00 PM - 06:00 PM', subjects: [] };
                                              }
                                              const subjects = updated[idx].evening.subjects;
                                              const foundIdx = subjects.findIndex((s: any) => 
                                                s.classId === activeClassObj?.id || 
                                                s.className === activeClassObj?.class_name || 
                                                (s.className && activeClassObj?.class_name && (s.className.includes(activeClassObj.class_name) || activeClassObj.class_name.includes(s.className)))
                                              );
                                              if (foundIdx > -1) {
                                                subjects[foundIdx].subject = e.target.value;
                                              } else {
                                                subjects.push({
                                                  classId: activeClassObj?.id || '',
                                                  className: activeClassObj?.class_name || '',
                                                  subject: e.target.value
                                                });
                                              }
                                              setRoutineData(updated);
                                            }}
                                            className={`bg-transparent text-center font-black w-full border-none focus:ring-1 focus:ring-${routineThemeColor === 'emerald' ? 'emerald' : 'blue'}-400 rounded outline-none p-1`}
                                            style={{ color: rtTheme.primary, fontSize: `${Math.round(14 * fontScale)}px` }}
                                            placeholder={lang === 'bn' ? 'বিষয়ের নাম লেখুন' : 'Enter Topic'}
                                          />
                                        </td>
                                      )}
                                    </tr>
                                  ));
                                })()}
                              </tbody>
                            </table>
                            </>
                          )}

                          {/* Natural Watermark stamp */}
                          <div className="absolute top-[48%] left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-[0.03] pointer-events-none -rotate-12 select-none">
                            {madrasah?.logo_url ? (
                              <img src={madrasah.logo_url} className="w-[330px] h-[330px] object-contain" alt="" referrerPolicy="no-referrer" />
                            ) : (
                              <div className="text-9xl font-black" style={{ color: rtTheme.primary }}>{madrasah?.name?.slice(0, 1) || 'ম'}</div>
                            )}
                          </div>
                        </div>

                        {/* Footer Block matching image exactly */}
                        <div className="mt-2 flex justify-between items-end pt-3 border-t" style={{ borderColor: `${rtTheme.primary}1a` }}>
                          
                          {/* Left Column: Special Instructions list */}
                          <div className="max-w-[430px] text-left leading-relaxed">
                            <div className="text-white px-3 py-1 rounded-lg inline-flex items-center gap-1.5 text-[11px] font-black mb-1.5 shadow-sm uppercase font-noto" style={{ backgroundColor: rtTheme.primary }}>
                              <span>📖</span>
                              {lang === 'bn' ? 'বিশেষ নির্দেশনা' : 'Special Instructions'}
                            </div>
                            <ul className="space-y-0.5 max-h-[105px] overflow-hidden pr-2">
                              {(() => {
                                const previewInstructionsToShow = routineInstructions.length > 0 ? routineInstructions.filter(Boolean) : [
                                  lang === 'bn' ? 'পরীক্ষার ফি, রশিদ যোগ ও বকেয়ার রশিদ সংগ্রহে অনুরোধ রইল।' : 'Required exam fees and pending dues must be paid.',
                                  lang === 'bn' ? 'প্রবেশ পত্র সংগ্রহ করতে হবে।' : 'Collect the exam admit card on time.',
                                  lang === 'bn' ? 'পরীক্ষার শুরু ১৫ মিনিট পূর্বে উপস্থিত থাকতে হবে।' : 'Be present in the exam hall 15 minutes before.',
                                  lang === 'bn' ? 'পরীক্ষার সময় কোনো প্রকার মোবাইল ব্যবহার সম্পূর্ণ নিষিদ্ধ থাকবে।' : 'Smartphones and electronical devices are strictly prohibited.',
                                  lang === 'bn' ? 'পরীক্ষায় ইতালি কপি করা বা নকল করা হলে কঠোর শাস্তির ব্যবস্থা নেওয়া হবে।' : 'Cheating or copying will lead to severe punishment.',
                                  lang === 'bn' ? 'পরীক্ষা চলাকালীন সময় কোনো অভিভাবক পরীক্ষা হলে প্রবেশ করতে পারবেন না।' : 'Guardians are strictly forbidden from entering the halls.'
                                ];

                                return previewInstructionsToShow.map((inst, i) => (
                                  <li key={i} className="flex gap-1.5 text-[10px] font-bold text-slate-600 leading-normal">
                                    <span className="font-extrabold" style={{ color: rtTheme.primary }}>{i + 1} ।</span>
                                    <span>{inst}</span>
                                  </li>
                                ));
                              })()}
                            </ul>
                          </div>

                          {/* Right Column: Sign Box matching bottom-right of image */}
                          <div className="text-center min-w-[200px]">
                            <div className="border rounded-xl p-4 relative" style={{ borderColor: `${rtTheme.primary}33`, backgroundColor: `${rtTheme.light}26` }}>
                              <p className="text-[11px] font-black mb-6" style={{ color: `${rtTheme.primary}e6` }}>{lang === 'bn' ? 'ধন্যবাদান্তে,' : 'Best Regards,'}</p>
                              <div className="h-px bg-slate-200 w-full mb-1"></div>
                              <p className="text-[11px] font-black" style={{ color: rtTheme.primary }}>
                                {routinePrincipalName || (lang === 'bn' ? 'প্রতিষ্ঠাতা পরিচালক' : 'Founding Director')}
                              </p>
                              <p className="text-[9px] font-bold text-slate-400 mt-0.5">{madrasah?.name}</p>
                              {routinePrincipalMobile && (
                                <p className="text-[9px] font-black mt-0.5 inline-flex items-center gap-0.5" style={{ color: `${rtTheme.primary}cc` }}>
                                  📞 {routinePrincipalMobile}
                                </p>
                              )}
                              
                              <div className="absolute -top-1 -right-1 w-3.5 h-3.5 border-t border-r rounded-tr-md" style={{ borderColor: rtTheme.primary }}></div>
                            </div>
                          </div>
                        </div>

                      </div>
                    </div>
                  )})()}

                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'exams' && view === 'list' && !selectedClassId && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {classes.map(cls => {
            const configuredEngine = (madrasah?.config_json as any)?.class_result_engines?.[cls.id] || (madrasah?.config_json as any)?.result_engine || 'school';
            const isBefaq = configuredEngine === 'befaq';
            const isHighSchool = configuredEngine === 'high_school';
            return (
              <button
                key={cls.id}
                onClick={() => {
                  if (isBefaq && onSwitchEngineAndClass) {
                    onSwitchEngineAndClass('befaq', cls.id);
                  } else {
                    setSelectedClassId(cls.id);
                  }
                }}
                className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-6 rounded-[2rem] border shadow-bubble flex items-center justify-between hover:border-blue-200 transition-all active:scale-95 text-left`}
              >
                <div className="flex items-center gap-4">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                    isBefaq 
                      ? (madrasah?.theme === 'dark' ? 'bg-emerald-950/50 text-emerald-400' : 'bg-emerald-50 text-emerald-600')
                      : isHighSchool 
                        ? (madrasah?.theme === 'dark' ? 'bg-indigo-950/50 text-indigo-400' : 'bg-indigo-50 text-indigo-600')
                        : 'bg-blue-50 text-[#2563EB] dark:bg-blue-950/50 dark:text-blue-400'
                  }`}>
                    <BookOpen size={24}/>
                  </div>
                  <div>
                    <h3 className={`text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>
                      {cls.class_name}
                    </h3>
                    <div className="flex items-center gap-2 mt-1">
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-md font-noto ${
                        isBefaq 
                          ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800' 
                          : isHighSchool 
                            ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800'
                            : 'bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400 border border-blue-200 dark:border-blue-800'
                      }`}>
                        {isBefaq ? (lang === 'bn' ? 'বেফাক সিস্টেম' : 'Befaq System') :
                         isHighSchool ? (lang === 'bn' ? 'হাই স্কুল সিস্টেম' : 'High School System') :
                         (lang === 'bn' ? 'জিপিএ সিস্টেম' : 'GPA System')}
                      </span>
                    </div>
                  </div>
                </div>
                <ChevronRight className="text-slate-300 shrink-0" />
              </button>
            );
          })}
        </div>
      )}

      {activeTab === 'exams' && view === 'list' && selectedClassId && (
        <div className="space-y-4">
          <div className="flex items-center justify-between px-2">
            <button onClick={() => { setSelectedClassId(null); onClassBack?.(); }} className="text-sm font-black text-[#2563EB] flex items-center gap-2">
              <ArrowLeft size={16} /> {lang === 'bn' ? 'শ্রেণিতে ফিরে যান' : 'Back to Classes'}
            </button>
            <div className="flex items-center gap-2">
              {!isReadOnly && role === 'madrasah_admin' && (
              <button 
                onClick={() => { setClassId(selectedClassId); setShowAddExam(true); }}
                className="px-4 py-2 bg-[#2563EB] text-white rounded-xl font-black text-xs flex items-center gap-2 shadow-premium active:scale-95 transition-all"
              >
                <Plus size={16} /> {lang === 'bn' ? 'নতুন পরীক্ষা' : 'Add Exam'}
              </button>
            )}
            </div>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
          {loading ? <div className="col-span-full flex justify-center py-10"><Loader2 className="animate-spin text-[#2563EB]" /></div> : exams.map(exam => (
            <div key={exam.id} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-5 rounded-[2.5rem] border shadow-bubble space-y-4`}>
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-blue-50 text-[#2563EB] rounded-2xl flex items-center justify-center shadow-inner"><GraduationCap size={24}/></div>
                        <div>
                            <h3 className={`text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto leading-tight`}>{exam.exam_name}</h3>
                            <div className="flex items-center gap-2 mt-1">
                                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{exam.classes?.class_name}</span>
                                {exam.is_published ? (
                                  <span className="px-2 py-0.5 bg-green-50 text-green-600 rounded-full text-[8px] font-extrabold uppercase font-noto">প্রকাশিত</span>
                                ) : (
                                  <span className="px-2 py-0.5 bg-amber-50 text-amber-600 rounded-full text-[8px] font-extrabold uppercase font-noto">অপ্রকাশিত</span>
                                )}
                            </div>
                        </div>
                    </div>
                    <div className="flex flex-col items-end gap-2">
                        <div className="text-[10px] font-black text-slate-300 uppercase">{new Date(exam.exam_date).toLocaleDateString('bn-BD')}</div>
                        {role === 'madrasah_admin' && (
                        <div className="flex gap-2">
                            <button onClick={() => handleEditClick(exam)} className="w-8 h-8 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center hover:bg-blue-100 transition-colors">
                                <Edit3 size={14} />
                            </button>
                            <button onClick={() => { setExamToDelete(exam.id); setShowDeleteConfirm(true); }} className="w-8 h-8 bg-red-50 text-red-600 rounded-lg flex items-center justify-center hover:bg-red-100 transition-colors">
                                <Trash2 size={14} />
                            </button>
                        </div>
                        )}
                    </div>
                </div>
                <div className={`grid ${isReadOnly ? 'grid-cols-2' : 'grid-cols-3'} gap-2`}>
                    <button onClick={() => { setSelectedExam(exam); setView('subjects'); fetchSubjects(exam.id); }} className="py-2.5 bg-slate-50 text-slate-500 rounded-xl text-[9px] font-black uppercase tracking-widest border border-slate-100 active:scale-95 transition-all">{t('subject', lang)}</button>
                    {!isReadOnly && (
                      <button onClick={() => { setSelectedExam(exam); setView('marks'); fetchSubjects(exam.id); fetchMarkEntryData(exam.id, exam.class_id); }} className="py-2.5 bg-blue-50 text-[#2563EB] rounded-xl text-[9px] font-black uppercase tracking-widest border border-blue-100 active:scale-95 transition-all">{t('enter_marks', lang)}</button>
                    )}
                    <button onClick={() => { setSelectedExam(exam); setView('report'); fetchSubjects(exam.id); fetchRanking(exam.id, exam.class_id); fetchMarkEntryData(exam.id, exam.class_id); }} className="py-2.5 bg-[#2563EB] text-white rounded-xl text-[9px] font-black uppercase tracking-widest shadow-premium active:scale-95 transition-all">{t('rank', lang)}</button>
                </div>
                {!isReadOnly && resultSystem === 'high_school' && (
                  <button 
                    onClick={() => handleOpen4thSubModal(exam)}
                    className="w-full py-2.5 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 rounded-xl text-[9px] font-black uppercase tracking-widest border border-indigo-100 dark:border-indigo-800 active:scale-95 transition-all flex items-center justify-center gap-1.5 shadow-sm"
                  >
                    <Sparkles size={14} className="text-indigo-600" />
                    {lang === 'bn' ? '৪র্থ / ঐচ্ছিক বিষয় বণ্টন' : 'Assign 4th / Optional Subject'}
                  </button>
                )}
                {modules.admit_card && (
                  <button onClick={() => handleDownloadAdmitCard(exam)} className="w-full py-2.5 bg-purple-50 text-purple-600 rounded-xl text-[9px] font-black uppercase tracking-widest border border-purple-100 active:scale-95 transition-all flex items-center justify-center gap-2">
                      <CreditCard size={14}/> Admit Card
                  </button>
                )}
            </div>
          ))}
        </div>
      </div>
      )}

      {activeTab === 'exams' && view === 'subjects' && (
        <div className="space-y-4">
           {!isReadOnly && (
             <div className="flex gap-3">
                <button onClick={() => setShowAddSubject(true)} className={`flex-1 py-5 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} rounded-[2.2rem] text-[#2563EB] font-black flex items-center justify-center gap-3 shadow-bubble border active:scale-95 transition-all`}>
                   <Plus size={24} strokeWidth={3} /> {lang === 'bn' ? 'বিষয় যোগ করুন' : 'Add Subject'}
                </button>
                {resultSystem === 'high_school' && selectedExam && (
                  <button 
                    onClick={() => handleOpen4thSubModal(selectedExam)} 
                    className={`px-6 py-5 ${madrasah?.theme === 'dark' ? 'bg-indigo-950/40 border-indigo-800 text-indigo-300' : 'bg-indigo-50 border-indigo-100 text-indigo-700'} rounded-[2.2rem] font-black flex items-center justify-center gap-2 shadow-bubble border active:scale-95 transition-all`}
                    title={lang === 'bn' ? 'শিক্ষার্থীদের ৪র্থ বিষয় বণ্টন' : 'Assign 4th subjects'}
                  >
                   <Sparkles size={20} className="text-indigo-600" />
                   <span className="hidden sm:inline">{lang === 'bn' ? '৪র্থ বিষয় বণ্টন' : 'Assign 4th'}</span>
                </button>
              )}
              <button 
                onClick={handleCopySubjects} 
                disabled={isSaving}
                className={`px-8 py-5 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} rounded-[2.2rem] text-emerald-600 font-black flex items-center justify-center gap-3 shadow-bubble border active:scale-95 transition-all disabled:opacity-50`}
                title={lang === 'bn' ? 'আগের পরীক্ষা থেকে কপি করুন' : 'Copy from previous exam'}
              >
                 <RefreshCw size={24} strokeWidth={3} className={isSaving ? 'animate-spin' : ''} /> {lang === 'bn' ? 'কপি' : 'Copy'}
              </button>
             </div>
           )}
           <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
              {subjects.map(s => (
                <div key={s.id} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-5 rounded-[2rem] border shadow-bubble flex items-center justify-between`}>
                   <div className="flex items-center gap-4">
                      <div className="w-10 h-10 bg-blue-50 text-[#2563EB] rounded-xl flex items-center justify-center"><BookOpen size={20}/></div>
                      <h5 className={`font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto text-lg flex items-center gap-2`}>
                        {s.subject_name}
                        {s.is_optional && (
                          <span className="text-[10px] bg-blue-50 text-blue-600 px-2 py-0.5 rounded-full uppercase tracking-widest font-black">Optional</span>
                        )}
                      </h5>
                   </div>
                   <div className="text-right flex flex-col items-end gap-2">
                      <div className="flex gap-2 items-center">
                         <p className="text-[9px] font-black text-slate-400 uppercase">পূর্ণমান: {s.full_marks}</p>
                         <p className="text-[9px] font-black text-red-400 uppercase">পাস: {s.pass_marks}</p>
                      </div>
                      {resultSystem === 'high_school' && Number(s.ct_full_marks || 0) > 0 && (
                        <div className="px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-800/70 text-[9px] font-black text-blue-600 dark:text-blue-300">
                          {`CT: ${lang === 'bn' ? String(s.ct_full_marks).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : s.ct_full_marks}`}
                        </div>
                      )}
                      {resultSystem === 'high_school' && (Number(s.cq_pass_marks || 0) > 0 || Number(s.mcq_pass_marks || 0) > 0 || Number(s.practical_pass_marks || 0) > 0 || Number(s.ct_pass_marks || 0) > 0) && (
                        <div className="px-2 py-0.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-800/70 text-[9px] font-black text-rose-600 dark:text-rose-300">
                          {[
                            Number(s.cq_pass_marks || 0) > 0 ? `CQ পাস: ${lang === 'bn' ? String(s.cq_pass_marks).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : s.cq_pass_marks}` : '',
                            Number(s.mcq_pass_marks || 0) > 0 ? `MCQ পাস: ${lang === 'bn' ? String(s.mcq_pass_marks).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : s.mcq_pass_marks}` : '',
                            Number(s.practical_pass_marks || 0) > 0 ? `PR পাস: ${lang === 'bn' ? String(s.practical_pass_marks).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : s.practical_pass_marks}` : '',
                            Number(s.ct_pass_marks || 0) > 0 ? `CT পাস: ${lang === 'bn' ? String(s.ct_pass_marks).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : s.ct_pass_marks}` : ''
                          ].filter(Boolean).join(' | ')}
                        </div>
                      )}
                      {role === 'madrasah_admin' && (
                         <div className="flex gap-2">
                           <button 
                             onClick={() => handleEditSubjectClick(s)}
                             className="w-8 h-8 rounded-lg flex items-center justify-center bg-blue-50 text-blue-600 hover:bg-blue-100 transition-colors"
                           >
                             <Edit3 size={14} />
                           </button>
                           <button 
                             onClick={() => handleDeleteSubject(s.id)}
                             disabled={isSaving}
                             className="w-8 h-8 rounded-lg flex items-center justify-center bg-red-50 text-red-600 hover:bg-red-100 transition-colors disabled:opacity-50"
                           >
                             <Trash2 size={14} />
                           </button>
                         </div>
                      )}
                   </div>
                </div>
              ))}
           </div>
        </div>
      )}

      {activeTab === 'exams' && view === 'marks' && (
        <div className="space-y-4">
            {resultSystem === 'high_school' && selectedExam && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-2 py-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black text-slate-500 font-noto">
                    {lang === 'bn' ? 'উচ্চ বিদ্যালয় ফলাফল পদ্ধতি (CQ/MCQ)' : 'High School Result System'}
                  </span>
                  <span className="text-[10px] bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 px-2 py-0.5 rounded-full font-bold border border-indigo-200 dark:border-indigo-800">
                    ৪র্থ বিষয় সক্রিয়
                  </span>
                </div>
                <button 
                  type="button"
                  onClick={() => handleOpen4thSubModal(selectedExam)}
                  className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:text-indigo-300 text-indigo-700 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs font-black flex items-center gap-2 shadow-sm active:scale-95 transition-all"
                >
                  <Sparkles size={14} className="text-indigo-600" />
                  {lang === 'bn' ? 'শিক্ষার্থীদের ৪র্থ বিষয় নির্বাচন / পরিবর্তন' : 'Assign / Change 4th Subjects'}
                </button>
              </div>
            )}
            <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-4 sm:p-5 rounded-[2.5rem] shadow-bubble border space-y-3`}>
                <div className={`flex flex-wrap items-center justify-between gap-2 px-2 py-2 rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800/70 border-slate-700/80' : 'bg-slate-50/90 border-slate-200/80'}`}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => marksTableScrollRef.current?.scrollBy({ left: -320, behavior: 'smooth' })}
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black font-noto flex items-center gap-1 border shadow-xs active:scale-95 transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-200 text-slate-700 hover:bg-blue-50 hover:text-blue-700'}`}
                      title={lang === 'bn' ? 'বামে স্ক্রল করুন' : 'Scroll Left'}
                    >
                      <ChevronLeft size={14} /> {lang === 'bn' ? 'বামে' : 'Left'}
                    </button>
                    <button
                      type="button"
                      onClick={() => marksTableScrollRef.current?.scrollBy({ left: 320, behavior: 'smooth' })}
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black font-noto flex items-center gap-1 border shadow-xs active:scale-95 transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-200 text-slate-700 hover:bg-blue-50 hover:text-blue-700'}`}
                      title={lang === 'bn' ? 'ডানে স্ক্রল করুন' : 'Scroll Right'}
                    >
                      {lang === 'bn' ? 'ডানে' : 'Right'} <ChevronRight size={14} />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => marksTableScrollRef.current?.scrollBy({ top: -320, behavior: 'smooth' })}
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black font-noto flex items-center gap-1 border shadow-xs active:scale-95 transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-200 text-slate-700 hover:bg-blue-50 hover:text-blue-700'}`}
                      title={lang === 'bn' ? 'উপরে স্ক্রল করুন' : 'Scroll Up'}
                    >
                      <ArrowUp size={13} /> {lang === 'bn' ? 'উপরে' : 'Up'}
                    </button>
                    <button
                      type="button"
                      onClick={() => marksTableScrollRef.current?.scrollBy({ top: 320, behavior: 'smooth' })}
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black font-noto flex items-center gap-1 border shadow-xs active:scale-95 transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-200 text-slate-700 hover:bg-blue-50 hover:text-blue-700'}`}
                      title={lang === 'bn' ? 'নিচে স্ক্রল করুন' : 'Scroll Down'}
                    >
                      <ArrowDown size={13} /> {lang === 'bn' ? 'নিচে' : 'Down'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (marksTableScrollRef.current) {
                          marksTableScrollRef.current.scrollTo({ top: marksTableScrollRef.current.scrollHeight, behavior: 'smooth' });
                        }
                        saveMarksBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                      }}
                      className="px-3 py-1.5 rounded-xl text-[11px] font-black font-noto flex items-center gap-1 bg-blue-600 hover:bg-blue-700 text-white shadow-xs active:scale-95 transition-all"
                      title={lang === 'bn' ? 'নিচে সংরক্ষণ বাটনে যান' : 'Jump to Bottom & Save'}
                    >
                      <Save size={13} /> {lang === 'bn' ? 'নিচে / সেভ' : 'Bottom / Save'}
                    </button>
                  </div>
                </div>
                <div ref={marksTableScrollRef} className="overflow-auto max-h-[60vh] md:max-h-[70vh] pb-4 marks-table-scrollbar rounded-xl">
                    <table className="w-full text-left">
                    <thead>
                        <tr className={`border-b ${madrasah?.theme === 'dark' ? 'border-slate-800' : 'border-slate-50'}`}>
                            <th className={`py-4 px-2 text-[10px] font-black text-slate-400 uppercase border-r ${madrasah?.theme === 'dark' ? 'border-slate-800 bg-slate-900 border-b border-b-slate-850' : 'border-slate-100 bg-white border-b border-b-slate-100'} sticky top-0 left-0 z-30 shadow-[2px_2px_5px_-2px_rgba(0,0,0,0.1)] min-w-[105px] max-w-[120px] truncate`}>Roll/Name</th>
                            {subjects.map(s => (
                                <th key={s.id} className={`py-4 text-[10px] font-black text-slate-400 uppercase text-center min-w-[80px] pl-4 sticky top-0 z-20 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-b border-b-slate-800' : 'bg-white border-b border-b-slate-100'}`}>
                                    {resultSystem === 'high_school' ? (
                                        <div className="flex flex-col items-center gap-1">
                                            <span>{s.subject_name}</span>
                                            <div className="flex gap-2 text-[8px] opacity-60">
                                                <span>CQ</span>
                                                <span>MCQ</span>
                                                <span>PR</span>
                                                {Number(s.ct_full_marks || 0) > 0 && <span>CT</span>}
                                            </div>
                                        </div>
                                    ) : s.subject_name}
                                </th>
                            ))}
                            <th className={`py-4 text-[10px] font-black text-amber-500 uppercase text-center min-w-[80px] sticky top-0 z-20 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-b border-b-slate-800' : 'bg-white border-b border-b-slate-100'}`}>{lang === 'bn' ? 'উপস্থিতি (ঐচ্ছিক)' : 'Attendance (Opt)'}</th>
                            <th className={`py-4 text-[10px] font-black text-blue-400 uppercase text-center min-w-[60px] sticky top-0 z-20 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-b border-b-slate-800' : 'bg-white border-b border-b-slate-100'}`}>{t('total_marks', lang)}</th>
                            <th className={`py-4 text-[10px] font-black text-purple-400 uppercase text-center min-w-[60px] sticky top-0 z-20 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-b border-b-slate-800' : 'bg-white border-b border-b-slate-100'}`}>{t('average', lang)}</th>
                            <th className={`py-4 text-[10px] font-black text-emerald-400 uppercase text-center min-w-[60px] sticky top-0 z-20 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-b border-b-slate-800' : 'bg-white border-b border-b-slate-100'}`}>{t('gpa', lang)}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {(() => {
                            const columnKeys: string[] = [];
                            subjects.forEach(sub => {
                                if (resultSystem === 'high_school') {
                                    columnKeys.push(`${sub.id}_cq`, `${sub.id}_mcq`, `${sub.id}_practical`);
                                    if (Number(sub.ct_full_marks || 0) > 0) {
                                        columnKeys.push(`${sub.id}_ct`);
                                    }
                                } else {
                                    columnKeys.push(sub.id);
                                }
                            });
                            columnKeys.push('attendance');

                            return students.map((std, sIndex) => {
                                const moveToSchoolRow = (colKey: string, targetIdx: number) => {
                                    if (targetIdx >= 0 && targetIdx < students.length) {
                                        const targetInput = document.getElementById(`school-mark-${colKey}-${targetIdx}`) as HTMLInputElement | null;
                                        if (targetInput) {
                                            targetInput.focus();
                                            targetInput.select();
                                        }
                                    }
                                };

                                const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, colKey: string) => {
                                    const isEnter = e.key === 'Enter' || e.keyCode === 13 || e.which === 13 || e.code === 'Enter' || e.code === 'NumpadEnter';
                                    const isDown = e.key === 'ArrowDown' || e.keyCode === 40;
                                    const isUp = e.key === 'ArrowUp' || e.keyCode === 38;

                                    if (isEnter || isDown) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        if (e.shiftKey && isEnter) {
                                            moveToSchoolRow(colKey, sIndex - 1);
                                        } else {
                                            moveToSchoolRow(colKey, sIndex + 1);
                                        }
                                    } else if (isUp) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        moveToSchoolRow(colKey, sIndex - 1);
                                    }
                                };

                                const getTabIndex = (colKey: string) => {
                                    const cIdx = columnKeys.indexOf(colKey);
                                    return cIdx >= 0 ? cIdx * students.length + sIndex + 1 : undefined;
                                };

                                const isOptForStudent = (subId: string) => getIsSubjectOptionalForStudent(std.id, subId, selectedExam?.id, selectedExam?.class_id, subjects.find(s => s.id === subId)?.is_optional);

                                return (
                                <tr key={std.id} className={`border-b last:border-0 ${madrasah?.theme === 'dark' ? 'border-slate-800' : 'border-slate-50'}`}>
                                    <td className={`py-4 px-2 border-r ${madrasah?.theme === 'dark' ? 'border-slate-800 bg-slate-900' : 'border-slate-100 bg-white'} sticky left-0 z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.05)] min-w-[105px] max-w-[120px]`}>
                                        <div className="flex flex-col">
                                            <span className="text-[9px] font-black text-[#2563EB] leading-none mb-0.5">#{std.roll}</span>
                                            <span className={`font-black ${madrasah?.theme === 'dark' ? 'text-slate-200' : 'text-[#1E3A8A]'} text-[10px] font-noto truncate max-w-[100px]`}>{std.student_name}</span>
                                            {resultSystem === 'high_school' && (
                                              <button 
                                                type="button"
                                                onClick={() => handleOpen4thSubModal(selectedExam!)}
                                                className="text-[8px] font-bold text-slate-400 hover:text-indigo-600 flex items-center gap-0.5 mt-0.5 text-left"
                                                title={lang === 'bn' ? '৪র্থ বিষয় বণ্টন করতে ক্লিক করুন' : 'Click to assign 4th subject'}
                                              >
                                                {(() => {
                                                  const optId = (madrasah?.config_json as any)?.exam_student_optional_subjects?.[selectedExam!.id]?.[std.id]
                                                    || (madrasah?.config_json as any)?.class_student_optional_subjects?.[selectedExam!.class_id]?.[std.id];
                                                  const optSub = subjects.find(s => s.id === optId);
                                                  return optSub ? (
                                                    <span className="px-1 py-0.5 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 rounded font-semibold truncate max-w-[95px]">
                                                      ৪র্থ: {optSub.subject_name}
                                                    </span>
                                                  ) : (
                                                    <span className="text-slate-300 dark:text-slate-600 hover:underline">
                                                      + ৪র্থ বিষয়
                                                    </span>
                                                  );
                                                })()}
                                              </button>
                                            )}
                                        </div>
                                    </td>
                                    {subjects.map((sub, idx) => {
                                        const hasSubCt = resultSystem === 'high_school' && Number(sub.ct_full_marks || 0) > 0;
                                        const rawTotalStr = marksData[std.id]?.[sub.id];
                                        const hasEnteredAny =
                                          (rawTotalStr !== undefined && rawTotalStr !== '' && rawTotalStr !== null) ||
                                          (marksData[std.id]?.[`${sub.id}_cq`] !== undefined && marksData[std.id]?.[`${sub.id}_cq`] !== '') ||
                                          (marksData[std.id]?.[`${sub.id}_mcq`] !== undefined && marksData[std.id]?.[`${sub.id}_mcq`] !== '') ||
                                          (marksData[std.id]?.[`${sub.id}_practical`] !== undefined && marksData[std.id]?.[`${sub.id}_practical`] !== '') ||
                                          (hasSubCt && marksData[std.id]?.[`${sub.id}_ct`] !== undefined && marksData[std.id]?.[`${sub.id}_ct`] !== '');
                                        const isPairedChildOrParent = Boolean(sub.pair_with_id) || subjects.some(c => c.pair_with_id === sub.id);
                                        const compFail = resultSystem === 'high_school' && hasEnteredAny && !isPairedChildOrParent
                                          ? getHighSchoolComponentFailureDetails(sub, {
                                              cq: marksData[std.id]?.[`${sub.id}_cq`],
                                              mcq: marksData[std.id]?.[`${sub.id}_mcq`],
                                              practical: marksData[std.id]?.[`${sub.id}_practical`],
                                              ct: hasSubCt ? marksData[std.id]?.[`${sub.id}_ct`] : undefined
                                            })
                                          : { cqFailed: false, mcqFailed: false, practicalFailed: false, ctFailed: false, anyFailed: false };
                                        const totalFailed = hasEnteredAny && !isPairedChildOrParent && (parseFloat(rawTotalStr || '0') < resolvePassMark(sub.pass_marks, sub.full_marks || 100) || compFail.anyFailed);
                                        const baseInputStyle = madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-slate-900';
                                        const failInputStyle = madrasah?.theme === 'dark' ? 'bg-red-950/60 border-red-500 text-red-300' : 'bg-red-50 border-red-400 text-red-700';

                                        return (
                                        <td key={sub.id} className={`py-4 px-2 ${idx === 0 ? 'pl-4' : ''}`}>
                                            {resultSystem === 'high_school' ? (
                                                <div className={`flex flex-col gap-1.5 ${hasSubCt ? 'min-w-[155px]' : 'min-w-[120px]'}`}>
                                                    {isOptForStudent(sub.id) && (
                                                        <span className="text-[8px] bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 font-extrabold px-1.5 py-0.5 rounded text-center border border-indigo-200/60 dark:border-indigo-800/60">
                                                            ৪র্থ বিষয়
                                                        </span>
                                                    )}
                                                    <div className="flex gap-1">
                                                        <input 
                                                            id={`school-mark-${sub.id}_cq-${sIndex}`}
                                                            type="number" 
                                                            inputMode="decimal"
                                                            enterKeyHint="next"
                                                            autoComplete="off"
                                                            min="0"
                                                            max={sub.cq_full_marks || sub.full_marks}
                                                            tabIndex={getTabIndex(`${sub.id}_cq`)}
                                                            placeholder="CQ"
                                                            title={Number(sub.cq_pass_marks || 0) > 0 ? `CQ পাস: ${sub.cq_pass_marks}` : 'CQ'}
                                                            className={`w-full h-8 border ${compFail.cqFailed ? failInputStyle : baseInputStyle} rounded-md text-center font-black text-[10px] outline-none transition-all`}
                                                            value={marksData[std.id]?.[`${sub.id}_cq`] || ''}
                                                            onFocus={(e) => e.target.select()}
                                                            onKeyDown={(e) => handleKeyDown(e, `${sub.id}_cq`)}
                                                            onChange={(e) => {
                                                                let val = e.target.value;
                                                                const maxCq = sub.cq_full_marks !== null && sub.cq_full_marks !== undefined ? sub.cq_full_marks : sub.full_marks;
                                                                if (val !== '') {
                                                                    const num = parseFloat(val);
                                                                    if (!isNaN(num)) {
                                                                        if (maxCq && num > maxCq) val = maxCq.toString();
                                                                        else if (num < 0) val = '0';
                                                                    }
                                                                }
                                                                const cq = parseFloat(val) || 0;
                                                                const mcq = parseFloat(marksData[std.id]?.[`${sub.id}_mcq`] || '0') || 0;
                                                                const pr = parseFloat(marksData[std.id]?.[`${sub.id}_practical`] || '0') || 0;
                                                                const ct = hasSubCt ? (parseFloat(marksData[std.id]?.[`${sub.id}_ct`] || '0') || 0) : 0;
                                                                const total = Math.min(sub.full_marks || 100, cq + mcq + pr + ct);
                                                                
                                                                setMarksData(prev => ({
                                                                    ...prev,
                                                                    [std.id]: {
                                                                        ...prev[std.id],
                                                                        [`${sub.id}_cq`]: val,
                                                                        [sub.id]: total.toString()
                                                                    }
                                                                }));
                                                            }}
                                                        />
                                                        <input 
                                                            id={`school-mark-${sub.id}_mcq-${sIndex}`}
                                                            type="number" 
                                                            inputMode="decimal"
                                                            enterKeyHint="next"
                                                            autoComplete="off"
                                                            min="0"
                                                            max={sub.mcq_full_marks || sub.full_marks}
                                                            tabIndex={getTabIndex(`${sub.id}_mcq`)}
                                                            placeholder="MCQ"
                                                            title={Number(sub.mcq_pass_marks || 0) > 0 ? `MCQ পাস: ${sub.mcq_pass_marks}` : 'MCQ'}
                                                            className={`w-full h-8 border ${compFail.mcqFailed ? failInputStyle : baseInputStyle} rounded-md text-center font-black text-[10px] outline-none transition-all`}
                                                            value={marksData[std.id]?.[`${sub.id}_mcq`] || ''}
                                                            onFocus={(e) => e.target.select()}
                                                            onKeyDown={(e) => handleKeyDown(e, `${sub.id}_mcq`)}
                                                            onChange={(e) => {
                                                                let val = e.target.value;
                                                                const maxMcq = sub.mcq_full_marks !== null && sub.mcq_full_marks !== undefined ? sub.mcq_full_marks : sub.full_marks;
                                                                if (val !== '') {
                                                                    const num = parseFloat(val);
                                                                    if (!isNaN(num)) {
                                                                        if (maxMcq && num > maxMcq) val = maxMcq.toString();
                                                                        else if (num < 0) val = '0';
                                                                    }
                                                                }
                                                                const cq = parseFloat(marksData[std.id]?.[`${sub.id}_cq`] || '0') || 0;
                                                                const mcq = parseFloat(val) || 0;
                                                                const pr = parseFloat(marksData[std.id]?.[`${sub.id}_practical`] || '0') || 0;
                                                                const ct = hasSubCt ? (parseFloat(marksData[std.id]?.[`${sub.id}_ct`] || '0') || 0) : 0;
                                                                const total = Math.min(sub.full_marks || 100, cq + mcq + pr + ct);
                                                                
                                                                setMarksData(prev => ({
                                                                    ...prev,
                                                                    [std.id]: {
                                                                        ...prev[std.id],
                                                                        [`${sub.id}_mcq`]: val,
                                                                        [sub.id]: total.toString()
                                                                    }
                                                                }));
                                                            }}
                                                        />
                                                        <input 
                                                            id={`school-mark-${sub.id}_practical-${sIndex}`}
                                                            type="number" 
                                                            inputMode="decimal"
                                                            enterKeyHint="next"
                                                            autoComplete="off"
                                                            min="0"
                                                            max={sub.practical_full_marks || sub.full_marks}
                                                            tabIndex={getTabIndex(`${sub.id}_practical`)}
                                                            placeholder="PR"
                                                            title={Number(sub.practical_pass_marks || 0) > 0 ? `PR পাস: ${sub.practical_pass_marks}` : 'PR'}
                                                            className={`w-full h-8 border ${compFail.practicalFailed ? failInputStyle : baseInputStyle} rounded-md text-center font-black text-[10px] outline-none transition-all`}
                                                            value={marksData[std.id]?.[`${sub.id}_practical`] || ''}
                                                            onFocus={(e) => e.target.select()}
                                                            onKeyDown={(e) => handleKeyDown(e, `${sub.id}_practical`)}
                                                            onChange={(e) => {
                                                                let val = e.target.value;
                                                                const maxPr = sub.practical_full_marks !== null && sub.practical_full_marks !== undefined ? sub.practical_full_marks : sub.full_marks;
                                                                if (val !== '') {
                                                                    const num = parseFloat(val);
                                                                    if (!isNaN(num)) {
                                                                        if (maxPr && num > maxPr) val = maxPr.toString();
                                                                        else if (num < 0) val = '0';
                                                                    }
                                                                }
                                                                const cq = parseFloat(marksData[std.id]?.[`${sub.id}_cq`] || '0') || 0;
                                                                const mcq = parseFloat(marksData[std.id]?.[`${sub.id}_mcq`] || '0') || 0;
                                                                const pr = parseFloat(val) || 0;
                                                                const ct = hasSubCt ? (parseFloat(marksData[std.id]?.[`${sub.id}_ct`] || '0') || 0) : 0;
                                                                const total = Math.min(sub.full_marks || 100, cq + mcq + pr + ct);
                                                                
                                                                setMarksData(prev => ({
                                                                    ...prev,
                                                                    [std.id]: {
                                                                        ...prev[std.id],
                                                                        [`${sub.id}_practical`]: val,
                                                                        [sub.id]: total.toString()
                                                                    }
                                                                }));
                                                            }}
                                                        />
                                                        {hasSubCt && (
                                                          <input
                                                            id={`school-mark-${sub.id}_ct-${sIndex}`}
                                                            type="number"
                                                            inputMode="decimal"
                                                            enterKeyHint="next"
                                                            autoComplete="off"
                                                            min="0"
                                                            max={Number(sub.ct_full_marks)}
                                                            tabIndex={getTabIndex(`${sub.id}_ct`)}
                                                            placeholder="CT"
                                                            title={Number(sub.ct_pass_marks || 0) > 0 ? `CT পাস: ${sub.ct_pass_marks}` : `CT (${sub.ct_full_marks})`}
                                                            className={`w-full h-8 border ${compFail.ctFailed ? failInputStyle : baseInputStyle} rounded-md text-center font-black text-[10px] outline-none transition-all`}
                                                            value={marksData[std.id]?.[`${sub.id}_ct`] ?? ''}
                                                            onFocus={(e) => e.target.select()}
                                                            onKeyDown={(e) => handleKeyDown(e, `${sub.id}_ct`)}
                                                            onChange={(e) => {
                                                              let val = e.target.value;
                                                              const maxCt = Number(sub.ct_full_marks || 0);
                                                              if (val !== '') {
                                                                const num = parseFloat(val);
                                                                if (!isNaN(num)) {
                                                                  if (maxCt > 0 && num > maxCt) val = maxCt.toString();
                                                                  else if (num < 0) val = '0';
                                                                }
                                                              }
                                                              const cq = parseFloat(marksData[std.id]?.[`${sub.id}_cq`] || '0') || 0;
                                                              const mcq = parseFloat(marksData[std.id]?.[`${sub.id}_mcq`] || '0') || 0;
                                                              const pr = parseFloat(marksData[std.id]?.[`${sub.id}_practical`] || '0') || 0;
                                                              const ct = parseFloat(val) || 0;
                                                              const total = Math.min(sub.full_marks || 100, cq + mcq + pr + ct);

                                                              setMarksData(prev => ({
                                                                ...prev,
                                                                [std.id]: {
                                                                  ...prev[std.id],
                                                                  [`${sub.id}_ct`]: val,
                                                                  [sub.id]: total.toString()
                                                                }
                                                              }));
                                                            }}
                                                          />
                                                        )}
                                                    </div>
                                                    <div className={`text-[9px] text-center font-bold flex items-center justify-center gap-1 ${totalFailed ? 'text-red-600 dark:text-red-400' : (madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-blue-600')}`}>
                                                        <span>Total: {marksData[std.id]?.[sub.id] || '0'}</span>
                                                        {totalFailed && (
                                                          <span className="px-1 py-0.2 bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 rounded font-black text-[8px]">
                                                            F (0.00)
                                                          </span>
                                                        )}
                                                    </div>
                                                </div>
                                            ) : (
                                                <input 
                                                    id={`school-mark-${sub.id}-${sIndex}`}
                                                    type="number" 
                                                    inputMode="decimal"
                                                    enterKeyHint="next"
                                                    autoComplete="off"
                                                    tabIndex={getTabIndex(sub.id)}
                                                    min="0"
                                                    max={sub.full_marks}
                                                    className={`w-full h-10 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-slate-900 focus:border-[#2563EB]'} rounded-lg text-center font-black text-xs outline-none transition-all`}
                                                    value={marksData[std.id]?.[sub.id] || ''}
                                                    onFocus={(e) => e.target.select()}
                                                    onKeyDown={(e) => handleKeyDown(e, sub.id)}
                                                    onChange={(e) => {
                                                        let val = e.target.value;
                                                        if (val !== '') {
                                                            const num = parseFloat(val);
                                                            if (!isNaN(num)) {
                                                                if (num > sub.full_marks) {
                                                                    val = sub.full_marks.toString();
                                                                } else if (num < 0) {
                                                                    val = '0';
                                                                }
                                                            }
                                                        }
                                                        setMarksData(prev => ({
                                                            ...prev,
                                                            [std.id]: {
                                                                ...prev[std.id],
                                                                [sub.id]: val
                                                            }
                                                        }));
                                                    }}
                                                />
                                            )}
                                        </td>
                                        );
                                    })}
                                    <td className="py-4 px-2">
                                        <input 
                                            id={`school-mark-attendance-${sIndex}`}
                                            type="text" 
                                            inputMode="decimal"
                                            enterKeyHint="next"
                                            autoComplete="off"
                                            tabIndex={getTabIndex('attendance')}
                                            placeholder={classAttStatsMap[std.id] || "%"}
                                            title={lang === 'bn' ? 'উপস্থিতির সংখ্যা বা শতকরা লিখুন (লিখলে স্বয়ংক্রিয় হাজিরার চেয়ে বেশি অগ্রাধিকার পাবে)' : 'Enter attendance. Overrides auto app attendance.'}
                                            className={`w-full h-10 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white focus:border-amber-500' : 'bg-amber-50/80 border-amber-100 text-slate-900 focus:border-amber-500'} rounded-lg text-center font-black text-xs outline-none transition-all placeholder:text-slate-400 placeholder:font-normal`}
                                            value={marksData[std.id]?.['attendance'] ?? ''}
                                            onFocus={(e) => e.target.select()}
                                            onKeyDown={(e) => handleKeyDown(e, 'attendance')}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setMarksData(prev => ({
                                                    ...prev,
                                                    [std.id]: {
                                                        ...prev[std.id],
                                                        ['attendance']: val
                                                    }
                                                }));
                                            }}
                                        />
                                    </td>
                                    <td className={`py-4 px-2 text-center font-black ${madrasah?.theme === 'dark' ? 'text-slate-200' : 'text-[#1E3A8A]'} text-xs`}>
                                        {calculateStudentResult(std.id, subjects).total}
                                    </td>
                                    <td className="py-4 px-2 text-center font-black text-[#2563EB] text-xs">
                                        {calculateStudentResult(std.id, subjects).average.toFixed(2)}
                                    </td>
                                    <td className="py-4 px-2 text-center font-black text-emerald-500 text-xs">
                                        {calculateStudentResult(std.id, subjects).gpa}
                                    </td>
                                </tr>
                                );
                            });
                        })()}
                    </tbody>
                </table>
                </div>
            </div>
            {!isReadOnly && (
              <div ref={saveMarksBarRef} className="pt-1 pb-2 mb-6">
                <button onClick={handleSaveMarks} disabled={isSaving} className="w-full h-16 bg-[#2563EB] text-white font-black rounded-full shadow-premium flex items-center justify-center gap-3 text-lg active:scale-95 transition-all">
                    {isSaving ? <Loader2 className="animate-spin" /> : <><Save size={24}/> নম্বর সংরক্ষণ করুন</>}
                </button>
              </div>
            )}
        </div>
      )}

      {activeTab === 'exams' && view === 'report' && (
          <div className="space-y-4">
              {loading ? (
                <div className="flex justify-center py-20"><Loader2 className="animate-spin text-[#2563EB]" size={40} /></div>
              ) : (
                <>
                  <div className="bg-gradient-to-br from-[#1E3A8A] to-[#2563EB] p-4 sm:p-6 rounded-[2rem] sm:rounded-[2.5rem] text-white flex items-center justify-between shadow-premium">
                      <div className="min-w-0">
                          <p className="text-[9px] font-black uppercase opacity-60">সেরা ফলাফল</p>
                          <h3 className="text-lg sm:text-2xl font-black font-noto truncate pt-1">{(rankingData.find((r: any) => r.has_any_mark && r.pass_status) || rankingData.find((r: any) => r.has_any_mark) || rankingData[0])?.student_name || 'N/A'}</h3>
                      </div>
                      <Trophy size={40} className="text-amber-300" />
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-2">
                      {(() => {
                        const parseRoll = (r: any) => {
                          const normalized = String(r ?? '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
                          const n = parseInt(normalized, 10);
                          return Number.isNaN(n) ? Number.MAX_SAFE_INTEGER : n;
                        };
                        const rollSortedRanking = [...rankingData].sort((a: any, b: any) => {
                          const diff = parseRoll(a.roll) - parseRoll(b.roll);
                          if (diff !== 0) return diff;
                          return String(a.roll ?? '').localeCompare(String(b.roll ?? ''), undefined, { numeric: true });
                        });
                        return rollSortedRanking.map((item: any) => (
                          <div key={item.student_id} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-2.5 sm:p-3 rounded-[1.2rem] sm:rounded-[1.5rem] border shadow-sm flex items-center justify-between gap-2`}>
                              <div className="flex items-center gap-2 min-w-0">
                                  <div className={`min-w-[1.5rem] sm:min-w-[1.75rem] h-5 sm:h-6 px-1 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-blue-50 text-[#2563EB]'} rounded-md flex items-center justify-center text-[8px] sm:text-[9px] font-black shrink-0`}>{item.roll || '-'}</div>
                                  <div className="min-w-0">
                                      <h5 className={`font-black ${madrasah?.theme === 'dark' ? 'text-slate-100' : 'text-[#1E3A8A]'} font-noto truncate leading-relaxed mb-0.5 text-[12px] sm:text-[13px] pt-0.5`}>{item.student_name}</h5>
                                      <p className="text-[7px] font-black text-slate-400 uppercase tracking-tighter truncate opacity-80">
                                        Roll: {item.roll} | {item.total_marks} | {(() => {
                                            const avgValue = subjects.length > 0 ? (item.total_marks / subjects.length) : 0;
                                            return avgValue.toFixed(2);
                                        })()}{item.raw_attendance ? ` | Att: ${item.raw_attendance}` : ' | Att: 0%'}
                                      </p>
                                  </div>
                              </div>
                              <div className="flex flex-col items-end gap-1.5 shrink-0">
                                  <div className="flex gap-1.5 mb-0.5">
                                      <button 
                                          onClick={() => {
                                              const preparedMarks = buildPreparedMarksForStudent(item.student_id, selectedExam?.id, selectedExam?.class_id);
                                              if (selectedExam && madrasah) {
                                                const studentObj = students.find(st => st.id === item.student_id);
                                                const resultInfo = calculateStudentResult(item.student_id, subjects);
                                                const singleTargetYearId = (selectedExam as any)?.academic_year_id || activeYear?.id || madrasah?.config_json?.active_academic_year_id || null;
                                                
                                                fetchClassAttendanceStats(selectedExam.class_id, [item.student_id], singleTargetYearId).then(async attStats => {
                                                  setIsDownloading(true);
                                                  setDownloadProgress(0);
                                                  try {
                                                    await generateResultPDF(
                                                        { 
                                                          ...studentObj,
                                                          student_name: item.student_name, 
                                                          roll: item.roll, 
                                                          classes: { class_name: selectedExam.classes?.class_name }, 
                                                          photo_url: studentObj?.photo_url, 
                                                          attendance: (marksData[item.student_id]?.['attendance'] !== undefined && String(marksData[item.student_id]?.['attendance']).trim() !== '')
                                                            ? String(marksData[item.student_id]?.['attendance']).trim()
                                                            : (((madrasah?.config_json as any)?.exam_manual_attendance?.[selectedExam.id]?.[item.student_id] !== undefined && String((madrasah?.config_json as any)?.exam_manual_attendance?.[selectedExam.id]?.[item.student_id]).trim() !== '')
                                                                ? String((madrasah?.config_json as any)?.exam_manual_attendance?.[selectedExam.id]?.[item.student_id]).trim()
                                                                : (attStats[item.student_id] || 'N/A')), 
                                                          merit_position: item.rank || '-', 
                                                          gpa: resultInfo.gpa,
                                                          grade: resultInfo.grade
                                                        },
                                                        (() => {
                                                          const targetClassId = selectedClassId || selectedExam.class_id;
                                                          const resolvedPdfEngine = resolveResultEngine(selectedExam, madrasah, targetClassId);
                                                          return {
                                                            ...selectedExam,
                                                            class_id: targetClassId,
                                                            result_engine: resolvedPdfEngine.effectiveEngine,
                                                            is_befaq: resolvedPdfEngine.isBefaq
                                                          };
                                                        })(),
                                                        preparedMarks,
                                                        madrasah,
                                                        lang,
                                                        (p) => setDownloadProgress(p),
                                                        'classic'
                                                    );
                                                  } catch (pdfErr) {
                                                    console.error('Error generating marksheet:', pdfErr);
                                                    setModalMode('error');
                                                    setSuccessTitle(lang === 'bn' ? 'ডাউনলোড ব্যর্থ' : 'Download Failed');
                                                    setSuccessMessage(lang === 'bn' ? 'মার্কশিট তৈরিতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।' : 'Failed to generate marksheet. Please try again.');
                                                    setShowSuccessModal(true);
                                                  } finally {
                                                    setIsDownloading(false);
                                                    setDownloadProgress(0);
                                                  }
                                                });
                                              }
                                          }}
                                          className={`px-2 py-1 rounded-lg text-[8px] font-black uppercase flex items-center gap-1 transition-all active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'}`}
                                      >
                                          <Printer size={10}/> {lang === 'bn' ? 'মার্কশিট' : 'Marksheet'}
                                      </button>
                                      <div className={`px-2 py-1 rounded-full text-[8px] font-black uppercase border ${item.pass_status ? 'bg-emerald-50 text-emerald-500 border-emerald-100' : 'bg-red-50 text-red-500 border-red-100'}`}>
                                          {item.pass_status ? (lang === 'bn' ? 'পাস' : 'Passed') : (lang === 'bn' ? 'ফেল' : 'Failed')}
                                      </div>
                                  </div>
                                  <div className="flex flex-wrap justify-end gap-1">
                                     <span className={`px-1.5 py-0.5 rounded-md text-[7px] font-black border font-noto ${
                                       madrasah?.theme === 'dark'
                                         ? 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                                         : 'bg-amber-50 text-amber-700 border-amber-100'
                                     }`}>
                                        {lang === 'bn' ? 'মেধাস্থান' : 'Merit'}: {item.rank || '-'}
                                     </span>
                                     {(() => {
                                         const info = calculateStudentResult(item.student_id, subjects);
                                         const displayGpa = item.pass_status ? info.gpa : '0.00';
                                         const displayGrade = item.pass_status ? info.grade : 'F';
                                         return (
                                             <>
                                                <span className={`px-1.5 py-0.5 rounded-md text-[7px] font-black border ${
                                                  item.pass_status
                                                    ? 'bg-blue-50 text-[#2563EB] border-blue-50'
                                                    : (madrasah?.theme === 'dark' ? 'bg-red-500/10 text-red-300 border-red-500/20' : 'bg-red-50 text-red-600 border-red-100')
                                                }`}>{t('gpa', lang)}: {displayGpa}</span>
                                                <span className={`px-1.5 py-0.5 rounded-md text-[7px] font-black border ${
                                                  item.pass_status
                                                    ? 'bg-purple-50 text-purple-600 border-purple-50'
                                                    : (madrasah?.theme === 'dark' ? 'bg-red-500/10 text-red-300 border-red-500/20' : 'bg-red-50 text-red-600 border-red-100')
                                                }`}>{t('grade', lang)}: {displayGrade}</span>
                                             </>
                                         );
                                     })()}
                                  </div>
                              </div>
                          </div>
                        ));
                      })()}
                  </div>
                </>
              )}
          </div>
      )}

      {/* MODALS */}
      {showAdmitCardModal && (
        <div className="fixed inset-0 bg-[#080A12]/60 backdrop-blur-xl z-[999] flex items-center justify-center p-6">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border border-slate-800' : 'bg-white'} w-full max-w-md rounded-[3rem] p-8 space-y-6 animate-in zoom-in-95`}>
             <div className="flex items-center justify-between">
               <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#1E3A8A]'}`}>Select Admit Card Template</h3>
               <button onClick={() => setShowAdmitCardModal(false)} className={`w-9 h-9 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500' : 'bg-slate-50 text-slate-400'} rounded-xl flex items-center justify-center`}><X size={18} /></button>
             </div>
             
             <div className="space-y-3">
                {admitCardTemplates.map(t => (
                    <button 
                        key={t.id}
                        onClick={() => setSelectedAdmitCardTemplate(t.id)}
                        className={`w-full p-4 rounded-2xl border text-left transition-all flex items-center justify-between group ${selectedAdmitCardTemplate === t.id ? (madrasah?.theme === 'dark' ? 'bg-blue-500/10 border-blue-500/30 ring-2 ring-blue-500/20' : 'bg-blue-50 border-blue-200 ring-2 ring-blue-100') : (madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-800 hover:bg-slate-800' : 'bg-slate-50 border-slate-100 hover:bg-slate-100')}`}
                    >
                        <div>
                            <div className={`font-black text-sm ${selectedAdmitCardTemplate === t.id ? 'text-[#2563EB] dark:text-blue-400' : 'text-slate-700 dark:text-slate-300'}`}>{t.name}</div>
                            <div className="text-xs text-slate-400 dark:text-slate-500 mt-1">{t.description}</div>
                        </div>
                        {selectedAdmitCardTemplate === t.id && <CheckCircle2 className="text-[#2563EB] dark:text-blue-400" size={20} />}
                    </button>
                ))}
             </div>

             <button 
               onClick={() => {
                 setDownloadAction(() => (l: 'en' | 'bn') => confirmDownloadAdmitCard(l));
                 setDownloadActionType('admit-card');
                 setShowDownloadLangModal(true);
               }} 
               disabled={isDownloading}
               className="w-full py-5 bg-[#2563EB] text-white font-black rounded-full shadow-premium flex items-center justify-center gap-3 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
             >
               {isDownloading ? <Loader2 className="animate-spin" size={20} /> : <Download size={20}/>} 
               {isDownloading ? (lang === 'bn' ? 'ডাউনলোড হচ্ছে...' : 'Downloading...') : (lang === 'bn' ? 'এডমিট কার্ড ডাউনলোড করুন' : 'Download Admit Cards')}
             </button>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
        {showDeleteConfirm && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[1000] flex items-center justify-center p-4 animate-in fade-in duration-300">
            <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} w-full max-w-sm rounded-[2.5rem] p-8 shadow-2xl border animate-in zoom-in-95 duration-300`}>
              <div className="w-16 h-16 bg-red-50 dark:bg-red-500/10 text-red-500 rounded-2xl flex items-center justify-center mb-6 mx-auto">
                <AlertCircle size={32} />
              </div>
              <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'} text-center mb-2 font-noto`}>আপনি কি নিশ্চিত?</h3>
              <p className="text-slate-500 dark:text-slate-400 text-center text-sm mb-8 leading-relaxed">এই পরীক্ষাটি ডিলিট করলে এর সাথে সম্পর্কিত সকল বিষয় ও নম্বর মুছে যাবে। এটি আর ফিরে পাওয়া যাবে না।</p>
              <div className="flex gap-3">
                <button 
                  onClick={() => { setShowDeleteConfirm(false); setExamToDelete(null); }}
                  className={`flex-1 h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300' : 'bg-slate-50 text-slate-500'} font-black rounded-xl active:scale-95 transition-all`}
                >
                  বাতিল
                </button>
                <button 
                  onClick={() => examToDelete && handleDeleteExam(examToDelete)}
                  disabled={isSaving}
                  className="flex-1 h-12 bg-red-600 text-white font-black rounded-xl shadow-lg shadow-red-200 dark:shadow-none active:scale-95 transition-all flex items-center justify-center gap-2"
                >
                  {isSaving ? <Loader2 className="animate-spin" size={18} /> : 'ডিলিট করুন'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete Subject Confirmation Modal */}
        {showDeleteSubjectConfirm && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[1000] flex items-center justify-center p-4 animate-in fade-in duration-300">
            <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} w-full max-w-sm rounded-[2.5rem] p-8 shadow-2xl border animate-in zoom-in-95 duration-300`}>
              <div className="w-16 h-16 bg-orange-50 dark:bg-orange-500/10 text-orange-500 rounded-2xl flex items-center justify-center mb-6 mx-auto">
                <Trash2 size={32} />
              </div>
              <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'} text-center mb-2 font-noto`}>
                {lang === 'bn' ? 'বিষয়টি ডিলিট করবেন?' : 'Delete Subject?'}
              </h3>
              <p className="text-slate-500 dark:text-slate-400 text-center text-sm mb-8 leading-relaxed">
                {lang === 'bn' ? 'এই বিষয়টি ডিলিট করলে এর সাথে যুক্ত সকল শিক্ষার্থীর নম্বর স্থায়ীভাবে মুছে যাবে।' : 'Deleting this subject will permanently remove all associated marks.'}
              </p>
              <div className="flex gap-3">
                <button 
                  onClick={() => { setShowDeleteSubjectConfirm(false); setSubjectToDelete(null); }}
                  className={`flex-1 h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300' : 'bg-slate-50 text-slate-500'} font-black rounded-xl active:scale-95 transition-all`}
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button 
                  onClick={confirmDeleteSubject}
                  disabled={isSaving}
                  className="flex-1 h-12 bg-red-600 text-white font-black rounded-xl shadow-lg shadow-red-200 dark:shadow-none active:scale-95 transition-all flex items-center justify-center gap-2"
                >
                  {isSaving ? <Loader2 className="animate-spin" size={18} /> : (lang === 'bn' ? 'ডিলিট করুন' : 'Delete')}
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Modals */}
      {showDownloadLangModal && (
          <div className="fixed inset-0 bg-[#080A12]/60 backdrop-blur-xl z-[1100] flex items-center justify-center p-6 animate-in fade-in duration-300">
              <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border border-slate-800 shadow-none' : 'bg-white border-white/20 shadow-2xl'} w-full max-w-md rounded-[3rem] p-8 animate-in zoom-in-95 duration-300 relative overflow-hidden`}>
                  {/* Decorative Background */}
                  <div className={`absolute top-0 right-0 w-32 h-32 ${madrasah?.theme === 'dark' ? 'bg-blue-500/5' : 'bg-blue-50'} rounded-full -mr-16 -mt-16 opacity-50`}></div>
                  <div className={`absolute bottom-0 left-0 w-24 h-24 ${madrasah?.theme === 'dark' ? 'bg-emerald-500/5' : 'bg-emerald-50'} rounded-full -ml-12 -mb-12 opacity-50`}></div>

                  <div className="relative z-10">
                      <div className="w-16 h-16 bg-gradient-to-br from-blue-500 to-blue-600 rounded-[1.8rem] flex items-center justify-center mx-auto mb-4 shadow-lg shadow-blue-200 dark:shadow-none rotate-3">
                          <Download className="text-white" size={28} strokeWidth={2.5} />
                      </div>
                      
                      <div className="text-center mb-6">
                          <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} leading-tight`}>Result Sheet Export</h3>
                          <p className="text-slate-400 dark:text-slate-500 text-xs font-bold uppercase tracking-widest mt-0.5">ডিজাইন টেমপ্লেট ও ভাষা নির্বাচন করুন</p>
                      </div>

                      
                      {downloadActionType === 'result-sheet' && (
                          <div className="mb-6 space-y-2 text-left">
                              <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 block px-1">
                                  {lang === 'bn' ? '১. টেমপ্লেট ডিজাইন (Template Design)' : '1. Select Template Design'}
                              </label>
                              <div className="grid grid-cols-2 gap-2.5">
                                  <button
                                      type="button"
                                      onClick={() => setSelectedResultTemplate('premium')}
                                      className={`p-3 rounded-2xl border text-left transition-all relative ${
                                          selectedResultTemplate === 'premium'
                                              ? 'border-blue-600 bg-blue-50/80 dark:bg-blue-900/30 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20'
                                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                      }`}
                                  >
                                      <span className="absolute -top-2 right-2 px-1.5 py-0.5 bg-amber-500 text-white text-[8px] font-black rounded-md uppercase tracking-wider shadow-sm">NEW</span>
                                      <div className="font-bold text-xs flex items-center gap-1.5">
                                          <Layout size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
                                          {lang === 'bn' ? 'প্রিমিয়াম ডিজাইন' : 'Premium Design'}
                                      </div>
                                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                                          {lang === 'bn' ? 'অফিসিয়াল একাডেমিক' : 'Academic Official'}
                                      </div>
                                  </button>

                                  <button
                                      type="button"
                                      onClick={() => setSelectedResultTemplate('classic')}
                                      className={`p-3 rounded-2xl border text-left transition-all relative ${
                                          selectedResultTemplate === 'classic'
                                              ? 'border-blue-600 bg-blue-50/80 dark:bg-blue-900/30 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20'
                                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                      }`}
                                  >
                                      <div className="font-bold text-xs flex items-center gap-1.5">
                                          <Layout size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
                                          {lang === 'bn' ? 'স্ট্যান্ডার্ড ডিজাইন' : 'Standard Design'}
                                      </div>
                                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                                          {lang === 'bn' ? 'সাধারণ একাডেমিক' : 'Academic Standard'}
                                      </div>
                                  </button>
                              </div>
                              {selectedResultTemplate === 'premium' && (() => {
                                  const availableSections = Array.from(
                                      new Set(
                                          students
                                              .map((st: any) => String(st?.section || '').trim())
                                              .filter(Boolean)
                                      )
                                  );
                                  return (
                                      <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                          <div className="space-y-1">
                                              <label className="text-[10px] font-bold text-slate-600 dark:text-slate-300 block px-0.5">
                                                  {lang === 'bn' ? 'শাখা (ঐচ্ছিক)' : 'Section (Optional)'}
                                              </label>
                                              <input
                                                  type="text"
                                                  value={resultSheetSection}
                                                  onChange={(e) => setResultSheetSection(e.target.value)}
                                                  placeholder={lang === 'bn' ? 'যেমন: ক, বালিকা (ফাঁকা রাখলে অটো)' : 'e.g. A, Girls (auto if blank)'}
                                                  className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                                              />
                                              {availableSections.length > 0 && (
                                                  <div className="flex flex-wrap gap-1 pt-0.5">
                                                      {availableSections.map((sec) => (
                                                          <button
                                                              key={sec}
                                                              type="button"
                                                              onClick={() => setResultSheetSection(sec)}
                                                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border transition-colors ${
                                                                  resultSheetSection.trim() === sec
                                                                      ? 'bg-blue-600 text-white border-blue-600'
                                                                      : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-blue-900/30'
                                                              }`}
                                                          >
                                                              {sec}
                                                          </button>
                                                      ))}
                                                  </div>
                                              )}
                                          </div>
                                          <div className="space-y-1">
                                              <label className="text-[10px] font-bold text-slate-600 dark:text-slate-300 block px-0.5">
                                                  {lang === 'bn' ? 'বিভাগ (ঐচ্ছিক)' : 'Group (Optional)'}
                                              </label>
                                              <input
                                                  type="text"
                                                  value={resultSheetGroup}
                                                  onChange={(e) => setResultSheetGroup(e.target.value)}
                                                  placeholder={lang === 'bn' ? 'যেমন: নূরানী, হিফজ, বিজ্ঞান' : 'e.g. Science, Noorani'}
                                                  className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                                              />
                                          </div>
                                      </div>
                                  );
                              })()}
                          </div>
                      )}

                      {downloadActionType === 'marksheet' && (
                          <div className="mb-5 space-y-2 text-left">
                              <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 block px-1">
                                  {lang === 'bn' ? '১. পেইজ ফরমেট নির্বাচন (Page Format)' : '1. Select Page Format'}
                              </label>
                              <div className="grid grid-cols-2 gap-2.5">
                                  <button
                                      type="button"
                                      onClick={() => setMarksheetLayoutMode('a4_one')}
                                      className={`p-3 rounded-2xl border text-left transition-all relative ${
                                          marksheetLayoutMode === 'a4_one'
                                              ? 'border-blue-600 bg-blue-50/80 dark:bg-blue-900/30 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20 shadow-sm'
                                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                      }`}
                                  >
                                      <div className="font-bold text-xs flex items-center gap-1.5">
                                          <span className="w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0"></span>
                                          {lang === 'bn' ? 'A4 ১টি (১ পেজে ১টি)' : 'A4 - 1 per page'}
                                      </div>
                                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1 font-bold">
                                          {lang === 'bn' ? '১ পেজে ১জন শিক্ষার্থী' : '1 marksheet on 1 page'}
                                      </div>
                                  </button>

                                  <button
                                      type="button"
                                      onClick={() => setMarksheetLayoutMode('a4_two')}
                                      className={`p-3 rounded-2xl border text-left transition-all relative ${
                                          marksheetLayoutMode === 'a4_two'
                                              ? 'border-blue-600 bg-blue-50/80 dark:bg-blue-900/30 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20 shadow-sm'
                                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                      }`}
                                  >
                                      <div className="font-bold text-xs flex items-center gap-1.5">
                                          <span className="w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0"></span>
                                          {lang === 'bn' ? 'A4 ২টি (১ পেজে ২টি)' : 'A4 - 2 per page'}
                                      </div>
                                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1 font-bold">
                                          {lang === 'bn' ? '১ পেজে ২জন শিক্ষার্থী' : '2 marksheets on 1 page'}
                                      </div>
                                  </button>
                              </div>
                          </div>
                      )}

                      <div className="space-y-2.5">
                          <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 block px-1 text-left font-noto">
                              {(downloadActionType === 'result-sheet' || downloadActionType === 'marksheet')
                                  ? (lang === 'bn' ? '২. ভাষা নির্বাচন করুন (Select Language)' : '2. Select Language')
                                  : (lang === 'bn' ? 'ভাষা নির্বাচন করুন (Select Language)' : 'Select Language')
                              }
                          </label>
                          <button 
                              onClick={async () => {
                                  if (downloadAction) {
                                      setShowDownloadLangModal(false);
                                      await downloadAction('bn', selectedResultTemplate, marksheetLayoutMode);
                                  }
                              }}
                              className="w-full group relative overflow-hidden py-4 bg-emerald-500 text-white font-black rounded-2xl shadow-lg shadow-emerald-100 dark:shadow-none active:scale-95 transition-all flex items-center justify-center gap-3"
                          >
                              <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300"></div>
                              <span className="relative z-10 text-base">বাংলা (Bengali)</span>
                          </button>

                          <button 
                              onClick={async () => {
                                  if (downloadAction) {
                                      setShowDownloadLangModal(false);
                                      await downloadAction('en', selectedResultTemplate, marksheetLayoutMode);
                                  }
                              }}
                              className="w-full group relative overflow-hidden py-4 bg-[#2563EB] text-white font-black rounded-2xl shadow-lg shadow-blue-100 dark:shadow-none active:scale-95 transition-all flex items-center justify-center gap-3"
                          >
                              <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300"></div>
                              <span className="relative z-10 text-base">English</span>
                          </button>

                          <button 
                              onClick={() => setShowDownloadLangModal(false)}
                              className="w-full py-3 text-slate-400 dark:text-slate-500 font-black text-xs uppercase tracking-[0.2em] hover:text-slate-600 dark:hover:text-slate-300 transition-colors active:scale-95"
                          >
                              Cancel / বাতিল
                          </button>
                      </div>
                  </div>
              </div>
          </div>
      )}

      {showAddExam && (
        <div className="fixed inset-0 bg-[#080A12]/60 backdrop-blur-xl z-[999] flex items-center justify-center p-6">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border border-slate-800' : 'bg-white'} w-full max-w-sm rounded-[3rem] p-8 space-y-6 animate-in zoom-in-95`}>
             <div className="flex items-center justify-between">
               <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#1E3A8A]'}`}>{editingExam ? 'পরীক্ষা এডিট করুন' : 'নতুন পরীক্ষা যোগ করুন'}</h3>
               <button onClick={() => { setShowAddExam(false); setEditingExam(null); setExamName(''); setClassId(''); setIsPublished(false); }} className={`w-9 h-9 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500' : 'bg-slate-50 text-slate-400'} rounded-xl flex items-center justify-center`}><X size={18} /></button>
             </div>
             <div className="space-y-4">
                <div className="relative"><input type="text" className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-2xl px-12 font-black text-sm outline-none border-2 border-transparent focus:border-[#2563EB]/20 transition-all`} placeholder="পরীক্ষার নাম (যেমন: বার্ষিক পরীক্ষা)" value={examName} onChange={(e) => setExamName(e.target.value)} /><BookOpen className="absolute left-4 top-4 text-slate-300 dark:text-slate-600" size={20}/></div>
                <SmartDatePicker
    label={lang === 'bn' ? 'পরীক্ষার তারিখ' : 'Exam Date'}
    value={examDate}
    onChange={setExamDate}
    lang={lang}
    isDark={madrasah?.theme === 'dark'}
    minDate={activeYear?.start_date}
    maxDate={activeYear?.end_date}
  />
                <div className="relative">
                    <select className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-2xl px-12 font-black text-sm outline-none border-2 border-transparent focus:border-[#2563EB]/20 appearance-none transition-all`} value={classId} onChange={(e) => setClassId(e.target.value)}>
                        <option value="">ক্লাস বেছে নিন</option>
                        {classes.map(c => <option key={c.id} value={c.id}>{c.class_name}</option>)}
                    </select>
                    <LayoutGrid className="absolute left-4 top-4 text-slate-300 dark:text-slate-600" size={20}/>
                </div>
                <div className="flex items-center gap-3 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50">
                  <input 
                    type="checkbox" 
                    id="isPublishedInput" 
                    checked={isPublished} 
                    onChange={(e) => setIsPublished(e.target.checked)} 
                    className="w-5 h-5 rounded-lg border-slate-300 text-[#2563EB] focus:ring-[#2563EB]" 
                  />
                  <label htmlFor="isPublishedInput" className={`text-xs font-bold ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-700'} font-noto cursor-pointer select-none`}>ফলাফল প্রকাশ করুন (Publish Results)</label>
                </div>
                <button onClick={handleAddExam} disabled={isSaving} className="w-full py-5 bg-[#2563EB] text-white font-black rounded-full shadow-premium flex items-center justify-center gap-3 active:scale-95 transition-all">
                  {isSaving ? <Loader2 className="animate-spin" /> : <><Save size={20}/> {editingExam ? 'আপডেট করুন' : 'পরীক্ষা তৈরি করুন'}</>}
                </button>
             </div>
          </div>
        </div>
      )}

      {showAddSubject && (
        <div className="fixed inset-0 bg-[#080A12]/60 backdrop-blur-xl z-[999] flex items-center justify-center p-6">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border border-slate-800' : 'bg-white'} w-full ${resultSystem === 'high_school' ? 'max-w-md' : 'max-w-sm'} rounded-[3rem] p-8 space-y-6 animate-in zoom-in-95`}>
             <div className="flex items-center justify-between">
               <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#1E3A8A]'}`}>{editingSubject ? 'বিষয় এডিট করুন' : 'বিষয় যোগ করুন'}</h3>
               <button onClick={() => { setShowAddSubject(false); setEditingSubject(null); setSubName(''); setCqFullMarks(''); setMcqFullMarks(''); setPracticalFullMarks(''); setCtFullMarks(''); setCqPassMarks(''); setMcqPassMarks(''); setPracticalPassMarks(''); setCtPassMarks(''); setPairWithId(''); setSortOrder('0'); setIsOptional(false); }} className={`w-9 h-9 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500' : 'bg-slate-50 text-slate-400'} rounded-xl flex items-center justify-center`}><X size={18} /></button>
             </div>
             <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
                <div className="relative"><input type="text" className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-2xl px-12 font-black text-sm outline-none border-2 border-transparent focus:border-[#2563EB]/20 transition-all`} placeholder="বিষয়ের নাম (যেমন: কুরআন)" value={subName} onChange={(e) => setSubName(e.target.value)} /><BookOpen size={20} className="absolute left-4 top-4 text-slate-300 dark:text-slate-600" /></div>
                {(resultSystem === 'grading_optional' || resultSystem === 'high_school') && (
                  <div className="flex items-center gap-2 p-3 rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50">
                    <input type="checkbox" id="isOptional" checked={isOptional} onChange={(e) => setIsOptional(e.target.checked)} className="w-5 h-5 rounded-lg border-slate-300 text-[#2563EB] focus:ring-[#2563EB]" />
                    <label htmlFor="isOptional" className={`text-sm font-bold ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-700'}`}>৪র্থ বিষয় / Optional Subject</label>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-4">
                    <div className="relative"><input type="number" className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-2xl px-12 font-black text-sm outline-none border-2 border-transparent focus:border-[#2563EB]/20 transition-all`} placeholder="পূর্ণমান" value={fullMarks} onChange={(e) => {
                      const nextVal = e.target.value;
                      const prevTotal = parseInt(fullMarks, 10);
                      const prevAutoPass = !isNaN(prevTotal) && prevTotal > 0 ? String(getComponentPassMark(prevTotal)) : '';
                      const newTotal = parseInt(nextVal, 10);
                      setFullMarks(nextVal);
                      if (!isNaN(newTotal) && newTotal > 0) {
                        const currPass = parseInt(passMarks, 10);
                        if (passMarks === '' || passMarks === prevAutoPass || (!isNaN(currPass) && currPass > newTotal)) {
                          setPassMarks(String(getComponentPassMark(newTotal)));
                        }
                      }
                    }} /><Star className="absolute left-4 top-4 text-slate-300 dark:text-slate-600" size={20}/></div>
                    <div className="relative"><input type="number" className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-2xl px-12 font-black text-sm outline-none border-2 border-transparent focus:border-[#2563EB]/20 transition-all`} placeholder="পাস" value={passMarks} onChange={(e) => setPassMarks(e.target.value)} /><AlertCircle className="absolute left-4 top-4 text-slate-300 dark:text-slate-600" size={20}/></div>
                </div>
                {resultSystem === 'high_school' && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-slate-400 uppercase px-1">CQ পূর্ণমান</label>
                        <input type="number" min="0" className={`w-full h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-xl px-3 font-black text-xs outline-none border-2 border-transparent focus:border-[#2563EB]/20 transition-all`} placeholder="CQ" value={cqFullMarks} onChange={(e) => handleComponentFullMarkChange('cq', e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-slate-400 uppercase px-1">MCQ পূর্ণমান</label>
                        <input type="number" min="0" className={`w-full h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-xl px-3 font-black text-xs outline-none border-2 border-transparent focus:border-[#2563EB]/20 transition-all`} placeholder="MCQ" value={mcqFullMarks} onChange={(e) => handleComponentFullMarkChange('mcq', e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-slate-400 uppercase px-1">PR পূর্ণমান</label>
                        <input type="number" min="0" className={`w-full h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-xl px-3 font-black text-xs outline-none border-2 border-transparent focus:border-[#2563EB]/20 transition-all`} placeholder="Prac" value={practicalFullMarks} onChange={(e) => handleComponentFullMarkChange('pr', e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-blue-500 uppercase px-1">CT (ঐচ্ছিক)</label>
                        <input type="number" min="0" className={`w-full h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-blue-50/50 text-[#1E293B]'} rounded-xl px-3 font-black text-xs outline-none border-2 border-transparent focus:border-[#2563EB]/20 transition-all`} placeholder="0" value={ctFullMarks} onChange={(e) => handleComponentFullMarkChange('ct', e.target.value)} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="space-y-1">
                        <label className="text-[9.5px] font-black text-rose-500/90 dark:text-rose-400 px-1 leading-tight block">CQ পাস (ঐচ্ছিক)</label>
                        <input type="number" min="0" className={`w-full h-11 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white border-slate-700' : 'bg-rose-50/40 text-[#1E293B] border-rose-100'} rounded-xl px-3 font-black text-xs outline-none border focus:border-rose-400 transition-all`} placeholder="যেমন: 23" value={cqPassMarks} onChange={(e) => setCqPassMarks(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[9.5px] font-black text-rose-500/90 dark:text-rose-400 px-1 leading-tight block">MCQ পাস (ঐচ্ছিক)</label>
                        <input type="number" min="0" className={`w-full h-11 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white border-slate-700' : 'bg-rose-50/40 text-[#1E293B] border-rose-100'} rounded-xl px-3 font-black text-xs outline-none border focus:border-rose-400 transition-all`} placeholder="যেমন: 10" value={mcqPassMarks} onChange={(e) => setMcqPassMarks(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[9.5px] font-black text-rose-500/90 dark:text-rose-400 px-1 leading-tight block">PR পাস (ঐচ্ছিক)</label>
                        <input type="number" min="0" className={`w-full h-11 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white border-slate-700' : 'bg-rose-50/40 text-[#1E293B] border-rose-100'} rounded-xl px-3 font-black text-xs outline-none border focus:border-rose-400 transition-all`} placeholder="যেমন: 8" value={practicalPassMarks} onChange={(e) => setPracticalPassMarks(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[9.5px] font-black text-rose-500/90 dark:text-rose-400 px-1 leading-tight block">CT পাস (ঐচ্ছিক)</label>
                        <input type="number" min="0" className={`w-full h-11 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white border-slate-700' : 'bg-rose-50/40 text-[#1E293B] border-rose-100'} rounded-xl px-3 font-black text-xs outline-none border focus:border-rose-400 transition-all`} placeholder="0" value={ctPassMarks} onChange={(e) => setCtPassMarks(e.target.value)} />
                      </div>
                    </div>
                  </div>
                )}
                {resultSystem === 'high_school' && (
                  <div className="relative">
                    <select 
                      className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-2xl px-12 font-black text-sm outline-none border-2 border-transparent focus:border-[#2563EB]/20 appearance-none transition-all`} 
                      value={pairWithId} 
                      onChange={(e) => setPairWithId(e.target.value)}
                    >
                        <option value="">কারো সাথে যুক্ত নয় (Not Combined)</option>
                        {subjects.filter(s => s.id !== editingSubject?.id).map(s => (
                          <option key={s.id} value={s.id}>{s.subject_name}-এর সাথে যুক্ত করুন</option>
                        ))}
                    </select>
                    <Link className="absolute left-4 top-4 text-slate-300 dark:text-slate-600" size={20}/>
                  </div>
                )}
                <div className="relative">
                    <input 
                      type="number" 
                      className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-2xl px-12 font-black text-sm outline-none border-2 border-transparent focus:border-[#2563EB]/20 transition-all`} 
                      placeholder="সিরিয়াল নম্বর (Sort Order)" 
                      value={sortOrder} 
                      onChange={(e) => setSortOrder(e.target.value)} 
                    />
                    <Hash className="absolute left-4 top-4 text-slate-300 dark:text-slate-600" size={20}/>
                    <p className="text-[10px] text-slate-400 font-bold ml-4 mt-1">বিষয়টি কোন সিরিয়ালে থাকবে তা এখানে লিখুন (যেমন: ১, ২, ৩...)</p>
                </div>
                <button onClick={handleAddSubject} disabled={isSaving} className="w-full py-5 bg-[#2563EB] text-white font-black rounded-full shadow-premium flex items-center justify-center gap-3 active:scale-95 transition-all">
                  {isSaving ? <Loader2 className="animate-spin" /> : 'বিষয় সেভ করুন'}
                </button>
             </div>
          </div>
        </div>
      )}

      <AnimatePresence>
        {showSuccessModal && (
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowSuccessModal(false)}
              className="absolute inset-0 bg-slate-950/40 backdrop-blur-md"
            />
            <motion.div 
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className={`relative w-full max-w-sm rounded-[3rem] shadow-2xl border overflow-hidden ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}
            >
              <div className="p-8 text-center">
                <div className="relative inline-block mb-6">
                  <motion.div 
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: "spring", damping: 12, stiffness: 200, delay: 0.2 }}
                    className={`w-24 h-24 ${modalMode === 'success' ? 'bg-emerald-500 shadow-emerald-500/30' : modalMode === 'error' ? 'bg-rose-500 shadow-rose-500/30' : 'bg-amber-500 shadow-amber-500/30'} rounded-[2rem] flex items-center justify-center shadow-lg relative z-10`}
                  >
                    {modalMode === 'success' ? (
                      <CheckCircle2 size={48} className="text-white" />
                    ) : modalMode === 'error' ? (
                      <AlertCircle size={48} className="text-white" />
                    ) : (
                      <HelpCircle size={48} className="text-white" />
                    )}
                  </motion.div>
                  <motion.div 
                    animate={{ scale: [1, 1.2, 1], opacity: [0.3, 0, 0.3] }}
                    transition={{ duration: 2, repeat: Infinity }}
                    className={`absolute inset-0 ${modalMode === 'success' ? 'bg-emerald-500' : modalMode === 'error' ? 'bg-rose-500' : 'bg-amber-500'} rounded-[2rem] blur-2xl -z-10`}
                  />
                </div>
                
                <h3 className={`text-2xl font-black mb-2 font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'}`}>
                  {successTitle || (modalMode === 'success' ? (lang === 'bn' ? 'সফলভাবে সংরক্ষিত!' : 'Successfully Saved!') : (lang === 'bn' ? 'ত্রুটি!' : 'Error!'))}
                </h3>
                <p className={`text-sm font-bold mb-8 ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                  {successMessage || (lang === 'bn' ? 'পরীক্ষার নম্বরগুলো ডাটাবেসে সফলভাবে আপডেট করা হয়েছে।' : 'The exam marks have been successfully updated in the database.')}
                </p>
                
                {modalMode === 'confirm' ? (
                  <div className="flex gap-3 w-full">
                    <button 
                      onClick={() => setShowSuccessModal(false)}
                      className={`flex-1 py-4 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'} font-black rounded-2xl transition-all`}
                    >
                      {cancelText || (lang === 'bn' ? 'বাতিল' : 'Cancel')}
                    </button>
                    <button 
                      onClick={() => {
                        setShowSuccessModal(false);
                        if (onConfirm) {
                          onConfirm();
                        }
                      }}
                      className="flex-1 py-4 bg-amber-500 hover:bg-amber-600 text-white font-black rounded-2xl shadow-lg shadow-amber-500/20 active:scale-95 transition-all"
                    >
                      {confirmText || (lang === 'bn' ? 'নিশ্চিত' : 'Confirm')}
                    </button>
                  </div>
                ) : (
                  <button 
                    onClick={() => setShowSuccessModal(false)}
                    className={`w-full py-5 ${modalMode === 'success' ? 'bg-emerald-500 shadow-emerald-500/20' : 'bg-rose-500 shadow-rose-500/20'} text-white font-black rounded-2xl shadow-lg active:scale-95 transition-all text-lg`}
                  >
                    {lang === 'bn' ? 'ঠিক আছে' : (modalMode === 'success' ? 'Awesome' : 'Close')}
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      {/* Exam Settings Modal */}
      <ExamSettingsModal
        isOpen={showExamSettingsModal}
        onClose={() => setShowExamSettingsModal(false)}
        madrasah={madrasah}
        lang={lang}
        classes={classes}
        onConfigUpdated={() => {
          if (selectedExam) {
            fetchRanking(selectedExam.id, selectedExam.class_id);
          }
        }}
      />

      {/* High School 4th / Optional Subject Assignment Modal */}
      {showHighSchool4thSubModal && selectedExamFor4thSub && (
        <div className="fixed inset-0 bg-[#080A12]/70 backdrop-blur-md z-[9999] flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-100 text-slate-900'} w-full max-w-2xl rounded-[2.5rem] p-5 sm:p-7 space-y-5 shadow-2xl my-auto animate-in zoom-in-95 max-h-[92vh] flex flex-col border`}>
            
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-2xl flex items-center justify-center shadow-inner">
                  <Sparkles size={24} />
                </div>
                <div>
                  <h3 className={`text-lg sm:text-xl font-black font-noto ${madrasah?.theme === 'dark' ? 'text-indigo-400' : 'text-[#1E3A8A]'}`}>
                    {lang === 'bn' ? 'শিক্ষার্থীদের ৪র্থ / ঐচ্ছিক বিষয় বণ্টন' : 'Assign 4th / Optional Subjects'}
                  </h3>
                  <p className="text-xs font-bold text-slate-400 mt-0.5">
                    {selectedExamFor4thSub.classes?.class_name || selectedExamFor4thSub.exam_name} • {selectedExamFor4thSub.exam_name}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setShowHighSchool4thSubModal(false)}
                className={`w-9 h-9 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 hover:text-white' : 'bg-slate-100 text-slate-500 hover:text-slate-800'} rounded-xl flex items-center justify-center transition-colors`}
              >
                <X size={18} />
              </button>
            </div>

            {/* Note banner */}
            <div className="p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/50 text-xs font-bold text-indigo-900 dark:text-indigo-200 flex items-start gap-2.5 leading-relaxed">
              <AlertCircle size={18} className="text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-black text-indigo-700 dark:text-indigo-300">
                  {lang === 'bn' ? 'উচ্চ বিদ্যালয় ৪র্থ বিষয় নিয়মাবলি: ' : '4th Subject Rule: '}
                </span>
                {lang === 'bn' 
                  ? 'বিজ্ঞান বা অন্যান্য বিভাগে যে শিক্ষার্থী যে বিষয়কে ৪র্থ বিষয় হিসেবে নিয়েছে তা নির্বাচন করুন। ৪র্থ বিষয়ের GPA ২.০০ এর অতিরিক্ত পয়েন্ট মূল ফলাফলে যোগ হবে এবং এই বিষয়ে অকৃতকার্য হলেও সামগ্রিক ফলাফলে ফেল আসবে না।' 
                  : 'Select which subject is taken as 4th subject by each student. GPA points above 2.00 will be added to the overall GPA, and failing this subject does not cause overall result failure.'}
              </div>
            </div>

            {/* Bulk Apply & Search Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/50 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <select 
                  className={`flex-1 h-11 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'} rounded-xl px-3 font-bold text-xs outline-none border focus:border-indigo-500`}
                  value={bulk4thSubSelect}
                  onChange={(e) => setBulk4thSubSelect(e.target.value)}
                >
                  <option value="">{lang === 'bn' ? '-- এক ক্লিকে সবার জন্য নির্বাচন --' : '-- Bulk select subject --'}</option>
                  <option value="__NONE__">{lang === 'bn' ? 'সবার ৪র্থ বিষয় খালি করুন' : 'Clear 4th subject for all'}</option>
                  {subjectsFor4thSub.map(s => (
                    <option key={s.id} value={s.id}>{s.subject_name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (!bulk4thSubSelect) return;
                    const val = bulk4thSubSelect === '__NONE__' ? '' : bulk4thSubSelect;
                    const updated = { ...student4thSubMap };
                    studentsFor4thSub.forEach(st => {
                      updated[st.id] = val;
                    });
                    setStudent4thSubMap(updated);
                  }}
                  disabled={!bulk4thSubSelect}
                  className="px-3.5 h-11 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black text-xs rounded-xl shadow-sm transition-all whitespace-nowrap active:scale-95"
                >
                  {lang === 'bn' ? 'সকলকে দিন' : 'Apply All'}
                </button>
              </div>

              <div className="relative">
                <input 
                  type="text"
                  placeholder={lang === 'bn' ? 'শিক্ষার্থী খুঁজুন (রোল বা নাম)...' : 'Search student...'}
                  value={subFilterText}
                  onChange={(e) => setSubFilterText(e.target.value)}
                  className={`w-full h-11 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'} rounded-xl pl-9 pr-3 font-bold text-xs outline-none border focus:border-indigo-500`}
                />
                <User size={15} className="absolute left-3 top-3 text-slate-400" />
                {subFilterText && (
                  <button onClick={() => setSubFilterText('')} className="absolute right-3 top-3 text-slate-400 hover:text-slate-600">
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            {/* Student List */}
            <div className="overflow-y-auto flex-1 max-h-[46vh] pr-1 space-y-2 no-scrollbar">
              {studentsFor4thSub
                .filter(st => {
                  if (!subFilterText.trim()) return true;
                  const query = subFilterText.toLowerCase();
                  return (
                    st.student_name.toLowerCase().includes(query) ||
                    String(st.roll || '').includes(query)
                  );
                })
                .map((student) => {
                  const currentOptId = student4thSubMap[student.id] || '';
                  const currentSubObj = subjectsFor4thSub.find(s => s.id === currentOptId);

                  return (
                    <div 
                      key={student.id}
                      className={`p-3 sm:p-3.5 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        currentOptId 
                          ? (madrasah?.theme === 'dark' ? 'bg-indigo-950/20 border-indigo-900/60' : 'bg-indigo-50/40 border-indigo-100')
                          : (madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-800' : 'bg-slate-50/70 border-slate-100')
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 rounded-xl bg-blue-100/80 dark:bg-blue-900/40 text-[#2563EB] dark:text-blue-400 font-black text-xs flex items-center justify-center shrink-0">
                          {student.roll || '-'}
                        </span>
                        <div className="min-w-0">
                          <h4 className="font-black text-sm truncate font-noto">
                            {student.student_name}
                          </h4>
                          {currentSubObj && (
                            <span className="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                              <Sparkles size={11} /> ৪র্থ বিষয়: {currentSubObj.subject_name}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="sm:w-60 shrink-0">
                        <select
                          className={`w-full h-10 ${
                            madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'
                          } rounded-xl px-3 font-bold text-xs outline-none border focus:border-indigo-500`}
                          value={currentOptId}
                          onChange={(e) => {
                            const val = e.target.value;
                            setStudent4thSubMap(prev => ({
                              ...prev,
                              [student.id]: val
                            }));
                          }}
                        >
                          <option value="">{lang === 'bn' ? '-- কোনো ৪র্থ বিষয় নেই --' : '-- No 4th Subject --'}</option>
                          {subjectsFor4thSub.map(s => (
                            <option key={s.id} value={s.id}>
                              {s.subject_name} ({lang === 'bn' ? 'পূর্ণমান' : 'Full'}: {s.full_marks})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              {studentsFor4thSub.length === 0 && (
                <div className="text-center py-10 text-slate-400 font-bold text-sm">
                  {lang === 'bn' ? 'কোনো শিক্ষার্থী পাওয়া যায়নি।' : 'No students found.'}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
              <button 
                type="button"
                onClick={() => setShowHighSchool4thSubModal(false)}
                className={`px-5 py-3 rounded-2xl font-black text-xs transition-all ${
                  madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button 
                type="button"
                onClick={handleSave4thSubMap}
                disabled={saving4thSub}
                className="px-7 py-3 bg-[#2563EB] hover:bg-blue-700 text-white rounded-2xl font-black text-xs shadow-premium flex items-center gap-2 active:scale-95 transition-all disabled:opacity-50"
              >
                {saving4thSub ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                {lang === 'bn' ? 'সংরক্ষণ করুন' : 'Save Changes'}
              </button>
            </div>

          </div>
        </div>
      )}

      </AnimatePresence>
    </div>
  );
};

export default SchoolResultEngine;
