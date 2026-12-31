import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Crown,
  Eye,
  EyeOff,
  FileCheck2,
  FileDown,
  FileText,
  FolderOpen,
  ListFilter,
  Loader2,
  Palette,
  Pencil,
  Plus,
  Printer,
  Redo2,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import type { Institution, Language, Profile } from '../types';
import {
  QBBook,
  QBChapter,
  QBQuestion,
  PaperConfig,
  PaperSection,
  PaperQuestion,
  QBSavedPaper,
  QuestionBankService,
  getSupportedBoards,
  getClassesForBoard,
  doesBoardMatch,
  doesClassMatch,
  normalizeBoardId,
  normalizeCategoryType,
  formatQuestionSourceTag,
  toBnNum,
  toArabicNum,
  getNumberingLabel,
} from '../services/questionBankService';
import {
  LAYOUT_DESIGNS,
  EXAM_PATTERNS,
  LayoutDesignId,
  ExamPatternId,
  SubjectType,
  detectSubjectType,
  buildReadyPaperFromBook,
  recalculatePaper,
  findReplacementQuestions,
  groupBookCategories,
  mergeCategoryKey,
  stripSectionNumberPrefix,
  hasArabicOrUrdu,
} from '../services/examPatternEngine';
import OmrSheetModal from '../components/question-bank/OmrSheetModal';
import QuestionUploaderModal from '../components/question-bank/QuestionUploaderModal';

interface QuestionBuilderStudioProps {
  madrasah: Institution | null;
  lang: Language;
  onBack: () => void;
  role?: string;
  profile?: Profile | null;
  onUpgradeClick?: () => void;
}

const BANGLA_PRESS_FONTS = [
  { id: 'Kalpurush', labelBn: 'Kalpurush — সুতনী স্টাইল (ডিফল্ট)', labelEn: 'Kalpurush (Sutonny Press Default)' },
  { id: 'Nikosh', labelBn: 'Nikosh — বোর্ড অফিশিয়াল', labelEn: 'Nikosh (Board Official)' },
  { id: 'SolaimanLipi', labelBn: 'SolaimanLipi — ছাপাখানা', labelEn: 'SolaimanLipi' },
  { id: 'Siyam Rupali', labelBn: 'Siyam Rupali — আধুনিক প্রেস', labelEn: 'Siyam Rupali' },
  { id: 'Tiro Bangla', labelBn: 'Tiro Bangla — সাহিত্য সেরিফ', labelEn: 'Tiro Bangla (Editorial Serif)' },
];

const ARABIC_FONTS = [
  { id: 'Amiri', labelBn: 'Amiri — কুরআনিক (ডিফল্ট)', labelEn: 'Amiri (Quranic)' },
  { id: 'Noto Naskh Arabic', labelBn: 'Noto Naskh Arabic', labelEn: 'Noto Naskh Arabic' },
  { id: 'Scheherazade New', labelBn: 'Scheherazade New', labelEn: 'Scheherazade New' },
];

const MARKS_PRESETS = [100, 50, 30, 20];
const SCHOOL_STYLE_PILLS: Array<{ id: ExamPatternId; labelBn: string; labelEn: string }> = [
  { id: 'school_classic', labelBn: 'স্কুল আদর্শ', labelEn: 'Classic' },
  { id: 'school_board_objective', labelBn: 'বোর্ড/অবজেক্টিভ', labelEn: 'Objective' },
  { id: 'school_short_creative', labelBn: 'সংক্ষিপ্ত/সৃজনশীল', labelEn: 'Creative' },
];
const SUBJECT_TYPE_LABELS: Record<SubjectType, { bn: string; en: string }> = {
  bangla: { bn: 'বাংলা', en: 'Bangla' },
  english: { bn: 'ইংরেজি', en: 'English' },
  math: { bn: 'গণিত', en: 'Math' },
  science_social: { bn: 'বিজ্ঞান/সমাজ/ধর্ম', en: 'Science/Social' },
  kids: { bn: 'প্লে/নার্সারি/কেজি', en: 'Kids' },
  arabic_madrasah: { bn: 'আরবি/মাদরাসা', en: 'Arabic/Madrasah' },
  general: { bn: 'সাধারণ', en: 'General' },
};
const DRAWER_PAGE_SIZE = 25;
const MAX_HISTORY_STEPS = 25;

interface HistorySnapshot {
  sections: PaperSection[];
  config: PaperConfig;
}

interface PickerDrawerState {
  open: boolean;
  mode: 'replace' | 'add';
  sectionId: string;
  questionId?: string;
  categoryLabel: string;
  categoryNorm: string;
}

function getDefaultPaperConfig(madrasah: Institution | null): PaperConfig {
  const allowedRaw = (madrasah?.config_json as any)?.allowed_qb_boards;
  const allowedBoards: string[] = Array.isArray(allowedRaw)
    ? allowedRaw.map((b) => String(b || '').trim()).filter(Boolean)
    : [];
  const isNctbOnly =
    allowedBoards.length > 0 &&
    allowedBoards.every((b) => normalizeBoardId(b) === 'nctb');
  const isSchool =
    isNctbOnly ||
    madrasah?.institution_type === 'school' ||
    madrasah?.institution_type === 'kindergarten' ||
    madrasah?.institution_type === 'choching';
  const now = new Date();
  const examYear = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
  return {
    bismillah_type: isSchool ? 'none' : 'arabic',
    madrasah_name: madrasah?.name || 'আদর্শ বিদ্যাপীঠ / মাদরাসা',
    madrasah_address: madrasah?.address || 'ঢাকা, বাংলাদেশ',
    exam_title: `১ম সাময়িক পরীক্ষা – ${toBnNum(examYear)}`,
    class_name: 'প্রথম শ্রেণি',
    subject_name: 'বাংলা',
    subject_code: '',
    time_duration: '২ ঘণ্টা ৩০ মিনিট',
    target_marks: 100,
    show_student_info_box: false,
    show_instructions: true,
    instructions_text: 'সকল প্রশ্নের উত্তর দেওয়া আবশ্যক।',
    notice_text: '[দ্রষ্টব্য: ডানপাশের সংখ্যা প্রশ্নের পূর্ণমান জ্ঞাপক।]',
    exam_date: '',
    font_size: 14,
    line_height: 1.5,
    question_gap: 6,
    border_style: 'none',
    style_preset: 'custom',
    layout_design: 'standard',
    pattern_id: 'auto',
    bangla_font: 'Kalpurush',
    arabic_font: 'Amiri',
    english_font: 'Times New Roman',
    paper_size: 'A4',
    accent_color: '#0F766E',
    show_logo: Boolean(madrasah?.logo_url),
    question_set: 'none',
    print_bw_mode: false,
    paper_mode: 'mixed',
    show_source_tags: false,
  };
}

type PaperModeId = 'mixed' | 'mcq_only' | 'cq_only';

const PAPER_MODE_OPTIONS: Array<{ id: PaperModeId; labelBn: string; labelEn: string }> = [
  { id: 'mixed', labelBn: 'মিশ্র / পূর্ণাঙ্গ', labelEn: 'Mixed' },
  { id: 'mcq_only', labelBn: 'শুধু MCQ', labelEn: 'MCQ Only' },
  { id: 'cq_only', labelBn: 'শুধু CQ', labelEn: 'CQ Only' },
];

const COGNITIVE_LABELS: Record<string, { bn: string; en: string }> = {
  knowledge: { bn: 'জ্ঞানমূলক', en: 'Knowledge' },
  comprehension: { bn: 'অনুধাবন', en: 'Comprehension' },
  application: { bn: 'প্রয়োগ', en: 'Application' },
  higher_order: { bn: 'উচ্চতর দক্ষতা', en: 'Higher Order' },
};

const DIFFICULTY_LABELS: Record<string, { bn: string; en: string }> = {
  easy: { bn: 'সহজ', en: 'Easy' },
  medium: { bn: 'মধ্যম', en: 'Medium' },
  hard: { bn: 'কঠিন', en: 'Hard' },
};

const SOURCE_TYPE_LABELS: Record<string, { bn: string; en: string }> = {
  textbook: { bn: 'পাঠ্যবই', en: 'Textbook' },
  board: { bn: 'বোর্ড প্রশ্ন', en: 'Board' },
  top_institution: { bn: 'শীর্ষ প্রতিষ্ঠান', en: 'Top School' },
  custom: { bn: 'নিজস্ব প্রশ্ন', en: 'Custom' },
};

const CQ_SUB_LABELS_BN = ['ক', 'খ', 'গ', 'ঘ', 'ঙ'];

function toPaperQuestionPayload(qbQ: QBQuestion, id: string, marks: number): PaperQuestion {
  const resolvedMarks =
    qbQ.question_format === 'cq' && Array.isArray(qbQ.cq_sub_questions) && qbQ.cq_sub_questions.length > 0
      ? qbQ.cq_sub_questions.reduce((sum, sq) => sum + (Number(sq.marks) || 0), 0) || marks
      : marks;
  return {
    id,
    original_id: qbQ.id,
    question_text: qbQ.question_text,
    category_type: qbQ.category_type,
    options: qbQ.options,
    answer_text: qbQ.answer_text,
    marks: resolvedMarks,
    left_items: qbQ.left_items,
    right_items: qbQ.right_items,
    question_format: qbQ.question_format,
    cq_stem: qbQ.cq_stem,
    cq_sub_questions: qbQ.cq_sub_questions,
    cognitive_level: qbQ.cognitive_level,
    mcq_subtype: qbQ.mcq_subtype,
    source_type: qbQ.source_type,
    source_name: qbQ.source_name,
    exam_year: qbQ.exam_year,
    difficulty: qbQ.difficulty,
    image_url: qbQ.image_url,
    institution_id: qbQ.institution_id,
  };
}

const ACCENT_COLOR_PRESETS: Array<{ id: string; labelBn: string; labelEn: string }> = [
  { id: '#111827', labelBn: 'কালো', labelEn: 'Charcoal' },
  { id: '#0F766E', labelBn: 'টিল', labelEn: 'Teal' },
  { id: '#1D4ED8', labelBn: 'নীল', labelEn: 'Blue' },
  { id: '#4338CA', labelBn: 'ইন্ডিগো', labelEn: 'Indigo' },
  { id: '#047857', labelBn: 'সবুজ', labelEn: 'Emerald' },
  { id: '#991B1B', labelBn: 'মেরুন', labelEn: 'Crimson' },
  { id: '#7C3AED', labelBn: 'বেগুনি', labelEn: 'Violet' },
];

type QuestionSetId = 'none' | 'ক' | 'খ' | 'গ' | 'ঘ';

const QUESTION_SET_OPTIONS: Array<{ id: QuestionSetId; labelBn: string; labelEn: string }> = [
  { id: 'none', labelBn: 'নেই', labelEn: 'None' },
  { id: 'ক', labelBn: 'ক', labelEn: 'A' },
  { id: 'খ', labelBn: 'খ', labelEn: 'B' },
  { id: 'গ', labelBn: 'গ', labelEn: 'C' },
  { id: 'ঘ', labelBn: 'ঘ', labelEn: 'D' },
];

function seededHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function splitSectionNumberPrefix(title: string): { prefix: string; rest: string } {
  const m = String(title || '').match(/^([০-৯0-9ক-হA-Za-z]+[.)।:])\s+(.*)$/);
  if (m) return { prefix: m[1], rest: m[2] };
  return { prefix: '', rest: String(title || '') };
}

function formatMcqIndex(idx: number, isEnglish: boolean, isRtl: boolean): string {
  if (isRtl) return `(${toArabicNum(idx + 1)})`;
  if (isEnglish) return `(${['a', 'b', 'c', 'd', 'e', 'f'][idx] || idx + 1})`;
  return `(${['ক', 'খ', 'গ', 'ঘ', 'ঙ', 'চ'][idx] || toBnNum(idx + 1)})`;
}

function escapeHtml(text?: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const QuestionBuilderStudio: React.FC<QuestionBuilderStudioProps> = ({
  madrasah,
  lang,
  onBack,
  role = 'madrasah_admin',
  onUpgradeClick,
}) => {
  const isBn = lang === 'bn';
  const isDark =
    madrasah?.theme === 'dark' ||
    (typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));
  const locNum = useCallback((n: number | string) => (isBn ? toBnNum(n) : String(n)), [isBn]);

  // Shared UI theme tokens (studio chrome only; printable #paperSheet stays pure white)
  const uiSurface = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-[#E5E7EB]';
  const uiCard = isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-gray-50/60 border-[#E5E7EB]';
  const uiInput = isDark
    ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder-slate-400 focus:outline-none focus:border-teal-500'
    : 'bg-white border-gray-300 text-gray-900 focus:outline-none focus:border-[#0F766E]';
  const uiBtnSecondary = isDark
    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
    : 'bg-white border-gray-300 text-gray-800 hover:bg-gray-50';
  const uiLabel = isDark ? 'text-slate-300' : 'text-gray-600';
  const uiHeading = isDark ? 'text-slate-100' : 'text-[#111827]';
  const uiMuted = isDark ? 'text-slate-400' : 'text-[#4B5563]';
  const uiDivider = isDark ? 'border-slate-800' : 'border-gray-200';
  const uiItemDivider = isDark ? 'divide-slate-800' : 'divide-gray-100';

  // Pro / Subscription gating (preserved intact)
  const isSuperAdmin = role === 'super_admin';
  const allowedBoards = useMemo<string[]>(() => {
    const raw = (madrasah?.config_json as any)?.allowed_qb_boards;
    if (!Array.isArray(raw)) return [];
    return raw.map((b) => String(b || '').trim()).filter(Boolean);
  }, [madrasah?.config_json]);
  const allowedBoardsKey = useMemo(() => allowedBoards.join('|'), [allowedBoards]);
  const isNctbOnlyAllowed = useMemo(
    () =>
      allowedBoards.length > 0 &&
      allowedBoards.every((b) => normalizeBoardId(b) === 'nctb'),
    [allowedBoards]
  );

  const hasActiveSubscription = useMemo(() => {
    if (isSuperAdmin) return true;
    if (!madrasah) return false;
    if (madrasah.status === 'active') return true;
    if (madrasah.is_super_admin) return true;
    if (madrasah.status === 'trial' && madrasah.created_at) {
      const created = new Date(madrasah.created_at);
      const expiry = new Date(created.getTime() + 3 * 24 * 60 * 60 * 1000);
      return new Date() <= expiry;
    }
    return false;
  }, [madrasah, isSuperAdmin]);

  const [showProModal, setShowProModal] = useState(false);
  const [proModalReason, setProModalReason] = useState('');

  // Navigation / Panel Tabs
  const [leftTab, setLeftTab] = useState<'book' | 'settings'>('book');
  const [mobileTab, setMobileTab] = useState<'paper' | 'book' | 'settings'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'book' : 'paper'
  );
  const [mobileZoomFit, setMobileZoomFit] = useState<boolean>(true);
  const [viewportWidth, setViewportWidth] = useState<number>(
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );

  // Collapsible UI & Discovery Helpers
  const [bookSearchQuery, setBookSearchQuery] = useState<string>('');
  const [isChapterPickerOpen, setIsChapterPickerOpen] = useState<boolean>(false);
  const [showEmptyChapters, setShowEmptyChapters] = useState<boolean>(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState<boolean>(false);
  const [showFirstVisitHint, setShowFirstVisitHint] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && localStorage.getItem('qb_studio_hint_dismissed') !== '1';
    } catch {
      return true;
    }
  });

  // Library Data
  const [books, setBooks] = useState<QBBook[]>([]);
  const [chapters, setChapters] = useState<QBChapter[]>([]);
  const [bookQuestions, setBookQuestions] = useState<QBQuestion[]>([]);
  const [savedPapers, setSavedPapers] = useState<QBSavedPaper[]>([]);
  const [isLoadingBooks, setIsLoadingBooks] = useState(true);
  const [isLoadingBookContent, setIsLoadingBookContent] = useState(false);

  // Selection Controls
  const [selectedBoardId, setSelectedBoardId] = useState<string>('all');
  const [selectedClass, setSelectedClass] = useState<string>('all');
  const [selectedBookId, setSelectedBookId] = useState<string>('');
  const [selectedChapterIds, setSelectedChapterIds] = useState<string[]>([]); // empty = All Chapters
  const [selectedMarks, setSelectedMarks] = useState<number>(100);
  const [selectedPattern, setSelectedPattern] = useState<ExamPatternId>('auto');
  const [paperMode, setPaperMode] = useState<PaperModeId>('mixed');
  const [shuffleSeed, setShuffleSeed] = useState<number>(1);
  const [bookReloadTick, setBookReloadTick] = useState<number>(0);

  // Live Paper State
  const [currentPaperId, setCurrentPaperId] = useState<string>(() => `paper-${Date.now()}`);
  const [paperConfig, setPaperConfig] = useState<PaperConfig>(() => getDefaultPaperConfig(madrasah));
  const [sections, setSections] = useState<PaperSection[]>([]);
  const [showAnswerKey, setShowAnswerKey] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Undo / Redo History (25-step stack)
  const [historyPast, setHistoryPast] = useState<HistorySnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<HistorySnapshot[]>([]);

  // On-Paper Direct Interaction States
  const [activeTapQuestionId, setActiveTapQuestionId] = useState<string | null>(null);
  const [editingQuestion, setEditingQuestion] = useState<{
    sectionId: string;
    questionId: string;
    text: string;
    options: string[];
    answer: string;
    marks: number;
  } | null>(null);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionDraft, setEditingSectionDraft] = useState<{
    title: string;
    instruction_note: string;
    marks_formula: string;
  } | null>(null);

  // Modals & Drawers
  const [pickerDrawer, setPickerDrawer] = useState<PickerDrawerState>({
    open: false,
    mode: 'replace',
    sectionId: '',
    categoryLabel: '',
    categoryNorm: '',
  });
  const [pickerShowAllCategories, setPickerShowAllCategories] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [filterFormat, setFilterFormat] = useState<string>('all');
  const [filterCognitive, setFilterCognitive] = useState<string>('all');
  const [filterSourceType, setFilterSourceType] = useState<string>('all');
  const [filterSourceName, setFilterSourceName] = useState<string>('all');
  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterDifficulty, setFilterDifficulty] = useState<string>('all');
  const [pickerLimit, setPickerLimit] = useState(DRAWER_PAGE_SIZE);
  const [pickerSelectedIds, setPickerSelectedIds] = useState<Set<string>>(new Set());

  const [showAddSectionMenu, setShowAddSectionMenu] = useState(false);
  const [showSavedModal, setShowSavedModal] = useState(false);
  const [showDesignModal, setShowDesignModal] = useState(false);
  const [showOmrModal, setShowOmrModal] = useState(false);
  const [showUploaderModal, setShowUploaderModal] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Refs for race-condition safety & stable layout_design access
  const fetchSeqRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const layoutDesignRef = useRef<LayoutDesignId>(paperConfig.layout_design || 'standard');
  const skipNextAutoBuildRef = useRef(false);

  useEffect(() => {
    layoutDesignRef.current = paperConfig.layout_design || 'standard';
  }, [paperConfig.layout_design]);

  // Track viewport width for clean mobile paper scaling
  useEffect(() => {
    const handleResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2400);
  }, []);

  // Push snapshot to Undo history before mutating paper
  const pushHistory = useCallback(
    (prevSections: PaperSection[], prevConfig: PaperConfig) => {
      setHistoryPast((prev) => [
        ...prev.slice(-(MAX_HISTORY_STEPS - 1)),
        { sections: prevSections, config: prevConfig },
      ]);
      setHistoryFuture([]);
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const last = past[past.length - 1];
      setHistoryFuture((fut) => [{ sections, config: paperConfig }, ...fut].slice(0, MAX_HISTORY_STEPS));
      setSections(last.sections);
      setPaperConfig(last.config);
      showToast(isBn ? 'পূর্ববর্তী অবস্থায় ফেরা হয়েছে' : 'Undone');
      return past.slice(0, -1);
    });
  }, [sections, paperConfig, showToast, isBn]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((fut) => {
      if (fut.length === 0) return fut;
      const next = fut[0];
      setHistoryPast((past) => [...past.slice(-(MAX_HISTORY_STEPS - 1)), { sections, config: paperConfig }]);
      setSections(next.sections);
      setPaperConfig(next.config);
      showToast(isBn ? 'পুনরায় প্রয়োগ করা হয়েছে' : 'Redone');
      return fut.slice(1);
    });
  }, [sections, paperConfig, showToast, isBn]);

  // Keyboard shortcuts for Undo / Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  // Keep institution header synced if madrasah prop arrives asynchronously
  useEffect(() => {
    if (!madrasah) return;
    setPaperConfig((prev) => ({
      ...prev,
      madrasah_name:
        prev.madrasah_name === 'আদর্শ বিদ্যাপীঠ / মাদরাসা' && madrasah.name
          ? madrasah.name
          : prev.madrasah_name,
      madrasah_address:
        prev.madrasah_address === 'ঢাকা, বাংলাদেশ' && madrasah.address
          ? madrasah.address
          : prev.madrasah_address,
    }));
  }, [madrasah?.name, madrasah?.address]);

  // ------------------------------------------------------------------
  // 1. ZERO-EFFORT FIRST LOAD (Books + Saved Papers; NEVER getAllChapters!)
  // ------------------------------------------------------------------
  useEffect(() => {
    let active = true;
    (async () => {
      setIsLoadingBooks(true);
      try {
        const [allBooks, saved] = await Promise.all([
          QuestionBankService.getBooks('all'),
          QuestionBankService.getSavedPapers(madrasah?.id),
        ]);
        if (!active) return;
        const permittedBooks =
          !isSuperAdmin && allowedBoards.length > 0
            ? allBooks.filter((b) =>
                allowedBoards.some((ab) => doesBoardMatch(b.board, ab))
              )
            : allBooks;

        setBooks(permittedBooks);
        setSavedPapers(saved);

        if (permittedBooks.length > 0) {
          const instType = (madrasah?.institution_type || '').toLowerCase();
          const populated = permittedBooks.filter((b) => (b.total_questions || 0) > 0);
          const pool = populated.length > 0 ? populated : permittedBooks;

          let preferredBoards: string[] = ['noorani_ctg', 'noorani_jatrabari', 'befaq', 'alia', 'nctb'];
          if (!isSuperAdmin && allowedBoards.length > 0) {
            preferredBoards = allowedBoards.map((ab) => normalizeBoardId(ab));
          } else if (instType.includes('qawmi') || instType.includes('kawmi')) {
            preferredBoards = ['befaq', 'kawmi', 'hayatul_ulya'];
          } else if (instType.includes('nurani') || instType.includes('noorani')) {
            preferredBoards = ['noorani_ctg', 'noorani_jatrabari', 'jamjam', 'salsabil_jamjam'];
          } else if (
            instType.includes('school') ||
            instType.includes('kindergarten') ||
            instType.includes('choching') ||
            instType.includes('coaching')
          ) {
            preferredBoards = ['nctb', 'english_medium'];
          } else if (instType.includes('alia')) {
            preferredBoards = ['alia'];
          } else if (instType.includes('hifz') || instType.includes('hafizi')) {
            preferredBoards = ['hafizi', 'befaq', 'noorani_ctg'];
          }

          let defaultBook: QBBook | undefined;
          if (!isSuperAdmin && allowedBoards.length > 0) {
            defaultBook = pool.find((b) =>
              allowedBoards.some((ab) => doesBoardMatch(b.board, ab))
            );
          }
          if (!defaultBook) {
            for (const targetBoard of preferredBoards) {
              defaultBook = pool.find((b) => normalizeBoardId(b.board) === targetBoard);
              if (defaultBook) break;
            }
          }
          if (!defaultBook) defaultBook = pool[0];

          const defaultBoard =
            !isSuperAdmin && allowedBoards.length === 1
              ? normalizeBoardId(allowedBoards[0]) || normalizeBoardId(defaultBook.board)
              : normalizeBoardId(defaultBook.board);
          setSelectedBoardId(defaultBoard || 'all');
          setSelectedClass('all');
          setSelectedBookId(defaultBook.id);
        } else {
          setSelectedBookId('');
        }
      } catch (err) {
        console.error('Failed loading books:', err);
      } finally {
        if (active) setIsLoadingBooks(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [madrasah?.id, madrasah?.institution_type, isSuperAdmin, allowedBoardsKey]);

  // Derived Board / Class / Book lists
  const boardOptions = useMemo(() => {
    const all = getSupportedBoards(lang);
    if (isSuperAdmin || allowedBoards.length === 0) return all;
    const filtered = all.filter((opt) => {
      if (opt.id === 'all') return false;
      return allowedBoards.some(
        (ab) => doesBoardMatch(opt.id, ab) || doesBoardMatch(opt.name, ab) || normalizeBoardId(opt.id) === normalizeBoardId(ab)
      );
    });
    if (filtered.length > 1) {
      return [all.find((o) => o.id === 'all') || { id: 'all', name: lang === 'en' ? 'All Allowed' : 'সব অনুমোদিত' }, ...filtered];
    }
    return filtered.length > 0 ? filtered : all;
  }, [lang, isSuperAdmin, allowedBoards]);

  const classOptions = useMemo(
    () => getClassesForBoard(selectedBoardId, lang),
    [selectedBoardId, lang]
  );

  // Exclude empty placeholder books (0 questions) for board/class matching
  const boardClassBooks = useMemo(() => {
    return books.filter(
      (b) =>
        (b.total_questions || 0) > 0 &&
        (isSuperAdmin || allowedBoards.length === 0 || allowedBoards.some((ab) => doesBoardMatch(b.board, ab))) &&
        doesBoardMatch(b.board, selectedBoardId) &&
        doesClassMatch(b.class_name, selectedClass)
    );
  }, [books, selectedBoardId, selectedClass, isSuperAdmin, allowedBoards]);

  // Instant search across populated books (no extra DB queries while typing)
  const filteredBooks = useMemo(() => {
    const q = bookSearchQuery.trim().toLowerCase();
    if (!q) return boardClassBooks;
    return boardClassBooks.filter(
      (b) =>
        (b.title || '').toLowerCase().includes(q) ||
        (b.class_name || '').toLowerCase().includes(q) ||
        (b.subject_code || '').toLowerCase().includes(q) ||
        (b.board || '').toLowerCase().includes(q)
    );
  }, [boardClassBooks, bookSearchQuery]);

  const currentBook = useMemo(
    () => books.find((b) => b.id === selectedBookId) || boardClassBooks[0] || null,
    [books, boardClassBooks, selectedBookId]
  );

  // Count questions per chapter for the loaded book
  const chapterQuestionCountMap = useMemo(() => {
    const map = new Map<string, number>();
    bookQuestions.forEach((q) => {
      if (q.chapter_id) {
        map.set(q.chapter_id, (map.get(q.chapter_id) || 0) + 1);
      }
    });
    return map;
  }, [bookQuestions]);

  const emptyChaptersCount = useMemo(() => {
    if (isLoadingBookContent || bookQuestions.length === 0) return 0;
    return chapters.filter((ch) => (chapterQuestionCountMap.get(ch.id) || 0) === 0).length;
  }, [chapters, chapterQuestionCountMap, isLoadingBookContent, bookQuestions.length]);

  const visibleChapters = useMemo(() => {
    if (showEmptyChapters || isLoadingBookContent || bookQuestions.length === 0) {
      return chapters;
    }
    return chapters.filter((ch) => (chapterQuestionCountMap.get(ch.id) || 0) > 0);
  }, [chapters, chapterQuestionCountMap, showEmptyChapters, isLoadingBookContent, bookQuestions.length]);

  // When Board or Class changes and current book is no longer in boardClassBooks, auto-select first matching populated book
  useEffect(() => {
    if (isLoadingBooks || boardClassBooks.length === 0) return;
    const stillValid = boardClassBooks.some((b) => b.id === selectedBookId);
    if (!stillValid) {
      setSelectedBookId(boardClassBooks[0].id);
      setSelectedChapterIds([]);
    }
  }, [boardClassBooks, selectedBookId, isLoadingBooks]);

  // ------------------------------------------------------------------
  // 2. LOAD SINGLE BOOK CHAPTERS + QUESTIONS (Cached & Race-Safe)
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!selectedBookId) return;
    const seq = ++fetchSeqRef.current;
    let cancelled = false;

    setIsLoadingBookContent(true);
    setSelectedChapterIds([]);
    setEditingQuestion(null);
    setEditingSectionId(null);

    (async () => {
      try {
        const [chs, qs] = await Promise.all([
          QuestionBankService.getChapters(selectedBookId),
          QuestionBankService.getQuestions({
            bookId: selectedBookId,
            institutionId: isSuperAdmin ? undefined : madrasah?.id,
          }),
        ]);
        if (cancelled || seq !== fetchSeqRef.current) return;
        setChapters(chs);
        setBookQuestions(qs);
      } catch (err) {
        console.error('Failed loading book content:', err);
      } finally {
        if (!cancelled && seq === fetchSeqRef.current) {
          setIsLoadingBookContent(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedBookId, isSuperAdmin, madrasah?.id, bookReloadTick]);

  // ------------------------------------------------------------------
  // 3. AUTO-BUILD COMPLETE READY BANGLADESHI PAPER WHENEVER BOOK / MARKS / PATTERN / MODE / CHAPTERS / SEED CHANGES
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!currentBook || bookQuestions.length === 0) return;
    if (skipNextAutoBuildRef.current) {
      skipNextAutoBuildRef.current = false;
      return;
    }

    const built = buildReadyPaperFromBook(currentBook, bookQuestions, {
      chapterIds: selectedChapterIds,
      targetMarks: selectedMarks,
      patternId: selectedPattern,
      paperMode,
      shuffleSeed,
      currentLayoutDesign: layoutDesignRef.current,
    });

    setSections(built.sections);
    setPaperConfig((prev) => ({
      ...prev,
      ...built.configPatch,
      // Preserve institution name, address, exam title, exam date, and user-chosen layout design & fonts
      madrasah_name: prev.madrasah_name,
      madrasah_address: prev.madrasah_address,
      exam_title: prev.exam_title,
      exam_date: prev.exam_date,
      bismillah_type:
        isNctbOnlyAllowed && prev.layout_design !== 'madrasah_border'
          ? 'none'
          : prev.bismillah_type,
      layout_design:
        paperMode === 'mcq_only'
          ? 'two_col_press'
          : built.configPatch.layout_design || prev.layout_design || 'standard',
      bangla_font: prev.bangla_font || 'Kalpurush',
      arabic_font: prev.arabic_font || 'Amiri',
      paper_size: prev.paper_size || 'A4',
      accent_color: prev.accent_color || '#0F766E',
      show_logo: prev.show_logo ?? Boolean(madrasah?.logo_url),
      question_set: prev.question_set || 'none',
      print_bw_mode: Boolean(prev.print_bw_mode),
      paper_mode: paperMode,
      show_source_tags: Boolean(prev.show_source_tags),
    }));
    setHistoryPast([]);
    setHistoryFuture([]);
  }, [currentBook?.id, bookQuestions, selectedChapterIds, selectedMarks, selectedPattern, paperMode, shuffleSeed, isNctbOnlyAllowed]);

  // Derived Totals & Used Question IDs
  const totalPaperMarks = useMemo(
    () => sections.reduce((sum, s) => sum + (Number(s.total_marks) || 0), 0),
    [sections]
  );
  const totalQuestionsCount = useMemo(
    () => sections.reduce((sum, s) => sum + s.questions.length, 0),
    [sections]
  );
  const usedOriginalIds = useMemo(() => {
    const set = new Set<string>();
    sections.forEach((sec) =>
      sec.questions.forEach((q) => {
        if (q.original_id) set.add(q.original_id);
      })
    );
    return set;
  }, [sections]);

  // Available book categories for "+ নতুন বিভাগ যোগ করুন"
  const availableBookCategories = useMemo(
    () => groupBookCategories(bookQuestions, selectedChapterIds),
    [bookQuestions, selectedChapterIds]
  );

  const remainingCategoriesToAdd = useMemo(() => {
    const usedKeys = new Set(
      sections.map((s) => mergeCategoryKey(s.raw_category_label || s.title))
    );
    return availableBookCategories.filter((g) => !usedKeys.has(g.key));
  }, [availableBookCategories, sections]);

  // ------------------------------------------------------------------
  // 4. DIRECT ON-PAPER MUTATION HANDLERS (ALL AUTO-RECALCULATE + UNDOABLE)
  // ------------------------------------------------------------------
  const applySectionUpdate = useCallback(
    (updater: (prev: PaperSection[]) => PaperSection[], toastText?: string) => {
      setSections((prev) => {
        pushHistory(prev, paperConfig);
        const nextRaw = updater(prev);
        const { sections: recalc, totalMarks } = recalculatePaper(nextRaw);
        setPaperConfig((cfg) => ({ ...cfg, target_marks: totalMarks }));
        return recalc;
      });
      if (toastText) showToast(toastText);
    },
    [paperConfig, pushHistory, showToast]
  );

  // Instant 1-Click Swap ("↻ বদলান")
  const handleInstantSwapQuestion = useCallback(
    (sectionId: string, questionId: string) => {
      const targetSec = sections.find((s) => s.id === sectionId);
      if (!targetSec) return;
      const targetQ = targetSec.questions.find((q) => q.id === questionId);
      if (!targetQ) return;

      const candidates = findReplacementQuestions(
        targetSec,
        targetQ,
        bookQuestions,
        usedOriginalIds,
        selectedChapterIds
      );

      if (candidates.length === 0) {
        showToast(isBn ? 'এই বইয়ে আর নতুন অব্যবহৃত প্রশ্ন পাওয়া যায়নি' : 'No more unused questions available in this book');
        return;
      }

      const replacement = candidates[0];
      applySectionUpdate(
        (prev) =>
          prev.map((sec) => {
            if (sec.id !== sectionId) return sec;
            return {
              ...sec,
              questions: sec.questions.map((q) =>
                q.id === questionId
                  ? toPaperQuestionPayload(
                      replacement,
                      `pq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      q.marks || replacement.default_marks || 1
                    )
                  : q
              ),
            };
          }),
        isBn ? 'প্রশ্ন পরিবর্তন করা হয়েছে' : 'Question replaced'
      );
    },
    [sections, bookQuestions, usedOriginalIds, selectedChapterIds, applySectionUpdate, showToast, isBn]
  );

  // Dynamic NCTB filter dropdown values from loaded bookQuestions
  const availableExamYears = useMemo(() => {
    const yrs = new Set<number>();
    bookQuestions.forEach((q) => {
      if (q.exam_year) yrs.add(Number(q.exam_year));
    });
    return Array.from(yrs).filter((y) => !Number.isNaN(y)).sort((a, b) => b - a);
  }, [bookQuestions]);

  const availableSourceNames = useMemo(() => {
    const names = new Set<string>();
    bookQuestions.forEach((q) => {
      const n = (q.source_name || '').trim();
      if (n) names.add(n);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [bookQuestions]);

  // Open Paginated Question Bank Picker Drawer ("বাছাই" or "+ প্রশ্নব্যাংক থেকে যোগ")
  const openPickerDrawer = useCallback(
    (mode: 'replace' | 'add', section: PaperSection, questionId?: string) => {
      setPickerDrawer({
        open: true,
        mode,
        sectionId: section.id,
        questionId,
        categoryLabel: section.raw_category_label || stripSectionNumberPrefix(section.title),
        categoryNorm: normalizeCategoryType(section.category_type),
      });
      setPickerShowAllCategories(false);
      setPickerSearch('');
      setFilterFormat('all');
      setFilterCognitive('all');
      setFilterSourceType('all');
      setFilterSourceName('all');
      setFilterYear('all');
      setFilterDifficulty('all');
      setPickerLimit(DRAWER_PAGE_SIZE);
      setPickerSelectedIds(new Set());
    },
    []
  );

  // Filtered Drawer Pool (Paginated at 25 items!)
  const pickerFilteredQuestions = useMemo(() => {
    if (!pickerDrawer.open) return [];
    const targetSec = sections.find((s) => s.id === pickerDrawer.sectionId);
    const hasCh = selectedChapterIds.length > 0;
    const chSet = hasCh ? new Set(selectedChapterIds) : null;

    let pool = bookQuestions.filter((q) => !chSet || chSet.has(q.chapter_id));
    if (pool.length === 0) pool = bookQuestions;

    const hasNctbFilters =
      filterFormat !== 'all' ||
      filterCognitive !== 'all' ||
      filterSourceType !== 'all' ||
      filterSourceName !== 'all' ||
      filterYear !== 'all' ||
      filterDifficulty !== 'all';

    if (!pickerShowAllCategories && !hasNctbFilters && targetSec) {
      const targetRawKey = mergeCategoryKey(pickerDrawer.categoryLabel);
      const targetNorm = pickerDrawer.categoryNorm;
      const matched = pool.filter(
        (q) =>
          mergeCategoryKey(q.category_type) === targetRawKey ||
          normalizeCategoryType(q.category_type) === targetNorm
      );
      if (matched.length > 0) pool = matched;
    }

    if (filterFormat !== 'all') {
      pool = pool.filter((q) => {
        const fmt = q.question_format || '';
        const normCat = normalizeCategoryType(q.category_type);
        if (filterFormat === 'mcq') return fmt === 'mcq' || normCat === 'mcq';
        if (filterFormat === 'cq') return fmt === 'cq' || normCat === 'broad';
        if (filterFormat === 'short') return fmt === 'short' || normCat === 'short';
        if (filterFormat === 'written') return fmt === 'written' || normCat === 'essay' || normCat === 'broad';
        return true;
      });
    }
    if (filterCognitive !== 'all') {
      pool = pool.filter((q) => q.cognitive_level === filterCognitive);
    }
    if (filterSourceType !== 'all') {
      pool = pool.filter((q) => q.source_type === filterSourceType);
    }
    if (filterSourceName !== 'all') {
      pool = pool.filter((q) => (q.source_name || '').includes(filterSourceName));
    }
    if (filterYear !== 'all') {
      pool = pool.filter((q) => String(q.exam_year || '') === filterYear);
    }
    if (filterDifficulty !== 'all') {
      pool = pool.filter((q) => q.difficulty === filterDifficulty);
    }

    if (pickerSearch.trim()) {
      const s = pickerSearch.trim().toLowerCase();
      pool = pool.filter(
        (q) =>
          q.question_text?.toLowerCase().includes(s) ||
          q.cq_stem?.toLowerCase().includes(s) ||
          q.source_name?.toLowerCase().includes(s) ||
          q.category_type?.toLowerCase().includes(s) ||
          q.answer_text?.toLowerCase().includes(s)
      );
    }

    // Sort unused questions first
    return [...pool].sort((a, b) => {
      const aUsed = usedOriginalIds.has(a.id) ? 1 : 0;
      const bUsed = usedOriginalIds.has(b.id) ? 1 : 0;
      return aUsed - bUsed;
    });
  }, [
    pickerDrawer,
    sections,
    bookQuestions,
    selectedChapterIds,
    pickerShowAllCategories,
    pickerSearch,
    filterFormat,
    filterCognitive,
    filterSourceType,
    filterSourceName,
    filterYear,
    filterDifficulty,
    usedOriginalIds,
  ]);

  const handlePickerSelectSingle = useCallback(
    (qbQ: QBQuestion) => {
      if (pickerDrawer.mode === 'replace' && pickerDrawer.questionId) {
        applySectionUpdate(
          (prev) =>
            prev.map((sec) => {
              if (sec.id !== pickerDrawer.sectionId) return sec;
              return {
                ...sec,
                questions: sec.questions.map((q) =>
                  q.id === pickerDrawer.questionId
                    ? toPaperQuestionPayload(
                        qbQ,
                        `pq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        q.marks || qbQ.default_marks || 1
                      )
                    : q
                ),
              };
            }),
          isBn ? 'প্রশ্ন প্রতিস্থাপন করা হয়েছে' : 'Question replaced'
        );
        setPickerDrawer((p) => ({ ...p, open: false }));
      } else {
        // 1-click add in Add mode
        applySectionUpdate(
          (prev) =>
            prev.map((sec) => {
              if (sec.id !== pickerDrawer.sectionId) return sec;
              const defaultUnit = sec.questions[0]?.marks || qbQ.default_marks || 1;
              return {
                ...sec,
                questions: [
                  ...sec.questions,
                  toPaperQuestionPayload(
                    qbQ,
                    `pq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    defaultUnit
                  ),
                ],
              };
            }),
          isBn ? 'নতুন প্রশ্ন যোগ করা হয়েছে' : 'Question added'
        );
      }
    },
    [pickerDrawer, applySectionUpdate, isBn]
  );

  const handlePickerAddSelectedBatch = useCallback(() => {
    if (pickerSelectedIds.size === 0) return;
    const toAdd = bookQuestions.filter((q) => pickerSelectedIds.has(q.id));
    if (toAdd.length === 0) return;

    applySectionUpdate(
      (prev) =>
        prev.map((sec) => {
          if (sec.id !== pickerDrawer.sectionId) return sec;
          const defaultUnit = sec.questions[0]?.marks || 1;
          const newItems: PaperQuestion[] = toAdd.map((qbQ, idx) =>
            toPaperQuestionPayload(
              qbQ,
              `pq-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              defaultUnit
            )
          );
          return {
            ...sec,
            questions: [...sec.questions, ...newItems],
          };
        }),
      isBn ? `${toBnNum(toAdd.length)}টি প্রশ্ন যোগ করা হয়েছে` : `Added ${toAdd.length} questions`
    );
    setPickerSelectedIds(new Set());
    setPickerDrawer((p) => ({ ...p, open: false }));
  }, [pickerSelectedIds, bookQuestions, pickerDrawer.sectionId, applySectionUpdate, isBn]);

  // Inline Edit Question
  const startEditQuestion = (sectionId: string, q: PaperQuestion) => {
    setEditingQuestion({
      sectionId,
      questionId: q.id,
      text: q.question_text || '',
      options: q.options ? [...q.options] : [],
      answer: q.answer_text || '',
      marks: Number(q.marks) || 1,
    });
  };

  const saveEditQuestion = () => {
    if (!editingQuestion) return;
    const { sectionId, questionId, text, options, answer, marks } = editingQuestion;
    applySectionUpdate(
      (prev) =>
        prev.map((sec) => {
          if (sec.id !== sectionId) return sec;
          return {
            ...sec,
            questions: sec.questions.map((q) =>
              q.id === questionId
                ? {
                    ...q,
                    question_text: text.trim() || q.question_text,
                    options: options.length > 0 ? options : q.options,
                    answer_text: answer,
                    marks: Math.max(0, Number(marks) || 1),
                  }
                : q
            ),
          };
        }),
      isBn ? 'প্রশ্ন আপডেট করা হয়েছে' : 'Question updated'
    );
    setEditingQuestion(null);
  };

  // Delete Question
  const handleDeleteQuestion = (sectionId: string, questionId: string) => {
    applySectionUpdate(
      (prev) =>
        prev.map((sec) =>
          sec.id === sectionId
            ? { ...sec, questions: sec.questions.filter((q) => q.id !== questionId) }
            : sec
        ),
      isBn ? 'প্রশ্ন মুছে ফেলা হয়েছে' : 'Question removed'
    );
  };

  // Move Question Up / Down
  const handleMoveQuestion = (sectionId: string, qIdx: number, dir: -1 | 1) => {
    applySectionUpdate((prev) =>
      prev.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const target = qIdx + dir;
        if (target < 0 || target >= sec.questions.length) return sec;
        const copy = [...sec.questions];
        [copy[qIdx], copy[target]] = [copy[target], copy[qIdx]];
        return { ...sec, questions: copy };
      })
    );
  };

  // Add Custom Question Directly ("+ নিজে লিখুন")
  const handleAddCustomQuestion = (sectionId: string) => {
    const sec = sections.find((s) => s.id === sectionId);
    if (!sec) return;
    const newId = `pq-custom-${Date.now()}`;
    const isMcq = normalizeCategoryType(sec.category_type) === 'mcq';
    const unitMark = sec.questions[0]?.marks || (isMcq ? 1 : 2);
    const newQ: PaperQuestion = {
      id: newId,
      question_text: isBn ? 'নতুন প্রশ্ন এখানে লিখুন...' : 'Type your question here...',
      category_type: sec.category_type,
      options: isMcq ? ['অপশন ১', 'অপশন ২', 'অপশন ৩', 'অপশন ৪'] : undefined,
      answer_text: '',
      marks: unitMark,
    };

    applySectionUpdate((prev) =>
      prev.map((s) => (s.id === sectionId ? { ...s, questions: [...s.questions, newQ] } : s))
    );
    startEditQuestion(sectionId, newQ);
  };

  // Section-level inline actions
  const startEditSection = (sec: PaperSection) => {
    setEditingSectionId(sec.id);
    setEditingSectionDraft({
      title: stripSectionNumberPrefix(sec.title),
      instruction_note: sec.instruction_note || '',
      marks_formula: sec.marks_formula || '',
    });
  };

  const saveEditSection = (sectionId: string) => {
    if (!editingSectionDraft) return;
    setSections((prev) => {
      pushHistory(prev, paperConfig);
      const updated = prev.map((s) =>
        s.id === sectionId
          ? {
              ...s,
              title: editingSectionDraft.title.trim() || s.title,
              instruction_note: editingSectionDraft.instruction_note.trim() || undefined,
            }
          : s
      );
      const { sections: recalc, totalMarks } = recalculatePaper(updated);
      // Allow manual formula override if user explicitly changed marks_formula
      const withCustomFormula = recalc.map((s) =>
        s.id === sectionId && editingSectionDraft.marks_formula.trim()
          ? { ...s, marks_formula: editingSectionDraft.marks_formula.trim() }
          : s
      );
      setPaperConfig((cfg) => ({ ...cfg, target_marks: totalMarks }));
      return withCustomFormula;
    });
    setEditingSectionId(null);
    setEditingSectionDraft(null);
  };

  const handleToggleSectionDottedLines = (sectionId: string) => {
    applySectionUpdate((prev) =>
      prev.map((s) =>
        s.id === sectionId ? { ...s, dotted_lines: ((s.dotted_lines || 0) + 1) % 3 } : s
      )
    );
  };

  const handleToggleSectionRtl = (sectionId: string) => {
    applySectionUpdate((prev) =>
      prev.map((s) =>
        s.id === sectionId
          ? {
              ...s,
              direction: s.direction === 'rtl' ? 'ltr' : 'rtl',
              numbering_style:
                s.direction === 'rtl' ? 'bangla_letter' : 'arabic_number',
            }
          : s
      )
    );
  };

  const handleMoveSection = (sIdx: number, dir: -1 | 1) => {
    const target = sIdx + dir;
    if (target < 0 || target >= sections.length) return;
    applySectionUpdate((prev) => {
      const copy = [...prev];
      [copy[sIdx], copy[target]] = [copy[target], copy[sIdx]];
      return copy;
    });
  };

  const handleDeleteSection = (sectionId: string) => {
    applySectionUpdate(
      (prev) => prev.filter((s) => s.id !== sectionId),
      isBn ? 'বিভাগ মুছে ফেলা হয়েছে' : 'Section removed'
    );
  };

  // Add New Section from Remaining Book Category or Custom
  const handleAddSectionFromGroup = (groupKey: string | 'custom') => {
    setShowAddSectionMenu(false);
    if (groupKey === 'custom') {
      const newSec: PaperSection = {
        id: `sec-custom-${Date.now()}`,
        category_type: 'short_question',
        raw_category_label: 'সংক্ষিপ্ত প্রশ্নগুলোর উত্তর দাও।',
        title: 'সংক্ষিপ্ত প্রশ্নগুলোর উত্তর দাও।',
        layout: '1_col',
        numbering_style: 'bangla_letter',
        direction: 'ltr',
        dotted_lines: 0,
        marks_formula: '২ × ১ = ২',
        total_marks: 2,
        questions: [
          {
            id: `pq-${Date.now()}-1`,
            question_text: isBn ? 'নতুন প্রশ্ন এখানে লিখুন...' : 'Enter your question here...',
            category_type: 'short_question',
            marks: 2,
          },
        ],
      };
      applySectionUpdate(
        (prev) => [...prev, newSec],
        isBn ? 'নতুন কাস্টম বিভাগ যোগ করা হয়েছে' : 'Custom section added'
      );
      return;
    }

    const group = availableBookCategories.find((g) => g.key === groupKey);
    if (!group) return;

    const unused = group.questions.filter((q) => !usedOriginalIds.has(q.id));
    const pickPool = unused.length > 0 ? unused : group.questions;
    const picked = pickPool.slice(0, Math.min(5, pickPool.length));
    const unitMark =
      group.normalizedType === 'mcq' ||
      group.normalizedType === 'fill_in_the_blanks' ||
      group.normalizedType === 'true_false'
        ? 1
        : group.normalizedType === 'broad_question'
        ? 5
        : 2;

    const newSec: PaperSection = {
      id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      category_type: group.normalizedType,
      raw_category_label: group.displayTitle,
      title: group.displayTitle,
      layout: group.normalizedType === 'word_meaning' && picked.length >= 4 ? '2_col' : '1_col',
      numbering_style: group.isRtl ? 'arabic_number' : 'bangla_letter',
      direction: group.isRtl ? 'rtl' : 'ltr',
      dotted_lines: 0,
      marks_formula: '',
      total_marks: 0,
      questions: picked.map((q, idx) => ({
        id: `pq-${Date.now()}-${idx}`,
        original_id: q.id,
        question_text: q.question_text,
        category_type: q.category_type,
        options: q.options,
        answer_text: q.answer_text,
        marks: unitMark,
        left_items: q.left_items,
        right_items: q.right_items,
      })),
    };

    applySectionUpdate(
      (prev) => [...prev, newSec],
      isBn ? 'নতুন বিভাগ যোগ করা হয়েছে' : 'Section added'
    );
  };

  // ------------------------------------------------------------------
  // 5. PRO-GATED EXPORT / PRINT / SAVE ACTIONS
  // ------------------------------------------------------------------
  const guardProAction = useCallback(
    (reasonBn: string): boolean => {
      if (hasActiveSubscription) return true;
      setProModalReason(reasonBn);
      setShowProModal(true);
      return false;
    },
    [hasActiveSubscription]
  );

  const handlePrintPaper = useCallback(() => {
    if (!guardProAction('প্রশ্নপত্র প্রিন্ট ও PDF ডাউনলোড')) return;
    setEditingQuestion(null);
    setEditingSectionId(null);
    setActiveTapQuestionId(null);
    window.setTimeout(() => {
      window.print();
    }, 60);
  }, [guardProAction]);

  const handleSavePaper = useCallback(async () => {
    if (!guardProAction('প্রশ্নপত্র সংরক্ষণ (Save)')) return;
    setIsSaving(true);
    try {
      const payload: QBSavedPaper = {
        id: currentPaperId,
        madrasa_id: madrasah?.id,
        title: `${paperConfig.class_name} - ${paperConfig.subject_name} (${paperConfig.exam_title})`,
        exam_name: paperConfig.exam_title,
        class_name: paperConfig.class_name,
        subject_name: paperConfig.subject_name,
        total_marks: totalPaperMarks,
        time_duration: paperConfig.time_duration,
        paper_config: { ...paperConfig, target_marks: totalPaperMarks },
        sections_data: sections,
        created_at: new Date().toISOString(),
      };
      const res = await QuestionBankService.savePaper(payload, madrasah?.id);
      if (res.success) {
        setCurrentPaperId(res.id);
        const refreshed = await QuestionBankService.getSavedPapers(madrasah?.id);
        setSavedPapers(refreshed);
        showToast(isBn ? 'প্রশ্নপত্র সফলভাবে সংরক্ষিত হয়েছে' : 'Paper saved successfully');
      }
    } catch (e) {
      showToast(isBn ? 'সংরক্ষণে সমস্যা হয়েছে' : 'Failed to save');
    } finally {
      setIsSaving(false);
    }
  }, [guardProAction, currentPaperId, madrasah?.id, paperConfig, totalPaperMarks, sections, showToast, isBn]);

  const handleLoadSavedPaper = (saved: QBSavedPaper) => {
    skipNextAutoBuildRef.current = true;
    const nextMode = saved.paper_config?.paper_mode || 'mixed';
    setPaperMode(nextMode);
    setCurrentPaperId(saved.id);
    setPaperConfig({
      ...getDefaultPaperConfig(madrasah),
      ...saved.paper_config,
      layout_design: saved.paper_config?.layout_design || 'standard',
      bangla_font: saved.paper_config?.bangla_font || 'Kalpurush',
      accent_color: saved.paper_config?.accent_color || '#0F766E',
      show_logo: saved.paper_config?.show_logo ?? Boolean(madrasah?.logo_url),
      question_set: saved.paper_config?.question_set || 'none',
      print_bw_mode: Boolean(saved.paper_config?.print_bw_mode),
      paper_mode: nextMode,
      show_source_tags: Boolean(saved.paper_config?.show_source_tags),
    });
    setSections(saved.sections_data || []);
    setShowSavedModal(false);
    setMobileTab('paper');
    showToast(isBn ? 'সংরক্ষিত প্রশ্নপত্র লোড করা হয়েছে' : 'Saved paper loaded');
  };

  const handleDeleteSavedPaper = async (paperId: string) => {
    await QuestionBankService.deleteSavedPaper(paperId);
    setSavedPapers((prev) => prev.filter((p) => p.id !== paperId));
    showToast(isBn ? 'সংরক্ষিত প্রশ্নপত্র মুছে ফেলা হয়েছে' : 'Deleted saved paper');
  };

  // Layout Design, Color, Logo & Lossless Deterministic 4-Set Shuffler
  const activeDesign: LayoutDesignId = paperConfig.layout_design || 'standard';
  const activeDesignMeta = useMemo(
    () => LAYOUT_DESIGNS.find((d) => d.id === activeDesign) || LAYOUT_DESIGNS[0],
    [activeDesign]
  );
  const activeSet: QuestionSetId = paperConfig.question_set || 'none';
  const isSetShuffled = activeSet !== 'none';
  const isBwMode = Boolean(paperConfig.print_bw_mode);
  const effectiveAccent = isBwMode ? '#000000' : paperConfig.accent_color || '#0F766E';
  const showLogoOnPaper = Boolean(paperConfig.show_logo && madrasah?.logo_url);

  const displayedSections = useMemo(() => {
    if (activeSet === 'none') return sections;
    return sections.map((sec) => {
      if (sec.questions.length <= 1) return sec;
      const ordered = [...sec.questions].sort((a, b) => {
        const ha = seededHash(`${activeSet}:${sec.id}:${a.id}`);
        const hb = seededHash(`${activeSet}:${sec.id}:${b.id}`);
        return ha - hb;
      });
      return { ...sec, questions: ordered };
    });
  }, [sections, activeSet]);

  const handleSwitchDesign = (design: LayoutDesignId) => {
    setPaperConfig((prev) => ({
      ...prev,
      layout_design: design,
      bismillah_type:
        design === 'madrasah_border' && prev.bismillah_type === 'none'
          ? 'arabic'
          : prev.bismillah_type,
    }));
  };

  const handleSelectQuestionSet = useCallback(
    (nextSet: QuestionSetId) => {
      setPaperConfig((prev) => ({ ...prev, question_set: nextSet }));
      showToast(
        nextSet === 'none'
          ? isBn
            ? 'মূল প্রশ্নের ক্রম ফেরত আনা হয়েছে'
            : 'Restored original order'
          : isBn
          ? `সেট: ${nextSet} — প্রশ্নের ক্রম সাজানো হয়েছে`
          : `Set ${nextSet} ordering applied`
      );
    },
    [isBn, showToast]
  );

  const handleCycleQuestionSet = useCallback(() => {
    const order: QuestionSetId[] = ['none', 'ক', 'খ', 'গ', 'ঘ'];
    const curIdx = order.indexOf(activeSet);
    const nextSet = order[(curIdx + 1) % order.length];
    handleSelectQuestionSet(nextSet);
  }, [activeSet, handleSelectQuestionSet]);

  const handleExportWord = useCallback(() => {
    if (!guardProAction('MS Word (.doc) ফাইল ডাউনলোড')) return;
    const bnFont = paperConfig.bangla_font || 'Kalpurush';
    const arFont = paperConfig.arabic_font || 'Amiri';
    const design = paperConfig.layout_design || 'standard';
    const accent = paperConfig.print_bw_mode ? '#000000' : paperConfig.accent_color || '#0F766E';
    const useColorBanner = design === 'color_banner' && !paperConfig.print_bw_mode;
    const hasLogo = Boolean(paperConfig.show_logo && madrasah?.logo_url);
    const setLabel =
      paperConfig.question_set && paperConfig.question_set !== 'none'
        ? `সেট: ${paperConfig.question_set}`
        : '';

    const sectionsHtml = displayedSections
      .map((sec) => {
        const isRtl = sec.direction === 'rtl';
        const qsHtml = sec.questions
          .map((q, idx) => {
            const numLabel = getNumberingLabel(idx, sec.numbering_style);
            const isEng = /^[A-Za-z0-9\s.,?!:;'""()-]+$/.test(q.question_text || '');
            let optsHtml = '';
            if (q.options && q.options.length > 0) {
              optsHtml = `<div style="margin-top:3px;padding-left:14px;">${q.options
                .map((opt, oi) => `<span style="margin-right:14px;">${formatMcqIndex(oi, isEng, isRtl)} ${escapeHtml(opt)}</span>`)
                .join(' ')}</div>`;
            }
            let matchHtml = '';
            if (q.left_items && q.right_items && q.left_items.length > 0) {
              matchHtml = `<table style="width:100%;border-collapse:collapse;margin-top:6px;" border="1">
                <tr><th style="padding:4px 8px;text-align:left;">বাম অংশ</th><th style="padding:4px 8px;text-align:left;">ডান অংশ</th></tr>
                ${q.left_items
                  .map(
                    (l, li) =>
                      `<tr><td style="padding:4px 8px;">${escapeHtml(l)}</td><td style="padding:4px 8px;">${escapeHtml(q.right_items?.[li] || '')}</td></tr>`
                  )
                  .join('')}
              </table>`;
            }
            const linesHtml =
              sec.dotted_lines > 0
                ? Array.from({ length: sec.dotted_lines })
                    .map(() => `<div style="border-bottom:1px dotted #000;height:20px;"></div>`)
                    .join('')
                : '';
            const ansHtml =
              showAnswerKey && q.answer_text
                ? `<div style="font-size:11px;color:#333;margin-top:2px;">উত্তর: ${escapeHtml(q.answer_text)}</div>`
                : '';

            const srcTag = paperConfig.show_source_tags
              ? formatQuestionSourceTag(q, lang)
              : '';
            const srcTagHtml = srcTag
              ? ` <span style="font-size:10px;color:#444;">${escapeHtml(srcTag)}</span>`
              : '';
            const imgHtml = q.image_url
              ? `<div style="margin:4px 0;"><img src="${escapeHtml(q.image_url)}" style="max-height:140px;object-fit:contain;" /></div>`
              : '';
            const isCq =
              q.question_format === 'cq' &&
              (q.cq_stem || (Array.isArray(q.cq_sub_questions) && q.cq_sub_questions.length > 0));
            let cqHtml = '';
            if (isCq) {
              const stemHtml = q.cq_stem
                ? `<div style="margin-bottom:4px;">${escapeHtml(q.cq_stem)}${srcTagHtml}</div>`
                : '';
              const subRows = (q.cq_sub_questions || [])
                .map((sq, si) => {
                  const lbl = sq.label || CQ_SUB_LABELS_BN[si] || String(si + 1);
                  return `<tr><td style="padding:1px 0 1px 14px;vertical-align:top;">${escapeHtml(lbl)}. ${escapeHtml(sq.text)}</td><td style="width:36px;text-align:right;vertical-align:top;white-space:nowrap;">${toBnNum(sq.marks || 0)}</td></tr>`;
                })
                .join('');
              cqHtml = `${imgHtml}${stemHtml}${subRows ? `<table style="width:100%;border-collapse:collapse;">${subRows}</table>` : ''}`;
            }

            return `<div style="margin-bottom:${paperConfig.question_gap}px;${isRtl ? `direction:rtl;text-align:right;font-family:'${arFont}',serif;` : ''}">
              ${
                isCq
                  ? `<span>${escapeHtml(numLabel)}</span> ${cqHtml}`
                  : `${imgHtml}<span>${escapeHtml(numLabel)} ${escapeHtml(q.question_text)}</span>${srcTagHtml}`
              }
              ${optsHtml}${matchHtml}${linesHtml}${ansHtml}
            </div>`;
          })
          .join('');

        const secTitlePrefixStyle =
          design === 'minimal_clear' && !paperConfig.print_bw_mode ? `color:${accent};` : '';
        const { prefix, rest } = splitSectionNumberPrefix(sec.title);
        const titleHtml = prefix
          ? `<span style="${secTitlePrefixStyle}">${escapeHtml(prefix)}</span> ${escapeHtml(rest)}`
          : escapeHtml(sec.title);

        return `<div style="margin-bottom:12px;">
          ${sec.part_label ? `<div style="text-align:center;font-weight:bold;margin:8px 0 4px;border-bottom:1px solid ${design === 'standard' || design === 'madrasah_border' ? '#000' : accent};color:${design === 'standard' || design === 'madrasah_border' ? '#000' : accent};">${escapeHtml(sec.part_label)}</div>` : ''}
          <table style="width:100%;border-collapse:collapse;margin-bottom:4px;${design === 'minimal_clear' ? `border-left:3px solid ${accent};` : ''}">
            <tr>
              <td style="font-weight:bold;${design === 'minimal_clear' ? 'padding-left:6px;' : ''}${isRtl ? 'text-align:right;' : 'text-align:left;'}">${titleHtml}${sec.instruction_note ? ` <span style="font-weight:normal;font-style:italic;">(${escapeHtml(sec.instruction_note)})</span>` : ''}</td>
              <td style="font-weight:bold;text-align:right;white-space:nowrap;width:90px;">${escapeHtml(sec.marks_formula)}</td>
            </tr>
          </table>
          ${qsHtml}
        </div>`;
      })
      .join('');

    const bismillahHtml =
      paperConfig.bismillah_type === 'arabic'
        ? `<div style="text-align:center;font-family:'${arFont}',serif;font-size:17px;margin-bottom:4px;">بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</div>`
        : paperConfig.bismillah_type === 'bangla'
        ? `<div style="text-align:center;font-size:13px;margin-bottom:4px;">বিসমিল্লাহির রাহমানির রাহীম</div>`
        : '';

    const logoImgHtml = hasLogo
      ? `<img src="${escapeHtml(madrasah?.logo_url || '')}" width="48" height="48" style="width:48px;height:48px;object-fit:contain;${useColorBanner ? 'background:#fff;border-radius:6px;padding:3px;' : ''}" alt="" />`
      : '';

    const frameStart =
      design === 'madrasah_border'
        ? `<div style="border:2px solid #000;padding:3px;"><div style="border:1px solid #000;padding:12px 15px;">`
        : `<div>`;
    const frameEnd = design === 'madrasah_border' ? `</div></div>` : `</div>`;

    let headerHtml = '';
    if (design === 'color_banner') {
      headerHtml = `
        <table style="width:100%;border-collapse:collapse;margin-bottom:6px;${useColorBanner ? `background:${accent};color:#ffffff;` : 'background:#ffffff;color:#000000;border:2px solid #000;'}">
          <tr>
            ${hasLogo ? `<td style="width:62px;padding:10px 0 10px 12px;vertical-align:middle;">${logoImgHtml}</td>` : ''}
            <td style="padding:10px 14px;text-align:center;vertical-align:middle;">
              ${bismillahHtml}
              <div style="font-size:20px;font-weight:bold;">${escapeHtml(paperConfig.madrasah_name)}</div>
              ${paperConfig.madrasah_address ? `<div style="font-size:12px;">${escapeHtml(paperConfig.madrasah_address)}</div>` : ''}
              <div style="font-size:14px;font-weight:bold;margin-top:3px;">${escapeHtml(paperConfig.exam_title)}</div>
            </td>
            ${hasLogo ? `<td style="width:62px;"></td>` : ''}
          </tr>
        </table>
        <table style="width:100%;border-collapse:collapse;border-bottom:2px solid ${accent};margin-bottom:10px;font-size:13px;">
          <tr>
            <td style="padding:4px 0;"><strong>শ্রেণি:</strong> ${escapeHtml(paperConfig.class_name)} &nbsp; <strong>বিষয়:</strong> ${escapeHtml(paperConfig.subject_name)}${paperConfig.subject_code ? ` (${escapeHtml(paperConfig.subject_code)})` : ''}</td>
            <td style="padding:4px 0;text-align:right;">${setLabel ? `<strong>${escapeHtml(setLabel)}</strong> &nbsp; ` : ''}<strong>সময়:</strong> ${escapeHtml(paperConfig.time_duration)} &nbsp; <strong>পূর্ণমান:</strong> ${toBnNum(totalPaperMarks)}</td>
          </tr>
        </table>`;
    } else if (design === 'box_header' || design === 'model_test') {
      headerHtml = `
        <div style="border:1.5px solid ${accent};padding:8px 12px;margin-bottom:10px;">
          <table style="width:100%;border-collapse:collapse;">
            <tr>
              ${hasLogo ? `<td style="width:58px;vertical-align:middle;">${logoImgHtml}</td>` : ''}
              <td style="text-align:center;vertical-align:middle;">
                ${bismillahHtml}
                <div style="font-size:20px;font-weight:bold;color:${accent};">${escapeHtml(paperConfig.madrasah_name)}</div>
                ${paperConfig.madrasah_address ? `<div style="font-size:12px;">${escapeHtml(paperConfig.madrasah_address)}</div>` : ''}
                <div style="font-size:14px;font-weight:bold;margin-top:2px;">${escapeHtml(paperConfig.exam_title)}</div>
              </td>
              <td style="width:82px;text-align:right;vertical-align:middle;">
                ${setLabel ? `<span style="display:inline-block;padding:3px 8px;font-size:12px;font-weight:bold;background:${accent};color:#ffffff;">${escapeHtml(setLabel)}</span>` : ''}
              </td>
            </tr>
          </table>
          <table style="width:100%;border-collapse:collapse;margin-top:6px;background:${paperConfig.print_bw_mode ? '#f3f4f6' : '#f1f5f9'};font-size:12.5px;border-top:1px solid ${accent};">
            <tr>
              <td style="padding:4px 8px;"><strong>সময়:</strong> ${escapeHtml(paperConfig.time_duration)}</td>
              <td style="padding:4px 8px;text-align:center;"><strong>${escapeHtml(paperConfig.class_name)} • ${escapeHtml(paperConfig.subject_name)}</strong>${setLabel ? ` (${escapeHtml(setLabel)})` : ''}</td>
              <td style="padding:4px 8px;text-align:right;"><strong>পূর্ণমান:</strong> ${toBnNum(totalPaperMarks)}</td>
            </tr>
          </table>
        </div>
        ${
          design === 'model_test'
            ? `<div style="border:1px solid ${accent};padding:5px 10px;margin-bottom:10px;font-size:12.5px;">নাম: ............................................ &nbsp;&nbsp; রোল: ............... &nbsp;&nbsp; তারিখ: ...............</div>`
            : ''
        }`;
    } else if (design === 'minimal_clear') {
      headerHtml = `
        <div style="border-top:3px solid ${accent};padding-top:8px;margin-bottom:10px;">
          <table style="width:100%;border-collapse:collapse;border-bottom:1px solid #cbd5e1;padding-bottom:6px;">
            <tr>
              ${hasLogo ? `<td style="width:58px;vertical-align:middle;">${logoImgHtml}</td>` : ''}
              <td style="vertical-align:middle;border-left:4px solid ${accent};padding-left:10px;">
                ${bismillahHtml}
                <div style="font-size:20px;font-weight:bold;color:#000;">${escapeHtml(paperConfig.madrasah_name)}</div>
                ${paperConfig.madrasah_address ? `<div style="font-size:12px;color:#334155;">${escapeHtml(paperConfig.madrasah_address)}</div>` : ''}
              </td>
              <td style="text-align:right;vertical-align:middle;font-size:12.5px;">
                <div style="font-weight:bold;color:${accent};">${escapeHtml(paperConfig.exam_title)}</div>
                <div>${setLabel ? `<strong>${escapeHtml(setLabel)}</strong> • ` : ''}সময়: ${escapeHtml(paperConfig.time_duration)} • পূর্ণমান: ${toBnNum(totalPaperMarks)}</div>
                <div>${escapeHtml(paperConfig.class_name)} | ${escapeHtml(paperConfig.subject_name)}</div>
              </td>
            </tr>
          </table>
        </div>`;
    } else {
      headerHtml = `
        <table style="width:100%;border-collapse:collapse;margin-bottom:4px;">
          <tr>
            ${hasLogo ? `<td style="width:58px;vertical-align:middle;">${logoImgHtml}</td>` : ''}
            <td style="text-align:center;vertical-align:middle;">
              ${bismillahHtml}
              <div style="font-size:20px;font-weight:bold;">${escapeHtml(paperConfig.madrasah_name)}</div>
              ${paperConfig.madrasah_address ? `<div style="font-size:12px;">${escapeHtml(paperConfig.madrasah_address)}</div>` : ''}
              <div style="font-size:15px;font-weight:bold;margin:4px 0 6px;">${escapeHtml(paperConfig.exam_title)}</div>
            </td>
            ${paperConfig.subject_code && design === 'two_col_press' ? `<td style="width:76px;text-align:right;vertical-align:middle;"><div style="border:1.5px solid #000;padding:3px 6px;font-size:11px;text-align:center;"><div>কোড</div><strong>${escapeHtml(paperConfig.subject_code)}</strong></div></td>` : hasLogo ? `<td style="width:58px;"></td>` : ''}
          </tr>
        </table>
        <table style="width:100%;border-collapse:collapse;border-bottom:1.5px solid #000;margin-bottom:10px;font-size:13px;">
          <tr>
            <td style="padding-bottom:4px;"><strong>শ্রেণি:</strong> ${escapeHtml(paperConfig.class_name)} &nbsp; <strong>বিষয়:</strong> ${escapeHtml(paperConfig.subject_name)}${paperConfig.subject_code ? ` (${escapeHtml(paperConfig.subject_code)})` : ''}${setLabel ? ` &nbsp; <strong>[${escapeHtml(setLabel)}]</strong>` : ''}</td>
            <td style="padding-bottom:4px;text-align:right;"><strong>সময়:</strong> ${escapeHtml(paperConfig.time_duration)} &nbsp; <strong>পূর্ণমান:</strong> ${toBnNum(totalPaperMarks)}</td>
          </tr>
        </table>`;
    }

    const htmlDoc = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="bn"><head><meta charset="utf-8"><title>${escapeHtml(paperConfig.subject_name)}</title><style>
      @page { size: ${paperConfig.paper_size === 'Legal' ? '8.5in 14in' : 'A4'}; margin: 12mm; }
      body { font-family: '${bnFont}', 'Kalpurush', 'Nikosh', serif; font-size: ${paperConfig.font_size}px; line-height: ${paperConfig.line_height}; color: #000; }
    </style></head><body>${frameStart}
      ${headerHtml}
      ${sectionsHtml}
    ${frameEnd}</body></html>`;

    const blob = new Blob(['\ufeff', htmlDoc], { type: 'application/msword;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(paperConfig.subject_name || 'exam-paper').replace(/[^\w\u0980-\u09FF-]+/g, '_')}${paperConfig.question_set && paperConfig.question_set !== 'none' ? `_set_${paperConfig.question_set}` : ''}.doc`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(isBn ? 'Word (.doc) ডাউনলোড শুরু হয়েছে' : 'Word file downloaded');
  }, [guardProAction, paperConfig, madrasah?.logo_url, displayedSections, totalPaperMarks, showAnswerKey, showToast, isBn]);

  // Paper Font Stack
  const paperFontFamily = useMemo(() => {
    const primary = paperConfig.bangla_font || 'Kalpurush';
    return `'${primary}', 'Kalpurush', 'Nikosh', 'SolaimanLipi', 'Tiro Bangla', serif`;
  }, [paperConfig.bangla_font]);

  const arabicFontFamily = useMemo(() => {
    const ar = paperConfig.arabic_font || 'Amiri';
    return `'${ar}', 'Amiri', 'Noto Naskh Arabic', serif`;
  }, [paperConfig.arabic_font]);

  // Mobile responsive paper scaling (fits 794px A4 sheet cleanly inside 320px-767px screens when mobileZoomFit is true)
  const isMobile = viewportWidth < 768;
  const paperBasePx = 794;
  const mobileScale = useMemo(() => {
    if (!isMobile || !mobileZoomFit) return 1;
    const available = Math.max(290, viewportWidth - 20);
    return Math.min(1, available / paperBasePx);
  }, [isMobile, mobileZoomFit, viewportWidth]);

  // ------------------------------------------------------------------
  // RENDER HELPERS: SECTIONS & QUESTIONS ON PAPER
  // ------------------------------------------------------------------
  const renderSectionsList = (isTwoColPress: boolean) => {
    const effectiveFontSize = isTwoColPress
      ? Math.max(11, (paperConfig.font_size || 14) - 1)
      : paperConfig.font_size || 14;

    return (
      <div
        className={isTwoColPress ? 'qb-two-col-body' : 'space-y-4'}
        style={{
          fontSize: `${effectiveFontSize}px`,
          lineHeight: paperConfig.line_height || 1.5,
        }}
      >
        {displayedSections.map((sec, sIdx) => {
          const isRtl = sec.direction === 'rtl';
          const isEditingThisSec = editingSectionId === sec.id && editingSectionDraft;
          const isWordMeaningGrid = sec.layout === '2_col' && !isTwoColPress;
          const useThemedAccent =
            !isBwMode &&
            activeDesign !== 'standard' &&
            activeDesign !== 'madrasah_border';
          const { prefix: secPrefix, rest: secRest } = splitSectionNumberPrefix(sec.title);

          return (
            <div
              key={sec.id}
              className="qb-section-block group/sec relative mb-3.5"
              style={{
                direction: isRtl ? 'rtl' : 'ltr',
                fontFamily: isRtl ? arabicFontFamily : paperFontFamily,
              }}
            >
              {/* Optional Board Part Banner (ক-বিভাগ / খ-বিভাগ) */}
              {sec.part_label && (
                <div
                  className="qb-part-banner text-center font-bold my-2 pb-0.5 border-b"
                  style={{
                    borderColor: useThemedAccent ? effectiveAccent : '#000000',
                    color: useThemedAccent ? effectiveAccent : '#000000',
                  }}
                >
                  {sec.part_label}
                </div>
              )}

              {/* Section Header Row */}
              {isEditingThisSec ? (
                <div className="no-print bg-gray-50 border border-gray-300 rounded-md p-2.5 mb-2 space-y-2 text-left" dir="ltr" style={{ fontFamily: "'Hind Siliguri', sans-serif" }}>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <div className="sm:col-span-6">
                      <label className="block text-[11px] font-medium text-gray-600 mb-0.5">
                        {isBn ? 'বিভাগের শিরোনাম' : 'Section Title'}
                      </label>
                      <input
                        type="text"
                        value={editingSectionDraft.title}
                        onChange={(e) =>
                          setEditingSectionDraft((d) => (d ? { ...d, title: e.target.value } : d))
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-300 rounded text-gray-900 focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-medium text-gray-600 mb-0.5">
                        {isBn ? 'নির্দেশনা (যেমন: যেকোনো ৫টির উত্তর দাও)' : 'Instruction Note'}
                      </label>
                      <input
                        type="text"
                        value={editingSectionDraft.instruction_note}
                        onChange={(e) =>
                          setEditingSectionDraft((d) =>
                            d ? { ...d, instruction_note: e.target.value } : d
                          )
                        }
                        placeholder="যেকোনো ৫টি প্রশ্নের উত্তর দাও"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-300 rounded text-gray-900 focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-gray-600 mb-0.5">
                        {isBn ? 'নম্বর' : 'Marks'}
                      </label>
                      <input
                        type="text"
                        value={editingSectionDraft.marks_formula}
                        onChange={(e) =>
                          setEditingSectionDraft((d) =>
                            d ? { ...d, marks_formula: e.target.value } : d
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-300 rounded text-gray-900 focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSectionId(null);
                        setEditingSectionDraft(null);
                      }}
                      className="px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-200 rounded"
                    >
                      {isBn ? 'বাতিল' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      onClick={() => saveEditSection(sec.id)}
                      className="px-3 py-1 text-xs font-medium bg-[#0F766E] text-white rounded hover:bg-[#115E59]"
                    >
                      {isBn ? 'সংরক্ষণ' : 'Save'}
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className="flex items-baseline justify-between gap-2 mb-1.5 relative group/sechead"
                  style={
                    activeDesign === 'minimal_clear'
                      ? {
                          borderLeft: `3px solid ${effectiveAccent}`,
                          paddingLeft: isRtl ? undefined : '8px',
                          borderRight: isRtl ? `3px solid ${effectiveAccent}` : undefined,
                          paddingRight: isRtl ? '8px' : undefined,
                        }
                      : undefined
                  }
                >
                  <div
                    onClick={() => startEditSection(sec)}
                    title={isBn ? 'শিরোনাম এডিট করতে ক্লিক করুন' : 'Click to edit section'}
                    className="font-bold text-black cursor-pointer hover:underline decoration-gray-400 underline-offset-2"
                  >
                    {secPrefix ? (
                      <>
                        <span style={useThemedAccent ? { color: effectiveAccent } : undefined}>
                          {secPrefix}
                        </span>{' '}
                        <span>{secRest}</span>
                      </>
                    ) : (
                      <span>{sec.title}</span>
                    )}
                    {sec.instruction_note && (
                      <span className="font-normal italic text-black/90 mx-1.5">
                        ({sec.instruction_note})
                      </span>
                    )}
                  </div>
                  <div
                    onClick={() => startEditSection(sec)}
                    className="font-bold text-black shrink-0 whitespace-nowrap tabular-nums cursor-pointer"
                    style={
                      activeDesign === 'minimal_clear' && useThemedAccent
                        ? { color: effectiveAccent }
                        : undefined
                    }
                  >
                    {sec.marks_formula}
                  </div>

                  {/* Subtle Section Action Bar (no-print, appears on hover) */}
                  <div
                    dir="ltr"
                    style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
                    className="no-print opacity-0 group-hover/sec:opacity-100 focus-within:opacity-100 transition-opacity absolute -top-7 right-0 z-10 flex items-center gap-0.5 bg-white border border-gray-200 shadow-sm rounded px-1 py-0.5 text-[11px] text-gray-700"
                  >
                    <button
                      type="button"
                      onClick={() => startEditSection(sec)}
                      className="px-1.5 py-0.5 hover:bg-gray-100 rounded flex items-center gap-1 whitespace-nowrap"
                      title={isBn ? 'শিরোনাম ও নির্দেশনা এডিট' : 'Edit Section'}
                    >
                      <Pencil size={11} />
                      <span>{isBn ? 'এডিট' : 'Edit'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleSectionDottedLines(sec.id)}
                      className="px-1.5 py-0.5 hover:bg-gray-100 rounded whitespace-nowrap"
                      title={isBn ? 'লেখার লাইন (০ / ১ / ২)' : 'Writing lines'}
                    >
                      {isBn ? `লাইন: ${toBnNum(sec.dotted_lines || 0)}` : `Lines: ${sec.dotted_lines || 0}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleSectionRtl(sec.id)}
                      className={`px-1.5 py-0.5 rounded whitespace-nowrap ${
                        isRtl ? 'bg-gray-900 text-white' : 'hover:bg-gray-100'
                      }`}
                      title="RTL / LTR"
                    >
                      RTL
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveSection(sIdx, -1)}
                      disabled={sIdx === 0}
                      className="p-0.5 hover:bg-gray-100 rounded disabled:opacity-30"
                      title={isBn ? 'উপরে নিন' : 'Move up'}
                    >
                      <ChevronUp size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveSection(sIdx, 1)}
                      disabled={sIdx === sections.length - 1}
                      className="p-0.5 hover:bg-gray-100 rounded disabled:opacity-30"
                      title={isBn ? 'নিচে নিন' : 'Move down'}
                    >
                      <ChevronDown size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSection(sec.id)}
                      className="p-0.5 text-red-600 hover:bg-red-50 rounded"
                      title={isBn ? 'বিভাগ মুছুন' : 'Delete section'}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              )}

              {/* Questions Inside Section */}
              <div
                className={isWordMeaningGrid ? 'grid grid-cols-2 gap-x-6' : 'space-y-0'}
                style={{
                  rowGap: isWordMeaningGrid ? `${paperConfig.question_gap}px` : undefined,
                }}
              >
                {sec.questions.map((q, qIdx) => {
                  const isEditingThisQ =
                    editingQuestion?.sectionId === sec.id && editingQuestion?.questionId === q.id;
                  const isTapped = activeTapQuestionId === q.id;
                  const numLabel = getNumberingLabel(qIdx, sec.numbering_style);
                  const qIsRtl = isRtl || hasArabicOrUrdu(q.question_text);
                  const qIsEng = /^[A-Za-z0-9\s.,?!:;'""()-]+$/.test(q.question_text || '');

                  return (
                    <div
                      key={q.id}
                      onClick={() => {
                        if (isMobile) {
                          setActiveTapQuestionId((prev) => (prev === q.id ? null : q.id));
                        }
                      }}
                      className={`qb-question-item group/q relative rounded transition-colors ${
                        isTapped ? 'bg-teal-50/40' : 'hover:bg-gray-50/80'
                      }`}
                      style={{
                        marginBottom: isWordMeaningGrid ? 0 : `${paperConfig.question_gap}px`,
                        paddingLeft: isRtl ? '0px' : '12px',
                        paddingRight: isRtl ? '12px' : '0px',
                        direction: qIsRtl ? 'rtl' : 'ltr',
                        fontFamily: qIsRtl ? arabicFontFamily : paperFontFamily,
                      }}
                    >
                      {isEditingThisQ ? (
                        <div
                          dir="ltr"
                          style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
                          className="no-print bg-white border border-[#0F766E] rounded-md p-2.5 my-1 space-y-2 shadow-sm text-left"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <textarea
                            rows={2}
                            value={editingQuestion.text}
                            onChange={(e) =>
                              setEditingQuestion((eq) => (eq ? { ...eq, text: e.target.value } : eq))
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-300 rounded text-gray-900 focus:outline-none focus:border-[#0F766E]"
                          />
                          {editingQuestion.options.length > 0 && (
                            <div className="grid grid-cols-2 gap-1.5">
                              {editingQuestion.options.map((opt, oi) => (
                                <input
                                  key={oi}
                                  type="text"
                                  value={opt}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setEditingQuestion((eq) => {
                                      if (!eq) return eq;
                                      const nextOpts = [...eq.options];
                                      nextOpts[oi] = val;
                                      return { ...eq, options: nextOpts };
                                    });
                                  }}
                                  placeholder={`অপশন ${toBnNum(oi + 1)}`}
                                  className="px-2 py-1 text-xs bg-white border border-gray-300 rounded text-gray-900"
                                />
                              ))}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <label className="text-[11px] text-gray-600">
                                {isBn ? 'নম্বর:' : 'Marks:'}
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={50}
                                value={editingQuestion.marks}
                                onChange={(e) =>
                                  setEditingQuestion((eq) =>
                                    eq ? { ...eq, marks: Number(e.target.value) } : eq
                                  )
                                }
                                className="w-16 px-2 py-1 text-xs border border-gray-300 rounded text-gray-900"
                              />
                              <input
                                type="text"
                                value={editingQuestion.answer}
                                onChange={(e) =>
                                  setEditingQuestion((eq) =>
                                    eq ? { ...eq, answer: e.target.value } : eq
                                  )
                                }
                                placeholder={isBn ? 'সঠিক উত্তর (ঐচ্ছিক)' : 'Answer (optional)'}
                                className="w-40 px-2 py-1 text-xs border border-gray-300 rounded text-gray-900"
                              />
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingQuestion(null)}
                                className="px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-100 rounded"
                              >
                                {isBn ? 'বাতিল' : 'Cancel'}
                              </button>
                              <button
                                type="button"
                                onClick={saveEditQuestion}
                                className="px-3 py-1 text-xs font-medium bg-[#0F766E] text-white rounded hover:bg-[#115E59]"
                              >
                                {isBn ? 'সেভ' : 'Save'}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start gap-1.5 text-black paper-body">
                            {numLabel && (
                              <span className="shrink-0 font-normal">{numLabel}</span>
                            )}
                            <div className="flex-1 min-w-0">
                              {q.image_url && (
                                <img
                                  src={q.image_url}
                                  alt=""
                                  crossOrigin="anonymous"
                                  className="max-h-40 object-contain my-1.5 block"
                                />
                              )}

                              {q.question_format === 'cq' &&
                              (q.cq_stem || (Array.isArray(q.cq_sub_questions) && q.cq_sub_questions.length > 0)) ? (
                                <div className="space-y-1">
                                  {(q.cq_stem || q.question_text) && (
                                    <div className="whitespace-pre-wrap break-words">
                                      {q.cq_stem || q.question_text}
                                      {paperConfig.show_source_tags && formatQuestionSourceTag(q, lang) && (
                                        <span className="ml-1.5 text-[0.78em] text-gray-600 font-normal whitespace-nowrap">
                                          {formatQuestionSourceTag(q, lang)}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  {Array.isArray(q.cq_sub_questions) && q.cq_sub_questions.length > 0 && (
                                    <div className="pl-3 space-y-0.5 text-[0.95em]">
                                      {q.cq_sub_questions.map((sq, si) => (
                                        <div key={si} className="flex items-start justify-between gap-3">
                                          <div className="flex-1 min-w-0 whitespace-pre-wrap break-words">
                                            <span className="font-medium mr-1">
                                              {sq.label || CQ_SUB_LABELS_BN[si] || si + 1}.
                                            </span>
                                            <span>{sq.text}</span>
                                          </div>
                                          <span className="shrink-0 text-right tabular-nums text-[0.92em]">
                                            {toBnNum(sq.marks || 0)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div className="whitespace-pre-wrap break-words">
                                  {q.question_text}
                                  {paperConfig.show_source_tags && formatQuestionSourceTag(q, lang) && (
                                    <span className="ml-1.5 text-[0.78em] text-gray-600 font-normal whitespace-nowrap">
                                      {formatQuestionSourceTag(q, lang)}
                                    </span>
                                  )}
                                </div>
                              )}

                              {/* MCQ Options */}
                              {q.options && q.options.length > 0 && (
                                <div
                                  className={`mt-1 grid ${
                                    isTwoColPress ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'
                                  } gap-x-3 gap-y-0.5 text-[0.95em]`}
                                >
                                  {q.options.map((opt, oi) => (
                                    <div key={oi} className="break-words">
                                      <span>{formatMcqIndex(oi, qIsEng, qIsRtl)} </span>
                                      <span>{opt}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Matching Table (Pure B&W) */}
                              {q.left_items && q.right_items && q.left_items.length > 0 && (
                                <table className="w-full border-collapse border border-black mt-1.5 text-[0.92em]">
                                  <thead>
                                    <tr>
                                      <th className="border border-black px-2 py-1 text-left font-bold">
                                        {isBn ? 'বাম অংশ' : 'Column A'}
                                      </th>
                                      <th className="border border-black px-2 py-1 text-left font-bold">
                                        {isBn ? 'ডান অংশ' : 'Column B'}
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {q.left_items.map((leftItem, li) => (
                                      <tr key={li}>
                                        <td className="border border-black px-2 py-1 align-top">
                                          {leftItem}
                                        </td>
                                        <td className="border border-black px-2 py-1 align-top">
                                          {q.right_items?.[li] || ''}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}

                              {/* Dotted Writing Lines (Play / Nursery / Worksheet) */}
                              {sec.dotted_lines > 0 && (
                                <div className="mt-1 space-y-1">
                                  {Array.from({ length: sec.dotted_lines }).map((_, li) => (
                                    <div
                                      key={li}
                                      className="border-b border-dotted border-black h-6 w-full"
                                    />
                                  ))}
                                </div>
                              )}

                              {/* Optional Subtle Answer Key */}
                              {showAnswerKey && q.answer_text && (
                                <div className="mt-1 text-[0.85em] text-gray-700 border-t border-dashed border-gray-300 pt-0.5">
                                  <span className="font-bold">
                                    {isBn ? 'উত্তর: ' : 'Ans: '}
                                  </span>
                                  <span>{q.answer_text}</span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Desktop Hover Floating Per-Question Control Bar (no-print) */}
                          <div
                            dir="ltr"
                            style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
                            onClick={(e) => e.stopPropagation()}
                            className="no-print hidden md:flex opacity-0 pointer-events-none group-hover/q:opacity-100 group-hover/q:pointer-events-auto transition-opacity absolute -top-7 right-0 z-20 items-center gap-0.5 bg-white border border-gray-200 shadow-sm rounded px-1 py-0.5 text-[11px] text-gray-700"
                          >
                            <button
                              type="button"
                              onClick={() => handleInstantSwapQuestion(sec.id, q.id)}
                              className="px-1.5 py-0.5 hover:bg-teal-50 hover:text-[#0F766E] rounded flex items-center gap-1 whitespace-nowrap font-medium"
                              title={isBn ? '১-ক্লিকে নতুন প্রশ্ন বসান' : 'Instant swap'}
                            >
                              <RefreshCw size={11} />
                              <span>{isBn ? 'বদলান' : 'Swap'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openPickerDrawer('replace', sec, q.id)}
                              className="px-1.5 py-0.5 hover:bg-gray-100 rounded flex items-center gap-1 whitespace-nowrap"
                              title={isBn ? 'প্রশ্নব্যাংক থেকে বেছে নিন' : 'Pick from bank'}
                            >
                              <ListFilter size={11} />
                              <span>{isBn ? 'বাছাই' : 'Pick'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditQuestion(sec.id, q)}
                              className="px-1.5 py-0.5 hover:bg-gray-100 rounded flex items-center gap-1 whitespace-nowrap"
                              title={isBn ? 'এডিট করুন' : 'Edit'}
                            >
                              <Pencil size={11} />
                              <span>{isBn ? 'এডিট' : 'Edit'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveQuestion(sec.id, qIdx, -1)}
                              disabled={qIdx === 0 || isSetShuffled}
                              className="p-0.5 hover:bg-gray-100 rounded disabled:opacity-30"
                              title={
                                isSetShuffled
                                  ? isBn
                                    ? 'ক্রম বদলাতে সেট: নেই নির্বাচন করুন'
                                    : 'Set order to None to reorder manually'
                                  : isBn
                                  ? 'উপরে'
                                  : 'Up'
                              }
                            >
                              <ChevronUp size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveQuestion(sec.id, qIdx, 1)}
                              disabled={qIdx === sec.questions.length - 1 || isSetShuffled}
                              className="p-0.5 hover:bg-gray-100 rounded disabled:opacity-30"
                              title={
                                isSetShuffled
                                  ? isBn
                                    ? 'ক্রম বদলাতে সেট: নেই নির্বাচন করুন'
                                    : 'Set order to None to reorder manually'
                                  : isBn
                                  ? 'নিচে'
                                  : 'Down'
                              }
                            >
                              <ChevronDown size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteQuestion(sec.id, q.id)}
                              className="p-0.5 text-red-600 hover:bg-red-50 rounded"
                              title={isBn ? 'মুছুন' : 'Delete'}
                            >
                              <X size={12} />
                            </button>
                          </div>

                          {/* Mobile Inline Touch-Friendly Action Strip (no-print, appears below tapped question) */}
                          {isMobile && isTapped && (
                            <div
                              dir="ltr"
                              style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
                              onClick={(e) => e.stopPropagation()}
                              className="no-print md:hidden mt-2 mb-1 p-1.5 bg-teal-50/70 border border-teal-200 rounded-lg flex flex-wrap items-center gap-1.5 text-xs text-gray-800"
                            >
                              <button
                                type="button"
                                onClick={() => handleInstantSwapQuestion(sec.id, q.id)}
                                className="flex-1 min-w-[78px] min-h-[38px] px-2.5 py-1.5 bg-white border border-teal-200 text-[#0F766E] font-semibold rounded-md flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                              >
                                <RefreshCw size={14} />
                                <span>{isBn ? 'বদলান' : 'Swap'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openPickerDrawer('replace', sec, q.id)}
                                className="flex-1 min-w-[74px] min-h-[38px] px-2.5 py-1.5 bg-white border border-gray-300 font-medium rounded-md flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                              >
                                <ListFilter size={14} />
                                <span>{isBn ? 'বাছাই' : 'Pick'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditQuestion(sec.id, q)}
                                className="flex-1 min-w-[74px] min-h-[38px] px-2.5 py-1.5 bg-white border border-gray-300 font-medium rounded-md flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                              >
                                <Pencil size={14} />
                                <span>{isBn ? 'এডিট' : 'Edit'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteQuestion(sec.id, q.id)}
                                className="flex-1 min-w-[74px] min-h-[38px] px-2.5 py-1.5 bg-white border border-red-200 text-red-600 font-medium rounded-md flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                              >
                                <Trash2 size={14} />
                                <span>{isBn ? 'মুছুন' : 'Delete'}</span>
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Subtle Per-Section Add Controls (no-print) */}
              <div
                dir="ltr"
                style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
                className="no-print mt-1.5 flex items-center gap-2 opacity-80 sm:opacity-0 sm:group-hover/sec:opacity-100 focus-within:opacity-100 transition-opacity"
              >
                <button
                  type="button"
                  onClick={() => openPickerDrawer('add', sec)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#0F766E] bg-teal-50/70 hover:bg-teal-50 border border-teal-200/80 rounded whitespace-nowrap"
                >
                  <Plus size={11} />
                  <span>{isBn ? 'প্রশ্নব্যাংক থেকে যোগ' : 'Add from Bank'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAddCustomQuestion(sec.id)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded whitespace-nowrap"
                >
                  <Pencil size={11} />
                  <span>{isBn ? 'নিজে লিখুন' : 'Write Custom'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  // ------------------------------------------------------------------
  // RENDER THE 7 AUTHENTIC BANGLADESHI PRINTABLE TEMPLATES
  // ------------------------------------------------------------------
  const renderPaperSheetContent = () => {
    const bismillahBlock = (lightText = false) =>
      paperConfig.bismillah_type === 'arabic' ? (
        <div
          className={`text-center mb-1 ${lightText ? 'text-white/95' : 'text-black'}`}
          style={{
            fontFamily: arabicFontFamily,
            fontSize: activeDesign === 'madrasah_border' ? '18px' : '16px',
          }}
        >
          بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ
        </div>
      ) : paperConfig.bismillah_type === 'bangla' ? (
        <div className={`text-center text-[13px] mb-1 ${lightText ? 'text-white/95' : 'text-black'}`}>
          বিসমিল্লাহির রাহমানির রাহীম
        </div>
      ) : null;

    const logoBlock = (onBanner = false) =>
      showLogoOnPaper ? (
        <div
          className={`shrink-0 flex items-center justify-center ${
            onBanner ? 'bg-white rounded-md p-1 shadow-xs' : ''
          }`}
        >
          <img
            src={madrasah?.logo_url || ''}
            alt=""
            crossOrigin="anonymous"
            className="w-12 h-12 object-contain"
          />
        </div>
      ) : null;

    const setBadgeText = isSetShuffled ? `সেট: ${activeSet}` : '';

    const studentInfoStrip = paperConfig.show_student_info_box ? (
      <div
        className="border px-3 py-1.5 mb-3 text-[13px] text-black flex flex-wrap items-center justify-between gap-2"
        style={{
          borderColor:
            isBwMode || activeDesign === 'standard' || activeDesign === 'madrasah_border'
              ? '#000000'
              : effectiveAccent,
        }}
      >
        <span>নাম: ..................................................</span>
        <span>রোল: ...............</span>
        <span>শাখা: ...............</span>
      </div>
    ) : null;

    // TEMPLATE 6: MADRASAH BORDER (Traditional Black-and-White Double-Line Frame)
    if (activeDesign === 'madrasah_border') {
      return (
        <div className="qb-madrasah-outer">
          <div className="qb-madrasah-inner">
            <div className="flex items-center justify-between gap-3 mb-2">
              {showLogoOnPaper ? logoBlock(false) : <div className="w-0 shrink-0" />}
              <div className="flex-1 text-center min-w-0">
                {paperConfig.bismillah_type !== 'none' ? (
                  bismillahBlock(false)
                ) : (
                  <div
                    className="text-center text-black mb-1"
                    style={{ fontFamily: arabicFontFamily, fontSize: '18px' }}
                  >
                    بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ
                  </div>
                )}
                <h1 className="text-[20px] font-bold text-black leading-tight">
                  {paperConfig.madrasah_name}
                </h1>
                {paperConfig.madrasah_address && (
                  <div className="text-[12px] text-black mt-0.5">{paperConfig.madrasah_address}</div>
                )}
                <div className="inline-block border-b-2 border-black px-4 pb-0.5 mt-1.5 text-[15px] font-bold text-black">
                  {paperConfig.exam_title}
                </div>
              </div>
              {showLogoOnPaper && <div className="w-12 shrink-0" />}
            </div>

            {/* Bordered 4-cell Madrasah Metadata Row */}
            <table className="w-full border-collapse border border-black text-[13px] text-black mb-2">
              <tbody>
                <tr>
                  <td className="border border-black px-2 py-1">
                    <span className="font-bold">জামাত / শ্রেণি: </span>
                    {paperConfig.class_name}
                  </td>
                  <td className="border border-black px-2 py-1">
                    <span className="font-bold">কিতাব / বিষয়: </span>
                    {paperConfig.subject_name}
                    {paperConfig.subject_code ? ` (${paperConfig.subject_code})` : ''}
                  </td>
                  <td className="border border-black px-2 py-1 whitespace-nowrap">
                    <span className="font-bold">সময়: </span>
                    {paperConfig.time_duration}
                    {setBadgeText ? ` • ${setBadgeText}` : ''}
                  </td>
                  <td className="border border-black px-2 py-1 whitespace-nowrap tabular-nums">
                    <span className="font-bold">পূর্ণমান: </span>
                    {toBnNum(totalPaperMarks)}
                  </td>
                </tr>
              </tbody>
            </table>

            {paperConfig.exam_date && (
              <div className="text-right text-[12px] text-black mb-1">
                তারিখ: {paperConfig.exam_date}
              </div>
            )}

            <div className="text-center text-[12px] italic text-black mb-3 pb-1 border-b border-black">
              {paperConfig.notice_text || 'সকল প্রশ্নের উত্তর দেওয়া আবশ্যক।'}
            </div>

            {studentInfoStrip}
            {renderSectionsList(false)}
          </div>
        </div>
      );
    }

    // TEMPLATE 4: TWO-COLUMN PRESS (Bangladeshi Board Style with Subject Code Box)
    if (activeDesign === 'two_col_press') {
      return (
        <div>
          <div className="flex items-start justify-between gap-3 mb-2">
            <div className="w-16 shrink-0 flex items-center justify-start">
              {logoBlock(false)}
            </div>
            <div className="flex-1 text-center min-w-0">
              {bismillahBlock(false)}
              <h1 className="text-[19px] font-bold text-black leading-tight">
                {paperConfig.madrasah_name}
              </h1>
              {paperConfig.madrasah_address && (
                <div className="text-[11.5px] text-black">{paperConfig.madrasah_address}</div>
              )}
              <div className="text-[14px] font-bold text-black mt-0.5">
                {paperConfig.exam_title}
              </div>
            </div>
            <div className="w-16 shrink-0 flex flex-col items-end gap-1">
              {paperConfig.subject_code ? (
                <div
                  className="border-[1.5px] px-2 py-0.5 text-center leading-tight"
                  style={{ borderColor: isBwMode ? '#000000' : effectiveAccent }}
                >
                  <div className="text-[9px] font-medium text-black">বিষয় কোড</div>
                  <div className="text-[13px] font-bold tabular-nums text-black">
                    {paperConfig.subject_code}
                  </div>
                </div>
              ) : null}
              {setBadgeText && (
                <div
                  className="border px-1.5 py-0.5 text-[10.5px] font-bold whitespace-nowrap"
                  style={{
                    borderColor: isBwMode ? '#000000' : effectiveAccent,
                    color: isBwMode ? '#000000' : effectiveAccent,
                  }}
                >
                  {setBadgeText}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[12.5px] text-black pb-1">
            <div>
              <span className="font-bold">শ্রেণি: </span>
              {paperConfig.class_name}
            </div>
            <div>
              <span className="font-bold">বিষয়: </span>
              {paperConfig.subject_name}
            </div>
            <div className="whitespace-nowrap tabular-nums">
              <span className="font-bold">সময়: </span>
              {paperConfig.time_duration} • <span className="font-bold">পূর্ণমান: </span>
              {toBnNum(totalPaperMarks)}
            </div>
          </div>

          <div
            className="border-t border-b py-1 text-center text-[12px] text-black mb-3"
            style={{ borderColor: isBwMode ? '#000000' : effectiveAccent }}
          >
            {paperConfig.notice_text || '[দ্রষ্টব্য: ডানপাশের সংখ্যা প্রশ্নের পূর্ণমান জ্ঞাপক।]'}
          </div>

          {studentInfoStrip}
          {renderSectionsList(true)}
        </div>
      );
    }

    // TEMPLATE 3: COLOR BANNER (Bold Colored Header Banner + White Text + Logo)
    if (activeDesign === 'color_banner') {
      const solidBanner = !isBwMode;
      return (
        <div>
          <div
            className="rounded-md px-4 py-3 mb-2.5 flex items-center justify-between gap-3"
            style={
              solidBanner
                ? { backgroundColor: effectiveAccent, color: '#FFFFFF' }
                : { backgroundColor: '#FFFFFF', color: '#000000', border: '2px solid #000000' }
            }
          >
            {showLogoOnPaper ? logoBlock(solidBanner) : <div className="w-0 shrink-0" />}
            <div className="flex-1 text-center min-w-0">
              {bismillahBlock(solidBanner)}
              <h1
                className={`text-[21px] font-bold leading-tight ${
                  solidBanner ? 'text-white' : 'text-black'
                }`}
              >
                {paperConfig.madrasah_name}
              </h1>
              {paperConfig.madrasah_address && (
                <div
                  className={`text-[12px] mt-0.5 ${
                    solidBanner ? 'text-white/90' : 'text-black'
                  }`}
                >
                  {paperConfig.madrasah_address}
                </div>
              )}
              <div
                className={`inline-block mt-1.5 px-3 py-0.5 rounded-full text-[13px] font-bold ${
                  solidBanner
                    ? 'bg-white/20 text-white'
                    : 'border border-black text-black'
                }`}
              >
                {paperConfig.exam_title}
              </div>
            </div>
            {showLogoOnPaper && <div className="w-12 shrink-0" />}
          </div>

          {/* Crisp Metadata Bar Below Banner */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-black pb-1.5 mb-3 border-b-2"
            style={{ borderColor: effectiveAccent }}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span>
                <span className="font-bold">শ্রেণি: </span>
                {paperConfig.class_name}
              </span>
              <span>
                <span className="font-bold">বিষয়: </span>
                {paperConfig.subject_name}
                {paperConfig.subject_code ? ` (${paperConfig.subject_code})` : ''}
              </span>
              {paperConfig.exam_date && (
                <span>
                  <span className="font-bold">তারিখ: </span>
                  {paperConfig.exam_date}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 tabular-nums">
              {setBadgeText && (
                <span
                  className="px-2 py-0.5 text-[11.5px] font-bold rounded"
                  style={
                    solidBanner
                      ? { backgroundColor: effectiveAccent, color: '#FFFFFF' }
                      : { border: '1px solid #000000', color: '#000000' }
                  }
                >
                  {setBadgeText}
                </span>
              )}
              <span>
                <span className="font-bold">সময়: </span>
                {paperConfig.time_duration}
              </span>
              <span>
                <span className="font-bold">পূর্ণমান: </span>
                {toBnNum(totalPaperMarks)}
              </span>
            </div>
          </div>

          {studentInfoStrip}
          {renderSectionsList(false)}
        </div>
      );
    }

    // TEMPLATE 2: BOX HEADER (Clean Bordered Header Box + Shaded 3-Column Strip)
    if (activeDesign === 'box_header') {
      return (
        <div>
          <div
            className="rounded-md border-[1.5px] overflow-hidden mb-3"
            style={{ borderColor: effectiveAccent }}
          >
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="w-14 shrink-0 flex items-center justify-start">
                {logoBlock(false)}
              </div>
              <div className="flex-1 text-center min-w-0">
                {bismillahBlock(false)}
                <h1
                  className="text-[20px] font-bold leading-tight"
                  style={{ color: isBwMode ? '#000000' : effectiveAccent }}
                >
                  {paperConfig.madrasah_name}
                </h1>
                {paperConfig.madrasah_address && (
                  <div className="text-[11.5px] text-black mt-0.5">
                    {paperConfig.madrasah_address}
                  </div>
                )}
                <div className="text-[14px] font-bold text-black mt-0.5">
                  {paperConfig.exam_title}
                </div>
                <div className="text-[12.5px] text-black mt-0.5">
                  <span className="font-bold">শ্রেণি: </span>
                  {paperConfig.class_name} • <span className="font-bold">বিষয়: </span>
                  {paperConfig.subject_name}
                  {paperConfig.subject_code ? ` (${paperConfig.subject_code})` : ''}
                </div>
              </div>
              <div className="w-14 shrink-0 text-right text-[11px] text-black">
                {paperConfig.exam_date && (
                  <div className="leading-tight">{paperConfig.exam_date}</div>
                )}
              </div>
            </div>

            {/* Shaded 3-Column Metadata Strip: সময় | সেট | পূর্ণমান */}
            <div
              className="grid grid-cols-3 border-t text-[12.5px] text-black font-semibold tabular-nums"
              style={{
                borderColor: effectiveAccent,
                backgroundColor: isBwMode ? '#F3F4F6' : `${effectiveAccent}14`,
              }}
            >
              <div className="px-3 py-1.5 text-left">
                সময়: {paperConfig.time_duration}
              </div>
              <div
                className="px-3 py-1.5 text-center border-x"
                style={{ borderColor: isBwMode ? '#9CA3AF' : `${effectiveAccent}40` }}
              >
                {setBadgeText || 'সেট: সাধারণ'}
              </div>
              <div className="px-3 py-1.5 text-right">
                পূর্ণমান: {toBnNum(totalPaperMarks)}
              </div>
            </div>
          </div>

          {studentInfoStrip}
          {renderSectionsList(false)}
        </div>
      );
    }

    // TEMPLATE 5: MODEL TEST (Modern Boxed Header + Prominent Set Pill + Name/Roll/Date Strip)
    if (activeDesign === 'model_test') {
      return (
        <div>
          <div
            className="rounded-lg border-2 p-3 mb-2"
            style={{ borderColor: effectiveAccent }}
          >
            <div className="flex items-center justify-between gap-3">
              {showLogoOnPaper ? logoBlock(false) : null}
              <div className="flex-1 min-w-0">
                {paperConfig.bismillah_type !== 'none' && (
                  <div className="text-[12px] text-black mb-0.5">
                    {paperConfig.bismillah_type === 'arabic'
                      ? 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'
                      : 'বিসমিল্লাহির রাহমানির রাহীম'}
                  </div>
                )}
                <h1
                  className="text-[19px] font-bold leading-tight"
                  style={{ color: isBwMode ? '#000000' : effectiveAccent }}
                >
                  {paperConfig.madrasah_name}
                </h1>
                <div className="text-[12.5px] font-semibold text-black mt-0.5">
                  {paperConfig.exam_title} — {paperConfig.class_name} ({paperConfig.subject_name}
                  {paperConfig.subject_code ? `, কোড: ${paperConfig.subject_code}` : ''})
                </div>
              </div>
              <div className="shrink-0 flex flex-col items-end gap-1">
                <div
                  className="px-3 py-1 rounded-full text-[12px] font-bold whitespace-nowrap"
                  style={
                    isBwMode
                      ? { border: '1.5px solid #000000', color: '#000000' }
                      : { backgroundColor: effectiveAccent, color: '#FFFFFF' }
                  }
                >
                  {setBadgeText || 'মডেল টেস্ট'}
                </div>
                <div className="text-[11.5px] font-semibold text-black tabular-nums whitespace-nowrap">
                  সময়: {paperConfig.time_duration} | পূর্ণমান: {toBnNum(totalPaperMarks)}
                </div>
              </div>
            </div>
          </div>

          {/* Built-in Student Name / Roll / Date Strip */}
          <div
            className="rounded border px-3 py-1.5 mb-3 text-[12.5px] text-black flex flex-wrap items-center justify-between gap-2"
            style={{
              borderColor: isBwMode ? '#000000' : `${effectiveAccent}66`,
              backgroundColor: isBwMode ? '#FFFFFF' : `${effectiveAccent}0A`,
            }}
          >
            <span>
              <span className="font-bold">নাম: </span>..............................................
            </span>
            <span>
              <span className="font-bold">রোল: </span>...............
            </span>
            <span>
              <span className="font-bold">তারিখ: </span>
              {paperConfig.exam_date || '...............'}
            </span>
          </div>

          {renderSectionsList(false)}
        </div>
      );
    }

    // TEMPLATE 7: MINIMAL CLEAR (Clean Top/Left Accent Line + Airy Modern Hierarchy)
    if (activeDesign === 'minimal_clear') {
      return (
        <div>
          <div
            className="pt-2.5 pb-3 mb-3.5 border-t-[3px] border-b border-b-gray-300"
            style={{ borderTopColor: effectiveAccent }}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                {logoBlock(false)}
                <div
                  className="pl-3 border-l-[3px] min-w-0"
                  style={{ borderLeftColor: effectiveAccent }}
                >
                  {paperConfig.bismillah_type !== 'none' && (
                    <div
                      className="text-[13px] text-black mb-0.5"
                      style={
                        paperConfig.bismillah_type === 'arabic'
                          ? { fontFamily: arabicFontFamily }
                          : undefined
                      }
                    >
                      {paperConfig.bismillah_type === 'arabic'
                        ? 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'
                        : 'বিসমিল্লাহির রাহমানির রাহীম'}
                    </div>
                  )}
                  <h1 className="text-[20px] font-bold text-black leading-tight">
                    {paperConfig.madrasah_name}
                  </h1>
                  {paperConfig.madrasah_address && (
                    <div className="text-[11.5px] text-gray-700 mt-0.5">
                      {paperConfig.madrasah_address}
                    </div>
                  )}
                  <div
                    className="text-[13.5px] font-bold mt-1"
                    style={{ color: isBwMode ? '#000000' : effectiveAccent }}
                  >
                    {paperConfig.exam_title}
                  </div>
                </div>
              </div>
              <div className="text-right text-[12.5px] text-black shrink-0 space-y-0.5 tabular-nums">
                <div>
                  <span className="font-bold" style={{ color: isBwMode ? '#000' : effectiveAccent }}>
                    শ্রেণি:{' '}
                  </span>
                  {paperConfig.class_name}
                </div>
                <div>
                  <span className="font-bold" style={{ color: isBwMode ? '#000' : effectiveAccent }}>
                    বিষয়:{' '}
                  </span>
                  {paperConfig.subject_name}
                  {paperConfig.subject_code ? ` (${paperConfig.subject_code})` : ''}
                </div>
                <div>
                  <span className="font-bold" style={{ color: isBwMode ? '#000' : effectiveAccent }}>
                    সময়:{' '}
                  </span>
                  {paperConfig.time_duration} •{' '}
                  <span className="font-bold" style={{ color: isBwMode ? '#000' : effectiveAccent }}>
                    পূর্ণমান:{' '}
                  </span>
                  {toBnNum(totalPaperMarks)}
                </div>
                {setBadgeText && (
                  <div
                    className="inline-block mt-0.5 px-2 py-0.5 text-[11px] font-bold border rounded"
                    style={{
                      borderColor: effectiveAccent,
                      color: isBwMode ? '#000000' : effectiveAccent,
                    }}
                  >
                    {setBadgeText}
                  </div>
                )}
              </div>
            </div>
          </div>

          {studentInfoStrip}
          {renderSectionsList(false)}
        </div>
      );
    }

    // TEMPLATE 1: STANDARD (সাদা-কালো ক্লাসিক — Default Pure B&W 1-Column School Paper)
    return (
      <div>
        <div className="flex items-center justify-between gap-3 mb-2.5">
          {showLogoOnPaper ? logoBlock(false) : <div className="w-0 shrink-0" />}
          <div className="flex-1 text-center min-w-0">
            {bismillahBlock(false)}
            <h1 className="text-[21px] font-bold text-black leading-tight">
              {paperConfig.madrasah_name}
            </h1>
            {paperConfig.madrasah_address && (
              <div className="text-[12px] text-black mt-0.5">{paperConfig.madrasah_address}</div>
            )}
            <div className="text-[15px] font-bold text-black mt-1">{paperConfig.exam_title}</div>
          </div>
          {showLogoOnPaper && <div className="w-12 shrink-0" />}
        </div>

        <div className="flex items-end justify-between gap-4 text-[13.5px] text-black pb-1.5 mb-3 border-b-[1.5px] border-black">
          <div className="space-y-0.5">
            <div>
              <span className="font-bold">শ্রেণি: </span>
              {paperConfig.class_name}
              {paperConfig.exam_date ? `   |   তারিখ: ${paperConfig.exam_date}` : ''}
            </div>
            <div>
              <span className="font-bold">বিষয়: </span>
              {paperConfig.subject_name}
              {paperConfig.subject_code ? ` (${paperConfig.subject_code})` : ''}
              {setBadgeText ? `   |   ${setBadgeText}` : ''}
            </div>
          </div>
          <div className="text-right space-y-0.5 shrink-0 tabular-nums">
            <div>
              <span className="font-bold">সময়: </span>
              {paperConfig.time_duration}
            </div>
            <div>
              <span className="font-bold">পূর্ণমান: </span>
              {toBnNum(totalPaperMarks)}
            </div>
          </div>
        </div>

        {studentInfoStrip}
        {renderSectionsList(false)}
      </div>
    );
  };

  // ------------------------------------------------------------------
  // RENDER LEFT SIDEBAR CONTENT (Guided 3-Step Setup + Decluttered Settings)
  // ------------------------------------------------------------------
  const handleManualPickFromBank = () => {
    if (sections.length > 0) {
      openPickerDrawer('add', sections[0]);
    } else {
      showToast(
        isBn
          ? 'প্রথমে একটি বই নির্বাচন করুন বা প্রশ্নপত্র তৈরি করুন'
          : 'Please select a book or generate a paper first'
      );
    }
  };

  const detectedSubjectType = useMemo(
    () => (currentBook ? detectSubjectType(currentBook, paperConfig.subject_name) : null),
    [currentBook, paperConfig.subject_name]
  );

  const renderBookAndPatternPanel = () => (
    <div className="p-4 space-y-4">
      {/* Mobile Friendly Heading */}
      <div className={`md:hidden pb-2 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'}`}>
        <h2 className={`text-sm font-bold ${uiHeading}`}>
          {isBn ? 'কোন ক্লাস ও বইয়ের প্রশ্ন বানাবেন?' : 'Which class & book paper do you need?'}
        </h2>
        <p className={`text-[11px] mt-0.5 ${uiMuted}`}>
          {isBn ? 'নিচের ৩টি সহজ ধাপ অনুসরণ করুন।' : 'Follow the 3 simple steps below.'}
        </p>
      </div>

      {/* STEP 1 — BOARD & CLASS */}
      <section className={`rounded-xl border p-3 space-y-2.5 ${uiCard}`}>
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-[#0F766E] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
            {isBn ? '১' : '1'}
          </span>
          <h3 className={`text-xs font-bold ${uiHeading}`}>
            {isBn ? 'ধাপ ১ — বোর্ড ও শ্রেণি' : 'Step 1 — Board & Class'}
          </h3>
        </div>

        <div>
          <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
            {isBn ? 'বোর্ড নির্বাচন' : 'Board'}
          </label>
          <select
            value={selectedBoardId}
            onChange={(e) => {
              setSelectedBoardId(e.target.value);
              setSelectedClass('all');
              setBookSearchQuery('');
            }}
            className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
          >
            {boardOptions.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
            {isBn ? 'শ্রেণি নির্বাচন' : 'Class'}
          </label>
          <select
            value={selectedClass}
            onChange={(e) => {
              setSelectedClass(e.target.value);
              setBookSearchQuery('');
            }}
            className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
          >
            <option value="all">{isBn ? 'সকল শ্রেণি' : 'All Classes'}</option>
            {classOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* STEP 2 — BOOK & CHAPTERS */}
      <section className={`rounded-xl border p-3 space-y-2.5 ${uiCard}`}>
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-[#0F766E] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
            {isBn ? '২' : '2'}
          </span>
          <h3 className={`text-xs font-bold ${uiHeading}`}>
            {isBn ? 'ধাপ ২ — বই ও অধ্যায়' : 'Step 2 — Book & Chapters'}
          </h3>
        </div>

        {/* Instant Book Search */}
        <div className="relative">
          <Search
            size={13}
            className={`absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${
              isDark ? 'text-slate-400' : 'text-gray-400'
            }`}
          />
          <input
            type="text"
            value={bookSearchQuery}
            onChange={(e) => setBookSearchQuery(e.target.value)}
            placeholder={isBn ? 'বই বা বিষয়ের নাম লিখুন...' : 'Search book or subject...'}
            className={`w-full h-9 pl-8 pr-7 text-xs border rounded-md ${uiInput}`}
          />
          {bookSearchQuery && (
            <button
              type="button"
              onClick={() => setBookSearchQuery('')}
              className={`absolute right-2 top-1/2 -translate-y-1/2 ${
                isDark ? 'text-slate-400 hover:text-slate-200' : 'text-gray-400 hover:text-gray-700'
              }`}
              aria-label="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Book Selector (empty books excluded) */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className={`text-[11px] font-semibold ${uiLabel}`}>
              {isBn ? 'বই / বিষয়' : 'Book / Subject'}
            </label>
            <span className={`text-[10px] tabular-nums ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
              {isBn ? `${toBnNum(filteredBooks.length)}টি বই` : `${filteredBooks.length} books`}
            </span>
          </div>
          <select
            value={filteredBooks.some((b) => b.id === selectedBookId) ? selectedBookId : ''}
            onChange={(e) => {
              if (e.target.value) setSelectedBookId(e.target.value);
            }}
            disabled={isLoadingBooks || filteredBooks.length === 0}
            className={`w-full h-9 px-2.5 text-xs border rounded-md disabled:opacity-60 ${uiInput}`}
          >
            {filteredBooks.length === 0 ? (
              <option value="">
                {isBn ? 'প্রশ্নসহ কোনো বই পাওয়া যায়নি' : 'No books with questions found'}
              </option>
            ) : (
              <>
                {!filteredBooks.some((b) => b.id === selectedBookId) && (
                  <option value="">
                    {isBn ? 'তালিকা থেকে বই নির্বাচন করুন' : 'Select a book from results'}
                  </option>
                )}
                {filteredBooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title} ({locNum(b.total_questions || 0)})
                  </option>
                ))}
              </>
            )}
          </select>
        </div>

        {/* Collapsible Chapter Selector (Default Collapsed) */}
        <div>
          <button
            type="button"
            onClick={() => setIsChapterPickerOpen((v) => !v)}
            className={`w-full px-2.5 py-2 text-xs border rounded-md flex items-center justify-between gap-2 text-left transition-colors ${uiBtnSecondary}`}
          >
            <span className="truncate font-medium">
              {selectedChapterIds.length === 0
                ? isBn
                  ? 'সকল অধ্যায় নির্বাচিত (পরিবর্তন করুন)'
                  : 'All chapters selected (Change)'
                : isBn
                ? `${toBnNum(selectedChapterIds.length)}টি অধ্যায় নির্বাচিত (পরিবর্তন করুন)`
                : `${selectedChapterIds.length} chapters selected (Change)`}
            </span>
            {isChapterPickerOpen ? (
              <ChevronUp size={14} className={`shrink-0 ${isDark ? 'text-slate-400' : 'text-gray-500'}`} />
            ) : (
              <ChevronDown size={14} className={`shrink-0 ${isDark ? 'text-slate-400' : 'text-gray-500'}`} />
            )}
          </button>

          {isChapterPickerOpen && (
            <div className="mt-2 space-y-1.5">
              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setSelectedChapterIds([])}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors ${
                    selectedChapterIds.length === 0
                      ? isDark
                        ? 'bg-teal-600 text-white border-teal-600'
                        : 'bg-[#111827] text-white border-[#111827]'
                      : isDark
                      ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                      : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  {isBn ? 'সকল অধ্যায়' : 'All Chapters'}
                </button>
                {emptyChaptersCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowEmptyChapters((v) => !v)}
                    className={`text-[10px] font-medium hover:underline ${
                      isDark ? 'text-teal-400' : 'text-[#0F766E]'
                    }`}
                  >
                    {showEmptyChapters
                      ? isBn
                        ? 'খালি অধ্যায় লুকান'
                        : 'Hide empty'
                      : isBn
                      ? `খালি অধ্যায় দেখান (${toBnNum(emptyChaptersCount)})`
                      : `Show empty (${emptyChaptersCount})`}
                  </button>
                )}
              </div>

              <div
                className={`max-h-[160px] overflow-y-auto border rounded-md divide-y ${
                  isDark
                    ? 'border-slate-700 divide-slate-800 bg-slate-900'
                    : 'border-gray-200 divide-gray-100 bg-white'
                }`}
              >
                {isLoadingBookContent ? (
                  <div className={`p-2.5 text-xs ${isDark ? 'text-slate-400' : 'text-gray-400'}`}>
                    {isBn ? 'লোড হচ্ছে...' : 'Loading...'}
                  </div>
                ) : visibleChapters.length === 0 ? (
                  <div className={`p-2.5 text-xs ${isDark ? 'text-slate-400' : 'text-gray-400'}`}>
                    {isBn ? 'প্রশ্নসহ কোনো অধ্যায় পাওয়া যায়নি' : 'No chapters with questions'}
                  </div>
                ) : (
                  visibleChapters.map((ch) => {
                    const qCount = chapterQuestionCountMap.get(ch.id) || 0;
                    const isEmpty = bookQuestions.length > 0 && qCount === 0;
                    const checked = selectedChapterIds.includes(ch.id);
                    return (
                      <label
                        key={ch.id}
                        className={`flex items-start gap-2 px-2.5 py-1.5 text-xs ${
                          isEmpty
                            ? isDark
                              ? 'text-slate-500 cursor-not-allowed bg-slate-800/40'
                              : 'text-gray-400 cursor-not-allowed bg-gray-50/50'
                            : isDark
                            ? 'text-slate-200 hover:bg-slate-800 cursor-pointer'
                            : 'text-gray-800 hover:bg-gray-50 cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isEmpty}
                          onChange={() => {
                            if (isEmpty) return;
                            setSelectedChapterIds((prev) =>
                              prev.includes(ch.id)
                                ? prev.filter((id) => id !== ch.id)
                                : [...prev, ch.id]
                            );
                          }}
                          className="mt-0.5 accent-[#0F766E] rounded disabled:opacity-40"
                        />
                        <span className="leading-snug flex-1 min-w-0">
                          {locNum(ch.chapter_no)}। {ch.title}
                        </span>
                        {bookQuestions.length > 0 && (
                          <span
                            className={`text-[10px] shrink-0 tabular-nums ${
                              isEmpty
                                ? isDark
                                  ? 'text-slate-500'
                                  : 'text-gray-400'
                                : isDark
                                ? 'text-slate-400'
                                : 'text-gray-500'
                            }`}
                          >
                            ({locNum(qCount)})
                          </span>
                        )}
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* STEP 3 — MARKS, PATTERN & GENERATE */}
      <section className={`rounded-xl border p-3 space-y-2.5 ${uiCard}`}>
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-[#0F766E] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
            {isBn ? '৩' : '3'}
          </span>
          <h3 className={`text-xs font-bold ${uiHeading}`}>
            {isBn ? 'ধাপ ৩ — পূর্ণমান ও প্যাটার্ন' : 'Step 3 — Marks & Pattern'}
          </h3>
        </div>

        <div>
          <label className={`block text-[11px] font-semibold mb-1.5 ${uiLabel}`}>
            {isBn ? 'পরীক্ষার পূর্ণমান' : 'Total Marks'}
          </label>
          <div className="grid grid-cols-4 gap-1.5">
            {MARKS_PRESETS.map((m) => {
              const active = selectedMarks === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSelectedMarks(m)}
                  className={`h-8 text-xs font-semibold rounded-md border transition-colors tabular-nums ${
                    active
                      ? 'bg-[#0F766E] text-white border-[#0F766E]'
                      : isDark
                      ? 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                      : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  {locNum(m)}
                </button>
              );
            })}
          </div>
        </div>

        {/* NCTB Exam Paper Mode Switcher (Mixed / MCQ Only / CQ Only) */}
        <div>
          <label className={`block text-[11px] font-semibold mb-1.5 ${uiLabel}`}>
            {isBn ? 'প্রশ্নপত্রের ধরন (Exam Mode)' : 'Exam Paper Mode'}
          </label>
          <div className="grid grid-cols-3 gap-1">
            {PAPER_MODE_OPTIONS.map((modeOpt) => {
              const active = paperMode === modeOpt.id;
              return (
                <button
                  key={modeOpt.id}
                  type="button"
                  onClick={() => {
                    setPaperMode(modeOpt.id);
                    if (modeOpt.id === 'mcq_only' && selectedMarks === 100) {
                      setSelectedMarks(30);
                    }
                  }}
                  className={`min-h-[32px] px-1.5 py-1 text-[10.5px] font-semibold leading-tight rounded-md border transition-colors ${
                    active
                      ? 'bg-[#0F766E] text-white border-[#0F766E]'
                      : isDark
                      ? 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                      : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  {isBn ? modeOpt.labelBn : modeOpt.labelEn}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick 1-Click Bangladeshi School Style Switcher */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label className={`text-[11px] font-semibold ${uiLabel}`}>
              {isBn ? 'স্কুল স্টাইল' : 'School Style'}
            </label>
            {detectedSubjectType && (
              <span className={`text-[10px] font-medium ${isDark ? 'text-teal-400' : 'text-[#0F766E]'}`}>
                {isBn
                  ? `ধরন: ${SUBJECT_TYPE_LABELS[detectedSubjectType].bn}`
                  : `Type: ${SUBJECT_TYPE_LABELS[detectedSubjectType].en}`}
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {SCHOOL_STYLE_PILLS.map((pill) => {
              const active = selectedPattern === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setSelectedPattern(pill.id)}
                  className={`min-h-[32px] px-1.5 py-1 text-[10.5px] font-semibold leading-tight rounded-md border transition-colors ${
                    active
                      ? 'bg-[#0F766E] text-white border-[#0F766E]'
                      : isDark
                      ? 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                      : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  {isBn ? pill.labelBn : pill.labelEn}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
            {isBn ? 'প্রশ্নপত্রের প্যাটার্ন' : 'Exam Pattern'}
          </label>
          <select
            value={selectedPattern}
            onChange={(e) => setSelectedPattern(e.target.value as ExamPatternId)}
            className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
          >
            {EXAM_PATTERNS.map((p) => (
              <option key={p.id} value={p.id}>
                {isBn ? p.labelBn : p.labelEn}
              </option>
            ))}
          </select>
        </div>

        {/* Primary Action: Generate New Question Paper */}
        <button
          type="button"
          onClick={() => {
            setShuffleSeed((s) => s + 1);
            if (isMobile) setMobileTab('paper');
            showToast(isBn ? 'নতুন প্রশ্নপত্র তৈরি করা হয়েছে' : 'New question paper generated');
          }}
          disabled={isLoadingBooks || !currentBook}
          className="w-full h-10 px-3 text-xs font-bold text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all disabled:opacity-50"
        >
          <RefreshCw size={14} />
          <span>{isBn ? 'নতুন প্রশ্নপত্র তৈরি করুন' : 'Generate New Paper'}</span>
        </button>

        {/* Secondary Action: Pick Questions Manually */}
        <button
          type="button"
          onClick={handleManualPickFromBank}
          disabled={isLoadingBooks || isLoadingBookContent || bookQuestions.length === 0}
          className={`w-full h-9 px-3 text-xs font-semibold border rounded-lg flex items-center justify-center gap-2 active:scale-[0.98] transition-all disabled:opacity-50 ${
            isDark
              ? 'text-teal-300 bg-slate-800 hover:bg-slate-700 border-teal-600/50'
              : 'text-[#0F766E] bg-white hover:bg-teal-50 border-[#0F766E]/40'
          }`}
        >
          <ListFilter size={14} />
          <span>{isBn ? 'নিজে প্রশ্ন বাছাই করুন' : 'Pick Questions Manually'}</span>
        </button>
      </section>

      {/* Compact Summary Strip (Clean unboxed metadata) */}
      <div className={`pt-2 border-t space-y-2.5 ${uiDivider}`}>
        <div className={`text-xs flex items-center justify-between tabular-nums ${uiLabel}`}>
          <span>
            {isBn
              ? `মোট বিভাগ: ${toBnNum(sections.length)} · প্রশ্ন: ${toBnNum(totalQuestionsCount)} · পূর্ণমান: ${toBnNum(totalPaperMarks)}`
              : `Sections: ${sections.length} · Qs: ${totalQuestionsCount} · Marks: ${totalPaperMarks}`}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowSavedModal(true)}
          className={`w-full h-9 px-3 text-xs font-medium border rounded-md flex items-center justify-center gap-2 transition-colors ${uiBtnSecondary}`}
        >
          <FolderOpen size={14} className={isDark ? 'text-slate-400' : 'text-gray-500'} />
          <span>
            {isBn
              ? `সংরক্ষিত প্রশ্নপত্র (${toBnNum(savedPapers.length)})`
              : `Saved Papers (${savedPapers.length})`}
          </span>
        </button>
      </div>
    </div>
  );

  const renderSettingsPanel = () => {
    const now = new Date();
    const phYear = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();

    return (
      <div className="p-4 space-y-3.5">
        {/* Mobile Quick Actions (Undo / Redo / New Set / Answer Key / Save / Word) */}
        <div className={`md:hidden pb-3 border-b space-y-2 ${uiDivider}`}>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyPast.length === 0}
              className={`h-9 px-2 text-xs font-medium border rounded-md flex items-center justify-center gap-1 disabled:opacity-40 ${uiBtnSecondary}`}
            >
              <Undo2 size={14} />
              <span>Undo</span>
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={historyFuture.length === 0}
              className={`h-9 px-2 text-xs font-medium border rounded-md flex items-center justify-center gap-1 disabled:opacity-40 ${uiBtnSecondary}`}
            >
              <Redo2 size={14} />
              <span>Redo</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShuffleSeed((s) => s + 1);
                showToast(isBn ? 'নতুন সেট তৈরি হয়েছে' : 'New set generated');
              }}
              className={`h-9 px-2 text-xs font-medium border rounded-md flex items-center justify-center gap-1 ${uiBtnSecondary}`}
            >
              <RefreshCw size={13} />
              <span>{isBn ? 'নতুন সেট' : 'New Set'}</span>
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => setShowAnswerKey((v) => !v)}
              className={`h-9 px-2 text-xs font-medium border rounded-md flex items-center justify-center gap-1 ${
                showAnswerKey
                  ? isDark
                    ? 'bg-teal-600 text-white border-teal-600'
                    : 'bg-[#111827] text-white border-[#111827]'
                  : uiBtnSecondary
              }`}
            >
              {showAnswerKey ? <EyeOff size={13} /> : <Eye size={13} />}
              <span>{isBn ? 'উত্তরপত্র' : 'Answers'}</span>
            </button>
            <button
              type="button"
              onClick={handleSavePaper}
              disabled={isSaving}
              className={`h-9 px-2 text-xs font-medium border rounded-md flex items-center justify-center gap-1 ${uiBtnSecondary}`}
            >
              <Save size={13} />
              <span>{isBn ? 'সেভ' : 'Save'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportWord}
              className={`h-9 px-2 text-xs font-medium border rounded-md flex items-center justify-center gap-1 ${uiBtnSecondary}`}
            >
              <FileDown size={13} />
              <span>Word</span>
            </button>
          </div>
        </div>

        {/* Quick Access to 7-Template Visual Design Picker */}
        <button
          type="button"
          onClick={() => setShowDesignModal(true)}
          className={`w-full px-3 py-2.5 border rounded-lg flex items-center justify-between gap-2 text-left transition-colors ${
            isDark
              ? 'bg-slate-800 hover:bg-slate-700 border-slate-700'
              : 'bg-teal-50/60 hover:bg-teal-50 border-teal-200'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-5 h-5 rounded-full border border-white/60 shadow-xs shrink-0"
              style={{ backgroundColor: effectiveAccent }}
            />
            <div className="min-w-0">
              <div className={`text-xs font-bold truncate ${uiHeading}`}>
                {isBn ? 'ডিজাইন ও টেমপ্লেট' : 'Design & Templates'}
              </div>
              <div className={`text-[10.5px] truncate ${uiMuted}`}>
                {isBn ? activeDesignMeta.labelBn : activeDesignMeta.labelEn}
                {isSetShuffled ? ` · সেট: ${activeSet}` : ''}
                {isBwMode ? (isBn ? ' · সাদা-কালো' : ' · B&W') : ''}
              </div>
            </div>
          </div>
          <Palette size={15} className={`shrink-0 ${isDark ? 'text-teal-400' : 'text-[#0F766E]'}`} />
        </button>

        {/* 6 Essential Fields */}
        {/* 1. Institution Name */}
        <div>
          <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
            {isBn ? 'প্রতিষ্ঠানের নাম' : 'Institution Name'}
          </label>
          <input
            type="text"
            value={paperConfig.madrasah_name}
            onChange={(e) => setPaperConfig((p) => ({ ...p, madrasah_name: e.target.value }))}
            className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
          />
        </div>

        {/* 2. Address */}
        <div>
          <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
            {isBn ? 'ঠিকানা' : 'Address'}
          </label>
          <input
            type="text"
            value={paperConfig.madrasah_address}
            onChange={(e) => setPaperConfig((p) => ({ ...p, madrasah_address: e.target.value }))}
            className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
          />
        </div>

        {/* 3. Exam Title */}
        <div>
          <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
            {isBn ? 'পরীক্ষার নাম' : 'Exam Title'}
          </label>
          <input
            type="text"
            value={paperConfig.exam_title}
            onChange={(e) => setPaperConfig((p) => ({ ...p, exam_title: e.target.value }))}
            className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
          />
        </div>

        {/* 4. Class & Subject */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
                {isBn ? 'শ্রেণি' : 'Class'}
              </label>
              <input
                type="text"
                value={paperConfig.class_name}
                onChange={(e) => setPaperConfig((p) => ({ ...p, class_name: e.target.value }))}
                className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
                {isBn ? 'বিষয়ের নাম' : 'Subject Name'}
              </label>
              <input
                type="text"
                value={paperConfig.subject_name}
                onChange={(e) => setPaperConfig((p) => ({ ...p, subject_name: e.target.value }))}
                className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
              />
            </div>
          </div>
          <div>
            <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
              {isBn ? 'বিষয় কোড (ঐচ্ছিক)' : 'Subject Code (optional)'}
            </label>
            <input
              type="text"
              value={paperConfig.subject_code}
              onChange={(e) => setPaperConfig((p) => ({ ...p, subject_code: e.target.value }))}
              placeholder="১০১"
              className={`w-full h-8 px-2.5 text-xs border rounded-md ${uiInput}`}
            />
          </div>
        </div>

        {/* 5. Time & Date */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
              {isBn ? 'সময়' : 'Duration'}
            </label>
            <input
              type="text"
              value={paperConfig.time_duration}
              onChange={(e) => setPaperConfig((p) => ({ ...p, time_duration: e.target.value }))}
              className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
            />
          </div>
          <div>
            <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
              {isBn ? 'তারিখ (ঐচ্ছিক)' : 'Exam Date'}
            </label>
            <input
              type="text"
              value={paperConfig.exam_date || ''}
              onChange={(e) => setPaperConfig((p) => ({ ...p, exam_date: e.target.value }))}
              placeholder={`১৫/০৫/${toBnNum(phYear)}`}
              className={`w-full h-9 px-2.5 text-xs border rounded-md ${uiInput}`}
            />
          </div>
        </div>

        {/* 6. Student Name / Roll Box Toggle */}
        <label className={`flex items-center justify-between px-3 py-2.5 border rounded-lg cursor-pointer ${uiCard}`}>
          <span className={`text-xs font-medium ${isDark ? 'text-slate-200' : 'text-gray-800'}`}>
            {isBn ? 'শিক্ষার্থীর নাম / রোল / শাখা বক্স' : 'Student Name / Roll Box'}
          </span>
          <input
            type="checkbox"
            checked={paperConfig.show_student_info_box}
            onChange={(e) =>
              setPaperConfig((p) => ({ ...p, show_student_info_box: e.target.checked }))
            }
            className="w-4 h-4 accent-[#0F766E] rounded"
          />
        </label>

        {/* Source Tag Badge Toggle */}
        <label className={`flex items-center justify-between px-3 py-2.5 border rounded-lg cursor-pointer ${uiCard}`}>
          <span className={`text-xs font-medium ${isDark ? 'text-slate-200' : 'text-gray-800'}`}>
            {isBn ? 'প্রশ্নের পাশে বোর্ড/প্রতিষ্ঠান ট্যাগ দেখান' : 'Show Board / Source Tags'}
          </span>
          <input
            type="checkbox"
            checked={Boolean(paperConfig.show_source_tags)}
            onChange={(e) =>
              setPaperConfig((p) => ({ ...p, show_source_tags: e.target.checked }))
            }
            className="w-4 h-4 accent-[#0F766E] rounded"
          />
        </label>

        {/* Collapsible Advanced Design & Font Settings Accordion (Default Collapsed) */}
        <div className={`border rounded-lg overflow-hidden ${isDark ? 'border-slate-700' : 'border-[#E5E7EB]'}`}>
          <button
            type="button"
            onClick={() => setShowAdvancedSettings((v) => !v)}
            className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left transition-colors ${
              isDark ? 'bg-slate-800 hover:bg-slate-700/80' : 'bg-gray-50 hover:bg-gray-100'
            }`}
          >
            <span className={`text-xs font-bold flex items-center gap-1.5 ${uiHeading}`}>
              <SlidersHorizontal size={13} className={isDark ? 'text-teal-400' : 'text-[#0F766E]'} />
              <span>{isBn ? 'অ্যাডভান্সড ডিজাইন ও ফন্ট সেটিংস' : 'Advanced Design & Font Settings'}</span>
            </span>
            {showAdvancedSettings ? (
              <ChevronUp size={15} className={`shrink-0 ${isDark ? 'text-slate-400' : 'text-gray-500'}`} />
            ) : (
              <ChevronDown size={15} className={`shrink-0 ${isDark ? 'text-slate-400' : 'text-gray-500'}`} />
            )}
          </button>

          {showAdvancedSettings && (
            <div
              className={`p-3 space-y-3 border-t ${
                isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-[#E5E7EB]'
              }`}
            >
              {/* Notice Line */}
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
                  {isBn ? 'বিশেষ দ্রষ্টব্য / নির্দেশনা' : 'Notice Line'}
                </label>
                <input
                  type="text"
                  value={paperConfig.notice_text || ''}
                  onChange={(e) => setPaperConfig((p) => ({ ...p, notice_text: e.target.value }))}
                  className={`w-full h-8 px-2.5 text-xs border rounded-md ${uiInput}`}
                />
              </div>

              {/* Bismillah */}
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
                  {isBn ? 'বিসমিল্লাহ' : 'Bismillah'}
                </label>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'arabic', label: isBn ? 'আরবি' : 'Arabic' },
                      { id: 'bangla', label: isBn ? 'বাংলা' : 'Bangla' },
                      { id: 'none', label: isBn ? 'নেই' : 'None' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPaperConfig((p) => ({ ...p, bismillah_type: opt.id }))}
                      className={`h-8 text-xs font-medium rounded border transition-colors ${
                        paperConfig.bismillah_type === opt.id
                          ? isDark
                            ? 'bg-teal-600 text-white border-teal-600'
                            : 'bg-[#111827] text-white border-[#111827]'
                          : isDark
                          ? 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                          : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Bangla Press Font */}
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
                  {isBn ? 'বাংলা প্রেস ফন্ট' : 'Bangla Press Font'}
                </label>
                <select
                  value={paperConfig.bangla_font || 'Kalpurush'}
                  onChange={(e) => setPaperConfig((p) => ({ ...p, bangla_font: e.target.value }))}
                  className={`w-full h-8 px-2.5 text-xs border rounded-md ${uiInput}`}
                >
                  {BANGLA_PRESS_FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {isBn ? f.labelBn : f.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              {/* Arabic Font */}
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
                  {isBn ? 'আরবি ফন্ট' : 'Arabic Font'}
                </label>
                <select
                  value={paperConfig.arabic_font || 'Amiri'}
                  onChange={(e) => setPaperConfig((p) => ({ ...p, arabic_font: e.target.value }))}
                  className={`w-full h-8 px-2.5 text-xs border rounded-md ${uiInput}`}
                >
                  {ARABIC_FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {isBn ? f.labelBn : f.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              {/* Paper Size */}
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${uiLabel}`}>
                  {isBn ? 'কাগজের মাপ' : 'Paper Size'}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['A4', 'Legal'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setPaperConfig((p) => ({ ...p, paper_size: sz }))}
                      className={`h-8 text-xs font-medium rounded border transition-colors ${
                        (paperConfig.paper_size || 'A4') === sz
                          ? isDark
                            ? 'bg-teal-600 text-white border-teal-600'
                            : 'bg-[#111827] text-white border-[#111827]'
                          : isDark
                          ? 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                          : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              {/* Sliders */}
              <div className="space-y-2 pt-1">
                <div>
                  <div className={`flex justify-between text-[11px] mb-0.5 tabular-nums ${uiLabel}`}>
                    <span>{isBn ? 'ফন্ট সাইজ' : 'Font Size'}</span>
                    <span>{locNum(paperConfig.font_size)}px</span>
                  </div>
                  <input
                    type="range"
                    min={11}
                    max={18}
                    step={1}
                    value={paperConfig.font_size}
                    onChange={(e) =>
                      setPaperConfig((p) => ({ ...p, font_size: Number(e.target.value) }))
                    }
                    className="w-full accent-[#0F766E]"
                  />
                </div>

                <div>
                  <div className={`flex justify-between text-[11px] mb-0.5 tabular-nums ${uiLabel}`}>
                    <span>{isBn ? 'লাইন স্পেস' : 'Line Height'}</span>
                    <span>{paperConfig.line_height.toFixed(1)}</span>
                  </div>
                  <input
                    type="range"
                    min={1.2}
                    max={1.9}
                    step={0.1}
                    value={paperConfig.line_height}
                    onChange={(e) =>
                      setPaperConfig((p) => ({ ...p, line_height: Number(e.target.value) }))
                    }
                    className="w-full accent-[#0F766E]"
                  />
                </div>

                <div>
                  <div className={`flex justify-between text-[11px] mb-0.5 tabular-nums ${uiLabel}`}>
                    <span>{isBn ? 'প্রশ্নের দূরত্ব' : 'Question Gap'}</span>
                    <span>{locNum(paperConfig.question_gap)}px</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={14}
                    step={1}
                    value={paperConfig.question_gap}
                    onChange={(e) =>
                      setPaperConfig((p) => ({ ...p, question_gap: Number(e.target.value) }))
                    }
                    className="w-full accent-[#0F766E]"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  // ------------------------------------------------------------------
  // MAIN RENDER
  // ------------------------------------------------------------------
  return (
    <div
      className={`h-full flex-1 min-h-0 w-full flex flex-col overflow-hidden select-none md:select-auto ${
        isDark ? 'bg-slate-950 text-slate-100' : 'bg-[#F3F4F6] text-[#111827]'
      }`}
    >
      {/* Dynamic @page size & exact color print rules */}
      <style>{`
        @media print {
          @page {
            size: ${paperConfig.paper_size === 'Legal' ? 'legal portrait' : 'A4 portrait'};
            margin: 10mm;
          }
          .qb-print-sheet,
          .qb-print-sheet * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          ${
            isBwMode
              ? `.qb-paper-sheet * {
                  color: #000000 !important;
                  border-color: #000000 !important;
                }`
              : ''
          }
        }
      `}</style>

      {/* DESKTOP TOP BAR (52px, minimal editorial workspace) */}
      <header
        className={`no-print hidden md:flex items-center justify-between gap-3 h-[52px] px-4 border-b shrink-0 z-30 ${uiSurface}`}
      >
        {/* Left: Back + Title */}
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <button
            type="button"
            onClick={onBack}
            className={`h-8 w-8 rounded-md border flex items-center justify-center transition-colors shrink-0 ${uiBtnSecondary}`}
            title={isBn ? 'ফিরে যান' : 'Back'}
          >
            <ArrowLeft size={16} />
          </button>
          <span className={`text-sm font-semibold whitespace-nowrap ${uiHeading}`}>
            {isBn ? 'প্রশ্নপত্র স্টুডিও' : 'Question Studio'}
          </span>
        </div>

        {/* Center: Visual Template Picker Trigger */}
        <button
          type="button"
          onClick={() => setShowDesignModal(true)}
          className={`h-8 px-3 rounded-lg border text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
            isDark
              ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
              : 'bg-[#F3F4F6] hover:bg-[#E5E7EB] border-[#E5E7EB] text-[#111827]'
          }`}
          title={isBn ? '৭টি ভিজ্যুয়াল টেমপ্লেট, রঙ ও সেট নির্বাচন করুন' : 'Open design & template picker'}
        >
          <span
            className="w-3 h-3 rounded-full shrink-0 border border-black/15"
            style={{ backgroundColor: effectiveAccent }}
          />
          <Palette size={13} className={isDark ? 'text-teal-400' : 'text-[#0F766E]'} />
          <span>{isBn ? 'ডিজাইন ও টেমপ্লেট' : 'Design & Templates'}</span>
          <span
            className={`text-[10.5px] font-medium px-1.5 py-0.5 rounded ${
              isDark ? 'bg-slate-700 text-slate-300' : 'bg-white text-gray-600 border border-gray-200'
            }`}
          >
            {isBn ? activeDesignMeta.labelBn : activeDesignMeta.labelEn}
          </span>
        </button>

        {/* Right: Undo/Redo, New Set, Answer Key, Save, Word, Primary Print/PDF */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleUndo}
            disabled={historyPast.length === 0}
            className={`h-8 w-8 rounded-md border flex items-center justify-center disabled:opacity-35 transition-colors ${uiBtnSecondary}`}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyFuture.length === 0}
            className={`h-8 w-8 rounded-md border flex items-center justify-center disabled:opacity-35 transition-colors ${uiBtnSecondary}`}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={14} />
          </button>

          <button
            type="button"
            onClick={() => {
              setShuffleSeed((s) => s + 1);
              showToast(isBn ? 'একই প্যাটার্নে নতুন প্রশ্ন সেট তৈরি হয়েছে' : 'New question set generated');
            }}
            className={`h-8 px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${uiBtnSecondary}`}
            title={isBn ? 'একই প্যাটার্নে নতুন প্রশ্ন সেট তৈরি করুন' : 'Generate new set'}
          >
            <RefreshCw size={13} />
            <span className="hidden xl:inline">{isBn ? 'নতুন সেট' : 'New Set'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAnswerKey((v) => !v)}
            className={`h-8 px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              showAnswerKey
                ? isDark
                  ? 'bg-teal-600 text-white border-teal-600'
                  : 'bg-[#111827] text-white border-[#111827]'
                : uiBtnSecondary
            }`}
            title={isBn ? 'উত্তরপত্র দেখুন / লুকান' : 'Toggle Answer Key'}
          >
            {showAnswerKey ? <EyeOff size={13} /> : <Eye size={13} />}
            <span className="hidden xl:inline">{isBn ? 'উত্তরপত্র' : 'Answers'}</span>
          </button>

          <button
            type="button"
            onClick={handleSavePaper}
            disabled={isSaving}
            className={`h-8 px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${uiBtnSecondary}`}
          >
            {isSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            <span>{isBn ? 'সেভ' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportWord}
            className={`h-8 px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${uiBtnSecondary}`}
          >
            <FileDown size={13} />
            <span>Word</span>
          </button>

          <button
            type="button"
            onClick={handlePrintPaper}
            className="h-8 px-3.5 rounded-md bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Printer size={14} />
            <span>{isBn ? 'প্রিন্ট / PDF' : 'Print / PDF'}</span>
          </button>
        </div>
      </header>

      {/* MOBILE TOP BAR (h-12) */}
      <header
        className={`no-print flex md:hidden items-center justify-between gap-2 h-12 px-3 border-b shrink-0 z-30 ${uiSurface}`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            className={`w-9 h-9 rounded-md flex items-center justify-center shrink-0 ${
              isDark ? 'text-slate-100 hover:bg-slate-800' : 'text-[#111827] hover:bg-gray-100'
            }`}
            aria-label="Back"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="min-w-0 flex-1">
            <div className={`text-xs font-semibold truncate ${uiHeading}`}>
              {paperConfig.subject_name || (isBn ? 'প্রশ্নপত্র স্টুডিও' : 'Question Studio')}
            </div>
            <div className={`text-[10px] truncate ${uiMuted}`}>
              {paperConfig.class_name} · {locNum(totalPaperMarks)} {isBn ? 'নম্বর' : 'Marks'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handlePrintPaper}
          className="h-8 px-3 rounded-md bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 whitespace-nowrap"
        >
          <Printer size={14} />
          <span>{isBn ? 'প্রিন্ট' : 'Print'}</span>
        </button>
      </header>

      {/* MOBILE DESIGN & SET STRIP (Directly below Mobile Top Bar when on Paper tab) */}
      {mobileTab === 'paper' && (
        <div className={`no-print flex md:hidden items-center justify-between gap-1.5 px-2.5 py-1.5 border-b shrink-0 ${uiSurface}`}>
          <button
            type="button"
            onClick={() => setShowDesignModal(true)}
            className={`flex-1 min-w-0 h-8 px-2.5 text-[11px] font-semibold rounded-md border flex items-center gap-1.5 truncate ${uiBtnSecondary}`}
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: effectiveAccent }}
            />
            <span className="truncate">
              {isBn ? `ডিজাইন: ${activeDesignMeta.labelBn}` : `Design: ${activeDesignMeta.labelEn}`}
            </span>
          </button>
          <button
            type="button"
            onClick={handleCycleQuestionSet}
            className={`h-8 px-2.5 text-[11px] font-semibold rounded-md border whitespace-nowrap shrink-0 ${
              isSetShuffled
                ? 'bg-[#0F766E] text-white border-[#0F766E]'
                : uiBtnSecondary
            }`}
          >
            {isSetShuffled
              ? isBn
                ? `সেট: ${activeSet}`
                : `Set: ${activeSet}`
              : isBn
              ? 'সেট: নেই'
              : 'Set: —'}
          </button>
          <button
            type="button"
            onClick={() => setMobileZoomFit((v) => !v)}
            className={`h-8 px-2 text-[10px] font-medium rounded-md border whitespace-nowrap shrink-0 ${uiBtnSecondary}`}
          >
            {mobileZoomFit ? '১০০%' : 'ফিট'}
          </button>
        </div>
      )}

      {/* WORKSPACE BODY */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* DESKTOP LEFT PANEL (310px, 2 clean tabs) */}
        <aside className={`no-print hidden lg:flex flex-col w-[310px] border-r shrink-0 h-full overflow-hidden ${uiSurface}`}>
          <div className={`grid grid-cols-2 border-b shrink-0 ${isDark ? 'border-slate-800' : 'border-[#E5E7EB]'}`}>
            <button
              type="button"
              onClick={() => setLeftTab('book')}
              className={`h-10 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                leftTab === 'book'
                  ? isDark
                    ? 'border-teal-400 text-teal-400'
                    : 'border-[#0F766E] text-[#0F766E]'
                  : isDark
                  ? 'border-transparent text-slate-400 hover:text-slate-100'
                  : 'border-transparent text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <BookOpen size={14} />
              <span>{isBn ? 'বই ও প্যাটার্ন' : 'Book & Pattern'}</span>
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('settings')}
              className={`h-10 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                leftTab === 'settings'
                  ? isDark
                    ? 'border-teal-400 text-teal-400'
                    : 'border-[#0F766E] text-[#0F766E]'
                  : isDark
                  ? 'border-transparent text-slate-400 hover:text-slate-100'
                  : 'border-transparent text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <SlidersHorizontal size={14} />
              <span>{isBn ? 'পেপার সেটিংস' : 'Paper Settings'}</span>
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
            {leftTab === 'book' ? renderBookAndPatternPanel() : renderSettingsPanel()}
          </div>
        </aside>

        {/* TABLET (md..lg) INLINE DRAWER TRIGGER OR FULL CANVAS + MOBILE TAB PANES */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          {/* Mobile Non-Paper Panes */}
          {isMobile && mobileTab === 'book' && (
            <div className={`no-print flex-1 min-h-0 overflow-y-auto pb-6 ${isDark ? 'bg-slate-900' : 'bg-white'}`}>
              {renderBookAndPatternPanel()}
            </div>
          )}

          {isMobile && mobileTab === 'settings' && (
            <div className={`no-print flex-1 min-h-0 overflow-y-auto pb-6 ${isDark ? 'bg-slate-900' : 'bg-white'}`}>
              {renderSettingsPanel()}
            </div>
          )}

          {/* CENTER LIVE PRINTABLE PAPER CANVAS */}
          <div
            className={`${
              isMobile && mobileTab !== 'paper' ? 'hidden print:block' : 'flex-1'
            } min-h-0 overflow-auto ${
              isDark ? 'bg-slate-950' : 'bg-[#F3F4F6]'
            } print:bg-white p-2.5 sm:p-5 md:p-6 print:p-0`}
          >
            {/* First-visit dismissible hint banner */}
            {showFirstVisitHint && (
              <div
                className={`no-print max-w-[794px] mx-auto mb-3 px-3 py-2 border rounded-lg flex items-center justify-between gap-2 text-xs ${
                  isDark
                    ? 'bg-teal-950/60 border-teal-800/70 text-teal-200'
                    : 'bg-teal-50 border-teal-200 text-teal-900'
                }`}
                style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
              >
                <span className="leading-snug">
                  {isBn
                    ? 'যেকোনো প্রশ্নে ক্লিক/হোভার করে ১ ক্লিকেই প্রশ্ন বদলাতে বা এডিট করতে পারবেন।'
                    : 'Click or hover any question to swap or edit it in one click.'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowFirstVisitHint(false);
                    try {
                      localStorage.setItem('qb_studio_hint_dismissed', '1');
                    } catch {
                      // ignore storage errors
                    }
                  }}
                  className={`p-1 rounded shrink-0 ${
                    isDark ? 'text-teal-300 hover:bg-teal-900/60' : 'text-teal-700 hover:bg-teal-100'
                  }`}
                  aria-label="Dismiss hint"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {/* Tablet Quick Controls (md only where lg sidebar is hidden) */}
            <div className={`no-print hidden md:flex lg:hidden items-center gap-2 mb-4 max-w-[794px] mx-auto p-2.5 rounded-lg border ${uiSurface}`}>
              <select
                value={selectedBoardId}
                onChange={(e) => {
                  setSelectedBoardId(e.target.value);
                  setSelectedClass('all');
                }}
                className={`h-8 px-2 text-xs border rounded flex-1 min-w-0 ${uiInput}`}
              >
                {boardOptions.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <select
                value={selectedBookId}
                onChange={(e) => setSelectedBookId(e.target.value)}
                className={`h-8 px-2 text-xs border rounded flex-1 min-w-0 ${uiInput}`}
              >
                {filteredBooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1 shrink-0">
                {MARKS_PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSelectedMarks(m)}
                    className={`h-8 px-2 text-xs font-medium rounded border ${
                      selectedMarks === m
                        ? 'bg-[#0F766E] text-white border-[#0F766E]'
                        : uiBtnSecondary
                    }`}
                  >
                    {locNum(m)}
                  </button>
                ))}
              </div>
            </div>

            {/* Clean Paper Action Bar (Directly Above Printable A4 Sheet) */}
            <div
              className={`no-print max-w-[794px] mx-auto mb-3 p-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${uiSurface}`}
              style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowDesignModal(true)}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${uiBtnSecondary}`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
                    style={{ backgroundColor: effectiveAccent }}
                  />
                  <Palette size={13} className={isDark ? 'text-teal-400' : 'text-[#0F766E]'} />
                  <span>{isBn ? 'ডিজাইন' : 'Design'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCycleQuestionSet}
                  title={isBn ? 'ক্লিক করে সেট পরিবর্তন করুন (নেই → ক → খ → গ → ঘ)' : 'Cycle question set'}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
                    isSetShuffled
                      ? 'bg-[#0F766E]/10 border-[#0F766E] text-[#0F766E] dark:bg-teal-950/70 dark:border-teal-500 dark:text-teal-300'
                      : uiBtnSecondary
                  }`}
                >
                  <span>
                    {isSetShuffled
                      ? isBn
                        ? `সেট: ${activeSet}`
                        : `Set: ${activeSet}`
                      : isBn
                      ? 'সেট: নেই'
                      : 'Set: —'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleManualPickFromBank}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${uiBtnSecondary}`}
                >
                  <Plus size={13} />
                  <span>{isBn ? 'প্রশ্ন যোগ/বদলান' : 'Add / Swap Q'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowUploaderModal(true)}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${uiBtnSecondary}`}
                >
                  <Upload size={13} className={isDark ? 'text-teal-400' : 'text-[#0F766E]'} />
                  <span>
                    {isSuperAdmin
                      ? isBn
                        ? 'প্রশ্ন যোগ / আপলোড'
                        : 'Upload Q'
                      : isBn
                      ? 'নিজস্ব প্রশ্ন যোগ'
                      : 'Add Custom Q'}
                  </span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                <button
                  type="button"
                  onClick={() => setShowOmrModal(true)}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${uiBtnSecondary}`}
                >
                  <FileCheck2 size={13} className={isDark ? 'text-teal-400' : 'text-[#0F766E]'} />
                  <span>{isBn ? 'OMR শিট' : 'OMR Sheet'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportWord}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${uiBtnSecondary}`}
                >
                  <FileDown size={13} />
                  <span>DOCX (Word)</span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintPaper}
                  className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <Printer size={13} />
                  <span>{isBn ? 'PDF / প্রিন্ট' : 'PDF / Print'}</span>
                </button>
              </div>
            </div>

            {/* Paper Outer Wrapper (handles mobile fit scale cleanly) */}
            <div
              className="mx-auto print:m-0"
              style={
                isMobile && mobileZoomFit
                  ? {
                      width: `${Math.round(paperBasePx * mobileScale)}px`,
                      overflow: 'visible',
                    }
                  : { maxWidth: '794px' }
              }
            >
              <div
                id="paperSheet"
                className={`qb-print-sheet qb-paper-sheet bg-white text-black relative print:shadow-none print:border-none print:ring-0 ${
                  isDark
                    ? 'ring-1 ring-slate-700 shadow-2xl shadow-black/60'
                    : 'shadow-sm border border-[#E5E7EB]'
                }`}
                style={{
                  width: `${paperBasePx}px`,
                  minHeight: paperConfig.paper_size === 'Legal' ? '1344px' : '1123px',
                  padding: activeDesign === 'madrasah_border' ? '10mm' : '14mm 15mm',
                  fontFamily: paperFontFamily,
                  transform: isMobile && mobileZoomFit ? `scale(${mobileScale})` : undefined,
                  transformOrigin: 'top left',
                }}
              >
                {/* Fast non-blocking loading skeleton when switching books */}
                {(isLoadingBooks || isLoadingBookContent) && (
                  <div className="no-print absolute inset-0 bg-white/85 z-30 flex flex-col items-center justify-center gap-2">
                    <Loader2 size={24} className="animate-spin text-[#0F766E]" />
                    <span
                      style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
                      className="text-xs font-medium text-gray-600"
                    >
                      {isBn ? 'প্রশ্নপত্র প্রস্তুত হচ্ছে...' : 'Preparing exam paper...'}
                    </span>
                  </div>
                )}

                {renderPaperSheetContent()}

                {/* Empty fallback if user deleted all sections */}
                {!isLoadingBooks && !isLoadingBookContent && sections.length === 0 && (
                  <div
                    className="no-print py-16 text-center text-gray-500 text-sm"
                    style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
                  >
                    {isBn
                      ? 'প্রশ্নপত্রে কোনো বিভাগ নেই। নিচের বাটন থেকে নতুন বিভাগ যোগ করুন।'
                      : 'No sections yet. Add a section below.'}
                  </div>
                )}

                {/* Bottom "+ নতুন বিভাগ যোগ করুন" Button & Popover (no-print) */}
                <div
                  className="no-print mt-6 pt-3 border-t border-dashed border-gray-200 flex justify-center relative"
                  style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
                >
                  <button
                    type="button"
                    onClick={() => setShowAddSectionMenu((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#111827] bg-white hover:bg-gray-50 border border-gray-300 rounded-md transition-colors"
                  >
                    <Plus size={14} />
                    <span>{isBn ? 'নতুন বিভাগ যোগ করুন' : 'Add New Section'}</span>
                  </button>

                  {showAddSectionMenu && (
                    <div
                      className={`absolute bottom-11 left-1/2 -translate-x-1/2 w-72 border rounded-lg shadow-lg z-40 py-1.5 text-left ${
                        isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-200'
                      }`}
                    >
                      <div
                        className={`px-3 py-1 text-[11px] font-semibold border-b flex items-center justify-between ${
                          isDark ? 'text-slate-300 border-slate-800' : 'text-gray-500 border-gray-100'
                        }`}
                      >
                        <span>{isBn ? 'বইয়ের অবশিষ্ট বিভাগসমূহ' : 'Available Book Categories'}</span>
                        <button
                          type="button"
                          onClick={() => setShowAddSectionMenu(false)}
                          className={isDark ? 'text-slate-400 hover:text-slate-200' : 'text-gray-400 hover:text-gray-700'}
                        >
                          <X size={13} />
                        </button>
                      </div>
                      <div className={`max-h-48 overflow-y-auto divide-y ${uiItemDivider}`}>
                        {remainingCategoriesToAdd.map((g) => (
                          <button
                            key={g.key}
                            type="button"
                            onClick={() => handleAddSectionFromGroup(g.key)}
                            className={`w-full px-3 py-2 text-xs flex items-center justify-between gap-2 text-left ${
                              isDark ? 'text-slate-200 hover:bg-slate-800' : 'text-gray-800 hover:bg-gray-50'
                            }`}
                          >
                            <span className="truncate">{g.displayTitle}</span>
                            <span className={`text-[11px] shrink-0 tabular-nums ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
                              {locNum(g.questions.length)}
                            </span>
                          </button>
                        ))}
                        {remainingCategoriesToAdd.length === 0 && (
                          <div className={`px-3 py-2 text-xs ${isDark ? 'text-slate-400' : 'text-gray-400'}`}>
                            {isBn ? 'সব বিভাগ ইতিমধ্যে যুক্ত আছে' : 'All categories already added'}
                          </div>
                        )}
                      </div>
                      <div className={`border-t pt-1 px-1.5 ${isDark ? 'border-slate-800' : 'border-gray-100'}`}>
                        <button
                          type="button"
                          onClick={() => handleAddSectionFromGroup('custom')}
                          className={`w-full px-2.5 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 ${
                            isDark ? 'text-teal-400 hover:bg-slate-800' : 'text-[#0F766E] hover:bg-teal-50'
                          }`}
                        >
                          <Plus size={13} />
                          <span>{isBn ? 'কাস্টম বিভাগ তৈরি করুন' : 'Create Custom Section'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* MOBILE STICKY BOTTOM NAVIGATION BAR (3 Clean Tabs: বই বাছুন | প্রশ্নপত্র | সেটিংস) */}
      <nav
        className={`no-print sticky bottom-0 grid md:hidden grid-cols-3 h-[60px] pb-[env(safe-area-inset-bottom,0px)] border-t shadow-[0_-2px_10px_rgba(0,0,0,0.04)] shrink-0 z-30 ${uiSurface}`}
      >
        <button
          type="button"
          onClick={() => setMobileTab('book')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors active:scale-95 ${
            mobileTab === 'book'
              ? isDark
                ? 'text-teal-400 bg-teal-950/40 border-t-2 border-teal-400'
                : 'text-[#0F766E] bg-teal-50/50 border-t-2 border-[#0F766E]'
              : isDark
              ? 'text-slate-400 border-t-2 border-transparent'
              : 'text-[#4B5563] border-t-2 border-transparent'
          }`}
        >
          <BookOpen size={18} />
          <span>{isBn ? 'বই বাছুন' : 'Books'}</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('paper')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors active:scale-95 ${
            mobileTab === 'paper'
              ? isDark
                ? 'text-teal-400 bg-teal-950/40 border-t-2 border-teal-400'
                : 'text-[#0F766E] bg-teal-50/50 border-t-2 border-[#0F766E]'
              : isDark
              ? 'text-slate-400 border-t-2 border-transparent'
              : 'text-[#4B5563] border-t-2 border-transparent'
          }`}
        >
          <FileText size={18} />
          <span>{isBn ? 'প্রশ্নপত্র' : 'Paper'}</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('settings')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors active:scale-95 ${
            mobileTab === 'settings'
              ? isDark
                ? 'text-teal-400 bg-teal-950/40 border-t-2 border-teal-400'
                : 'text-[#0F766E] bg-teal-50/50 border-t-2 border-[#0F766E]'
              : isDark
              ? 'text-slate-400 border-t-2 border-transparent'
              : 'text-[#4B5563] border-t-2 border-transparent'
          }`}
        >
          <SlidersHorizontal size={18} />
          <span>{isBn ? 'সেটিংস' : 'Settings'}</span>
        </button>
      </nav>

      {/* QUESTION BANK EXCHANGE / ADD DRAWER (Paginated at 25 items!) */}
      {pickerDrawer.open && (
        <div
          className="no-print fixed inset-0 z-[220] bg-black/50 flex justify-end items-end md:items-stretch"
          onClick={() => setPickerDrawer((p) => ({ ...p, open: false }))}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full md:w-[440px] h-[82dvh] md:h-full rounded-t-2xl md:rounded-none shadow-2xl border-l flex flex-col overflow-hidden ${uiSurface}`}
          >
            {/* Drawer Header */}
            <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${isDark ? 'border-slate-800' : 'border-[#E5E7EB]'}`}>
              <div className="min-w-0">
                <h3 className={`text-sm font-semibold truncate ${uiHeading}`}>
                  {pickerDrawer.mode === 'replace'
                    ? isBn
                      ? 'প্রশ্নব্যাংক থেকে প্রশ্ন বদলান'
                      : 'Replace Question from Bank'
                    : isBn
                    ? 'প্রশ্নব্যাংক থেকে প্রশ্ন যোগ করুন'
                    : 'Add Questions from Bank'}
                </h3>
                <p className={`text-[11px] truncate ${uiMuted}`}>
                  {pickerShowAllCategories
                    ? isBn
                      ? `সব ধরন (${locNum(pickerFilteredQuestions.length)}টি প্রশ্ন)`
                      : `All types (${pickerFilteredQuestions.length})`
                    : `${pickerDrawer.categoryLabel} (${locNum(pickerFilteredQuestions.length)})`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerDrawer((p) => ({ ...p, open: false }))}
                className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${
                  isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-gray-100 text-gray-600'
                }`}
              >
                <X size={16} />
              </button>
            </div>

            {/* Search & Category Scope Toggle */}
            <div
              className={`px-4 py-2.5 border-b space-y-2 shrink-0 ${
                isDark ? 'bg-slate-800/50 border-slate-800' : 'bg-gray-50 border-[#E5E7EB]'
              }`}
            >
              <div className="relative">
                <Search size={14} className={`absolute left-2.5 top-1/2 -translate-y-1/2 ${isDark ? 'text-slate-400' : 'text-gray-400'}`} />
                <input
                  type="text"
                  value={pickerSearch}
                  onChange={(e) => {
                    setPickerSearch(e.target.value);
                    setPickerLimit(DRAWER_PAGE_SIZE);
                  }}
                  placeholder={isBn ? 'প্রশ্ন খুঁজুন...' : 'Search questions...'}
                  className={`w-full h-8 pl-8 pr-3 text-xs border rounded-md ${uiInput}`}
                />
              </div>
              {/* NCTB Smart Filters Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                <select
                  value={filterFormat}
                  onChange={(e) => {
                    setFilterFormat(e.target.value);
                    setPickerLimit(DRAWER_PAGE_SIZE);
                  }}
                  className={`h-7 px-1.5 text-[11px] border rounded ${uiInput}`}
                  title={isBn ? 'প্রশ্নের ধরন' : 'Question Format'}
                >
                  <option value="all">{isBn ? 'ধরন: সব' : 'Format: All'}</option>
                  <option value="mcq">{isBn ? 'MCQ (বহুনির্বাচনী)' : 'MCQ'}</option>
                  <option value="cq">{isBn ? 'সৃজনশীল (CQ)' : 'CQ'}</option>
                  <option value="short">{isBn ? 'সংক্ষিপ্ত' : 'Short'}</option>
                  <option value="written">{isBn ? 'লিখিত' : 'Written'}</option>
                </select>
                <select
                  value={filterCognitive}
                  onChange={(e) => {
                    setFilterCognitive(e.target.value);
                    setPickerLimit(DRAWER_PAGE_SIZE);
                  }}
                  className={`h-7 px-1.5 text-[11px] border rounded ${uiInput}`}
                  title={isBn ? 'দক্ষতার স্তর' : 'Cognitive Level'}
                >
                  <option value="all">{isBn ? 'স্তর: সব' : 'Level: All'}</option>
                  <option value="knowledge">{isBn ? 'জ্ঞানমূলক' : 'Knowledge'}</option>
                  <option value="comprehension">{isBn ? 'অনুধাবন' : 'Comprehension'}</option>
                  <option value="application">{isBn ? 'প্রয়োগ' : 'Application'}</option>
                  <option value="higher_order">{isBn ? 'উচ্চতর দক্ষতা' : 'Higher Order'}</option>
                </select>
                <select
                  value={filterSourceType}
                  onChange={(e) => {
                    setFilterSourceType(e.target.value);
                    setPickerLimit(DRAWER_PAGE_SIZE);
                  }}
                  className={`h-7 px-1.5 text-[11px] border rounded ${uiInput}`}
                  title={isBn ? 'উৎস' : 'Source'}
                >
                  <option value="all">{isBn ? 'উৎস: সব' : 'Source: All'}</option>
                  <option value="textbook">{isBn ? 'পাঠ্যবই' : 'Textbook'}</option>
                  <option value="board">{isBn ? 'বোর্ড প্রশ্ন' : 'Board'}</option>
                  <option value="top_institution">{isBn ? 'শীর্ষ প্রতিষ্ঠান' : 'Top School'}</option>
                  <option value="custom">{isBn ? 'নিজস্ব প্রশ্ন' : 'Custom'}</option>
                </select>
                {availableSourceNames.length > 0 && (
                  <select
                    value={filterSourceName}
                    onChange={(e) => {
                      setFilterSourceName(e.target.value);
                      setPickerLimit(DRAWER_PAGE_SIZE);
                    }}
                    className={`h-7 px-1.5 text-[11px] border rounded ${uiInput}`}
                  >
                    <option value="all">{isBn ? 'বোর্ড/স্কুল: সব' : 'Name: All'}</option>
                    {availableSourceNames.map((sn) => (
                      <option key={sn} value={sn}>
                        {sn}
                      </option>
                    ))}
                  </select>
                )}
                {availableExamYears.length > 0 && (
                  <select
                    value={filterYear}
                    onChange={(e) => {
                      setFilterYear(e.target.value);
                      setPickerLimit(DRAWER_PAGE_SIZE);
                    }}
                    className={`h-7 px-1.5 text-[11px] border rounded ${uiInput}`}
                  >
                    <option value="all">{isBn ? 'সাল: সব' : 'Year: All'}</option>
                    {availableExamYears.map((yr) => (
                      <option key={yr} value={String(yr)}>
                        {isBn ? toBnNum(yr) : yr}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={filterDifficulty}
                  onChange={(e) => {
                    setFilterDifficulty(e.target.value);
                    setPickerLimit(DRAWER_PAGE_SIZE);
                  }}
                  className={`h-7 px-1.5 text-[11px] border rounded ${uiInput}`}
                >
                  <option value="all">{isBn ? 'কঠিন্য: সব' : 'Difficulty: All'}</option>
                  <option value="easy">{isBn ? 'সহজ' : 'Easy'}</option>
                  <option value="medium">{isBn ? 'মধ্যম' : 'Medium'}</option>
                  <option value="hard">{isBn ? 'কঠিন' : 'Hard'}</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className={`flex items-center gap-1.5 text-xs cursor-pointer ${isDark ? 'text-slate-300' : 'text-gray-700'}`}>
                  <input
                    type="checkbox"
                    checked={pickerShowAllCategories}
                    onChange={(e) => {
                      setPickerShowAllCategories(e.target.checked);
                      setPickerLimit(DRAWER_PAGE_SIZE);
                    }}
                    className="accent-[#0F766E]"
                  />
                  <span>{isBn ? 'সব ধরন দেখুন' : 'Show all categories'}</span>
                </label>
                {pickerDrawer.mode === 'add' && pickerSelectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={handlePickerAddSelectedBatch}
                    className="px-2.5 py-1 text-xs font-medium bg-[#0F766E] text-white rounded hover:bg-[#115E59]"
                  >
                    {isBn
                      ? `নির্বাচিত ${toBnNum(pickerSelectedIds.size)}টি যোগ করুন`
                      : `Add ${pickerSelectedIds.size} Selected`}
                  </button>
                )}
              </div>
            </div>

            {/* Paginated Question List (max pickerLimit rows) */}
            <div className={`flex-1 min-h-0 overflow-y-auto divide-y ${uiItemDivider}`}>
              {pickerFilteredQuestions.length === 0 ? (
                <div className={`p-8 text-center text-xs ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
                  {isBn ? 'কোনো প্রশ্ন পাওয়া যায়নি।' : 'No matching questions found.'}
                </div>
              ) : (
                <>
                  {pickerFilteredQuestions.slice(0, pickerLimit).map((q) => {
                    const isUsed = usedOriginalIds.has(q.id);
                    const isChecked = pickerSelectedIds.has(q.id);
                    return (
                      <div
                        key={q.id}
                        className={`p-3 flex items-start gap-2.5 transition-colors ${
                          isDark ? 'hover:bg-slate-800/70' : 'hover:bg-gray-50'
                        } ${isUsed ? 'opacity-65' : ''}`}
                      >
                        {pickerDrawer.mode === 'add' && (
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              setPickerSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(q.id)) next.delete(q.id);
                                else next.add(q.id);
                                return next;
                              });
                            }}
                            className="mt-1 accent-[#0F766E] shrink-0"
                          />
                        )}
                        <div
                          onClick={() => handlePickerSelectSingle(q)}
                          className="flex-1 min-w-0 cursor-pointer"
                        >
                          <div className={`text-xs leading-relaxed break-words ${uiHeading}`}>
                            {q.question_format === 'cq' && q.cq_stem
                              ? q.cq_stem
                              : q.question_text}
                          </div>
                          {q.options && q.options.length > 0 && (
                            <div className={`mt-1 text-[11px] flex flex-wrap gap-x-3 ${uiLabel}`}>
                              {q.options.map((o, oi) => (
                                <span key={oi}>
                                  ({toBnNum(oi + 1)}) {o}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className={`mt-1 text-[11px] flex flex-wrap items-center gap-1.5 ${isDark ? 'text-slate-400' : 'text-gray-400'}`}>
                            <span className="truncate">{q.category_type}</span>
                            {q.cognitive_level && COGNITIVE_LABELS[q.cognitive_level] && (
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-700'}`}>
                                {isBn ? COGNITIVE_LABELS[q.cognitive_level].bn : COGNITIVE_LABELS[q.cognitive_level].en}
                              </span>
                            )}
                            {q.difficulty && DIFFICULTY_LABELS[q.difficulty] && (
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${isDark ? 'bg-amber-950/50 text-amber-300' : 'bg-amber-50 text-amber-700'}`}>
                                {isBn ? DIFFICULTY_LABELS[q.difficulty].bn : DIFFICULTY_LABELS[q.difficulty].en}
                              </span>
                            )}
                            {formatQuestionSourceTag(q, lang) && (
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${isDark ? 'bg-teal-950/50 text-teal-300' : 'bg-teal-50 text-teal-700'}`}>
                                {formatQuestionSourceTag(q, lang)}
                              </span>
                            )}
                            {q.source_type && !q.source_name && SOURCE_TYPE_LABELS[q.source_type] && (
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
                                {isBn ? SOURCE_TYPE_LABELS[q.source_type].bn : SOURCE_TYPE_LABELS[q.source_type].en}
                              </span>
                            )}
                            {isUsed && (
                              <>
                                <span>·</span>
                                <span className={`font-medium ${isDark ? 'text-teal-400' : 'text-[#0F766E]'}`}>
                                  {isBn ? 'প্রশ্নপত্রে আছে' : 'On paper'}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handlePickerSelectSingle(q)}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded border shrink-0 whitespace-nowrap ${
                            isDark
                              ? 'border-slate-600 bg-slate-800 text-slate-200 hover:border-teal-400 hover:text-teal-300'
                              : 'border-gray-300 bg-white text-gray-800 hover:border-[#0F766E] hover:text-[#0F766E]'
                          }`}
                        >
                          {pickerDrawer.mode === 'replace'
                            ? isBn
                              ? 'বসান'
                              : 'Use'
                            : isBn
                            ? 'যোগ'
                            : 'Add'}
                        </button>
                      </div>
                    );
                  })}

                  {pickerFilteredQuestions.length > pickerLimit && (
                    <div className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => setPickerLimit((l) => l + DRAWER_PAGE_SIZE)}
                        className={`px-4 py-1.5 text-xs font-medium rounded-md ${
                          isDark
                            ? 'text-teal-300 bg-teal-950/60 hover:bg-teal-900/60'
                            : 'text-[#0F766E] bg-teal-50 hover:bg-teal-100'
                        }`}
                      >
                        {isBn
                          ? `আরও দেখুন (বাকি ${toBnNum(pickerFilteredQuestions.length - pickerLimit)}টি)`
                          : `Load More (${pickerFilteredQuestions.length - pickerLimit} left)`}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SAVED PAPERS MODAL */}
      {showSavedModal && (
        <div
          className="no-print fixed inset-0 z-[230] bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowSavedModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg rounded-xl shadow-xl border overflow-hidden flex flex-col max-h-[80dvh] ${uiSurface}`}
          >
            <div className={`px-4 py-3 border-b flex items-center justify-between ${isDark ? 'border-slate-800' : 'border-[#E5E7EB]'}`}>
              <h3 className={`text-sm font-semibold ${uiHeading}`}>
                {isBn ? 'সংরক্ষিত প্রশ্নপত্রসমূহ' : 'Saved Exam Papers'}
              </h3>
              <button
                type="button"
                onClick={() => setShowSavedModal(false)}
                className={`w-8 h-8 rounded-md flex items-center justify-center ${
                  isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-gray-100 text-gray-500'
                }`}
              >
                <X size={16} />
              </button>
            </div>
            <div className={`flex-1 overflow-y-auto divide-y ${uiItemDivider}`}>
              {savedPapers.length === 0 ? (
                <div className={`p-8 text-center text-xs ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
                  {isBn
                    ? 'এখনো কোনো প্রশ্নপত্র সংরক্ষণ করা হয়নি।'
                    : 'No saved papers yet.'}
                </div>
              ) : (
                savedPapers.map((p) => (
                  <div
                    key={p.id}
                    className={`px-4 py-3 flex items-center justify-between gap-3 ${
                      isDark ? 'hover:bg-slate-800/70' : 'hover:bg-gray-50'
                    }`}
                  >
                    <div
                      onClick={() => handleLoadSavedPaper(p)}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      <div className={`text-xs font-semibold truncate ${uiHeading}`}>
                        {p.title || p.subject_name}
                      </div>
                      <div className={`text-[11px] mt-0.5 ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
                        {p.class_name} · {locNum(p.total_marks)} {isBn ? 'নম্বর' : 'Marks'} ·{' '}
                        {p.time_duration}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleLoadSavedPaper(p)}
                        className={`px-2.5 py-1 text-xs font-medium border rounded ${
                          isDark
                            ? 'text-teal-300 border-teal-700 bg-teal-950/60 hover:bg-teal-900/60'
                            : 'text-[#0F766E] border-teal-200 bg-teal-50/70 hover:bg-teal-50'
                        }`}
                      >
                        {isBn ? 'খুলুন' : 'Open'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSavedPaper(p.id)}
                        className={`p-1.5 text-red-500 rounded ${
                          isDark ? 'hover:bg-red-950/60' : 'hover:bg-red-50'
                        }`}
                        title={isBn ? 'মুছুন' : 'Delete'}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* PRO UPGRADE MODAL (Preserved intact) */}
      {showProModal && (
        <div
          className="no-print fixed inset-0 z-[250] bg-black/55 flex items-center justify-center p-4"
          onClick={() => setShowProModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm rounded-xl p-6 shadow-2xl border text-center space-y-4 ${uiSurface}`}
          >
            <div
              className={`w-11 h-11 rounded-full mx-auto flex items-center justify-center ${
                isDark ? 'bg-amber-950/70 text-amber-400' : 'bg-amber-50 text-amber-600'
              }`}
            >
              <Crown size={22} />
            </div>
            <div className="space-y-1">
              <h3 className={`text-base font-semibold ${uiHeading}`}>
                {isBn ? 'প্রো সাবস্ক্রিপশন প্রয়োজন' : 'Pro Subscription Required'}
              </h3>
              <p className={`text-xs leading-relaxed ${uiMuted}`}>
                {isBn
                  ? `${proModalReason || 'এই সুবিধাটি'} ব্যবহার করতে আপনার প্রতিষ্ঠানের সাবস্ক্রিপশন সক্রিয় করুন।`
                  : 'Please activate your institution subscription to print, export, or save question papers.'}
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowProModal(false)}
                className={`flex-1 h-9 text-xs font-medium border rounded-md ${uiBtnSecondary}`}
              >
                {isBn ? 'পরে দেখব' : 'Later'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowProModal(false);
                  onUpgradeClick?.();
                }}
                className="flex-1 h-9 text-xs font-semibold bg-[#0F766E] text-white rounded-md hover:bg-[#115E59]"
              >
                {isBn ? 'আপগ্রেড করুন' : 'Upgrade'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VISUAL TEMPLATE PICKER MODAL (7 CSS/SVG Paper Preview Cards + Color/Logo/Set Controls) */}
      {showDesignModal && (
        <div
          className="no-print fixed inset-0 z-[220] bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
          onClick={() => setShowDesignModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-3xl max-h-[90vh] rounded-xl shadow-2xl border flex flex-col overflow-hidden ${uiSurface}`}
            style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
          >
            {/* Modal Header */}
            <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${uiDivider}`}>
              <div className="flex items-center gap-2 min-w-0">
                <Palette size={17} className={isDark ? 'text-teal-400' : 'text-[#0F766E]'} />
                <div className="min-w-0">
                  <h3 className={`text-sm font-bold truncate ${uiHeading}`}>
                    {isBn ? 'ডিজাইন ও টেমপ্লেট' : 'Design & Templates'}
                  </h3>
                  <p className={`text-[11px] truncate ${uiMuted}`}>
                    {isBn
                      ? 'টেমপ্লেট, রঙ, লোগো ও প্রশ্নের সেট পরিবর্তন করুন — প্রশ্ন অক্ষত থাকবে'
                      : 'Switch templates, accent color, logo, and set without losing edits'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDesignModal(false)}
                className={`p-1.5 rounded-md transition-colors shrink-0 ${
                  isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-white' : 'text-gray-500 hover:bg-gray-100'
                }`}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
              {/* 3-Column Grid of 7 Pure CSS/SVG Paper Preview Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {LAYOUT_DESIGNS.map((tpl) => {
                  const isSelected = activeDesign === tpl.id;
                  const previewAccent = isBwMode ? '#111827' : paperConfig.accent_color || '#0F766E';
                  const solidBanner = tpl.id === 'color_banner' && !isBwMode;

                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleSwitchDesign(tpl.id)}
                      className={`group relative rounded-xl p-2 border text-left transition-all flex flex-col gap-2 ${
                        isSelected
                          ? isDark
                            ? 'ring-2 ring-teal-500 border-teal-500 bg-teal-950/30'
                            : 'ring-2 ring-[#0F766E] border-[#0F766E] bg-teal-50/40'
                          : isDark
                          ? 'border-slate-700 bg-slate-800/70 hover:border-slate-500'
                          : 'border-gray-200 bg-gray-50/70 hover:border-gray-400'
                      }`}
                    >
                      {isSelected && (
                        <span className="absolute top-1.5 right-1.5 z-10 w-5 h-5 rounded-full bg-[#0F766E] text-white flex items-center justify-center shadow-sm">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}

                      {/* Miniature Pure CSS Paper Sheet */}
                      <div className="w-full h-[108px] bg-white rounded border border-gray-200 p-2 overflow-hidden flex flex-col shadow-xs">
                        {tpl.id === 'standard' && (
                          <>
                            <div className="flex flex-col items-center gap-1 pb-1.5 border-b-[1.5px] border-black">
                              <div className="h-1.5 w-16 bg-black rounded-full" />
                              <div className="h-1 w-10 bg-gray-400 rounded-full" />
                              <div className="h-1 w-12 bg-gray-700 rounded-full" />
                            </div>
                            <div className="flex justify-between mt-1.5 mb-1.5">
                              <div className="h-1 w-9 bg-gray-500 rounded-full" />
                              <div className="h-1 w-7 bg-gray-500 rounded-full" />
                            </div>
                            <div className="space-y-1.5 flex-1">
                              <div className="h-1 w-full bg-gray-300 rounded-full" />
                              <div className="h-1 w-5/6 bg-gray-300 rounded-full" />
                              <div className="h-1 w-11/12 bg-gray-200 rounded-full" />
                              <div className="h-1 w-4/5 bg-gray-300 rounded-full" />
                            </div>
                          </>
                        )}

                        {tpl.id === 'box_header' && (
                          <>
                            <div
                              className="rounded border overflow-hidden mb-1.5"
                              style={{ borderColor: previewAccent }}
                            >
                              <div className="p-1.5 flex items-center gap-1.5">
                                <div className="w-4 h-4 rounded-full bg-gray-200 shrink-0" />
                                <div className="flex-1 flex flex-col items-center gap-1">
                                  <div
                                    className="h-1.5 w-14 rounded-full"
                                    style={{ backgroundColor: previewAccent }}
                                  />
                                  <div className="h-1 w-10 bg-gray-400 rounded-full" />
                                </div>
                              </div>
                              <div
                                className="grid grid-cols-3 border-t h-2.5"
                                style={{
                                  borderColor: previewAccent,
                                  backgroundColor: isBwMode ? '#e5e7eb' : `${previewAccent}22`,
                                }}
                              >
                                <div className="border-r" style={{ borderColor: `${previewAccent}44` }} />
                                <div className="border-r" style={{ borderColor: `${previewAccent}44` }} />
                                <div />
                              </div>
                            </div>
                            <div className="space-y-1.5 flex-1">
                              <div className="h-1 w-full bg-gray-300 rounded-full" />
                              <div className="h-1 w-11/12 bg-gray-200 rounded-full" />
                              <div className="h-1 w-4/5 bg-gray-300 rounded-full" />
                            </div>
                          </>
                        )}

                        {tpl.id === 'color_banner' && (
                          <>
                            <div
                              className="rounded px-1.5 py-2 flex items-center gap-1.5 mb-1.5"
                              style={
                                solidBanner
                                  ? { backgroundColor: previewAccent }
                                  : { backgroundColor: '#ffffff', border: '1.5px solid #000000' }
                              }
                            >
                              <div
                                className="w-4 h-4 rounded shrink-0"
                                style={{ backgroundColor: solidBanner ? '#ffffff' : '#e5e7eb' }}
                              />
                              <div className="flex-1 flex flex-col items-center gap-1">
                                <div
                                  className="h-1.5 w-14 rounded-full"
                                  style={{ backgroundColor: solidBanner ? '#ffffff' : '#111827' }}
                                />
                                <div
                                  className="h-1 w-9 rounded-full"
                                  style={{
                                    backgroundColor: solidBanner ? 'rgba(255,255,255,0.7)' : '#6b7280',
                                  }}
                                />
                              </div>
                            </div>
                            <div
                              className="h-1 w-full mb-1.5"
                              style={{ backgroundColor: previewAccent, opacity: 0.6 }}
                            />
                            <div className="space-y-1.5 flex-1">
                              <div className="h-1 w-full bg-gray-300 rounded-full" />
                              <div className="h-1 w-5/6 bg-gray-300 rounded-full" />
                              <div className="h-1 w-11/12 bg-gray-200 rounded-full" />
                            </div>
                          </>
                        )}

                        {tpl.id === 'two_col_press' && (
                          <>
                            <div className="flex items-start justify-between gap-1 pb-1 border-b border-black mb-1.5">
                              <div className="w-3 h-3 rounded-full bg-gray-200 shrink-0" />
                              <div className="flex-1 flex flex-col items-center gap-0.5">
                                <div className="h-1.5 w-14 bg-black rounded-full" />
                                <div className="h-1 w-9 bg-gray-400 rounded-full" />
                              </div>
                              <div
                                className="w-5 h-3.5 border shrink-0"
                                style={{ borderColor: previewAccent }}
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-1.5 flex-1">
                              <div className="space-y-1.5 pr-1 border-r border-black">
                                <div className="h-1 w-full bg-gray-300 rounded-full" />
                                <div className="h-1 w-4/5 bg-gray-300 rounded-full" />
                                <div className="h-1 w-full bg-gray-200 rounded-full" />
                                <div className="h-1 w-3/4 bg-gray-300 rounded-full" />
                              </div>
                              <div className="space-y-1.5">
                                <div className="h-1 w-full bg-gray-300 rounded-full" />
                                <div className="h-1 w-5/6 bg-gray-200 rounded-full" />
                                <div className="h-1 w-full bg-gray-300 rounded-full" />
                                <div className="h-1 w-2/3 bg-gray-300 rounded-full" />
                              </div>
                            </div>
                          </>
                        )}

                        {tpl.id === 'model_test' && (
                          <>
                            <div
                              className="rounded border-[1.5px] p-1.5 flex items-center justify-between gap-1 mb-1"
                              style={{ borderColor: previewAccent }}
                            >
                              <div className="space-y-1 flex-1">
                                <div
                                  className="h-1.5 w-14 rounded-full"
                                  style={{ backgroundColor: previewAccent }}
                                />
                                <div className="h-1 w-10 bg-gray-400 rounded-full" />
                              </div>
                              <div
                                className="px-1.5 py-0.5 rounded-full text-[7px] font-bold"
                                style={
                                  isBwMode
                                    ? { border: '1px solid #000', color: '#000' }
                                    : { backgroundColor: previewAccent, color: '#fff' }
                                }
                              >
                                সেট ক
                              </div>
                            </div>
                            <div
                              className="h-3 rounded border mb-1.5 flex items-center px-1 gap-1"
                              style={{
                                borderColor: isBwMode ? '#000' : `${previewAccent}55`,
                                backgroundColor: isBwMode ? '#fff' : `${previewAccent}0f`,
                              }}
                            >
                              <div className="h-0.5 flex-1 bg-gray-400" />
                              <div className="h-0.5 w-4 bg-gray-400" />
                            </div>
                            <div className="space-y-1.5 flex-1">
                              <div className="h-1 w-full bg-gray-300 rounded-full" />
                              <div className="h-1 w-5/6 bg-gray-300 rounded-full" />
                            </div>
                          </>
                        )}

                        {tpl.id === 'madrasah_border' && (
                          <div className="border-[1.5px] border-black p-[2px] flex-1 flex flex-col">
                            <div className="border border-black p-1.5 flex-1 flex flex-col">
                              <div className="flex flex-col items-center gap-0.5 mb-1">
                                <div className="h-1 w-8 bg-gray-600 rounded-full" />
                                <div className="h-1.5 w-14 bg-black rounded-full" />
                              </div>
                              <div className="grid grid-cols-4 border border-black h-2.5 mb-1.5">
                                <div className="border-r border-black" />
                                <div className="border-r border-black" />
                                <div className="border-r border-black" />
                                <div />
                              </div>
                              <div className="space-y-1.5 flex-1">
                                <div className="h-1 w-full bg-gray-300 rounded-full" />
                                <div className="h-1 w-5/6 bg-gray-300 rounded-full" />
                                <div className="h-1 w-4/5 bg-gray-200 rounded-full" />
                              </div>
                            </div>
                          </div>
                        )}

                        {tpl.id === 'minimal_clear' && (
                          <>
                            <div
                              className="border-t-[2.5px] pt-1.5 pb-1.5 border-b border-gray-200 flex items-center justify-between gap-2 mb-2"
                              style={{ borderTopColor: previewAccent }}
                            >
                              <div
                                className="pl-1.5 border-l-2 space-y-1"
                                style={{ borderLeftColor: previewAccent }}
                              >
                                <div className="h-1.5 w-14 bg-black rounded-full" />
                                <div className="h-1 w-9 bg-gray-400 rounded-full" />
                              </div>
                              <div className="space-y-1 flex flex-col items-end">
                                <div
                                  className="h-1 w-8 rounded-full"
                                  style={{ backgroundColor: previewAccent }}
                                />
                                <div className="h-1 w-6 bg-gray-300 rounded-full" />
                              </div>
                            </div>
                            <div className="space-y-1.5 flex-1">
                              <div className="flex items-center gap-1">
                                <div
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: previewAccent }}
                                />
                                <div className="h-1 w-full bg-gray-300 rounded-full" />
                              </div>
                              <div className="h-1 w-5/6 bg-gray-200 rounded-full ml-2.5" />
                              <div className="flex items-center gap-1">
                                <div
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: previewAccent }}
                                />
                                <div className="h-1 w-11/12 bg-gray-300 rounded-full" />
                              </div>
                            </div>
                          </>
                        )}
                      </div>

                      {/* Card Title */}
                      <div className="px-0.5">
                        <div className={`text-xs font-bold leading-snug ${uiHeading}`}>
                          {isBn ? tpl.labelBn : tpl.labelEn}
                        </div>
                        <div className={`text-[10px] leading-snug line-clamp-2 ${uiMuted}`}>
                          {tpl.descBn}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Customization Controls Directly Below Template Cards */}
              <div className={`pt-4 border-t space-y-4 ${uiDivider}`}>
                {/* 1. Accent Color Swatches + 1-Click B&W Mode Toggle */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                  <div>
                    <div className={`text-xs font-bold ${uiHeading}`}>
                      {isBn ? 'রঙ (হেডার, বর্ডার ও নম্বরের জন্য)' : 'Accent Color (Headers, Borders & Numbers)'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      {ACCENT_COLOR_PRESETS.map((swatch) => {
                        const activeSwatch =
                          !isBwMode && (paperConfig.accent_color || '#0F766E') === swatch.id;
                        return (
                          <button
                            key={swatch.id}
                            type="button"
                            onClick={() =>
                              setPaperConfig((p) => ({
                                ...p,
                                accent_color: swatch.id,
                                print_bw_mode: false,
                              }))
                            }
                            title={isBn ? swatch.labelBn : swatch.labelEn}
                            aria-label={isBn ? swatch.labelBn : swatch.labelEn}
                            className={`w-7 h-7 rounded-full flex items-center justify-center transition-transform hover:scale-105 ${
                              activeSwatch
                                ? 'ring-2 ring-offset-2 ring-[#0F766E] scale-105'
                                : 'ring-1 ring-black/15'
                            }`}
                            style={{ backgroundColor: swatch.id }}
                          >
                            {activeSwatch && <Check size={13} className="text-white" strokeWidth={3} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPaperConfig((p) => ({ ...p, print_bw_mode: !p.print_bw_mode }))
                    }
                    className={`h-9 px-3.5 rounded-lg border text-xs font-semibold flex items-center gap-2 whitespace-nowrap self-start sm:self-end transition-colors ${
                      isBwMode
                        ? isDark
                          ? 'bg-slate-100 text-slate-900 border-slate-100'
                          : 'bg-[#111827] text-white border-[#111827]'
                        : uiBtnSecondary
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded-full border ${
                        isBwMode ? 'bg-black border-white' : 'bg-white border-black'
                      }`}
                    />
                    <span>{isBn ? 'সাদা-কালো মোড' : 'B&W Print Mode'}</span>
                  </button>
                </div>

                {/* 2. Institution Logo Toggle & 3. Question Set Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Show Logo Toggle */}
                  <div className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 ${uiCard}`}>
                    <div className="min-w-0">
                      <div className={`text-xs font-bold ${uiHeading}`}>
                        {isBn ? 'প্রতিষ্ঠানের লোগো দেখান' : 'Show Institution Logo'}
                      </div>
                      <div className={`text-[10.5px] truncate ${uiMuted}`}>
                        {madrasah?.logo_url
                          ? isBn
                            ? 'হেডারের পাশে প্রতিষ্ঠানের লোগো যুক্ত হবে'
                            : 'Displays your logo in the header'
                          : isBn
                          ? 'সেটিংস থেকে লোগো আপলোড করুন'
                          : 'Upload a logo in Settings first'}
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(paperConfig.show_logo)}
                      onClick={() =>
                        setPaperConfig((p) => ({ ...p, show_logo: !p.show_logo }))
                      }
                      className={`w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 ${
                        paperConfig.show_logo ? 'bg-[#0F766E]' : isDark ? 'bg-slate-600' : 'bg-gray-300'
                      }`}
                    >
                      <span
                        className={`block w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
                          paperConfig.show_logo ? 'translate-x-4.5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {/* 4-Set Question Shuffler Pills */}
                  <div className={`px-3.5 py-2.5 rounded-xl border space-y-1.5 ${uiCard}`}>
                    <div className={`text-xs font-bold ${uiHeading}`}>
                      {isBn ? 'প্রশ্নের সেট (অটো শাফল)' : 'Question Set (Auto Shuffle)'}
                    </div>
                    <div className="grid grid-cols-5 gap-1">
                      {QUESTION_SET_OPTIONS.map((opt) => {
                        const isSetActive = activeSet === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleSelectQuestionSet(opt.id)}
                            className={`h-7 rounded-md text-xs font-semibold border transition-colors ${
                              isSetActive
                                ? 'bg-[#0F766E] text-white border-[#0F766E]'
                                : isDark
                                ? 'bg-slate-900 border-slate-600 text-slate-200 hover:bg-slate-700'
                                : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                            }`}
                          >
                            {isBn ? opt.labelBn : opt.labelEn}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className={`px-4 py-3 border-t flex items-center justify-between gap-2 shrink-0 ${uiDivider}`}>
              <div className={`text-[11px] truncate ${uiMuted}`}>
                {isBn
                  ? `নির্বাচিত: ${activeDesignMeta.labelBn}${isSetShuffled ? ` • সেট: ${activeSet}` : ''}${isBwMode ? ' • সাদা-কালো' : ''}`
                  : `Selected: ${activeDesignMeta.labelEn}${isSetShuffled ? ` • Set: ${activeSet}` : ''}${isBwMode ? ' • B&W' : ''}`}
              </div>
              <button
                type="button"
                onClick={() => setShowDesignModal(false)}
                className="h-9 px-5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold shrink-0"
              >
                {isBn ? 'সম্পন্ন' : 'Done'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PRINT-READY A4 OMR SHEET MODAL */}
      <OmrSheetModal
        open={showOmrModal}
        onClose={() => setShowOmrModal(false)}
        madrasah={madrasah}
        paperConfig={paperConfig}
        sections={displayedSections}
        lang={lang}
        isDark={isDark}
      />

      {/* SUPER ADMIN / INSTITUTION QUESTION UPLOADER MODAL */}
      <QuestionUploaderModal
        open={showUploaderModal}
        onClose={() => setShowUploaderModal(false)}
        books={books}
        initialBookId={selectedBookId}
        initialBoardId={selectedBoardId !== 'all' ? selectedBoardId : undefined}
        institutionId={isSuperAdmin ? undefined : madrasah?.id}
        isSuperAdmin={isSuperAdmin}
        lang={lang}
        isDark={isDark}
        onUploaded={(bookId, count) => {
          QuestionBankService.clearBookQuestionsCache(bookId);
          setBooks((prev) =>
            prev.map((b) =>
              b.id === bookId
                ? { ...b, total_questions: (b.total_questions || 0) + count }
                : b
            )
          );
          if (bookId === selectedBookId) {
            setBookReloadTick((t) => t + 1);
          } else {
            setSelectedBookId(bookId);
          }
          showToast(
            isBn
              ? `${toBnNum(count)}টি প্রশ্ন সফলভাবে যোগ হয়েছে`
              : `${count} question(s) added`
          );
        }}
      />

      {/* SUBTLE TOAST NOTIFICATION */}
      {toastMsg && (
        <div
          className={`no-print fixed bottom-16 md:bottom-5 left-1/2 -translate-x-1/2 z-[240] px-3.5 py-2 rounded-lg shadow-lg text-xs font-medium flex items-center gap-2 whitespace-nowrap ${
            isDark ? 'bg-slate-800 text-slate-100 border border-slate-700' : 'bg-[#111827] text-white'
          }`}
        >
          <Check size={14} className="text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
};

export default QuestionBuilderStudio;
